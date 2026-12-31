import type {
  AppState,
  Attribute,
  ChatMode,
  Difficulty,
  FreeWindow,
  Habit,
  Mission,
  PendingOrionPrompt,
  WeeklyHistoryEntry,
} from '../types/meta';
import { getProfessionById } from './professionsData';
import { isThemeId } from './themeHelpers';

export const DIFFICULTY_REWARDS: Record<
  Difficulty,
  { xp: number; coins: number; label: string; defaultDuration: number }
> = {
  P: { xp: 25, coins: 15, label: 'Pequena (15–20 min)', defaultDuration: 20 },
  M: { xp: 45, coins: 25, label: 'Média (30–40 min)', defaultDuration: 30 },
  G: { xp: 70, coins: 40, label: 'Grande (50–60 min)', defaultDuration: 50 },
};

export const HABIT_REWARD = { xp: 10, coins: 5 };
export const FOCUS_BONUS_REWARD = { xp: 15, coins: 10 };

export const DAY_NAMES_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
export const DAY_NAMES_FULL = [
  'Domingo',
  'Segunda',
  'Terça',
  'Quarta',
  'Quinta',
  'Sexta',
  'Sábado',
];
export const MONTH_NAMES_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

/**
 * Formula: XP needed for next level = currentLevel * 150
 */
export function getXpForNextLevel(level: number): number {
  return Math.max(1, level) * 150;
}

export interface LevelProgress {
  level: number;
  currentXpInLevel: number;
  xpForNextLevel: number;
  progressPercent: number;
  rank: string;
}

export function getRankForLevel(level: number): string {
  if (level >= 30) return 'Mestre';
  if (level >= 20) return 'Diamante';
  if (level >= 15) return 'Platina';
  if (level >= 10) return 'Ouro';
  if (level >= 5) return 'Prata';
  return 'Bronze';
}

export function calculateLevelProgress(totalXp: number): LevelProgress {
  let remaining = Math.max(0, Math.floor(totalXp));
  let level = 1;
  while (remaining >= getXpForNextLevel(level)) {
    remaining -= getXpForNextLevel(level);
    level += 1;
  }
  const xpForNextLevel = getXpForNextLevel(level);
  const progressPercent = Math.min(100, Math.round((remaining / xpForNextLevel) * 100));
  return {
    level,
    currentXpInLevel: remaining,
    xpForNextLevel,
    progressPercent,
    rank: getRankForLevel(level),
  };
}

export function formatDateISO(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseDateISO(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

/**
 * Extracts local YYYY-MM-DD from an ISO timestamp without UTC day-shift bugs
 * (e.g., completions after 21:00 in America/Sao_Paulo stay on the same local day).
 */
export function toLocalDateISO(isoTimestamp?: string): string | null {
  if (!isoTimestamp) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoTimestamp)) return isoTimestamp;
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) return null;
  return formatDateISO(parsed);
}

export function addDaysISO(dateStr: string, days: number): string {
  const d = parseDateISO(dateStr);
  d.setDate(d.getDate() + days);
  return formatDateISO(d);
}

/**
 * Monday of the week for a given YYYY-MM-DD date.
 */
export function getWeekStartISO(dateStr: string): string {
  const d = parseDateISO(dateStr);
  const day = d.getDay(); // 0=Sun, 1=Mon...
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return formatDateISO(d);
}

export function getWeekDatesISO(referenceDateStr: string): string[] {
  const monday = getWeekStartISO(referenceDateStr);
  return Array.from({ length: 7 }, (_, i) => addDaysISO(monday, i));
}

export function getOverdueDays(missionDate: string, todayStr: string): number {
  const [my, mm, md] = missionDate.split('-').map(Number);
  const [ty, tm, td] = todayStr.split('-').map(Number);
  const mUtc = Date.UTC(my, (mm || 1) - 1, md || 1);
  const tUtc = Date.UTC(ty, (tm || 1) - 1, td || 1);
  return Math.floor((tUtc - mUtc) / (1000 * 60 * 60 * 24));
}

export function isMissionOverdue(mission: Mission, todayStr: string): boolean {
  return !mission.completed && getOverdueDays(mission.date, todayStr) > 0;
}

/**
 * Checks if a scheduled mission for today has passed its scheduled time by >= 15 min without completion.
 */
