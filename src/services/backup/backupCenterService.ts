/**
 * META 3.0 (P5) — Backup & Disaster Recovery Vault Service
 *
 * Manages account-isolated encrypted snapshots (IndexedDB + deterministic in-memory test driver),
 * retention policies, configurable automatic schedule, integrity verification, pre-restore
 * preventive snapshots, crash-interruption recovery journal, rollback, and concurrency locks.
 */

import type { AppState, OrionMemory } from '../../types/meta';
import type { AutomationRule } from '../../../server/proactivity/scheduler';
import {
  ALL_BACKUP_DOMAIN_IDS,
  type BackupDomainId,
  type BackupRestorePreview,
  type EncryptedBackupV2Envelope,
  type ParsedBackupInput,
  applyBackupDomainsToState,
  buildBackupRestorePreview,
  buildBackupSnapshotPayload,
  decryptBackupV2,
  encryptBackupV2,
  parseAndMigrateBackupText,
  verifyEncryptedEnvelopeOuterIntegrity,
} from './encryptedBackupCrypto';

export interface StoredBackupRecord {
  id: string;
  accountId: string;
  label: string;
  kind: 'manual' | 'auto' | 'pre_restore';
  createdAtIso: string;
  byteSize: number;
  outerSha256: string;
  schemaVersion: number;
  domains: BackupDomainId[];
  hasRecoveryKeySlot: boolean;
  integrityStatus: 'verified' | 'unverified' | 'corrupted';
  verifiedAtIso?: string;
  storageTarget: 'local_indexeddb' | 'local_file' | 'cloudflare_r2';
  envelope: EncryptedBackupV2Envelope;
}

export interface BackupScheduleSettings {
  accountId: string;
  autoBackupEnabled: boolean;
  intervalHours: 6 | 12 | 24 | 168;
  retentionCount: number;
  nextScheduledAtIso: string | null;
  lastBackupAtIso: string | null;
  lastError: string | null;
  remoteTargetStatus: 'disabled' | 'r2_not_configured' | 'r2_ready';
}

export interface RestoreJournalEntry {
  accountId: string;
  restoreId: string;
  targetBackupId: string;
  preventiveBackupId: string;
  preventiveStateSnapshot: AppState;
  selectedDomains: BackupDomainId[];
  status: 'in_progress' | 'completed' | 'rolled_back' | 'failed';
  startedAtIso: string;
  finishedAtIso?: string;
  error?: string;
}

export class BackupStorageError extends Error {
  public readonly code: 'QUOTA_EXCEEDED' | 'STORAGE_FAILURE' | 'CONCURRENCY_LOCK';

  constructor(code: 'QUOTA_EXCEEDED' | 'STORAGE_FAILURE' | 'CONCURRENCY_LOCK', message: string) {
    super(message);
    this.name = 'BackupStorageError';
    this.code = code;
  }
}

export interface BackupVaultDriver {
  putBackup(record: StoredBackupRecord): Promise<void>;
  getBackup(accountId: string, backupId: string): Promise<StoredBackupRecord | null>;
  listBackups(accountId: string): Promise<StoredBackupRecord[]>;
  deleteBackup(accountId: string, backupId: string): Promise<boolean>;
  getSettings(accountId: string): Promise<BackupScheduleSettings | null>;
  putSettings(settings: BackupScheduleSettings): Promise<void>;
  getRestoreJournal(accountId: string): Promise<RestoreJournalEntry | null>;
  putRestoreJournal(entry: RestoreJournalEntry): Promise<void>;
  clearRestoreJournal(accountId: string): Promise<void>;
}

const VAULT_DB_NAME = 'meta_backup_vault_v1';
const VAULT_DB_VERSION = 1;
const STORE_BACKUPS = 'backups';
const STORE_SETTINGS = 'settings';
const STORE_JOURNAL = 'restore_journal';

function normalizeAccountId(accountId?: string | null): string {
  const clean = (accountId || '').trim();
  return clean || 'local';
}

function isQuotaDomError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = 'name' in err ? String((err as { name?: unknown }).name) : '';
  const msg = err instanceof Error ? err.message : String(err);
  return name === 'QuotaExceededError' || /quota|storage full|NS_ERROR_DOM_QUOTA_REACHED/i.test(msg);
}

