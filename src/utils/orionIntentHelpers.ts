export interface OrionDateScope {
  kind: 'date' | 'range' | 'all';
  startDate?: string;
  endDate?: string;
}

function normalizeIntentText(text: string): string {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9/:-]+/g, ' ')
    .trim();
}

function addDays(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function validDate(year: number, month: number, day: number): string | undefined {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    month < 1 ||
    month > 12 ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return undefined;
  }
  return date.toISOString().slice(0, 10);
}

export function resolveOrionDateScope(text: string, todayStr: string): OrionDateScope | undefined {
  const normalized = normalizeIntentText(text);
  const [year, month, day] = todayStr.split('-').map(Number);

  if (/\b(?:proxima\s+)?semana\b/.test(normalized)) {
    const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    const mondayOffset = weekday === 0 ? -6 : 1 - weekday;
    const nextWeek = /\bproxima\s+semana\b/.test(normalized);
    const startDate = addDays(todayStr, mondayOffset + (nextWeek ? 7 : 0));
    return { kind: 'range', startDate, endDate: addDays(startDate, 6) };
  }

  const iso = normalized.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) {
    const date = validDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    if (date) return { kind: 'date', startDate: date, endDate: date };
  }

  const dayMonth = normalized.match(/\b([0-3]?\d)\/([01]?\d)(?:\/(\d{2,4}))?\b/);
  if (dayMonth) {
    const targetMonth = Number(dayMonth[2]);
    let targetYear = dayMonth[3] ? Number(dayMonth[3]) : year;
    if (targetYear < 100) targetYear += 2000;
    if (!dayMonth[3] && targetMonth < month && month - targetMonth > 6) targetYear += 1;
    const date = validDate(targetYear, targetMonth, Number(dayMonth[1]));
    if (date) return { kind: 'date', startDate: date, endDate: date };
  }

  if (/\bdepois de amanha\b/.test(normalized)) {
    const date = addDays(todayStr, 2);
    return { kind: 'date', startDate: date, endDate: date };
  }
  if (/\bamanha\b/.test(normalized)) {
    const date = addDays(todayStr, 1);
    return { kind: 'date', startDate: date, endDate: date };
  }
  if (/\bhoje\b/.test(normalized)) {
    return { kind: 'date', startDate: todayStr, endDate: todayStr };
  }
  if (/\bontem\b/.test(normalized)) {
    const date = addDays(todayStr, -1);
    return { kind: 'date', startDate: date, endDate: date };
  }

  const weekdays = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
  const weekdayMatch = normalized.match(
    /\b(proxima\s+)?(domingo|segunda(?:\s+feira)?|terca(?:\s+feira)?|quarta(?:\s+feira)?|quinta(?:\s+feira)?|sexta(?:\s+feira)?|sabado)\b/,
  );
  if (weekdayMatch) {
    const targetWeekday = weekdays.findIndex((name) => weekdayMatch[2].startsWith(name));
    const currentWeekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    let offset = (targetWeekday - currentWeekday + 7) % 7;
    if (offset === 0 || weekdayMatch[1]) offset += 7;
    const date = addDays(todayStr, offset);
    return { kind: 'date', startDate: date, endDate: date };
  }

  if (/\b(tudo|todos|todas|inteir[oa]s?|complet[oa]s?|geral)\b/.test(normalized)) {
    return { kind: 'all' };
  }
  return undefined;
}

export function isBulkDeleteIntent(text: string): boolean {
  const normalized = normalizeIntentText(text);
  const destructive =
    /\b(exclu\w*|apag\w*|limp\w*|remov\w*|delet\w*|cance\w*|zer\w*|reset\w*)\b/.test(normalized);
  if (!destructive) return false;
  if (/\b(duplicad\w*|repetid\w*|clonad\w*|dobrad\w*|deduplic\w*)\b/.test(normalized)) {
    return false;
  }

  return (
    /\b(tudo|todos|todas|inteir[oa]s?|complet[oa]s?|geral|dia)\b/.test(normalized) ||
    /\b(missoes|objetivos|tarefas|habitos|rotina|agenda|eventos?|compromissos?)\b/.test(normalized)
  );
}

export function isUniversalCalendarDeleteIntent(text: string): boolean {
  const normalized = normalizeIntentText(text);
  const destructive =
    /\b(exclu\w*|apag\w*|limp\w*|remov\w*|delet\w*|cance\w*|zer\w*|reset\w*)\b/.test(normalized);
  const asksForAll = /\b(tudo|todos|todas|inteir[oa]s?|complet[oa]s?|geral)\b/.test(normalized);
  const pluralCalendarItems = /\b(eventos|compromissos)\b/.test(normalized);
  const mentionsCalendar = /\b(agenda|calendario|google\s*calendar)\b/.test(normalized);
  const namesSingleCalendarItem = /\b(evento|compromisso)\s+(?:de\s+)?[a-z0-9]/.test(normalized);
  return (
    destructive &&
    (asksForAll || pluralCalendarItems || (mentionsCalendar && !namesSingleCalendarItem))
  );
}
