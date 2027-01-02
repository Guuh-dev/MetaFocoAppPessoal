import type {
  PersistedDailyTokenUsage,
  PersistedDailyTokenUsageByTier,
  V3PostgresRepository,
} from '../persistence/v3Schema';
import { redactOrionMemorySecrets } from './memoryStore';

export type ModelTier = 'fast' | 'balanced' | 'deep' | 'fallback';

export const ORION_MODEL_TIERS: readonly ModelTier[] = ['fast', 'balanced', 'deep', 'fallback'];

export interface TokenUsageEntry {
  model: string;
  tier: ModelTier;
  promptTokens: number;
  outputTokens: number;
  cachedTokens?: number;
  timestampMs?: number;
}

/**
 * P7 — Reference USD rates per 1M tokens used only for *estimates* in telemetry.
 * These are not invoices; update here (single source) if provider pricing changes.
 */
export interface TierCostRatesUsdPerMillionTokens {
  input: number;
  cachedInput: number;
  output: number;
}

export const ORION_TIER_PRICING_ESTIMATE: Record<ModelTier, TierCostRatesUsdPerMillionTokens> = {
  fast: { input: 0.1, cachedInput: 0.025, output: 0.4 },
  balanced: { input: 0.5, cachedInput: 0.125, output: 2.0 },
  deep: { input: 1.25, cachedInput: 0.3125, output: 10.0 },
  fallback: { input: 0.05, cachedInput: 0.0125, output: 0.2 },
};

export interface TierCostEstimate {
  tier: ModelTier;
  promptTokens: number;
  cachedTokens: number;
  uncachedPromptTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  estimatedCacheSavingsUsd: number;
}

function roundCost(value: number): number {
  return Number(value.toFixed(8));
}

function normalizeTier(tier: unknown): ModelTier {
  return tier === 'fast' || tier === 'balanced' || tier === 'deep' || tier === 'fallback'
    ? tier
    : 'fast';
}

export function estimateTierCostUsd(params: {
  tier: ModelTier;
  promptTokens: number;
  outputTokens: number;
  cachedTokens?: number;
  pricing?: Record<ModelTier, TierCostRatesUsdPerMillionTokens>;
}): TierCostEstimate {
  const tier = normalizeTier(params.tier);
  const rates = (params.pricing ?? ORION_TIER_PRICING_ESTIMATE)[tier];
  const promptTokens = Math.max(0, Math.round(Number(params.promptTokens) || 0));
  const outputTokens = Math.max(0, Math.round(Number(params.outputTokens) || 0));
  const cachedTokens = Math.min(
    promptTokens,
    Math.max(0, Math.round(Number(params.cachedTokens) || 0)),
  );
  const uncachedPromptTokens = promptTokens - cachedTokens;

  const estimatedCostUsd = roundCost(
    (uncachedPromptTokens * rates.input +
      cachedTokens * rates.cachedInput +
      outputTokens * rates.output) /
      1_000_000,
  );
  const estimatedCacheSavingsUsd = roundCost(
    (cachedTokens * (rates.input - rates.cachedInput)) / 1_000_000,
  );

  return {
    tier,
    promptTokens,
    cachedTokens,
    uncachedPromptTokens,
    outputTokens,
    estimatedCostUsd,
    estimatedCacheSavingsUsd,
  };
}

export interface OrionTierUsageSummary {
  requests: number;
  cacheHitRequests: number;
  promptTokens: number;
  outputTokens: number;
  cachedTokens: number;
  estimatedCostUsd: number;
  estimatedCacheSavingsUsd: number;
}

export interface OrionCacheMetrics {
  cachedTokens: number;
  cacheHitRequests: number;
  totalRequests: number;
  /** Share of requests that consumed at least one cached prompt token. */
  cacheHitRate: number;
  /** Cached share of all prompt tokens seen in the period. */
  cachedTokenRatio: number;
  estimatedSavingsUsd: number;
}

