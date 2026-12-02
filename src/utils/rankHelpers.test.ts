import test from 'node:test';
import assert from 'node:assert/strict';
import { getRankSummary, getRewardTierInfo } from './rankHelpers';

test('getRankSummary returns Bronze at level 1 and 4 levels remaining to Prata', () => {
  const summary = getRankSummary(1);
  assert.equal(summary.current.id, 'bronze');
  assert.equal(summary.next?.id, 'prata');
  assert.equal(summary.levelsToNext, 4);
});

test('getRankSummary reaches Mestre at level 30 with no next rank', () => {
  const summary = getRankSummary(32);
  assert.equal(summary.current.id, 'mestre');
  assert.equal(summary.next, null);
  assert.equal(summary.levelsToNext, 0);
});

test('getRewardTierInfo classifies rarity and calculates affordability progress', () => {
  const classic = getRewardTierInfo(80, 40);
  assert.equal(classic.label, 'Clássica');
  assert.equal(classic.canAfford, false);
  assert.equal(classic.progressPercent, 50);
  assert.equal(classic.missingCoins, 40);

  const epic = getRewardTierInfo(240, 300);
  assert.equal(epic.label, 'Épica');
  assert.equal(epic.canAfford, true);
  assert.equal(epic.progressPercent, 100);
  assert.equal(epic.missingCoins, 0);
});
