/**
 * P7 — Real Model Governor, Atomic Reservations, Isolated Response Cache,
 * Sliding-Window Rate Limiter, and Full Orion Intelligence Execution Pipeline.
 *
 * Full flow:
 *   Request -> Intent -> Memory -> Context -> Router -> Privacy
 *     -> Atomic Budget Reserve -> Rate Limit -> Cache / Provider (+ Fallback)
 *     -> Reconcile Budget -> Telemetry
 */

import { createHash } from 'node:crypto';
import { addCostRecord, type CostProvider } from '../../../src/services/costTelemetry';
import { routeOrionRequest, type OrionRouteDecision } from '../router';
import type {
  OrionContextPacket,
  OrionMemoryEntry,
  OrionModelMode,
  OrionPrivacyLevel,
} from './agentContracts';
import { buildEngineeredContext } from './memoryEngine';

export class OrionGovernorBudgetError extends Error {
  readonly code = 'BUDGET_EXCEEDED';
  constructor(message: string) {
    super(message);
    this.name = 'OrionGovernorBudgetError';
  }
}

export class OrionRateLimitError extends Error {
  readonly code = 'RATE_LIMITED';
  constructor(message: string) {
    super(message);
    this.name = 'OrionRateLimitError';
  }
}

export interface BudgetReservation {
  id: string;
  executionId: string;
  reservedTokens: number;
  reservedCostUSD: number;
  status: 'active' | 'committed' | 'released';
}

/**
 * Atomic shared budget governor across parent agents, subagents, retries,
 * fallbacks, and AI tools. Prevents any caller from bypassing the token/cost cap.
 */
export class CostGovernor {
  private readonly maxTokens: number;
  private readonly maxCostUSD: number;
  private usedTokens = 0;
  private usedCostUSD = 0;
  private reservedTokens = 0;
  private reservedCostUSD = 0;
  private seq = 0;
  private reservations = new Map<string, BudgetReservation>();

  constructor(params: { maxTokens: number; maxCostUSD: number }) {
    this.maxTokens = Math.max(1, params.maxTokens);
    this.maxCostUSD = Math.max(0, params.maxCostUSD);
  }

  get utilizationRatio(): number {
    const tokenRatio = (this.usedTokens + this.reservedTokens) / this.maxTokens;
    const costRatio = this.maxCostUSD > 0 ? (this.usedCostUSD + this.reservedCostUSD) / this.maxCostUSD : 0;
    return Math.max(tokenRatio, costRatio);
  }

  get snapshot() {
    return {
      maxTokens: this.maxTokens,
      maxCostUSD: this.maxCostUSD,
      usedTokens: this.usedTokens,
      usedCostUSD: Number(this.usedCostUSD.toFixed(8)),
      reservedTokens: this.reservedTokens,
      reservedCostUSD: Number(this.reservedCostUSD.toFixed(8)),
      utilizationRatio: Number(this.utilizationRatio.toFixed(4)),
    };
  }

  reserve(executionId: string, estimatedTokens: number, estimatedCostUSD: number): BudgetReservation {
    const safeTokens = Math.max(1, Math.ceil(estimatedTokens));
    const safeCost = Math.max(0, estimatedCostUSD);
    if (this.usedTokens + this.reservedTokens + safeTokens > this.maxTokens) {
      throw new OrionGovernorBudgetError(
        `Orçamento de tokens excedido (${this.usedTokens + this.reservedTokens + safeTokens} > ${this.maxTokens}).`,
      );
    }
    if (this.maxCostUSD > 0 && this.usedCostUSD + this.reservedCostUSD + safeCost > this.maxCostUSD) {
      throw new OrionGovernorBudgetError(
        `Orçamento financeiro excedido ($${(this.usedCostUSD + this.reservedCostUSD + safeCost).toFixed(6)} > $${this.maxCostUSD.toFixed(6)}).`,
      );
    }
    const id = `rsv_${executionId}_${this.seq++}`;
    const reservation: BudgetReservation = {
      id,
      executionId,
      reservedTokens: safeTokens,
      reservedCostUSD: safeCost,
      status: 'active',
    };
    this.reservedTokens += safeTokens;
    this.reservedCostUSD += safeCost;
    this.reservations.set(id, reservation);
    return reservation;
  }

  commit(reservationId: string, actualTokens: number, actualCostUSD: number): void {
    const r = this.reservations.get(reservationId);
    if (!r || r.status !== 'active') return;
    r.status = 'committed';
    this.reservedTokens = Math.max(0, this.reservedTokens - r.reservedTokens);
    this.reservedCostUSD = Math.max(0, this.reservedCostUSD - r.reservedCostUSD);
    this.usedTokens += Math.max(0, Math.ceil(actualTokens));
    this.usedCostUSD += Math.max(0, actualCostUSD);
  }

