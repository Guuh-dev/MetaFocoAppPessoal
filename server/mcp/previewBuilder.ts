import { detectScheduleConflicts, formatConflictWarningPtBr } from '../orion/conflictDetector';
import { lintAndCoalescePlanBlocks, sanitizeCanonicalTitle, type RawPlanBlockInput } from '../orion/planLinter';
import {
  buildTemporalAnchor,
  classifyCalendarEventBucket,
  classifyMetaDateBucket,
  resolveTimeWindow,
} from '../orion/timeEngine';
import type { McpStore } from './store';
import { workspaceToOrionMetaItems } from './executors';
import { getMcpToolMeta } from './toolCatalog';
import type { McpDiffPreview } from './types';

function normalizeText(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Generates a deterministic, human-readable dry-run diff preview BEFORE a sensitive
 * MCP action enters the HITL approval queue (reusing timeEngine, planLinter & conflictDetector).
 */
export function buildHitlDiffPreview(params: {
  toolName: string;
  args: Record<string, unknown>;
  store: McpStore;
}): McpDiffPreview {
  const { toolName, args, store } = params;
  const meta = getMcpToolMeta(toolName);
  const domain = meta?.domain ?? 'routine_write';
  const ws = store.getWorkspace();
  const anchor = buildTemporalAnchor(store.nowMs(), ws.timezone);
  const workingItems = workspaceToOrionMetaItems(ws);
  const existingHabits = workingItems.filter((i) => i.isHabit || i.kind === 'habit');
  const warnings: string[] = [];

  switch (toolName) {
    case 'meta_create_missions': {
      const rawItems = Array.isArray(args.items) ? (args.items as RawPlanBlockInput[]) : [];
      const lint = lintAndCoalescePlanBlocks({
        rawBlocks: rawItems.map((item) => ({
          ...item,
          startTime: item.startTime || anchor.currentTimeHm,
        })),
        existingHabits,
        existingTodayItems: workingItems,
        anchor,
        coalesceMacroBlocks:
          typeof args.coalesceMacroBlocks === 'boolean' ? args.coalesceMacroBlocks : true,
      });

      const added = lint.blocks.map((blk) => {
        const conflicts = detectScheduleConflicts({
          candidate: {
            title: blk.title,
            date: blk.date,
            startTime: blk.startTime,
            durationMinutes: blk.durationMinutes,
            surface: 'meta',
          },
          metaItems: workingItems,
          calendarEvents: ws.calendarEvents,
        });
        if (conflicts.length > 0) {
          warnings.push(formatConflictWarningPtBr(conflicts[0]));
        }
        return `${blk.title} · ${blk.date} às ${blk.startTime}–${blk.endTime} (${blk.durationMinutes} min)`;
      });

      return {
        summary: `Criar ${lint.blocks.length} ${lint.blocks.length === 1 ? 'missão' : 'missões'} na rotina do META`,
        domain,
        toolName,
        added,
        ...(warnings.length > 0 ? { warnings } : {}),
        details: { coalesced: lint.coalesced, timezone: anchor.timezone },
      };
    }

    case 'meta_update_mission': {
      const updates = Array.isArray(args.updates)
        ? (args.updates as Array<Record<string, unknown>>)
        : [];
      const modified: string[] = [];
      for (const u of updates) {
        const id = typeof u.id === 'string' ? u.id : '';
        const target = typeof u.targetTitle === 'string' ? normalizeText(u.targetTitle) : '';
        const match = ws.missions.find(
          (m) =>
            (id && m.id === id) ||
            (target && (normalizeText(m.title) === target || normalizeText(m.title).includes(target))),
        );
        const beforeLabel = match
          ? `${match.title} (${match.date}${match.time ? ` às ${match.time}` : ''})`
          : String(u.targetTitle || u.id || 'Missão');
        const nextTitle = typeof u.title === 'string' && u.title.trim() ? u.title.trim() : match?.title || 'Missão';
        const nextDate = typeof u.date === 'string' ? u.date : match?.date || anchor.todayDate;
        const nextTime = typeof u.startTime === 'string' ? u.startTime : match?.time || '';
        modified.push(`${beforeLabel} → ${nextTitle} (${nextDate}${nextTime ? ` às ${nextTime}` : ''})`);
      }
      return {
        summary: `Editar ${modified.length || updates.length} missão(ões) na rotina`,
        domain,
        toolName,
        modified,
      };
    }

    case 'meta_complete_mission': {
      const ids = new Set(Array.isArray(args.itemIds) ? args.itemIds.map(String) : []);
      const queries = Array.isArray(args.titleQueries)
        ? args.titleQueries.map((q) => normalizeText(String(q)))
        : [];
      const completed = args.completed !== false;
      const matched = ws.missions.filter(
        (m) =>
          ids.has(m.id) ||
          queries.some((q) => normalizeText(m.title).includes(q) || q.includes(normalizeText(m.title))),
      );
      return {
        summary: `${completed ? 'Concluir' : 'Reabrir'} ${matched.length || ids.size + queries.length} missão(ões)`,
        domain,
        toolName,
        modified: matched.map(
          (m) => `${m.title} (${completed ? `+${m.xp} XP · +${m.coins} moedas` : 'reabrir'})`,
        ),
      };
    }

    case 'meta_delete_missions': {
      const ids = new Set(Array.isArray(args.itemIds) ? args.itemIds.map(String) : []);
      const queries = Array.isArray(args.titleQueries)
        ? args.titleQueries.map((q) => normalizeText(String(q)))
        : [];
      const scopes = Array.isArray(args.scopes) ? args.scopes.map(String) : [];

      const matched = ws.missions.filter((m) => {
        if (ids.size > 0 && ids.has(m.id)) return true;
        if (queries.length > 0 && queries.some((q) => normalizeText(m.title).includes(q))) return true;
        if (scopes.length > 0) {
          if (scopes.includes('all')) return true;
          const bucket = classifyMetaDateBucket(m.date, anchor);
          if (scopes.includes('today') && (bucket === 'today' || bucket === 'unscheduled')) return true;
          if (scopes.includes('overdue') && bucket === 'overdue') return true;
          if (scopes.includes('future') && bucket === 'future') return true;
        }
        return false;
      });
      if (matched.length > 3) {
        warnings.push(`Ação destrutiva: ${matched.length} missões serão removidas.`);
      }
      return {
        summary: `Excluir ${matched.length} missão(ões) do META`,
        domain,
        toolName,
        removed: matched.slice(0, 10).map((m) => `${m.title} (${m.date}${m.time ? ` às ${m.time}` : ''})`),
        ...(warnings.length > 0 ? { warnings } : {}),
      };
    }

    case 'meta_toggle_habit': {
      const habitId = typeof args.habitId === 'string' ? args.habitId : '';
      const query = typeof args.titleQuery === 'string' ? normalizeText(args.titleQuery) : '';
      const match = ws.habits.find(
        (h) => (habitId && h.id === habitId) || (query && normalizeText(h.title).includes(query)),
      );
      const completed = args.completed !== false;
      const date = typeof args.date === 'string' ? args.date : anchor.todayDate;
      return {
        summary: `${completed ? 'Marcar' : 'Desmarcar'} hábito "${match?.title || String(args.titleQuery || 'hábito')}" em ${date}`,
        domain,
        toolName,
        modified: [`${match?.title || String(args.titleQuery || habitId)} · ${date}`],
      };
    }

    case 'meta_manage_habits': {
      const action = String(args.action || 'create');
      const title = String(args.title || args.targetTitle || 'Hábito');
      if (action === 'create') {
        return {
          summary: `Criar hábito diário "${title}"`,
          domain,
          toolName,
          added: [title],
        };
      }
      if (action === 'delete') {
        return {
          summary: `Excluir hábito diário "${title}"`,
          domain,
          toolName,
          removed: [title],
        };
      }
      return {
        summary: `Editar hábito "${String(args.targetTitle || title)}"`,
        domain,
        toolName,
        modified: [`${String(args.targetTitle || title)} → ${title}`],
      };
    }

    case 'meta_redeem_reward': {
      const query = typeof args.titleQuery === 'string' ? normalizeText(args.titleQuery) : '';
      const reward = ws.rewards.find(
        (r) => r.id === args.rewardId || (query && normalizeText(r.title).includes(query)),
      );
      return {
        summary: reward
          ? `Resgatar "${reward.title}" por ${reward.cost} moedas (saldo atual: ${ws.coins})`
          : `Resgatar recompensa "${String(args.titleQuery || args.rewardId || '')}"`,
        domain,
        toolName,
        modified: reward ? [`-${reward.cost} moedas · ${reward.title}`] : [],
      };
    }

    case 'meta_log_focus_session': {
      const title = String(args.title || 'Sessão de foco');
      const duration = Number(args.durationMin || 25);
      return {
        summary: `Registrar sessão de foco "${title}" (${duration} min)`,
        domain,
        toolName,
        added: [`${title} · ${duration} min (+20 XP · +12 moedas)`],
      };
    }

    case 'meta_calendar_create_events': {
      const rawEvents = Array.isArray(args.events)
        ? (args.events as Array<{
            title?: string;
            date?: string;
            startTime?: string;
            endTime?: string;
            durationMinutes?: number;
          }>)
        : [];
      const added = rawEvents.map((ev) => {
        const cleanTitle = sanitizeCanonicalTitle(ev.title || 'Evento META');
        const win = resolveTimeWindow({
          baseDate: ev.date,
          startTime: ev.startTime || anchor.currentTimeHm,
          endTime: ev.endTime,
          durationMinutes: ev.durationMinutes || 60,
          anchor,
        });
        const conflicts = detectScheduleConflicts({
          candidate: {
            title: cleanTitle,
            date: win.anchorDate,
            startTime: win.startTime,
            durationMinutes: win.durationMinutes,
            surface: 'calendar',
          },
          metaItems: workingItems,
          calendarEvents: ws.calendarEvents,
        });
        if (conflicts.length > 0) {
          warnings.push(formatConflictWarningPtBr(conflicts[0]));
        }
        return `${cleanTitle} · ${win.anchorDate} ${win.startTime}–${win.endTime}`;
      });
      return {
        summary: `Agendar ${added.length} evento(s) no Google Calendar`,
        domain,
        toolName,
        added,
        ...(warnings.length > 0 ? { warnings } : {}),
      };
    }

    case 'meta_calendar_delete_events': {
      const ids = new Set(Array.isArray(args.eventIds) ? args.eventIds.map(String) : []);
      const queries = Array.isArray(args.titleQueries)
        ? args.titleQueries.map((q) => normalizeText(String(q)))
        : [];
      const scopes = Array.isArray(args.scopes) ? args.scopes.map(String) : [];

      const matched = ws.calendarEvents.filter((ev) => {
        if (ids.size > 0 && ids.has(ev.id)) return true;
        if (queries.length > 0 && queries.some((q) => normalizeText(ev.summary).includes(q))) return true;
        if (scopes.length > 0) {
          if (scopes.includes('all')) return true;
          const bucket = classifyCalendarEventBucket(ev, anchor);
          if (scopes.includes(bucket)) return true;
        }
        return false;
      });
      if (matched.length > 0) {
        warnings.push('Esta ação altera diretamente eventos no Google Calendar.');
      }
      return {
        summary: `Remover ${matched.length} evento(s) do Google Calendar`,
        domain,
        toolName,
        removed: matched.slice(0, 10).map((ev) => `${ev.summary} (${ev.date || ''}${ev.startTime ? ` às ${ev.startTime}` : ''})`),
        ...(warnings.length > 0 ? { warnings } : {}),
      };
    }

    case 'meta_memory_save': {
      const content = String(args.content || '').trim();
      const category = String(args.category || 'preferencia');
      return {
        summary: `Salvar memória permanente (${category})`,
        domain,
        toolName,
        added: [`[${category}] ${content.slice(0, 140)}`],
      };
    }

    case 'meta_undo_action': {
      const auditLogId = String(args.auditLogId || '').trim();
      const target = store.getAuditLogById(auditLogId);
      return {
        summary: target
          ? `Desfazer ação: ${target.summary}`
          : `Desfazer registro ${auditLogId}`,
        domain,
        toolName,
        modified: target?.undoPayload ? [target.undoPayload.description] : [],
      };
    }

    default:
      return {
        summary: `Executar ferramenta MCP ${toolName}`,
        domain,
        toolName,
      };
  }
}
