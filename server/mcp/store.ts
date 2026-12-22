import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_ORION_TIMEZONE } from '../orion/timeEngine';
import { McpPostgresBackend, type PgPoolLike } from './pgBackend';
import {
  ALL_MCP_DOMAINS,
  DEFAULT_MCP_POLICIES,
  type McpApprovalEntry,
  type McpAuditLogEntry,
  type McpClientPendingOp,
  type McpPermissionMode,
  type McpPolicyMap,
  type McpStoreData,
  type McpTokenRecord,
  type McpWorkspaceSnapshot,
} from './types';

const MAX_AUDIT_LOGS = 200;
const MAX_RESOLVED_APPROVALS = 100;

function retainApprovals(approvals: McpApprovalEntry[]): McpApprovalEntry[] {
  let resolved = 0;
  return approvals.filter(({ status }) => {
    if (status === 'pending' || status === 'approved' || status === 'uncertain') return true;
    return resolved++ < MAX_RESOLVED_APPROVALS;
  });
}

export function createEmptyWorkspaceSnapshot(nowIso = new Date().toISOString()): McpWorkspaceSnapshot {
  return {
    missions: [],
    habits: [],
    attributes: [
      { id: 'attr-foco', name: 'Foco', color: 'lavender', icon: 'target', xp: 0 },
      { id: 'attr-saude', name: 'Saúde', color: 'sage', icon: 'heart', xp: 0 },
      { id: 'attr-estudo', name: 'Estudo', color: 'amber', icon: 'book', xp: 0 },
    ],
    rewards: [],
    redemptions: [],
    freeWindows: [],
    focusSessions: [],
    orionMemories: [],
    calendarEvents: [],
    profile: {
      name: 'Usuário',
      timezone: DEFAULT_ORION_TIMEZONE,
    },
    totalXp: 0,
    coins: 0,
    timezone: DEFAULT_ORION_TIMEZONE,
    googleConnected: false,
    revision: 0,
    syncedAt: nowIso,
  };
}

export function createDefaultStoreData(nowIso = new Date().toISOString()): McpStoreData {
  return {
    version: 1,
    tokens: [],
    policies: { ...DEFAULT_MCP_POLICIES },
    toolOverrides: {},
    approvals: [],
    auditLogs: [],
    workspace: createEmptyWorkspaceSnapshot(nowIso),
    pendingClientOps: [],
    updatedAt: nowIso,
  };
}

function isValidPermissionMode(value: unknown): value is McpPermissionMode {
  return value === 'allow' || value === 'ask' || value === 'deny';
}

