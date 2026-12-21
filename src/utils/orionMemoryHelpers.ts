import type {
  AppMutationOperation,
  Attribute,
  ChatActionPayload,
  ChatMessage,
  GoogleCalendarCreateItem,
  GoogleCalendarDeleteItem,
  GoogleCalendarEvent,
  GoogleCalendarUpdateItem,
  MemoryCategory,
  MemoryLayer,
  Mission,
  OrionMemory,
  ProposedBlock,
  SuggestedMission,
} from '../types/meta';
import { addDaysISO } from './metaEngine';
import { resolveEffectiveMissionDateForTime } from './timeSlotSolver';
import {
  GOOGLE_CALENDAR_COLORS,
  type GoogleCalendarColorId,
  detectCalendarDeduplicateIntent,
  detectCalendarDeleteIntent,
  detectCalendarIntentInPrompt,
  detectCalendarReadOnlyIntent,
  detectCalendarReplaceIntent,
  detectCalendarWriteIntent,
  isBrokenCalendarMetadataTitle,
  isReadOnlyGoogleEventType,
  isValidGoogleColorId,
  resolveColorIdForCategory,
  resolveMissionColorId,
} from './calendarHelpers';
import {
  METADATA_ONLY_TITLE_RE,
  buildScheduleDedupKey,
  normalizeTextKey,
  stripMarkdownAndLeadingEmojis,
} from './textHelpers';
import {
  isUniversalCalendarDeleteIntent,
  resolveOrionDateScope,
} from './orionIntentHelpers';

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

const VALID_LAYERS = new Set<MemoryLayer>(['semantic', 'episodic', 'procedural']);

export function normalizeMemoryLayer(raw: unknown): MemoryLayer | undefined {
  return typeof raw === 'string' && VALID_LAYERS.has(raw as MemoryLayer)
    ? (raw as MemoryLayer)
    : undefined;
}

