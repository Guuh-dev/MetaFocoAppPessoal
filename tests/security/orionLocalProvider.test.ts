import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createLocalOrionDriverFromEnv,
  isLocalOrionEndpoint,
  LocalOpenAICompatibleLLMDriver,
  resolveLocalOrionConfig,
} from '../../server/orion/localProvider';
import { getOrionRuntimeStatus } from '../../server/orion/availability';
import type { LLMGenerateStepInput } from '../../server/orion/types';

const baseInput: LLMGenerateStepInput = {
  lane: 'fast_crud',
  model: 'gemini-irrelevant',
  systemInstruction: 'Você é o Orion local.',
  userPrompt: 'Crie uma missão de estudo.',
  conversationHistory: [{ role: 'user', content: 'Olá' }, { role: 'assistant', content: 'Oi' }],
  allowedTools: ['create_meta_items'],
  previousSteps: [],
};

test('local provider only accepts loopback/private endpoints and rejects public/credential URLs', () => {
  assert.equal(isLocalOrionEndpoint('http://127.0.0.1:11434/v1'), true);
  assert.equal(isLocalOrionEndpoint('http://localhost:1234/v1'), true);
  assert.equal(isLocalOrionEndpoint('http://192.168.1.50:11434/v1'), true);
  assert.equal(isLocalOrionEndpoint('http://10.0.0.5:8080/v1'), true);
  assert.equal(isLocalOrionEndpoint('https://api.openai.com/v1'), false);
  assert.equal(isLocalOrionEndpoint('http://user:pass@127.0.0.1:11434/v1'), false);

  const resolved = resolveLocalOrionConfig({});
  assert.equal(resolved.ok, true);
  if (resolved.ok) {
    assert.equal(resolved.config.baseUrl, 'http://127.0.0.1:11434/v1');
    assert.equal(resolved.config.model, 'llama3.2:3b');
  }
  const blocked = resolveLocalOrionConfig({ ORION_LOCAL_BASE_URL: 'https://api.openai.com/v1' });
  assert.equal(blocked.ok, false);
  assert.throws(
    () => createLocalOrionDriverFromEnv({ ORION_PROVIDER: 'local', ORION_LOCAL_BASE_URL: 'https://example.com/v1' }),
    /loopback or private-network/i,
  );
});

test('local driver sends OpenAI-compatible tool schema and parses tool calls without external services', async () => {
  let capturedUrl = '';
  let capturedInit: RequestInit | undefined;
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    capturedUrl = String(input);
    capturedInit = init;
    return new Response(
      JSON.stringify({
        choices: [{
          message: {
            role: 'assistant',
            content: '',
            tool_calls: [{
              id: 'local_call_1',
              type: 'function',
              function: { name: 'create_meta_items', arguments: '{"title":"Estudar TypeScript"}' },
            }],
          },
        }],
        usage: { prompt_tokens: 12, completion_tokens: 7 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;
  const resolved = resolveLocalOrionConfig({ ORION_LOCAL_MODEL: 'gemma3:4b', ORION_LOCAL_BASE_URL: 'http://127.0.0.1:11434/v1' });
  assert.equal(resolved.ok, true);
  if (!resolved.ok) return;
  const driver = new LocalOpenAICompatibleLLMDriver({ config: resolved.config, fetchImpl });
  const out = await driver.generateStep(baseInput);
  assert.equal(capturedUrl, 'http://127.0.0.1:11434/v1/chat/completions');
  assert.equal(new Headers(capturedInit?.headers).get('authorization'), null);
  const body = JSON.parse(String(capturedInit?.body)) as {
    model: string;
    messages: Array<{ role: string; content: string }>;
    tools: Array<{ type: string; function: { name: string; parameters: { type?: string } } }>;
  };
  assert.equal(body.model, 'gemma3:4b');
  assert.equal(body.messages[0].role, 'system');
  assert.equal(body.messages.at(-1)?.role, 'user');
  assert.equal(body.tools[0].type, 'function');
  assert.equal(body.tools[0].function.name, 'create_meta_items');
  assert.equal(body.tools[0].function.parameters.type, 'object');
  assert.equal(out.modelUsed, 'gemma3:4b');
  assert.deepEqual(out.toolCalls, [{ id: 'local_call_1', name: 'create_meta_items', args: { title: 'Estudar TypeScript' } }]);
});

test('local driver ignores unknown tools, omits tools on synthesis, and runtime stays disabled until explicitly enabled', async () => {
  let body: { tools?: unknown[] } = {};
  const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    body = JSON.parse(String(init?.body)) as { tools?: unknown[] };
    return new Response(JSON.stringify({
      choices: [{ message: { content: 'Pronto.', tool_calls: [{ id: 'x', function: { name: 'delete_everything', arguments: '{}' } }] } }],
      usage: { prompt_tokens: 3, completion_tokens: 2 },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  const resolved = resolveLocalOrionConfig({});
  assert.equal(resolved.ok, true);
  if (!resolved.ok) return;
  const driver = new LocalOpenAICompatibleLLMDriver({ config: resolved.config, fetchImpl });
  const out = await driver.generateStep({ ...baseInput, isSynthesisStep: true });
  assert.equal(body.tools, undefined);
  assert.equal(out.text, 'Pronto.');
  assert.equal(out.toolCalls.length, 0);

  assert.equal(createLocalOrionDriverFromEnv({}), null);
  assert.ok(createLocalOrionDriverFromEnv({ ORION_PROVIDER: 'local', ORION_LOCAL_MODEL: 'llama3.2:3b' }) instanceof LocalOpenAICompatibleLLMDriver);
  // Explicit runtime disable wins even if a local provider is configured.
  assert.equal(getOrionRuntimeStatus({ ORION_ENABLED: 'false', ORION_PROVIDER: 'local' }).status, 'disabled');
});
