import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computeHealthAnalytics,
  type HealthStoreState,
} from '../../server/health/healthEngine';
import {
  computeObjectiveProgress,
  type MetaObjective,
} from '../../server/objectives/objectivesEngine';

describe('P16 — META Health Engine', () => {
  it('returns null averages when empty and computes deterministic wellness metrics when recorded', () => {
    const empty: HealthStoreState = {
      sleepLogs: [],
      hydrationLogs: [],
      workouts: [],
      goalsByAccount: {},
    };
    const emptyStats = computeHealthAnalytics(empty, 'acc_1', '2026-12-26');
    assert.equal(emptyStats.avgSleepMinutes, null);
    assert.equal(emptyStats.avgRecovery, null);
    assert.equal(emptyStats.healthConnectStatus, 'unavailable');

    const filled: HealthStoreState = {
      sleepLogs: [
        { id: 's1', accountId: 'acc_1', date: '2026-12-25', durationMinutes: 420, quality: 4 },
        { id: 's2', accountId: 'acc_1', date: '2026-12-26', durationMinutes: 480, quality: 5 },
        { id: 's_other', accountId: 'acc_2', date: '2026-12-26', durationMinutes: 100 },
      ],
      hydrationLogs: [
        { id: 'h1', accountId: 'acc_1', date: '2026-12-26', amountMl: 500 },
        { id: 'h2', accountId: 'acc_1', date: '2026-12-26', amountMl: 750 },
      ],
      workouts: [
        {
          id: 'w1',
          accountId: 'acc_1',
          date: '2026-12-26',
          title: 'Treino A',
          durationMinutes: 50,
          recoveryRating: 4,
          exercises: [{ name: 'Agachamento', sets: 3, reps: 10, loadKg: 60 }],
        },
      ],
      goalsByAccount: {},
    };

    const stats = computeHealthAnalytics(filled, 'acc_1', '2026-12-26');
    assert.equal(stats.avgSleepMinutes, 450);
    assert.equal(stats.todayHydrationMl, 1250);
    assert.equal(stats.workoutCount, 1);
    assert.equal(stats.totalVolumeKg, 1800);
    assert.equal(stats.avgRecovery, 4);
  });
});

describe('P17 — META Objectives Engine', () => {
  it('computes deterministic progress for numeric, milestones, and blocked objectives', () => {
    const numeric: MetaObjective = {
      id: 'o1', accountId: 'acc_1', title: 'Reserva', category: 'Finance',
      horizon: 'annual', priority: 'high', metricKind: 'finance_cents',
      targetValue: 100000, currentValue: 25000, linkedModule: 'finance',
      milestones: [], updatedAt: '',
    };
    assert.deepEqual(computeObjectiveProgress(numeric), { percent: 25, status: 'in_progress', nature: 'observed' });

    const ms: MetaObjective = {
      ...numeric,
      id: 'o2',
      metricKind: 'milestones',
      milestones: [
        { id: 'm1', title: 'A', done: true },
        { id: 'm2', title: 'B', done: true },
      ],
    };
    assert.deepEqual(computeObjectiveProgress(ms), { percent: 100, status: 'completed', nature: 'observed' });

    const blocked: MetaObjective = { ...numeric, id: 'o3', blockedReason: 'Aguardando cliente' };
    assert.equal(computeObjectiveProgress(blocked).status, 'blocked');
  });
});
