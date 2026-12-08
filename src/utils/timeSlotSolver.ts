import { addDaysISO } from './metaEngine';

export interface BusyInterval {
  date: string;
  startTime?: string;
  durationMin?: number;
  endTime?: string;
  title?: string;
}

export interface SolvedTimeSlot {
  index: number;
  date: string;
  start: string;
  end: string;
  durationMin: number;
  breakAfter?: {
    date: string;
    start: string;
    end: string;
    durationMin: number;
    label: string;
  };
}

export interface TimeWindowSolution {
  detected: boolean;
  windowStartDate: string;
  windowStart: string;
  windowEndDate: string;
  windowEnd: string;
  crossesMidnight: boolean;
  totalFreeMinutes: number;
  slots: SolvedTimeSlot[];
  windDownNote?: string;
}

function parseHHMMToMinutes(raw?: string): number | null {
  if (!raw) return null;
  const match = raw.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return h * 60 + m;
}

function formatLinearMinutes(totalMin: number, baseDate: string): { date: string; time: string } {
  const dayOffset = Math.floor(totalMin / 1440);
  const mod = ((totalMin % 1440) + 1440) % 1440;
  const hh = String(Math.floor(mod / 60)).padStart(2, '0');
  const mm = String(mod % 60).padStart(2, '0');
  return {
    date: dayOffset === 0 ? baseDate : addDaysISO(baseDate, dayOffset),
    time: `${hh}:${mm}`,
  };
}

function roundUpToCleanStart(minutes: number): number {
  const mod5 = minutes % 5;
  if (mod5 === 0) return minutes;
  return Math.ceil(minutes / 10) * 10;
}

function parseTimeTokenToMinutes(hoursRaw: string, minsRaw?: string): number | null {
  const h = Number(hoursRaw);
  const m = minsRaw ? Number(minsRaw) : 0;
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 24 || m < 0 || m > 59) {
    return null;
  }
  if (h === 24 && m > 0) return null;
  return h === 24 ? 1440 : h * 60 + m;
}

