import type {
  Attribute,
  ChatActionPayload,
  ChatMessage,
  GoogleCalendarCreateItem,
  GoogleCalendarDeleteItem,
  GoogleCalendarEvent,
  GoogleCalendarUpdateItem,
  MemoryCategory,
  Mission,
  OrionMemory,
} from '../types/meta';
import {
  GOOGLE_CALENDAR_COLORS,
  type GoogleCalendarColorId,
  detectCalendarDeleteIntent,
  detectCalendarIntentInPrompt,
  detectCalendarReadOnlyIntent,
  detectCalendarWriteIntent,
  isReadOnlyGoogleEventType,
  isValidGoogleColorId,
  resolveColorIdForCategory,
  resolveMissionColorId,
} from './calendarHelpers';
import { extractSuggestedMissionsFromMarkdown } from './orionAppActions';

export const MEMORY_CATEGORY_LABELS: Record<MemoryCategory, string> = {
  rotina: 'Rotina',
  objetivo: 'Objetivo',
  preferencia: 'Preferência',
  estudo: 'Estudo',
  restricao: 'Restrição',
};

const VALID_CATEGORIES = new Set<MemoryCategory>([
  'rotina',
  'objetivo',
  'preferencia',
  'estudo',
  'restricao',
]);

export function normalizeMemoryCategory(raw: unknown): MemoryCategory {
  return typeof raw === 'string' && VALID_CATEGORIES.has(raw as MemoryCategory)
    ? (raw as MemoryCategory)
    : 'rotina';
}

/**
 * Guarantees a Firestore-safe document ID matching ^[a-zA-Z0-9_\-]+$ (1..128 chars).
 */
export function sanitizeFirestoreId(raw: string, fallbackPrefix = 'doc'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  if (cleaned.length > 0) return cleaned;
  return `${fallbackPrefix}-${Date.now().toString(36)}`;
}

/**
 * Deduplicates incoming memories against existing ones (case/accent/whitespace insensitive)
 * and enforces the 500-char blueprint limit.
 */
export function mergeUniqueMemories(
  existing: OrionMemory[],
  incoming: { content: string; category: MemoryCategory; source?: 'orion' | 'usuario' }[],
  nowISO: string = new Date().toISOString(),
): { nextMemories: OrionMemory[]; added: OrionMemory[] } {
  const norm = (s: string) =>
    s
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ');

  const seen = new Set(existing.map((m) => norm(m.content)));
  const added: OrionMemory[] = [];

  incoming.forEach((item, idx) => {
    const trimmed = item.content.trim().slice(0, 500);
    if (trimmed.length < 3) return;
    const key = norm(trimmed);
    if (seen.has(key)) return;
    seen.add(key);
    added.push({
      id: sanitizeFirestoreId(`mem_${Date.now().toString(36)}_${idx}_${Math.random().toString(36).slice(2, 6)}`),
      content: trimmed,
      category: normalizeMemoryCategory(item.category),
      source: item.source || 'orion',
      createdAt: nowISO,
      updatedAt: nowISO,
    });
  });

  return {
    nextMemories: [...added, ...existing].slice(0, 80),
    added,
  };
}

/**
 * Derives a short human-readable title for the Chat Sidebar from the first user prompt.
 */
export function deriveChatTitle(messages: ChatMessage[], fallback = 'Nova conversa'): string {
  const firstUser = messages.find((m) => m.role === 'user' && m.content.trim().length > 0);
  if (!firstUser) return fallback;
  const cleaned = firstUser.content.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= 44) return cleaned;
  return `${cleaned.slice(0, 42).trim()}…`;
}

export interface CalendarPermissionDescriptor {
  headline: string;
  targetPill: string;
  isDestructive: boolean;
  canAlwaysAllow: boolean;
  operationCount: number;
  details: {
    actionLabel: 'Criar' | 'Editar' | 'Excluir';
    title: string;
    subtitle: string;
    isDelete: boolean;
    colorHex?: string;
    colorName?: string;
  }[];
}

/**
 * Builds the structured display data for the Claude Desktop-style permission popup.
 */
