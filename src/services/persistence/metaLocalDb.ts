/**
 * META 3.0 — Transactional IndexedDB Persistence & Account-Isolated Durable Outbox
 *
 * Guarantees:
 * 1. Atomic single-transaction commit of `(accountId, stateSnapshot)` + `outboxOps`.
 * 2. Strict per-account isolation on read, enqueue, and drain (never sends ops under wrong account).
 * 3. Corrupt-state quarantine preserving raw bytes instead of silent overwrite.
 * 4. Recoverable legacy `localStorage` migration without destructive deletion prior to commit.
 * 5. Exponential backoff + dead-letter cap + explicit recovery for failed cloud sync operations.
 * 6. Cross-tab sync signaling via BroadcastChannel (when supported).
 */

export const META_LOCAL_DB_NAME = 'meta_personal_os_v3';
export const META_LOCAL_DB_VERSION = 1;
export const META_SYNC_CHANNEL_NAME = 'meta-local-sync-v3';
export const DEFAULT_LOCAL_ACCOUNT_ID = '__local_guest__';

export type DurableOutboxStatus = 'pending' | 'in_flight' | 'dead_letter';

export interface DurableOutboxOperation<TPayload = Record<string, unknown>> {
  id: string;
  accountId: string;
  entityType: 'chat_thread' | 'chat_message' | 'memory' | 'workspace_sync' | 'backup';
  entityId: string;
  action: 'upsert' | 'delete' | 'sync';
  payload: TPayload;
  status: DurableOutboxStatus;
  attempts: number;
  maxAttempts: number;
  createdAtMs: number;
  updatedAtMs: number;
  nextRetryAtMs: number;
  lastError?: string;
}

export interface DurableSnapshotRecord<TState = unknown> {
  accountId: string;
  schemaVersion: number;
  revision: number;
  updatedAtMs: number;
  state: TState;
}

export interface QuarantinedStateRecord {
  id: string;
  accountId: string;
  source: 'localStorage' | 'indexedDB' | 'import';
  reason: string;
  rawPayload: string;
  quarantinedAtMs: number;
}

export interface MetaLocalDbMetadata {
  key: string;
  value: unknown;
  updatedAtMs: number;
}

export interface MetaLocalDbStorageDriver {
  getSnapshot<TState>(accountId: string): Promise<DurableSnapshotRecord<TState> | null>;
  commitSnapshotAndOutbox<TState>(params: {
    snapshot: DurableSnapshotRecord<TState>;
    outboxOps: DurableOutboxOperation[];
  }): Promise<void>;
  listOutboxByAccount(accountId: string): Promise<DurableOutboxOperation[]>;
  updateOutboxOp(op: DurableOutboxOperation): Promise<void>;
  deleteOutboxOp(opId: string): Promise<void>;
  saveQuarantine(record: QuarantinedStateRecord): Promise<void>;
  listQuarantine(accountId?: string): Promise<QuarantinedStateRecord[]>;
  getMeta(key: string): Promise<MetaLocalDbMetadata | null>;
  setMeta(record: MetaLocalDbMetadata): Promise<void>;
  close(): void;
}

export interface OutboxDrainResult {
  accountId: string;
  attempted: number;
  succeeded: number;
  failed: number;
  deadLettered: number;
  skippedWrongAccount: number;
  skippedBackoff: number;
  remainingPending: number;
}

export interface LegacyMigrationResult<TState> {
  status: 'migrated' | 'already_migrated' | 'no_legacy_data' | 'quarantined_corrupt' | 'quota_exceeded';
  snapshot?: DurableSnapshotRecord<TState>;
  quarantineId?: string;
  error?: string;
}

function normalizeAccountId(raw: string | null | undefined): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  return trimmed || DEFAULT_LOCAL_ACCOUNT_ID;
}

export function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = 'name' in err ? String((err as { name?: unknown }).name || '') : '';
  const code = 'code' in err ? Number((err as { code?: unknown }).code) : 0;
  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    code === 22 ||
    code === 1014
  );
}

