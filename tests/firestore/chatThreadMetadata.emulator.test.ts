import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocFromServer, serverTimestamp, setDoc, Timestamp, updateDoc, type Firestore } from 'firebase/firestore';
import { saveChatThreadMetadata } from '../../src/services/chatThreadMetadata';

// Never point this destructive synthetic test at a real project or endpoint.
const projectId = 'demo-meta-test';
if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8787') {
  throw new Error('This test requires the local Firestore emulator at 127.0.0.1:8787');
}

test('chat metadata transactions obey rules and preserve creation time', async () => {
  const environment = await initializeTestEnvironment({
    projectId,
    firestore: { host: '127.0.0.1', port: 8787, rules: await readFile('firestore.rules', 'utf8') },
  });
  try {
    await environment.clearFirestore();
    const owner = environment.authenticatedContext('owner', { email_verified: true }).firestore() as unknown as Firestore;
    const secondOwner = environment.authenticatedContext('owner', { email_verified: true }).firestore() as unknown as Firestore;
    const other = environment.authenticatedContext('other', { email_verified: true }).firestore() as unknown as Firestore;
    const unverified = environment.authenticatedContext('owner', { email_verified: false }).firestore() as unknown as Firestore;
    const anonymous = environment.unauthenticatedContext().firestore() as unknown as Firestore;
    const path = 'users/owner/chats/chat1';
    const ref = doc(owner, path);
    const metadata = { title: 'First', mode: 'geral', messageCount: 1, lastMessagePreview: 'synthetic' };

    assert.equal((await assertSucceeds(getDoc(ref))).exists(), false);
    await assertFails(getDoc(doc(other, path)));
    await assertFails(getDoc(doc(unverified, path)));
    await assertFails(getDoc(doc(anonymous, path)));
    await assertFails(saveChatThreadMetadata(other, 'owner', 'chat1', metadata));
    await Promise.all([
      saveChatThreadMetadata(owner, 'owner', 'chat1', metadata),
      saveChatThreadMetadata(secondOwner, 'owner', 'chat1', { ...metadata, title: 'Second' }),
    ]);

    const created = (await assertSucceeds(getDoc(ref))).data();
    assert.ok(created?.createdAt);
    assert.equal(created.userId, 'owner');
    assert.ok(['First', 'Second'].includes(created.title));
    const originalTimestamp = created.createdAt.toMillis();
    await assertFails(updateDoc(ref, { createdAt: Timestamp.fromMillis(0), updatedAt: serverTimestamp() }));
    await saveChatThreadMetadata(owner, 'owner', 'chat1', { ...metadata, title: 'Updated' });
    const updated = (await getDoc(ref)).data();
    assert.equal(updated?.createdAt.toMillis(), originalTimestamp);
    assert.equal(updated?.title, 'Updated');
    await assertFails(getDoc(doc(other, path)));
    await assertFails(saveChatThreadMetadata(other, 'owner', 'chat1', metadata));
    await environment.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore() as unknown as Firestore, 'users/owner/chats/foreign'), {
        ...created, userId: 'other',
      });
    });
    await assertFails(getDoc(doc(owner, 'users/owner/chats/foreign')));
    await assertFails(saveChatThreadMetadata(owner, 'owner', 'foreign', metadata));
  } finally {
    await environment.cleanup();
  }
});

test('a disconnected transport does not acknowledge metadata writes', { timeout: 60000 }, async () => {
  const net = await import('node:net');
  const sockets = new Set<import('node:net').Socket>();
  let blocked = false;
  const proxy = net.createServer((client) => {
    if (blocked) { client.destroy(); return; }
    const upstream = net.connect(8787, '127.0.0.1');
    sockets.add(client);
    sockets.add(upstream);
    client.on('error', () => {});
    upstream.on('error', () => {});
    client.on('close', () => { sockets.delete(client); upstream.destroy(); });
    upstream.on('close', () => { sockets.delete(upstream); client.destroy(); });
    client.pipe(upstream).pipe(client);
  });
  await new Promise<void>((resolve, reject) => proxy.listen(0, '127.0.0.1', resolve).once('error', reject));
  const address = proxy.address();
  if (!address || typeof address === 'string') throw new Error('Cannot start local proxy');
  let environment: RulesTestEnvironment | undefined;
  let verifier: RulesTestEnvironment | undefined;
  try {
    environment = await initializeTestEnvironment({
      projectId,
      firestore: { host: '127.0.0.1', port: address.port, rules: await readFile('firestore.rules', 'utf8') },
    });
    const owner = environment.authenticatedContext('owner', { email_verified: true }).firestore() as unknown as Firestore;
    const metadata = { title: 'Before', mode: 'geral', messageCount: 1, lastMessagePreview: 'synthetic' };
    await saveChatThreadMetadata(owner, 'owner', 'network-test', metadata);
    blocked = true;
    for (const socket of sockets) socket.destroy();
    const transaction = saveChatThreadMetadata(owner, 'owner', 'network-test', { ...metadata, title: 'Disconnected' });
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const result = await Promise.race([
      transaction.then(() => 'confirmed', () => 'rejected'),
      new Promise<'timeout'>((resolve) => { timeout = setTimeout(() => resolve('timeout'), 35000); }),
    ]).finally(() => clearTimeout(timeout));
    assert.equal(result, 'rejected', `disconnected transaction: ${result}`);
    verifier = await initializeTestEnvironment({ projectId, firestore: { host: '127.0.0.1', port: 8787 } });
    const independent = verifier.authenticatedContext('owner', { email_verified: true }).firestore() as unknown as Firestore;
    const stored = await getDocFromServer(doc(independent, 'users/owner/chats/network-test'));
    assert.equal(stored.data()?.title, 'Before');
  } finally {
    blocked = false;
    for (const socket of sockets) socket.destroy();
    await environment?.cleanup();
    await verifier?.cleanup();
    await new Promise<void>((resolve) => proxy.close(() => resolve()));
  }
});