export function buildCalendarPermissionDescriptor(
  acao: ChatActionPayload,
): CalendarPermissionDescriptor | null {
  const details: CalendarPermissionDescriptor['details'] = [];

  if (acao.tipo === 'gerenciar_google_calendar') {
    (acao.eventosGoogleParaCriar || []).forEach((ev) => {
      const title = (ev.titulo || '').trim();
      if (!title) return;
      const colorInfo = isValidGoogleColorId(ev.colorId)
        ? GOOGLE_CALENDAR_COLORS[ev.colorId]
        : undefined;
      const metaParts = [
        ev.diaTodo
          ? `${ev.data} (dia todo)`
          : `${ev.data} às ${ev.horario || '19:00'} · ${ev.duracaoMin || 45} min`,
        colorInfo ? `Cor: ${colorInfo.name}` : null,
        ev.local ? `Local: ${ev.local}` : null,
        Number.isFinite(ev.lembreteMinutos) ? `Lembrete: ${ev.lembreteMinutos} min` : null,
        ev.recorrencia?.length ? 'Recorrente' : null,
      ].filter(Boolean);

      details.push({
        actionLabel: 'Criar',
        title,
        subtitle: metaParts.join(' · '),
        isDelete: false,
        colorHex: colorInfo?.hex,
        colorName: colorInfo?.name,
      });
    });
    (acao.eventosGoogleParaEditar || []).forEach((ev) => {
      const colorInfo = isValidGoogleColorId(ev.colorId)
        ? GOOGLE_CALENDAR_COLORS[ev.colorId]
        : undefined;
      const changes = [
        ev.novoTitulo ? `Novo nome: ${ev.novoTitulo}` : null,
        ev.novaData ? `Data: ${ev.novaData}` : null,
        ev.novoHorario ? `Horário: ${ev.novoHorario}` : null,
        ev.novaDuracaoMin ? `${ev.novaDuracaoMin} min` : null,
        colorInfo ? `Cor: ${colorInfo.name}` : null,
        ev.novoLocal ? `Local: ${ev.novoLocal}` : null,
        Number.isFinite(ev.lembreteMinutos) ? `Lembrete: ${ev.lembreteMinutos} min` : null,
        ev.novaDescricao ? 'Descrição atualizada' : null,
      ]
        .filter(Boolean)
        .join(' · ');
      details.push({
        actionLabel: 'Editar',
        title: ev.tituloAtual,
        subtitle: changes || ev.motivo || 'Atualizar evento no Google Calendar',
        isDelete: false,
        colorHex: colorInfo?.hex,
        colorName: colorInfo?.name,
      });
    });
    (acao.eventosGoogleParaExcluir || []).forEach((ev) => {
      const when = [ev.data, ev.horario].filter(Boolean).join(' às ');
      details.push({
        actionLabel: 'Excluir',
        title: ev.titulo,
        subtitle: [when, ev.motivo].filter(Boolean).join(' · ') || 'Remover do Google Calendar',
        isDelete: true,
      });
    });
  } else if (acao.tipo === 'adicionar_missoes' && acao.adicionarAoCalendario) {
    (acao.missoesParaAdicionar || []).forEach((m) => {
      details.push({
        actionLabel: 'Criar',
        title: m.titulo,
        subtitle: `${m.data} às ${m.horario} · ${m.duracaoMin} min (${m.atributo})`,
        isDelete: false,
      });
    });
  } else if (acao.tipo === 'excluir_missoes') {
    (acao.missoesParaExcluir || []).forEach((m) => {
      details.push({
        actionLabel: 'Excluir',
        title: m.titulo,
        subtitle: m.motivo || 'Remover da rotina e do Google Calendar (se vinculado)',
        isDelete: true,
      });
    });
  }

  if (details.length === 0) return null;

  const hasDelete = details.some((d) => d.isDelete);
  const onlyDelete = details.every((d) => d.isDelete);
  const onlyCreate = details.every((d) => d.actionLabel === 'Criar');

  let headline = 'Orion quer alterar seu Google Calendar';
  if (onlyDelete) {
    headline =
      details.length === 1
        ? 'Orion quer excluir um evento do Google Calendar'
        : `Orion quer excluir ${details.length} eventos do Google Calendar`;
  } else if (onlyCreate) {
    headline =
      details.length === 1
        ? 'Orion quer criar um evento no Google Calendar'
        : `Orion quer agendar ${details.length} eventos no Google Calendar`;
  }

  const targetPill =
    details.length === 1
      ? `calendar.google.com · ${details[0].title}`
      : `calendar.google.com · ${details.length} alterações na agenda`;

  return {
    headline,
    targetPill,
    isDestructive: hasDelete,
    // For safety (and Workspace guidelines), deletions always require per-action approval.
    canAlwaysAllow: !hasDelete,
    operationCount: details.length,
    details,
  };
}

function normalizeTextKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function parseCalendarDayMonthToISO(dayStr: string, monthStr: string, todayStr: string): string {
  const day = Number(dayStr);
  const month = Number(monthStr);
  if (!Number.isFinite(day) || !Number.isFinite(month) || day < 1 || day > 31 || month < 1 || month > 12) {
    return todayStr;
  }
  const [baseYearStr, baseMonthStr] = todayStr.split('-');
  let year = Number(baseYearStr) || new Date().getFullYear();
  const baseMonth = Number(baseMonthStr) || 1;
  if (baseMonth >= 11 && month <= 2) {
    year += 1;
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(day)}`;
}

export function inferGoogleColorIdFromText(text: string): GoogleCalendarColorId {
  const norm = normalizeTextKey(text);
  for (const info of Object.values(GOOGLE_CALENDAR_COLORS)) {
    const colorNameNorm = normalizeTextKey(info.name);
    if (norm.includes(colorNameNorm)) {
      return info.id;
    }
  }
  return resolveColorIdForCategory(text);
}

const METADATA_LABEL_PREFIX_RE =
  /^(horario|data|atributo|recompensa|objetivo|motivo|cor|local|descricao|dica|lembrete|calendario|agenda|status|prioridade)\s*:/i;

function stripMarkdownAndLeadingEmojis(value: string): string {
  return value
    .replace(/[*_`]/g, '')
    .replace(/^[\p{Emoji_Presentation}\p{Extended_Pictographic}\u2600-\u27BF\uFE0F\u200D\s]+/gu, '')
    .trim();
}

function isMetadataSubBulletLabel(rawStripped: string): boolean {
  const cleaned = normalizeTextKey(stripMarkdownAndLeadingEmojis(rawStripped));
  return METADATA_LABEL_PREFIX_RE.test(cleaned);
}

/**
 * Extracts Google Calendar create payloads from Orion's markdown bullets when the LLM
 * wrote "- 🎯 **Deep Work** (05/12 às 14:00) — *Cor: Uva (Foco Profundo)*" in prose
 * while omitting `acao.eventosGoogleParaCriar`.
 */
