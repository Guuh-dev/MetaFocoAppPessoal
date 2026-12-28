import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ModelRegistry,
  TIER_ORDER,
  defaultModelRegistry,
  getDefaultModel,
  getAllModelIds,
  isModelRegistered,
} from './modelRegistration';

test('model registration: default registry has all tiers pre-registered', () => {
  const count = defaultModelRegistry.getCount();
  assert.ok(count >= 5, `Expected at least 5 models, got ${count}`);
});

test('model registration: all tiers are defined in TIER_ORDER', () => {
  assert.strictEqual(TIER_ORDER.length, 5);
  assert.strictEqual(TIER_ORDER[0], 'auto');
  assert.strictEqual(TIER_ORDER[1], 'fast');
  assert.strictEqual(TIER_ORDER[2], 'balanced');
  assert.strictEqual(TIER_ORDER[3], 'deep');
  assert.strictEqual(TIER_ORDER[4], 'thinking');
});

test('model registration: getDefaultModel returns a registered model', () => {
  const defaultModel = getDefaultModel();
  assert.ok(defaultModel !== undefined);
  assert.ok(defaultModel.isFallback, 'Default model should be fallback');
});

test('model registration: getAllModelIds returns registered IDs', () => {
  const ids = getAllModelIds();
  assert.ok(ids.length >= 5);
  assert.ok(ids.some((id) => id.includes('google')));
  assert.ok(ids.some((id) => id.includes('openai')));
});

test('model registration: isModelRegistered checks correct model', () => {
  const firstId = getAllModelIds()[0];
  assert.ok(firstId);
  assert.strictEqual(isModelRegistered(firstId), true);
  assert.strictEqual(isModelRegistered('nonexistent-model'), false);
});

test('model registration: getByProvider returns Google models', () => {
  const googleModels = defaultModelRegistry.getByProvider('google');
  assert.ok(googleModels.length > 0);
  googleModels.forEach((m) => assert.strictEqual(m.provider, 'google'));
});

test('model registration: getByProvider returns OpenAI models', () => {
  const openaiModels = defaultModelRegistry.getByProvider('openai');
  assert.ok(openaiModels.length > 0);
  openaiModels.forEach((m) => assert.strictEqual(m.provider, 'openai'));
});

test('model registration: getByTier returns models of specific tier', () => {
  const fastModels = defaultModelRegistry.getByTier('fast');
  assert.ok(fastModels.length > 0);
  fastModels.forEach((m) => assert.strictEqual(m.tier, 'fast'));
});

test('model registration: getBestForTier returns best model for tier', () => {
  const bestFast = defaultModelRegistry.getBestForTier('fast');
  assert.ok(bestFast !== undefined);
  assert.strictEqual(bestFast?.tier, 'fast');
});

test('model registration: getAutoModel returns auto-selected model', () => {
  const autoModel = defaultModelRegistry.getAutoModel();
  assert.ok(autoModel !== undefined);
  assert.ok(
    autoModel?.tier === 'auto' || autoModel?.tier === 'fast' || autoModel?.tier === 'balanced',
  );
});

test('model registration: model metadata has required fields', () => {
  const models = defaultModelRegistry.getAll();
  models.forEach((m) => {
    assert.ok(m.metadata.provider);
    assert.ok(m.metadata.name);
    assert.ok(m.metadata.tier);
    assert.ok(m.metadata.costPerPromptToken > 0);
    assert.ok(m.metadata.costPerCompletionToken > 0);
    assert.ok(m.metadata.contextWindow > 0);
  });
});

test('model registration: all models have adapters', () => {
  const models = defaultModelRegistry.getAll();
  models.forEach((m) => {
    assert.ok(m.adapter !== undefined, `Model ${m.id} should have an adapter`);
    assert.ok(
      typeof m.adapter.getMetadata === 'function',
      `Adapter for ${m.id} should have getMetadata`,
    );
  });
});

test('model registry: can register new model dynamically', () => {
  const registry = new ModelRegistry();
  const initialCount = registry.getCount();
  const newId = registry.register({
    provider: 'openai',
    name: 'gpt-4o-mini',
    tier: 'balanced',
    metadata: {
      provider: 'openai',
      name: 'gpt-4o-mini',
      tier: 'balanced',
      costPerPromptToken: 0.001,
      costPerCompletionToken: 0.002,
      contextWindow: 128_000,
    },
    adapter: { getMetadata: () => ({}) } as never,
    isFallback: false,
    requiresAuth: false,
  });
  assert.strictEqual(registry.getCount(), initialCount + 1);
  assert.ok(registry.get(newId) !== undefined);
});

test('model registry: clear removes all registrations', () => {
  const registry = new ModelRegistry();
  registry.register({
    provider: 'google',
    name: 'gemini-3.6-flash',
    tier: 'fast',
    metadata: {
      provider: 'google',
      name: 'gemini-3.6-flash',
      tier: 'fast',
      costPerPromptToken: 0.0001,
      costPerCompletionToken: 0.0002,
      contextWindow: 1_000_000,
    },
    adapter: { getMetadata: () => ({}) } as never,
    isFallback: false,
    requiresAuth: false,
  });
  assert.strictEqual(registry.getCount(), 1);
  registry.clear();
  assert.strictEqual(registry.getCount(), 0);
});

test('model registration: tier priority order is respected', () => {
  const fastModel = defaultModelRegistry.getBestForTier('fast');
  const balancedModel = defaultModelRegistry.getBestForTier('balanced');
  const deepModel = defaultModelRegistry.getBestForTier('deep');

  assert.ok(fastModel !== undefined);
  assert.ok(balancedModel !== undefined);
  assert.ok(deepModel !== undefined);
  assert.strictEqual(fastModel?.tier, 'fast');
  assert.strictEqual(balancedModel?.tier, 'balanced');
  assert.strictEqual(deepModel?.tier, 'deep');
});
