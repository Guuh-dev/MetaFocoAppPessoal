import {
  getCandidateModelsForLane,
  OrionCapacityError,
} from './circuitBreaker';
import type { OrionBudgetTracker } from './budgetTracker';
import { buildOrionSystemInstruction } from './contextBuilder';
import { ExecutionLedger } from './executionLedger';
import { GeminiNativeLLMDriver } from './modelClient';
import { getActiveProposal } from './planStore';
import { buildRenderReceipt, enforceReceiptTruthOnReply } from './receipts';
import type { GitHubRepoRaw } from './researchAgent';
import { routeOrionRequest } from './router';
import { buildTemporalAnchor } from './timeEngine';
import {
  executeCreateCalendarEvents,
  executeDeleteCalendarEvents,
  executeListCalendarEvents,
  type CalendarServiceAdapter,
} from './tools/calendarTools';
import {
  executeCompleteMetaItems,
  executeCreateMetaItems,
  executeDeleteMetaItems,
  executeListMetaItems,
  executeUpdateMetaItems,
} from './tools/metaTools';
import {
  executeCommitStagedPlan,
  executeStagePlanOptions,
} from './tools/planningTools';
import {
  executeFetchGithubPortfolio,
  executeSearchWebTavily,
  type ResearchToolsContext,
} from './tools/researchTools';
import { executeSaveUserMemory } from './tools/memoryTools';
import type {
  ActiveProposal,
  ExecutionReceipt,
  LLMDriver,
  LLMToolCallRequest,
  OrionAppOperation,
  OrionAppSummarySnapshot,
  OrionCalendarEventSnapshot,
  OrionCalendarMutation,
  OrionFreeWindowSnapshot,
  OrionMemorySnapshot,
  OrionMetaItemSnapshot,
  OrionRecentFocusSessionSnapshot,
  OrionSundayReviewSnapshot,
  OrionToolName,
  OrionUserProfileContext,
  RenderReceipt,
} from './types';

export const ORION_MAX_TOOL_STEPS = 4;
export const ORION_GLOBAL_TIMEOUT_MS = 25_000;

function isTimeoutFailure(err: unknown): boolean {
  return (
    err instanceof Error && (err.name === 'TimeoutError' || /timeout/i.test(err.message))
  );
}

/**
 * Runs one model call with a hard per-call deadline, aborting its AbortSignal on timeout
 * so a hung provider request can never stall the agent loop past its global deadline.
 */
function runModelStepWithDeadline<T>(
  run: (abortSignal: AbortSignal, timeoutMs: number) => Promise<T>,
  timeoutMs: number,
): Promise<T> {
  const controller = new AbortController();
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      controller.abort();
      const err = new Error(`Orion model call timeout after ${timeoutMs}ms`);
      err.name = 'TimeoutError';
      reject(err);
    }, timeoutMs);
    Promise.resolve()
      .then(() => run(controller.signal, timeoutMs))
      .then(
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

const READ_ONLY_TOOLS = new Set<OrionToolName>([
  'list_meta_items',
  'list_calendar_events',
  'fetch_github_portfolio',
  'search_web_tavily',
]);

export interface OrionAgentLoopInput {
  requestId?: string;
  conversationId?: string | null;
  userPrompt: string;
  conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }>;
  referenceNow?: string | Date | number | null;
  timezone?: string | null;
  metaItems?: OrionMetaItemSnapshot[];
  calendarEvents?: OrionCalendarEventSnapshot[];
  activeProposal?: ActiveProposal | null;
  userProfile?: OrionUserProfileContext;
  memories?: OrionMemorySnapshot[];
  freeWindows?: OrionFreeWindowSnapshot[];
  appSummary?: OrionAppSummarySnapshot;
  recentFocusSessions?: OrionRecentFocusSessionSnapshot[];
  latestSundayReview?: OrionSundayReviewSnapshot | null;
  calendarAdapter?: CalendarServiceAdapter;
  githubUsername?: string;
  seedRepos?: GitHubRepoRaw[];
  driver?: LLMDriver;
  apiKey?: string;
  budgetTracker?: OrionBudgetTracker;
  /** Optional global deadline override in ms (defaults to ORION_GLOBAL_TIMEOUT_MS). */
  globalTimeoutMs?: number;
}

export interface OrionAgentLoopOutput {
  reply: string;
  executionAudit: ExecutionReceipt;
  renderReceipt: RenderReceipt;
  appOperations: OrionAppOperation[];
  calendarMutations: OrionCalendarMutation[];
  savedMemories: OrionMemorySnapshot[];
  activeProposal?: ActiveProposal;
  workingMetaItems: OrionMetaItemSnapshot[];
  workingCalendarEvents: OrionCalendarEventSnapshot[];
}