function defaultSettings(accountId: string): BackupScheduleSettings {
  return {
    accountId,
    autoBackupEnabled: false,
    intervalHours: 24,
    retentionCount: 10,
    nextScheduledAtIso: null,
    lastBackupAtIso: null,
    lastError: null,
    remoteTargetStatus: 'disabled',
  };
}

export function createInMemoryBackupVaultDriver(options?: {
  maxBytes?: number;
  failOnPut?: boolean;
}): BackupVaultDriver & {
  setFailOnPut(fail: boolean): void;
  setMaxBytes(maxBytes: number | undefined): void;
  corruptStoredEnvelope(accountId: string, backupId: string, mutator: (env: EncryptedBackupV2Envelope) => void): void;
} {
  const backups = new Map<string, StoredBackupRecord>();
  const settings = new Map<string, BackupScheduleSettings>();
  const journals = new Map<string, RestoreJournalEntry>();
  let failOnPut = Boolean(options?.failOnPut);
  let maxBytes = options?.maxBytes;

  const keyFor = (accountId: string, id: string) => `${accountId}::${id}`;

  const totalBytes = () => {
    let sum = 0;
    for (const item of backups.values()) {
      sum += item.byteSize;
    }
    return sum;
  };

  return {
    setFailOnPut(fail: boolean) {
      failOnPut = fail;
    },
    setMaxBytes(limit: number | undefined) {
      maxBytes = limit;
    },
    corruptStoredEnvelope(accountId: string, backupId: string, mutator) {
      const rec = backups.get(keyFor(accountId, backupId));
      if (rec) {
        mutator(rec.envelope);
      }
    },
    async putBackup(record) {
      if (failOnPut) {
        throw new BackupStorageError('STORAGE_FAILURE', 'Falha simulada ao gravar no armazenamento de backups.');
      }
      if (typeof maxBytes === 'number' && totalBytes() + record.byteSize > maxBytes) {
        throw new BackupStorageError(
          'QUOTA_EXCEEDED',
          'Cota de armazenamento excedida ao salvar backup. Libere espaço ou exporte o arquivo localmente.',
        );
      }
      backups.set(keyFor(record.accountId, record.id), structuredClone(record));
    },
    async getBackup(accountId, backupId) {
      const found = backups.get(keyFor(accountId, backupId));
      return found ? structuredClone(found) : null;
    },
    async listBackups(accountId) {
      const result: StoredBackupRecord[] = [];
      for (const rec of backups.values()) {
        if (rec.accountId === accountId) {
          result.push(structuredClone(rec));
        }
      }
      return result.sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
    },
    async deleteBackup(accountId, backupId) {
      return backups.delete(keyFor(accountId, backupId));
    },
    async getSettings(accountId) {
      const found = settings.get(accountId);
      return found ? structuredClone(found) : null;
    },
    async putSettings(entry) {
      if (failOnPut) {
        throw new BackupStorageError('STORAGE_FAILURE', 'Falha ao salvar configurações de backup.');
      }
      settings.set(entry.accountId, structuredClone(entry));
    },
    async getRestoreJournal(accountId) {
      const found = journals.get(accountId);
      return found ? structuredClone(found) : null;
    },
    async putRestoreJournal(entry) {
      if (failOnPut) {
        throw new BackupStorageError('STORAGE_FAILURE', 'Falha ao gravar journal de restauração.');
      }
      journals.set(entry.accountId, structuredClone(entry));
    },
    async clearRestoreJournal(accountId) {
      journals.delete(accountId);
    },
  };
}

