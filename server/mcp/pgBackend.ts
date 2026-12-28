import { Pool } from 'pg';
import {
  ALL_MCP_DOMAINS,
  ALL_MCP_SCOPES,
  DEFAULT_MCP_POLICIES,
  type McpApprovalEntry,
  type McpApprovalStatus,
  type McpAuditLogEntry,
  type McpAuditStatus,
  type McpClientPendingOp,
  type McpDomainId,
  type McpPermissionMode,
  type McpPolicyMap,
  type McpScope,
  type McpStoreData,
  type McpTokenRecord,
  type McpWorkspaceSnapshot,
} from './types';

export interface PgQueryResult<Row = Record<string, unknown>> {
  rows: Row[];
  rowCount?: number | null;
}

export interface PgClientLike {
  query<Row = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<PgQueryResult<Row>>;
  release(): void;
}

export interface PgPoolLike {
  query<Row = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<PgQueryResult<Row>>;
  connect(): Promise<PgClientLike>;
  end(): Promise<void>;
  on?(event: string, listener: (err: Error) => void): unknown;
}

export interface McpPostgresBackendOptions {
  connectionString?: string;
  env?: NodeJS.ProcessEnv;
  pool?: PgPoolLike;
  maxConnections?: number;
}

export const MCP_POSTGRES_MIGRATIONS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS mcp_tokens (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    prefix TEXT NOT NULL DEFAULT '',
    token_hash TEXT NOT NULL UNIQUE,
    scopes JSONB NOT NULL DEFAULT '[]'::jsonb,
    expires_at TIMESTAMPTZ NULL,
    last_used_at TIMESTAMPTZ NULL,
    revoked_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE mcp_tokens ADD COLUMN IF NOT EXISTS prefix TEXT NOT NULL DEFAULT ''`,
  `CREATE INDEX IF NOT EXISTS idx_mcp_tokens_hash ON mcp_tokens (token_hash)`,

  `CREATE TABLE IF NOT EXISTS mcp_policies (
    domain TEXT PRIMARY KEY,
    policy TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS mcp_approvals (
    id TEXT PRIMARY KEY,
    client_label TEXT NOT NULL,
    tool_name TEXT NOT NULL,
    args_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    summary TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    result_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    resolved_at TIMESTAMPTZ NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_mcp_approvals_status_created ON mcp_approvals (status, created_at DESC)`,

  `CREATE TABLE IF NOT EXISTS mcp_logs (
    id TEXT PRIMARY KEY,
    client_label TEXT NOT NULL,
    tool_name TEXT NOT NULL,
    status TEXT NOT NULL,
    receipt_id TEXT NULL,
    payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE mcp_logs ADD COLUMN IF NOT EXISTS payload_json JSONB NOT NULL DEFAULT '{}'::jsonb`,
  `CREATE INDEX IF NOT EXISTS idx_mcp_logs_created_at ON mcp_logs (created_at DESC)`,

  `CREATE TABLE IF NOT EXISTS mcp_state (
    key TEXT PRIMARY KEY,
    payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS mcp_snapshot_revision (
    id SMALLINT PRIMARY KEY CHECK (id = 1),
    revision BIGINT NOT NULL DEFAULT 0
  )`,
  `INSERT INTO mcp_snapshot_revision (id, revision) VALUES (1, 0) ON CONFLICT (id) DO NOTHING`,
];

const VALID_DOMAINS = new Set<string>(ALL_MCP_DOMAINS);
const VALID_SCOPES = new Set<string>(ALL_MCP_SCOPES);
const VALID_APPROVAL_STATUSES = new Set<string>([
  'pending',
  'approved',
  'rejected',
  'expired',
  'executed',
  'uncertain',
  'failed',
]);
const VALID_AUDIT_STATUSES = new Set<string>([
  'allowed',
  'pending_approval',
  'approved_executed',
  'rejected',
  'denied',
  'failed',
  'undone',
]);

function isValidPermissionMode(value: unknown): value is McpPermissionMode {
  return value === 'allow' || value === 'ask' || value === 'deny';
}

function toIsoString(value: unknown): string | undefined {
  if (value == null) return undefined;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? undefined : value.toISOString();
  }
  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }
  return undefined;
}

function parseJsonField<T>(value: unknown, fallback: T): T {
  if (value == null) return fallback;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  if (typeof value === 'object') {
    return value as T;
  }
  return fallback;
}

const INSECURE_SSL_MODES = new Set(['disable', 'no-verify', 'allow', 'prefer']);

export function resolvePgSslConfig(
  connectionString: string,
  env: NodeJS.ProcessEnv = process.env,
): false | { rejectUnauthorized: boolean } {
  const isProduction = (env.NODE_ENV || '').trim().toLowerCase() === 'production';
  const pgSslMode = (env.PGSSLMODE || '').trim().toLowerCase();

  let parsedUrl: URL | null = null;
  try {
    parsedUrl = new URL(connectionString);
  } catch {
    parsedUrl = null;
  }

  const querySslMode = (parsedUrl?.searchParams.get('sslmode') || '').trim().toLowerCase();
  const host = (parsedUrl?.hostname || '').trim().toLowerCase();
  const isLocalHost =
    host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';

  const rejectUnauthorizedRaw = (env.DATABASE_SSL_REJECT_UNAUTHORIZED || '').trim().toLowerCase();
  const wantsInsecure = rejectUnauthorizedRaw === 'false';

  if (INSECURE_SSL_MODES.has(pgSslMode) || INSECURE_SSL_MODES.has(querySslMode)) {
    if (isProduction && !isLocalHost) {
      const source = querySslMode ? `sslmode=${querySslMode}` : `PGSSLMODE=${pgSslMode}`;
      throw new Error(
        `Refusing to weaken or disable TLS for non-localhost Postgres connection in production (${source}).`,
      );
    }
    if (pgSslMode === 'disable' || querySslMode === 'disable') {
      return false;
    }
  }

  if (wantsInsecure && isProduction && !isLocalHost) {
    throw new Error(
      'Refusing to disable Postgres TLS certificate verification (DATABASE_SSL_REJECT_UNAUTHORIZED=false) in production.',
    );
  }

  const rejectUnauthorized =
    !wantsInsecure && pgSslMode !== 'no-verify' && querySslMode !== 'no-verify';

  if (
    pgSslMode === 'require' ||
    pgSslMode === 'verify-ca' ||
    pgSslMode === 'verify-full' ||
    querySslMode === 'require' ||
    querySslMode === 'verify-ca' ||
    querySslMode === 'verify-full' ||
    querySslMode === 'no-verify' ||
    pgSslMode === 'no-verify'
  ) {
    return { rejectUnauthorized };
  }

  if (isLocalHost) {
    return false;
  }

  // Hosted Postgres providers (e.g. Render, Neon, Supabase) require verified TLS by default.
  return { rejectUnauthorized };
}

/**
 * Returns a sanitized `pg` Pool config where query-string SSL parameters
 * (`sslmode`, `sslcert`, `sslkey`, `sslrootcert`, `uselibpqcompat`) are stripped
 * so `pg-connection-string` cannot silently override the explicit `ssl` policy.
 */
export function buildSafePgPoolConfig(
  connectionString: string,
  env: NodeJS.ProcessEnv = process.env,
): { connectionString: string; ssl: false | { rejectUnauthorized: boolean } } {
  const ssl = resolvePgSslConfig(connectionString, env);
  let sanitized = connectionString;
  try {
    const parsed = new URL(connectionString);
    for (const param of ['sslmode', 'sslcert', 'sslkey', 'sslrootcert', 'uselibpqcompat']) {
      parsed.searchParams.delete(param);
    }
    sanitized = parsed.toString();
  } catch {
    sanitized = connectionString;
  }
  return { connectionString: sanitized, ssl };
}

export class McpPostgresBackend {
  private readonly pool: PgPoolLike;
  private readonly ownsPool: boolean;
  private initialized = false;
  private revision: string | null = null;

  constructor(options: McpPostgresBackendOptions) {
    const env = options.env ?? process.env;
    if (options.pool) {
      this.pool = options.pool;
      this.ownsPool = false;
      return;
    }

    const connectionString = (options.connectionString || '').trim();
    if (!connectionString) {
      throw new Error('McpPostgresBackend requires a non-empty DATABASE_URL or injected pool.');
    }

    const safePgConfig = buildSafePgPoolConfig(connectionString, env);
    const pool = new Pool({
      ...safePgConfig,
      max: options.maxConnections ?? 5,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });

    // Prevent unhandled 'error' events when managed DB instances restart or sleep
    pool.on('error', (err) => {
      console.error('[META MCP Postgres] Idle client error:', err.message);
    });

    this.pool = pool;
    this.ownsPool = true;
  }

  public isInitialized(): boolean {
    return this.initialized;
  }

  public async migrate(): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      for (const ddl of MCP_POSTGRES_MIGRATIONS) {
        await client.query(ddl);
      }
      await client.query('COMMIT');
      this.initialized = true;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback error when connection already dropped
      }
      throw err;
    } finally {
      client.release();
    }
  }

  public async loadSnapshot(defaultData: McpStoreData): Promise<McpStoreData> {
    if (!this.initialized) {
      await this.migrate();
    }

    // Read all tables and the version from one MVCC snapshot.
    const client = await this.pool.connect();
    let results: PgQueryResult[];
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      results = [
        await client.query(
          `SELECT id, label, prefix, token_hash, scopes, expires_at, last_used_at, revoked_at, created_at
           FROM mcp_tokens
           ORDER BY created_at DESC`,
        ),
        await client.query(
          `SELECT domain, policy, updated_at
           FROM mcp_policies`,
        ),
        await client.query(
          `SELECT id, client_label, tool_name, args_json, summary, status, result_json, created_at, expires_at, resolved_at
           FROM mcp_approvals
           ORDER BY created_at DESC, id`,
        ),
        await client.query(
          `SELECT id, client_label, tool_name, status, receipt_id, payload_json, created_at
           FROM mcp_logs
           ORDER BY created_at DESC
           LIMIT 200`,
        ),
        await client.query(
          `SELECT key, payload_json, updated_at
           FROM mcp_state`,
        ),
        await client.query('SELECT revision::text AS revision FROM mcp_snapshot_revision WHERE id = 1'),
      ];
      await client.query('COMMIT');
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch { /* connection may be lost */ }
      throw err;
    } finally {
      client.release();
    }
    const [tokensRes, policiesRes, approvalsRes, logsRes, stateRes, revisionRes] = results;
    const revision = revisionRes.rows[0]?.revision;
    if (typeof revision !== 'string' || !/^\d+$/.test(revision)) {
      throw new Error('Invalid MCP snapshot revision');
    }
    this.revision = revision;

    const tokens: McpTokenRecord[] = tokensRes.rows
      .map((row): McpTokenRecord | null => {
        const id = typeof row.id === 'string' ? row.id : '';
        const tokenHash = typeof row.token_hash === 'string' ? row.token_hash : '';
        if (!id || !tokenHash) return null;

        const rawScopes = parseJsonField<unknown[]>(row.scopes, []);
        const scopes = Array.isArray(rawScopes)
          ? rawScopes.filter((s): s is McpScope => typeof s === 'string' && VALID_SCOPES.has(s))
          : [];

        return {
          id,
          label: typeof row.label === 'string' && row.label ? row.label : 'MCP Client',
          prefix: typeof row.prefix === 'string' ? row.prefix : '',
          tokenHash,
          scopes,
          createdAt: toIsoString(row.created_at) ?? defaultData.updatedAt,
          ...(toIsoString(row.last_used_at) ? { lastUsedAt: toIsoString(row.last_used_at) } : {}),
          ...(toIsoString(row.expires_at) ? { expiresAt: toIsoString(row.expires_at) } : {}),
          ...(toIsoString(row.revoked_at) ? { revokedAt: toIsoString(row.revoked_at) } : {}),
        };
      })
      .filter((item): item is McpTokenRecord => item !== null);

    const policies: McpPolicyMap = { ...DEFAULT_MCP_POLICIES };
    for (const row of policiesRes.rows) {
      const domain = typeof row.domain === 'string' ? row.domain : '';
      if (VALID_DOMAINS.has(domain) && isValidPermissionMode(row.policy)) {
        policies[domain as McpDomainId] = row.policy;
      }
    }

    const approvals: McpApprovalEntry[] = approvalsRes.rows
      .map((row): McpApprovalEntry | null => {
        const id = typeof row.id === 'string' ? row.id : '';
        const toolName = typeof row.tool_name === 'string' ? row.tool_name : '';
        if (!id || !toolName) return null;

        const statusRaw = typeof row.status === 'string' ? row.status : 'pending';
        const status: McpApprovalStatus = VALID_APPROVAL_STATUSES.has(statusRaw)
          ? (statusRaw as McpApprovalStatus)
          : 'pending';

        const args = parseJsonField<Record<string, unknown>>(row.args_json, {});
        const meta = parseJsonField<Record<string, unknown>>(row.result_json, {});
        const domainRaw = typeof meta.domain === 'string' ? meta.domain : 'routine_write';
        const domain: McpDomainId = VALID_DOMAINS.has(domainRaw)
          ? (domainRaw as McpDomainId)
          : 'routine_write';
        const scopeRaw = typeof meta.requiredScope === 'string' ? meta.requiredScope : 'routine:write';
        const requiredScope: McpScope = VALID_SCOPES.has(scopeRaw)
          ? (scopeRaw as McpScope)
          : 'routine:write';

        const summary = typeof row.summary === 'string' ? row.summary : '';
        const previewObj =
          meta.preview && typeof meta.preview === 'object'
            ? (meta.preview as McpApprovalEntry['preview'])
            : {
                summary,
                domain,
                toolName,
              };

        const createdAt = toIsoString(row.created_at) ?? defaultData.updatedAt;
        const expiresAt = toIsoString(row.expires_at) ?? createdAt;
        const resolvedAt = toIsoString(row.resolved_at);

        return {
          id,
          status,
          toolName,
          domain,
          requiredScope,
          tokenId: typeof meta.tokenId === 'string' ? meta.tokenId : 'unknown',
          tokenLabel: typeof row.client_label === 'string' ? row.client_label : 'MCP Client',
          args,
          preview: previewObj,
          createdAt,
          expiresAt,
          ...(resolvedAt ? { resolvedAt } : {}),
          ...(typeof meta.rejectionReason === 'string'
            ? { rejectionReason: meta.rejectionReason }
            : {}),
          ...(meta.receipt && typeof meta.receipt === 'object'
            ? { receipt: meta.receipt as McpApprovalEntry['receipt'] }
            : {}),
          ...(typeof meta.auditLogId === 'string' ? { auditLogId: meta.auditLogId } : {}),
          ...(typeof meta.error === 'string' ? { error: meta.error } : {}),
        };
      })
      .filter((item): item is McpApprovalEntry => item !== null);

    const auditLogs: McpAuditLogEntry[] = logsRes.rows
      .map((row): McpAuditLogEntry | null => {
        const id = typeof row.id === 'string' ? row.id : '';
        const toolName = typeof row.tool_name === 'string' ? row.tool_name : '';
        if (!id || !toolName) return null;

        const statusRaw = typeof row.status === 'string' ? row.status : 'allowed';
        const status: McpAuditStatus = VALID_AUDIT_STATUSES.has(statusRaw)
          ? (statusRaw as McpAuditStatus)
          : 'allowed';

        const payload = parseJsonField<Record<string, unknown>>(row.payload_json, {});
        const domainRaw = typeof payload.domain === 'string' ? payload.domain : 'routine_read';
        const domain: McpDomainId = VALID_DOMAINS.has(domainRaw)
          ? (domainRaw as McpDomainId)
          : 'routine_read';

        return {
          id,
          requestId: typeof payload.requestId === 'string' ? payload.requestId : id,
          toolName,
          domain,
          status,
          tokenId: typeof payload.tokenId === 'string' ? payload.tokenId : 'unknown',
          tokenLabel: typeof row.client_label === 'string' ? row.client_label : 'MCP Client',
          summary: typeof payload.summary === 'string' ? payload.summary : '',
          ...(typeof payload.approvalId === 'string' ? { approvalId: payload.approvalId } : {}),
          ...(payload.receipt && typeof payload.receipt === 'object'
            ? { receipt: payload.receipt as McpAuditLogEntry['receipt'] }
            : {}),
          ...(payload.undoPayload && typeof payload.undoPayload === 'object'
            ? { undoPayload: payload.undoPayload as McpAuditLogEntry['undoPayload'] }
            : {}),
          ...(typeof payload.undoneAt === 'string' ? { undoneAt: payload.undoneAt } : {}),
          createdAt: toIsoString(row.created_at) ?? defaultData.updatedAt,
        };
      })
      .filter((item): item is McpAuditLogEntry => item !== null);

    let workspace: McpWorkspaceSnapshot = defaultData.workspace;
    let pendingClientOps: McpClientPendingOp[] = defaultData.pendingClientOps;
    let toolOverrides: Record<string, McpPermissionMode> = {};
    let updatedAt = defaultData.updatedAt;

    for (const row of stateRes.rows) {
      const key = typeof row.key === 'string' ? row.key : '';
      if (key === 'workspace') {
        const ws = parseJsonField<Partial<McpWorkspaceSnapshot>>(row.payload_json, {});
        workspace = {
          ...defaultData.workspace,
          ...ws,
        };
      } else if (key === 'pending_client_ops') {
        const ops = parseJsonField<unknown>(row.payload_json, []);
        if (Array.isArray(ops)) {
          pendingClientOps = ops as McpClientPendingOp[];
        } else if (ops && typeof ops === 'object' && Array.isArray((ops as { items?: unknown[] }).items)) {
          pendingClientOps = (ops as { items: McpClientPendingOp[] }).items;
        }
      } else if (key === 'tool_overrides') {
        const rawOverrides = parseJsonField<Record<string, unknown>>(row.payload_json, {});
        for (const [toolKey, mode] of Object.entries(rawOverrides)) {
          if (typeof toolKey === 'string' && toolKey.trim() && isValidPermissionMode(mode)) {
            toolOverrides[toolKey.trim()] = mode;
          }
        }
      } else if (key === 'store_meta') {
        const meta = parseJsonField<{ updatedAt?: string }>(row.payload_json, {});
        if (typeof meta.updatedAt === 'string' && meta.updatedAt.trim()) {
          updatedAt = meta.updatedAt.trim();
        }
      }
    }

    return {
      version: 1,
      tokens,
      policies,
      toolOverrides,
      approvals,
      auditLogs,
      workspace,
      pendingClientOps,
      updatedAt,
    };
  }

  public async saveSnapshot(data: McpStoreData): Promise<void> {
    if (!this.initialized) {
      await this.migrate();
    }
    if (this.revision === null) throw new Error('MCP snapshot must be loaded before writing');

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      // The guarded update locks the revision row until commit. Stale writers
      // fail before modifying any domain tables, including destructive deletes.
      const nextRevision = await client.query<{ revision: string }>(
        'UPDATE mcp_snapshot_revision SET revision = revision + 1 WHERE id = 1 AND revision = $1::bigint RETURNING revision::text AS revision',
        [this.revision],
      );
      if (nextRevision.rows.length !== 1) throw new Error('MCP snapshot version conflict');

      // 1. Sync mcp_tokens
      const tokenIds = data.tokens.map((t) => t.id);
      for (const token of data.tokens) {
        await client.query(
          `INSERT INTO mcp_tokens (id, label, prefix, token_hash, scopes, expires_at, last_used_at, revoked_at, created_at)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9)
           ON CONFLICT (id) DO UPDATE SET
             label = EXCLUDED.label,
             prefix = EXCLUDED.prefix,
             token_hash = EXCLUDED.token_hash,
             scopes = EXCLUDED.scopes,
             expires_at = EXCLUDED.expires_at,
             last_used_at = EXCLUDED.last_used_at,
             revoked_at = EXCLUDED.revoked_at`,
          [
            token.id,
            token.label,
            token.prefix,
            token.tokenHash,
            JSON.stringify(token.scopes),
            token.expiresAt ?? null,
            token.lastUsedAt ?? null,
            token.revokedAt ?? null,
            token.createdAt,
          ],
        );
      }
      if (tokenIds.length > 0) {
        await client.query('DELETE FROM mcp_tokens WHERE NOT (id = ANY($1::text[]))', [tokenIds]);
      } else {
        await client.query('DELETE FROM mcp_tokens');
      }

      // 2. Sync mcp_policies
      for (const domain of ALL_MCP_DOMAINS) {
        const mode = data.policies[domain] ?? DEFAULT_MCP_POLICIES[domain];
        await client.query(
          `INSERT INTO mcp_policies (domain, policy, updated_at)
           VALUES ($1, $2, $3)
           ON CONFLICT (domain) DO UPDATE SET
             policy = EXCLUDED.policy,
             updated_at = EXCLUDED.updated_at`,
          [domain, mode, data.updatedAt],
        );
      }

      // 3. Sync mcp_approvals
      const approvalIds = data.approvals.map((a) => a.id);
      for (const approval of data.approvals) {
        const resultMeta = {
          domain: approval.domain,
          requiredScope: approval.requiredScope,
          tokenId: approval.tokenId,
          preview: approval.preview,
          ...(approval.rejectionReason !== undefined
            ? { rejectionReason: approval.rejectionReason }
            : {}),
          ...(approval.receipt !== undefined ? { receipt: approval.receipt } : {}),
          ...(approval.auditLogId !== undefined ? { auditLogId: approval.auditLogId } : {}),
          ...(approval.error !== undefined ? { error: approval.error } : {}),
        };

        await client.query(
          `INSERT INTO mcp_approvals (id, client_label, tool_name, args_json, summary, status, result_json, created_at, expires_at, resolved_at)
           VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7::jsonb, $8, $9, $10)
           ON CONFLICT (id) DO UPDATE SET
             client_label = EXCLUDED.client_label,
             tool_name = EXCLUDED.tool_name,
             args_json = EXCLUDED.args_json,
             summary = EXCLUDED.summary,
             status = EXCLUDED.status,
             result_json = EXCLUDED.result_json,
             expires_at = EXCLUDED.expires_at,
             resolved_at = EXCLUDED.resolved_at`,
          [
            approval.id,
            approval.tokenLabel,
            approval.toolName,
            JSON.stringify(approval.args ?? {}),
            approval.preview?.summary ?? '',
            approval.status,
            JSON.stringify(resultMeta),
            approval.createdAt,
            approval.expiresAt,
            approval.resolvedAt ?? null,
          ],
        );
      }
      if (approvalIds.length > 0) {
        await client.query('DELETE FROM mcp_approvals WHERE NOT (id = ANY($1::text[]))', [
          approvalIds,
        ]);
      } else {
        await client.query('DELETE FROM mcp_approvals');
      }

      // 4. Sync mcp_logs
      const logIds = data.auditLogs.map((l) => l.id);
      for (const log of data.auditLogs) {
        const receiptObj =
          log.receipt && typeof log.receipt === 'object'
            ? (log.receipt as unknown as { requestId?: unknown; id?: unknown })
            : null;
        const receiptId =
          typeof receiptObj?.requestId === 'string' && receiptObj.requestId.trim()
            ? receiptObj.requestId.trim()
            : typeof receiptObj?.id === 'string' && receiptObj.id.trim()
              ? receiptObj.id.trim()
              : null;

        const payload = {
          requestId: log.requestId,
          domain: log.domain,
          tokenId: log.tokenId,
          summary: log.summary,
          ...(log.approvalId !== undefined ? { approvalId: log.approvalId } : {}),
          ...(log.receipt !== undefined ? { receipt: log.receipt } : {}),
          ...(log.undoPayload !== undefined ? { undoPayload: log.undoPayload } : {}),
          ...(log.undoneAt !== undefined ? { undoneAt: log.undoneAt } : {}),
        };

        await client.query(
          `INSERT INTO mcp_logs (id, client_label, tool_name, status, receipt_id, payload_json, created_at)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
           ON CONFLICT (id) DO UPDATE SET
             client_label = EXCLUDED.client_label,
             tool_name = EXCLUDED.tool_name,
             status = EXCLUDED.status,
             receipt_id = EXCLUDED.receipt_id,
             payload_json = EXCLUDED.payload_json`,
          [
            log.id,
            log.tokenLabel,
            log.toolName,
            log.status,
            receiptId,
            JSON.stringify(payload),
            log.createdAt,
          ],
        );
      }
      if (logIds.length > 0) {
        await client.query('DELETE FROM mcp_logs WHERE NOT (id = ANY($1::text[]))', [logIds]);
      } else {
        await client.query('DELETE FROM mcp_logs');
      }

      // 5. Sync mcp_state
      const stateEntries: Array<[string, unknown]> = [
        ['workspace', data.workspace],
        ['pending_client_ops', { items: data.pendingClientOps }],
        ['tool_overrides', data.toolOverrides],
        ['store_meta', { version: data.version, updatedAt: data.updatedAt }],
      ];

      for (const [key, payload] of stateEntries) {
        await client.query(
          `INSERT INTO mcp_state (key, payload_json, updated_at)
           VALUES ($1, $2::jsonb, $3)
           ON CONFLICT (key) DO UPDATE SET
             payload_json = EXCLUDED.payload_json,
             updated_at = EXCLUDED.updated_at`,
          [key, JSON.stringify(payload), data.updatedAt],
        );
      }

      await client.query('COMMIT');
      this.revision = nextRevision.rows[0].revision;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback error
      }
      throw err;
    } finally {
      client.release();
    }
  }

  public async close(): Promise<void> {
    if (this.ownsPool) {
      await this.pool.end();
    }
  }
}