export function extractCalendarEventsFromMarkdown(
  markdownText: string,
  todayStr: string,
): GoogleCalendarCreateItem[] {
  if (!markdownText || !markdownText.trim()) return [];
  const lines = markdownText.split(/\r?\n/);
  const items: GoogleCalendarCreateItem[] = [];

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i].trim();
    if (!/^[-*•\d.)]+\s+/.test(rawLine)) continue;
    const stripped = rawLine.replace(/^[-*•\d.)]+\s+/, '').trim();
    if (isMetadataSubBulletLabel(stripped)) {
      continue;
    }

    let combined = stripped;
    for (let j = i + 1; j < lines.length && j <= i + 4; j++) {
      const nextTrim = lines[j].trim();
      if (!nextTrim) break;
      const nextStripped = nextTrim.replace(/^[-*•]+\s+/, '').trim();
      if (
        isMetadataSubBulletLabel(nextStripped) ||
        /^\s{2,}[-*•]/.test(lines[j]) ||
        /^\*[^*]+\*$/.test(nextTrim)
      ) {
        combined += ' ' + nextTrim;
      } else {
        break;
      }
    }

    const timeMatch = combined.match(/(?:às|as|@|\b)\s*([01]?\d|2[0-3]):([0-5]\d)\b/i);
    if (!timeMatch) continue;

    const dateMatch =
      combined.match(/\b(\d{4}-\d{2}-\d{2})\b/) ||
      combined.match(/\b(\d{1,2})\/(\d{1,2})\b/);
    const durMatch = combined.match(/(\d{1,3})\s*(?:min|minutos?)\b/i);
    const colorMatch = combined.match(/Cor:\s*([^\n·)]+)/i);

    let title = '';
    const boldMatch = stripped.match(/\*\*([^*]{3,120})\*\*/);
    if (boldMatch?.[1]) {
      title = boldMatch[1].trim();
    } else {
      title = stripped.split(/\s*(?:\(|\||—|–|\bàs\b)/i)[0].trim();
    }
    title = stripMarkdownAndLeadingEmojis(title);
    const normTitle = normalizeTextKey(title);
    if (
      title.length < 3 ||
      METADATA_LABEL_PREFIX_RE.test(normTitle) ||
      /^(horario|data|cor|local|objetivo|atributo|recompensa|lembrete):?$/i.test(normTitle)
    ) {
      continue;
    }

    const data = dateMatch
      ? dateMatch[0].includes('-')
        ? dateMatch[1]
        : parseCalendarDayMonthToISO(dateMatch[1], dateMatch[2], todayStr)
      : todayStr;
    const horario = `${timeMatch[1].padStart(2, '0')}:${timeMatch[2]}`;
    const defaultDuration = /pausa|descanso|desconex|along/.test(normTitle)
      ? 20
      : /deep work|codigo|engenharia|arquitetura|projeto/.test(normTitle)
        ? 60
        : 45;
    const duracaoMin = durMatch
      ? Math.max(15, Math.min(240, Number(durMatch[1])))
      : defaultDuration;
    const colorId = inferGoogleColorIdFromText(colorMatch?.[1] || `${title} ${combined}`);

    items.push({
      titulo: title.slice(0, 140),
      data,
      horario,
      duracaoMin,
      colorId,
      descricao: 'Sincronizado pelo Orion (META — Rotina & Disciplina)',
      lembreteMinutos: 15,
    });
  }

  return items;
}

function normalizeCreateCalendarItems(
  rawItems: unknown,
  todayStr: string,
): GoogleCalendarCreateItem[] {
  if (!Array.isArray(rawItems)) return [];
  const normalized: GoogleCalendarCreateItem[] = [];
  rawItems.forEach((raw) => {
    if (!raw || typeof raw !== 'object') return;
    const rec = raw as Record<string, unknown>;
    const rawTitle = String(rec.titulo ?? rec.title ?? rec.summary ?? '').trim();
    const titulo = stripMarkdownAndLeadingEmojis(rawTitle) || rawTitle;
    const normTitle = normalizeTextKey(titulo);
    if (
      !titulo ||
      /^(horario|data|cor|local|objetivo|atributo|recompensa|lembrete):?$/i.test(normTitle)
    ) {
      return;
    }
    const rawData = String(rec.data ?? rec.date ?? '').trim();
    const rawHorario = String(rec.horario ?? rec.time ?? '').trim();
    const rawDur = Number(rec.duracaoMin ?? rec.durationMin ?? 45);
    const rawColor = typeof rec.colorId === 'string' ? rec.colorId.trim() : undefined;
    const colorId = isValidGoogleColorId(rawColor)
      ? rawColor
      : inferGoogleColorIdFromText(`${titulo} ${String(rec.descricao ?? '')}`);

    normalized.push({
      titulo: titulo.slice(0, 140),
      data: /^\d{4}-\d{2}-\d{2}$/.test(rawData) ? rawData : todayStr,
      horario: /^\d{2}:\d{2}$/.test(rawHorario) ? rawHorario : '19:00',
      duracaoMin: Number.isFinite(rawDur) && rawDur >= 15 ? Math.min(240, Math.round(rawDur)) : 45,
      descricao:
        typeof rec.descricao === 'string' && rec.descricao.trim()
          ? rec.descricao.trim()
          : 'Agendado pelo Orion (META — Rotina & Disciplina)',
      colorId,
      local: typeof rec.local === 'string' && rec.local.trim() ? rec.local.trim() : undefined,
      lembreteMinutos:
        typeof rec.lembreteMinutos === 'number' && Number.isFinite(rec.lembreteMinutos)
          ? rec.lembreteMinutos
          : 15,
      diaTodo: Boolean(rec.diaTodo),
      recorrencia: Array.isArray(rec.recorrencia)
        ? rec.recorrencia.filter((r): r is string => typeof r === 'string' && r.trim().length > 0)
        : undefined,
    });
  });
  return normalized;
}

