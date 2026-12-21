import { acknowledgeOperation, commitSnapshotAndOperation, importLegacySnapshot, openChatOutboxDatabase, readSnapshotAndOperations } from '../../src/services/persistence/chatOutboxDb';

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
async function rejects(action: () => Promise<unknown>, message: string) {
  try { await action(); } catch { return; }
  throw new Error(message);
}

async function run() {
  const name = `meta-outbox-browser-${crypto.randomUUID()}`;
  let first = await openChatOutboxDatabase(name);
  let second: IDBDatabase | undefined;
  try {
    const source = { messages: ['synthetic legacy'] };
    await importLegacySnapshot(first, 'owner', source);
    await rejects(() => importLegacySnapshot(first, 'owner', { messages: [] }), 'import overwrote snapshot');
    second = await openChatOutboxDatabase(name);
    const writers = await Promise.allSettled([
      commitSnapshotAndOperation(first, 1, { messages: ['first'] }, { id: 'first', ownerId: 'owner', payload: 1 }),
      commitSnapshotAndOperation(second, 1, { messages: ['second'] }, { id: 'second', ownerId: 'owner', payload: 2 }),
    ]);
    check(writers.filter(x => x.status === 'fulfilled').length === 1, 'concurrent revisions both committed or both failed');
    const before = await readSnapshotAndOperations<{ messages: string[] }, number>(first, 'owner');
    check(before.snapshot?.revision === 2 && before.operations.length === 1, 'snapshot and operation not committed together');
    const id = before.operations[0].id;
    await rejects(() => commitSnapshotAndOperation(first, 2, { messages: ['must roll back'] }, { id, ownerId: 'owner', payload: 3 }), 'duplicate ID accepted');
    check(JSON.stringify(await readSnapshotAndOperations(first, 'owner')) === JSON.stringify(before), 'duplicate operation did not roll back snapshot');
    await rejects(() => readSnapshotAndOperations(first, 'other'), 'cross-account read accepted');
    await rejects(() => acknowledgeOperation(first, 'other', id), 'cross-account acknowledgement accepted');
    first.close(); second.close(); second = undefined;
    first = await openChatOutboxDatabase(name);
    check(JSON.stringify(await readSnapshotAndOperations(first, 'owner')) === JSON.stringify(before), 'records did not survive reopening');
    check(await acknowledgeOperation(first, 'owner', id), 'acknowledgement failed');
    check(!(await acknowledgeOperation(first, 'owner', id)), 'duplicate acknowledgement reported a removal');
    check((await readSnapshotAndOperations(first, 'owner')).operations.length === 0, 'acknowledged operation remains');
  } finally {
    first.close(); second?.close();
    indexedDB.deleteDatabase(name);
  }
}
run().then(() => { document.body.textContent = 'OUTBOX_BROWSER_PASS'; }, (error) => {
  document.body.textContent = `OUTBOX_BROWSER_FAIL: ${error instanceof Error ? error.stack : String(error)}`;
});