function hydrateStoreData(raw: unknown): McpStoreData {
  const defaults = createDefaultStoreData();
  if (!raw || typeof raw !== 'object') {
    return defaults;
  }

  const obj = raw as Partial<McpStoreData>;
  const policies: McpPolicyMap = { ...DEFAULT_MCP_POLICIES };
  if (obj.policies && typeof obj.policies === 'object') {
    for (const domain of ALL_MCP_DOMAINS) {
      const candidate = (obj.policies as Record<string, unknown>)[domain];
      if (isValidPermissionMode(candidate)) {
        policies[domain] = candidate;
      }
    }
  }

  const toolOverrides: Record<string, McpPermissionMode> = {};
  if (obj.toolOverrides && typeof obj.toolOverrides === 'object') {
    for (const [key, val] of Object.entries(obj.toolOverrides)) {
      if (typeof key === 'string' && key.trim() && isValidPermissionMode(val)) {
        toolOverrides[key.trim()] = val;
      }
    }
  }

  const rawWs = obj.workspace && typeof obj.workspace === 'object' ? obj.workspace : undefined;
  const workspace: McpWorkspaceSnapshot = {
    ...defaults.workspace,
    ...(rawWs || {}),
    missions: Array.isArray(rawWs?.missions) ? rawWs.missions : defaults.workspace.missions,
    habits: Array.isArray(rawWs?.habits) ? rawWs.habits : defaults.workspace.habits,
    attributes:
      Array.isArray(rawWs?.attributes) && rawWs.attributes.length > 0
        ? rawWs.attributes
        : defaults.workspace.attributes,
    rewards: Array.isArray(rawWs?.rewards) ? rawWs.rewards : defaults.workspace.rewards,
    redemptions: Array.isArray(rawWs?.redemptions) ? rawWs.redemptions : defaults.workspace.redemptions,
    freeWindows: Array.isArray(rawWs?.freeWindows) ? rawWs.freeWindows : defaults.workspace.freeWindows,
    focusSessions: Array.isArray(rawWs?.focusSessions)
      ? rawWs.focusSessions
      : defaults.workspace.focusSessions,
    orionMemories: Array.isArray(rawWs?.orionMemories)
      ? rawWs.orionMemories
      : defaults.workspace.orionMemories,
    calendarEvents: Array.isArray(rawWs?.calendarEvents)
      ? rawWs.calendarEvents
      : defaults.workspace.calendarEvents,
    profile:
      rawWs?.profile && typeof rawWs.profile === 'object'
        ? { ...defaults.workspace.profile, ...rawWs.profile }
        : defaults.workspace.profile,
    totalXp: typeof rawWs?.totalXp === 'number' && Number.isFinite(rawWs.totalXp) ? rawWs.totalXp : 0,
    coins: typeof rawWs?.coins === 'number' && Number.isFinite(rawWs.coins) ? rawWs.coins : 0,
    timezone:
      typeof rawWs?.timezone === 'string' && rawWs.timezone.trim()
        ? rawWs.timezone.trim()
        : DEFAULT_ORION_TIMEZONE,
    revision: typeof rawWs?.revision === 'number' && Number.isFinite(rawWs.revision) ? rawWs.revision : 0,
    syncedAt: typeof rawWs?.syncedAt === 'string' ? rawWs.syncedAt : defaults.workspace.syncedAt,
  };

  return {
    version: 1,
    tokens: Array.isArray(obj.tokens) ? (obj.tokens as McpTokenRecord[]) : [],
    policies,
    toolOverrides,
    approvals: Array.isArray(obj.approvals)
      ? retainApprovals(obj.approvals as McpApprovalEntry[])
      : [],
    auditLogs: Array.isArray(obj.auditLogs)
      ? (obj.auditLogs as McpAuditLogEntry[]).slice(0, MAX_AUDIT_LOGS)
      : [],
    workspace,
    pendingClientOps: Array.isArray(obj.pendingClientOps)
      ? (obj.pendingClientOps as McpClientPendingOp[])
      : [],
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : defaults.updatedAt,
  };
}

export type McpStorageMode = 'postgres' | 'file' | 'memory';

/** A write may have reached the database even when its acknowledgement was lost. */
export class McpPersistenceError extends Error {
  constructor() {
    super('MCP persistence could not be confirmed; the operation may have completed.');
    this.name = 'McpPersistenceError';
  }
}

export function resolveDefaultMcpDataDir(env: NodeJS.ProcessEnv = process.env): string {
  const configured = (env.MCP_DATA_DIR || '').trim();
  if (configured) {
    return configured;
  }
  return path.join(os.tmpdir(), 'meta-mcp-data');
}

export interface McpStoreOptions {
  dataDir?: string;
  filePath?: string;
  inMemory?: boolean;
  databaseUrl?: string;
  pgPool?: PgPoolLike;
  pgBackend?: McpPostgresBackend;
  env?: NodeJS.ProcessEnv;
  nowFn?: () => number;
}

export class McpStore {
  private readonly filePath: string | null;
  private readonly pgBackend: McpPostgresBackend | null;
  private readonly storageMode: McpStorageMode;
  private readonly nowFn: () => number;
  private data: McpStoreData;
  private writeChain: Promise<void> = Promise.resolve();
  private initPromise: Promise<void> | null = null;
  private lastPersistError: Error | null = null;

