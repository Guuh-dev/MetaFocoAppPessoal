import { Pool } from 'pg';
import type { PgPoolLike } from '../mcp/pgBackend';
import { AtomicJsonStore } from './jsonFileStore';
import {
  DomainRevisionConflictError,
  V3DomainPgRepository,
  type DryRunImportReport,
  type JsonImportCandidate,
  type V3DomainRecord,
} from './v3DomainPgRepository';

export { DomainRevisionConflictError };
export type { DryRunImportReport, JsonImportCandidate, V3DomainRecord };

export const V3_UNIFIED_DOMAINS = [
  'finance',
  'study',
  'dev',
  'business',
  'health',
  'objectives',
  'rpg',
  'discovery',
] as const;

export type V3UnifiedDomain = (typeof V3_UNIFIED_DOMAINS)[number];

const DOMAIN_SET = new Set<string>(V3_UNIFIED_DOMAINS);
const DEFAULT_SNAPSHOT_RECORD_ID = '__domain_state__';

export class ProductionPersistenceRequiredError extends Error {
  public readonly code = 'PRODUCTION_DATABASE_URL_REQUIRED';

  constructor(
    message = 'DATABASE_URL is required when NODE_ENV=production. Silent fallback to temporary JSON storage is disabled.',
  ) {
    super(message);
    this.name = 'ProductionPersistenceRequiredError';
  }
}

export class InvalidUnifiedDomainError extends Error {
  public readonly code = 'INVALID_UNIFIED_DOMAIN';
  public readonly domain: string;

  constructor(domain: string) {
    super(
      `Unsupported v3 unified domain "${domain}". Allowed domains: ${V3_UNIFIED_DOMAINS.join(', ')}.`,
    );
    this.name = 'InvalidUnifiedDomainError';
    this.domain = domain;
  }
}

export function isV3UnifiedDomain(value: string): value is V3UnifiedDomain {
  return DOMAIN_SET.has(value);
}

export function assertValidUnifiedDomain(domain: string): V3UnifiedDomain {
  const normalized = typeof domain === 'string' ? domain.trim() : '';
  if (!isV3UnifiedDomain(normalized)) {
    throw new InvalidUnifiedDomainError(normalized);
  }
  return normalized;
}

function assertStrictAccountId(accountId: string): string {
  const normalized = typeof accountId === 'string' ? accountId.trim() : '';
  if (!normalized) {
    throw new Error('accountId must be a non-empty string');
  }
  if (normalized === '*' || normalized.toLowerCase() === 'all') {
    throw new Error('accountId cannot be a wildcard scope');
  }
  return normalized;
}

export interface PersistenceConfigCheck {
  mode: 'postgres' | 'unconfigured_non_production';
  isProduction: boolean;
  databaseUrl?: string;
}

/**
 * Verifies persistence configuration with fail-closed semantics in production.
 * Throws `ProductionPersistenceRequiredError` whenever `NODE_ENV=production`
 * and `DATABASE_URL` is absent or empty.
 */
export function assertPersistenceConfig(
  env: NodeJS.ProcessEnv = process.env,
): PersistenceConfigCheck {
  const isProduction = (env.NODE_ENV ?? '').trim().toLowerCase() === 'production';
  const databaseUrl = (env.DATABASE_URL ?? '').trim();

  if (isProduction && !databaseUrl) {
    throw new ProductionPersistenceRequiredError();
  }

  if (databaseUrl) {
    return { mode: 'postgres', isProduction, databaseUrl };
  }

  return { mode: 'unconfigured_non_production', isProduction };
}

export interface BridgeSaveInput<T = Record<string, unknown>> {
  accountId: string;
  domain: V3UnifiedDomain;
  recordId: string;
  payload: T;
  expectedRevision?: number;
}

export interface BridgeGetInput {
  accountId: string;
  domain: V3UnifiedDomain;
  recordId: string;
}

export interface BridgeListInput {
  accountId: string;
  domain: V3UnifiedDomain;
  limit?: number;
  offset?: number;
}

