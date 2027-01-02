import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeTemporalRelevance,
  filterOrionMemoryItems,
  formatMemoryAgeLabel,
  normalizeMemoryItems,
  PROJECT_FILTER_ALL,
  PROJECT_FILTER_GENERAL,
} from '../../src/components/OrionIntelligenceSection';
import { deriveOrionRouterStatus } from '../../src/components/OrionRouterStatusCard';
import {
  fetchOrionMemories,
  fetchOrionRoutingStatus,
  normalizeOrionBudgetPayload,
} from '../../src/services/apiClient';

test('deriveOrionRouterStatus reflects 65%/85%/100% degradation thresholds without inventing metrics', () => {
  const healthy = deriveOrionRouterStatus({
    dateKey: '2027-01-02',
    totalTokens: 20_000,
    dailyTokenBudget: 100_000,
    utilizationRatio: 0.2,
    requestsCount: 5,
  });
  assert.equal(healthy.activeTier, 'deep');
  assert.equal(healthy.tierSource, 'inferred');
  assert.equal(healthy.isWarning, false);
  assert.equal(healthy.isCritical, false);
  assert.equal(healthy.isDowngraded, false);
  assert.equal(healthy.downgradeMessage, null);
  assert.equal(healthy.cacheHitPct, null);
  assert.equal(healthy.estimatedCostLabel, '—');

  const balanced = deriveOrionRouterStatus({
    dateKey: '2027-01-02',
    totalTokens: 70_000,
    dailyTokenBudget: 100_000,
    utilizationRatio: 0.7,
    requestsCount: 12,
  });
  assert.equal(balanced.activeTier, 'balanced');
  assert.equal(balanced.isWarning, true);
  assert.equal(balanced.isCritical, false);
  assert.equal(balanced.isDowngraded, true);
  assert.match(balanced.downgradeMessage ?? '', /65%\+/);

  const fast = deriveOrionRouterStatus({
    dateKey: '2027-01-02',
    totalTokens: 90_000,
    dailyTokenBudget: 100_000,
    utilizationRatio: 0.9,
    requestsCount: 19,
  });
  assert.equal(fast.activeTier, 'fast');
  assert.equal(fast.isCritical, true);
  // P7-CST-06: fast tier before 100%/fallback does not emit a downgrade warning unless backend flags it.
  assert.equal(fast.isDowngraded, false);
  assert.equal(fast.downgradeMessage, null);

  const fastDowngradedByBackend = deriveOrionRouterStatus({
    dateKey: '2027-01-02',
    totalTokens: 90_000,
    dailyTokenBudget: 100_000,
    utilizationRatio: 0.9,
    requestsCount: 19,
    activeTier: 'fast',
    desiredTier: 'deep',
    budgetDowngraded: true,
  });
  assert.equal(fastDowngradedByBackend.isDowngraded, true);
  assert.match(fastDowngradedByBackend.downgradeMessage ?? '', /Deep Thinking.*Fast/);

  const exhausted = deriveOrionRouterStatus({
    dateKey: '2027-01-02',
    totalTokens: 105_000,
    dailyTokenBudget: 100_000,
    utilizationRatio: 1.05,
    requestsCount: 25,
    cacheHitRate: 0.42,
    estimatedCostUsd: 0.1234,
  });
  assert.equal(exhausted.activeTier, 'fallback');
  assert.equal(exhausted.utilizationPct, 100);
  assert.equal(exhausted.isCritical, true);
  assert.equal(exhausted.cacheHitPct, 42);
  assert.equal(exhausted.estimatedCostLabel, 'US$ 0,1234');
});

test('deriveOrionRouterStatus prefers backend-provided activeTier and downgradeReason', () => {
  const result = deriveOrionRouterStatus({
    dateKey: '2027-01-02',
    totalTokens: 10_000,
    dailyTokenBudget: 100_000,
    utilizationRatio: 0.1,
    requestsCount: 2,
    activeTier: 'fast',
    desiredTier: 'balanced',
    budgetDowngraded: true,
    downgradeReason: 'Modo economia ativado pelo backend.',
  });
  assert.equal(result.activeTier, 'fast');
  assert.equal(result.tierSource, 'backend');
  assert.equal(result.isDowngraded, true);
  assert.equal(result.downgradeMessage, 'Modo economia ativado pelo backend.');
});

