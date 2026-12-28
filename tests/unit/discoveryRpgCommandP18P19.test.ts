import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { normalizeEntityKey } from '../../server/orion/discovery/discoveryEngine';
import {
  awardXpIdempotent,
  computeLevelFromXp,
  type RpgStoreState,
} from '../../server/rpg/rpgEngine';
import { COMMAND_PALETTE_ITEMS } from '../../server/commandCenter/commandCenterEngine';
import { META_MODULE_REGISTRY } from '../../src/constants/moduleRegistry';

describe('Orion Discovery — Personal Context Engine', () => {
  it('normalizes entity keys deterministically for deduplication', () => {
    assert.equal(normalizeEntityKey('Inteligência Artificial!'), 'inteligencia_artificial');
    assert.equal(normalizeEntityKey('  TypeScript  '), 'typescript');
  });
});

describe('P18 — META RPG Engine', () => {
  it('awards XP idempotently, computes levels, and respects gamificationEnabled toggle', () => {
    const state: RpgStoreState = { profiles: {} };
    const first = awardXpIdempotent(state, {
      accountId: 'acc_1',
      category: 'dev',
      xp: 300,
      reason: 'Release concluída',
      idempotencyKey: 'rel_1',
    });
    assert.equal(first.awarded, true);
    assert.equal(first.deduplicated, false);
    assert.equal(first.profile.totalXp, 300);
    assert.equal(first.profile.level, computeLevelFromXp(300));
    assert.equal(first.profile.level, 2);

    const replay = awardXpIdempotent(state, {
      accountId: 'acc_1',
      category: 'dev',
      xp: 300,
      reason: 'Release concluída',
      idempotencyKey: 'rel_1',
    });
    assert.equal(replay.awarded, false);
    assert.equal(replay.deduplicated, true);
    assert.equal(replay.profile.totalXp, 300);

    // Disable gamification -> zero XP awarded
    state.profiles.acc_1.gamificationEnabled = false;
    const disabled = awardXpIdempotent(state, {
      accountId: 'acc_1',
      category: 'health',
      xp: 50,
      reason: 'Treino',
      idempotencyKey: 'wrk_1',
    });
    assert.equal(disabled.awarded, false);
    assert.equal(disabled.profile.totalXp, 300);
  });
});

describe('P19 — Command Center & Module Registry', () => {
  it('registers all P12-P19 + Discovery + Integration Hub workspaces in palette and registry', () => {
    assert.ok(COMMAND_PALETTE_ITEMS.some((i) => i.hashTarget === '#v3-discovery'));
    assert.ok(COMMAND_PALETTE_ITEMS.some((i) => i.hashTarget === '#v3-rpg'));
    assert.ok(COMMAND_PALETTE_ITEMS.some((i) => i.hashTarget === '#v3-command'));
    assert.ok(META_MODULE_REGISTRY.length >= 10);
  });
});
