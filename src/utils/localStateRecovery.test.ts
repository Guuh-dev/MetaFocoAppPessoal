import test from 'node:test';
import assert from 'node:assert/strict';
import { readInitialState } from './localStateRecovery';
import { STORAGE_KEY, createNewUserInitialState } from './seedData';

function storage(values: Record<string, string>) {
  return { getItem: (key: string) => values[key] ?? null };
}

test('new and valid states can start normally', () => {
  assert.equal(readInitialState(storage({})).status, 'ready');
  const original = createNewUserInitialState(new Date('2025-01-01T00:00:00Z'));
  const result = readInitialState(storage({ [STORAGE_KEY]: JSON.stringify(original) }));
  assert.equal(result.status, 'ready');
});

test('invalid JSON and invalid objects preserve their exact original content', () => {
  for (const raw of ['{bad', '', '{"foo":"bar"}']) {
    assert.deepEqual(readInitialState(storage({ [STORAGE_KEY]: raw })), {
      status: 'recovery', raw, reason: 'invalid',
    });
  }
});

test('legacy data is not removed or silently replaced with a new account', () => {
  const values = { meta_personal_app_state_v1: '{"old":true}' };
  assert.deepEqual(readInitialState(storage(values)), {
    status: 'recovery', raw: values.meta_personal_app_state_v1, reason: 'legacy',
  });
});

test('storage access errors block startup instead of initializing a new account', () => {
  assert.deepEqual(readInitialState({ getItem: () => { throw new Error('access denied'); } }), {
    status: 'recovery', raw: null, reason: 'unavailable',
  });
});


test('lossy normalization preserves the original for recovery', () => {
  const initial = createNewUserInitialState(new Date('2025-01-01T00:00:00Z'));
  for (const patch of [
    { futureData: { important: true } },
    { totalXp: -10 },
  ]) {
    const raw = JSON.stringify({ ...initial, ...patch });
    assert.deepEqual(readInitialState(storage({ [STORAGE_KEY]: raw })),
      { status: 'recovery', raw, reason: 'invalid' });
  }
});


test('chat response font preference survives reload without entering recovery', () => {
  const initial = createNewUserInitialState(new Date('2025-01-01T00:00:00Z'));
  for (const chatResponseFont of ['sans', 'serif'] as const) {
    const original = {
      ...initial,
      profile: { ...initial.profile, chatResponseFont },
    };
    const result = readInitialState(storage({ [STORAGE_KEY]: JSON.stringify(original) }));
    assert.equal(result.status, 'ready');
    if (result.status === 'ready') {
      assert.equal(result.state.profile.chatResponseFont, chatResponseFont);
    }
  }
});

test('opening state preserves collections beyond former size limits', () => {
  const initial = createNewUserInitialState(new Date('2025-01-01T00:00:00Z'));
  const original = {
    ...initial,
    chatMessages: Array.from({ length: 61 }, (_, i) => ({ id: String(i) })),
    chatThreads: Array.from({ length: 41 }, (_, i) => ({ id: String(i) })),
    orionMemories: Array.from({ length: 81 }, (_, i) => ({ id: String(i) })),
  };
  const result = readInitialState(storage({ [STORAGE_KEY]: JSON.stringify(original) }));
  assert.equal(result.status, 'ready');
  if (result.status === 'ready') {
    assert.equal(result.state.chatMessages?.length, 61);
    assert.equal(result.state.chatThreads?.length, 41);
    assert.equal(result.state.orionMemories?.length, 81);
  }
});
