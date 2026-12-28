import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OrionBudgetExceededError,
  OrionBudgetTracker,
  resolveModelTierForThinking,
  selectTierWithBudget,
} from '../../server/orion/budgetTracker';
import { runOrionAgentLoop } from '../../server/orion/agentLoop';

test('resolveModelTierForThinking maps lane and thinking level cleanly', () => {
  assert.equal(resolveModelTierForThinking('HIGH', 'plan_schedule'), 'deep');
  assert.equal(resolveModelTierForThinking('MEDIUM', 'plan_schedule'), 'balanced');
  assert.equal(resolveModelTierForThinking('LOW', 'research_recommend'), 'balanced');
  assert.equal(resolveModelTierForThinking('LOW', 'chat_qa'), 'fast');
});

test('selectTierWithBudget downgrades gracefully as utilization rises', () => {
  assert.equal(selectTierWithBudget('deep', 0.2), 'deep');
  assert.equal(selectTierWithBudget('deep', 0.7), 'balanced');
  assert.equal(selectTierWithBudget('balanced', 0.9), 'fast');
  assert.equal(selectTierWithBudget('fast', 1.0), 'fallback');
});

test('OrionBudgetTracker aggregates usage, enforces daily roll-over, and respects budget', () => {
  let now = Date.parse('2026-12-20T12:00:00.000Z');
  const tracker = new OrionBudgetTracker({
    dailyTokenBudget: 1000,
    nowFn: () => now,
  });

  tracker.recordUsage({
    model: 'gemini-4-hydrogen',
    tier: 'deep',
    promptTokens: 400,
    outputTokens: 300,
    cachedTokens: 100,
  });
  let snap = tracker.getSnapshot();
  assert.equal(snap.totalTokens, 700);
  assert.equal(snap.totalCachedTokens, 100);
  assert.equal(snap.utilizationRatio, 0.7);
  assert.equal(tracker.getRecommendedTier('deep'), 'balanced');

  tracker.recordUsage({
    model: 'gemini-3.6-flash',
    tier: 'fast',
    promptTokens: 200,
    outputTokens: 150,
  });
  snap = tracker.getSnapshot();
  assert.equal(snap.totalTokens, 1050);
  assert.equal(tracker.getRecommendedTier('balanced'), 'fallback');

  // Next UTC day resets counters cleanly
  now = Date.parse('2026-12-21T01:00:00.000Z');
  snap = tracker.getSnapshot();
  assert.equal(snap.totalTokens, 0);
  assert.equal(snap.requestCount, 0);
  assert.equal(tracker.getRecommendedTier('deep'), 'deep');
});

test('P7 gate: agent loop refuses new execution after daily token budget is exhausted', async () => {
  const tracker = new OrionBudgetTracker({ dailyTokenBudget: 100 });
  tracker.recordUsage({
    model: 'gemini-3.6-flash',
    tier: 'fast',
    promptTokens: 60,
    outputTokens: 50,
  });

  await assert.rejects(
    () =>
      runOrionAgentLoop({
        userPrompt: 'oi',
        budgetTracker: tracker,
        apiKey: 'synthetic-test-key',
      }),
    (err: unknown) => {
      assert.ok(err instanceof OrionBudgetExceededError);
      assert.equal(err.statusCode, 429);
      return true;
    },
  );
});
