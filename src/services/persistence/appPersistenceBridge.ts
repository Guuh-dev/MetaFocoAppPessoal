/**
 * META 3.0 (P0) — Application Persistence Bridge
 *
 * Connects React app state and Firestore cloud sync to the transactional
 * `MetaLocalDatabase` (IndexedDB + account-isolated durable outbox).
 *
 * Design guarantees:
 * - Local snapshots and outbound cloud mutations commit atomically in IndexedDB.
 * - Legacy `localStorage` data is migrated non-destructively (original bytes preserved).
 * - Outbox draining strictly verifies the active account before every cloud write.
 * - Quota errors are surfaced cleanly without silently wiping user data.
 */

import type { AppState, ChatMessage, ChatThread, OrionMemory } from '../../types/meta';
import { validateBackupState } from '../../utils/metaEngine';
import { STORAGE_KEY } from '../../utils/seedData';
import {
  DEFAULT_LOCAL_ACCOUNT_ID,
  MetaLocalDatabase,
  type DurableOutboxOperation,
  type MetaLocalDbStorageDriver,
  type OutboxDrainResult,
  isQuotaExceededError,
} from './metaLocalDb';

export interface DurablePersistenceHealth {
  accountId: string;
  indexedDbActive: boolean;
  lastRevision: number;
  pendingOutboxCount: number;
  deadLetterCount: number;
  quarantinedCount: number;
  quotaExceeded: boolean;
  lastSyncError?: string;
}

export interface CloudOutboxDispatcher {
  updateChatThreadMeta: (uid: string, thread: ChatThread) => Promise<void>;
  appendChatMessage: (uid: string, chatId: string, message: ChatMessage) => Promise<void>;
  deleteChatThread: (uid: string, chatId: string) => Promise<void>;
  saveOrionMemory: (uid: string, memory: OrionMemory) => Promise<void>;
  deleteOrionMemory: (uid: string, memoryId: string) => Promise<void>;
}

export type DurableCloudOutboxInput =
  | {
      entityType: 'chat_thread';
      entityId: string;
      action: 'upsert';
      payload: { thread: ChatThread };
    }
  | {
      entityType: 'chat_thread';
      entityId: string;
      action: 'delete';
      payload: { chatId: string };
    }
  | {
      entityType: 'chat_message';
      entityId: string;
      action: 'upsert';
      payload: { chatId: string; message: ChatMessage };
    }
  | {
      entityType: 'memory';
      entityId: string;
      action: 'upsert';
      payload: { memory: OrionMemory };
    }
  | {
      entityType: 'memory';
      entityId: string;
      action: 'delete';
      payload: { memoryId: string };
    };

export interface HydrateDurableStateResult {
  accountId: string;
  migratedLegacy: boolean;
  quarantinedCorrupt: boolean;
  snapshotState: AppState | null;
  revision: number;
  health: DurablePersistenceHealth;
}

export interface AppPersistenceBridgeOptions {
  driver?: MetaLocalDbStorageDriver;
  nowFn?: () => number;
  legacyStorage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  enableBroadcast?: boolean;
  onRemoteSyncSignal?: (event: {
    accountId: string;
    type: 'snapshot_committed' | 'outbox_drained';
    revision?: number;
  }) => void;
}

function getDefaultLegacyStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Restricted storage environment
  }
  return null;
}

function hasNativeIndexedDb(): boolean {
  try {
    return typeof globalThis !== 'undefined' && Boolean((globalThis as { indexedDB?: unknown }).indexedDB);
  } catch {
    return false;
  }
}

export class AppPersistenceBridge {
  public readonly db: MetaLocalDatabase;
  private readonly legacyStorage: Pick<Storage, 'getItem' | 'setItem'> | null;
  private readonly indexedDbActive: boolean;

  constructor(options: AppPersistenceBridgeOptions = {}) {
    this.db = new MetaLocalDatabase({
      driver: options.driver,
      nowFn: options.nowFn,
      enableBroadcast: options.enableBroadcast,
      onRemoteSyncSignal: options.onRemoteSyncSignal,
    });
    this.legacyStorage =
      options.legacyStorage !== undefined ? options.legacyStorage : getDefaultLegacyStorage();
    this.indexedDbActive = Boolean(options.driver || hasNativeIndexedDb());
  }