export function isMissionDelayedToday(mission: Mission, todayStr: string, now: Date): boolean {
  if (mission.completed || mission.date !== todayStr || !mission.time) return false;
  const [hh, mm] = mission.time.split(':').map(Number);
  if (Number.isNaN(hh) || Number.isNaN(mm)) return false;
  const scheduled = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh, mm, 0);
  return now.getTime() - scheduled.getTime() >= 15 * 60 * 1000;
}

export function getGreetingByHour(hour: number, name: string): string {
  const cleanName = name.trim();
  const suffix = cleanName ? `, ${cleanName}.` : '.';
  if (hour >= 5 && hour < 12) return `Bom dia${suffix}`;
  if (hour >= 12 && hour < 18) return `Boa tarde${suffix}`;
  return `Boa noite${suffix}`;
}

export function formatEyebrowDate(date: Date): string {
  const dayName = DAY_NAMES_FULL[date.getDay()].toUpperCase();
  const dayNum = date.getDate();
  const month = MONTH_NAMES_PT[date.getMonth()].toUpperCase();
  return `${dayName}, ${dayNum} ${month}`;
}

export function formatShortDatePt(dateStr: string, todayStr: string): string {
  if (dateStr === todayStr) return 'Hoje';
  if (dateStr === addDaysISO(todayStr, 1)) return 'Amanhã';
  if (dateStr === addDaysISO(todayStr, -1)) return 'Ontem';
  const d = parseDateISO(dateStr);
  return `${DAY_NAMES_SHORT[d.getDay()]}, ${d.getDate()} ${MONTH_NAMES_PT[d.getMonth()].slice(0, 3)}`;
}

export function formatFreeWindowLabel(dateStr: string, freeWindows: FreeWindow[]): string | null {
  const dow = parseDateISO(dateStr).getDay();
  const win = freeWindows.find((w) => w.dayOfWeek === dow && w.enabled);
  if (!win) return null;
  const startFmt = win.start.replace(':00', 'h').replace(':', 'h');
  const endFmt = win.end.replace(':00', 'h').replace(':', 'h');
  return `Janela ${startFmt}–${endFmt}`;
}

export function calculateHabitStreak(habit: Habit, todayStr: string): number {
  const set = new Set(habit.completedDates);
  let cursor = set.has(todayStr) ? todayStr : addDaysISO(todayStr, -1);
  let streak = 0;
  while (set.has(cursor)) {
    streak += 1;
    cursor = addDaysISO(cursor, -1);
  }
  return streak;
}

export interface WeeklySummary {
  weekDates: string[];
  totalMissions: number;
  completedMissions: number;
  remainingMissions: number;
  overdueCount: number;
  completionPercent: number;
  weekXp: number;
  focusMinutes: number;
  habitsDoneThisWeek: number;
  activeDays: number;
  topAttributeName: string;
}

