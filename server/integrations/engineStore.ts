import crypto from 'node:crypto';
import { Pool } from 'pg';
import { buildSafePgPoolConfig, type PgPoolLike } from '../mcp/pgBackend.ts';
import { V3_VERSIONED_MIGRATIONS, withNeonRetry } from '../persistence/v3Schema.ts';
import type {
  IntegrationAction,
  IntegrationAuditEntry,
  IntegrationConnection,
  IntegrationCredentials,
  IntegrationItem,
  IntegrationProvider,
  IntegrationSyncState,
  IntegrationUsage,
  OAuthStateRecord,
} from './engineTypes.ts';

export interface ListItemsFilter {
  types?: string[];
  externalIds?: string[];
  limit?: number;
  offset?: number;
}

export interface ListActionsFilter {
  provider?: IntegrationProvider;
  status?: IntegrationAction['status'];
  limit?: number;
}

export interface BudgetReservationInput {
  accountId: string;
  provider: IntegrationProvider;
  reservationId: string;
  units: number;
  /** Monthly ceiling for this account/provider. Enforced atomically with used + active reservations. */
  monthlyLimit: number;
  /** YYYY-MM, matching the date_key prefix used by usage rows. */
  monthKey: string;
  /** Reservations older than this are ignored and cleaned up, so a crashed process cannot leak budget forever. */
  ttlMs: number;
  nowMs: number;
}

export interface BudgetReservationResult {
  ok: boolean;
  usedUnits: number;
  reservedUnits: number;
  remainingUnits: number;
}

/**
 * Disconnect leaves a persistent tombstone (status 'revoked' + settings.credentialRevoked).
 * While it exists, credential resolvers must ignore both the vault and any environment fallback
 * for this account/provider, so revocation is effective and survives restarts.
 * Saving a new credential (or a fresh OAuth connection) replaces the tombstone and clears it.
 */
export function isProviderCredentialRevoked(
  connection: Pick<IntegrationConnection, 'status' | 'settings'> | null | undefined,
): boolean {
  return Boolean(connection && (connection.status === 'revoked' || connection.settings?.credentialRevoked === true));
}

export interface IntegrationStore {
  init(): Promise<void>;
  close(): Promise<void>;
  getConnection(accountId: string, provider: IntegrationProvider): Promise<IntegrationConnection | null>;
  saveConnection(connection: IntegrationConnection): Promise<void>;
  deleteConnection(accountId: string, provider: IntegrationProvider): Promise<void>;
  getSyncState(accountId: string, provider: IntegrationProvider, resourceKey: string): Promise<IntegrationSyncState | null>;
  saveSyncState(state: IntegrationSyncState): Promise<void>;
  upsertItems(items: IntegrationItem[]): Promise<void>;
  listItems(accountId: string, provider: IntegrationProvider, filter?: ListItemsFilter): Promise<IntegrationItem[]>;
  deleteItem(accountId: string, provider: IntegrationProvider, itemType: string, externalId: string): Promise<void>;
  createAction(action: IntegrationAction): Promise<{ action: IntegrationAction; deduplicated: boolean }>;
  getAction(accountId: string, actionId: string): Promise<IntegrationAction | null>;
  listActions(accountId: string, filter?: ListActionsFilter): Promise<IntegrationAction[]>;
  updateAction(action: IntegrationAction): Promise<void>;
  addAudit(entry: IntegrationAuditEntry): Promise<void>;
  listAudit(accountId: string, limit?: number): Promise<IntegrationAuditEntry[]>;
  recordUsage(input: {
    accountId: string;
    provider: IntegrationProvider;
    dateKey: string;
    calls?: number;
    units?: number;
    costUsd?: number;
  }): Promise<void>;
  getUsage(accountId: string, provider: IntegrationProvider, filter: { dateKey?: string; monthKey?: string }): Promise<IntegrationUsage[]>;
  /**
   * Atomically checks used + active reservations + units against the monthly limit and records a
   * short-lived reservation. Must be safe under concurrency within and across processes.
   */
  reserveUsageBudget(input: BudgetReservationInput): Promise<BudgetReservationResult>;
  /** Releases a reservation; missing/already-expired reservations are a no-op. */
  releaseUsageBudget(input: { accountId: string; provider: IntegrationProvider; reservationId: string }): Promise<void>;
  saveOAuthState(record: OAuthStateRecord): Promise<void>;
  consumeOAuthState(state: string): Promise<OAuthStateRecord | null>;
  admitWebhook(provider: IntegrationProvider, deliveryId: string): Promise<boolean>;
  /** Removes cached provider data and sync cursors (used on disconnect/revocation). */
  purgeProviderData(accountId: string, provider: IntegrationProvider): Promise<void>;
}

const INTEGRATION_SCHEMA = V3_VERSIONED_MIGRATIONS.find((m) => m.version === 4)?.statements ?? [];

/**
 * Idempotent DDL applied on every PostgresIntegrationStore.init(). Kept separate from the
 * versioned v3 migrations so their checksums stay immutable.
 */
