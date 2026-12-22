import crypto from 'node:crypto';
import type { PersistedMcpIdempotencyRecord, V3PostgresRepository } from '../persistence/v3Schema';

export interface DedupEntry {
  key: string;
  agentId: string;
  toolName: string;
  recordedAtMs: number;
  expiresAtMs: number;
  cachedResult?: unknown;
}

export type DedupCheckResult =
  | { duplicate: false; key: string }
  | {
      duplicate: true;
      key: string;
      originalAgentId: string;
      recordedAtIso: string;
      cachedResult?: unknown;
    };

export interface McpDedupPersistenceAdapter {
  get(key: string, nowMs: number): Promise<PersistedMcpIdempotencyRecord | null>;
  record(entry: PersistedMcpIdempotencyRecord): Promise<void>;
  prune?(nowMs: number): Promise<number>;
}

export function createPostgresMcpDedupAdapter(
  repo: Pick<
    V3PostgresRepository,
    'getMcpIdempotencyKey' | 'recordMcpIdempotencyKey' | 'pruneExpiredMcpIdempotencyKeys'
  >,
): McpDedupPersistenceAdapter {
  return {
    get: (key, nowMs) => repo.getMcpIdempotencyKey(key, nowMs),
    record: (entry) => repo.recordMcpIdempotencyKey(entry),
    prune: (nowMs) => repo.pruneExpiredMcpIdempotencyKeys(nowMs),
  };
}

function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    sorted[key] = canonicalizeValue((value as Record<string, unknown>)[key]);
  }
  return sorted;
}

/**
 * Produces a deterministic SHA-256 action fingerprint independent of object key order.
 * If caller supplies an explicit idempotencyKey, it is preferred for exact retry matching.
 */
export function buildAgentActionKey(params: {
  toolName: string;
  args: Record<string, unknown>;
  explicitIdempotencyKey?: string;
}): string {
  const explicit = params.explicitIdempotencyKey?.trim();
  if (explicit) {
    return `idem:${params.toolName}:${explicit}`;
  }
  const canonical = JSON.stringify(canonicalizeValue(params.args));
  const hash = crypto.createHash('sha256').update(`${params.toolName}:${canonical}`, 'utf8').digest('hex');
  return `hash:${params.toolName}:${hash}`;
}

export class AgentActionDeduplicator {
  private readonly entries = new Map<string, DedupEntry>();
  private readonly ttlMs: number;
  private readonly nowFn: () => number;
  private persistence?: McpDedupPersistenceAdapter;

  constructor(options?: {
    ttlMs?: number;
    nowFn?: () => number;
    persistence?: McpDedupPersistenceAdapter;
  }) {
    this.ttlMs = Math.max(1_000, options?.ttlMs ?? 5 * 60_000);
    this.nowFn = options?.nowFn ?? (() => Date.now());
    this.persistence = options?.persistence;
  }

  public attachPersistence(adapter: McpDedupPersistenceAdapter): void {
    this.persistence = adapter;
  }

  public isPersistent(): boolean {
    return Boolean(this.persistence);
  }

  public prune(nowMs = this.nowFn()): void {
    for (const [key, entry] of this.entries.entries()) {
      if (entry.expiresAtMs <= nowMs) {
        this.entries.delete(key);
      }
    }
  }

  public async pruneDurable(nowMs = this.nowFn()): Promise<void> {
    this.prune(nowMs);
    if (this.persistence?.prune) {
      await this.persistence.prune(nowMs);
    }
  }

  public check(params: {
    toolName: string;
    args: Record<string, unknown>;
    explicitIdempotencyKey?: string;
  }): DedupCheckResult {
    const nowMs = this.nowFn();
    this.prune(nowMs);
    const key = buildAgentActionKey(params);
    const existing = this.entries.get(key);
    if (!existing) {
      return { duplicate: false, key };
    }
    return {
      duplicate: true,
      key,
      originalAgentId: existing.agentId,
      recordedAtIso: new Date(existing.recordedAtMs).toISOString(),
      cachedResult: existing.cachedResult,
    };
  }

  /**
   * Checks local memory cache first and falls back to PostgreSQL `mcp_idempotency_keys`
   * so retries and cross-agent duplicates are caught even after server restarts.
   */
  public async checkDurable(params: {
    toolName: string;
    args: Record<string, unknown>;
    explicitIdempotencyKey?: string;
  }): Promise<DedupCheckResult> {
    const local = this.check(params);
    if (local.duplicate || !this.persistence) {
      return local;
    }
    const nowMs = this.nowFn();
    const persisted = await this.persistence.get(local.key, nowMs);
    if (!persisted || persisted.expiresAtMs <= nowMs) {
      return local;
    }
    const entry: DedupEntry = {
      key: persisted.key,
      agentId: persisted.agentId,
      toolName: persisted.toolName,
      recordedAtMs: persisted.recordedAtMs,
      expiresAtMs: persisted.expiresAtMs,
      cachedResult: persisted.cachedResult,
    };
    this.entries.set(entry.key, entry);
    return {
      duplicate: true,
      key: entry.key,
      originalAgentId: entry.agentId,
      recordedAtIso: new Date(entry.recordedAtMs).toISOString(),
      cachedResult: entry.cachedResult,
    };
  }

  public record(params: {
    agentId: string;
    toolName: string;
    args: Record<string, unknown>;
    explicitIdempotencyKey?: string;
    result?: unknown;
  }): DedupEntry {
    const nowMs = this.nowFn();
    this.prune(nowMs);
    const key = buildAgentActionKey(params);
    const entry: DedupEntry = {
      key,
      agentId: params.agentId.trim() || 'unknown-agent',
      toolName: params.toolName,
      recordedAtMs: nowMs,
      expiresAtMs: nowMs + this.ttlMs,
      cachedResult: params.result,
    };
    this.entries.set(key, entry);
    return entry;
  }

  public async recordDurable(params: {
    agentId: string;
    toolName: string;
    args: Record<string, unknown>;
    explicitIdempotencyKey?: string;
    result?: unknown;
  }): Promise<DedupEntry> {
    const entry = this.record(params);
    if (this.persistence) {
      await this.persistence.record(entry);
    }
    return entry;
  }
}