export async function runOrionAgentLoop(
  input: OrionAgentLoopInput
): Promise<OrionAgentLoopOutput> {
  const requestId = input.requestId || `orion-${Date.now()}`;
  const anchor = buildTemporalAnchor(input.referenceNow, input.timezone);

  const initialProposal = getActiveProposal(
    input.conversationId,
    input.activeProposal
  );

  const route = routeOrionRequest({
    userPrompt: input.userPrompt,
    activeProposal: initialProposal,
    // R4-SEC-02: use the exact (unrounded) ratio so 64.999% is not rounded up to 65%.
    budgetUtilizationRatio: input.budgetTracker?.getSnapshot().utilizationRatioExact,
  });

  // R8 Guard: Validate upfront that at least one valid model is available for this lane
  // (throws OrionCapacityError if plan_schedule / research_recommend models are all in 503 cooldown,
  // refusing to downgrade to flash-lite).
  const availableModels = getCandidateModelsForLane({
    lane: route.lane,
    primaryModel: route.primaryModel,
    fallbackModels: route.fallbackModels,
  });

  const activeModel = availableModels[0];

  const ledger = new ExecutionLedger({
    requestId,
    lane: route.lane,
    modelUsed: activeModel,
    mutationRequestedByUser: route.mutationRequestedByUser,
  });
  if (activeModel !== route.primaryModel) {
    ledger.fallbackTriggered = true;
  }

  const workingItems: OrionMetaItemSnapshot[] = (input.metaItems || []).map(
    (item) => ({
      ...item,
      subtasks: item.subtasks ? [...item.subtasks] : undefined,
    })
  );

  const workingEvents: OrionCalendarEventSnapshot[] = (
    input.calendarEvents || []
  ).map((ev) => ({ ...ev }));

  const existingMemories: OrionMemorySnapshot[] = (input.memories || []).map(
    (m) => ({ ...m })
  );
  const savedMemories: OrionMemorySnapshot[] = [];

  const researchCtx: ResearchToolsContext = {
    ledger,
    githubUsername: input.githubUsername,
    seedRepos: input.seedRepos,
  };

  const driver: LLMDriver =
    input.driver ||
    new GeminiNativeLLMDriver({
      apiKey: input.apiKey || process.env.GEMINI_API_KEY || '',
      fallbackModels: route.fallbackModels,
      thinkingLevel: route.thinkingLevel,
      budgetTracker: input.budgetTracker,
      tier: route.tier,
    });

  const previousSteps: Array<{
    toolCalls: LLMToolCallRequest[];
    toolResponses: Array<{
      id?: string;
      name: OrionToolName;
      response: Record<string, unknown>;
    }>;
    rawModelContent?: unknown;
  }> = [];

  let finalTextFromLoop = '';
  let preSynthesizedThought = '';
  const globalTimeoutMs =
    typeof input.globalTimeoutMs === 'number' &&
    Number.isFinite(input.globalTimeoutMs) &&
    input.globalTimeoutMs > 0
      ? Math.max(1, Math.floor(input.globalTimeoutMs))
      : ORION_GLOBAL_TIMEOUT_MS;
  const deadlineMs = Date.now() + globalTimeoutMs;

  for (let step = 1; step <= ORION_MAX_TOOL_STEPS; step++) {
    const remainingBeforeStepMs = deadlineMs - Date.now();
    if (remainingBeforeStepMs <= 0) {
      ledger.addWarning(
        'Tempo limite do loop de ferramentas atingido; sintetizando com as ações já concluídas.'
      );
      break;
    }

    const currentProposal = getActiveProposal(
      input.conversationId,
      initialProposal
    );

    const systemInstruction = buildOrionSystemInstruction({
      lane: route.lane,
      anchor,
      metaItems: workingItems,
      calendarEvents: workingEvents,
      activeProposal: currentProposal,
      userProfile: input.userProfile,
      memories: [...savedMemories, ...existingMemories],
      freeWindows: input.freeWindows,
      appSummary: input.appSummary,
      recentFocusSessions: input.recentFocusSessions,
      latestSundayReview: input.latestSundayReview,
      stepBudget: {
        currentStep: step,
        maxSteps: ORION_MAX_TOOL_STEPS,
      },
    });

    let stepOutput;
    try {
      stepOutput = await runModelStepWithDeadline(
        (abortSignal, timeoutMs) =>
          driver.generateStep({
            lane: route.lane,
            model: activeModel,
            systemInstruction,
            userPrompt: input.userPrompt,
            conversationHistory: input.conversationHistory || [],
            allowedTools: route.allowedTools,
            previousSteps,
            timeoutMs,
            abortSignal,
          }),
        Math.max(1, deadlineMs - Date.now()),
      );
    } catch (err) {
      if (isTimeoutFailure(err)) {
        ledger.addWarning(
          'Tempo limite do loop de ferramentas atingido; sintetizando com as ações já concluídas.'
        );
        break;
      }
      throw err;
    }

    ledger.modelUsed = stepOutput.modelUsed;
    if (stepOutput.fallbackTriggered) {
      ledger.fallbackTriggered = true;
    }
    if (stepOutput.fallbackReason) {
      ledger.fallbackReason = stepOutput.fallbackReason;
    }

    let effectiveToolCalls = stepOutput.toolCalls || [];

    // If Step 1 returned 0 native functionCall parts, check:
    // 1) Did the model return a structured JSON payload (e.g., mocked fetch in tests)?
    // 2) Or if running with live GeminiNativeLLMDriver (!input.driver), did the user issue an
    //    explicit deterministic reminder/mission creation, plan confirmation, or bulk delete?
    if (step === 1 && effectiveToolCalls.length === 0) {
      const legacyParsed = tryParseLegacyJsonStepText(stepOutput.text || '');
      if (legacyParsed) {
        effectiveToolCalls = legacyParsed.toolCalls;
        if (legacyParsed.replyText) {
          finalTextFromLoop = legacyParsed.replyText;
        }
        if (legacyParsed.thoughtText) {
          preSynthesizedThought = legacyParsed.thoughtText;
        }
      } else if (!input.driver) {
        const synthesized = trySynthesizeDeterministicCrudToolCalls({
          userPrompt: input.userPrompt,
          anchor,
          activeProposal: currentProposal,
          isConfirmationTurn: route.isConfirmationTurn,
          allowedTools: route.allowedTools,
        });
        if (synthesized.length > 0) {
          effectiveToolCalls = synthesized;
        }
      }
    }

    if (effectiveToolCalls.length === 0) {
      finalTextFromLoop = stepOutput.text || '';
      break;
    }

    const toolResponses: Array<{
      id?: string;
      name: OrionToolName;
      response: Record<string, unknown>;
    }> = [];

    const executeSingleToolCall = async (tc: LLMToolCallRequest) => {
      if (!route.allowedTools.includes(tc.name)) {
        const deniedMsg = `Tool "${tc.name}" is not allowed in lane "${route.lane}".`;
        ledger.addWarning(deniedMsg);
        return {
          ...(tc.id ? { id: tc.id } : {}),
          name: tc.name,
          response: { ok: false, error: deniedMsg },
        };
      }

      const response = await dispatchOrionToolCall(tc, {
        conversationId: input.conversationId,
        userPrompt: input.userPrompt,
        workingItems,
        workingEvents,
        existingMemories,
        savedMemories,
        anchor,
        ledger,
        calendarAdapter: input.calendarAdapter,
        initialActiveProposal: initialProposal,
        researchCtx,
      });

      return {
        ...(tc.id ? { id: tc.id } : {}),
        name: tc.name,
        response,
      };
    };

    // Execute contiguous read-only tool batches concurrently for lower latency,
    // while keeping every mutating tool strictly sequential in declared order.
    let idx = 0;
    while (idx < effectiveToolCalls.length) {
      if (READ_ONLY_TOOLS.has(effectiveToolCalls[idx].name)) {
        const readBatch: LLMToolCallRequest[] = [];
        while (
          idx < effectiveToolCalls.length &&
          READ_ONLY_TOOLS.has(effectiveToolCalls[idx].name)
        ) {
          readBatch.push(effectiveToolCalls[idx]);
          idx += 1;
        }
        if (readBatch.length > 1) {
          const batchResponses = await Promise.all(
            readBatch.map((tc) => executeSingleToolCall(tc))
          );
          toolResponses.push(...batchResponses);
        } else {
          toolResponses.push(await executeSingleToolCall(readBatch[0]));
        }
      } else {
        toolResponses.push(await executeSingleToolCall(effectiveToolCalls[idx]));
        idx += 1;
      }
    }

    previousSteps.push({
      toolCalls: effectiveToolCalls,
      toolResponses,
      rawModelContent: stepOutput.rawModelContent,
    });

    // If tool calls came from a single-shot legacy JSON payload or deterministic synthesis,
    // we already have all mutations recorded on the ledger and can exit the tool loop cleanly.
    if (!stepOutput.toolCalls || stepOutput.toolCalls.length === 0) {
      break;
    }

    if (stepOutput.text && step === ORION_MAX_TOOL_STEPS) {
      finalTextFromLoop = stepOutput.text;
    }
  }

  const receipt = ledger.buildReceipt();
  const renderReceipt = buildRenderReceipt(receipt);

  // If tools were called and no final post-execution synthesis text was generated yet,
  // run the dedicated Post-Execution Synthesis step conditioned on ExecutionReceipt!
  if (previousSteps.length > 0 && !finalTextFromLoop.trim()) {
    if (!input.driver && receipt.metaSummary.createdCount > 0 && receipt.calendarSummary.createdCount === 0 && !receipt.proposalStaged) {
      // Fast deterministic synthesis for direct mission/reminder creation when live model skipped synthesis
      const createdOps = ledger.getAppOperations().filter((op) => op.action === 'create_task');
      if (createdOps.length === 1) {
        const item = createdOps[0];
        const humanDate = item.date
          ? item.date.split('-').reverse().join('/')
          : anchor.humanDatePtBr;
        const timePart = item.scheduledTime ? ` às **${item.scheduledTime}**` : '';
        finalTextFromLoop = `Pronto! Criei o lembrete **${item.title}** no app META para **${humanDate}**${timePart}.`;
      } else if (createdOps.length > 1) {
        finalTextFromLoop = `Pronto! Criei **${createdOps.length} missões** no app META: ${createdOps.map((c) => `**${c.title}** (${c.scheduledTime || c.date})`).join(', ')}.`;
      }
    }

    if (!finalTextFromLoop.trim()) {
      const synthesisRemainingMs = deadlineMs - Date.now();
      if (synthesisRemainingMs > 0) {
        try {
          const currentProposal = getActiveProposal(
            input.conversationId,
            initialProposal
          );
          const synthesisSystemInstruction = buildOrionSystemInstruction({
            lane: route.lane,
            anchor,
            metaItems: workingItems,
            calendarEvents: workingEvents,
            activeProposal: currentProposal,
            userProfile: input.userProfile,
            memories: [...savedMemories, ...existingMemories],
            freeWindows: input.freeWindows,
            appSummary: input.appSummary,
            recentFocusSessions: input.recentFocusSessions,
            latestSundayReview: input.latestSundayReview,
            isSynthesisStep: true,
            executionReceipt: receipt,
          });

          const synthesisOutput = await runModelStepWithDeadline(
            (abortSignal, timeoutMs) =>
              driver.generateStep({
                lane: route.lane,
                model: ledger.modelUsed,
                systemInstruction: synthesisSystemInstruction,
                userPrompt: input.userPrompt,
                conversationHistory: input.conversationHistory || [],
                allowedTools: [],
                previousSteps,
                isSynthesisStep: true,
                executionReceipt: receipt,
                timeoutMs,
                abortSignal,
              }),
            Math.max(1, synthesisRemainingMs),
          );

          finalTextFromLoop = synthesisOutput.text || '';
        } catch {
          // Fallback to renderReceipt summary below
        }
      }
    }
  }

  const verifiedReply = enforceReceiptTruthOnReply(
    finalTextFromLoop,
    receipt,
    renderReceipt
  );

  const updatedProposal =
    receipt.proposalStaged ||
    getActiveProposal(input.conversationId, initialProposal);

  return {
    reply: verifiedReply,
    executionAudit: receipt,
    renderReceipt,
    appOperations: ledger.getAppOperations(),
    calendarMutations: ledger.getCalendarMutations(),
    savedMemories,
    activeProposal: updatedProposal,
    workingMetaItems: workingItems,
    workingCalendarEvents: workingEvents,
    ...(preSynthesizedThought ? { thoughtSummary: preSynthesizedThought } : {}),
  } as OrionAgentLoopOutput;
}