export function createIndexedDbBackupVaultDriver(): BackupVaultDriver {
  let dbPromise: Promise<IDBDatabase> | null = null;

  const openDb = (): Promise<IDBDatabase> => {
    if (dbPromise) return dbPromise;
    if (typeof indexedDB === 'undefined') {
      return Promise.reject(
        new BackupStorageError('STORAGE_FAILURE', 'IndexedDB não disponível neste navegador.'),
      );
    }
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(VAULT_DB_NAME, VAULT_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_BACKUPS)) {
          const store = db.createObjectStore(STORE_BACKUPS, { keyPath: 'compositeKey' });
          store.createIndex('by_account', 'accountId', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
          db.createObjectStore(STORE_SETTINGS, { keyPath: 'accountId' });
        }
        if (!db.objectStoreNames.contains(STORE_JOURNAL)) {
          db.createObjectStore(STORE_JOURNAL, { keyPath: 'accountId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () =>
        reject(new BackupStorageError('STORAGE_FAILURE', 'Não foi possível abrir o cofre local de backups.'));
    });
    return dbPromise;
  };

  const runTx = async <T>(
    storeName: string,
    mode: IDBTransactionMode,
    executor: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> => {
    const db = await openDb();
    return new Promise<T>((resolve, reject) => {
      try {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = executor(store);
        let resultValue: T;
        req.onsuccess = () => {
          resultValue = req.result;
        };
        req.onerror = () => {
          const err = req.error;
          reject(
            isQuotaDomError(err)
              ? new BackupStorageError(
                  'QUOTA_EXCEEDED',
                  'Armazenamento do navegador cheio. Exporte o backup localmente ou reduza a retenção.',
                )
              : new BackupStorageError('STORAGE_FAILURE', err?.message || 'Erro no IndexedDB de backups.'),
          );
        };
        tx.oncomplete = () => resolve(resultValue);
        tx.onabort = () => {
          const err = tx.error;
          reject(
            isQuotaDomError(err)
              ? new BackupStorageError(
                  'QUOTA_EXCEEDED',
                  'Armazenamento do navegador cheio ao gravar backup.',
                )
              : new BackupStorageError('STORAGE_FAILURE', err?.message || 'Transação de backup abortada.'),
          );
        };
      } catch (err) {
        reject(
          isQuotaDomError(err)
            ? new BackupStorageError('QUOTA_EXCEEDED', 'Cota de armazenamento excedida.')
            : new BackupStorageError(
                'STORAGE_FAILURE',
                err instanceof Error ? err.message : 'Erro ao acessar cofre de backups.',
              ),
        );
      }
    });
  };

  return {
    async putBackup(record) {
      await runTx(STORE_BACKUPS, 'readwrite', (store) =>
        store.put({ ...record, compositeKey: `${record.accountId}::${record.id}` }),
      );
    },
    async getBackup(accountId, backupId) {
      const found = await runTx<({ compositeKey: string } & StoredBackupRecord) | undefined>(
        STORE_BACKUPS,
        'readonly',
        (store) => store.get(`${accountId}::${backupId}`),
      );
      if (!found) return null;
      const { compositeKey: _ignored, ...clean } = found;
      return clean;
    },
    async listBackups(accountId) {
      const db = await openDb();
      return new Promise<StoredBackupRecord[]>((resolve, reject) => {
        const tx = db.transaction(STORE_BACKUPS, 'readonly');
        const index = tx.objectStore(STORE_BACKUPS).index('by_account');
        const req = index.getAll(accountId);
        req.onsuccess = () => {
          const rows = (req.result || []) as Array<{ compositeKey: string } & StoredBackupRecord>;
          resolve(
            rows
              .map(({ compositeKey: _ignored, ...clean }) => clean)
              .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso)),
          );
        };
        req.onerror = () =>
          reject(new BackupStorageError('STORAGE_FAILURE', 'Falha ao listar backups locais.'));
      });
    },
    async deleteBackup(accountId, backupId) {
      const existing = await this.getBackup(accountId, backupId);
      if (!existing) return false;
      await runTx(STORE_BACKUPS, 'readwrite', (store) => store.delete(`${accountId}::${backupId}`));
      return true;
    },
    async getSettings(accountId) {
      const found = await runTx<BackupScheduleSettings | undefined>(STORE_SETTINGS, 'readonly', (store) =>
        store.get(accountId),
      );
      return found ?? null;
    },
    async putSettings(entry) {
      await runTx(STORE_SETTINGS, 'readwrite', (store) => store.put(entry));
    },
    async getRestoreJournal(accountId) {
      const found = await runTx<RestoreJournalEntry | undefined>(STORE_JOURNAL, 'readonly', (store) =>
        store.get(accountId),
      );
      return found ?? null;
    },
    async putRestoreJournal(entry) {
      await runTx(STORE_JOURNAL, 'readwrite', (store) => store.put(entry));
    },
    async clearRestoreJournal(accountId) {
      await runTx(STORE_JOURNAL, 'readwrite', (store) => store.delete(accountId));
    },
  };
}

