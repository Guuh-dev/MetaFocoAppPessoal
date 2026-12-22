import type { AutomationKind, AutomationRule, QuietHoursWindow } from './scheduler';

const ALLOWED_KINDS = new Set<AutomationKind>([
  'morning_briefing',
  'evening_briefing',
  'weekly_review',
  'monthly_close',
  'deadline_alert',
  'custom_routine',
]);

const SAFE_RULE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function validateAutomationRulePayload(
  rawId: string,
  body: unknown,
): { ok: true; rule: AutomationRule } | { ok: false; error: string } {
  const id = String(rawId || '').trim();
  if (!SAFE_RULE_ID_RE.test(id)) {
    return {
      ok: false,
      error: 'ID de regra inválido (use 1–64 caracteres alfanuméricos, ponto, traço ou underscore).',
    };
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Corpo da regra deve ser um objeto JSON.' };
  }
  const obj = body as Record<string, unknown>;

  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  if (!name || name.length > 80) {
    return { ok: false, error: 'Campo name é obrigatório (1–80 caracteres).' };
  }

  const kindRaw = typeof obj.kind === 'string' ? obj.kind.trim() : '';
  if (!ALLOWED_KINDS.has(kindRaw as AutomationKind)) {
    return { ok: false, error: 'Campo kind inválido.' };
  }
  const kind = kindRaw as AutomationKind;

  const timezone =
    typeof obj.timezone === 'string' && obj.timezone.trim()
      ? obj.timezone.trim()
      : 'America/Sao_Paulo';
  if (!isValidTimeZone(timezone)) {
    return { ok: false, error: 'Fuso horário IANA inválido.' };
  }

  const hour = Number(obj.hour);
  const minute = Number(obj.minute ?? 0);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
    return { ok: false, error: 'Campo hour deve ser um inteiro entre 0 e 23.' };
  }
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) {
    return { ok: false, error: 'Campo minute deve ser um inteiro entre 0 e 59.' };
  }

  let daysOfWeek: number[] | undefined;
  if (obj.daysOfWeek !== undefined) {
    if (!Array.isArray(obj.daysOfWeek)) {
      return { ok: false, error: 'Campo daysOfWeek deve ser um array de inteiros 0..6.' };
    }
    const parsedDays = obj.daysOfWeek.map((d) => Number(d));
    if (parsedDays.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
      return { ok: false, error: 'Valores de daysOfWeek devem estar entre 0 e 6.' };
    }
    daysOfWeek = Array.from(new Set(parsedDays)).sort((a, b) => a - b);
  }

  let dayOfMonth: number | undefined;
  if (obj.dayOfMonth !== undefined && obj.dayOfMonth !== null) {
    const dom = Number(obj.dayOfMonth);
    if (!Number.isInteger(dom) || dom < 1 || dom > 28) {
      return { ok: false, error: 'Campo dayOfMonth deve estar entre 1 e 28.' };
    }
    dayOfMonth = dom;
  }

  let catchUpMinutes: number | undefined;
  if (obj.catchUpMinutes !== undefined && obj.catchUpMinutes !== null) {
    const cu = Number(obj.catchUpMinutes);
    if (!Number.isInteger(cu) || cu < 1 || cu > 720) {
      return { ok: false, error: 'Campo catchUpMinutes deve estar entre 1 e 720.' };
    }
    catchUpMinutes = cu;
  }

  let quietHours: QuietHoursWindow | undefined;
  if (obj.quietHours !== undefined && obj.quietHours !== null) {
    if (typeof obj.quietHours !== 'object' || Array.isArray(obj.quietHours)) {
      return { ok: false, error: 'Campo quietHours inválido.' };
    }
    const qh = obj.quietHours as Record<string, unknown>;
    const startHour = Number(qh.startHour);
    const endHour = Number(qh.endHour);
    if (
      !Number.isInteger(startHour) ||
      startHour < 0 ||
      startHour > 23 ||
      !Number.isInteger(endHour) ||
      endHour < 0 ||
      endHour > 23
    ) {
      return { ok: false, error: 'Horas de quietHours devem ser inteiros entre 0 e 23.' };
    }
    quietHours = { startHour, endHour };
  }

  return {
    ok: true,
    rule: {
      id,
      name,
      kind,
      enabled: obj.enabled !== false,
      paused: Boolean(obj.paused),
      timezone,
      hour,
      minute,
      ...(daysOfWeek && daysOfWeek.length > 0 ? { daysOfWeek } : {}),
      ...(dayOfMonth !== undefined ? { dayOfMonth } : {}),
      ...(catchUpMinutes !== undefined ? { catchUpMinutes } : {}),
      ...(quietHours ? { quietHours } : {}),
    },
  };
}