function tryParseLegacyJsonStepText(rawText: string): {
  toolCalls: LLMToolCallRequest[];
  replyText?: string;
  thoughtText?: string;
} | null {
  const trimmed = (rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) {
    return null;
  }
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      (!('operacoesApp' in parsed) &&
        !('acao' in parsed) &&
        !('proposedBlocks' in parsed) &&
        !('resposta' in parsed))
    ) {
      return null;
    }

    const toolCalls: LLMToolCallRequest[] = [];
    const rawOps = Array.isArray(parsed.operacoesApp)
      ? (parsed.operacoesApp as Array<Record<string, unknown>>)
      : [];

    for (const op of rawOps) {
      const tipo = String(op.tipo || '');
      if (tipo === 'adicionar_missoes' && Array.isArray(op.missoes)) {
        const items = (op.missoes as Array<Record<string, unknown>>).map((m) => ({
          kind: 'mission',
          title: String(m.titulo || m.title || 'Missão'),
          category: typeof m.atributo === 'string' ? m.atributo : 'Foco',
          priority: m.prioridade === false ? 'medium' : 'high',
          date: typeof m.data === 'string' ? m.data : undefined,
          scheduledTime: typeof m.horario === 'string' ? m.horario : undefined,
          durationMinutes:
            typeof m.duracaoMin === 'number' ? m.duracaoMin : 50,
          notes: typeof m.notas === 'string' ? m.notas : undefined,
        }));
        if (items.length > 0) {
          toolCalls.push({
            id: `legacy-create-meta-${toolCalls.length + 1}`,
            name: 'create_meta_items',
            args: { items, coalesceMacroBlocks: false },
          });
        }
      } else if (
        (tipo === 'excluir_missoes' || tipo === 'limpar_missoes') &&
        Array.isArray(op.ids)
      ) {
        toolCalls.push({
          id: `legacy-del-meta-${toolCalls.length + 1}`,
          name: 'delete_meta_items',
          args: {
            scopes: ['all'],
            targetIds: op.ids as string[],
            includeCompleted: true,
          },
        });
      } else if (tipo === 'concluir_missoes' && Array.isArray(op.ids)) {
        toolCalls.push({
          id: `legacy-complete-meta-${toolCalls.length + 1}`,
          name: 'complete_meta_items',
          args: {
            scopes: ['all'],
            targetIds: op.ids as string[],
          },
        });
      }
    }

    const rawAcao =
      parsed.acao && typeof parsed.acao === 'object'
        ? (parsed.acao as Record<string, unknown>)
        : null;
    if (rawAcao && rawAcao.tipo === 'gerenciar_google_calendar') {
      const creates = Array.isArray(rawAcao.eventosGoogleParaCriar)
        ? (rawAcao.eventosGoogleParaCriar as Array<Record<string, unknown>>)
        : [];
      if (creates.length > 0) {
        toolCalls.push({
          id: `legacy-create-cal-${toolCalls.length + 1}`,
          name: 'create_calendar_events',
          args: {
            events: creates.map((c) => ({
              title: String(c.titulo || 'Evento'),
              date: typeof c.data === 'string' ? c.data : undefined,
              startTime:
                typeof c.horario === 'string'
                  ? c.horario
                  : typeof c.horarioInicio === 'string'
                    ? c.horarioInicio
                    : '09:00',
              durationMinutes:
                typeof c.duracaoMin === 'number' ? c.duracaoMin : 50,
              description:
                typeof c.descricao === 'string' ? c.descricao : undefined,
            })),
          },
        });
      }
      const deletes = Array.isArray(rawAcao.eventosGoogleParaExcluir)
        ? (rawAcao.eventosGoogleParaExcluir as Array<Record<string, unknown>>)
        : [];
      if (deletes.length > 0) {
        toolCalls.push({
          id: `legacy-del-cal-${toolCalls.length + 1}`,
          name: 'delete_calendar_events',
          args: {
            scopes: ['all'],
            targetIds: deletes
              .map((d) => String(d.googleEventId || ''))
              .filter(Boolean),
          },
        });
      }
    }

    return {
      toolCalls,
      replyText:
        typeof parsed.resposta === 'string' ? parsed.resposta : undefined,
      thoughtText:
        typeof parsed.pensamentoCurto === 'string'
          ? parsed.pensamentoCurto
          : undefined,
    };
  } catch {
    return null;
  }
}