export function computeRetryBackoffMs(
  attempts: number,
  options?: { baseMs?: number; maxMs?: number },
): number {
  const baseMs = Math.max(250, options?.baseMs ?? 2_000);
  const maxMs = Math.max(baseMs, options?.maxMs ?? 5 * 60_000);
  const exp = Math.max(0, Math.min(12, Math.floor(attempts) - 1));
  return Math.min(maxMs, baseMs * 2 ** exp);
}

/**
 * ACID-transactional in-memory driver mirroring IndexedDB semantics for deterministic Node/CI tests
 * and environments where `indexedDB` is disabled (e.g., restricted private WebViews).
 */
export function createInMemoryTransactionalDriver(options?: {
  maxBytes?: number;
}): MetaLocalDbStorageDriver {
  const snapshots = new Map<string, DurableSnapshotRecord>();
  const outbox = new Map<string, DurableOutboxOperation>();
  const quarantine = new Map<string, QuarantinedStateRecord>();
  const meta = new Map<string, MetaLocalDbMetadata>();
  const maxBytes = options?.maxBytes;

  function assertWithinQuota(additionalPayload: unknown): void {
    if (typeof maxBytes !== 'number' || !Number.isFinite(maxBytes)) return;
    const currentSize =
      JSON.stringify(Array.from(snapshots.values())).length +
      JSON.stringify(Array.from(outbox.values())).length +
      JSON.stringify(additionalPayload).length;
    if (currentSize > maxBytes) {
      const err = new Error('Storage quota exceeded.');
      err.name = 'QuotaExceededError';
      throw err;
    }
  }

  return {
    async getSnapshot<TState>(accountId: string) {
      const found = snapshots.get(accountId);
      return found ? (structuredClone(found) as DurableSnapshotRecord<TState>) : null;
    },

    async commitSnapshotAndOutbox<TState>({
      snapshot,
      outboxOps,
    }: {
      snapshot: DurableSnapshotRecord<TState>;
      outboxOps: DurableOutboxOperation[];
    }) {
      assertWithinQuota({ snapshot, outboxOps });
      // Atomic all-or-nothing staged clones
      const clonedSnapshot = structuredClone(snapshot);
      const clonedOps = outboxOps.map((op) => structuredClone(op));
      snapshots.set(clonedSnapshot.accountId, clonedSnapshot);
      for (const op of clonedOps) {
        outbox.set(op.id, op);
      }
    },

    async listOutboxByAccount(accountId: string) {
      return Array.from(outbox.values())
        .filter((op) => op.accountId === accountId)
        .sort((a, b) => a.createdAtMs - b.createdAtMs)
        .map((op) => structuredClone(op));
    },

    async updateOutboxOp(op: DurableOutboxOperation) {
      assertWithinQuota(op);
      outbox.set(op.id, structuredClone(op));
    },

    async deleteOutboxOp(opId: string) {
      outbox.delete(opId);
    },

    async saveQuarantine(record: QuarantinedStateRecord) {
      quarantine.set(record.id, structuredClone(record));
    },

    async listQuarantine(accountId?: string) {
      return Array.from(quarantine.values())
        .filter((item) => !accountId || item.accountId === accountId)
        .sort((a, b) => b.quarantinedAtMs - a.quarantinedAtMs)
        .map((item) => structuredClone(item));
    },

    async getMeta(key: string) {
      const found = meta.get(key);
      return found ? structuredClone(found) : null;
    },

    async setMeta(record: MetaLocalDbMetadata) {
      meta.set(record.key, structuredClone(record));
    },

    close() {
      // No native handle to close
    },
  };
}

/**
 * Native browser IndexedDB driver with atomic multi-store `readwrite` transactions.
 */
