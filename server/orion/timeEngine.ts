import { DateTime } from 'luxon';

export const DEFAULT_ORION_TIMEZONE = 'America/Sao_Paulo';

export interface OrionTemporalAnchor {
  timezone: string;
  nowIso: string;
  todayDate: string; // YYYY-MM-DD
  tomorrowDate: string; // YYYY-MM-DD
  yesterdayDate: string; // YYYY-MM-DD
  currentTimeHm: string; // HH:mm
  currentMinutesOfDay: number;
  weekdayPtBr: string;
  humanDatePtBr: string; // DD/MM
  humanFullDatePtBr: string; // DD/MM/YYYY
}

export interface ResolvedTimeWindow {
  anchorDate: string; // YYYY-MM-DD of start
  endDate: string; // YYYY-MM-DD of end (D+1 when crossing midnight)
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  startIso: string;
  endIso: string;
  durationMinutes: number;
  rolloverNextDay: boolean;
}

const WEEKDAYS_PT_BR: Record<number, string> = {
  1: 'segunda-feira',
  2: 'terça-feira',
  3: 'quarta-feira',
  4: 'quinta-feira',
  5: 'sexta-feira',
  6: 'sábado',
  7: 'domingo',
};

export function normalizeTimezone(tz?: string | null): string {
  if (!tz || typeof tz !== 'string' || !tz.trim()) {
    return DEFAULT_ORION_TIMEZONE;
  }
  const candidate = tz.trim();
  const probe = DateTime.now().setZone(candidate);
  return probe.isValid ? candidate : DEFAULT_ORION_TIMEZONE;
}

export function buildTemporalAnchor(
  referenceNow?: string | Date | number | null,
  timezone?: string | null
): OrionTemporalAnchor {
  const zone = normalizeTimezone(timezone);
  let dt: DateTime;

  if (referenceNow instanceof Date) {
    dt = DateTime.fromJSDate(referenceNow, { zone });
  } else if (typeof referenceNow === 'number') {
    dt = DateTime.fromMillis(referenceNow, { zone });
  } else if (typeof referenceNow === 'string' && referenceNow.trim()) {
    const raw = referenceNow.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      dt = DateTime.fromISO(`${raw}T12:00:00`, { zone });
    } else {
      dt = DateTime.fromISO(raw, { zone });
    }
  } else {
    dt = DateTime.now().setZone(zone);
  }

  if (!dt.isValid) {
    dt = DateTime.now().setZone(zone);
  }

  const todayDate = dt.toFormat('yyyy-MM-dd');
  const tomorrowDate = dt.plus({ days: 1 }).toFormat('yyyy-MM-dd');
  const yesterdayDate = dt.minus({ days: 1 }).toFormat('yyyy-MM-dd');
  const currentTimeHm = dt.toFormat('HH:mm');
  const currentMinutesOfDay = dt.hour * 60 + dt.minute;

  return {
    timezone: zone,
    nowIso: dt.toISO() || `${todayDate}T${currentTimeHm}:00-03:00`,
    todayDate,
    tomorrowDate,
    yesterdayDate,
    currentTimeHm,
    currentMinutesOfDay,
    weekdayPtBr: WEEKDAYS_PT_BR[dt.weekday] || 'hoje',
    humanDatePtBr: dt.toFormat('dd/MM'),
    humanFullDatePtBr: dt.toFormat('dd/MM/yyyy'),
  };
}

