import test from 'node:test';
import assert from 'node:assert/strict';
import {
  runReproducibleEvals,
  EvalHarnessResult,
  EvalParams,
  EvalResult,
  SYNTHETIC_EVAL_PROMPTS,
  getAllSyntheticPrompts,
  getPromptsByCategory,
  defaultEvalParams,
} from './reproducibleEvals';

test('reproducible evals: run evals with Google GenAI adapter', async () => {
  const adapter = new (await import('./multiProviderAdapter')).GoogleGenAIAdapter();
  const params: EvalParams = {
    adapter,
    model: 'gemini-1.5-flash',
    prompts: ['Write a short story about a robot learning to paint.', 'What is the capital of France?'],
    maxTokens: 256,
    temperature: 0.7,
  };

  const result = await runReproducibleEvals(params);

  assert.equal(typeof result, 'object');
  assert.ok(Array.isArray(result.results));
  assert.strictEqual(result.provider, 'google');
  assert.strictEqual(result.model, 'gemini-1.5-flash');
  assert.strictEqual(result.totalPrompts, 2);
  assert.ok(result.successfulPrompts + result.failedPrompts === result.totalPrompts);
  assert.ok(result.averageLatencyMs >= 0);
  assert.ok(result.averageCostUSD >= 0);
});

test('reproducible evals: all prompts pass with no failures', async () => {
  const adapter = new (await import('./multiProviderAdapter')).GoogleGenAIAdapter();
  const prompts = getAllSyntheticPrompts();
  const params: EvalParams = {
    adapter,
    model: 'gemini-1.5-flash',
    prompts,
    maxTokens: 256,
    temperature: 0.7,
  };

  const result = await runReproducibleEvals(params);

  assert.strictEqual(result.failedPrompts, 0, `Expected 0 failures but got ${result.failedPrompts}: ${result.results.map(r => r.error).filter(Boolean).join(', ')}`);
  assert.strictEqual(result.allPassed, true);
});

test('reproducible evals: synthetic prompts dataset has expected categories', () => {
  const allPrompts = getAllSyntheticPrompts();
  assert.ok(allPrompts.length > 0);
  assert.strictEqual(typeof getPromptsByCategory('creative'), 'object');
  assert.strictEqual(typeof getPromptsByCategory('reasoning'), 'object');
});

test('reproducible evals: eval result has all required fields', async () => {
  const adapter = new (await import('./multiProviderAdapter')).GoogleGenAIAdapter();
  const params: EvalParams = {
    adapter,
    model: 'gemini-1.5-flash',
    prompts: ['Test prompt'],
    maxTokens: 128,
    temperature: 0.7,
  };

  const result = await runReproducibleEvals(params);

  const evalResult: EvalResult = result.results[0];
  assert.ok(evalResult.provider);
  assert.ok(evalResult.model);
  assert.ok(evalResult.prompt);
  assert.ok(evalResult.response);
  assert.ok(typeof evalResult.latencyMs === 'number');
  assert.ok(evalResult.tokens);
  assert.ok(evalResult.costUSD >= 0);
  assert.strictEqual(typeof evalResult.success, 'boolean');
});

test('reproducible evals: default eval params generates correct prompts', () => {
  const params = defaultEvalParams();
  assert.ok(params.prompts.length > 0);
  assert.strictEqual(params.maxTokens, 512);
  assert.strictEqual(params.temperature, 0.7);
});

test('reproducible evals: cost estimation is positive and reasonable', async () => {
  const adapter = new (await import('./multiProviderAdapter')).OpenAIAdapter();
  const params: EvalParams = {
    adapter,
    model: 'gpt-4o',
    prompts: ['Explain quantum computing in two sentences.'],
    maxTokens: 128,
    temperature: 0.7,
  };

  const result = await runReproducibleEvals(params);

  for (const r of result.results) {
    assert.ok(r.costUSD > 0, `Cost should be positive: ${r.costUSD}`);
    assert.ok(r.costUSD < 1, `Cost should be reasonable (placeholder values): ${r.costUSD}`);
  }
});

test('reproducible evals: latency is measurable and non-negative', async () => {
  const adapter = new (await import('./multiProviderAdapter')).GoogleGenAIAdapter();
  const params: EvalParams = {
    adapter,
    model: 'gemini-1.5-flash',
    prompts: ['Short prompt.'],
    maxTokens: 64,
    temperature: 0.7,
  };

  const result = await runReproducibleEvals(params);

  for (const r of result.results) {
    assert.ok(r.latencyMs >= 0, `Latency should be non-negative: ${r.latencyMs}`);
    assert.ok(r.latencyMs < 10000, `Latency should be reasonable: ${r.latencyMs}`);
  }
});