export function createBrowserIndexedDbDriver(options?: {
  dbName?: string;
  indexedDbFactory?: IDBFactory;
}): MetaLocalDbStorageDriver {
  const dbName = options?.dbName || META_LOCAL_DB_NAME;
  const factory =
    options?.indexedDbFactory ||
    (typeof globalThis !== 'undefined' && 'indexedDB' in globalThis
      ? (globalThis as { indexedDB?: IDBFactory }).indexedDB
      : undefined);

  if (!factory) {
    return createInMemoryTransactionalDriver();
  }
  const idbFactory: IDBFactory = factory;

  let dbPromise: Promise<IDBDatabase> | null = null;

  function openDb(): Promise<IDBDatabase> {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = idbFactory.open(dbName, META_LOCAL_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('snapshots')) {
          db.createObjectStore('snapshots', { keyPath: 'accountId' });
        }
        if (!db.objectStoreNames.contains('outbox')) {
          const outboxStore = db.createObjectStore('outbox', { keyPath: 'id' });
          outboxStore.createIndex('by_account', 'accountId', { unique: false });
          outboxStore.createIndex('by_status', 'status', { unique: false });
        }
        if (!db.objectStoreNames.contains('quarantine')) {
          const qStore = db.createObjectStore('quarantine', { keyPath: 'id' });
          qStore.createIndex('by_account', 'accountId', { unique: false });
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        reject(req.error || new Error('Failed to open META IndexedDB.'));
      };
    });
    return dbPromise;
  }

  function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB request failed.'));
    });
  }

  function transactionComplete(tx: IDBTransaction): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed.'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted.'));
    });
  }

  return {
    async getSnapshot<TState>(accountId: string) {
      const db = await openDb();
      const tx = db.transaction('snapshots', 'readonly');
      const result = await requestToPromise(
        tx.objectStore('snapshots').get(accountId) as IDBRequest<DurableSnapshotRecord<TState> | undefined>,
      );
      return result ?? null;
    },

    async commitSnapshotAndOutbox<TState>({
      snapshot,
      outboxOps,
    }: {
      snapshot: DurableSnapshotRecord<TState>;
      outboxOps: DurableOutboxOperation[];
    }) {
      const db = await openDb();
      const tx = db.transaction(['snapshots', 'outbox'], 'readwrite');
      tx.objectStore('snapshots').put(snapshot);
      const outboxStore = tx.objectStore('outbox');
      for (const op of outboxOps) {
        outboxStore.put(op);
      }
      await transactionComplete(tx);
    },

    async listOutboxByAccount(accountId: string) {
      const db = await openDb();
      const tx = db.transaction('outbox', 'readonly');
      const index = tx.objectStore('outbox').index('by_account');
      const items = (await requestToPromise(
        index.getAll(accountId) as IDBRequest<DurableOutboxOperation[]>,
      )) || [];
      return items.sort((a, b) => a.createdAtMs - b.createdAtMs);
    },

    async updateOutboxOp(op: DurableOutboxOperation) {
      const db = await openDb();
      const tx = db.transaction('outbox', 'readwrite');
      tx.objectStore('outbox').put(op);
      await transactionComplete(tx);
    },

    async deleteOutboxOp(opId: string) {
      const db = await openDb();
      const tx = db.transaction('outbox', 'readwrite');
      tx.objectStore('outbox').delete(opId);
      await transactionComplete(tx);
    },

    async saveQuarantine(record: QuarantinedStateRecord) {
      const db = await openDb();
      const tx = db.transaction('quarantine', 'readwrite');
      tx.objectStore('quarantine').put(record);
      await transactionComplete(tx);
    },

    async listQuarantine(accountId?: string) {
      const db = await openDb();
      const tx = db.transaction('quarantine', 'readonly');
      const store = tx.objectStore('quarantine');
      const items = accountId
        ? ((await requestToPromise(
            store.index('by_account').getAll(accountId) as IDBRequest<QuarantinedStateRecord[]>,
          )) || [])
        : ((await requestToPromise(store.getAll() as IDBRequest<QuarantinedStateRecord[]>)) || []);
      return items.sort((a, b) => b.quarantinedAtMs - a.quarantinedAtMs);
    },

    async getMeta(key: string) {
      const db = await openDb();
      const tx = db.transaction('meta', 'readonly');
      const result = await requestToPromise(
        tx.objectStore('meta').get(key) as IDBRequest<MetaLocalDbMetadata | undefined>,
      );
      return result ?? null;
    },

    async setMeta(record: MetaLocalDbMetadata) {
      const db = await openDb();
      const tx = db.transaction('meta', 'readwrite');
      tx.objectStore('meta').put(record);
      await transactionComplete(tx);
    },

    close() {
      if (dbPromise) {
        void dbPromise.then((db) => db.close()).catch(() => undefined);
        dbPromise = null;
      }
    },
  };
}

