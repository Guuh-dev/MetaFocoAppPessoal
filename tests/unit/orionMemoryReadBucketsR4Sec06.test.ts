import test from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryOrionMemoryStore } from '../../server/orion/memoryStore';

test('R4-SEC-06: read/delete/count operations never create empty in-memory buckets', async () => {
  const store = new InMemoryOrionMemoryStore();
  const buckets = (store as unknown as { buckets: Map<string, unknown> }).buckets;
  const scope = { accountId: 'acc-empty', projectId: 'proj-empty' };

  assert.equal(await store.get({ ...scope, id: 'missing' }), null);
  assert.deepEqual(await store.list(scope), []);
  assert.deepEqual(await store.search({ ...scope, query: 'qualquer coisa' }), []);
  assert.equal(await store.delete({ ...scope, id: 'missing' }), false);
  assert.equal(await store.count(scope), 0);
  assert.equal(buckets.size, 0, 'read paths must not allocate buckets');

  // A real write still creates exactly one bucket.
  await store.upsert({ ...scope, content: 'memória real' });
  assert.equal(buckets.size, 1);
  assert.equal(await store.count(scope), 1);
});
