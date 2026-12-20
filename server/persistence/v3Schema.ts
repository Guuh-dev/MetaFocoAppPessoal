import type { PgPoolLike } from '../mcp/pgBackend';
import type { AutomationRule, AutomationRunRecord } from '../proactivity/scheduler';

export const V3_POSTGRES_MIGRATIONS: readonly string[] = [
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
  `CREATE INDEX IF NOT EXISTS idx_automation_runs_rule_id ON automation_runs (rule_id, executed_at DESC)`,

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
];

export interface V3BackupMetadata {
  id: string;
  sha256: string;
  byteSize: number;
  schemaVersion: number;
  createdAtIso: string;
}

export class V3PostgresRepository {
  constructor(private readonly pool: PgPoolLike) {}

  public async migrate(): Promise<void> {
    for (const sql of V3_POSTGRES_MIGRATIONS) {
      await this.pool.query(sql);
    }
  }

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

  public async recordBackupMetadata(meta: V3BackupMetadata): Promise<void> {
    await this.pool.query(
      `INSERT INTO backup_snapshots_meta (id, sha256, byte_size, schema_version, created_at)
       VALUES ($1, $2, $3, $4, $5::timestamptz)
       ON CONFLICT (id) DO NOTHING`,
      [meta.id, meta.sha256, meta.byteSize, meta.schemaVersion, meta.createdAtIso],
    );
  }
}