  public async getHealth(
    accountId?: string | null,
    quotaExceeded = false,
  ): Promise<DurablePersistenceHealth> {
    const resolvedAccount = accountId?.trim() || DEFAULT_LOCAL_ACCOUNT_ID;
    const [snapshot, outbox, quarantined] = await Promise.all([
      this.db.loadSnapshot<AppState>(resolvedAccount),
      this.db.listOutbox(resolvedAccount),
      this.db.listQuarantinedStates(resolvedAccount),
    ]);

    const pendingOutboxCount = outbox.filter((op) => op.status !== 'dead_letter').length;
    const deadLetterCount = outbox.filter((op) => op.status === 'dead_letter').length;
    const lastErrorOp = [...outbox].reverse().find((op) => Boolean(op.lastError));

    return {
      accountId: resolvedAccount,
      indexedDbActive: this.indexedDbActive,
      lastRevision: snapshot?.revision ?? 0,
      pendingOutboxCount,
      deadLetterCount,
      quarantinedCount: quarantined.length,
      quotaExceeded,
      ...(lastErrorOp?.lastError ? { lastSyncError: lastErrorOp.lastError } : {}),
    };
  }

  /**
   * Hydrates durable IndexedDB state for `accountId` and performs a non-destructive
   * one-time migration from legacy `localStorage` when IndexedDB has no snapshot yet.
   * Note: legacy `localStorage` is only migrated into the local guest namespace unless
   * explicitly requested, preventing silent attribution of anonymous data to a signed-in account.
   */
  public async hydrateForAccount(params: {
    accountId?: string | null;
    allowLegacyMigration?: boolean;
  }): Promise<HydrateDurableStateResult> {
    const resolvedAccount = params.accountId?.trim() || DEFAULT_LOCAL_ACCOUNT_ID;
    const existing = await this.db.loadSnapshot<AppState>(resolvedAccount);
    if (existing) {
      const validated = validateBackupState(existing.state);
      const health = await this.getHealth(resolvedAccount, false);
      return {
        accountId: resolvedAccount,
        migratedLegacy: false,
        quarantinedCorrupt: false,
        snapshotState: validated,
        revision: existing.revision,
        health,
      };
    }

    const shouldMigrateLegacy =
      params.allowLegacyMigration ?? resolvedAccount === DEFAULT_LOCAL_ACCOUNT_ID;

    if (shouldMigrateLegacy && this.legacyStorage) {
      const migration = await this.db.migrateLegacyLocalStorage<AppState>({
        storage: this.legacyStorage,
        legacyKey: STORAGE_KEY,
        accountId: resolvedAccount,
        validate: (parsed) => validateBackupState(parsed),
      });

      const health = await this.getHealth(
        resolvedAccount,
        migration.status === 'quota_exceeded',
      );
      return {
        accountId: resolvedAccount,
        migratedLegacy: migration.status === 'migrated',
        quarantinedCorrupt: migration.status === 'quarantined_corrupt',
        snapshotState: migration.snapshot?.state ?? null,
        revision: migration.snapshot?.revision ?? 0,
        health,
      };
    }

    const health = await this.getHealth(resolvedAccount, false);
    return {
      accountId: resolvedAccount,
      migratedLegacy: false,
      quarantinedCorrupt: false,
      snapshotState: null,
      revision: 0,
      health,
    };
  }

