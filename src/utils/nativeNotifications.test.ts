import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AppState } from '../types/meta';
import {
  FOCUS_NOTIFICATION_ID,
  NOTIFICATION_CHANNELS,
  SUNDAY_REVIEW_NOTIFICATION_ID,
  buildFocusEndNotification,
  buildNotificationSchedule,
  cancelFocusEndNotification,
  getMissionNotificationId,
  initNativeNotifications,
  scheduleFocusEndNotification,
  syncNativeNotifications,
} from '../services/nativeNotifications';

function makeTestState(overrides?: Partial<AppState>): AppState {
  return {
    profile: {
      name: 'Gustavo',
      theme: 'obsidian',
      notificationsEnabled: true,
      dailyReminderTime: '08:30',
      weeklyReviewReminderEnabled: true,
    },
    totalXp: 400,
    coins: 120,
    lifetimeCompleted: 5,
    attributes: [{ id: 'a1', name: 'Foco', color: 'sage', icon: 'target', xp: 400 }],
    missions: [],
    habits: [],
    rewards: [],
    redemptions: [],
    freeWindows: [],
    sundayReviews: [],
    focusSessions: [],
    blockedDistractions: [],
    weeklyHistory: [],
    ...overrides,
  };
}

describe('nativeNotifications unit tests', () => {
  it('generates deterministic mission notification IDs within [100_000, 198_999]', () => {
    const sampleIds = [
      'mission-1',
      'mission-alpha',
      'mission-999-xyz',
      'm-2026-12-05-deep-work',
      'short',
    ];
    for (const mId of sampleIds) {
      const first = getMissionNotificationId(mId);
      const second = getMissionNotificationId(mId);
      assert.equal(first, second);
      assert.ok(Number.isInteger(first) && first >= 100_000 && first <= 198_999);
    }
  });

  it('builds future mission notifications and Sunday 18:00 review notification', () => {
    const now = new Date(2026, 11, 5, 9, 0, 0);
    const state = makeTestState({
      missions: [
        {
          id: 'm-future',
          title: 'Sprint Kotlin',
          attributeId: 'a1',
          date: '2026-12-05',
          time: '15:30',
          durationMin: 45,
          difficulty: 'M',
          xp: 45,
          coins: 25,
          completed: false,
          reminder: true,
        },
        {
          id: 'm-done',
          title: 'Já feita',
          attributeId: 'a1',
          date: '2026-12-05',
          time: '16:30',
          durationMin: 30,
          difficulty: 'P',
          xp: 25,
          coins: 15,
          completed: true,
          reminder: true,
        },
        {
          id: 'm-past',
          title: 'No passado',
          attributeId: 'a1',
          date: '2026-12-05',
          time: '07:00',
          durationMin: 30,
          difficulty: 'P',
          xp: 25,
          coins: 15,
          completed: false,
          reminder: true,
        },
      ],
    });

    const schedule = buildNotificationSchedule(state, now);
    const missionItems = schedule.filter((n) => n.channelId === NOTIFICATION_CHANNELS.missions);
    const sundayItems = schedule.filter((n) => n.channelId === NOTIFICATION_CHANNELS.sunday);

    assert.equal(missionItems.length, 1);
    assert.equal(missionItems[0].body, 'Sprint Kotlin');
    assert.equal((missionItems[0].schedule as { allowWhileIdle: boolean }).allowWhileIdle, true);

    assert.equal(sundayItems.length, 1);
    assert.equal(sundayItems[0].id, SUNDAY_REVIEW_NOTIFICATION_ID);
    const sundaySched = sundayItems[0].schedule as {
      allowWhileIdle: boolean;
      on: { weekday: number; hour: number; minute: number };
    };
    assert.equal(sundaySched.allowWhileIdle, true);
    assert.deepEqual(sundaySched.on, { weekday: 1, hour: 18, minute: 0 });
  });

  it('skips malformed dates/times and respects notificationsEnabled: false', () => {
    const now = new Date(2026, 11, 5, 9, 0, 0);
    const disabledState = makeTestState({
      profile: {
        name: 'Gustavo',
        theme: 'obsidian',
        notificationsEnabled: false,
        dailyReminderTime: '08:30',
        weeklyReviewReminderEnabled: true,
      },
      missions: [
        {
          id: 'm-1',
          title: 'Futura',
          attributeId: 'a1',
          date: '2026-12-05',
          time: '14:00',
          durationMin: 30,
          difficulty: 'M',
          xp: 45,
          coins: 25,
          completed: false,
          reminder: true,
        },
      ],
    });
    assert.deepEqual(buildNotificationSchedule(disabledState, now), []);

    const malformedState = makeTestState({
      profile: {
        name: 'Gustavo',
        theme: 'obsidian',
        notificationsEnabled: true,
        dailyReminderTime: '08:30',
        weeklyReviewReminderEnabled: false,
      },
      missions: [
        {
          id: 'm-bad-1',
          title: 'Bad 1',
          attributeId: 'a1',
          date: '2026-99-99',
          time: '14:00',
          durationMin: 30,
          difficulty: 'M',
          xp: 45,
          coins: 25,
          completed: false,
          reminder: true,
        },
        {
          id: 'm-bad-2',
          title: 'Bad 2',
          attributeId: 'a1',
          date: '2026-12-05',
          time: '27:88',
          durationMin: 30,
          difficulty: 'M',
          xp: 45,
          coins: 25,
          completed: false,
          reminder: true,
        },
      ],
    });
    assert.deepEqual(buildNotificationSchedule(malformedState, now), []);
  });

  it('builds focus-end notification with ID 200_001 and returns null for past timestamps', () => {
    const futureMs = Date.now() + 25 * 60_000;
    const notif = buildFocusEndNotification({
      endAtMs: futureMs,
      missionTitle: 'Arquitetura Android',
      missionId: 'm-focus-9',
    });
    assert.ok(notif);
    assert.equal(notif.id, FOCUS_NOTIFICATION_ID);
    assert.equal(notif.channelId, NOTIFICATION_CHANNELS.focus);
    assert.equal(
      (notif.extra as { deepLink: string }).deepLink,
      'metafoco://focus?missionId=m-focus-9',
    );

    const pastNotif = buildFocusEndNotification({
      endAtMs: Date.now() - 10_000,
      missionTitle: 'Passado',
    });
    assert.equal(pastNotif, null);
  });

  it('no-ops safely on non-native runtime for async methods', async () => {
    const state = makeTestState();
    await assert.doesNotReject(async () => {
      await initNativeNotifications();
      await syncNativeNotifications(state);
      await scheduleFocusEndNotification(Date.now() + 60_000, 'Teste');
      await cancelFocusEndNotification();
    });
  });

  it('schedules clean lead-time reminders (e.g. 10 min before) and skips if lead time already passed', () => {
    const now = new Date(2026, 11, 6, 13, 55, 0);
    const state = makeTestState({
      profile: {
        name: 'Gustavo',
        theme: 'obsidian',
        notificationsEnabled: true,
        dailyReminderTime: '08:30',
        missionReminderLeadMinutes: 10,
        weeklyReviewReminderEnabled: false,
      },
      missions: [
        {
          id: 'm-soon',
          title: 'Sprint GitHub',
          attributeId: 'a1',
          date: '2026-12-06',
          time: '14:00',
          durationMin: 60,
          difficulty: 'G',
          xp: 70,
          coins: 40,
          completed: false,
          reminder: true,
        },
        {
          id: 'm-later',
          title: 'Revisão Noturna',
          attributeId: 'a1',
          date: '2026-12-06',
          time: '15:00',
          durationMin: 45,
          difficulty: 'M',
          xp: 45,
          coins: 25,
          completed: false,
          reminder: true,
        },
      ],
    });

    const schedule = buildNotificationSchedule(state, now);
    assert.equal(schedule.length, 1);
    assert.equal(schedule[0].title, 'Revisão Noturna começa em 10 min');
    assert.equal(schedule[0].body, 'Bloco às 15:00');
    const at = (schedule[0].schedule as { at: Date }).at;
    assert.equal(at.getHours(), 14);
    assert.equal(at.getMinutes(), 50);
  });

  it('uses per-mission notificationSymbol, individual leadMinutes, custom note, and skips notificationEnabled: false', () => {
    const now = new Date(2026, 11, 6, 13, 0, 0);
    const state = makeTestState({
      profile: {
        name: 'Gustavo',
        theme: 'obsidian',
        notificationsEnabled: true,
        dailyReminderTime: '08:30',
        missionReminderLeadMinutes: 10,
        weeklyReviewReminderEnabled: false,
      },
      missions: [
        {
          id: 'm-symbol-lead',
          title: 'Sprint GitHub',
          attributeId: 'a1',
          date: '2026-12-06',
          time: '14:00',
          durationMin: 60,
          difficulty: 'G',
          xp: 70,
          coins: 40,
          completed: false,
          notificationEnabled: true,
          notificationSymbol: '✦',
          notificationLeadMinutes: 15,
          notificationNote: 'Foco total no PR',
        },
        {
          id: 'm-sleep',
          title: 'Hora de dormir',
          attributeId: 'a1',
          date: '2026-12-06',
          time: '22:30',
          durationMin: 30,
          difficulty: 'P',
          xp: 25,
          coins: 15,
          completed: false,
          notificationEnabled: true,
          notificationSymbol: '☾',
          notificationLeadMinutes: 0,
        },
        {
          id: 'm-muted',
          title: 'Silenciada',
          attributeId: 'a1',
          date: '2026-12-06',
          time: '16:00',
          durationMin: 30,
          difficulty: 'P',
          xp: 25,
          coins: 15,
          completed: false,
          notificationEnabled: false,
          notificationSymbol: '🔥',
        },
      ],
    });

    const schedule = buildNotificationSchedule(state, now);
    assert.equal(schedule.length, 2);
    assert.equal(schedule[0].title, '✦ Sprint GitHub começa em 15 min');
    assert.equal(schedule[0].body, 'Foco total no PR');
    assert.equal(schedule[1].title, '☾ Hora de dormir');
    assert.equal(schedule[1].body, 'Hora de dormir');
  });
});