export interface MetaLocalDatabaseOptions {
  driver?: MetaLocalDbStorageDriver;
  nowFn?: () => number;
  enableBroadcast?: boolean;
  onRemoteSyncSignal?: (event: { accountId: string; type: 'snapshot_committed' | 'outbox_drained'; revision?: number }) => void;
}

export class MetaLocalDatabase {
  private readonly driver: MetaLocalDbStorageDriver;
  private readonly nowFn: () => number;
  private readonly channel: BroadcastChannel | null = null;
  private readonly drainingAccounts = new Set<string>();

  constructor(options: MetaLocalDatabaseOptions = {}) {
    this.driver = options.driver ?? createBrowserIndexedDbDriver();
    this.nowFn = options.nowFn ?? (() => Date.now());

    if (
      options.enableBroadcast !== false &&
      typeof globalThis !== 'undefined' &&
      typeof (globalThis as { BroadcastChannel?: typeof BroadcastChannel }).BroadcastChannel === 'function'
    ) {
      try {
        this.channel = new BroadcastChannel(META_SYNC_CHANNEL_NAME);
        if (options.onRemoteSyncSignal) {
          this.channel.onmessage = (event) => {
            const data = event.data as {
              accountId?: string;
              type?: 'snapshot_committed' | 'outbox_drained';
              revision?: number;
            } | null;
            if (data && typeof data.accountId === 'string' && data.type) {
              options.onRemoteSyncSignal?.({
                accountId: data.accountId,
                type: data.type,
                revision: data.revision,
              });
            }
          };
        }
      } catch {
        this.channel = null;
      }
    }
  }

  private emitCrossTab(payload: {
    accountId: string;
    type: 'snapshot_committed' | 'outbox_drained';
    revision?: number;
  }): void {
    try {
      this.channel?.postMessage(payload);
    } catch {
      // Ignore broadcast channel errors in closed/restricted tabs
    }
  }

  public async loadSnapshot<TState>(accountId?: string | null): Promise<DurableSnapshotRecord<TState> | null> {
    return this.driver.getSnapshot<TState>(normalizeAccountId(accountId));
  }

  /**
   * Atomically persists the account state snapshot AND any accompanying outbox sync operations
   * inside a single transaction so crashes or tab closes cannot orphan local edits from cloud sync.
   */
  public async commitSnapshotWithOutbox<TState>(params: {
    accountId?: string | null;
    state: TState;
    schemaVersion?: number;
    outboxOps?: Array<{
      id?: string;
      entityType: DurableOutboxOperation['entityType'];
      entityId: string;
      action: DurableOutboxOperation['action'];
      payload: Record<string, unknown>;
      maxAttempts?: number;
    }>;
  }): Promise<{ ok: true; snapshot: DurableSnapshotRecord<TState>; queuedOps: DurableOutboxOperation[] } | { ok: false; quotaExceeded: boolean; error: string }> {
    const accountId = normalizeAccountId(params.accountId);
    const nowMs = this.nowFn();
    try {
      const existing = await this.driver.getSnapshot<TState>(accountId);
      const nextRevision = (existing?.revision ?? 0) + 1;
      const snapshot: DurableSnapshotRecord<TState> = {
        accountId,
        schemaVersion: params.schemaVersion ?? 3,
        revision: nextRevision,
        updatedAtMs: nowMs,
        state: params.state,
      };

      const queuedOps: DurableOutboxOperation[] = (params.outboxOps ?? []).map((item, idx) => ({
        id:
          item.id?.trim() ||
          `outbox_${accountId}_${nowMs.toString(36)}_${idx}_${Math.random().toString(36).slice(2, 8)}`,
        accountId,
        entityType: item.entityType,
        entityId: item.entityId,
        action: item.action,
        payload: item.payload,
        status: 'pending',
        attempts: 0,
        maxAttempts: Math.max(1, item.maxAttempts ?? 6),
        createdAtMs: nowMs + idx,
        updatedAtMs: nowMs,
        nextRetryAtMs: nowMs,
      }));

      await this.driver.commitSnapshotAndOutbox({ snapshot, outboxOps: queuedOps });
      this.emitCrossTab({ accountId, type: 'snapshot_committed', revision: nextRevision });
      return { ok: true, snapshot, queuedOps };
    } catch (err) {
      return {
        ok: false,
        quotaExceeded: isQuotaExceededError(err),
        error: err instanceof Error ? err.message : 'Falha ao persistir estado local.',
      };
    }
  }