function isCalendarEventEditable(ev: { canEdit?: boolean; eventType?: string }): boolean {
  return ev.canEdit !== false && !isReadOnlyGoogleEventType(ev.eventType);
}

function attachCalendarIdsToMutations(
  rawAction: ChatActionPayload,
  calendarEvents: GoogleCalendarEvent[],
): ChatActionPayload {
  const byEventId = new Map(calendarEvents.map((e) => [e.id, e]));
  const findByTitle = (title?: string) => {
    const target = normalizeTextKey(title || '');
    if (!target) return undefined;
    return calendarEvents.find((e) => {
      const s = normalizeTextKey(e.summary);
      return s === target || s.includes(target) || target.includes(s);
    });
  };

  const edits: GoogleCalendarUpdateItem[] | undefined = Array.isArray(rawAction.eventosGoogleParaEditar)
    ? rawAction.eventosGoogleParaEditar.flatMap((ev) => {
        const matched = byEventId.get(ev.googleEventId) || findByTitle(ev.tituloAtual);
        if (matched && !isCalendarEventEditable(matched)) {
          return [];
        }
        return [
          {
            ...ev,
            googleEventId: matched?.id || ev.googleEventId,
            calendarId: ev.calendarId || matched?.calendarId,
            accountEmail: ev.accountEmail || matched?.accountEmail,
          },
        ];
      })
    : undefined;

  const deletes: GoogleCalendarDeleteItem[] | undefined = Array.isArray(
    rawAction.eventosGoogleParaExcluir,
  )
    ? rawAction.eventosGoogleParaExcluir.flatMap((ev) => {
        const matched = byEventId.get(ev.googleEventId) || findByTitle(ev.titulo);
        if (matched && !isCalendarEventEditable(matched)) {
          return [];
        }
        return [
          {
            ...ev,
            googleEventId: matched?.id || ev.googleEventId,
            calendarId: ev.calendarId || matched?.calendarId,
            accountEmail: ev.accountEmail || matched?.accountEmail,
            data: ev.data || matched?.date,
            horario: ev.horario || matched?.startTime,
          },
        ];
      })
    : undefined;

  return {
    ...rawAction,
    eventosGoogleParaEditar: edits,
    eventosGoogleParaExcluir: deletes,
  };
}

function buildDeleteFallbackItems(
  userPrompt: string,
  calendarEvents: GoogleCalendarEvent[],
): GoogleCalendarDeleteItem[] {
  const editable = calendarEvents.filter((e) => isCalendarEventEditable(e));
  const normPrompt = normalizeTextKey(userPrompt);
  const deleteAll = /\b(tudo|todos|todas|inteir[oa]|complet[oa]|limp\w*|zer\w*)\b/.test(normPrompt);

  let selected = editable;
  if (!deleteAll) {
    const stopWords = new Set([
      'excluir',
      'exclua',
      'apagar',
      'apague',
      'remover',
      'remova',
      'deletar',
      'delete',
      'evento',
      'eventos',
      'google',
      'calendar',
      'calendario',
      'agenda',
      'esse',
      'esses',
      'essa',
      'essas',
      'todos',
      'todas',
      'tudo',
      'para',
      'com',
      'que',
      'esta',
      'estao',
      'meu',
      'minha',
      'dos',
      'das',
      'por',
      'favor',
      'duplicado',
      'duplicados',
      'repetido',
      'repetidos',
    ]);
    const tokens = normPrompt
      .split(/[^a-z0-9:]+/)
      .filter((t) => t.length >= 3 && !stopWords.has(t));

    const matched = editable.filter((ev) => {
      const hay = normalizeTextKey(`${ev.summary} ${ev.date} ${ev.startTime || ''}`);
      return tokens.some((tok) => hay.includes(tok));
    });

    if (matched.length > 0) {
      selected = matched;
    } else if (/duplicad|repetid|errad|lixo/.test(normPrompt)) {
      const seen = new Set<string>();
      const dupOrGarbage = editable.filter((ev) => {
        const cleanTitle = normalizeTextKey(ev.summary);
        if (/^(horario|data|cor):?$/i.test(cleanTitle)) return true;
        const key = `${cleanTitle}::${ev.date}::${ev.startTime || ''}`;
        if (seen.has(key)) return true;
        seen.add(key);
        return false;
      });
      selected = dupOrGarbage;
    } else {
      selected = [];
    }
  }

  return selected.slice(0, 60).map((ev) => ({
    googleEventId: ev.id,
    calendarId: ev.calendarId,
    accountEmail: ev.accountEmail,
    titulo: ev.summary,
    data: ev.date,
    horario: ev.allDay ? 'Dia todo' : ev.startTime,
    motivo: deleteAll ? 'Limpeza completa solicitada pelo usuário' : 'Exclusão solicitada pelo usuário',
  }));
}

