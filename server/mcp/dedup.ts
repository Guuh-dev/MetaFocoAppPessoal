import crypto from 'node:crypto';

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

  constructor(options?: { ttlMs?: number; nowFn?: () => number }) {
    this.ttlMs = Math.max(1_000, options?.ttlMs ?? 5 * 60_000);
    this.nowFn = options?.nowFn ?? (() => Date.now());
  }

  public prune(nowMs = this.nowFn()): void {
    for (const [key, entry] of this.entries.entries()) {
      if (entry.expiresAtMs <= nowMs) {
        this.entries.delete(key);
      }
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
}
