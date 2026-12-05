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
  OrionTraceStep,
  Reward,
  SuggestedMission,
} from '../types/meta';
import {
  isMissionOverdue,
  toggleMissionCompletionInState,
} from './metaEngine';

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

function normalizeKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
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
  item: SuggestedMission,
  attributes: Attribute[],
  todayStr: string,
  idx: number,
): Mission {
  const duration = Math.max(15, Math.min(90, Math.round(item.duracaoMin || 30)));
  const difficulty = duration <= 20 ? 'P' : duration <= 40 ? 'M' : 'G';
  const cfg = DIFFICULTY_DEFAULTS[difficulty];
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
    reminder: true,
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
    freeWindows: [...prevState.freeWindows],
    focusSessions: [...prevState.focusSessions],
    blockedDistractions: [...prevState.blockedDistractions],
    sundayReviews: [...prevState.sundayReviews],
  };

  const traceSteps: OrionTraceStep[] = [];
  const summaryLines: string[] = [];
  let changedCount = 0;

  operations.forEach((op, opIdx) => {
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
        };
        const title =
          removed.length > 0
            ? `Removeu ${removed.length} ${removed.length === 1 ? 'missão' : 'missões'} (${labelMap[escopo] || escopo})`
            : `Nenhuma missão encontrada em ${labelMap[escopo] || escopo}`;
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

      case 'excluir_missoes': {
        const idSet = new Set((op.ids || []).filter(Boolean));
        const titleNorms = (op.titulos || []).map(normalizeKey).filter(Boolean);
        const removed: Mission[] = [];
        const kept: Mission[] = [];

        state.missions.forEach((m) => {
          const matchesId = idSet.has(m.id);
          const normTitle = normalizeKey(m.title);
          const matchesTitle = titleNorms.some(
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

        state = {
          ...state,
          missions: state.missions.map((m) => {
            const normTitle = normalizeKey(m.title);
            const match = edits.find((e) => {
              if (e.missionId && e.missionId === m.id) return true;
              const targetNorm = normalizeKey(e.tituloAtual || '');
              return (
                targetNorm.length > 0 &&
                (normTitle === targetNorm || normTitle.includes(targetNorm) || targetNorm.includes(normTitle))
              );
            });
            if (!match) return m;

            const nextDuration =
              typeof match.novaDuracaoMin === 'number' && match.novaDuracaoMin >= 10
                ? Math.max(15, Math.min(90, Math.round(match.novaDuracaoMin)))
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

            const changeDesc = [
              match.novaData && match.novaData !== m.date ? `${m.date} → ${nextDate}` : null,
              match.novoHorario && match.novoHorario !== m.time ? `${m.time || 'livre'} → ${nextTime}` : null,
              match.novaDuracaoMin && nextDuration !== m.durationMin ? `${nextDuration} min` : null,
              match.novoTitulo && nextTitle !== m.title ? `Renomeada para "${nextTitle}"` : null,
            ]
              .filter(Boolean)
              .join(' · ');

            editedSummaries.push(`${m.title}${changeDesc ? ` (${changeDesc})` : ''}`);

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
            detail: op.motivo || 'Horários e detalhes da rotina ajustados.',
            items: editedSummaries,
            status: 'done',
          });
        }
        break;
      }

      case 'adicionar_missoes': {
        const rawList = Array.isArray(op.missoes) ? op.missoes.filter((m) => m && m.titulo) : [];
        if (rawList.length === 0) break;
        const created = rawList.map((item, idx) =>
          mapSuggestedMission(item, state.attributes, todayStr, idx),
        );
        state = {
          ...state,
          missions: [...created, ...state.missions],
          aiDeviationDismissedDate: todayStr,
        };
        changedCount += created.length;
        const title = `Criou ${created.length} ${created.length === 1 ? 'missão' : 'missões'} na rotina`;
        summaryLines.push(title);
        traceSteps.push({
          id: stepId,
          kind: 'tool',
          title,
          detail: op.motivo,
          items: created.map((m) => `${m.title} · ${m.date} às ${m.time} (${m.durationMin} min)`),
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
        const created: Habit[] = raw.map((h, idx) => {
          const attrId = resolveAttributeId(state.attributes, h.atributo);
          const attr = state.attributes.find((a) => a.id === attrId);
          return {
            id: makeEntityId('h-orion', idx),
            title: String(h.titulo).trim().slice(0, 100),
            attributeId: attrId,
            color: h.cor && VALID_COLORS.includes(h.cor) ? h.cor : attr?.color || 'sage',
            icon: h.icone && VALID_ICONS.includes(h.icone) ? h.icone : attr?.icon || 'sparkles',
            completedDates: [],
          };
        });
        state = { ...state, habits: [...created, ...state.habits] };
        changedCount += created.length;
        const title = `Adicionou ${created.length} ${created.length === 1 ? 'hábito diário' : 'hábitos diários'}`;
        summaryLines.push(title);
        traceSteps.push({
          id: stepId,
          kind: 'tool',
          title,
          items: created.map((h) => h.title),
          status: 'done',
        });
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
    }
  });

  return { nextState: state, traceSteps, summaryLines, changedCount };
}

export interface AppPermissionDetail {
  actionLabel: 'Criar' | 'Editar' | 'Excluir';
  title: string;
  subtitle: string;
  isDelete: boolean;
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
        const affected = state.missions.filter((m) => {
          if (escopo === 'pendentes') return !m.completed;
          if (escopo === 'concluidas') return m.completed;
          if (escopo === 'atrasadas') return isMissionOverdue(m, todayStr);
          return true;
        });
        const label =
          escopo === 'pendentes'
            ? 'missões pendentes'
            : escopo === 'concluidas'
              ? 'missões concluídas'
              : escopo === 'atrasadas'
                ? 'missões atrasadas'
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

      case 'excluir_missoes': {
        const idSet = new Set((op.ids || []).filter(Boolean));
        const titleNorms = (op.titulos || []).map(normalizeKey).filter(Boolean);
        const matched = state.missions.filter(
          (m) =>
            idSet.has(m.id) ||
            titleNorms.some((t) => normalizeKey(m.title).includes(t) || t.includes(normalizeKey(m.title))),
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
          const changes = [
            ed.novoTitulo ? `Título: ${ed.novoTitulo}` : null,
            ed.novaData ? `Data: ${ed.novaData}` : null,
            ed.novoHorario ? `Horário: ${ed.novoHorario}` : null,
            ed.novaDuracaoMin ? `${ed.novaDuracaoMin} min` : null,
          ]
            .filter(Boolean)
            .join(' · ');
          details.push({
            actionLabel: 'Editar',
            title: ed.tituloAtual,
            subtitle: changes || ed.motivo || op.motivo || 'Reorganizar missão na rotina',
            isDelete: false,
          });
        });
        break;
      }

      case 'adicionar_missoes': {
        (op.missoes || []).forEach((m) => {
          details.push({
            actionLabel: 'Criar',
            title: m.titulo,
            subtitle: `${m.atributo} · ${m.data} às ${m.horario} · ${m.duracaoMin} min`,
            isDelete: false,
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

      case 'atualizar_janelas': {
        details.push({
          actionLabel: 'Editar',
          title: 'Atualizar janelas livres da semana',
          subtitle: op.motivo || `${(op.janelas || []).length} dias ajustados`,
          isDelete: false,
        });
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
            : mode === 'grill_me'
              ? 'Mapeando seus horários livres, memória e rotina atual para o Grill-Me.'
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
  'excluir_missoes',
  'adicionar_missoes',
  'editar_missoes',
  'concluir_missoes',
  'limpar_habitos',
  'excluir_habitos',
  'adicionar_habitos',
  'excluir_atributos',
  'adicionar_atributos',
  'limpar_foco',
  'limpar_recompensas',
  'excluir_recompensas',
  'adicionar_recompensas',
  'atualizar_janelas',
  'limpar_revisoes',
  'limpar_tudo_rotina',
]);

function parseDayMonthToISO(dayStr: string, monthStr: string, todayStr: string): string {
  const day = Number(dayStr);
  const month = Number(monthStr);
  if (!Number.isFinite(day) || !Number.isFinite(month) || day < 1 || day > 31 || month < 1 || month > 12) {
    return todayStr;
  }
  const [baseYearStr, baseMonthStr] = todayStr.split('-');
  let year = Number(baseYearStr) || new Date().getFullYear();
  const baseMonth = Number(baseMonthStr) || 1;
  // Handle year rollover in December -> January
  if (baseMonth >= 11 && month <= 2) {
    year += 1;
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(day)}`;
}

function inferAttributeNameFromText(text: string, attributes: Attribute[]): string {
  const norm = normalizeKey(text);
  const exact = attributes.find((a) => norm.includes(normalizeKey(a.name)));
  if (exact) return exact.name;
  if (/estud|curso|livro|leitura|engenharia|idioma|ingles|aula|revisao/.test(norm)) {
    return attributes.find((a) => /estud/.test(normalizeKey(a.name)))?.name || attributes[0]?.name || 'Estudo';
  }
  if (/saude|pausa|desconex|treino|academia|sono|caminh|medit|agua/.test(norm)) {
    return attributes.find((a) => /saud/.test(normalizeKey(a.name)))?.name || attributes[0]?.name || 'Saúde';
  }
  if (/negoci|client|venda|receita|financ|proposta/.test(norm)) {
    return attributes.find((a) => /negoc/.test(normalizeKey(a.name)))?.name || attributes[0]?.name || 'Negócio';
  }
  if (/codigo|deep work|arquitetura|projeto|app|sistema|dev|planej|semana/.test(norm)) {
    return attributes.find((a) => /projet/.test(normalizeKey(a.name)))?.name || attributes[0]?.name || 'Projetos';
  }
  return attributes[0]?.name || 'Geral';
}

function normalizeSuggestedMissionList(
  rawList: unknown,
  attributes: Attribute[],
  todayStr: string,
): SuggestedMission[] {
  if (!Array.isArray(rawList)) return [];
  const items: SuggestedMission[] = [];
  rawList.forEach((raw) => {
    if (!raw || typeof raw !== 'object') return;
    const rec = raw as Record<string, unknown>;
    const titulo = String(rec.titulo ?? rec.title ?? rec.nome ?? '').trim();
    if (!titulo) return;
    const duracaoRaw = Number(rec.duracaoMin ?? rec.durationMin ?? rec.duracao ?? 30);
    const duracaoMin = Number.isFinite(duracaoRaw) ? Math.max(15, Math.min(90, Math.round(duracaoRaw))) : 30;
    const difficulty = duracaoMin <= 20 ? 'P' : duracaoMin <= 40 ? 'M' : 'G';
    const cfg = DIFFICULTY_DEFAULTS[difficulty];
    const xpRaw = Number(rec.xp);
    const moedasRaw = Number(rec.moedas ?? rec.coins);
    const dataRaw = String(rec.data ?? rec.date ?? '').trim();
    const horarioRaw = String(rec.horario ?? rec.time ?? '').trim();
    const attrRaw = String(rec.atributo ?? rec.attribute ?? '').trim();

    items.push({
      titulo: titulo.slice(0, 140),
      atributo: attrRaw || inferAttributeNameFromText(titulo, attributes),
      data: /^\d{4}-\d{2}-\d{2}$/.test(dataRaw) ? dataRaw : todayStr,
      horario: /^\d{2}:\d{2}$/.test(horarioRaw) ? horarioRaw : '19:00',
      duracaoMin,
      xp: Number.isFinite(xpRaw) && xpRaw > 0 ? Math.round(xpRaw) : cfg.xp,
      moedas: Number.isFinite(moedasRaw) && moedasRaw > 0 ? Math.round(moedasRaw) : cfg.coins,
      prioridade: Boolean(rec.prioridade ?? rec.priority),
    });
  });
  return items;
}

/**
 * Extracts structured mission proposals from Orion's markdown bullet prose when
 * the model wrote the missions cleanly in text but forgot to populate `operacoesApp`.
 */
export function extractSuggestedMissionsFromMarkdown(
  markdownText: string,
  attributes: Attribute[],
  todayStr: string,
): SuggestedMission[] {
  if (!markdownText || !markdownText.trim()) return [];
  const lines = markdownText.split(/\r?\n/);
  const extracted: SuggestedMission[] = [];

  const stripDecor = (s: string) =>
    s
      .replace(/[*_`]/g, '')
      .replace(/^[\p{Emoji_Presentation}\p{Extended_Pictographic}\u2600-\u27BF\uFE0F\u200D\s]+/gu, '')
      .trim();
  const isMetaLabel = (s: string) =>
    /^(horario|data|atributo|recompensa|objetivo|motivo|cor|local|descricao|dica|lembrete|calendario|agenda)\s*:/i.test(
      normalizeKey(stripDecor(s)),
    );

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i].trim();
    if (!/^[-*•\d.)]+\s+/.test(rawLine)) continue;

    const stripped = rawLine.replace(/^[-*•\d.)]+\s+/, '').trim();
    // Skip detail sub-bullets (Horario:, Data:, Cor:, Atributo...) even when prefixed by emojis or bold
    if (isMetaLabel(stripped)) {
      continue;
    }

    // Collect up to 5 indented/follow-up sub-bullets for this item
    let combined = stripped;
    for (let j = i + 1; j < lines.length && j <= i + 5; j++) {
      const nextTrim = lines[j].trim();
      if (!nextTrim) break;
      const nextStripped = nextTrim.replace(/^[-*•]+\s+/, '').trim();
      if (
        isMetaLabel(nextStripped) ||
        /^\s{2,}[-*•]/.test(lines[j]) ||
        /^\*[^*]+\*$/.test(nextTrim)
      ) {
        combined += ' ' + nextTrim;
      } else {
        break;
      }
    }

    const timeMatch = combined.match(/(?:às|as|@|\b)\s*([01]?\d|2[0-3]):([0-5]\d)\b/i);
    const dateMatch =
      combined.match(/\b(\d{4}-\d{2}-\d{2})\b/) ||
      combined.match(/\b(\d{1,2})\/(\d{1,2})\b/);
    const durMatch = combined.match(/(\d{1,3})\s*(?:min|minutos?)\b/i);
    const xpMatch = combined.match(/\+?(\d{1,3})\s*XP\b/i);
    const coinsMatch = combined.match(/\+?(\d{1,3})\s*moedas?\b/i);
    const attrInlineMatch = combined.match(/Atributo:\s*([^|\n·]+)/i);

    // Require at least a time OR duration+XP cue so regular conversational bullets are never mistaken for missions
    if (!timeMatch && !(durMatch && (xpMatch || dateMatch))) {
      continue;
    }

    // Extract title cleanly from bold text or segment before first '(' or '|' or '—'
    let title = '';
    const boldMatch = stripped.match(/\*\*([^*]{3,120})\*\*/);
    if (boldMatch?.[1]) {
      title = boldMatch[1].trim();
    } else {
      title = stripped.split(/\s*(?:\(|\||—|–|\bàs\b)/i)[0].trim();
    }
    // Strip markdown bold & leading emojis/symbols cleanly
    title = stripDecor(title);
    const normTitle = normalizeKey(title);
    if (
      title.length < 3 ||
      /^(agora|por favor|clique|toque|voce|confirme)\b/i.test(normTitle) ||
      /^(horario|data|atributo|recompensa|objetivo|motivo|cor|local|descricao|lembrete):?$/i.test(normTitle)
    ) {
      continue;
    }

    const data = dateMatch
      ? dateMatch[0].includes('-')
        ? dateMatch[1]
        : parseDayMonthToISO(dateMatch[1], dateMatch[2], todayStr)
      : todayStr;
    const horario = timeMatch
      ? `${timeMatch[1].padStart(2, '0')}:${timeMatch[2]}`
      : '19:00';
    const duracaoMin = durMatch ? Math.max(15, Math.min(90, Number(durMatch[1]))) : 30;
    const difficulty = duracaoMin <= 20 ? 'P' : duracaoMin <= 40 ? 'M' : 'G';
    const cfg = DIFFICULTY_DEFAULTS[difficulty];
    const xp = xpMatch ? Math.max(10, Math.min(120, Number(xpMatch[1]))) : cfg.xp;
    const moedas = coinsMatch ? Math.max(5, Math.min(80, Number(coinsMatch[1]))) : cfg.coins;
    const atributo = attrInlineMatch?.[1]?.trim() || inferAttributeNameFromText(`${title} ${combined}`, attributes);

    extracted.push({
      titulo: title.slice(0, 140),
      atributo,
      data,
      horario,
      duracaoMin,
      xp,
      moedas,
    });
  }

  return extracted;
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
    return [{ ...raw, tipo: 'concluir_missoes' }];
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
  if ((t.includes('edit') || t.includes('reagend') || t.includes('atualiz') || t.includes('mover')) && (t.includes('miss') || t.includes('taref'))) {
    return [{ ...raw, tipo: 'editar_missoes' }];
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
  if (t.includes('foco') && (t.includes('limp') || t.includes('exclu') || t.includes('apag'))) {
    return [{ ...raw, tipo: 'limpar_foco', incluirDistracoes: raw.incluirDistracoes ?? true }];
  }
  if ((t.includes('recompens') || t.includes('loja')) && (t.includes('limp') || t.includes('exclu'))) {
    return [{ ...raw, tipo: 'limpar_recompensas' }];
  }
  return [];
}

/**
 * Normalizes LLM-produced `operacoesApp` AND guarantees deterministic fallbacks
 * for both deletions and mission/routine proposals (from legacy `acao`, markdown bullets,
 * or recent chat history) so the permission modal NEVER silently fails to appear.
 */
export function resolveAppOperationsWithFallback(
  rawOps: AppMutationOperation[] | undefined,
  userPrompt: string,
  aiResponseText: string,
  state: AppState,
  todayStr: string = new Date().toISOString().slice(0, 10),
  extraContext?: {
    legacyAction?: Omit<ChatActionPayload, 'aplicado' | 'recusado'> | null;
    conversationHistory?: ChatMessage[];
  },
): AppMutationOperation[] {
  const normalized: AppMutationOperation[] = [];
  if (Array.isArray(rawOps)) {
    rawOps.forEach((op) => {
      normalized.push(...normalizeRawAppOperation(op, state.attributes, todayStr));
    });
  }
  if (normalized.length > 0) return normalized;

  const normPrompt = normalizeKey(userPrompt);
  const normAi = normalizeKey(aiResponseText);

  const isPureCalendarRequest =
    /\b(google calendar|calendario)\b/.test(normPrompt) &&
    !/\b(aprov|adicion|cria|salv)\w*\s+(as\s+)?(miss|rotina|no meta|no app)\b/.test(normPrompt);

  // Fallback 1: Legacy `acao.tipo === 'adicionar_missoes'` without Google Calendar override -> open App META permission popup
  if (
    !isPureCalendarRequest &&
    extraContext?.legacyAction?.tipo === 'adicionar_missoes' &&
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

  // Fallback 2: Delete intent inference (original behavior)
  const hasDeleteIntent =
    /\b(exclu\w*|apag\w*|limp\w*|remov\w*|delet\w*|zerar|zero|reset\w*|tirar)\b/.test(normPrompt);
  if (hasDeleteIntent) {
    const mentionsMissions = /\b(miss\w*|objetiv\w*|taref\w*|bloc\w*)\b/.test(normPrompt);
    const mentionsHabits = /\b(habit\w*)\b/.test(normPrompt);
    const mentionsFocus = /\b(foco|distrac\w*)\b/.test(normPrompt);
    const mentionsRewards = /\b(recompens\w*|loja)\b/.test(normPrompt);
    const mentionsReviews = /\b(revis\w*)\b/.test(normPrompt);
    const mentionsRoutine = /\b(rotina|app|meta)\b/.test(normPrompt);
    const mentionsOnlyCalendar =
      /\b(google calendar|calendario|evento)\b/.test(normPrompt) &&
      !mentionsMissions &&
      !mentionsHabits &&
      !mentionsFocus &&
      !mentionsRewards &&
      !mentionsRoutine;

    if (!mentionsOnlyCalendar) {
      const wantsAll =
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
        if (
          inferred.length === 0 &&
          (mentionsRoutine || /limpeza|pop-?up de permissao|reset/.test(normAi))
        ) {
          inferred.push({
            tipo: 'limpar_tudo_rotina',
            motivo: 'Limpeza completa da rotina atual',
          });
        }
        if (inferred.length > 0) return inferred;
      }

      // Specific mission/habit deletion matched by title words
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

      if (inferred.length > 0) return inferred;
    }
  }

  // Fallback 3: Mission creation / approval described in AI response or recent chat history
  // (e.g. Orion writes "- 🎯 Deep Work (05/12 às 14:00 - 60 min) ... toque em Permitir uma vez no pop-up")
  if (!isPureCalendarRequest) {
    const aiPromisesPopupOrProposal =
      /(pop-?up|permitir uma vez|permissao para salvar|aprov\w* (?:a |as |esses )?miss|preparei as \d+ miss|criei a proposta no app|\b(preparei|criei|montei|adicionei|agendei|organizei)\b[^.\n]{0,45}\b(miss|bloc|rotina)\b)/.test(
        normAi,
      );
    const userAsksToApproveOrAdd =
      /\b(aprov\w*|cria\w*|adicion\w*|salv\w*|inclu\w*|mont\w*|fazer isso|pode criar|pode aplicar)\b/.test(
        normPrompt,
      ) && /\b(miss\w*|rotina|bloc\w*|meta|no app)\b/.test(normPrompt);

    if (aiPromisesPopupOrProposal || userAsksToApproveOrAdd) {
      const fromCurrentText = extractSuggestedMissionsFromMarkdown(
        aiResponseText,
        state.attributes,
        todayStr,
      );
      if (fromCurrentText.length > 0) {
        return [
          {
            tipo: 'adicionar_missoes',
            motivo: 'Adicionar missões propostas pelo Orion no app META',
            missoes: fromCurrentText,
          },
        ];
      }

      const history = extraContext?.conversationHistory || [];
      for (let i = history.length - 1; i >= Math.max(0, history.length - 4); i--) {
        const msg = history[i];
        if (msg.role !== 'assistant') continue;
        if (Array.isArray(msg.operacoesAppPropostas) && msg.operacoesAppPropostas.length > 0 && msg.operacoesAppStatus !== 'aplicado') {
          return msg.operacoesAppPropostas;
        }
        if (msg.acao?.tipo === 'adicionar_missoes' && Array.isArray(msg.acao.missoesParaAdicionar) && msg.acao.missoesParaAdicionar.length > 0) {
          return [
            {
              tipo: 'adicionar_missoes',
              motivo: 'Adicionar missões propostas pelo Orion no app META',
              missoes: msg.acao.missoesParaAdicionar,
            },
          ];
        }
        const fromHistoryText = extractSuggestedMissionsFromMarkdown(
          msg.content,
          state.attributes,
          todayStr,
        );
        if (fromHistoryText.length > 0) {
          return [
            {
              tipo: 'adicionar_missoes',
              motivo: 'Adicionar missões propostas pelo Orion no app META',
              missoes: fromHistoryText,
            },
          ];
        }
      }
    }
  }

  return [];
}
