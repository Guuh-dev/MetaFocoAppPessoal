import { parseHmToMinutes } from './timeEngine';
import type {
  OrionCalendarEventSnapshot,
  OrionMetaItemSnapshot,
} from './types';

export interface ConflictCandidate {
  title: string;
  date?: string;
  startTime?: string;
  endTime?: string;
  durationMinutes?: number;
  surface?: 'meta' | 'calendar' | 'proposal';
}

export interface ScheduleConflict {
  source: 'meta' | 'calendar';
  id: string;
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  overlapMinutes: number;
  candidateTitle: string;
  candidateStartTime: string;
  candidateEndTime: string;
}

interface TimeInterval {
  startMin: number;
  endMin: number;
  startTime: string;
  endTime: string;
}

function normalizeTitleKey(value: string): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function formatMinutesAsHm(totalMinutes: number): string {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  const hh = Math.floor(normalized / 60);
  const mm = normalized % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function toTimeInterval(params: {
  startTime?: string;
  endTime?: string;
  durationMinutes?: number;
}): TimeInterval | null {
  if (!params.startTime) return null;
  const startParsed = parseHmToMinutes(params.startTime);
  if (!startParsed) return null;

  const startMin = startParsed.totalMinutes;
  let endMin: number;

  if (params.endTime) {
    const endParsed = parseHmToMinutes(params.endTime);
    if (endParsed) {
      endMin = endParsed.totalMinutes;
      if (endMin <= startMin) {
        endMin += 1440;
      }
    } else {
      const dur =
        typeof params.durationMinutes === 'number' && params.durationMinutes > 0
          ? params.durationMinutes
          : 50;
      endMin = startMin + dur;
    }
  } else {
    const dur =
      typeof params.durationMinutes === 'number' && params.durationMinutes > 0
        ? params.durationMinutes
        : 50;
    endMin = startMin + dur;
  }

  return {
    startMin,
    endMin,
    startTime: formatMinutesAsHm(startMin),
    endTime: formatMinutesAsHm(endMin),
  };
}

function computeOverlapMinutes(a: TimeInterval, b: TimeInterval): number {
  const overlapStart = Math.max(a.startMin, b.startMin);
  const overlapEnd = Math.min(a.endMin, b.endMin);
  return Math.max(0, overlapEnd - overlapStart);
}

function isSameTitleExactMirror(params: {
  candidateTitle: string;
  existingTitle: string;
  candidateStart: string;
  existingStart: string;
  candidateSurface?: 'meta' | 'calendar' | 'proposal';
  existingSource: 'meta' | 'calendar';
}): boolean {
  if (
    !params.candidateSurface ||
    params.candidateSurface === 'proposal' ||
    params.candidateSurface === params.existingSource
  ) {
    return false;
  }
  const candKey = normalizeTitleKey(params.candidateTitle);
  const existKey = normalizeTitleKey(params.existingTitle);
  if (!candKey || !existKey) return false;
  return (
    candKey === existKey &&
    params.candidateStart === params.existingStart
  );
}

export function detectScheduleConflicts(params: {
  candidate: ConflictCandidate;
  metaItems?: OrionMetaItemSnapshot[];
  calendarEvents?: OrionCalendarEventSnapshot[];
  excludeMetaIds?: string[];
  excludeCalendarIds?: string[];
}): ScheduleConflict[] {
  const { candidate } = params;
  if (!candidate.date || !candidate.startTime) {
    return [];
  }

  const candInterval = toTimeInterval({
    startTime: candidate.startTime,
    endTime: candidate.endTime,
    durationMinutes: candidate.durationMinutes,
  });
  if (!candInterval) return [];

  const excludeMetaSet = new Set(params.excludeMetaIds || []);
  const excludeCalSet = new Set(params.excludeCalendarIds || []);
  const conflicts: ScheduleConflict[] = [];

  for (const item of params.metaItems || []) {
    if (excludeMetaSet.has(item.id)) continue;
    if (item.completed) continue;
    if (item.isHabit || item.kind === 'habit') continue;
    if (!item.date || item.date !== candidate.date) continue;
    if (!item.scheduledTime) continue;

    const itemInterval = toTimeInterval({
      startTime: item.scheduledTime,
      endTime: item.endTime,
      durationMinutes: item.durationMinutes,
    });
    if (!itemInterval) continue;

    if (
      isSameTitleExactMirror({
        candidateTitle: candidate.title,
        existingTitle: item.title,
        candidateStart: candInterval.startTime,
        existingStart: itemInterval.startTime,
        candidateSurface: candidate.surface,
        existingSource: 'meta',
      })
    ) {
      continue;
    }

    const overlapMinutes = computeOverlapMinutes(candInterval, itemInterval);
    if (overlapMinutes > 0) {
      conflicts.push({
        source: 'meta',
        id: item.id,
        title: item.title,
        date: item.date,
        startTime: itemInterval.startTime,
        endTime: itemInterval.endTime,
        overlapMinutes,
        candidateTitle: candidate.title,
        candidateStartTime: candInterval.startTime,
        candidateEndTime: candInterval.endTime,
      });
    }
  }

  for (const ev of params.calendarEvents || []) {
    if (excludeCalSet.has(ev.id)) continue;
    if (ev.isAllDay) continue;
    if (!ev.date || ev.date !== candidate.date) continue;
    if (!ev.startTime) continue;

    const evInterval = toTimeInterval({
      startTime: ev.startTime,
      endTime: ev.endTime,
      durationMinutes: 60,
    });
    if (!evInterval) continue;

    if (
      isSameTitleExactMirror({
        candidateTitle: candidate.title,
        existingTitle: ev.summary,
        candidateStart: candInterval.startTime,
        existingStart: evInterval.startTime,
        candidateSurface: candidate.surface,
        existingSource: 'calendar',
      })
    ) {
      continue;
    }

    const overlapMinutes = computeOverlapMinutes(candInterval, evInterval);
    if (overlapMinutes > 0) {
      conflicts.push({
        source: 'calendar',
        id: ev.id,
        title: ev.summary,
        date: ev.date,
        startTime: evInterval.startTime,
        endTime: evInterval.endTime,
        overlapMinutes,
        candidateTitle: candidate.title,
        candidateStartTime: candInterval.startTime,
        candidateEndTime: candInterval.endTime,
      });
    }
  }

  return conflicts;
}

export function formatConflictWarningPtBr(conflict: ScheduleConflict): string {
  const sourceLabel =
    conflict.source === 'calendar' ? 'Google Calendar' : 'META';
  return `Conflito de horário (${conflict.overlapMinutes} min): "${conflict.candidateTitle}" (${conflict.candidateStartTime}–${conflict.candidateEndTime}) sobrepõe "${conflict.title}" (${conflict.startTime}–${conflict.endTime}) no ${sourceLabel}.`;
}

export function detectActiveDayConflicts(params: {
  date: string;
  metaItems: OrionMetaItemSnapshot[];
  calendarEvents: OrionCalendarEventSnapshot[];
}): ScheduleConflict[] {
  const todayMeta = params.metaItems.filter(
    (item) =>
      !item.completed &&
      !item.isHabit &&
      item.kind !== 'habit' &&
      item.date === params.date &&
      Boolean(item.scheduledTime)
  );
  const seenPairs = new Set<string>();
  const conflicts: ScheduleConflict[] = [];

  for (const item of todayMeta) {
    const found = detectScheduleConflicts({
      candidate: {
        title: item.title,
        date: item.date,
        startTime: item.scheduledTime,
        endTime: item.endTime,
        durationMinutes: item.durationMinutes,
        surface: 'meta',
      },
      metaItems: todayMeta,
      calendarEvents: params.calendarEvents,
      excludeMetaIds: [item.id],
    });

    for (const c of found) {
      const pairKey = [item.id, `${c.source}:${c.id}`].sort().join('|');
      if (seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);
      conflicts.push(c);
    }
  }

  return conflicts;
}
