import crypto from 'node:crypto';
import { detectScheduleConflicts } from '../orion/conflictDetector';
import { ExecutionLedger } from '../orion/executionLedger';
import {
  buildTemporalAnchor,
  classifyMetaDateBucket,
  resolveTimeWindow,
  type OrionTemporalAnchor,
} from '../orion/timeEngine';
import {
  executeCreateCalendarEvents,
  executeDeleteCalendarEvents,
  executeListCalendarEvents,
  type CalendarServiceAdapter,
} from '../orion/tools/calendarTools';
import {
  executeCreateMetaItems,
  executeDeleteMetaItems,
  executeListMetaItems,
  executeUpdateMetaItems,
} from '../orion/tools/metaTools';
import type {
  ExecutionReceipt,
  OrionMetaItemSnapshot,
} from '../orion/types';
import type { McpApprovalQueue } from './approvalQueue';
import type { McpStore } from './store';
import { getMcpToolMeta } from './toolCatalog';
import type {
  McpAuditLogEntry,
  McpAttributeRecord,
  McpClientPendingOp,
  McpHabitRecord,
  McpMemoryRecord,
  McpMissionRecord,
  McpUndoPayload,
  McpWorkspaceSnapshot,
} from './types';

const DIFFICULTY_REWARDS = {
  P: { xp: 25, coins: 15 },
  M: { xp: 45, coins: 25 },
  G: { xp: 70, coins: 40 },
} as const;

const HABIT_REWARD = { xp: 15, coins: 8 } as const;
const FOCUS_BONUS = { xp: 20, coins: 12 } as const;
const VALID_COLORS = new Set(['lavender', 'amber', 'sage', 'rose', 'slate']);

