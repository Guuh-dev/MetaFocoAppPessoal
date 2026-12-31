import { V3_DOMAIN_RECORD_STATEMENTS, withNeonRetry } from './v3Schema';
import type { PgPoolLike } from '../mcp/pgBackend';

// Kept as an exported alias for callers that apply the idempotent DDL directly.
// The same statements are tracked by versioned migration 5 in v3Schema.ts.
export const V3_DOMAIN_PG_MIGRATIONS: readonly string[] = V3_DOMAIN_RECORD_STATEMENTS;

export interface V3DomainRecord<T = Record<string, unknown>> {
  accountId: string;
  domain: string;
  recordId: string;
  payload: T;
  revision: number;
  updatedAtIso: string;
}

export interface SaveDomainRecordInput<T = Record<string, unknown>> {
  accountId: string;
  domain: string;
  recordId: string;
  payload: T;
  expectedRevision?: number;
}

export interface ListDomainRecordsInput {
  accountId: string;
  domain: string;
  limit?: number;
  offset?: number;
}

export interface DeleteDomainRecordInput {
  accountId: string;
  domain: string;
  recordId: string;
  expectedRevision?: number;
}

export interface JsonImportCandidate {
  recordId?: unknown;
  payload?: unknown;
  expectedRevision?: unknown;
}

export interface DryRunImportAction {
  index: number;
  recordId?: string;
  action: 'insert' | 'update' | 'skip_unchanged' | 'conflict' | 'invalid';
  currentRevision?: number;
  expectedRevision?: number;
  reason?: string;
}

export interface DryRunImportReport {
  dryRun: true;
  accountId: string;
  domain: string;
  total: number;
  valid: number;
  invalid: number;
  toInsert: number;
  toUpdate: number;
  unchanged: number;
  conflicts: number;
  errors: Array<{ index: number; recordId?: string; reason: string }>;
  actions: DryRunImportAction[];
}

export class DomainRevisionConflictError extends Error {
  public readonly code = 'DOMAIN_REVISION_CONFLICT';
  public readonly accountId: string;
  public readonly domain: string;
  public readonly recordId: string;
  public readonly expectedRevision: number;
  public readonly actualRevision: number | null;

  constructor(params: {
    accountId: string;
    domain: string;
    recordId: string;
    expectedRevision: number;
    actualRevision: number | null;
  }) {
    super(
      `Revision conflict for (${params.accountId}, ${params.domain}, ${params.recordId}): ` +
        `expected ${params.expectedRevision}, actual ${params.actualRevision ?? 'missing'}`,
    );
    this.name = 'DomainRevisionConflictError';
    this.accountId = params.accountId;
    this.domain = params.domain;
    this.recordId = params.recordId;
    this.expectedRevision = params.expectedRevision;
    this.actualRevision = params.actualRevision;
  }
}

interface RawDomainRow {
  account_id: string;
  domain: string;
  record_id: string;
  payload: unknown;
  revision: number | string;
  updated_at: unknown;
}

function assertNonEmptyId(value: string, label: string): string {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!normalized) {
    throw new Error(`${label} must be a non-empty string`);
  }
  return normalized;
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

function parsePayload<T>(raw: unknown): T {
  if (typeof raw === 'string') {
    return JSON.parse(raw) as T;
  }
  return raw as T;
}

function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${canonicalizeJson(obj[key])}`)
    .join(',')}}`;
}

function mapRow<T>(row: RawDomainRow): V3DomainRecord<T> {
  return {
    accountId: String(row.account_id),
    domain: String(row.domain),
    recordId: String(row.record_id),
    payload: parsePayload<T>(row.payload),
    revision: Number(row.revision),
    updatedAtIso: toIso(row.updated_at),
  };
}

export class V3DomainPgRepository {
  private readonly ownsPool: boolean;
  private migrated = false;