export interface BridgeDeleteInput {
  accountId: string;
  domain: V3UnifiedDomain;
  recordId: string;
  expectedRevision?: number;
}

export interface BridgeSnapshotSaveInput<T = Record<string, unknown>> {
  accountId: string;
  domain: V3UnifiedDomain;
  state: T;
  expectedRevision?: number;
}

export interface V3UnifiedApiBridgeOptions {
  repository?: V3DomainPgRepository;
  pool?: PgPoolLike;
  connectionString?: string;
  env?: NodeJS.ProcessEnv;
  ownsPool?: boolean;
  maxConnections?: number;
}

/**
 * Unified PostgreSQL runtime persistence bridge for all v3 domains.
 * Enforces:
 * - Allowed domain allowlist (`V3_UNIFIED_DOMAINS`)
 * - Strict non-empty, non-wildcard `account_id` isolation on every operation
 * - Optimistic concurrency revision checks via `V3DomainPgRepository`
 * - Fail-closed check when `NODE_ENV=production` lacks `DATABASE_URL`
 */
export class V3UnifiedApiBridge {
  private readonly repo: V3DomainPgRepository;
  private migratePromise: Promise<void> | null = null;

  constructor(repo: V3DomainPgRepository) {
    this.repo = repo;
  }

  public get repository(): V3DomainPgRepository {
    return this.repo;
  }

  public isMigrated(): boolean {
    return this.repo.isMigrated();
  }

  /** Lightweight liveness probe used by the health endpoint. */
  public async ping(timeoutMs = 2000): Promise<boolean> {
    return this.repo.ping(timeoutMs);
  }

  /**
   * Builds a `V3UnifiedApiBridge` backed by PostgreSQL.
   * Never silently falls back to temporary JSON storage in production.
   */
  public static fromEnv(options: V3UnifiedApiBridgeOptions = {}): V3UnifiedApiBridge {
    if (options.repository) {
      return new V3UnifiedApiBridge(options.repository);
    }

    if (options.pool) {
      const repo = new V3DomainPgRepository(options.pool, {
        ownsPool: Boolean(options.ownsPool),
      });
      return new V3UnifiedApiBridge(repo);
    }

    const env = options.env ?? process.env;
    const explicitUrl = options.connectionString?.trim();
    const effectiveEnv: NodeJS.ProcessEnv = explicitUrl
      ? { ...env, DATABASE_URL: explicitUrl }
      : env;

    const config = assertPersistenceConfig(effectiveEnv);
    if (!config.databaseUrl) {
      throw new Error(
        'DATABASE_URL is not configured. Provide a PostgreSQL connection string or pool to initialize V3UnifiedApiBridge.',
      );
    }

    const pool = new Pool({
      connectionString: config.databaseUrl,
      max: options.maxConnections ?? 10,
    });
    const repo = new V3DomainPgRepository(pool as unknown as PgPoolLike, {
      ownsPool: true,
    });
    return new V3UnifiedApiBridge(repo);
  }

  public async migrate(): Promise<void> {
    if (!this.migratePromise) {
      this.migratePromise = this.repo.migrate().catch((err) => {
        this.migratePromise = null;
        throw err;
      });
    }
    await this.migratePromise;
  }

  private async ensureMigrated(): Promise<void> {
    if (!this.repo.isMigrated()) {
      await this.migrate();
    }
  }

  public async close(): Promise<void> {
    await this.repo.close();
  }

  public async getRecord<T = Record<string, unknown>>(
    input: BridgeGetInput,
  ): Promise<V3DomainRecord<T> | null> {
    const accountId = assertStrictAccountId(input.accountId);
    const domain = assertValidUnifiedDomain(input.domain);
    await this.ensureMigrated();
    return this.repo.getRecord<T>({
      accountId,
      domain,
      recordId: input.recordId,
    });
  }