export function calculateWeeklySummary(
  state: Pick<AppState, 'missions' | 'habits' | 'focusSessions' | 'attributes'>,
  todayStr: string,
): WeeklySummary {
  const weekDates = getWeekDatesISO(todayStr);
  const weekSet = new Set(weekDates);

  const weekMissions = state.missions.filter((m) => weekSet.has(m.date));
  const completedInWeek = weekMissions.filter((m) => m.completed);
  const remainingInWeek = weekMissions.filter((m) => !m.completed && !isMissionOverdue(m, todayStr));
  const overdueAll = state.missions.filter((m) => isMissionOverdue(m, todayStr));

  // Total includes scheduled missions in week + any older overdue still open
  const denominator = weekMissions.length + overdueAll.filter((m) => !weekSet.has(m.date)).length;
  const completionPercent =
    denominator === 0 ? 0 : Math.round((completedInWeek.length / denominator) * 100);

  const missionXp = completedInWeek.reduce((acc, m) => acc + m.xp, 0);
  const habitsDoneThisWeek = state.habits.reduce(
    (acc, h) => acc + h.completedDates.filter((d) => weekSet.has(d)).length,
    0,
  );
  const habitXp = habitsDoneThisWeek * HABIT_REWARD.xp;

  const weekFocusSessions = state.focusSessions.filter((s) => {
    const localDay = toLocalDateISO(s.completedAt);
    return Boolean(localDay && weekSet.has(localDay));
  });
  const focusMinutes = weekFocusSessions.reduce((acc, s) => acc + s.durationMin, 0);
  const focusXp = weekFocusSessions.length * FOCUS_BONUS_REWARD.xp;

  const activeDaySet = new Set<string>();
  completedInWeek.forEach((m) => activeDaySet.add(m.date));
  state.habits.forEach((h) =>
    h.completedDates.forEach((d) => {
      if (weekSet.has(d)) activeDaySet.add(d);
    }),
  );

  // Attribute XP earned this week
  const attrXpMap = new Map<string, number>();
  completedInWeek.forEach((m) => {
    attrXpMap.set(m.attributeId, (attrXpMap.get(m.attributeId) || 0) + m.xp);
  });
  let topAttrId = state.attributes[0]?.id || '';
  let topAttrVal = -1;
  attrXpMap.forEach((val, id) => {
    if (val > topAttrVal) {
      topAttrVal = val;
      topAttrId = id;
    }
  });
  const topAttributeName =
    state.attributes.find((a) => a.id === topAttrId)?.name || state.attributes[0]?.name || 'Geral';

  return {
    weekDates,
    totalMissions: weekMissions.length,
    completedMissions: completedInWeek.length,
    remainingMissions: remainingInWeek.length,
    overdueCount: overdueAll.length,
    completionPercent,
    weekXp: missionXp + habitXp + focusXp,
    focusMinutes,
    habitsDoneThisWeek,
    activeDays: activeDaySet.size,
    topAttributeName,
  };
}

/**
 * Toggle mission completion cleanly, updating global XP, attribute XP, coins, and lifetime count.
 * Never drops XP or coins below 0.
 */
export function toggleMissionCompletionInState(
  state: AppState,
  missionId: string,
  nowISO: string,
): { nextState: AppState; deltaXp: number; deltaCoins: number; completedNow: boolean } {
  const target = state.missions.find((m) => m.id === missionId);
  if (!target) {
    return { nextState: state, deltaXp: 0, deltaCoins: 0, completedNow: false };
  }

  const completedNow = !target.completed;
  const deltaXp = completedNow ? target.xp : -target.xp;
  const deltaCoins = completedNow ? target.coins : -target.coins;

  const missions = state.missions.map((m) =>
    m.id === missionId
      ? {
          ...m,
          completed: completedNow,
          completedAt: completedNow ? nowISO : undefined,
        }
      : m,
  );

  const attributes = state.attributes.map((a) =>
    a.id === target.attributeId ? { ...a, xp: Math.max(0, a.xp + deltaXp) } : a,
  );

  const nextState: AppState = {
    ...state,
    missions,
    attributes,
    totalXp: Math.max(0, state.totalXp + deltaXp),
    coins: Math.max(0, state.coins + deltaCoins),
    lifetimeCompleted: Math.max(0, state.lifetimeCompleted + (completedNow ? 1 : -1)),
  };

  return { nextState, deltaXp, deltaCoins, completedNow };
}

export function toggleHabitForDateInState(
  state: AppState,
  habitId: string,
  dateStr: string,
): { nextState: AppState; completedNow: boolean } {
  const target = state.habits.find((h) => h.id === habitId);
  if (!target) return { nextState: state, completedNow: false };

  const alreadyDone = target.completedDates.includes(dateStr);
  const completedNow = !alreadyDone;
  const deltaXp = completedNow ? HABIT_REWARD.xp : -HABIT_REWARD.xp;
  const deltaCoins = completedNow ? HABIT_REWARD.coins : -HABIT_REWARD.coins;

  const habits = state.habits.map((h) =>
    h.id === habitId
      ? {
          ...h,
          completedDates: completedNow
            ? [...h.completedDates, dateStr]
            : h.completedDates.filter((d) => d !== dateStr),
        }
      : h,
  );

  const attributes = state.attributes.map((a) =>
    a.id === target.attributeId ? { ...a, xp: Math.max(0, a.xp + deltaXp) } : a,
  );

  return {
    completedNow,
    nextState: {
      ...state,
      habits,
      attributes,
      totalXp: Math.max(0, state.totalXp + deltaXp),
      coins: Math.max(0, state.coins + deltaCoins),
    },
  };
}

