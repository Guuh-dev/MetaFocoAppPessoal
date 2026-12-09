import type {
  AppMutationOperation,
  AppState,
  Attribute,
  ChatActionPayload,
  ChatMessage,
  ChatMode,
  ColorToken,
  Habit,
  IconKey,
  Mission,
  MissionEditItem,
  OrionTraceStep,
  ProposedBlock,
  Reward,
  SuggestedMission,
  SundayReview,
} from '../types/meta';
import {
  addDaysISO,
  FOCUS_BONUS_REWARD,
  getWeekStartISO,
  isMissionOverdue,
  toggleHabitForDateInState,
  toggleMissionCompletionInState,
} from './metaEngine';
import { getProfessionById } from './professionsData';
import {
  METADATA_ONLY_TITLE_RE,
  PHANTOM_APPLIED_IN_META_SENTENCE_RE,
  buildScheduleDedupKey,
  normalizeScheduleTitleKey,
  normalizeTextKey as normalizeKey,
  removePhantomAppActionLines,
  sanitizeUnbalancedMarkdownBold,
  stripMarkdownAndLeadingEmojis,
} from './textHelpers';
import {
  extractRequestedBlockCount,
  resolveEffectiveMissionDateForTime,
} from './timeSlotSolver';
import {
  decomposeOrionSubIntents,
  isBulkDeleteIntent,
  isCompoundTodayAndPastDeletePrompt,
  isPastOrOverdueScopePrompt,
  resolveOrionDateScope,
  verifyOrionIntentCoverage,
} from './orionIntentHelpers';

const DIFFICULTY_DEFAULTS = {
  P: { xp: 25, coins: 15 },
  M: { xp: 45, coins: 25 },
  G: { xp: 70, coins: 40 },
} as const;

const VALID_COLORS: ColorToken[] = ['lavender', 'amber', 'sage', 'rose', 'slate'];
const VALID_ICONS: IconKey[] = [
  'briefcase',
  'book',
  'heart',
  'rocket',
  'dumbbell',
  'code',
  'brain',
  'target',
  'flame',
  'sparkles',
  'wallet',
  'music',
];

function resolveDateMention(text: string, todayStr: string): string | undefined {
  const normalized = normalizeKey(text);
  if (/\bdepois de amanha\b/.test(normalized)) return addDaysISO(todayStr, 2);
  if (/\bamanha\b/.test(normalized)) return addDaysISO(todayStr, 1);

  const isoMatch = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch) {
    const [year, month, day] = isoMatch[1].split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    ) {
      return isoMatch[1];
    }
  }

  if (/\bhoje\b/.test(normalized)) return todayStr;
  if (/\bontem\b/.test(normalized)) return addDaysISO(todayStr, -1);

  const dayMonthMatch = text.match(/\b([0-3]?\d)\/([01]?\d)(?:\/(\d{2,4}))?\b/);
  if (dayMonthMatch) {
    const [, dayText, monthText, yearText] = dayMonthMatch;
    const [todayYear, todayMonth] = todayStr.split('-').map(Number);
    let year = yearText ? Number(yearText) : todayYear;
    if (year < 100) year += 2000;
    const month = Number(monthText);
    const day = Number(dayText);
    let date = new Date(Date.UTC(year, month - 1, day));
    if (
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day ||
      month < 1 ||
      month > 12
    ) {
      return undefined;
    }
    if (!yearText && month < todayMonth && todayMonth - month > 6) {
      year += 1;
      date = new Date(Date.UTC(year, month - 1, day));
    }
    return date.toISOString().slice(0, 10);
  }

  const weekdayNames = [
    'domingo',
    'segunda',
    'terca',
    'quarta',
    'quinta',
    'sexta',
    'sabado',
  ];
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

export function cleanMissionTitle(rawTitle: string): string {
  const cleaned = (stripMarkdownAndLeadingEmojis(rawTitle) || rawTitle)
    .replace(
      /\s*\((?=[^)]*(?:\b\d{1,3}\s*min(?:utos?)?\b|\batributo\s*:|\+?\s*\d+\s*xp\b|\+?\s*\d+\s*moedas?\b))[^)]*(?:\)|$)\s*$/i,
      '',
    )
    .replace(
      /\s*[|·—–]\s*(?:\d{1,3}\s*min(?:utos?)?|\batributo\s*:|\+?\s*\d+\s*xp\b|\+?\s*\d+\s*moedas?).*$/i,
      '',
    )
    .replace(/\s+/g, ' ')
    .replace(/^[,.\s:;-]+|[,.\s:;-]+$/g, '')
    .trim();
  if (!cleaned) return '';
  return cleaned.charAt(0).toLocaleUpperCase('pt-BR') + cleaned.slice(1);
}