  constructor(options: McpStoreOptions = {}) {
    this.nowFn = options.nowFn ?? (() => Date.now());
    const env = options.env ?? process.env;

    if (options.inMemory) {
      this.storageMode = 'memory';
      this.filePath = null;
      this.pgBackend = null;
      this.data = createDefaultStoreData(new Date(this.nowFn()).toISOString());
      return;
    }

    const explicitFileMode = Boolean(options.dataDir || options.filePath);
    const explicitPgUrl = (options.databaseUrl || '').trim();
    const envPgUrl = (env.DATABASE_URL || '').trim();
    const shouldUsePostgres = Boolean(
      options.pgBackend ||
        options.pgPool ||
        explicitPgUrl ||
        (!explicitFileMode && envPgUrl),
    );

    if (shouldUsePostgres) {
      this.storageMode = 'postgres';
      this.filePath = null;
      this.pgBackend =
        options.pgBackend ??
        new McpPostgresBackend({
          connectionString: explicitPgUrl || envPgUrl,
          env,
          pool: options.pgPool,
        });
      this.data = createDefaultStoreData(new Date(this.nowFn()).toISOString());
      return;
    }

    this.storageMode = 'file';
    this.pgBackend = null;
    const baseDir = options.dataDir || resolveDefaultMcpDataDir(env);
    this.filePath = options.filePath || path.join(baseDir, 'mcp-store.json');
    this.data = this.loadFromDisk();
  }

  public getStorageMode(): McpStorageMode {
    return this.storageMode;
  }

  public getFilePath(): string | null {
    return this.filePath;
  }

  public getLastPersistError(): Error | null {
    return this.lastPersistError;
  }

  public async init(): Promise<void> {
    if (!this.pgBackend) {
      return;
    }
    if (!this.initPromise) {
      const backend = this.pgBackend;
      this.initPromise = (async () => {
        await backend.migrate();
        const loaded = await backend.loadSnapshot(this.data);
        this.data = hydrateStoreData(loaded);
      })();
    }
    try {
      await this.initPromise;
    } catch (err) {
      this.initPromise = null;
      throw err;
    }
  }

  public async close(): Promise<void> {
    try {
      await this.flush();
    } finally {
      if (this.pgBackend) await this.pgBackend.close();
    }
  }

  public nowMs(): number {
    return this.nowFn();
  }

  public nowIso(): string {
    return new Date(this.nowFn()).toISOString();
  }

