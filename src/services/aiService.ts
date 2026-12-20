import type {
  AIChatResponse,
  AIPlanResponse,
  AIWeeklyDiagnostic,
  AppState,
  ChatMessage,
  ChatMode,
  GmailMessageSummary,
  GoogleCalendarEvent,
  GoogleCalendarSyncDiagnostics,
} from '../types/meta';
import {
  DAY_NAMES_FULL,
  calculateHabitStreak,
  calculateLevelProgress,
  calculateWeeklySummary,
  formatDateISO,
  isMissionOverdue,
} from '../utils/metaEngine';
import type { WeeklySummary } from '../utils/metaEngine';
import { getRankSummary } from '../utils/rankHelpers';
import { getProfessionById } from '../utils/professionsData';
import {
  buildConversationTurnSummary,
  rankMemoriesForPrompt,
} from '../utils/orionMemoryHelpers';
import { apiFetch, isCapacitorNativeRuntime, resolveApiUrl } from './apiClient';

function resolveUserProfessionLabel(state: AppState): string | undefined {
  const entry = getProfessionById(state.profile.profession);
  const custom = state.profile.professionCustomTopic?.trim();
  if (entry && custom) return `${entry.label} (${custom})`;
  if (entry) return entry.label;
  if (custom) return custom;
  return undefined;
}

export type PlannerMode = 'goal' | 'replan' | 'business' | 'deviation';