const INTEGRATION_BUDGET_SCHEMA: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS integration_usage_reservations (
    account_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    reservation_id TEXT NOT NULL,
    units DOUBLE PRECISION NOT NULL DEFAULT 0,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (account_id, provider, reservation_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_integration_usage_reservations_expiry
    ON integration_usage_reservations (account_id, provider, expires_at)`,
];

export const MIN_INTEGRATION_TOKEN_KEY_LENGTH = 32;
const VAULT_PLACEHOLDER_RE = /^<.*>$|^SET_IN_|^YOUR_|^REPLACE_ME/i;

export type IntegrationVaultErrorCode =
  | 'INTEGRATION_TOKEN_KEY_MISSING'
  | 'INTEGRATION_TOKEN_KEY_INVALID'
  | 'INTEGRATION_VAULT_KEY_MISMATCH'
  | 'INTEGRATION_STORAGE_REQUIRES_POSTGRES';

export class IntegrationVaultError extends Error {
  readonly code: IntegrationVaultErrorCode;

  constructor(code: IntegrationVaultErrorCode, message: string) {
    super(message);
    this.name = 'IntegrationVaultError';
    this.code = code;
  }
}

export function deriveIntegrationVaultKey(secretMaterial: string): Buffer {
  return crypto.createHash('sha256').update(`meta-integration-vault-v1:${secretMaterial}`).digest();
}

/** Only the dedicated vault secret can derive the active key; no borrowed credentials. */
export function resolveIntegrationVaultSecret(env: NodeJS.ProcessEnv): string {
  return (env.INTEGRATION_TOKEN_KEY || '').trim();
}

/** Explicit, temporary secrets used only to decrypt and re-encrypt legacy vault envelopes. */
export function resolveLegacyIntegrationVaultSecrets(env: NodeJS.ProcessEnv): string[] {
  return (env.INTEGRATION_TOKEN_LEGACY_KEYS || '')
    .split(/[,\r\n]+/)
    .map((value) => value.trim())
    .filter(Boolean);
}

export function isStrictIntegrationVaultEnvironment(env: NodeJS.ProcessEnv): boolean {
  const nodeEnv = (env.NODE_ENV || '').trim().toLowerCase();
  const metaEnv = (env.META_ENV || '').trim().toLowerCase();
  return nodeEnv === 'production' || metaEnv === 'staging' || metaEnv === 'production';
}

export function validateIntegrationVaultSecret(secret: string): 'ok' | 'missing' | 'invalid' {
  const trimmed = secret.trim();
  if (!trimmed) return 'missing';
  if (VAULT_PLACEHOLDER_RE.test(trimmed) || trimmed.length < MIN_INTEGRATION_TOKEN_KEY_LENGTH) return 'invalid';
  return 'ok';
}

export function encryptIntegrationCredentials(
  key: Buffer,
  accountId: string,
  provider: IntegrationProvider,
  credentials: IntegrationCredentials,
): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`meta-integration-v1:${accountId}:${provider}`, 'utf8'));
  const plaintext = Buffer.from(JSON.stringify(credentials), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${ciphertext.toString('base64url')}`;
}

export function decryptIntegrationCredentials(
  key: Buffer,
  accountId: string,
  provider: IntegrationProvider,
  envelope: string | undefined,
): IntegrationCredentials | undefined {
  if (!envelope) return undefined;
  const parts = envelope.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return undefined;
  try {
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const ciphertext = Buffer.from(parts[3], 'base64url');
    if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) return undefined;
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(`meta-integration-v1:${accountId}:${provider}`, 'utf8'));
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(plain) as IntegrationCredentials;
    return parsed && typeof parsed === 'object' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (raw == null) return fallback;
  if (typeof raw === 'string') {
    try { return JSON.parse(raw) as T; } catch { return fallback; }
  }
  if (typeof raw === 'object') return raw as T;
  return fallback;
}

