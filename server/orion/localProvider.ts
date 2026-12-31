/**
 * Provider-agnostic local Orion driver (OpenAI-compatible /chat/completions).
 *
 * Works with Ollama, llama.cpp server, LM Studio or any OpenAI-compatible server
 * running on the owner's machine/private network. It never accepts public internet
 * endpoints, never requires an external API key, and never logs prompts or secrets.
 *
 * Staging keeps ORION_ENABLED=false; this adapter is prepared and unit-tested but
 * not activated until a small local model is installed and evaluated.
 */
import crypto from 'node:crypto';
import { getFunctionDeclarationsForTools } from './tools/schemas';
import type { LLMDriver, LLMGenerateStepInput, LLMGenerateStepOutput, LLMToolCallRequest, OrionToolName } from './types';
import { OrionBudgetTracker, resolveModelTierForThinking } from './budgetTracker';

const DEFAULT_LOCAL_BASE_URL = 'http://127.0.0.1:11434/v1';
const DEFAULT_LOCAL_MODEL = 'llama3.2:3b';

export interface LocalOrionConfig {
  baseUrl: string;
  model: string;
  apiKey?: string;
  timeoutMs: number;
  maxTokens: number;
}

export function isLocalOrionEndpoint(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host === '::1' || host === '[::1]') return true;
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  const private172 = host.match(/^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
  if (private172) {
    const second = Number(private172[1]);
    return second >= 16 && second <= 31;
  }
  // IPv6 unique local addresses fc00::/7
  if (/^\[?f[cd][0-9a-f]{2}:/i.test(host)) return true;
  return false;
}

export function resolveLocalOrionConfig(
  env: NodeJS.ProcessEnv = process.env,
): { ok: true; config: LocalOrionConfig } | { ok: false; reason: string } {
  const baseUrl = (env.ORION_LOCAL_BASE_URL || DEFAULT_LOCAL_BASE_URL).trim().replace(/\/+$/, '');
  const model = (env.ORION_LOCAL_MODEL || DEFAULT_LOCAL_MODEL).trim();
  if (!model) return { ok: false, reason: 'ORION_LOCAL_MODEL must not be empty.' };
  if (!isLocalOrionEndpoint(baseUrl)) {
    return { ok: false, reason: 'ORION_LOCAL_BASE_URL must be a loopback or private-network URL (local-first).' };
  }
  const timeoutRaw = Number(env.ORION_LOCAL_TIMEOUT_MS || 60_000);
  const maxTokensRaw = Number(env.ORION_LOCAL_MAX_TOKENS || 1024);
  return {
    ok: true,
    config: {
      baseUrl,
      model,
      apiKey: (env.ORION_LOCAL_API_KEY || '').trim() || undefined,
      timeoutMs: Number.isFinite(timeoutRaw) && timeoutRaw >= 1_000 && timeoutRaw <= 300_000 ? timeoutRaw : 60_000,
      maxTokens: Number.isFinite(maxTokensRaw) && maxTokensRaw >= 64 && maxTokensRaw <= 8_192 ? Math.floor(maxTokensRaw) : 1024,
    },
  };
}

/** Convert Gemini-style function schemas to the JSON Schema subset used by OpenAI-compatible tools. */
function toOpenAiSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(toOpenAiSchema);
  if (!value || typeof value !== 'object') return value;
  const source = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const typeMap: Record<string, string> = {
    OBJECT: 'object', STRING: 'string', NUMBER: 'number', INTEGER: 'integer', BOOLEAN: 'boolean', ARRAY: 'array',
  };
  for (const [key, child] of Object.entries(source)) {
    if (['nullable', 'propertyOrdering', 'default'].includes(key)) continue;
    if (key === 'type' && typeof child === 'string') {
      out.type = typeMap[child.toUpperCase()] || child.toLowerCase();
      continue;
    }
    if (key === 'properties' && child && typeof child === 'object' && !Array.isArray(child)) {
      out.properties = Object.fromEntries(Object.entries(child as Record<string, unknown>).map(([name, schema]) => [name, toOpenAiSchema(schema)]));
      continue;
    }
    if (key === 'items') {
      out.items = toOpenAiSchema(child);
      continue;
    }
    out[key] = toOpenAiSchema(child);
  }
  return out;
}

type OpenAiMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }> }
  | { role: 'tool'; tool_call_id: string; content: string };

export class LocalOpenAICompatibleLLMDriver implements LLMDriver {
  private readonly config: LocalOrionConfig;
  private readonly budgetTracker?: OrionBudgetTracker;
  private readonly fetchImpl: typeof fetch;

  constructor(params: { config: LocalOrionConfig; budgetTracker?: OrionBudgetTracker; fetchImpl?: typeof fetch }) {
    if (!isLocalOrionEndpoint(params.config.baseUrl)) {
      throw new Error('Local Orion provider requires a loopback or private-network base URL.');
    }
    this.config = params.config;
    this.budgetTracker = params.budgetTracker;
    this.fetchImpl = params.fetchImpl ?? fetch;
  }

