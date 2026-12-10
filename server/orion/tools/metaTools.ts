import {
  detectScheduleConflicts,
  formatConflictWarningPtBr,
  type ScheduleConflict,
} from '../conflictDetector';
import type { ExecutionLedger } from '../executionLedger';
import { lintAndCoalescePlanBlocks, sanitizeCanonicalTitle } from '../planLinter';
import {
  classifyMetaDateBucket,
  formatHumanScopeSummaryPtBr,
  parseHmToMinutes,
  resolveTimeWindow,
  type OrionTemporalAnchor,
} from '../timeEngine';
import {
  buildNoMatchRecoveryHint,
  findFuzzyItemCandidates,
  formatZodValidationError,
  type FuzzyCandidateMatch,
} from '../toolFeedback';
import type {
  MetaItemScope,
  OrionCalendarEventSnapshot,
  OrionMetaItemSnapshot,
} from '../types';
import {
  completeMetaItemsSchema,
  createMetaItemsSchema,
  deleteMetaItemsSchema,
  listMetaItemsSchema,
  updateMetaItemsSchema,
} from './schemas';

export interface MetaToolsContext {
  workingItems: OrionMetaItemSnapshot[];
  workingEvents?: OrionCalendarEventSnapshot[];
  anchor: OrionTemporalAnchor;
  ledger: ExecutionLedger;
}

function normalizeTitleForMatch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function matchesMetaScope(
  item: OrionMetaItemSnapshot,
  scopes: MetaItemScope[],
  anchor: OrionTemporalAnchor,
  startDate?: string,
  endDate?: string
): boolean {
  if (scopes.includes('all')) return true;
  const bucket = classifyMetaDateBucket(item.date, anchor);

  for (const scope of scopes) {
    if (scope === 'today' && (bucket === 'today' || bucket === 'unscheduled')) {
      return true;
    }
    if (scope === 'overdue' && bucket === 'overdue') {
      return true;
    }
    if (scope === 'future' && bucket === 'future') {
      return true;
    }
    if (scope === 'date_range' && item.date) {
      const gteStart = !startDate || item.date >= startDate;
      const lteEnd = !endDate || item.date <= endDate;
      if (gteStart && lteEnd) return true;
    }
  }
  return false;
}

export function executeListMetaItems(
  rawArgs: Record<string, unknown>,
  ctx: MetaToolsContext
): Record<string, unknown> {
  const parsed = listMetaItemsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    const feedback = formatZodValidationError(
      'list_meta_items',
      parsed.error,
      'Informe scopes válidos (today, overdue, future, all, date_range) e opcionalmente status/kind/titleQuery.'
    );
    ctx.ledger.recordToolCall({
      toolName: 'list_meta_items',
      args: rawArgs,
      status: 'failed',
      requestedCount: 0,
      matchedCount: 0,
      appliedCount: 0,
      failedCount: 1,
      resolvedIds: [],
      failedIds: [],
      humanSummary: 'Parâmetros inválidos ao listar missões do META.',
      warnings: [feedback.error],
    });
    return { ...feedback, items: [] };
  }

  const { scopes, status, kind, titleQuery, startDate, endDate } = parsed.data;
  const queryNorm = titleQuery ? normalizeTitleForMatch(titleQuery) : '';

  const matched = ctx.workingItems.filter((item) => {
    if (kind !== 'all' && item.kind !== kind) return false;
    if (status === 'pending' && item.completed) return false;
    if (status === 'completed' && !item.completed) return false;
    if (!matchesMetaScope(item, scopes, ctx.anchor, startDate, endDate)) {
      return false;
    }
    if (queryNorm && !normalizeTitleForMatch(item.title).includes(queryNorm)) {
      return false;
    }
    return true;
  });

  ctx.ledger.recordToolCall({
    toolName: 'list_meta_items',
    args: parsed.data,
    status: 'read',
    requestedCount: matched.length,
    matchedCount: matched.length,
    appliedCount: matched.length,
    failedCount: 0,
    resolvedIds: matched.map((i) => i.id),
    failedIds: [],
    scopes,
    humanSummary: `${matched.length} itens consultados no META (${scopes.join(', ')})`,
    warnings: [],
  });

  return {
    ok: true,
    count: matched.length,
    scopes,
    items: matched.map((item) => ({
      id: item.id,
      kind: item.kind,
      title: item.title,
      date: item.date || ctx.anchor.todayDate,
      bucket: classifyMetaDateBucket(item.date, ctx.anchor),
      scheduledTime: item.scheduledTime,
      endTime: item.endTime,
      completed: Boolean(item.completed),
      isHabit: Boolean(item.isHabit || item.kind === 'habit'),
    })),
  };
}