export interface OrionCostCacheReport {
  estimated: true;
  currency: 'USD';
  totalEstimatedCostUsd: number;
  totalEstimatedCacheSavingsUsd: number;
  cache: OrionCacheMetrics;
  byTier: Record<ModelTier, OrionTierUsageSummary>;
  pricing: Record<ModelTier, TierCostRatesUsdPerMillionTokens>;
}

export interface BudgetSnapshot {
  dateKey: string;
  dailyTokenBudget: number | null;
  totalPromptTokens: number;
  totalOutputTokens: number;
  totalCachedTokens: number;
  totalTokens: number;
  /** Display-only ratio rounded to 4 decimals. Never use for routing/threshold decisions. */
  utilizationRatio: number;
  /** Exact unrounded ratio used by routers and tier selection. */
  utilizationRatioExact: number;
  requestCount: number;
  byModel: Record<string, number>;
  recommendedTier: ModelTier | null;
  storage?: 'postgres' | 'memory';
  /** P7-BYP-05: true while hydration is stale, writes are pending, or persisted totals lag memory. */
  persistenceDegraded: boolean;
  /** Sanitized (no stack/secrets) last persistence error, or null when persistence is healthy. */
  lastPersistenceError: string | null;
  /** Number of token deltas still waiting to be persisted (outbox). */
  pendingPersistenceWrites: number;
  // P7 — cost & cache telemetry (estimates, non-billable)
  totalEstimatedCostUsd: number;
  totalEstimatedCacheSavingsUsd: number;
  cacheHitRequests: number;
  cacheHitRate: number;
  cachedTokenRatio: number;
  byTier: Record<ModelTier, OrionTierUsageSummary>;
  cost: OrionCostCacheReport;
}

export interface OrionBudgetPersistenceAdapter {
  loadDay(dateKey: string): Promise<PersistedDailyTokenUsage>;
  recordUsage(params: {
    dateKey: string;
    model: string;
    tier: ModelTier;
    promptTokens: number;
    outputTokens: number;
    cachedTokens?: number;
  }): Promise<void>;
}

export function createPostgresOrionBudgetAdapter(
  repo: Pick<V3PostgresRepository, 'loadDailyTokenUsage' | 'recordDailyTokenUsage'>,
): OrionBudgetPersistenceAdapter {
  return {
    loadDay: (dateKey) => repo.loadDailyTokenUsage(dateKey),
    recordUsage: (params) => repo.recordDailyTokenUsage(params),
  };
}

export function resolveModelTierForThinking(
  thinkingLevel: 'LOW' | 'MEDIUM' | 'HIGH',
  lane: string,
): ModelTier {
  if (thinkingLevel === 'HIGH') return 'deep';
  if (lane === 'plan_schedule' || lane === 'research_recommend' || thinkingLevel === 'MEDIUM') {
    return 'balanced';
  }
  return 'fast';
}

export function selectTierWithBudget(
  desiredTier: ModelTier,
  utilizationRatio: number,
): ModelTier {
  if (utilizationRatio >= 1) {
    return 'fallback';
  }
  if (utilizationRatio >= 0.85) {
    if (desiredTier === 'deep' || desiredTier === 'balanced') {
      return 'fast';
    }
  } else if (utilizationRatio >= 0.65 && desiredTier === 'deep') {
    return 'balanced';
  }
  return desiredTier;
}

function toUtcDateKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * R4-SEC / P7-BYP-05: persistence errors exposed through telemetry must stay short,
 * single-line, and free of credentials or stack traces.
 */
export function sanitizeBudgetPersistenceError(err: unknown, fallback: string): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : fallback;
  const firstLine = raw.split(/\r?\n/)[0] ?? '';
  const redacted = redactOrionMemorySecrets(firstLine).replace(/\s+/g, ' ').trim();
  return (redacted || fallback).slice(0, 160);
}

interface PendingBudgetWrite {
  dateKey: string;
  model: string;
  tier: ModelTier;
  promptTokens: number;
  outputTokens: number;
  cachedTokens: number;
}

interface MutableTierUsage {
  requests: number;
  cacheHitRequests: number;
  promptTokens: number;
  outputTokens: number;
  cachedTokens: number;
}

