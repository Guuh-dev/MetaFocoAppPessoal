import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateHabitStreak,
  calculateLevelProgress,
  calculateWeeklySummary,
  generateICSFromMissions,
  getOverdueDays,
  getRankForLevel,
  getXpForNextLevel,
  isMissionOverdue,
  toggleHabitForDateInState,
  toggleMissionCompletionInState,
  toLocalDateISO,
  validateBackupState,
} from './metaEngine';
import { createSeedState } from './seedData';

test('RPG level and rank math follows level * 150 progression', () => {
  assert.equal(getXpForNextLevel(1), 150);
  assert.equal(getXpForNextLevel(5), 750);

  const lvl1 = calculateLevelProgress(0);
  assert.equal(lvl1.level, 1);
  assert.equal(lvl1.currentXpInLevel, 0);
  assert.equal(lvl1.xpForNextLevel, 150);
  assert.equal(lvl1.rank, 'Bronze');

  // Level 1 needs 150, Level 2 needs 300 -> 450 XP lands at Level 3 with 0 XP in level
  const lvl3 = calculateLevelProgress(450);
  assert.equal(lvl3.level, 3);
  assert.equal(lvl3.currentXpInLevel, 0);
  assert.equal(lvl3.xpForNextLevel, 450);

  assert.equal(getRankForLevel(4), 'Bronze');
  assert.equal(getRankForLevel(5), 'Prata');
  assert.equal(getRankForLevel(10), 'Ouro');
  assert.equal(getRankForLevel(15), 'Platina');
  assert.equal(getRankForLevel(20), 'Diamante');
  assert.equal(getRankForLevel(30), 'Mestre');
});

test('overdue detection flags past uncompleted missions without resetting progress', () => {
  const refDate = new Date(2026, 11, 2, 14, 0, 0); // 2026-12-02
  const state = createSeedState(refDate);
  const today = '2026-12-02';

  const overdueMission = {
    ...state.missions[0],
    id: 'm-overdue-test',
    date: '2026-11-30',
    completed: false,
  };
  assert.equal(getOverdueDays(overdueMission.date, today), 2);
  assert.equal(isMissionOverdue(overdueMission, today), true);

  const todayMission = state.missions.find((m) => m.id === 'm-today-1')!;
  assert.equal(isMissionOverdue(todayMission, today), false);

  const completedPast = { ...overdueMission, completed: true };
  assert.equal(isMissionOverdue(completedPast, today), false);
});

test('completing and uncompleting a mission updates global XP, attribute XP, and coins', () => {
  const refDate = new Date(2026, 11, 2, 14, 0, 0);
  const state = createSeedState(refDate);
  const target = state.missions.find((m) => m.id === 'm-today-1')!;
  const origAttrXp = state.attributes.find((a) => a.id === target.attributeId)!.xp;

  const { nextState, deltaXp, deltaCoins, completedNow } = toggleMissionCompletionInState(
    state,
    target.id,
    refDate.toISOString(),
  );

  assert.equal(completedNow, true);
  assert.equal(deltaXp, target.xp);
  assert.equal(deltaCoins, target.coins);
  assert.equal(nextState.totalXp, state.totalXp + target.xp);
  assert.equal(nextState.coins, state.coins + target.coins);
  assert.equal(
    nextState.attributes.find((a) => a.id === target.attributeId)!.xp,
    origAttrXp + target.xp,
  );

  // Undo completion restores exact numbers
  const undone = toggleMissionCompletionInState(nextState, target.id, refDate.toISOString());
  assert.equal(undone.completedNow, false);
  assert.equal(undone.nextState.totalXp, state.totalXp);
  assert.equal(undone.nextState.coins, state.coins);
});

test('habit streak and habit toggling update state properly', () => {
  const refDate = new Date(2026, 11, 2, 14, 0, 0);
  const state = createSeedState(refDate);
  const today = '2026-12-02';

  const waterHabit = state.habits.find((h) => h.id === 'hab-1')!;
  assert.equal(calculateHabitStreak(waterHabit, today), 0);

  const { nextState, completedNow } = toggleHabitForDateInState(state, waterHabit.id, today);
  assert.equal(completedNow, true);
  assert.equal(nextState.totalXp, 10);
  assert.equal(nextState.coins, 5);
  assert.equal(
    calculateHabitStreak(nextState.habits.find((h) => h.id === waterHabit.id)!, today),
    1,
  );
});

