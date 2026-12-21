import assert from 'node:assert/strict';
import test from 'node:test';
import { createImmutableCloudMessage } from './immutableCloudMessage';

const message = {
  userId: 'synthetic-user',
  chatId: 'chat',
  role: 'user',
  content: 'Synthetic message',
  mode: 'geral',
};
const rejected = Object.assign(new Error('create rejected'), { code: 'permission-denied' });

test('a matching immutable message already on the server confirms the replay', async () => {
  let reads = 0;
  await createImmutableCloudMessage(message, async () => { throw rejected; }, async () => {
    reads += 1;
    return { ...message, createdAt: 'original time' };
  });
  assert.equal(reads, 1);
});

test('an unverified replay or a message ID collision still reports a write failure', async () => {
  for (const existing of [undefined, { ...message, content: 'Different content' }]) {
    await assert.rejects(
      createImmutableCloudMessage(message, async () => { throw rejected; }, async () => existing),
      (error) => error === rejected,
    );
  }
});
