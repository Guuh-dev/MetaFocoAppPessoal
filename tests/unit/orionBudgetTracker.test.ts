import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OrionBudgetTracker,
  resolveModelTierForThinking,
  selectTierWithBudget,
} from '../../server/orion/budgetTracker';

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