test('normalizeMemoryItems and filterOrionMemoryItems enforce strict project isolation and accent-insensitive search', () => {
  const nowMs = Date.parse('2027-01-02T12:00:00.000Z');
  const items = normalizeMemoryItems(
    [
      {
        id: 'm1',
        content: 'Prefere blocos de foco 50/10 pela manhã',
        category: 'preferencia',
        layer: 'procedural',
        projectId: null,
        source: 'usuario',
        createdAt: '2027-01-02T10:00:00.000Z',
        updatedAt: '2027-01-02T10:00:00.000Z',
      },
      {
        id: 'm2',
        content: 'Stack principal do projeto Alpha é TypeScript + Postgres',
        category: 'estudo',
        layer: 'semantic',
        projectId: 'alpha',
        source: 'orion',
        createdAt: '2026-12-20T10:00:00.000Z',
        updatedAt: '2026-12-20T10:00:00.000Z',
        contradictionDetected: true,
      },
      {
        id: 'm3',
        content: 'Lançou protótipo do projeto Beta ontem',
        category: 'objetivo',
        layer: 'episodic',
        projectId: 'beta',
        source: 'orion',
        createdAt: '2027-01-01T10:00:00.000Z',
        updatedAt: '2027-01-01T10:00:00.000Z',
      },
    ],
    nowMs,
  );

  assert.equal(items.length, 3);
  assert.equal(formatMemoryAgeLabel('2027-01-02T10:00:00.000Z', nowMs), 'Hoje');
  assert.equal(formatMemoryAgeLabel('2027-01-01T10:00:00.000Z', nowMs), 'Ontem');
  assert.equal(formatMemoryAgeLabel('2026-12-20T10:00:00.000Z', nowMs), 'Há 1 semana');
  assert.ok(computeTemporalRelevance('2027-01-02T10:00:00.000Z', 'episodic', nowMs) > 0.95);
  assert.ok(computeTemporalRelevance('2026-11-01T10:00:00.000Z', 'episodic', nowMs) < 0.25);

  const onlyAlpha = filterOrionMemoryItems(items, {
    projectFilter: 'alpha',
    layerFilter: 'all',
    query: '',
  });
  assert.deepEqual(
    onlyAlpha.map((m) => m.id),
    ['m2'],
  );
  assert.equal(onlyAlpha[0].contradictionDetected, true);

  const onlyGeneral = filterOrionMemoryItems(items, {
    projectFilter: PROJECT_FILTER_GENERAL,
    layerFilter: 'all',
    query: '',
  });
  assert.deepEqual(
    onlyGeneral.map((m) => m.id),
    ['m1'],
  );

  const searchAccentFree = filterOrionMemoryItems(items, {
    projectFilter: PROJECT_FILTER_ALL,
    layerFilter: 'episodic',
    query: 'prototipo',
  });
  assert.deepEqual(
    searchAccentFree.map((m) => m.id),
    ['m3'],
  );
});

test('fetchOrionMemories gracefully falls back when backend endpoint returns 404', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  globalThis.fetch = (async (input: URL | RequestInfo) => {
    capturedUrl = String(input);
    return new Response(JSON.stringify({ ok: false, error: 'Not Found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const res = await fetchOrionMemories(
      { projectId: 'alpha', layer: 'semantic', query: 'stack', limit: 10 },
      { backendUrl: 'https://staging.example.com', apiKey: '' },
    );
    assert.equal(res.ok, false);
    assert.equal(res.fallback, true);
    assert.equal(res.status, 404);
    assert.deepEqual(res.memories, []);
    assert.match(capturedUrl, /\/api\/orion\/memories\?/);
    assert.match(capturedUrl, /projectId=alpha/);
    assert.match(capturedUrl, /layer=semantic/);
    assert.match(capturedUrl, /q=stack/);
    assert.match(capturedUrl, /limit=10/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('normalizeOrionBudgetPayload maps Forge BudgetSnapshot schema without crashing', () => {
  const normalized = normalizeOrionBudgetPayload(
    {
      dateKey: '2027-01-02',
      dailyTokenBudget: 100_000,
      totalTokens: 65_000,
      totalCachedTokens: 12_000,
      utilizationRatio: 0.65,
      requestCount: 14,
      recommendedTier: 'balanced',
      cacheHitRate: 0.35,
      totalEstimatedCostUsd: 0.0421,
      byTier: {
        fast: { requests: 10, promptTokens: 20_000, outputTokens: 5_000, estimatedCostUsd: 0.01 },
        balanced: { requests: 4, promptTokens: 30_000, outputTokens: 10_000, estimatedCostUsd: 0.0321 },
      },
    },
    undefined,
  );
  assert.ok(normalized);
  assert.equal(normalized.requestsCount, 14);
  assert.equal(normalized.activeTier, 'balanced');
  assert.equal(normalized.cachedTokens, 12_000);
  assert.equal(normalized.cacheHitRate, 0.35);
  assert.equal(normalized.estimatedCostUsd, 0.0421);
  assert.equal(normalized.tierBreakdown?.fast?.tokens, 25_000);
  assert.equal(normalized.tierBreakdown?.balanced?.requests, 4);
});

test('fetchOrionRoutingStatus falls back gracefully when endpoint returns 404', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ ok: false, error: 'Not Found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  try {
    const res = await fetchOrionRoutingStatus({
      backendUrl: 'https://staging.example.com',
      apiKey: '',
    });
    assert.equal(res.ok, false);
    assert.equal(res.fallback, true);
    assert.equal(res.status, 404);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
