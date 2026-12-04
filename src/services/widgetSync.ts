import { Capacitor } from '@capacitor/core';
import type { AppState, Mission } from '../types/meta';
import { formatDateISO, isMissionOverdue } from '../utils/metaEngine';

export interface WidgetSnapshot {
  updatedAt: string;
  theme: 'dark' | 'light';
  accentColor: string;
  backgroundColor: string;
  surfaceColor: string;
  textColor: string;
  mutedTextColor: string;
  weeklyPercent: number;
  completedMissions: number;
  totalMissions: number;
  overdueCount: number;
  level: number;
  rank: string;
  coins: number;
  focusActive: boolean;
  upcomingMissions: Array<{ id: string; title: string; date: string; time?: string; overdue: boolean }>;
}

function calculateLevel(totalXp: number): number {
  let level = 1;
  let remaining = Math.max(0, totalXp);
  while (remaining >= level * 150) {
    remaining -= level * 150;
    level += 1;
  }
  return level;
}

function rankForLevel(level: number): string {
  if (level >= 30) return 'Mestre';
  if (level >= 20) return 'Diamante';
  if (level >= 15) return 'Platina';
  if (level >= 10) return 'Ouro';
  if (level >= 5) return 'Prata';
  return 'Bronze';
}

export function buildWidgetSnapshot(state: AppState, now = new Date(), _options?: unknown): WidgetSnapshot {
  const today = formatDateISO(now);
  const start = new Date(now);
  const day = start.getDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  start.setDate(start.getDate() + diffToMonday);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  const startIso = formatDateISO(start);
  const endIso = formatDateISO(end);
  const weekMissions = state.missions.filter((mission) => mission.date >= startIso && mission.date <= endIso);
  const completed = weekMissions.filter((mission) => mission.completed).length;
  const overdue = state.missions.filter((mission) => isMissionOverdue(mission, today));
  const pending = state.missions
    .filter((mission) => !mission.completed && mission.date <= today)
    .sort((a, b) => {
      const overdueDiff = Number(isMissionOverdue(b, today)) - Number(isMissionOverdue(a, today));
      if (overdueDiff !== 0) return overdueDiff;
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      if (Boolean(b.priority) !== Boolean(a.priority)) return Number(Boolean(b.priority)) - Number(Boolean(a.priority));
      return (a.time || '99:99').localeCompare(b.time || '99:99');
    })
    .slice(0, 3)
    .map((mission) => ({
      id: mission.id,
      title: mission.title,
      date: mission.date,
      time: mission.time,
      overdue: isMissionOverdue(mission, today),
    }));

  const theme = state.profile.theme;
  const dark = theme === 'obsidian' || theme === 'claude';
  const level = calculateLevel(state.totalXp);

  return {
    updatedAt: now.toISOString(),
    theme: dark ? 'dark' : 'light',
    accentColor: dark ? '#5EEAD4' : '#1B6B52',
    backgroundColor: dark ? '#111312' : '#FAF8F5',
    surfaceColor: dark ? '#1B1F1D' : '#FFFFFF',
    textColor: dark ? '#F5F3EE' : '#1C1917',
    mutedTextColor: dark ? '#A9B2AC' : '#6B655E',
    weeklyPercent: weekMissions.length ? Math.round((completed / weekMissions.length) * 100) : 0,
    completedMissions: completed,
    totalMissions: weekMissions.length,
    overdueCount: overdue.length,
    level,
    rank: rankForLevel(level),
    coins: state.coins,
    focusActive: false,
    upcomingMissions: pending,
  };
}

export async function syncWidgetSnapshot(state: AppState): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  const snapshot = buildWidgetSnapshot(state);
  const metaNative = (window as unknown as {
    Capacitor?: { Plugins?: { MetaNative?: { syncWidgetSnapshot?: (options: { snapshot: string }) => Promise<unknown> } } };
  }).Capacitor?.Plugins?.MetaNative;
  await metaNative?.syncWidgetSnapshot?.({ snapshot: JSON.stringify(snapshot) }).catch(() => undefined);
}

export async function syncHomeWidget(state: AppState): Promise<void> {
  await syncWidgetSnapshot(state);
}
