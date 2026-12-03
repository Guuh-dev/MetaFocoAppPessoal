import type {
  ChatActionPayload,
  ChatMessage,
  MemoryCategory,
  OrionMemory,
} from '../types/meta';
import { GOOGLE_CALENDAR_COLORS, isValidGoogleColorId } from './calendarHelpers';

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
      const colorInfo = isValidGoogleColorId(ev.colorId)
        ? GOOGLE_CALENDAR_COLORS[ev.colorId]
        : undefined;
      const metaParts = [
        ev.diaTodo ? `${ev.data} (dia todo)` : `${ev.data} às ${ev.horario} · ${ev.duracaoMin} min`,
        colorInfo ? `Cor: ${colorInfo.name}` : null,
        ev.local ? `Local: ${ev.local}` : null,
        Number.isFinite(ev.lembreteMinutos) ? `Lembrete: ${ev.lembreteMinutos} min` : null,
        ev.recorrencia?.length ? 'Recorrente' : null,
      ].filter(Boolean);

      details.push({
        actionLabel: 'Criar',
        title: ev.titulo,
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
