import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MetaLocalDatabase,
  createInMemoryTransactionalDriver,
} from '../../src/services/persistence/metaLocalDb';

test('MetaLocalDatabase: atomic snapshot + outbox commit and strict account isolation during drain', async () => {
  let nowMs = Date.parse('2026-12-21T12:00:00.000Z');
  const db = new MetaLocalDatabase({
    driver: createInMemoryTransactionalDriver(),
    nowFn: () => nowMs,
    enableBroadcast: false,
  });

  try {
    const commitA = await db.commitSnapshotWithOutbox({
      accountId: 'user-a',
      state: { missions: [{ id: 'm1', title: 'Estudar Postgres' }] },
      outboxOps: [
        {
          id: 'op-a-1',
          entityType: 'workspace_sync',
          entityId: 'm1',
          action: 'upsert',
          payload: { title: 'Estudar Postgres' },
        },
        {
          id: 'op-a-2',
          entityType: 'memory',
          entityId: 'mem1',
          action: 'upsert',
          payload: { text: 'Focar em manhãs' },
        },
      ],
    });
    assert.equal(commitA.ok, true);
    if (!commitA.ok) return;
    assert.equal(commitA.snapshot.revision, 1);
    assert.equal(commitA.queuedOps.length, 2);

    const commitB = await db.commitSnapshotWithOutbox({
      accountId: 'user-b',
      state: { missions: [{ id: 'm2', title: 'Outra conta' }] },
      outboxOps: [
        {
          id: 'op-b-1',
          entityType: 'workspace_sync',
          entityId: 'm2',
          action: 'upsert',
          payload: { title: 'Outra conta' },
        },
      ],
    });
    assert.equal(commitB.ok, true);

    // Simulate account switch mid-drain: after first op succeeds, active account switches to user-b
    let activeAccount = 'user-a';
    const dispatchedIds: string[] = [];
    const drainResult = await db.drainOutbox({
      accountId: 'user-a',
      getActiveAccountId: () => activeAccount,
      dispatch: async (op) => {
        dispatchedIds.push(op.id);
        activeAccount = 'user-b';
      },
    });

    assert.deepEqual(dispatchedIds, ['op-a-1']);
    assert.equal(drainResult.succeeded, 1);
    assert.equal(drainResult.skippedWrongAccount, 1);
    assert.equal(drainResult.remainingPending, 1);

    // User B outbox remains completely untouched
    const userBOps = await db.listOutbox('user-b');
    assert.equal(userBOps.length, 1);
    assert.equal(userBOps[0].id, 'op-b-1');

    // Switching back to user-a drains the remaining op
    nowMs += 1_000;
    activeAccount = 'user-a';
    const drain2 = await db.drainOutbox({
      accountId: 'user-a',
      getActiveAccountId: () => activeAccount,
      dispatch: async (op) => {
        dispatchedIds.push(op.id);
      },
    });
    assert.equal(drain2.succeeded, 1);
    assert.equal(drain2.remainingPending, 0);
    assert.deepEqual(dispatchedIds, ['op-a-1', 'op-a-2']);
  } finally {
    db.close();
  }
});

test('MetaLocalDatabase: exponential backoff, dead-letter transition, and explicit recovery', async () => {
  let nowMs = Date.parse('2026-12-21T12:00:00.000Z');
  const db = new MetaLocalDatabase({
    driver: createInMemoryTransactionalDriver(),
    nowFn: () => nowMs,
    enableBroadcast: false,
  });

  try {
    await db.commitSnapshotWithOutbox({
      accountId: 'owner-1',
      state: { version: 3 },
      outboxOps: [
        {
          id: 'op-flaky',
          entityType: 'chat_message',
          entityId: 'msg-1',
          action: 'upsert',
          payload: { content: 'Olá Orion' },
          maxAttempts: 2,
        },
      ],
    });

    // Attempt 1 fails -> enters backoff
    const attempt1 = await db.drainOutbox({
      accountId: 'owner-1',
      getActiveAccountId: () => 'owner-1',
      baseBackoffMs: 5_000,
      dispatch: async () => {
        throw new Error('network_offline');
      },
    });
    assert.equal(attempt1.failed, 1);
    assert.equal(attempt1.deadLettered, 0);

    // Immediate retry before backoff expires is skipped
    nowMs += 1_000;
    const skipped = await db.drainOutbox({
      accountId: 'owner-1',
      getActiveAccountId: () => 'owner-1',
      dispatch: async () => {
        throw new Error('should_not_run');
      },
    });
    assert.equal(skipped.skippedBackoff, 1);
    assert.equal(skipped.attempted, 0);

    // Attempt 2 after backoff expires -> moves to dead_letter
    nowMs += 6_000;
    const attempt2 = await db.drainOutbox({
      accountId: 'owner-1',
      getActiveAccountId: () => 'owner-1',
      baseBackoffMs: 5_000,
      dispatch: async () => {
        throw new Error('still_offline');
      },
    });
    assert.equal(attempt2.failed, 1);
    assert.equal(attempt2.deadLettered, 1);
    assert.equal(attempt2.remainingPending, 0);

    const opsAfterDeadLetter = await db.listOutbox('owner-1');
    assert.equal(opsAfterDeadLetter[0].status, 'dead_letter');

    // Explicit dead-letter recovery resets attempts and drains successfully
    const resetCount = await db.retryDeadLetters('owner-1');
    assert.equal(resetCount, 1);

    const recovered = await db.drainOutbox({
      accountId: 'owner-1',
      getActiveAccountId: () => 'owner-1',
      dispatch: async () => undefined,
    });
    assert.equal(recovered.succeeded, 1);
    assert.equal(recovered.remainingPending, 0);
  } finally {
    db.close();
  }
});