  public async saveRecord<T = Record<string, unknown>>(
    input: BridgeSaveInput<T>,
  ): Promise<V3DomainRecord<T>> {
    const accountId = assertStrictAccountId(input.accountId);
    const domain = assertValidUnifiedDomain(input.domain);
    await this.ensureMigrated();
    return this.repo.saveRecord<T>({
      accountId,
      domain,
      recordId: input.recordId,
      payload: input.payload,
      expectedRevision: input.expectedRevision,
    });
  }

  public async listRecords<T = Record<string, unknown>>(
    input: BridgeListInput,
  ): Promise<V3DomainRecord<T>[]> {
    const accountId = assertStrictAccountId(input.accountId);
    const domain = assertValidUnifiedDomain(input.domain);
    await this.ensureMigrated();
    return this.repo.listRecords<T>({
      accountId,
      domain,
      limit: input.limit,
      offset: input.offset,
    });
  }

  public async deleteRecord(input: BridgeDeleteInput): Promise<boolean> {
    const accountId = assertStrictAccountId(input.accountId);
    const domain = assertValidUnifiedDomain(input.domain);
    await this.ensureMigrated();
    return this.repo.deleteRecord({
      accountId,
      domain,
      recordId: input.recordId,
      expectedRevision: input.expectedRevision,
    });
  }

  public async getDomainSnapshot<T = Record<string, unknown>>(params: {
    accountId: string;
    domain: V3UnifiedDomain;
  }): Promise<V3DomainRecord<T> | null> {
    return this.getRecord<T>({
      accountId: params.accountId,
      domain: params.domain,
      recordId: DEFAULT_SNAPSHOT_RECORD_ID,
    });
  }

  public async saveDomainSnapshot<T = Record<string, unknown>>(
    input: BridgeSnapshotSaveInput<T>,
  ): Promise<V3DomainRecord<T>> {
    return this.saveRecord<T>({
      accountId: input.accountId,
      domain: input.domain,
      recordId: DEFAULT_SNAPSHOT_RECORD_ID,
      payload: input.state,
      expectedRevision: input.expectedRevision,
    });
  }

  public async dryRunJsonImport(params: {
    accountId: string;
    domain: V3UnifiedDomain;
    records: readonly JsonImportCandidate[];
  }): Promise<DryRunImportReport> {
    const accountId = assertStrictAccountId(params.accountId);
    const domain = assertValidUnifiedDomain(params.domain);
    await this.ensureMigrated();
    return this.repo.dryRunJsonImport({
      accountId,
      domain,
      records: params.records,
    });
  }
}

export interface DomainStateAccessorOptions {
  bridge?: V3UnifiedApiBridge | null;
  dataDir?: string;
  env?: NodeJS.ProcessEnv;
}

export type DomainRouterOptions = DomainStateAccessorOptions;
export type DomainRouterInput = string | DomainRouterOptions | undefined;

export function normalizeDomainRouterOptions(input?: DomainRouterInput): DomainRouterOptions {
  if (typeof input === 'string') {
    return { dataDir: input };
  }
  return input ?? {};
}

export interface DomainStateAccessor<T> {
  load(accountId: string): Promise<T>;
  mutate<R>(accountId: string, fn: (draft: T) => R): Promise<{ state: T; result: R }>;
  mode: 'postgres' | 'file';
}

function cloneState<T>(value: T): T {
  return structuredClone(value);
}

function mergeWithDefaults<T>(defaults: T, loaded: unknown): T {
  if (
    defaults &&
    typeof defaults === 'object' &&
    !Array.isArray(defaults) &&
    loaded &&
    typeof loaded === 'object' &&
    !Array.isArray(loaded)
  ) {
    return {
      ...(defaults as Record<string, unknown>),
      ...(loaded as Record<string, unknown>),
    } as T;
  }
  return loaded === undefined || loaded === null ? defaults : (loaded as T);
}

/**
 * Unified domain state accessor used by all v3 domain routers and Command Center.
 * - Uses PostgreSQL via `V3UnifiedApiBridge` with optimistic `expectedRevision` whenever `bridge` is provided.
 * - Fails closed with `ProductionPersistenceRequiredError` on load/mutate when `bridge` is absent and `NODE_ENV === 'production'`.
 * - Falls back to `AtomicJsonStore` ONLY in non-production dev/test environments without PostgreSQL.
 */