function makeEntityId(prefix: string, idx: number): string {
  return `${prefix}-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
}

function resolveAttributeId(attributes: Attribute[], nameOrId?: string): string {
  if (!nameOrId) return attributes[0]?.id || 'attr-negocio';
  const norm = normalizeKey(nameOrId);
  const exact = attributes.find(
    (a) => a.id === nameOrId || normalizeKey(a.name) === norm,
  );
  if (exact) return exact.id;
  const partial = attributes.find(
    (a) => normalizeKey(a.name).includes(norm) || norm.includes(normalizeKey(a.name)),
  );
  return partial?.id || attributes[0]?.id || 'attr-negocio';
}

function mapSuggestedMission(
  item: SuggestedMission & {
    notas?: string;
    lembrete?: boolean;
    notificationEnabled?: boolean;
    notificationSymbol?: string;
    notificationLeadMinutes?: 0 | 5 | 10 | 15 | 30;
    notificationNote?: string;
  },
  attributes: Attribute[],
  todayStr: string,
  idx: number,
): Mission {
  const duration = Math.max(15, Math.min(240, Math.round(item.duracaoMin || 30)));
  const difficulty = duration <= 20 ? 'P' : duration <= 40 ? 'M' : 'G';
  const cfg = DIFFICULTY_DEFAULTS[difficulty];
  const notifOn =
    item.notificationEnabled !== undefined
      ? Boolean(item.notificationEnabled)
      : item.lembrete !== undefined
        ? Boolean(item.lembrete)
        : true;
  return {
    id: makeEntityId('m-orion', idx),
    title: String(item.titulo || 'Bloco de foco').trim().slice(0, 140),
    attributeId: resolveAttributeId(attributes, item.atributo),
    date: /^\d{4}-\d{2}-\d{2}$/.test(item.data || '') ? item.data : todayStr,
    time: /^\d{2}:\d{2}$/.test(item.horario || '') ? item.horario : '19:00',
    durationMin: duration,
    difficulty,
    xp: Math.max(10, Math.min(120, Math.round(item.xp || cfg.xp))),
    coins: Math.max(5, Math.min(80, Math.round(item.moedas || cfg.coins))),
    completed: false,
    priority: Boolean(item.prioridade),
    reminder: notifOn,
    notificationEnabled: notifOn,
    ...(typeof item.notificationSymbol === 'string' && item.notificationSymbol.trim()
      ? { notificationSymbol: item.notificationSymbol.trim().slice(0, 8) }
      : {}),
    ...(typeof item.notificationLeadMinutes === 'number' &&
    [0, 5, 10, 15, 30].includes(item.notificationLeadMinutes)
      ? { notificationLeadMinutes: item.notificationLeadMinutes }
      : {}),
    ...(typeof item.notificationNote === 'string' && item.notificationNote.trim()
      ? { notificationNote: item.notificationNote.trim().slice(0, 80) }
      : {}),
    ...(typeof item.notas === 'string' && item.notas.trim() ? { notes: item.notas.trim().slice(0, 400) } : {}),
  };
}

/**
 * Returns excess duplicate missions (same date + normalized title + start time),
 * keeping strictly 1 best copy per unique key (preferring completed, Google-linked, priority, notes).
 */
export function findDuplicateMissions(
  missions: Mission[],
  options?: { date?: string },
): Mission[] {
  const filterDate =
    options?.date && /^\d{4}-\d{2}-\d{2}$/.test(options.date) ? options.date : undefined;
  const candidates = filterDate ? missions.filter((m) => m.date === filterDate) : missions;
  const groups = new Map<string, Mission[]>();
  for (const m of candidates) {
    const key = buildScheduleDedupKey({
      date: m.date,
      title: m.title,
      startTime: m.time,
    });
    if (!key) continue;
    const list = groups.get(key);
    if (list) list.push(m);
    else groups.set(key, [m]);
  }

  const scoreMission = (m: Mission): number => {
    let score = 0;
    if (m.completed) score += 100;
    if (m.googleEventId) score += 50;
    if (m.priority) score += 10;
    if (m.notes?.trim()) score += 5;
    return score;
  };

  const duplicates: Mission[] = [];
  for (const group of groups.values()) {
    if (group.length <= 1) continue;
    let keeperIdx = 0;
    let bestScore = scoreMission(group[0]);
    for (let i = 1; i < group.length; i++) {
      const s = scoreMission(group[i]);
      if (s > bestScore) {
        bestScore = s;
        keeperIdx = i;
      }
    }
    for (let i = 0; i < group.length; i++) {
      if (i !== keeperIdx) {
        duplicates.push(group[i]);
      }
    }
  }

  return duplicates;
}

/**
 * Idempotently merges incoming missions into existing state: if `(date, normalizedTitle, startTime)`
 * already exists (or repeats inside the incoming batch), updates in-place instead of creating duplicates.
 */
export function upsertMissionsIdempotent(
  existing: Mission[],
  incoming: Mission[],
): { missions: Mission[]; created: Mission[]; updated: Mission[] } {
  const next = [...existing];
  const indexByKey = new Map<string, number>();
  next.forEach((m, idx) => {
    const key = buildScheduleDedupKey({
      date: m.date,
      title: m.title,
      startTime: m.time,
    });
    if (key && !indexByKey.has(key)) {
      indexByKey.set(key, idx);
    }
  });

  const created: Mission[] = [];
  const createdByKey = new Map<string, number>();
  const updatedById = new Map<string, Mission>();

  for (const item of incoming) {
    const key = buildScheduleDedupKey({
      date: item.date,
      title: item.title,
      startTime: item.time,
    });

    if (key && indexByKey.has(key)) {
      const idx = indexByKey.get(key)!;
      const prev = next[idx];
      const merged: Mission = {
        ...prev,
        title: item.title,
        attributeId: item.attributeId,
        date: item.date,
        time: item.time,
        durationMin: item.durationMin,
        difficulty: item.difficulty,
        xp: item.xp,
        coins: item.coins,
        priority: item.priority !== undefined ? item.priority : prev.priority,
        reminder: item.reminder !== undefined ? item.reminder : prev.reminder,
        notificationEnabled:
          item.notificationEnabled !== undefined
            ? item.notificationEnabled
            : prev.notificationEnabled,
        notificationSymbol: item.notificationSymbol || prev.notificationSymbol,
        notificationLeadMinutes:
          item.notificationLeadMinutes !== undefined
            ? item.notificationLeadMinutes
            : prev.notificationLeadMinutes,
        notificationNote: item.notificationNote || prev.notificationNote,
        notes: item.notes?.trim() ? item.notes : prev.notes,
        googleEventId: prev.googleEventId || item.googleEventId,
        googleEventLink: prev.googleEventLink || item.googleEventLink,
      };
      next[idx] = merged;
      updatedById.set(merged.id, merged);
      continue;
    }

    if (key && createdByKey.has(key)) {
      const cIdx = createdByKey.get(key)!;
      const prevCreated = created[cIdx];
      created[cIdx] = {
        ...prevCreated,
        title: item.title,
        attributeId: item.attributeId,
        date: item.date,
        time: item.time,
        durationMin: item.durationMin,
        difficulty: item.difficulty,
        xp: item.xp,
        coins: item.coins,
        priority: item.priority !== undefined ? item.priority : prevCreated.priority,
        reminder: item.reminder !== undefined ? item.reminder : prevCreated.reminder,
        notificationEnabled:
          item.notificationEnabled !== undefined
            ? item.notificationEnabled
            : prevCreated.notificationEnabled,
        notificationSymbol: item.notificationSymbol || prevCreated.notificationSymbol,
        notificationLeadMinutes:
          item.notificationLeadMinutes !== undefined
            ? item.notificationLeadMinutes
            : prevCreated.notificationLeadMinutes,
        notificationNote: item.notificationNote || prevCreated.notificationNote,
        notes: item.notes?.trim() ? item.notes : prevCreated.notes,
        googleEventId: prevCreated.googleEventId || item.googleEventId,
        googleEventLink: prevCreated.googleEventLink || item.googleEventLink,
      };
      continue;
    }

    if (key) {
      createdByKey.set(key, created.length);
    }
    created.push(item);
  }

  return {
    missions: [...created, ...next],
    created,
    updated: Array.from(updatedById.values()),
  };
}

export interface AppMutationResult {
  nextState: AppState;
  traceSteps: OrionTraceStep[];
  summaryLines: string[];
  changedCount: number;
}

/**
 * Pure, deterministic executor for Orion's direct app mutations.
 * Operates strictly on available app data (missions, habits, attributes, focus history, rewards, free windows, reviews).
 * Never touches visual theme/UI preferences.
 */
export function executeAppMutationsInState(
  prevState: AppState,
  operations: AppMutationOperation[],
  todayStr: string,
): AppMutationResult {
  if (!Array.isArray(operations) || operations.length === 0) {
    return { nextState: prevState, traceSteps: [], summaryLines: [], changedCount: 0 };
  }

  let state: AppState = {
    ...prevState,
    attributes: [...prevState.attributes],
    missions: [...prevState.missions],
    habits: [...prevState.habits],
    rewards: [...prevState.rewards],
    redemptions: [...prevState.redemptions],
    freeWindows: [...prevState.freeWindows],
    focusSessions: [...prevState.focusSessions],
    blockedDistractions: [...prevState.blockedDistractions],
    sundayReviews: [...prevState.sundayReviews],
  };

  const traceSteps: OrionTraceStep[] = [];
  const summaryLines: string[] = [];
  let changedCount = 0;
  const deleteTypes = new Set([
    'limpar_tudo_rotina',
    'limpar_missoes',
    'deduplicar_missoes',
    'excluir_missoes',
    'limpar_habitos',
    'excluir_habitos',
    'excluir_atributos',
    'excluir_recompensas',
    'limpar_recompensas',
    'limpar_foco',
    'limpar_revisoes',
  ]);
  const orderedOperations = operations
    .map((operation, index) => ({ operation, index }))
    .sort(
      (a, b) =>
        Number(!deleteTypes.has(a.operation?.tipo || '')) -
          Number(!deleteTypes.has(b.operation?.tipo || '')) ||
        a.index - b.index,
    )
    .map(({ operation }) => operation);
  const hasOtherMutation = operations.some(
    (operation) => operation && !deleteTypes.has(operation.tipo),
  );

  orderedOperations.forEach((op, opIdx) => {
    if (!op || typeof op.tipo !== 'string') return;
    const stepId = `op-${opIdx}-${op.tipo}`;

    switch (op.tipo) {
      case 'limpar_tudo_rotina': {
        const removedMissions = state.missions.length;
        const removedHabits = state.habits.length;
        const removedFocus = state.focusSessions.length;
        const items: string[] = [];
        if (removedMissions > 0) items.push(`${removedMissions} ${removedMissions === 1 ? 'missão removida' : 'missões removidas'}`);
        if (removedHabits > 0) items.push(`${removedHabits} ${removedHabits === 1 ? 'hábito removido' : 'hábitos removidos'}`);
        if (removedFocus > 0) items.push(`${removedFocus} ${removedFocus === 1 ? 'sessão de foco limpa' : 'sessões de foco limpas'}`);

        state = {
          ...state,
          missions: [],
          habits: [],
          focusSessions: [],
          aiDeviationDismissedDate: todayStr,
        };
        const total = removedMissions + removedHabits + removedFocus;
        if (total === 0 && hasOtherMutation) break;
        changedCount += Math.max(total, 1);
        const title =
          total > 0
            ? `Limpou rotina atual (${total} ${total === 1 ? 'item' : 'itens'})`
            : 'Verificou rotina atual (já estava vazia)';
        summaryLines.push(title);
        traceSteps.push({
          id: stepId,
          kind: 'tool',
          title,
          detail: op.motivo || 'Objetivos, missões, hábitos e histórico de foco limpos para começar do zero.',
          items: items.length > 0 ? items : ['Nenhum objetivo ou hábito ativo para remover'],
          status: 'done',
        });
        break;
      }

      case 'limpar_missoes': {
        const escopo = op.escopo || 'todas';
        const targetDate =
          op.data && /^\d{4}-\d{2}-\d{2}$/.test(op.data) ? op.data : todayStr;
        const before = state.missions;
        let removed: Mission[] = [];
        let kept: Mission[] = [];

        if (escopo === 'pendentes') {
          removed = before.filter((m) => !m.completed);
          kept = before.filter((m) => m.completed);
        } else if (escopo === 'concluidas') {
          removed = before.filter((m) => m.completed);
          kept = before.filter((m) => !m.completed);
        } else if (escopo === 'atrasadas') {
          removed = before.filter((m) => isMissionOverdue(m, todayStr));
          kept = before.filter((m) => !isMissionOverdue(m, todayStr));
        } else if (escopo === 'hoje' || escopo === 'data') {
          removed = before.filter((m) => m.date === targetDate);
          kept = before.filter((m) => m.date !== targetDate);
        } else {
          removed = before;
          kept = [];
        }

        state = { ...state, missions: kept, aiDeviationDismissedDate: todayStr };
        changedCount += removed.length;
        const labelMap: Record<string, string> = {
          todas: 'todas as missões',
          pendentes: 'missões pendentes',
          concluidas: 'missões concluídas',
          atrasadas: 'missões atrasadas',
          hoje: 'missões de hoje',
          data: `missões do dia ${targetDate}`,
        };
        const title =
          removed.length > 0
            ? `Removeu ${removed.length} ${removed.length === 1 ? 'missão' : 'missões'} (${labelMap[escopo] || escopo})`
            : `Nenhuma missão encontrada em ${labelMap[escopo] || escopo}`;
        if (removed.length === 0 && hasOtherMutation) break;
        summaryLines.push(title);
        traceSteps.push({
          id: stepId,
          kind: 'tool',
          title,
          detail: op.motivo,
          items: removed.slice(0, 8).map((m) => `${m.title} (${m.date})`),
          status: 'done',
        });
        break;
      }

      case 'deduplicar_missoes': {
        const targetDate =
          op.escopo === 'todas'
            ? undefined
            : op.data && /^\d{4}-\d{2}-\d{2}$/.test(op.data)
              ? op.data
              : todayStr;
        const duplicates = findDuplicateMissions(
          state.missions,
          targetDate ? { date: targetDate } : undefined,
        );
        const dupIds = new Set(duplicates.map((m) => m.id));
        const kept = state.missions.filter((m) => !dupIds.has(m.id));
        if (duplicates.length > 0) {
          state = { ...state, missions: kept, aiDeviationDismissedDate: todayStr };
          changedCount += duplicates.length;
        }
        const title =
          duplicates.length > 0
            ? `Removeu ${duplicates.length} ${duplicates.length === 1 ? 'missão duplicada' : 'missões duplicadas'} (mantendo 1 cópia de cada)`
            : 'Nenhuma missão duplicada encontrada';
        if (duplicates.length === 0 && hasOtherMutation) break;
        summaryLines.push(title);
        traceSteps.push({
          id: stepId,
          kind: 'tool',
          title,
          detail: op.motivo || 'Limpeza de duplicatas preservando 1 cópia por bloco único.',
          items: duplicates.map((m) => `${m.title} (${m.date}${m.time ? ` às ${m.time}` : ''})`),
          status: 'done',
        });
        break;
      }

      case 'excluir_missoes': {
        const idSet = new Set((op.ids || []).filter(Boolean));
        const titleNorms = (op.titulos || []).map(normalizeKey).filter(Boolean);
        const removed: Mission[] = [];
        const kept: Mission[] = [];

        state.missions.forEach((m) => {
          const matchesId = idSet.has(m.id);
          const normTitle = normalizeKey(m.title);
          const matchesTitle =
            idSet.size === 0 &&
            titleNorms.some(
              (t) => normTitle === t || normTitle.includes(t) || t.includes(normTitle),
            );
          if (matchesId || matchesTitle) {
            removed.push(m);
          } else {
            kept.push(m);
          }
        });

        if (removed.length > 0) {
          state = { ...state, missions: kept };
          changedCount += removed.length;
        }
        const title =
          removed.length > 0
            ? `Excluiu ${removed.length} ${removed.length === 1 ? 'missão' : 'missões'}`
            : 'Nenhuma missão correspondente encontrada para excluir';
        if (removed.length === 0 && hasOtherMutation) break;
        summaryLines.push(title);
        traceSteps.push({
          id: stepId,
          kind: 'tool',
          title,
          detail: op.motivo,
          items: removed.map((m) => `${m.title} (${m.date}${m.time ? ` às ${m.time}` : ''})`),
          status: 'done',
        });
        break;
      }

      case 'editar_missoes': {
        const edits = Array.isArray(op.edicoesMissoes) ? op.edicoesMissoes : [];
        if (edits.length === 0) break;
        const editedSummaries: string[] = [];

        const findMissionEdit = (m: Mission): MissionEditItem | undefined => {
          const byId = edits.find((e) => e.missionId && e.missionId === m.id);
          if (byId) return byId;
          const normTitle = normalizeKey(m.title);
          const bySubstring = edits.find((e) => {
            const targetNorm = normalizeKey(e.tituloAtual || '');
            return (
              targetNorm.length > 0 &&
              (normTitle === targetNorm || normTitle.includes(targetNorm) || targetNorm.includes(normTitle))
            );
          });
          if (bySubstring) return bySubstring;

          const missionTokens = new Set(
            normTitle.split(/[^a-z0-9]+/).filter((w) => w.length >= 3),
          );
          if (missionTokens.size === 0) return undefined;
          return edits.find((e) => {
            const targetTokens = normalizeKey(e.tituloAtual || '')
              .split(/[^a-z0-9]+/)
              .filter((w) => w.length >= 3);
            if (targetTokens.length === 0) return false;
            const shared = targetTokens.filter((w) => missionTokens.has(w)).length;
            return shared / Math.max(1, targetTokens.length) >= 0.6;
          });
        };

        state = {
          ...state,
          missions: state.missions.map((m) => {
            const match = findMissionEdit(m);
            if (!match) return m;

            const nextDuration =
              typeof match.novaDuracaoMin === 'number' && match.novaDuracaoMin >= 10
                ? Math.max(15, Math.min(240, Math.round(match.novaDuracaoMin)))
                : m.durationMin;
            const nextDifficulty = nextDuration <= 20 ? 'P' : nextDuration <= 40 ? 'M' : 'G';
            const cfg = DIFFICULTY_DEFAULTS[nextDifficulty];
            const nextDate =
              match.novaData && /^\d{4}-\d{2}-\d{2}$/.test(match.novaData) ? match.novaData : m.date;
            const nextTime =
              match.novoHorario && /^\d{2}:\d{2}$/.test(match.novoHorario) ? match.novoHorario : m.time;
            const nextTitle = match.novoTitulo?.trim() ? match.novoTitulo.trim().slice(0, 140) : m.title;
            const nextAttrId = match.atributo
              ? resolveAttributeId(state.attributes, match.atributo)
              : m.attributeId;
            const nextNotes =
              typeof match.notas === 'string' ? match.notas.trim().slice(0, 400) || undefined : m.notes;
            const nextReminder =
              typeof match.notificationEnabled === 'boolean'
                ? match.notificationEnabled
                : typeof match.lembrete === 'boolean'
                  ? match.lembrete
                  : m.reminder;
            const nextNotifEnabled =
              typeof match.notificationEnabled === 'boolean'
                ? match.notificationEnabled
                : typeof match.lembrete === 'boolean'
                  ? match.lembrete
                  : m.notificationEnabled;
            const nextNotifSymbol =
              typeof match.notificationSymbol === 'string' && match.notificationSymbol.trim()
                ? match.notificationSymbol.trim().slice(0, 8)
                : m.notificationSymbol;
            const nextNotifLead =
              typeof match.notificationLeadMinutes === 'number' &&
              [0, 5, 10, 15, 30].includes(match.notificationLeadMinutes)
                ? match.notificationLeadMinutes
                : m.notificationLeadMinutes;
            const nextNotifNote =
              typeof match.notificationNote === 'string'
                ? match.notificationNote.trim().slice(0, 80) || undefined
                : m.notificationNote;

            const effectiveLead = nextNotifLead ?? state.profile.missionReminderLeadMinutes ?? 10;
            const changeDesc = [
              match.novaData && match.novaData !== m.date ? `${m.date} → ${nextDate}` : null,
              match.novoHorario && match.novoHorario !== m.time ? `${m.time || 'livre'} → ${nextTime}` : null,
              match.novaDuracaoMin && nextDuration !== m.durationMin ? `${nextDuration} min` : null,
              match.novoTitulo && nextTitle !== m.title ? `Renomeada para "${nextTitle}"` : null,
              typeof match.notificationSymbol === 'string' && match.notificationSymbol.trim()
                ? `Símbolo ${nextNotifSymbol}`
                : null,
              typeof match.notificationEnabled === 'boolean' || typeof match.lembrete === 'boolean'
                ? nextNotifEnabled
                  ? `🔔 ${effectiveLead === 0 ? 'na hora' : `${effectiveLead}m antes`}`
                  : 'Notificação OFF'
                : null,
              typeof match.notificationLeadMinutes === 'number' &&
              match.notificationEnabled === undefined &&
              match.lembrete === undefined
                ? `🔔 ${effectiveLead === 0 ? 'na hora' : `${effectiveLead}m antes`}`
                : null,
            ]
              .filter(Boolean)
              .join(' · ');

            editedSummaries.push(`${nextTitle}${changeDesc ? ` (${changeDesc})` : ''}`);

            return {
              ...m,
              title: nextTitle,
              date: nextDate,
              time: nextTime,
              durationMin: nextDuration,
              difficulty: nextDifficulty,
              xp: match.novaDuracaoMin ? cfg.xp : m.xp,
              coins: match.novaDuracaoMin ? cfg.coins : m.coins,
              priority: typeof match.prioridade === 'boolean' ? match.prioridade : m.priority,
              attributeId: nextAttrId,
              notes: nextNotes,
              reminder: nextReminder,
              ...(nextNotifEnabled !== undefined ? { notificationEnabled: nextNotifEnabled } : {}),
              ...(nextNotifSymbol ? { notificationSymbol: nextNotifSymbol } : {}),
              ...(nextNotifLead !== undefined ? { notificationLeadMinutes: nextNotifLead } : {}),
              ...(nextNotifNote !== undefined ? { notificationNote: nextNotifNote } : {}),
            };
          }),
          aiDeviationDismissedDate: todayStr,
        };

        if (editedSummaries.length > 0) {
          changedCount += editedSummaries.length;
          const title = `Editou ${editedSummaries.length} ${editedSummaries.length === 1 ? 'missão' : 'missões'}`;
          summaryLines.push(title);
          traceSteps.push({
            id: stepId,
            kind: 'tool',
            title,
            detail: op.motivo || 'Horários, notificações e detalhes da rotina ajustados.',
            items: editedSummaries,
            status: 'done',
          });
        }
        break;
      }

      case 'adicionar_missoes': {
        const rawList = Array.isArray(op.missoes) ? op.missoes.filter((m) => m && m.titulo) : [];
        if (rawList.length === 0) break;
        const mapped = rawList.map((item, idx) =>
          mapSuggestedMission(item, state.attributes, todayStr, idx),
        );
        const { missions: nextMissions, created, updated } = upsertMissionsIdempotent(
          state.missions,
          mapped,
        );
        state = {
          ...state,
          missions: nextMissions,
          aiDeviationDismissedDate: todayStr,
        };
        changedCount += created.length + updated.length;
        const title =
          created.length > 0 && updated.length > 0
            ? `Criou ${created.length} e atualizou ${updated.length} missões na rotina`
            : created.length > 0
              ? `Criou ${created.length} ${created.length === 1 ? 'missão' : 'missões'} na rotina`
              : `Atualizou ${updated.length} ${updated.length === 1 ? 'missão já existente' : 'missões já existentes'} (sem duplicar)`;
        summaryLines.push(title);
        traceSteps.push({
          id: stepId,
          kind: 'tool',
          title,
          detail: op.motivo,
          items: [
            ...created.map((m) => `${m.title} · ${m.date} às ${m.time} (${m.durationMin} min)`),
            ...updated.map((m) => `Atualizada: ${m.title} · ${m.date} às ${m.time} (${m.durationMin} min)`),
          ],
          status: 'done',
        });
        break;
      }

      case 'concluir_missoes': {
        const idSet = new Set((op.ids || []).filter(Boolean));
        const titleNorms = (op.titulos || []).map(normalizeKey).filter(Boolean);
        const targetCompleted = op.concluida !== false;
        const updatedTitles: string[] = [];
        const nowISO = new Date().toISOString();

        for (const m of [...state.missions]) {
          const matches =
            idSet.has(m.id) ||
            titleNorms.some((t) => normalizeKey(m.title).includes(t));
          if (matches && m.completed !== targetCompleted) {
            state = toggleMissionCompletionInState(state, m.id, nowISO).nextState;
            updatedTitles.push(m.title);
          }
        }
        changedCount += updatedTitles.length;
        if (updatedTitles.length > 0) {
          const title = `${targetCompleted ? 'Concluiu' : 'Reabriu'} ${updatedTitles.length} ${updatedTitles.length === 1 ? 'missão' : 'missões'}`;
          summaryLines.push(title);
          traceSteps.push({
            id: stepId,
            kind: 'tool',
            title,
            items: updatedTitles,
            status: 'done',
          });
        }
        break;
      }

      case 'limpar_habitos': {
        const removed = state.habits;
        state = { ...state, habits: [] };
        changedCount += removed.length;
        const title =
          removed.length > 0
            ? `Removeu todos os ${removed.length} hábitos diários`
            : 'Verificou hábitos (nenhum ativo)';
        summaryLines.push(title);
        traceSteps.push({
          id: stepId,
          kind: 'tool',
          title,
          detail: op.motivo,
          items: removed.map((h) => h.title),
          status: 'done',
        });
        break;
      }

      case 'excluir_habitos': {
        const idSet = new Set((op.ids || []).filter(Boolean));
        const titleNorms = (op.titulos || []).map(normalizeKey).filter(Boolean);
        const removed: Habit[] = [];
        const kept: Habit[] = [];
        state.habits.forEach((h) => {
          const matches =
            idSet.has(h.id) ||
            titleNorms.some((t) => normalizeKey(h.title).includes(t) || t.includes(normalizeKey(h.title)));
          if (matches) removed.push(h);
          else kept.push(h);
        });
        if (removed.length > 0) {
          state = { ...state, habits: kept };
          changedCount += removed.length;
        }
        const title =
          removed.length > 0
            ? `Excluiu ${removed.length} ${removed.length === 1 ? 'hábito' : 'hábitos'}`
            : 'Nenhum hábito correspondente encontrado';
        summaryLines.push(title);
        traceSteps.push({
          id: stepId,
          kind: 'tool',
          title,
          items: removed.map((h) => h.title),
          status: 'done',
        });
        break;
      }

      case 'adicionar_habitos': {
        const raw = Array.isArray(op.habitos) ? op.habitos.filter((h) => h && h.titulo) : [];
        if (raw.length === 0) break;
        const nextHabits = [...state.habits];
        const existingIdxByKey = new Map<string, number>();
        nextHabits.forEach((h, idx) => {
          const k = normalizeScheduleTitleKey(h.title);
          if (k && !existingIdxByKey.has(k)) existingIdxByKey.set(k, idx);
        });
        const created: Habit[] = [];
        const createdIdxByKey = new Map<string, number>();
        const updated: Habit[] = [];

        raw.forEach((h, idx) => {
          const cleanTitle = String(h.titulo).trim().slice(0, 100);
          if (!cleanTitle) return;
          const key = normalizeScheduleTitleKey(cleanTitle);
          const attrId = resolveAttributeId(state.attributes, h.atributo);
          const attr = state.attributes.find((a) => a.id === attrId);
          const color = h.cor && VALID_COLORS.includes(h.cor) ? h.cor : attr?.color || 'sage';
          const icon = h.icone && VALID_ICONS.includes(h.icone) ? h.icone : attr?.icon || 'sparkles';

          if (key && existingIdxByKey.has(key)) {
            const exIdx = existingIdxByKey.get(key)!;
            const prev = nextHabits[exIdx];
            const merged: Habit = {
              ...prev,
              title: cleanTitle,
              attributeId: h.atributo ? attrId : prev.attributeId,
              color: h.cor && VALID_COLORS.includes(h.cor) ? h.cor : prev.color,
              icon: h.icone && VALID_ICONS.includes(h.icone) ? h.icone : prev.icon,
            };
            nextHabits[exIdx] = merged;
            updated.push(merged);
            return;
          }
          if (key && createdIdxByKey.has(key)) {
            return;
          }
          const newHabit: Habit = {
            id: makeEntityId('h-orion', idx),
            title: cleanTitle,
            attributeId: attrId,
            color,
            icon,
            completedDates: [],
          };
          if (key) createdIdxByKey.set(key, created.length);
          created.push(newHabit);
        });

        state = { ...state, habits: [...created, ...nextHabits] };
        changedCount += created.length + updated.length;
        const title =
          created.length > 0
            ? `Adicionou ${created.length} ${created.length === 1 ? 'hábito diário' : 'hábitos diários'}`
            : `Atualizou ${updated.length} ${updated.length === 1 ? 'hábito já existente' : 'hábitos já existentes'}`;
        summaryLines.push(title);
        traceSteps.push({
          id: stepId,
          kind: 'tool',
          title,
          items: [...created, ...updated].map((h) => h.title),
          status: 'done',
        });
        break;
      }

      case 'editar_habitos': {
        const edits = Array.isArray(op.edicoesHabitos) ? op.edicoesHabitos : [];
        if (edits.length === 0) break;
        const editedTitles: string[] = [];
        state = {
          ...state,
          habits: state.habits.map((h) => {
            const norm = normalizeKey(h.title);
            const match = edits.find((e) => {
              if (e.habitId && e.habitId === h.id) return true;
              const target = normalizeKey(e.tituloAtual || '');
              return target.length > 0 && (norm === target || norm.includes(target) || target.includes(norm));
            });
            if (!match) return h;
            const nextTitle = match.novoTitulo?.trim() ? match.novoTitulo.trim().slice(0, 100) : h.title;
            const nextAttrId = match.atributo ? resolveAttributeId(state.attributes, match.atributo) : h.attributeId;
            editedTitles.push(nextTitle !== h.title ? `${h.title} → ${nextTitle}` : h.title);
            return {
              ...h,
              title: nextTitle,
              attributeId: nextAttrId,
              color: match.cor && VALID_COLORS.includes(match.cor) ? match.cor : h.color,
              icon: match.icone && VALID_ICONS.includes(match.icone) ? match.icone : h.icon,
            };
          }),
        };
        if (editedTitles.length > 0) {
          changedCount += editedTitles.length;
          const title = `Editou ${editedTitles.length} ${editedTitles.length === 1 ? 'hábito' : 'hábitos'}`;
          summaryLines.push(title);
          traceSteps.push({
            id: stepId,
            kind: 'tool',
            title,
            items: editedTitles,
            status: 'done',
          });
        }
        break;
      }

      case 'concluir_habitos': {
        const idSet = new Set((op.ids || []).filter(Boolean));
        const titleNorms = (op.titulos || []).map(normalizeKey).filter(Boolean);
        const targetCompleted = op.concluida !== false;
        const updatedTitles: string[] = [];
        for (const h of [...state.habits]) {
          const matches =
            idSet.has(h.id) ||
            titleNorms.some((t) => normalizeKey(h.title).includes(t) || t.includes(normalizeKey(h.title)));
          const isDoneToday = h.completedDates.includes(todayStr);
          if (matches && isDoneToday !== targetCompleted) {
            state = toggleHabitForDateInState(state, h.id, todayStr).nextState;
            updatedTitles.push(h.title);
          }
        }
        if (updatedTitles.length > 0) {
          changedCount += updatedTitles.length;
          const title = `${targetCompleted ? 'Concluiu' : 'Desmarcou'} ${updatedTitles.length} ${updatedTitles.length === 1 ? 'hábito' : 'hábitos'}`;
          summaryLines.push(title);
          traceSteps.push({
            id: stepId,
            kind: 'tool',
            title,
            items: updatedTitles,
            status: 'done',
          });
        }
        break;
      }

      case 'adicionar_atributos': {
        const raw = Array.isArray(op.atributos) ? op.atributos.filter((a) => a && a.nome) : [];
        if (raw.length === 0) break;
        const existingNorms = new Set(state.attributes.map((a) => normalizeKey(a.name)));
        const created: Attribute[] = [];
        raw.forEach((a, idx) => {
          const cleanName = String(a.nome).trim().slice(0, 40);
          if (!cleanName || existingNorms.has(normalizeKey(cleanName))) return;
          existingNorms.add(normalizeKey(cleanName));
          created.push({
            id: makeEntityId('attr-orion', idx),
            name: cleanName,
            color: a.cor && VALID_COLORS.includes(a.cor) ? a.cor : VALID_COLORS[idx % VALID_COLORS.length],
            icon: a.icone && VALID_ICONS.includes(a.icone) ? a.icone : 'target',
            xp: 0,
          });
        });
        if (created.length > 0) {
          state = { ...state, attributes: [...state.attributes, ...created] };
          changedCount += created.length;
          const title = `Criou ${created.length} ${created.length === 1 ? 'pilar/atributo' : 'pilares/atributos'}`;
          summaryLines.push(title);
          traceSteps.push({
            id: stepId,
            kind: 'tool',
            title,
            items: created.map((a) => a.name),
            status: 'done',
          });
        }
        break;
      }

      case 'excluir_atributos': {
        const idSet = new Set((op.ids || []).filter(Boolean));
        const nameNorms = (op.titulos || []).map(normalizeKey).filter(Boolean);
        const removed: Attribute[] = [];
        const kept: Attribute[] = [];
        state.attributes.forEach((a) => {
          const matches =
            idSet.has(a.id) ||
            nameNorms.some((n) => normalizeKey(a.name) === n || normalizeKey(a.name).includes(n));
          if (matches) removed.push(a);
          else kept.push(a);
        });
        // Never leave the app with 0 attributes; keep a clean fallback attribute if all were removed.
        const finalAttributes =
          kept.length > 0
            ? kept
            : [
                {
                  id: 'attr-geral',
                  name: 'Geral',
                  color: 'sage' as ColorToken,
                  icon: 'target' as IconKey,
                  xp: 0,
                },
              ];
        if (removed.length > 0) {
          const fallbackId = finalAttributes[0].id;
          const removedIds = new Set(removed.map((a) => a.id));
          state = {
            ...state,
            attributes: finalAttributes,
            missions: state.missions.map((m) =>
              removedIds.has(m.attributeId) ? { ...m, attributeId: fallbackId } : m,
            ),
            habits: state.habits.map((h) =>
              removedIds.has(h.attributeId) ? { ...h, attributeId: fallbackId } : h,
            ),
          };
          changedCount += removed.length;
          const title = `Removeu ${removed.length} ${removed.length === 1 ? 'atributo' : 'atributos'}`;
          summaryLines.push(title);
          traceSteps.push({
            id: stepId,
            kind: 'tool',
            title,
            items: removed.map((a) => a.name),
            status: 'done',
          });
        }
        break;
      }

      case 'editar_atributos': {
        const edits = Array.isArray(op.edicoesAtributos) ? op.edicoesAtributos : [];
        if (edits.length === 0) break;
        const editedNames: string[] = [];
        state = {
          ...state,
          attributes: state.attributes.map((a) => {
            const norm = normalizeKey(a.name);
            const match = edits.find((e) => {
              if (e.attributeId && e.attributeId === a.id) return true;
              const target = normalizeKey(e.nomeAtual || '');
              return target.length > 0 && (norm === target || norm.includes(target) || target.includes(norm));
            });
            if (!match) return a;
            const nextName = match.novoNome?.trim() ? match.novoNome.trim().slice(0, 40) : a.name;
            editedNames.push(nextName !== a.name ? `${a.name} → ${nextName}` : a.name);
            return {
              ...a,
              name: nextName,
              color: match.cor && VALID_COLORS.includes(match.cor) ? match.cor : a.color,
              icon: match.icone && VALID_ICONS.includes(match.icone) ? match.icone : a.icon,
            };
          }),
        };
        if (editedNames.length > 0) {
          changedCount += editedNames.length;
          const title = `Editou ${editedNames.length} ${editedNames.length === 1 ? 'atributo' : 'atributos'}`;
          summaryLines.push(title);
          traceSteps.push({
            id: stepId,
            kind: 'tool',
            title,
            items: editedNames,
            status: 'done',
          });
        }
        break;
      }

      case 'registrar_foco': {
        const items = Array.isArray(op.sessoesFoco) ? op.sessoesFoco.filter((s) => s && s.titulo) : [];
        const distractions = Array.isArray(op.distracoes)
          ? op.distracoes.map((d) => String(d).trim()).filter(Boolean)
          : [];
        const nowISO = new Date().toISOString();

        if (items.length > 0) {
          const addedSessions = items.map((s, idx) => ({
            id: makeEntityId('foc-orion', idx),
            missionId: s.missionId,
            missionTitle: String(s.titulo).trim().slice(0, 120),
            durationMin: Math.max(5, Math.min(240, Math.round(s.duracaoMin || 25))),
            distractionsBlocked: Math.max(0, Math.round(s.distracoesBloqueadas || 0)),
            completedAt: nowISO,
          }));
          const bonusXp = addedSessions.length * FOCUS_BONUS_REWARD.xp;
          const bonusCoins = addedSessions.length * FOCUS_BONUS_REWARD.coins;
          state = {
            ...state,
            totalXp: state.totalXp + bonusXp,
            coins: state.coins + bonusCoins,
            focusSessions: [...addedSessions, ...state.focusSessions],
          };
          for (const s of items) {
            if (s.concluirMissao && s.missionId) {
              const target = state.missions.find((m) => m.id === s.missionId && !m.completed);
              if (target) {
                state = toggleMissionCompletionInState(state, target.id, nowISO).nextState;
              }
            }
          }
          changedCount += addedSessions.length;
          const title = `Registrou ${addedSessions.length} ${addedSessions.length === 1 ? 'sessão de foco' : 'sessões de foco'}`;
          summaryLines.push(title);
          traceSteps.push({
            id: stepId,
            kind: 'tool',
            title,
            items: addedSessions.map((s) => `${s.missionTitle} (${s.durationMin} min)`),
            status: 'done',
          });
        }

        if (distractions.length > 0) {
          const seen = new Set(state.blockedDistractions.map((d) => normalizeKey(d)));
          const uniqueNew = distractions.filter((d) => !seen.has(normalizeKey(d)));
          if (uniqueNew.length > 0) {
            state = {
              ...state,
              blockedDistractions: [...state.blockedDistractions, ...uniqueNew],
            };
            changedCount += uniqueNew.length;
            const title = `Atualizou lista de distrações (+${uniqueNew.length})`;
            summaryLines.push(title);
            traceSteps.push({
              id: `${stepId}-dist`,
              kind: 'tool',
              title,
              items: uniqueNew,
              status: 'done',
            });
          }
        }
        break;
      }

      case 'limpar_foco': {
        const sessionsCount = state.focusSessions.length;
        const distractionsCount = op.incluirDistracoes ? state.blockedDistractions.length : 0;
        state = {
          ...state,
          focusSessions: [],
          blockedDistractions: op.incluirDistracoes ? [] : state.blockedDistractions,
        };
        changedCount += Math.max(sessionsCount + distractionsCount, 1);
        const title =
          sessionsCount > 0
            ? `Limpou histórico de foco (${sessionsCount} ${sessionsCount === 1 ? 'sessão' : 'sessões'})`
            : 'Histórico de foco zerado';
        summaryLines.push(title);
        traceSteps.push({
          id: stepId,
          kind: 'tool',
          title,
          detail: op.incluirDistracoes
            ? 'Sessões de foco e lista de distrações limpas.'
            : 'Sessões de foco concluídas limpas.',
          status: 'done',
        });
        break;
      }

      case 'limpar_recompensas': {
        const removed = state.rewards;
        state = { ...state, rewards: [] };
        changedCount += removed.length;
        const title =
          removed.length > 0
            ? `Removeu ${removed.length} recompensas da loja`
            : 'Loja de recompensas já estava vazia';
        summaryLines.push(title);
        traceSteps.push({
          id: stepId,
          kind: 'tool',
          title,
          items: removed.map((r) => `${r.title} (${r.cost} moedas)`),
          status: 'done',
        });
        break;
      }

      case 'excluir_recompensas': {
        const idSet = new Set((op.ids || []).filter(Boolean));
        const titleNorms = (op.titulos || []).map(normalizeKey).filter(Boolean);
        const removed: Reward[] = [];
        const kept: Reward[] = [];
        state.rewards.forEach((r) => {
          const matches =
            idSet.has(r.id) ||
            titleNorms.some((t) => normalizeKey(r.title).includes(t));
          if (matches) removed.push(r);
          else kept.push(r);
        });
        if (removed.length > 0) {
          state = { ...state, rewards: kept };
          changedCount += removed.length;
          const title = `Removeu ${removed.length} ${removed.length === 1 ? 'recompensa' : 'recompensas'} da loja`;
          summaryLines.push(title);
          traceSteps.push({
            id: stepId,
            kind: 'tool',
            title,
            items: removed.map((r) => r.title),
            status: 'done',
          });
        }
        break;
      }

      case 'adicionar_recompensas': {
        const raw = Array.isArray(op.recompensas) ? op.recompensas.filter((r) => r && r.titulo) : [];
        if (raw.length === 0) break;
        const created: Reward[] = raw.map((r, idx) => ({
          id: makeEntityId('rew-orion', idx),
          title: String(r.titulo).trim().slice(0, 80),
          subtitle: String(r.subtitulo || 'Recompensa personalizada').trim().slice(0, 100),
          cost: Math.max(10, Math.min(2000, Math.round(r.custo || 100))),
          icon: r.icone && VALID_ICONS.includes(r.icone) ? r.icone : 'sparkles',
        }));
        state = { ...state, rewards: [...created, ...state.rewards] };
        changedCount += created.length;
        const title = `Adicionou ${created.length} ${created.length === 1 ? 'recompensa' : 'recompensas'} na loja`;
        summaryLines.push(title);
        traceSteps.push({
          id: stepId,
          kind: 'tool',
          title,
          items: created.map((r) => `${r.title} (${r.cost} moedas)`),
          status: 'done',
        });
        break;
      }

      case 'editar_recompensas': {
        const edits = Array.isArray(op.edicoesRecompensas) ? op.edicoesRecompensas : [];
        if (edits.length === 0) break;
        const editedTitles: string[] = [];
        state = {
          ...state,
          rewards: state.rewards.map((r) => {
            const norm = normalizeKey(r.title);
            const match = edits.find((e) => {
              if (e.rewardId && e.rewardId === r.id) return true;
              const target = normalizeKey(e.tituloAtual || '');
              return target.length > 0 && (norm === target || norm.includes(target) || target.includes(norm));
            });
            if (!match) return r;
            const nextTitle = match.novoTitulo?.trim() ? match.novoTitulo.trim().slice(0, 80) : r.title;
            editedTitles.push(nextTitle);
            return {
              ...r,
              title: nextTitle,
              subtitle: match.novoSubtitulo?.trim() ? match.novoSubtitulo.trim().slice(0, 100) : r.subtitle,
              cost:
                typeof match.novoCusto === 'number' && Number.isFinite(match.novoCusto)
                  ? Math.max(10, Math.min(2000, Math.round(match.novoCusto)))
                  : r.cost,
              icon: match.icone && VALID_ICONS.includes(match.icone) ? match.icone : r.icon,
            };
          }),
        };
        if (editedTitles.length > 0) {
          changedCount += editedTitles.length;
          const title = `Editou ${editedTitles.length} ${editedTitles.length === 1 ? 'recompensa' : 'recompensas'} da loja`;
          summaryLines.push(title);
          traceSteps.push({
            id: stepId,
            kind: 'tool',
            title,
            items: editedTitles,
            status: 'done',
          });
        }
        break;
      }

      case 'resgatar_recompensas': {
        const idSet = new Set((op.ids || []).filter(Boolean));
        const titleNorms = (op.titulos || []).map(normalizeKey).filter(Boolean);
        const nowISO = new Date().toISOString();
        const redeemedTitles: string[] = [];

        state.rewards.forEach((r, idx) => {
          const matches =
            idSet.has(r.id) ||
            titleNorms.some((t) => normalizeKey(r.title).includes(t) || t.includes(normalizeKey(r.title)));
          if (matches && state.coins >= r.cost) {
            state = {
              ...state,
              coins: state.coins - r.cost,
              redemptions: [
                {
                  id: makeEntityId('red-orion', idx),
                  rewardId: r.id,
                  rewardTitle: r.title,
                  cost: r.cost,
                  redeemedAt: nowISO,
                },
                ...state.redemptions,
              ],
            };
            redeemedTitles.push(`${r.title} (-${r.cost} moedas)`);
          }
        });

        if (redeemedTitles.length > 0) {
          changedCount += redeemedTitles.length;
          const title = `Resgatou ${redeemedTitles.length} ${redeemedTitles.length === 1 ? 'recompensa' : 'recompensas'}`;
          summaryLines.push(title);
          traceSteps.push({
            id: stepId,
            kind: 'tool',
            title,
            items: redeemedTitles,
            status: 'done',
          });
        }
        break;
      }

      case 'atualizar_janelas': {
        const valid = (op.janelas || []).filter(
          (w) =>
            typeof w.dayOfWeek === 'number' &&
            w.dayOfWeek >= 0 &&
            w.dayOfWeek <= 6 &&
            /^\d{2}:\d{2}$/.test(w.start) &&
            /^\d{2}:\d{2}$/.test(w.end),
        );
        if (valid.length === 0) break;
        const byDay = new Map(state.freeWindows.map((w) => [w.dayOfWeek, w]));
        valid.forEach((w) => {
          byDay.set(w.dayOfWeek, {
            dayOfWeek: w.dayOfWeek,
            enabled: Boolean(w.enabled),
            start: w.start,
            end: w.end,
          });
        });
        state = {
          ...state,
          freeWindows: Array.from(byDay.values()).sort((a, b) => a.dayOfWeek - b.dayOfWeek),
        };
        changedCount += valid.length;
        const title = 'Atualizou janelas livres da semana';
        summaryLines.push(title);
        traceSteps.push({
          id: stepId,
          kind: 'tool',
          title,
          detail: op.motivo || 'Novos horários livres salvos na agenda do app.',
          status: 'done',
        });
        break;
      }

      case 'salvar_revisao': {
        if (!op.revisao) break;
        const rev = op.revisao;
        const targetWeekStart =
          rev.weekStart && /^\d{4}-\d{2}-\d{2}$/.test(rev.weekStart)
            ? rev.weekStart
            : getWeekStartISO(todayStr);
        const existing = state.sundayReviews.find((r) => r.weekStart === targetWeekStart);
        const nextReview: SundayReview = {
          id: existing?.id || makeEntityId('rev-orion', 0),
          weekStart: targetWeekStart,
          createdAt: new Date().toISOString(),
          conversations: typeof rev.conversas === 'number' ? rev.conversas : existing?.conversations ?? 0,
          deliveries: typeof rev.entregas === 'number' ? rev.entregas : existing?.deliveries ?? 0,
          fixedCost: typeof rev.custoFixo === 'string' ? rev.custoFixo : existing?.fixedCost ?? '',
          marginPerSale: typeof rev.margemVenda === 'string' ? rev.margemVenda : existing?.marginPerSale ?? '',
          whatWorked: typeof rev.funcionou === 'string' ? rev.funcionou : existing?.whatWorked ?? '',
          whatBlocked: typeof rev.atrapalhou === 'string' ? rev.atrapalhou : existing?.whatBlocked ?? '',
        };
        state = {
          ...state,
          sundayReviews: [
            nextReview,
            ...state.sundayReviews.filter((r) => r.weekStart !== targetWeekStart),
          ],
        };
        changedCount += 1;
        const title = `Salvou revisão semanal (${targetWeekStart})`;
        summaryLines.push(title);
        traceSteps.push({
          id: stepId,
          kind: 'tool',
          title,
          detail: op.motivo || 'Revisão semanal atualizada no histórico.',
          status: 'done',
        });
        break;
      }

      case 'limpar_revisoes': {
        const count = state.sundayReviews.length;
        state = { ...state, sundayReviews: [] };
        changedCount += Math.max(count, 1);
        const title =
          count > 0
            ? `Limpou ${count} ${count === 1 ? 'revisão' : 'revisões'} de domingo`
            : 'Histórico de revisões já estava vazio';
        summaryLines.push(title);
        traceSteps.push({
          id: stepId,
          kind: 'tool',
          title,
          status: 'done',
        });
        break;
      }

      case 'atualizar_perfil': {
        if (!op.perfil) break;
        const p = op.perfil;
        const profObj =
          typeof p.profissaoTema === 'string' && p.profissaoTema.trim()
            ? getProfessionById(p.profissaoTema.trim())
            : undefined;
        state = {
          ...state,
          profile: {
            ...state.profile,
            ...(typeof p.metaPrincipal === 'string' ? { primaryGoal: p.metaPrincipal.trim().slice(0, 160) } : {}),
            ...(profObj
              ? { profession: profObj.id }
              : typeof p.profissaoTema === 'string' && p.profissaoTema.trim()
                ? { professionCustomTopic: p.profissaoTema.trim().slice(0, 80) }
                : {}),
            ...(typeof p.lembreteDomingo === 'boolean'
              ? { weeklyReviewReminderEnabled: p.lembreteDomingo }
              : {}),
            ...(typeof p.horarioLembrete === 'string' && /^\d{2}:\d{2}$/.test(p.horarioLembrete)
              ? { dailyReminderTime: p.horarioLembrete }
              : {}),
            ...(typeof p.notificacoesAtivas === 'boolean'
              ? { notificationsEnabled: p.notificacoesAtivas }
              : {}),
          },
        };
        changedCount += 1;
        const title = 'Atualizou metas e preferências do perfil';
        summaryLines.push(title);
        traceSteps.push({
          id: stepId,
          kind: 'tool',
          title,
          detail: op.motivo || 'Preferências operacionais da rotina atualizadas.',
          status: 'done',
        });
        break;
      }
    }
  });

  return { nextState: state, traceSteps, summaryLines, changedCount };
}

export interface AppPermissionDetail {
  actionLabel: 'Criar' | 'Editar' | 'Excluir';
  title: string;
  subtitle: string;
  isDelete: boolean;
  symbol?: string;
  badge?: string;
}

export interface AppPermissionDescriptor {
  scope: 'app';
  headline: string;
  targetPill: string;
  isDestructive: boolean;
  canAlwaysAllow: boolean;
  operationCount: number;
  details: AppPermissionDetail[];
}

/**
 * Builds the Claude-style permission modal descriptor for proposed META app mutations
 * (reading actual current state so counts and affected titles are 100% accurate before execution).
 */
export function buildAppPermissionDescriptor(
  operations: AppMutationOperation[],
  state: AppState,
  todayStr: string,
): AppPermissionDescriptor | null {
  if (!Array.isArray(operations) || operations.length === 0) return null;

  const details: AppPermissionDetail[] = [];

  operations.forEach((op) => {
    if (!op || typeof op.tipo !== 'string') return;
    switch (op.tipo) {
      case 'limpar_tudo_rotina': {
        const parts: string[] = [];
        if (state.missions.length > 0) parts.push(`${state.missions.length} missões`);
        if (state.habits.length > 0) parts.push(`${state.habits.length} hábitos`);
        if (state.focusSessions.length > 0) parts.push(`${state.focusSessions.length} sessões de foco`);
        details.push({
          actionLabel: 'Excluir',
          title: 'Limpar toda a rotina atual',
          subtitle:
            parts.length > 0
              ? `Removerá ${parts.join(', ')}${op.motivo ? ` · ${op.motivo}` : ''}`
              : op.motivo || 'Zerar missões, hábitos e histórico de foco',
          isDelete: true,
        });
        break;
      }

      case 'limpar_missoes': {
        const escopo = op.escopo || 'todas';
        const targetDate =
          op.data && /^\d{4}-\d{2}-\d{2}$/.test(op.data) ? op.data : todayStr;
        const affected = state.missions.filter((m) => {
          if (escopo === 'pendentes') return !m.completed;
          if (escopo === 'concluidas') return m.completed;
          if (escopo === 'atrasadas') return isMissionOverdue(m, todayStr);
          if (escopo === 'hoje' || escopo === 'data') return m.date === targetDate;
          return true;
        });
        const label =
          escopo === 'pendentes'
            ? 'missões pendentes'
            : escopo === 'concluidas'
              ? 'missões concluídas'
              : escopo === 'atrasadas'
                ? 'missões atrasadas'
                : escopo === 'hoje'
                  ? 'missões de hoje'
                  : escopo === 'data'
                    ? `missões de ${targetDate}`
                    : 'todas as missões';
        details.push({
          actionLabel: 'Excluir',
          title: `Excluir ${label} (${affected.length})`,
          subtitle:
            affected.length > 0
              ? affected
                  .slice(0, 3)
                  .map((m) => m.title)
                  .join(' · ') + (affected.length > 3 ? ` +${affected.length - 3}` : '')
              : op.motivo || 'Limpar objetivos atuais do app',
          isDelete: true,
        });
        break;
      }

      case 'deduplicar_missoes': {
        const targetDate =
          op.escopo === 'todas'
            ? undefined
            : op.data && /^\d{4}-\d{2}-\d{2}$/.test(op.data)
              ? op.data
              : todayStr;
        const duplicates = findDuplicateMissions(
          state.missions,
          targetDate ? { date: targetDate } : undefined,
        );
        duplicates.forEach((m) => {
          details.push({
            actionLabel: 'Excluir',
            title: m.title,
            subtitle: `${m.date}${m.time ? ` às ${m.time}` : ''} · Duplicada (mantendo 1 cópia)`,
            isDelete: true,
          });
        });
        break;
      }

      case 'excluir_missoes': {
        const idSet = new Set((op.ids || []).filter(Boolean));
        const titleNorms = (op.titulos || []).map(normalizeKey).filter(Boolean);
        const matched = state.missions.filter(
          (m) =>
            idSet.has(m.id) ||
            (idSet.size === 0 &&
              titleNorms.some((t) => normalizeKey(m.title).includes(t) || t.includes(normalizeKey(m.title)))),
        );
        if (matched.length > 0) {
          matched.forEach((m) => {
            details.push({
              actionLabel: 'Excluir',
              title: m.title,
              subtitle: `${m.date}${m.time ? ` às ${m.time}` : ''}${op.motivo ? ` · ${op.motivo}` : ''}`,
              isDelete: true,
            });
          });
        } else if ((op.titulos || []).length > 0) {
          (op.titulos || []).forEach((t) => {
            details.push({
              actionLabel: 'Excluir',
              title: t,
              subtitle: op.motivo || 'Remover missão da rotina',
              isDelete: true,
            });
          });
        }
        break;
      }

      case 'editar_missoes': {
        (op.edicoesMissoes || []).forEach((ed) => {
          const matched = state.missions.find((m) => {
            if (ed.missionId && ed.missionId === m.id) return true;
            const targetNorm = normalizeKey(ed.tituloAtual || '');
            const mNorm = normalizeKey(m.title);
            return (
              targetNorm.length > 0 &&
              (mNorm === targetNorm || mNorm.includes(targetNorm) || targetNorm.includes(mNorm))
            );
          });
          const resolvedSymbol = ed.notificationSymbol || matched?.notificationSymbol || undefined;
          const resolvedTime = ed.novoHorario || matched?.time || undefined;
          const resolvedLead =
            ed.notificationLeadMinutes ?? matched?.notificationLeadMinutes ?? state.profile.missionReminderLeadMinutes;

          const changes = [
            ed.novoTitulo ? `Título: ${ed.novoTitulo}` : null,
            ed.novaData ? `Data: ${ed.novaData}` : null,
            ed.novoHorario ? `Horário: ${ed.novoHorario}` : null,
            ed.novaDuracaoMin ? `${ed.novaDuracaoMin} min` : null,
            ed.notificationSymbol ? `Símbolo: ${ed.notificationSymbol}` : null,
            typeof ed.notificationEnabled === 'boolean'
              ? ed.notificationEnabled
                ? typeof resolvedLead === 'number'
                  ? `Notificação (${resolvedLead === 0 ? 'na hora' : `${resolvedLead} min antes`})`
                  : 'Notificação ativa'
                : 'Notificação desativada'
              : typeof ed.notificationLeadMinutes === 'number'
                ? ed.notificationLeadMinutes === 0
                  ? 'Na hora'
                  : `${ed.notificationLeadMinutes} min antes`
                : null,
            ed.notificationNote ? `Nota: ${ed.notificationNote}` : null,
          ]
            .filter(Boolean)
            .join(' · ');
          const displayTitle = ed.novoTitulo || ed.tituloAtual || matched?.title || 'Missão';
          if (!displayTitle) return;
          details.push({
            actionLabel: 'Editar',
            title: displayTitle,
            subtitle: changes || ed.motivo || op.motivo || 'Reorganizar missão na rotina',
            isDelete: false,
            ...(resolvedSymbol ? { symbol: resolvedSymbol } : {}),
            ...(resolvedTime ? { badge: resolvedTime } : {}),
          });
        });
        break;
      }

      case 'adicionar_missoes': {
        const existingKeys = new Set(
          state.missions
            .map((m) => buildScheduleDedupKey({ date: m.date, title: m.title, startTime: m.time }))
            .filter((k): k is string => Boolean(k)),
        );
        const seenBatch = new Set<string>();
        (op.missoes || []).forEach((m) => {
          const dateVal = /^\d{4}-\d{2}-\d{2}$/.test(m.data || '') ? m.data : todayStr;
          const timeVal = /^\d{2}:\d{2}$/.test(m.horario || '') ? m.horario : '19:00';
          const key = buildScheduleDedupKey({
            date: dateVal,
            title: m.titulo,
            startTime: timeVal,
          });
          if (key && seenBatch.has(key)) return;
          if (key) seenBatch.add(key);
          const alreadyExists = Boolean(key && existingKeys.has(key));
          const resolvedSymbol = m.notificationSymbol || undefined;
          const notifLabel =
            m.notificationEnabled === false
              ? null
              : typeof m.notificationLeadMinutes === 'number'
                ? `🔔 ${m.notificationLeadMinutes === 0 ? 'na hora' : `${m.notificationLeadMinutes}m antes`}`
                : null;
          details.push({
            actionLabel: alreadyExists ? 'Editar' : 'Criar',
            title: m.titulo,
            subtitle: `${m.atributo} · ${dateVal} às ${timeVal} · ${m.duracaoMin} min${notifLabel ? ` · ${notifLabel}` : ''}${alreadyExists ? ' · Já existe (atualizar)' : ''}`,
            isDelete: false,
            ...(resolvedSymbol ? { symbol: resolvedSymbol } : {}),
            ...(timeVal ? { badge: timeVal } : {}),
          });
        });
        break;
      }

      case 'concluir_missoes': {
        const label = op.concluida === false ? 'Reabrir missão' : 'Concluir missão';
        const titles = (op.titulos || []).length > 0 ? op.titulos! : (op.ids || []);
        titles.forEach((t) => {
          details.push({
            actionLabel: 'Editar',
            title: t,
            subtitle: op.motivo || label,
            isDelete: false,
          });
        });
        break;
      }

      case 'limpar_habitos': {
        details.push({
          actionLabel: 'Excluir',
          title: `Excluir todos os hábitos (${state.habits.length})`,
          subtitle: op.motivo || 'Limpar lista de hábitos diários',
          isDelete: true,
        });
        break;
      }

      case 'excluir_habitos': {
        const titles = (op.titulos || []).length > 0 ? op.titulos! : (op.ids || []);
        titles.forEach((t) => {
          details.push({
            actionLabel: 'Excluir',
            title: t,
            subtitle: op.motivo || 'Remover hábito diário',
            isDelete: true,
          });
        });
        break;
      }

      case 'adicionar_habitos': {
        (op.habitos || []).forEach((h) => {
          details.push({
            actionLabel: 'Criar',
            title: h.titulo,
            subtitle: h.atributo ? `Hábito diário · ${h.atributo}` : 'Novo hábito diário',
            isDelete: false,
          });
        });
        break;
      }

      case 'editar_habitos': {
        (op.edicoesHabitos || []).forEach((eh) => {
          details.push({
            actionLabel: 'Editar',
            title: eh.tituloAtual,
            subtitle: eh.novoTitulo ? `Novo nome: ${eh.novoTitulo}` : op.motivo || 'Editar hábito diário',
            isDelete: false,
          });
        });
        break;
      }

      case 'concluir_habitos': {
        const label = op.concluida === false ? 'Desmarcar hábito' : 'Concluir hábito hoje';
        const titles = (op.titulos || []).length > 0 ? op.titulos! : (op.ids || []);
        titles.forEach((t) => {
          details.push({
            actionLabel: 'Editar',
            title: t,
            subtitle: op.motivo || label,
            isDelete: false,
          });
        });
        break;
      }

      case 'excluir_atributos': {
        const names = (op.titulos || []).length > 0 ? op.titulos! : (op.ids || []);
        names.forEach((n) => {
          details.push({
            actionLabel: 'Excluir',
            title: `Atributo: ${n}`,
            subtitle: op.motivo || 'Remover pilar/atributo do RPG',
            isDelete: true,
          });
        });
        break;
      }

      case 'adicionar_atributos': {
        (op.atributos || []).forEach((a) => {
          details.push({
            actionLabel: 'Criar',
            title: `Atributo: ${a.nome}`,
            subtitle: 'Novo pilar de evolução no RPG',
            isDelete: false,
          });
        });
        break;
      }

      case 'editar_atributos': {
        (op.edicoesAtributos || []).forEach((ea) => {
          details.push({
            actionLabel: 'Editar',
            title: `Atributo: ${ea.nomeAtual}`,
            subtitle: ea.novoNome ? `Renomear para: ${ea.novoNome}` : op.motivo || 'Editar pilar no RPG',
            isDelete: false,
          });
        });
        break;
      }

      case 'registrar_foco': {
        (op.sessoesFoco || []).forEach((s) => {
          details.push({
            actionLabel: 'Criar',
            title: s.titulo,
            subtitle: `Sessão de foco · ${s.duracaoMin} min`,
            isDelete: false,
          });
        });
        if (Array.isArray(op.distracoes) && op.distracoes.length > 0) {
          details.push({
            actionLabel: 'Editar',
            title: 'Lista de distrações bloqueadas',
            subtitle: op.distracoes.join(', '),
            isDelete: false,
          });
        }
        break;
      }

      case 'limpar_foco': {
        details.push({
          actionLabel: 'Excluir',
          title: `Limpar histórico de foco (${state.focusSessions.length})`,
          subtitle: op.incluirDistracoes
            ? 'Remove sessões de foco e lista de distrações'
            : 'Remove sessões de foco concluídas',
          isDelete: true,
        });
        break;
      }

      case 'limpar_recompensas': {
        details.push({
          actionLabel: 'Excluir',
          title: `Limpar loja de recompensas (${state.rewards.length})`,
          subtitle: op.motivo || 'Remover todas as recompensas da loja',
          isDelete: true,
        });
        break;
      }

      case 'excluir_recompensas': {
        const titles = (op.titulos || []).length > 0 ? op.titulos! : (op.ids || []);
        titles.forEach((t) => {
          details.push({
            actionLabel: 'Excluir',
            title: t,
            subtitle: op.motivo || 'Remover recompensa da loja',
            isDelete: true,
          });
        });
        break;
      }

      case 'adicionar_recompensas': {
        (op.recompensas || []).forEach((r) => {
          details.push({
            actionLabel: 'Criar',
            title: r.titulo,
            subtitle: `${r.custo || 100} moedas · Loja de Recompensas`,
            isDelete: false,
          });
        });
        break;
      }

      case 'editar_recompensas': {
        (op.edicoesRecompensas || []).forEach((er) => {
          details.push({
            actionLabel: 'Editar',
            title: er.tituloAtual,
            subtitle: [
              er.novoTitulo ? `Novo nome: ${er.novoTitulo}` : null,
              typeof er.novoCusto === 'number' ? `${er.novoCusto} moedas` : null,
            ]
              .filter(Boolean)
              .join(' · ') || 'Editar recompensa na loja',
            isDelete: false,
          });
        });
        break;
      }

      case 'resgatar_recompensas': {
        const titles = (op.titulos || []).length > 0 ? op.titulos! : (op.ids || []);
        titles.forEach((t) => {
          details.push({
            actionLabel: 'Editar',
            title: `Resgatar: ${t}`,
            subtitle: op.motivo || 'Consumir moedas na loja de recompensas',
            isDelete: false,
          });
        });
        break;
      }

      case 'atualizar_janelas': {
        details.push({
          actionLabel: 'Editar',
          title: 'Atualizar janelas livres da semana',
          subtitle: op.motivo || `${(op.janelas || []).length} dias ajustados`,
          isDelete: false,
        });
        break;
      }

      case 'salvar_revisao': {
        if (op.revisao) {
          details.push({
            actionLabel: 'Criar',
            title: 'Salvar revisão semanal',
            subtitle: op.motivo || op.revisao.funcionou || 'Registrar balanço semanal no histórico',
            isDelete: false,
          });
        }
        break;
      }

      case 'limpar_revisoes': {
        details.push({
          actionLabel: 'Excluir',
          title: `Limpar revisões de domingo (${state.sundayReviews.length})`,
          subtitle: op.motivo || 'Remover histórico de revisões semanais',
          isDelete: true,
        });
        break;
      }

      case 'atualizar_perfil': {
        if (op.perfil) {
          details.push({
            actionLabel: 'Editar',
            title: 'Atualizar metas e preferências do perfil',
            subtitle: op.perfil.metaPrincipal || op.motivo || 'Ajustar objetivo principal ou lembretes',
            isDelete: false,
          });
        }
        break;
      }
    }
  });

  if (details.length === 0) return null;

  const hasDelete = details.some((d) => d.isDelete);
  const onlyDelete = details.every((d) => d.isDelete);
  const onlyEdit = details.every((d) => d.actionLabel === 'Editar');
  const onlyCreate = details.every((d) => d.actionLabel === 'Criar');

  let headline = 'Orion quer reorganizar sua rotina no META';
  if (onlyDelete) {
    headline =
      details.length === 1
        ? 'Orion quer excluir dados da sua rotina'
        : 'Orion quer excluir itens da sua rotina';
  } else if (onlyEdit) {
    headline =
      details.length === 1
        ? 'Orion quer editar um bloco da sua rotina'
        : `Orion quer editar ${details.length} blocos da sua rotina`;
  } else if (onlyCreate) {
    headline =
      details.length === 1
        ? 'Orion quer adicionar um item no META'
        : `Orion quer adicionar ${details.length} itens no META`;
  }

  const hasMissionOp = operations.some((o) => o.tipo.includes('missoes'));
  const hasHabitOp = operations.some((o) => o.tipo.includes('habitos'));
  const targetPill =
    details.length === 1
      ? `meta.app/${normalizeKey(details[0].title).replace(/[^a-z0-9]+/g, '-').slice(0, 26)}`
      : hasMissionOp && hasHabitOp && operations.length === 2
        ? 'meta.app/missoes-e-habitos'
        : `meta.app · ${details.length} alterações`;

  return {
    scope: 'app',
    headline,
    targetPill,
    isDestructive: hasDelete,
    canAlwaysAllow: !hasDelete,
    operationCount: details.length,
    details,
  };
}

/**
 * Produces human-readable bullet points summarizing the app state Orion just read,
 * shown when expanding "Leu o estado atual do app META" in the Claude-style Resumo sheet.
 */
export function buildAppReadSummary(state: AppState, todayStr: string): string[] {
  const todayMissions = state.missions.filter((m) => m.date === todayStr);
  const overdueCount = state.missions.filter((m) => isMissionOverdue(m, todayStr)).length;
  const habitsDoneToday = state.habits.filter((h) => h.completedDates.includes(todayStr)).length;
  const activeWindows = state.freeWindows.filter((w) => w.enabled).length;

  return [
    `Missões: ${state.missions.length} no total (${todayMissions.length} hoje, ${overdueCount} atrasadas)`,
    `Hábitos: ${state.habits.length} ativos (${habitsDoneToday} concluídos hoje)`,
    `Atributos: ${state.attributes.map((a) => a.name).join(', ') || 'Nenhum'}`,
    `Foco e Loja: ${state.focusSessions.length} sessões de foco · ${state.rewards.length} recompensas · ${state.coins} moedas`,
    `Janelas livres: ${activeWindows} dias configurados`,
  ];
}

/**
 * Generates contextual live Claude-style activity steps while Orion is working on a request.
 */
export function buildLiveThinkingSteps(
  prompt: string,
  mode: ChatMode,
  googleConnected: boolean,
): OrionTraceStep[] {
  const lower = normalizeKey(prompt);
  const mentionsCalendar = /google calendar|calendario|agenda|evento|reuniao|compromisso/.test(lower);
  const mentionsDelete = /exclu|apag|limp|remov|zerar|reset/.test(lower);
  const mentionsReadOrFix =
    /ler|ver meu app|olh|reorganiza|imprevisto|problema|atras|mudou|desandou|como ta/.test(lower);

  const steps: OrionTraceStep[] = [
    {
      id: 'live-thought-1',
      kind: 'thought',
      title: mentionsReadOrFix
        ? 'Lendo seu app META por completo para entender sua rotina atual e propor ajustes seguros.'
        : mentionsDelete
          ? 'Lendo objetivos, missões e hábitos atuais do META para preparar o pedido de permissão.'
          : mentionsCalendar
            ? 'Verificando ferramentas da agenda e disponibilidade do Google Calendar.'
            : mode === 'grill_me' || /rotina perfeita|entrevista/.test(lower)
              ? 'Mapeando seus horários livres, memória e rotina atual.'
              : 'Lendo contexto da sua rotina, metas e memórias salvas.',
      status: 'done',
    },
    {
      id: 'live-tool-1',
      kind: 'tool',
      title: mentionsReadOrFix
        ? 'Lendo missões, hábitos, foco, atributos e janelas do META'
        : mentionsDelete
          ? 'Inspecionou itens ativos no app META'
          : 'Consultou o estado atual do app META',
      status: 'done',
    },
  ];

  if (mentionsCalendar) {
    steps.push({
      id: 'live-cal-1',
      kind: 'calendar',
      title: googleConnected
        ? 'Consultando eventos do Google Calendar'
        : 'Verificando acesso ao Google Calendar',
      status: googleConnected ? 'running' : 'needs_auth',
    });
  }

  steps.push({
    id: 'live-thinking',
    kind: 'thinking',
    title: 'Pensando',
    status: 'running',
  });

  return steps;
}

const VALID_APP_MUTATION_TYPES = new Set<string>([
  'limpar_missoes',
  'deduplicar_missoes',
  'excluir_missoes',
  'adicionar_missoes',
  'editar_missoes',
  'concluir_missoes',
  'limpar_habitos',
  'excluir_habitos',
  'adicionar_habitos',
  'editar_habitos',
  'concluir_habitos',
  'excluir_atributos',
  'adicionar_atributos',
  'editar_atributos',
  'limpar_foco',
  'registrar_foco',
  'limpar_recompensas',
  'excluir_recompensas',
  'adicionar_recompensas',
  'editar_recompensas',
  'resgatar_recompensas',
  'atualizar_janelas',
  'salvar_revisao',
  'limpar_revisoes',
  'atualizar_perfil',
  'limpar_tudo_rotina',
]);

function inferAttributeNameFromText(text: string, attributes: Attribute[]): string {
  const norm = normalizeKey(text);
  const exact = attributes.find((a) => norm.includes(normalizeKey(a.name)));
  if (exact) return exact.name;
  if (/saude|pausa|desconex|treino|academia|sono|dormir|caminh|medit|agua|calistenia|hidrat|skincare|pele|espinha|alongamento|encerramento/.test(norm)) {
    return attributes.find((a) => /saud/.test(normalizeKey(a.name)))?.name || attributes[0]?.name || 'Saúde';
  }
  if (/github|codigo|deep work|arquitetura|projeto|projetos|repo|repositorio|mvp|commit|deploy|saas|backend|frontend|api|cli|mcp|app|sistema|dev|prompt|testes/.test(norm)) {
    return attributes.find((a) => /projet/.test(normalizeKey(a.name)))?.name || attributes[0]?.name || 'Projetos';
  }
  if (/negoci|client|venda|receita|financ|proposta|freelance|monetiz|prospeccao/.test(norm)) {
    return attributes.find((a) => /negoc/.test(normalizeKey(a.name)))?.name || attributes[0]?.name || 'Negócio';
  }
  if (/estud|curso|livro|leitura|engenharia|idioma|ingles|aula|revisao|teoric/.test(norm)) {
    return attributes.find((a) => /estud/.test(normalizeKey(a.name)))?.name || attributes[0]?.name || 'Estudo';
  }
  return attributes[0]?.name || 'Geral';
}

function normalizeSuggestedMissionList(
  rawList: unknown,
  attributes: Attribute[],
  todayStr: string,
): (SuggestedMission & {
  notas?: string;
  lembrete?: boolean;
  notificationEnabled?: boolean;
  notificationSymbol?: string;
  notificationLeadMinutes?: 0 | 5 | 10 | 15 | 30;
  notificationNote?: string;
})[] {
  if (!Array.isArray(rawList)) return [];
  const items: (SuggestedMission & {
    notas?: string;
    lembrete?: boolean;
    notificationEnabled?: boolean;
    notificationSymbol?: string;
    notificationLeadMinutes?: 0 | 5 | 10 | 15 | 30;
    notificationNote?: string;
  })[] = [];
  rawList.forEach((raw) => {
    if (!raw || typeof raw !== 'object') return;
    const rec = raw as Record<string, unknown>;
    const rawTitulo = String(rec.titulo ?? rec.title ?? rec.nome ?? '').trim();
    const titulo = cleanMissionTitle(rawTitulo);
    if (!titulo || METADATA_ONLY_TITLE_RE.test(normalizeKey(titulo))) return;
    const duracaoRaw = Number(rec.duracaoMin ?? rec.durationMin ?? rec.duracao ?? 30);
    const duracaoMin = Number.isFinite(duracaoRaw) ? Math.max(15, Math.min(240, Math.round(duracaoRaw))) : 30;
    const difficulty = duracaoMin <= 20 ? 'P' : duracaoMin <= 40 ? 'M' : 'G';
    const cfg = DIFFICULTY_DEFAULTS[difficulty];
    const xpRaw = Number(rec.xp);
    const moedasRaw = Number(rec.moedas ?? rec.coins);
    const dataRaw = String(rec.data ?? rec.date ?? '').trim();
    const horarioRaw = String(rec.horario ?? rec.time ?? '').trim();
    const attrRaw = String(rec.atributo ?? rec.attribute ?? '').trim();
    const notasRaw = typeof rec.notas === 'string' ? rec.notas.trim() : '';
    const notifSymRaw = typeof rec.notificationSymbol === 'string' ? rec.notificationSymbol.trim() : '';
    const notifNoteRaw = typeof rec.notificationNote === 'string' ? rec.notificationNote.trim() : '';
    const notifLeadRaw = Number(rec.notificationLeadMinutes);

    items.push({
      titulo: titulo.slice(0, 140),
      atributo: attrRaw || inferAttributeNameFromText(titulo, attributes),
      data: /^\d{4}-\d{2}-\d{2}$/.test(dataRaw) ? dataRaw : todayStr,
      horario: /^\d{2}:\d{2}$/.test(horarioRaw) ? horarioRaw : '19:00',
      duracaoMin,
      xp: Number.isFinite(xpRaw) && xpRaw > 0 ? Math.round(xpRaw) : cfg.xp,
      moedas: Number.isFinite(moedasRaw) && moedasRaw > 0 ? Math.round(moedasRaw) : cfg.coins,
      prioridade: Boolean(rec.prioridade ?? rec.priority),
      ...(notasRaw ? { notas: notasRaw.slice(0, 400) } : {}),
      ...(typeof rec.lembrete === 'boolean' ? { lembrete: rec.lembrete } : {}),
      ...(typeof rec.notificationEnabled === 'boolean'
        ? { notificationEnabled: rec.notificationEnabled }
        : {}),
      ...(notifSymRaw ? { notificationSymbol: notifSymRaw.slice(0, 8) } : {}),
      ...(Number.isFinite(notifLeadRaw) && [0, 5, 10, 15, 30].includes(notifLeadRaw)
        ? { notificationLeadMinutes: notifLeadRaw as 0 | 5 | 10 | 15 | 30 }
        : {}),
      ...(notifNoteRaw ? { notificationNote: notifNoteRaw.slice(0, 80) } : {}),
    });
  });
  return items;
}

function normalizeMissionEditList(rawList: unknown): MissionEditItem[] {
  if (!Array.isArray(rawList)) return [];
  const items: MissionEditItem[] = [];
  rawList.forEach((raw) => {
    if (!raw || typeof raw !== 'object') return;
    const rec = raw as Record<string, unknown>;
    const missionId =
      typeof rec.missionId === 'string' && rec.missionId.trim()
        ? rec.missionId.trim()
        : typeof rec.id === 'string' && rec.id.trim()
          ? rec.id.trim()
          : undefined;
    const rawTituloAtual = String(
      rec.tituloAtual ?? rec.titulo ?? rec.title ?? rec.nome ?? '',
    ).trim();
    const tituloAtual = stripMarkdownAndLeadingEmojis(rawTituloAtual) || rawTituloAtual;
    if (!missionId && !tituloAtual) return;

    const rawNovoTitulo =
      typeof rec.novoTitulo === 'string' && rec.novoTitulo.trim()
        ? stripMarkdownAndLeadingEmojis(rec.novoTitulo.trim()) || rec.novoTitulo.trim()
        : undefined;
    const novaData =
      typeof (rec.novaData ?? rec.data) === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(String(rec.novaData ?? rec.data).trim())
        ? String(rec.novaData ?? rec.data).trim()
        : undefined;
    const novoHorario =
      typeof (rec.novoHorario ?? rec.horario ?? rec.startTime) === 'string' &&
      /^\d{2}:\d{2}$/.test(String(rec.novoHorario ?? rec.horario ?? rec.startTime).trim())
        ? String(rec.novoHorario ?? rec.horario ?? rec.startTime).trim()
        : undefined;
    const durRaw = Number(rec.novaDuracaoMin ?? rec.duracaoMin ?? rec.durationMinutes);
    const novaDuracaoMin =
      Number.isFinite(durRaw) && durRaw >= 10
        ? Math.max(15, Math.min(240, Math.round(durRaw)))
        : undefined;
    const notifSymRaw =
      typeof rec.notificationSymbol === 'string' && rec.notificationSymbol.trim()
        ? rec.notificationSymbol.trim().slice(0, 8)
        : undefined;
    const notifLeadRaw = Number(rec.notificationLeadMinutes);
    const notificationLeadMinutes =
      Number.isFinite(notifLeadRaw) && [0, 5, 10, 15, 30].includes(notifLeadRaw)
        ? (notifLeadRaw as 0 | 5 | 10 | 15 | 30)
        : undefined;
    const notifNoteRaw =
      typeof rec.notificationNote === 'string' && rec.notificationNote.trim()
        ? rec.notificationNote.trim().slice(0, 80)
        : undefined;

    items.push({
      ...(missionId ? { missionId } : {}),
      tituloAtual: tituloAtual || 'Missão',
      ...(rawNovoTitulo ? { novoTitulo: rawNovoTitulo.slice(0, 140) } : {}),
      ...(novaData ? { novaData } : {}),
      ...(novoHorario ? { novoHorario } : {}),
      ...(novaDuracaoMin !== undefined ? { novaDuracaoMin } : {}),
      ...(typeof rec.prioridade === 'boolean' ? { prioridade: rec.prioridade } : {}),
      ...(typeof rec.atributo === 'string' && rec.atributo.trim()
        ? { atributo: rec.atributo.trim() }
        : {}),
      ...(typeof rec.notas === 'string' ? { notas: rec.notas.trim().slice(0, 400) } : {}),
      ...(typeof rec.lembrete === 'boolean' ? { lembrete: rec.lembrete } : {}),
      ...(typeof rec.notificationEnabled === 'boolean'
        ? { notificationEnabled: rec.notificationEnabled }
        : {}),
      ...(notifSymRaw ? { notificationSymbol: notifSymRaw } : {}),
      ...(notificationLeadMinutes !== undefined ? { notificationLeadMinutes } : {}),
      ...(notifNoteRaw ? { notificationNote: notifNoteRaw } : {}),
      ...(typeof rec.motivo === 'string' && rec.motivo.trim() ? { motivo: rec.motivo.trim() } : {}),
    });
  });
  return items;
}

function normalizeRawAppOperation(
  raw: AppMutationOperation,
  attributes: Attribute[] = [],
  todayStr: string = new Date().toISOString().slice(0, 10),
): AppMutationOperation[] {
  if (!raw || typeof raw.tipo !== 'string') return [];
  const t = normalizeKey(raw.tipo).replace(/[\s-]+/g, '_');

  if (VALID_APP_MUTATION_TYPES.has(t)) {
    if (t === 'adicionar_missoes') {
      const normalizedMissions = normalizeSuggestedMissionList(raw.missoes, attributes, todayStr);
      if (normalizedMissions.length === 0) return [];
      return [{ ...raw, tipo: 'adicionar_missoes', missoes: normalizedMissions }];
    }
    if (t === 'editar_missoes') {
      const normalizedEdits = normalizeMissionEditList(
        Array.isArray(raw.edicoesMissoes) && raw.edicoesMissoes.length > 0
          ? raw.edicoesMissoes
          : raw.missoes,
      );
      if (normalizedEdits.length === 0) return [];
      return [{ ...raw, tipo: 'editar_missoes', edicoesMissoes: normalizedEdits }];
    }
    if (t === 'excluir_missoes' || t === 'concluir_missoes') {
      const ids = Array.isArray(raw.ids) ? raw.ids.filter((id) => typeof id === 'string' && id.trim()) : [];
      const titulos = Array.isArray(raw.titulos)
        ? raw.titulos.filter((ti) => typeof ti === 'string' && ti.trim())
        : [];
      if (ids.length === 0 && titulos.length === 0) return [];
      return [{ ...raw, tipo: t as AppMutationOperation['tipo'], ids, titulos }];
    }
    if (t === 'adicionar_habitos') {
      const habits = Array.isArray(raw.habitos)
        ? raw.habitos.filter((h) => h && typeof h.titulo === 'string' && h.titulo.trim().length > 0)
        : [];
      if (habits.length === 0) return [];
      return [{ ...raw, tipo: 'adicionar_habitos', habitos: habits }];
    }
    if (t === 'editar_habitos') {
      const edits = Array.isArray(raw.edicoesHabitos)
        ? raw.edicoesHabitos.filter(
            (eh) => eh && ((eh.habitId && eh.habitId.trim()) || (eh.tituloAtual && eh.tituloAtual.trim())),
          )
        : [];
      if (edits.length === 0) return [];
      return [{ ...raw, tipo: 'editar_habitos', edicoesHabitos: edits }];
    }
    if (t === 'excluir_habitos' || t === 'concluir_habitos') {
      const ids = Array.isArray(raw.ids) ? raw.ids.filter((id) => typeof id === 'string' && id.trim()) : [];
      const titulos = Array.isArray(raw.titulos)
        ? raw.titulos.filter((ti) => typeof ti === 'string' && ti.trim())
        : [];
      if (ids.length === 0 && titulos.length === 0) return [];
      return [{ ...raw, tipo: t as AppMutationOperation['tipo'], ids, titulos }];
    }
    if (t === 'limpar_missoes') {
      const escopo =
        raw.escopo === 'todas' ||
        raw.escopo === 'pendentes' ||
        raw.escopo === 'concluidas' ||
        raw.escopo === 'atrasadas' ||
        raw.escopo === 'hoje' ||
        raw.escopo === 'data'
          ? raw.escopo
          : 'todas';
      const data =
        typeof raw.data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.data)
          ? raw.data
          : undefined;
      return [{ ...raw, tipo: 'limpar_missoes', escopo, ...(data ? { data } : {}) }];
    }
    if (t === 'deduplicar_missoes') {
      const data =
        typeof raw.data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.data)
          ? raw.data
          : undefined;
      return [
        {
          ...raw,
          tipo: 'deduplicar_missoes',
          escopo: raw.escopo === 'todas' ? 'todas' : data ? 'data' : 'hoje',
          ...(data ? { data } : {}),
        },
      ];
    }
    return [{ ...raw, tipo: t as AppMutationOperation['tipo'] }];
  }
  if (
    t.includes('limpar_tudo') ||
    t.includes('reset') ||
    t.includes('zerar_rotina') ||
    t.includes('excluir_tudo')
  ) {
    return [{ tipo: 'limpar_tudo_rotina', motivo: raw.motivo || 'Limpeza completa da rotina' }];
  }
  if (
    (t.includes('deduplic') || t.includes('duplicad') || t.includes('repetid')) &&
    (t.includes('miss') || t.includes('dia') || t.includes('hoje') || t.includes('rotina') || t.includes('taref'))
  ) {
    const data =
      typeof raw.data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.data) ? raw.data : undefined;
    return [
      {
        tipo: 'deduplicar_missoes',
        escopo: raw.escopo || (data ? 'data' : 'hoje'),
        ...(data ? { data } : {}),
        motivo: raw.motivo,
      },
    ];
  }
  if (
    (t.includes('substitu') || t.includes('recri') || t.includes('refaz')) &&
    (t.includes('miss') || t.includes('grade') || t.includes('rotina'))
  ) {
    const normalizedMissions = normalizeSuggestedMissionList(
      (raw as unknown as Record<string, unknown>).missoes ??
        (raw as unknown as Record<string, unknown>).missoesParaAdicionar ??
        (raw as unknown as Record<string, unknown>).items,
      attributes,
      todayStr,
    );
    if (normalizedMissions.length > 0) {
      const targetDate =
        typeof raw.data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.data)
          ? raw.data
          : normalizedMissions[0].data || todayStr;
      return [
        {
          tipo: 'limpar_missoes',
          escopo: targetDate === todayStr ? 'hoje' : 'data',
          data: targetDate,
          motivo: raw.motivo || 'Substituir grade anterior do dia',
        },
        { tipo: 'adicionar_missoes', motivo: raw.motivo, missoes: normalizedMissions },
      ];
    }
  }
  if (t.includes('missoes') && t.includes('habitos') && (t.includes('limp') || t.includes('exclu'))) {
    return [
      { tipo: 'limpar_missoes', escopo: 'todas', motivo: raw.motivo || 'Excluir todas as missões' },
      { tipo: 'limpar_habitos', motivo: raw.motivo || 'Excluir todos os hábitos' },
    ];
  }
  if (
    (t.includes('adicion') || t.includes('criar') || t.includes('propo') || t.includes('inclu') || t.includes('salv')) &&
    (t.includes('miss') || t.includes('objetiv') || t.includes('taref') || t.includes('bloc'))
  ) {
    const normalizedMissions = normalizeSuggestedMissionList(
      (raw as unknown as Record<string, unknown>).missoes ??
        (raw as unknown as Record<string, unknown>).missoesParaAdicionar ??
        (raw as unknown as Record<string, unknown>).items,
      attributes,
      todayStr,
    );
    if (normalizedMissions.length > 0) {
      return [{ ...raw, tipo: 'adicionar_missoes', missoes: normalizedMissions }];
    }
  }
  if (
    (t.includes('adicion') || t.includes('criar')) &&
    t.includes('habit') &&
    Array.isArray(raw.habitos) &&
    raw.habitos.length > 0
  ) {
    return [{ ...raw, tipo: 'adicionar_habitos' }];
  }
  if ((t.includes('conclu') || t.includes('complet')) && (t.includes('miss') || t.includes('taref'))) {
    if ((raw.ids && raw.ids.length > 0) || (raw.titulos && raw.titulos.length > 0)) {
      return [{ ...raw, tipo: 'concluir_missoes' }];
    }
    return [];
  }
  if ((t.includes('conclu') || t.includes('complet') || t.includes('marc')) && t.includes('habit')) {
    if ((raw.ids && raw.ids.length > 0) || (raw.titulos && raw.titulos.length > 0)) {
      return [{ ...raw, tipo: 'concluir_habitos' }];
    }
    return [];
  }
  if ((t.includes('edit') || t.includes('atualiz') || t.includes('renome')) && t.includes('habit')) {
    if (Array.isArray(raw.edicoesHabitos) && raw.edicoesHabitos.length > 0) {
      return [{ ...raw, tipo: 'editar_habitos' }];
    }
    return [];
  }
  if ((t.includes('limp') || t.includes('zerar') || t.includes('tod')) && (t.includes('miss') || t.includes('objetiv') || t.includes('taref'))) {
    return [{ ...raw, tipo: 'limpar_missoes', escopo: raw.escopo || 'todas' }];
  }
  if ((t.includes('exclu') || t.includes('apag') || t.includes('remov')) && (t.includes('miss') || t.includes('objetiv') || t.includes('taref'))) {
    if ((raw.ids && raw.ids.length > 0) || (raw.titulos && raw.titulos.length > 0)) {
      return [{ ...raw, tipo: 'excluir_missoes' }];
    }
    return [{ tipo: 'limpar_missoes', escopo: 'todas', motivo: raw.motivo }];
  }
  if ((t.includes('edit') || t.includes('reagend') || t.includes('atualiz') || t.includes('mover') || t.includes('simbol') || t.includes('notific')) && (t.includes('miss') || t.includes('taref'))) {
    const normalizedEdits = normalizeMissionEditList(
      Array.isArray(raw.edicoesMissoes) && raw.edicoesMissoes.length > 0
        ? raw.edicoesMissoes
        : raw.missoes,
    );
    if (normalizedEdits.length > 0) {
      return [{ ...raw, tipo: 'editar_missoes', edicoesMissoes: normalizedEdits }];
    }
    return [];
  }
  if ((t.includes('limp') || t.includes('zerar') || t.includes('tod')) && t.includes('habit')) {
    return [{ ...raw, tipo: 'limpar_habitos' }];
  }
  if ((t.includes('exclu') || t.includes('apag') || t.includes('remov')) && t.includes('habit')) {
    if ((raw.ids && raw.ids.length > 0) || (raw.titulos && raw.titulos.length > 0)) {
      return [{ ...raw, tipo: 'excluir_habitos' }];
    }
    return [{ tipo: 'limpar_habitos', motivo: raw.motivo }];
  }
  if ((t.includes('edit') || t.includes('renome')) && t.includes('atribut')) {
    return [{ ...raw, tipo: 'editar_atributos' }];
  }
  if ((t.includes('registr') || t.includes('adicion') || t.includes('salv')) && t.includes('foco')) {
    return [{ ...raw, tipo: 'registrar_foco' }];
  }
  if (t.includes('foco') && (t.includes('limp') || t.includes('exclu') || t.includes('apag'))) {
    return [{ ...raw, tipo: 'limpar_foco', incluirDistracoes: raw.incluirDistracoes ?? true }];
  }
  if ((t.includes('edit') || t.includes('atualiz')) && (t.includes('recompens') || t.includes('loja'))) {
    return [{ ...raw, tipo: 'editar_recompensas' }];
  }
  if ((t.includes('resgat') || t.includes('compr')) && (t.includes('recompens') || t.includes('loja'))) {
    return [{ ...raw, tipo: 'resgatar_recompensas' }];
  }
  if ((t.includes('recompens') || t.includes('loja')) && (t.includes('limp') || t.includes('exclu'))) {
    return [{ ...raw, tipo: 'limpar_recompensas' }];
  }
  if ((t.includes('salv') || t.includes('cri')) && t.includes('revis')) {
    return [{ ...raw, tipo: 'salvar_revisao' }];
  }
  if ((t.includes('atualiz') || t.includes('edit')) && (t.includes('perfil') || t.includes('meta_principal'))) {
    return [{ ...raw, tipo: 'atualizar_perfil' }];
  }
  return [];
}

/**
 * Extracts explicitly timed schedule blocks (`HH:MM` + title) from a prior assistant message
 * ONLY when the user issues an explicit anaphoric creation command ("Crie pra mim isso por favor").
 * Strictly rejects descriptive headers ending with `:`, metadata lines, or non-timed prose.
 */
function extractExplicitTimedBlocksFromPriorTurn(
  assistantText: string,
  attributes: Attribute[],
  todayStr: string,
  targetDateOverride?: string,
): SuggestedMission[] {
  if (!assistantText || typeof assistantText !== 'string') return [];
  const targetDate = targetDateOverride || resolveDateMention(assistantText, todayStr) || todayStr;
  const lines = assistantText.split(/\r?\n/);
  const extracted: SuggestedMission[] = [];
  const seenKeys = new Set<string>();

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.endsWith(':')) continue;
    const bulletStripped = line.replace(/^(?:[-*•]|\d+[.)])\s*/, '').trim();
    if (!bulletStripped || bulletStripped.endsWith(':')) continue;

    // Pattern A: "14:00 - Título (45 min)" or "**14:00 – 15:00** · **Título**"
    const timeFirstMatch = bulletStripped.match(
      /^(?:\*{1,2}|`|\[)?([01]?\d|2[0-3]):([0-5]\d)(?:\s*(?:[-–—aàs]+)\s*(?:[01]?\d|2[0-3]):[0-5]\d)?(?:\*{1,2}|`|\])?\s*(?:[-–—:·|]\s*|\s+)(.+)$/i,
    );
    // Pattern B: "**Título** — 14:00 (45 min)" or "**Título** (14:00 - 60 min)"
    const titleFirstMatch = !timeFirstMatch
      ? bulletStripped.match(
          /^(.+?)\s*(?:[-–—·|([]+\s*(?:às\s+|as\s+)?|\s+às\s+|\s+as\s+)(?:\*{1,2})?([01]?\d|2[0-3]):([0-5]\d)(?:\*{1,2})?(.*)$/i,
        )
      : null;

    let hhmm = '';
    let rawTitlePart = '';
    let tailPart = '';

    if (timeFirstMatch) {
      hhmm = `${timeFirstMatch[1].padStart(2, '0')}:${timeFirstMatch[2]}`;
      rawTitlePart = timeFirstMatch[3];
      tailPart = timeFirstMatch[3];
    } else if (titleFirstMatch) {
      hhmm = `${titleFirstMatch[2].padStart(2, '0')}:${titleFirstMatch[3]}`;
      rawTitlePart = titleFirstMatch[1];
      tailPart = `${titleFirstMatch[1]} ${titleFirstMatch[4] || ''}`;
    } else {
      continue;
    }

    const durMatch = tailPart.match(/\b(\d{2,3})\s*(?:min(?:utos?)?|m)\b/i);
    const duracaoMin = durMatch
      ? Math.max(15, Math.min(240, Number(durMatch[1])))
      : 45;

    const cleanedTitle = cleanMissionTitle(rawTitlePart)
      .replace(/\(\s*(?:[01]?\d|2[0-3]):[0-5]\d[^)]*\)/gi, '')
      .trim();

    if (
      !cleanedTitle ||
      cleanedTitle.length < 3 ||
      cleanedTitle.length > 110 ||
      cleanedTitle.endsWith(':') ||
      METADATA_ONLY_TITLE_RE.test(normalizeKey(cleanedTitle)) ||
      /^(?:horario|data|duracao|atributo|cor|simbolo|lembrete|notificacao|manter\s+apenas)\b/i.test(
        normalizeKey(cleanedTitle),
      )
    ) {
      continue;
    }

    const dedupKey = buildScheduleDedupKey({
      date: targetDate,
      title: cleanedTitle,
      startTime: hhmm,
    });
    if (!dedupKey || seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    const diff = duracaoMin <= 20 ? 'P' : duracaoMin <= 40 ? 'M' : 'G';
    const cfg = DIFFICULTY_DEFAULTS[diff];
    extracted.push({
      titulo: cleanedTitle,
      atributo: inferAttributeNameFromText(cleanedTitle, attributes),
      data: targetDate,
      horario: hhmm,
      duracaoMin,
      xp: cfg.xp,
      moedas: cfg.coins,
      prioridade: false,
    });
  }

  return extracted.slice(0, 10);
}

export function extractChosenOptionTitleFromReply(
  replyText: string,
  userConfirmPrompt: string,
): string | undefined {
  const choiceMatch = String(userConfirmPrompt || '').match(
    /\b(?:op[cç][aã]o|ideia|caminho|projeto)\s*(?:#|n[º°]?\.?\s*)?([1-9])\b|\b(?:vou\s+na|fico\s+com\s+a|curti\s+a|escolho\s+a|gostei\s+da|prefiro\s+a)\s*([1-9])\b/i,
  );
  const chosenNum = choiceMatch?.[1] || choiceMatch?.[2];
  if (!chosenNum) return undefined;

  const lines = String(replyText || '').split(/\r?\n/);
  const lineRe = new RegExp(
    `^\\s*(?:[-*•]\\s*|#{1,4}\\s*)?(?:\\*{1,2})?(?:op[cç][aã]o\\s+)?${chosenNum}[.):\\-]\\s*(.+)$`,
    'i',
  );
  for (const rawLine of lines) {
    const match = rawLine.match(lineRe);
    if (!match) continue;
    let candidate = match[1]
      .replace(/\*{1,2}/g, '')
      .replace(/`+/g, '')
      .trim();
    candidate = candidate
      .replace(
        /^(?:novo\s+repo(?:sit[oó]rio)?|evolu[cç][aã]o|projeto\s+novo|ideia)\s*[:—–-]\s*/i,
        '',
      )
      .trim();
    const beforeColon = candidate.split(/\s*:\s+/)[0]?.trim() || candidate;
    const beforeDash = beforeColon.split(/\s+[—–]\s+/)[0]?.trim() || beforeColon;
    const withoutSubtitle = beforeDash.replace(/\s*\([^)]{3,60}\)\s*$/, '').trim();
    const cleaned = withoutSubtitle.replace(/[.,;:\-—–]+$/, '').trim();
    if (cleaned.length >= 3) {
      return cleaned.length > 72 ? cleaned.slice(0, 72).trim() : cleaned;
    }
  }
  return undefined;
}

const GENERIC_PROJECT_PLACEHOLDER_RE =
  /\b(?:d[oa]s?\s+|em\s+|sobre\s+|para\s+)?(?:novo\s+projeto|projeto\s+escolhido|projeto\s+recomendado|meu\s+projeto|projeto\s+principal|op[cç][aã]o\s+\d)\b/i;

const NON_PROJECT_BREAK_TITLE_RE =
  /\b(hidrat\w*|agua|pausa|descanso|alongamento|respirac\w*|sono|dormir|cafe|almoco|jantar|lanche)\b/i;

const GENERIC_TITLE_STOPWORDS = new Set([
  'cli',
  'app',
  'api',
  'sdk',
  'web',
  'bot',
  'dev',
  'tool',
  'tools',
  'pro',
  'hub',
  'kit',
  'com',
  'para',
  'dos',
  'das',
  'the',
  'and',
  'for',
  'with',
  'dashboard',
  'search',
  'engine',
  'system',
  'server',
  'client',
  'manager',
  'tracker',
  'builder',
  'inspector',
]);

function titleAlreadyContainsProject(normTitle: string, normChosen: string): boolean {
  if (!normTitle || !normChosen) return false;
  if (normTitle.includes(normChosen)) return true;

  const chosenWords = normChosen.split(/\s+/).filter(Boolean);
  // Check primary prefix (first 2 words or first distinctive token >= 5 chars)
  if (chosenWords.length >= 2) {
    const prefix2 = `${chosenWords[0]} ${chosenWords[1]}`;
    if (prefix2.length >= 6 && normTitle.includes(prefix2)) return true;
  }

  const significantTokens = chosenWords.filter(
    (w) => w.length >= 4 && !GENERIC_TITLE_STOPWORDS.has(w),
  );
  if (significantTokens.length >= 1 && significantTokens[0].length >= 6) {
    if (normTitle.includes(significantTokens[0])) return true;
  }
  if (significantTokens.length === 1 && significantTokens[0].length >= 5) {
    return normTitle.includes(significantTokens[0]);
  }
  if (significantTokens.length >= 2) {
    const matched = significantTokens.filter((tok) => normTitle.includes(tok));
    if (matched.length >= Math.min(2, significantTokens.length)) return true;
  }
  return false;
}

export function injectChosenOptionTitleIntoTitle(
  title: string,
  chosenTitle?: string,
  isFocus = true,
): string {
  const cleanChosen = String(chosenTitle || '')
    .replace(/\s*\([^)]{3,60}\)\s*$/, '')
    .trim();
  const cleanInputTitle = String(title || '')
    .replace(/\s*\([^)]{3,60}\)\s*$/, '')
    .trim();
  if (!cleanChosen || !isFocus) return cleanInputTitle || title;

  const normTitle = normalizeKey(cleanInputTitle);
  const normChosen = normalizeKey(cleanChosen);
  if (NON_PROJECT_BREAK_TITLE_RE.test(normTitle)) return cleanInputTitle || title;
  if (titleAlreadyContainsProject(normTitle, normChosen)) return cleanInputTitle;

  if (GENERIC_PROJECT_PLACEHOLDER_RE.test(cleanInputTitle)) {
    return cleanInputTitle
      .replace(GENERIC_PROJECT_PLACEHOLDER_RE, `— ${cleanChosen}`)
      .replace(/\s*—\s*—\s*/g, ' — ')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  if (
    /\b(foco|mvp|core|arquitetura|implementac\w*|testes|codigo|dev|coding|prototip\w*|setup|estrutura)\b/i.test(
      normTitle,
    )
  ) {
    return `${cleanInputTitle} — ${cleanChosen}`;
  }

  return cleanInputTitle;
}

export function injectChosenOptionTitleIntoBlocks(
  blocks: readonly ProposedBlock[],
  chosenTitle?: string,
): ProposedBlock[] {
  const cleanChosen = String(chosenTitle || '').trim();
  if (!cleanChosen) return [...blocks];
  return blocks.map((block) => ({
    ...block,
    title: injectChosenOptionTitleIntoTitle(block.title, cleanChosen, block.isFocus),
  }));
}

const SHORT_BREAK_OR_CARE_BLOCK_RE =
  /\b(pausa|hidrat\w*|agua|skincare|pele|espinh\w*|descanso|alongamento|respirac\w*|encerramento|fechamento|cuidados?\s+pessoais?|dormir)\b/i;

export function pruneProposedBlocksForCleanHome(
  blocks: readonly ProposedBlock[],
  userPrompt = '',
): ProposedBlock[] {
  if (!Array.isArray(blocks) || blocks.length === 0) return [];
  const normPrompt = normalizeKey(userPrompt);
  const explicitBlockCount = extractRequestedBlockCount(userPrompt);
  const maxFocusBlocks = Math.max(1, Math.min(8, explicitBlockCount ?? 3));
  const wantsHydrationOrCare =
    /\b(hidrat\w*|agua|pele|espinh\w*|skincare|cuidados?\s+(?:com\s+a\s+)?pele)\b/i.test(
      normPrompt,
    );

  const focusBlocks: ProposedBlock[] = [];
  const careBlocks: ProposedBlock[] = [];

  for (const block of blocks) {
    const normTitle = normalizeKey(block.title);
    const isBreakOrCare =
      block.isFocus === false ||
      SHORT_BREAK_OR_CARE_BLOCK_RE.test(normTitle) ||
      (block.durationMinutes <= 15 &&
        !/\b(foco|mvp|core|arquitetura|codigo|testes|github|projeto|estudo)\b/i.test(normTitle));

    if (isBreakOrCare) {
      careBlocks.push({ ...block, isFocus: false });
    } else {
      focusBlocks.push({ ...block, isFocus: true });
    }
  }

  let selectedFocus: ProposedBlock[];
  if (focusBlocks.length > maxFocusBlocks) {
    const picked = new Set<number>();
    if (maxFocusBlocks === 1) {
      picked.add(0);
    } else {
      for (let i = 0; i < maxFocusBlocks; i++) {
        picked.add(Math.round((i * (focusBlocks.length - 1)) / (maxFocusBlocks - 1)));
      }
    }
    selectedFocus = Array.from(picked)
      .sort((a, b) => a - b)
      .map((idx) => focusBlocks[idx]);
  } else {
    selectedFocus = focusBlocks;
  }

  const selectedCare: ProposedBlock[] = [];
  if (wantsHydrationOrCare && careBlocks.length > 0) {
    const preferred =
      careBlocks.find((b) =>
        /\b(hidrat\w*|skincare|pele|espinh\w*|cuidados?)\b/i.test(normalizeKey(b.title)),
      ) || careBlocks[careBlocks.length - 1];
    selectedCare.push({
      ...preferred,
      isFocus: false,
      category: preferred.category || 'Saúde',
    });
  }

  return [...selectedFocus, ...selectedCare].sort((a, b) =>
    `${a.date}T${a.startTime}`.localeCompare(`${b.date}T${b.startTime}`),
  );
}

function resolveAnaphoricMissionOperations(
  history: ChatMessage[],
  attributes: Attribute[],
  todayStr: string,
  userPrompt = '',
): AppMutationOperation[] {
  for (let i = history.length - 1; i >= Math.max(0, history.length - 12); i--) {
    const msg = history[i];
    if (msg.role !== 'assistant') continue;

    const chosenOptionTitle = userPrompt
      ? extractChosenOptionTitleFromReply(msg.content, userPrompt)
      : undefined;

    const precedingUserPrompt = history
      .slice(0, i)
      .reverse()
      .find((entry) => entry.role === 'user')?.content;
    const proposedMissions =
      msg.operacoesAppPropostas
        ?.filter((op) => op.tipo === 'adicionar_missoes')
        .flatMap((op) => op.missoes || []) ||
      (msg.acao?.tipo === 'adicionar_missoes' ? msg.acao.missoesParaAdicionar || [] : []);
    const structuredDate = proposedMissions.find((mission) =>
      /^\d{4}-\d{2}-\d{2}$/.test(mission.data || ''),
    )?.data;
    const targetDate =
      (precedingUserPrompt ? resolveDateMention(precedingUserPrompt, todayStr) : undefined) ||
      resolveDateMention(msg.content, todayStr) ||
      structuredDate;

    let operations: AppMutationOperation[] = [];
    if (msg.operacoesAppStatus !== 'aplicado') {
      const proseBlocks = extractProposedBlocksFromScheduleProse({
        replyText: msg.content,
        todayDate: todayStr,
        userPrompt: precedingUserPrompt,
      });
      const storedBlocks = Array.isArray(msg.proposedBlocks) ? msg.proposedBlocks : [];
      const storedHasPlaceholders =
        storedBlocks.length > 0 &&
        storedBlocks.some((b) => isGenericPlaceholderBlockTitle(b.title));
      const chosenBlocks =
        storedBlocks.length > 0 && !storedHasPlaceholders
          ? storedBlocks
          : proseBlocks.length > 0
            ? proseBlocks
            : storedBlocks;

      if (chosenBlocks.length > 0) {
        const titledBlocks = injectChosenOptionTitleIntoBlocks(chosenBlocks, chosenOptionTitle);
        const convertedBlocks = proposedBlocksToSuggestedMissions(
          titledBlocks,
          attributes,
          todayStr,
        );
        if (convertedBlocks.length > 0) {
          return [
            {
              tipo: 'adicionar_missoes',
              motivo: 'Criar blocos propostos na última resposta',
              missoes: convertedBlocks,
            },
          ];
        }
      }
    }
    if (
      msg.operacoesAppStatus !== 'aplicado' &&
      Array.isArray(msg.lastSuggestedItems) &&
      msg.lastSuggestedItems.length > 0
    ) {
      operations = normalizeRawAppOperation(
        {
          tipo: 'adicionar_missoes',
          motivo: 'Criar missões sugeridas na última resposta',
          missoes: msg.lastSuggestedItems,
        },
        attributes,
        todayStr,
      );
    }
    if (
      operations.length === 0 &&
      msg.operacoesAppStatus !== 'aplicado' &&
      Array.isArray(msg.operacoesAppPropostas)
    ) {
      operations = msg.operacoesAppPropostas.flatMap((op) =>
        normalizeRawAppOperation(op, attributes, todayStr),
      );
    }
    if (
      operations.length === 0 &&
      msg.acao?.tipo === 'adicionar_missoes' &&
      Array.isArray(msg.acao.missoesParaAdicionar) &&
      msg.acao.missoesParaAdicionar.length > 0 &&
      !msg.acao.aplicado
    ) {
      operations = normalizeRawAppOperation(
        {
          tipo: 'adicionar_missoes',
          motivo: msg.acao.tituloCard,
          missoes: msg.acao.missoesParaAdicionar,
        },
        attributes,
        todayStr,
      );
    }

    const missionOperations = operations.filter(
      (op) =>
        op.tipo === 'adicionar_missoes' && Array.isArray(op.missoes) && op.missoes.length > 0,
    );
    if (missionOperations.length > 0) {
      missionOperations.forEach((op) => {
        if (op.tipo === 'adicionar_missoes') {
          op.missoes = op.missoes?.map((mission) => ({
            ...mission,
            titulo: chosenOptionTitle
              ? injectChosenOptionTitleIntoTitle(mission.titulo, chosenOptionTitle, true)
              : mission.titulo,
            data:
              targetDate && !/^\d{4}-\d{2}-\d{2}$/.test(mission.data || '')
                ? targetDate
                : mission.data,
          }));
        }
      });
      return missionOperations;
    }

    const extractedBlocks = extractExplicitTimedBlocksFromPriorTurn(
      msg.content,
      attributes,
      todayStr,
      targetDate,
    );
    if (extractedBlocks.length > 0) {
      return [
        {
          tipo: 'adicionar_missoes',
          motivo: 'Criar blocos do plano anterior solicitado na conversa',
          missoes: extractedBlocks,
        },
      ];
    }
  }
  return [];
}

/**
 * Normalizes LLM-produced `operacoesApp` AND applies deterministic fallbacks ONLY for
 * explicit structured payloads, anaphoric follow-ups, or delete/dedupe/replace/symbol intents.
 */
function parseTimeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

function pickNonConflictingHydrationSlots(
  dateIso: string,
  occupiedTimes: string[],
  count = 3,
): string[] {
  const candidates = ['10:30', '13:30', '16:30', '19:30', '21:00', '11:30', '18:00'];
  const occupiedMins = occupiedTimes
    .filter((t) => /^\d{2}:\d{2}$/.test(t))
    .map(parseTimeToMinutes);
  const chosen: string[] = [];
  for (const slot of candidates) {
    if (chosen.length >= count) break;
    const slotMin = parseTimeToMinutes(slot);
    const hasConflict = occupiedMins.some((occ) => Math.abs(occ - slotMin) < 45);
    if (!hasConflict) {
      chosen.push(slot);
      occupiedMins.push(slotMin);
    }
  }
  return chosen.length > 0 ? chosen : ['11:00', '16:30', '19:30'].slice(0, count);
}

function synthesizeMissingMultiIntentCreates(
  userPrompt: string,
  state: AppState,
  todayStr: string,
  existingOps: AppMutationOperation[],
): AppMutationOperation[] {
  const intents = decomposeOrionSubIntents(userPrompt, todayStr);
  if (intents.length === 0) return [];
  const coverage = verifyOrionIntentCoverage({
    intents,
    operacoesApp: existingOps,
    hasOverdueMissionsInState: state.missions.some((m) => !m.completed && m.date < todayStr),
  });
  if (coverage.missing.length === 0) return [];

  const defaultLead = state.profile.missionReminderLeadMinutes ?? 10;
  const memoryDurationMatch = (state.orionMemories || [])
    .map((mem) => mem.content.match(/\b(\d{2,3})\s*min(?:utos?)?\b/i))
    .find((m) => Boolean(m));
  const preferredFocusDuration = memoryDurationMatch
    ? Math.max(15, Math.min(240, Number(memoryDurationMatch[1])))
    : 50;

  const synthesizedMissions: NonNullable<AppMutationOperation['missoes']> = [];

  for (const missingIntent of coverage.missing) {
    if (missingIntent.kind === 'create_focus_mission_with_notification' && missingIntent.timeHint) {
      const targetDate = missingIntent.dateHint || todayStr;
      const focusSubjectMatch = userPrompt.match(
        /\b(?:focar|foco|estudar|trabalhar)\s+(?:no|na|em|sobre)?\s*([A-Za-zÀ-ÿ0-9#+./ -]{2,48}?)(?=\s+(?:[àa]s?|pras?|para|com|e\s+|no\s+app|hoje|amanh[aã])|[.,!?]|$)/i,
      );
      const rawSubject = focusSubjectMatch?.[1]?.trim();
      const focusTitle = rawSubject
        ? cleanMissionTitle(`Foco em ${rawSubject}`)
        : /github/i.test(userPrompt)
          ? 'Foco no GitHub'
          : 'Bloco de Foco Profundo';
      const attrName =
        state.attributes.find((a) =>
          /\b(projet|negoci|estud|dev|trabalh)\w*/i.test(normalizeKey(a.name)),
        )?.name ||
        state.attributes[0]?.name ||
        'Geral';
      const diff = preferredFocusDuration <= 20 ? 'P' : preferredFocusDuration <= 40 ? 'M' : 'G';
      const cfg = DIFFICULTY_DEFAULTS[diff];
      synthesizedMissions.push({
        titulo: focusTitle,
        atributo: attrName,
        data: targetDate,
        horario: missingIntent.timeHint,
        duracaoMin: preferredFocusDuration,
        xp: cfg.xp,
        moedas: cfg.coins,
        prioridade: true,
        notificationEnabled: Boolean(missingIntent.wantsNotification),
        notificationSymbol: inferNotificationSymbolForMission(focusTitle),
        notificationLeadMinutes: defaultLead,
      });
    } else if (missingIntent.kind === 'create_hydration_reminders') {
      const targetDate = missingIntent.dateHint || todayStr;
      const occupiedTimes = [
        ...state.missions.filter((m) => m.date === targetDate && m.time).map((m) => m.time!),
        ...existingOps
          .filter((op) => op.tipo === 'adicionar_missoes')
          .flatMap((op) => op.missoes || [])
          .filter((m) => m.data === targetDate && m.horario)
          .map((m) => m.horario),
        ...synthesizedMissions.filter((m) => m.data === targetDate).map((m) => m.horario),
      ];
      const slots = pickNonConflictingHydrationSlots(targetDate, occupiedTimes, 3);
      const healthAttr =
        state.attributes.find((a) => /\b(saude|bem|corpo|fisic)\w*/i.test(normalizeKey(a.name)))
          ?.name ||
        state.attributes[0]?.name ||
        'Saúde';
      for (const slot of slots) {
        synthesizedMissions.push({
          titulo: `Hidratação (${slot})`,
          atributo: healthAttr,
          data: targetDate,
          horario: slot,
          duracaoMin: 15,
          xp: DIFFICULTY_DEFAULTS.P.xp,
          moedas: DIFFICULTY_DEFAULTS.P.coins,
          prioridade: false,
          notificationEnabled: true,
          notificationSymbol: '🔥',
          notificationLeadMinutes: 0,
        });
      }
    }
  }

  if (synthesizedMissions.length === 0) return [];
  return [
    {
      tipo: 'adicionar_missoes',
      motivo: 'Criar blocos e lembretes solicitados no chat',
      missoes: normalizeSuggestedMissionList(synthesizedMissions, state.attributes, todayStr),
    },
  ];
}

export function isMissionOverdueAtTime(
  mission: { date?: string; time?: string; durationMin?: number; completed?: boolean },
  todayStr: string,
  currentTime?: string,
): boolean {
  if (mission.completed === true) return false;
  const missionDate = typeof mission.date === 'string' ? mission.date.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(missionDate)) return false;
  if (missionDate < todayStr) return true;
  if (missionDate !== todayStr) return false;

  const timeMatch = typeof mission.time === 'string' ? mission.time.trim().match(/^(\d{1,2}):(\d{2})$/) : null;
  const nowMatch = typeof currentTime === 'string' ? currentTime.trim().match(/^(\d{1,2}):(\d{2})$/) : null;
  if (!timeMatch || !nowMatch) return false;

  const startMin = Number(timeMatch[1]) * 60 + Number(timeMatch[2]);
  const nowMin = Number(nowMatch[1]) * 60 + Number(nowMatch[2]);
  const duration =
    Number.isFinite(Number(mission.durationMin)) && Number(mission.durationMin) > 0
      ? Number(mission.durationMin)
      : 30;
  return startMin + duration <= nowMin;
}

export function resolveAppOperationsWithFallback(
  rawOps: AppMutationOperation[] | undefined,
  userPrompt: string,
  _aiResponseText: string,
  state: AppState,
  todayStr: string = new Date().toISOString().slice(0, 10),
  extraContext?: {
    legacyAction?: Omit<ChatActionPayload, 'aplicado' | 'recusado'> | null;
    conversationHistory?: ChatMessage[];
    currentTime?: string;
    engine?: 'v2' | 'legacy';
  },
): AppMutationOperation[] {
  if (classifyOrionIntent(userPrompt) === 'ADVISORY_SUGGESTION') return [];

  const nowFallback = new Date();
  const effectiveCurrentTime =
    extraContext?.currentTime ||
    `${String(nowFallback.getHours()).padStart(2, '0')}:${String(nowFallback.getMinutes()).padStart(2, '0')}`;
  const promptExplicitDate = resolveDateMention(userPrompt, todayStr);

  const normalized: AppMutationOperation[] = [];
  if (Array.isArray(rawOps)) {
    rawOps.forEach((op) => {
      normalized.push(...normalizeRawAppOperation(op, state.attributes, todayStr));
    });
  }

  // Overnight rollover: if local time >= 20:00 and target time is 00:00-05:59 without explicit date in prompt,
  // roll date forward to tomorrowIso so late-night edits/creations never land in the past.
  normalized.forEach((op) => {
    if (op.tipo === 'editar_missoes' && Array.isArray(op.edicoesMissoes)) {
      op.edicoesMissoes = op.edicoesMissoes.map((ed) => {
        if (!ed.novoHorario) return ed;
        const resolvedDate = resolveEffectiveMissionDateForTime({
          targetTime: ed.novoHorario,
          todayDate: todayStr,
          currentTime: effectiveCurrentTime,
          explicitDate: promptExplicitDate,
        });
        if (!promptExplicitDate && resolvedDate !== todayStr && (!ed.novaData || ed.novaData === todayStr)) {
          return { ...ed, novaData: resolvedDate };
        }
        return ed;
      });
    } else if (op.tipo === 'adicionar_missoes' && Array.isArray(op.missoes)) {
      op.missoes = op.missoes.map((m) => {
        if (!m.horario) return m;
        const resolvedDate = resolveEffectiveMissionDateForTime({
          targetTime: m.horario,
          todayDate: todayStr,
          currentTime: effectiveCurrentTime,
          explicitDate: promptExplicitDate,
        });
        if (!promptExplicitDate && resolvedDate !== todayStr && (!m.data || m.data === todayStr)) {
          return { ...m, data: resolvedDate };
        }
        return m;
      });
    }
  });

  // Strict 1:1 ExecutionLedger parity for Orion v2:
  // When engine === 'v2', the backend ExecutionLedger has already executed the tool loop
  // (`commit_staged_plan`, `create_meta_items`, `delete_meta_items`, `complete_meta_items`).
  // Never run client-side prose scrapers or anaphoric fallbacks that fabricate phantom missions!
  if (extraContext?.engine === 'v2') {
    return normalized.filter(
      (op) => buildAppPermissionDescriptor([op], state, todayStr) !== null,
    );
  }

  const normPrompt = normalizeKey(userPrompt);
  const bulkDateScope = resolveOrionDateScope(userPrompt, todayStr);
  const isCalendarOnlyBulkRequest =
    /\b(google\s*calendar|calendario|eventos?|compromissos?)\b/.test(normPrompt) &&
    !/\b(missoes|objetivos|tarefas|habitos|rotinas?)\b/.test(normPrompt);

  const wantsPastDaysOrOverdue =
    isPastOrOverdueScopePrompt(userPrompt) &&
    /\b(exclu\w*|apag\w*|limp\w*|remov\w*|delet\w*)\b/.test(normPrompt) &&
    !isCalendarOnlyBulkRequest;
  if (wantsPastDaysOrOverdue) {
    const wantsAllPastDates = /\b(dias?\s+passad[oa]s?|dias?\s+anteriores?|anteriores|passad[oa]s?)\b/.test(
      normPrompt,
    );
    const compoundTodayAndPast = isCompoundTodayAndPastDeletePrompt(userPrompt);
    const overdueMissions = state.missions.filter((mission) => {
      if (compoundTodayAndPast && mission.date === todayStr) {
        return true;
      }
      return wantsAllPastDates
        ? mission.date < todayStr
        : isMissionOverdueAtTime(mission, todayStr, extraContext?.currentTime);
    });
    const hasOverdueOpInNormalized = normalized.some(
      (op) =>
        op.tipo === 'excluir_missoes' ||
        (op.tipo === 'limpar_missoes' && op.escopo === 'atrasadas'),
    );
    const baseOps: AppMutationOperation[] = [];
    if (overdueMissions.length > 0 && !hasOverdueOpInNormalized) {
      baseOps.push({
        tipo: 'excluir_missoes',
        ids: overdueMissions.map((mission) => mission.id),
        titulos: overdueMissions.map((mission) => mission.title),
        motivo: compoundTodayAndPast
          ? 'Excluir missões de hoje e atrasadas'
          : wantsAllPastDates
            ? 'Excluir missões de dias passados'
            : 'Excluir rotinas atrasadas',
      });
    }
    const companionOps = normalized.filter((op) =>
      Boolean(buildAppPermissionDescriptor([op], state, todayStr)),
    );
    const combined = [...baseOps, ...companionOps];
    const missingCreates = synthesizeMissingMultiIntentCreates(
      userPrompt,
      state,
      todayStr,
      combined,
    );
    const finalOps = [...combined, ...missingCreates];
    if (finalOps.length > 0) return finalOps;
  }

  if (
    isBulkDeleteIntent(userPrompt) &&
    (bulkDateScope?.kind === 'date' || bulkDateScope?.kind === 'range') &&
    !isCalendarOnlyBulkRequest
  ) {
    const scope = bulkDateScope;
    const wantsTodayScreenIncludingOverdue =
      scope.kind === 'date' &&
      scope.startDate === todayStr &&
      (/\b(tela\s+hoje|pendentes?\s+(?:em|de|na\s+tela)\s+hoje)\b/.test(normPrompt) ||
        Boolean(scope.includePastOrOverdue));
    const inScope = (date: string, completed?: boolean) =>
      !scope ||
      scope.kind === 'all' ||
      (wantsTodayScreenIncludingOverdue && date <= todayStr && (!completed || date === todayStr)) ||
      ((Boolean(scope.startDate) || scope.isPastScope) &&
        Boolean(scope.endDate) &&
        (!scope.startDate || date >= scope.startDate) &&
        date <= scope.endDate!);
    const matchedAttribute = state.attributes.find((attr) =>
      new RegExp(`\\b${normalizeKey(attr.name).replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&')}\\b`).test(
        normPrompt,
      ),
    );
    const isPartialAttributeDelete = Boolean(
      matchedAttribute &&
        (/\b(so|apenas|somente)\b/.test(normPrompt) ||
          new RegExp(
            `\\bmissoes\\s+de\\s+${normalizeKey(matchedAttribute.name).replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&')}\\b`,
          ).test(normPrompt)),
    );
    const selectedMissions = state.missions.filter(
      (mission) =>
        inScope(mission.date, mission.completed) &&
        (!isPartialAttributeDelete || !matchedAttribute || mission.attributeId === matchedAttribute.id),
    );
    const selectedHabits = /\bhabitos?\b/.test(normPrompt) ? state.habits : [];
    const operations: AppMutationOperation[] = [];

    if (selectedMissions.length > 0) {
      const attrSuffix =
        isPartialAttributeDelete && matchedAttribute ? ` de ${matchedAttribute.name}` : '';
      operations.push({
        tipo: 'excluir_missoes',
        ids: selectedMissions.map((mission) => mission.id),
        titulos: selectedMissions.map((mission) => mission.title),
        motivo: scope?.kind === 'range'
          ? scope.isPastScope || !scope.startDate
            ? `Excluir missões${attrSuffix} de dias passados`
            : `Excluir missões${attrSuffix} de ${scope.startDate} a ${scope.endDate}`
          : scope?.kind === 'date'
            ? `Excluir missões${attrSuffix} de ${scope.startDate}`
            : `Excluir todas as missões${attrSuffix} solicitadas`,
      });
    }
    if (selectedHabits.length > 0) {
      operations.push({
        tipo: 'excluir_habitos',
        ids: selectedHabits.map((habit) => habit.id),
        titulos: selectedHabits.map((habit) => habit.title),
        motivo: 'Excluir hábitos solicitados',
      });
    }
    if (/\b(foco|distrac\w*)\b/.test(normPrompt) && scope?.kind === 'all') {
      operations.push({
        tipo: 'limpar_foco',
        incluirDistracoes: true,
        motivo: 'Limpar histórico de foco e distrações',
      });
    }
    if (/\b(recompens\w*|loja)\b/.test(normPrompt) && scope?.kind === 'all') {
      operations.push({ tipo: 'limpar_recompensas', motivo: 'Limpar recompensas da loja' });
    }
    if (/\brevis\w*\b/.test(normPrompt) && scope?.kind === 'all') {
      operations.push({ tipo: 'limpar_revisoes', motivo: 'Limpar revisões de domingo' });
    }
    return operations;
  }

  const lastAssistantReply = (extraContext?.conversationHistory || [])
    .slice(-12)
    .reverse()
    .find((entry) => entry.role === 'assistant')?.content;
  const chosenOptionTitleFromHistory = lastAssistantReply
    ? extractChosenOptionTitleFromReply(lastAssistantReply, userPrompt)
    : undefined;
  if (chosenOptionTitleFromHistory && normalized.length > 0) {
    normalized.forEach((op) => {
      if (op.tipo === 'adicionar_missoes' && Array.isArray(op.missoes)) {
        op.missoes = op.missoes.map((m) => ({
          ...m,
          titulo: injectChosenOptionTitleIntoTitle(m.titulo, chosenOptionTitleFromHistory, true),
        }));
      }
    });
  }

  const isAnaphoricCreation =
    /\b(aprov\w*|aplic\w*|pode\s+aplicar|pode\s+criar|pode\s+fazer|pode\s+sim|confirm\w*|faz\s+isso|faca\s+isso)\b/.test(
      normPrompt,
    ) ||
    /\b(cri[ae]\w*|adicion\w*|coloc\w*|salv\w*|mont\w*|ativ\w*|configur\w*)\b.*\b(isso|esses|essas|essa\s+grade|esse\s+plano|aquilo|pra\s+mim|os\s+dois|as\s+duas|ambos|ambas|os\s+blocos|as\s+missoes|a\s+grade|o\s+plano|o\s+cronograma)\b/.test(
      normPrompt,
    ) ||
    (/\b(gostei|curti|prefiro|escolho|vou|fico)\s+(?:d[ao]|com\s+a|na)\s*(?:op[cç][aã]o\s*)?[1-9]\b/.test(
      normPrompt,
    ) &&
      /\b(cri[ae]\w*|adicion\w*|agend\w*|mont\w*|espelh\w*)\b/.test(normPrompt));
  const hasExplicitCreateMissionsInNormalized = normalized.some(
    (op) => op.tipo === 'adicionar_missoes' && Array.isArray(op.missoes) && op.missoes.length > 0,
  );
  if (
    isAnaphoricCreation &&
    extraContext?.conversationHistory &&
    !hasExplicitCreateMissionsInNormalized
  ) {
    const recovered = resolveAnaphoricMissionOperations(
      extraContext.conversationHistory,
      state.attributes,
      todayStr,
      userPrompt,
    );
    if (recovered.length > 0) return recovered;
  }

  const wantsDuplicates =
    /\b(duplicad\w*|repetid\w*|clonad\w*|dobrad\w*|deduplic\w*|copia\w*\s+repetid\w*|(?:apenas|so)\s+(?:1|uma)\s+copia)\b/.test(
      normPrompt,
    );
  const wantsTodayScope =
    /\b(hoje|do dia|de hoje|deste dia|dia atual|dia de hoje|restante do dia)\b/.test(
      normPrompt,
    );
  const hasDeleteVerb =
    /\b(exclu\w*|apag\w*|limp\w*|remov\w*|delet\w*|zerar|zero|reset\w*|tirar)\b/.test(
      normPrompt,
    );
  const hasReplaceVerb =
    /\b(substitu\w*|refaz\w*|recri\w*|troc\w*\s+(?:a\s+)?grade)\b/.test(normPrompt);
  const hasCreateVerb =
    /\b(cri[ae]\w*|adicion\w*|inclu\w*|mont\w*|agend\w*|ger\w*)\b/.test(normPrompt);
  const isPureDeleteOrDedupe =
    (wantsDuplicates || hasDeleteVerb) && !hasReplaceVerb && !hasCreateVerb;

  const mentionsNotifOrSymbolsInPrompt =
    /\b(simbol\w*|icone\w*|notificac\w*|lembret\w*|alerta\w*)\b/.test(normPrompt);

  const mentionsAppDomain =
    /\b(miss\w*|habit\w*|rotina|atribut\w*|recompens\w*|foco|revis\w*|no meta|no app|grade)\b/.test(
      normPrompt,
    );
  const recentHistoryMentionsCal = (extraContext?.conversationHistory || [])
    .slice(-12)
    .some(
      (m) =>
        m.acao?.tipo === 'gerenciar_google_calendar' ||
        Boolean(m.precisaConectarGoogleCalendar) ||
        /\b(google\s*calendar|calendario|eventos?\s+editaveis|agenda\s+do\s+google)\b/.test(
          normalizeKey(m.content || ''),
        ),
    );
  const usesAppOnlyAsCalendarSource =
    /\b(google\s*calendar|calendario|agenda)\b/.test(normPrompt) &&
    /\b(com\s+(?:a\s+)?(?:minha\s+)?grade(?:\s+atual)?\s+do\s+app|igual\s+ao\s+app|baseado\s+no\s+app|a\s+partir\s+do\s+app|espelh\w*\s+(?:o\s+)?app|sincroniz\w*\s+(?:a\s+grade\s+do\s+)?app)\b/.test(
      normPrompt,
    ) &&
    !/\b(no\s+app|no\s+meta|do\s+meta\s+tambem|app\s+tambem|exclua\s+(?:as\s+)?miss\w*|limpe\s+(?:as\s+)?miss\w*)\b/.test(
      normPrompt,
    );
  const isPureCalendarRequest =
    usesAppOnlyAsCalendarSource ||
    (!mentionsAppDomain &&
      (/\b(google calendar|calendario|evento\w*)\b/.test(normPrompt) ||
        (recentHistoryMentionsCal &&
          /\b(tudo que tiver la|tudo la|exclua|apague|limpe|pode excluir|pode apagar)\b/.test(
            normPrompt,
          ))));

  if (normalized.length > 0) {
    if (mentionsNotifOrSymbolsInPrompt) {
      const defaultLead = state.profile.missionReminderLeadMinutes ?? 10;
      normalized.forEach((op) => {
        if (op.tipo === 'editar_missoes' && Array.isArray(op.edicoesMissoes)) {
          op.edicoesMissoes = op.edicoesMissoes.map((ed) => ({
            ...ed,
            notificationEnabled: ed.notificationEnabled ?? true,
            lembrete: ed.lembrete ?? true,
            notificationSymbol:
              ed.notificationSymbol ||
              inferNotificationSymbolForMission(ed.novoTitulo || ed.tituloAtual),
            notificationLeadMinutes: ed.notificationLeadMinutes ?? defaultLead,
          }));
        } else if (op.tipo === 'adicionar_missoes' && Array.isArray(op.missoes)) {
          op.missoes = op.missoes.map((m) => ({
            ...m,
            notificationEnabled: m.notificationEnabled ?? true,
            lembrete: m.lembrete ?? true,
            notificationSymbol:
              m.notificationSymbol || inferNotificationSymbolForMission(m.titulo),
            notificationLeadMinutes: m.notificationLeadMinutes ?? defaultLead,
          }));
        }
      });
    }

    const isSingleTargetTimeEditIntent =
      /\b(muda\w*|alter\w*|remarc\w*|reagend\w*|troc\w*|mov\w*)\b/.test(normPrompt) &&
      /\b(horario|hora|lembrete|missao|bloco|pausa|hidrat\w*|agua|pele)\b/.test(normPrompt) &&
      !/\b(cria\w*|adicion\w*|nov[oa]s?\b|todos|todas)\b/.test(normPrompt);

    const actionableNormalizedRaw = normalized.filter(
      (op) => buildAppPermissionDescriptor([op], state, todayStr) !== null,
    );
    const actionableNormalized = isSingleTargetTimeEditIntent
      ? actionableNormalizedRaw
          .filter((op) => op.tipo !== 'adicionar_missoes')
          .map((op) => {
            if (
              op.tipo === 'editar_missoes' &&
              Array.isArray(op.edicoesMissoes) &&
              op.edicoesMissoes.length > 1 &&
              /\bultim[oa]\b/.test(normPrompt)
            ) {
              const sorted = [...op.edicoesMissoes].sort((a, b) => {
                const mA = state.missions.find(
                  (m) =>
                    (a.missionId && m.id === a.missionId) ||
                    normalizeKey(m.title) === normalizeKey(a.tituloAtual || ''),
                );
                const mB = state.missions.find(
                  (m) =>
                    (b.missionId && m.id === b.missionId) ||
                    normalizeKey(m.title) === normalizeKey(b.tituloAtual || ''),
                );
                const keyA = `${mA?.date || a.novaData || ''} ${mA?.time || a.novoHorario || '00:00'}`;
                const keyB = `${mB?.date || b.novaData || ''} ${mB?.time || b.novoHorario || '00:00'}`;
                return keyB.localeCompare(keyA);
              });
              return { ...op, edicoesMissoes: [sorted[0]] };
            }
            return op;
          })
      : actionableNormalizedRaw;

    if (actionableNormalized.length > 0) {
      const hasAnyDeleteOrClear = actionableNormalized.some(
        (op) =>
          op.tipo === 'deduplicar_missoes' ||
          op.tipo === 'excluir_missoes' ||
          op.tipo === 'limpar_missoes' ||
          op.tipo === 'limpar_habitos' ||
          op.tipo === 'excluir_habitos' ||
          op.tipo === 'limpar_tudo_rotina' ||
          op.tipo === 'limpar_foco' ||
          op.tipo === 'limpar_recompensas' ||
          op.tipo === 'limpar_revisoes',
      );
      const onlyCreates = actionableNormalized.every(
        (op) => op.tipo === 'adicionar_missoes' || op.tipo === 'adicionar_habitos',
      );

      // Guard: if user asked purely to delete/deduplicate, discard spurious LLM creates and fall through
      if (!(isPureDeleteOrDedupe && onlyCreates && !hasAnyDeleteOrClear)) {
        if (hasReplaceVerb && !hasAnyDeleteOrClear) {
          const addMissionOps = actionableNormalized.filter(
            (op) => op.tipo === 'adicionar_missoes',
          );
          const targetDates = Array.from(
            new Set(
              addMissionOps
                .flatMap((op) => (op.missoes || []).map((m) => m.data || todayStr))
                .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)),
            ),
          );
          const clearOps: AppMutationOperation[] = targetDates
            .filter((d) => state.missions.some((m) => m.date === d))
            .map((d) => ({
              tipo: 'limpar_missoes',
              escopo: d === todayStr ? 'hoje' : 'data',
              data: d,
              motivo: 'Substituir grade anterior do dia',
            }));
          if (clearOps.length > 0) {
            return [...clearOps, ...actionableNormalized];
          }
        }
        const missingCreates = isSingleTargetTimeEditIntent
          ? []
          : synthesizeMissingMultiIntentCreates(
              userPrompt,
              state,
              todayStr,
              actionableNormalized,
            );
        return [...actionableNormalized, ...missingCreates];
      }
    }
  }

  // Deterministic single-target time-edit fallback when LLM omitted editar_missoes
  const singleEditTimeMatch = userPrompt.match(
    /\b(?:para|pra|as|às)\s*(\d{1,2})(?:[:h](\d{2}))?\b/i,
  );
  if (
    singleEditTimeMatch &&
    /\b(muda\w*|alter\w*|remarc\w*|reagend\w*|troc\w*|mov\w*)\b/.test(normPrompt) &&
    !/\b(cria\w*|adicion\w*|nov[oa]s?\b|todos|todas)\b/.test(normPrompt)
  ) {
    const hh = String(Number(singleEditTimeMatch[1])).padStart(2, '0');
    const mm = singleEditTimeMatch[2] ? singleEditTimeMatch[2].padStart(2, '0') : '00';
    const targetTime = `${hh}:${mm}`;
    const wantsHydration = /\b(hidrat\w*|agua)\b/.test(normPrompt);
    const wantsSkin = /\b(pele|espinh\w*|skincare)\b/.test(normPrompt);
    const candidates = state.missions
      .filter((m) => !m.completed)
      .filter((m) => {
        const nt = normalizeKey(m.title);
        if (wantsHydration) return /\b(hidrat\w*|agua)\b/.test(nt);
        if (wantsSkin) return /\b(pele|espinh\w*|skincare)\b/.test(nt);
        return false;
      })
      .sort((a, b) => `${b.date} ${b.time || '00:00'}`.localeCompare(`${a.date} ${a.time || '00:00'}`));
    const chosen = /\bprimeir[oa]\b/.test(normPrompt)
      ? candidates[candidates.length - 1]
      : candidates[0];
    if (chosen) {
      const novaData = resolveEffectiveMissionDateForTime({
        targetTime,
        todayDate: todayStr,
        currentTime: effectiveCurrentTime,
        explicitDate: promptExplicitDate,
      });
      return [
        {
          tipo: 'editar_missoes',
          motivo: `Remarcar "${chosen.title}" para ${targetTime}`,
          edicoesMissoes: [
            {
              missionId: chosen.id,
              tituloAtual: chosen.title,
              novoHorario: targetTime,
              novaData,
            },
          ],
        },
      ];
    }
  }

  const missionCreateMatch = userPrompt.match(
    /\b(?:cria|crie|adiciona|adicione|agenda|agende|monta|monte)\s+(?:(?:uma?|nova?)\s+)?(?:miss[aã]o|tarefa|bloco)\s+(?:de\s+)?(.+)/i,
  );
  if (!isPureCalendarRequest && missionCreateMatch && !isPureDeleteOrDedupe) {
    const rawTitle = missionCreateMatch[1]
      .replace(
        /\s*(?:e\s+)?(?:j[aá]\s+)?(?:jog\w*|espelh\w*|sincroniz\w*|adicion\w*|coloc\w*|mand\w*)\s+(?:pro|para\s+o|no)\s+(?:google\s*)?calendar\b.*$/i,
        '',
      )
      .replace(/(?:^|\s)(?:[àa]s?|pras?|para\s+as|para|por\s+volta\s+das)\s+\d{1,2}(?::\d{2}|h(?:\d{2})?)?(?=\s|$)/gi, ' ')
      .replace(/\b(?:por\s+)?\d{1,3}\s*(?:min(?:utos?)?|h(?:oras?)?)\b/gi, '')
      .replace(/(?:^|\s)(?:hoje|amanh[aã]|depois de amanh[aã]|ontem|segunda(?:-feira)?|ter[cç]a(?:-feira)?|quarta(?:-feira)?|quinta(?:-feira)?|sexta(?:-feira)?|s[aá]bado|domingo)(?=\s|$)/gi, ' ')
      .replace(/\b\d{4}-\d{2}-\d{2}\b|\b[0-3]?\d\/[01]?\d(?:\/\d{2,4})?\b/g, '')
      .replace(/\b(?:no app meta|no meta|no app|por favor)\b/gi, '')
      .replace(/^[\s:,-]+|[\s,.-]+$/g, '');
    const title = cleanMissionTitle(rawTitle);
    if (title.length >= 3 && !/^(isso|aquilo|tudo|algo)$/i.test(title)) {
      const timeMatch = normPrompt.match(
        /\b(?:as?\s+|pras?\s+|para\s+as\s+|para\s+|por\s+volta\s+das\s+)([01]?\d|2[0-3])(?:h|(?:\s+([0-5]\d)))?\b/,
      );
      const attribute =
        state.attributes.find((candidate) => normPrompt.includes(normalizeKey(candidate.name)))?.name ||
        state.attributes[0]?.name ||
        'Geral';
      const memoryDurationMatch = (state.orionMemories || [])
        .map((mem) => mem.content.match(/\b(\d{2,3})\s*min(?:utos?)?\b/i))
        .find((m) => Boolean(m));
      const preferredDefaultDuration = memoryDurationMatch
        ? Math.max(15, Math.min(240, Number(memoryDurationMatch[1])))
        : 50;
      const durationMatch = userPrompt.match(/\b(\d{1,3})\s*(?:min(?:utos?)?)\b/i);
      const duration = Math.max(
        15,
        Math.min(240, Number(durationMatch?.[1] || preferredDefaultDuration)),
      );
      const mission = {
        titulo: title,
        atributo: attribute,
        data: resolveDateMention(userPrompt, todayStr) || todayStr,
        horario: timeMatch
          ? `${String(Number(timeMatch[1])).padStart(2, '0')}:${String(Number(timeMatch[2] || 0)).padStart(2, '0')}`
          : '19:00',
        duracaoMin: duration,
        xp: DIFFICULTY_DEFAULTS.M.xp,
        moedas: DIFFICULTY_DEFAULTS.M.coins,
        prioridade: false,
      };
      return [
        {
          tipo: 'adicionar_missoes',
          motivo: 'Criar missão solicitada no chat',
          missoes: normalizeSuggestedMissionList([mission], state.attributes, todayStr),
        },
      ];
    }
  }

  const recentMissionTargets: Mission[] = [];
  for (
    let index = (extraContext?.conversationHistory || []).length - 1;
    index >= Math.max(0, (extraContext?.conversationHistory || []).length - 12);
    index--
  ) {
    const message = extraContext?.conversationHistory?.[index];
    if (!message || message.role !== 'assistant') continue;
    const candidates: { missionId?: string; title?: string; date?: string }[] = [
      ...(message.lastCreatedItems || []).map((item) => ({
        missionId: item.missionId,
        title: item.title,
        date: item.date,
      })),
      ...(message.lastSuggestedItems || []).map((item) => ({
        title: item.titulo,
        date: item.data,
      })),
      ...(message.operacoesAppPropostas || []).flatMap((operation) =>
        operation.tipo === 'adicionar_missoes'
          ? (operation.missoes || []).map((item) => ({
              title: item.titulo,
              date: item.data,
            }))
          : [],
      ),
    ];
    for (const candidate of candidates) {
      const mission = candidate.missionId
        ? state.missions.find((item) => item.id === candidate.missionId)
        : state.missions.find(
            (item) =>
              normalizeKey(item.title) === normalizeKey(candidate.title || '') &&
              (!candidate.date || item.date === candidate.date),
          );
      if (mission && !recentMissionTargets.some((item) => item.id === mission.id)) {
        recentMissionTargets.push(mission);
      }
    }
    if (recentMissionTargets.length > 0) break;
  }

  const requestedTimes: string[] = [];
  const multiTimeRe =
    /\b([01]?\d|2[0-3])(?:\s*:\s*([0-5]\d)|\s*h(?:\s*([0-5]\d))?)\b|(?:(?:pras?|para\s+as?)\s+)([01]?\d|2[0-3])\b(?!\s*(?:miss|bloc|taref|habit))/gi;
  for (const match of userPrompt.matchAll(multiTimeRe)) {
    const rawHour = match[1] ?? match[4];
    if (rawHour === undefined) continue;
    const rawMinute = match[2] ?? match[3] ?? '0';
    const hour = String(Number(rawHour)).padStart(2, '0');
    const minute = String(Number(rawMinute)).padStart(2, '0');
    requestedTimes.push(`${hour}:${minute}`);
  }
  const updateIntent =
    /\b(mud\w*|alter\w*|edit\w*|troc\w*|remarc\w*|reagend\w*|jog\w*|pass\w*)\b/.test(
      normPrompt,
    );
  if (!isPureCalendarRequest && updateIntent && requestedTimes.length > 0) {
    const scope = resolveOrionDateScope(userPrompt, todayStr);
    let targets =
      scope && scope.kind !== 'all'
        ? state.missions.filter(
            (mission) =>
              mission.date >= (scope.startDate || mission.date) &&
              mission.date <= (scope.endDate || mission.date),
          )
        : recentMissionTargets;
    if (/\b(dois|duas|2)\b/.test(normPrompt)) targets = targets.slice(0, 2);
    if (targets.length > 0) {
      return [
        {
          tipo: 'editar_missoes',
          motivo:
            requestedTimes.length > 1
              ? `Reagendar missões para ${requestedTimes.join(' e ')}`
              : `Reagendar missões para ${requestedTimes[0]}`,
          edicoesMissoes: targets.map((mission, index) => ({
            missionId: mission.id,
            tituloAtual: mission.title,
            novoHorario:
              requestedTimes.length > 1
                ? (requestedTimes[index] ?? requestedTimes[requestedTimes.length - 1])
                : requestedTimes[0],
          })),
        },
      ];
    }
  }

  const completionIntent =
    /\b(conclu\w*|finaliz\w*|marca\w*.*feit\w*|check\w*)\b/.test(normPrompt);
  if (!isPureCalendarRequest && completionIntent) {
    if (/\bhabitos?\b/.test(normPrompt)) {
      const habitTokens = normPrompt
        .split(/[^a-z0-9]+/)
        .filter(
          (token) =>
            token.length >= 4 &&
            !/^(conclu|finaliz|marca|marcar|habito|habitos|como|feito|feita|feitos|todos|todas|tudo)$/.test(
              token,
            ),
        );
      const habits = state.habits.filter(
        (habit) =>
          habitTokens.length === 0 ||
          habitTokens.some((token) => normalizeKey(habit.title).includes(token)),
      );
      if (habits.length > 0) {
        return [
          {
            tipo: 'concluir_habitos',
            ids: habits.map((habit) => habit.id),
            titulos: habits.map((habit) => habit.title),
            concluida: true,
            motivo: 'Marcar hábitos como feitos conforme solicitado',
          },
        ];
      }
      return [];
    }

    const scope = resolveOrionDateScope(userPrompt, todayStr);
    let targets = state.missions.filter((mission) => !mission.completed);
    if (scope?.kind === 'date' || scope?.kind === 'range') {
      targets = targets.filter(
        (mission) =>
          mission.date >= (scope.startDate || mission.date) &&
          mission.date <= (scope.endDate || mission.date),
      );
    }
    const titleTokens = normPrompt
      .split(/[^a-z0-9]+/)
      .filter(
        (token) =>
          token.length >= 4 &&
          !new Set([
            'conclui',
            'concluir',
            'finaliza',
            'finalizar',
            'marca',
            'marcar',
            'feito',
            'feita',
            'como',
            'missao',
            'missoes',
            'hoje',
            'amanha',
            'ontem',
            'todas',
            'todos',
            'tudo',
            'para',
          ]).has(token),
      );
    if (titleTokens.length > 0) {
      const matches = targets.filter((mission) =>
        titleTokens.some((token) => normalizeKey(mission.title).includes(token)),
      );
      if (matches.length > 0) targets = matches;
    } else if (targets.length === 0 && recentMissionTargets.length > 0) {
      targets = recentMissionTargets.filter((mission) => !mission.completed);
    }
    if (targets.length > 0) {
      return [
        {
          tipo: 'concluir_missoes',
          ids: targets.map((mission) => mission.id),
          titulos: targets.map((mission) => mission.title),
          motivo: 'Marcar missões como concluídas conforme solicitado',
        },
      ];
    }
  }

  // Fallback 1: Explicit structured legacy `acao` payload (delete or create when not pure delete)
  if (!isPureCalendarRequest && extraContext?.legacyAction) {
    if (
      extraContext.legacyAction.tipo === 'excluir_missoes' &&
      Array.isArray(extraContext.legacyAction.missoesParaExcluir) &&
      extraContext.legacyAction.missoesParaExcluir.length > 0
    ) {
      return [
        {
          tipo: 'excluir_missoes',
          ids: extraContext.legacyAction.missoesParaExcluir.map((m) => m.missionId).filter(Boolean),
          titulos: extraContext.legacyAction.missoesParaExcluir.map((m) => m.titulo).filter(Boolean),
          motivo: extraContext.legacyAction.tituloCard || 'Excluir missões solicitadas no chat',
        },
      ];
    }

    if (
      !isPureDeleteOrDedupe &&
      extraContext.legacyAction.tipo === 'adicionar_missoes' &&
      Array.isArray(extraContext.legacyAction.missoesParaAdicionar) &&
      extraContext.legacyAction.missoesParaAdicionar.length > 0
    ) {
      const missions = normalizeSuggestedMissionList(
        extraContext.legacyAction.missoesParaAdicionar,
        state.attributes,
        todayStr,
      );
      if (missions.length > 0) {
        return [
          {
            tipo: 'adicionar_missoes',
            motivo: extraContext.legacyAction.tituloCard || 'Adicionar missões sugeridas no app META',
            missoes: missions,
          },
        ];
      }
    }
  }

  // Fallback 2: Deterministic delete / deduplicate / clear-day inference (ALWAYS terminates)
  if ((hasDeleteVerb || wantsDuplicates) && !isPureCalendarRequest) {
    const mentionsMissions = /\b(miss\w*|objetiv\w*|taref\w*|bloc\w*|grade)\b/.test(normPrompt);
    const mentionsHabits = /\b(habit\w*)\b/.test(normPrompt);
    const mentionsFocus = /\b(foco|distrac\w*)\b/.test(normPrompt);
    const mentionsRewards = /\b(recompens\w*|loja)\b/.test(normPrompt);
    const mentionsReviews = /\b(revis\w*)\b/.test(normPrompt);
    const mentionsRoutine = /\b(rotina|app|meta)\b/.test(normPrompt);
    const mentionsOnlyCalendar =
      /\b(google calendar|calendario|evento\w*)\b/.test(normPrompt) &&
      !mentionsMissions &&
      !mentionsHabits &&
      !mentionsFocus &&
      !mentionsRewards &&
      !mentionsReviews &&
      !mentionsRoutine;

    if (!mentionsOnlyCalendar) {
      // 2a. Priority: deduplicate repeated missions (keeps 1 copy per unique block)
      if (wantsDuplicates) {
        const scopeDate = wantsTodayScope ? todayStr : undefined;
        const dups = findDuplicateMissions(
          state.missions,
          scopeDate ? { date: scopeDate } : undefined,
        );
        if (dups.length > 0) {
          return [
            {
              tipo: 'deduplicar_missoes',
              escopo: wantsTodayScope ? 'hoje' : 'todas',
              ...(scopeDate ? { data: scopeDate } : {}),
              motivo: wantsTodayScope
                ? 'Remover missões duplicadas de hoje mantendo 1 cópia de cada'
                : 'Remover missões duplicadas mantendo 1 cópia de cada',
            },
          ];
        }
        return [];
      }

      // 2b. Priority: clear today's schedule ("limpar o dia" / "excluir tudo de hoje")
      if (
        wantsTodayScope &&
        /\b(limp\w*|zer\w*|tod[ao]s?|tudo|grade|dia)\b/.test(normPrompt) &&
        (mentionsMissions || mentionsRoutine)
      ) {
        if (state.missions.some((m) => m.date === todayStr)) {
          return [
            {
              tipo: 'limpar_missoes',
              escopo: 'hoje',
              data: todayStr,
              motivo: 'Limpar missões do dia atual',
            },
          ];
        }
      }

      const wantsAll =
        !wantsTodayScope &&
        /\b(tod[ao]s?|tudo|geral|complet\w*|inteir\w*|limpeza total|reset\w*|do zero|zerar)\b/.test(
          normPrompt,
        );

      const inferred: AppMutationOperation[] = [];

      if (wantsAll) {
        if (mentionsMissions && mentionsHabits && mentionsFocus) {
          inferred.push({
            tipo: 'limpar_tudo_rotina',
            motivo: 'Limpeza completa da rotina solicitada no chat',
          });
          return inferred;
        }
        if (mentionsMissions) {
          const escopo = /\batrasad\w*\b/.test(normPrompt)
            ? 'atrasadas'
            : /\bpendent\w*\b/.test(normPrompt)
              ? 'pendentes'
              : /\bconcluid\w*\b/.test(normPrompt)
                ? 'concluidas'
                : 'todas';
          inferred.push({
            tipo: 'limpar_missoes',
            escopo,
            motivo: 'Excluir missões conforme solicitado',
          });
        }
        if (mentionsHabits) {
          inferred.push({
            tipo: 'limpar_habitos',
            motivo: 'Excluir hábitos diários conforme solicitado',
          });
        }
        if (mentionsFocus) {
          inferred.push({
            tipo: 'limpar_foco',
            incluirDistracoes: true,
            motivo: 'Limpar histórico de foco e distrações',
          });
        }
        if (mentionsRewards) {
          inferred.push({
            tipo: 'limpar_recompensas',
            motivo: 'Limpar recompensas da loja',
          });
        }
        if (mentionsReviews) {
          inferred.push({
            tipo: 'limpar_revisoes',
            motivo: 'Limpar revisões de domingo',
          });
        }
        if (inferred.length === 0 && mentionsRoutine) {
          inferred.push({
            tipo: 'limpar_tudo_rotina',
            motivo: 'Limpeza completa da rotina atual',
          });
        }
        return inferred;
      }

      // 2c. Specific mission/habit deletion matched by title words
      const stopWords = new Set([
        'quero',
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
        'missao',
        'missoes',
        'habito',
        'habitos',
        'objetivo',
        'objetivos',
        'evento',
        'eventos',
        'google',
        'calendar',
        'calendario',
        'agenda',
        'duplicado',
        'duplicados',
        'duplicada',
        'duplicadas',
        'repetido',
        'repetidos',
        'grade',
        'atual',
        'substituir',
        'manter',
        'apenas',
        'limpa',
        'colorida',
        'rotina',
        'meta',
        'bloco',
        'blocos',
        'copia',
        'copias',
        'restante',
        'todas',
        'todos',
        'minha',
        'meus',
        'minhas',
        'hoje',
        'para',
        'com',
      ]);
      const promptTokens = normPrompt
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 4 && !stopWords.has(w));

      if (promptTokens.length > 0) {
        const matchedMissions = state.missions.filter((m) => {
          const mNorm = normalizeKey(m.title);
          return promptTokens.some((tok) => mNorm.includes(tok));
        });
        if (matchedMissions.length > 0 && (mentionsMissions || !mentionsHabits)) {
          inferred.push({
            tipo: 'excluir_missoes',
            ids: matchedMissions.map((m) => m.id),
            titulos: matchedMissions.map((m) => m.title),
            motivo: 'Excluir missão solicitada no chat',
          });
        }

        const matchedHabits = state.habits.filter((h) => {
          const hNorm = normalizeKey(h.title);
          return promptTokens.some((tok) => hNorm.includes(tok));
        });
        if (matchedHabits.length > 0 && (mentionsHabits || matchedMissions.length === 0)) {
          inferred.push({
            tipo: 'excluir_habitos',
            ids: matchedHabits.map((h) => h.id),
            titulos: matchedHabits.map((h) => h.title),
            motivo: 'Excluir hábito solicitado no chat',
          });
        }
      }

      return inferred;
    }

    return [];
  }

  const buildSymbolsAndNotificationsOp = (): AppMutationOperation[] => {
    if (state.missions.length === 0) return [];
    const todayPending = state.missions.filter((m) => m.date === todayStr && !m.completed);
    const todayAll = state.missions.filter((m) => m.date === todayStr);
    const targets =
      todayPending.length > 0
        ? todayPending
        : todayAll.length > 0
          ? todayAll
          : state.missions.filter((m) => !m.completed).slice(0, 12);
    if (targets.length === 0) return [];
    const defaultLead = state.profile.missionReminderLeadMinutes ?? 10;
    return [
      {
        tipo: 'editar_missoes',
        motivo: 'Ativar notificações e símbolos visuais nas missões atuais',
        edicoesMissoes: targets.map((m) => ({
          missionId: m.id,
          tituloAtual: m.title,
          notificationEnabled: true,
          lembrete: true,
          notificationSymbol:
            m.notificationSymbol || inferNotificationSymbolForMission(m.title),
          notificationLeadMinutes: m.notificationLeadMinutes ?? defaultLead,
        })),
      },
    ];
  };

  // Fallback 4 (promoted): Deterministic notification & symbol assignment for current missions
  if (!isPureCalendarRequest && !isPureDeleteOrDedupe) {
    const directSymbolNotifCommand =
      mentionsNotifOrSymbolsInPrompt &&
      (/\b(miss\w*|atuais|hoje|rotina|bloc\w*|todas)\b/.test(normPrompt) ||
        /\b(coloc\w*|ponh\w*|poe\b|adicion\w*|ativ\w*|configur\w*|bot\w*|defin\w*|atualiz\w*|aplic\w*|confirm\w*)\b/.test(
          normPrompt,
        ));

    if (directSymbolNotifCommand) {
      const ops = buildSymbolsAndNotificationsOp();
      if (ops.length > 0) return ops;
    }
  }

  // Fallback 3: Conversational Memory & Implicit Anaphora Resolution ("Crie pra mim isso por favor", "Faz isso", "Aplica isso")
  if (!isPureCalendarRequest && !isPureDeleteOrDedupe) {
    const isImplicitAnaphoraOrConfirm =
      /\b(aprov\w*|aplic\w*|pode\s+aplicar|pode\s+criar|pode\s+fazer|pode\s+sim|confirm\w*|faz\s+isso|faca\s+isso)\b/.test(
        normPrompt,
      ) ||
      /\b(cri[ae]\w*|adicion\w*|coloc\w*|salv\w*|mont\w*|ativ\w*|configur\w*)\b.*\b(isso|esses|essas|essa\s+grade|esse\s+plano|aquilo|pra\s+mim)\b/.test(
        normPrompt,
      );

    if (isImplicitAnaphoraOrConfirm) {
      const history = extraContext?.conversationHistory || [];

      // 3a. Recover explicit unapplied structured proposals from recent history
      for (let i = history.length - 1; i >= Math.max(0, history.length - 12); i--) {
        const msg = history[i];
        if (msg.role !== 'assistant') continue;
        if (
          Array.isArray(msg.operacoesAppPropostas) &&
          msg.operacoesAppPropostas.length > 0 &&
          msg.operacoesAppStatus !== 'aplicado'
        ) {
          return msg.operacoesAppPropostas;
        }
        if (
          msg.acao?.tipo === 'adicionar_missoes' &&
          Array.isArray(msg.acao.missoesParaAdicionar) &&
          msg.acao.missoesParaAdicionar.length > 0 &&
          !msg.acao.aplicado
        ) {
          const missions = normalizeSuggestedMissionList(
            msg.acao.missoesParaAdicionar,
            state.attributes,
            todayStr,
          );
          if (missions.length > 0) {
            return [
              {
                tipo: 'adicionar_missoes',
                motivo: msg.acao.tituloCard || 'Adicionar missões propostas pelo Orion no app META',
                missoes: missions,
              },
            ];
          }
        }
      }

      // 3b. Recent conversation turns discussed symbols/notifications on current missions
      const recentSlice = history.slice(-12);
      const recentDiscussedSymbolsOrNotifs = recentSlice.some((m) =>
        /\b(simbol\w*|notificac\w*|lembret\w*)\b.*\b(miss\w*|atuais|hoje|rotina)\b|\b(miss\w*|atuais|hoje|rotina)\b.*\b(simbol\w*|notificac\w*|lembret\w*)\b/.test(
          normalizeKey(m.content || ''),
        ),
      );
      if (recentDiscussedSymbolsOrNotifs) {
        const ops = buildSymbolsAndNotificationsOp();
        if (ops.length > 0) return ops;
      }

      // 3c. Explicit anaphoric creation ("Crie pra mim isso por favor" / "Aplica essa grade")
      // referencing explicitly timed blocks listed in the previous assistant message
      const explicitAnaphoricCreate =
        /\b(cri[ae]\w*|adicion\w*|aplic\w*|salv\w*|pode\s+criar|faz\s+isso)\b/.test(normPrompt) &&
        !/\b(aprov\w*\s+missoes\s+no\s+meta)\b/.test(normPrompt);
      if (explicitAnaphoricCreate) {
        for (let i = history.length - 1; i >= Math.max(0, history.length - 12); i--) {
          const msg = history[i];
          if (msg.role !== 'assistant') continue;
          const extractedBlocks = extractExplicitTimedBlocksFromPriorTurn(
            msg.content,
            state.attributes,
            todayStr,
          );
          if (extractedBlocks.length > 0) {
            return [
              {
                tipo: 'adicionar_missoes',
                motivo: 'Criar blocos do plano anterior solicitado na conversa',
                missoes: extractedBlocks,
              },
            ];
          }
        }
      }
    }
  }

  if (!isPureCalendarRequest) {
    const synthesized = synthesizeMissingMultiIntentCreates(userPrompt, state, todayStr, []);
    if (synthesized.length > 0) return synthesized;
  }

  return [];
}

