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
  private dateKey: string;
  private totalPromptTokens = 0;
  private totalOutputTokens = 0;
  private totalCachedTokens = 0;
  private requestCount = 0;
  private byModel = new Map<string, number>();

  constructor(options?: {
    dailyTokenBudget?: number | null;
    nowFn?: () => number;
  }) {
    const rawBudget = options?.dailyTokenBudget;
    this.dailyTokenBudget =
      typeof rawBudget === 'number' && Number.isFinite(rawBudget) && rawBudget > 0
        ? Math.round(rawBudget)
        : null;
    this.nowFn = options?.nowFn ?? (() => Date.now());
    this.dateKey = toUtcDateKey(this.nowFn());
  }

  private rollDayIfNeeded(ms: number): void {
    const currentKey = toUtcDateKey(ms);
    if (currentKey !== this.dateKey) {
      this.dateKey = currentKey;
      this.totalPromptTokens = 0;
      this.totalOutputTokens = 0;
      this.totalCachedTokens = 0;
      this.requestCount = 0;
      this.byModel.clear();
    }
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

    return this.getSnapshot();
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
    };
  }
}
