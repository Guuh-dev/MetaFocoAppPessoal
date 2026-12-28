/**
 * Model Registration: Auto/Fast/Balanced/Deep Thinking/Fallback model registration for META 3.0.
 * Provides a persistent registry of available model providers and their capabilities.
 * All models are local-only definitions; no real API keys or external services are required.
 * META_APP_VERSION remains 2.0.0.
 */

import {
  GoogleGenAIAdapter,
  OpenAIAdapter,
  type ModelMetadata,
  type ModelProvider,
  type ProviderAdapter,
} from './multiProviderAdapter';

/** Model tier definitions */
export type ModelTier = 'auto' | 'fast' | 'balanced' | 'deep' | 'thinking';

/** Model registration entry */
export interface RegisteredModel {
  id: string;
  provider: ModelProvider;
  name: string;
  tier: ModelTier;
  metadata: ModelMetadata;
  adapter: ProviderAdapter;
  /** Whether this model is the default/fallback option */
  isFallback: boolean;
  /** Whether this model requires elevated permissions */
  requiresAuth: boolean;
}

/** All available model tiers in priority order */
export const TIER_ORDER: ModelTier[] = ['auto', 'fast', 'balanced', 'deep', 'thinking'];

/** Model registry: stores all registered models */
export class ModelRegistry {
  private models: Map<string, RegisteredModel> = new Map();
  private seq = 0;

  /** Register a model with its adapter and metadata */
  register(model: Omit<RegisteredModel, 'id'>): string {
    const id = `${model.provider}-${model.name.replace(/\s+/g, '-').toLowerCase()}-${model.tier}-${this.seq++}`;
    const registered: RegisteredModel = {
      ...model,
      id,
      isFallback: model.isFallback || model.tier === 'auto',
      requiresAuth: model.requiresAuth ?? false,
    };
    this.models.set(id, registered);
    return id;
  }

  /** Get a registered model by ID */
  get(id: string): RegisteredModel | undefined {
    return this.models.get(id);
  }

  /** Get all registered models */
  getAll(): RegisteredModel[] {
    return Array.from(this.models.values());
  }

  /** Get models by provider */
  getByProvider(provider: ModelProvider): RegisteredModel[] {
    return Array.from(this.models.values()).filter((m) => m.provider === provider);
  }

  /** Get models by tier */
  getByTier(tier: ModelTier): RegisteredModel[] {
    return Array.from(this.models.values()).filter((m) => m.tier === tier);
  }

  /** Get the best available model for a given tier priority */
  getBestForTier(tier: ModelTier): RegisteredModel | undefined {
    const candidates = this.getByTier(tier);
    if (candidates.length > 0) {
      return candidates[0];
    }
    const lowerTierIndex = TIER_ORDER.indexOf(tier);
    if (lowerTierIndex >= 0 && lowerTierIndex < TIER_ORDER.length - 1) {
      return this.getBestForTier(TIER_ORDER[lowerTierIndex + 1]);
    }
    return undefined;
  }

  /** Get the auto-selected model (prefers fast, falls back gracefully) */
  getAutoModel(): RegisteredModel | undefined {
    return this.getBestForTier('auto') || this.getBestForTier('fast') || this.getBestForTier('balanced');
  }

  /** Get count of registered models */
  getCount(): number {
    return this.models.size;
  }

  /** Clear all registrations (useful for testing) */
  clear(): void {
    this.models.clear();
  }
}

/** Default model registry instance with all core models pre-registered */
export const defaultModelRegistry: ModelRegistry = (() => {
  const registry = new ModelRegistry();
  const googleAdapter = new GoogleGenAIAdapter();
  const openAIAdapter = new OpenAIAdapter();

  registry.register({
    provider: 'google',
    name: 'gemini-3.6-flash',
    tier: 'auto',
    metadata: {
      provider: 'google',
      name: 'gemini-3.6-flash',
      tier: 'fast',
      costPerPromptToken: 0.0001,
      costPerCompletionToken: 0.0002,
      contextWindow: 1_000_000,
    },
    adapter: googleAdapter,
    isFallback: true,
    requiresAuth: false,
  });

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
    adapter: googleAdapter,
    isFallback: false,
    requiresAuth: false,
  });

  registry.register({
    provider: 'google',
    name: 'gemini-3.8-flash',
    tier: 'balanced',
    metadata: {
      provider: 'google',
      name: 'gemini-3.8-flash',
      tier: 'balanced',
      costPerPromptToken: 0.00015,
      costPerCompletionToken: 0.0003,
      contextWindow: 1_000_000,
    },
    adapter: googleAdapter,
    isFallback: false,
    requiresAuth: false,
  });

  registry.register({
    provider: 'google',
    name: 'gemini-4-hydrogen',
    tier: 'deep',
    metadata: {
      provider: 'google',
      name: 'gemini-4-hydrogen',
      tier: 'deep',
      costPerPromptToken: 0.0002,
      costPerCompletionToken: 0.0004,
      contextWindow: 1_000_000,
    },
    adapter: googleAdapter,
    isFallback: false,
    requiresAuth: false,
  });

  registry.register({
    provider: 'google',
    name: 'gemini-4-hydrogen',
    tier: 'thinking',
    metadata: {
      provider: 'google',
      name: 'gemini-4-hydrogen',
      tier: 'thinking',
      costPerPromptToken: 0.0003,
      costPerCompletionToken: 0.0006,
      contextWindow: 1_000_000,
    },
    adapter: googleAdapter,
    isFallback: false,
    requiresAuth: false,
  });

  registry.register({
    provider: 'openai',
    name: 'gpt-4o-mini',
    tier: 'fast',
    metadata: {
      provider: 'openai',
      name: 'gpt-4o-mini',
      tier: 'fast',
      costPerPromptToken: 0.001,
      costPerCompletionToken: 0.002,
      contextWindow: 128_000,
    },
    adapter: openAIAdapter,
    isFallback: false,
    requiresAuth: false,
  });

  registry.register({
    provider: 'openai',
    name: 'gpt-4o',
    tier: 'balanced',
    metadata: {
      provider: 'openai',
      name: 'gpt-4o',
      tier: 'balanced',
      costPerPromptToken: 0.001,
      costPerCompletionToken: 0.002,
      contextWindow: 128_000,
    },
    adapter: openAIAdapter,
    isFallback: false,
    requiresAuth: false,
  });

  return registry;
})();

/** Get the default/fallback model */
export function getDefaultModel(): RegisteredModel {
  return defaultModelRegistry.getAutoModel() || defaultModelRegistry.getAll()[0];
}

/** Get all registered model IDs */
export function getAllModelIds(): string[] {
  return defaultModelRegistry.getAll().map((m) => m.id);
}

/** Check if a model is registered */
export function isModelRegistered(modelId: string): boolean {
  return defaultModelRegistry.get(modelId) !== undefined;
}
