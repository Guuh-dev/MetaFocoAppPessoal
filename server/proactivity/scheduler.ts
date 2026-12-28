export type AutomationKind =
  | 'morning_briefing'
  | 'evening_briefing'
  | 'weekly_review'
  | 'monthly_close'
  | 'deadline_alert'
  | 'custom_routine';

export type AutomationRunStatus =
  | 'running'
  | 'interrupted'
  | 'halted_kill_switch'
  | 'succeeded'
  | 'failed'
  | 'skipped_quiet_hours'
  | 'skipped_paused'
  | 'duplicate';

export interface QuietHoursWindow {
  /** Hour 0..23 in the rule's local timezone */
  startHour: number;
  /** Hour 0..23 in the rule's local timezone */
  endHour: number;
}

export interface AutomationRule {
  id: string;
  name: string;
  kind: AutomationKind;
  enabled: boolean;
  paused?: boolean;
  /** IANA timezone (e.g. "America/Sao_Paulo") */
  timezone: string;
  /** 0..23 local hour */
  hour: number;
  /** 0..59 local minute */
  minute: number;
  /** 0 = Sunday .. 6 = Saturday. Empty/omitted means every day. */
  daysOfWeek?: number[];
  /** Day of month 1..28 for monthly_close */
  dayOfMonth?: number;
  /** Catch-up tolerance in minutes after the scheduled time (default 120). */
  catchUpMinutes?: number;
  /** Optional quiet hours to protect sleep and rest. */
  quietHours?: QuietHoursWindow;
}

export interface AutomationRunRecord {
  idempotencyKey: string;
  ruleId: string;
  status: AutomationRunStatus;
  executedAtIso: string;
  error?: string;
}

export interface DueAutomationCandidate {
  rule: AutomationRule;
  idempotencyKey: string;
  localDateKey: string;
  slotKey: string;
  skippedReason?: 'quiet_hours' | 'paused';
}

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number;
  dateKey: string;
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function getLocalTimeParts(now: Date, timeZone: string): LocalParts {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hour12: false,
  });
  const parts = formatter.formatToParts(now);
  const lookup = new Map<string, string>();
  for (const part of parts) {
    lookup.set(part.type, part.value);
  }
  const year = Number(lookup.get('year'));
  const month = Number(lookup.get('month'));
  const day = Number(lookup.get('day'));
  const rawHour = Number(lookup.get('hour'));
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(lookup.get('minute'));
  const weekday = WEEKDAY_MAP[lookup.get('weekday') || 'Sun'] ?? 0;
  const dateKey = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { year, month, day, hour, minute, weekday, dateKey };
}

export function isHourInQuietHours(hour: number, quiet?: QuietHoursWindow): boolean {
  if (!quiet) return false;
  const { startHour, endHour } = quiet;
  if (startHour === endHour) return false;
  if (startHour < endHour) {
    return hour >= startHour && hour < endHour;
  }
  // Wraps across midnight (e.g. 23 -> 07)
  return hour >= startHour || hour < endHour;
}

export function buildAutomationIdempotencyKey(
  ruleId: string,
  localDateKey: string,
  slotKey: string,
): string {
  return `${ruleId}:${localDateKey}:${slotKey}`;
}

export function computeDueAutomations(
  rules: AutomationRule[],
  existingRuns: AutomationRunRecord[],
  now: Date = new Date(),
): DueAutomationCandidate[] {
  const executedKeys = new Set(
    existingRuns
      .filter((r) => r.status === 'succeeded' || r.status === 'duplicate')
      .map((r) => r.idempotencyKey),
  );

  const due: DueAutomationCandidate[] = [];

  for (const rule of rules) {
    if (!rule.enabled) continue;

    const local = getLocalTimeParts(now, rule.timezone || 'America/Sao_Paulo');
    if (rule.daysOfWeek && rule.daysOfWeek.length > 0 && !rule.daysOfWeek.includes(local.weekday)) {
      continue;
    }
    if (rule.kind === 'monthly_close' && rule.dayOfMonth && local.day !== rule.dayOfMonth) {
      continue;
    }

    const scheduledMinutes = rule.hour * 60 + rule.minute;
    const currentMinutes = local.hour * 60 + local.minute;
    const catchUpWindow = Math.max(1, rule.catchUpMinutes ?? 120);
    const diffMinutes = currentMinutes - scheduledMinutes;

    if (diffMinutes < 0 || diffMinutes > catchUpWindow) {
      continue;
    }

    const slotKey = `${String(rule.hour).padStart(2, '0')}${String(rule.minute).padStart(2, '0')}`;
    const idempotencyKey = buildAutomationIdempotencyKey(rule.id, local.dateKey, slotKey);
    if (executedKeys.has(idempotencyKey)) {
      continue;
    }

    if (rule.paused) {
      due.push({
        rule,
        idempotencyKey,
        localDateKey: local.dateKey,
        slotKey,
        skippedReason: 'paused',
      });
      continue;
    }

    if (isHourInQuietHours(local.hour, rule.quietHours)) {
      due.push({
        rule,
        idempotencyKey,
        localDateKey: local.dateKey,
        slotKey,
        skippedReason: 'quiet_hours',
      });
      continue;
    }

    due.push({
      rule,
      idempotencyKey,
      localDateKey: local.dateKey,
      slotKey,
    });
  }

  return due;
}