export function executeCreateMetaItems(
  rawArgs: Record<string, unknown>,
  ctx: MetaToolsContext
): Record<string, unknown> {
  const parsed = createMetaItemsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    const feedback = formatZodValidationError(
      'create_meta_items',
      parsed.error,
      'Envie items: [{ title, kind?, scheduledTime? ("HH:mm"), date? ("YYYY-MM-DD"), durationMinutes? }] com pelo menos 1 item válido.'
    );
    ctx.ledger.recordToolCall({
      toolName: 'create_meta_items',
      args: rawArgs,
      status: 'failed',
      requestedCount: 0,
      matchedCount: 0,
      appliedCount: 0,
      failedCount: 1,
      resolvedIds: [],
      failedIds: [],
      humanSummary: 'Parâmetros inválidos ao criar missões no META.',
      warnings: [feedback.error],
    });
    return { ...feedback, createdItems: [] };
  }

  const { items, coalesceMacroBlocks } = parsed.data;
  const existingHabits = ctx.workingItems.filter(
    (item) => item.isHabit || item.kind === 'habit'
  );

  // Determine earliest session start minutes if multiple timed blocks are passed
  let sessionStartMinutes: number | undefined;
  let sessionBaseDate: string | undefined;
  for (const rawItem of items) {
    const rawTime =
      rawItem.scheduledTime || rawItem.startTime || rawItem.time || rawItem.horario;
    if (rawTime) {
      const hm = parseHmToMinutes(rawTime);
      if (hm && sessionStartMinutes === undefined) {
        sessionStartMinutes = hm.totalMinutes;
        sessionBaseDate = rawItem.date || ctx.anchor.todayDate;
      }
    }
  }

  const lintResult = lintAndCoalescePlanBlocks({
    rawBlocks: items.map((item, idx) => {
      const itemTime =
        item.scheduledTime || item.startTime || item.time || item.horario;
      return {
        blockId: `meta-new-${Date.now()}-${idx + 1}`,
        title: item.title,
        canonicalTitle: item.title,
        category: item.category || 'Foco',
        priority: item.priority || 'high',
        date: item.date || ctx.anchor.todayDate,
        startTime: itemTime || ctx.anchor.currentTimeHm,
        endTime: item.endTime,
        durationMinutes: item.durationMinutes,
        subtasks: item.subtasks || [],
        notes: item.notes || '',
        isBreak: item.isBreak,
        kind: item.kind,
        isHabit: item.isHabit,
        hasExplicitSchedule: Boolean(itemTime),
      };
    }),
    existingHabits,
    existingTodayItems: ctx.workingItems.filter(
      (i) => classifyMetaDateBucket(i.date, ctx.anchor) === 'today'
    ),
    anchor: ctx.anchor,
    coalesceMacroBlocks,
    sessionStartMinutes,
    sessionBaseDate,
  });

  const createdItems: OrionMetaItemSnapshot[] = [];
  const detectedConflicts: ScheduleConflict[] = [];

  for (let i = 0; i < lintResult.blocks.length; i++) {
    const blk = lintResult.blocks[i];
    const originalKind = items[i]?.kind || 'mission';
    const isHabit = Boolean(items[i]?.isHabit || originalKind === 'habit');
    const hasSchedule = Boolean(blk.hasExplicitSchedule);

    const resolvedDate = blk.date || ctx.anchor.todayDate;
    const resolvedStart = hasSchedule ? blk.startTime : undefined;
    const resolvedEnd = hasSchedule ? blk.endTime : undefined;
    const resolvedDuration = blk.durationMinutes;

    const cleanTitle = sanitizeCanonicalTitle(blk.canonicalTitle || blk.title);
    const id = `meta-${Date.now()}-${i + 1}`;

    if (resolvedStart && !isHabit) {
      const conflicts = detectScheduleConflicts({
        candidate: {
          title: cleanTitle,
          date: resolvedDate,
          startTime: resolvedStart,
          endTime: resolvedEnd,
          durationMinutes: resolvedDuration,
          surface: 'meta',
        },
        metaItems: ctx.workingItems,
        calendarEvents: ctx.workingEvents,
      });
      detectedConflicts.push(...conflicts);
    }

    const snapshotItem: OrionMetaItemSnapshot = {
      id,
      kind: originalKind,
      title: cleanTitle,
      category: blk.category,
      priority: blk.priority,
      date: resolvedDate,
      scheduledTime: resolvedStart,
      endTime: resolvedEnd,
      durationMinutes: resolvedDuration,
      completed: false,
      isHabit,
      subtasks: (blk.subtasks || []).map((st, idx) => ({
        id: `${id}-sub-${idx + 1}`,
        title: st,
        completed: false,
      })),
      notes: blk.notes || undefined,
    };

    ctx.workingItems.push(snapshotItem);
    createdItems.push(snapshotItem);

    ctx.ledger.addAppOperation({
      action: originalKind === 'goal' ? 'create_goal' : 'create_task',
      entityType: isHabit ? 'habit' : originalKind === 'goal' ? 'goal' : 'task',
      targetId: id,
      title: cleanTitle,
      category: blk.category,
      priority: blk.priority,
      date: resolvedDate,
      scheduledTime: resolvedStart,
      endTime: resolvedEnd,
      durationMinutes: resolvedDuration,
      isHabit,
      subtasks: blk.subtasks,
      notes: blk.notes || undefined,
    });
  }

  const conflictWarnings = detectedConflicts.map(formatConflictWarningPtBr);
  const allWarnings = [...lintResult.warnings, ...conflictWarnings];

  ctx.ledger.recordToolCall({
    toolName: 'create_meta_items',
    args: parsed.data,
    status: createdItems.length > 0 ? 'applied' : 'noop',
    requestedCount: items.length,
    matchedCount: createdItems.length,
    appliedCount: createdItems.length,
    failedCount: 0,
    resolvedIds: createdItems.map((c) => c.id),
    failedIds: [],
    humanSummary:
      createdItems.length === 1
        ? `1 missão criada no META: ${createdItems[0].title}`
        : `${createdItems.length} missões criadas no META`,
    warnings: allWarnings,
  });

  return {
    ok: true,
    createdCount: createdItems.length,
    coalescedFromCount: items.length,
    deduplicatedHabits: lintResult.deduplicatedHabitNotes,
    warnings: allWarnings,
    conflicts: detectedConflicts,
    createdItems: createdItems.map((c) => ({
      id: c.id,
      title: c.title,
      date: c.date,
      scheduledTime: c.scheduledTime,
      endTime: c.endTime,
      durationMinutes: c.durationMinutes,
      subtasks: (c.subtasks || []).map((s) => s.title),
      notes: c.notes,
    })),
  };
}