function extractExplicitWindow(
  userText: string,
  currentTime?: string,
): { startMin: number; endMin: number; mentionsHydrationOrCare: boolean; isSleepCutoff: boolean } | null {
  const norm = (userText || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (!norm.trim()) return null;

  const mentionsHydrationOrCare =
    /\b(hidrat\w*|agua|beber|cuidar|descans\w*|pausa\w*|esticar|alongar)\b/.test(norm);
  const isSleepCutoff = /\b(dormir|deitar|sono|cama)\b/.test(norm);

  // 1. Explicit range: "das 14h às 18h", "de 19:00 ate 23:30", "entre 14h e 18h"
  const rangeMatch = norm.match(
    /\b(?:das?|de|entre)\s+(\d{1,2})(?::(\d{2})|h(\d{2})?)?\s*(?:as?|ate|a|e|-)\s*(?:(?:as?)\s+)?(\d{1,2})(?::(\d{2})|h(\d{2})?)?\b/,
  );
  if (rangeMatch) {
    const startMin = parseTimeTokenToMinutes(rangeMatch[1], rangeMatch[2] || rangeMatch[3]);
    const endMinRaw = parseTimeTokenToMinutes(rangeMatch[4], rangeMatch[5] || rangeMatch[6]);
    if (startMin !== null && endMinRaw !== null) {
      const endMin = endMinRaw <= startMin ? endMinRaw + 1440 : endMinRaw;
      if (endMin - startMin >= 45 && endMin - startMin <= 16 * 60) {
        return { startMin, endMin, mentionsHydrationOrCare, isSleepCutoff };
      }
    }
  }

  // 2. End cutoff only: "vou dormir umas 02:00", "até 01:30", "até meia-noite"
  let endMinRaw: number | null = null;
  if (/\b(?:ate|antes\s+da|por\s+volta\s+da)\s+meia[-\s]?noite\b/.test(norm)) {
    endMinRaw = 1440;
  } else {
    const cutoffMatch = norm.match(
      /\b(?:dormir|deitar|ate|livre\s+ate|disponivel\s+ate|tenho\s+ate)\s+(?:(?:por\s+volta\s+d[ao]s?|umas?|as?)\s+)*(\d{1,2})(?:\s*[:h]\s*(\d{2})|\s*h\b)/,
    );
    if (cutoffMatch) {
      endMinRaw = parseTimeTokenToMinutes(cutoffMatch[1], cutoffMatch[2]);
    }
  }

  if (endMinRaw === null) return null;

  const nowMin = parseHHMMToMinutes(currentTime) ?? 9 * 60;
  const startMin = roundUpToCleanStart(nowMin);
  const endMin = endMinRaw <= startMin ? endMinRaw + 1440 : endMinRaw;
  if (endMin - startMin < 45 || endMin - startMin > 16 * 60) {
    return null;
  }
  return { startMin, endMin, mentionsHydrationOrCare, isSleepCutoff };
}

export function extractRequestedBlockCount(userText: string): number | undefined {
  const norm = (userText || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const match = norm.match(
    /\b([1-9]|1[0-2])\s+(?:blocos?(?:\s+de\s+foco)?|sessoes(?:\s+de\s+foco)?|pomodoros?|frentes?)\b/,
  );
  if (!match) return undefined;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed >= 1 && parsed <= 12 ? parsed : undefined;
}

export function buildAvailableTimeSlots(params: {
  userText: string;
  todayDate: string;
  currentTime?: string;
  existingMissions?: BusyInterval[];
  calendarEvents?: BusyInterval[];
  focusMinutes?: number;
  breakMinutes?: number;
  maxBlocks?: number;
}): TimeWindowSolution {
  const {
    userText,
    todayDate,
    currentTime,
    existingMissions = [],
    calendarEvents = [],
    focusMinutes = 50,
    breakMinutes = 10,
    maxBlocks,
  } = params;

  const extracted = extractExplicitWindow(userText, currentTime);
  if (!extracted) {
    return {
      detected: false,
      windowStartDate: todayDate,
      windowStart: currentTime || '09:00',
      windowEndDate: todayDate,
      windowEnd: currentTime || '09:00',
      crossesMidnight: false,
      totalFreeMinutes: 0,
      slots: [],
    };
  }

  const { startMin, endMin, mentionsHydrationOrCare, isSleepCutoff } = extracted;
  const tomorrowDate = addDaysISO(todayDate, 1);

  // Collect busy intervals across todayDate & tomorrowDate in linear minutes
  const busy: Array<{ start: number; end: number }> = [];
  for (const item of [...existingMissions, ...calendarEvents]) {
    if (!item || (item.date !== todayDate && item.date !== tomorrowDate)) continue;
    const itemStart = parseHHMMToMinutes(item.startTime);
    if (itemStart === null) continue;
    const dayOffset = item.date === tomorrowDate ? 1440 : 0;
    const linearStart = itemStart + dayOffset;
    let linearEnd: number;
    const parsedEnd = parseHHMMToMinutes(item.endTime);
    if (parsedEnd !== null) {
      linearEnd = (parsedEnd <= itemStart ? parsedEnd + 1440 : parsedEnd) + dayOffset;
    } else {
      linearEnd = linearStart + Math.max(15, item.durationMin || 50);
    }
    if (linearEnd > startMin && linearStart < endMin) {
      busy.push({ start: Math.max(startMin, linearStart), end: Math.min(endMin, linearEnd) });
    }
  }
  busy.sort((a, b) => a.start - b.start);

  // Merge overlapping busy intervals
  const mergedBusy: Array<{ start: number; end: number }> = [];
  for (const interval of busy) {
    const last = mergedBusy[mergedBusy.length - 1];
    if (last && interval.start <= last.end) {
      last.end = Math.max(last.end, interval.end);
    } else {
      mergedBusy.push({ ...interval });
    }
  }

  // Build free spans
  const freeSpans: Array<{ start: number; end: number }> = [];
  let cursor = startMin;
  for (const b of mergedBusy) {
    if (b.start > cursor) {
      freeSpans.push({ start: cursor, end: b.start });
    }
    cursor = Math.max(cursor, b.end);
  }
  if (cursor < endMin) {
    freeSpans.push({ start: cursor, end: endMin });
  }

  const totalFreeMinutes = freeSpans.reduce((sum, s) => sum + (s.end - s.start), 0);
  const rawSlots: SolvedTimeSlot[] = [];
  const breakLabel = mentionsHydrationOrCare
    ? 'Pausa: hidratação & cuidados pessoais'
    : 'Pausa estratégica (água & descanso visual)';

  for (const span of freeSpans) {
    let pos = span.start;
    while (pos + focusMinutes <= span.end) {
      const blockStart = pos;
      const blockEnd = pos + focusMinutes;
      const startFmt = formatLinearMinutes(blockStart, todayDate);
      const endFmt = formatLinearMinutes(blockEnd, todayDate);

      let breakAfter: SolvedTimeSlot['breakAfter'];
      if (blockEnd + breakMinutes <= span.end) {
        const bEndFmt = formatLinearMinutes(blockEnd + breakMinutes, todayDate);
        breakAfter = {
          date: endFmt.date,
          start: endFmt.time,
          end: bEndFmt.time,
          durationMin: breakMinutes,
          label: breakLabel,
        };
        pos = blockEnd + breakMinutes;
      } else {
        pos = blockEnd;
      }

      rawSlots.push({
        index: rawSlots.length + 1,
        date: startFmt.date,
        start: startFmt.time,
        end: endFmt.time,
        durationMin: focusMinutes,
        ...(breakAfter ? { breakAfter } : {}),
      });
    }
  }

  // Healthy default cap: 2-3 focus blocks per session unless the user explicitly asks for more
  const requestedCount = extractRequestedBlockCount(userText);
  const effectiveMaxBlocks = Math.max(1, Math.min(8, maxBlocks ?? requestedCount ?? 3));
  let slots: SolvedTimeSlot[];
  if (rawSlots.length > effectiveMaxBlocks) {
    const pickedIndices = new Set<number>();
    if (effectiveMaxBlocks === 1) {
      pickedIndices.add(0);
    } else {
      for (let i = 0; i < effectiveMaxBlocks; i++) {
        const idx = Math.round((i * (rawSlots.length - 1)) / (effectiveMaxBlocks - 1));
        pickedIndices.add(idx);
      }
    }
    slots = Array.from(pickedIndices)
      .sort((a, b) => a - b)
      .map((origIdx, newIdx) => ({
        ...rawSlots[origIdx],
        index: newIdx + 1,
      }));
  } else {
    slots = rawSlots;
  }

  const winStartFmt = formatLinearMinutes(startMin, todayDate);
  const winEndFmt = formatLinearMinutes(endMin, todayDate);

  let windDownNote: string | undefined;
  if (slots.length > 0) {
    const lastSlot = slots[slots.length - 1];
    const lastOccupied = lastSlot.breakAfter ? lastSlot.breakAfter.end : lastSlot.end;
    if (lastOccupied !== winEndFmt.time) {
      windDownNote = isSleepCutoff
        ? `${lastOccupied}–${winEndFmt.time}: Encerramento, hidratação e preparo para dormir (${winEndFmt.time})`
        : `${lastOccupied}–${winEndFmt.time}: Fechamento leve e revisão do que foi entregue`;
    }
  }

  return {
    detected: true,
    windowStartDate: winStartFmt.date,
    windowStart: winStartFmt.time,
    windowEndDate: winEndFmt.date,
    windowEnd: winEndFmt.time,
    crossesMidnight: endMin > 1440,
    totalFreeMinutes,
    slots,
    ...(windDownNote ? { windDownNote } : {}),
  };
}

export function formatTimeSlotPlanForPrompt(solution: TimeWindowSolution): string {
  if (!solution.detected || solution.slots.length === 0) return '';
  const lines = [
    `GRADE MATEMÁTICA CALCULADA PARA A JANELA (${solution.windowStart} até ${solution.windowEnd}${solution.crossesMidnight ? ' — vira meia-noite' : ''}, ${solution.totalFreeMinutes} min livres — teto saudável de ${solution.slots.length} blocos de foco):`,
    ...solution.slots.map((s) => {
      const breakTxt = s.breakAfter
        ? ` | Pausa sugerida no texto: ${s.breakAfter.start}–${s.breakAfter.end} (${s.breakAfter.label})`
        : '';
      return `- Bloco ${s.index} [${s.date}]: ${s.start}–${s.end} (${s.durationMin} min foco)${breakTxt}`;
    }),
  ];
  if (solution.windDownNote) {
    lines.push(`- Fechamento sugerido no texto: ${solution.windDownNote}`);
  }
  lines.push(
    'REGRA DE HOME LIMPA: Em `proposedBlocks`, inclua APENAS esses blocos de foco principais (NÃO crie missões separadas para pausas curtas de 10 min). Se o usuário pedir explicitamente hidratação/skincare, inclua no máximo 1 lembrete consolidado — mencione as demais pausas apenas na prosa do chat.',
  );
  return lines.join('\n');
}

/**
 * Resolves the effective YYYY-MM-DD date for a mission/event time.
 * When local time is late evening (>= 20:00) and the requested time is early morning (00:00-05:59)
 * without an explicit date override, rolls over to tomorrow (todayDate + 1 day) so edits/creations
 * never land in the past.
 */
export function resolveEffectiveMissionDateForTime(params: {
  targetTime?: string;
  todayDate: string;
  currentTime?: string;
  explicitDate?: string;
}): string {
  const { targetTime, todayDate, currentTime, explicitDate } = params;
  if (explicitDate && /^\d{4}-\d{2}-\d{2}$/.test(explicitDate.trim())) {
    return explicitDate.trim();
  }
  const targetMin = parseHHMMToMinutes(targetTime);
  const nowMin = parseHHMMToMinutes(currentTime);
  if (targetMin !== null && nowMin !== null && nowMin >= 20 * 60 && targetMin < 6 * 60) {
    return addDaysISO(todayDate, 1);
  }
  return todayDate;
}
