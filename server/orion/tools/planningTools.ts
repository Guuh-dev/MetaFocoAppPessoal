import {
  detectScheduleConflicts,
  type ScheduleConflict,
} from '../conflictDetector';
import type { ExecutionLedger } from '../executionLedger';
import { lintAndCoalescePlanBlocks, sanitizeCanonicalTitle } from '../planLinter';
import {
  getActiveProposal,
  resolveSelectedProposalOption,
  stageStructuredProposal,
} from '../planStore';
import type { OrionTemporalAnchor } from '../timeEngine';
import { formatZodValidationError } from '../toolFeedback';
import type {
  ActiveProposal,
  OrionCalendarEventSnapshot,
  OrionMetaItemSnapshot,
} from '../types';
import {
  executeCreateCalendarEvents,
  type CalendarServiceAdapter,
} from './calendarTools';
import { executeCreateMetaItems } from './metaTools';
import { commitStagedPlanSchema, stagePlanOptionsSchema } from './schemas';

export interface PlanningToolsContext {
  conversationId?: string | null;
  userPrompt: string;
  workingItems: OrionMetaItemSnapshot[];
  workingEvents: OrionCalendarEventSnapshot[];
  anchor: OrionTemporalAnchor;
  ledger: ExecutionLedger;
  calendarAdapter?: CalendarServiceAdapter;
  initialActiveProposal?: ActiveProposal | null;
}

export function executeStagePlanOptions(
  rawArgs: Record<string, unknown>,
  ctx: PlanningToolsContext
): Record<string, unknown> {
  const parsed = stagePlanOptionsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    const feedback = formatZodValidationError(
      'stage_plan_options',
      parsed.error,
      'Envie topic, recommendedOptionIndex (1..3) e options com canonicalTitle, summary e proposedBlocks válidos.'
    );
    ctx.ledger.recordToolCall({
      toolName: 'stage_plan_options',
      args: rawArgs,
      status: 'failed',
      requestedCount: 0,
      matchedCount: 0,
      appliedCount: 0,
      failedCount: 1,
      resolvedIds: [],
      failedIds: [],
      humanSummary: 'Parâmetros inválidos ao preparar opções de plano.',
      warnings: [feedback.error],
    });
    return feedback as unknown as Record<string, unknown>;
  }

  const existingHabits = ctx.workingItems.filter(
    (i) => i.isHabit || i.kind === 'habit'
  );

  const proposal = stageStructuredProposal({
    conversationId: ctx.conversationId,
    topic: parsed.data.topic,
    recommendedOptionIndex: parsed.data.recommendedOptionIndex,
    options: parsed.data.options,
    anchor: ctx.anchor,
    existingHabits,
  });

  ctx.ledger.recordProposalStaged(proposal);

  ctx.ledger.recordToolCall({
    toolName: 'stage_plan_options',
    args: parsed.data,
    status: 'staged',
    requestedCount: proposal.options.length,
    matchedCount: proposal.options.length,
    appliedCount: proposal.options.length,
    failedCount: 0,
    resolvedIds: [proposal.proposalId],
    failedIds: [],
    humanSummary: `${proposal.options.length} opções estruturadas preparadas (${proposal.options.map((o) => `Opção ${o.optionIndex}: ${o.canonicalTitle}`).join(', ')})`,
    warnings: [],
  });

  const optionSummaries = proposal.options.map((o) => {
    const optionConflicts: ScheduleConflict[] = [];
    for (const blk of o.proposedBlocks) {
      if (blk.isBreak) continue;
      optionConflicts.push(
        ...detectScheduleConflicts({
          candidate: {
            title: blk.canonicalTitle || blk.title,
            date: blk.date,
            startTime: blk.startTime,
            endTime: blk.endTime,
            durationMinutes: blk.durationMinutes,
            surface: 'proposal',
          },
          metaItems: ctx.workingItems,
          calendarEvents: ctx.workingEvents,
        })
      );
    }
    return {
      optionIndex: o.optionIndex,
      canonicalTitle: o.canonicalTitle,
      summary: o.summary,
      proposedBlocksCount: o.proposedBlocks.length,
      proposedBlocks: o.proposedBlocks,
      conflicts: optionConflicts,
    };
  });

  const totalConflicts = optionSummaries.reduce(
    (acc, opt) => acc + opt.conflicts.length,
    0
  );

  return {
    ok: true,
    proposalId: proposal.proposalId,
    recommendedOptionIndex: proposal.recommendedOptionIndex,
    conflictCount: totalConflicts,
    options: optionSummaries,
  };
}

