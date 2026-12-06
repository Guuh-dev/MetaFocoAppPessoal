import type { Attribute, ColorToken, GoogleCalendarEvent, Mission } from '../types/meta';

export type GoogleCalendarColorId =
  | '1'
  | '2'
  | '3'
  | '4'
  | '5'
  | '6'
  | '7'
  | '8'
  | '9'
  | '10'
  | '11';

export interface GoogleCalendarColorInfo {
  id: GoogleCalendarColorId;
  name: string;
  hex: string;
  category: string;
}

export const GOOGLE_CALENDAR_COLORS: Record<GoogleCalendarColorId, GoogleCalendarColorInfo> = {
  '1': { id: '1', name: 'Lavanda', hex: '#7986CB', category: 'Rotina / Manutenção' },
  '2': { id: '2', name: 'Sálvia', hex: '#33B679', category: 'Pessoal / Família' },
  '3': { id: '3', name: 'Uva', hex: '#8E24AA', category: 'Foco Profundo / Projetos' },
  '4': { id: '4', name: 'Flamingo', hex: '#E67C73', category: 'Social / Consultas' },
  '5': { id: '5', name: 'Banana', hex: '#F6BF26', category: 'Lazer / Descanso' },
  '6': { id: '6', name: 'Tangerina', hex: '#F4511E', category: 'Financeiro / Burocracia' },
  '7': { id: '7', name: 'Pavão', hex: '#039BE5', category: 'Estudos / Leitura' },
  '8': { id: '8', name: 'Grafite', hex: '#616161', category: 'Administrativo / Neutro' },
  '9': { id: '9', name: 'Mirtilo', hex: '#3F51B5', category: 'Trabalho / Reuniões' },
  '10': { id: '10', name: 'Manjericão', hex: '#0B8043', category: 'Saúde / Treino' },
  '11': { id: '11', name: 'Tomate', hex: '#D50000', category: 'Prazos / Urgente' },
};

export function isValidGoogleColorId(id?: string | null): id is GoogleCalendarColorId {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(GOOGLE_CALENDAR_COLORS, id);
}

