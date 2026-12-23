import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { commitSnapshotAndOperation, LocalRevisionConflict, openChatOutboxDatabase, readSnapshotAndOperations } from '../services/persistence/chatOutboxDb';

test('state and account-scoped operation survive database reopening', async () => {
  const factory = new IDBFactory();
  let db = await openChatOutboxDatabase('synthetic', factory);
  assert.equal(await commitSnapshotAndOperation(db, 0, { message: 'one' }, { id: 'op1', ownerId: 'a', payload: 1 }), 1);
  db.close();
  db = await openChatOutboxDatabase('synthetic', factory);
  assert.deepEqual(await readSnapshotAndOperations(db, 'a'), { snapshot: { revision: 1, ownerId: 'a', state: { message: 'one' } }, operations: [{ id: 'op1', ownerId: 'a', payload: 1 }] });
  await assert.rejects(readSnapshotAndOperations(db, 'b'), /another account/);
  await assert.rejects(commitSnapshotAndOperation(db, 1, {}, { id: 'op2', ownerId: 'b', payload: 2 }), /another account/);
  db.close();
});

test('concurrent stale writers and duplicate operation IDs do not overwrite state', async () => {
  const factory = new IDBFactory();
  const first = await openChatOutboxDatabase('synthetic', factory);
  const second = await openChatOutboxDatabase('synthetic', factory);
  const outcomes = await Promise.allSettled([
    commitSnapshotAndOperation(first, 0, 'first', { id: 'same', ownerId: 'a', payload: 1 }),
    commitSnapshotAndOperation(second, 0, 'second', { id: 'other', ownerId: 'a', payload: 2 }),
  ]);
  assert.equal(outcomes.filter((x) => x.status === 'fulfilled').length, 1);
  const rejected = outcomes.find((x) => x.status === 'rejected') as PromiseRejectedResult;
  assert.ok(rejected.reason instanceof LocalRevisionConflict);
  const before = await readSnapshotAndOperations(first, 'a');
  await assert.rejects(commitSnapshotAndOperation(first, 1, 'overwritten', { id: 'same', ownerId: 'a', payload: 3 }));
  assert.deepEqual(await readSnapshotAndOperations(first, 'a'), before);
  first.close();
  second.close();
});

test('legacy import never replaces a snapshot and ACK is account scoped', async () => {
  const { importLegacySnapshot, acknowledgeOperation } = await import('../services/persistence/chatOutboxDb');
  const factory = new IDBFactory();
  const db = await openChatOutboxDatabase('synthetic-migration', factory);
  const original = { messages: ['preserved'] };
  await importLegacySnapshot(db, 'owner', original);
  await assert.rejects(importLegacySnapshot(db, 'owner', { messages: [] }), /must not be replaced/);
  await commitSnapshotAndOperation(db, 1, original, { id: 'queued', ownerId: 'owner', payload: 'op' });
  await assert.rejects(acknowledgeOperation(db, 'other', 'queued'), /another account/);
  assert.equal((await readSnapshotAndOperations(db, 'owner')).operations.length, 1);
  assert.equal(await acknowledgeOperation(db, 'owner', 'queued'), true);
  assert.equal(await acknowledgeOperation(db, 'owner', 'queued'), false);
  assert.deepEqual((await readSnapshotAndOperations(db, 'owner')).snapshot?.state, original);
  db.close();
});
