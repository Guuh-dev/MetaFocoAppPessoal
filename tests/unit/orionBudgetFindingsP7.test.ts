import test from 'node:test';
import assert from 'node:assert/strict';
import { OrionBudgetTracker } from '../../server/orion/budgetTracker';
import {
  ORION_DEFAULT_FALLBACK_MODEL,
  routeOrionRequest,
} from '../../server/orion/router';
import { runOrionAgentLoop } from '../../server/orion/agentLoop';
import type { LLMDriver } from '../../server/orion/types';

const HIGH_COMPLEXITY_PROMPT =
  'Reorganize minha semana inteira comparando trade-offs de estratégia para meus projetos';

test('F-01: recommendedTier uses the raw utilization ratio while utilizationRatio is display-rounded', () => {
  let now = Date.parse('2026-12-21T12:00:00.000Z');
  const tracker = new OrionBudgetTracker({
    dailyTokenBudget: 100_000,
    nowFn: () => now,
  });

  // 64,999% must NOT be rounded up to 65% before the threshold check.
  tracker.recordUsage({ model: 'gemini-4-hydrogen', tier: 'deep', promptTokens: 60_000, outputTokens: 4_999 });
  let snap = tracker.getSnapshot();
  assert.equal(snap.utilizationRatio, 0.65); // display only
  assert.equal(snap.recommendedTier, 'deep');
  assert.equal(tracker.getRecommendedTier('deep'), 'deep');

  // Crossing the exact boundary (65%) downgrades deep -> balanced.
  tracker.recordUsage({ model: 'gemini-4-hydrogen', tier: 'deep', promptTokens: 1, outputTokens: 0 });
  snap = tracker.getSnapshot();
  assert.equal(snap.recommendedTier, 'balanced');
  assert.equal(tracker.getRecommendedTier('deep'), 'balanced');

  // 84,999% stays balanced; exact 85% drops to fast.
  now = Date.parse('2026-12-22T12:00:00.000Z');
  tracker.recordUsage({ model: 'gemini-4-hydrogen', tier: 'deep', promptTokens: 84_999, outputTokens: 0 });
  assert.equal(tracker.getSnapshot().recommendedTier, 'balanced');
  tracker.recordUsage({ model: 'gemini-4-hydrogen', tier: 'deep', promptTokens: 1, outputTokens: 0 });
  assert.equal(tracker.getSnapshot().recommendedTier, 'fast');

  // 100% (and above) forces fallback.
  tracker.recordUsage({ model: 'gemini-4-hydrogen', tier: 'deep', promptTokens: 15_000, outputTokens: 0 });
  assert.equal(tracker.getSnapshot().recommendedTier, 'fallback');
});

test('R4-SEC-02: snapshot exposes exact ratio and agent loop routes with it (no premature fallback)', async () => {
  const now = Date.parse('2026-12-21T12:00:00.000Z');
  const highPrompt =
    'Reorganize minha semana inteira comparando trade-offs de estratégia para meus projetos';

  // 64.999%: display rounds to 0.65, exact stays 0.64999 -> still deep.
  const tracker = new OrionBudgetTracker({ dailyTokenBudget: 100_000, nowFn: () => now });
  tracker.recordUsage({ model: 'gemini-4-hydrogen', tier: 'deep', promptTokens: 64_999, outputTokens: 0 });
  const snap = tracker.getSnapshot();
  assert.equal(snap.utilizationRatio, 0.65);
  assert.equal(snap.utilizationRatioExact, 0.64999);
  assert.equal(snap.recommendedTier, 'deep');
  assert.equal(
    routeOrionRequest({ userPrompt: highPrompt, budgetUtilizationRatio: snap.utilizationRatioExact }).tier,
    'deep',
  );
  // Regression proof: the old rounded ratio would have downgraded at 64.999%.
  assert.equal(
    routeOrionRequest({ userPrompt: highPrompt, budgetUtilizationRatio: snap.utilizationRatio }).tier,
    'balanced',
  );

  // 65% exactly -> balanced.
  tracker.recordUsage({ model: 'gemini-4-hydrogen', tier: 'deep', promptTokens: 1, outputTokens: 0 });
  const atBoundary = tracker.getSnapshot();
  assert.equal(atBoundary.utilizationRatioExact, 0.65);
  assert.equal(atBoundary.recommendedTier, 'balanced');

  // 99.999% rounds to 1.0 for display but must still route to fast, not fallback.
  const almostExhausted = new OrionBudgetTracker({ dailyTokenBudget: 100_000, nowFn: () => now });
  almostExhausted.recordUsage({ model: 'gemini-3.6-flash', tier: 'fast', promptTokens: 99_999, outputTokens: 0 });
  const almostSnap = almostExhausted.getSnapshot();
  assert.equal(almostSnap.utilizationRatio, 1);
  assert.equal(almostSnap.utilizationRatioExact, 0.99999);
  assert.equal(almostSnap.recommendedTier, 'fast');

  let observedModel = '';
  const driver: LLMDriver = {
    async generateStep(input) {
      observedModel = input.model;
      return { modelUsed: input.model, text: 'Tudo ótimo, pronto para ajudar.', toolCalls: [] };
    },
  };
  await runOrionAgentLoop({
    userPrompt: 'Oi, tudo bem?',
    referenceNow: now,
    timezone: 'America/Sao_Paulo',
    metaItems: [],
    calendarEvents: [],
    driver,
    budgetTracker: almostExhausted,
  });
  assert.equal(observedModel, 'gemini-3.6-flash');
  assert.notEqual(observedModel, 'gemini-3.5-flash-lite');
});