  private loadFromDisk(): McpStoreData {
    if (!this.filePath) {
      return createDefaultStoreData(this.nowIso());
    }
    let content: string;
    try {
      content = fs.readFileSync(this.filePath, 'utf8');
    } catch (err) {
      // Only a missing file means a first run; unreadable data must never be reset.
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return createDefaultStoreData(this.nowIso());
      }
      throw new Error('MCP store could not be read; existing data was preserved.');
    }
    try {
      const parsed: unknown = JSON.parse(content);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Invalid snapshot');
      }
      return hydrateStoreData(parsed);
    } catch {
      // Do not start with defaults: a later update would replace the original file.
      throw new Error('MCP store is invalid; existing data was preserved.');
    }
  }

  private persistSync(): void {
    if (!this.filePath) return;
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmpPath = `${this.filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    const serialized = JSON.stringify(this.data, null, 2);
    fs.writeFileSync(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, this.filePath);
    try {
      fs.chmodSync(this.filePath, 0o600);
    } catch {
      // Ignore chmod errors on filesystems without POSIX permissions
    }
  }

  public async flush(): Promise<void> {
    await this.writeChain;
    if (this.lastPersistError) throw new McpPersistenceError();
  }

  private schedulePostgresPersist(): void {
    if (!this.pgBackend) return;
    const backend = this.pgBackend;
    const snapshot = structuredClone(this.data);
    this.writeChain = this.writeChain
      .then(async () => {
        // Do not silently overwrite an unconfirmed write with a newer snapshot.
        // Recovery requires reconciliation; a failed COMMIT can have succeeded.
        if (this.lastPersistError) return;
        await backend.saveSnapshot(snapshot);
      })
      .catch((err) => {
        this.lastPersistError = err instanceof Error ? err : new Error(String(err));
        console.error('[META MCP Postgres] Snapshot persistence could not be confirmed.');
      });
  }

  private schedulePersist(): void {
    if (this.pgBackend) {
      this.schedulePostgresPersist();
      return;
    }
    if (!this.filePath) return;
    this.writeChain = this.writeChain
      .then(() => {
        if (this.lastPersistError) return;
        this.persistSync();
      })
      .catch((err) => {
        this.lastPersistError = err instanceof Error ? err : new Error(String(err));
        console.error('[META MCP] Snapshot persistence could not be confirmed.');
      });
  }

  public getSnapshot(): McpStoreData {
    return structuredClone(this.data);
  }

  public getWorkspace(): McpWorkspaceSnapshot {
    return structuredClone(this.data.workspace);
  }

  public getPolicies(): {
    policies: McpPolicyMap;
    toolOverrides: Record<string, McpPermissionMode>;
  } {
    return {
      policies: { ...this.data.policies },
      toolOverrides: { ...this.data.toolOverrides },
    };
  }

  public getTokensRaw(): McpTokenRecord[] {
    return structuredClone(this.data.tokens);
  }

  public getApprovals(): McpApprovalEntry[] {
    return structuredClone(this.data.approvals);
  }

  public getAuditLogs(limit = 60): McpAuditLogEntry[] {
    const safeLimit = Math.max(1, Math.min(MAX_AUDIT_LOGS, Math.round(limit)));
    return structuredClone(this.data.auditLogs.slice(0, safeLimit));
  }

  public getAuditLogById(id: string): McpAuditLogEntry | undefined {
    const found = this.data.auditLogs.find((entry) => entry.id === id);
    return found ? structuredClone(found) : undefined;
  }

  public getPendingClientOps(): McpClientPendingOp[] {
    return structuredClone(this.data.pendingClientOps);
  }

  public update(mutator: (draft: McpStoreData) => void): McpStoreData {
    mutator(this.data);
    this.data.approvals = retainApprovals(this.data.approvals);
    this.data.auditLogs = this.data.auditLogs.slice(0, MAX_AUDIT_LOGS);
    this.data.updatedAt = this.nowIso();
    if (this.pgBackend) {
      this.schedulePostgresPersist();
    } else {
      this.persistSync();
    }
    return this.getSnapshot();
  }

  public updateAsyncPersist(mutator: (draft: McpStoreData) => void): void {
    mutator(this.data);
    this.data.updatedAt = this.nowIso();
    this.schedulePersist();
  }

  public appendAuditLog(entry: McpAuditLogEntry): McpAuditLogEntry {
    this.update((draft) => {
      draft.auditLogs.unshift(structuredClone(entry));
    });
    return structuredClone(entry);
  }

  public markAuditLogUndone(id: string): McpAuditLogEntry | null {
    let updated: McpAuditLogEntry | null = null;
    this.update((draft) => {
      const target = draft.auditLogs.find((item) => item.id === id);
      if (target) {
        target.status = 'undone';
        target.undoneAt = this.nowIso();
        updated = structuredClone(target);
      }
    });
    return updated;
  }

  public enqueueClientOp(op: Omit<McpClientPendingOp, 'id' | 'createdAt'>): McpClientPendingOp {
    const full: McpClientPendingOp = {
      ...op,
      id: `mcpop_${crypto.randomUUID()}`,
      createdAt: this.nowIso(),
    };
    this.update((draft) => {
      draft.pendingClientOps.push(structuredClone(full));
    });
    return full;
  }

  public ackClientOps(opIds: string[]): number {
    if (!Array.isArray(opIds) || opIds.length === 0) return 0;
    const idSet = new Set(opIds.filter((id) => typeof id === 'string' && id.trim()));
    if (idSet.size === 0) return 0;
    let removed = 0;
    this.update((draft) => {
      const before = draft.pendingClientOps.length;
      draft.pendingClientOps = draft.pendingClientOps.filter((op) => !idSet.has(op.id));
      removed = before - draft.pendingClientOps.length;
    });
    return removed;
  }

  public syncWorkspaceFromClient(incoming: Partial<McpWorkspaceSnapshot>, ackOpIds: string[] = []): {
    workspace: McpWorkspaceSnapshot;
    pendingClientOps: McpClientPendingOp[];
    ackedCount: number;
  } {
    const ackSet = new Set(ackOpIds.filter((id) => typeof id === 'string' && id.trim()));
    let ackedCount = 0;

    this.update((draft) => {
      if (ackSet.size > 0) {
        const before = draft.pendingClientOps.length;
        draft.pendingClientOps = draft.pendingClientOps.filter((op) => !ackSet.has(op.id));
        ackedCount = before - draft.pendingClientOps.length;
      }

      // Only overwrite routine/RPG collections when there are no unacknowledged MCP-side mutations waiting for the client
      const hasUnackedMcpMutations = draft.pendingClientOps.length > 0;
      const current = draft.workspace;

      draft.workspace = {
        ...current,
        ...(hasUnackedMcpMutations
          ? {}
          : {
              ...(Array.isArray(incoming.missions) ? { missions: incoming.missions } : {}),
              ...(Array.isArray(incoming.habits) ? { habits: incoming.habits } : {}),
              ...(Array.isArray(incoming.attributes) && incoming.attributes.length > 0
                ? { attributes: incoming.attributes }
                : {}),
              ...(Array.isArray(incoming.rewards) ? { rewards: incoming.rewards } : {}),
              ...(Array.isArray(incoming.redemptions) ? { redemptions: incoming.redemptions } : {}),
              ...(Array.isArray(incoming.focusSessions)
                ? { focusSessions: incoming.focusSessions }
                : {}),
              ...(typeof incoming.totalXp === 'number' && Number.isFinite(incoming.totalXp)
                ? { totalXp: Math.max(0, Math.round(incoming.totalXp)) }
                : {}),
              ...(typeof incoming.coins === 'number' && Number.isFinite(incoming.coins)
                ? { coins: Math.max(0, Math.round(incoming.coins)) }
                : {}),
              ...(Array.isArray(incoming.orionMemories)
                ? { orionMemories: incoming.orionMemories }
                : {}),
            }),
        ...(Array.isArray(incoming.freeWindows) ? { freeWindows: incoming.freeWindows } : {}),
        ...(Array.isArray(incoming.calendarEvents)
          ? { calendarEvents: incoming.calendarEvents }
          : {}),
        ...(incoming.profile && typeof incoming.profile === 'object'
          ? { profile: { ...current.profile, ...incoming.profile } }
          : {}),
        ...(typeof incoming.timezone === 'string' && incoming.timezone.trim()
          ? { timezone: incoming.timezone.trim() }
          : {}),
        ...(typeof incoming.googleConnected === 'boolean'
          ? { googleConnected: incoming.googleConnected }
          : {}),
        ...(typeof incoming.googleUserEmail === 'string'
          ? { googleUserEmail: incoming.googleUserEmail }
          : incoming.googleConnected === false
            ? { googleUserEmail: undefined }
            : {}),
        ...(typeof incoming.googleSessionHandle === 'string' && incoming.googleSessionHandle.trim()
          ? { googleSessionHandle: incoming.googleSessionHandle.trim() }
          : incoming.googleConnected === false
            ? { googleSessionHandle: undefined }
            : {}),
        revision: current.revision + 1,
        syncedAt: this.nowIso(),
      };
    });

    return {
      workspace: this.getWorkspace(),
      pendingClientOps: this.getPendingClientOps(),
      ackedCount,
    };
  }

  public mutateWorkspace(mutator: (ws: McpWorkspaceSnapshot) => void): McpWorkspaceSnapshot {
    this.update((draft) => {
      mutator(draft.workspace);
      draft.workspace.revision += 1;
      draft.workspace.syncedAt = this.nowIso();
    });
    return this.getWorkspace();
  }
}