export class BackupCenterService {
  private readonly driver: BackupVaultDriver;
  private readonly nowFn: () => number;
  private readonly accountLocks = new Map<string, Promise<unknown>>();
  private readonly defaultIterations?: number;

  constructor(options?: {
    driver?: BackupVaultDriver;
    nowFn?: () => number;
    pbkdf2Iterations?: number;
  }) {
    this.driver =
      options?.driver ??
      (typeof indexedDB !== 'undefined'
        ? createIndexedDbBackupVaultDriver()
        : createInMemoryBackupVaultDriver());
    this.nowFn = options?.nowFn ?? (() => Date.now());
    this.defaultIterations = options?.pbkdf2Iterations;
  }

  /** Serializes mutating operations per account to prevent concurrent write corruption. */
  private async withAccountLock<T>(accountId: string, fn: () => Promise<T>): Promise<T> {
    const key = normalizeAccountId(accountId);
    const previous = this.accountLocks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = previous.then(() => current);
    this.accountLocks.set(key, chained);

    await previous;
    try {
      return await fn();
    } finally {
      release();
      if (this.accountLocks.get(key) === chained) {
        this.accountLocks.delete(key);
      }
    }
  }

  public async getSettings(accountId: string): Promise<BackupScheduleSettings> {
    const acc = normalizeAccountId(accountId);
    const existing = await this.driver.getSettings(acc);
    return existing ?? defaultSettings(acc);
  }

  public async updateSettings(
    accountId: string,
    patch: Partial<Pick<BackupScheduleSettings, 'autoBackupEnabled' | 'intervalHours' | 'retentionCount'>>,
  ): Promise<BackupScheduleSettings> {
    const acc = normalizeAccountId(accountId);
    return this.withAccountLock(acc, async () => {
      const current = await this.getSettings(acc);
      const autoBackupEnabled =
        typeof patch.autoBackupEnabled === 'boolean'
          ? patch.autoBackupEnabled
          : current.autoBackupEnabled;
      const intervalHours =
        patch.intervalHours === 6 ||
        patch.intervalHours === 12 ||
        patch.intervalHours === 24 ||
        patch.intervalHours === 168
          ? patch.intervalHours
          : current.intervalHours;
      const retentionCount =
        typeof patch.retentionCount === 'number' && Number.isFinite(patch.retentionCount)
          ? Math.max(2, Math.min(30, Math.round(patch.retentionCount)))
          : current.retentionCount;

      const nextScheduledAtIso = autoBackupEnabled
        ? new Date(this.nowFn() + intervalHours * 60 * 60 * 1000).toISOString()
        : null;

      const updated: BackupScheduleSettings = {
        ...current,
        accountId: acc,
        autoBackupEnabled,
        intervalHours,
        retentionCount,
        nextScheduledAtIso,
      };
      await this.driver.putSettings(updated);
      await this.enforceRetentionLocked(acc, retentionCount);
      return updated;
    });
  }

  public async listBackups(accountId: string): Promise<StoredBackupRecord[]> {
    return this.driver.listBackups(normalizeAccountId(accountId));
  }

