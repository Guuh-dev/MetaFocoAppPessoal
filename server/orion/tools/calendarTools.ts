import {
  detectScheduleConflicts,
  formatConflictWarningPtBr,
  type ScheduleConflict,
} from '../conflictDetector';
import type { ExecutionLedger } from '../executionLedger';
import { sanitizeCanonicalTitle } from '../planLinter';
import {
  classifyCalendarEventBucket,
  formatHumanScopeSummaryPtBr,
  parseHmToMinutes,
  resolveTimeWindow,
  type OrionTemporalAnchor,
} from '../timeEngine';
import {
  buildNoMatchRecoveryHint,
  findFuzzyItemCandidates,
  formatZodValidationError,
} from '../toolFeedback';
import type {
  CalendarEventScope,
  OrionCalendarEventSnapshot,
  OrionMetaItemSnapshot,
} from '../types';
import {
  createCalendarEventsSchema,
  deleteCalendarEventsSchema,
  listCalendarEventsSchema,
} from './schemas';

export interface CalendarAdapterDeleteResult {
  deletedIds: string[];
  failedIds: string[];
}

export interface CalendarServiceAdapter {
  listEvents?: (params: {
    scopes: CalendarEventScope[];
    anchor: OrionTemporalAnchor;
  }) => Promise<OrionCalendarEventSnapshot[]>;
  createEvents?: (
    events: Array<{
      title: string;
      startIso: string;
      endIso: string;
      date: string;
      startTime: string;
      endTime: string;
      description?: string;
    }>
  ) => Promise<OrionCalendarEventSnapshot[]>;
  deleteEventsByIds?: (
    eventIds: string[]
  ) => Promise<CalendarAdapterDeleteResult>;
}

export interface CalendarToolsContext {
  workingEvents: OrionCalendarEventSnapshot[];
  workingItems?: OrionMetaItemSnapshot[];
  anchor: OrionTemporalAnchor;
  ledger: ExecutionLedger;
  adapter?: CalendarServiceAdapter;
}

function normalizeTitleForMatch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function matchesCalendarScope(
  event: OrionCalendarEventSnapshot,
  scopes: CalendarEventScope[],
  anchor: OrionTemporalAnchor,
  startDate?: string,
  endDate?: string
): boolean {
  if (scopes.includes('all')) return true;
  const bucket = classifyCalendarEventBucket(event, anchor);

  for (const scope of scopes) {
    if (scope === 'today' && bucket === 'today') return true;
    if (scope === 'past' && bucket === 'past') return true;
    if (scope === 'future' && bucket === 'future') return true;
    if (scope === 'date_range' && event.date) {
      const gteStart = !startDate || event.date >= startDate;
      const lteEnd = !endDate || event.date <= endDate;
      if (gteStart && lteEnd) return true;
    }
  }
  return false;
}