export function parseHmToMinutes(hm: string): { hour: number; minute: number; totalMinutes: number } | null {
  if (!hm || typeof hm !== 'string') return null;
  const cleaned = hm.trim().replace(/h$/i, ':00').replace(/h(\d{2})$/i, ':$1');
  const match = cleaned.match(/^(\d{1,2})(?::(\d{2}))?$/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = match[2] !== undefined ? Number(match[2]) : 0;
  if (hour === 24 && minute === 0) {
    return { hour: 0, minute: 0, totalMinutes: 0 };
  }
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { hour, minute, totalMinutes: hour * 60 + minute };
}

export function formatMinutesToHm(totalMinutes: number): string {
  const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const hour = Math.floor(normalized / 60);
  const minute = normalized % 60;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/**
 * Resolves a time window (startTime -> endTime) anchored to an operational session.
 *
 * Key R7 Invariants:
 * 1. If endTime <= startTime (e.g., 23:04 -> 01:30 or 21:00 -> 02:00), endDate is automatically D+1 (rolloverNextDay = true),
 *    NEVER landing in the past or yielding negative duration.
 * 2. If a sub-block or break occurs at 00:00..05:59 (e.g., 00:40 break) inside an active late-night session
 *    (session started >= 18:00 on day D or current anchor time is >= 18:00 on day D and requested Date is still D),
 *    the sub-block's anchorDate automatically advances to D+1 so it never regresses 23 hours into the past on day D!
 */
export function resolveTimeWindow(params: {
  baseDate?: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime?: string; // HH:mm
  durationMinutes?: number;
  anchor: OrionTemporalAnchor;
  sessionStartMinutes?: number; // e.g., 23*60+4 when scheduling an overnight session
  sessionBaseDate?: string; // YYYY-MM-DD of the session start
}): ResolvedTimeWindow {
  const zone = normalizeTimezone(params.anchor.timezone);
  const baseDateRaw =
    params.baseDate && /^\d{4}-\d{2}-\d{2}$/.test(params.baseDate.trim())
      ? params.baseDate.trim()
      : params.anchor.todayDate;

  const parsedStart = parseHmToMinutes(params.startTime) ?? {
    hour: Math.floor(params.anchor.currentMinutesOfDay / 60),
    minute: params.anchor.currentMinutesOfDay % 60,
    totalMinutes: params.anchor.currentMinutesOfDay,
  };

  let baseDt = DateTime.fromISO(baseDateRaw, { zone }).startOf('day');
  if (!baseDt.isValid) {
    baseDt = DateTime.fromISO(params.anchor.todayDate, { zone }).startOf('day');
  }

  // R7 Overnight Sub-Block Guard:
  // Suppose the user says at 23:04 on Day D: "cria um bloco de foco até 01:30 e pausa às 00:40"
  // Or a session starts at 21:00 on Day D and has a break at 00:40.
  // If the block's startTime is in early morning (00:00..05:59) and either:
  //   (a) sessionStartMinutes >= 18:00 (1080) and baseDateRaw === (sessionBaseDate || anchor.todayDate), OR
  //   (b) baseDateRaw === anchor.todayDate and anchor.currentMinutesOfDay >= 18:00 (1080),
  // then 00:40 belongs to D+1 (tomorrowDate), NOT 00:40 of the morning that already passed 22 hours ago!
  const effectiveSessionBaseDate = params.sessionBaseDate || params.anchor.todayDate;
  const isEarlyMorningHour = parsedStart.totalMinutes < 6 * 60; // 00:00 .. 05:59
  const isLateNightSessionContext =
    (typeof params.sessionStartMinutes === 'number' && params.sessionStartMinutes >= 18 * 60) ||
    (baseDateRaw === params.anchor.todayDate &&
      (params.anchor.currentMinutesOfDay >= 18 * 60 ||
        parsedStart.totalMinutes + 15 < params.anchor.currentMinutesOfDay));

  let shiftedStartToNextDay = false;
  if (
    isEarlyMorningHour &&
    isLateNightSessionContext &&
    baseDateRaw === effectiveSessionBaseDate
  ) {
    baseDt = baseDt.plus({ days: 1 });
    shiftedStartToNextDay = true;
  }

  const startDt = baseDt.set({
    hour: parsedStart.hour,
    minute: parsedStart.minute,
    second: 0,
    millisecond: 0,
  });

  let endDt: DateTime;
  let rolloverNextDay = shiftedStartToNextDay;
  let durationMinutes: number;

  const parsedEnd = params.endTime ? parseHmToMinutes(params.endTime) : null;
  if (parsedEnd) {
    if (parsedEnd.totalMinutes <= parsedStart.totalMinutes) {
      // Crosses midnight into D+1
      endDt = baseDt.plus({ days: 1 }).set({
        hour: parsedEnd.hour,
        minute: parsedEnd.minute,
        second: 0,
        millisecond: 0,
      });
      rolloverNextDay = true;
      durationMinutes = 1440 - parsedStart.totalMinutes + parsedEnd.totalMinutes;
    } else {
      endDt = baseDt.set({
        hour: parsedEnd.hour,
        minute: parsedEnd.minute,
        second: 0,
        millisecond: 0,
      });
      durationMinutes = parsedEnd.totalMinutes - parsedStart.totalMinutes;
    }
  } else {
    durationMinutes =
      typeof params.durationMinutes === 'number' && params.durationMinutes > 0
        ? Math.round(params.durationMinutes)
        : 60;
    endDt = startDt.plus({ minutes: durationMinutes });
    if (endDt.toFormat('yyyy-MM-dd') !== startDt.toFormat('yyyy-MM-dd')) {
      rolloverNextDay = true;
    }
  }

  const anchorDate = startDt.toFormat('yyyy-MM-dd');
  const endDate = endDt.toFormat('yyyy-MM-dd');
  const startTime = startDt.toFormat('HH:mm');
  const endTime = endDt.toFormat('HH:mm');

  return {
    anchorDate,
    endDate,
    startTime,
    endTime,
    startIso: startDt.toISO() || `${anchorDate}T${startTime}:00-03:00`,
    endIso: endDt.toISO() || `${endDate}T${endTime}:00-03:00`,
    durationMinutes: Math.max(5, durationMinutes),
    rolloverNextDay,
  };
}

/**
 * Classifies an item date (YYYY-MM-DD) relative to the user's current anchor date in IANA timezone.
 */
export function classifyMetaDateBucket(
  itemDate: string | undefined | null,
  anchor: OrionTemporalAnchor
): 'today' | 'overdue' | 'future' | 'unscheduled' {
  if (!itemDate || !/^\d{4}-\d{2}-\d{2}$/.test(itemDate.trim())) {
    return 'unscheduled';
  }
  const normalized = itemDate.trim();
  if (normalized === anchor.todayDate) return 'today';
  if (normalized < anchor.todayDate) return 'overdue';
  return 'future';
}

/**
 * Classifies a calendar event's date/time relative to the user's IANA timezone anchor.
 */
export function classifyCalendarEventBucket(
  event: { startIso?: string; date?: string },
  anchor: OrionTemporalAnchor
): 'today' | 'past' | 'future' {
  const zone = normalizeTimezone(anchor.timezone);
  let eventDate = event.date && /^\d{4}-\d{2}-\d{2}$/.test(event.date) ? event.date : '';

  if (!eventDate && event.startIso) {
    const dt = DateTime.fromISO(event.startIso, { zone });
    if (dt.isValid) {
      eventDate = dt.toFormat('yyyy-MM-dd');
    } else if (/^\d{4}-\d{2}-\d{2}/.test(event.startIso)) {
      eventDate = event.startIso.slice(0, 10);
    }
  }

  if (!eventDate || eventDate === anchor.todayDate) {
    return 'today';
  }
  if (eventDate < anchor.todayDate) {
    return 'past';
  }
  return 'future';
}

/**
 * Formats date scopes into clean, human-readable Portuguese without ever leaking
 * epoch boundaries like "1970-01-01" or internal tokens like "auto_resolved_range".
 */
export function formatHumanScopeSummaryPtBr(params: {
  scopes: string[];
  anchor: OrionTemporalAnchor;
  startDate?: string;
  endDate?: string;
  entityLabel: 'missões' | 'eventos';
}): string {
  const uniqueScopes = Array.from(new Set(params.scopes));
  const hasToday = uniqueScopes.includes('today');
  const hasPastOrOverdue =
    uniqueScopes.includes('overdue') || uniqueScopes.includes('past');
  const hasFuture = uniqueScopes.includes('future');
  const hasAll = uniqueScopes.includes('all');

  if (hasAll || (hasToday && hasPastOrOverdue && hasFuture)) {
    return `Limpeza completa de ${params.entityLabel}`;
  }
  if (hasToday && hasPastOrOverdue) {
    return `Limpeza de ${params.entityLabel} de hoje (${params.anchor.humanDatePtBr}) e anteriores`;
  }
  if (hasPastOrOverdue) {
    return `Limpeza de ${params.entityLabel} anteriores a ${params.anchor.humanDatePtBr}`;
  }
  if (hasToday) {
    return `Limpeza de ${params.entityLabel} de hoje (${params.anchor.humanDatePtBr})`;
  }
  if (hasFuture) {
    return `Limpeza de ${params.entityLabel} futuros a partir de ${params.anchor.humanDatePtBr}`;
  }
  if (params.startDate && params.endDate) {
    const startClean =
      params.startDate <= '1975-01-01'
        ? null
        : formatIsoDateToPtBr(params.startDate);
    const endClean = formatIsoDateToPtBr(params.endDate);
    if (!startClean) {
      return `Limpeza de ${params.entityLabel} anteriores a ${endClean}`;
    }
    if (startClean === endClean) {
      return `Limpeza de ${params.entityLabel} de ${startClean}`;
    }
    return `Limpeza de ${params.entityLabel} de ${startClean} a ${endClean}`;
  }
  return `Atualização de ${params.entityLabel}`;
}

export function formatIsoDateToPtBr(isoDate: string): string {
  const match = isoDate.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return isoDate;
  return `${match[3]}/${match[2]}`;
}