  public async createEncryptedBackup(params: {
    accountId: string;
    appState: AppState;
    passphrase?: string;
    recoveryKey?: string;
    label?: string;
    kind?: 'manual' | 'auto' | 'pre_restore';
    domains?: readonly BackupDomainId[];
    orionMemories?: OrionMemory[];
    automationRules?: AutomationRule[];
    persistenceRevision?: number;
    appVersion?: string;
  }): Promise<StoredBackupRecord> {
    const acc = normalizeAccountId(params.accountId);
    return this.withAccountLock(acc, async () => {
      const nowIso = new Date(this.nowFn()).toISOString();
      const payload = buildBackupSnapshotPayload({
        accountId: acc,
        appState: params.appState,
        orionMemories: params.orionMemories,
        automationRules: params.automationRules,
        operationalHistory: {
          persistenceRevision: params.persistenceRevision,
        },
        domains: params.domains ?? ALL_BACKUP_DOMAIN_IDS,
        appVersion: params.appVersion || '2.0.0',
        exportedAtIso: nowIso,
      });

      const envelope = await encryptBackupV2({
        payload,
        passphrase: params.passphrase,
        recoveryKey: params.recoveryKey,
        label: params.label,
        kind: params.kind ?? 'manual',
        iterations: this.defaultIterations,
      });

      const serializedEnvelope = JSON.stringify(envelope);
      const byteSize = new TextEncoder().encode(serializedEnvelope).byteLength;

      const record: StoredBackupRecord = {
        id: envelope.backupId,
        accountId: acc,
        label: envelope.label,
        kind: envelope.kind,
        createdAtIso: envelope.createdAtIso,
        byteSize,
        outerSha256: envelope.outerSha256,
        schemaVersion: envelope.schemaVersion,
        domains: [...envelope.domains],
        hasRecoveryKeySlot: envelope.keySlots.some((s) => s.type === 'recovery_key'),
        integrityStatus: 'verified',
        verifiedAtIso: nowIso,
        storageTarget: 'local_indexeddb',
        envelope,
      };

      try {
        await this.driver.putBackup(record);
      } catch (err) {
        const settings = await this.getSettings(acc);
        await this.driver
          .putSettings({
            ...settings,
            lastError: err instanceof Error ? err.message : 'Falha ao salvar backup.',
          })
          .catch(() => {});
        throw err;
      }

      const settings = await this.getSettings(acc);
      const nextScheduledAtIso = settings.autoBackupEnabled
        ? new Date(this.nowFn() + settings.intervalHours * 60 * 60 * 1000).toISOString()
        : null;
      await this.driver.putSettings({
        ...settings,
        lastBackupAtIso: nowIso,
        nextScheduledAtIso,
        lastError: null,
      });

      await this.enforceRetentionLocked(acc, settings.retentionCount);
      return record;
    });
  }

  private async enforceRetentionLocked(accountId: string, retentionCount: number): Promise<number> {
    const all = await this.driver.listBackups(accountId);
    const keep = Math.max(2, retentionCount);
    if (all.length <= keep) return 0;

    // Always keep the latest pre_restore safety snapshot if present
    const latestPreRestore = all.find((b) => b.kind === 'pre_restore')?.id;
    const toDelete = all.slice(keep).filter((b) => b.id !== latestPreRestore);
    let removed = 0;
    for (const item of toDelete) {
      if (await this.driver.deleteBackup(accountId, item.id)) {
        removed += 1;
      }
    }
    return removed;
  }

  public async deleteBackup(accountId: string, backupId: string): Promise<boolean> {
    const acc = normalizeAccountId(accountId);
    return this.withAccountLock(acc, () => this.driver.deleteBackup(acc, backupId));
  }