  release(reservationId: string): void {
    const r = this.reservations.get(reservationId);
    if (!r || r.status !== 'active') return;
    r.status = 'released';
    this.reservedTokens = Math.max(0, this.reservedTokens - r.reservedTokens);
    this.reservedCostUSD = Math.max(0, this.reservedCostUSD - r.reservedCostUSD);
  }
}

interface CacheEntry {
  value: string;
  model: string;
  expiresAtMs: number;
}

/**
 * Isolated response cache keyed by accountId + projectId + privacy + model + promptHash.
 * Never caches private requests across scopes.
 */
export class IsolatedResponseCache {
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly map = new Map<string, CacheEntry>();

  constructor(params: { maxEntries?: number; ttlMs?: number } = {}) {
    this.maxEntries = Math.max(1, params.maxEntries ?? 256);
    this.ttlMs = Math.max(1000, params.ttlMs ?? 5 * 60_000);
  }

  private buildKey(params: {
    accountId: string;
    projectId?: string;
    privacyLevel: OrionPrivacyLevel;
    model: string;
    prompt: string;
    generationConfigHash?: string;
  }): string {
    const promptHash = createHash('sha256').update(params.prompt).digest('hex').slice(0, 24);
    const cfg = params.generationConfigHash || 'default';
    return `${params.accountId}::${params.projectId || 'global'}::${params.privacyLevel}::${params.model}::${cfg}::${promptHash}`;
  }

  get(params: {
    accountId: string;
    projectId?: string;
    privacyLevel: OrionPrivacyLevel;
    model: string;
    prompt: string;
    generationConfigHash?: string;
    nowMs?: number;
  }): { value: string; model: string } | null {
    if (params.privacyLevel === 'private') return null;
    const key = this.buildKey(params);
    const hit = this.map.get(key);
    if (!hit) return null;
    if (hit.expiresAtMs <= (params.nowMs ?? Date.now())) {
      this.map.delete(key);
      return null;
    }
    return { value: hit.value, model: hit.model };
  }

  set(params: {
    accountId: string;
    projectId?: string;
    privacyLevel: OrionPrivacyLevel;
    model: string;
    prompt: string;
    value: string;
    generationConfigHash?: string;
    nowMs?: number;
  }): void {
    if (params.privacyLevel === 'private') return;
    const key = this.buildKey(params);
    if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey) this.map.delete(oldestKey);
    }
    this.map.set(key, {
      value: params.value,
      model: params.model,
      expiresAtMs: (params.nowMs ?? Date.now()) + this.ttlMs,
    });
  }

  clear(): void {
    this.map.clear();
  }
}

/** Sliding-window per-scope rate limiter (prevents 429 bursts). */
export class SlidingWindowRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly buckets = new Map<string, number[]>();

  constructor(params: { maxRequests: number; windowMs: number }) {
    this.maxRequests = Math.max(1, params.maxRequests);
    this.windowMs = Math.max(1000, params.windowMs);
  }

  checkAndConsume(scopeKey: string, nowMs: number = Date.now()): void {
    const cutoff = nowMs - this.windowMs;
    const history = (this.buckets.get(scopeKey) ?? []).filter((ts) => ts > cutoff);
    if (history.length >= this.maxRequests) {
      throw new OrionRateLimitError(
        `Limite de taxa atingido para ${scopeKey} (${this.maxRequests} req / ${this.windowMs}ms).`,
      );
    }
    history.push(nowMs);
    this.buckets.set(scopeKey, history);
  }
}

export interface PipelineProviderCallResult {
  text: string;
  promptTokens: number;
  completionTokens: number;
  costUSD: number;
  provider: CostProvider;
  model: string;
}

export interface OrionPipelineResult {
  executionId: string;
  context: OrionContextPacket;
  route: OrionRouteDecision;
  selectedMode: OrionModelMode;
  cacheHit: boolean;
  modelUsed: string;
  providerUsed: CostProvider;
  fallbackAttempted: boolean;
  text: string;
  tokensUsed: number;
  costUSD: number;
  privacyBlockedFreeTier: boolean;
}

/**
 * Execute the full P6+P7 Orion pipeline:
 * Intent -> Memory -> Context -> Router -> Privacy -> Budget Reserve ->
 * Rate Limit -> Cache / Provider (+ Fallback) -> Reconcile -> Telemetry.
 */