export type OrionIntent = 'ADVISORY_SUGGESTION' | 'READ_QUERY' | 'MUTATION_ACTION';

export function classifyOrionIntent(userText: string): OrionIntent {
  const norm = normalizeKey(userText || '');
  if (!norm) return 'MUTATION_ACTION';

  const hasExplicitMutationVerb =
    /\b(cri[ae]\w*|adicion\w*|inclu\w*|salv\w*|aprov\w*|aplic\w*|confirm\w*|faz\s+isso|faca\s+isso|exclu\w*|apag\w*|limp\w*|remov\w*|delet\w*|deduplic\w*|zerar|reset\w*|mud\w*|alter\w*|edit\w*|troc\w*|remarc\w*|reagend\w*|conclu\w*|finaliz\w*|marca\w*\s+.*feit\w*|joga\w*|espelh\w*|sincroniz\w*|substitu\w*|refaz\w*|recri\w*|envi\w*|mand\w*)\b/.test(
      norm,
    );

  const hasAdvisorySignal =
    /\b(suger\w*|sugest\w*|recomen\w*|ideia\w*|roteir\w*|plano\b|planej\w*|trilha|explic\w*|ensin\w*|como\s+funciona|diferenc\w*\s+entre|melhores\s+praticas|boas\s+praticas|o\s+que\s+(?:e|sao|estudar)|compar\w*|resumo\s+sobre|dica\w*|aprofund\w*|roadmap)\b/.test(
      norm,
    );

  if (hasAdvisorySignal && !hasExplicitMutationVerb) {
    return 'ADVISORY_SUGGESTION';
  }

  const hasReadQuerySignal =
    /\b(quais|olh\w*|veja|ver\s+(?:minha|meu|os|as)|mostr\w*|list\w*|consult\w*|quant\w*|como\s+esta|resumo\s+(?:da|do|de)|pesquis\w*|busqu\w*|procur\w*)\b/.test(
      norm,
    );

  if (hasReadQuerySignal && !hasExplicitMutationVerb) {
    return 'READ_QUERY';
  }

  return 'MUTATION_ACTION';
}

