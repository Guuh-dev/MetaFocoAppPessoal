import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createMetaApp } from '../../server';
import {
  ORION_MODEL_TIERS,
  ORION_TIER_PRICING_ESTIMATE,
  OrionBudgetTracker,
  buildOrionCostCacheReport,
  estimateTierCostUsd,
  type OrionBudgetPersistenceAdapter,
} from '../../server/orion/budgetTracker';
import {
  estimateOrionRouteCostUsd,
  getOrionRoutingPolicy,
  routeOrionRequest,
} from '../../server/orion/router';
import type { PersistedDailyTokenUsage } from '../../server/persistence/v3Schema';

test('P7 estimateTierCostUsd prices uncached input, cached input, and output per tier', () => {
  const fast = estimateTierCostUsd({
    tier: 'fast',
    promptTokens: 1_000_000,
    outputTokens: 500_000,
    cachedTokens: 250_000,
  });
  assert.equal(fast.uncachedPromptTokens, 750_000);
  assert.equal(fast.cachedTokens, 250_000);
  assert.equal(fast.estimatedCostUsd, 0.28125);
  assert.equal(fast.estimatedCacheSavingsUsd, 0.01875);

  // Cached tokens can never exceed prompt tokens.
  const clamped = estimateTierCostUsd({
    tier: 'fast',
    promptTokens: 100,
    outputTokens: 0,
    cachedTokens: 999,
  });
  assert.equal(clamped.cachedTokens, 100);
  assert.equal(clamped.uncachedPromptTokens, 0);

  // Deep is strictly more expensive than balanced > fast > fallback for the same usage.
  const usage = { promptTokens: 1_000_000, outputTokens: 1_000_000, cachedTokens: 0 };
  const costs = ORION_MODEL_TIERS.map((tier) => estimateTierCostUsd({ tier, ...usage }).estimatedCostUsd);
  const deep = costs[ORION_MODEL_TIERS.indexOf('deep')];
  const balanced = costs[ORION_MODEL_TIERS.indexOf('balanced')];
  const fastCost = costs[ORION_MODEL_TIERS.indexOf('fast')];
  const fallback = costs[ORION_MODEL_TIERS.indexOf('fallback')];
  assert.ok(deep > balanced && balanced > fastCost && fastCost > fallback);
  for (const tier of ORION_MODEL_TIERS) {
    assert.ok(ORION_TIER_PRICING_ESTIMATE[tier].input > ORION_TIER_PRICING_ESTIMATE[tier].cachedInput);
    assert.ok(ORION_TIER_PRICING_ESTIMATE[tier].output > ORION_TIER_PRICING_ESTIMATE[tier].input);
  }
});

test('P7 OrionBudgetTracker aggregates estimated cost, cache hit rate, and per-tier usage', () => {
  let now = Date.parse('2026-12-21T12:00:00.000Z');
  const tracker = new OrionBudgetTracker({
    dailyTokenBudget: 1_000_000,
    nowFn: () => now,
  });

  tracker.recordUsage({
    model: 'gemini-3.6-flash',
    tier: 'fast',
    promptTokens: 1_000,
    outputTokens: 500,
    cachedTokens: 200,
  });
  tracker.recordUsage({
    model: 'gemini-4-hydrogen',
    tier: 'deep',
    promptTokens: 2_000,
    outputTokens: 1_000,
    cachedTokens: 0,
  });

  const snap = tracker.getSnapshot();
  assert.equal(snap.requestCount, 2);
  assert.equal(snap.totalCachedTokens, 200);
  assert.equal(snap.cacheHitRequests, 1);
  assert.equal(snap.cacheHitRate, 0.5);
  assert.equal(snap.cachedTokenRatio, 0.0667);
  assert.equal(snap.totalEstimatedCostUsd, 0.012785);
  assert.equal(snap.totalEstimatedCacheSavingsUsd, 0.000015);

  assert.equal(snap.byTier.fast.requests, 1);
  assert.equal(snap.byTier.fast.cacheHitRequests, 1);
  assert.equal(snap.byTier.fast.estimatedCostUsd, 0.000285);
  assert.equal(snap.byTier.fast.estimatedCacheSavingsUsd, 0.000015);
  assert.equal(snap.byTier.deep.requests, 1);
  assert.equal(snap.byTier.deep.estimatedCostUsd, 0.0125);
  assert.equal(snap.byTier.balanced.requests, 0);
  assert.equal(snap.byTier.fallback.requests, 0);

  assert.equal(snap.cost.estimated, true);
  assert.equal(snap.cost.currency, 'USD');
  assert.equal(snap.cost.totalEstimatedCostUsd, snap.totalEstimatedCostUsd);
  assert.equal(snap.cost.cache.cacheHitRate, 0.5);
  assert.deepEqual(buildOrionCostCacheReport(snap), snap.cost);

  // Next UTC day resets cost and cache metrics together with token counters.
  now = Date.parse('2026-12-22T01:00:00.000Z');
  const nextDay = tracker.getSnapshot();
  assert.equal(nextDay.totalTokens, 0);
  assert.equal(nextDay.totalEstimatedCostUsd, 0);
  assert.equal(nextDay.totalEstimatedCacheSavingsUsd, 0);
  assert.equal(nextDay.cacheHitRequests, 0);
  assert.equal(nextDay.cacheHitRate, 0);
  assert.equal(nextDay.byTier.fast.requests, 0);
  assert.equal(nextDay.byTier.deep.requests, 0);
});

