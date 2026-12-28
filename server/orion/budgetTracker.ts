import type { PersistedDailyTokenUsage, V3PostgresRepository } from '../persistence/v3Schema';

export type ModelTier = 'fast' | 'balanced' | 'deep' | 'fallback';

export class OrionBudgetExceededError extends Error {
  public readonly statusCode = 429;
  public readonly dailyTokenBudget: number;
  public readonly totalTokens: number;

  constructor(dailyTokenBudget: number, totalTokens: number) {
    super(
      `Orion daily token budget exceeded (${totalTokens}/${dailyTokenBudget}). Try again after the next UTC day or raise ORION_DAILY_TOKEN_BUDGET.`
    );
    this.name = 'OrionBudgetExceededError';
    this.dailyTokenBudget = dailyTokenBudget;
    this.totalTokens = totalTokens;
  }
}

export interface TokenUsageEntry {
  model: string;
  tier: ModelTier;
  promptTokens: number;
  outputTokens: number;
  cachedTokens?: number;
  timestampMs?: number;
}

export interface BudgetSnapshot {
  dateKey: string;
  dailyTokenBudget: number | null;
  totalPromptTokens: number;
  totalOutputTokens: number;
  totalCachedTokens: number;
  totalTokens: number;
  utilizationRatio: number;
  requestCount: number;
  byModel: Record<string, number>;
  recommendedTier: ModelTier | null;
  storage?: 'postgres' | 'memory';
}

export interface OrionBudgetPersistenceAdapter {
  loadDay(dateKey: string): Promise<PersistedDailyTokenUsage>;
  recordUsage(params: {
    dateKey: string;
    model: string;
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

export class OrionBudgetTracker {
  private readonly dailyTokenBudget: number | null;
  private readonly nowFn: () => number;
  private persistence?: OrionBudgetPersistenceAdapter;
  private dateKey: string;
  private hydratedDateKey: string | null = null;
  private totalPromptTokens = 0;
  private totalOutputTokens = 0;
  private totalCachedTokens = 0;
  private requestCount = 0;
  private byModel = new Map<string, number>();
  private pendingWriteChain: Promise<void> = Promise.resolve();
  private lastPersistenceError: string | null = null;

  constructor(options?: {
    dailyTokenBudget?: number | null;
    nowFn?: () => number;
    persistence?: OrionBudgetPersistenceAdapter;
  }) {
    const rawBudget = options?.dailyTokenBudget;
    this.dailyTokenBudget =
      typeof rawBudget === 'number' && Number.isFinite(rawBudget) && rawBudget > 0
        ? Math.round(rawBudget)
        : null;
    this.nowFn = options?.nowFn ?? (() => Date.now());
    this.persistence = options?.persistence;
    this.dateKey = toUtcDateKey(this.nowFn());
  }

  public attachPersistence(adapter: OrionBudgetPersistenceAdapter): void {
    this.persistence = adapter;
    this.hydratedDateKey = null;
  }

  public isPersistent(): boolean {
    return Boolean(this.persistence);
  }

  public getLastPersistenceError(): string | null {
    return this.lastPersistenceError;
  }

  private rollDayIfNeeded(ms: number): void {
    const currentKey = toUtcDateKey(ms);
    if (currentKey !== this.dateKey) {
      this.dateKey = currentKey;
      this.hydratedDateKey = null;
      this.totalPromptTokens = 0;
      this.totalOutputTokens = 0;
      this.totalCachedTokens = 0;
      this.requestCount = 0;
      this.byModel.clear();
    }
  }

  /**
   * Hydrates today's token counters from PostgreSQL so daily budget enforcement
   * survives server restarts and multi-instance deployments.
   */
  public async hydrate(nowMs = this.nowFn()): Promise<BudgetSnapshot> {
    this.rollDayIfNeeded(nowMs);
    if (!this.persistence || this.hydratedDateKey === this.dateKey) {
      return this.getSnapshot();
    }
    const targetKey = this.dateKey;
    try {
      const persisted = await this.persistence.loadDay(targetKey);
      if (this.dateKey === targetKey) {
        this.totalPromptTokens = Math.max(this.totalPromptTokens, persisted.totalPromptTokens);
        this.totalOutputTokens = Math.max(this.totalOutputTokens, persisted.totalOutputTokens);
        this.totalCachedTokens = Math.max(this.totalCachedTokens, persisted.totalCachedTokens);
        this.requestCount = Math.max(this.requestCount, persisted.requestCount);
        for (const [model, count] of Object.entries(persisted.byModel)) {
          this.byModel.set(model, Math.max(this.byModel.get(model) ?? 0, count));
        }
        this.hydratedDateKey = targetKey;
        this.lastPersistenceError = null;
      }
    } catch (err) {
      this.lastPersistenceError = err instanceof Error ? err.message : 'budget_hydrate_error';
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

    this.totalPromptTokens += prompt;
    this.totalOutputTokens += output;
    this.totalCachedTokens += cached;
    this.requestCount += 1;
    this.byModel.set(entry.model, (this.byModel.get(entry.model) ?? 0) + billable);

    if (this.persistence) {
      const adapter = this.persistence;
      const dateKey = this.dateKey;
      const model = entry.model;
      this.pendingWriteChain = this.pendingWriteChain
        .then(() =>
          adapter.recordUsage({
            dateKey,
            model,
            promptTokens: prompt,
            outputTokens: output,
            cachedTokens: cached,
          }),
        )
        .then(() => {
          this.lastPersistenceError = null;
        })
        .catch((err) => {
          this.lastPersistenceError = err instanceof Error ? err.message : 'budget_persist_error';
        });
    }

    return this.getSnapshot();
  }

  public async flushPendingPersistence(): Promise<void> {
    await this.pendingWriteChain;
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
    const byModelObj: Record<string, number> = {};
    for (const [model, count] of this.byModel.entries()) {
      byModelObj[model] = count;
    }

    return {
      dateKey: this.dateKey,
      dailyTokenBudget: this.dailyTokenBudget,
      totalPromptTokens: this.totalPromptTokens,
      totalOutputTokens: this.totalOutputTokens,
      totalCachedTokens: this.totalCachedTokens,
      totalTokens,
      utilizationRatio,
      requestCount: this.requestCount,
      byModel: byModelObj,
      recommendedTier: this.dailyTokenBudget
        ? selectTierWithBudget('deep', utilizationRatio)
        : null,
      storage: this.persistence ? 'postgres' : 'memory',
    };
  }
}
