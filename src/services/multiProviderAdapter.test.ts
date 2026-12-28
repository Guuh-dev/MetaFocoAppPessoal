import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  AdapterRegistry,
  GoogleGenAIAdapter,
  OpenAIAdapter,
  defaultAdapterRegistry,
} from './multiProviderAdapter';
import { TIER_ORDER } from './modelRegistration';

describe('multiProviderAdapter Orion Integration', () => {
  let registry: AdapterRegistry;

  beforeEach(() => {
    registry = new AdapterRegistry();
    registry.register('google', new GoogleGenAIAdapter());
    registry.register('openai', new OpenAIAdapter());
  });

  it('registers and lists google and openai adapters', () => {
    assert.deepEqual(registry.list(), ['google', 'openai']);
    assert.ok(defaultAdapterRegistry.get('google'));
    assert.ok(defaultAdapterRegistry.get('openai'));
  });

  it('generates synthetic responses and estimates cost per provider', async () => {
    const res = await registry.generateForProvider('google', {
      model: 'gemini-3.6-flash',
      prompt: 'Plan my focus blocks for today',
    });
    assert.ok(res);
    assert.match(res.text, /Google GenAI/);
    assert.ok(res.usage && res.usage.totalTokens > 0);

    const adapter = registry.get('google')!;
    const cost = adapter.estimateCost({
      promptTokens: 1000,
      completionTokens: 500,
      model: 'gemini-3.6-flash',
    });
    assert.ok(cost > 0);
  });

  it('returns null for unregistered provider', async () => {
    const res = await registry.generateForProvider('anthropic', {
      model: 'claude-sonnet',
      prompt: 'Test prompt',
    });
    assert.equal(res, null);
  });

  it('follows TIER_ORDER priority', () => {
    assert.deepEqual(TIER_ORDER, ['auto', 'fast', 'balanced', 'deep', 'thinking']);
  });
});