export function executeUpdateMetaItems(
  rawArgs: Record<string, unknown>,
  ctx: MetaToolsContext
): Record<string, unknown> {
  const parsed = updateMetaItemsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    const feedback = formatZodValidationError(
      'update_meta_items',
      parsed.error,
      'Envie updates: [{ targetId ou titleMatch, newTitle?, newDate?, newTime?, durationMinutes?, priority?, category?, notes? }] com pelo menos 1 item.'
    );
    ctx.ledger.recordToolCall({
      toolName: 'update_meta_items',
      args: rawArgs,
      status: 'failed',
      requestedCount: 0,
      matchedCount: 0,
      appliedCount: 0,
      failedCount: 1,
      resolvedIds: [],
      failedIds: [],
      humanSummary: 'Parâmetros inválidos ao atualizar missões no META.',
      warnings: [feedback.error],
    });
    return { ...feedback, updatedItems: [] };
  }

  const updatedItems: Array<{
    id: string;
    previousTitle: string;
    title: string;
    date?: string;
    scheduledTime?: string;
    endTime?: string;
    durationMinutes?: number;
    category?: string;
    priority?: 'high' | 'medium' | 'low';
  }> = [];
  const notFoundTargets: string[] = [];
  const detectedConflicts: ScheduleConflict[] = [];

  for (const patch of parsed.data.updates) {
    let target: OrionMetaItemSnapshot | undefined;
    if (patch.targetId) {
      target = ctx.workingItems.find((i) => i.id === patch.targetId);
    }
    if (!target && patch.titleMatch) {
      const needle = normalizeTitleForMatch(patch.titleMatch);
      const nonHabits = ctx.workingItems.filter((i) => !i.isHabit && i.kind !== 'habit');
      const pool = nonHabits.length > 0 ? nonHabits : ctx.workingItems;
      target =
        pool.find((i) => !i.completed && normalizeTitleForMatch(i.title) === needle) ||
        pool.find((i) => !i.completed && normalizeTitleForMatch(i.title).includes(needle)) ||
        pool.find((i) => normalizeTitleForMatch(i.title).includes(needle));
    }

    if (!target) {
      notFoundTargets.push(patch.targetId || patch.titleMatch || 'item não especificado');
      continue;
    }

    const previousTitle = target.title;
    const nextTitle = patch.newTitle
      ? sanitizeCanonicalTitle(patch.newTitle, previousTitle)
      : previousTitle;
    const rawNextTime = patch.newTime || patch.scheduledTime;
    const nextDuration =
      typeof patch.durationMinutes === 'number'
        ? patch.durationMinutes
        : target.durationMinutes || 50;

    let nextDate = patch.newDate || target.date || ctx.anchor.todayDate;
    let nextTime = target.scheduledTime;
    let nextEndTime = target.endTime;

    if (rawNextTime) {
      const win = resolveTimeWindow({
        baseDate: patch.newDate || target.date,
        startTime: rawNextTime,
        durationMinutes: nextDuration,
        anchor: ctx.anchor,
      });
      nextDate = win.anchorDate;
      nextTime = win.startTime;
      nextEndTime = win.endTime;
    } else if (patch.durationMinutes && target.scheduledTime) {
      const win = resolveTimeWindow({
        baseDate: nextDate,
        startTime: target.scheduledTime,
        durationMinutes: nextDuration,
        anchor: ctx.anchor,
      });
      nextEndTime = win.endTime;
    }

    if (nextTime && !target.isHabit && target.kind !== 'habit') {
      const conflicts = detectScheduleConflicts({
        candidate: {
          title: nextTitle,
          date: nextDate,
          startTime: nextTime,
          endTime: nextEndTime,
          durationMinutes: nextDuration,
          surface: 'meta',
        },
        metaItems: ctx.workingItems,
        calendarEvents: ctx.workingEvents,
        excludeMetaIds: [target.id],
      });
      detectedConflicts.push(...conflicts);
    }

    target.title = nextTitle;
    target.date = nextDate;
    target.scheduledTime = nextTime;
    target.endTime = nextEndTime;
    target.durationMinutes = nextDuration;
    if (patch.category) target.category = patch.category;
    if (patch.priority) target.priority = patch.priority;
    if (patch.notes !== undefined) target.notes = patch.notes;

    ctx.ledger.addAppOperation({
      action: target.kind === 'goal' ? 'update_goal' : 'update_task',
      entityType: target.isHabit ? 'habit' : target.kind === 'goal' ? 'goal' : 'task',
      targetId: target.id,
      targetTitle: previousTitle,
      title: nextTitle,
      date: nextDate,
      scheduledTime: nextTime,
      endTime: nextEndTime,
      durationMinutes: nextDuration,
      category: target.category,
      priority: target.priority,
      notes: target.notes,
      reason: patch.reason || 'Atualização solicitada pelo usuário',
    });

    updatedItems.push({
      id: target.id,
      previousTitle,
      title: nextTitle,
      date: nextDate,
      scheduledTime: nextTime,
      endTime: nextEndTime,
      durationMinutes: nextDuration,
      category: target.category,
      priority: target.priority,
    });
  }

  const status: 'applied' | 'partial' | 'noop' =
    updatedItems.length === 0
      ? 'noop'
      : notFoundTargets.length > 0
        ? 'partial'
        : 'applied';

  const warnings: string[] = [
    ...(notFoundTargets.length > 0
      ? [`Missão(ões) não encontrada(s) para edição: ${notFoundTargets.join(', ')}.`]
      : []),
    ...detectedConflicts.map(formatConflictWarningPtBr),
  ];

  ctx.ledger.recordToolCall({
    toolName: 'update_meta_items',
    args: parsed.data,
    status,
    requestedCount: parsed.data.updates.length,
    matchedCount: updatedItems.length,
    appliedCount: updatedItems.length,
    failedCount: notFoundTargets.length,
    resolvedIds: updatedItems.map((u) => u.id),
    failedIds: notFoundTargets,
    humanSummary:
      updatedItems.length === 1
        ? `1 missão atualizada no META: ${updatedItems[0].title}`
        : updatedItems.length > 1
          ? `${updatedItems.length} missões atualizadas no META`
          : 'Nenhuma missão correspondente encontrada para atualizar',
    warnings,
  });

  const suggestedCandidates: FuzzyCandidateMatch[] = [];
  if (notFoundTargets.length > 0) {
    const candidatePool = ctx.workingItems
      .filter((i) => !i.isHabit && i.kind !== 'habit')
      .map((i) => ({
        id: i.id,
        title: i.title,
        date: i.date,
        scheduledTime: i.scheduledTime,
      }));
    const seenIds = new Set<string>();
    for (const missed of notFoundTargets) {
      for (const match of findFuzzyItemCandidates(missed, candidatePool, 5)) {
        if (!seenIds.has(match.id)) {
          seenIds.add(match.id);
          suggestedCandidates.push(match);
        }
      }
    }
  }

  return {
    ok: updatedItems.length > 0 && notFoundTargets.length === 0,
    ...(updatedItems.length === 0 ? { errorCode: 'NO_MATCH_FOUND' } : {}),
    partial: status === 'partial',
    updatedCount: updatedItems.length,
    notFoundCount: notFoundTargets.length,
    notFoundTargets,
    ...(notFoundTargets.length > 0
      ? {
          suggestedCandidates: suggestedCandidates.slice(0, 5),
          hint: buildNoMatchRecoveryHint({
            entityLabel: 'missão',
            query: notFoundTargets.join(', '),
            suggestedCandidates,
          }),
        }
      : {}),
    conflicts: detectedConflicts,
    warnings,
    updatedItems,
  };
}