test('weekly summary starts cleanly at zero XP for Gustavo and updates accurately', () => {
  const refDate = new Date(2026, 11, 2, 14, 0, 0);
  const state = createSeedState(refDate);
  assert.equal(state.profile.name, 'Gustavo');
  assert.equal(state.totalXp, 0);
  assert.ok(state.attributes.every((a) => a.xp === 0));

  const summary = calculateWeeklySummary(state, '2026-12-02');
  assert.equal(summary.overdueCount, 0);
  assert.equal(summary.completedMissions, 0);
  assert.equal(summary.weekXp, 0);
  assert.equal(summary.focusMinutes, 0);
  assert.equal(summary.completionPercent, 0);
});

test('ICS calendar export generates valid VCALENDAR and VALARM blocks', () => {
  const refDate = new Date(2026, 11, 2, 14, 0, 0);
  const state = createSeedState(refDate);
  const ics = generateICSFromMissions(state.missions, state.attributes);

  assert.ok(ics.includes('BEGIN:VCALENDAR'));
  assert.ok(ics.includes('END:VCALENDAR'));
  assert.ok(ics.includes('BEGIN:VEVENT'));
  assert.ok(ics.includes('BEGIN:VALARM'));
  assert.ok(ics.includes('[PRIORIDADE]'));
});

test('backup validation accepts valid state and rejects invalid payloads', () => {
  const state = createSeedState(new Date(2026, 11, 2, 14, 0, 0));
  const validated = validateBackupState(JSON.parse(JSON.stringify(state)));
  assert.ok(validated !== null);
  assert.equal(validated!.profile.name, 'Gustavo');

  assert.equal(validateBackupState(null), null);
  assert.equal(validateBackupState({ foo: 'bar' }), null);
});

test('multi-level XP jump and undo clamping never produce negative XP or level below 1', () => {
  // 150 (L1->2) + 300 (L2->3) + 450 (L3->4) + 600 (L4->5) = 1500 -> Level 5 (Prata)
  const jump = calculateLevelProgress(1525);
  assert.equal(jump.level, 5);
  assert.equal(jump.currentXpInLevel, 25);
  assert.equal(jump.rank, 'Prata');

  // Negative input clamps safely to level 1 / 0 XP
  const clamped = calculateLevelProgress(-500);
  assert.equal(clamped.level, 1);
  assert.equal(clamped.currentXpInLevel, 0);
  assert.equal(clamped.rank, 'Bronze');

  // Undoing a completed mission when totalXp is 0 clamps cleanly at 0
  const refDate = new Date(2026, 11, 2, 14, 0, 0);
  const state = createSeedState(refDate);
  const completedState = {
    ...state,
    totalXp: 0,
    coins: 0,
    missions: state.missions.map((m, idx) =>
      idx === 0 ? { ...m, completed: true, completedAt: refDate.toISOString() } : m,
    ),
  };
  const { nextState } = toggleMissionCompletionInState(
    completedState,
    completedState.missions[0].id,
    refDate.toISOString(),
  );
  assert.equal(nextState.totalXp, 0);
  assert.equal(nextState.coins, 0);
});

test('toLocalDateISO and midnight ICS time formatting preserve local day and 00:XX hours', () => {
  assert.equal(toLocalDateISO('2026-12-02'), '2026-12-02');
  assert.equal(toLocalDateISO('invalid'), null);
  const localMidnight = new Date(2026, 11, 2, 23, 45, 0);
  assert.equal(toLocalDateISO(localMidnight.toISOString()), '2026-12-02');

  const refDate = new Date(2026, 11, 2, 14, 0, 0);
  const state = createSeedState(refDate);
  const midnightMission = { ...state.missions[0], time: '00:30', durationMin: 30 };
  const ics = generateICSFromMissions([midnightMission], state.attributes);
  assert.match(ics, /DTSTART:\d{8}T003000/);
  assert.match(ics, /DTEND:\d{8}T010000/);
});