function createTierUsageMap(): Map<ModelTier, MutableTierUsage> {
  const map = new Map<ModelTier, MutableTierUsage>();
  for (const tier of ORION_MODEL_TIERS) {
    map.set(tier, {
      requests: 0,
      cacheHitRequests: 0,
      promptTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
    });
  }
  return map;
}

export class OrionBudgetTracker {
  private readonly dailyTokenBudget: number | null;
  private readonly nowFn: () => number;
  private readonly pricing: Record<ModelTier, TierCostRatesUsdPerMillionTokens>;
  private readonly hydrateRetryIntervalMs: number;
  private readonly resyncIntervalMs: number;
  private persistence?: OrionBudgetPersistenceAdapter;
  private dateKey: string;
  private hydratedDateKey: string | null = null;
  private lastHydrationAttemptMs: number | null = null;
  private lastResyncAttemptMs: number | null = null;
  private pendingWrites: PendingBudgetWrite[] = [];
  private totalPromptTokens = 0;
  private totalOutputTokens = 0;
  private totalCachedTokens = 0;
  private cacheHitRequests = 0;
  private requestCount = 0;
  private byModel = new Map<string, number>();
  private byTier = createTierUsageMap();
  private pendingWriteChain: Promise<void> = Promise.resolve();
  private lastPersistenceError: string | null = null;

  constructor(options?: {
    dailyTokenBudget?: number | null;
    nowFn?: () => number;
    persistence?: OrionBudgetPersistenceAdapter;
    pricing?: Partial<Record<ModelTier, TierCostRatesUsdPerMillionTokens>>;
    /** Retry cooldown for re-hydration after a write failure; initial hydration failures retry immediately. */
    hydrateRetryIntervalMs?: number;
    /** Periodic re-sync interval for healthy instances to bound multi-instance drift. */
    resyncIntervalMs?: number;
  }) {
    const rawBudget = options?.dailyTokenBudget;
    this.dailyTokenBudget =
      typeof rawBudget === 'number' && Number.isFinite(rawBudget) && rawBudget > 0
        ? Math.round(rawBudget)
        : null;
    this.nowFn = options?.nowFn ?? (() => Date.now());
    const rawRetry = options?.hydrateRetryIntervalMs;
    this.hydrateRetryIntervalMs =
      typeof rawRetry === 'number' && Number.isFinite(rawRetry) && rawRetry >= 0
        ? Math.round(rawRetry)
        : 30_000;
    const rawResync = options?.resyncIntervalMs;
    this.resyncIntervalMs =
      typeof rawResync === 'number' && Number.isFinite(rawResync) && rawResync >= 0
        ? Math.round(rawResync)
        : 30_000;
    this.persistence = options?.persistence;
    this.dateKey = toUtcDateKey(this.nowFn());
    this.pricing = {
      ...ORION_TIER_PRICING_ESTIMATE,
      ...(options?.pricing ?? {}),
    };
  }

  public attachPersistence(adapter: OrionBudgetPersistenceAdapter): void {
    this.persistence = adapter;
    this.hydratedDateKey = null;
    this.lastHydrationAttemptMs = null;
    this.lastResyncAttemptMs = null;
    this.lastPersistenceError = null;
  }

  public isPersistent(): boolean {
    return Boolean(this.persistence);
  }

  public getLastPersistenceError(): string | null {
    return this.lastPersistenceError;
  }

  public isPersistenceDegraded(): boolean {
    return this.lastPersistenceError !== null || this.pendingWrites.length > 0;
  }

  public getPendingPersistenceWrites(): number {
    return this.pendingWrites.length;
  }

  private rollDayIfNeeded(ms: number): void {
    const currentKey = toUtcDateKey(ms);
    // F-03: only roll forward. A backward clock jump within/behind the same period
    // must never wipe the counters already accumulated for the active day.
    if (currentKey > this.dateKey) {
      this.dateKey = currentKey;
      this.hydratedDateKey = null;
      this.lastHydrationAttemptMs = null;
      this.lastResyncAttemptMs = null;
      this.totalPromptTokens = 0;
      this.totalOutputTokens = 0;
      this.totalCachedTokens = 0;
      this.cacheHitRequests = 0;
      this.requestCount = 0;
      this.byModel.clear();
      this.byTier = createTierUsageMap();
    }
  }