  constructor(
    private readonly pool: PgPoolLike,
    options?: { ownsPool?: boolean },
  ) {
    this.ownsPool = Boolean(options?.ownsPool);
  }

  public isMigrated(): boolean {
    return this.migrated;
  }

  /** Single-attempt liveness check bounded by a timeout, suitable for health endpoints. */
  public async ping(timeoutMs = 2000): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), Math.max(50, timeoutMs));
    });
    const probe = withNeonRetry(() => this.pool.query('SELECT 1 AS ok'), { maxAttempts: 1 })
      .then(() => true)
      .catch(() => false);
    try {
      return await Promise.race([probe, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * Executes idempotent DDL migrations for `v3_domain_records` and its lookup index.
   */
  public async migrate(): Promise<void> {
    for (const sql of V3_DOMAIN_PG_MIGRATIONS) {
      await withNeonRetry(() => this.pool.query(sql));
    }
    this.migrated = true;
  }

  public async close(): Promise<void> {
    if (this.ownsPool) {
      await this.pool.end();
    }
  }

  public async getRecord<T = Record<string, unknown>>(params: {
    accountId: string;
    domain: string;
    recordId: string;
  }): Promise<V3DomainRecord<T> | null> {
    const accountId = assertNonEmptyId(params.accountId, 'accountId');
    const domain = assertNonEmptyId(params.domain, 'domain');
    const recordId = assertNonEmptyId(params.recordId, 'recordId');

    const res = await this.pool.query<RawDomainRow>(
      `SELECT account_id, domain, record_id, payload, revision, updated_at
       FROM v3_domain_records
       WHERE account_id = $1 AND domain = $2 AND record_id = $3
       LIMIT 1`,
      [accountId, domain, recordId],
    );
    const row = res.rows[0];
    return row ? mapRow<T>(row) : null;
  }

  /**
   * Saves a domain record scoped by `(account_id, domain, record_id)`.
   * When `expectedRevision` is provided:
   * - `0` requires the record to not exist yet (insert-only).
   * - `> 0` requires the current stored revision to match `expectedRevision`.
   * Throws `DomainRevisionConflictError` if the optimistic concurrency check fails.
   */
  public async saveRecord<T = Record<string, unknown>>(
    input: SaveDomainRecordInput<T>,
  ): Promise<V3DomainRecord<T>> {
    const accountId = assertNonEmptyId(input.accountId, 'accountId');
    const domain = assertNonEmptyId(input.domain, 'domain');
    const recordId = assertNonEmptyId(input.recordId, 'recordId');
    const serialized = JSON.stringify(input.payload);
    if (serialized === undefined) {
      throw new Error('payload must be JSON-serializable');
    }

    if (input.expectedRevision === undefined) {
      const res = await this.pool.query<RawDomainRow>(
        `INSERT INTO v3_domain_records (account_id, domain, record_id, payload, revision, updated_at)
         VALUES ($1, $2, $3, $4::jsonb, 1, NOW())
         ON CONFLICT (account_id, domain, record_id) DO UPDATE SET
           payload = EXCLUDED.payload,
           revision = v3_domain_records.revision + 1,
           updated_at = NOW()
         RETURNING account_id, domain, record_id, payload, revision, updated_at`,
        [accountId, domain, recordId, serialized],
      );
      return mapRow<T>(res.rows[0]);
    }

    const expected = input.expectedRevision;
    if (!Number.isInteger(expected) || expected < 0) {
      throw new Error('expectedRevision must be a non-negative integer');
    }

    if (expected === 0) {
      const res = await this.pool.query<RawDomainRow>(
        `INSERT INTO v3_domain_records (account_id, domain, record_id, payload, revision, updated_at)
         VALUES ($1, $2, $3, $4::jsonb, 1, NOW())
         ON CONFLICT (account_id, domain, record_id) DO NOTHING
         RETURNING account_id, domain, record_id, payload, revision, updated_at`,
        [accountId, domain, recordId, serialized],
      );
      if (res.rows[0]) {
        return mapRow<T>(res.rows[0]);
      }
      const current = await this.getRecord({ accountId, domain, recordId });
      throw new DomainRevisionConflictError({
        accountId,
        domain,
        recordId,
        expectedRevision: 0,
        actualRevision: current?.revision ?? null,
      });
    }

    const res = await this.pool.query<RawDomainRow>(
      `UPDATE v3_domain_records
       SET payload = $4::jsonb,
           revision = revision + 1,
           updated_at = NOW()
       WHERE account_id = $1 AND domain = $2 AND record_id = $3 AND revision = $5
       RETURNING account_id, domain, record_id, payload, revision, updated_at`,
      [accountId, domain, recordId, serialized, expected],
    );
    if (res.rows[0]) {
      return mapRow<T>(res.rows[0]);
    }
    const current = await this.getRecord({ accountId, domain, recordId });
    throw new DomainRevisionConflictError({
      accountId,
      domain,
      recordId,
      expectedRevision: expected,
      actualRevision: current?.revision ?? null,
    });
  }

  public async listRecords<T = Record<string, unknown>>(
    input: ListDomainRecordsInput,
  ): Promise<V3DomainRecord<T>[]> {
    const accountId = assertNonEmptyId(input.accountId, 'accountId');
    const domain = assertNonEmptyId(input.domain, 'domain');
    const safeLimit = Math.max(1, Math.min(1000, Math.round(input.limit ?? 500)));
    const safeOffset = Math.max(0, Math.round(input.offset ?? 0));

    const res = await this.pool.query<RawDomainRow>(
      `SELECT account_id, domain, record_id, payload, revision, updated_at
       FROM v3_domain_records
       WHERE account_id = $1 AND domain = $2
       ORDER BY updated_at DESC, record_id ASC
       LIMIT $3 OFFSET $4`,
      [accountId, domain, safeLimit, safeOffset],
    );
    return res.rows.map((row) => mapRow<T>(row));
  }

  public async deleteRecord(input: DeleteDomainRecordInput): Promise<boolean> {
    const accountId = assertNonEmptyId(input.accountId, 'accountId');
    const domain = assertNonEmptyId(input.domain, 'domain');
    const recordId = assertNonEmptyId(input.recordId, 'recordId');

    if (input.expectedRevision === undefined) {
      const res = await this.pool.query(
        `DELETE FROM v3_domain_records
         WHERE account_id = $1 AND domain = $2 AND record_id = $3`,
        [accountId, domain, recordId],
      );
      return (res.rowCount ?? 0) > 0;
    }

    const expected = input.expectedRevision;
    if (!Number.isInteger(expected) || expected < 1) {
      throw new Error('expectedRevision must be a positive integer for delete');
    }

    const res = await this.pool.query(
      `DELETE FROM v3_domain_records
       WHERE account_id = $1 AND domain = $2 AND record_id = $3 AND revision = $4`,
      [accountId, domain, recordId, expected],
    );
    if ((res.rowCount ?? 0) > 0) {
      return true;
    }
    const current = await this.getRecord({ accountId, domain, recordId });
    if (!current) {
      return false;
    }
    throw new DomainRevisionConflictError({
      accountId,
      domain,
      recordId,
      expectedRevision: expected,
      actualRevision: current.revision,
    });
  }

  /**
   * Performs a strictly read-only dry-run validation and diff of a JSON import batch
   * against the existing rows for `(accountId, domain)`. Never mutates the database.
   */
  public async dryRunJsonImport(params: {
    accountId: string;
    domain: string;
    records: readonly JsonImportCandidate[];
  }): Promise<DryRunImportReport> {
    const accountId = assertNonEmptyId(params.accountId, 'accountId');
    const domain = assertNonEmptyId(params.domain, 'domain');

    const existingRows = await this.listRecords({ accountId, domain, limit: 1000 });
    const existingById = new Map(existingRows.map((row) => [row.recordId, row]));

    const actions: DryRunImportAction[] = [];
    const errors: Array<{ index: number; recordId?: string; reason: string }> = [];
    const seenIds = new Set<string>();

    let valid = 0;
    let invalid = 0;
    let toInsert = 0;
    let toUpdate = 0;
    let unchanged = 0;
    let conflicts = 0;

    for (let index = 0; index < params.records.length; index++) {
      const candidate = params.records[index];
      const recordId =
        candidate && typeof candidate.recordId === 'string' ? candidate.recordId.trim() : '';

      if (!recordId) {
        invalid += 1;
        const reason = 'missing or invalid recordId';
        errors.push({ index, reason });
        actions.push({ index, action: 'invalid', reason });
        continue;
      }

      if (seenIds.has(recordId)) {
        invalid += 1;
        const reason = `duplicate recordId in import batch: ${recordId}`;
        errors.push({ index, recordId, reason });
        actions.push({ index, recordId, action: 'invalid', reason });
        continue;
      }
      seenIds.add(recordId);

      if (
        !candidate ||
        candidate.payload === null ||
        typeof candidate.payload !== 'object' ||
        Array.isArray(candidate.payload)
      ) {
        invalid += 1;
        const reason = 'payload must be a non-null JSON object';
        errors.push({ index, recordId, reason });
        actions.push({ index, recordId, action: 'invalid', reason });
        continue;
      }

      let candidateCanonical: string;
      try {
        candidateCanonical = canonicalizeJson(candidate.payload);
      } catch {
        invalid += 1;
        const reason = 'payload is not JSON-serializable';
        errors.push({ index, recordId, reason });
        actions.push({ index, recordId, action: 'invalid', reason });
        continue;
      }

      const expectedRevision =
        candidate.expectedRevision === undefined ? undefined : Number(candidate.expectedRevision);
      if (
        expectedRevision !== undefined &&
        (!Number.isInteger(expectedRevision) || expectedRevision < 0)
      ) {
        invalid += 1;
        const reason = 'expectedRevision must be a non-negative integer';
        errors.push({ index, recordId, reason });
        actions.push({ index, recordId, action: 'invalid', reason });
        continue;
      }

      valid += 1;
      const existing = existingById.get(recordId);

      if (!existing) {
        if (expectedRevision !== undefined && expectedRevision > 0) {
          conflicts += 1;
          actions.push({
            index,
            recordId,
            action: 'conflict',
            expectedRevision,
            reason: `expected revision ${expectedRevision}, record does not exist`,
          });
          continue;
        }
        toInsert += 1;
        actions.push({
          index,
          recordId,
          action: 'insert',
          ...(expectedRevision !== undefined ? { expectedRevision } : {}),
        });
        continue;
      }

      if (expectedRevision !== undefined && expectedRevision !== existing.revision) {
        conflicts += 1;
        actions.push({
          index,
          recordId,
          action: 'conflict',
          currentRevision: existing.revision,
          expectedRevision,
          reason: `expected revision ${expectedRevision}, actual ${existing.revision}`,
        });
        continue;
      }

      if (canonicalizeJson(existing.payload) === candidateCanonical) {
        unchanged += 1;
        actions.push({
          index,
          recordId,
          action: 'skip_unchanged',
          currentRevision: existing.revision,
        });
      } else {
        toUpdate += 1;
        actions.push({
          index,
          recordId,
          action: 'update',
          currentRevision: existing.revision,
          ...(expectedRevision !== undefined ? { expectedRevision } : {}),
        });
      }
    }

    return {
      dryRun: true,
      accountId,
      domain,
      total: params.records.length,
      valid,
      invalid,
      toInsert,
      toUpdate,
      unchanged,
      conflicts,
      errors,
      actions,
    };
  }
}

export default V3DomainPgRepository;
