import { Capacitor, registerPlugin } from '@capacitor/core';
import type { AppState } from '../types/meta';
import { calculateLevelProgress, calculateWeeklySummary, formatDateISO, isMissionOverdue } from '../utils/metaEngine';
import { isDarkResolvedTheme, resolveTheme } from '../utils/themeHelpers';

export interface WidgetMission {
  id: string;
  title: string;
  time?: string;
  overdue: boolean;
  priority?: string;
}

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
  focusLabel?: string;
  upcomingMissions: WidgetMission[];
}

export const WIDGET_MAX_MISSIONS = 3;

const PALETTE = {
  dark: { backgroundColor: '#111312', surfaceColor: '#1B1F1D', textColor: '#F2F4F3', mutedTextColor: '#8D9893', accentColor: '#4ADE80' },
  light: { backgroundColor: '#FAF8F5', surfaceColor: '#FFFFFF', textColor: '#1C1F1D', mutedTextColor: '#6B726E', accentColor: '#15803D' },
} as const;

export interface WidgetSnapshotOptions {
  now?: Date;
  focusActive?: boolean;
  focusLabel?: string;
  prefersLight?: boolean;
}

export function buildWidgetSnapshot(state: AppState, options: WidgetSnapshotOptions | string = {}): WidgetSnapshot {
  const opts: WidgetSnapshotOptions = typeof options === 'string' ? { focusLabel: options } : options || {};
  const now = opts.now ?? new Date();
  const today = formatDateISO(now);
  const resolved = resolveTheme(state.profile?.theme, opts.prefersLight);
  const kind: 'dark' | 'light' = isDarkResolvedTheme(resolved) ? 'dark' : 'light';
  const summary = calculateWeeklySummary(state, today);
  const level = calculateLevelProgress(state.totalXp || 0);

  const pending = state.missions
    .filter((m) => !m.completed)
    .map((m) => ({ m, overdue: isMissionOverdue(m, today) }))
    .sort((a, b) => {
      if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
      if (a.m.date !== b.m.date) return a.m.date < b.m.date ? -1 : 1;
      if (Boolean(a.m.priority) !== Boolean(b.m.priority)) return a.m.priority ? -1 : 1;
      return (a.m.time || '99:99').localeCompare(b.m.time || '99:99');
    })
    .slice(0, WIDGET_MAX_MISSIONS)
    .map(({ m, overdue }): WidgetMission => ({
      id: m.id,
      title: m.title,
      ...(m.time ? { time: m.time } : {}),
      overdue,
      ...(m.priority ? { priority: 'high' } : {}),
    }));

  return {
    updatedAt: now.toISOString(),
    theme: kind,
    ...PALETTE[kind],
    weeklyPercent: Math.max(0, Math.min(100, Math.round(summary.completionPercent))),
    completedMissions: summary.completedMissions,
    totalMissions: summary.totalMissions,
    overdueCount: summary.overdueCount,
    level: level.level,
    rank: level.rank,
    coins: state.coins || 0,
    focusActive: Boolean(opts.focusActive),
    ...(opts.focusActive && opts.focusLabel ? { focusLabel: opts.focusLabel } : {}),
    upcomingMissions: pending,
  };
}

interface MetaNativePlugin {
  syncWidgetSnapshot(options: { payloadJson: string }): Promise<void>;
}

let lastPayload = '';

/** Pushes the snapshot to the Android home-screen widget. Safe no-op on web/Node. */
export async function syncWidgetSnapshot(state: AppState, options: WidgetSnapshotOptions = {}): Promise<boolean> {
  try {
    if (!Capacitor.isNativePlatform()) return false;
    const snap = buildWidgetSnapshot(state, options);
    const payloadJson = JSON.stringify({ ...snap, updatedAt: '' });
    if (payloadJson === lastPayload) return false;
    lastPayload = payloadJson;
    const plugin = registerPlugin<MetaNativePlugin>('MetaNative');
    await plugin.syncWidgetSnapshot({ payloadJson: JSON.stringify(snap) });
    return true;
  } catch {
    return false;
  }
}
