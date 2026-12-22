import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDocFromServer, type Firestore } from 'firebase/firestore';
import {
  deleteChatThreadMetadata,
  saveChatThreadMetadata,
} from '../../src/services/chatThreadMetadata';

if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8787') {
  throw new Error('This test requires the local Firestore emulator at 127.0.0.1:8787');
}
const knownRace = process.env.META_TEST_KNOWN_RACES === '1' ? test : test.skip;
const metadata = { title: 'synthetic', mode: 'geral', messageCount: 1, lastMessagePreview: '' };

knownRace('an older queued operation must not recreate a deleted chat', async () => {
  const env = await initializeTestEnvironment({ projectId: 'demo-meta-test', firestore: {
    host: '127.0.0.1', port: 8787, rules: await readFile('firestore.rules', 'utf8'),
  } });
  try {
    const owner = env.authenticatedContext('owner', { email_verified: true }).firestore() as unknown as Firestore;
    const ref = doc(owner, 'users/owner/chats/deletion-race');
    await saveChatThreadMetadata(owner, 'owner', 'deletion-race', metadata);
    await deleteChatThreadMetadata(owner, 'owner', 'deletion-race');
    await saveChatThreadMetadata(owner, 'owner', 'deletion-race', metadata);
    assert.equal((await getDocFromServer(ref)).exists(), false, 'a stale write recreated the deleted chat');
  } finally { await env.cleanup(); }
});

knownRace('an older snapshot must not overwrite newer chat metadata', async () => {
  const env = await initializeTestEnvironment({ projectId: 'demo-meta-test', firestore: {
    host: '127.0.0.1', port: 8787, rules: await readFile('firestore.rules', 'utf8'),
  } });
  try {
    const owner = env.authenticatedContext('owner', { email_verified: true }).firestore() as unknown as Firestore;
    const ref = doc(owner, 'users/owner/chats/stale-race');
    await saveChatThreadMetadata(owner, 'owner', 'stale-race', { ...metadata, title: 'newer', messageCount: 2 });
    await saveChatThreadMetadata(owner, 'owner', 'stale-race', { ...metadata, title: 'older', messageCount: 1 });
    const stored = (await getDocFromServer(ref)).data();
    assert.equal(stored?.title, 'newer', 'stale metadata overwrote the newer title');
    assert.equal(stored?.messageCount, 2, 'stale metadata reduced the message count');
  } finally { await env.cleanup(); }
});