  public async generateStep(input: LLMGenerateStepInput): Promise<LLMGenerateStepOutput> {
    const messages: OpenAiMessage[] = [{ role: 'system', content: input.systemInstruction }];
    for (const item of input.conversationHistory.slice(-8)) {
      if (!item.content?.trim()) continue;
      messages.push({ role: item.role === 'assistant' ? 'assistant' : 'user', content: item.content });
    }
    messages.push({ role: 'user', content: input.userPrompt });

    input.previousSteps.forEach((step, stepIndex) => {
      if (step.toolCalls.length > 0) {
        const callIds = step.toolCalls.map((call, callIndex) => call.id || `call_${stepIndex}_${callIndex}`);
        messages.push({
          role: 'assistant',
          content: '',
          tool_calls: step.toolCalls.map((call, callIndex) => ({
            id: callIds[callIndex],
            type: 'function',
            function: { name: call.name, arguments: JSON.stringify(call.args ?? {}) },
          })),
        });
        step.toolResponses.forEach((response, responseIndex) => {
          const matchedIndex = step.toolCalls.findIndex((call, index) => (response.id && (call.id || `call_${stepIndex}_${index}`) === response.id) || call.name === response.name);
          const id = response.id || callIds[matchedIndex >= 0 ? matchedIndex : responseIndex] || `call_${stepIndex}_${responseIndex}`;
          messages.push({ role: 'tool', tool_call_id: id, content: JSON.stringify(response.response ?? {}) });
        });
      }
    });

    const allowed = new Set<string>(input.allowedTools);
    const tools = input.isSynthesisStep || input.allowedTools.length === 0
      ? undefined
      : getFunctionDeclarationsForTools(input.allowedTools).map((declaration) => ({
          type: 'function' as const,
          function: {
            name: declaration.name,
            description: declaration.description || '',
            parameters: toOpenAiSchema(declaration.parameters) || { type: 'object', properties: {} },
          },
        }));

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('Local Orion request timeout')), this.config.timeoutMs);
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.config.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(this.config.apiKey ? { Authorization: `Bearer ${this.config.apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: this.config.model,
          messages,
          temperature: 0.1,
          max_tokens: this.config.maxTokens,
          stream: false,
          ...(tools && tools.length > 0 ? { tools, tool_choice: 'auto' } : {}),
        }),
        signal: controller.signal,
      });
    } catch (error) {
      throw new Error(`Local Orion provider request failed: ${error instanceof Error ? error.message.split(this.config.apiKey || '\u0000').join('[REDACTED]') : 'network error'}`);
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) {
      throw new Error(`Local Orion provider HTTP ${response.status}`);
    }
    const body = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | null; tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }> } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const message = body.choices?.[0]?.message;
    if (!message) throw new Error('Local Orion provider returned an empty response.');
    const text = typeof message.content === 'string' ? message.content : '';
    const toolCalls: LLMToolCallRequest[] = [];
    if (!input.isSynthesisStep) {
      for (const call of message.tool_calls || []) {
        const name = call.function?.name || '';
        if (!allowed.has(name)) continue;
        let args: Record<string, unknown> = {};
        try {
          args = call.function?.arguments ? JSON.parse(call.function.arguments) : {};
        } catch {
          throw new Error(`Local Orion model returned invalid JSON arguments for tool ${name}.`);
        }
        toolCalls.push({
          id: call.id || `local_${crypto.randomUUID()}`,
          name: name as OrionToolName,
          args: args && typeof args === 'object' && !Array.isArray(args) ? args : {},
        });
      }
    }
    if (this.budgetTracker && body.usage) {
      this.budgetTracker.recordUsage({
        model: this.config.model,
        tier: resolveModelTierForThinking('LOW', input.lane),
        promptTokens: Number(body.usage.prompt_tokens || 0),
        outputTokens: Number(body.usage.completion_tokens || 0),
        cachedTokens: 0,
      });
    }
    return {
      modelUsed: this.config.model,
      fallbackTriggered: false,
      text,
      toolCalls,
      rawModelContent: message,
    };
  }
}

export function createLocalOrionDriverFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  options: { budgetTracker?: OrionBudgetTracker; fetchImpl?: typeof fetch } = {},
): LocalOpenAICompatibleLLMDriver | null {
  if ((env.ORION_PROVIDER || 'gemini').trim().toLowerCase() !== 'local') return null;
  const resolved = resolveLocalOrionConfig(env);
  if (!resolved.ok) throw new Error(resolved.reason);
  return new LocalOpenAICompatibleLLMDriver({
    config: resolved.config,
    budgetTracker: options.budgetTracker,
    fetchImpl: options.fetchImpl,
  });
}