  private mergePersistedTierUsage(byTier: Record<string, PersistedDailyTokenUsageByTier>): void {
    for (const [rawTier, persisted] of Object.entries(byTier)) {
      if (!persisted) continue;
      const tier = normalizeTier(rawTier);
      const current = this.byTier.get(tier)!;
      current.promptTokens = Math.max(current.promptTokens, Math.max(0, Math.round(persisted.promptTokens) || 0));
      current.outputTokens = Math.max(current.outputTokens, Math.max(0, Math.round(persisted.outputTokens) || 0));
      current.cachedTokens = Math.max(current.cachedTokens, Math.max(0, Math.round(persisted.cachedTokens) || 0));
      current.requests = Math.max(current.requests, Math.max(0, Math.round(persisted.requestCount) || 0));
      current.cacheHitRequests = Math.max(
        current.cacheHitRequests,
        Math.max(0, Math.round(persisted.cacheHitRequests ?? 0) || 0),
      );
    }
  }

  private mergePersistedUsage(persisted: PersistedDailyTokenUsage): void {
    this.totalPromptTokens = Math.max(this.totalPromptTokens, persisted.totalPromptTokens);
    this.totalOutputTokens = Math.max(this.totalOutputTokens, persisted.totalOutputTokens);
    this.totalCachedTokens = Math.max(this.totalCachedTokens, persisted.totalCachedTokens);
    this.requestCount = Math.max(this.requestCount, persisted.requestCount);
    for (const [model, count] of Object.entries(persisted.byModel)) {
      this.byModel.set(model, Math.max(this.byModel.get(model) ?? 0, count));
    }
    if (persisted.byTier) {
      this.mergePersistedTierUsage(persisted.byTier);
    }
    const persistedCacheHits = ORION_MODEL_TIERS.reduce(
      (sum, tier) => sum + (this.byTier.get(tier)?.cacheHitRequests ?? 0),
      0,
    );
    this.cacheHitRequests = Math.max(this.cacheHitRequests, persistedCacheHits);
  }

  /**
   * P7-BYP-05: only clear the degraded flag once the persisted totals actually cover the
   * in-memory totals and the outbox is empty. A successful write call alone is not proof.
   */
  private persistedReachedMemory(persisted: PersistedDailyTokenUsage): boolean {
    return (
      persisted.totalPromptTokens >= this.totalPromptTokens &&
      persisted.totalOutputTokens >= this.totalOutputTokens &&
      persisted.totalCachedTokens >= this.totalCachedTokens &&
      persisted.requestCount >= this.requestCount
    );
  }

  private async verifyPersistedCatchUp(): Promise<void> {
    const adapter = this.persistence;
    if (!adapter || this.pendingWrites.length > 0) return;
    const targetKey = this.dateKey;
    try {
      const persisted = await adapter.loadDay(targetKey);
      if (this.dateKey !== targetKey) return;
      this.mergePersistedUsage(persisted);
      if (this.persistedReachedMemory(persisted)) {
        this.lastPersistenceError = null;
        this.lastHydrationAttemptMs = null;
      } else if (this.lastPersistenceError === null) {
        this.lastPersistenceError = 'budget_persistence_out_of_sync';
      }
    } catch (err) {
      this.lastPersistenceError = sanitizeBudgetPersistenceError(err, 'budget_hydrate_error');
    }
  }

  private async drainPendingWrites(): Promise<void> {
    const adapter = this.persistence;
    if (!adapter) return;
    const wasDegraded = this.lastPersistenceError !== null;
    while (this.pendingWrites.length > 0) {
      const next = this.pendingWrites[0];
      try {
        await adapter.recordUsage({ ...next });
      } catch (err) {
        this.lastPersistenceError = sanitizeBudgetPersistenceError(err, 'budget_persist_error');
        return;
      }
      const head = this.pendingWrites[0];
      if (head === next) {
        this.pendingWrites.shift();
      } else {
        const idx = this.pendingWrites.indexOf(next);
        if (idx >= 0) this.pendingWrites.splice(idx, 1);
      }
    }
    if (wasDegraded) {
      await this.verifyPersistedCatchUp();
    }
  }