function normalizeText(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function calculateLevelProgress(totalXp: number): {
  level: number;
  rank: string;
  currentLevelXp: number;
  nextLevelXp: number;
} {
  const safeXp = Math.max(0, Math.floor(totalXp));
  let level = 1;
  let remaining = safeXp;
  while (remaining >= 100 + (level - 1) * 50) {
    remaining -= 100 + (level - 1) * 50;
    level += 1;
  }
  const nextLevelXp = 100 + (level - 1) * 50;
  const rank =
    level >= 30
      ? 'Mestre'
      : level >= 20
        ? 'Diamante'
        : level >= 12
          ? 'Ouro'
          : level >= 5
            ? 'Prata'
            : 'Bronze';
  return { level, rank, currentLevelXp: remaining, nextLevelXp };
}

function resolveAttributeId(attributes: McpAttributeRecord[], category?: string): string {
  if (!category) return attributes[0]?.id || 'attr-foco';
  const norm = normalizeText(category);
  const exact = attributes.find(
    (attr) => attr.id === category || normalizeText(attr.name) === norm,
  );
  if (exact) return exact.id;
  const partial = attributes.find(
    (attr) => normalizeText(attr.name).includes(norm) || norm.includes(normalizeText(attr.name)),
  );
  return partial?.id || attributes[0]?.id || 'attr-foco';
}

export function workspaceToOrionMetaItems(ws: McpWorkspaceSnapshot): OrionMetaItemSnapshot[] {
  const attrNameById = new Map(ws.attributes.map((a) => [a.id, a.name]));
  const missionItems: OrionMetaItemSnapshot[] = ws.missions.map((m) => ({
    id: m.id,
    title: m.title,
    kind: 'mission',
    date: m.date,
    scheduledTime: m.time,
    durationMinutes: m.durationMin,
    category: attrNameById.get(m.attributeId) || 'Foco',
    priority: m.priority ? 'high' : 'medium',
    completed: m.completed,
    notes: m.notes,
    isHabit: false,
  }));

  const habitItems: OrionMetaItemSnapshot[] = ws.habits.map((h) => ({
    id: h.id,
    title: h.title,
    kind: 'habit',
    category: attrNameById.get(h.attributeId) || 'Saúde',
    completed: false,
    isHabit: true,
  }));

  return [...missionItems, ...habitItems];
}

function durationToDifficulty(durationMin: number): 'P' | 'M' | 'G' {
  if (durationMin <= 20) return 'P';
  if (durationMin <= 40) return 'M';
  return 'G';
}

function calculateHabitStreak(completedDates: string[], anchorDate: string): number {
  const dateSet = new Set(completedDates);
  let streak = 0;
  let cursor = new Date(`${anchorDate}T12:00:00Z`);
  if (!dateSet.has(anchorDate)) {
    cursor = new Date(cursor.getTime() - 24 * 60 * 60 * 1000);
  }
  while (streak < 365) {
    const iso = cursor.toISOString().slice(0, 10);
    if (!dateSet.has(iso)) break;
    streak += 1;
    cursor = new Date(cursor.getTime() - 24 * 60 * 60 * 1000);
  }
  return streak;
}

export interface McpExecutionResult {
  ok: boolean;
  summary: string;
  data: Record<string, unknown>;
  receipt?: ExecutionReceipt;
  undoPayload?: McpUndoPayload;
  pendingClientOp?: Omit<McpClientPendingOp, 'id' | 'createdAt' | 'auditLogId'>;
  error?: string;
}

export interface McpCalendarAdapterFactory {
  (workspace: McpWorkspaceSnapshot): CalendarServiceAdapter | undefined;
}

export class McpToolExecutor {
  constructor(
    private readonly store: McpStore,
    private readonly approvalQueue: McpApprovalQueue,
    private readonly calendarAdapterFactory?: McpCalendarAdapterFactory,
  ) {}

  public buildAnchor(ws = this.store.getWorkspace()): OrionTemporalAnchor {
    return buildTemporalAnchor(this.store.nowMs(), ws.timezone);
  }

  public async executeTool(params: {
    toolName: string;
    args: Record<string, unknown>;
    requestId: string;
    tokenId: string;
    tokenLabel: string;
    approvalId?: string;
  }): Promise<McpExecutionResult> {
    const { toolName, args, requestId } = params;
    const ws = this.store.getWorkspace();
    const anchor = this.buildAnchor(ws);
    const meta = getMcpToolMeta(toolName);
    const ledger = new ExecutionLedger({
      requestId,
      lane: 'fast_crud',
      modelUsed: 'mcp-server',
      mutationRequestedByUser: meta ? !meta.annotations.readOnlyHint : false,
    });

    switch (toolName) {
      case 'meta_get_today': {
        const targetDate =
          typeof args.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date)
            ? args.date
            : anchor.todayDate;
        const todayMissions = ws.missions.filter((m) => m.date === targetDate);
        const overdueMissions = ws.missions.filter(
          (m) => !m.completed && classifyMetaDateBucket(m.date, anchor) === 'overdue',
        );
        const totalPlannedMinutes = todayMissions.reduce((acc, m) => acc + (m.durationMin || 0), 0);
        const completedCount = todayMissions.filter((m) => m.completed).length;

        const workingItems = workspaceToOrionMetaItems(ws);
        const conflicts = detectScheduleConflicts({
          candidate: {
            title: 'Verificação de janela atual',
            date: targetDate,
            startTime: anchor.currentTimeHm,
            durationMinutes: 30,
          },
          metaItems: workingItems,
          calendarEvents: ws.calendarEvents,
        });

        const habitsToday = ws.habits.map((h) => ({
          id: h.id,
          title: h.title,
          completedToday: h.completedDates.includes(targetDate),
          streak: calculateHabitStreak(h.completedDates, targetDate),
        }));

        const dow = new Date(`${targetDate}T12:00:00Z`).getUTCDay();
        const freeWindow = ws.freeWindows.find((fw) => fw.dayOfWeek === dow) ?? null;

        return {
          ok: true,
          summary: `Resumo de ${targetDate}: ${todayMissions.length} missões (${completedCount} concluídas), ${overdueMissions.length} atrasadas.`,
          data: {
            date: targetDate,
            timezone: anchor.timezone,
            currentTime: anchor.currentTimeHm,
            weekday: anchor.weekdayPtBr,
            workload: {
              totalMissions: todayMissions.length,
              completedMissions: completedCount,
              pendingMissions: todayMissions.length - completedCount,
              overdueMissions: overdueMissions.length,
              totalPlannedMinutes,
            },
            freeWindow,
            missions: todayMissions,
            overdueMissions,
            habits: habitsToday,
            calendarEventsToday: ws.calendarEvents.filter((ev) => ev.date === targetDate),
            activeConflictsNow: conflicts,
          },
        };
      }

      case 'meta_list_missions': {
        const workingItems = workspaceToOrionMetaItems(ws).filter((i) => i.kind === 'mission');
        const result = executeListMetaItems(
          {
            scopes: Array.isArray(args.scopes) && args.scopes.length > 0 ? args.scopes : ['today'],
            status: args.status || 'all',
            kind: 'mission',
            ...(typeof args.titleQuery === 'string' ? { titleQuery: args.titleQuery } : {}),
            ...(typeof args.startDate === 'string' ? { startDate: args.startDate } : {}),
            ...(typeof args.endDate === 'string' ? { endDate: args.endDate } : {}),
          },
          { workingItems, workingEvents: ws.calendarEvents, anchor, ledger },
        );
        return {
          ok: result.ok !== false,
          summary: `Listou ${Number(result.count || 0)} missão(ões) no META.`,
          data: result,
          receipt: ledger.buildReceipt(),
        };
      }

      case 'meta_create_missions': {
        const previousMissions = structuredClone(ws.missions);
        const workingItems = workspaceToOrionMetaItems(ws);
        const rawItems = Array.isArray(args.items) ? args.items : [];
        const toolResult = executeCreateMetaItems(
          {
            items: rawItems,
            coalesceMacroBlocks:
              typeof args.coalesceMacroBlocks === 'boolean' ? args.coalesceMacroBlocks : true,
          },
          { workingItems, workingEvents: ws.calendarEvents, anchor, ledger },
        );

        const createdRaw = Array.isArray(toolResult.createdItems)
          ? (toolResult.createdItems as Array<{
              id: string;
              title: string;
              date?: string;
              scheduledTime?: string;
              durationMinutes?: number;
              category?: string;
              priority?: 'high' | 'medium' | 'low';
              notes?: string;
            }>)
          : [];

        if (toolResult.ok === false || createdRaw.length === 0) {
          return {
            ok: false,
            summary: 'Não foi possível criar missões com os parâmetros informados.',
            data: toolResult,
            receipt: ledger.buildReceipt(),
            error: String(toolResult.error || 'Nenhuma missão criada.'),
          };
        }

        const newMissions: McpMissionRecord[] = createdRaw.map((item) => {
          const duration = Math.max(15, Math.min(240, Math.round(item.durationMinutes || 30)));
          const difficulty = durationToDifficulty(duration);
          const reward = DIFFICULTY_REWARDS[difficulty];
          return {
            id: item.id || `m-mcp-${crypto.randomUUID().slice(0, 8)}`,
            title: item.title,
            attributeId: resolveAttributeId(ws.attributes, item.category),
            date: item.date || anchor.todayDate,
            time: item.scheduledTime || anchor.currentTimeHm,
            durationMin: duration,
            difficulty,
            xp: reward.xp,
            coins: reward.coins,
            completed: false,
            priority: item.priority === 'high',
            reminder: true,
            notificationEnabled: true,
            ...(item.notes ? { notes: item.notes } : {}),
          };
        });

        const updatedWs = this.store.mutateWorkspace((draftWs) => {
          draftWs.missions = [...newMissions, ...draftWs.missions];
        });

        const receipt = ledger.buildReceipt();
        const summary = `Criou ${newMissions.length} ${newMissions.length === 1 ? 'missão' : 'missões'}: ${newMissions.map((m) => m.title).join(', ')}.`;

        return {
          ok: true,
          summary,
          data: {
            created: newMissions,
            conflicts: toolResult.conflicts ?? [],
            warnings: toolResult.warnings ?? [],
            receipt,
          },
          receipt,
          undoPayload: {
            kind: 'workspace_snapshot',
            description: `Desfazer criação de ${newMissions.length} missão(ões)`,
            previousMissions,
          },
          pendingClientOp: {
            summary,
            kind: 'workspace_patch',
            orionOps: ledger.getAppOperations(),
            workspacePatch: { missions: updatedWs.missions },
          },
        };
      }

      case 'meta_update_mission': {
        const previousMissions = structuredClone(ws.missions);
        const workingItems = workspaceToOrionMetaItems(ws).filter((i) => i.kind === 'mission');
        const rawUpdates = Array.isArray(args.updates)
          ? (args.updates as Array<Record<string, unknown>>)
          : [];
        const mappedUpdates = rawUpdates.map((u) => ({
          ...(typeof u.id === 'string' ? { targetId: u.id } : typeof u.targetId === 'string' ? { targetId: u.targetId } : {}),
          ...(typeof u.targetTitle === 'string'
            ? { titleMatch: u.targetTitle }
            : typeof u.titleMatch === 'string'
              ? { titleMatch: u.titleMatch }
              : {}),
          ...(typeof u.title === 'string' ? { newTitle: u.title } : typeof u.newTitle === 'string' ? { newTitle: u.newTitle } : {}),
          ...(typeof u.date === 'string' ? { newDate: u.date } : typeof u.newDate === 'string' ? { newDate: u.newDate } : {}),
          ...(typeof u.startTime === 'string'
            ? { newTime: u.startTime }
            : typeof u.newTime === 'string'
              ? { newTime: u.newTime }
              : {}),
          ...(typeof u.durationMinutes === 'number' ? { durationMinutes: u.durationMinutes } : {}),
          ...(typeof u.category === 'string' ? { category: u.category } : {}),
          ...(typeof u.priority === 'string' ? { priority: u.priority } : {}),
          ...(typeof u.notes === 'string' ? { notes: u.notes } : {}),
        }));
        const toolResult = executeUpdateMetaItems(
          { updates: mappedUpdates },
          { workingItems, workingEvents: ws.calendarEvents, anchor, ledger },
        );

        const updatedItems = Array.isArray(toolResult.updatedItems)
          ? (toolResult.updatedItems as Array<{
              id: string;
              title: string;
              date?: string;
              scheduledTime?: string;
              durationMinutes?: number;
              category?: string;
              priority?: 'high' | 'medium' | 'low';
              notes?: string;
            }>)
          : [];

        if (toolResult.ok === false || updatedItems.length === 0) {
          return {
            ok: false,
            summary: 'Nenhuma missão correspondente foi atualizada.',
            data: toolResult,
            receipt: ledger.buildReceipt(),
            error: String(toolResult.error || 'Nenhuma missão encontrada para atualizar.'),
          };
        }

        const byId = new Map(updatedItems.map((u) => [u.id, u]));
        const updatedWs = this.store.mutateWorkspace((draftWs) => {
          draftWs.missions = draftWs.missions.map((m) => {
            const patch = byId.get(m.id);
            if (!patch) return m;
            const duration =
              typeof patch.durationMinutes === 'number' && patch.durationMinutes >= 10
                ? Math.max(15, Math.min(240, Math.round(patch.durationMinutes)))
                : m.durationMin;
            const difficulty = durationToDifficulty(duration);
            const reward = DIFFICULTY_REWARDS[difficulty];
            return {
              ...m,
              title: patch.title || m.title,
              date: patch.date || m.date,
              time: patch.scheduledTime || m.time,
              durationMin: duration,
              difficulty,
              xp: patch.durationMinutes ? reward.xp : m.xp,
              coins: patch.durationMinutes ? reward.coins : m.coins,
              attributeId: patch.category
                ? resolveAttributeId(draftWs.attributes, patch.category)
                : m.attributeId,
              priority: patch.priority ? patch.priority === 'high' : m.priority,
              ...(typeof patch.notes === 'string' ? { notes: patch.notes } : {}),
            };
          });
        });

        const receipt = ledger.buildReceipt();
        const summary = `Atualizou ${updatedItems.length} ${updatedItems.length === 1 ? 'missão' : 'missões'}: ${updatedItems.map((u) => u.title).join(', ')}.`;

        return {
          ok: true,
          summary,
          data: { updated: updatedItems, conflicts: toolResult.conflicts ?? [], receipt },
          receipt,
          undoPayload: {
            kind: 'workspace_snapshot',
            description: `Desfazer edição de ${updatedItems.length} missão(ões)`,
            previousMissions,
          },
          pendingClientOp: {
            summary,
            kind: 'workspace_patch',
            orionOps: ledger.getAppOperations(),
            workspacePatch: { missions: updatedWs.missions },
          },
        };
      }

      case 'meta_complete_mission': {
        const previousMissions = structuredClone(ws.missions);
        const previousAttributes = structuredClone(ws.attributes);
        const previousTotalXp = ws.totalXp;
        const previousCoins = ws.coins;

        const idSet = new Set(
          Array.isArray(args.itemIds)
            ? args.itemIds.map((v) => String(v || '').trim()).filter(Boolean)
            : [],
        );
        const titleNorms = Array.isArray(args.titleQueries)
          ? args.titleQueries.map((v) => normalizeText(String(v || ''))).filter(Boolean)
          : [];
        const targetCompleted = args.completed !== false;

        if (idSet.size === 0 && titleNorms.length === 0) {
          return {
            ok: false,
            summary: 'Informe itemIds ou titleQueries para concluir/reabrir missões.',
            data: {},
            error: 'Informe itemIds ou titleQueries.',
          };
        }

        const matchedTitles: string[] = [];
        const matchedIds: string[] = [];
        const nowIso = this.store.nowIso();

        const updatedWs = this.store.mutateWorkspace((draftWs) => {
          draftWs.missions = draftWs.missions.map((m) => {
            const matches =
              idSet.has(m.id) ||
              titleNorms.some((q) => {
                const normTitle = normalizeText(m.title);
                return normTitle === q || normTitle.includes(q) || q.includes(normTitle);
              });
            if (!matches || m.completed === targetCompleted) return m;

            matchedIds.push(m.id);
            matchedTitles.push(m.title);
            const sign = targetCompleted ? 1 : -1;
            draftWs.totalXp = Math.max(0, draftWs.totalXp + sign * m.xp);
            draftWs.coins = Math.max(0, draftWs.coins + sign * m.coins);
            draftWs.attributes = draftWs.attributes.map((attr) =>
              attr.id === m.attributeId
                ? { ...attr, xp: Math.max(0, attr.xp + sign * m.xp) }
                : attr,
            );
            ledger.addAppOperation({
              action: 'complete_task',
              targetId: m.id,
              targetTitle: m.title,
              title: m.title,
            });
            return {
              ...m,
              completed: targetCompleted,
              completedAt: targetCompleted ? nowIso : undefined,
            };
          });
        });

        ledger.recordToolCall({
          toolName: 'complete_meta_items',
          args,
          status: matchedIds.length > 0 ? 'applied' : 'noop',
          requestedCount: idSet.size + titleNorms.length,
          matchedCount: matchedIds.length,
          appliedCount: matchedIds.length,
          failedCount: 0,
          resolvedIds: matchedIds,
          failedIds: [],
          humanSummary:
            matchedIds.length > 0
              ? `${targetCompleted ? 'Concluiu' : 'Reabriu'} ${matchedIds.length} missão(ões).`
              : 'Nenhuma missão correspondente alterada.',
          warnings: [],
        });

        const receipt = ledger.buildReceipt();
        if (matchedIds.length === 0) {
          return {
            ok: true,
            summary: 'Nenhuma missão correspondente precisou ser alterada.',
            data: { completedCount: 0, receipt },
            receipt,
          };
        }

        const summary = `${targetCompleted ? 'Concluiu' : 'Reabriu'} ${matchedTitles.length} ${matchedTitles.length === 1 ? 'missão' : 'missões'}: ${matchedTitles.join(', ')}.`;

        return {
          ok: true,
          summary,
          data: {
            updatedIds: matchedIds,
            updatedTitles: matchedTitles,
            totalXp: updatedWs.totalXp,
            coins: updatedWs.coins,
            receipt,
          },
          receipt,
          undoPayload: {
            kind: 'workspace_snapshot',
            description: `Desfazer conclusão de ${matchedTitles.join(', ')}`,
            previousMissions,
            previousAttributes,
            previousTotalXp,
            previousCoins,
          },
          pendingClientOp: {
            summary,
            kind: 'workspace_patch',
            orionOps: ledger.getAppOperations(),
            workspacePatch: {
              missions: updatedWs.missions,
              attributes: updatedWs.attributes,
              totalXp: updatedWs.totalXp,
              coins: updatedWs.coins,
            },
          },
        };
      }

      case 'meta_delete_missions': {
        const previousMissions = structuredClone(ws.missions);
        const workingItems = workspaceToOrionMetaItems(ws).filter((i) => i.kind === 'mission');
        const scopes =
          Array.isArray(args.scopes) && args.scopes.length > 0 ? args.scopes : ['all'];
        const titleMatch =
          Array.isArray(args.titleQueries) && args.titleQueries.length > 0
            ? String(args.titleQueries[0])
            : typeof args.titleMatch === 'string'
              ? args.titleMatch
              : undefined;
        const toolResult = executeDeleteMetaItems(
          {
            scopes,
            ...(Array.isArray(args.itemIds) ? { targetIds: args.itemIds } : {}),
            ...(titleMatch ? { titleMatch } : {}),
            ...(typeof args.startDate === 'string' ? { startDate: args.startDate } : {}),
            ...(typeof args.endDate === 'string' ? { endDate: args.endDate } : {}),
          },
          { workingItems, workingEvents: ws.calendarEvents, anchor, ledger },
        );

        const deletedItems = Array.isArray(toolResult.deletedItems)
          ? (toolResult.deletedItems as Array<{ id: string; title: string }>)
          : [];
        const deletedIds = deletedItems.map((d) => d.id);
        const deletedTitles = deletedItems.map((d) => d.title);

        if (deletedIds.length === 0) {
          const receipt = ledger.buildReceipt();
          return {
            ok: true,
            summary: 'Nenhuma missão correspondente foi encontrada para excluir.',
            data: { deletedCount: 0, receipt },
            receipt,
          };
        }

        const deletedSet = new Set(deletedIds);
        const updatedWs = this.store.mutateWorkspace((draftWs) => {
          draftWs.missions = draftWs.missions.filter((m) => !deletedSet.has(m.id));
        });

        const receipt = ledger.buildReceipt();
        const summary = `Removeu ${deletedIds.length} ${deletedIds.length === 1 ? 'missão' : 'missões'}: ${deletedTitles.slice(0, 5).join(', ')}.`;

        return {
          ok: true,
          summary,
          data: { deletedIds, deletedTitles, receipt },
          receipt,
          undoPayload: {
            kind: 'workspace_snapshot',
            description: `Restaurar ${deletedIds.length} missão(ões) excluída(s)`,
            previousMissions,
          },
          pendingClientOp: {
            summary,
            kind: 'workspace_patch',
            orionOps: ledger.getAppOperations(),
            workspacePatch: { missions: updatedWs.missions },
          },
        };
      }

      case 'meta_list_habits': {
        const targetDate =
          typeof args.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date)
            ? args.date
            : anchor.todayDate;
        const habits = ws.habits.map((h) => ({
          ...h,
          completedForDate: h.completedDates.includes(targetDate),
          streak: calculateHabitStreak(h.completedDates, targetDate),
        }));
        return {
          ok: true,
          summary: `Listou ${habits.length} hábito(s) para ${targetDate}.`,
          data: { date: targetDate, count: habits.length, habits },
        };
      }

      case 'meta_toggle_habit': {
        const previousHabits = structuredClone(ws.habits);
        const previousAttributes = structuredClone(ws.attributes);
        const previousTotalXp = ws.totalXp;
        const previousCoins = ws.coins;

        const targetDate =
          typeof args.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date)
            ? args.date
            : anchor.todayDate;
        const habitId = typeof args.habitId === 'string' ? args.habitId.trim() : '';
        const titleQuery = typeof args.titleQuery === 'string' ? normalizeText(args.titleQuery) : '';
        const targetCompleted = args.completed !== false;

        const matched = ws.habits.find(
          (h) =>
            (habitId && h.id === habitId) ||
            (titleQuery &&
              (normalizeText(h.title) === titleQuery ||
                normalizeText(h.title).includes(titleQuery) ||
                titleQuery.includes(normalizeText(h.title)))),
        );

        if (!matched) {
          return {
            ok: false,
            summary: 'Hábito não encontrado.',
            data: { availableHabits: ws.habits.map((h) => ({ id: h.id, title: h.title })) },
            error: 'Nenhum hábito correspondente encontrado.',
          };
        }

        const alreadyDone = matched.completedDates.includes(targetDate);
        if (alreadyDone === targetCompleted) {
          return {
            ok: true,
            summary: `Hábito "${matched.title}" já estava ${targetCompleted ? 'concluído' : 'desmarcado'} em ${targetDate}.`,
            data: { habit: matched, changed: false },
          };
        }

        const sign = targetCompleted ? 1 : -1;
        const updatedWs = this.store.mutateWorkspace((draftWs) => {
          draftWs.habits = draftWs.habits.map((h) => {
            if (h.id !== matched.id) return h;
            const nextDates = targetCompleted
              ? Array.from(new Set([...h.completedDates, targetDate])).sort()
              : h.completedDates.filter((d) => d !== targetDate);
            return { ...h, completedDates: nextDates };
          });
          draftWs.totalXp = Math.max(0, draftWs.totalXp + sign * HABIT_REWARD.xp);
          draftWs.coins = Math.max(0, draftWs.coins + sign * HABIT_REWARD.coins);
          draftWs.attributes = draftWs.attributes.map((attr) =>
            attr.id === matched.attributeId
              ? { ...attr, xp: Math.max(0, attr.xp + sign * HABIT_REWARD.xp) }
              : attr,
          );
        });

        const summary = `${targetCompleted ? 'Marcou' : 'Desmarcou'} hábito "${matched.title}" em ${targetDate}.`;
        ledger.recordToolCall({
          toolName: 'complete_meta_items',
          args,
          status: 'applied',
          requestedCount: 1,
          matchedCount: 1,
          appliedCount: 1,
          failedCount: 0,
          resolvedIds: [matched.id],
          failedIds: [],
          humanSummary: summary,
          warnings: [],
        });
        const receipt = ledger.buildReceipt();

        return {
          ok: true,
          summary,
          data: {
            habitId: matched.id,
            title: matched.title,
            date: targetDate,
            completed: targetCompleted,
            totalXp: updatedWs.totalXp,
            coins: updatedWs.coins,
            receipt,
          },
          receipt,
          undoPayload: {
            kind: 'workspace_snapshot',
            description: `Desfazer alteração no hábito "${matched.title}"`,
            previousHabits,
            previousAttributes,
            previousTotalXp,
            previousCoins,
          },
          pendingClientOp: {
            summary,
            kind: 'workspace_patch',
            workspacePatch: {
              habits: updatedWs.habits,
              attributes: updatedWs.attributes,
              totalXp: updatedWs.totalXp,
              coins: updatedWs.coins,
            },
          },
        };
      }

      case 'meta_manage_habits': {
        const action = String(args.action || '');
        const previousHabits = structuredClone(ws.habits);

        if (action === 'create') {
          const title = String(args.title || '').trim().slice(0, 100);
          if (!title) {
            return { ok: false, summary: 'Título do hábito é obrigatório.', data: {}, error: 'Título ausente.' };
          }
          const attrId = resolveAttributeId(ws.attributes, typeof args.attribute === 'string' ? args.attribute : undefined);
          const attr = ws.attributes.find((a) => a.id === attrId);
          const color =
            typeof args.color === 'string' && VALID_COLORS.has(args.color)
              ? args.color
              : attr?.color || 'sage';
          const icon = typeof args.icon === 'string' && args.icon.trim() ? args.icon.trim().slice(0, 24) : attr?.icon || 'sparkles';
          const newHabit: McpHabitRecord = {
            id: `h-mcp-${crypto.randomUUID().slice(0, 8)}`,
            title,
            attributeId: attrId,
            color,
            icon,
            completedDates: [],
          };
          const updatedWs = this.store.mutateWorkspace((draftWs) => {
            draftWs.habits = [newHabit, ...draftWs.habits];
          });
          const summary = `Criou hábito diário "${title}".`;
          ledger.recordToolCall({
            toolName: 'create_meta_items',
            args,
            status: 'applied',
            requestedCount: 1,
            matchedCount: 1,
            appliedCount: 1,
            failedCount: 0,
            resolvedIds: [newHabit.id],
            failedIds: [],
            humanSummary: summary,
            warnings: [],
          });
          const receipt = ledger.buildReceipt();
          return {
            ok: true,
            summary,
            data: { habit: newHabit, receipt },
            receipt,
            undoPayload: {
              kind: 'workspace_snapshot',
              description: `Desfazer criação do hábito "${title}"`,
              previousHabits,
            },
            pendingClientOp: {
              summary,
              kind: 'workspace_patch',
              workspacePatch: { habits: updatedWs.habits },
            },
          };
        }

        const habitId = typeof args.habitId === 'string' ? args.habitId.trim() : '';
        const targetNorm = normalizeText(String(args.targetTitle || args.title || ''));
        const existing = ws.habits.find(
          (h) =>
            (habitId && h.id === habitId) ||
            (targetNorm &&
              (normalizeText(h.title) === targetNorm || normalizeText(h.title).includes(targetNorm))),
        );

        if (!existing) {
          return { ok: false, summary: 'Hábito alvo não encontrado.', data: {}, error: 'Hábito não encontrado.' };
        }

        if (action === 'update') {
          const nextTitle =
            typeof args.title === 'string' && args.title.trim()
              ? args.title.trim().slice(0, 100)
              : existing.title;
          const updatedWs = this.store.mutateWorkspace((draftWs) => {
            draftWs.habits = draftWs.habits.map((h) =>
              h.id === existing.id
                ? {
                    ...h,
                    title: nextTitle,
                    ...(typeof args.attribute === 'string'
                      ? { attributeId: resolveAttributeId(draftWs.attributes, args.attribute) }
                      : {}),
                    ...(typeof args.color === 'string' && VALID_COLORS.has(args.color)
                      ? { color: args.color }
                      : {}),
                  }
                : h,
            );
          });
          const summary = `Editou hábito "${existing.title}" → "${nextTitle}".`;
          ledger.recordToolCall({
            toolName: 'update_meta_items',
            args,
            status: 'applied',
            requestedCount: 1,
            matchedCount: 1,
            appliedCount: 1,
            failedCount: 0,
            resolvedIds: [existing.id],
            failedIds: [],
            humanSummary: summary,
            warnings: [],
          });
          const receipt = ledger.buildReceipt();
          return {
            ok: true,
            summary,
            data: { habitId: existing.id, title: nextTitle, receipt },
            receipt,
            undoPayload: {
              kind: 'workspace_snapshot',
              description: `Desfazer edição do hábito "${existing.title}"`,
              previousHabits,
            },
            pendingClientOp: {
              summary,
              kind: 'workspace_patch',
              workspacePatch: { habits: updatedWs.habits },
            },
          };
        }

        if (action === 'delete') {
          const updatedWs = this.store.mutateWorkspace((draftWs) => {
            draftWs.habits = draftWs.habits.filter((h) => h.id !== existing.id);
          });
          const summary = `Removeu hábito "${existing.title}".`;
          ledger.recordToolCall({
            toolName: 'delete_meta_items',
            args,
            status: 'applied',
            requestedCount: 1,
            matchedCount: 1,
            appliedCount: 1,
            failedCount: 0,
            resolvedIds: [existing.id],
            failedIds: [],
            humanSummary: summary,
            warnings: [],
          });
          const receipt = ledger.buildReceipt();
          return {
            ok: true,
            summary,
            data: { deletedHabitId: existing.id, deletedTitle: existing.title, receipt },
            receipt,
            undoPayload: {
              kind: 'workspace_snapshot',
              description: `Restaurar hábito "${existing.title}"`,
              previousHabits,
            },
            pendingClientOp: {
              summary,
              kind: 'workspace_patch',
              workspacePatch: { habits: updatedWs.habits },
            },
          };
        }

        return { ok: false, summary: 'Ação inválida em meta_manage_habits.', data: {}, error: 'Use create, update ou delete.' };
      }

      case 'meta_get_rpg_status': {
        const progress = calculateLevelProgress(ws.totalXp);
        return {
          ok: true,
          summary: `Nível ${progress.level} (${progress.rank}) · ${ws.totalXp} XP · ${ws.coins} moedas.`,
          data: {
            ...progress,
            totalXp: ws.totalXp,
            coins: ws.coins,
            attributes: ws.attributes,
            rewards: ws.rewards,
            recentRedemptions: ws.redemptions.slice(0, 10),
            focusSessionsCount: ws.focusSessions.length,
          },
        };
      }

      case 'meta_redeem_reward': {
        const previousCoins = ws.coins;
        const previousRedemptions = structuredClone(ws.redemptions);
        const rewardId = typeof args.rewardId === 'string' ? args.rewardId.trim() : '';
        const query = typeof args.titleQuery === 'string' ? normalizeText(args.titleQuery) : '';
        const reward = ws.rewards.find(
          (r) =>
            (rewardId && r.id === rewardId) ||
            (query && (normalizeText(r.title) === query || normalizeText(r.title).includes(query))),
        );
        if (!reward) {
          return { ok: false, summary: 'Recompensa não encontrada.', data: { rewards: ws.rewards }, error: 'Recompensa não encontrada.' };
        }
        if (ws.coins < reward.cost) {
          return {
            ok: false,
            summary: `Saldo insuficiente para "${reward.title}" (${ws.coins}/${reward.cost} moedas).`,
            data: { coins: ws.coins, requiredCost: reward.cost },
            error: 'Moedas insuficientes.',
          };
        }

        const redemption = {
          id: `red-mcp-${crypto.randomUUID().slice(0, 8)}`,
          rewardId: reward.id,
          rewardTitle: reward.title,
          cost: reward.cost,
          redeemedAt: this.store.nowIso(),
        };

        const updatedWs = this.store.mutateWorkspace((draftWs) => {
          draftWs.coins = Math.max(0, draftWs.coins - reward.cost);
          draftWs.redemptions = [redemption, ...draftWs.redemptions];
        });

        const summary = `Resgatou recompensa "${reward.title}" (-${reward.cost} moedas).`;
        ledger.recordToolCall({
          toolName: 'create_meta_items',
          args,
          status: 'applied',
          requestedCount: 1,
          matchedCount: 1,
          appliedCount: 1,
          failedCount: 0,
          resolvedIds: [redemption.id],
          failedIds: [],
          humanSummary: summary,
          warnings: [],
        });
        const receipt = ledger.buildReceipt();

        return {
          ok: true,
          summary,
          data: { redemption, remainingCoins: updatedWs.coins, receipt },
          receipt,
          undoPayload: {
            kind: 'workspace_snapshot',
            description: `Estornar resgate de "${reward.title}" (+${reward.cost} moedas)`,
            previousCoins,
            previousRedemptions,
          },
          pendingClientOp: {
            summary,
            kind: 'workspace_patch',
            workspacePatch: {
              coins: updatedWs.coins,
              redemptions: updatedWs.redemptions,
            },
          },
        };
      }

      case 'meta_log_focus_session': {
        const previousFocusSessions = structuredClone(ws.focusSessions);
        const previousMissions = structuredClone(ws.missions);
        const previousAttributes = structuredClone(ws.attributes);
        const previousTotalXp = ws.totalXp;
        const previousCoins = ws.coins;

        const title = String(args.title || '').trim().slice(0, 120);
        const durationMin = Math.max(5, Math.min(240, Math.round(Number(args.durationMin || 25))));
        if (!title) {
          return { ok: false, summary: 'Título da sessão de foco é obrigatório.', data: {}, error: 'Título ausente.' };
        }

        const session = {
          id: `foc-mcp-${crypto.randomUUID().slice(0, 8)}`,
          ...(typeof args.missionId === 'string' && args.missionId.trim()
            ? { missionId: args.missionId.trim() }
            : {}),
          missionTitle: title,
          durationMin,
          distractionsBlocked: Math.max(0, Math.round(Number(args.distractionsBlocked || 0))),
          completedAt: this.store.nowIso(),
        };

        const updatedWs = this.store.mutateWorkspace((draftWs) => {
          draftWs.focusSessions = [session, ...draftWs.focusSessions];
          draftWs.totalXp += FOCUS_BONUS.xp;
          draftWs.coins += FOCUS_BONUS.coins;
          if (args.completeMission === true && session.missionId) {
            const target = draftWs.missions.find((m) => m.id === session.missionId && !m.completed);
            if (target) {
              target.completed = true;
              target.completedAt = session.completedAt;
              draftWs.totalXp += target.xp;
              draftWs.coins += target.coins;
              draftWs.attributes = draftWs.attributes.map((a) =>
                a.id === target.attributeId ? { ...a, xp: a.xp + target.xp } : a,
              );
            }
          }
        });

        const summary = `Registrou sessão de foco "${title}" (${durationMin} min, +${FOCUS_BONUS.xp} XP).`;
        ledger.recordToolCall({
          toolName: 'create_meta_items',
          args,
          status: 'applied',
          requestedCount: 1,
          matchedCount: 1,
          appliedCount: 1,
          failedCount: 0,
          resolvedIds: [session.id],
          failedIds: [],
          humanSummary: summary,
          warnings: [],
        });
        const receipt = ledger.buildReceipt();

        return {
          ok: true,
          summary,
          data: { session, totalXp: updatedWs.totalXp, coins: updatedWs.coins, receipt },
          receipt,
          undoPayload: {
            kind: 'workspace_snapshot',
            description: `Desfazer sessão de foco "${title}"`,
            previousFocusSessions,
            previousMissions,
            previousAttributes,
            previousTotalXp,
            previousCoins,
          },
          pendingClientOp: {
            summary,
            kind: 'workspace_patch',
            workspacePatch: {
              focusSessions: updatedWs.focusSessions,
              missions: updatedWs.missions,
              attributes: updatedWs.attributes,
              totalXp: updatedWs.totalXp,
              coins: updatedWs.coins,
            },
          },
        };
      }

      case 'meta_calendar_list_events': {
        const adapter = this.calendarAdapterFactory?.(ws);
        const workingEvents = structuredClone(ws.calendarEvents);
        const result = await executeListCalendarEvents(
          {
            scopes: Array.isArray(args.scopes) && args.scopes.length > 0 ? args.scopes : ['today', 'future'],
            ...(typeof args.titleQuery === 'string' ? { titleQuery: args.titleQuery } : {}),
            ...(typeof args.startDate === 'string' ? { startDate: args.startDate } : {}),
            ...(typeof args.endDate === 'string' ? { endDate: args.endDate } : {}),
          },
          {
            workingEvents,
            workingItems: workspaceToOrionMetaItems(ws),
            anchor,
            ledger,
            adapter,
          },
        );
        return {
          ok: result.ok !== false,
          summary: `Listou ${Number(result.count || 0)} evento(s) do Google Calendar.`,
          data: result,
          receipt: ledger.buildReceipt(),
        };
      }

      case 'meta_calendar_create_events': {
        const adapter = this.calendarAdapterFactory?.(ws);
        const workingEvents = structuredClone(ws.calendarEvents);
        const toolResult = await executeCreateCalendarEvents(
          { events: Array.isArray(args.events) ? args.events : [] },
          {
            workingEvents,
            workingItems: workspaceToOrionMetaItems(ws),
            anchor,
            ledger,
            adapter,
          },
        );

        const created = Array.isArray(toolResult.createdEvents)
          ? (toolResult.createdEvents as Array<{
              id: string;
              title: string;
              date: string;
              startTime: string;
              endTime: string;
              startIso: string;
              endIso: string;
              description?: string;
            }>)
          : [];

        if (toolResult.ok === false || created.length === 0) {
          return {
            ok: false,
            summary: 'Não foi possível agendar eventos no Google Calendar.',
            data: toolResult,
            receipt: ledger.buildReceipt(),
            error: String(toolResult.error || 'Nenhum evento criado.'),
          };
        }

        this.store.mutateWorkspace((draftWs) => {
          draftWs.calendarEvents = workingEvents;
        });

        const receipt = ledger.buildReceipt();
        const calMutation = ledger.getCalendarMutations()[0];
        const summary = `Agendou ${created.length} ${created.length === 1 ? 'evento' : 'eventos'} no Google Calendar: ${created.map((e) => e.title).join(', ')}.`;

        return {
          ok: true,
          summary,
          data: {
            created,
            liveCalendarSynced: Boolean(adapter?.createEvents),
            conflicts: toolResult.conflicts ?? [],
            receipt,
          },
          receipt,
          undoPayload: {
            kind: 'calendar_events',
            description: `Remover ${created.length} evento(s) criado(s) no Google Calendar`,
            createdCalendarEventIds: created.map((e) => e.id),
          },
          pendingClientOp: {
            summary,
            kind: 'calendar_mutation',
            calendarMutation: calMutation,
          },
        };
      }

      case 'meta_calendar_delete_events': {
        const adapter = this.calendarAdapterFactory?.(ws);
        const workingEvents = structuredClone(ws.calendarEvents);
        const snapshotBeforeDelete = structuredClone(ws.calendarEvents);
        const scopes =
          Array.isArray(args.scopes) && args.scopes.length > 0 ? args.scopes : ['all'];
        const titleMatch =
          Array.isArray(args.titleQueries) && args.titleQueries.length > 0
            ? String(args.titleQueries[0])
            : typeof args.titleMatch === 'string'
              ? args.titleMatch
              : undefined;
        const toolResult = await executeDeleteCalendarEvents(
          {
            scopes,
            ...(Array.isArray(args.eventIds) ? { targetIds: args.eventIds } : {}),
            ...(titleMatch ? { titleMatch } : {}),
            ...(typeof args.startDate === 'string' ? { startDate: args.startDate } : {}),
            ...(typeof args.endDate === 'string' ? { endDate: args.endDate } : {}),
          },
          {
            workingEvents,
            workingItems: workspaceToOrionMetaItems(ws),
            anchor,
            ledger,
            adapter,
          },
        );

        const deletedEvents = Array.isArray(toolResult.deletedEvents)
          ? (toolResult.deletedEvents as Array<{ id: string; title: string }>)
          : [];
        const deletedIds = deletedEvents.map((e) => e.id);
        const deletedTitles = deletedEvents.map((e) => e.title);

        if (deletedIds.length === 0) {
          const receipt = ledger.buildReceipt();
          return {
            ok: true,
            summary: 'Nenhum evento correspondente encontrado no Google Calendar.',
            data: { deletedCount: 0, receipt },
            receipt,
          };
        }

        const deletedIdSet = new Set(deletedIds);
        const deletedEventsBackup = snapshotBeforeDelete
          .filter((ev) => deletedIdSet.has(ev.id))
          .map((ev) => ({
            id: ev.id,
            title: ev.summary,
            date: ev.date || anchor.todayDate,
            startTime: ev.startTime,
            endTime: ev.endTime,
            startIso: ev.startIso,
            endIso: ev.endIso,
            description: ev.description,
          }));

        this.store.mutateWorkspace((draftWs) => {
          draftWs.calendarEvents = workingEvents;
        });

        const receipt = ledger.buildReceipt();
        const calMutation = ledger.getCalendarMutations()[0];
        const summary = `Removeu ${deletedIds.length} ${deletedIds.length === 1 ? 'evento' : 'eventos'} do Google Calendar: ${deletedTitles.slice(0, 5).join(', ')}.`;

        return {
          ok: true,
          summary,
          data: {
            deletedIds,
            deletedTitles,
            liveCalendarSynced: Boolean(adapter?.deleteEventsByIds),
            receipt,
          },
          receipt,
          undoPayload: {
            kind: 'calendar_events',
            description: `Recriar ${deletedEventsBackup.length} evento(s) removido(s) do Google Calendar`,
            deletedCalendarEvents: deletedEventsBackup,
          },
          pendingClientOp: {
            summary,
            kind: 'calendar_mutation',
            calendarMutation: calMutation,
          },
        };
      }

      case 'meta_memory_list': {
        const category = typeof args.category === 'string' ? args.category : '';
        const query = typeof args.query === 'string' ? normalizeText(args.query) : '';
        const memories = ws.orionMemories.filter((m) => {
          if (category && m.category !== category) return false;
          if (query && !normalizeText(m.content).includes(query)) return false;
          return true;
        });
        return {
          ok: true,
          summary: `Listou ${memories.length} memória(s) permanente(s).`,
          data: {
            count: memories.length,
            memories,
            profile: ws.profile,
          },
        };
      }

      case 'meta_memory_save': {
        const previousMemories = structuredClone(ws.orionMemories);
        const content = String(args.content || '').trim().replace(/\s+/g, ' ').slice(0, 500);
        if (content.length < 2) {
          return { ok: false, summary: 'Conteúdo da memória é obrigatório.', data: {}, error: 'Conteúdo muito curto.' };
        }
        const validCategories = new Set(['rotina', 'objetivo', 'preferencia', 'estudo', 'restricao']);
        const category = (
          typeof args.category === 'string' && validCategories.has(args.category)
            ? args.category
            : 'preferencia'
        ) as McpMemoryRecord['category'];

        const normContent = normalizeText(content);
        const nowIso = this.store.nowIso();
        let savedMemory: McpMemoryRecord | null = null;

        const updatedWs = this.store.mutateWorkspace((draftWs) => {
          const existingIdx = draftWs.orionMemories.findIndex(
            (m) => normalizeText(m.content) === normContent,
          );
          if (existingIdx >= 0) {
            const updated: McpMemoryRecord = {
              ...draftWs.orionMemories[existingIdx],
              content,
              category,
              updatedAt: nowIso,
            };
            draftWs.orionMemories[existingIdx] = updated;
            savedMemory = updated;
          } else {
            const created: McpMemoryRecord = {
              id: `mem-mcp-${crypto.randomUUID().slice(0, 8)}`,
              content,
              category,
              source: 'orion',
              createdAt: nowIso,
              updatedAt: nowIso,
            };
            draftWs.orionMemories = [created, ...draftWs.orionMemories].slice(0, 60);
            savedMemory = created;
          }
        });

        const summary = `Salvou memória (${category}): "${content.slice(0, 80)}".`;
        ledger.recordToolCall({
          toolName: 'save_user_memory',
          args,
          status: 'applied',
          requestedCount: 1,
          matchedCount: 1,
          appliedCount: 1,
          failedCount: 0,
          resolvedIds: savedMemory ? [(savedMemory as McpMemoryRecord).id] : [],
          failedIds: [],
          humanSummary: summary,
          warnings: [],
        });
        const receipt = ledger.buildReceipt();

        return {
          ok: true,
          summary,
          data: { memory: savedMemory, receipt },
          receipt,
          undoPayload: {
            kind: 'memory_snapshot',
            description: `Desfazer memória "${content.slice(0, 50)}"`,
            previousMemories,
          },
          pendingClientOp: {
            summary,
            kind: 'memory_patch',
            memoryPatch: { memories: updatedWs.orionMemories },
          },
        };
      }

      case 'meta_list_receipts': {
        const limit = typeof args.limit === 'number' ? Math.max(1, Math.min(50, Math.round(args.limit))) : 15;
        const logs = this.store.getAuditLogs(limit).map((l) => ({
          id: l.id,
          toolName: l.toolName,
          domain: l.domain,
          status: l.status,
          tokenLabel: l.tokenLabel,
          summary: l.summary,
          reversible: Boolean(l.undoPayload && !l.undoneAt),
          createdAt: l.createdAt,
          undoneAt: l.undoneAt,
        }));
        const pendingApprovals = this.approvalQueue.list('pending').map((a) => ({
          id: a.id,
          toolName: a.toolName,
          summary: a.preview.summary,
          expiresAt: a.expiresAt,
          createdAt: a.createdAt,
        }));
        return {
          ok: true,
          summary: `${logs.length} recibo(s) recente(s) e ${pendingApprovals.length} aprovação(ões) pendente(s).`,
          data: { logs, pendingApprovals },
        };
      }

      case 'meta_check_approval': {
        const approvalId = typeof args.approvalId === 'string' ? args.approvalId.trim() : '';
        const entry = this.approvalQueue.getById(approvalId);
        if (!entry) {
          return {
            ok: false,
            summary: `Aprovação "${approvalId}" não encontrada.`,
            data: { approvalId, found: false },
            error: 'Aprovação não encontrada.',
          };
        }
        return {
          ok: true,
          summary: `Aprovação ${entry.id}: status "${entry.status}" (${entry.preview.summary}).`,
          data: {
            found: true,
            approvalId: entry.id,
            status: entry.status,
            toolName: entry.toolName,
            summary: entry.preview.summary,
            createdAt: entry.createdAt,
            expiresAt: entry.expiresAt,
            resolvedAt: entry.resolvedAt,
            rejectionReason: entry.rejectionReason,
            auditLogId: entry.auditLogId,
            receipt: entry.receipt,
            error: entry.error,
          },
        };
      }

      case 'meta_undo_action': {
        const auditLogId = typeof args.auditLogId === 'string' ? args.auditLogId.trim() : '';
        return this.undoAuditLog(auditLogId);
      }

      default:
        return {
          ok: false,
          summary: `Ferramenta MCP desconhecida: ${toolName}`,
          data: {},
          error: `Unknown tool: ${toolName}`,
        };
    }
  }

  public async undoAuditLog(auditLogId: string): Promise<McpExecutionResult> {
    const cleanId = String(auditLogId || '').trim();
    const targetLog = this.store.getAuditLogById(cleanId);
    if (!targetLog) {
      return {
        ok: false,
        summary: 'Registro de execução não encontrado para desfazer.',
        data: { auditLogId: cleanId },
        error: 'Registro não encontrado.',
      };
    }
    if (targetLog.undoneAt || targetLog.status === 'undone') {
      return {
        ok: false,
        summary: 'Esta ação já foi desfeita anteriormente.',
        data: { auditLogId: cleanId, undoneAt: targetLog.undoneAt },
        error: 'Ação já desfeita.',
      };
    }
    const undo = targetLog.undoPayload;
    if (!undo) {
      return {
        ok: false,
        summary: 'Esta chamada não possui snapshot reversível.',
        data: { auditLogId: cleanId },
        error: 'Ação não reversível.',
      };
    }

    const ws = this.store.getWorkspace();
    const anchor = this.buildAnchor(ws);

    if (undo.kind === 'workspace_snapshot') {
      const restoredWs = this.store.mutateWorkspace((draftWs) => {
        if (undo.previousMissions) draftWs.missions = structuredClone(undo.previousMissions);
        if (undo.previousHabits) draftWs.habits = structuredClone(undo.previousHabits);
        if (undo.previousAttributes) draftWs.attributes = structuredClone(undo.previousAttributes);
        if (undo.previousRewards) draftWs.rewards = structuredClone(undo.previousRewards);
        if (undo.previousRedemptions) draftWs.redemptions = structuredClone(undo.previousRedemptions);
        if (undo.previousFocusSessions) draftWs.focusSessions = structuredClone(undo.previousFocusSessions);
        if (typeof undo.previousTotalXp === 'number') draftWs.totalXp = undo.previousTotalXp;
        if (typeof undo.previousCoins === 'number') draftWs.coins = undo.previousCoins;
      });
      this.store.markAuditLogUndone(cleanId);
      const summary = `Desfeito: ${undo.description}.`;
      this.store.enqueueClientOp({
        auditLogId: cleanId,
        summary,
        kind: 'workspace_patch',
        workspacePatch: {
          ...(undo.previousMissions ? { missions: restoredWs.missions } : {}),
          ...(undo.previousHabits ? { habits: restoredWs.habits } : {}),
          ...(undo.previousAttributes ? { attributes: restoredWs.attributes } : {}),
          ...(undo.previousRewards ? { rewards: restoredWs.rewards } : {}),
          ...(undo.previousRedemptions ? { redemptions: restoredWs.redemptions } : {}),
          ...(undo.previousFocusSessions ? { focusSessions: restoredWs.focusSessions } : {}),
          ...(typeof undo.previousTotalXp === 'number' ? { totalXp: restoredWs.totalXp } : {}),
          ...(typeof undo.previousCoins === 'number' ? { coins: restoredWs.coins } : {}),
        },
      });
      return {
        ok: true,
        summary,
        data: { undoneAuditLogId: cleanId, description: undo.description },
      };
    }

    if (undo.kind === 'memory_snapshot' && undo.previousMemories) {
      const restoredWs = this.store.mutateWorkspace((draftWs) => {
        draftWs.orionMemories = structuredClone(undo.previousMemories!);
      });
      this.store.markAuditLogUndone(cleanId);
      const summary = `Desfeito: ${undo.description}.`;
      this.store.enqueueClientOp({
        auditLogId: cleanId,
        summary,
        kind: 'memory_patch',
        memoryPatch: { memories: restoredWs.orionMemories },
      });
      return {
        ok: true,
        summary,
        data: { undoneAuditLogId: cleanId, description: undo.description },
      };
    }

    if (undo.kind === 'calendar_events') {
      const adapter = this.calendarAdapterFactory?.(ws);
      if (undo.createdCalendarEventIds && undo.createdCalendarEventIds.length > 0) {
        if (adapter?.deleteEventsByIds) {
          await adapter.deleteEventsByIds(undo.createdCalendarEventIds).catch(() => undefined);
        }
        const removeSet = new Set(undo.createdCalendarEventIds);
        this.store.mutateWorkspace((draftWs) => {
          draftWs.calendarEvents = draftWs.calendarEvents.filter((ev) => !removeSet.has(ev.id));
        });
        this.store.markAuditLogUndone(cleanId);
        const summary = `Desfeito: ${undo.description}.`;
        this.store.enqueueClientOp({
          auditLogId: cleanId,
          summary,
          kind: 'calendar_mutation',
          calendarMutation: {
            action: 'delete',
            summary,
            deletedEventIds: undo.createdCalendarEventIds,
            matchedCount: undo.createdCalendarEventIds.length,
            appliedCount: undo.createdCalendarEventIds.length,
            failedCount: 0,
          },
        });
        return {
          ok: true,
          summary,
          data: { undoneAuditLogId: cleanId, removedEventIds: undo.createdCalendarEventIds },
        };
      }

      if (undo.deletedCalendarEvents && undo.deletedCalendarEvents.length > 0) {
        const eventsToRestore = undo.deletedCalendarEvents.map((ev) => {
          const win = resolveTimeWindow({
            baseDate: ev.date,
            startTime: ev.startTime || '09:00',
            endTime: ev.endTime,
            durationMinutes: 60,
            anchor,
          });
          return {
            title: ev.title,
            date: win.anchorDate,
            startTime: win.startTime,
            endTime: win.endTime,
            startIso: ev.startIso || win.startIso,
            endIso: ev.endIso || win.endIso,
            description: ev.description,
          };
        });
        if (adapter?.createEvents) {
          await adapter.createEvents(eventsToRestore).catch(() => undefined);
        }
        this.store.mutateWorkspace((draftWs) => {
          for (const ev of eventsToRestore) {
            draftWs.calendarEvents.push({
              id: `cal-restore-${crypto.randomUUID().slice(0, 8)}`,
              summary: ev.title,
              date: ev.date,
              startTime: ev.startTime,
              endTime: ev.endTime,
              startIso: ev.startIso,
              endIso: ev.endIso,
              description: ev.description,
            });
          }
        });
        this.store.markAuditLogUndone(cleanId);
        const summary = `Desfeito: ${undo.description}.`;
        this.store.enqueueClientOp({
          auditLogId: cleanId,
          summary,
          kind: 'calendar_mutation',
          calendarMutation: {
            action: 'create',
            summary,
            createdEvents: eventsToRestore,
            matchedCount: eventsToRestore.length,
            appliedCount: eventsToRestore.length,
            failedCount: 0,
          },
        });
        return {
          ok: true,
          summary,
          data: { undoneAuditLogId: cleanId, restoredCount: eventsToRestore.length },
        };
      }
    }

    return {
      ok: false,
      summary: 'Não foi possível reverter esta operação.',
      data: { auditLogId: cleanId },
      error: 'Tipo de undo não suportado.',
    };
  }

  public recordAuditResult(params: {
    requestId: string;
    toolName: string;
    tokenId: string;
    tokenLabel: string;
    status: McpAuditLogEntry['status'];
    summary: string;
    approvalId?: string;
    receipt?: ExecutionReceipt;
    undoPayload?: McpUndoPayload;
  }): McpAuditLogEntry {
    const meta = getMcpToolMeta(params.toolName);
    const entry: McpAuditLogEntry = {
      id: `log_${crypto.randomUUID()}`,
      requestId: params.requestId,
      toolName: params.toolName,
      domain: meta?.domain ?? 'routine_read',
      status: params.status,
      tokenId: params.tokenId,
      tokenLabel: params.tokenLabel,
      summary: params.summary,
      ...(params.approvalId ? { approvalId: params.approvalId } : {}),
      ...(params.receipt ? { receipt: params.receipt } : {}),
      ...(params.undoPayload ? { undoPayload: params.undoPayload } : {}),
      createdAt: this.store.nowIso(),
    };
    return this.store.appendAuditLog(entry);
  }
}
