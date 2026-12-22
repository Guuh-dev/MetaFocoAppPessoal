import test from 'node:test';
import assert from 'node:assert/strict';
import { createChatThreadSyncQueue, mergeLoadedChatMessages } from './chatThreadSyncQueue';
import type { ChatMessage, ChatThread } from '../types/meta';

const message = { id: 'm1', role: 'user', content: 'typed locally', timestamp: '2025-01-01T00:00:00Z' } as unknown as ChatMessage;
const thread: ChatThread = { id: 't1', title: 'chat', mode: 'geral', messages: [], createdAt: '2025-01-01', updatedAt: '2025-01-01' };

test('waits for the actual React state commit before syncing and appends once', async () => {
  const calls: string[] = [];
  const queue = createChatThreadSyncQueue({
    updateMeta: async (_uid, saved) => { calls.push(`meta:${saved.messages.length}`); },
    appendMessage: async (_uid, _id, saved) => { calls.push(`message:${saved.id}`); },
    onFailure: () => { calls.push('failed'); },
  });
  queue.setActiveUser('owner');
  const revision = queue.enqueue('owner', 't1', [message]);
  await queue.drain([thread]); // React has not executed its updater yet
  assert.deepEqual(calls, []);
  const committed = queue.markCommitted({ ...thread, messages: [message] }, revision);
  await queue.drain([committed]);
  await queue.drain([committed]); // effect replay does not repeat the side effect
  assert.deepEqual(calls, ['meta:1', 'message:m1']);
});

test('late cloud read does not replace locally typed messages', () => {
  const typed = { ...thread, messages: [message] };
  const cloud = { ...message, id: 'old' };
  assert.deepEqual(mergeLoadedChatMessages([typed], 't1', [cloud])[0].messages, [message]);
  assert.deepEqual(mergeLoadedChatMessages([thread], 't1', [cloud])[0].messages, [cloud]);
});

test('failed cloud writes are reported', async () => {
  let failed = 0;
  const queue = createChatThreadSyncQueue({ updateMeta: async () => { throw new Error('offline'); }, appendMessage: async () => {}, onFailure: () => { failed++; } });
  queue.setActiveUser('owner');
  const rev = queue.enqueue('owner', 't1', [message]);
  await queue.drain([queue.markCommitted(thread, rev)]);
  assert.equal(failed, 1);
});


test('failed operations remain queued and block later operations until retried', async () => {
  const calls: string[] = [];
  let offline = true;
  const queue = createChatThreadSyncQueue({
    updateMeta: async () => { calls.push('meta'); if (offline) throw new Error('offline'); },
    appendMessage: async (_uid, _id, saved) => { calls.push(saved.id); },
    onFailure: () => { calls.push('failed'); },
  });
  queue.setActiveUser('owner');
  const first = queue.enqueue('owner', 't1', [message]);
  const second = queue.enqueue('owner', 't1', [{ ...message, id: 'm2' }]);
  const committed = queue.markCommitted(thread, second);
  assert.ok(second > first);
  await queue.drain([committed]);
  assert.deepEqual(calls, ['meta', 'failed']);
  offline = false;
  await queue.drain([committed]);
  assert.deepEqual(calls, ['meta', 'failed', 'meta', 'm1', 'meta', 'm2']);
});


test('pending operations never retry under another account', async () => {
  const calls: string[] = [];
  const queue = createChatThreadSyncQueue({
    updateMeta: async (uid) => { calls.push(uid); },
    appendMessage: async (uid) => { calls.push(uid); },
    onFailure: () => {},
  });
  queue.setActiveUser('owner');
  const revision = queue.enqueue('owner', 't1', [message]);
  const committed = queue.markCommitted(thread, revision);
  queue.setActiveUser('other');
  await queue.drain([committed]);
  assert.deepEqual(calls, []);
  queue.setActiveUser('owner');
  await queue.drain([committed]);
  assert.deepEqual(calls, ['owner', 'owner']);
});

test('another account can sync its own queued work while the first account remains pending', async () => {
  const calls: string[] = [];
  const queue = createChatThreadSyncQueue({
    updateMeta: async (uid) => { calls.push(`meta:${uid}`); },
    appendMessage: async (uid) => { calls.push(`message:${uid}`); },
    onFailure: () => {},
  });
  const first = queue.enqueue('first', 't1', [message]);
  const second = queue.enqueue('second', 't2', [message]);
  const threads = [queue.markCommitted(thread, first), queue.markCommitted({ ...thread, id: 't2' }, second)];
  queue.setActiveUser('second');
  await queue.drain(threads);
  assert.deepEqual(calls, ['meta:second', 'message:second']);
  queue.setActiveUser('first');
  await queue.drain(threads);
  assert.deepEqual(calls, ['meta:second', 'message:second', 'meta:first', 'message:first']);
});

test('a queued drain cannot use stale threads after switching away and back', async () => {
  const calls: string[] = [];
  let release!: () => void;
  let entered!: () => void;
  const started = new Promise<void>((resolve) => { entered = resolve; });
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  let firstCall = true;
  const queue = createChatThreadSyncQueue({
    updateMeta: async (_uid, current) => {
      calls.push(current.title);
      if (firstCall) { firstCall = false; entered(); await blocked; }
    },
    appendMessage: async () => { calls.push('message'); },
    onFailure: () => {},
  });
  queue.setActiveUser('owner');
  const revision = queue.enqueue('owner', 't1', [message]);
  const stale = queue.markCommitted({ ...thread, title: 'stale' }, revision);
  const running = queue.drain([stale]);
  await started;
  const waiting = queue.drain([stale]);
  queue.setActiveUser('other');
  queue.setActiveUser('owner');
  const fresh = queue.drain([queue.markCommitted({ ...thread, title: 'fresh' }, revision)]);
  release();
  await Promise.all([running, waiting, fresh]);
  assert.deepEqual(calls, ['stale', 'fresh', 'message']);
});

test('an account switch during an append retains unsent messages for their owner', async () => {
  const calls: string[] = [];
  let release!: () => void;
  let entered!: () => void;
  const started = new Promise<void>((resolve) => { entered = resolve; });
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  let firstAppend = true;
  const queue = createChatThreadSyncQueue({
    updateMeta: async () => {},
    appendMessage: async (uid, _threadId, saved) => {
      calls.push(`${uid}:${saved.id}`);
      if (firstAppend) { firstAppend = false; entered(); await blocked; }
    },
    onFailure: () => {},
  });
  const first = queue.enqueue('first', 't1', [message, { ...message, id: 'm2' }]);
  const second = queue.enqueue('second', 't2', [{ ...message, id: 'other' }]);
  const threads = [queue.markCommitted(thread, first), queue.markCommitted({ ...thread, id: 't2' }, second)];
  queue.setActiveUser('first');
  const running = queue.drain(threads);
  await started;
  queue.setActiveUser('second');
  const next = queue.drain(threads);
  release();
  await Promise.all([running, next]);
  assert.deepEqual(calls, ['first:m1', 'second:other']);
  queue.setActiveUser('first');
  await queue.drain(threads);
  assert.deepEqual(calls, ['first:m1', 'second:other', 'first:m1', 'first:m2']);
});