export function isGenericPlaceholderBlockTitle(title: string): boolean {
  const norm = normalizeKey(title || '');
  return /^bloco(?:\s+de)?\s+(?:foco|estudo|trabalho)\s*\d*$/.test(norm);
}

/**
 * Extracts concrete timed schedule blocks from an Orion advisory/planning reply
 * (e.g., "- 23:50 - 00:40 (50 min): Foco GitHub — Arquitetura..."), preserving
 * exact overnight dates (00:00-05:59 -> tomorrowIso when local time >= 20:00),
 * focus vs break classification, and Projetos/Saúde categories.
 */
export function extractProposedBlocksFromScheduleProse(params: {
  replyText: string;
  todayDate: string;
  currentTime?: string;
  userPrompt?: string;
}): ProposedBlock[] {
  const { replyText, todayDate, currentTime, userPrompt } = params;
  if (!replyText || !replyText.trim()) return [];

  const lines = replyText.split(/\r?\n/);
  const blocks: ProposedBlock[] = [];
  const seen = new Set<string>();
  const promptMentionsDev =
    /\b(github|repo|reposit[oó]rio|c[oó]digo|projeto|projetos|saas|api|app|dev|mvp|antigravity|cursor|copilot)\b/i.test(
      `${userPrompt || ''} ${replyText}`,
    );

  // Determine whether the schedule starts in late evening (>= 20:00) so post-midnight blocks roll to tomorrow
  const effectiveNow =
    currentTime ||
    (() => {
      const m = replyText.match(/\b(2[0-3]):[0-5]\d\b/);
      return m ? m[0] : undefined;
    })();

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const match = trimmed.match(
      /^(?:[-*•]|\d+[.)])?\s*(?:\*{1,2})?(\d{1,2}:\d{2})\s*(?:[-–—]|às|as|a)\s*(\d{1,2}:\d{2})(?:\*{1,2})?\s*(?:\((\d{1,3})\s*min(?:utos?)?\))?\s*(?:\*{1,2})?\s*[:|—–-]\s*(.+)$/i,
    );
    if (!match) continue;

    const startTime = match[1].padStart(5, '0');
    const endTime = match[2].padStart(5, '0');
    const [sh, sm] = startTime.split(':').map(Number);
    const [eh, em] = endTime.split(':').map(Number);
    if (sh > 23 || sm > 59 || eh > 23 || em > 59) continue;

    let durationMinutes = match[3] ? Number(match[3]) : eh * 60 + em - (sh * 60 + sm);
    if (durationMinutes <= 0) durationMinutes += 24 * 60;
    durationMinutes = Math.max(5, Math.min(240, durationMinutes));

    const explicitCategoryMatch = match[4].match(/\(\s*categoria\s*:\s*([^)]+)\)\s*$/i);
    const explicitCategory = explicitCategoryMatch?.[1]?.replace(/\*{1,2}|_/g, '').trim();
    const rawBody = match[4]
      .replace(/\(\s*categoria\s*:\s*[^)]+\)\s*$/i, '')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\*{1,2}|_/g, '')
      .trim();

    const cleanTitle = cleanMissionTitle(rawBody);
    if (!cleanTitle || cleanTitle.length < 4 || isGenericPlaceholderBlockTitle(cleanTitle)) {
      continue;
    }

    const normTitle = normalizeKey(cleanTitle);
    const isNonFocus =
      /\b(pausa|hidrat\w*|agua|skincare|pele|espinh\w*|alongamento|descanso|encerramento|fechamento|preparo\s+para\s+dormir|lavar\s+o\s+rosto|dormir)\b/i.test(
        normTitle,
      );
    const isFocus = !isNonFocus;
    const date = resolveEffectiveMissionDateForTime({
      targetTime: startTime,
      todayDate,
      currentTime: effectiveNow,
    });
    const dedupKey = `${date}|${startTime}|${normTitle}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const category = explicitCategory
      ? explicitCategory
      : isNonFocus
        ? 'Saúde'
        : promptMentionsDev ||
            /\b(github|repo|mvp|arquitetura|core|api|cli|mcp|hook|push|commit|projeto|saas|backend|frontend|testes|deploy|dev|foco\s+github)\b/i.test(
              normTitle,
            )
          ? 'Projetos'
          : 'Estudo';

    blocks.push({
      title: cleanTitle,
      date,
      startTime,
      durationMinutes,
      category,
      isFocus,
      notificationMinutes: isFocus ? 10 : 5,
    });
  }

  return blocks.slice(0, 12);
}

export function proposedBlocksToSuggestedMissions(
  blocks: readonly ProposedBlock[] | undefined,
  attributes: Attribute[],
  todayStr: string,
): SuggestedMission[] {
  if (!Array.isArray(blocks) || blocks.length === 0) return [];
  const existingAttrNames = new Map(
    attributes.map((a) => [normalizeKey(a.name), a.name]),
  );
  return blocks
    .filter((b) => Boolean(b?.title?.trim()) && /^\d{2}:\d{2}$/.test(b?.startTime || ''))
    .map((block) => {
      const title = cleanMissionTitle(block.title) || block.title.trim();
      const duracaoMin = Math.max(5, Math.min(240, Math.round(block.durationMinutes || 50)));
      const diff = duracaoMin <= 20 ? 'P' : duracaoMin <= 40 ? 'M' : 'G';
      const cfg = DIFFICULTY_DEFAULTS[diff];
      const matchedAttr =
        existingAttrNames.get(normalizeKey(block.category || '')) ||
        inferAttributeNameFromText(`${title} ${block.category || ''}`, attributes);
      const hasNotif =
        typeof block.notificationMinutes === 'number' && block.notificationMinutes >= 0;
      return {
        titulo: title,
        atributo: matchedAttr,
        data: /^\d{4}-\d{2}-\d{2}$/.test(block.date || '') ? block.date : todayStr,
        horario: block.startTime,
        duracaoMin,
        xp: cfg.xp,
        moedas: cfg.coins,
        prioridade: Boolean(block.isFocus),
        ...(hasNotif
          ? {
              notificationSymbol: '🔔',
              notificationMinutes: block.notificationMinutes,
            }
          : {}),
      };
    });
}

const NON_MISSION_HEADING_RE =
  /\b(sugestoes\s+reais|impacto\s*[x×]\s*esforco|por\s+que\b|grade\s+da\s+madrugada|proposta\s+de\s+grade|proximos\s+passos|atualizar\s+o\s+readme|melhorar\s+o\s+readme|evoluir\s+o\b|opcao\s*\d|opcoes\s+para|fontes\s+consultadas|resumo\s+do\s+plano)\b/i;

export function extractSuggestedMissionsFromReply(
  replyText: string,
  attributes: Attribute[],
  todayStr: string,
  targetDate?: string,
  userPromptHint?: string,
): SuggestedMission[] {
  const resolvedDate =
    targetDate ||
    resolveDateMention(userPromptHint || '', todayStr) ||
    resolveDateMention(replyText || '', todayStr) ||
    todayStr;

  const timed = extractExplicitTimedBlocksFromPriorTurn(
    replyText,
    attributes,
    todayStr,
    resolvedDate,
  );
  if (timed.length > 0) return timed;

  const normHint = normalizeKey(`${userPromptHint || ''} ${replyText || ''}`);
  const baseHour = /\bmanha\b/.test(normHint)
    ? 9
    : /\bnoite\b/.test(normHint)
      ? 19
      : 14;

  const extracted: SuggestedMission[] = [];
  const seen = new Set<string>();
  const lines = (replyText || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  for (const line of lines) {
    const headingOrBullet = line.match(
      /^(?:#{2,4}\s+|(?:[-*•]|\d+[.)])\s+)(?:\*{1,2})?(?:bloco\s*\d+\s*[:—-]\s*)?(.+)$/i,
    );
    if (!headingOrBullet) continue;
    const rawContent = headingOrBullet[1].trim();
    if (!rawContent || rawContent.endsWith(':') || rawContent.endsWith('?')) continue;

    // Skip sub-bullets like "- Subtópicos:" or "- Prática:" and prose/analysis headings
    const normHead = normalizeKey(rawContent);
    if (
      /^(subtopicos?|pratica|entrega|mini-?entrega|objetivo|horario|duracao|pausa|fonte|fontes|referencia|observac)/.test(
        normHead,
      ) ||
      NON_MISSION_HEADING_RE.test(normHead)
    ) {
      continue;
    }

    const durMatch = rawContent.match(/\b(\d{2,3})\s*(?:min(?:utos?)?|m)\b/i);
    const duracaoMin = durMatch
      ? Math.max(15, Math.min(240, Number(durMatch[1])))
      : 50;

    const titleCandidate = cleanMissionTitle(
      rawContent
        .replace(/\*\*[^*]*\*\*/g, (m) => m.replace(/\*\*/g, ''))
        .replace(/\([^)]*\d{2,3}\s*min[^)]*\)/gi, ''),
    );

    if (
      !titleCandidate ||
      titleCandidate.length < 5 ||
      titleCandidate.length > 110 ||
      METADATA_ONLY_TITLE_RE.test(normalizeKey(titleCandidate)) ||
      NON_MISSION_HEADING_RE.test(normalizeKey(titleCandidate))
    ) {
      continue;
    }

    const key = normalizeKey(titleCandidate);
    if (seen.has(key)) continue;
    seen.add(key);

    const hour = Math.min(23, baseHour + extracted.length);
    const horario = `${String(hour).padStart(2, '0')}:00`;
    const diff = duracaoMin <= 20 ? 'P' : duracaoMin <= 40 ? 'M' : 'G';
    const cfg = DIFFICULTY_DEFAULTS[diff];

    extracted.push({
      titulo: titleCandidate,
      atributo: inferAttributeNameFromText(titleCandidate, attributes),
      data: resolvedDate,
      horario,
      duracaoMin,
      xp: cfg.xp,
      moedas: cfg.coins,
      prioridade: false,
    });

    if (extracted.length >= 6) break;
  }

  return extracted;
}

/**
 * Code-Enforced Truth Contract between Orion's text reply (`rawResponseText`) and the real
 * executed/queued action payload. Prevents Orion from claiming a popup opened when changes were
 * auto-applied or when no payload exists, and prevents false past-tense mutation claims on empty payloads.
 */
export function enforceOrionResponseTruthContract(params: {
  rawResponseText: string;
  appliedActions: readonly unknown[];
  queuedModals: readonly { kind: string; details?: readonly unknown[] }[];
  hasConnectCard: boolean;
  noActionResponse?: string;
  intent?: OrionIntent;
  ledgerOperations?: readonly AppMutationOperation[];
}): string {
  const {
    rawResponseText,
    appliedActions,
    queuedModals,
    hasConnectCard,
    noActionResponse,
    intent = 'MUTATION_ACTION',
    ledgerOperations,
  } = params;

  const raw = removePhantomAppActionLines(rawResponseText);
  const hasAppliedActions = appliedActions.length > 0;
  const queuedKinds = new Set(queuedModals.map((modal) => modal.kind));
  const hasPendingAppPopup = queuedKinds.has('app');
  const hasPendingCalendarPopup = queuedKinds.has('calendar');
  const hasAnyQueuedModal = queuedModals.length > 0;
  const cleanFalsePopupClaims = (text: string) =>
    text
      .replace(
        /(?:^|\n)[^\n]*(?:pop-?up|modal|confirme(?:\s+(?:a|as|o|os|a remo[cç][aã]o|as altera[cç][oõ]es))?|toque no bot[aã]o abaixo|aguardando sua confirma[cç][aã]o|permitir uma vez)[^\n]*/gi,
        '',
      )
      .trim();

  const buildLedgerGroundedFallback = (): string => {
    const parts: string[] = [];
    if (ledgerOperations && ledgerOperations.length > 0) {
      const deletedCount = ledgerOperations.reduce(
        (sum, op) =>
          sum +
          (op.tipo === 'excluir_missoes'
            ? op.ids?.length ?? 0
            : op.tipo === 'excluir_habitos'
              ? op.ids?.length ?? 0
              : 0),
        0,
      );
      const createdMissionTitles = ledgerOperations.flatMap((op) =>
        op.tipo === 'adicionar_missoes' ? (op.missoes || []).map((m) => m.titulo) : [],
      );
      const createdHabitTitles = ledgerOperations.flatMap((op) =>
        op.tipo === 'adicionar_habitos' ? (op.habitos || []).map((h) => h.titulo) : [],
      );
      if (deletedCount > 0) {
        parts.push(
          `remover ${deletedCount} ${deletedCount === 1 ? 'item' : 'itens'} no App META`,
        );
      }
      if (createdMissionTitles.length > 0) {
        parts.push(
          `criar ${createdMissionTitles.length} ${createdMissionTitles.length === 1 ? 'missão' : 'missões'} (${createdMissionTitles.slice(0, 4).join(', ')})`,
        );
      }
      if (createdHabitTitles.length > 0) {
        parts.push(
          `criar ${createdHabitTitles.length} ${createdHabitTitles.length === 1 ? 'hábito' : 'hábitos'} (${createdHabitTitles.slice(0, 3).join(', ')})`,
        );
      }
    }

    if (hasAppliedActions && !hasAnyQueuedModal) {
      return `Pronto! Apliquei no seu App META: ${appliedActions.join(' · ')}.`;
    }
    if (parts.length > 0) {
      return `Preparei apenas as ações validadas no App META: ${parts.join(' e ')}. Confirme no pop-up para aplicar.`;
    }
    if (hasPendingCalendarPopup && !hasPendingAppPopup) {
      return 'Preparei a solicitação do Google Calendar. Confirme no pop-up para aplicar.';
    }
    return 'Preparei apenas as alterações validadas. Confirme no pop-up para aplicar.';
  };

  const hasUngroundedPartialLedgerClaim = (text: string): boolean => {
    if (!ledgerOperations) return false;
    const norm = normalizeKey(text);
    const hasLedgerCreate = ledgerOperations.some(
      (op) =>
        (op.tipo === 'adicionar_missoes' && (op.missoes?.length ?? 0) > 0) ||
        (op.tipo === 'adicionar_habitos' && (op.habitos?.length ?? 0) > 0),
    );
    const hasLedgerDelete = ledgerOperations.some(
      (op) =>
        (op.tipo === 'excluir_missoes' && (op.ids?.length ?? 0) > 0) ||
        (op.tipo === 'excluir_habitos' && (op.ids?.length ?? 0) > 0) ||
        [
          'limpar_missoes',
          'limpar_tudo_rotina',
          'limpar_habitos',
          'limpar_recompensas',
          'limpar_foco',
          'limpar_revisoes',
        ].includes(op.tipo),
    );

    const claimsConcreteCreation =
      /\b(criei|adicionei|agendei|coloquei|inseri|cadastrei|configurei|ja\s+criei|ja\s+adicionei|ja\s+agendei)\b/.test(
        norm,
      ) &&
      /\b(foco|hidratac|lembret|missao|missoes|bloco|blocos|habito|habitos|notificac|rotina)\b/.test(
        norm,
      );
    if (claimsConcreteCreation && !hasLedgerCreate && !hasPendingCalendarPopup) {
      return true;
    }

    const claimsConcreteDeletion =
      /\b(exclui|apaguei|removi|limpei|ja\s+exclui|ja\s+removi)\b/.test(norm) &&
      /\b(atrasad|rotina|missao|missoes|habito|habitos|bloco|blocos)\b/.test(norm);
    const hasAppliedDelete = appliedActions.some(
      (action) =>
        typeof action === 'string' &&
        /\b(removeu|excluiu|limpou)\s+\d+\b/.test(normalizeKey(action)),
    );
    if (
      claimsConcreteDeletion &&
      (!hasLedgerDelete || (hasAppliedActions && !hasAppliedDelete)) &&
      !hasPendingCalendarPopup
    ) {
      return true;
    }

    return false;
  };

  if (!raw) {
    return hasAppliedActions
      ? 'Pronto! Apliquei as alterações diretamente no seu App META (confira os detalhes no card acima).'
      : 'Pronto! Como posso ajudar na sua rotina agora?';
  }

  const rawNormText = normalizeKey(raw);
  const isServerNoActionPlaceholder =
    /^ainda nao consegui (?:validar|identificar) uma acao concreta\b/.test(rawNormText);
  if (isServerNoActionPlaceholder && (hasAppliedActions || hasAnyQueuedModal)) {
    if (hasAppliedActions && !hasAnyQueuedModal) {
      return `Pronto! Apliquei no seu App META: ${appliedActions.join(' · ')}.`;
    }
    if (hasAppliedActions && hasPendingCalendarPopup) {
      return `Pronto! Apliquei no seu App META (${appliedActions.join(' · ')}) e preparei o espelhamento no Google Calendar. Confirme no pop-up para sincronizar.`;
    }
    if (hasPendingCalendarPopup && !hasPendingAppPopup) {
      return 'Preparei a solicitação do Google Calendar. Confirme no pop-up para aplicar.';
    }
    if (hasPendingAppPopup && hasPendingCalendarPopup) {
      return 'Preparei as alterações no App META e no Google Calendar. Confirme no pop-up para continuar.';
    }
    return 'Preparei as alterações solicitadas. Confirme no pop-up para aplicar.';
  }

  const sealPhantomCardClaims = (text: string): string => {
    if (!text) return text;
    const cleaned = sanitizeUnbalancedMarkdownBold(
      text
        .replace(/\(\s*aplicad[ao]\s+no\s+(?:app\s+)?meta[^)]*\)/gi, '(Proposta para o META)')
        .replace(PHANTOM_APPLIED_IN_META_SENTENCE_RE, '')
        .replace(/\n{3,}/g, '\n\n')
        .replace(/[ \t]{2,}/g, ' ')
        .trim(),
    );

    if (cleaned === sanitizeUnbalancedMarkdownBold(text.trim())) return cleaned;
    if (!cleaned) {
      return 'Montei a sugestão acima. Quer que eu adicione esse plano como missões na sua grade?';
    }
    if (!/\?\s*$/.test(cleaned)) {
      return `${cleaned}\n\nQuer que eu adicione esse plano como missões na sua grade?`;
    }
    return cleaned;
  };

  // Advisory & Read-only modes NEVER get overwritten with "Ainda não consegui validar uma ação concreta..."
  if (
    (intent === 'ADVISORY_SUGGESTION' || intent === 'READ_QUERY') &&
    !hasAppliedActions &&
    !hasAnyQueuedModal
  ) {
    const cleanedAdvisory = sealPhantomCardClaims(cleanFalsePopupClaims(raw));
    return cleanedAdvisory || raw;
  }

  const hasFalseCalendarPreparationClaim =
    /\b(preparei|preparemos|montei|organizei)\s+(?:o\s+)?espelhamento\b|\bespelhamento\s+(?:foi\s+)?preparad[oa]\b/.test(
      rawNormText,
    ) &&
    /\b(google calendar|calendario|agenda)\b/.test(rawNormText);
  if (hasFalseCalendarPreparationClaim && !hasPendingCalendarPopup) {
    return 'Ainda não consegui preparar uma ação válida para o Google Calendar. Diga quais missões e datas deseja espelhar para eu montar a solicitação de permissão.';
  }

  // Case 1: Non-destructive App META operations were applied immediately (no popup needed for App META)
  if (hasAppliedActions && !hasAnyQueuedModal) {
    if (hasUngroundedPartialLedgerClaim(raw)) {
      return buildLedgerGroundedFallback();
    }
    const cleaned = cleanFalsePopupClaims(raw);
    if (cleaned.length > 0) return cleaned;
    return appliedActions.length > 0
      ? `Pronto! Apliquei no seu App META: ${appliedActions.join(' · ')}.`
      : 'Pronto! Apliquei as alterações diretamente no seu App META.';
  }

  if (!hasAppliedActions && !hasAnyQueuedModal) {
    const withoutPopupMentions = sealPhantomCardClaims(cleanFalsePopupClaims(raw));
    const normText = normalizeKey(withoutPopupMentions);
    if (noActionResponse) return noActionResponse;
    const hasFalseMutationClaim =
      /\b(preparei|preparamos|montei|organizei|exclui|excluí|apaguei|limpei|removi|criei|adicionei|atualizei|reagendei|conclui|concluí|foram\s+(?:atualizad|criad|excluid|aplicad|adicionad)[ao]s)\b/.test(
        normText,
      ) &&
      /\b(missao|missoes|evento|eventos|agenda|rotina|habito|habitos|acao|alterac|remoc|exclus|criac|calendar|calendario|bloco|blocos)\b/.test(
        normText,
      );
    const hasStructuredPlan =
      extractSuggestedMissionsFromReply(withoutPopupMentions, [], new Date().toISOString().slice(0, 10)).length > 0;
    if (hasStructuredPlan) {
      return withoutPopupMentions || raw;
    }
    if (hasFalseMutationClaim || raw !== withoutPopupMentions) {
      return noActionResponse ||
        (hasConnectCard
          ? 'Preciso confirmar o acesso necessário antes de preparar essa ação.'
          : withoutPopupMentions ||
            'Ainda não consegui identificar uma ação válida para executar. Pode especificar quais itens deseja alterar?');
    }

    return withoutPopupMentions || raw;
  }

  if (hasUngroundedPartialLedgerClaim(raw)) {
    return buildLedgerGroundedFallback();
  }

  return raw;
}

export function enforceCanonicalTodayDateInProse(text: string, todayIso: string): string {
  if (!text || !/^\d{4}-\d{2}-\d{2}$/.test(todayIso)) return text;
  const [yyyy, mm, dd] = todayIso.split('-');
  const todayPtBr = `${dd}/${mm}/${yyyy}`;
  return text
    .replace(
      /(\b(?:de\s+)?hoje)\s*\(\s*(?:\d{2}\/\d{2}(?:\/\d{4})?|\d{4}-\d{2}-\d{2})\s*\)/gi,
      `$1 (${todayPtBr})`,
    )
    .replace(
      /(\b(?:de\s+)?hoje)\s*,\s*(?:\d{2}\/\d{2}\/\d{4}|\d{4}-\d{2}-\d{2})\b/gi,
      `$1, ${todayPtBr}`,
    );
}

export function buildUndoAppOperations(
  previousMissions: readonly Mission[],
  currentMissions: readonly Mission[],
  attributes: readonly Attribute[],
): AppMutationOperation[] {
  const prevById = new Map(previousMissions.map((m) => [m.id, m]));
  const currById = new Map(currentMissions.map((m) => [m.id, m]));
  const attrNameById = new Map(attributes.map((a) => [a.id, a.name]));
  const ops: AppMutationOperation[] = [];

  const toDelete = currentMissions.filter((m) => !prevById.has(m.id));
  if (toDelete.length > 0) {
    ops.push({
      tipo: 'excluir_missoes',
      ids: toDelete.map((m) => m.id),
      titulos: toDelete.map((m) => m.title),
      motivo: 'Desfazer criação de missões do Orion',
    });
  }

  const toRestore = previousMissions.filter((m) => !currById.has(m.id));
  if (toRestore.length > 0) {
    ops.push({
      tipo: 'adicionar_missoes',
      motivo: 'Restaurar missões removidas pelo Orion',
      missoes: toRestore.map((m) => ({
        titulo: m.title,
        atributo: attrNameById.get(m.attributeId) || attributes[0]?.name || 'Geral',
        data: m.date,
        horario: m.time || '19:00',
        duracaoMin: m.durationMin || 45,
        xp: m.xp,
        moedas: m.coins,
        prioridade: m.priority,
        notas: m.notes,
      })),
    });
  }

  const edits: NonNullable<AppMutationOperation['edicoesMissoes']> = [];
  for (const prev of previousMissions) {
    const curr = currById.get(prev.id);
    if (!curr) continue;
    if (
      prev.title !== curr.title ||
      prev.date !== curr.date ||
      prev.time !== curr.time ||
      prev.durationMin !== curr.durationMin ||
      prev.priority !== curr.priority
    ) {
      edits.push({
        missionId: prev.id,
        tituloAtual: curr.title,
        novoTitulo: prev.title,
        novaData: prev.date,
        novoHorario: prev.time || '19:00',
        novaDuracaoMin: prev.durationMin,
        prioridade: prev.priority,
      });
    }
  }
  if (edits.length > 0) {
    ops.push({
      tipo: 'editar_missoes',
      motivo: 'Restaurar horários/detalhes anteriores das missões',
      edicoesMissoes: edits,
    });
  }

  return ops;
}

export function inferNotificationSymbolForMission(title: string): string {
  const norm = normalizeKey(title);
  if (/\b(dormir|sono|descans|deitar|relax\w*)\b/.test(norm)) return '☾';
  if (/\b(github|foco|deep\s*work|arquitetura)\b/.test(norm)) return '✦';
  if (/\b(codigo|code|program\w*|dev|api|app|bug|deploy|refactor\w*)\b/.test(norm)) return '</>';
  if (/\b(calistenia|treino|academia|exerci\w*|corrida|caminh\w*|along\w*|saude|yoga)\b/.test(norm)) {
    return '🏋️';
  }
  if (/\b(estud\w*|leit\w*|ler|livro|ingles|curso|aula|revis\w*|prova|faculd\w*)\b/.test(norm)) {
    return '📚';
  }
  if (/\b(prospec\w*|negocio|client\w*|venda\w*|lead\w*|freelance|reuniao|meta)\b/.test(norm)) {
    return '🎯';
  }
  if (/\b(sprint|energia|rapido|turbo)\b/.test(norm)) return '⚡';
  if (/\b(habito|disciplina|agua|hidrat\w*)\b/.test(norm)) return '🔥';
  if (/\b(jogo|game|roblox|lazer|irma|irmao|filme|serie)\b/.test(norm)) return '🎮';
  if (/\b(pausa|cafe|almoco|lanche|jantar)\b/.test(norm)) return '☕';
  return '🔔';
}