export function classifyMemoryLayer(
  content: string,
  category?: MemoryCategory | string,
): MemoryLayer {
  const norm = (content || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  if (
    /\b(lancou|concluiu|terminou|recente\w*|esta\s+semana|essa\s+semana|maratona|milestone|v\d+\.\d+|ontem|hoje)\b/.test(
      norm,
    )
  ) {
    return 'episodic';
  }

  if (
    /\b(sempre|nunca|proibido|prefer\w*|bloco|50\/10|50\s*min|hidrat\w*|pausa|janela|nivel\s+intermediario|nivel\s+avancado|iniciante|regra|horario)\b/.test(
      norm,
    ) ||
    category === 'preferencia' ||
    category === 'restricao' ||
    category === 'rotina'
  ) {
    return 'procedural';
  }

  return 'semantic';
}

export function formatMemoriesByLayer(
  memories: ReadonlyArray<{ content: string; category?: string; layer?: MemoryLayer }>,
): string {
  if (!Array.isArray(memories) || memories.length === 0) {
    return 'Nenhuma memória permanente salva ainda.';
  }
  const buckets: Record<MemoryLayer, string[]> = {
    semantic: [],
    episodic: [],
    procedural: [],
  };
  for (const m of memories.slice(0, 40)) {
    if (!m?.content) continue;
    const layer = normalizeMemoryLayer(m.layer) ?? classifyMemoryLayer(m.content, m.category);
    buckets[layer].push(`- [${m.category || 'rotina'}] ${m.content}`);
  }
  const sections: string[] = [];
  if (buckets.semantic.length > 0) {
    sections.push(`* SEMÂNTICA (Perfil técnico, stack & ferramentas):\n${buckets.semantic.join('\n')}`);
  }
  if (buckets.episodic.length > 0) {
    sections.push(`* EPISÓDICA (Marcos recentes & contexto ativo):\n${buckets.episodic.join('\n')}`);
  }
  if (buckets.procedural.length > 0) {
    sections.push(`* PROCEDURAL (Regras de execução, rigor & preferências):\n${buckets.procedural.join('\n')}`);
  }
  return sections.join('\n') || 'Nenhuma memória permanente salva ainda.';
}

const MEMORY_STOP_WORDS = new Set([
  'para', 'como', 'mais', 'menos', 'muito', 'muita', 'tudo', 'todos', 'todas',
  'isso', 'essa', 'esse', 'aqui', 'hoje', 'amanha', 'ontem', 'agora', 'depois',
  'antes', 'sobre', 'entre', 'onde', 'quando', 'quero', 'preciso', 'fazer',
  'minha', 'meus', 'minhas', 'seus', 'suas', 'voce', 'comigo', 'pelo', 'pela',
]);

/**
 * Identifies a canonical routine/preference slot for contradiction superseding.
 * Only returns a slot for clearly exclusive single-valued facts (e.g. wake time,
 * sleep time, workout window, focus cadence) so unrelated memories are never evicted.
 */
export function extractMemoryTopicSlot(
  content: string,
  category?: MemoryCategory | string,
): string | null {
  const norm = (content || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
  if (!norm) return null;

  const hasTimeOrPeriod =
    /\b(?:\d{1,2}(?::\d{2}|h\d{0,2})?|pela\s+manha|de\s+manha|a\s+tarde|a\s+noite|de\s+madrugada)\b/.test(
      norm,
    );

  if (/\bacord\w*\b/.test(norm) && hasTimeOrPeriod) return 'routine:wake_time';
  if (/\b(?:durm\w*|dorm\w*|vai\s+dormir|hora\s+de\s+dormir)\b/.test(norm) && hasTimeOrPeriod) {
    return 'routine:sleep_time';
  }
  if (/\b(?:trein\w*|academia|musculac\w*)\b/.test(norm) && hasTimeOrPeriod) {
    return 'routine:workout_time';
  }
  if (/\balmoc\w*\b/.test(norm) && hasTimeOrPeriod) return 'routine:lunch_time';
  if (
    /\b(?:bloco\w*\s+de\s+foco|ciclo\w*\s+de\s+foco|pomodoro)\b/.test(norm) &&
    /\b(?:\d{2}\/\d{1,2}|\d{2,3}\s*min)\b/.test(norm)
  ) {
    return 'preference:focus_cadence';
  }
  if (
    (category === 'objetivo' || !category) &&
    /\b(?:meta\s+principal|objetivo\s+principal|foco\s+principal)\b/.test(norm)
  ) {
    return 'goal:primary_goal';
  }
  return null;
}

/**
 * Ranks persistent memories by relevance to the current user prompt, memory layer
 * importance (procedural/restrictions first), and recency.
 */
export function rankMemoriesForPrompt<
  T extends {
    content: string;
    category?: MemoryCategory | string;
    layer?: MemoryLayer;
    updatedAt?: string;
    createdAt?: string;
  },
>(memories: ReadonlyArray<T>, userPrompt = '', limit = 24): T[] {
  if (!Array.isArray(memories) || memories.length === 0) return [];
  const cap = Math.max(1, Math.min(40, Math.floor(limit)));

  const promptTokens = Array.from(
    new Set(
      (userPrompt || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .split(/[^a-z0-9]+/)
        .filter((tok) => tok.length >= 3 && !MEMORY_STOP_WORDS.has(tok)),
    ),
  );

  const categoryWeight: Record<string, number> = {
    restricao: 4,
    preferencia: 3,
    rotina: 3,
    objetivo: 2.5,
    estudo: 2,
  };
  const layerWeight: Record<MemoryLayer, number> = {
    procedural: 5,
    semantic: 4,
    episodic: 2.5,
  };

  return memories
    .map((memory, index) => {
      const contentNorm = (memory.content || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
      const layer =
        normalizeMemoryLayer(memory.layer) ??
        classifyMemoryLayer(memory.content, memory.category);

      let lexicalHits = 0;
      for (const tok of promptTokens) {
        if (contentNorm.includes(tok)) lexicalHits += 1;
      }

      const lexicalScore = Math.min(24, lexicalHits * 6);
      const baseScore =
        (layerWeight[layer] ?? 2) + (categoryWeight[memory.category || 'rotina'] ?? 1.5);
      const ts = Date.parse(memory.updatedAt || memory.createdAt || '');
      const recencyTieBreaker = Number.isFinite(ts) ? ts : 0;

      return {
        memory,
        score: lexicalScore + baseScore,
        recencyTieBreaker,
        index,
      };
    })
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.recencyTieBreaker !== a.recencyTieBreaker) {
        return b.recencyTieBreaker - a.recencyTieBreaker;
      }
      return a.index - b.index;
    })
    .slice(0, cap)
    .map((entry) => entry.memory);
}

/**
 * Deduplicates incoming memories against existing ones (case/accent/whitespace insensitive),
 * supersedes outdated memories sharing the same exclusive routine/preference slot,
 * and enforces the 500-char blueprint limit.
 */
export function mergeUniqueMemories(
  existing: OrionMemory[],
  incoming: { content: string; category: MemoryCategory; layer?: MemoryLayer; source?: 'orion' | 'usuario' }[],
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
  const supersededSlots = new Set<string>();

  incoming.forEach((item, idx) => {
    const trimmed = item.content.trim().slice(0, 500);
    if (trimmed.length < 3) return;
    const key = norm(trimmed);
    if (seen.has(key)) return;
    seen.add(key);
    const category = normalizeMemoryCategory(item.category);
    const layer = normalizeMemoryLayer(item.layer) ?? classifyMemoryLayer(trimmed, category);
    const slot = extractMemoryTopicSlot(trimmed, category);
    if (slot) {
      supersededSlots.add(slot);
      // If multiple incoming entries hit the same slot, keep only the latest one
      for (let i = added.length - 1; i >= 0; i--) {
        if (extractMemoryTopicSlot(added[i].content, added[i].category) === slot) {
          added.splice(i, 1);
        }
      }
    }
    added.push({
      id: sanitizeFirestoreId(`mem_${Date.now().toString(36)}_${idx}_${Math.random().toString(36).slice(2, 6)}`),
      content: trimmed,
      category,
      layer,
      source: item.source || 'orion',
      createdAt: nowISO,
      updatedAt: nowISO,
    });
  });

  const retainedExisting =
    supersededSlots.size === 0
      ? existing
      : existing.filter((m) => {
          const slot = extractMemoryTopicSlot(m.content, m.category);
          return !slot || !supersededSlots.has(slot);
        });

  return {
    nextMemories: [...added, ...retainedExisting].slice(0, 80),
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

export function sanitizeGoogleColorId(
  raw: unknown,
  fallbackText = '',
): GoogleCalendarColorId {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const asStr = String(Math.round(raw));
    if (isValidGoogleColorId(asStr)) return asStr;
  }
  if (typeof raw === 'string') {
    const direct = raw.trim();
    if (isValidGoogleColorId(direct)) return direct;
    const digitsMatch = direct.match(/\b(1[01]|[1-9])\b/);
    if (digitsMatch && isValidGoogleColorId(digitsMatch[1])) {
      return digitsMatch[1];
    }
    const inferredByColorName = inferGoogleColorIdFromText(direct);
    if (direct) return inferredByColorName;
  }
  return fallbackText ? inferGoogleColorIdFromText(fallbackText) : '3';
}

export function normalizeTimeHHMM(raw: unknown, fallback = '19:00'): string {
  const str = typeof raw === 'string' ? raw.trim() : '';
  const match = str.match(/^([01]?\d|2[0-3]):([0-5]\d)/);
  if (match) {
    return `${match[1].padStart(2, '0')}:${match[2]}`;
  }
  return fallback;
}

const INVERTED_QUICK_REPLY_RE =
  /^(?:bom\s+(?:jogo|treino|trabalho|descanso|estudo|dia|fim\s+de\s+semana)|boa\s+(?:aula|sorte|noite|tarde|divers[aã]o|jogatina|sess[aã]o)|divirta-se|aproveite|parab[eé]ns|fique\s+[àa]\s+vontade|de\s+nada|conte\s+comigo|estou\s+(?:aqui|à\s+disposi[çc][aã]o)|qualquer\s+coisa)/i;

const FAKE_CONFIRMATION_QUICK_REPLY_RE =
  /^(?:confirm\w*|aprov\w*|permit\w*|autoriz\w*|aceit\w*\s+altera\w*|aplicar\s+no\s+pop-?up|sim,\s*(?:confirm\w*|aplic\w*|atualiz\w*|exclu\w*|cri\w*))\b|\bconfirmar\s+(?:simbolos|notificac\w*|alterac\w*|limpeza|exclus\w*|sincroniz\w*|criac\w*|edic\w*|miss\w*|rotina|eventos)\b/i;

/**
 * Keeps only short first-person user quick-reply chips and filters out
 * inverted assistant-to-user remarks AND fake confirmation chips
 * (since confirmations happen strictly via Permission Popups or Action Cards).
 */
export function sanitizeQuickReplies(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const cleaned = raw
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.replace(/\s+/g, ' ').trim())
    .filter((item) => item.length >= 2 && item.length <= 60)
    .filter((item) => {
      const norm = normalizeTextKey(item);
      return (
        !INVERTED_QUICK_REPLY_RE.test(item) &&
        !INVERTED_QUICK_REPLY_RE.test(norm) &&
        !FAKE_CONFIRMATION_QUICK_REPLY_RE.test(item) &&
        !FAKE_CONFIRMATION_QUICK_REPLY_RE.test(norm)
      );
    })
    .slice(0, 3);
  return cleaned.length > 0 ? cleaned : undefined;
}

/**
 * Formats a chat turn including structured metadata of proposed/applied App META and Calendar actions
 * so the LLM never loses short-term conversational memory across turns.
 */
export function buildConversationTurnSummary(
  msg: Pick<
    ChatMessage,
    | 'role'
    | 'content'
    | 'operacoesAppPropostas'
    | 'operacoesAppStatus'
    | 'resumoExecucaoApp'
    | 'acao'
    | 'proposedBlocks'
    | 'lastSuggestedItems'
    | 'lastCreatedItems'
    | 'lastTargetDate'
    | 'lastTargetPlatform'
  >,
): string {
  const base = String(msg.content || '').trim();
  if (msg.role !== 'assistant') return base;

  const summaryParts: string[] = [];

  if (Array.isArray(msg.resumoExecucaoApp) && msg.resumoExecucaoApp.length > 0) {
    summaryParts.push(
      `App META (${msg.operacoesAppStatus || 'aplicado'}): ${msg.resumoExecucaoApp.slice(0, 5).join('; ')}`,
    );
  } else if (Array.isArray(msg.operacoesAppPropostas) && msg.operacoesAppPropostas.length > 0) {
    const opSummary = msg.operacoesAppPropostas
      .slice(0, 4)
      .map((op) => {
        if (op.tipo === 'adicionar_missoes' && op.missoes?.length) {
          return `adicionar_missoes(${op.missoes
            .slice(0, 5)
            .map((m) => `${m.titulo}@${m.data} ${m.horario}`)
            .join(', ')})`;
        }
        if (op.tipo === 'editar_missoes' && op.edicoesMissoes?.length) {
          return `editar_missoes(${op.edicoesMissoes
            .slice(0, 5)
            .map((ed) => `${ed.novoTitulo || ed.tituloAtual}${ed.notificationSymbol ? ` ${ed.notificationSymbol}` : ''}`)
            .join(', ')})`;
        }
        if (op.titulos?.length) {
          return `${op.tipo}(${op.titulos.slice(0, 4).join(', ')})`;
        }
        return op.tipo;
      })
      .join(', ');
    summaryParts.push(`App META (${msg.operacoesAppStatus || 'pendente'}): ${opSummary}`);
  }

  if (msg.acao && msg.acao.tipo !== 'nenhuma') {
    const calStatus = msg.acao.aplicado ? 'aplicado' : msg.acao.recusado ? 'recusado' : 'pendente';
    if (msg.acao.tipo === 'gerenciar_google_calendar') {
      const c = msg.acao.eventosGoogleParaCriar?.length || 0;
      const e = msg.acao.eventosGoogleParaEditar?.length || 0;
      const d = msg.acao.eventosGoogleParaExcluir?.length || 0;
      summaryParts.push(`Google Calendar (${calStatus}): criar=${c}, editar=${e}, excluir=${d}`);
    } else if (msg.acao.tipo === 'adicionar_missoes' && msg.acao.missoesParaAdicionar?.length) {
      summaryParts.push(
        `Sugestão de missões (${calStatus}): ${msg.acao.missoesParaAdicionar
          .slice(0, 5)
          .map((m) => `${m.titulo}@${m.horario}`)
          .join(', ')}`,
      );
    }
  }

  if (
    msg.proposedBlocks?.length ||
    msg.lastSuggestedItems?.length ||
    msg.lastCreatedItems?.length ||
    msg.lastTargetDate ||
    msg.lastTargetPlatform
  ) {
    summaryParts.push(
      `Contexto estruturado: ${JSON.stringify({
        proposedBlocks: msg.proposedBlocks?.slice(0, 8) || [],
        lastSuggestedItems: msg.lastSuggestedItems?.slice(0, 6) || [],
        lastCreatedItems: msg.lastCreatedItems?.slice(0, 6) || [],
        lastTargetDate: msg.lastTargetDate,
        lastTargetPlatform: msg.lastTargetPlatform,
      })}`,
    );
  }

  if (summaryParts.length === 0) return base;
  return `${base}\n[CONTEXTO DE AÇÕES DO TURNO: ${summaryParts.join(' | ')}]`;
}

/**
 * Deterministically captures durable user routine facts/preferences stated in chat
 * without waiting solely for Gemini `memoriasParaSalvar`.
 */
export function extractImplicitUserMemories(
  userPrompt: string,
): { content: string; category: MemoryCategory }[] {
  const raw = String(userPrompt || '').replace(/\s+/g, ' ').trim();
  if (!raw || raw.length < 10 || raw.length > 400 || raw.includes('?')) {
    return [];
  }
  const norm = normalizeTextKey(raw);
  // Ignore pure imperative commands targeting missions/calendar
  if (
    /^(?:crie|exclua|apague|limpe|coloca|coloque|adicione|edite|remova|mude|troque|mostre|veja|olhe|faca|faz)\b/.test(
      norm,
    )
  ) {
    return [];
  }

  const results: { content: string; category: MemoryCategory }[] = [];
  const seen = new Set<string>();
  const pushMem = (snippet: string, category: MemoryCategory) => {
    const cleaned = snippet
      .replace(/^[,.\s-]+|[,.\s-]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length < 8 || cleaned.length > 140) return;
    const formatted = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
    const key = normalizeTextKey(formatted);
    if (seen.has(key)) return;
    seen.add(key);
    results.push({ content: formatted, category });
  };

  const clauses = raw
    .split(/[\n.;!?]+/)
    .map((s) =>
      s
        .replace(/^(?:anota\s+a[ií]\s+que|lembra\s+que|salva\s+que)\s*/i, '')
        .replace(/^(?:eu\s+)?(?:sempre\s+)?prefiro\b/i, 'Prefere')
        .trim(),
    )
    .filter(Boolean);
  for (const clause of clauses) {
    const cNorm = normalizeTextKey(clause);
    if (clause.length > 150) continue;

    if (
      /\b(?:eu\s+)?(?:sempre\s+)?(?:acordo|durmo|treino|estudo|trabalho|almoco)\s+(?:\S+\s+){0,4}(?:as\s+\d{1,2}(?::\d{2}|h\d{0,2})?|pela\s+manha|a\s+tarde|a\s+noite|de\s+madrugada)\b/i.test(
        cNorm,
      )
    ) {
      pushMem(clause, 'rotina');
      continue;
    }

    if (
      /\b(?:nao\s+posso|nao\s+consigo|tenho\s+restricao|evito\s+(?:fazer|estudar|treinar))\b/i.test(
        cNorm,
      )
    ) {
      pushMem(clause, 'restricao');
      continue;
    }

    if (
      /\b(?:eu\s+)?(?:prefiro|prefere|meu\s+horario\s+(?:favorito|preferido)\s+e|gosto\s+mais\s+de|nao\s+gosto\s+de)\b/i.test(
        cNorm,
      )
    ) {
      pushMem(clause, 'preferencia');
      continue;
    }

    if (
      /\b(?:estou\s+estudando|minha\s+prova\s+e|meu\s+estudo\s+e|quero\s+aprender)\b/i.test(
        cNorm,
      )
    ) {
      pushMem(clause, 'estudo');
      continue;
    }

    if (
      /\b(?:minha\s+meta\s+(?:principal|atual)?\s*e|meu\s+foco\s+(?:principal|atual)?\s*e|meu\s+objetivo\s+(?:principal|atual)?\s*e|estou\s+(?:desenvolvendo|construindo)\s+(?:o|um|meu))\b/i.test(
        cNorm,
      )
    ) {
      pushMem(clause, 'objetivo');
    }
  }

  return results.slice(0, 3);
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
    if (!titulo || METADATA_ONLY_TITLE_RE.test(normTitle)) {
      return;
    }
    const rawData = String(rec.data ?? rec.date ?? '').trim();
    const rawHorario = rec.horario ?? rec.time ?? '';
    const rawDur = Number(rec.duracaoMin ?? rec.durationMin ?? 45);
    const colorId = sanitizeGoogleColorId(rec.colorId, `${titulo} ${String(rec.descricao ?? '')}`);

    normalized.push({
      titulo: titulo.slice(0, 140),
      data: /^\d{4}-\d{2}-\d{2}$/.test(rawData) ? rawData : todayStr,
      horario: normalizeTimeHHMM(rawHorario, '19:00'),
      duracaoMin: Number.isFinite(rawDur) && rawDur >= 15 ? Math.min(240, Math.round(rawDur)) : 45,
      ...(typeof rec.calendarId === 'string' && rec.calendarId.trim()
        ? { calendarId: rec.calendarId.trim() }
        : {}),
      ...(typeof rec.accountEmail === 'string' && rec.accountEmail.trim()
        ? { accountEmail: rec.accountEmail.trim() }
        : {}),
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

function resolveCalendarDateMention(text: string, todayStr: string): string | undefined {
  const scope = resolveOrionDateScope(text, todayStr);
  if (scope?.kind === 'date') return scope.startDate;
  const isoMatch = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch) return isoMatch[1];
  const normalized = normalizeTextKey(text);
  if (/\bdepois de amanha\b/.test(normalized)) return addDaysISO(todayStr, 2);
  if (/\bamanha\b/.test(normalized)) return addDaysISO(todayStr, 1);
  if (/\bhoje\b/.test(normalized)) return todayStr;

  const dayMonthMatch = text.match(/\b([0-3]?\d)\/([01]?\d)(?:\/(\d{2,4}))?\b/);
  if (dayMonthMatch) {
    const [, dayText, monthText, yearText] = dayMonthMatch;
    const todayYear = Number(todayStr.slice(0, 4));
    let year = yearText ? Number(yearText) : todayYear;
    if (year < 100) year += 2000;
    const month = Number(monthText);
    const day = Number(dayText);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
      month < 1 ||
      month > 12 ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) {
      return undefined;
    }
    return date.toISOString().slice(0, 10);
  }

  const weekdayNames = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
  const weekdayMatch = normalized.match(
    /\b(proxima\s+)?(domingo|segunda(?:\s+feira)?|terca(?:\s+feira)?|quarta(?:\s+feira)?|quinta(?:\s+feira)?|sexta(?:\s+feira)?|sabado)\b/,
  );
  if (weekdayMatch) {
    const weekday = weekdayNames.findIndex((name) => weekdayMatch[2].startsWith(name));
    const todayWeekday = new Date(`${todayStr}T12:00:00Z`).getUTCDay();
    const offset = (weekday - todayWeekday + 7) % 7 || 7;
    return addDaysISO(todayStr, offset);
  }
  return undefined;
}

function isCalendarEventEditable(ev: { canEdit?: boolean; eventType?: string }): boolean {
  return ev.canEdit !== false && !isReadOnlyGoogleEventType(ev.eventType);
}

/**
 * Returns excess duplicate (and optionally broken metadata) editable Google Calendar events,
 * preserving strictly 1 best copy per `(date, normalizedTitle, startTime)`.
 */
export function findDuplicateCalendarEvents(
  events: GoogleCalendarEvent[],
  options?: {
    date?: string;
    includeBrokenMetadata?: boolean;
    linkedEventIds?: Set<string>;
  },
): GoogleCalendarEvent[] {
  const filterDate =
    options?.date && /^\d{4}-\d{2}-\d{2}$/.test(options.date) ? options.date : undefined;
  const editable = events.filter(
    (e) => isCalendarEventEditable(e) && (!filterDate || e.date === filterDate),
  );
  const includeBroken = options?.includeBrokenMetadata !== false;
  const linkedIds = options?.linkedEventIds;

  const toRemoveIds = new Set<string>();
  const groups = new Map<string, GoogleCalendarEvent[]>();

  for (const ev of editable) {
    if (includeBroken && isBrokenCalendarMetadataTitle(ev.summary)) {
      toRemoveIds.add(ev.id);
      continue;
    }
    const key = buildScheduleDedupKey({
      date: ev.date,
      title: ev.summary,
      startTime: ev.startTime,
      allDay: ev.allDay,
    });
    if (!key) continue;
    const list = groups.get(key);
    if (list) list.push(ev);
    else groups.set(key, [ev]);
  }

  const scoreEvent = (ev: GoogleCalendarEvent): number => {
    let score = 0;
    if (linkedIds?.has(ev.id)) score += 200;
    if (ev.fromMeta) score += 80;
    if (isValidGoogleColorId(ev.colorId)) score += 40;
    if ((ev.description?.trim().length || 0) > 0) score += 20;
    if (ev.calendarPrimary) score += 10;
    return score;
  };

  for (const group of groups.values()) {
    if (group.length <= 1) continue;
    let keeperIdx = 0;
    let bestScore = scoreEvent(group[0]);
    for (let i = 1; i < group.length; i++) {
      const s = scoreEvent(group[i]);
      if (s > bestScore) {
        bestScore = s;
        keeperIdx = i;
      }
    }
    for (let i = 0; i < group.length; i++) {
      if (i !== keeperIdx) {
        toRemoveIds.add(group[i].id);
      }
    }
  }

  return editable.filter((ev) => toRemoveIds.has(ev.id));
}

function cleanCalTitleForMatch(raw: string): string {
  const withoutMeta = String(raw || '').replace(/^\s*\[meta\]\s*/i, '');
  return normalizeTextKey(stripMarkdownAndLeadingEmojis(withoutMeta) || withoutMeta);
}

function attachCalendarIdsToMutations(
  rawAction: ChatActionPayload,
  calendarEvents: GoogleCalendarEvent[],
): ChatActionPayload {
  const byEventId = new Map(calendarEvents.map((e) => [e.id, e]));
  const hasKnownCatalog = calendarEvents.length > 0;

  const findByTitle = (
    title?: string,
    claimedIds?: Set<string>,
    preferDate?: string,
    preferTime?: string,
  ): GoogleCalendarEvent | undefined => {
    const target = cleanCalTitleForMatch(title || '');
    if (!target) return undefined;
    const candidates = calendarEvents.filter((e) => {
      if (!isCalendarEventEditable(e)) return false;
      if (claimedIds?.has(e.id)) return false;
      const s = cleanCalTitleForMatch(e.summary);
      return s === target || s.includes(target) || target.includes(s);
    });
    if (candidates.length === 0) return undefined;
    if (preferDate || preferTime) {
      const exactDateAndTime = candidates.find(
        (e) =>
          (!preferDate || e.date === preferDate) &&
          (!preferTime || e.startTime === preferTime),
      );
      if (exactDateAndTime) return exactDateAndTime;
      if (preferDate) {
        const exactDate = candidates.find((e) => e.date === preferDate);
        if (exactDate) return exactDate;
      }
    }
    return candidates[0];
  };

  const claimedEditIds = new Set<string>();
  const edits: GoogleCalendarUpdateItem[] | undefined = Array.isArray(rawAction.eventosGoogleParaEditar)
    ? rawAction.eventosGoogleParaEditar.flatMap((ev) => {
        const byId = ev.googleEventId ? byEventId.get(ev.googleEventId) : undefined;
        const matched =
          byId && isCalendarEventEditable(byId)
            ? byId
            : findByTitle(ev.tituloAtual, claimedEditIds, ev.novaData);
        if (byId && !isCalendarEventEditable(byId)) {
          return [];
        }
        if (hasKnownCatalog && !matched) {
          return [];
        }
        if (matched) {
          if (claimedEditIds.has(matched.id)) return [];
          claimedEditIds.add(matched.id);
        }
        const rawNovoHorario = typeof ev.novoHorario === 'string' ? ev.novoHorario.trim() : '';
        const normalizedNovoHorario = rawNovoHorario ? normalizeTimeHHMM(rawNovoHorario, '') : undefined;
        const normalizedColor =
          ev.colorId !== undefined && String(ev.colorId).trim() !== ''
            ? sanitizeGoogleColorId(ev.colorId, `${ev.novoTitulo || ev.tituloAtual}`)
            : undefined;
        return [
          {
            ...ev,
            googleEventId: matched?.id || ev.googleEventId,
            calendarId: ev.calendarId || matched?.calendarId,
            accountEmail: ev.accountEmail || matched?.accountEmail,
            ...(ev.novaData && /^\d{4}-\d{2}-\d{2}$/.test(ev.novaData.trim())
              ? { novaData: ev.novaData.trim() }
              : {}),
            ...(normalizedNovoHorario ? { novoHorario: normalizedNovoHorario } : {}),
            ...(normalizedColor ? { colorId: normalizedColor } : {}),
          },
        ];
      })
    : undefined;

  const claimedDeleteIds = new Set<string>();
  const deletes: GoogleCalendarDeleteItem[] | undefined = Array.isArray(
    rawAction.eventosGoogleParaExcluir,
  )
    ? rawAction.eventosGoogleParaExcluir.flatMap((ev) => {
        const byId = ev.googleEventId ? byEventId.get(ev.googleEventId) : undefined;
        const matched =
          byId && isCalendarEventEditable(byId)
            ? byId
            : findByTitle(ev.titulo, claimedDeleteIds, ev.data, ev.horario);
        if (byId && !isCalendarEventEditable(byId)) {
          return [];
        }
        if (hasKnownCatalog && !matched) {
          return [];
        }
        if (matched) {
          if (claimedDeleteIds.has(matched.id)) return [];
          claimedDeleteIds.add(matched.id);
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

function reconcileCalendarCreatesWithExisting(params: {
  creates: GoogleCalendarCreateItem[];
  existingEdits: GoogleCalendarUpdateItem[];
  existingDeletes: GoogleCalendarDeleteItem[];
  calendarEvents: GoogleCalendarEvent[];
}): {
  creates: GoogleCalendarCreateItem[];
  edits: GoogleCalendarUpdateItem[];
} {
  const { creates, existingEdits, existingDeletes, calendarEvents } = params;
  const deletingIds = new Set(existingDeletes.map((d) => d.googleEventId).filter(Boolean));
  const editingIds = new Set(existingEdits.map((e) => e.googleEventId).filter(Boolean));
  const existingByKey = new Map<string, GoogleCalendarEvent>();
  for (const ev of calendarEvents) {
    if (!isCalendarEventEditable(ev) || deletingIds.has(ev.id)) continue;
    const key = buildScheduleDedupKey({
      date: ev.date,
      title: ev.summary,
      startTime: ev.startTime,
      allDay: ev.allDay,
    });
    if (key && !existingByKey.has(key)) {
      existingByKey.set(key, ev);
    }
  }

  const finalCreates: GoogleCalendarCreateItem[] = [];
  const finalEdits: GoogleCalendarUpdateItem[] = [...existingEdits];
  const seenCreateKeys = new Set<string>();

  for (const item of creates) {
    const key = buildScheduleDedupKey({
      date: item.data,
      title: item.titulo,
      startTime: item.horario,
      allDay: item.diaTodo,
    });
    if (key && seenCreateKeys.has(key)) {
      continue;
    }
    if (key) {
      seenCreateKeys.add(key);
    }
    const existing = key ? existingByKey.get(key) : undefined;
    if (existing) {
      if (!editingIds.has(existing.id)) {
        editingIds.add(existing.id);
        finalEdits.push({
          googleEventId: existing.id,
          calendarId: existing.calendarId,
          accountEmail: existing.accountEmail,
          tituloAtual: existing.summary,
          novoTitulo: item.titulo,
          novaData: item.data,
          ...(item.diaTodo ? {} : { novoHorario: item.horario, novaDuracaoMin: item.duracaoMin }),
          novaDescricao: item.descricao,
          colorId: item.colorId,
          novoLocal: item.local,
          lembreteMinutos: item.lembreteMinutos,
          motivo: 'Atualizar evento já existente (evitando duplicata)',
        });
      }
      continue;
    }
    finalCreates.push(item);
  }

  return { creates: finalCreates, edits: finalEdits };
}

function buildDeleteFallbackItems(
  userPrompt: string,
  calendarEvents: GoogleCalendarEvent[],
  todayStr: string,
  linkedEventIds?: Set<string>,
): GoogleCalendarDeleteItem[] {
  const editable = calendarEvents.filter((e) => isCalendarEventEditable(e));
  const normPrompt = normalizeTextKey(userPrompt);
  const targetScope = resolveOrionDateScope(userPrompt, todayStr);
  const isBulkCalendarDelete = isUniversalCalendarDeleteIntent(userPrompt);
  const calendarStrictlyTodayOnly =
    /\b(?:eventos?|compromissos?|agenda|calendario)\s+(?:de\s+)?hoje\b/.test(normPrompt) &&
    !/\b(?:eventos?|compromissos?|agenda|calendario)[^.]*\b(?:atrasad|passad|anteriores|vencid)\w*/.test(
      normPrompt,
    );
  const includePastInCalendar =
    Boolean(targetScope?.includePastOrOverdue) && !calendarStrictlyTodayOnly;
  const matchesScope = (date: string) =>
    !targetScope ||
    targetScope.kind === 'all' ||
    (includePastInCalendar && date <= (targetScope.endDate || todayStr)) ||
    (date >= (targetScope.startDate || date) && date <= (targetScope.endDate || date));
  const wantsTodayScope =
    targetScope?.kind === 'date' &&
    targetScope.startDate === todayStr;
  const wantsDuplicates =
    /duplicad|repetid|clonad|dobrad|deduplic|errad|lixo|(?:apenas|so)\s+(?:1|uma)\s+copia/.test(
      normPrompt,
    );
  const wantsTodayClear =
    isBulkCalendarDelete &&
    wantsTodayScope &&
    !wantsDuplicates &&
    /\b(limp\w*|zer\w*|tod[ao]s?|tudo|grade|dia)\b/.test(normPrompt);
  const deleteAll =
    isBulkCalendarDelete &&
    !wantsDuplicates &&
    (targetScope?.kind === 'all' ||
      (!targetScope &&
        /\b(tudo|todos|todas|inteir[oa]|complet[oa]|limp\w*|zer\w*)\b/.test(normPrompt)));

  let selected: GoogleCalendarEvent[] = [];
  let defaultReason = 'Exclusão solicitada pelo usuário';

  if (wantsDuplicates) {
    selected = findDuplicateCalendarEvents(editable, {
      date: wantsTodayScope ? todayStr : undefined,
      includeBrokenMetadata: true,
      linkedEventIds,
    });
    defaultReason = 'Remover evento duplicado mantendo 1 cópia';
  } else if (wantsTodayClear) {
    selected = editable.filter((ev) => matchesScope(ev.date));
    defaultReason = includePastInCalendar
      ? 'Limpeza de eventos de hoje e dias anteriores'
      : `Limpeza de eventos do dia (${targetScope?.startDate || todayStr}) solicitada pelo usuário`;
  } else if (
    isBulkCalendarDelete &&
    targetScope &&
    targetScope.kind !== 'all'
  ) {
    selected = editable.filter((ev) => matchesScope(ev.date));
    defaultReason = targetScope.kind === 'range'
      ? targetScope.isPastScope || !targetScope.startDate
        ? 'Eventos de dias passados'
        : `Limpeza de eventos de ${targetScope.startDate} a ${targetScope.endDate} solicitada pelo usuário`
      : `Limpeza de eventos do dia (${targetScope.startDate}) solicitada pelo usuário`;
  } else if (deleteAll) {
    selected = editable;
    defaultReason = 'Limpeza completa solicitada pelo usuário';
  } else {
    const stopWords = new Set([
      'excluir',
      'exclua',
      'apagar',
      'apague',
      'remover',
      'remova',
      'deletar',
      'delete',
      'limpar',
      'limpe',
      'tirar',
      'evento',
      'eventos',
      'compromisso',
      'compromissos',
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
      'hoje',
      'dia',
      'atual',
      'grade',
      'missao',
      'missoes',
      'rotina',
      'meta',
      'app',
      'bloco',
      'blocos',
      'substituir',
      'manter',
      'apenas',
      'limpa',
      'colorida',
      'duplicado',
      'duplicados',
      'duplicada',
      'duplicadas',
      'repetido',
      'repetidos',
      'copia',
      'copias',
      'restante',
    ]);
    const tokens = normPrompt
      .split(/[^a-z0-9:]+/)
      .filter((t) => t.length >= 3 && !stopWords.has(t));

    if (tokens.length > 0) {
      selected = editable.filter((ev) => {
        if (targetScope && targetScope.kind !== 'all' && !matchesScope(ev.date)) return false;
        const hay = normalizeTextKey(`${ev.summary} ${ev.date} ${ev.startTime || ''}`);
        return tokens.some((tok) => hay.includes(tok));
      });
    }
  }

  return selected.map((ev) => ({
    googleEventId: ev.id,
    calendarId: ev.calendarId,
    accountEmail: ev.accountEmail,
    titulo: ev.summary,
    data: ev.date,
    horario: ev.allDay ? 'Dia todo' : ev.startTime,
    motivo: defaultReason,
  }));
}

/**
 * Resolves a validated, idempotent `ChatActionPayload` for Google Calendar permission popup & sync
 * strictly from explicit structured actions (never scraping descriptive prose bullets).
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
  currentAppOps?: AppMutationOperation[];
}): ChatActionPayload | undefined {
  const {
    rawAction,
    userPrompt,
    todayStr,
    googleConnected,
    conversationHistory = [],
    stateMissions = [],
    attributes = [],
    calendarEvents = [],
    currentAppOps = [],
  } = params;

  const normUser = normalizeTextKey(userPrompt);
  const isContinuationPrompt =
    (/\b(acabei de conectar|ja conectei)\b/.test(normUser) && /\bcontinuar\b/.test(normUser)) ||
    /\b(tambem|agora o google|no google calendar tambem|mesma coisa na agenda|pode continuar|faz isso|consegue reajustar|jog\w*\s+(?:pro|para o)\s+(?:google\s*)?calendar)\b/.test(
      normUser,
    );
  const lastUserPrompts = conversationHistory
    .filter((m) => m.role === 'user')
    .slice(-6)
    .map((m) => m.content);
  const continuationWritePrompt = isContinuationPrompt
    ? [...lastUserPrompts].reverse().find((p) => detectCalendarWriteIntent(p))
    : undefined;
  const continuationDeletePrompt = isContinuationPrompt
    ? [...lastUserPrompts].reverse().find((p) => detectCalendarDeleteIntent(p))
    : undefined;

  const isReadOnly = detectCalendarReadOnlyIntent(userPrompt);
  const isDeduplicateIntent = detectCalendarDeduplicateIntent(userPrompt);
  const isReplaceIntent = detectCalendarReplaceIntent(userPrompt);
  const isUniversalBulkDelete =
    isUniversalCalendarDeleteIntent(userPrompt) && !isReplaceIntent;
  const isDeleteIntent =
    detectCalendarDeleteIntent(userPrompt) ||
    isUniversalCalendarDeleteIntent(userPrompt) ||
    Boolean(continuationDeletePrompt);
  const isWriteIntent = detectCalendarWriteIntent(userPrompt) || Boolean(continuationWritePrompt);
  const wantsCal =
    Boolean(rawAction?.adicionarAoCalendario) ||
    detectCalendarIntentInPrompt(userPrompt) ||
    /\bcalendar\b/.test(normUser) ||
    isWriteIntent;
  const linkedEventIds = new Set(
    stateMissions.map((m) => m.googleEventId).filter((id): id is string => Boolean(id)),
  );
  const hasRecentMissionContext = conversationHistory
    .slice(-12)
    .some(
      (message) =>
        Boolean(message.lastCreatedItems?.length) ||
        Boolean(message.lastSuggestedItems?.length) ||
        message.operacoesAppPropostas?.some(
          (operation) => operation.tipo === 'adicionar_missoes' && Boolean(operation.missoes?.length),
        ),
    );
  const explicitMissionMirrorIntent =
    /\b(jog\w*|espelh\w*|sincroniz\w*|coloc\w*|adicion\w*)\b/.test(normUser) &&
    /\b(?:google\s*)?calendar\b/.test(normUser) &&
    (/\b(miss\w*|blocos?)\b/.test(normUser) || hasRecentMissionContext);
  const requestedTargetDate =
    resolveCalendarDateMention(userPrompt, todayStr) ||
    [...conversationHistory]
      .reverse()
      .filter((msg) => msg.role === 'assistant')
      .map(
        (msg) =>
          msg.lastTargetDate ||
          resolveCalendarDateMention(msg.content, todayStr),
      )
      .find((date): date is string => Boolean(date));
  const dayCleanupOperation = currentAppOps.find(
    (operation) =>
      ['limpar_missoes', 'excluir_missoes', 'limpar_tudo_rotina'].includes(operation.tipo) &&
      (operation.escopo === 'hoje' || operation.escopo === 'data'),
  );
  const compoundCleanupDate = dayCleanupOperation
    ? dayCleanupOperation.data ||
      requestedTargetDate ||
      (dayCleanupOperation.escopo === 'hoje' ? todayStr : undefined)
    : undefined;
  const isCompoundDayCleanup = Boolean(
    compoundCleanupDate &&
      currentAppOps.some(
        (operation) =>
          operation.tipo === 'adicionar_missoes' && (operation.missoes?.length || 0) > 0,
      ),
  );

  // Promote explicit Google Calendar arrays even if the model left `rawAction.tipo === 'nenhuma'`
  const rawHasDirectCalendarOps = Boolean(
    rawAction &&
      ((Array.isArray(rawAction.eventosGoogleParaCriar) &&
        rawAction.eventosGoogleParaCriar.length > 0) ||
        (Array.isArray(rawAction.eventosGoogleParaEditar) &&
          rawAction.eventosGoogleParaEditar.length > 0) ||
        (Array.isArray(rawAction.eventosGoogleParaExcluir) &&
          rawAction.eventosGoogleParaExcluir.length > 0)),
  );

  const focusOnlyMirror =
    /\b(os\s+de\s+foco|s[oó]\s+(?:os\s+)?(?:blocos?\s+de\s+)?foco|apenas\s+(?:os\s+)?(?:blocos?\s+de\s+)?foco|somente\s+(?:os\s+)?(?:blocos?\s+de\s+)?foco)\b/i.test(
      normUser,
    );
  const recentProposedBlocks: ProposedBlock[] = (() => {
    for (let i = conversationHistory.length - 1; i >= Math.max(0, conversationHistory.length - 6); i--) {
      const msg = conversationHistory[i];
      if (msg.role === 'assistant' && Array.isArray(msg.proposedBlocks) && msg.proposedBlocks.length > 0) {
        return msg.proposedBlocks;
      }
    }
    return [];
  })();
  const isFocusMirrorCandidate = (item: {
    titulo: string;
    atributo?: string;
    data?: string;
    horario?: string;
  }): boolean => {
    const normTitle = normalizeTextKey(item.titulo);
    const matchedBlock = recentProposedBlocks.find(
      (b) =>
        normalizeTextKey(b.title) === normTitle ||
        (item.horario && b.startTime === item.horario && (!item.data || b.date === item.data)),
    );
    if (matchedBlock) return matchedBlock.isFocus;
    return !/\b(pausa|hidrat\w*|agua|skincare|pele|espinh\w*|descanso|alongamento|respir\w*|lembrete\s+de\s+(?:agua|hidrat\w*|pele))\b/i.test(
      normalizeTextKey(`${item.titulo} ${item.atributo || ''}`),
    );
  };

  if (
    rawAction &&
    (!isUniversalBulkDelete || isCompoundDayCleanup) &&
    (rawAction.tipo !== 'nenhuma' || rawHasDirectCalendarOps)
  ) {
    if (rawAction.tipo === 'gerenciar_google_calendar' || rawHasDirectCalendarOps) {
      const normalizedCreateRaw = normalizeCreateCalendarItems(
        rawAction.eventosGoogleParaCriar,
        todayStr,
      );
      const currentOpMissionsForDate =
        currentAppOps.find((op) => op.tipo === 'adicionar_missoes')?.missoes || [];
      const dateAlignedCreates = normalizedCreateRaw.map((item) => {
        const normTitle = normalizeTextKey(item.titulo);
        const matchedMission = currentOpMissionsForDate.find(
          (m) =>
            normalizeTextKey(m.titulo) === normTitle ||
            (item.horario && m.horario === item.horario),
        );
        if (matchedMission && /^\d{4}-\d{2}-\d{2}$/.test(matchedMission.data || '')) {
          return { ...item, data: matchedMission.data! };
        }
        const matchedBlock = recentProposedBlocks.find(
          (b) =>
            normalizeTextKey(b.title) === normTitle ||
            (item.horario && b.startTime === item.horario),
        );
        if (matchedBlock && /^\d{4}-\d{2}-\d{2}$/.test(matchedBlock.date || '')) {
          return { ...item, data: matchedBlock.date };
        }
        return item;
      });
      const normalizedCreate = focusOnlyMirror
        ? dateAlignedCreates.filter((item) => isFocusMirrorCandidate(item))
        : dateAlignedCreates;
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

      const isPureDeleteOrDedup = (isDeleteIntent || isDeduplicateIntent) && !isReplaceIntent;
      if (
        !(
          isPureDeleteOrDedup &&
          !isCompoundDayCleanup &&
          !hasDeletes &&
          !hasEdits &&
          normalizedCreate.length > 0
        )
      ) {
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
          const compoundCleanupDeletes: GoogleCalendarDeleteItem[] = isCompoundDayCleanup
            ? calendarEvents
                .filter(
                  (event) =>
                    event.date === compoundCleanupDate && isCalendarEventEditable(event),
                )
                .map((event) => ({
                  googleEventId: event.id,
                  calendarId: event.calendarId,
                  accountEmail: event.accountEmail,
                  titulo: event.summary,
                  data: event.date,
                  horario: event.allDay ? 'Dia todo' : event.startTime,
                  motivo: `Limpeza de eventos do dia (${compoundCleanupDate}) solicitada pelo usuário`,
                }))
            : [];
          const deleteById = new Map(
            [...(attached.eventosGoogleParaExcluir || []), ...compoundCleanupDeletes].map(
              (item) => [item.googleEventId, item],
            ),
          );
          let finalDeletes = Array.from(deleteById.values());
          const reconciled = reconcileCalendarCreatesWithExisting({
            creates: attached.eventosGoogleParaCriar || [],
            existingEdits: attached.eventosGoogleParaEditar || [],
            existingDeletes: finalDeletes,
            calendarEvents,
          });
          if (isReplaceIntent && reconciled.creates.length > 0 && finalDeletes.length === 0) {
            const targetDates = new Set(reconciled.creates.map((c) => c.data));
            const dupsOnDates = Array.from(targetDates).flatMap((d) =>
              findDuplicateCalendarEvents(calendarEvents, {
                date: d,
                includeBrokenMetadata: true,
                linkedEventIds,
              }),
            );
            if (dupsOnDates.length > 0) {
              finalDeletes = dupsOnDates.map((ev) => ({
                googleEventId: ev.id,
                calendarId: ev.calendarId,
                accountEmail: ev.accountEmail,
                titulo: ev.summary,
                data: ev.date,
                horario: ev.allDay ? 'Dia todo' : ev.startTime,
                motivo: 'Remover duplicata ao substituir grade',
              }));
            }
          }
          const isSingleEditWithoutCreate =
            /\b(muda\w*|alter\w*|remarc\w*|reagend\w*|troc\w*|mov\w*)\b/.test(normUser) &&
            !/\b(cria\w*|adicion\w*|espelh\w*|jog\w*|sincroniz\w*)\b/.test(normUser);
          const nowCal = new Date();
          const currentCalTime = `${String(nowCal.getHours()).padStart(2, '0')}:${String(nowCal.getMinutes()).padStart(2, '0')}`;
          const fixedEdits = reconciled.edits.map((ed) => {
            if (!ed.novoHorario) return ed;
            const resolvedDate = resolveEffectiveMissionDateForTime({
              targetTime: ed.novoHorario,
              todayDate: todayStr,
              currentTime: currentCalTime,
              explicitDate: requestedTargetDate,
            });
            if (!requestedTargetDate && resolvedDate !== todayStr && (!ed.novaData || ed.novaData === todayStr)) {
              return { ...ed, novaData: resolvedDate };
            }
            return ed;
          });
          const finalCreates = isSingleEditWithoutCreate ? [] : reconciled.creates;
          const finalAction: ChatActionPayload = {
            ...attached,
            eventosGoogleParaCriar: finalCreates,
            eventosGoogleParaEditar: fixedEdits,
            eventosGoogleParaExcluir: finalDeletes,
          };
          if (
            (finalAction.eventosGoogleParaCriar?.length || 0) > 0 ||
            (finalAction.eventosGoogleParaEditar?.length || 0) > 0 ||
            (finalAction.eventosGoogleParaExcluir?.length || 0) > 0
          ) {
            return finalAction;
          }
          if (isSingleEditWithoutCreate) {
            return undefined;
          }
        }
      }
      // Fall through to deterministic delete/history recovery if spurious or empty
    } else if (
      !(
        (isDeleteIntent || isDeduplicateIntent) &&
        !isReplaceIntent &&
        rawAction.tipo === 'adicionar_missoes'
      ) &&
      !(explicitMissionMirrorIntent && rawAction.tipo === 'adicionar_missoes')
    ) {
      return {
        ...rawAction,
        adicionarAoCalendario: isReadOnly ? false : wantsCal,
        aplicado: false,
        recusado: false,
      };
    }
  }

  // Never invent Calendar creations on pure read-only queries ("Olhe meu google calendar atual inteiro")
  if (isReadOnly) {
    return undefined;
  }

  const appOperationMissions =
    currentAppOps.find((op) => op.tipo === 'adicionar_missoes')?.missoes || [];
  const currentAddMissions =
    appOperationMissions.length > 0
      ? appOperationMissions
      : explicitMissionMirrorIntent && rawAction?.tipo === 'adicionar_missoes'
        ? rawAction.missoesParaAdicionar || []
        : [];
  const calendarReadyCurrentMissions =
    explicitMissionMirrorIntent && requestedTargetDate
      ? currentAddMissions.map((mission) => ({
          ...mission,
          data:
            /^\d{4}-\d{2}-\d{2}$/.test(mission.data || '') &&
            (mission.data! > todayStr || requestedTargetDate === todayStr)
              ? mission.data
              : requestedTargetDate,
        }))
      : currentAddMissions;
  if (explicitMissionMirrorIntent) {
    let priorProposedMissions: SuggestedMission[] = [];
    for (
      let i = conversationHistory.length - 1;
      i >= Math.max(0, conversationHistory.length - 12);
      i--
    ) {
      const msg = conversationHistory[i];
      if (msg.role !== 'assistant') continue;
      const appAddOp = msg.operacoesAppPropostas?.find((op) => op.tipo === 'adicionar_missoes');
      const legacyMissions =
        msg.acao?.tipo === 'adicionar_missoes' && Array.isArray(msg.acao.missoesParaAdicionar)
          ? msg.acao.missoesParaAdicionar
          : [];
      const missions = appAddOp?.missoes?.length ? appAddOp.missoes : legacyMissions;
      if (missions.length === 0) continue;

      const precedingUserPrompt = conversationHistory
        .slice(0, i)
        .reverse()
        .find((entry) => entry.role === 'user')?.content;
      const priorDate =
        resolveCalendarDateMention(msg.content, todayStr) ||
        (precedingUserPrompt
          ? resolveCalendarDateMention(precedingUserPrompt, todayStr)
          : undefined);
      const attrNameById = new Map(attributes.map((a) => [a.id, a.name]));
      const createdByTitle = new Map(
        (msg.lastCreatedItems || []).map((item) => [
          normalizeTextKey(item.title),
          item.missionId,
        ]),
      );
      priorProposedMissions = missions.map((mission) => {
        const targetDate =
          (/^\d{4}-\d{2}-\d{2}$/.test(mission.data || '') ? mission.data : undefined) ||
          requestedTargetDate ||
          priorDate ||
          todayStr;
        const createdId = createdByTitle.get(normalizeTextKey(mission.titulo));
        const liveMission =
          (createdId ? stateMissions.find((m) => m.id === createdId) : undefined) ||
          stateMissions.find(
            (m) =>
              !m.completed &&
              normalizeTextKey(m.title) === normalizeTextKey(mission.titulo) &&
              m.date === targetDate,
          );
        if (liveMission) {
          return {
            titulo: liveMission.title,
            atributo: attrNameById.get(liveMission.attributeId) || mission.atributo,
            data: liveMission.date,
            horario: liveMission.time || mission.horario || '19:00',
            duracaoMin: liveMission.durationMin || mission.duracaoMin || 45,
            xp: liveMission.xp,
            moedas: liveMission.coins,
            prioridade: liveMission.priority,
          };
        }
        return {
          ...mission,
          data: targetDate,
        };
      });
      break;
    }

    const stateMissionCandidates = stateMissions
      .filter((mission) => !mission.completed && mission.date >= todayStr)
      .map((mission) => ({
        titulo: mission.title,
        atributo:
          attributes.find((attribute) => attribute.id === mission.attributeId)?.name || 'META',
        data: mission.date,
        horario: mission.time || '19:00',
        duracaoMin: mission.durationMin || 45,
        xp: mission.xp,
        moedas: mission.coins,
        prioridade: mission.priority,
      }));
    let missionCandidates =
      calendarReadyCurrentMissions.length > 0
        ? calendarReadyCurrentMissions
        : priorProposedMissions.length > 0
          ? priorProposedMissions
          : stateMissionCandidates;
    const isFreshMultiDateOvernightSchedule =
      calendarReadyCurrentMissions.length > 0 &&
      new Set(calendarReadyCurrentMissions.map((m) => m.data).filter(Boolean)).size > 1;
    if (requestedTargetDate && !isFreshMultiDateOvernightSchedule) {
      missionCandidates = missionCandidates.filter((mission) => mission.data === requestedTargetDate);
    }
    if (focusOnlyMirror) {
      missionCandidates = missionCandidates.filter((mission) => isFocusMirrorCandidate(mission));
    }
    if (/\b(dois|duas|2)\b/.test(normUser)) {
      missionCandidates = missionCandidates.slice(0, 2);
    }
    if (missionCandidates.length > 0) {
      const mappedCreates: GoogleCalendarCreateItem[] = missionCandidates.map((mission) => ({
        titulo: mission.titulo,
        data: mission.data || requestedTargetDate || todayStr,
        horario: mission.horario || '19:00',
        duracaoMin: mission.duracaoMin || 45,
        colorId: inferGoogleColorIdFromText(`${mission.atributo} ${mission.titulo}`),
        descricao: `Atributo: ${mission.atributo} · +${mission.xp} XP · +${mission.moedas} moedas`,
        lembreteMinutos: 15,
      }));
      const reconciled = reconcileCalendarCreatesWithExisting({
        creates: mappedCreates,
        existingEdits: [],
        existingDeletes: [],
        calendarEvents,
      });
      if (reconciled.creates.length > 0 || reconciled.edits.length > 0) {
        return {
          tipo: 'gerenciar_google_calendar',
          tituloCard: 'Espelhar missões no Google Calendar',
          adicionarAoCalendario: true,
          eventosGoogleParaCriar: reconciled.creates,
          ...(reconciled.edits.length > 0 ? { eventosGoogleParaEditar: reconciled.edits } : {}),
          aplicado: false,
          recusado: false,
        };
      }
    }
  }

  if (!googleConnected) return undefined;

  // Deterministic delete / deduplicate fallback (ALWAYS terminates — never falls through to creates)
  if ((isDeleteIntent || isDeduplicateIntent) && !isReplaceIntent) {
    if (calendarEvents.length === 0) return undefined;
    const deleteItems = buildDeleteFallbackItems(
      continuationDeletePrompt || userPrompt,
      calendarEvents,
      todayStr,
      linkedEventIds,
    );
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

  const asksCalendarWrite =
    isWriteIntent ||
    (currentAddMissions.length > 0 && wantsCal) ||
    (isContinuationPrompt && Boolean(continuationWritePrompt));

  if (!asksCalendarWrite) return undefined;

  // 1. If currentAppOps created META missions AND user asked to write to Calendar, mirror/reconcile them
  const filteredCurrentAddMissions = focusOnlyMirror
    ? currentAddMissions.filter((m) => isFocusMirrorCandidate(m))
    : currentAddMissions;
  if (filteredCurrentAddMissions.length > 0) {
    const mappedCreates: GoogleCalendarCreateItem[] = filteredCurrentAddMissions.map((m) => ({
      titulo: m.titulo,
      data: m.data || todayStr,
      horario: m.horario || '19:00',
      duracaoMin: m.duracaoMin || 45,
      colorId: inferGoogleColorIdFromText(`${m.atributo} ${m.titulo}`),
      descricao: `Atributo: ${m.atributo} · +${m.xp} XP · +${m.moedas} moedas`,
      lembreteMinutos: 15,
    }));
    const reconciled = reconcileCalendarCreatesWithExisting({
      creates: mappedCreates,
      existingEdits: [],
      existingDeletes: [],
      calendarEvents,
    });
    if (reconciled.creates.length > 0 || reconciled.edits.length > 0) {
      return {
        tipo: 'gerenciar_google_calendar',
        tituloCard: 'Sincronizar blocos no Google Calendar',
        adicionarAoCalendario: true,
        eventosGoogleParaCriar: reconciled.creates,
        ...(reconciled.edits.length > 0 ? { eventosGoogleParaEditar: reconciled.edits } : {}),
        aplicado: false,
        recusado: false,
      };
    }
  }

  // 1b. If user asked to recreate/sync Google Calendar using the app's current schedule (`stateMissions`), build creates deterministically
  const asksToMirrorAppSchedule =
    /\b(grade(?:\s+atual)?\s+do\s+app|miss\w*\s+do\s+app|rotina\s+do\s+app|igual\s+ao\s+app|espelh\w*|sincroniz\w*|jog\w*)\b/.test(
      normUser,
    );
  if (asksToMirrorAppSchedule && stateMissions.length > 0) {
    const targetDate = requestedTargetDate || todayStr;
    const todayMissions = stateMissions.filter((m) => m.date === targetDate && !m.completed);
    const baseSourceMissions =
      todayMissions.length > 0
        ? todayMissions
        : stateMissions.filter((m) => m.date === targetDate);
    const attrMap = new Map(attributes.map((a) => [a.id, a.name]));
    const sourceMissions = focusOnlyMirror
      ? baseSourceMissions.filter((m) =>
          isFocusMirrorCandidate({
            titulo: m.title,
            atributo: attrMap.get(m.attributeId) || 'META',
            data: m.date,
            horario: m.time,
          }),
        )
      : baseSourceMissions;
    if (sourceMissions.length > 0) {
      const mappedCreates: GoogleCalendarCreateItem[] = sourceMissions.map((m) => {
        const attrName = attrMap.get(m.attributeId) || 'META';
        return {
          titulo: m.title,
          data: m.date || todayStr,
          horario: m.time || '19:00',
          duracaoMin: m.durationMin || 45,
          colorId: inferGoogleColorIdFromText(`${attrName} ${m.title}`),
          descricao: `Atributo: ${attrName} · +${m.xp} XP · +${m.coins} moedas`,
          lembreteMinutos: 15,
        };
      });
      const reconciled = reconcileCalendarCreatesWithExisting({
        creates: mappedCreates,
        existingEdits: [],
        existingDeletes: [],
        calendarEvents,
      });
      if (reconciled.creates.length > 0 || reconciled.edits.length > 0) {
        return {
          tipo: 'gerenciar_google_calendar',
          tituloCard: 'Recriar grade do app no Google Calendar',
          adicionarAoCalendario: true,
          eventosGoogleParaCriar: reconciled.creates,
          ...(reconciled.edits.length > 0 ? { eventosGoogleParaEditar: reconciled.edits } : {}),
          aplicado: false,
          recusado: false,
        };
      }
    }
  }

  // 2. Recover ONLY from explicit structured payloads in recent assistant turns (ZERO prose scraping)
  if (isContinuationPrompt) {
    for (let i = conversationHistory.length - 1; i >= Math.max(0, conversationHistory.length - 12); i--) {
      const msg = conversationHistory[i];
      if (msg.role !== 'assistant') continue;

      if (msg.acao?.tipo === 'gerenciar_google_calendar' && !msg.acao.aplicado) {
        const hasStructuredCal =
          (msg.acao.eventosGoogleParaCriar?.length || 0) > 0 ||
          (msg.acao.eventosGoogleParaEditar?.length || 0) > 0 ||
          (msg.acao.eventosGoogleParaExcluir?.length || 0) > 0;
        if (hasStructuredCal) {
          const attached = attachCalendarIdsToMutations(
            {
              ...msg.acao,
              adicionarAoCalendario: true,
              aplicado: false,
              recusado: false,
            },
            calendarEvents,
          );
          const rawCreates = attached.eventosGoogleParaCriar || [];
          const filteredCreates = focusOnlyMirror
            ? rawCreates.filter((item) => isFocusMirrorCandidate(item))
            : rawCreates;
          const reconciled = reconcileCalendarCreatesWithExisting({
            creates: filteredCreates,
            existingEdits: attached.eventosGoogleParaEditar || [],
            existingDeletes: attached.eventosGoogleParaExcluir || [],
            calendarEvents,
          });
          if (
            reconciled.creates.length > 0 ||
            reconciled.edits.length > 0 ||
            (attached.eventosGoogleParaExcluir?.length || 0) > 0
          ) {
            return {
              ...attached,
              eventosGoogleParaCriar: reconciled.creates,
              eventosGoogleParaEditar: reconciled.edits,
            };
          }
        }
      }

      if (Array.isArray(msg.proposedBlocks) && msg.proposedBlocks.length > 0) {
        const selectedBlocks = focusOnlyMirror
          ? msg.proposedBlocks.filter((b) => b.isFocus)
          : msg.proposedBlocks;
        if (selectedBlocks.length > 0) {
          const mappedCreates: GoogleCalendarCreateItem[] = selectedBlocks.map((b) => ({
            titulo: b.title,
            data: /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? b.date : todayStr,
            horario: b.startTime,
            duracaoMin: b.durationMinutes || 50,
            colorId: inferGoogleColorIdFromText(`${b.category} ${b.title}`),
            descricao: `Atributo: ${b.category}`,
            lembreteMinutos: b.notificationMinutes ?? 15,
          }));
          const reconciled = reconcileCalendarCreatesWithExisting({
            creates: mappedCreates,
            existingEdits: [],
            existingDeletes: [],
            calendarEvents,
          });
          if (reconciled.creates.length > 0 || reconciled.edits.length > 0) {
            return {
              tipo: 'gerenciar_google_calendar',
              tituloCard: 'Sincronizar blocos no Google Calendar',
              adicionarAoCalendario: true,
              eventosGoogleParaCriar: reconciled.creates,
              ...(reconciled.edits.length > 0 ? { eventosGoogleParaEditar: reconciled.edits } : {}),
              aplicado: false,
              recusado: false,
            };
          }
        }
      }

      const appAddOp = msg.operacoesAppPropostas?.find((op) => op.tipo === 'adicionar_missoes');
      const rawCandidateMissions =
        appAddOp?.missoes?.length
          ? appAddOp.missoes
          : msg.acao?.tipo === 'adicionar_missoes' && msg.acao?.missoesParaAdicionar?.length && !msg.acao.aplicado
            ? msg.acao.missoesParaAdicionar
            : [];
      const candidateMissions = focusOnlyMirror
        ? rawCandidateMissions.filter((m) => isFocusMirrorCandidate(m))
        : rawCandidateMissions;

      if (candidateMissions.length > 0) {
        const mappedCreates: GoogleCalendarCreateItem[] = candidateMissions.map((m) => ({
          titulo: m.titulo,
          data: m.data || todayStr,
          horario: m.horario || '19:00',
          duracaoMin: m.duracaoMin || 45,
          colorId: inferGoogleColorIdFromText(`${m.atributo} ${m.titulo}`),
          descricao: `Atributo: ${m.atributo} · +${m.xp} XP · +${m.moedas} moedas`,
          lembreteMinutos: 15,
        }));
        const reconciled = reconcileCalendarCreatesWithExisting({
          creates: mappedCreates,
          existingEdits: [],
          existingDeletes: [],
          calendarEvents,
        });
        if (reconciled.creates.length > 0 || reconciled.edits.length > 0) {
          return {
            tipo: 'gerenciar_google_calendar',
            tituloCard: 'Sincronizar blocos no Google Calendar',
            adicionarAoCalendario: true,
            eventosGoogleParaCriar: reconciled.creates,
            ...(reconciled.edits.length > 0 ? { eventosGoogleParaEditar: reconciled.edits } : {}),
            aplicado: false,
            recusado: false,
          };
        }
      }
    }
  }

  // 3. Final fallback: pending unsynced missions in app state ONLY when user explicitly asked to sync META missions
  const explicitlyAsksToSyncAppMissions =
    /\b(sincroniz\w*|envi\w*|espelh\w*|export\w*|coloc\w*|adicion\w*)\b/.test(normUser) &&
    /\b(miss\w*|rotina|meta)\b/.test(normUser);

  if (explicitlyAsksToSyncAppMissions) {
    const existingCalKeys = new Set(
      calendarEvents
        .filter((e) => isCalendarEventEditable(e))
        .map((e) =>
          buildScheduleDedupKey({
            date: e.date,
            title: e.summary,
            startTime: e.startTime,
            allDay: e.allDay,
          }),
        )
        .filter((k): k is string => Boolean(k)),
    );
    const pendingUnsynced = stateMissions
      .filter((m) => {
        if (m.completed || m.googleEventId || m.date < todayStr) return false;
        const key = buildScheduleDedupKey({
          date: m.date,
          title: m.title,
          startTime: m.time || '19:00',
        });
        return !key || !existingCalKeys.has(key);
      })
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
  }

  return undefined;
}

export function buildCalendarReverseDeleteAction(params: {
  message: ChatMessage;
  previousMissions: readonly Mission[];
  currentMissions: readonly Mission[];
  calendarEvents: readonly GoogleCalendarEvent[];
}): ChatActionPayload | null {
  const { message, previousMissions, currentMissions, calendarEvents } = params;
  const prevIds = new Set(previousMissions.map((m) => m.id));
  const newlyCreated = currentMissions.filter((m) => !prevIds.has(m.id));
  const createdEventIds = new Set(
    newlyCreated.map((m) => m.googleEventId).filter((id): id is string => Boolean(id)),
  );
  const mirroredCreates = message.acao?.eventosGoogleParaCriar || [];
  const hasMirroredFlag = Boolean(
    message.acao?.aplicado &&
      (message.acao.tipo === 'gerenciar_google_calendar' || message.acao.adicionarAoCalendario),
  );

  if (createdEventIds.size === 0 && !hasMirroredFlag) {
    return null;
  }

  const matchedEvents = calendarEvents.filter((ev) => {
    if (ev.canEdit === false || ev.eventType === 'birthday' || ev.eventType === 'fromGmail') {
      return false;
    }
    if (createdEventIds.has(ev.id)) return true;
    const evKey = buildScheduleDedupKey({
      date: ev.date,
      title: ev.summary,
      startTime: ev.startTime,
      allDay: ev.allDay,
    });
    return (
      mirroredCreates.some(
        (c) =>
          buildScheduleDedupKey({
            date: c.data,
            title: c.titulo,
            startTime: c.horario,
          }) === evKey,
      ) ||
      newlyCreated.some(
        (m) =>
          buildScheduleDedupKey({
            date: m.date,
            title: m.title,
            startTime: m.time || '19:00',
          }) === evKey,
      )
    );
  });

  if (matchedEvents.length === 0) return null;

  return {
    tipo: 'gerenciar_google_calendar',
    tituloCard: 'Desfazer espelhamento no Google Calendar',
    adicionarAoCalendario: true,
    eventosGoogleParaExcluir: matchedEvents.map((ev) => ({
      googleEventId: ev.id,
      calendarId: ev.calendarId,
      accountEmail: ev.accountEmail,
      titulo: ev.summary,
      data: ev.date,
      horario: ev.allDay ? 'Dia todo' : ev.startTime,
      motivo: 'Desfazer criação espelhada pelo Orion',
    })),
    aplicado: false,
    recusado: false,
  };
}