export function executeCompleteMetaItems(
  rawArgs: Record<string, unknown>,
  ctx: MetaToolsContext
): Record<string, unknown> {
  const parsed = completeMetaItemsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    const feedback = formatZodValidationError(
      'complete_meta_items',
      parsed.error,
      'Informe targetIds (array de IDs), titleMatch ou scopes válidos para concluir missões pendentes.'
    );
    ctx.ledger.recordToolCall({
      toolName: 'complete_meta_items',
      args: rawArgs,
      status: 'failed',
      requestedCount: 0,
      matchedCount: 0,
      appliedCount: 0,
      failedCount: 1,
      resolvedIds: [],
      failedIds: [],
      humanSummary: 'Parâmetros inválidos ao concluir missões no META.',
      warnings: [feedback.error],
    });
    return { ...feedback, completedItems: [] };
  }

  const { targetIds, titleMatch, scopes } = parsed.data;
  const idSet = new Set(targetIds || []);
  const titleNorm = titleMatch ? normalizeTitleForMatch(titleMatch) : '';

  const matched = ctx.workingItems.filter((item) => {
    if (item.completed) return false;
    if (idSet.size > 0 && idSet.has(item.id)) return true;
    if (titleNorm && normalizeTitleForMatch(item.title).includes(titleNorm)) {
      return matchesMetaScope(item, scopes, ctx.anchor);
    }
    if (idSet.size === 0 && !titleNorm) {
      return matchesMetaScope(item, scopes, ctx.anchor);
    }
    return false;
  });

  for (const item of matched) {
    item.completed = true;
    ctx.ledger.addAppOperation({
      action: 'complete_task',
      targetId: item.id,
      targetTitle: item.title,
      title: item.title,
    });
  }

  ctx.ledger.recordToolCall({
    toolName: 'complete_meta_items',
    args: parsed.data,
    status: matched.length > 0 ? 'applied' : 'noop',
    requestedCount: idSet.size || 1,
    matchedCount: matched.length,
    appliedCount: matched.length,
    failedCount: 0,
    resolvedIds: matched.map((m) => m.id),
    failedIds: [],
    scopes,
    humanSummary:
      matched.length > 0
        ? `${matched.length} missão(ões) marcada(s) como concluída(s) no META`
        : 'Nenhuma missão pendente encontrada para concluir',
    warnings: [],
  });

  const recoveryQuery = titleMatch || (targetIds && targetIds[0]) || '';
  const suggestedCandidates =
    matched.length === 0 && recoveryQuery
      ? findFuzzyItemCandidates(
          recoveryQuery,
          ctx.workingItems
            .filter((i) => !i.completed)
            .map((i) => ({
              id: i.id,
              title: i.title,
              date: i.date,
              scheduledTime: i.scheduledTime,
            })),
          5
        )
      : [];

  return {
    ok: true,
    completedCount: matched.length,
    ...(matched.length === 0 && recoveryQuery
      ? {
          errorCode: 'NO_MATCH_FOUND',
          suggestedCandidates,
          hint: buildNoMatchRecoveryHint({
            entityLabel: 'missão pendente',
            query: recoveryQuery,
            suggestedCandidates,
          }),
        }
      : {}),
    completedItems: matched.map((m) => ({ id: m.id, title: m.title })),
  };
}