  private schedulePersistDrain(): Promise<void> {
    this.pendingWriteChain = this.pendingWriteChain
      .catch(() => {
        // Never let a rejected chain poison subsequent persistence attempts.
      })
      .then(() => this.drainPendingWrites())
      .catch((err) => {
        this.lastPersistenceError = sanitizeBudgetPersistenceError(err, 'budget_persist_error');
      });
    return this.pendingWriteChain;
  }

  /**
   * Hydrates today's token counters from PostgreSQL so daily budget enforcement
   * survives server restarts and multi-instance deployments.
   */
  public async hydrate(
    nowMs = this.nowFn(),
    options?: { force?: boolean },
  ): Promise<BudgetSnapshot> {
    this.rollDayIfNeeded(nowMs);
    const adapter = this.persistence;
    if (!adapter) {
      return this.getSnapshot();
    }
    const alreadyHydrated = this.hydratedDateKey === this.dateKey;
    const degraded = this.lastPersistenceError !== null || this.pendingWrites.length > 0;
    // Healthy instances still re-sync periodically to bound multi-instance drift.
    if (alreadyHydrated && !degraded && !options?.force) {
      const lastResync = this.lastResyncAttemptMs;
      if (
        lastResync !== null &&
        nowMs >= lastResync &&
        nowMs - lastResync < this.resyncIntervalMs
      ) {
        return this.getSnapshot();
      }
    }
    // P7-BYP-05: retry hydration after a failure with a bounded cooldown (or immediately with force).
    if (alreadyHydrated && degraded && !options?.force) {
      const lastAttempt = this.lastHydrationAttemptMs;
      if (
        lastAttempt !== null &&
        nowMs >= lastAttempt &&
        nowMs - lastAttempt < this.hydrateRetryIntervalMs
      ) {
        return this.getSnapshot();
      }
    }
    this.lastHydrationAttemptMs = nowMs;
    const targetKey = this.dateKey;

    // Retry unpersisted deltas first; the outbox preserves them across failures/restarts.
    if (this.pendingWrites.length > 0) {
      await this.schedulePersistDrain();
    }

    try {
      const persisted = await adapter.loadDay(targetKey);
      if (this.dateKey === targetKey) {
        this.mergePersistedUsage(persisted);
        this.hydratedDateKey = targetKey;
        this.lastResyncAttemptMs = nowMs;
        if (this.pendingWrites.length === 0 && this.persistedReachedMemory(persisted)) {
          this.lastPersistenceError = null;
          this.lastHydrationAttemptMs = null;
        } else if (this.pendingWrites.length === 0 && this.lastPersistenceError === null) {
          this.lastPersistenceError = 'budget_persistence_out_of_sync';
        }
      }
    } catch (err) {
      this.lastPersistenceError = sanitizeBudgetPersistenceError(err, 'budget_hydrate_error');
    }
    return this.getSnapshot();
  }

  public recordUsage(entry: TokenUsageEntry): BudgetSnapshot {
    const ts = entry.timestampMs ?? this.nowFn();
    this.rollDayIfNeeded(ts);

    const prompt = Math.max(0, Math.round(entry.promptTokens || 0));
    const output = Math.max(0, Math.round(entry.outputTokens || 0));
    const cached = Math.max(0, Math.round(entry.cachedTokens || 0));
    const billable = prompt + output;
    const tier = normalizeTier(entry.tier);
    const cacheHit = cached > 0;

    this.totalPromptTokens += prompt;
    this.totalOutputTokens += output;
    this.totalCachedTokens += cached;
    this.requestCount += 1;
    if (cacheHit) this.cacheHitRequests += 1;
    this.byModel.set(entry.model, (this.byModel.get(entry.model) ?? 0) + billable);

    const tierUsage = this.byTier.get(tier)!;
    tierUsage.requests += 1;
    if (cacheHit) tierUsage.cacheHitRequests += 1;
    tierUsage.promptTokens += prompt;
    tierUsage.outputTokens += output;
    tierUsage.cachedTokens += cached;

    if (this.persistence) {
      // P7-BYP-05: retain every delta until the adapter acknowledges it (never drop on failure).
      this.pendingWrites.push({
        dateKey: this.dateKey,
        model: entry.model,
        tier,
        promptTokens: prompt,
        outputTokens: output,
        cachedTokens: cached,
      });
      void this.schedulePersistDrain();
    }

    return this.getSnapshot();
  }