function toIso(value: unknown): string | undefined {
  if (!value) return undefined;
  if (value instanceof Date) return value.toISOString();
  const text = String(value).trim();
  return text ? new Date(text).toISOString() : undefined;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

type StoredConnection = Omit<IntegrationConnection, 'credentials'> & { credentialsEncrypted?: string };

export class InMemoryIntegrationStore implements IntegrationStore {
  private connections = new Map<string, StoredConnection>();
  private syncStates = new Map<string, IntegrationSyncState>();
  private items = new Map<string, IntegrationItem>();
  private actions = new Map<string, IntegrationAction>();
  private audits: IntegrationAuditEntry[] = [];
  private usage = new Map<string, IntegrationUsage>();
  private budgetReservations = new Map<string, { accountId: string; provider: IntegrationProvider; reservationId: string; units: number; expiresAtMs: number }>();
  private oauthStates = new Map<string, OAuthStateRecord>();
  private webhookDeliveries = new Set<string>();
  private readonly vaultKey?: Buffer;

  constructor(vaultKey?: Buffer) {
    // An absent key is only valid for non-sensitive unit tests that never store credentials.
    // The server factory supplies a persistent key, or an explicitly non-production ephemeral key.
    this.vaultKey = vaultKey;
  }

  async init(): Promise<void> {}
  async close(): Promise<void> {}

  private connKey(accountId: string, provider: string): string {
    return `${accountId}::${provider}`;
  }
  private syncKey(accountId: string, provider: string, resourceKey: string): string {
    return `${accountId}::${provider}::${resourceKey}`;
  }
  private itemKey(accountId: string, provider: string, itemType: string, externalId: string): string {
    return `${accountId}::${provider}::${itemType}::${externalId}`;
  }

  async getConnection(accountId: string, provider: IntegrationProvider): Promise<IntegrationConnection | null> {
    const conn = this.connections.get(this.connKey(accountId, provider));
    if (!conn) return null;
    const { credentialsEncrypted, ...rest } = clone(conn);
    if (!credentialsEncrypted) return rest;
    if (!this.vaultKey) {
      throw new IntegrationVaultError(
        'INTEGRATION_TOKEN_KEY_MISSING',
        'INTEGRATION_TOKEN_KEY é obrigatória para ler credenciais de integração.',
      );
    }
    const credentials = decryptIntegrationCredentials(this.vaultKey, accountId, provider, credentialsEncrypted);
    if (!credentials) {
      throw new IntegrationVaultError(
        'INTEGRATION_VAULT_KEY_MISMATCH',
        `Não foi possível decifrar as credenciais de ${provider} com a chave atual.`,
      );
    }
    return { ...rest, credentials };
  }

  async saveConnection(connection: IntegrationConnection): Promise<void> {
    const { credentials, ...rest } = clone(connection);
    const key = this.connKey(connection.accountId, connection.provider);
    const existing = this.connections.get(key);
    const stored: StoredConnection = { ...rest };
    if (credentials) {
      if (!this.vaultKey) {
        throw new IntegrationVaultError(
          'INTEGRATION_TOKEN_KEY_MISSING',
          'INTEGRATION_TOKEN_KEY é obrigatória para gravar credenciais de integração.',
        );
      }
      stored.credentialsEncrypted = encryptIntegrationCredentials(
        this.vaultKey,
        connection.accountId,
        connection.provider,
        credentials,
      );
    } else if (existing?.credentialsEncrypted) {
      // Status/metadata updates never wipe vault credentials; only disconnect/deleteConnection does.
      stored.credentialsEncrypted = existing.credentialsEncrypted;
    }
    this.connections.set(key, stored);
  }

  async deleteConnection(accountId: string, provider: IntegrationProvider): Promise<void> {
    this.connections.delete(this.connKey(accountId, provider));
  }

  async getSyncState(accountId: string, provider: IntegrationProvider, resourceKey: string): Promise<IntegrationSyncState | null> {
    const state = this.syncStates.get(this.syncKey(accountId, provider, resourceKey));
    return state ? clone(state) : null;
  }

  async saveSyncState(state: IntegrationSyncState): Promise<void> {
    this.syncStates.set(this.syncKey(state.accountId, state.provider, state.resourceKey), clone(state));
  }

  async upsertItems(items: IntegrationItem[]): Promise<void> {
    for (const item of items) {
      this.items.set(this.itemKey(item.accountId, item.provider, item.itemType, item.externalId), clone(item));
    }
  }

  async listItems(accountId: string, provider: IntegrationProvider, filter: ListItemsFilter = {}): Promise<IntegrationItem[]> {
    const types = filter.types ? new Set(filter.types) : null;
    const ids = filter.externalIds ? new Set(filter.externalIds) : null;
    const rows = [...this.items.values()]
      .filter((item) => item.accountId === accountId && item.provider === provider)
      .filter((item) => (!types || types.has(item.itemType)) && (!ids || ids.has(item.externalId)))
      .sort((a, b) => (b.fetchedAt || '').localeCompare(a.fetchedAt || ''));
    const offset = Math.max(0, filter.offset ?? 0);
    const limit = Math.min(500, Math.max(1, filter.limit ?? 100));
    return rows.slice(offset, offset + limit).map(clone);
  }

  async deleteItem(accountId: string, provider: IntegrationProvider, itemType: string, externalId: string): Promise<void> {
    this.items.delete(this.itemKey(accountId, provider, itemType, externalId));
  }

  async createAction(action: IntegrationAction): Promise<{ action: IntegrationAction; deduplicated: boolean }> {
    for (const existing of this.actions.values()) {
      if (
        existing.accountId === action.accountId &&
        existing.provider === action.provider &&
        existing.idempotencyKey === action.idempotencyKey
      ) {
        return { action: clone(existing), deduplicated: true };
      }
    }
    this.actions.set(action.id, clone(action));
    return { action: clone(action), deduplicated: false };
  }

  async getAction(accountId: string, actionId: string): Promise<IntegrationAction | null> {
    const action = this.actions.get(actionId);
    return action && action.accountId === accountId ? clone(action) : null;
  }

  async listActions(accountId: string, filter: ListActionsFilter = {}): Promise<IntegrationAction[]> {
    const rows = [...this.actions.values()]
      .filter((a) => a.accountId === accountId)
      .filter((a) => !filter.provider || a.provider === filter.provider)
      .filter((a) => !filter.status || a.status === filter.status)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return rows.slice(0, Math.min(200, filter.limit ?? 100)).map(clone);
  }

  async updateAction(action: IntegrationAction): Promise<void> {
    this.actions.set(action.id, clone(action));
  }

  async addAudit(entry: IntegrationAuditEntry): Promise<void> {
    this.audits.unshift(clone(entry));
    if (this.audits.length > 2000) this.audits.length = 2000;
  }

  async listAudit(accountId: string, limit = 100): Promise<IntegrationAuditEntry[]> {
    return this.audits.filter((a) => a.accountId === accountId).slice(0, Math.min(300, limit)).map(clone);
  }

  async recordUsage(input: {
    accountId: string;
    provider: IntegrationProvider;
    dateKey: string;
    calls?: number;
    units?: number;
    costUsd?: number;
  }): Promise<void> {
    const key = `${input.accountId}::${input.provider}::${input.dateKey}`;
    const prev = this.usage.get(key) ?? {
      accountId: input.accountId,
      provider: input.provider,
      dateKey: input.dateKey,
      calls: 0,
      units: 0,
      costUsd: 0,
    };
    prev.calls += input.calls ?? 0;
    prev.units += input.units ?? 0;
    prev.costUsd += input.costUsd ?? 0;
    this.usage.set(key, prev);
  }

  async getUsage(accountId: string, provider: IntegrationProvider, filter: { dateKey?: string; monthKey?: string }): Promise<IntegrationUsage[]> {
    return [...this.usage.values()]
      .filter((u) => u.accountId === accountId && u.provider === provider)
      .filter((u) => (filter.dateKey ? u.dateKey === filter.dateKey : true))
      .filter((u) => (filter.monthKey ? u.dateKey.startsWith(`${filter.monthKey}-`) : true))
      .map(clone);
  }

  async reserveUsageBudget(input: BudgetReservationInput): Promise<BudgetReservationResult> {
    const key = `${input.accountId}::${input.provider}`;
    for (const [reservationKey, reservation] of [...this.budgetReservations.entries()]) {
      if (reservation.accountId === input.accountId && reservation.provider === input.provider && reservation.expiresAtMs <= input.nowMs) {
        this.budgetReservations.delete(reservationKey);
      }
    }
    const usedUnits = [...this.usage.values()]
      .filter((u) => u.accountId === input.accountId && u.provider === input.provider && u.dateKey.startsWith(`${input.monthKey}-`))
      .reduce((sum, u) => sum + u.units, 0);
    const reservedUnits = [...this.budgetReservations.values()]
      .filter((r) => r.accountId === input.accountId && r.provider === input.provider && r.expiresAtMs > input.nowMs)
      .reduce((sum, r) => sum + r.units, 0);
    const remainingUnits = Math.max(0, input.monthlyLimit - usedUnits - reservedUnits);
    if (input.units > remainingUnits) {
      return { ok: false, usedUnits, reservedUnits, remainingUnits };
    }
    this.budgetReservations.set(`${key}::${input.reservationId}`, {
      accountId: input.accountId,
      provider: input.provider,
      reservationId: input.reservationId,
      units: input.units,
      expiresAtMs: input.nowMs + Math.max(1, input.ttlMs),
    });
    return { ok: true, usedUnits, reservedUnits: reservedUnits + input.units, remainingUnits: Math.max(0, remainingUnits - input.units) };
  }

  async releaseUsageBudget(input: { accountId: string; provider: IntegrationProvider; reservationId: string }): Promise<void> {
    this.budgetReservations.delete(`${input.accountId}::${input.provider}::${input.reservationId}`);
  }

  async saveOAuthState(record: OAuthStateRecord): Promise<void> {
    this.oauthStates.set(record.state, clone(record));
  }

  async consumeOAuthState(state: string): Promise<OAuthStateRecord | null> {
    const found = this.oauthStates.get(state);
    if (!found) return null;
    this.oauthStates.delete(state);
    return clone(found);
  }

  async admitWebhook(provider: IntegrationProvider, deliveryId: string): Promise<boolean> {
    const key = `${provider}::${deliveryId}`;
    if (this.webhookDeliveries.has(key)) return false;
    this.webhookDeliveries.add(key);
    return true;
  }

  async purgeProviderData(accountId: string, provider: IntegrationProvider): Promise<void> {
    for (const key of [...this.syncStates.keys()]) {
      const state = this.syncStates.get(key);
      if (state && state.accountId === accountId && state.provider === provider) this.syncStates.delete(key);
    }
    for (const key of [...this.items.keys()]) {
      const item = this.items.get(key);
      if (item && item.accountId === accountId && item.provider === provider) this.items.delete(key);
    }
    for (const key of [...this.oauthStates.keys()]) {
      const state = this.oauthStates.get(key);
      if (state && state.accountId === accountId && state.provider === provider) this.oauthStates.delete(key);
    }
    for (const [key, reservation] of [...this.budgetReservations.entries()]) {
      if (reservation.accountId === accountId && reservation.provider === provider) this.budgetReservations.delete(key);
    }
  }
}

interface RawConnectionRow {
  account_id: string;
  provider: string;
  status: string;
  auth_kind: string;
  external_account_id: string | null;
  external_account_label: string | null;
  scopes_json: unknown;
  credentials_encrypted: string | null;
  token_expires_at: unknown;
  settings_json: unknown;
  last_sync_at: unknown;
  last_error: string | null;
  last_error_code: string | null;
  created_at: unknown;
  updated_at: unknown;
}

interface RawItemRow {
  account_id: string;
  provider: string;
  item_type: string;
  external_id: string;
  payload_json: unknown;
  source_updated_at: unknown;
  fetched_at: unknown;
}

interface RawActionRow {
  id: string;
  account_id: string;
  provider: string;
  action_type: string;
  target_key: string | null;
  idempotency_key: string;
  status: string;
  request_json: unknown;
  preview_json: unknown;
  result_json: unknown;
  error: string | null;
  created_at: unknown;
  decided_at: unknown;
  executed_at: unknown;
  expires_at: unknown;
}

export class PostgresIntegrationStore implements IntegrationStore {
  private readonly pool: PgPoolLike;
  private readonly ownsPool: boolean;
  private readonly vaultKey: Buffer;
  private readonly legacyVaultKeys: Buffer[];

  constructor(options: {
    pool?: PgPoolLike;
    connectionString?: string;
    env?: NodeJS.ProcessEnv;
    vaultKey: Buffer;
    legacyVaultKeys?: Buffer[];
  }) {
    this.vaultKey = options.vaultKey;
    this.legacyVaultKeys = options.legacyVaultKeys ?? [];
    if (options.pool) {
      this.pool = options.pool;
      this.ownsPool = false;
    } else {
      const env = options.env ?? process.env;
      const url = (options.connectionString || env.DATABASE_URL || '').trim();
      if (!url) throw new Error('DATABASE_URL is required for PostgresIntegrationStore.');
      this.pool = new Pool(buildSafePgPoolConfig(url, env)) as unknown as PgPoolLike;
      this.ownsPool = true;
    }
  }

  async init(): Promise<void> {
    for (const statement of INTEGRATION_SCHEMA) {
      await withNeonRetry(() => this.pool.query(statement));
    }
    for (const statement of INTEGRATION_BUDGET_SCHEMA) {
      await withNeonRetry(() => this.pool.query(statement));
    }
    await this.migrateLegacyVaultEnvelopes();
  }

  async close(): Promise<void> {
    if (this.ownsPool) await this.pool.end();
  }

  private decryptEnvelope(
    accountId: string,
    provider: IntegrationProvider,
    envelope: string | undefined,
  ): IntegrationCredentials | undefined {
    if (!envelope) return undefined;
    const primary = decryptIntegrationCredentials(this.vaultKey, accountId, provider, envelope);
    if (primary) return primary;
    for (const legacyKey of this.legacyVaultKeys) {
      const legacy = decryptIntegrationCredentials(legacyKey, accountId, provider, envelope);
      if (legacy) return legacy;
    }
    return undefined;
  }

  /**
   * Loads every stored credential envelope with the active key, or with an explicitly configured
   * legacy key. Legacy envelopes are rotated to the active key in place. If any envelope cannot
   * be opened, startup fails loudly and no ciphertext is overwritten or silently discarded.
   */
  private async migrateLegacyVaultEnvelopes(): Promise<void> {
    const res = await withNeonRetry(() =>
      this.pool.query<{ account_id: string; provider: string; credentials_encrypted: string }>(
        `SELECT account_id, provider, credentials_encrypted
         FROM integration_connections
         WHERE credentials_encrypted IS NOT NULL AND credentials_encrypted <> ''`,
      ),
    );
    for (const row of res.rows) {
      const accountId = String(row.account_id);
      const provider = row.provider as IntegrationProvider;
      const envelope = row.credentials_encrypted;
      if (decryptIntegrationCredentials(this.vaultKey, accountId, provider, envelope)) continue;
      let legacyCredentials: IntegrationCredentials | undefined;
      for (const legacyKey of this.legacyVaultKeys) {
        legacyCredentials = decryptIntegrationCredentials(legacyKey, accountId, provider, envelope);
        if (legacyCredentials) break;
      }
      if (!legacyCredentials) {
        throw new IntegrationVaultError(
          'INTEGRATION_VAULT_KEY_MISMATCH',
          `Não foi possível decifrar as credenciais armazenadas de ${provider} com INTEGRATION_TOKEN_KEY. ` +
            'Configure INTEGRATION_TOKEN_LEGACY_KEYS temporariamente para migrar envelopes antigos; nenhum token foi apagado.',
        );
      }
      const rotated = encryptIntegrationCredentials(this.vaultKey, accountId, provider, legacyCredentials);
      await withNeonRetry(() =>
        this.pool.query(
          `UPDATE integration_connections
           SET credentials_encrypted = $1, updated_at = NOW()
           WHERE account_id = $2 AND provider = $3 AND credentials_encrypted = $4`,
          [rotated, accountId, provider, envelope],
        ),
      );
    }
  }

  private mapConnection(row: RawConnectionRow): IntegrationConnection {
    let credentials: IntegrationCredentials | undefined;
    if (row.credentials_encrypted) {
      credentials = this.decryptEnvelope(
        row.account_id,
        row.provider as IntegrationProvider,
        row.credentials_encrypted,
      );
      if (!credentials) {
        throw new IntegrationVaultError(
          'INTEGRATION_VAULT_KEY_MISMATCH',
          `Não foi possível decifrar as credenciais de ${row.provider} com a chave atual.`,
        );
      }
    }
    return {
      accountId: row.account_id,
      provider: row.provider as IntegrationProvider,
      status: row.status as IntegrationConnection['status'],
      authKind: row.auth_kind as IntegrationConnection['authKind'],
      externalAccountId: row.external_account_id || undefined,
      externalAccountLabel: row.external_account_label || undefined,
      scopes: parseJson<string[]>(row.scopes_json, []),
      ...(credentials ? { credentials } : {}),
      tokenExpiresAt: toIso(row.token_expires_at),
      settings: parseJson<Record<string, unknown>>(row.settings_json, {}),
      lastSyncAt: toIso(row.last_sync_at),
      lastError: row.last_error || undefined,
      lastErrorCode: row.last_error_code || undefined,
      createdAt: toIso(row.created_at) || new Date().toISOString(),
      updatedAt: toIso(row.updated_at) || new Date().toISOString(),
    };
  }

  async getConnection(accountId: string, provider: IntegrationProvider): Promise<IntegrationConnection | null> {
    const res = await withNeonRetry(() =>
      this.pool.query<RawConnectionRow>(
        `SELECT * FROM integration_connections WHERE account_id = $1 AND provider = $2 LIMIT 1`,
        [accountId, provider],
      ),
    );
    return res.rows[0] ? this.mapConnection(res.rows[0]) : null;
  }

  async saveConnection(connection: IntegrationConnection): Promise<void> {
    const encrypted = connection.credentials
      ? encryptIntegrationCredentials(this.vaultKey, connection.accountId, connection.provider, connection.credentials)
      : null;
    await withNeonRetry(() =>
      this.pool.query(
        `INSERT INTO integration_connections (
           account_id, provider, status, auth_kind, external_account_id, external_account_label,
           scopes_json, credentials_encrypted, token_expires_at, settings_json, last_sync_at,
           last_error, last_error_code, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10::jsonb,$11,$12,$13,$14,$15)
         ON CONFLICT (account_id, provider) DO UPDATE SET
           status = EXCLUDED.status,
           auth_kind = EXCLUDED.auth_kind,
           external_account_id = EXCLUDED.external_account_id,
           external_account_label = EXCLUDED.external_account_label,
           scopes_json = EXCLUDED.scopes_json,
           -- Status/metadata updates that omit credentials must keep the sealed envelope already in the vault.
           credentials_encrypted = COALESCE(EXCLUDED.credentials_encrypted, integration_connections.credentials_encrypted),
           token_expires_at = EXCLUDED.token_expires_at,
           settings_json = EXCLUDED.settings_json,
           last_sync_at = EXCLUDED.last_sync_at,
           last_error = EXCLUDED.last_error,
           last_error_code = EXCLUDED.last_error_code,
           updated_at = EXCLUDED.updated_at`,
        [
          connection.accountId,
          connection.provider,
          connection.status,
          connection.authKind,
          connection.externalAccountId ?? null,
          connection.externalAccountLabel ?? null,
          JSON.stringify(connection.scopes ?? []),
          encrypted,
          connection.tokenExpiresAt ?? null,
          JSON.stringify(connection.settings ?? {}),
          connection.lastSyncAt ?? null,
          connection.lastError ?? null,
          connection.lastErrorCode ?? null,
          connection.createdAt,
          connection.updatedAt,
        ],
      ),
    );
  }

  async deleteConnection(accountId: string, provider: IntegrationProvider): Promise<void> {
    await withNeonRetry(() =>
      this.pool.query(`DELETE FROM integration_oauth_states WHERE account_id = $1 AND provider = $2`, [accountId, provider]),
    );
    await withNeonRetry(() =>
      this.pool.query(`DELETE FROM integration_connections WHERE account_id = $1 AND provider = $2`, [accountId, provider]),
    );
  }

  async getSyncState(accountId: string, provider: IntegrationProvider, resourceKey: string): Promise<IntegrationSyncState | null> {
    const res = await withNeonRetry(() =>
      this.pool.query(
        `SELECT * FROM integration_sync_state WHERE account_id = $1 AND provider = $2 AND resource_key = $3 LIMIT 1`,
        [accountId, provider, resourceKey],
      ),
    );
    const row = res.rows[0] as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      accountId: String(row.account_id),
      provider: String(row.provider) as IntegrationProvider,
      resourceKey: String(row.resource_key),
      cursor: row.cursor == null ? undefined : String(row.cursor),
      metadata: parseJson<Record<string, unknown>>(row.metadata_json, {}),
      lastSyncedAt: toIso(row.last_synced_at),
      updatedAt: toIso(row.updated_at) || new Date().toISOString(),
    };
  }

  async saveSyncState(state: IntegrationSyncState): Promise<void> {
    await withNeonRetry(() =>
      this.pool.query(
        `INSERT INTO integration_sync_state (account_id, provider, resource_key, cursor, metadata_json, last_synced_at, updated_at)
         VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7)
         ON CONFLICT (account_id, provider, resource_key) DO UPDATE SET
           cursor = EXCLUDED.cursor,
           metadata_json = EXCLUDED.metadata_json,
           last_synced_at = EXCLUDED.last_synced_at,
           updated_at = EXCLUDED.updated_at`,
        [
          state.accountId,
          state.provider,
          state.resourceKey,
          state.cursor ?? null,
          JSON.stringify(state.metadata ?? {}),
          state.lastSyncedAt ?? null,
          state.updatedAt,
        ],
      ),
    );
  }

  async upsertItems(items: IntegrationItem[]): Promise<void> {
    const chunkSize = 25;
    for (let start = 0; start < items.length; start += chunkSize) {
      const chunk = items.slice(start, start + chunkSize);
      const values: unknown[] = [];
      const tuples: string[] = [];
      chunk.forEach((item, idx) => {
        const base = idx * 7;
        tuples.push(`($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5}::jsonb,$${base + 6},$${base + 7})`);
        values.push(
          item.accountId,
          item.provider,
          item.itemType,
          item.externalId,
          JSON.stringify(item.payload),
          item.sourceUpdatedAt ?? null,
          item.fetchedAt,
        );
      });
      await withNeonRetry(() =>
        this.pool.query(
          `INSERT INTO integration_items (account_id, provider, item_type, external_id, payload_json, source_updated_at, fetched_at)
           VALUES ${tuples.join(',')}
           ON CONFLICT (account_id, provider, item_type, external_id) DO UPDATE SET
             payload_json = EXCLUDED.payload_json,
             source_updated_at = EXCLUDED.source_updated_at,
             fetched_at = EXCLUDED.fetched_at`,
          values,
        ),
      );
    }
  }

  async listItems(accountId: string, provider: IntegrationProvider, filter: ListItemsFilter = {}): Promise<IntegrationItem[]> {
    const params: unknown[] = [accountId, provider];
    const clauses = ['account_id = $1', 'provider = $2'];
    if (filter.types && filter.types.length > 0) {
      params.push(filter.types);
      clauses.push(`item_type = ANY($${params.length}::text[])`);
    }
    if (filter.externalIds && filter.externalIds.length > 0) {
      params.push(filter.externalIds);
      clauses.push(`external_id = ANY($${params.length}::text[])`);
    }
    const limit = Math.min(500, Math.max(1, filter.limit ?? 100));
    const offset = Math.max(0, filter.offset ?? 0);
    params.push(limit, offset);
    const res = await withNeonRetry(() =>
      this.pool.query<RawItemRow>(
        `SELECT account_id, provider, item_type, external_id, payload_json, source_updated_at, fetched_at
         FROM integration_items
         WHERE ${clauses.join(' AND ')}
         ORDER BY fetched_at DESC
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      ),
    );
    return res.rows.map((row) => ({
      accountId: row.account_id,
      provider: row.provider as IntegrationProvider,
      itemType: row.item_type,
      externalId: row.external_id,
      payload: parseJson<Record<string, unknown>>(row.payload_json, {}),
      sourceUpdatedAt: toIso(row.source_updated_at),
      fetchedAt: toIso(row.fetched_at) || new Date().toISOString(),
    }));
  }

  async deleteItem(accountId: string, provider: IntegrationProvider, itemType: string, externalId: string): Promise<void> {
    await withNeonRetry(() =>
      this.pool.query(
        `DELETE FROM integration_items WHERE account_id = $1 AND provider = $2 AND item_type = $3 AND external_id = $4`,
        [accountId, provider, itemType, externalId],
      ),
    );
  }

  private mapAction(row: RawActionRow): IntegrationAction {
    return {
      id: row.id,
      accountId: row.account_id,
      provider: row.provider as IntegrationProvider,
      actionType: row.action_type,
      targetKey: row.target_key || undefined,
      idempotencyKey: row.idempotency_key,
      status: row.status as IntegrationAction['status'],
      request: parseJson<Record<string, unknown>>(row.request_json, {}),
      preview: parseJson<Record<string, unknown>>(row.preview_json, {}),
      result: row.result_json == null ? undefined : parseJson<Record<string, unknown>>(row.result_json, {}),
      error: row.error || undefined,
      createdAt: toIso(row.created_at) || new Date().toISOString(),
      decidedAt: toIso(row.decided_at),
      executedAt: toIso(row.executed_at),
      expiresAt: toIso(row.expires_at),
    };
  }

  async createAction(action: IntegrationAction): Promise<{ action: IntegrationAction; deduplicated: boolean }> {
    const inserted = await withNeonRetry(() =>
      this.pool.query<RawActionRow>(
        `INSERT INTO integration_actions (
           id, account_id, provider, action_type, target_key, idempotency_key, status,
           request_json, preview_json, result_json, error, created_at, decided_at, executed_at, expires_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10::jsonb,$11,$12,$13,$14,$15)
         ON CONFLICT (account_id, provider, idempotency_key) DO NOTHING
         RETURNING *`,
        [
          action.id,
          action.accountId,
          action.provider,
          action.actionType,
          action.targetKey ?? null,
          action.idempotencyKey,
          action.status,
          JSON.stringify(action.request),
          JSON.stringify(action.preview),
          action.result ? JSON.stringify(action.result) : null,
          action.error ?? null,
          action.createdAt,
          action.decidedAt ?? null,
          action.executedAt ?? null,
          action.expiresAt ?? null,
        ],
      ),
    );
    if (inserted.rows[0]) return { action: this.mapAction(inserted.rows[0]), deduplicated: false };
    const existing = await withNeonRetry(() =>
      this.pool.query<RawActionRow>(
        `SELECT * FROM integration_actions WHERE account_id = $1 AND provider = $2 AND idempotency_key = $3 LIMIT 1`,
        [action.accountId, action.provider, action.idempotencyKey],
      ),
    );
    if (!existing.rows[0]) throw new Error('Failed to persist integration action.');
    return { action: this.mapAction(existing.rows[0]), deduplicated: true };
  }

  async getAction(accountId: string, actionId: string): Promise<IntegrationAction | null> {
    const res = await withNeonRetry(() =>
      this.pool.query<RawActionRow>(
        `SELECT * FROM integration_actions WHERE account_id = $1 AND id = $2 LIMIT 1`,
        [accountId, actionId],
      ),
    );
    return res.rows[0] ? this.mapAction(res.rows[0]) : null;
  }

  async listActions(accountId: string, filter: ListActionsFilter = {}): Promise<IntegrationAction[]> {
    const params: unknown[] = [accountId];
    const clauses = ['account_id = $1'];
    if (filter.provider) {
      params.push(filter.provider);
      clauses.push(`provider = $${params.length}`);
    }
    if (filter.status) {
      params.push(filter.status);
      clauses.push(`status = $${params.length}`);
    }
    params.push(Math.min(200, Math.max(1, filter.limit ?? 100)));
    const res = await withNeonRetry(() =>
      this.pool.query<RawActionRow>(
        `SELECT * FROM integration_actions WHERE ${clauses.join(' AND ')}
         ORDER BY created_at DESC LIMIT $${params.length}`,
        params,
      ),
    );
    return res.rows.map((row) => this.mapAction(row));
  }

  async updateAction(action: IntegrationAction): Promise<void> {
    await withNeonRetry(() =>
      this.pool.query(
        `UPDATE integration_actions SET
           status = $3, preview_json = $4::jsonb, result_json = $5::jsonb, error = $6,
           decided_at = $7, executed_at = $8, expires_at = $9
         WHERE account_id = $1 AND id = $2`,
        [
          action.accountId,
          action.id,
          action.status,
          JSON.stringify(action.preview ?? {}),
          action.result ? JSON.stringify(action.result) : null,
          action.error ?? null,
          action.decidedAt ?? null,
          action.executedAt ?? null,
          action.expiresAt ?? null,
        ],
      ),
    );
  }

  async addAudit(entry: IntegrationAuditEntry): Promise<void> {
    await withNeonRetry(() =>
      this.pool.query(
        `INSERT INTO integration_audit (id, account_id, provider, action, status, detail, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [entry.id, entry.accountId, entry.provider, entry.action, entry.status, entry.detail.slice(0, 500), entry.createdAt],
      ),
    );
  }

  async listAudit(accountId: string, limit = 100): Promise<IntegrationAuditEntry[]> {
    const res = await withNeonRetry(() =>
      this.pool.query(
        `SELECT * FROM integration_audit WHERE account_id = $1 ORDER BY created_at DESC LIMIT $2`,
        [accountId, Math.min(300, Math.max(1, limit))],
      ),
    );
    return res.rows.map((row) => {
      const r = row as Record<string, unknown>;
      return {
        id: String(r.id),
        accountId: String(r.account_id),
        provider: String(r.provider) as IntegrationProvider,
        action: String(r.action),
        status: String(r.status),
        detail: String(r.detail || ''),
        createdAt: toIso(r.created_at) || new Date().toISOString(),
      };
    });
  }

  async recordUsage(input: {
    accountId: string;
    provider: IntegrationProvider;
    dateKey: string;
    calls?: number;
    units?: number;
    costUsd?: number;
  }): Promise<void> {
    await withNeonRetry(() =>
      this.pool.query(
        `INSERT INTO integration_usage (account_id, provider, date_key, calls, units, cost_usd, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,NOW())
         ON CONFLICT (account_id, provider, date_key) DO UPDATE SET
           calls = integration_usage.calls + EXCLUDED.calls,
           units = integration_usage.units + EXCLUDED.units,
           cost_usd = integration_usage.cost_usd + EXCLUDED.cost_usd,
           updated_at = NOW()`,
        [input.accountId, input.provider, input.dateKey, input.calls ?? 0, input.units ?? 0, input.costUsd ?? 0],
      ),
    );
  }

  async getUsage(accountId: string, provider: IntegrationProvider, filter: { dateKey?: string; monthKey?: string }): Promise<IntegrationUsage[]> {
    const params: unknown[] = [accountId, provider];
    const clauses = ['account_id = $1', 'provider = $2'];
    if (filter.dateKey) {
      params.push(filter.dateKey);
      clauses.push(`date_key = $${params.length}`);
    }
    if (filter.monthKey) {
      params.push(`${filter.monthKey}-%`);
      clauses.push(`date_key LIKE $${params.length}`);
    }
    const res = await withNeonRetry(() =>
      this.pool.query(
        `SELECT * FROM integration_usage WHERE ${clauses.join(' AND ')} ORDER BY date_key ASC`,
        params,
      ),
    );
    return res.rows.map((row) => {
      const r = row as Record<string, unknown>;
      return {
        accountId: String(r.account_id),
        provider: String(r.provider) as IntegrationProvider,
        dateKey: String(r.date_key),
        calls: Number(r.calls || 0),
        units: Number(r.units || 0),
        costUsd: Number(r.cost_usd || 0),
      };
    });
  }

  async reserveUsageBudget(input: BudgetReservationInput): Promise<BudgetReservationResult> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Serialises budget decisions per account+provider across every process sharing this database.
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`integration_budget:${input.accountId}:${input.provider}`]);
      const nowIso = new Date(input.nowMs).toISOString();
      await client.query(
        `DELETE FROM integration_usage_reservations
         WHERE account_id = $1 AND provider = $2 AND expires_at <= $3`,
        [input.accountId, input.provider, nowIso],
      );
      const usedRes = await client.query<{ units: string | number | null }>(
        `SELECT COALESCE(SUM(units), 0)::text AS units FROM integration_usage
         WHERE account_id = $1 AND provider = $2 AND date_key LIKE $3`,
        [input.accountId, input.provider, `${input.monthKey}-%`],
      );
      const reservedRes = await client.query<{ units: string | number | null }>(
        `SELECT COALESCE(SUM(units), 0)::text AS units FROM integration_usage_reservations
         WHERE account_id = $1 AND provider = $2 AND expires_at > $3`,
        [input.accountId, input.provider, nowIso],
      );
      const usedUnits = Number(usedRes.rows[0]?.units ?? 0) || 0;
      const reservedUnits = Number(reservedRes.rows[0]?.units ?? 0) || 0;
      const remainingUnits = Math.max(0, input.monthlyLimit - usedUnits - reservedUnits);
      if (input.units > remainingUnits) {
        await client.query('ROLLBACK');
        return { ok: false, usedUnits, reservedUnits, remainingUnits };
      }
      const expiresAt = new Date(input.nowMs + Math.max(1, input.ttlMs)).toISOString();
      await client.query(
        `INSERT INTO integration_usage_reservations (account_id, provider, reservation_id, units, expires_at, created_at)
         VALUES ($1,$2,$3,$4,$5,NOW())
         ON CONFLICT (account_id, provider, reservation_id) DO UPDATE SET units = EXCLUDED.units, expires_at = EXCLUDED.expires_at`,
        [input.accountId, input.provider, input.reservationId, input.units, expiresAt],
      );
      await client.query('COMMIT');
      return {
        ok: true,
        usedUnits,
        reservedUnits: reservedUnits + input.units,
        remainingUnits: Math.max(0, remainingUnits - input.units),
      };
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch { /* connection may already be gone */ }
      throw err;
    } finally {
      client.release();
    }
  }

  async releaseUsageBudget(input: { accountId: string; provider: IntegrationProvider; reservationId: string }): Promise<void> {
    await withNeonRetry(() =>
      this.pool.query(
        `DELETE FROM integration_usage_reservations WHERE account_id = $1 AND provider = $2 AND reservation_id = $3`,
        [input.accountId, input.provider, input.reservationId],
      ),
    );
  }

  async saveOAuthState(record: OAuthStateRecord): Promise<void> {
    await withNeonRetry(() =>
      this.pool.query(
        `INSERT INTO integration_oauth_states
           (state, account_id, provider, level, code_verifier, redirect_uri, scopes_json, expires_at, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)`,
        [
          record.state,
          record.accountId,
          record.provider,
          record.level,
          record.codeVerifier,
          record.redirectUri,
          JSON.stringify(record.scopes),
          record.expiresAt,
          record.createdAt,
        ],
      ),
    );
  }

  async consumeOAuthState(state: string): Promise<OAuthStateRecord | null> {
    const res = await withNeonRetry(() =>
      this.pool.query(
        `DELETE FROM integration_oauth_states WHERE state = $1
         RETURNING state, account_id, provider, level, code_verifier, redirect_uri, scopes_json, expires_at, created_at`,
        [state],
      ),
    );
    const row = res.rows[0] as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      state: String(row.state),
      accountId: String(row.account_id),
      provider: String(row.provider) as IntegrationProvider,
      level: String(row.level),
      codeVerifier: String(row.code_verifier),
      redirectUri: String(row.redirect_uri),
      scopes: parseJson<string[]>(row.scopes_json, []),
      expiresAt: toIso(row.expires_at) || new Date().toISOString(),
      createdAt: toIso(row.created_at) || new Date().toISOString(),
    };
  }

  async admitWebhook(provider: IntegrationProvider, deliveryId: string): Promise<boolean> {
    const res = await withNeonRetry(() =>
      this.pool.query(
        `INSERT INTO integration_webhook_events (provider, delivery_id, status)
         VALUES ($1,$2,'received') ON CONFLICT (provider, delivery_id) DO NOTHING`,
        [provider, deliveryId],
      ),
    );
    return Number(res.rowCount ?? 0) > 0;
  }

  async purgeProviderData(accountId: string, provider: IntegrationProvider): Promise<void> {
    await withNeonRetry(() => this.pool.query(`DELETE FROM integration_sync_state WHERE account_id = $1 AND provider = $2`, [accountId, provider]));
    await withNeonRetry(() => this.pool.query(`DELETE FROM integration_items WHERE account_id = $1 AND provider = $2`, [accountId, provider]));
    await withNeonRetry(() => this.pool.query(`DELETE FROM integration_oauth_states WHERE account_id = $1 AND provider = $2`, [accountId, provider]));
    await withNeonRetry(() => this.pool.query(`DELETE FROM integration_usage_reservations WHERE account_id = $1 AND provider = $2`, [accountId, provider]));
  }
}

