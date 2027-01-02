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
import {
  OrionBudgetTracker,
  resolveModelTierForThinking,
  type ModelTier,
} from './budgetTracker';
import { getFunctionDeclarationsForTools } from './tools/schemas';
import {
  UNTRUSTED_DATA_GUARD_MARKER,
  UNTRUSTED_DATA_SYSTEM_GUARD,
  serializeUntrustedData,
  wrapUntrustedData,
} from './untrustedData';
import type {
  LLMDriver,
  LLMGenerateStepInput,
  LLMGenerateStepOutput,
  LLMToolCallRequest,
  OrionToolName,
} from './types';

export const DEFAULT_MODEL_CALL_TIMEOUT_MS = 14_000;
export const DEFAULT_MODEL_STEP_TIMEOUT_MS = 25_000;

function createModelCallTimeoutError(timeoutMs: number): Error {
  const err = new Error(`Gemini call timeout after ${timeoutMs}ms`);
  err.name = 'TimeoutError';
  return err;
}

function withCallTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  onTimeout: () => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      onTimeout();
      reject(createModelCallTimeoutError(timeoutMs));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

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

export class GeminiNativeLLMDriver implements LLMDriver {
  private readonly apiKey: string;
  private readonly fallbackModels: string[];
  private readonly thinkingLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  private readonly budgetTracker?: OrionBudgetTracker;
  private readonly tier?: ModelTier;
  private readonly perCallTimeoutMs: number;
  private readonly clientFactory?: (apiKey: string) => Pick<GoogleGenAI, 'models'>;

  constructor(params: {
    apiKey: string;
    fallbackModels?: string[];
    thinkingLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
    budgetTracker?: OrionBudgetTracker;
    /** Effective routed tier (includes budget downgrades/fallback) for accurate cost telemetry. */
    tier?: ModelTier;
    /** Maximum duration of each individual provider call in ms (defaults to 14s). */
    perCallTimeoutMs?: number;
    /** Test seam: injects the Gemini client instead of constructing a live SDK instance. */
    clientFactory?: (apiKey: string) => Pick<GoogleGenAI, 'models'>;
  }) {
    this.apiKey = params.apiKey;
    this.fallbackModels = params.fallbackModels || [];
    this.thinkingLevel = params.thinkingLevel || 'LOW';
    this.budgetTracker = params.budgetTracker;
    this.tier = params.tier;
    const rawPerCall = Number(params.perCallTimeoutMs);
    this.perCallTimeoutMs =
      Number.isFinite(rawPerCall) && rawPerCall > 0
        ? Math.max(1, Math.floor(rawPerCall))
        : DEFAULT_MODEL_CALL_TIMEOUT_MS;
    this.clientFactory = params.clientFactory;
  }

  public async generateStep(
    input: LLMGenerateStepInput
  ): Promise<LLMGenerateStepOutput> {
    const ai = this.clientFactory
      ? this.clientFactory(this.apiKey)
      : new GoogleGenAI({
          apiKey: this.apiKey,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            },
          },
        });

    // input.timeoutMs is the remaining agent-loop deadline for this step; each provider
    // call is additionally capped by perCallTimeoutMs so a hung candidate still leaves
    // budget for the fallback candidate.
    const rawTimeoutMs = Number(input.timeoutMs);
    const stepBudgetMs =
      Number.isFinite(rawTimeoutMs) && rawTimeoutMs > 0
        ? Math.max(1, Math.floor(rawTimeoutMs))
        : DEFAULT_MODEL_STEP_TIMEOUT_MS;
    const callDeadlineMs = Date.now() + stepBudgetMs;
    const candidates = getCandidateModelsForLane({
      lane: input.lane,
      primaryModel: input.model,
      fallbackModels: this.fallbackModels,
    });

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

      // External tool outputs (Tavily, GitHub, web search, etc.) are untrusted:
      // wrap the serialized response in explicit delimiters before sending it to the model.
      const frParts: Part[] = step.toolResponses.map((tr) => ({
        functionResponse: {
          ...(tr.id ? { id: tr.id } : {}),
          name: tr.name,
          response: {
            untrusted_tool_output: wrapUntrustedData(
              `tool_output:${tr.name}`,
              serializeUntrustedData(tr.response),
            ),
          },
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
        const hasToolResponses = input.previousSteps.some(
          (step) => step.toolResponses.length > 0,
        );
        const systemInstructionWithGuard =
          hasToolResponses &&
          !(input.systemInstruction || '').includes(UNTRUSTED_DATA_GUARD_MARKER)
            ? `${input.systemInstruction || ''}\n\n${UNTRUSTED_DATA_SYSTEM_GUARD}`
            : input.systemInstruction;
        const config: Record<string, unknown> = {
          systemInstruction: systemInstructionWithGuard,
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

        // Per-call timeout: never let a hung provider call block the agent loop past its
        // deadline. The remaining call budget shrinks across candidate fallbacks.
        const remainingBudgetMs = callDeadlineMs - Date.now();
        if (input.abortSignal?.aborted || remainingBudgetMs <= 0) {
          throw createModelCallTimeoutError(this.perCallTimeoutMs);
        }
        const attemptTimeoutMs = Math.min(remainingBudgetMs, this.perCallTimeoutMs);
        const callController = new AbortController();
        const abortFromExternal = () => callController.abort();
        input.abortSignal?.addEventListener('abort', abortFromExternal, { once: true });
        let response;
        try {
          response = await withCallTimeout(
            ai.models.generateContent({
              model: modelName,
              contents,
              config: {
                ...config,
                abortSignal: callController.signal,
              },
            }),
            attemptTimeoutMs,
            () => callController.abort(),
          );
        } finally {
          input.abortSignal?.removeEventListener('abort', abortFromExternal);
        }

        recordModelSuccess(modelName);

        const usage = (
          response as {
            usageMetadata?: {
              promptTokenCount?: number;
              candidatesTokenCount?: number;
              cachedContentTokenCount?: number;
            };
          }
        ).usageMetadata;
        if (this.budgetTracker && usage) {
          this.budgetTracker.recordUsage({
            model: modelName,
            tier: this.tier ?? resolveModelTierForThinking(this.thinkingLevel, input.lane),
            promptTokens: usage.promptTokenCount ?? 0,
            outputTokens: usage.candidatesTokenCount ?? 0,
            cachedTokens: usage.cachedContentTokenCount ?? 0,
          });
        }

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