  public async listOutbox(accountId?: string | null): Promise<DurableOutboxOperation[]> {
    return this.driver.listOutboxByAccount(normalizeAccountId(accountId));
  }

  /**
   * Drains eligible outbox operations strictly for `accountId`, re-verifying the active account
   * before each dispatch so account switches can NEVER leak writes to the wrong cloud account.
   */
  public async drainOutbox(params: {
    accountId: string;
    getActiveAccountId: () => string | null | undefined;
    dispatch: (op: DurableOutboxOperation) => Promise<void>;
    baseBackoffMs?: number;
    maxBackoffMs?: number;
  }): Promise<OutboxDrainResult> {
    const accountId = normalizeAccountId(params.accountId);
    const result: OutboxDrainResult = {
      accountId,
      attempted: 0,
      succeeded: 0,
      failed: 0,
      deadLettered: 0,
      skippedWrongAccount: 0,
      skippedBackoff: 0,
      remainingPending: 0,
    };

    if (this.drainingAccounts.has(accountId)) {
      const current = await this.driver.listOutboxByAccount(accountId);
      result.remainingPending = current.filter((op) => op.status !== 'dead_letter').length;
      return result;
    }

    this.drainingAccounts.add(accountId);
    try {
      const ops = await this.driver.listOutboxByAccount(accountId);
      for (const op of ops) {
        if (op.status === 'dead_letter') continue;

        const activeAccount = normalizeAccountId(params.getActiveAccountId());
        if (activeAccount !== accountId || op.accountId !== activeAccount) {
          result.skippedWrongAccount += 1;
          continue;
        }

        const nowMs = this.nowFn();
        if (op.nextRetryAtMs > nowMs) {
          result.skippedBackoff += 1;
          continue;
        }

        result.attempted += 1;
        const inFlight: DurableOutboxOperation = {
          ...op,
          status: 'in_flight',
          updatedAtMs: nowMs,
        };
        await this.driver.updateOutboxOp(inFlight);

        try {
          await params.dispatch(inFlight);
          await this.driver.deleteOutboxOp(inFlight.id);
          result.succeeded += 1;
        } catch (err) {
          const failNowMs = this.nowFn();
          const nextAttempts = op.attempts + 1;
          const isDeadLetter = nextAttempts >= op.maxAttempts;
          const backoffMs = computeRetryBackoffMs(nextAttempts, {
            baseMs: params.baseBackoffMs,
            maxMs: params.maxBackoffMs,
          });
          const failedOp: DurableOutboxOperation = {
            ...inFlight,
            status: isDeadLetter ? 'dead_letter' : 'pending',
            attempts: nextAttempts,
            updatedAtMs: failNowMs,
            nextRetryAtMs: isDeadLetter ? failNowMs : failNowMs + backoffMs,
            lastError: err instanceof Error ? err.message.slice(0, 240) : 'sync_error',
          };
          await this.driver.updateOutboxOp(failedOp);
          result.failed += 1;
          if (isDeadLetter) result.deadLettered += 1;
        }
      }

      const after = await this.driver.listOutboxByAccount(accountId);
      result.remainingPending = after.filter((op) => op.status !== 'dead_letter').length;
      if (result.succeeded > 0) {
        this.emitCrossTab({ accountId, type: 'outbox_drained' });
      }
      return result;
    } finally {
      this.drainingAccounts.delete(accountId);
    }
  }