export function buildWeeklyChartSeries(
  state: AppState,
  todayStr: string,
  summary = calculateWeeklySummary(state, todayStr),
): WeeklyHistoryEntry[] {
  const currentWeekStart = getWeekStartISO(todayStr);
  const past = state.weeklyHistory.filter((w) => w.weekStart !== currentWeekStart).slice(-7);
  const current: WeeklyHistoryEntry = {
    weekLabel: `S${past.length + 1}`,
    weekStart: currentWeekStart,
    xp: summary.weekXp,
    completedMissions: summary.completedMissions,
    focusMinutes: summary.focusMinutes,
  };
  return [...past, current].map((item, idx) => ({
    ...item,
    weekLabel: `S${idx + 1}`,
  }));
}

export function formatCompactNumber(n: number): string {
  if (n >= 1000) {
    const val = (n / 1000).toFixed(1).replace('.', ',');
    return `${val}k`;
  }
  return n.toLocaleString('pt-BR');
}

/**
 * Generates an RFC 5545 .ics calendar file for syncing priority/scheduled missions
 * with Google Calendar or Apple Calendar on mobile.
 */
export function generateICSFromMissions(missions: Mission[], attributes: Attribute[]): string {
  const attrMap = new Map(attributes.map((a) => [a.id, a.name]));
  const escapeText = (str: string) =>
    str.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');

  const formatIcsDateTime = (dateStr: string, timeStr: string, addMinutes = 0) => {
    const [y, m, d] = dateStr.split('-').map(Number);
    const [hh, mm] = (timeStr || '19:00').split(':').map(Number);
    const hour = Number.isFinite(hh) ? hh : 19;
    const minute = Number.isFinite(mm) ? mm : 0;
    const dt = new Date(y, (m || 1) - 1, d || 1, hour, minute + addMinutes, 0);
    const pad = (v: number) => String(v).padStart(2, '0');
    return `${dt.getFullYear()}${pad(dt.getMonth() + 1)}${pad(dt.getDate())}T${pad(dt.getHours())}${pad(dt.getMinutes())}00`;
  };

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//META//Rotina Semanal Gamificada//PT-BR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:META — Missões Prioritárias',
  ];

  const activeMissions = missions.filter((m) => !m.completed);

  activeMissions.forEach((m) => {
    const startTime = m.time || '19:00';
    const dtStart = formatIcsDateTime(m.date, startTime, 0);
    const dtEnd = formatIcsDateTime(m.date, startTime, m.durationMin || 30);
    const attrName = attrMap.get(m.attributeId) || 'META';
    const priorityTag = m.priority ? '[PRIORIDADE] ' : '';

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:meta-${m.id}@meta.app`);
    lines.push(`DTSTART:${dtStart}`);
    lines.push(`DTEND:${dtEnd}`);
    lines.push(`SUMMARY:${escapeText(`${priorityTag}${m.title}`)}`);
    lines.push(
      `DESCRIPTION:${escapeText(`Atributo: ${attrName} | Recompensa: +${m.xp} XP e +${m.coins} moedas${m.notes ? ` | Notas: ${m.notes}` : ''}`)}`,
    );
    lines.push(`CATEGORIES:${escapeText(attrName)}`);
    if (m.reminder !== false) {
      lines.push('BEGIN:VALARM');
      lines.push('TRIGGER:-PT15M');
      lines.push('ACTION:DISPLAY');
      lines.push(`DESCRIPTION:${escapeText(`Hora da missão: ${m.title}`)}`);
      lines.push('END:VALARM');
    }
    lines.push('END:VEVENT');
  });

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

function isValidChatMode(value: unknown): value is ChatMode {
  return value === 'geral' || value === 'grill_me' || value === 'professor' || value === 'agenda';
}

function sanitizePendingOrionPrompt(raw: unknown): PendingOrionPrompt | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<PendingOrionPrompt>;
  if (typeof candidate.text !== 'string') return null;
  const next: PendingOrionPrompt = { text: candidate.text };
  if (isValidChatMode(candidate.mode)) {
    next.mode = candidate.mode;
  }
  if (typeof candidate.autoSend === 'boolean') {
    next.autoSend = candidate.autoSend;
  }
  return next;
}

export function validateBackupState(raw: unknown): AppState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<AppState>;
  if (
    !obj.profile ||
    typeof obj.profile.name !== 'string' ||
    !Array.isArray(obj.attributes) ||
    !Array.isArray(obj.missions) ||
    !Array.isArray(obj.rewards) ||
    !Array.isArray(obj.freeWindows)
  ) {
    return null;
  }

  const validProfession =
    typeof obj.profile.profession === 'string'
      ? getProfessionById(obj.profile.profession)?.id
      : undefined;

  return {
    profile: {
      name: obj.profile.name,
      theme: isThemeId(obj.profile.theme) ? obj.profile.theme : 'system',
      notificationsEnabled: Boolean(obj.profile.notificationsEnabled),
      dailyReminderTime:
        typeof obj.profile.dailyReminderTime === 'string' &&
        obj.profile.dailyReminderTime.trim().length > 0
          ? obj.profile.dailyReminderTime
          : '08:30',
      ...(validProfession ? { profession: validProfession } : {}),
      ...(typeof obj.profile.professionCustomTopic === 'string'
        ? { professionCustomTopic: obj.profile.professionCustomTopic }
        : {}),
      ...(typeof obj.profile.primaryGoal === 'string'
        ? { primaryGoal: obj.profile.primaryGoal }
        : {}),
      ...(typeof obj.profile.missionReminderLeadMinutes === 'number' &&
      [0, 5, 10, 15].includes(obj.profile.missionReminderLeadMinutes)
        ? { missionReminderLeadMinutes: obj.profile.missionReminderLeadMinutes as 0 | 5 | 10 | 15 }
        : {}),
      ...(typeof obj.profile.focusEndAlertEnabled === 'boolean'
        ? { focusEndAlertEnabled: obj.profile.focusEndAlertEnabled }
        : {}),
      ...(obj.profile.chatResponseFont === 'sans' || obj.profile.chatResponseFont === 'serif'
        ? { chatResponseFont: obj.profile.chatResponseFont }
        : {}),
      weeklyReviewReminderEnabled:
        typeof obj.profile.weeklyReviewReminderEnabled === 'boolean'
          ? obj.profile.weeklyReviewReminderEnabled
          : true,
    },
    totalXp:
      typeof obj.totalXp === 'number' && Number.isFinite(obj.totalXp)
        ? Math.max(0, obj.totalXp)
        : 0,
    coins:
      typeof obj.coins === 'number' && Number.isFinite(obj.coins)
        ? Math.max(0, obj.coins)
        : 0,
    lifetimeCompleted:
      typeof obj.lifetimeCompleted === 'number' && Number.isFinite(obj.lifetimeCompleted)
        ? Math.max(0, obj.lifetimeCompleted)
        : 0,
    attributes: obj.attributes,
    missions: obj.missions,
    habits: Array.isArray(obj.habits) ? obj.habits : [],
    rewards: obj.rewards,
    redemptions: Array.isArray(obj.redemptions) ? obj.redemptions : [],
    freeWindows: obj.freeWindows,
    sundayReviews: Array.isArray(obj.sundayReviews) ? obj.sundayReviews : [],
    focusSessions: Array.isArray(obj.focusSessions) ? obj.focusSessions : [],
    blockedDistractions: Array.isArray(obj.blockedDistractions)
      ? obj.blockedDistractions
      : ['Instagram', 'TikTok', 'YouTube', 'WhatsApp', 'Notícias'],
    weeklyHistory: Array.isArray(obj.weeklyHistory) ? obj.weeklyHistory : [],
    aiDeviationDismissedDate: obj.aiDeviationDismissedDate,
    chatMessages: Array.isArray(obj.chatMessages) ? obj.chatMessages : [],
    chatThreads: Array.isArray(obj.chatThreads) ? obj.chatThreads : undefined,
    activeChatId: typeof obj.activeChatId === 'string' ? obj.activeChatId : undefined,
    orionMemories: Array.isArray(obj.orionMemories) ? obj.orionMemories : [],
    onboardingCompleted:
      typeof obj.onboardingCompleted === 'boolean' ? obj.onboardingCompleted : true,
    welcomeGoalDismissed:
      typeof obj.welcomeGoalDismissed === 'boolean' ? obj.welcomeGoalDismissed : false,
    pendingOrionPrompt: sanitizePendingOrionPrompt(obj.pendingOrionPrompt),
  };
}