export async function executeCommitStagedPlan(
  rawArgs: Record<string, unknown>,
  ctx: PlanningToolsContext
): Promise<Record<string, unknown>> {
  const parsed = commitStagedPlanSchema.safeParse(rawArgs);
  if (!parsed.success) {
    const feedback = formatZodValidationError(
      'commit_staged_plan',
      parsed.error,
      'Informe optionIndex (ou useRecommended: true) e opcionalmente mirrorToCalendar / mirrorFocusBlocksOnly.'
    );
    ctx.ledger.recordToolCall({
      toolName: 'commit_staged_plan',
      args: rawArgs,
      status: 'failed',
      requestedCount: 0,
      matchedCount: 0,
      appliedCount: 0,
      failedCount: 1,
      resolvedIds: [],
      failedIds: [],
      humanSummary: 'Parâmetros inválidos ao confirmar plano.',
      warnings: [feedback.error],
    });
    return feedback as unknown as Record<string, unknown>;
  }

  const proposal = getActiveProposal(
    ctx.conversationId,
    ctx.initialActiveProposal
  );

  if (!proposal || proposal.options.length === 0) {
    ctx.ledger.recordToolCall({
      toolName: 'commit_staged_plan',
      args: parsed.data,
      status: 'failed',
      requestedCount: 1,
      matchedCount: 0,
      appliedCount: 0,
      failedCount: 1,
      resolvedIds: [],
      failedIds: [],
      humanSummary: 'Nenhuma proposta ativa encontrada na memória da conversa para confirmar.',
      warnings: ['Nenhuma proposta ativa encontrada para confirmar.'],
    });
    return {
      ok: false,
      errorCode: 'NO_ACTIVE_PROPOSAL',
      error: 'No active proposal found in conversation state.',
      hint: 'Chame stage_plan_options primeiro ou crie os blocos diretamente com create_meta_items caso o usuário já tenha especificado horários concretos.',
    };
  }

  const selectedOption = resolveSelectedProposalOption({
    proposal,
    optionIndex: parsed.data.optionIndex,
    useRecommended: parsed.data.useRecommended,
    userPrompt: ctx.userPrompt,
  });

  const canonicalTitle = sanitizeCanonicalTitle(selectedOption.canonicalTitle);
  const existingHabits = ctx.workingItems.filter(
    (i) => i.isHabit || i.kind === 'habit'
  );

  const rawBlocks = selectedOption.proposedBlocks.map((blk, idx) => ({
    blockId: blk.blockId || `${proposal.proposalId}-commit-${idx + 1}`,
    title: sanitizeCanonicalTitle(blk.title, canonicalTitle),
    canonicalTitle: sanitizeCanonicalTitle(blk.title, canonicalTitle),
    category: blk.category || 'Código',
    priority: blk.priority || 'high',
    date: parsed.data.overrideDate || blk.date || ctx.anchor.todayDate,
    startTime:
      idx === 0 && parsed.data.overrideStartTime
        ? parsed.data.overrideStartTime
        : blk.startTime,
    endTime:
      idx === selectedOption.proposedBlocks.length - 1 &&
      parsed.data.overrideEndTime
        ? parsed.data.overrideEndTime
        : blk.endTime,
    durationMinutes: blk.durationMinutes,
    subtasks: blk.subtasks,
    notes: blk.notes,
    isBreak: blk.isBreak,
    hasExplicitSchedule: true,
  }));

  const linted = lintAndCoalescePlanBlocks({
    rawBlocks,
    existingHabits,
    anchor: ctx.anchor,
    chosenCanonicalTitle: canonicalTitle,
    coalesceMacroBlocks: true,
  });

  // 1. Create META items using exact canonical titles
  const metaResult = executeCreateMetaItems(
    {
      items: linted.blocks.map((b) => ({
        title: b.canonicalTitle,
        kind: 'mission',
        category: b.category,
        priority: b.priority,
        date: b.date,
        scheduledTime: b.startTime,
        endTime: b.endTime,
        durationMinutes: b.durationMinutes,
        subtasks: b.subtasks,
        notes: b.notes,
        isBreak: b.isBreak,
      })),
      coalesceMacroBlocks: false, // Already linted & coalesced above
    },
    {
      workingItems: ctx.workingItems,
      workingEvents: ctx.workingEvents,
      anchor: ctx.anchor,
      ledger: ctx.ledger,
    }
  );

  // 2. If mirrorToCalendar is true (or user asked for "na agenda" / "no Google Calendar"),
  // create 1:1 matching calendar events with the EXACT SAME canonicalTitle!
  const userAskedCalendar =
    parsed.data.mirrorToCalendar ||
    /\b(agenda|calendar|calend[aá]rio)\b/i.test(ctx.userPrompt);

  let calendarResult: Record<string, unknown> | undefined;
  if (userAskedCalendar) {
    const focusOnlyForCalendar =
      parsed.data.mirrorFocusBlocksOnly === true ||
      /\b(s[oó]\s+os?\s+(?:blocos?\s+)?de\s+foco|apenas\s+(?:os?\s+)?(?:blocos?\s+)?de\s+foco)\b/i.test(
        ctx.userPrompt
      );
    const calendarBlocks = focusOnlyForCalendar
      ? linted.blocks.filter((b) => !b.isBreak)
      : linted.blocks;
    calendarResult = await executeCreateCalendarEvents(
      {
        events: calendarBlocks.map((b) => ({
          title: b.canonicalTitle,
          date: b.date,
          startTime: b.startTime,
          endTime: b.endTime,
          durationMinutes: b.durationMinutes,
          description: [b.notes, ...(b.subtasks || [])]
            .filter(Boolean)
            .join('\n• '),
        })),
      },
      {
        workingEvents: ctx.workingEvents,
        workingItems: ctx.workingItems,
        anchor: ctx.anchor,
        ledger: ctx.ledger,
        adapter: ctx.calendarAdapter,
      }
    );
  }

  ctx.ledger.recordProposalCommitted({
    proposalId: proposal.proposalId,
    optionIndex: selectedOption.optionIndex,
    canonicalTitle,
    blocksCreated: linted.blocks.length,
    mirroredToCalendar: userAskedCalendar,
  });

  ctx.ledger.recordToolCall({
    toolName: 'commit_staged_plan',
    args: parsed.data,
    status: 'applied',
    requestedCount: linted.blocks.length,
    matchedCount: linted.blocks.length,
    appliedCount: linted.blocks.length,
    failedCount: 0,
    resolvedIds: linted.blocks.map((b) => b.blockId),
    failedIds: [],
    humanSummary: `Opção ${selectedOption.optionIndex} ("${canonicalTitle}") confirmada e agendada${userAskedCalendar ? ' no META e Google Calendar' : ' no META'}`,
    warnings: [],
  });

  return {
    ok: true,
    proposalId: proposal.proposalId,
    selectedOptionIndex: selectedOption.optionIndex,
    canonicalTitle,
    blocksCreated: linted.blocks.length,
    mirroredToCalendar: userAskedCalendar,
    blocks: linted.blocks.map((b) => ({
      title: b.canonicalTitle,
      date: b.date,
      startTime: b.startTime,
      endTime: b.endTime,
      startIso: b.startIso,
      endIso: b.endIso,
      subtasks: b.subtasks,
      notes: b.notes,
    })),
    metaResult,
    calendarResult,
  };
}
