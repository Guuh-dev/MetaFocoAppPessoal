/**
 * Reproducible eval harness with synthetic data for META 3.0.
 * Provides a framework for running consistent, repeatable evaluations
 * of AI model providers using synthetic data.
 * All evals are local-only; no real API calls or external services are used.
 * META_APP_VERSION remains 2.0.0.
 */

import {
  GoogleGenAIAdapter,
  OpenAIAdapter,
  type ModelProvider,
  type ProviderAdapter,
} from './multiProviderAdapter';

/** Evaluation result for a single model/provider on a single prompt. */
export interface EvalResult {
  provider: ModelProvider;
  model: string;
  prompt: string;
  response: string;
  latencyMs: number;
  tokens: { promptTokens: number; completionTokens: number; totalTokens: number };
  costUSD: number;
  success: boolean;
  error?: string;
}

/** Parameters for running an eval. */
export interface EvalParams {
  /** The provider adapter to test */
  adapter: ProviderAdapter;
  /** The model name to test */
  model: string;
  /** The prompts to evaluate (synthetic data) */
  prompts: string[];
  /** Maximum tokens for the response */
  maxTokens?: number;
  /** Temperature for generation */
  temperature?: number;
}

/** Result of running a full eval harness on all prompts. */
export interface EvalHarnessResult {
  provider: ModelProvider;
  model: string;
  totalPrompts: number;
  successfulPrompts: number;
  failedPrompts: number;
  averageLatencyMs: number;
  averageCostUSD: number;
  results: EvalResult[];
  /** Pass/fail criteria per prompt */
  allPassed: boolean;
}

/**
 * Runs a reproducible eval harness on a given provider/model combination
 * using synthetic data. All prompts and responses are synthetic/local-only.
 */
export async function runReproducibleEvals(params: EvalParams): Promise<EvalHarnessResult> {
  const { adapter, model, prompts, maxTokens = 512, temperature = 0.7 } = params;

  const results: EvalResult[] = [];
  let totalLatencyMs = 0;
  let totalCostUSD = 0;
  let successfulPrompts = 0;
  let failedPrompts = 0;

  for (const prompt of prompts) {
    const startTime = Date.now();
    const fallbackPromptTokens = prompt.trim() ? prompt.trim().split(/\s+/g).length : 0;

    try {
      const generateResult = await adapter.generate({
        model,
        prompt,
        maxTokens,
        temperature,
      });

      const latencyMs = Date.now() - startTime;
      totalLatencyMs += latencyMs;

      const promptTokens = generateResult.usage?.promptTokens ?? fallbackPromptTokens;
      const completionTokens = generateResult.usage?.completionTokens ?? fallbackPromptTokens;
      const totalTokens = generateResult.usage?.totalTokens ?? promptTokens + completionTokens;

      const costUSD = adapter.estimateCost({
        promptTokens,
        completionTokens,
        model,
      });

      totalCostUSD += costUSD;

      const result: EvalResult = {
        provider: adapter.getMetadata().provider,
        model,
        prompt,
        response: generateResult.text,
        latencyMs,
        tokens: {
          promptTokens,
          completionTokens,
          totalTokens,
        },
        costUSD: Number(costUSD.toFixed(8)),
        success: true,
      };

      results.push(result);
      successfulPrompts += 1;
    } catch (error: unknown) {
      const latencyMs = Date.now() - startTime;
      totalLatencyMs += latencyMs;

      const result: EvalResult = {
        provider: adapter.getMetadata().provider,
        model,
        prompt,
        response: '',
        latencyMs,
        tokens: {
          promptTokens: fallbackPromptTokens,
          completionTokens: 0,
          totalTokens: fallbackPromptTokens,
        },
        costUSD: 0,
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };

      results.push(result);
      failedPrompts += 1;
    }
  }

  const averageLatencyMs = successfulPrompts > 0 ? totalLatencyMs / prompts.length : 0;
  const averageCostUSD = prompts.length > 0 ? totalCostUSD / prompts.length : 0;

  const allPassed = failedPrompts === 0;

  return {
    provider: adapter.getMetadata().provider,
    model,
    totalPrompts: prompts.length,
    successfulPrompts,
    failedPrompts,
    averageLatencyMs: Math.round(averageLatencyMs * 100) / 100, // round to 2 decimal places
    averageCostUSD: Number(averageCostUSD.toFixed(8)),
    results,
    allPassed,
  };
}

/** Synthetic prompt dataset for reproducible evals (local-only, no real user data). */
export const SYNTHETIC_EVAL_PROMPTS = {
  /** Short creative writing prompts */
  creative: [
    'Write a short story about a robot learning to paint.',
    'Imagine a world where humans can communicate with animals.',
    'Describe a futuristic city at sunset.',
  ],
  /** Code-related prompts */
  code: [
    'Write a function that reverses a string in Python.',
    'Create a SQL query to find the top 5 most expensive orders.',
    'Write a HTML/CSS card component with hover effects.',
  ],
  /** Reasoning prompts */
  reasoning: [
    'If all cats are mammals and some mammals are dogs, can cats be dogs?',
    'Calculate the total cost of 5 items priced at $12.99 each with 8% tax.',
    'What is the next number in the sequence: 2, 4, 8, 16, ?',
  ],
  /** Knowledge prompts */
  knowledge: [
    'Who wrote "Don Quixote" and in what year?',
    'What is the capital of Australia?',
    'Explain the theory of relativity in simple terms.',
  ],
} as const;

/** Get all synthetic eval prompts as a flat array. */
export const getAllSyntheticPrompts = (): string[] => {
  return [
    ...SYNTHETIC_EVAL_PROMPTS.creative,
    ...SYNTHETIC_EVAL_PROMPTS.code,
    ...SYNTHETIC_EVAL_PROMPTS.reasoning,
    ...SYNTHETIC_EVAL_PROMPTS.knowledge,
  ];
};

/** Get prompts by category. */
export const getPromptsByCategory = (category: keyof typeof SYNTHETIC_EVAL_PROMPTS): string[] => {
  return [...SYNTHETIC_EVAL_PROMPTS[category]];
};

/** Default eval params using the default adapter registry. */
export function defaultEvalParams(model?: string): EvalParams {
  const provider = model && model.startsWith('gemini') ? 'google' : 'openai';
  const adapter = provider === 'google' ? new GoogleGenAIAdapter() : new OpenAIAdapter();
  return {
    adapter,
    model: model || (provider === 'google' ? 'gemini-3.6-flash' : 'gpt-4o-mini'),
    prompts: getAllSyntheticPrompts(),
    maxTokens: 512,
    temperature: 0.7,
  };
}