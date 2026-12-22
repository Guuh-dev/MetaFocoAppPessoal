/**
 * Multi-provider adapter integration tests for Orion runtime.
 * All adapters are local-only; no real API keys or external services are used.
 * META_APP_VERSION remains 2.0.0.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { GoogleGenAIAdapter, OpenAIAdapter, BaseProviderAdapter, AdapterRegistry, defaultAdapterRegistry, type ModelProvider, type ModelMetadata, type ProviderAdapter } from './multiProviderAdapter';

describe('multiProviderAdapter Orion Integration', () => {
  let registry: AdapterRegistry;

  beforeEach(() => {
    registry = new AdapterRegistry();
    registry.register('google', new GoogleGenAIAdapter());
    registry.register('openai', new OpenAIAdapter());
  });

  describe('GoogleGenAIAdapter', () => {
    const adapter = new GoogleGenAIAdapter();

    it('should provide correct metadata for gemini-1.5-flash', () => {
      const meta = adapter.getMetadata();
      expect(meta.provider).toBe('google');
      expect(meta.name).toBe('gemini-1.5-flash');
      expect(meta.tier).toBe('fast');
      expect(meta.costPerPromptToken).toBe(0.0001);
      expect(meta.costPerCompletionToken).toBe(0.0002);
      expect(meta.contextWindow).toBe(1_000_000);
    });

    it('should validate gemini models', () => {
      expect(adapter.validateModel('gemini-1.5-flash')).toBe(true);
      expect(adapter.validateModel('GOOGLE')).toBe(true);
      expect(adapter.validateModel('not-a-model')).toBe(false);
    });

    it('should generate synthetic response without real API call', async () => {
      const result = await adapter.generate({
        model: 'gemini-1.5-flash',
        prompt: 'Write a short story about a robot learning to paint.',
        maxTokens: 100,
        temperature: 0.7,
      });
      expect(result.text).toContain('Google GenAI');
      expect(result.text).toContain('robot learning to paint');
      expect(result.usage).toBeDefined();
      expect(result.usage?.promptTokens).toBeGreaterThan(0);
      expect(result.usage?.totalTokens).toBeGreaterThan(0);
    });

    it('should estimate cost correctly', () => {
      const cost = adapter.estimateCost({
        promptTokens: 100,
        completionTokens: 200,
        model: 'gemini-1.5-flash',
      });
      // 100 * 0.0001 + 200 * 0.0002 = 0.01 + 0.04 = 0.05
      expect(cost).toBe(0.05);
    });
  });

  describe('OpenAIAdapter', () => {
    const adapter = new OpenAIAdapter();

    it('should provide correct metadata for gpt-4o', () => {
      const meta = adapter.getMetadata();
      expect(meta.provider).toBe('openai');
      expect(meta.name).toBe('gpt-4o');
      expect(meta.tier).toBe('balanced');
      expect(meta.costPerPromptToken).toBe(0.001);
      expect(meta.costPerCompletionToken).toBe(0.002);
      expect(meta.contextWindow).toBe(128_000);
    });

    it('should validate gpt and openai models', () => {
      expect(adapter.validateModel('gpt-4o')).toBe(true);
      expect(adapter.validateModel('OPENAI')).toBe(true);
      expect(adapter.validateModel('not-a-model')).toBe(false);
    });

    it('should generate synthetic response without real API call', async () => {
      const result = await adapter.generate({
        model: 'gpt-4o',
        prompt: 'Write a Python function to reverse a string.',
        maxTokens: 100,
        temperature: 0.7,
      });
      expect(result.text).toContain('OpenAI');
      expect(result.text).toContain('reverse a string');
      expect(result.usage).toBeDefined();
      expect(result.usage?.promptTokens).toBeGreaterThan(0);
    });

    it('should estimate cost correctly', () => {
      const cost = adapter.estimateCost({
        promptTokens: 100,
        completionTokens: 200,
        model: 'gpt-4o',
      });
      // 100 * 0.001 + 200 * 0.002 = 0.1 + 0.4 = 0.5
      expect(cost).toBe(0.5);
    });
  });

  describe('AdapterRegistry', () => {
    it('should register and retrieve adapters', () => {
      expect(registry.get('google')).toBeInstanceOf(GoogleGenAIAdapter);
      expect(registry.get('openai')).toBeInstanceOf(OpenAIAdapter);
      expect(registry.list()).toEqual(['google', 'openai']);
    });

    it('should return undefined for unregistered provider', () => {
      expect(registry.get('anthropic')).toBeUndefined();
    });

    it('should get all metadata', () => {
      const metadata = registry.getAllMetadata();
      expect(metadata.length).toBe(2);
      expect(metadata[0].provider).toBe('google');
      expect(metadata[1].provider).toBe('openai');
    });

    it('should generate for provider', async () => {
      const result = await registry.generateForProvider('google', {
        model: 'gemini-1.5-flash',
        prompt: 'Test prompt',
        maxTokens: 50,
      });
      expect(result).not.toBeNull();
      expect(result?.text).toContain('Google GenAI');

      const nullResult = await registry.generateForProvider('anthropic', {
        model: 'test',
        prompt: 'Test prompt',
      });
      expect(nullResult).toBeNull();
    });
  });

  describe('Model tier priority', () => {
    it('should follow TIER_ORDER', () => {
      const { TIER_ORDER } = await import('./multiProviderAdapter');
      expect(TIER_ORDER).toEqual(['auto', 'fast', 'balanced', 'deep', 'thinking']);
    });
  });
});