async function postAIJson<T>(
  url: string,
  body: unknown,
  fallbackError: string,
  externalSignal?: AbortSignal,
): Promise<T> {
  const resolvedUrl = resolveApiUrl(url);
  if (isCapacitorNativeRuntime() && resolvedUrl.startsWith('/')) {
    throw new Error(
      'Servidor META não configurado neste aparelho. Abra Perfil > Ajustes > Servidor META, cole a URL HTTPS do seu Render e toque em "Salvar e testar conexão".',
    );
  }

  if (externalSignal?.aborted) {
    throw new DOMException('Requisição cancelada pelo usuário.', 'AbortError');
  }

  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => {
    controller.abort();
  };
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 90_000);
  try {
    const res = await apiFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const rawText = await res.text().catch(() => '');
    let data: Record<string, unknown> | null = null;
    if (rawText.trim()) {
      try {
        const parsed = JSON.parse(rawText) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          data = parsed as Record<string, unknown>;
        }
      } catch {
        data = null;
      }
    }

    const looksLikeHtml = contentType.includes('text/html') || /^\s*</.test(rawText);

    if (!res.ok) {
      const codeSuffix =
        typeof data?.errorCode === 'string' && data.errorCode.trim()
          ? `HTTP ${res.status} · ${data.errorCode.trim()}`
          : `HTTP ${res.status}`;
      const attachCode = (message: string) => {
        const err = new Error(message) as Error & { errorCode?: string; httpStatus?: number };
        err.errorCode = codeSuffix;
        err.httpStatus = res.status;
        return err;
      };
      if (typeof data?.error === 'string' && data.error.trim()) {
        throw attachCode(data.error);
      }
      if (looksLikeHtml) {
        throw attachCode(
          `O servidor respondeu com página HTML (HTTP ${res.status}) em vez da API do META. Confirme no Render que o serviço está como Web Service (Docker) — não Static Site — e revise a URL em Perfil > Servidor META.`,
        );
      }
      throw attachCode(fallbackError);
    }

    if (looksLikeHtml || !data || Object.keys(data).length === 0) {
      throw new Error(
        isCapacitorNativeRuntime()
          ? 'O servidor retornou HTML ou resposta vazia em vez da resposta da IA. Confirme em Perfil > Servidor META se a URL do Render está salva com https:// e se o Render usa Web Service (Docker).'
          : 'O servidor retornou HTML ou resposta vazia em vez de JSON da IA. Verifique se o backend Node/Express está ativo.',
      );
    }

    return data as T;
  } catch (err) {
    if ((err instanceof DOMException || err instanceof Error) && err.name === 'AbortError') {
      if (externalSignal?.aborted && !timedOut) {
        throw err;
      }
      throw new Error(
        'A IA demorou mais que o esperado (se você usa Render Free, o servidor pode estar acordando). Toque em tentar novamente.',
      );
    }
    throw err;
  } finally {
    globalThis.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function requestAIPlan(params: {
  mode: PlannerMode;
  objective?: string;
  tiredToday?: boolean;
  state: AppState;
  todayStr?: string;
  calendarEvents?: GoogleCalendarEvent[];
}): Promise<AIPlanResponse> {
  const now = new Date();
  const todayDate = params.todayStr || formatDateISO(now);
  const currentTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  const attrMap = new Map(params.state.attributes.map((a) => [a.id, a.name]));

  const payload = {
    mode: params.mode,
    objective: params.objective || '',
    tiredToday: Boolean(params.tiredToday),
    todayDate,
    currentTime,
    userProfession: resolveUserProfessionLabel(params.state),
    userPrimaryGoal: params.state.profile.primaryGoal?.trim() || undefined,
    weeklyReviewReminderEnabled: params.state.profile.weeklyReviewReminderEnabled,
    attributes: params.state.attributes.map((a) => a.name),
    freeWindows: params.state.freeWindows
      .filter((w) => w.enabled)
      .map((w) => ({
        day: DAY_NAMES_FULL[w.dayOfWeek],
        start: w.start,
        end: w.end,
      })),
    overdueMissions: params.state.missions
      .filter((m) => isMissionOverdue(m, todayDate))
      .map((m) => ({
        title: m.title,
        date: m.date,
        attribute: attrMap.get(m.attributeId) || 'Geral',
        durationMin: m.durationMin,
      })),
    todayMissions: params.state.missions
      .filter((m) => m.date === todayDate)
      .map((m) => ({
        title: m.title,
        time: m.time,
        completed: m.completed,
        attribute: attrMap.get(m.attributeId) || 'Geral',
      })),
    calendarEvents: (params.calendarEvents || [])
      .filter((e) => !e.fromMeta)
      .slice(0, 20)
      .map((e) => ({
        summary: e.summary,
        date: e.date,
        startTime: e.startTime,
        endTime: e.endTime,
        allDay: Boolean(e.allDay),
      })),
  };

  return postAIJson<AIPlanResponse>(
    '/api/ai/plan',
    payload,
    'Não foi possível gerar o plano com IA neste momento.',
  );
}

export async function requestWeeklyDiagnostic(params: {
  summary: WeeklySummary;
  previousWeekXp: number;
  sundayReview?: { whatWorked: string; whatBlocked: string };
}): Promise<AIWeeklyDiagnostic> {
  return postAIJson<AIWeeklyDiagnostic>(
    '/api/ai/weekly-diagnostic',
    params,
    'Não foi possível gerar o diagnóstico semanal agora.',
  );
}

export async function requestOrionChat(params: {
  conversationId?: string;
  messages: Pick<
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
  >[];
  preferredMode: ChatMode;
  state: AppState;
  todayStr?: string;
  calendarEvents?: GoogleCalendarEvent[];
  calendarDiagnostics?: GoogleCalendarSyncDiagnostics | null;
  googleConnected?: boolean;
  gmailConnected?: boolean;
  gmailMessages?: GmailMessageSummary[];
  signal?: AbortSignal;
}): Promise<AIChatResponse> {
  const now = new Date();
  const todayDate = params.todayStr || formatDateISO(now);
  const currentTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const attrMap = new Map(params.state.attributes.map((a) => [a.id, a.name]));

  const levelInfo = calculateLevelProgress(params.state.totalXp);
  const rankInfo = getRankSummary(levelInfo.level);
  const weeklySummary = calculateWeeklySummary(params.state, todayDate);
  const todayMissions = params.state.missions.filter((m) => m.date === todayDate);
  const overdueMissions = params.state.missions.filter((m) => isMissionOverdue(m, todayDate));

  // Prioritize overdue, today's pending, and upcoming missions so Orion always sees the active routine first
  const sortedMissions = [...params.state.missions].sort((a, b) => {
    const score = (m: AppState['missions'][number]) => {
      if (isMissionOverdue(m, todayDate)) return 0;
      if (m.date === todayDate && !m.completed) return 1;
      if (!m.completed && m.date > todayDate) return 2;
      if (m.date === todayDate && m.completed) return 3;
      return 4;
    };
    const diff = score(a) - score(b);
    if (diff !== 0) return diff;
    return `${a.date} ${a.time || '99:99'}`.localeCompare(`${b.date} ${b.time || '99:99'}`);
  });

  const latestReview = params.state.sundayReviews[0];
  const latestUserPrompt =
    [...params.messages].reverse().find((m) => m.role === 'user')?.content || '';
  const rankedMemories = rankMemoriesForPrompt(
    params.state.orionMemories || [],
    latestUserPrompt,
    24,
  );

  const payload = {
    ...(params.conversationId ? { conversationId: params.conversationId } : {}),
    messages: params.messages.slice(-12).map((m) => ({
      role: m.role,
      content: buildConversationTurnSummary(m),
      context: {
        proposedBlocks: m.proposedBlocks?.slice(0, 12),
        lastSuggestedItems: m.lastSuggestedItems?.slice(0, 6),
        lastCreatedItems: m.lastCreatedItems?.slice(0, 6),
        lastTargetDate: m.lastTargetDate,
        lastTargetPlatform: m.lastTargetPlatform,
      },
    })),
    preferredMode: params.preferredMode,
    userName: params.state.profile.name || 'Gustavo',
    userProfession: resolveUserProfessionLabel(params.state),
    userPrimaryGoal: params.state.profile.primaryGoal?.trim() || undefined,
    weeklyReviewReminderEnabled: params.state.profile.weeklyReviewReminderEnabled,
    todayDate,
    currentTime,
    googleConnected: Boolean(params.googleConnected),
    gmailConnected: Boolean(params.gmailConnected),
    gmailMessages: (params.gmailMessages || []).slice(0, 12),
    appSummary: {
      level: levelInfo.level,
      rank: rankInfo.current.name,
      totalXp: params.state.totalXp,
      coins: params.state.coins,
      weeklyCompletionPercent: weeklySummary.completionPercent,
      weeklyCompletedMissions: weeklySummary.completedMissions,
      weeklyTotalMissions: weeklySummary.totalMissions,
      overdueCount: overdueMissions.length,
      todayPendingCount: todayMissions.filter((m) => !m.completed).length,
      todayDoneCount: todayMissions.filter((m) => m.completed).length,
      weeklyFocusMinutes: weeklySummary.focusMinutes,
      activeDaysThisWeek: weeklySummary.activeDays,
      topAttributeName: weeklySummary.topAttributeName,
    },
    memories: rankedMemories.map((m) => ({
      content: m.content,
      category: m.category,
      ...(m.layer ? { layer: m.layer } : {}),
    })),
    attributes: params.state.attributes.map((a) => ({
      id: a.id,
      name: a.name,
      xp: a.xp,
    })),
    freeWindows: params.state.freeWindows.map((w) => ({
      dayOfWeek: w.dayOfWeek,
      day: DAY_NAMES_FULL[w.dayOfWeek],
      enabled: w.enabled,
      start: w.start,
      end: w.end,
    })),
    missions: sortedMissions.slice(0, 60).map((m) => ({
      id: m.id,
      title: m.title,
      date: m.date,
      time: m.time,
      durationMin: m.durationMin,
      difficulty: m.difficulty,
      priority: Boolean(m.priority),
      completed: m.completed,
      overdue: isMissionOverdue(m, todayDate),
      notes: m.notes ? m.notes.slice(0, 120) : undefined,
      attribute: attrMap.get(m.attributeId) || 'Geral',
      googleEventId: m.googleEventId,
      notificationEnabled:
        m.notificationEnabled !== undefined ? m.notificationEnabled : m.reminder !== false,
      notificationSymbol: m.notificationSymbol || null,
      notificationLeadMinutes: m.notificationLeadMinutes ?? null,
      notificationNote: m.notificationNote || null,
    })),
    habits: params.state.habits.slice(0, 25).map((h) => ({
      id: h.id,
      title: h.title,
      attribute: attrMap.get(h.attributeId) || 'Geral',
      doneToday: h.completedDates.includes(todayDate),
      streak: calculateHabitStreak(h, todayDate),
    })),
    rewards: params.state.rewards.slice(0, 20).map((r) => ({
      id: r.id,
      title: r.title,
      cost: r.cost,
    })),
    focusSessionsCount: params.state.focusSessions.length,
    recentFocusSessions: params.state.focusSessions.slice(0, 8).map((s) => ({
      missionTitle: s.missionTitle,
      durationMin: s.durationMin,
      distractionsBlocked: s.distractionsBlocked,
      completedAt: s.completedAt,
    })),
    blockedDistractionsCount: params.state.blockedDistractions.length,
    blockedDistractions: params.state.blockedDistractions.slice(0, 10),
    sundayReviewsCount: params.state.sundayReviews.length,
    latestSundayReview: latestReview
      ? {
          weekStart: latestReview.weekStart,
          whatWorked: latestReview.whatWorked,
          whatBlocked: latestReview.whatBlocked,
          deliveries: latestReview.deliveries,
          conversations: latestReview.conversations,
        }
      : null,
    calendarDiagnostics: params.calendarDiagnostics || null,
    calendarEvents: (() => {
      const list = params.calendarEvents || [];
      if (list.length <= 180) return list;
      const todayMs = new Date(`${todayDate}T12:00:00Z`).getTime();
      return [...list]
        .sort((a, b) => {
          const da = Math.abs(new Date(`${a.date}T12:00:00Z`).getTime() - todayMs);
          const db = Math.abs(new Date(`${b.date}T12:00:00Z`).getTime() - todayMs);
          return da - db;
        })
        .slice(0, 180)
        .sort((a, b) =>
          `${a.date} ${a.startTime || '00:00'}`.localeCompare(`${b.date} ${b.startTime || '00:00'}`),
        );
    })().map((e) => ({
      id: e.id,
      calendarId: e.calendarId,
      calendarName: e.calendarName,
      accountEmail: e.accountEmail,
      eventType: e.eventType,
      canEdit: e.canEdit !== false && e.eventType !== 'birthday' && e.eventType !== 'fromGmail',
      summary: e.summary,
      date: e.date,
      startTime: e.startTime,
      endTime: e.endTime,
      allDay: Boolean(e.allDay),
      fromMeta: Boolean(e.fromMeta),
      colorId: e.colorId,
      location: e.location,
      description: e.description ? e.description.slice(0, 160) : undefined,
    })),
  };

  const result = await postAIJson<AIChatResponse>(
    '/api/ai/chat',
    payload,
    'O Orion não conseguiu responder agora. Tente novamente em alguns segundos.',
    params.signal,
  );

  if (typeof result?.resposta !== 'string' || !result.resposta.trim()) {
    throw new Error(
      'O servidor não retornou texto da Orion IA. Verifique em Perfil > Servidor META se /api/health e GEMINI_API_KEY estão ativos.',
    );
  }

  return result;
}