  /**
   * Atomically persists the latest `AppState` snapshot together with any accompanying
   * cloud sync outbox operations in a single IndexedDB transaction, plus a best-effort
   * mirror to `localStorage` for fast synchronous cold boot.
   */
  public async commitStateAndOutbox(params: {
    accountId?: string | null;
    state: AppState;
    outboxOps?: DurableCloudOutboxInput[];
  }): Promise<{
    ok: boolean;
    quotaExceeded: boolean;
    legacyMirrorFailed: boolean;
    revision: number;
    health: DurablePersistenceHealth;
    error?: string;
  }> {
    const resolvedAccount = params.accountId?.trim() || DEFAULT_LOCAL_ACCOUNT_ID;

    const commit = await this.db.commitSnapshotWithOutbox<AppState>({
      accountId: resolvedAccount,
      state: params.state,
      schemaVersion: 3,
      outboxOps: (params.outboxOps ?? []).map((item) => ({
        entityType: item.entityType,
        entityId: item.entityId,
        action: item.action,
        payload: item.payload as unknown as Record<string, unknown>,
      })),
    });

    let legacyMirrorFailed = false;
    if (this.legacyStorage) {
      try {
        this.legacyStorage.setItem(STORAGE_KEY, JSON.stringify(params.state));
      } catch (err) {
        legacyMirrorFailed = isQuotaExceededError(err) || true;
      }
    }

    if (!commit.ok) {
      const health = await this.getHealth(resolvedAccount, commit.quotaExceeded);
      return {
        ok: false,
        quotaExceeded: commit.quotaExceeded,
        legacyMirrorFailed,
        revision: health.lastRevision,
        health,
        error: commit.error,
      };
    }

    const health = await this.getHealth(resolvedAccount, false);
    return {
      ok: true,
      quotaExceeded: false,
      legacyMirrorFailed,
      revision: commit.snapshot.revision,
      health,
    };
  }

  /**
   * Drains pending outbox operations strictly for `accountId`, verifying `getActiveAccountId()`
   * before each remote Firestore write to guarantee zero cross-account leaks.
   */
  public async drainCloudOutbox(params: {
    accountId: string;
    getActiveAccountId: () => string | null | undefined;
    dispatcher: CloudOutboxDispatcher;
    baseBackoffMs?: number;
    maxBackoffMs?: number;
  }): Promise<{ result: OutboxDrainResult; health: DurablePersistenceHealth }> {
    const result = await this.db.drainOutbox({
      accountId: params.accountId,
      getActiveAccountId: params.getActiveAccountId,
      baseBackoffMs: params.baseBackoffMs,
      maxBackoffMs: params.maxBackoffMs,
      dispatch: async (op: DurableOutboxOperation) => {
        await this.dispatchSingleOutboxOp(params.accountId, op, params.dispatcher);
      },
    });
    const health = await this.getHealth(params.accountId, false);
    return { result, health };
  }

  public async retryDeadLetters(accountId: string): Promise<{
    resetCount: number;
    health: DurablePersistenceHealth;
  }> {
    const resetCount = await this.db.retryDeadLetters(accountId);
    const health = await this.getHealth(accountId, false);
    return { resetCount, health };
  }

  private async dispatchSingleOutboxOp(
    uid: string,
    op: DurableOutboxOperation,
    dispatcher: CloudOutboxDispatcher,
  ): Promise<void> {
    if (op.entityType === 'chat_thread') {
      if (op.action === 'delete') {
        const chatId = String(op.payload.chatId || op.entityId);
        await dispatcher.deleteChatThread(uid, chatId);
        return;
      }
      const thread = op.payload.thread as ChatThread | undefined;
      if (thread) {
        await dispatcher.updateChatThreadMeta(uid, thread);
      }
      return;
    }

    if (op.entityType === 'chat_message') {
      const chatId = String(op.payload.chatId || '');
      const message = op.payload.message as ChatMessage | undefined;
      if (chatId && message) {
        await dispatcher.appendChatMessage(uid, chatId, message);
      }
      return;
    }

    if (op.entityType === 'memory') {
      if (op.action === 'delete') {
        const memoryId = String(op.payload.memoryId || op.entityId);
        await dispatcher.deleteOrionMemory(uid, memoryId);
        return;
      }
      const memory = op.payload.memory as OrionMemory | undefined;
      if (memory) {
        await dispatcher.saveOrionMemory(uid, memory);
      }
    }
  }

  public close(): void {
    this.db.close();
  }
}

let sharedBridge: AppPersistenceBridge | null = null;

export function getSharedAppPersistenceBridge(): AppPersistenceBridge {
  if (!sharedBridge) {
    sharedBridge = new AppPersistenceBridge();
  }
  return sharedBridge;
}