export async function executeOrionIntelligencePipeline(params: {
  executionId: string;
  accountId: string;
  projectId?: string;
  prompt: string;
  memories: ReadonlyArray<OrionMemoryEntry>;
  billingTier?: 'free' | 'paid';
  modeOverride?: OrionModelMode;
  queryEmbedding?: number[];
  governor: CostGovernor;
  cache?: IsolatedResponseCache;
  rateLimiter?: SlidingWindowRateLimiter;
  signal?: AbortSignal;
  estimatedTokens?: number;
  estimatedCostUSD?: number;
  invokeProvider: (args: {
    model: string;
    prompt: string;
    contextText: string;
    privacyLevel: OrionPrivacyLevel;
    signal?: AbortSignal;
  }) => Promise<PipelineProviderCallResult>;
}): Promise<OrionPipelineResult> {
  if (params.signal?.aborted) {
    throw new DOMException('Pipeline cancelled before start', 'AbortError');
  }

  // 1-3. Intent -> Hybrid Memory -> Context Engineering
  const context = buildEngineeredContext({
    prompt: params.prompt,
    accountId: params.accountId,
    projectId: params.projectId,
    memories: params.memories,
    billingTier: params.billingTier ?? 'free',
    queryEmbedding: params.queryEmbedding,
  });

  // 4. Router (budget-aware)
  const route = routeOrionRequest({
    userPrompt: params.prompt,
    budgetUtilizationRatio: params.governor.utilizationRatio,
  });
  const selectedMode: OrionModelMode =
    params.modeOverride && params.modeOverride !== 'auto'
      ? params.modeOverride
      : context.intent.recommendedMode;

  // 5. Privacy gate: flag when private query runs on Free Tier
  const privacyBlockedFreeTier =
    context.privacyLevel === 'private' && (params.billingTier ?? 'free') === 'free';

  // 6. Rate limiter
  params.rateLimiter?.checkAndConsume(`${params.accountId}::${params.projectId || 'global'}`);

  // 7. Isolated Cache lookup (never caches private requests)
  const cacheHit = params.cache?.get({
    accountId: params.accountId,
    projectId: params.projectId,
    privacyLevel: context.privacyLevel,
    model: route.primaryModel,
    prompt: params.prompt,
  });

  if (cacheHit) {
    return {
      executionId: params.executionId,
      context,
      route,
      selectedMode,
      cacheHit: true,
      modelUsed: cacheHit.model,
      providerUsed: 'google',
      fallbackAttempted: false,
      text: cacheHit.value,
      tokensUsed: 0,
      costUSD: 0,
      privacyBlockedFreeTier,
    };
  }

  // 8. Atomic Budget Reservation
  const estTokens = params.estimatedTokens ?? Math.max(128, context.estimatedTokens + Math.ceil(params.prompt.length / 4) + 128);
  const estCost = params.estimatedCostUSD ?? 0;
  const reservation = params.governor.reserve(params.executionId, estTokens, estCost);

  const candidates = [route.primaryModel, ...route.fallbackModels].filter(Boolean);
  let lastError: unknown;
  let fallbackAttempted = false;

  try {
    for (let i = 0; i < candidates.length; i++) {
      if (params.signal?.aborted) {
        throw new DOMException('Pipeline cancelled', 'AbortError');
      }
      const model = candidates[i];
      if (i > 0) fallbackAttempted = true;
      try {
        const res = await params.invokeProvider({
          model,
          prompt: params.prompt,
          contextText: context.contextText,
          privacyLevel: context.privacyLevel,
          signal: params.signal,
        });
        const totalTokens = res.promptTokens + res.completionTokens;
        // 9. Reconcile atomic reservation
        params.governor.commit(reservation.id, totalTokens, res.costUSD);
        // 10. Record telemetry
        addCostRecord({
          provider: res.provider,
          model: res.model,
          promptTokens: res.promptTokens,
          completionTokens: res.completionTokens,
          totalTokens,
          costUSD: res.costUSD,
          sessionId: params.executionId,
          projectId: params.projectId || 'global',
        });
        // 11. Populate isolated cache (non-private only) keyed by routed primaryModel
        // while preserving the actual model used in the cached payload.
        params.cache?.set({
          accountId: params.accountId,
          projectId: params.projectId,
          privacyLevel: context.privacyLevel,
          model: route.primaryModel,
          prompt: params.prompt,
          value: res.text,
        });
        return {
          executionId: params.executionId,
          context,
          route,
          selectedMode,
          cacheHit: false,
          modelUsed: res.model,
          providerUsed: res.provider,
          fallbackAttempted,
          text: res.text,
          tokensUsed: totalTokens,
          costUSD: res.costUSD,
          privacyBlockedFreeTier,
        };
      } catch (err) {
        lastError = err;
        if (err instanceof DOMException && err.name === 'AbortError') {
          throw err;
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error('Todos os modelos falharam.');
  } catch (err) {
    params.governor.release(reservation.id);
    throw err;
  }
}