/**
 * Guarantees a valid `ChatActionPayload` for Google Calendar permission popup & sync
 * whenever the user requested Calendar sync or the LLM promised a Calendar popup in prose
 * while omitting or emptying `acao.eventosGoogleParaCriar`.
 */
export function resolveCalendarActionWithFallback(params: {
  rawAction: Omit<ChatActionPayload, 'aplicado' | 'recusado'> | ChatActionPayload | undefined | null;
  userPrompt: string;
  aiResponseText: string;
  todayStr: string;
  googleConnected: boolean;
  conversationHistory?: ChatMessage[];
  stateMissions?: Mission[];
  attributes?: Attribute[];
  calendarEvents?: GoogleCalendarEvent[];
}): ChatActionPayload | undefined {
  const {
    rawAction,
    userPrompt,
    aiResponseText,
    todayStr,
    googleConnected,
    conversationHistory = [],
    stateMissions = [],
    attributes = [],
    calendarEvents = [],
  } = params;

  const isReadOnly = detectCalendarReadOnlyIntent(userPrompt);
  const isDeleteIntent = detectCalendarDeleteIntent(userPrompt);
  const isWriteIntent = detectCalendarWriteIntent(userPrompt);
  const wantsCal = Boolean(rawAction?.adicionarAoCalendario) || detectCalendarIntentInPrompt(userPrompt);

  if (rawAction && rawAction.tipo !== 'nenhuma') {
    if (rawAction.tipo === 'gerenciar_google_calendar') {
      const normalizedCreate = normalizeCreateCalendarItems(
        rawAction.eventosGoogleParaCriar,
        todayStr,
      );
      const hasEdits =
        Array.isArray(rawAction.eventosGoogleParaEditar) &&
        rawAction.eventosGoogleParaEditar.length > 0;
      const hasDeletes =
        Array.isArray(rawAction.eventosGoogleParaExcluir) &&
        rawAction.eventosGoogleParaExcluir.length > 0;

      // If user explicitly asked ONLY to read/inspect Google Calendar, suppress spurious unrequested creates
      if (isReadOnly && !hasEdits && !hasDeletes) {
        return undefined;
      }

      if (normalizedCreate.length > 0 || hasEdits || hasDeletes) {
        const attached = attachCalendarIdsToMutations(
          {
            ...rawAction,
            tipo: 'gerenciar_google_calendar',
            adicionarAoCalendario: true,
            eventosGoogleParaCriar: normalizedCreate,
            aplicado: false,
            recusado: false,
          },
          calendarEvents,
        );
        const remainingEdits = attached.eventosGoogleParaEditar?.length || 0;
        const remainingDeletes = attached.eventosGoogleParaExcluir?.length || 0;
        if (normalizedCreate.length > 0 || remainingEdits > 0 || remainingDeletes > 0) {
          return attached;
        }
      }
      // Fall through to prose/history/delete recovery if the model returned empty arrays
    } else {
      return {
        ...rawAction,
        adicionarAoCalendario: isReadOnly ? false : wantsCal,
        aplicado: false,
        recusado: false,
      };
    }
  }

  if (!googleConnected) return undefined;

  // Never invent Calendar creations on pure read-only queries ("Olhe meu google calendar atual inteiro")
  if (isReadOnly) {
    return undefined;
  }

  // Deterministic delete fallback when user asks to delete/clear Google Calendar events
  if (isDeleteIntent && calendarEvents.length > 0) {
    const deleteItems = buildDeleteFallbackItems(userPrompt, calendarEvents);
    if (deleteItems.length > 0) {
      return {
        tipo: 'gerenciar_google_calendar',
        tituloCard:
          deleteItems.length === 1
            ? `Excluir "${deleteItems[0].titulo}" do Google Calendar`
            : `Excluir ${deleteItems.length} eventos do Google Calendar`,
        adicionarAoCalendario: true,
        eventosGoogleParaExcluir: deleteItems,
        aplicado: false,
        recusado: false,
      };
    }
    return undefined;
  }

  const normAi = normalizeTextKey(aiResponseText);
  const aiPromisedPopup =
    /(pop-?up de permissao[^\n.]{0,60}google calendar|sincroniz\w*[^\n.]{0,40}google calendar|eventos estarao salvos na sua agenda)/.test(
      normAi,
    );
  const asksCalendarWrite = isWriteIntent || aiPromisedPopup;

  if (!asksCalendarWrite) return undefined;

  // 1. Extract directly from AI's current markdown bullets
  const fromCurrentAi = extractCalendarEventsFromMarkdown(aiResponseText, todayStr);
  if (fromCurrentAi.length > 0) {
    return {
      tipo: 'gerenciar_google_calendar',
      tituloCard: 'Sincronizar eventos no Google Calendar',
      adicionarAoCalendario: true,
      eventosGoogleParaCriar: fromCurrentAi,
      aplicado: false,
      recusado: false,
    };
  }

  // 2. Recover from recent assistant turns (proposed missions in text or operacoesAppPropostas)
  for (let i = conversationHistory.length - 1; i >= Math.max(0, conversationHistory.length - 4); i--) {
    const msg = conversationHistory[i];
    if (msg.role !== 'assistant') continue;

    const appAddOp = msg.operacoesAppPropostas?.find((op) => op.tipo === 'adicionar_missoes');
    const candidateMissions =
      appAddOp?.missoes?.length
        ? appAddOp.missoes
        : msg.acao?.missoesParaAdicionar?.length
          ? msg.acao.missoesParaAdicionar
          : extractSuggestedMissionsFromMarkdown(msg.content, attributes, todayStr);

    if (candidateMissions.length > 0) {
      return {
        tipo: 'gerenciar_google_calendar',
        tituloCard: 'Sincronizar blocos no Google Calendar',
        adicionarAoCalendario: true,
        eventosGoogleParaCriar: candidateMissions.map((m) => ({
          titulo: m.titulo,
          data: m.data || todayStr,
          horario: m.horario || '19:00',
          duracaoMin: m.duracaoMin || 45,
          colorId: inferGoogleColorIdFromText(`${m.atributo} ${m.titulo}`),
          descricao: `Atributo: ${m.atributo} · +${m.xp} XP · +${m.moedas} moedas`,
          lembreteMinutos: 15,
        })),
        aplicado: false,
        recusado: false,
      };
    }

    const fromHistCal = extractCalendarEventsFromMarkdown(msg.content, todayStr);
    if (fromHistCal.length > 0) {
      return {
        tipo: 'gerenciar_google_calendar',
        tituloCard: 'Sincronizar eventos no Google Calendar',
        adicionarAoCalendario: true,
        eventosGoogleParaCriar: fromHistCal,
        aplicado: false,
        recusado: false,
      };
    }
  }

  // 3. Final fallback: pending unsynced missions in app state
  const pendingUnsynced = stateMissions
    .filter((m) => !m.completed && !m.googleEventId && m.date >= todayStr)
    .slice(0, 6);
  if (pendingUnsynced.length > 0) {
    const attrMap = new Map(attributes.map((a) => [a.id, a]));
    return {
      tipo: 'gerenciar_google_calendar',
      tituloCard: 'Sincronizar missões no Google Calendar',
      adicionarAoCalendario: true,
      eventosGoogleParaCriar: pendingUnsynced.map((m) => {
        const attr = attrMap.get(m.attributeId);
        return {
          titulo: m.title,
          data: m.date,
          horario: m.time || '19:00',
          duracaoMin: m.durationMin || 45,
          colorId: resolveMissionColorId(attr?.name, attr?.color),
          descricao: `Atributo: ${attr?.name || 'META'} · +${m.xp} XP · +${m.coins} moedas`,
          lembreteMinutos: 15,
        };
      }),
      aplicado: false,
      recusado: false,
    };
  }

  return undefined;
}

