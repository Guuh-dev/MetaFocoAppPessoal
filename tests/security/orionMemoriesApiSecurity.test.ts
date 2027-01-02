import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createMetaApp } from '../../server';
import {
  InMemoryOrionMemoryStore,
  deriveOrionAccountId,
} from '../../server/orion/memoryStore';

const NOW_MS = Date.parse('2026-12-21T12:00:00.000Z');
const KEY_OWNER_A = 'security-orion-key-owner-a-1234567890';
const KEY_OWNER_B = 'security-orion-key-owner-b-0987654321';
const SECRET_MARKER = 'SEGREDO_DE_OUTRA_CONTA_NAO_VAZAR_9f3a';
const ACCOUNT_B_MARKER = 'DADO_SIGILOSO_PROJETO_B_7c1e';

async function startSecurityApp(apiKey: string, memoryStore: InMemoryOrionMemoryStore) {
  const app = await createMetaApp({
    enableViteDev: false,
    restoreWhatsApp: false,
    mcpInMemory: true,
    env: { NODE_ENV: 'production', META_API_KEY: apiKey },
    nowFn: () => NOW_MS,
    orionMemoryStore: memoryStore,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind security test server');
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('GET /api/orion/memories requires auth and never leaks cross-account/project data or internals', async () => {
  const store = new InMemoryOrionMemoryStore();
  const accountA = deriveOrionAccountId({ authMode: 'api_key', apiKey: KEY_OWNER_A });
  const accountB = deriveOrionAccountId({ authMode: 'api_key', apiKey: KEY_OWNER_B });

  await store.upsert({
    accountId: accountA,
    projectId: 'project-a',
    id: 'owner-a-memory',
    content: 'Memória visível apenas para a conta A no projeto A',
    kind: 'fact',
    embedding: new Array(768).fill(0.01),
    metadata: { secretInternal: SECRET_MARKER, category: 'rotina' },
    source: 'orion',
    createdAtMs: NOW_MS - 1000,
    updatedAtMs: NOW_MS - 1000,
  });
  await store.upsert({
    accountId: accountB,
    projectId: 'project-a',
    id: 'owner-b-memory',
    content: ACCOUNT_B_MARKER,
    kind: 'fact',
    createdAtMs: NOW_MS - 1000,
    updatedAtMs: NOW_MS - 1000,
  });
  await store.upsert({
    accountId: accountB,
    projectId: 'project-b',
    id: 'owner-b-other-project',
    content: 'Outro projeto da conta B',
    kind: 'fact',
    createdAtMs: NOW_MS - 1000,
    updatedAtMs: NOW_MS - 1000,
  });

  const appA = await startSecurityApp(KEY_OWNER_A, store);
  const appB = await startSecurityApp(KEY_OWNER_B, store);

  try {
    // 1. No credentials / wrong credentials -> 401.
    assert.equal((await fetch(`${appA.baseUrl}/api/orion/memories?projectId=project-a`)).status, 401);
    assert.equal(
      (await fetch(`${appB.baseUrl}/api/orion/memories?projectId=project-a`, {
        headers: { Authorization: 'Bearer chave-invalida' },
      })).status,
      401,
    );

    // 2. Account A can only see account A's memory in project-a.
    const resA = await fetch(`${appA.baseUrl}/api/orion/memories?projectId=project-a`, {
      headers: { Authorization: `Bearer ${KEY_OWNER_A}` },
    });
    assert.equal(resA.status, 200);
    assert.equal(resA.headers.get('cache-control'), 'no-store');
    const rawA = await resA.text();
    assert.ok(!rawA.includes(ACCOUNT_B_MARKER));
    assert.ok(!rawA.includes(SECRET_MARKER));
    assert.ok(!rawA.includes('embedding'));
    assert.ok(!rawA.includes('accountId'));
    assert.ok(!rawA.includes(accountA));
    assert.ok(!rawA.includes(accountB));
    const bodyA = JSON.parse(rawA) as { memories: Array<{ id: string; projectId: string }> };
    assert.deepEqual(bodyA.memories.map((m) => m.id), ['owner-a-memory']);
    assert.equal(bodyA.memories[0].projectId, 'project-a');

    // 3. Spoofing accountId as query param has no effect.
    const spoof = await fetch(
      `${appA.baseUrl}/api/orion/memories?projectId=project-a&accountId=${encodeURIComponent(accountB)}`,
      { headers: { Authorization: `Bearer ${KEY_OWNER_A}` } },
    );
    const spoofBody = (await spoof.json()) as { memories: Array<{ id: string }> };
    assert.deepEqual(spoofBody.memories.map((m) => m.id), ['owner-a-memory']);

    // 4. Account B's project is not reachable from account A; account B still sees its own data.
    const crossProject = await fetch(`${appA.baseUrl}/api/orion/memories?projectId=project-b`, {
      headers: { Authorization: `Bearer ${KEY_OWNER_A}` },
    });
    const crossProjectBody = (await crossProject.json()) as { memories: Array<{ id: string }> };
    assert.deepEqual(crossProjectBody.memories, []);

    const resB = await fetch(`${appB.baseUrl}/api/orion/memories?projectId=project-a`, {
      headers: { Authorization: `Bearer ${KEY_OWNER_B}` },
    });
    const bodyB = (await resB.json()) as { memories: Array<{ id: string }> };
    assert.deepEqual(bodyB.memories.map((m) => m.id), ['owner-b-memory']);

    // 5. SQL/NoSQL-like injection strings are treated literally as filters (no error, no leak).
    for (const injection of [
      `projectId=${encodeURIComponent("project-a' OR '1'='1")}`,
      `projectId=project-a&q=${encodeURIComponent("' OR 1=1 --")}`,
      `projectId=project-a&layer=${encodeURIComponent("semantic' OR '1'='1")}`,
    ]) {
      const res = await fetch(`${appA.baseUrl}/api/orion/memories?${injection}`, {
        headers: { Authorization: `Bearer ${KEY_OWNER_A}` },
      });
      assert.ok(res.status === 200 || res.status === 400, `unexpected status ${res.status}`);
      const text = await res.text();
      assert.ok(!text.includes(ACCOUNT_B_MARKER));
      assert.ok(!text.includes('orion_memory_items'));
    }

    // 6. Server errors are generic (no stack/SQL/secrets).
    const failingStore = Object.assign(Object.create(Object.getPrototypeOf(store)), store, {
      driver: 'memory' as const,
      list: async () => {
        throw new Error('FATAL: relation "orion_memory_items" does not exist at 10.0.0.7');
      },
    });
    const appFail = await startSecurityApp(KEY_OWNER_A, failingStore);
    try {
      const failRes = await fetch(`${appFail.baseUrl}/api/orion/memories?projectId=project-a`, {
        headers: { Authorization: `Bearer ${KEY_OWNER_A}` },
      });
      assert.equal(failRes.status, 503);
      const failText = await failRes.text();
      assert.ok(!failText.includes('FATAL'));
      assert.ok(!failText.includes('orion_memory_items'));
      assert.ok(!failText.includes('10.0.0.7'));
      assert.ok(!failText.includes('stack'));
    } finally {
      await appFail.close();
    }
  } finally {
    await appA.close();
    await appB.close();
  }
});
