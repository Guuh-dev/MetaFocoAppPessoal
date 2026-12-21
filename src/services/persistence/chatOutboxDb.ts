/** Atomic local snapshot and outbox storage. Callers must isolate the database per account. */
export interface LocalSnapshot<T> {
  revision: number;
  ownerId: string;
  state: T;
}

export interface OutboxEntry<T> {
  id: string;
  ownerId: string;
  payload: T;
}

export class LocalRevisionConflict extends Error {
  constructor() {
    super('Local state was modified by another writer');
    this.name = 'LocalRevisionConflict';
  }
}

const SNAPSHOTS = 'snapshots';
const OUTBOX = 'outbox';
const STATE_KEY = 'current';

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function completed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
    transaction.onerror = () => { /* abort handles the final error */ };
  });
}

export async function openChatOutboxDatabase(name: string, factory: IDBFactory = indexedDB): Promise<IDBDatabase> {
  const request = factory.open(name, 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore(SNAPSHOTS);
    request.result.createObjectStore(OUTBOX, { keyPath: 'id' });
  };
  return result(request);
}

/** Commit both records together. Duplicate operation IDs are rejected, never overwritten. */
export async function commitSnapshotAndOperation<T, P>(
  db: IDBDatabase,
  expectedRevision: number,
  state: T,
  operation: OutboxEntry<P>,
): Promise<number> {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || !operation.id || !operation.ownerId) {
    throw new Error('Invalid snapshot or operation');
  }
  const tx = db.transaction([SNAPSHOTS, OUTBOX], 'readwrite');
  const done = completed(tx);
  try {
    const snapshots = tx.objectStore(SNAPSHOTS);
    const current = await result(snapshots.get(STATE_KEY)) as LocalSnapshot<T> | undefined;
    if (current && current.ownerId !== operation.ownerId) throw new Error('Snapshot belongs to another account');
    if ((current?.revision ?? 0) !== expectedRevision) {
      tx.abort();
      throw new LocalRevisionConflict();
    }
    const revision = expectedRevision + 1;
    snapshots.put({ revision, ownerId: operation.ownerId, state }, STATE_KEY);
    tx.objectStore(OUTBOX).add(operation);
    await done;
    return revision;
  } catch (error) {
    try { tx.abort(); } catch { /* already completed or aborted */ }
    await done.catch(() => {});
    throw error;
  }
}

export async function readSnapshotAndOperations<T, P>(db: IDBDatabase, ownerId: string): Promise<{
  snapshot: LocalSnapshot<T> | undefined;
  operations: OutboxEntry<P>[];
}> {
  const tx = db.transaction([SNAPSHOTS, OUTBOX], 'readonly');
  const done = completed(tx);
  const [snapshot, entries] = await Promise.all([
    result(tx.objectStore(SNAPSHOTS).get(STATE_KEY)) as Promise<LocalSnapshot<T> | undefined>,
    result(tx.objectStore(OUTBOX).getAll()) as Promise<OutboxEntry<P>[]>,
  ]);
  await done;
  if (snapshot && snapshot.ownerId !== ownerId) throw new Error('Snapshot belongs to another account');
  return { snapshot, operations: entries.filter((entry) => entry.ownerId === ownerId) };
}
