import {
  GoogleGenAI,
  ThinkingLevel,
  type Content,
  type Part,
} from '@google/genai';
import {
  getCandidateModelsForLane,
  isTransientProviderError,
  recordModelFailure,
  recordModelSuccess,
} from './circuitBreaker';
import { getFunctionDeclarationsForTools } from './tools/schemas';
import type {
  LLMDriver,
  LLMGenerateStepInput,
  LLMGenerateStepOutput,
  LLMToolCallRequest,
  OrionToolName,
} from './types';

function isGemini3Or4Model(modelName: string): boolean {
  return /\bgemini-[34]/i.test(modelName);
}

function mapThinkingLevel(level?: 'LOW' | 'MEDIUM' | 'HIGH'): ThinkingLevel {
  if (level === 'HIGH') return ThinkingLevel.HIGH;
  if (level === 'MEDIUM') return ThinkingLevel.MEDIUM;
  return ThinkingLevel.LOW;
}

function summarizeProviderError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  if (/503|UNAVAILABLE|high demand/i.test(raw)) return '503 high demand';
  if (/429|RESOURCE_EXHAUSTED|quota/i.test(raw)) return '429 quota';
  if (/404|NOT_FOUND/i.test(raw)) return '404 unavailable';
  if (/timeout|ETIMEDOUT/i.test(raw)) return 'timeout';
  return '502 upstream';
}

const ORION_MODEL_CATALOG_TTL_MS = 30 * 60 * 1_000;
let cachedOrionCatalog: { apiKey: string; expiresAt: number; ids: Set<string> } | null = null;

export function clearOrionModelCatalogCache(): void {
  cachedOrionCatalog = null;
}

