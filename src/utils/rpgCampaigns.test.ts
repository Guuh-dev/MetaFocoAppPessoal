import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCampaignProgress, computeProtectedStreak } from './rpgCampaigns';

test('computeCampaignProgress calculates weighted milestone progress accurately', () => {
  const progress = computeCampaignProgress({
    id: 'camp-saas',
    title: 'Launch First SaaS',
    category: 'saas',
    milestones: [
      { id: 'm1', title: 'MVP scope', evidenceRequired: 'Spec committed', weight: 1, completedAtIso: '2026-12-01T10:00:00Z' },
      { id: 'm2', title: 'Billing live', evidenceRequired: 'Test payment receipt', weight: 2, completedAtIso: '2026-12-10T10:00:00Z' },
      { id: 'm3', title: 'First 10 users', evidenceRequired: 'Analytics screenshot', weight: 1 },
    ],
  });
  assert.equal(progress.completedCount, 2);
  assert.equal(progress.totalCount, 3);
  assert.equal(progress.weightedPercent, 75);
  assert.equal(progress.completed, false);
});

test('computeProtectedStreak preserves streak across rest/shield days without inflating count', () => {
  const result = computeProtectedStreak({
    completedDates: ['2026-12-20', '2026-12-19', '2026-12-17', '2026-12-16'],
    restOrShieldDates: ['2026-12-18'],
    todayIso: '2026-12-20',
  });
  assert.equal(result.streakDays, 4);
  assert.equal(result.shieldsUsed, 1);

  const missed = computeProtectedStreak({
    completedDates: ['2026-12-20', '2026-12-17'],
    restOrShieldDates: [],
    todayIso: '2026-12-20',
  });
  assert.equal(missed.streakDays, 1);
  assert.equal(missed.shieldsUsed, 0);
});
