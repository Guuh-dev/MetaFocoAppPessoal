import crypto from 'node:crypto';
import { Pool } from 'pg';
import { resolvePgSslConfig, type PgPoolLike } from '../mcp/pgBackend';
import type { AutomationRule, AutomationRunRecord } from '../proactivity/scheduler';

export interface VersionedPostgresMigration {
  version: number;
  name: string;
  statements: readonly string[];
  /** Checksums emitted by earlier runtime versions for the exact same schema migration. */
  legacyChecksums?: readonly string[];
}

export const V3_DOMAIN_RECORD_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS v3_domain_records (
    account_id TEXT NOT NULL,
    domain TEXT NOT NULL,
    record_id TEXT NOT NULL,
    payload JSONB NOT NULL,
    revision INT NOT NULL DEFAULT 1,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (account_id, domain, record_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_v3_domain_records_account_domain_updated
    ON v3_domain_records (account_id, domain, updated_at DESC)`,
];

/**
 * Tavily monthly-credit reservations shared across processes. Idempotent by design:
 * - new databases get the table from migration 6;
 * - existing databases that already had it created by the store boot DDL (before migration 6
 *   was versioned) are upgraded without touching data or prior migration checksums.
 */
export const V3_INTEGRATION_USAGE_RESERVATIONS_STATEMENTS: readonly string[] = [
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

export const V3_VERSIONED_MIGRATIONS: readonly VersionedPostgresMigration[] = [
  {
    version: 1,
    name: 'v3_core_operational_tables',
    statements: [
      `CREATE TABLE IF NOT EXISTS v3_schema_migrations (
        version INT PRIMARY KEY,
        name TEXT NOT NULL,
        checksum TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS orion_token_usage_daily (
        date_key TEXT NOT NULL,
        model TEXT NOT NULL,
        prompt_tokens BIGINT NOT NULL DEFAULT 0,
        output_tokens BIGINT NOT NULL DEFAULT 0,
        cached_tokens BIGINT NOT NULL DEFAULT 0,
        request_count INT NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (date_key, model)
      )`,
      `CREATE TABLE IF NOT EXISTS automation_rules (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        enabled BOOLEAN NOT NULL DEFAULT TRUE,
        paused BOOLEAN NOT NULL DEFAULT FALSE,
        config_json JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS automation_runs (
        idempotency_key TEXT PRIMARY KEY,
        rule_id TEXT NOT NULL,
        status TEXT NOT NULL,
        executed_at TIMESTAMPTZ NOT NULL,
        error TEXT NULL
      )`,
      `ALTER TABLE automation_runs ADD COLUMN IF NOT EXISTS rule_name TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE automation_runs ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'custom_routine'`,
      `ALTER TABLE automation_runs ADD COLUMN IF NOT EXISTS attempts INT NOT NULL DEFAULT 1`,
      `ALTER TABLE automation_runs ADD COLUMN IF NOT EXISTS max_attempts INT NOT NULL DEFAULT 3`,
      `ALTER TABLE automation_runs ADD COLUMN IF NOT EXISTS duration_ms INT NOT NULL DEFAULT 0`,
      `ALTER TABLE automation_runs ADD COLUMN IF NOT EXISTS next_retry_at TIMESTAMPTZ NULL`,
      `ALTER TABLE automation_runs ADD COLUMN IF NOT EXISTS output_json JSONB NULL`,
      `CREATE INDEX IF NOT EXISTS idx_automation_runs_rule_id ON automation_runs (rule_id, executed_at DESC)`,
      `CREATE TABLE IF NOT EXISTS automation_leases (
        idempotency_key TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_automation_leases_expires_at ON automation_leases (expires_at)`,
      `CREATE TABLE IF NOT EXISTS automation_control (
        key TEXT PRIMARY KEY,
        value_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS automation_notifications (
        id TEXT PRIMARY KEY,
        rule_id TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        channel TEXT NOT NULL DEFAULT 'in_app',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        read_at TIMESTAMPTZ NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_automation_notifications_created ON automation_notifications (created_at DESC)`,
      `CREATE TABLE IF NOT EXISTS mcp_idempotency_keys (
        idempotency_key TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        tool_name TEXT NOT NULL,
        result_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expires_at TIMESTAMPTZ NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_mcp_idempotency_expires_at ON mcp_idempotency_keys (expires_at)`,
      `CREATE TABLE IF NOT EXISTS backup_snapshots_meta (
        id TEXT PRIMARY KEY,
        sha256 TEXT NOT NULL,
        byte_size BIGINT NOT NULL,
        schema_version INT NOT NULL DEFAULT 1,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
    ],
  },
  {
    version: 2,
    name: 'v3_p5_encrypted_backup_registry',
    statements: [
      `ALTER TABLE backup_snapshots_meta ADD COLUMN IF NOT EXISTS account_id TEXT NOT NULL DEFAULT 'local'`,
      `ALTER TABLE backup_snapshots_meta ADD COLUMN IF NOT EXISTS label TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE backup_snapshots_meta ADD COLUMN IF NOT EXISTS encrypted BOOLEAN NOT NULL DEFAULT TRUE`,
      `ALTER TABLE backup_snapshots_meta ADD COLUMN IF NOT EXISTS algorithm TEXT NOT NULL DEFAULT 'AES-256-GCM'`,
      `ALTER TABLE backup_snapshots_meta ADD COLUMN IF NOT EXISTS kdf TEXT NOT NULL DEFAULT 'PBKDF2-SHA-256'`,
      `ALTER TABLE backup_snapshots_meta ADD COLUMN IF NOT EXISTS domains_json JSONB NOT NULL DEFAULT '[]'::jsonb`,
      `ALTER TABLE backup_snapshots_meta ADD COLUMN IF NOT EXISTS storage_target TEXT NOT NULL DEFAULT 'local_indexeddb'`,
      `ALTER TABLE backup_snapshots_meta ADD COLUMN IF NOT EXISTS integrity_status TEXT NOT NULL DEFAULT 'verified'`,
      `ALTER TABLE backup_snapshots_meta ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ NULL`,
      `CREATE INDEX IF NOT EXISTS idx_backup_snapshots_account_created ON backup_snapshots_meta (account_id, created_at DESC)`,
    ],
  },
  {
    version: 3,
    name: 'v3_p6_p7_orion_intelligence_and_router',
    // Staging applied this migration before it was restored to the versioned source.
    legacyChecksums: ['333d194c4db32eca'],
    statements: [
      `CREATE TABLE IF NOT EXISTS orion_budget_limits (
        account_id TEXT PRIMARY KEY,
        daily_token_limit BIGINT,
        monthly_token_limit BIGINT,
        daily_usd_limit DOUBLE PRECISION,
        monthly_usd_limit DOUBLE PRECISION,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS orion_memories_v3 (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        project_id TEXT,
        category TEXT NOT NULL,
        source_type TEXT NOT NULL,
        origin TEXT NOT NULL,
        content TEXT NOT NULL,
        normalized_content TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        occurred_at TIMESTAMPTZ,
        expires_at TIMESTAMPTZ,
        confidence REAL NOT NULL DEFAULT 0.85,
        relevance REAL NOT NULL DEFAULT 0.8,
        sensitivity TEXT NOT NULL DEFAULT 'personal',
        validity_state TEXT NOT NULL DEFAULT 'active',
        pinned BOOLEAN NOT NULL DEFAULT FALSE,
        source_ref TEXT,
        embedding_model TEXT,
        embedding_dim INTEGER,
        embedding_json JSONB,
        embedding_status TEXT NOT NULL DEFAULT 'pending',
        superseded_by_id TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS orion_memory_preferences (
        account_id TEXT PRIMARY KEY,
        auto_capture_enabled BOOLEAN NOT NULL DEFAULT TRUE,
        retention_days INTEGER DEFAULT 180,
        enabled_categories_json JSONB NOT NULL DEFAULT '["semantic","episodic","temporal","preference","objective","project","decision","routine","operational_context"]'::jsonb,
        allow_external_embeddings_on_paid BOOLEAN NOT NULL DEFAULT FALSE,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS orion_usage_ledger (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        date_key TEXT NOT NULL,
        month_key TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        mode TEXT NOT NULL,
        session_id TEXT,
        project_id TEXT,
        automation_id TEXT,
        prompt_tokens BIGINT NOT NULL DEFAULT 0,
        output_tokens BIGINT NOT NULL DEFAULT 0,
        cached_tokens BIGINT NOT NULL DEFAULT 0,
        estimated_cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
        measured BOOLEAN NOT NULL DEFAULT FALSE,
        status TEXT NOT NULL DEFAULT 'completed',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
    ],
  },
  {
    version: 4,
    name: 'v3_integration_engine_tables',
    statements: [
      `CREATE TABLE IF NOT EXISTS integration_connections (
        account_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'disconnected',
        auth_kind TEXT NOT NULL DEFAULT 'oauth2',
        external_account_id TEXT NULL,
        external_account_label TEXT NULL,
        scopes_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        credentials_encrypted TEXT NULL,
        token_expires_at TIMESTAMPTZ NULL,
        settings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        last_sync_at TIMESTAMPTZ NULL,
        last_error TEXT NULL,
        last_error_code TEXT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (account_id, provider)
      )`,
      `CREATE TABLE IF NOT EXISTS integration_sync_state (
        account_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        resource_key TEXT NOT NULL,
        cursor TEXT NULL,
        metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        last_synced_at TIMESTAMPTZ NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (account_id, provider, resource_key)
      )`,
      `CREATE TABLE IF NOT EXISTS integration_items (
        account_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        item_type TEXT NOT NULL,
        external_id TEXT NOT NULL,
        payload_json JSONB NOT NULL,
        source_updated_at TIMESTAMPTZ NULL,
        fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (account_id, provider, item_type, external_id)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_integration_items_account_provider_fetched
        ON integration_items (account_id, provider, item_type, fetched_at DESC)`,
      `CREATE TABLE IF NOT EXISTS integration_actions (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        action_type TEXT NOT NULL,
        target_key TEXT NULL,
        idempotency_key TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        request_json JSONB NOT NULL,
        preview_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        result_json JSONB NULL,
        error TEXT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        decided_at TIMESTAMPTZ NULL,
        executed_at TIMESTAMPTZ NULL,
        expires_at TIMESTAMPTZ NULL,
        UNIQUE (account_id, provider, idempotency_key)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_integration_actions_account_provider_status
        ON integration_actions (account_id, provider, status, created_at DESC)`,
      `CREATE TABLE IF NOT EXISTS integration_audit (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        action TEXT NOT NULL,
        status TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_integration_audit_account_created
        ON integration_audit (account_id, created_at DESC)`,
      `CREATE TABLE IF NOT EXISTS integration_usage (
        account_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        date_key TEXT NOT NULL,
        calls INT NOT NULL DEFAULT 0,
        units DOUBLE PRECISION NOT NULL DEFAULT 0,
        cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (account_id, provider, date_key)
      )`,
      `CREATE TABLE IF NOT EXISTS integration_oauth_states (
        state TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        level TEXT NOT NULL DEFAULT 'read',
        code_verifier TEXT NOT NULL,
        redirect_uri TEXT NOT NULL,
        scopes_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_integration_oauth_states_expires
        ON integration_oauth_states (expires_at)`,
      `CREATE TABLE IF NOT EXISTS integration_webhook_events (
        provider TEXT NOT NULL,
        delivery_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'received',
        received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (provider, delivery_id)
      )`,
    ],
  },
  {
    version: 5,
    name: 'v3_domain_records_versioned',
    statements: V3_DOMAIN_RECORD_STATEMENTS,
  },
  {
    version: 6,
    name: 'v3_integration_usage_reservations',
    statements: V3_INTEGRATION_USAGE_RESERVATIONS_STATEMENTS,
  },
];

export const V3_POSTGRES_MIGRATIONS: readonly string[] = V3_VERSIONED_MIGRATIONS.flatMap(
  (m) => m.statements,
);

const TRANSIENT_PG_CODES = new Set(['57P01', '57P02', '57P03', '08000', '08001', '08003', '08006', '53300']);

export function isTransientNeonError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err ? String((err as { code?: unknown }).code || '') : '';
  if (TRANSIENT_PG_CODES.has(code)) return true;
  if (code === 'ECONNRESET' || code === 'ETIMEDOUT' || code === 'EPIPE' || code === 'ECONNREFUSED') {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /Connection terminated unexpectedly|server closed the connection unexpectedly|timeout expired|ECONNRESET|socket hang up/i.test(
    msg,
  );
}

export async function withNeonRetry<T>(
  operation: () => Promise<T>,
  options?: { maxAttempts?: number; baseDelayMs?: number },
): Promise<T> {
  const maxAttempts = Math.max(1, options?.maxAttempts ?? 3);
  const baseDelayMs = Math.max(10, options?.baseDelayMs ?? 120);
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      if (attempt >= maxAttempts || !isTransientNeonError(err)) {
        throw err;
      }
      const delay = baseDelayMs * 2 ** (attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}

export interface V3BackupMetadata {
  id: string;
  accountId?: string;
  label?: string;
  sha256: string;
  byteSize: number;
  schemaVersion: number;
  encrypted?: boolean;
  algorithm?: string;
  kdf?: string;
  domains?: string[];
  storageTarget?: 'local_indexeddb' | 'local_file' | 'cloudflare_r2';
  integrityStatus?: 'verified' | 'unverified' | 'corrupted';
  verifiedAtIso?: string;
  createdAtIso: string;
}

export interface PersistedDailyTokenUsage {
  dateKey: string;
  totalPromptTokens: number;
  totalOutputTokens: number;
  totalCachedTokens: number;
  requestCount: number;
  byModel: Record<string, number>;
}

export interface PersistedMcpIdempotencyRecord {
  key: string;
  agentId: string;
  toolName: string;
  recordedAtMs: number;
  expiresAtMs: number;
  cachedResult?: unknown;
}

export interface PersistedAutomationRunRecord extends AutomationRunRecord {
  ruleName: string;
  kind: AutomationRule['kind'];
  attempts: number;
  maxAttempts: number;
  durationMs: number;
  nextRetryAtIso?: string;
  output?: {
    summary: string;
    deliveredChannel?: 'in_app' | 'push' | 'telegram' | 'none';
    details?: Record<string, unknown>;
  };
}

export interface PersistedKillSwitchState {
  active: boolean;
  reason?: string;
  updatedAtIso?: string;
}

export interface PersistedAutomationNotification {
  id: string;
  ruleId: string;
  idempotencyKey: string;
  kind: AutomationRule['kind'];
  title: string;
  body: string;
  channel: 'in_app' | 'push' | 'telegram';
  createdAtIso: string;
  readAtIso?: string;
}

function parseJsonValue<T>(raw: unknown, fallback: T): T {
  if (raw == null) return fallback;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }
  if (typeof raw === 'object') {
    return raw as T;
  }
  return fallback;
}

function toIso(value: unknown, fallback = new Date().toISOString()): string {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? fallback : value.toISOString();
  }
  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }
  return fallback;
}

function toOptionalIso(value: unknown): string | undefined {
  if (value == null) return undefined;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? undefined : value.toISOString();
  }
  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }
  return undefined;
}

function toMs(value: unknown, fallback = Date.now()): number {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? fallback : value.getTime();
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? fallback : parsed;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return fallback;
}

export function computeV3MigrationChecksum(migration: VersionedPostgresMigration): string {
  return crypto
    .createHash('sha256')
    .update(`${migration.version}:${migration.name}:${migration.statements.join(';')}`, 'utf8')
    .digest('hex')
    .slice(0, 16);
}

export class V3SchemaChecksumMismatchError extends Error {
  public readonly code = 'V3_SCHEMA_CHECKSUM_MISMATCH';
  public readonly version: number;

  constructor(version: number, name: string, expected: string, actual: string) {
    super(
      `Applied migration ${version} (${name}) has checksum ${actual || 'missing'}, expected ${expected}. ` +
        'Refusing to start with a diverged schema.',
    );
    this.name = 'V3SchemaChecksumMismatchError';
    this.version = version;
  }
}

export class V3PostgresRepository {
  private readonly ownsPool: boolean;
  private migrated = false;
  private schemaVersion = 0;

  constructor(
    private readonly pool: PgPoolLike,
    options?: { ownsPool?: boolean },
  ) {
    this.ownsPool = Boolean(options?.ownsPool);
  }

  public isMigrated(): boolean {
    return this.migrated;
  }

  public getSchemaVersion(): number {
    return this.schemaVersion;
  }

  public async ping(): Promise<boolean> {
    try {
      await withNeonRetry(() => this.pool.query('SELECT 1 AS ok'));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Executes all idempotent DDL statements in `V3_POSTGRES_MIGRATIONS`.
   * Use `migrateVersioned()` when schema version tracking in `v3_schema_migrations` is desired.
   */
  public async migrate(): Promise<void> {
    for (const sql of V3_POSTGRES_MIGRATIONS) {
      await withNeonRetry(() => this.pool.query(sql));
    }
    this.schemaVersion = V3_VERSIONED_MIGRATIONS[V3_VERSIONED_MIGRATIONS.length - 1]?.version ?? 1;
    this.migrated = true;
  }

  /**
   * Versioned migration runner backed by `v3_schema_migrations` (version + SHA-256 checksum).
   * Skips already-applied versions idempotently and retries transient Neon pooler errors.
   */
  public async migrateVersioned(): Promise<{ appliedVersions: number[]; normalizedVersions: number[]; currentVersion: number }> {
    const appliedByVersion = new Map<number, { name: string; checksum: string }>();
    try {
      const res = await withNeonRetry(() =>
        this.pool.query('SELECT version, name, checksum FROM v3_schema_migrations'),
      );
      for (const row of res.rows as Array<{ version?: unknown; name?: unknown; checksum?: unknown }>) {
        const ver = Number(row?.version);
        if (Number.isFinite(ver) && ver > 0) {
          appliedByVersion.set(ver, {
            name: typeof row.name === 'string' ? row.name : '',
            checksum: typeof row.checksum === 'string' ? row.checksum : '',
          });
          this.schemaVersion = Math.max(this.schemaVersion, ver);
        }
      }
    } catch {
      // First-time boot before v3_schema_migrations exists.
    }

    // Validate every already-applied migration before mutating any schema state.
    for (const migration of V3_VERSIONED_MIGRATIONS) {
      const applied = appliedByVersion.get(migration.version);
      if (!applied) continue;
      const expected = computeV3MigrationChecksum(migration);
      const accepted = new Set([expected, ...(migration.legacyChecksums ?? [])]);
      if (!accepted.has(applied.checksum) || (applied.name && applied.name !== migration.name)) {
        throw new V3SchemaChecksumMismatchError(
          migration.version,
          migration.name,
          expected,
          applied.checksum,
        );
      }
    }

    const appliedVersions: number[] = [];
    const normalizedVersions: number[] = [];
    for (const migration of V3_VERSIONED_MIGRATIONS) {
      const checksum = computeV3MigrationChecksum(migration);
      const applied = appliedByVersion.get(migration.version);
      if (applied) {
        if (applied.checksum !== checksum) {
          // Known legacy checksum (e.g. staging migration 3): idempotently ensure its objects
          // exist, then normalize the tracking row to the current checksum.
          for (const sql of migration.statements) {
            await withNeonRetry(() => this.pool.query(sql));
          }
          await withNeonRetry(() =>
            this.pool.query(
              `UPDATE v3_schema_migrations SET name = $2, checksum = $3 WHERE version = $1`,
              [migration.version, migration.name, checksum],
            ),
          );
          normalizedVersions.push(migration.version);
        }
        this.schemaVersion = Math.max(this.schemaVersion, migration.version);
        continue;
      }
      for (const sql of migration.statements) {
        await withNeonRetry(() => this.pool.query(sql));
      }
      await withNeonRetry(() =>
        this.pool.query(
          `INSERT INTO v3_schema_migrations (version, name, checksum, applied_at)
           VALUES ($1, $2, $3, NOW())
           ON CONFLICT (version) DO UPDATE SET
             name = EXCLUDED.name,
             checksum = EXCLUDED.checksum`,
          [migration.version, migration.name, checksum],
        ),
      );
      appliedVersions.push(migration.version);
      this.schemaVersion = Math.max(this.schemaVersion, migration.version);
    }
    this.migrated = true;
    return { appliedVersions, normalizedVersions, currentVersion: this.schemaVersion };
  }

  public async close(): Promise<void> {
    if (this.ownsPool) {
      await this.pool.end();
    }
  }

  // ── P2: Orion Daily Token Budget ──────────────────────────────────────────

  public async recordDailyTokenUsage(params: {
    dateKey: string;
    model: string;
    promptTokens: number;
    outputTokens: number;
    cachedTokens?: number;
  }): Promise<void> {
    await this.pool.query(
      `INSERT INTO orion_token_usage_daily
        (date_key, model, prompt_tokens, output_tokens, cached_tokens, request_count, updated_at)
       VALUES ($1, $2, $3, $4, $5, 1, NOW())
       ON CONFLICT (date_key, model) DO UPDATE SET
         prompt_tokens = orion_token_usage_daily.prompt_tokens + EXCLUDED.prompt_tokens,
         output_tokens = orion_token_usage_daily.output_tokens + EXCLUDED.output_tokens,
         cached_tokens = orion_token_usage_daily.cached_tokens + EXCLUDED.cached_tokens,
         request_count = orion_token_usage_daily.request_count + 1,
         updated_at = NOW()`,
      [
        params.dateKey,
        params.model,
        Math.max(0, Math.round(params.promptTokens)),
        Math.max(0, Math.round(params.outputTokens)),
        Math.max(0, Math.round(params.cachedTokens ?? 0)),
      ],
    );
  }

  public async loadDailyTokenUsage(dateKey: string): Promise<PersistedDailyTokenUsage> {
    const res = await this.pool.query<{
      model: string;
      prompt_tokens: string | number;
      output_tokens: string | number;
      cached_tokens: string | number;
      request_count: string | number;
    }>(
      `SELECT model, prompt_tokens, output_tokens, cached_tokens, request_count
       FROM orion_token_usage_daily
       WHERE date_key = $1`,
      [dateKey],
    );

    let totalPromptTokens = 0;
    let totalOutputTokens = 0;
    let totalCachedTokens = 0;
    let requestCount = 0;
    const byModel: Record<string, number> = {};

    for (const row of res.rows) {
      const prompt = Math.max(0, Number(row.prompt_tokens) || 0);
      const output = Math.max(0, Number(row.output_tokens) || 0);
      const cached = Math.max(0, Number(row.cached_tokens) || 0);
      const reqs = Math.max(0, Number(row.request_count) || 0);
      totalPromptTokens += prompt;
      totalOutputTokens += output;
      totalCachedTokens += cached;
      requestCount += reqs;
      if (typeof row.model === 'string' && row.model) {
        byModel[row.model] = (byModel[row.model] ?? 0) + prompt + output;
      }
    }

    return {
      dateKey,
      totalPromptTokens,
      totalOutputTokens,
      totalCachedTokens,
      requestCount,
      byModel,
    };
  }

  // ── P2: Durable MCP Idempotency / Dedup Keys ──────────────────────────────

  public async getMcpIdempotencyKey(
    key: string,
    nowMs = Date.now(),
  ): Promise<PersistedMcpIdempotencyRecord | null> {
    const nowIso = new Date(nowMs).toISOString();
    const res = await this.pool.query<{
      idempotency_key: string;
      agent_id: string;
      tool_name: string;
      result_json: unknown;
      created_at: unknown;
      expires_at: unknown;
    }>(
      `SELECT idempotency_key, agent_id, tool_name, result_json, created_at, expires_at
       FROM mcp_idempotency_keys
       WHERE idempotency_key = $1 AND expires_at > $2::timestamptz
       LIMIT 1`,
      [key, nowIso],
    );
    const row = res.rows[0];
    if (!row) return null;
    const wrapper = parseJsonValue<{ result?: unknown }>(row.result_json, {});
    return {
      key: String(row.idempotency_key),
      agentId: String(row.agent_id || 'unknown-agent'),
      toolName: String(row.tool_name || ''),
      recordedAtMs: toMs(row.created_at, nowMs),
      expiresAtMs: toMs(row.expires_at, nowMs),
      cachedResult: 'result' in wrapper ? wrapper.result : wrapper,
    };
  }

  public async recordMcpIdempotencyKey(entry: PersistedMcpIdempotencyRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO mcp_idempotency_keys
        (idempotency_key, agent_id, tool_name, result_json, created_at, expires_at)
       VALUES ($1, $2, $3, $4::jsonb, $5::timestamptz, $6::timestamptz)
       ON CONFLICT (idempotency_key) DO UPDATE SET
         agent_id = EXCLUDED.agent_id,
         tool_name = EXCLUDED.tool_name,
         result_json = EXCLUDED.result_json,
         created_at = EXCLUDED.created_at,
         expires_at = EXCLUDED.expires_at`,
      [
        entry.key,
        entry.agentId,
        entry.toolName,
        JSON.stringify({ result: entry.cachedResult ?? null }),
        new Date(entry.recordedAtMs).toISOString(),
        new Date(entry.expiresAtMs).toISOString(),
      ],
    );
  }

  public async pruneExpiredMcpIdempotencyKeys(nowMs = Date.now()): Promise<number> {
    const res = await this.pool.query(
      `DELETE FROM mcp_idempotency_keys WHERE expires_at <= $1::timestamptz`,
      [new Date(nowMs).toISOString()],
    );
    return res.rowCount ?? 0;
  }

  // ── P3: Proactivity Rules, Durable Runs, Leases, Kill Switch & Notifications ──

  public async upsertAutomationRule(rule: AutomationRule): Promise<void> {
    await this.pool.query(
      `INSERT INTO automation_rules (id, name, kind, enabled, paused, config_json, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, NOW())
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         kind = EXCLUDED.kind,
         enabled = EXCLUDED.enabled,
         paused = EXCLUDED.paused,
         config_json = EXCLUDED.config_json,
         updated_at = NOW()`,
      [
        rule.id,
        rule.name,
        rule.kind,
        Boolean(rule.enabled),
        Boolean(rule.paused),
        JSON.stringify(rule),
      ],
    );
  }

  public async listAutomationRules(): Promise<AutomationRule[]> {
    const res = await this.pool.query<{
      id: string;
      name: string;
      kind: string;
      enabled: boolean;
      paused: boolean;
      config_json: unknown;
    }>(
      `SELECT id, name, kind, enabled, paused, config_json
       FROM automation_rules
       ORDER BY updated_at DESC, id ASC`,
    );

    const rules: AutomationRule[] = [];
    for (const row of res.rows) {
      const cfg = parseJsonValue<Partial<AutomationRule>>(row.config_json, {});
      rules.push({
        id: String(row.id),
        name: typeof cfg.name === 'string' && cfg.name ? cfg.name : String(row.name),
        kind: (cfg.kind ?? row.kind ?? 'custom_routine') as AutomationRule['kind'],
        enabled: Boolean(row.enabled),
        paused: Boolean(row.paused),
        timezone: typeof cfg.timezone === 'string' && cfg.timezone ? cfg.timezone : 'America/Sao_Paulo',
        hour: Number.isFinite(cfg.hour) ? Number(cfg.hour) : 8,
        minute: Number.isFinite(cfg.minute) ? Number(cfg.minute) : 0,
        ...(Array.isArray(cfg.daysOfWeek) ? { daysOfWeek: cfg.daysOfWeek } : {}),
        ...(typeof cfg.dayOfMonth === 'number' ? { dayOfMonth: cfg.dayOfMonth } : {}),
        ...(typeof cfg.catchUpMinutes === 'number' ? { catchUpMinutes: cfg.catchUpMinutes } : {}),
        ...(cfg.quietHours ? { quietHours: cfg.quietHours } : {}),
      });
    }
    return rules;
  }

  public async deleteAutomationRule(ruleId: string): Promise<boolean> {
    const res = await this.pool.query(`DELETE FROM automation_rules WHERE id = $1`, [ruleId]);
    return (res.rowCount ?? 0) > 0;
  }

  public async recordAutomationRun(run: AutomationRunRecord): Promise<boolean> {
    const result = await this.pool.query(
      `INSERT INTO automation_runs (idempotency_key, rule_id, status, executed_at, error)
       VALUES ($1, $2, $3, $4::timestamptz, $5)
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [
        run.idempotencyKey,
        run.ruleId,
        run.status,
        run.executedAtIso,
        run.error ?? null,
      ],
    );
    return (result.rowCount ?? 0) > 0;
  }

  public async saveDurableAutomationRun(run: PersistedAutomationRunRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO automation_runs
        (idempotency_key, rule_id, rule_name, kind, status, executed_at, attempts, max_attempts, duration_ms, next_retry_at, output_json, error)
       VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7, $8, $9, $10::timestamptz, $11::jsonb, $12)
       ON CONFLICT (idempotency_key) DO UPDATE SET
         rule_name = EXCLUDED.rule_name,
         kind = EXCLUDED.kind,
         status = EXCLUDED.status,
         executed_at = EXCLUDED.executed_at,
         attempts = EXCLUDED.attempts,
         max_attempts = EXCLUDED.max_attempts,
         duration_ms = EXCLUDED.duration_ms,
         next_retry_at = EXCLUDED.next_retry_at,
         output_json = EXCLUDED.output_json,
         error = EXCLUDED.error`,
      [
        run.idempotencyKey,
        run.ruleId,
        run.ruleName,
        run.kind,
        run.status,
        run.executedAtIso,
        Math.max(0, Math.round(run.attempts)),
        Math.max(1, Math.round(run.maxAttempts)),
        Math.max(0, Math.round(run.durationMs)),
        run.nextRetryAtIso ?? null,
        run.output ? JSON.stringify(run.output) : null,
        run.error ?? null,
      ],
    );
  }

  public async listAutomationRuns(limit = 250): Promise<PersistedAutomationRunRecord[]> {
    const safeLimit = Math.max(1, Math.min(500, Math.round(limit)));
    const res = await this.pool.query<{
      idempotency_key: string;
      rule_id: string;
      rule_name: string | null;
      kind: string | null;
      status: string;
      executed_at: unknown;
      attempts: number | null;
      max_attempts: number | null;
      duration_ms: number | null;
      next_retry_at: unknown;
      output_json: unknown;
      error: string | null;
    }>(
      `SELECT idempotency_key, rule_id, rule_name, kind, status, executed_at, attempts, max_attempts, duration_ms, next_retry_at, output_json, error
       FROM automation_runs
       ORDER BY executed_at DESC
       LIMIT $1`,
      [safeLimit],
    );

    return res.rows.map((row) => {
      const output = row.output_json
        ? parseJsonValue<PersistedAutomationRunRecord['output']>(row.output_json, undefined)
        : undefined;
      const nextRetryAtIso = toOptionalIso(row.next_retry_at);
      return {
        idempotencyKey: String(row.idempotency_key),
        ruleId: String(row.rule_id),
        ruleName: row.rule_name || String(row.rule_id),
        kind: (row.kind || 'custom_routine') as AutomationRule['kind'],
        status: row.status as AutomationRunRecord['status'],
        executedAtIso: toIso(row.executed_at),
        attempts: Number(row.attempts ?? 1),
        maxAttempts: Number(row.max_attempts ?? 3),
        durationMs: Number(row.duration_ms ?? 0),
        ...(nextRetryAtIso ? { nextRetryAtIso } : {}),
        ...(output ? { output } : {}),
        ...(row.error ? { error: String(row.error) } : {}),
      };
    });
  }

  /**
   * Atomically acquires or renews a distributed lease for `idempotencyKey`.
   * Returns `true` only if no active lease is held by another owner.
   */
  public async acquireAutomationLease(
    idempotencyKey: string,
    ownerId: string,
    ttlMs: number,
    nowMs = Date.now(),
  ): Promise<boolean> {
    const nowIso = new Date(nowMs).toISOString();
    const expiresIso = new Date(nowMs + Math.max(1_000, ttlMs)).toISOString();
    const res = await this.pool.query(
      `INSERT INTO automation_leases (idempotency_key, owner_id, expires_at)
       VALUES ($1, $2, $3::timestamptz)
       ON CONFLICT (idempotency_key) DO UPDATE SET
         owner_id = EXCLUDED.owner_id,
         expires_at = EXCLUDED.expires_at
       WHERE automation_leases.expires_at <= $4::timestamptz
          OR automation_leases.owner_id = EXCLUDED.owner_id`,
      [idempotencyKey, ownerId, expiresIso, nowIso],
    );
    return (res.rowCount ?? 0) > 0;
  }

  public async releaseAutomationLease(idempotencyKey: string, ownerId: string): Promise<void> {
    await this.pool.query(
      `DELETE FROM automation_leases WHERE idempotency_key = $1 AND owner_id = $2`,
      [idempotencyKey, ownerId],
    );
  }

  public async loadKillSwitch(): Promise<PersistedKillSwitchState> {
    const res = await this.pool.query<{ value_json: unknown; updated_at: unknown }>(
      `SELECT value_json, updated_at FROM automation_control WHERE key = $1 LIMIT 1`,
      ['kill_switch'],
    );
    const row = res.rows[0];
    if (!row) {
      return { active: false };
    }
    const parsed = parseJsonValue<Partial<PersistedKillSwitchState>>(row.value_json, {});
    const updatedAtIso = parsed.updatedAtIso ?? toOptionalIso(row.updated_at);
    return {
      active: Boolean(parsed.active),
      ...(parsed.reason ? { reason: String(parsed.reason) } : {}),
      ...(updatedAtIso ? { updatedAtIso } : {}),
    };
  }

  public async saveKillSwitch(state: PersistedKillSwitchState): Promise<void> {
    await this.pool.query(
      `INSERT INTO automation_control (key, value_json, updated_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET
         value_json = EXCLUDED.value_json,
         updated_at = NOW()`,
      ['kill_switch', JSON.stringify(state)],
    );
  }

  public async saveAutomationNotification(
    notification: PersistedAutomationNotification,
  ): Promise<boolean> {
    const res = await this.pool.query(
      `INSERT INTO automation_notifications
        (id, rule_id, idempotency_key, kind, title, body, channel, created_at, read_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9::timestamptz)
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [
        notification.id,
        notification.ruleId,
        notification.idempotencyKey,
        notification.kind,
        notification.title,
        notification.body,
        notification.channel,
        notification.createdAtIso,
        notification.readAtIso ?? null,
      ],
    );
    return (res.rowCount ?? 0) > 0;
  }

  public async listAutomationNotifications(limit = 30): Promise<PersistedAutomationNotification[]> {
    const safeLimit = Math.max(1, Math.min(100, Math.round(limit)));
    const res = await this.pool.query<{
      id: string;
      rule_id: string;
      idempotency_key: string;
      kind: string;
      title: string;
      body: string;
      channel: string;
      created_at: unknown;
      read_at: unknown;
    }>(
      `SELECT id, rule_id, idempotency_key, kind, title, body, channel, created_at, read_at
       FROM automation_notifications
       ORDER BY created_at DESC
       LIMIT $1`,
      [safeLimit],
    );
    return res.rows.map((row) => {
      const readAtIso = toOptionalIso(row.read_at);
      return {
        id: String(row.id),
        ruleId: String(row.rule_id),
        idempotencyKey: String(row.idempotency_key),
        kind: (row.kind || 'custom_routine') as AutomationRule['kind'],
        title: String(row.title),
        body: String(row.body),
        channel: (row.channel === 'push' || row.channel === 'telegram' ? row.channel : 'in_app'),
        createdAtIso: toIso(row.created_at),
        ...(readAtIso ? { readAtIso } : {}),
      };
    });
  }

  public async ackAutomationNotification(
    id: string,
    readAtIso = new Date().toISOString(),
  ): Promise<boolean> {
    const res = await this.pool.query(
      `UPDATE automation_notifications SET read_at = $2::timestamptz WHERE id = $1`,
      [id, readAtIso],
    );
    return (res.rowCount ?? 0) > 0;
  }

  // ── P5: Encrypted Backup Snapshot Metadata Registry ──────────────────────

  public async recordBackupMetadata(meta: V3BackupMetadata): Promise<void> {
    await withNeonRetry(() =>
      this.pool.query(
        `INSERT INTO backup_snapshots_meta
          (id, account_id, label, sha256, byte_size, schema_version, encrypted, algorithm, kdf, domains_json, storage_target, integrity_status, verified_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12, $13::timestamptz, $14::timestamptz)
         ON CONFLICT (id) DO UPDATE SET
           label = EXCLUDED.label,
           integrity_status = EXCLUDED.integrity_status,
           verified_at = EXCLUDED.verified_at`,
        [
          meta.id,
          meta.accountId || 'local',
          meta.label || '',
          meta.sha256,
          Math.max(0, Math.round(meta.byteSize)),
          Math.max(1, Math.round(meta.schemaVersion)),
          meta.encrypted !== false,
          meta.algorithm || 'AES-256-GCM',
          meta.kdf || 'PBKDF2-SHA-256',
          JSON.stringify(meta.domains ?? []),
          meta.storageTarget || 'local_indexeddb',
          meta.integrityStatus || 'verified',
          meta.verifiedAtIso ?? null,
          meta.createdAtIso,
        ],
      ),
    );
  }

  public async listBackupMetadata(accountId?: string, limit = 50): Promise<V3BackupMetadata[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.round(limit)));
    const hasAccount = typeof accountId === 'string' && accountId.trim().length > 0;
    const res = await withNeonRetry(() =>
      hasAccount
        ? this.pool.query<{
            id: string;
            account_id: string;
            label: string;
            sha256: string;
            byte_size: string | number;
            schema_version: number;
            encrypted: boolean;
            algorithm: string;
            kdf: string;
            domains_json: unknown;
            storage_target: string;
            integrity_status: string;
            verified_at: unknown;
            created_at: unknown;
          }>(
            `SELECT id, account_id, label, sha256, byte_size, schema_version, encrypted, algorithm, kdf, domains_json, storage_target, integrity_status, verified_at, created_at
             FROM backup_snapshots_meta
             WHERE account_id = $1
             ORDER BY created_at DESC
             LIMIT $2`,
            [accountId.trim(), safeLimit],
          )
        : this.pool.query<{
            id: string;
            account_id: string;
            label: string;
            sha256: string;
            byte_size: string | number;
            schema_version: number;
            encrypted: boolean;
            algorithm: string;
            kdf: string;
            domains_json: unknown;
            storage_target: string;
            integrity_status: string;
            verified_at: unknown;
            created_at: unknown;
          }>(
            `SELECT id, account_id, label, sha256, byte_size, schema_version, encrypted, algorithm, kdf, domains_json, storage_target, integrity_status, verified_at, created_at
             FROM backup_snapshots_meta
             ORDER BY created_at DESC
             LIMIT $1`,
            [safeLimit],
          ),
    );

    return res.rows.map((row) => {
      const verifiedAtIso = toOptionalIso(row.verified_at);
      return {
        id: String(row.id),
        accountId: String(row.account_id || 'local'),
        label: String(row.label || ''),
        sha256: String(row.sha256),
        byteSize: Math.max(0, Number(row.byte_size) || 0),
        schemaVersion: Math.max(1, Number(row.schema_version) || 1),
        encrypted: row.encrypted !== false,
        algorithm: String(row.algorithm || 'AES-256-GCM'),
        kdf: String(row.kdf || 'PBKDF2-SHA-256'),
        domains: parseJsonValue<string[]>(row.domains_json, []),
        storageTarget:
          row.storage_target === 'local_file' || row.storage_target === 'cloudflare_r2'
            ? row.storage_target
            : 'local_indexeddb',
        integrityStatus:
          row.integrity_status === 'unverified' || row.integrity_status === 'corrupted'
            ? row.integrity_status
            : 'verified',
        ...(verifiedAtIso ? { verifiedAtIso } : {}),
        createdAtIso: toIso(row.created_at),
      };
    });
  }

  public async updateBackupVerification(
    id: string,
    integrityStatus: 'verified' | 'unverified' | 'corrupted',
    verifiedAtIso = new Date().toISOString(),
  ): Promise<boolean> {
    const res = await withNeonRetry(() =>
      this.pool.query(
        `UPDATE backup_snapshots_meta SET integrity_status = $2, verified_at = $3::timestamptz WHERE id = $1`,
        [id, integrityStatus, verifiedAtIso],
      ),
    );
    return (res.rowCount ?? 0) > 0;
  }

  public async deleteBackupMetadata(id: string): Promise<boolean> {
    const res = await withNeonRetry(() =>
      this.pool.query(`DELETE FROM backup_snapshots_meta WHERE id = $1`, [id]),
    );
    return (res.rowCount ?? 0) > 0;
  }
}

export function resolveV3DatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  return (env.V3_DATABASE_URL || env.DATABASE_URL || env.MCP_DATABASE_URL || '').trim();
}

/**
 * Creates a Neon-friendly `V3PostgresRepository` backed by a small pooled `pg.Pool`
 * (`max: 3` per process, compatible with Neon `-pooler` PgBouncer transaction mode).
 * Returns `null` if no Postgres URL or injected pool is provided.
 */
export function createV3PostgresRepository(options?: {
  env?: NodeJS.ProcessEnv;
  connectionString?: string;
  pool?: PgPoolLike;
  maxConnections?: number;
}): V3PostgresRepository | null {
  if (options?.pool) {
    return new V3PostgresRepository(options.pool, { ownsPool: false });
  }
  const env = options?.env ?? process.env;
  const connectionString = (options?.connectionString || resolveV3DatabaseUrl(env)).trim();
  if (!connectionString) {
    return null;
  }

  const pool = new Pool({
    connectionString,
    ssl: resolvePgSslConfig(connectionString, env),
    max: options?.maxConnections ?? 3,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });

  pool.on('error', (err) => {
    console.error('[META V3 Postgres] Idle client error:', err.message);
  });

  return new V3PostgresRepository(pool, { ownsPool: true });
}