  public async flushPendingPersistence(): Promise<void> {
    await this.pendingWriteChain;
    if (this.pendingWrites.length > 0) {
      // A previous attempt failed; force one more drain so callers can recover after outage.
      await this.schedulePersistDrain();
    }
  }

  public getRecommendedTier(desiredTier: ModelTier): ModelTier {
    this.rollDayIfNeeded(this.nowFn());
    if (!this.dailyTokenBudget) return desiredTier;
    const total = this.totalPromptTokens + this.totalOutputTokens;
    return selectTierWithBudget(desiredTier, total / this.dailyTokenBudget);
  }

  public getSnapshot(): BudgetSnapshot {
    this.rollDayIfNeeded(this.nowFn());
    const totalTokens = this.totalPromptTokens + this.totalOutputTokens;
    const utilizationRatio = this.dailyTokenBudget
      ? Number((totalTokens / this.dailyTokenBudget).toFixed(4))
      : 0;
    const utilizationExact = this.dailyTokenBudget ? totalTokens / this.dailyTokenBudget : 0;
    const byModelObj: Record<string, number> = {};
    for (const [model, count] of this.byModel.entries()) {
      byModelObj[model] = count;
    }

    const byTier = {} as Record<ModelTier, OrionTierUsageSummary>;
    let totalEstimatedCostUsd = 0;
    let totalEstimatedCacheSavingsUsd = 0;

    for (const tier of ORION_MODEL_TIERS) {
      const usage = this.byTier.get(tier) ?? {
        requests: 0,
        cacheHitRequests: 0,
        promptTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
      };
      const estimate = estimateTierCostUsd({
        tier,
        promptTokens: usage.promptTokens,
        outputTokens: usage.outputTokens,
        cachedTokens: usage.cachedTokens,
        pricing: this.pricing,
      });
      byTier[tier] = {
        requests: usage.requests,
        cacheHitRequests: usage.cacheHitRequests,
        promptTokens: usage.promptTokens,
        outputTokens: usage.outputTokens,
        cachedTokens: usage.cachedTokens,
        estimatedCostUsd: estimate.estimatedCostUsd,
        estimatedCacheSavingsUsd: estimate.estimatedCacheSavingsUsd,
      };
      totalEstimatedCostUsd += estimate.estimatedCostUsd;
      totalEstimatedCacheSavingsUsd += estimate.estimatedCacheSavingsUsd;
    }

    totalEstimatedCostUsd = roundCost(totalEstimatedCostUsd);
    totalEstimatedCacheSavingsUsd = roundCost(totalEstimatedCacheSavingsUsd);
    const cacheHitRate = this.requestCount > 0 ? Number((this.cacheHitRequests / this.requestCount).toFixed(4)) : 0;
    const cachedTokenRatio =
      this.totalPromptTokens > 0 ? Number((this.totalCachedTokens / this.totalPromptTokens).toFixed(4)) : 0;

    const cache: OrionCacheMetrics = {
      cachedTokens: this.totalCachedTokens,
      cacheHitRequests: this.cacheHitRequests,
      totalRequests: this.requestCount,
      cacheHitRate,
      cachedTokenRatio,
      estimatedSavingsUsd: totalEstimatedCacheSavingsUsd,
    };
    const cost: OrionCostCacheReport = {
      estimated: true,
      currency: 'USD',
      totalEstimatedCostUsd,
      totalEstimatedCacheSavingsUsd,
      cache,
      byTier,
      pricing: this.pricing,
    };

    return {
      dateKey: this.dateKey,
      dailyTokenBudget: this.dailyTokenBudget,
      totalPromptTokens: this.totalPromptTokens,
      totalOutputTokens: this.totalOutputTokens,
      totalCachedTokens: this.totalCachedTokens,
      totalTokens,
      utilizationRatio,
      utilizationRatioExact: utilizationExact,
      requestCount: this.requestCount,
      byModel: byModelObj,
      recommendedTier: this.dailyTokenBudget
        ? selectTierWithBudget('deep', utilizationExact)
        : null,
      storage: this.persistence ? 'postgres' : 'memory',
      persistenceDegraded:
        this.lastPersistenceError !== null || this.pendingWrites.length > 0,
      lastPersistenceError: this.lastPersistenceError,
      pendingPersistenceWrites: this.pendingWrites.length,
      totalEstimatedCostUsd,
      totalEstimatedCacheSavingsUsd,
      cacheHitRequests: this.cacheHitRequests,
      cacheHitRate,
      cachedTokenRatio,
      byTier,
      cost,
    };
  }
}