  public async retryDeadLetters(accountId?: string | null): Promise<number> {
    const safeAccount = normalizeAccountId(accountId);
    const nowMs = this.nowFn();
    const ops = await this.driver.listOutboxByAccount(safeAccount);
    let resetCount = 0;
    for (const op of ops) {
      if (op.status === 'dead_letter') {
        await this.driver.updateOutboxOp({
          ...op,
          status: 'pending',
          attempts: 0,
          nextRetryAtMs: nowMs,
          updatedAtMs: nowMs,
          lastError: undefined,
        });
        resetCount += 1;
      }
    }
    return resetCount;
  }

  public async quarantineRawState(params: {
    accountId?: string | null;
    source: QuarantinedStateRecord['source'];
    reason: string;
    rawPayload: string;
  }): Promise<QuarantinedStateRecord> {
    const nowMs = this.nowFn();
    const record: QuarantinedStateRecord = {
      id: `quarantine_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      accountId: normalizeAccountId(params.accountId),
      source: params.source,
      reason: params.reason.slice(0, 200),
      rawPayload: params.rawPayload,
      quarantinedAtMs: nowMs,
    };
    await this.driver.saveQuarantine(record);
    return record;
  }

  public async listQuarantinedStates(accountId?: string | null): Promise<QuarantinedStateRecord[]> {
    return this.driver.listQuarantine(accountId ? normalizeAccountId(accountId) : undefined);
  }

  /**
   * Recoverable migration from `localStorage` into transactional IndexedDB.
   * Preserves corrupt legacy payloads in `quarantine` rather than silently resetting state.
   */
  public async migrateLegacyLocalStorage<TState>(params: {
    storage: Pick<Storage, 'getItem'> | null;
    legacyKey: string;
    accountId?: string | null;
    validate: (parsed: unknown) => TState | null;
  }): Promise<LegacyMigrationResult<TState>> {
    const accountId = normalizeAccountId(params.accountId);
    const metaKey = `migrated:${params.legacyKey}:${accountId}`;

    const existingSnapshot = await this.driver.getSnapshot<TState>(accountId);
    const existingMarker = await this.driver.getMeta(metaKey);
    if (existingSnapshot && existingMarker) {
      return { status: 'already_migrated', snapshot: existingSnapshot };
    }

    if (!params.storage) {
      return { status: 'no_legacy_data' };
    }

    let raw: string | null = null;
    try {
      raw = params.storage.getItem(params.legacyKey);
    } catch {
      return { status: 'no_legacy_data' };
    }

    if (!raw || !raw.trim()) {
      return { status: 'no_legacy_data' };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      const quarantined = await this.quarantineRawState({
        accountId,
        source: 'localStorage',
        reason: 'invalid_json_in_legacy_localStorage',
        rawPayload: raw,
      });
      return { status: 'quarantined_corrupt', quarantineId: quarantined.id };
    }

    const validated = params.validate(parsed);
    if (!validated) {
      const quarantined = await this.quarantineRawState({
        accountId,
        source: 'localStorage',
        reason: 'schema_validation_failed_in_legacy_localStorage',
        rawPayload: raw,
      });
      return { status: 'quarantined_corrupt', quarantineId: quarantined.id };
    }

    const commit = await this.commitSnapshotWithOutbox({
      accountId,
      state: validated,
      schemaVersion: 3,
    });

    if (!commit.ok) {
      return {
        status: 'quota_exceeded',
        error: commit.error,
      };
    }

    await this.driver.setMeta({
      key: metaKey,
      value: { migratedRevision: commit.snapshot.revision },
      updatedAtMs: this.nowFn(),
    });

    return { status: 'migrated', snapshot: commit.snapshot };
  }

  public close(): void {
    try {
      this.channel?.close();
    } catch {
      // Ignore close error
    }
    this.driver.close();
  }
}
