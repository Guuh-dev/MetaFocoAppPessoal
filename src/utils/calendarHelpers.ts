import type { Attribute, GoogleCalendarEvent, Mission } from '../types/meta';

export interface GoogleCalendarEventBody {
  summary: string;
  description: string;
  start: {
    dateTime: string;
    timeZone: string;
  };
  end: {
    dateTime: string;
    timeZone: string;
  };
  reminders?: {
    useDefault: boolean;
    overrides?: { method: 'popup'; minutes: number }[];
  };
  extendedProperties?: {
    private?: {
      metaMissionId: string;
    };
  };
}

/**
 * Formats a local date (YYYY-MM-DD) + time (HH:MM) + optional minute offset
 * into a local ISO datetime string without UTC shift (YYYY-MM-DDTHH:MM:00),
 * paired with the IANA timeZone for Google Calendar API v3.
 */
export function buildLocalDateTimeString(
  dateStr: string,
  timeStr: string,
  addMinutes = 0,
): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = (timeStr || '09:00').split(':').map(Number);
  const hour = Number.isFinite(hh) ? hh : 9;
  const minute = Number.isFinite(mm) ? mm : 0;
  const dt = new Date(y, (m || 1) - 1, d || 1, hour, minute + addMinutes, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}:00`;
}

/**
 * Converts a META Mission into a valid Google Calendar API v3 Event payload.
 */
export function buildGoogleEventPayload(
  mission: Mission,
  attributeName: string,
  timeZone = 'America/Sao_Paulo',
): GoogleCalendarEventBody {
  const startTime = mission.time && /^\d{2}:\d{2}$/.test(mission.time) ? mission.time : '19:00';
  const duration = Math.max(15, Math.min(240, mission.durationMin || 30));

  const descParts = [
    `Atributo: ${attributeName}`,
    `Recompensa META: +${mission.xp} XP · +${mission.coins} moedas`,
    mission.priority ? 'Prioridade: Alta' : null,
    mission.notes ? `Notas: ${mission.notes}` : null,
    'Criado pelo app META — Rotina & Disciplina',
  ].filter(Boolean);

  return {
    summary: `[META] ${mission.title}`,
    description: descParts.join('\n'),
    start: {
      dateTime: buildLocalDateTimeString(mission.date, startTime, 0),
      timeZone,
    },
    end: {
      dateTime: buildLocalDateTimeString(mission.date, startTime, duration),
      timeZone,
    },
    reminders: mission.reminder !== false
      ? {
          useDefault: false,
          overrides: [{ method: 'popup', minutes: 15 }],
        }
      : { useDefault: true },
    extendedProperties: {
      private: {
        metaMissionId: mission.id,
      },
    },
  };
}

/**
 * Normalizes a raw Google Calendar API v3 event item into a META GoogleCalendarEvent.
 */
export function normalizeGoogleCalendarItem(raw: {
  id?: string;
  summary?: string;
  htmlLink?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  extendedProperties?: { private?: { metaMissionId?: string } };
}): GoogleCalendarEvent | null {
  if (!raw.id || !raw.start) return null;

  if (raw.start.date) {
    return {
      id: raw.id,
      summary: raw.summary || 'Compromisso',
      date: raw.start.date.slice(0, 10),
      allDay: true,
      htmlLink: raw.htmlLink,
      fromMeta: Boolean(raw.extendedProperties?.private?.metaMissionId),
    };
  }

  if (raw.start.dateTime) {
    const startDt = new Date(raw.start.dateTime);
    const endDt = raw.end?.dateTime ? new Date(raw.end.dateTime) : null;
    if (Number.isNaN(startDt.getTime())) return null;
    const pad = (n: number) => String(n).padStart(2, '0');
    const date = `${startDt.getFullYear()}-${pad(startDt.getMonth() + 1)}-${pad(startDt.getDate())}`;
    const startTime = `${pad(startDt.getHours())}:${pad(startDt.getMinutes())}`;
    const endTime =
      endDt && !Number.isNaN(endDt.getTime())
        ? `${pad(endDt.getHours())}:${pad(endDt.getMinutes())}`
        : undefined;

    return {
      id: raw.id,
      summary: raw.summary || 'Compromisso',
      date,
      startTime,
      endTime,
      allDay: false,
      htmlLink: raw.htmlLink,
      fromMeta: Boolean(raw.extendedProperties?.private?.metaMissionId),
    };
  }

  return null;
}

/**
 * Detects whether a user's Portuguese prompt explicitly asks to add/link
 * planned items into Google Calendar or the phone's calendar.
 */
export function detectCalendarIntentInPrompt(text: string): boolean {
  const normalized = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  return /(google\s*calendar|calendario|agenda|agendar\s+no|colocar\s+na\s+agenda|vincular\s+no\s+calendario|adicionar\s+no\s+calendario|sincronizar\s+agenda|marcar\s+na\s+agenda)/i.test(
    normalized,
  );
}

/**
 * Generates an RFC 5545 .ics calendar payload for one or more specific missions
 * (used for native iOS Apple Calendar / Android Calendar import).
 */
export function generateCustomICS(missions: Mission[], attributes: Attribute[]): string {
  const attrMap = new Map(attributes.map((a) => [a.id, a.name]));
  const escapeText = (str: string) =>
    str.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');

  const formatIcsDateTime = (dateStr: string, timeStr: string, addMinutes = 0) => {
    const [y, m, d] = dateStr.split('-').map(Number);
    const [hh, mm] = (timeStr || '19:00').split(':').map(Number);
    const hour = Number.isFinite(hh) ? hh : 19;
    const minute = Number.isFinite(mm) ? mm : 0;
    const dt = new Date(y, (m || 1) - 1, d || 1, hour, minute + addMinutes, 0);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${dt.getFullYear()}${pad(dt.getMonth() + 1)}${pad(dt.getDate())}T${pad(dt.getHours())}${pad(dt.getMinutes())}00`;
  };

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//META Rotina & Disciplina//PT-BR//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:META — Missões',
  ];

  missions.forEach((m) => {
    const startTime = m.time && /^\d{2}:\d{2}$/.test(m.time) ? m.time : '19:00';
    const dtStart = formatIcsDateTime(m.date, startTime, 0);
    const dtEnd = formatIcsDateTime(m.date, startTime, m.durationMin || 30);
    const attrName = attrMap.get(m.attributeId) || 'META';

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${m.id}@meta.rotina.app`);
    lines.push(`DTSTART:${dtStart}`);
    lines.push(`DTEND:${dtEnd}`);
    lines.push(`SUMMARY:${escapeText(`[META] ${m.title}`)}`);
    lines.push(
      `DESCRIPTION:${escapeText(`Atributo: ${attrName} | +${m.xp} XP | +${m.coins} moedas${m.notes ? ` | ${m.notes}` : ''}`)}`,
    );
    if (m.reminder !== false) {
      lines.push('BEGIN:VALARM');
      lines.push('ACTION:DISPLAY');
      lines.push(`DESCRIPTION:${escapeText(`Hora da missão: ${m.title}`)}`);
      lines.push('TRIGGER:-PT15M');
      lines.push('END:VALARM');
    }
    lines.push('END:VEVENT');
  });

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

/**
 * Generates an official Google Calendar deep-link URL (calendar.google.com/calendar/render?action=TEMPLATE)
 * that works on any Google account without requiring OAuth test-user verification.
 */
export function buildGoogleCalendarTemplateUrl(
  mission: Mission,
  attributeName: string,
): string {
  const startTime = mission.time && /^\d{2}:\d{2}$/.test(mission.time) ? mission.time : '19:00';
  const duration = Math.max(15, Math.min(240, mission.durationMin || 30));

  const formatCompactLocal = (dateStr: string, timeStr: string, addMin = 0) => {
    const [y, m, d] = dateStr.split('-').map(Number);
    const [hh, mm] = timeStr.split(':').map(Number);
    const hour = Number.isFinite(hh) ? hh : 19;
    const minute = Number.isFinite(mm) ? mm : 0;
    const dt = new Date(y, (m || 1) - 1, d || 1, hour, minute + addMin, 0);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${dt.getFullYear()}${pad(dt.getMonth() + 1)}${pad(dt.getDate())}T${pad(dt.getHours())}${pad(dt.getMinutes())}00`;
  };

  const startStr = formatCompactLocal(mission.date, startTime, 0);
  const endStr = formatCompactLocal(mission.date, startTime, duration);
  const details = [
    `Atributo: ${attributeName}`,
    `Recompensa META: +${mission.xp} XP · +${mission.coins} moedas`,
    mission.notes ? `Notas: ${mission.notes}` : null,
    'Agendado pelo app META',
  ]
    .filter(Boolean)
    .join('\n');

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: `[META] ${mission.title}`,
    dates: `${startStr}/${endStr}`,
    details,
    ctz: 'America/Sao_Paulo',
  });

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

