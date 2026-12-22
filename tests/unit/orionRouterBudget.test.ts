import test from 'node:test';
import assert from 'node:assert/strict';
import { routeOrionRequest } from '../../server/orion/router';

test('routeOrionRequest applies 3-tier budget-aware degradation at 65%, 85%, and 100% utilization', () => {
  const highComplexityPrompt =
    'Reorganize minha semana inteira comparando trade-offs de estratégia para meus projetos';

  const healthy = routeOrionRequest({
    userPrompt: highComplexityPrompt,
    budgetUtilizationRatio: 0.2,
  });
  assert.equal(healthy.lane, 'plan_schedule');
  assert.equal(healthy.desiredTier, 'deep');
  assert.equal(healthy.tier, 'deep');
  assert.equal(healthy.budgetDowngraded, false);
  assert.equal(healthy.thinkingLevel, 'HIGH');

  const moderateBudget = routeOrionRequest({
    userPrompt: highComplexityPrompt,
    budgetUtilizationRatio: 0.7,
  });
  assert.equal(moderateBudget.desiredTier, 'deep');
  assert.equal(moderateBudget.tier, 'balanced');
  assert.equal(moderateBudget.budgetDowngraded, true);
  assert.equal(moderateBudget.thinkingLevel, 'MEDIUM');

  const highBudget = routeOrionRequest({
    userPrompt: highComplexityPrompt,
    budgetUtilizationRatio: 0.9,
  });
  assert.equal(highBudget.desiredTier, 'deep');
  assert.equal(highBudget.tier, 'fast');
  assert.equal(highBudget.budgetDowngraded, true);
  assert.equal(highBudget.thinkingLevel, 'LOW');

  const exhaustedBudget = routeOrionRequest({
    userPrompt: highComplexityPrompt,
    budgetUtilizationRatio: 1.0,
  });
  assert.equal(exhaustedBudget.tier, 'fallback');
  assert.equal(exhaustedBudget.budgetDowngraded, true);
  assert.equal(exhaustedBudget.primaryModel, 'gemini-3.5-flash-lite');
  assert.equal(exhaustedBudget.disallowFlashLite, false);
});