async function resolveAvailableGeminiModelsForOrion(
  apiKey?: string
): Promise<Set<string> | null> {
  if (!apiKey || !apiKey.trim()) return null;
  if (
    cachedOrionCatalog &&
    cachedOrionCatalog.apiKey === apiKey &&
    cachedOrionCatalog.expiresAt > Date.now()
  ) {
    return cachedOrionCatalog.ids;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1_200);
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey.trim())}&pageSize=100`,
      { signal: controller.signal, headers: { Accept: 'application/json' } }
    );
    if (!res.ok) return null;
    const payload = (await res.json()) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
    } | null;
    const ids = new Set<string>();
    for (const m of payload?.models || []) {
      if (!m?.name) continue;
      if (
        Array.isArray(m.supportedGenerationMethods) &&
        !m.supportedGenerationMethods.includes('generateContent')
      ) {
        continue;
      }
      ids.add(m.name.replace(/^models\//, ''));
    }
    if (ids.size === 0) return null;
    cachedOrionCatalog = {
      apiKey,
      expiresAt: Date.now() + ORION_MODEL_CATALOG_TTL_MS,
      ids,
    };
    return ids;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export class GeminiNativeLLMDriver implements LLMDriver {
  private readonly apiKey: string;
  private readonly fallbackModels: string[];
  private readonly thinkingLevel: 'LOW' | 'MEDIUM' | 'HIGH';

  constructor(params: {
    apiKey: string;
    fallbackModels?: string[];
    thinkingLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
  }) {
    this.apiKey = params.apiKey;
    this.fallbackModels = params.fallbackModels || [];
    this.thinkingLevel = params.thinkingLevel || 'LOW';
  }

  public async generateStep(
    input: LLMGenerateStepInput
  ): Promise<LLMGenerateStepOutput> {
    const ai = new GoogleGenAI({
      apiKey: this.apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    const catalogIds = await resolveAvailableGeminiModelsForOrion(this.apiKey);
    const extendedFallbacks = Array.from(
      new Set([
        'gemini-3.6-flash',
        'gemini-3.5-flash',
        ...this.fallbackModels,
        'gemini-2.5-flash',
        'gemini-2.5-pro',
      ])
    );
    const rawCandidates = getCandidateModelsForLane({
      lane: input.lane,
      primaryModel: input.model,
      fallbackModels: extendedFallbacks,
    });
    const candidates =
      catalogIds && catalogIds.size > 0
        ? (() => {
            const matched = rawCandidates.filter((m) => catalogIds.has(m));
            return matched.length > 0 ? matched : rawCandidates;
          })()
        : rawCandidates;

    const contents: Content[] = [];
    for (const msg of input.conversationHistory.slice(-8)) {
      if (!msg.content?.trim()) continue;
      contents.push({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: msg.content }],
      });
    }

    contents.push({
      role: 'user',
      parts: [{ text: input.userPrompt }],
    });

    for (const step of input.previousSteps) {
      if (step.rawModelContent && typeof step.rawModelContent === 'object') {
        // Preserve thoughtSignature and exact model parts verbatim
        contents.push(step.rawModelContent as Content);
      } else {
        const fcParts: Part[] = step.toolCalls.map((tc) => ({
          functionCall: {
            id: tc.id,
            name: tc.name,
            args: tc.args,
          },
        }));
        contents.push({ role: 'model', parts: fcParts });
      }

      const frParts: Part[] = step.toolResponses.map((tr) => ({
        functionResponse: {
          name: tr.name,
          response: tr.response,
        },
      }));
      contents.push({ role: 'user', parts: frParts });
    }

    if (input.isSynthesisStep && input.executionReceipt) {
      contents.push({
        role: 'user',
        parts: [
          {
            text: `Sintetize a resposta final em português para o usuário com base EXCLUSIVAMENTE no ExecutionReceipt auditado:\n${JSON.stringify(
              {
                overallStatus: input.executionReceipt.overallStatus,
                metaSummary: input.executionReceipt.metaSummary,
                calendarSummary: input.executionReceipt.calendarSummary,
                proposalStaged: input.executionReceipt.proposalStaged
                  ? {
                      proposalId:
                        input.executionReceipt.proposalStaged.proposalId,
                      options:
                        input.executionReceipt.proposalStaged.options.map(
                          (o) => ({
                            optionIndex: o.optionIndex,
                            canonicalTitle: o.canonicalTitle,
                            summary: o.summary,
                          })
                        ),
                    }
                  : undefined,
                proposalCommitted: input.executionReceipt.proposalCommitted,
                truthDirectives: input.executionReceipt.truthDirectives,
              },
              null,
              2
            )}`,
          },
        ],
      });
    }

    const functionDeclarations = input.isSynthesisStep
      ? []
      : getFunctionDeclarationsForTools(input.allowedTools);

    let lastError: unknown;
    const failureNotes: string[] = [];

    for (let idx = 0; idx < candidates.length; idx++) {
      const modelName = candidates[idx];
      try {
        const config: Record<string, unknown> = {
          systemInstruction: input.systemInstruction,
        };

        if (functionDeclarations.length > 0) {
          config.tools = [{ functionDeclarations }];
        }

        // Only attach thinkingConfig on Gemini 3/4 models, and NEVER send temperature/topP/topK/thinkingBudget to Gemini 4
        if (isGemini3Or4Model(modelName)) {
          config.thinkingConfig = {
            thinkingLevel: mapThinkingLevel(this.thinkingLevel),
          };
        }

        const response = await ai.models.generateContent({
          model: modelName,
          contents,
          config,
        });

        recordModelSuccess(modelName);

        const candidateContent = response.candidates?.[0]?.content;
        const toolCalls: LLMToolCallRequest[] = [];

        if (!input.isSynthesisStep) {
          const rawFunctionCalls = response.functionCalls || [];
          for (const fc of rawFunctionCalls) {
            if (!fc.name) continue;
            toolCalls.push({
              id: fc.id,
              name: fc.name as OrionToolName,
              args: (fc.args as Record<string, unknown>) || {},
            });
          }

          if (toolCalls.length === 0 && candidateContent?.parts) {
            for (const part of candidateContent.parts) {
              if (part.functionCall?.name) {
                toolCalls.push({
                  id: part.functionCall.id,
                  name: part.functionCall.name as OrionToolName,
                  args:
                    (part.functionCall.args as Record<string, unknown>) || {},
                  thoughtSignature: (part as { thoughtSignature?: string })
                    .thoughtSignature,
                });
              }
            }
          }
        }

        return {
          modelUsed: modelName,
          fallbackTriggered: idx > 0 || failureNotes.length > 0,
          ...(failureNotes.length > 0
            ? { fallbackReason: failureNotes.join('; ') }
            : {}),
          text: response.text || '',
          toolCalls,
          rawModelContent: candidateContent,
        };
      } catch (err) {
        lastError = err;
        failureNotes.push(`${modelName} -> ${summarizeProviderError(err)}`);
        const rawErr = err instanceof Error ? err.message : String(err || '');
        if (
          isTransientProviderError(err) ||
          /404|NOT_FOUND|no longer available/i.test(rawErr)
        ) {
          recordModelFailure(modelName, err);
          continue;
        }
        throw err;
      }
    }

    throw lastError || new Error('All candidate Gemini models failed.');
  }
}

export type ScriptedStepHandler = (
  input: LLMGenerateStepInput,
  stepNumber: number
) => Promise<Partial<LLMGenerateStepOutput>> | Partial<LLMGenerateStepOutput>;

/**
 * Deterministic ScriptedLLMDriver for Tier 2 E2E regression tests (R1–R8)
 * and offline contract verification without hitting the network.
 */
export class ScriptedLLMDriver implements LLMDriver {
  private readonly steps: ScriptedStepHandler[];
  private callIndex = 0;

  constructor(steps: ScriptedStepHandler[]) {
    this.steps = steps;
  }

  public async generateStep(
    input: LLMGenerateStepInput
  ): Promise<LLMGenerateStepOutput> {
    const handler =
      this.steps[Math.min(this.callIndex, this.steps.length - 1)];
    this.callIndex += 1;

    if (!handler) {
      return {
        modelUsed: input.model,
        text: '',
        toolCalls: [],
      };
    }

    const res = await handler(input, this.callIndex);
    return {
      modelUsed: res.modelUsed || input.model,
      fallbackTriggered: Boolean(res.fallbackTriggered),
      text: res.text || '',
      toolCalls: res.toolCalls || [],
      rawModelContent: res.rawModelContent,
    };
  }
}