function matchCategoryColorId(text?: string): GoogleCalendarColorId | null {
  const normalized = (text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  if (!normalized.trim()) return null;

  if (/(prazo|urgente|deadline|prova|entrega\s*final|critico|imediato)/i.test(normalized)) {
    return '11';
  }
  if (/(saude|treino|academia|corrida|exercicio|musculacao|alongamento|terapia|sono|corpo)/i.test(normalized)) {
    return '10';
  }
  if (/(trabalho|reuniao|daily|call|cliente|escritorio|carreira|negocio|vendas|empresa)/i.test(normalized)) {
    return '9';
  }
  if (/(estudo|estudar|leitura|ler|curso|aula|idioma|ingles|faculdade|revisao|mente)/i.test(normalized)) {
    return '7';
  }
  if (/(financeiro|financas|conta|boleto|banco|imposto|orcamento|investimento|burocracia)/i.test(normalized)) {
    return '6';
  }
  if (/(lazer|descanso|hobby|filme|serie|jogo|pausa|tempo\s*livre|musica)/i.test(normalized)) {
    return '5';
  }
  if (/(pessoal|familia|casa|filho|pais|relacionamento)/i.test(normalized)) {
    return '2';
  }
  if (/(consulta|medico|dentista|social|jantar|almoco|encontro|cafe|aniversario\s*amigo)/i.test(normalized)) {
    return '4';
  }
  if (/(foco|deep\s*work|projeto|codigo|programacao|criacao|meta|estrategia)/i.test(normalized)) {
    return '3';
  }
  if (/(rotina|manutencao|limpeza|organizacao|checklist|semanal|habito)/i.test(normalized)) {
    return '1';
  }
  if (/(admin|administrativo|logistica|deslocamento|transporte|neutro)/i.test(normalized)) {
    return '8';
  }
  return null;
}

export function resolveColorIdForCategory(text?: string): GoogleCalendarColorId {
  return matchCategoryColorId(text) ?? '3';
}

const COLOR_TOKEN_TO_GOOGLE_COLOR: Record<ColorToken, GoogleCalendarColorId> = {
  lavender: '3',
  amber: '6',
  sage: '10',
  rose: '11',
  slate: '8',
};

export function resolveMissionColorId(
  attributeName?: string,
  attributeColor?: string,
): GoogleCalendarColorId {
  const matched = matchCategoryColorId(attributeName);
  if (matched) {
    return matched;
  }
  if (attributeColor && attributeColor in COLOR_TOKEN_TO_GOOGLE_COLOR) {
    return COLOR_TOKEN_TO_GOOGLE_COLOR[attributeColor as ColorToken];
  }
  return '3';
}

export interface GoogleCalendarEventBody {
  summary: string;
  description: string;
  colorId?: string;
  location?: string;
  recurrence?: string[];
  start:
    | {
        dateTime: string;
        timeZone: string;
      }
    | {
        date: string;
      };
  end:
    | {
        dateTime: string;
        timeZone: string;
      }
    | {
        date: string;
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

export interface GoogleCalendarTimedEventBody extends GoogleCalendarEventBody {
  start: {
    dateTime: string;
    timeZone: string;
  };
  end: {
    dateTime: string;
    timeZone: string;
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
  attributeColor?: string,
): GoogleCalendarTimedEventBody {
  const startTime = mission.time && /^\d{2}:\d{2}$/.test(mission.time) ? mission.time : '19:00';
  const duration = Math.max(15, Math.min(240, mission.durationMin || 30));
  const colorId = mission.priority
    ? '11'
    : resolveMissionColorId(`${attributeName} ${mission.title}`, attributeColor);

  const descParts = [
    `🎯 Objetivo: ${mission.title}`,
    `🏷️ Atributo: ${attributeName}`,
    `🏆 Recompensa META: +${mission.xp} XP · +${mission.coins} moedas`,
    mission.priority ? '🚨 Prioridade: Alta' : null,
    mission.notes ? `📝 Notas: ${mission.notes}` : null,
    '✨ Criado pelo app META — Rotina & Disciplina',
  ].filter(Boolean);

  return {
    summary: `[META] ${mission.title}`,
    description: descParts.join('\n'),
    colorId,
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

const READONLY_GOOGLE_EVENT_TYPES = new Set(['birthday', 'fromGmail']);

export function isReadOnlyGoogleEventType(eventType?: string | null): boolean {
  return typeof eventType === 'string' && READONLY_GOOGLE_EVENT_TYPES.has(eventType.trim());
}

/**
 * Normalizes a raw Google Calendar API v3 event item into a META GoogleCalendarEvent.
 */
export function normalizeGoogleCalendarItem(
  raw: {
    id?: string;
    status?: string;
    eventType?: string;
    locked?: boolean;
    summary?: string;
    description?: string;
    location?: string;
    colorId?: string;
    htmlLink?: string;
    start?: { dateTime?: string; date?: string };
    end?: { dateTime?: string; date?: string };
    attendees?: { self?: boolean; responseStatus?: string }[];
    extendedProperties?: { private?: { metaMissionId?: string } };
  },
  calendarMeta?: {
    calendarId?: string;
    calendarName?: string;
    calendarPrimary?: boolean;
    canEdit?: boolean;
    accountEmail?: string;
  },
): GoogleCalendarEvent | null {
  if (!raw.id || !raw.start) return null;
  if (raw.status === 'cancelled') return null;
  if (Array.isArray(raw.attendees) && raw.attendees.some((a) => a.self && a.responseStatus === 'declined')) {
    return null;
  }

  const colorId = isValidGoogleColorId(raw.colorId) ? raw.colorId : undefined;
  const description = typeof raw.description === 'string' && raw.description.trim() ? raw.description : undefined;
  const location = typeof raw.location === 'string' && raw.location.trim() ? raw.location : undefined;
  const eventType = typeof raw.eventType === 'string' && raw.eventType.trim() ? raw.eventType.trim() : undefined;
  const isLockedSystemEvent = isReadOnlyGoogleEventType(eventType) || Boolean(raw.locked);
  const calendarFields = calendarMeta
    ? {
        calendarId: calendarMeta.calendarId,
        calendarName: calendarMeta.calendarName,
        calendarPrimary: calendarMeta.calendarPrimary,
        canEdit: isLockedSystemEvent ? false : calendarMeta.canEdit,
        accountEmail: calendarMeta.accountEmail,
      }
    : isLockedSystemEvent
      ? { canEdit: false }
      : {};

  if (raw.start.date) {
    if (!/^\d{4}-\d{2}-\d{2}/.test(raw.start.date)) return null;
    return {
      id: raw.id,
      summary: raw.summary || 'Compromisso',
      date: raw.start.date.slice(0, 10),
      allDay: true,
      htmlLink: raw.htmlLink,
      fromMeta: Boolean(raw.extendedProperties?.private?.metaMissionId),
      colorId,
      description,
      location,
      eventType,
      ...calendarFields,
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
      colorId,
      description,
      location,
      eventType,
      ...calendarFields,
    };
  }

  return null;
}

function normalizePromptKey(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function isBrokenCalendarMetadataTitle(summary?: string | null): boolean {
  const norm = normalizePromptKey(summary || '').trim();
  return /^(horario|data|cor|local|objetivo|atributo|recompensa|lembrete):?$/.test(norm);
}

/**
 * Detects whether a user's Portuguese prompt mentions Google Calendar / agenda / scheduling.
 */
export function detectCalendarIntentInPrompt(text: string): boolean {
  const normalized = normalizePromptKey(text);

  return /(google\s*calendar|calendario|agenda|agendar\s+no|colocar\s+na\s+agenda|vincular\s+no\s+calendario|adicionar\s+no\s+calendario|sincronizar\s+agenda|marcar\s+na\s+agenda)/i.test(
    normalized,
  );
}

/**
 * Detects explicit request to deduplicate repeated events on Google Calendar.
 */
export function detectCalendarDeduplicateIntent(text: string): boolean {
  const normalized = normalizePromptKey(text);
  const mentionsCal = /\b(google\s*calendar|calendario|agenda|evento|eventos|compromisso|compromissos)\b/i.test(
    normalized,
  );
  if (!mentionsCal) return false;
  return /\b(duplicad\w*|repetid\w*|clonad\w*|dobrad\w*|deduplic\w*|copia\w*\s+repetid\w*|(?:apenas|so)\s+(?:1|uma)\s+copia)\b/i.test(
    normalized,
  );
}

/**
 * Detects explicit request to replace / rebuild the schedule on Google Calendar.
 */
export function detectCalendarReplaceIntent(text: string): boolean {
  const normalized = normalizePromptKey(text);
  return /\b(substitu\w*|troc\w*\s+(?:a\s+)?(?:grade|agenda)|nova\s+grade|grade\s+nova|refa[cz]\w*\s+(?:a\s+)?(?:grade|agenda|rotina)|recri[ae]\w*)\b/i.test(
    normalized,
  );
}

/**
 * Detects explicit request to delete / clear / remove / deduplicate events from Google Calendar.
 */
export function detectCalendarDeleteIntent(text: string): boolean {
  const normalized = normalizePromptKey(text);
  if (detectCalendarDeduplicateIntent(normalized) && !detectCalendarReplaceIntent(normalized)) {
    return true;
  }
  const mentionsCal = /\b(google\s*calendar|calendario|agenda|evento|eventos|compromisso|compromissos)\b/i.test(
    normalized,
  );
  if (!mentionsCal) return false;
  return /\b(exclu\w*|apag\w*|remov\w*|delet\w*|limp\w*|zer\w*)\b/i.test(normalized);
}

/**
 * Detects explicit request to create, add, edit, color, decorate, move, replace, or sync Google Calendar events.
 */
export function detectCalendarWriteIntent(text: string): boolean {
  const normalized = normalizePromptKey(text);
  const isReplace = detectCalendarReplaceIntent(normalized);
  if (detectCalendarDeleteIntent(normalized) && !isReplace) return false;

  const withoutConditionals = normalized
    .replace(/\bse\s+(precis\w*|dev\w*|tem\s+que|ha\s+algo|vale)\s+[a-z]+\b/g, ' ')
    .trim();

  const hasExplicitAction =
    /\b(cri\w*|adicion\w*|agend\w*|coloc\w*|inser\w*|marc\w*|edit\w*|alter\w*|mud\w*|mov\w*|remarc\w*|reagend\w*|reajust\w*|ajust\w*|remanej\w*|replanej\w*|encaix\w*|desloc\w*|troc\w*|antecip\w*|adi\w*|color\w*|decor\w*|reorganiz\w*|atualiz\w*|sincroniz\w*|envi\w*|preench\w*|lanc\w*|mont\w*|substitu\w*|refaz\w*|recri\w*)\b/i.test(
      withoutConditionals,
    );
  const mentionsCal = /\b(google\s*calendar|calendario|agenda|evento|eventos|compromisso|compromissos)\b/i.test(
    withoutConditionals,
  );

  // "Organize meus estudos e adicione no Google Calendar" or "Coloca na minha agenda"
  if (mentionsCal && hasExplicitAction) return true;
  if (/(vincular\s+no\s+calendario|adicionar\s+no\s+calendario|sincronizar\s+agenda|colocar\s+na\s+agenda|agendar\s+no)/i.test(withoutConditionals)) {
    return true;
  }
  return false;
}

/**
 * Detects read-only / inspection queries about Google Calendar ("Olhe meu google calendar atual inteiro").
 */
export function detectCalendarReadOnlyIntent(text: string): boolean {
  const normalized = normalizePromptKey(text);
  if (/\b(acabei de conectar|ja conectei|pode continuar)\b/.test(normalized)) {
    return false;
  }
  const mentionsCal = /\b(google\s*calendar|calendario|agenda|evento|eventos|compromisso|compromissos)\b/i.test(
    normalized,
  );
  if (!mentionsCal) return false;
  if (detectCalendarDeleteIntent(normalized) || detectCalendarWriteIntent(normalized)) {
    return false;
  }
  return /\b(olh\w*|ver|veja|leia|ler|list\w*|mostr\w*|consult\w*|confer\w*|verific\w*|analis\w*|quais|como\s+esta|inteir[oa]|complet[oa]|atual|tudo)\b/i.test(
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