export function executeDeleteMetaItems(
  rawArgs: Record<string, unknown>,
  ctx: MetaToolsContext
): Record<string, unknown> {
  const parsed = deleteMetaItemsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    const feedback = formatZodValidationError(
      'delete_meta_items',
      parsed.error,
      'Informe scopes válidos (today, overdue, future, all, date_range) e opcionalmente targetIds ou titleMatch.'
    );
    ctx.ledger.recordToolCall({
      toolName: 'delete_meta_items',
      args: rawArgs,
      status: 'failed',
      requestedCount: 0,
      matchedCount: 0,
      appliedCount: 0,
      failedCount: 1,
      resolvedIds: [],
      failedIds: [],
      humanSummary: 'Parâmetros inválidos ao excluir missões no META.',
      warnings: [feedback.error],
    });
    return { ...feedback, deletedItems: [] };
  }

  const { scopes, targetIds, titleMatch, includeHabits, startDate, endDate } =
    parsed.data;
  const idSet = new Set(targetIds || []);
  const titleNorm = titleMatch ? normalizeTitleForMatch(titleMatch) : '';

  const toDelete: OrionMetaItemSnapshot[] = [];
  const remaining: OrionMetaItemSnapshot[] = [];

  for (const item of ctx.workingItems) {
    const isHabitItem = Boolean(item.isHabit || item.kind === 'habit');
    if (isHabitItem && !includeHabits && !idSet.has(item.id)) {
      remaining.push(item);
      continue;
    }

    let match = false;
    if (idSet.size > 0) {
      match = idSet.has(item.id);
    } else {
      const inScope = matchesMetaScope(
        item,
        scopes,
        ctx.anchor,
        startDate,
        endDate
      );
      if (inScope) {
        match = titleNorm
          ? normalizeTitleForMatch(item.title).includes(titleNorm)
          : true;
      }
    }

    if (match) {
      toDelete.push(item);
    } else {
      remaining.push(item);
    }
  }

  // Mutate workingItems in-place so subsequent tool steps see the updated list
  ctx.workingItems.splice(0, ctx.workingItems.length, ...remaining);

  const deletedIds = toDelete.map((i) => i.id);
  const deletedTitles = toDelete.map((i) => i.title);
  const humanSummary = formatHumanScopeSummaryPtBr({
    scopes,
    anchor: ctx.anchor,
    startDate,
    endDate,
    entityLabel: 'missões',
  });

  ctx.ledger.recordMetaDeletion({
    deletedIds,
    deletedTitles,
    matchedCount: toDelete.length,
    scopes,
  });

  ctx.ledger.recordToolCall({
    toolName: 'delete_meta_items',
    args: parsed.data,
    status: toDelete.length > 0 ? 'applied' : 'noop',
    requestedCount: idSet.size || toDelete.length,
    matchedCount: toDelete.length,
    appliedCount: toDelete.length,
    failedCount: 0,
    resolvedIds: deletedIds,
    failedIds: [],
    scopes,
    humanSummary:
      toDelete.length > 0
        ? `${humanSummary}: ${toDelete.length} removida(s)`
        : `${humanSummary}: nenhuma missão encontrada`,
    warnings: [],
  });

  const recoveryQuery = titleMatch || (targetIds && targetIds[0]) || '';
  const suggestedCandidates =
    toDelete.length === 0 && recoveryQuery
      ? findFuzzyItemCandidates(
          recoveryQuery,
          ctx.workingItems
            .filter((i) => includeHabits || (!i.isHabit && i.kind !== 'habit'))
            .map((i) => ({
              id: i.id,
              title: i.title,
              date: i.date,
              scheduledTime: i.scheduledTime,
            })),
          5
        )
      : [];

  return {
    ok: true,
    scopes,
    matchedCount: toDelete.length,
    deletedCount: toDelete.length,
    ...(toDelete.length === 0 && recoveryQuery
      ? {
          errorCode: 'NO_MATCH_FOUND',
          suggestedCandidates,
          hint: buildNoMatchRecoveryHint({
            entityLabel: 'missão',
            query: recoveryQuery,
            suggestedCandidates,
          }),
        }
      : {}),
    remainingTodayCount: ctx.workingItems.filter(
      (i) =>
        !i.isHabit &&
        i.kind !== 'habit' &&
        classifyMetaDateBucket(i.date, ctx.anchor) === 'today'
    ).length,
    remainingOverdueCount: ctx.workingItems.filter(
      (i) =>
        !i.isHabit &&
        i.kind !== 'habit' &&
        classifyMetaDateBucket(i.date, ctx.anchor) === 'overdue'
    ).length,
    deletedItems: toDelete.map((i) => ({
      id: i.id,
      title: i.title,
      date: i.date,
    })),
  };
}
