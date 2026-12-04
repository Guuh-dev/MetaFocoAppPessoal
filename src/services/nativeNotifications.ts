import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import type { AppState, Mission } from '../types/meta';

const CHANNELS = {
  missions: 'meta_missions',
  focus: 'meta_focus',
  sunday: 'meta_sunday_review',
} as const;

function missionNotificationId(missionId: string): number {
  let hash = 2166136261;
  for (let i = 0; i < missionId.length; i += 1) {
    hash ^= missionId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return 100000 + (Math.abs(hash) % 98900);
}

export function getMissionNotificationId(missionId: string): number {
  return missionNotificationId(missionId);
}

function parseMissionDateTime(mission: Mission, now: Date): Date | null {
  if (!mission.time || !/^\d{2}:\d{2}$/.test(mission.time)) return null;
  const [hour, minute] = mission.time.split(':').map(Number);
  if (hour > 23 || minute > 59) return null;
  const [year, month, day] = mission.date.split('-').map(Number);
  if (!year || !month || !day) return null;
  const date = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (Number.isNaN(date.getTime())) return null;
  if (date.getTime() <= now.getTime()) return null;
  return date;
}

export async function initNativeNotifications(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  await LocalNotifications.requestPermissions().catch(() => undefined);
  await LocalNotifications.createChannel({
    id: CHANNELS.missions,
    name: 'Missões do META',
    description: 'Lembretes das missões da sua semana',
    importance: 4,
    vibration: true,
  }).catch(() => undefined);
  await LocalNotifications.createChannel({
    id: CHANNELS.focus,
    name: 'Modo Foco',
    description: 'Aviso quando uma sessão de foco terminar',
    importance: 4,
    vibration: true,
  }).catch(() => undefined);
  await LocalNotifications.createChannel({
    id: CHANNELS.sunday,
    name: 'Revisão de Domingo',
    description: 'Lembrete semanal da revisão de domingo',
    importance: 3,
    vibration: true,
  }).catch(() => undefined);
}

export function buildNotificationSchedule(state: AppState, now = new Date()): Array<Record<string, unknown>> {
  if (!state.profile.notificationsEnabled) return [];
  const notifications: Array<Record<string, unknown>> = [];

  for (const mission of state.missions) {
    if (mission.completed || mission.reminder === false) continue;
    const at = parseMissionDateTime(mission, now);
    if (!at) continue;
    notifications.push({
      id: getMissionNotificationId(mission.id),
      title: 'Hora da missão',
      body: mission.title,
      channelId: CHANNELS.missions,
      schedule: { at, allowWhileIdle: true },
      extra: { deepLink: `metafoco://focus?missionId=${encodeURIComponent(mission.id)}` },
    });
  }

  if (state.profile.weeklyReviewReminderEnabled) {
    const sunday = new Date(now);
    const sundayOffset = (7 - sunday.getDay()) % 7 || 7;
    sunday.setDate(sunday.getDate() + sundayOffset);
    sunday.setHours(18, 0, 0, 0);
    notifications.push({
      id: 300001,
      title: 'Revisão de Domingo',
      body: 'Reserve alguns minutos para revisar sua semana.',
      channelId: CHANNELS.sunday,
      schedule: {
        at: sunday,
        repeats: true,
        allowWhileIdle: true,
        on: { weekday: 1, hour: 18, minute: 0 },
      },
      extra: { deepLink: 'metafoco://insights?section=sunday-review' },
    });
  }

  return notifications;
}

export async function syncNativeNotifications(state: AppState): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  await initNativeNotifications();
  const schedule = buildNotificationSchedule(state);
  await LocalNotifications.cancel({ notifications: schedule.map((item) => ({ id: Number(item.id) })) }).catch(() => undefined);
  if (schedule.length === 0) return;
  await LocalNotifications.schedule({
    notifications: schedule.map((item) => ({
      id: Number(item.id),
      title: String(item.title),
      body: String(item.body),
      channelId: String(item.channelId),
      schedule: item.schedule as never,
      extra: item.extra as never,
    })),
  }).catch(() => undefined);
}

export async function scheduleFocusEndNotification(endAtMs: number, title: string): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  if (!Number.isFinite(endAtMs) || endAtMs <= Date.now()) return;
  await initNativeNotifications();
  await LocalNotifications.schedule({
    notifications: [{
      id: 200001,
      title: 'Modo Foco concluído',
      body: title,
      channelId: CHANNELS.focus,
      schedule: { at: new Date(endAtMs), allowWhileIdle: true },
      extra: { deepLink: 'metafoco://focus' },
    }],
  }).catch(() => undefined);
}

export async function cancelFocusEndNotification(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  await LocalNotifications.cancel({ notifications: [{ id: 200001 }] }).catch(() => undefined);
}