test('P7 tracker persists tier usage and cache hits, then hydrates cost/cache after restart', async () => {
  const persistedByDay = new Map<string, PersistedDailyTokenUsage>();
  const recorded: Array<{ tier: string; cachedTokens: number; model: string }> = [];

  const adapter: OrionBudgetPersistenceAdapter = {
    async loadDay(dateKey) {
      return (
        persistedByDay.get(dateKey) ?? {
          dateKey,
          totalPromptTokens: 0,
          totalOutputTokens: 0,
          totalCachedTokens: 0,
          requestCount: 0,
          byModel: {},
        }
      );
    },
    async recordUsage(params) {
      recorded.push({ tier: params.tier, cachedTokens: params.cachedTokens ?? 0, model: params.model });
      const current = persistedByDay.get(params.dateKey) ?? {
        dateKey: params.dateKey,
        totalPromptTokens: 0,
        totalOutputTokens: 0,
        totalCachedTokens: 0,
        requestCount: 0,
        byModel: {},
        byTier: {},
      };
      current.totalPromptTokens += params.promptTokens;
      current.totalOutputTokens += params.outputTokens;
      current.totalCachedTokens += params.cachedTokens ?? 0;
      current.requestCount += 1;
      current.byModel[params.model] = (current.byModel[params.model] ?? 0) + params.promptTokens + params.outputTokens;
      const tierEntry = (current.byTier ??= {})[params.tier] ?? {
        promptTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        requestCount: 0,
        cacheHitRequests: 0,
      };
      tierEntry.promptTokens += params.promptTokens;
      tierEntry.outputTokens += params.outputTokens;
      tierEntry.cachedTokens += params.cachedTokens ?? 0;
      tierEntry.requestCount += 1;
      if ((params.cachedTokens ?? 0) > 0) tierEntry.cacheHitRequests = (tierEntry.cacheHitRequests ?? 0) + 1;
      current.byTier![params.tier] = tierEntry;
      persistedByDay.set(params.dateKey, current);
    },
  };

  const fixedNow = Date.parse('2026-12-21T15:00:00.000Z');
  const tracker1 = new OrionBudgetTracker({
    dailyTokenBudget: 1_000_000,
    nowFn: () => fixedNow,
    persistence: adapter,
  });
  tracker1.recordUsage({
    model: 'gemini-3.6-flash',
    tier: 'fast',
    promptTokens: 1_000,
    outputTokens: 500,
    cachedTokens: 200,
  });
  tracker1.recordUsage({
    model: 'gemini-3.6-flash',
    tier: 'balanced',
    promptTokens: 1_000,
    outputTokens: 500,
    cachedTokens: 0,
  });
  await tracker1.flushPendingPersistence();
  assert.deepEqual(
    recorded.map((item) => item.tier),
    ['fast', 'balanced'],
  );
  const beforeRestart = tracker1.getSnapshot();

  // Simulate a restart with a brand-new tracker hydrated from the same persistence adapter.
  const tracker2 = new OrionBudgetTracker({
    dailyTokenBudget: 1_000_000,
    nowFn: () => fixedNow,
    persistence: adapter,
  });
  const hydrated = await tracker2.hydrate();
  assert.equal(hydrated.storage, 'postgres');
  assert.equal(hydrated.totalEstimatedCostUsd, beforeRestart.totalEstimatedCostUsd);
  assert.equal(hydrated.totalEstimatedCacheSavingsUsd, beforeRestart.totalEstimatedCacheSavingsUsd);
  assert.equal(hydrated.cacheHitRequests, 1);
  assert.equal(hydrated.cacheHitRate, 0.5);
  assert.equal(hydrated.byTier.fast.requests, 1);
  assert.equal(hydrated.byTier.fast.cacheHitRequests, 1);
  assert.equal(hydrated.byTier.balanced.requests, 1);
  assert.equal(hydrated.byTier.balanced.cacheHitRequests, 0);
});

