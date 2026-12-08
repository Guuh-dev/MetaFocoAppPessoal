import {
  getCandidateModelsForLane,
  OrionCapacityError,
} from './circuitBreaker';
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
import type {
  ActiveProposal,
  ExecutionReceipt,
  LLMDriver,
  LLMToolCallRequest,
  OrionAppOperation,
  OrionCalendarEventSnapshot,
  OrionCalendarMutation,
  OrionMetaItemSnapshot,
  OrionToolName,
  RenderReceipt,
} from './types';

export const ORION_MAX_TOOL_STEPS = 4;
export const ORION_GLOBAL_TIMEOUT_MS = 25_000;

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
  calendarAdapter?: CalendarServiceAdapter;
  githubUsername?: string;
  seedRepos?: GitHubRepoRaw[];
  driver?: LLMDriver;
  apiKey?: string;
}

export interface OrionAgentLoopOutput {
  reply: string;
  executionAudit: ExecutionReceipt;
  renderReceipt: RenderReceipt;
  appOperations: OrionAppOperation[];
  calendarMutations: OrionCalendarMutation[];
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
    });

  const previousSteps: Array<{
    toolCalls: LLMToolCallRequest[];
    toolResponses: Array<{
      name: OrionToolName;
      response: Record<string, unknown>;
    }>;
    rawModelContent?: unknown;
  }> = [];

  let finalTextFromLoop = '';
  const deadlineMs = Date.now() + ORION_GLOBAL_TIMEOUT_MS;

  for (let step = 1; step <= ORION_MAX_TOOL_STEPS; step++) {
    if (Date.now() > deadlineMs) {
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
    });

    const stepOutput = await driver.generateStep({
      lane: route.lane,
      model: activeModel,
      systemInstruction,
      userPrompt: input.userPrompt,
      conversationHistory: input.conversationHistory || [],
      allowedTools: route.allowedTools,
      previousSteps,
    });

    ledger.modelUsed = stepOutput.modelUsed;
    if (stepOutput.fallbackTriggered) {
      ledger.fallbackTriggered = true;
    }

    if (!stepOutput.toolCalls || stepOutput.toolCalls.length === 0) {
      finalTextFromLoop = stepOutput.text || '';
      break;
    }

    const toolResponses: Array<{
      name: OrionToolName;
      response: Record<string, unknown>;
    }> = [];

    for (const tc of stepOutput.toolCalls) {
      if (!route.allowedTools.includes(tc.name)) {
        const deniedMsg = `Tool "${tc.name}" is not allowed in lane "${route.lane}".`;
        ledger.addWarning(deniedMsg);
        toolResponses.push({
          name: tc.name,
          response: { ok: false, error: deniedMsg },
        });
        continue;
      }

      const response = await dispatchOrionToolCall(tc, {
        conversationId: input.conversationId,
        userPrompt: input.userPrompt,
        workingItems,
        workingEvents,
        anchor,
        ledger,
        calendarAdapter: input.calendarAdapter,
        initialActiveProposal: initialProposal,
        researchCtx,
      });

      toolResponses.push({
        name: tc.name,
        response,
      });
    }

    previousSteps.push({
      toolCalls: stepOutput.toolCalls,
      toolResponses,
      rawModelContent: stepOutput.rawModelContent,
    });

    if (stepOutput.text && step === ORION_MAX_TOOL_STEPS) {
      finalTextFromLoop = stepOutput.text;
    }
  }

  const receipt = ledger.buildReceipt();
  const renderReceipt = buildRenderReceipt(receipt);

  // If tools were called and no final post-execution synthesis text was generated yet,
  // run the dedicated Post-Execution Synthesis step conditioned on ExecutionReceipt!
  if (previousSteps.length > 0 && !finalTextFromLoop.trim()) {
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
      isSynthesisStep: true,
      executionReceipt: receipt,
    });

    const synthesisOutput = await driver.generateStep({
      lane: route.lane,
      model: ledger.modelUsed,
      systemInstruction: synthesisSystemInstruction,
      userPrompt: input.userPrompt,
      conversationHistory: input.conversationHistory || [],
      allowedTools: [],
      previousSteps,
      isSynthesisStep: true,
      executionReceipt: receipt,
    });

    finalTextFromLoop = synthesisOutput.text || '';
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
    activeProposal: updatedProposal,
    workingMetaItems: workingItems,
    workingCalendarEvents: workingEvents,
  };
}

async function dispatchOrionToolCall(
  tc: LLMToolCallRequest,
  ctx: {
    conversationId?: string | null;
    userPrompt: string;
    workingItems: OrionMetaItemSnapshot[];
    workingEvents: OrionCalendarEventSnapshot[];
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
    default:
      return { ok: false, error: `Unknown tool: ${String(tc.name)}` };
  }
}

export { OrionCapacityError };