  /**
   * Verifies outer SHA-256 fingerprint and, when a passphrase/recoveryKey is supplied,
   * performs full AES-256-GCM decryption + inner SHA-256 verification.
   */
  public async verifyStoredBackup(params: {
    accountId: string;
    backupId: string;
    secret?: string;
  }): Promise<{
    ok: boolean;
    integrityStatus: 'verified' | 'corrupted';
    fullCryptoVerified: boolean;
    message: string;
  }> {
    const acc = normalizeAccountId(params.accountId);
    return this.withAccountLock(acc, async () => {
      const rec = await this.driver.getBackup(acc, params.backupId);
      if (!rec) {
        return {
          ok: false,
          integrityStatus: 'corrupted',
          fullCryptoVerified: false,
          message: 'Backup não encontrado no cofre desta conta.',
        };
      }

      const outer = await verifyEncryptedEnvelopeOuterIntegrity(rec.envelope);
      const nowIso = new Date(this.nowFn()).toISOString();
      if (!outer.ok) {
        await this.driver.putBackup({
          ...rec,
          integrityStatus: 'corrupted',
          verifiedAtIso: nowIso,
        });
        return {
          ok: false,
          integrityStatus: 'corrupted',
          fullCryptoVerified: false,
          message: outer.message,
        };
      }

      if (params.secret?.trim()) {
        try {
          await decryptBackupV2(rec.envelope, params.secret.trim(), { expectedAccountId: acc });
          await this.driver.putBackup({
            ...rec,
            integrityStatus: 'verified',
            verifiedAtIso: nowIso,
          });
          return {
            ok: true,
            integrityStatus: 'verified',
            fullCryptoVerified: true,
            message: 'Integridade total verificada (AES-256-GCM + SHA-256 externo e interno).',
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Falha na verificação criptográfica.';
          const isTamper = msg.includes('SHA-256') || msg.includes('corrompido');
          if (isTamper) {
            await this.driver.putBackup({
              ...rec,
              integrityStatus: 'corrupted',
              verifiedAtIso: nowIso,
            });
          }
          return {
            ok: false,
            integrityStatus: isTamper ? 'corrupted' : 'verified',
            fullCryptoVerified: false,
            message: msg,
          };
        }
      }

      await this.driver.putBackup({
        ...rec,
        integrityStatus: 'verified',
        verifiedAtIso: nowIso,
      });
      return {
        ok: true,
        integrityStatus: 'verified',
        fullCryptoVerified: false,
        message: 'Envelope íntegro (SHA-256 externo verificado). Informe a senha para validar a descriptografia completa.',
      };
    });
  }

  public async previewBackupText(params: {
    rawText: string;
    secret?: string;
    currentState: AppState;
    currentAccountId: string;
    currentMemories?: OrionMemory[];
    currentAutomationRules?: AutomationRule[];
    allowCrossAccount?: boolean;
  }): Promise<{ parsed: ParsedBackupInput; preview: BackupRestorePreview }> {
    const acc = normalizeAccountId(params.currentAccountId);
    const parsed = await parseAndMigrateBackupText(params.rawText, params.secret, {
      expectedAccountId: params.allowCrossAccount ? undefined : acc,
    });
    const preview = buildBackupRestorePreview({
      parsed,
      currentState: params.currentState,
      currentAccountId: acc,
      currentMemories: params.currentMemories,
      currentAutomationRules: params.currentAutomationRules,
    });
    return { parsed, preview };
  }

  public async previewStoredBackup(params: {
    accountId: string;
    backupId: string;
    secret: string;
    currentState: AppState;
    currentMemories?: OrionMemory[];
    currentAutomationRules?: AutomationRule[];
  }): Promise<{ parsed: ParsedBackupInput; preview: BackupRestorePreview }> {
    const acc = normalizeAccountId(params.accountId);
    const rec = await this.driver.getBackup(acc, params.backupId);
    if (!rec) {
      throw new BackupStorageError('STORAGE_FAILURE', 'Backup não encontrado para esta conta.');
    }
    return this.previewBackupText({
      rawText: JSON.stringify(rec.envelope),
      secret: params.secret,
      currentState: params.currentState,
      currentAccountId: acc,
      currentMemories: params.currentMemories,
      currentAutomationRules: params.currentAutomationRules,
    });
  }

  /**
   * Executes a full or selective restore safely:
   * 1) Always creates an encrypted preventive snapshot of the current state first.
   * 2) Writes an `in_progress` restore journal entry (detectable after crash/reload).
   * 3) Applies the restored state; automatically rolls back on any error.
   */
  public async executeSafeRestore(params: {
    accountId: string;
    parsed: ParsedBackupInput;
    selectedDomains: readonly BackupDomainId[];
    currentState: AppState;
    preventiveSecret: string;
    recoveryKey?: string;
    currentMemories?: OrionMemory[];
    currentAutomationRules?: AutomationRule[];
    applyRestoredState: (result: {
      nextState: AppState;
      nextMemories?: OrionMemory[];
      nextAutomationRules?: AutomationRule[];
    }) => Promise<void> | void;
    /** Optional test hook to simulate a sudden process crash mid-restore before completion. */
    simulateInterruptBeforeCommit?: boolean;
  }): Promise<{
    ok: true;
    preventiveBackupId: string;
    restoredDomains: BackupDomainId[];
    nextState: AppState;
    nextMemories?: OrionMemory[];
    nextAutomationRules?: AutomationRule[];
  }> {
    const acc = normalizeAccountId(params.accountId);
    if (!params.selectedDomains.length) {
      throw new Error('Selecione ao menos um domínio para restaurar.');
    }

    // Step 1: Preventive backup BEFORE touching anything (outside lock so lock stays re-entrant-free)
    const preventive = await this.createEncryptedBackup({
      accountId: acc,
      appState: params.currentState,
      passphrase: params.preventiveSecret.length >= 8 ? params.preventiveSecret : undefined,
      recoveryKey: params.recoveryKey || (params.preventiveSecret.length < 8 ? params.preventiveSecret : undefined),
      label: `Preventivo antes de restaurar (${params.parsed.payload.backupId.slice(0, 12)})`,
      kind: 'pre_restore',
      orionMemories: params.currentMemories,
      automationRules: params.currentAutomationRules,
    });

    return this.withAccountLock(acc, async () => {
      const previousSnapshot = structuredClone(params.currentState);
      const restoreId = `rst_${this.nowFn().toString(36)}`;
      const journal: RestoreJournalEntry = {
        accountId: acc,
        restoreId,
        targetBackupId: params.parsed.payload.backupId,
        preventiveBackupId: preventive.id,
        preventiveStateSnapshot: previousSnapshot,
        selectedDomains: [...params.selectedDomains],
        status: 'in_progress',
        startedAtIso: new Date(this.nowFn()).toISOString(),
      };
      await this.driver.putRestoreJournal(journal);

      const merged = applyBackupDomainsToState({
        currentState: params.currentState,
        backupPayload: params.parsed.payload,
        selectedDomains: params.selectedDomains,
      });

      if (params.simulateInterruptBeforeCommit) {
        // Leaves journal `in_progress` intentionally to simulate power loss / tab kill mid-restore
        throw new Error('RESTORE_INTERRUPTED_MID_FLIGHT');
      }

      try {
        await params.applyRestoredState(merged);
        await this.driver.putRestoreJournal({
          ...journal,
          status: 'completed',
          finishedAtIso: new Date(this.nowFn()).toISOString(),
        });
        return {
          ok: true,
          preventiveBackupId: preventive.id,
          restoredDomains: [...params.selectedDomains],
          ...merged,
        };
      } catch (err) {
        // Automatic rollback to preventive snapshot on apply failure
        try {
          await params.applyRestoredState({
            nextState: previousSnapshot,
            ...(params.currentMemories ? { nextMemories: params.currentMemories } : {}),
            ...(params.currentAutomationRules
              ? { nextAutomationRules: params.currentAutomationRules }
              : {}),
          });
        } catch {
          // Journal preserves `preventiveStateSnapshot` for manual recovery on restart
        }
        await this.driver.putRestoreJournal({
          ...journal,
          status: 'rolled_back',
          finishedAtIso: new Date(this.nowFn()).toISOString(),
          error: err instanceof Error ? err.message : 'restore_apply_failed',
        });
        throw err;
      }
    });
  }

  public async getRestoreJournal(accountId: string): Promise<RestoreJournalEntry | null> {
    return this.driver.getRestoreJournal(normalizeAccountId(accountId));
  }

  /**
   * Detects an interrupted restore (`status === 'in_progress'`) or rolls back the last restore
   * cleanly using the preventive snapshot stored in the restore journal.
   */
  public async rollbackFromRestoreJournal(
    accountId: string,
    applyState: (state: AppState) => Promise<void> | void,
  ): Promise<{ rolledBack: boolean; restoredFromBackupId?: string }> {
    const acc = normalizeAccountId(accountId);
    return this.withAccountLock(acc, async () => {
      const journal = await this.driver.getRestoreJournal(acc);
      if (!journal || !journal.preventiveStateSnapshot) {
        return { rolledBack: false };
      }
      await applyState(structuredClone(journal.preventiveStateSnapshot));
      await this.driver.putRestoreJournal({
        ...journal,
        status: 'rolled_back',
        finishedAtIso: new Date(this.nowFn()).toISOString(),
      });
      return {
        rolledBack: true,
        restoredFromBackupId: journal.preventiveBackupId,
      };
    });
  }

  /**
   * Checks whether an automatic backup is currently due based on persisted schedule settings.
   */
  public async isAutoBackupDue(accountId: string): Promise<boolean> {
    const settings = await this.getSettings(accountId);
    if (!settings.autoBackupEnabled || !settings.nextScheduledAtIso) return false;
    const dueAt = Date.parse(settings.nextScheduledAtIso);
    if (Number.isNaN(dueAt)) return false;
    return this.nowFn() >= dueAt;
  }
}

export const defaultBackupCenterService = new BackupCenterService();
