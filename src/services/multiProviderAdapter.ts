/**
 * Multi-provider adapter abstraction for META 3.0.
 * Provides a unified interface for different AI model providers (Google GenAI, OpenAI).
 * All adapters are local-only; no real API keys or external services are used.
 * META_APP_VERSION remains 2.0.0.
 */

import type { CostRecord } from './costTelemetry';

export type ModelProvider = 'google' | 'openai' | 'anthropic' | 'other';

export type ModelTier = 'fast' | 'balanced' | 'deep' | 'thinking';

export interface ModelCapability {
  name: string;
  description: string;
  maxTokens: number;
  supportsStreaming: boolean;
  supportsToolUse: boolean;
}

export interface ModelMetadata {
  provider: ModelProvider;
  name: string;
  tier: ModelTier;
  costPerPromptToken: number;
  costPerCompletionToken: number;
  contextWindow: number;
}

export interface ProviderAdapter {
  /** Generate a response using the specified model */
  generate: (params: {
    model: string;
    prompt: string;
    maxTokens?: number;
    temperature?: number;
    systemPrompt?: string;
  }) => Promise<{
    text: string;
    usage?: { promptTokens: number; completionTokens: number; totalTokens: number };
    model?: string;
  }>;
  /** Estimate cost for a given number of tokens */
  estimateCost: (params: {
    promptTokens: number;
    completionTokens: number;
    model: string;
  }) => number;
  /** Get model capabilities and metadata */
  getMetadata: () => ModelMetadata;
  /** Validate that a model name is supported */
  validateModel: (model: string) => boolean;
}

/** Base adapter class with shared functionality */
export abstract class BaseProviderAdapter implements ProviderAdapter {
  abstract getMetadata(): ModelMetadata;

  abstract validateModel(model: string): boolean;

  abstract generate(params: {
    model: string;
    prompt: string;
    maxTokens?: number;
    temperature?: number;
    systemPrompt?: string;
  }): Promise<{
    text: string;
    usage?: { promptTokens: number; completionTokens: number; totalTokens: number };
    model?: string;
  }>;

  estimateCost({ promptTokens, completionTokens, model }: {
    promptTokens: number;
    completionTokens: number;
    model: string;
  }): number {
    const meta = this.getMetadata();
    const promptCost = (promptTokens / 1000) * meta.costPerPromptToken;
    const completionCost = (completionTokens / 1000) * meta.costPerCompletionToken;
    return promptCost + completionCost;
  }

  /** Normalize a model string to a canonical form */
  normalizeModel(model: string): string {
    return model.trim().toLowerCase();
  }
}

/** Google GenAI adapter implementation */
export class GoogleGenAIAdapter extends BaseProviderAdapter {
  getMetadata(): ModelMetadata {
    return {
      provider: 'google',
      name: 'gemini-1.5-flash',
      tier: 'fast',
      costPerPromptToken: 0.0001,
      costPerCompletionToken: 0.0002,
      contextWindow: 1_000_000,
    };
  }

  validateModel(model: string): boolean {
    const normalized = this.normalizeModel(model);
    return normalized.startsWith('gemini') || normalized === 'google';
  }

  async generate({ model, prompt, maxTokens = 1024, temperature = 0.7, systemPrompt }: {
    model: string;
    prompt: string;
    maxTokens?: number;
    temperature?: number;
    systemPrompt?: string;
  }): Promise<{
    text: string;
    usage?: { promptTokens: number; completionTokens: number; totalTokens: number };
    model?: string;
  }> {
    // Local synthetic response - no real API call
    const normalizedPrompt = prompt.slice(0, 200);
    const syntheticText = `[Google GenAI ${this.normalizeModel(model)}] ${normalizedPrompt}...`;
    return {
      text: syntheticText,
      usage: {
        promptTokens: Math.min(normalizedPrompt.split(/\s+/g).length, 1000),
        completionTokens: Math.min(normalizedPrompt.split(/\s+/g).length, 500),
        totalTokens: Math.min(normalizedPrompt.split(/\s+/g).length, 1500),
      },
      model,
    };
  }
}

/** OpenAI adapter implementation */
export class OpenAIAdapter extends BaseProviderAdapter {
  getMetadata(): ModelMetadata {
    return {
      provider: 'openai',
      name: 'gpt-4o',
      tier: 'balanced',
      costPerPromptToken: 0.001,
      costPerCompletionToken: 0.002,
      contextWindow: 128_000,
    };
  }

  validateModel(model: string): boolean {
    const normalized = this.normalizeModel(model);
    return normalized.startsWith('gpt') || normalized === 'openai';
  }

  async generate({ model, prompt, maxTokens = 1024, temperature = 0.7, systemPrompt }: {
    model: string;
    prompt: string;
    maxTokens?: number;
    temperature?: number;
    systemPrompt?: string;
  }): Promise<{
    text: string;
    usage?: { promptTokens: number; completionTokens: number; totalTokens: number };
    model?: string;
  }> {
    // Local synthetic response - no real API call
    const normalizedPrompt = prompt.slice(0, 200);
    const syntheticText = `[OpenAI ${this.normalizeModel(model)}] ${normalizedPrompt}...`;
    return {
      text: syntheticText,
      usage: {
        promptTokens: Math.min(normalizedPrompt.split(/\s+/g).length, 1000),
        completionTokens: Math.min(normalizedPrompt.split(/\s+/g).length, 500),
        totalTokens: Math.min(normalizedPrompt.split(/\s+/g).length, 1500),
      },
      model,
    };
  }
}

/** Adapter registry: maps provider names to their adapter instances */
export class AdapterRegistry {
  private adapters: Map<ModelProvider, ProviderAdapter> = new Map();

  register(provider: ModelProvider, adapter: ProviderAdapter): void {
    this.adapters.set(provider, adapter);
  }

  get(provider: ModelProvider): ProviderAdapter | undefined {
    return this.adapters.get(provider);
  }

  list(): ModelProvider[] {
    return Array.from(this.adapters.keys());
  }

  /** Get metadata for all registered providers */
  getAllMetadata(): ModelMetadata[] {
    return Array.from(this.adapters.values()).map(adapter => adapter.getMetadata());
  }

  /** Generate using a specific provider; falls back to first available */
  async generateForProvider(provider: ModelProvider, params: {
    model: string;
    prompt: string;
    maxTokens?: number;
    temperature?: number;
    systemPrompt?: string;
  }): Promise<{
    text: string;
    usage?: { promptTokens: number; completionTokens: number; totalTokens: number };
    model?: string;
  } | null> {
    const adapter = this.get(provider);
    if (!adapter) return null;
    return adapter.generate(params);
  }
}

/** Default registry instance with both Google and OpenAI adapters pre-registered */
export const defaultAdapterRegistry: AdapterRegistry = (() => {
  const registry = new AdapterRegistry();
  registry.register('google', new GoogleGenAIAdapter());
  registry.register('openai', new OpenAIAdapter());
  return registry;
})();