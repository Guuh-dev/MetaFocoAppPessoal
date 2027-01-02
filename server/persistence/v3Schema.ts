import crypto from 'node:crypto';
import { Pool } from 'pg';
import { resolvePgSslConfig, type PgPoolLike } from '../mcp/pgBackend';
import type { AutomationRule, AutomationRunRecord } from '../proactivity/scheduler';

export interface VersionedPostgresMigration {
  version: number;
  name: string;
  statements: readonly string[];
  /**
   * Optional migrations (e.g. pgvector-dependent DDL) may fail without downgrading the whole
   * repository to memory: base operational tables stay in Postgres, the optional version is
   * retried on the next boot and reported in `failedOptionalVersions`.
   */
  optional?: boolean;
}

/** Version that installs the pgvector-backed Orion memory table (optional dependency). */
export const V3_ORION_PGVECTOR_MIGRATION_VERSION = 4;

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
    name: 'v3_p6_p7_orion_tier_costs',
    statements: [
      `CREATE TABLE IF NOT EXISTS orion_token_usage_daily_tier (
        date_key TEXT NOT NULL,
        tier TEXT NOT NULL,
        prompt_tokens BIGINT NOT NULL DEFAULT 0,
        output_tokens BIGINT NOT NULL DEFAULT 0,
        cached_tokens BIGINT NOT NULL DEFAULT 0,
        cache_hit_requests INT NOT NULL DEFAULT 0,
        request_count INT NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (date_key, tier)
      )`,
    ],
  },
  {
    version: V3_ORION_PGVECTOR_MIGRATION_VERSION,
    name: 'v3_p6_p7_orion_memory_pgvector',
    optional: true,
    statements: [
      `CREATE EXTENSION IF NOT EXISTS vector`,
      `CREATE TABLE IF NOT EXISTS orion_memory_items (
        account_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        id TEXT NOT NULL,
        content TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'fact',
        subject TEXT NOT NULL DEFAULT '',
        value TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        importance DOUBLE PRECISION NOT NULL DEFAULT 0.5,
        embedding vector(768),
        source TEXT NOT NULL DEFAULT '',
        metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expires_at TIMESTAMPTZ NULL,
        superseded_by TEXT NULL,
        PRIMARY KEY (account_id, project_id, id)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_orion_memory_scope_status
        ON orion_memory_items (account_id, project_id, status, updated_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_orion_memory_embedding_hnsw
        ON orion_memory_items USING hnsw (embedding vector_cosine_ops)`,
    ],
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

export interface PersistedDailyTokenUsageByTier {
  promptTokens: number;
  outputTokens: number;
  cachedTokens: number;
  requestCount: number;
  cacheHitRequests?: number;
}

export interface PersistedDailyTokenUsage {
  dateKey: string;
  totalPromptTokens: number;
  totalOutputTokens: number;
  totalCachedTokens: number;
  requestCount: number;
  byModel: Record<string, number>;
  byTier?: Record<string, PersistedDailyTokenUsageByTier>;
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

function computeMigrationChecksum(migration: VersionedPostgresMigration): string {
  return crypto
    .createHash('sha256')
    .update(`${migration.version}:${migration.name}:${migration.statements.join(';')}`, 'utf8')
    .digest('hex')
    .slice(0, 16);
}

export class V3PostgresRepository {
  private readonly ownsPool: boolean;
  private migrated = false;
  private schemaVersion = 0;
  private readonly failedOptionalVersions = new Set<number>();

  constructor(
    private readonly pool: PgPoolLike,
    options?: { ownsPool?: boolean },
  ) {
    this.ownsPool = Boolean(options?.ownsPool);
  }

  public isMigrated(): boolean {
    return this.migrated;
  }

  /** Optional migrations (e.g. pgvector) that could not be applied on this boot. */
  public getFailedOptionalVersions(): number[] {
    return Array.from(this.failedOptionalVersions).sort((a, b) => a - b);
  }

  public isPgVectorMemoryAvailable(): boolean {
    return !this.failedOptionalVersions.has(V3_ORION_PGVECTOR_MIGRATION_VERSION);
  }

  public getSchemaVersion(): number {
    return this.schemaVersion;
  }

  /** Exposes the underlying pool so pgvector stores can share the same connection pool. */
  public getPool(): PgPoolLike {
    return this.pool;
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
    for (const migration of V3_VERSIONED_MIGRATIONS) {
      try {
        for (const sql of migration.statements) {
          await withNeonRetry(() => this.pool.query(sql));
        }
      } catch (err) {
        if (!migration.optional) throw err;
        this.failedOptionalVersions.add(migration.version);
      }
    }
    this.schemaVersion = V3_VERSIONED_MIGRATIONS.filter((m) => !m.optional).reduce(
      (max, m) => Math.max(max, m.version),
      1,
    );
    this.migrated = true;
  }

  /**
   * Versioned migration runner backed by `v3_schema_migrations` (version + SHA-256 checksum).
   * Skips already-applied versions idempotently and retries transient Neon pooler errors.
   */
  public async migrateVersioned(): Promise<{
    appliedVersions: number[];
    currentVersion: number;
    failedOptionalVersions: number[];
  }> {
    const existingVersions = new Set<number>();
    try {
      const res = await withNeonRetry(() =>
        this.pool.query('SELECT version FROM v3_schema_migrations'),
      );
      for (const row of res.rows as Array<{ version?: unknown }>) {
        const ver = Number(row?.version);
        if (Number.isFinite(ver) && ver > 0) {
          existingVersions.add(ver);
          this.schemaVersion = Math.max(this.schemaVersion, ver);
        }
      }
    } catch {
      // First-time boot before v3_schema_migrations exists
    }

    const appliedVersions: number[] = [];
    for (const migration of V3_VERSIONED_MIGRATIONS) {
      if (existingVersions.has(migration.version)) {
        this.schemaVersion = Math.max(this.schemaVersion, migration.version);
        continue;
      }
      try {
        for (const sql of migration.statements) {
          await withNeonRetry(() => this.pool.query(sql));
        }
      } catch (err) {
        if (!migration.optional) throw err;
        // Optional dependency (pgvector) unavailable: keep the base operational schema in
        // Postgres, do not record the version so it is retried on the next boot.
        this.failedOptionalVersions.add(migration.version);
        console.warn(
          `[META v3 migration] optional migration ${migration.version} skipped: ${
            err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code ?? '') : ''
          }`,
        );
        continue;
      }
      const checksum = computeMigrationChecksum(migration);
      try {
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
      } catch {
        // Minimal mock pools in unit tests may ignore tracking table inserts
      }
      appliedVersions.push(migration.version);
      this.schemaVersion = Math.max(this.schemaVersion, migration.version);
    }
    this.migrated = true;
    return {
      appliedVersions,
      currentVersion: this.schemaVersion,
      failedOptionalVersions: this.getFailedOptionalVersions(),
    };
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
    tier?: string;
    promptTokens: number;
    outputTokens: number;
    cachedTokens?: number;
  }): Promise<void> {
    const prompt = Math.max(0, Math.round(params.promptTokens));
    const output = Math.max(0, Math.round(params.outputTokens));
    const cached = Math.max(0, Math.round(params.cachedTokens ?? 0));
    const tier = String(params.tier ?? '').trim() || 'unknown';
    const cacheHit = cached > 0 ? 1 : 0;
    // P7-BYP-05: both aggregates commit atomically so an outbox retry can never double-count
    // one table when the other insert failed.
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO orion_token_usage_daily
          (date_key, model, prompt_tokens, output_tokens, cached_tokens, request_count, updated_at)
         VALUES ($1, $2, $3, $4, $5, 1, NOW())
         ON CONFLICT (date_key, model) DO UPDATE SET
           prompt_tokens = orion_token_usage_daily.prompt_tokens + EXCLUDED.prompt_tokens,
           output_tokens = orion_token_usage_daily.output_tokens + EXCLUDED.output_tokens,
           cached_tokens = orion_token_usage_daily.cached_tokens + EXCLUDED.cached_tokens,
           request_count = orion_token_usage_daily.request_count + 1,
           updated_at = NOW()`,
        [params.dateKey, params.model, prompt, output, cached],
      );
      await client.query(
        `INSERT INTO orion_token_usage_daily_tier
          (date_key, tier, prompt_tokens, output_tokens, cached_tokens, cache_hit_requests, request_count, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, 1, NOW())
         ON CONFLICT (date_key, tier) DO UPDATE SET
           prompt_tokens = orion_token_usage_daily_tier.prompt_tokens + EXCLUDED.prompt_tokens,
           output_tokens = orion_token_usage_daily_tier.output_tokens + EXCLUDED.output_tokens,
           cached_tokens = orion_token_usage_daily_tier.cached_tokens + EXCLUDED.cached_tokens,
           cache_hit_requests = orion_token_usage_daily_tier.cache_hit_requests + EXCLUDED.cache_hit_requests,
           request_count = orion_token_usage_daily_tier.request_count + 1,
           updated_at = NOW()`,
        [params.dateKey, tier, prompt, output, cached, cacheHit],
      );
      await client.query('COMMIT');
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Preserve the original failure; the pool will discard the broken connection.
      }
      throw err;
    } finally {
      client.release();
    }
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

    const byTier: Record<string, PersistedDailyTokenUsageByTier> = {};
    try {
      const tierRes = await this.pool.query<{
        tier: string;
        prompt_tokens: string | number;
        output_tokens: string | number;
        cached_tokens: string | number;
        cache_hit_requests: string | number;
        request_count: string | number;
      }>(
        `SELECT tier, prompt_tokens, output_tokens, cached_tokens, cache_hit_requests, request_count
         FROM orion_token_usage_daily_tier
         WHERE date_key = $1`,
        [dateKey],
      );
      for (const row of tierRes.rows) {
        if (typeof row.tier !== 'string' || !row.tier) continue;
        byTier[row.tier] = {
          promptTokens: Math.max(0, Number(row.prompt_tokens) || 0),
          outputTokens: Math.max(0, Number(row.output_tokens) || 0),
          cachedTokens: Math.max(0, Number(row.cached_tokens) || 0),
          cacheHitRequests: Math.max(0, Number(row.cache_hit_requests) || 0),
          requestCount: Math.max(0, Number(row.request_count) || 0),
        };
      }
    } catch {
      // Table may not exist yet on very old schemas/limited mocks; token totals remain valid.
    }

    return {
      dateKey,
      totalPromptTokens,
      totalOutputTokens,
      totalCachedTokens,
      requestCount,
      byModel,
      ...(Object.keys(byTier).length > 0 ? { byTier } : {}),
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