test('F-02: fallback model is overridable via env/param with safe default', () => {
  const prevEnv = process.env.ORION_FALLBACK_MODEL;
  try {
    delete process.env.ORION_FALLBACK_MODEL;

    const byDefault = routeOrionRequest({
      userPrompt: HIGH_COMPLEXITY_PROMPT,
      budgetUtilizationRatio: 1,
    });
    assert.equal(byDefault.tier, 'fallback');
    assert.equal(byDefault.primaryModel, 'gemini-3.5-flash-lite');
    assert.equal(ORION_DEFAULT_FALLBACK_MODEL, 'gemini-3.5-flash-lite');

    const byParam = routeOrionRequest({
      userPrompt: HIGH_COMPLEXITY_PROMPT,
      budgetUtilizationRatio: 1,
      fallbackModelEnv: 'gemini-custom-fallback-001',
    });
    assert.equal(byParam.tier, 'fallback');
    assert.equal(byParam.primaryModel, 'gemini-custom-fallback-001');
    assert.ok(!byParam.fallbackModels.includes('gemini-custom-fallback-001'));

    const blanks = routeOrionRequest({
      userPrompt: HIGH_COMPLEXITY_PROMPT,
      budgetUtilizationRatio: 1,
      fallbackModelEnv: '   ',
    });
    assert.equal(blanks.primaryModel, 'gemini-3.5-flash-lite');

    process.env.ORION_FALLBACK_MODEL = 'gemini-env-fallback-002';
    const byEnv = routeOrionRequest({
      userPrompt: HIGH_COMPLEXITY_PROMPT,
      budgetUtilizationRatio: 1,
    });
    assert.equal(byEnv.tier, 'fallback');
    assert.equal(byEnv.primaryModel, 'gemini-env-fallback-002');
  } finally {
    if (prevEnv === undefined) delete process.env.ORION_FALLBACK_MODEL;
    else process.env.ORION_FALLBACK_MODEL = prevEnv;
  }
});

test('F-03: rollDayIfNeeded never resets counters on a backward clock jump', () => {
  let now = Date.parse('2026-12-21T12:00:00.000Z');
  const tracker = new OrionBudgetTracker({
    dailyTokenBudget: 10_000,
    nowFn: () => now,
  });

  tracker.recordUsage({ model: 'gemini-3.6-flash', tier: 'fast', promptTokens: 400, outputTokens: 100 });
  assert.equal(tracker.getSnapshot().dateKey, '2026-12-21');
  assert.equal(tracker.getSnapshot().totalTokens, 500);

  // Clock jumps to the previous UTC day: keep the active day and its accumulated counters.
  now = Date.parse('2026-12-20T23:00:00.000Z');
  let snap = tracker.getSnapshot();
  assert.equal(snap.dateKey, '2026-12-21');
  assert.equal(snap.totalTokens, 500);
  assert.equal(snap.requestCount, 1);

  // Usage recorded during the backward jump still accrues to the active day.
  tracker.recordUsage({ model: 'gemini-3.6-flash', tier: 'fast', promptTokens: 100, outputTokens: 0 });
  snap = tracker.getSnapshot();
  assert.equal(snap.dateKey, '2026-12-21');
  assert.equal(snap.totalTokens, 600);
  assert.equal(snap.requestCount, 2);

  // Only a forward day change rolls the period and resets counters.
  now = Date.parse('2026-12-22T00:00:01.000Z');
  snap = tracker.getSnapshot();
  assert.equal(snap.dateKey, '2026-12-22');
  assert.equal(snap.totalTokens, 0);
  assert.equal(snap.requestCount, 0);
});