export function parseExplicitSingleReminderOrMissionPrompt(params: {
  userPrompt: string;
  anchor: ReturnType<typeof buildTemporalAnchor>;
}): {
  title: string;
  scheduledTime: string;
  date?: string;
  durationMinutes: number;
  category: string;
  mirrorToCalendar: boolean;
} | null {
  const raw = (params.userPrompt || '').trim();
  if (!raw) return null;

  // Do not match open-ended advisory / multi-option research prompts
  if (
    /\b(me\s+suger\w*|me\s+recomenda\w*|ideias?\s+de\s+projetos?|op[cç][oõ]es\s+de\s+projetos?|analisa\s+meu\s+github|exclu[ií]\w*|apag\w*|limp\w*|remov\w*|delet\w*)\b/i.test(
      raw
    )
  ) {
    return null;
  }

  const hasCreationIntent =
    /\b(cria|crie|criar|adiciona|adicione|adicionar|agenda|agende|agendar|lembrete|me\s+lembra|lembrar)\b/i.test(
      raw
    );
  if (!hasCreationIntent) return null;

  const timeMatch = raw.match(
    /\b(?:[aà]s?|para\s+(?:as?\s+)?|pra\s+(?:as?\s+)?)\s*([01]?\d|2[0-3])(?::([0-5]\d)|h([0-5]\d)?)\b/i
  );
  if (!timeMatch) return null;

  const hh = String(Number(timeMatch[1])).padStart(2, '0');
  const mm = timeMatch[2] || timeMatch[3] || '00';
  const scheduledTime = `${hh}:${mm}`;

  const isReminder = /\b(lembrete|me\s+lembra|lembrar)\b/i.test(raw);
  const durMatch = raw.match(/\b(\d{1,3})\s*(?:min(?:utos?)?)\b/i);
  const durationMinutes = durMatch
    ? Math.max(10, Math.min(240, Number(durMatch[1])))
    : isReminder
      ? 30
      : 50;

  let extractedTitle = raw
    // Strip leading creation verb + noun
    .replace(
      /^.*?\b(?:cria|crie|criar|adiciona|adicione|adicionar|agenda|agende|agendar|me\s+lembra|lembrar)\s+(?:pra\s+mim\s+|para\s+mim\s+)?(?:um\s+|uma\s+)?(?:novo\s+|nova\s+)?(?:lembrete|miss[aã]o|tarefa|bloco(?:\s+de\s+foco)?|objetivo)?\s*(?:de|para|pra|sobre|:)?\s*/i,
      ''
    )
    // Strip time clause and everything after it
    .replace(
      /\s+(?:hoje\s+|amanh[aã]\s+)?(?:[aà]s?|para\s+(?:as?\s+)?|pra\s+(?:as?\s+)?)\s*(?:[01]?\d|2[0-3])(?::[0-5]\d|h(?:[0-5]\d)?)\b.*$/i,
      ''
    )
    .replace(/\s+no\s+(?:app\s+)?meta\b.*$/i, '')
    .replace(/\s+no\s+google\s*calendar\b.*$/i, '')
    .replace(/^[:"'“”‘’\s-]+|[:"'“”‘’.\s-]+$/g, '')
    .trim();

  if (!extractedTitle || extractedTitle.length < 2) {
    extractedTitle = isReminder ? 'Lembrete programado' : 'Sessão de Foco';
  } else {
    extractedTitle =
      extractedTitle.charAt(0).toUpperCase() + extractedTitle.slice(1);
  }

  let explicitDate: string | undefined;
  const isoMatch = raw.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch) {
    explicitDate = isoMatch[1];
  } else if (/\bamanh[aã]\b/i.test(raw)) {
    explicitDate = params.anchor.tomorrowDate;
  }

  const category =
    /\b(pr|prs|pull\s*request|git|github|commit|deploy|c[oó]digo|repo|dev|api|bug|arquitetura|teste|testes)\b/i.test(
      extractedTitle
    )
      ? 'Projetos'
      : /\b(agua|hidrat\w*|treino|sono|dormir|pausa|saude|skincare|pele)\b/i.test(
            extractedTitle
          )
        ? 'Saúde'
        : /\b(estud\w*|aula|leitura|curso)\b/i.test(extractedTitle)
          ? 'Estudo'
          : 'Foco';

  const mirrorToCalendar =
    /\b(google\s*calendar|calend[aá]rio|na\s+agenda)\b/i.test(raw);

  return {
    title: extractedTitle,
    scheduledTime,
    date: explicitDate,
    durationMinutes,
    category,
    mirrorToCalendar,
  };
}

function trySynthesizeDeterministicCrudToolCalls(params: {
  userPrompt: string;
  anchor: ReturnType<typeof buildTemporalAnchor>;
  activeProposal?: ActiveProposal;
  isConfirmationTurn: boolean;
  allowedTools: OrionToolName[];
}): LLMToolCallRequest[] {
  const toolCalls: LLMToolCallRequest[] = [];

  // 1. Confirmation turn with active proposal
  if (
    params.isConfirmationTurn &&
    params.activeProposal &&
    params.activeProposal.options.length > 0 &&
    params.allowedTools.includes('commit_staged_plan')
  ) {
    const mirrorToCalendar =
      /\b(google\s*calendar|calend[aá]rio|agenda)\b/i.test(params.userPrompt);
    const mirrorFocusBlocksOnly =
      /\bs[oó]\s+os?\s+(?:blocos?\s+)?de\s+foco\b/i.test(params.userPrompt);
    toolCalls.push({
      id: 'synth-commit-plan-1',
      name: 'commit_staged_plan',
      args: {
        mirrorToCalendar,
        mirrorFocusBlocksOnly,
      },
    });
    return toolCalls;
  }

  // 2. Single reminder or mission with explicit time (e.g. "Cria um lembrete de revisar PRs às 01:15")
  const parsedReminder = parseExplicitSingleReminderOrMissionPrompt({
    userPrompt: params.userPrompt,
    anchor: params.anchor,
  });
  if (parsedReminder && params.allowedTools.includes('create_meta_items')) {
    toolCalls.push({
      id: 'synth-create-meta-1',
      name: 'create_meta_items',
      args: {
        items: [
          {
            kind: 'mission',
            title: parsedReminder.title,
            category: parsedReminder.category,
            priority: 'high',
            ...(parsedReminder.date ? { date: parsedReminder.date } : {}),
            scheduledTime: parsedReminder.scheduledTime,
            durationMinutes: parsedReminder.durationMinutes,
          },
        ],
        coalesceMacroBlocks: false,
      },
    });

    if (
      parsedReminder.mirrorToCalendar &&
      params.allowedTools.includes('create_calendar_events')
    ) {
      toolCalls.push({
        id: 'synth-create-cal-1',
        name: 'create_calendar_events',
        args: {
          events: [
            {
              title: parsedReminder.title,
              ...(parsedReminder.date ? { date: parsedReminder.date } : {}),
              startTime: parsedReminder.scheduledTime,
              durationMinutes: parsedReminder.durationMinutes,
            },
          ],
        },
      });
    }
    return toolCalls;
  }

  // 3. Explicit bulk delete command
  if (
    /\b(exclu[ií]\w*|apag\w*|limp\w*|remov\w*|delet\w*)\b/i.test(
      params.userPrompt
    )
  ) {
    const promptNorm = params.userPrompt
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    const mentionsCalendar =
      /\b(google\s*calendar|calendario|eventos?|compromissos?)\b/.test(
        promptNorm
      );
    const mentionsMeta =
      /\b(missoes|missao|tarefas?|rotina|meta|app|atrasad[oa]s?)\b/.test(
        promptNorm
      ) || !mentionsCalendar;
    const mentionsToday = /\bhoje\b/.test(promptNorm);
    const mentionsPastOrOverdue =
      /\b(atrasad[oa]s?|passad[oa]s?|anteriores|ontem)\b/.test(promptNorm);

    if (mentionsMeta && params.allowedTools.includes('delete_meta_items')) {
      const scopes: Array<'today' | 'overdue' | 'all'> = [];
      if (mentionsToday) scopes.push('today');
      if (mentionsPastOrOverdue) scopes.push('overdue');
      if (scopes.length === 0) scopes.push('today');
      toolCalls.push({
        id: 'synth-del-meta-1',
        name: 'delete_meta_items',
        args: {
          scopes,
          includeCompleted: true,
        },
      });
    }

    if (
      (mentionsCalendar || /\bos\s+dos?\s+dias?\s+passados?\b/.test(promptNorm)) &&
      params.allowedTools.includes('delete_calendar_events')
    ) {
      const calScopes: Array<'today' | 'past' | 'all'> = [];
      if (mentionsToday && !mentionsPastOrOverdue) {
        calScopes.push('today');
      } else if (mentionsPastOrOverdue && !mentionsToday) {
        calScopes.push('past');
      } else if (mentionsToday && mentionsPastOrOverdue) {
        calScopes.push('today');
      } else {
        calScopes.push('today');
      }
      toolCalls.push({
        id: 'synth-del-cal-1',
        name: 'delete_calendar_events',
        args: {
          scopes: calScopes,
        },
      });
    }
  }

  return toolCalls;
}

export function adaptOrionLoopOutputToChatResponse(params: {
  loopOutput: OrionAgentLoopOutput & { thoughtSummary?: string };
  preferredMode?: string;
  todayDate: string;
  currentTime?: string;
  googleConnected?: boolean;
  userPrompt: string;
  latencyMs: number;
}): Record<string, unknown> {
  const {
    loopOutput,
    preferredMode = 'geral',
    todayDate,
    currentTime = '12:00',
    googleConnected = false,
    userPrompt,
    latencyMs,
  } = params;

  const {
    reply,
    executionAudit,
    renderReceipt,
    appOperations,
    calendarMutations,
    activeProposal,
  } = loopOutput;

  const operacoesApp: Array<Record<string, unknown>> = [];

  const createdTasks = appOperations.filter(
    (op) =>
      (op.action === 'create_task' || op.action === 'create_goal') &&
      !op.isHabit &&
      op.entityType !== 'habit'
  );
  if (createdTasks.length > 0) {
    operacoesApp.push({
      tipo: 'adicionar_missoes',
      motivo:
        createdTasks.length === 1
          ? `Criar missão "${createdTasks[0].title || 'Missão'}" no app META`
          : `Criar ${createdTasks.length} missões no app META`,
      missoes: createdTasks.map((op) => {
        const duracaoMin =
          typeof op.durationMinutes === 'number' && op.durationMinutes > 0
            ? op.durationMinutes
            : 50;
        const xp = duracaoMin <= 20 ? 25 : duracaoMin <= 40 ? 45 : 70;
        const moedas = duracaoMin <= 20 ? 15 : duracaoMin <= 40 ? 25 : 40;
        return {
          titulo: op.title || 'Missão',
          atributo: op.category || 'Foco',
          data: op.date || todayDate,
          horario: op.scheduledTime || currentTime || '09:00',
          duracaoMin,
          xp,
          moedas,
          prioridade: op.priority !== 'low',
          ...(op.notes ? { notas: op.notes } : {}),
          lembrete: true,
          notificationEnabled: true,
          notificationSymbol: '🔔',
          notificationLeadMinutes: 10,
        };
      }),
    });
  }

  const createdHabits = appOperations.filter(
    (op) =>
      op.action === 'create_task' &&
      (op.isHabit || op.entityType === 'habit')
  );
  if (createdHabits.length > 0) {
    operacoesApp.push({
      tipo: 'adicionar_habitos',
      motivo: 'Criar hábitos diários no META',
      habitos: createdHabits.map((op) => ({
        titulo: op.title || 'Hábito',
        atributo: op.category || 'Saúde',
      })),
    });
  }

  const updatedTasks = appOperations.filter(
    (op) => op.action === 'update_task' || op.action === 'update_goal'
  );
  if (updatedTasks.length > 0) {
    operacoesApp.push({
      tipo: 'editar_missoes',
      motivo:
        updatedTasks.length === 1
          ? `Atualizar missão "${updatedTasks[0].title || updatedTasks[0].targetTitle || 'Missão'}" no app META`
          : `Atualizar ${updatedTasks.length} missões no app META`,
      edicoesMissoes: updatedTasks.map((op) => ({
        ...(op.targetId ? { missionId: op.targetId } : {}),
        tituloAtual: op.targetTitle || op.title || 'Missão',
        ...(op.title && op.title !== op.targetTitle ? { novoTitulo: op.title } : {}),
        ...(op.date ? { novaData: op.date } : {}),
        ...(op.scheduledTime ? { novoHorario: op.scheduledTime } : {}),
        ...(typeof op.durationMinutes === 'number' && op.durationMinutes > 0
          ? { novaDuracaoMin: op.durationMinutes }
          : {}),
        ...(op.category ? { atributo: op.category } : {}),
        ...(op.priority ? { prioridade: op.priority === 'high' } : {}),
        ...(op.notes !== undefined ? { notas: op.notes } : {}),
        ...(op.reason ? { motivo: op.reason } : {}),
      })),
    });
  }

  const completedTasks = appOperations.filter(
    (op) => op.action === 'complete_task'
  );
  if (completedTasks.length > 0) {
    operacoesApp.push({
      tipo: 'concluir_missoes',
      ids: completedTasks
        .map((op) => op.targetId)
        .filter((id): id is string => Boolean(id)),
      titulos: completedTasks
        .map((op) => op.title || op.targetTitle)
        .filter((t): t is string => Boolean(t)),
      concluida: true,
      motivo: 'Concluir missões no app META',
    });
  }

  const deletedTasks = appOperations.filter(
    (op) => op.action === 'delete_task' || op.action === 'delete_goal'
  );
  if (deletedTasks.length > 0) {
    operacoesApp.push({
      tipo: 'excluir_missoes',
      ids: deletedTasks
        .map((op) => op.targetId)
        .filter((id): id is string => Boolean(id)),
      titulos: deletedTasks
        .map((op) => op.targetTitle || op.title)
        .filter((t): t is string => Boolean(t)),
      motivo: 'Excluir missões conforme o escopo solicitado',
    });
  }

  // Map calendarMutations to acao
  const calCreates = calendarMutations
    .filter((m) => m.action === 'create')
    .flatMap((m) => m.createdEvents || []);
  const calDeletes = calendarMutations
    .filter((m) => m.action === 'delete')
    .flatMap((m) => {
      if (m.deletedEvents && m.deletedEvents.length > 0) {
        return m.deletedEvents;
      }
      const ids = m.deletedEventIds || [];
      const titles = m.deletedEventTitles || [];
      return ids.map((id, i) => ({
        id,
        title: titles[i] || 'Evento',
        date: todayDate,
        startTime: undefined,
        calendarId: 'primary',
        accountEmail: undefined,
      }));
    });

  let acao: Record<string, unknown> = { tipo: 'nenhuma' };
  let precisaConectarGoogleCalendar = false;

  const userAskedCalendar =
    /\b(google\s*calendar|calend[aá]rio|eventos?\s+da\s+agenda|espelh\w*\s+no\s+calendar)\b/i.test(
      userPrompt
    );
  if (userAskedCalendar && !googleConnected) {
    precisaConectarGoogleCalendar = true;
  } else if (calCreates.length > 0 || calDeletes.length > 0) {
    acao = {
      tipo: 'gerenciar_google_calendar',
      tituloCard:
        calDeletes.length > 0 && calCreates.length === 0
          ? `Excluir ${calDeletes.length} ${calDeletes.length === 1 ? 'evento' : 'eventos'} do Google Calendar`
          : calCreates.length > 0 && calDeletes.length === 0
            ? `Espelhar ${calCreates.length} ${calCreates.length === 1 ? 'evento' : 'eventos'} no Google Calendar`
            : 'Atualizar eventos no Google Calendar',
      adicionarAoCalendario: true,
      ...(calCreates.length > 0
        ? {
            eventosGoogleParaCriar: calCreates.map((c) => {
              const startParts = (c.startTime || '09:00').split(':').map(Number);
              const endParts = (c.endTime || '09:50').split(':').map(Number);
              let dur =
                endParts[0] * 60 +
                (endParts[1] || 0) -
                (startParts[0] * 60 + (startParts[1] || 0));
              if (dur <= 0) dur += 1440;
              return {
                titulo: c.title,
                data: c.date || todayDate,
                horario: c.startTime || '09:00',
                duracaoMin: Math.max(10, Math.min(240, dur || 50)),
                ...(c.description ? { descricao: c.description } : {}),
                colorId: '3',
                lembreteMinutos: 15,
              };
            }),
          }
        : {}),
      ...(calDeletes.length > 0
        ? {
            eventosGoogleParaExcluir: calDeletes.map((d) => ({
              googleEventId: d.id,
              ...(d.calendarId ? { calendarId: d.calendarId } : {}),
              ...(d.accountEmail ? { accountEmail: d.accountEmail } : {}),
              titulo: d.title,
              data: d.date || todayDate,
              ...(d.startTime ? { horario: d.startTime } : {}),
              motivo: 'Exclusão solicitada pelo usuário',
            })),
          }
        : {}),
    };
  }

  // Extract proposedBlocks ONLY for staged proposals (when no direct app mutation was applied),
  // excluding 10-min break blocks so Home is never spammed!
  let proposedBlocks: Array<Record<string, unknown>> | undefined;
  if (
    operacoesApp.length === 0 &&
    activeProposal &&
    activeProposal.options.length > 0 &&
    (executionAudit.overallStatus === 'staged' ||
      executionAudit.overallStatus === 'advisory')
  ) {
    const recOption =
      activeProposal.options.find(
        (o) => o.optionIndex === activeProposal.recommendedOptionIndex
      ) || activeProposal.options[0];
    const cleanFocusBlocks = recOption.proposedBlocks
      .filter((b) => !b.isBreak)
      .slice(0, 3)
      .map((b) => ({
        title: b.canonicalTitle || b.title,
        date: b.date,
        startTime: b.startTime,
        durationMinutes: b.durationMinutes,
        category: b.category || 'Projetos',
        isFocus: true,
        notificationMinutes: 10,
      }));
    if (cleanFocusBlocks.length > 0) {
      proposedBlocks = cleanFocusBlocks;
    }
  }

  const routeType: 'fast' | 'thinking' =
    executionAudit.lane === 'plan_schedule' ||
    executionAudit.lane === 'research_recommend'
      ? 'thinking'
      : 'fast';

  const pensamentoCurto =
    loopOutput.thoughtSummary ||
    (executionAudit.records.length > 0
      ? executionAudit.records.map((r) => r.humanSummary).join(' · ')
      : `Processado pelo Orion Engine v2 (${executionAudit.lane}).`);

  const calendarAlreadyTouched =
    calCreates.length > 0 ||
    calDeletes.length > 0 ||
    acao.tipo === 'gerenciar_google_calendar';
  const hasOverdueMissions = loopOutput.workingMetaItems.some(
    (item) =>
      !item.completed &&
      !item.isHabit &&
      item.kind !== 'habit' &&
      Boolean(item.date) &&
      item.date! < todayDate
  );

  const sugestoesRapidas =
    operacoesApp.length > 0
      ? calendarAlreadyTouched
        ? [
            'Iniciar foco agora',
            'Ver minha semana',
            hasOverdueMissions
              ? 'Reorganizar atrasadas'
              : 'Planejar próxima sessão',
          ]
        : ['Iniciar foco agora', 'Ver minha semana', 'Espelhar no Google Calendar']
      : proposedBlocks && proposedBlocks.length > 0
        ? [
            'Curti a opção 1, cria esses blocos',
            'Escolho a opção 2',
            'Ver minha semana',
          ]
        : hasOverdueMissions
          ? ['Reorganizar atrasadas', 'Ver minha semana', 'Iniciar foco agora']
          : ['Ver minha semana', 'Iniciar foco agora', 'Planejar próxima sessão'];

  const orionTelemetry = {
    engine: 'v2' as const,
    lane: executionAudit.lane,
    modelUsed: executionAudit.modelUsed,
    route: routeType,
    fallbackUsed: executionAudit.fallbackTriggered,
    ...(executionAudit.fallbackReason
      ? { fallbackReason: executionAudit.fallbackReason }
      : {}),
    latencyMs,
    searchProvider: executionAudit.webSearchQuery ? 'tavily' : 'none',
  };

  return {
    resposta: reply,
    modoAtual: preferredMode || 'geral',
    pensamentoCurto,
    sugestoesRapidas,
    operacoesApp,
    acao,
    ...(proposedBlocks ? { proposedBlocks } : {}),
    ...(precisaConectarGoogleCalendar
      ? { precisaConectarGoogleCalendar: true }
      : {}),
    ...(executionAudit.webSearchQuery
      ? { pesquisaWebRealizada: executionAudit.webSearchQuery }
      : {}),
    ...(executionAudit.webSearchResults &&
    executionAudit.webSearchResults.length > 0
      ? { webSearchResults: executionAudit.webSearchResults }
      : {}),
    ...(loopOutput.savedMemories && loopOutput.savedMemories.length > 0
      ? {
          memoriasParaSalvar: loopOutput.savedMemories.map((m) => ({
            content: m.content,
            category: m.category,
            ...(m.layer ? { layer: m.layer } : {}),
          })),
        }
      : {}),
    orionTelemetry,
    executionAudit,
    renderReceipt,
  };
}

async function dispatchOrionToolCall(
  tc: LLMToolCallRequest,
  ctx: {
    conversationId?: string | null;
    userPrompt: string;
    workingItems: OrionMetaItemSnapshot[];
    workingEvents: OrionCalendarEventSnapshot[];
    existingMemories: OrionMemorySnapshot[];
    savedMemories: OrionMemorySnapshot[];
    anchor: ReturnType<typeof buildTemporalAnchor>;
    ledger: ExecutionLedger;
    calendarAdapter?: CalendarServiceAdapter;
    initialActiveProposal?: ActiveProposal | null;
    researchCtx: ResearchToolsContext;
  }
): Promise<Record<string, unknown>> {
  switch (tc.name) {
    case 'list_meta_items':
      return executeListMetaItems(tc.args, {
        workingItems: ctx.workingItems,
        anchor: ctx.anchor,
        ledger: ctx.ledger,
      });
    case 'create_meta_items':
      return executeCreateMetaItems(tc.args, {
        workingItems: ctx.workingItems,
        workingEvents: ctx.workingEvents,
        anchor: ctx.anchor,
        ledger: ctx.ledger,
      });
    case 'update_meta_items':
      return executeUpdateMetaItems(tc.args, {
        workingItems: ctx.workingItems,
        workingEvents: ctx.workingEvents,
        anchor: ctx.anchor,
        ledger: ctx.ledger,
      });
    case 'complete_meta_items':
      return executeCompleteMetaItems(tc.args, {
        workingItems: ctx.workingItems,
        anchor: ctx.anchor,
        ledger: ctx.ledger,
      });
    case 'delete_meta_items':
      return executeDeleteMetaItems(tc.args, {
        workingItems: ctx.workingItems,
        anchor: ctx.anchor,
        ledger: ctx.ledger,
      });
    case 'list_calendar_events':
      return executeListCalendarEvents(tc.args, {
        workingEvents: ctx.workingEvents,
        anchor: ctx.anchor,
        ledger: ctx.ledger,
        adapter: ctx.calendarAdapter,
      });
    case 'create_calendar_events':
      return executeCreateCalendarEvents(tc.args, {
        workingEvents: ctx.workingEvents,
        workingItems: ctx.workingItems,
        anchor: ctx.anchor,
        ledger: ctx.ledger,
        adapter: ctx.calendarAdapter,
      });
    case 'delete_calendar_events':
      return executeDeleteCalendarEvents(tc.args, {
        workingEvents: ctx.workingEvents,
        anchor: ctx.anchor,
        ledger: ctx.ledger,
        adapter: ctx.calendarAdapter,
      });
    case 'stage_plan_options':
      return executeStagePlanOptions(tc.args, {
        conversationId: ctx.conversationId,
        userPrompt: ctx.userPrompt,
        workingItems: ctx.workingItems,
        workingEvents: ctx.workingEvents,
        anchor: ctx.anchor,
        ledger: ctx.ledger,
        calendarAdapter: ctx.calendarAdapter,
        initialActiveProposal: ctx.initialActiveProposal,
      });
    case 'commit_staged_plan':
      return executeCommitStagedPlan(tc.args, {
        conversationId: ctx.conversationId,
        userPrompt: ctx.userPrompt,
        workingItems: ctx.workingItems,
        workingEvents: ctx.workingEvents,
        anchor: ctx.anchor,
        ledger: ctx.ledger,
        calendarAdapter: ctx.calendarAdapter,
        initialActiveProposal: ctx.initialActiveProposal,
      });
    case 'fetch_github_portfolio':
      return executeFetchGithubPortfolio(tc.args, ctx.researchCtx);
    case 'search_web_tavily':
      return executeSearchWebTavily(tc.args, ctx.researchCtx);
    case 'save_user_memory':
      return executeSaveUserMemory(tc.args, {
        existingMemories: ctx.existingMemories,
        savedMemories: ctx.savedMemories,
        ledger: ctx.ledger,
      });
    default:
      return { ok: false, error: `Unknown tool: ${String(tc.name)}` };
  }
}

export { OrionCapacityError };