export function createDomainStateAccessor<T>(
  domain: V3UnifiedDomain,
  fileName: string,
  defaultState: () => T,
  options?: DomainStateAccessorOptions,
): DomainStateAccessor<T> {
  const validatedDomain = assertValidUnifiedDomain(domain);
  const bridge = options?.bridge ?? null;
  const mode: 'postgres' | 'file' = bridge ? 'postgres' : 'file';

  const assertNonProductionFileAllowed = (): void => {
    const effectiveEnv = options?.env ?? process.env;
    if ((effectiveEnv.NODE_ENV ?? '').trim().toLowerCase() === 'production') {
      throw new ProductionPersistenceRequiredError();
    }
  };

  return {
    mode,
    async load(accountId: string): Promise<T> {
      const safeAccountId = assertStrictAccountId(accountId);
      if (bridge) {
        const snapshot = await bridge.getDomainSnapshot<T>({
          accountId: safeAccountId,
          domain: validatedDomain,
        });
        if (!snapshot) {
          return defaultState();
        }
        return mergeWithDefaults(defaultState(), cloneState(snapshot.payload));
      }

      assertNonProductionFileAllowed();
      const store = new AtomicJsonStore<T>(fileName, defaultState, options?.dataDir);
      return mergeWithDefaults(defaultState(), cloneState(store.read()));
    },

    async mutate<R>(accountId: string, fn: (draft: T) => R): Promise<{ state: T; result: R }> {
      const safeAccountId = assertStrictAccountId(accountId);
      if (bridge) {
        const maxAttempts = 5;
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
          const existing = await bridge.getDomainSnapshot<T>({
            accountId: safeAccountId,
            domain: validatedDomain,
          });
          const expectedRevision = existing ? existing.revision : 0;
          const draft = existing
            ? mergeWithDefaults(defaultState(), cloneState(existing.payload))
            : defaultState();
          const result = fn(draft);
          try {
            await bridge.saveDomainSnapshot<T>({
              accountId: safeAccountId,
              domain: validatedDomain,
              state: draft,
              expectedRevision,
            });
            return { state: cloneState(draft), result };
          } catch (err) {
            if (err instanceof DomainRevisionConflictError && attempt < maxAttempts - 1) {
              continue;
            }
            throw err;
          }
        }
        throw new DomainRevisionConflictError({
          accountId: safeAccountId,
          domain: validatedDomain,
          recordId: DEFAULT_SNAPSHOT_RECORD_ID,
          expectedRevision: -1,
          actualRevision: null,
        });
      }

      assertNonProductionFileAllowed();
      const store = new AtomicJsonStore<T>(fileName, defaultState, options?.dataDir);
      let result!: R;
      const state = store.update((rawDraft) => {
        const merged = mergeWithDefaults(defaultState(), rawDraft);
        if (
          merged &&
          typeof merged === 'object' &&
          !Array.isArray(merged) &&
          rawDraft &&
          typeof rawDraft === 'object' &&
          !Array.isArray(rawDraft)
        ) {
          Object.assign(rawDraft as Record<string, unknown>, merged as Record<string, unknown>);
        }
        result = fn(rawDraft);
      });
      return { state: cloneState(state), result };
    },
  };
}

export function mapDomainRouteError(err: unknown): {
  status: number;
  body: { ok: false; error: string; code?: string };
} {
  if (err instanceof ProductionPersistenceRequiredError) {
    return {
      status: 503,
      body: { ok: false, code: err.code, error: err.message },
    };
  }
  if (err instanceof DomainRevisionConflictError) {
    return {
      status: 409,
      body: { ok: false, code: err.code, error: err.message },
    };
  }
  return {
    status: 500,
    body: { ok: false, error: err instanceof Error ? err.message : 'internal_error' },
  };
}

export default V3UnifiedApiBridge;