export interface IntegrationStoreFactoryResult {
  store: IntegrationStore;
  persistent: boolean;
  vaultReady: boolean;
  vaultIssue?: 'INTEGRATION_TOKEN_KEY_MISSING' | 'INTEGRATION_TOKEN_KEY_INVALID' | 'INTEGRATION_STORAGE_REQUIRES_POSTGRES';
  volatileVaultKey?: boolean;
}

export function createIntegrationStore(options: {
  env?: NodeJS.ProcessEnv;
  pool?: PgPoolLike;
  connectionString?: string;
  vaultKey?: Buffer;
} = {}): IntegrationStoreFactoryResult {
  const env = options.env ?? process.env;
  const strictVault = isStrictIntegrationVaultEnvironment(env);
  const url = (options.connectionString || env.DATABASE_URL || '').trim();
  const wantsPersistent = Boolean(options.pool || url);

  let vaultKey: Buffer;
  let volatileVaultKey = false;
  if (options.vaultKey) {
    vaultKey = options.vaultKey;
  } else {
    const secret = resolveIntegrationVaultSecret(env);
    const validation = validateIntegrationVaultSecret(secret);
    if (validation !== 'ok') {
      const issue = validation === 'missing' ? 'INTEGRATION_TOKEN_KEY_MISSING' : 'INTEGRATION_TOKEN_KEY_INVALID';
      if (validation === 'invalid' || strictVault || wantsPersistent) {
        // Keep the HTTP process alive so health can report the exact failure, but do not create
        // an ephemeral key or allow credential storage before the operator fixes configuration.
        return {
          store: new InMemoryIntegrationStore(undefined),
          persistent: false,
          vaultReady: false,
          vaultIssue: issue,
        };
      }
      volatileVaultKey = true;
      vaultKey = crypto.randomBytes(32);
    } else {
      vaultKey = deriveIntegrationVaultKey(secret);
    }
  }

  const legacyVaultKeys = resolveLegacyIntegrationVaultSecrets(env)
    .filter((value) => value !== resolveIntegrationVaultSecret(env))
    .map((value) => deriveIntegrationVaultKey(value));

  if (strictVault && !wantsPersistent) {
    // Staging/production must never keep integration tokens in process memory: a restart would
    // silently drop them. Keep the process alive for an honest 503 health report, but fail closed.
    return {
      store: new InMemoryIntegrationStore(undefined),
      persistent: false,
      vaultReady: false,
      vaultIssue: 'INTEGRATION_STORAGE_REQUIRES_POSTGRES',
    };
  }

  if (wantsPersistent) {
    const store = new PostgresIntegrationStore({
      pool: options.pool,
      connectionString: url || undefined,
      env,
      vaultKey,
      legacyVaultKeys,
    });
    return { store, persistent: true, vaultReady: true };
  }
  return {
    store: new InMemoryIntegrationStore(vaultKey),
    persistent: false,
    vaultReady: true,
    ...(volatileVaultKey ? { volatileVaultKey: true } : {}),
  };
}