export async function executeListCalendarEvents(
  rawArgs: Record<string, unknown>,
  ctx: CalendarToolsContext
): Promise<Record<string, unknown>> {
  const parsed = listCalendarEventsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    const feedback = formatZodValidationError(
      'list_calendar_events',
      parsed.error,
      'Informe scopes válidos (today, past, future, all, date_range) e opcionalmente titleQuery, startDate, endDate.'
    );
    ctx.ledger.recordToolCall({
      toolName: 'list_calendar_events',
      args: rawArgs,
      status: 'failed',
      requestedCount: 0,
      matchedCount: 0,
      appliedCount: 0,
      failedCount: 1,
      resolvedIds: [],
      failedIds: [],
      humanSummary: 'Parâmetros inválidos ao listar eventos do Google Calendar.',
      warnings: [feedback.error],
    });
    return { ...feedback, events: [] };
  }

  const { scopes, titleQuery, startDate, endDate } = parsed.data;
  if (ctx.adapter?.listEvents) {
    try {
      const remoteEvents = await ctx.adapter.listEvents({
        scopes,
        anchor: ctx.anchor,
      });
      // Merge any newly fetched events into workingEvents by ID
      const existingIds = new Set(ctx.workingEvents.map((e) => e.id));
      for (const rev of remoteEvents) {
        if (!existingIds.has(rev.id)) {
          ctx.workingEvents.push(rev);
          existingIds.add(rev.id);
        }
      }
    } catch (err) {
      ctx.ledger.addWarning(
        `Aviso ao consultar Google Calendar: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  const queryNorm = titleQuery ? normalizeTitleForMatch(titleQuery) : '';
  const matched = ctx.workingEvents.filter((ev) => {
    if (!matchesCalendarScope(ev, scopes, ctx.anchor, startDate, endDate)) {
      return false;
    }
    if (queryNorm && !normalizeTitleForMatch(ev.summary).includes(queryNorm)) {
      return false;
    }
    return true;
  });

  ctx.ledger.recordToolCall({
    toolName: 'list_calendar_events',
    args: parsed.data,
    status: 'read',
    requestedCount: matched.length,
    matchedCount: matched.length,
    appliedCount: matched.length,
    failedCount: 0,
    resolvedIds: matched.map((e) => e.id),
    failedIds: [],
    scopes,
    humanSummary: `${matched.length} evento(s) consultado(s) no Google Calendar`,
    warnings: [],
  });

  return {
    ok: true,
    count: matched.length,
    scopes,
    events: matched.map((ev) => ({
      id: ev.id,
      title: ev.summary,
      date: ev.date,
      startTime: ev.startTime,
      endTime: ev.endTime,
      startIso: ev.startIso,
      endIso: ev.endIso,
      bucket: classifyCalendarEventBucket(ev, ctx.anchor),
    })),
  };
}

export async function executeCreateCalendarEvents(
  rawArgs: Record<string, unknown>,
  ctx: CalendarToolsContext
): Promise<Record<string, unknown>> {
  const parsed = createCalendarEventsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    const feedback = formatZodValidationError(
      'create_calendar_events',
      parsed.error,
      'Envie events: [{ title, startTime ("HH:mm"), date? ("YYYY-MM-DD"), endTime?, durationMinutes? }] com pelo menos 1 evento.'
    );
    ctx.ledger.recordToolCall({
      toolName: 'create_calendar_events',
      args: rawArgs,
      status: 'failed',
      requestedCount: 0,
      matchedCount: 0,
      appliedCount: 0,
      failedCount: 1,
      resolvedIds: [],
      failedIds: [],
      humanSummary: 'Parâmetros inválidos ao criar eventos no Google Calendar.',
      warnings: [feedback.error],
    });
    return { ...feedback, createdEvents: [] };
  }

  const { events } = parsed.data;
  let sessionStartMinutes: number | undefined;
  let sessionBaseDate: string | undefined;
  for (const ev of events) {
    const hm = parseHmToMinutes(ev.startTime);
    if (hm && sessionStartMinutes === undefined) {
      sessionStartMinutes = hm.totalMinutes;
      sessionBaseDate = ev.date || ctx.anchor.todayDate;
    }
  }

  const normalizedInputs = events.map((ev, idx) => {
    const win = resolveTimeWindow({
      baseDate: ev.date,
      startTime: ev.startTime,
      endTime: ev.endTime,
      durationMinutes: ev.durationMinutes,
      anchor: ctx.anchor,
      sessionStartMinutes,
      sessionBaseDate,
    });
    const cleanTitle = sanitizeCanonicalTitle(ev.title);
    return {
      id: `cal-${Date.now()}-${idx + 1}`,
      title: cleanTitle,
      date: win.anchorDate,
      startTime: win.startTime,
      endTime: win.endTime,
      startIso: win.startIso,
      endIso: win.endIso,
      description: ev.description,
      rolloverNextDay: win.rolloverNextDay,
    };
  });

  const detectedConflicts: ScheduleConflict[] = [];
  for (const ev of normalizedInputs) {
    const conflicts = detectScheduleConflicts({
      candidate: {
        title: ev.title,
        date: ev.date,
        startTime: ev.startTime,
        endTime: ev.endTime,
        surface: 'calendar',
      },
      metaItems: ctx.workingItems,
      calendarEvents: ctx.workingEvents,
    });
    detectedConflicts.push(...conflicts);
  }

  let createdSnapshots: OrionCalendarEventSnapshot[] = [];
  if (ctx.adapter?.createEvents) {
    createdSnapshots = await ctx.adapter.createEvents(normalizedInputs);
  } else {
    createdSnapshots = normalizedInputs.map((ev) => ({
      id: ev.id,
      summary: ev.title,
      description: ev.description,
      startIso: ev.startIso,
      endIso: ev.endIso,
      date: ev.date,
      startTime: ev.startTime,
      endTime: ev.endTime,
    }));
  }

  ctx.workingEvents.push(...createdSnapshots);

  const humanSummary =
    createdSnapshots.length === 1
      ? `Agendamento no Google Calendar: ${createdSnapshots[0].summary} (${createdSnapshots[0].startTime}–${createdSnapshots[0].endTime})`
      : `${createdSnapshots.length} eventos agendados no Google Calendar`;

  const conflictWarnings = detectedConflicts.map(formatConflictWarningPtBr);

  ctx.ledger.recordCalendarCreation({
    events: normalizedInputs,
    humanSummary,
  });

  ctx.ledger.recordToolCall({
    toolName: 'create_calendar_events',
    args: parsed.data,
    status: createdSnapshots.length > 0 ? 'applied' : 'noop',
    requestedCount: events.length,
    matchedCount: createdSnapshots.length,
    appliedCount: createdSnapshots.length,
    failedCount: 0,
    resolvedIds: createdSnapshots.map((e) => e.id),
    failedIds: [],
    humanSummary,
    warnings: conflictWarnings,
  });

  return {
    ok: true,
    createdCount: createdSnapshots.length,
    conflicts: detectedConflicts,
    warnings: conflictWarnings,
    createdEvents: normalizedInputs,
  };
}

export async function executeDeleteCalendarEvents(
  rawArgs: Record<string, unknown>,
  ctx: CalendarToolsContext
): Promise<Record<string, unknown>> {
  const parsed = deleteCalendarEventsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    const feedback = formatZodValidationError(
      'delete_calendar_events',
      parsed.error,
      'Informe scopes válidos (today, past, future, all, date_range) e opcionalmente targetIds ou titleMatch.'
    );
    ctx.ledger.recordToolCall({
      toolName: 'delete_calendar_events',
      args: rawArgs,
      status: 'failed',
      requestedCount: 0,
      matchedCount: 0,
      appliedCount: 0,
      failedCount: 1,
      resolvedIds: [],
      failedIds: [],
      humanSummary: 'Parâmetros inválidos ao excluir eventos do Google Calendar.',
      warnings: [feedback.error],
    });
    return { ...feedback, deletedEvents: [] };
  }

  const { scopes, targetIds, titleMatch, startDate, endDate } = parsed.data;

  // Ensure workingEvents is populated if an adapter with listEvents is wired
  if (ctx.adapter?.listEvents) {
    try {
      const remoteEvents = await ctx.adapter.listEvents({
        scopes,
        anchor: ctx.anchor,
      });
      const existingIds = new Set(ctx.workingEvents.map((e) => e.id));
      for (const rev of remoteEvents) {
        if (!existingIds.has(rev.id)) {
          ctx.workingEvents.push(rev);
          existingIds.add(rev.id);
        }
      }
    } catch (err) {
      ctx.ledger.addWarning(
        `Aviso ao listar eventos para exclusão: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  const idSet = new Set(targetIds || []);
  const titleNorm = titleMatch ? normalizeTitleForMatch(titleMatch) : '';

  const matchedEvents = ctx.workingEvents.filter((ev) => {
    if (
      ev.canEdit === false ||
      ev.eventType === 'birthday' ||
      ev.eventType === 'fromGmail'
    ) {
      return false;
    }
    if (idSet.size > 0) return idSet.has(ev.id);
    const inScope = matchesCalendarScope(
      ev,
      scopes,
      ctx.anchor,
      startDate,
      endDate
    );
    if (!inScope) return false;
    if (titleNorm) {
      return normalizeTitleForMatch(ev.summary).includes(titleNorm);
    }
    return true;
  });

  const matchedIds = matchedEvents.map((e) => e.id);
  let deletedIds: string[] = [];
  let failedIds: string[] = [];

  if (matchedIds.length > 0) {
    if (ctx.adapter?.deleteEventsByIds) {
      const res = await ctx.adapter.deleteEventsByIds(matchedIds);
      deletedIds = res.deletedIds;
      failedIds = res.failedIds;
    } else {
      deletedIds = [...matchedIds];
      failedIds = [];
    }
  }

  const deletedIdSet = new Set(deletedIds);
  const deletedEvents = matchedEvents.filter((e) => deletedIdSet.has(e.id));
  const remainingEvents = ctx.workingEvents.filter(
    (e) => !deletedIdSet.has(e.id)
  );
  ctx.workingEvents.splice(0, ctx.workingEvents.length, ...remainingEvents);

  const baseHumanSummary = formatHumanScopeSummaryPtBr({
    scopes,
    anchor: ctx.anchor,
    startDate,
    endDate,
    entityLabel: 'eventos',
  });

  let status: 'applied' | 'partial' | 'noop' | 'failed' = 'noop';
  if (matchedEvents.length === 0) {
    status = 'noop';
  } else if (deletedIds.length === matchedEvents.length && failedIds.length === 0) {
    status = 'applied';
  } else if (deletedIds.length > 0 && failedIds.length > 0) {
    status = 'partial';
  } else {
    status = 'failed';
  }

  const detailedSummary =
    matchedEvents.length === 0
      ? `${baseHumanSummary}: nenhum evento encontrado`
      : failedIds.length === 0
        ? `${baseHumanSummary}: ${deletedIds.length} removido(s)`
        : `${baseHumanSummary}: ${deletedIds.length} de ${matchedEvents.length} removido(s) (${failedIds.length} falharam)`;

  const warnings: string[] = [];
  if (failedIds.length > 0) {
    warnings.push(
      `Exclusão parcial no Google Calendar: ${deletedIds.length} de ${matchedEvents.length} eventos removidos (${failedIds.length} falharam).`
    );
  }

  ctx.ledger.recordCalendarDeletion({
    deletedIds,
    deletedTitles: deletedEvents.map((e) => e.summary),
    deletedEvents: deletedEvents.map((e) => ({
      id: e.id,
      title: e.summary,
      date: e.date,
      startTime: e.isAllDay ? 'Dia todo' : e.startTime,
      calendarId: e.calendarId,
      accountEmail: e.accountEmail,
    })),
    matchedCount: matchedEvents.length,
    failedCount: failedIds.length,
    scopes,
    humanSummary: detailedSummary,
  });

  ctx.ledger.recordToolCall({
    toolName: 'delete_calendar_events',
    args: parsed.data,
    status,
    requestedCount: matchedEvents.length,
    matchedCount: matchedEvents.length,
    appliedCount: deletedIds.length,
    failedCount: failedIds.length,
    resolvedIds: deletedIds,
    failedIds,
    scopes,
    humanSummary: detailedSummary,
    warnings,
  });

  const recoveryQuery = titleMatch || (targetIds && targetIds[0]) || '';
  const suggestedCandidates =
    matchedEvents.length === 0 && recoveryQuery
      ? findFuzzyItemCandidates(
          recoveryQuery,
          ctx.workingEvents
            .filter(
              (ev) =>
                ev.canEdit !== false &&
                ev.eventType !== 'birthday' &&
                ev.eventType !== 'fromGmail'
            )
            .map((ev) => ({
              id: ev.id,
              title: ev.summary,
              date: ev.date,
              scheduledTime: ev.startTime,
            })),
          5
        )
      : [];

  return {
    ok: failedIds.length === 0,
    partial: status === 'partial',
    scopes,
    matchedCount: matchedEvents.length,
    deletedCount: deletedIds.length,
    failedCount: failedIds.length,
    humanSummary: detailedSummary,
    ...(matchedEvents.length === 0 && recoveryQuery
      ? {
          errorCode: 'NO_MATCH_FOUND',
          suggestedCandidates,
          hint: buildNoMatchRecoveryHint({
            entityLabel: 'evento editável no Google Calendar',
            query: recoveryQuery,
            suggestedCandidates,
          }),
        }
      : {}),
    deletedEvents: deletedEvents.map((e) => ({
      id: e.id,
      title: e.summary,
      date: e.date,
    })),
    failedIds,
  };
}
