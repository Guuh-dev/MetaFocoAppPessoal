import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import type { AppState, Mission } from '../types/meta';

export const NOTIFICATION_CHANNELS = {
  missions: 'meta_missions',
  focus: 'meta_focus',
  sunday: 'meta_sunday_review',
} as const;

export const FOCUS_NOTIFICATION_ID = 200_001;
export const SUNDAY_REVIEW_NOTIFICATION_ID = 300_001;

export interface FocusEndNotificationInput {
  endAtMs: number;
  missionTitle?: string;
  missionId?: string;
}

function missionNotificationId(missionId: string): number {
  let hash = 2166136261;
  for (let i = 0; i < missionId.length; i += 1) {
    hash ^= missionId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return 100_000 + (Math.abs(hash) % 98_900);
}

export function getMissionNotificationId(missionId: string): number {
  return missionNotificationId(missionId);
}

function parseMissionDateTime(mission: Mission, now: Date): Date | null {
  if (!mission || typeof mission.time !== 'string' || !/^\d{2}:\d{2}$/.test(mission.time)) {
    return null;
  }
  if (typeof mission.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(mission.date)) {
    return null;
  }
  const [hour, minute] = mission.time.split(':').map(Number);
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null;
  }
  const [year, month, day] = mission.date.split('-').map(Number);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day) || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const date = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (
    Number.isNaN(date.getTime()) ||
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  if (date.getTime() <= now.getTime()) return null;
  return date;
}

export async function initNativeNotifications(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  await LocalNotifications.requestPermissions().catch(() => undefined);
  await LocalNotifications.createChannel({
    id: NOTIFICATION_CHANNELS.missions,
    name: 'Missões do META',
    description: 'Lembretes das missões da sua semana',
    importance: 4,
    vibration: true,
  }).catch(() => undefined);
  await LocalNotifications.createChannel({
    id: NOTIFICATION_CHANNELS.focus,
    name: 'Modo Foco',
    description: 'Aviso quando uma sessão de foco terminar',
    importance: 4,
    vibration: true,
  }).catch(() => undefined);
  await LocalNotifications.createChannel({
    id: NOTIFICATION_CHANNELS.sunday,
    name: 'Revisão de Domingo',
    description: 'Lembrete semanal da revisão de domingo',
    importance: 3,
    vibration: true,
  }).catch(() => undefined);
}

export const ensureNotificationChannels = initNativeNotifications;

export function buildNotificationSchedule(
  state: AppState,
  now = new Date(),
): Array<Record<string, unknown>> {
  if (!state?.profile?.notificationsEnabled) return [];
  const notifications: Array<Record<string, unknown>> = [];
  const missions = Array.isArray(state.missions) ? state.missions : [];

  for (const mission of missions) {
    if (!mission || mission.completed || mission.reminder === false) continue;
    const at = parseMissionDateTime(mission, now);
    if (!at) continue;
    notifications.push({
      id: getMissionNotificationId(String(mission.id || '')),
      title: 'Hora da missão',
      body: mission.title,
      channelId: NOTIFICATION_CHANNELS.missions,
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
      id: SUNDAY_REVIEW_NOTIFICATION_ID,
      title: 'Revisão de Domingo',
      body: 'Reserve alguns minutos para revisar sua semana.',
      channelId: NOTIFICATION_CHANNELS.sunday,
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

export const buildMissionNotificationPlan = buildNotificationSchedule;
export const planLocalNotifications = buildNotificationSchedule;
export const buildLocalNotifications = buildNotificationSchedule;

export function buildFocusEndNotification(
  inputOrEndAtMs: FocusEndNotificationInput | number,
  missionTitleArg?: string,
  missionIdArg?: string,
): Record<string, unknown> | null {
  let endAtMs: number;
  let missionTitle: string;
  let missionId: string | undefined;

  if (typeof inputOrEndAtMs === 'object' && inputOrEndAtMs !== null) {
    endAtMs = Number(inputOrEndAtMs.endAtMs);
    missionTitle = String(inputOrEndAtMs.missionTitle || 'Foco livre');
    missionId = inputOrEndAtMs.missionId ? String(inputOrEndAtMs.missionId) : undefined;
  } else {
    endAtMs = Number(inputOrEndAtMs);
    missionTitle = String(missionTitleArg || 'Foco livre');
    missionId = missionIdArg ? String(missionIdArg) : undefined;
  }

  if (!Number.isFinite(endAtMs) || endAtMs <= Date.now()) {
    return null;
  }

  const deepLink = missionId
    ? `metafoco://focus?missionId=${encodeURIComponent(missionId)}`
    : 'metafoco://focus';

  return {
    id: FOCUS_NOTIFICATION_ID,
    title: 'Modo Foco concluído',
    body: missionTitle,
    channelId: NOTIFICATION_CHANNELS.focus,
    schedule: { at: new Date(endAtMs), allowWhileIdle: true },
    extra: { deepLink },
  };
}

export const buildFocusNotification = buildFocusEndNotification;
export const createFocusEndNotification = buildFocusEndNotification;

export async function syncNativeNotifications(state: AppState): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  await initNativeNotifications();
  const schedule = buildNotificationSchedule(state);
  const pending = await LocalNotifications.getPending().catch(() => ({ notifications: [] }));
  const idsToCancel = new Set<number>(
    (pending.notifications || [])
      .map((n) => Number(n.id))
      .filter((id) => id !== FOCUS_NOTIFICATION_ID),
  );
  for (const item of schedule) {
    idsToCancel.add(Number(item.id));
  }
  if (idsToCancel.size > 0) {
    await LocalNotifications.cancel({
      notifications: Array.from(idsToCancel).map((id) => ({ id })),
    }).catch(() => undefined);
  }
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

export const syncMissionNotifications = syncNativeNotifications;

export async function scheduleFocusEndNotification(
  inputOrEndAtMs: FocusEndNotificationInput | number,
  title?: string,
  missionId?: string,
): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  const notif = buildFocusEndNotification(inputOrEndAtMs, title, missionId);
  if (!notif) return;
  await initNativeNotifications();
  await LocalNotifications.cancel({ notifications: [{ id: 200_001 }] }).catch(() => undefined);
  await LocalNotifications.schedule({
    notifications: [
      {
        id: 200_001,
        title: String(notif.title),
        body: String(notif.body),
        channelId: String(notif.channelId),
        schedule: notif.schedule as never,
        extra: notif.extra as never,
      },
    ],
  }).catch(() => undefined);
}

export async function cancelFocusEndNotification(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  await LocalNotifications.cancel({ notifications: [{ id: 200_001 }] }).catch(() => undefined);
}
