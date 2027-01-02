import test from 'node:test';
import assert from 'node:assert/strict';
import type { GoogleGenAI } from '@google/genai';
import { runOrionAgentLoop } from '../../server/orion/agentLoop';
import { isTransientProviderError, resetAllCircuits } from '../../server/orion/circuitBreaker';
import { GeminiNativeLLMDriver } from '../../server/orion/modelClient';
import type { LLMDriver, LLMGenerateStepInput } from '../../server/orion/types';

function baseStepInput(overrides: Partial<LLMGenerateStepInput> = {}): LLMGenerateStepInput {
  return {
    lane: 'chat_qa',
    model: 'gemini-3.6-flash',
    systemInstruction: 'Você é o Orion.',
    userPrompt: 'Oi, tudo bem?',
    conversationHistory: [],
    allowedTools: [],
    previousSteps: [],
    ...overrides,
  };
}

test('agentLoop aborts a never-resolving model call at the per-call deadline', async () => {
  const observed: Array<{ timeoutMs?: number; abortSignal?: AbortSignal }> = [];
  const hangingDriver: LLMDriver = {
    generateStep(input) {
      observed.push({ timeoutMs: input.timeoutMs, abortSignal: input.abortSignal });
      return new Promise(() => {
        // Intentionally never resolves: simulates a hung provider request.
      });
    },
  };

  const startedAt = Date.now();
  const result = await runOrionAgentLoop({
    userPrompt: 'Oi, tudo bem?',
    referenceNow: '2026-12-21T12:00:00-03:00',
    timezone: 'America/Sao_Paulo',
    driver: hangingDriver,
    globalTimeoutMs: 60,
  });
  const elapsedMs = Date.now() - startedAt;

  assert.ok(elapsedMs < 1_500, `agentLoop took too long: ${elapsedMs}ms`);
  assert.ok(observed.length >= 1);
  assert.equal(typeof observed[0].timeoutMs, 'number');
  assert.ok((observed[0].timeoutMs ?? 0) > 0 && (observed[0].timeoutMs ?? 0) <= 60);
  assert.equal(observed[0].abortSignal?.aborted, true);
  assert.equal(typeof result.reply, 'string');
  assert.ok(
    result.executionAudit.warnings.some((w) => /Tempo limite do loop/.test(w)),
    'expected deadline warning in execution audit',
  );
});

test('GeminiNativeLLMDriver times out a hung candidate, aborts its signal, and falls back', async () => {
  resetAllCircuits();
  const calls: Array<{ model: string; config?: Record<string, unknown> }> = [];
  const fakeClient = {
    models: {
      generateContent: (req: { model: string; config?: Record<string, unknown> }) => {
        calls.push({ model: req.model, config: req.config });
        if (calls.length === 1) {
          return new Promise(() => {
            // Candidate 1 hangs forever.
          });
        }
        return Promise.resolve({
          text: 'ok',
          candidates: [{ content: { role: 'model', parts: [{ text: 'ok' }] } }],
          usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2 },
        });
      },
    },
  };
  const driver = new GeminiNativeLLMDriver({
    apiKey: 'synthetic-test-key-not-real',
    fallbackModels: ['gemini-3.5-flash-lite'],
    thinkingLevel: 'LOW',
    perCallTimeoutMs: 25,
    clientFactory: () => fakeClient as unknown as Pick<GoogleGenAI, 'models'>,
  });

  const startedAt = Date.now();
  const output = await driver.generateStep(baseStepInput({ timeoutMs: 500 }));
  const elapsedMs = Date.now() - startedAt;

  assert.ok(elapsedMs < 1_500, `driver took too long: ${elapsedMs}ms`);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].model, 'gemini-3.6-flash');
  assert.equal(calls[1].model, 'gemini-3.5-flash-lite');
  const firstSignal = calls[0].config?.abortSignal as AbortSignal | undefined;
  const secondSignal = calls[1].config?.abortSignal as AbortSignal | undefined;
  assert.ok(firstSignal instanceof AbortSignal);
  assert.equal(firstSignal.aborted, true);
  assert.ok(secondSignal instanceof AbortSignal);
  assert.equal(secondSignal.aborted, false);
  assert.equal(output.modelUsed, 'gemini-3.5-flash-lite');
  assert.equal(output.fallbackTriggered, true);
  assert.match(output.fallbackReason || '', /timeout/i);
});

test('GeminiNativeLLMDriver maps an all-hung chain to a transient timeout error', async () => {
  resetAllCircuits();
  const fakeClient = {
    models: {
      generateContent: () =>
        new Promise(() => {
          // Every candidate hangs forever.
        }),
    },
  };
  const driver = new GeminiNativeLLMDriver({
    apiKey: 'synthetic-test-key-not-real',
    thinkingLevel: 'LOW',
    perCallTimeoutMs: 20,
    clientFactory: () => fakeClient as unknown as Pick<GoogleGenAI, 'models'>,
  });

  const startedAt = Date.now();
  await assert.rejects(
    driver.generateStep(baseStepInput({ timeoutMs: 40 })),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /timeout/i);
      assert.equal(isTransientProviderError(err), true);
      return true;
    },
  );
  const elapsedMs = Date.now() - startedAt;
  assert.ok(elapsedMs < 1_500, `driver took too long: ${elapsedMs}ms`);
});
