import test from 'node:test';
import assert from 'node:assert/strict';
import type { AppState, Mission } from '../types/meta.ts';
import { buildWidgetSnapshot, syncWidgetSnapshot } from '../services/widgetSync.ts';
import { parseMetaDeepLink } from '../services/nativeBridge.ts';

function mission(id: string, date: string, extra: Partial<Mission> = {}): Mission {
  return {
    id, title: `T-${id}`, attributeId: 'a', date, durationMin: 30, difficulty: 'medium' as Mission['difficulty'],
    xp: 10, coins: 5, completed: false, ...extra,
  };
}

function state(missions: Mission[], theme = 'obsidian'): AppState {
  return {
    profile: { theme }, totalXp: 900, coins: 245, missions, habits: [], focusSessions: [],
    attributes: [], rewards: [], redemptions: [], freeWindows: [], sundayReviews: [],
    blockedDistractions: [], weeklyHistory: [], lifetimeCompleted: 0,
  } as unknown as AppState;
}

const now = new Date(2026, 11, 4, 12, 0, 0);

test('widget snapshot orders overdue first and caps at 3', () => {
  const snap = buildWidgetSnapshot(
    state([
      mission('a', '2026-12-04', { time: '09:00' }),
      mission('b', '2026-12-03'),
      mission('c', '2026-12-05'),
      mission('d', '2026-12-06'),
      mission('e', '2026-12-04', { completed: true }),
    ]),
    { now },
  );
  assert.deepEqual(snap.upcomingMissions.map((m) => m.id), ['b', 'a', 'c']);
  assert.equal(snap.upcomingMissions[0].overdue, true);
  assert.equal(snap.overdueCount, 1);
  assert.equal(snap.theme, 'dark');
  assert.equal(snap.backgroundColor, '#111312');
});

test('light themes map to light palette', () => {
  const snap = buildWidgetSnapshot(state([], 'sage'), { now });
  assert.equal(snap.theme, 'light');
  assert.equal(snap.backgroundColor, '#FAF8F5');
  assert.equal(snap.weeklyPercent, 100);
});

test('syncWidgetSnapshot is a no-op outside native', async () => {
  assert.equal(await syncWidgetSnapshot(state([])), false);
});

test('parseMetaDeepLink handles supported links', () => {
  assert.deepEqual(parseMetaDeepLink('metafoco://focus?missionId=m1'), { kind: 'focus', missionId: 'm1' });
  assert.deepEqual(parseMetaDeepLink('metafoco://focus'), { kind: 'focus' });
  assert.deepEqual(parseMetaDeepLink('metafoco://home'), { kind: 'home' });
  assert.deepEqual(parseMetaDeepLink('metafoco://insights?section=sunday-review'), { kind: 'insights', section: 'sunday-review' });
  assert.equal(parseMetaDeepLink('https://evil.com'), null);
  assert.equal(parseMetaDeepLink('metafoco://unknown'), null);
  assert.equal(parseMetaDeepLink(null), null);
});
