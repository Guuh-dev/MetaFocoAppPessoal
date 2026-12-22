import test from 'node:test';
import assert from 'node:assert/strict';
import { AppPersistenceBridge } from '../../src/services/persistence/appPersistenceBridge';
import { createInMemoryTransactionalDriver } from '../../src/services/persistence/metaLocalDb';
import { createNewUserInitialState, STORAGE_KEY } from '../../src/utils/seedData';
import type { ChatMessage, OrionMemory } from '../../src/types/meta';

test('AppPersistenceBridge (P0): non-destructive legacy localStorage migration isolates anonymous data from signed-in accounts', async () => {
  const legacyState = createNewUserInitialState(new Date('2026-12-21T12:00:00.000Z'));
  legacyState.profile.name = 'Gustavo Legado';
  const storageMap = new Map<string, string>([[STORAGE_KEY, JSON.stringify(legacyState)]]);
  const fakeStorage = {
    getItem: (key: string) => storageMap.get(key) ?? null,
    setItem: (key: string, val: string) => {
      storageMap.set(key, val);
    },
  };

  const bridge = new AppPersistenceBridge({
    driver: createInMemoryTransactionalDriver(),
    legacyStorage: fakeStorage,
    enableBroadcast: false,
  });

  try {
    // Signed-in account must NOT silently claim anonymous legacy localStorage data
    const signedInHydrate = await bridge.hydrateForAccount({ accountId: 'google-uid-123' });
    assert.equal(signedInHydrate.migratedLegacy, false);
    assert.equal(signedInHydrate.snapshotState, null);

    // Local guest namespace migrates legacy data non-destructively (preserving original localStorage key)
    const guestHydrate = await bridge.hydrateForAccount({ accountId: null });
    assert.equal(guestHydrate.migratedLegacy, true);
    assert.equal(guestHydrate.snapshotState?.profile.name, 'Gustavo Legado');
    assert.ok(storageMap.has(STORAGE_KEY));
  } finally {
    bridge.close();
  }
});

test('AppPersistenceBridge (P0): commits state + cloud outbox atomically, survives restart, and isolates accounts on drain', async () => {
  let nowMs = Date.parse('2026-12-21T15:00:00.000Z');
  const sharedDriver = createInMemoryTransactionalDriver();
  const bridgeBeforeReload = new AppPersistenceBridge({
    driver: sharedDriver,
    legacyStorage: null,
    nowFn: () => nowMs,
    enableBroadcast: false,
  });

  const stateA = createNewUserInitialState(new Date(nowMs));
  const mem: OrionMemory = {
    id: 'mem-p0-1',
    content: 'Preferência de foco profundo das 08h às 11h',
    category: 'preferencia',
    source: 'usuario',
    createdAt: new Date(nowMs).toISOString(),
    updatedAt: new Date(nowMs).toISOString(),
  };
  const msg: ChatMessage = {
    id: 'msg-p0-1',
    role: 'user',
    content: 'Organiza minha manhã offline',
    mode: 'agenda',
    createdAt: new Date(nowMs).toISOString(),
  };

  const commit = await bridgeBeforeReload.commitStateAndOutbox({
    accountId: 'uid-owner',
    state: stateA,
    outboxOps: [
      {
        entityType: 'memory',
        entityId: mem.id,
        action: 'upsert',
        payload: { memory: mem },
      },
      {
        entityType: 'chat_message',
        entityId: msg.id,
        action: 'upsert',
        payload: { chatId: 'chat-1', message: msg },
      },
    ],
  });
  assert.equal(commit.ok, true);
  assert.equal(commit.health.pendingOutboxCount, 2);
  bridgeBeforeReload.close();

  // Simulate full app restart by instantiating a new bridge over the same persistent driver
  const bridgeAfterReload = new AppPersistenceBridge({
    driver: sharedDriver,
    legacyStorage: null,
    nowFn: () => nowMs,
    enableBroadcast: false,
  });

  try {
    const hydrated = await bridgeAfterReload.hydrateForAccount({ accountId: 'uid-owner' });
    assert.equal(hydrated.revision, 1);
    assert.equal(hydrated.health.pendingOutboxCount, 2);

    const dispatched: string[] = [];
    const dispatcher = {
      updateChatThreadMeta: async () => undefined,
      appendChatMessage: async (uid: string, chatId: string, message: ChatMessage) => {
        dispatched.push(`msg:${uid}:${chatId}:${message.id}`);
      },
      deleteChatThread: async () => undefined,
      saveOrionMemory: async (uid: string, memory: OrionMemory) => {
        dispatched.push(`mem:${uid}:${memory.id}`);
      },
      deleteOrionMemory: async () => undefined,
    };

    // Wrong active account must dispatch ZERO operations
    const blocked = await bridgeAfterReload.drainCloudOutbox({
      accountId: 'uid-owner',
      getActiveAccountId: () => 'uid-other',
      dispatcher,
    });
    assert.equal(blocked.result.succeeded, 0);
    assert.equal(blocked.result.skippedWrongAccount, 2);
    assert.deepEqual(dispatched, []);

    // Correct active account drains both operations cleanly in order
    nowMs += 1_000;
    const drained = await bridgeAfterReload.drainCloudOutbox({
      accountId: 'uid-owner',
      getActiveAccountId: () => 'uid-owner',
      dispatcher,
    });
    assert.equal(drained.result.succeeded, 2);
    assert.equal(drained.health.pendingOutboxCount, 0);
    assert.deepEqual(dispatched, ['mem:uid-owner:mem-p0-1', 'msg:uid-owner:chat-1:msg-p0-1']);
  } finally {
    bridgeAfterReload.close();
  }
});

test('AppPersistenceBridge (P0): localStorage quota error does not fail durable IndexedDB commit', async () => {
  const fullLocalStorage = {
    getItem: () => null,
    setItem: () => {
      const err = new Error('QuotaExceededError');
      err.name = 'QuotaExceededError';
      throw err;
    },
  };
  const bridge = new AppPersistenceBridge({
    driver: createInMemoryTransactionalDriver(),
    legacyStorage: fullLocalStorage,
    enableBroadcast: false,
  });

  try {
    const state = createNewUserInitialState(new Date('2026-12-21T15:00:00.000Z'));
    const res = await bridge.commitStateAndOutbox({
      accountId: null,
      state,
    });
    assert.equal(res.ok, true);
    assert.equal(res.legacyMirrorFailed, true);
    assert.equal(res.quotaExceeded, false);
    assert.equal(res.revision, 1);
  } finally {
    bridge.close();
  }
});