test('MetaLocalDatabase: legacy localStorage migration quarantines corrupt state and preserves valid data', async () => {
  const db = new MetaLocalDatabase({
    driver: createInMemoryTransactionalDriver(),
    enableBroadcast: false,
  });

  try {
    const corruptStorage = {
      getItem: (key: string) => (key === 'meta_state_v2' ? '{corrupt_json:::' : null),
    };
    const corruptRes = await db.migrateLegacyLocalStorage<{ tasks: string[] }>({
      storage: corruptStorage,
      legacyKey: 'meta_state_v2',
      accountId: 'owner-1',
      validate: (parsed) =>
        parsed && typeof parsed === 'object' && Array.isArray((parsed as { tasks?: unknown }).tasks)
          ? (parsed as { tasks: string[] })
          : null,
    });
    assert.equal(corruptRes.status, 'quarantined_corrupt');
    assert.ok(corruptRes.quarantineId);

    const quarantined = await db.listQuarantinedStates('owner-1');
    assert.equal(quarantined.length, 1);
    assert.equal(quarantined[0].rawPayload, '{corrupt_json:::');

    const validStorage = {
      getItem: (key: string) =>
        key === 'meta_state_v2' ? JSON.stringify({ tasks: ['Planejar semana'] }) : null,
    };
    const validRes = await db.migrateLegacyLocalStorage<{ tasks: string[] }>({
      storage: validStorage,
      legacyKey: 'meta_state_v2',
      accountId: 'owner-2',
      validate: (parsed) =>
        parsed && typeof parsed === 'object' && Array.isArray((parsed as { tasks?: unknown }).tasks)
          ? (parsed as { tasks: string[] })
          : null,
    });
    assert.equal(validRes.status, 'migrated');
    assert.deepEqual(validRes.snapshot?.state, { tasks: ['Planejar semana'] });

    // Second migration call is idempotent
    const secondRes = await db.migrateLegacyLocalStorage<{ tasks: string[] }>({
      storage: validStorage,
      legacyKey: 'meta_state_v2',
      accountId: 'owner-2',
      validate: () => null,
    });
    assert.equal(secondRes.status, 'already_migrated');
  } finally {
    db.close();
  }
});

test('MetaLocalDatabase: quota exceeded is handled gracefully without throwing or corrupting prior snapshot', async () => {
  const db = new MetaLocalDatabase({
    driver: createInMemoryTransactionalDriver({ maxBytes: 400 }),
    enableBroadcast: false,
  });

  try {
    const okCommit = await db.commitSnapshotWithOutbox({
      accountId: 'owner-q',
      state: { note: 'compact' },
    });
    assert.equal(okCommit.ok, true);

    const hugeCommit = await db.commitSnapshotWithOutbox({
      accountId: 'owner-q',
      state: { note: 'x'.repeat(2_000) },
    });
    assert.equal(hugeCommit.ok, false);
    if (!hugeCommit.ok) {
      assert.equal(hugeCommit.quotaExceeded, true);
    }

    const loaded = await db.loadSnapshot<{ note: string }>('owner-q');
    assert.equal(loaded?.state.note, 'compact');
  } finally {
    db.close();
  }
});