test('P7 router exposes per-tier cost rates, cache capability, and budget pressure', () => {
  const prompt =
    'Reorganize minha semana inteira comparando trade-offs de estratégia para meus projetos';

  const healthy = routeOrionRequest({ userPrompt: prompt, budgetUtilizationRatio: 0.2 });
  assert.equal(healthy.tier, 'deep');
  assert.deepEqual(healthy.estimatedCostRates, ORION_TIER_PRICING_ESTIMATE.deep);
  assert.equal(healthy.cacheCapable, true);
  assert.equal(healthy.budgetPressure, 'normal');

  const moderate = routeOrionRequest({ userPrompt: prompt, budgetUtilizationRatio: 0.7 });
  assert.equal(moderate.tier, 'balanced');
  assert.deepEqual(moderate.estimatedCostRates, ORION_TIER_PRICING_ESTIMATE.balanced);
  assert.equal(moderate.cacheCapable, true);
  assert.equal(moderate.budgetPressure, 'moderate');

  const high = routeOrionRequest({ userPrompt: prompt, budgetUtilizationRatio: 0.9 });
  assert.equal(high.tier, 'fast');
  assert.deepEqual(high.estimatedCostRates, ORION_TIER_PRICING_ESTIMATE.fast);
  assert.equal(high.cacheCapable, false);
  assert.equal(high.budgetPressure, 'high');

  const exhausted = routeOrionRequest({ userPrompt: prompt, budgetUtilizationRatio: 1.0 });
  assert.equal(exhausted.tier, 'fallback');
  assert.deepEqual(exhausted.estimatedCostRates, ORION_TIER_PRICING_ESTIMATE.fallback);
  assert.equal(exhausted.cacheCapable, false);
  assert.equal(exhausted.budgetPressure, 'exhausted');

  const usage = { promptTokens: 1_000, outputTokens: 500, cachedTokens: 200 };
  const deepEstimate = estimateOrionRouteCostUsd(healthy, usage);
  const fallbackEstimate = estimateOrionRouteCostUsd(exhausted, usage);
  assert.equal(deepEstimate.tier, 'deep');
  assert.equal(fallbackEstimate.tier, 'fallback');
  assert.ok(deepEstimate.estimatedCostUsd > fallbackEstimate.estimatedCostUsd);
  assert.deepEqual(
    deepEstimate,
    estimateTierCostUsd({ tier: 'deep', ...usage }),
  );

  const policy = getOrionRoutingPolicy();
  assert.deepEqual(policy.degradationThresholds, {
    deepToBalanced: 0.65,
    toFast: 0.85,
    toFallback: 1,
  });
  assert.deepEqual(policy.tiers, ['fast', 'balanced', 'deep', 'fallback']);
});

test('P7 /api/orion/routing and /api/orion/budget expose read-only cost/cache telemetry', async () => {
  const apiKey = 'p7_readonly_telemetry_key_789';
  const app = await createMetaApp({
    enableViteDev: false,
    restoreWhatsApp: false,
    mcpInMemory: true,
    env: {
      NODE_ENV: 'production',
      META_API_KEY: apiKey,
      ORION_DAILY_TOKEN_BUDGET: '50000',
      GEMINI_BILLING_TIER: 'free',
    },
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const unauth = await fetch(`${baseUrl}/api/orion/routing`);
    assert.equal(unauth.status, 401);

    const res = await fetch(`${baseUrl}/api/orion/routing`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      ok: boolean;
      routing: {
        tiers: string[];
        degradationThresholds: Record<string, number>;
        costEstimateRatesUsdPerMillionTokens: Record<string, unknown>;
      };
      budget: {
        totalTokens: number;
        totalEstimatedCostUsd: number;
        cacheHitRate: number;
        byTier: Record<string, { requests: number }>;
      };
      costEstimate: {
        estimated: boolean;
        currency: string;
        cache: { totalRequests: number; cacheHitRate: number };
      };
      privacy: { billingTier: string; trainingOptOutGuaranteed: boolean; storeStatelessDefault: boolean };
    };
    assert.equal(body.ok, true);
    assert.deepEqual(body.routing.tiers, ['fast', 'balanced', 'deep', 'fallback']);
    assert.equal(body.routing.degradationThresholds.toFallback, 1);
    for (const tier of ['fast', 'balanced', 'deep', 'fallback']) {
      assert.ok(body.routing.costEstimateRatesUsdPerMillionTokens[tier]);
      assert.equal(body.budget.byTier[tier].requests, 0);
    }
    assert.equal(body.budget.totalTokens, 0);
    assert.equal(body.budget.totalEstimatedCostUsd, 0);
    assert.equal(body.budget.cacheHitRate, 0);
    assert.equal(body.costEstimate.estimated, true);
    assert.equal(body.costEstimate.currency, 'USD');
    assert.equal(body.costEstimate.cache.totalRequests, 0);
    assert.equal(body.privacy.billingTier, 'free');
    assert.equal(body.privacy.storeStatelessDefault, true);

    const budgetRes = await fetch(`${baseUrl}/api/orion/budget`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    assert.equal(budgetRes.status, 200);
    const budgetBody = (await budgetRes.json()) as {
      budget: { totalEstimatedCostUsd: number; cacheHitRate: number };
      costEstimate: { estimated: boolean; currency: string };
    };
    assert.equal(budgetBody.budget.totalEstimatedCostUsd, 0);
    assert.equal(budgetBody.budget.cacheHitRate, 0);
    assert.equal(budgetBody.costEstimate.estimated, true);
    assert.equal(budgetBody.costEstimate.currency, 'USD');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