export function buildOrionCostCacheReport(snapshot: BudgetSnapshot): OrionCostCacheReport {
  return snapshot.cost;
}

export interface OrionTierBreakdownFlat {
  requests: number;
  tokens: number;
  estimatedCostUsd: number;
}

/**
 * Flat, additive fields consumed by the privacy/router status UI on top of `/api/orion/budget`.
 * All values are derived from the budget snapshot (no hidden state, no mutations).
 */
export interface OrionBudgetFlatView {
  /** Recommended tier for a maximally expensive request (telemetry, not a per-request decision). */
  desiredTier: ModelTier;
  /** Effective recommended tier, or null when no daily budget is configured (observation mode). */
  activeTier: ModelTier | null;
  budgetDowngraded: boolean;
  downgradeReason?: string;
  cacheHitRate: number;
  cachedTokens: number;
  estimatedCostUsd: number;
  tierBreakdown: Record<ModelTier, OrionTierBreakdownFlat>;
}

export function buildOrionBudgetFlatView(snapshot: BudgetSnapshot): OrionBudgetFlatView {
  const desiredTier: ModelTier = 'deep';
  // R4-SEC-08 / P7-CST-06: no configured budget means observation mode — never claim a tier is active.
  const activeTier: ModelTier | null = snapshot.recommendedTier;
  const budgetDowngraded = activeTier !== null && activeTier !== desiredTier;
  const ratio = snapshot.utilizationRatio;

  let downgradeReason: string | undefined;
  if (budgetDowngraded && activeTier !== null) {
    if (activeTier === 'fallback') {
      downgradeReason = 'Orçamento diário esgotado: modo econômico (fallback) ativado.';
    } else if (activeTier === 'fast') {
      downgradeReason = `Orçamento em ${(ratio * 100).toFixed(0)}% (limite 85%): roteamento rebaixado para Fast.`;
    } else {
      downgradeReason = `Orçamento em ${(ratio * 100).toFixed(0)}% (limite 65%): roteamento rebaixado para Balanced.`;
    }
  }

  const tierBreakdown = {} as Record<ModelTier, OrionTierBreakdownFlat>;
  for (const tier of ORION_MODEL_TIERS) {
    const tierUsage = snapshot.byTier[tier];
    tierBreakdown[tier] = {
      requests: tierUsage?.requests ?? 0,
      tokens: (tierUsage?.promptTokens ?? 0) + (tierUsage?.outputTokens ?? 0),
      estimatedCostUsd: tierUsage?.estimatedCostUsd ?? 0,
    };
  }

  return {
    desiredTier,
    activeTier,
    budgetDowngraded,
    ...(downgradeReason ? { downgradeReason } : {}),
    cacheHitRate: snapshot.cacheHitRate,
    cachedTokens: snapshot.totalCachedTokens,
    estimatedCostUsd: snapshot.totalEstimatedCostUsd,
    tierBreakdown,
  };
}
