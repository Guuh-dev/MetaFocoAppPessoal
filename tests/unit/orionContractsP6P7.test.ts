import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createMetaApp } from '../../server';
import {
  ORION_MODEL_TIERS,
  OrionBudgetTracker,
  buildOrionBudgetFlatView,
} from '../../server/orion/budgetTracker';
import {
  InMemoryOrionMemoryStore,
  deriveOrionAccountId,
} from '../../server/orion/memoryStore';

const NOW_MS = Date.parse('2026-12-21T12:00:00.000Z');
const KEY_A = 'orion-contract-account-key-a-1234567890';
const KEY_B = 'orion-contract-account-key-b-0987654321';

async function startApp(options: {
  apiKey: string;
  memoryStore: InMemoryOrionMemoryStore;
  nowMs?: number;
  extraEnv?: Record<string, string>;
}) {
  const app = await createMetaApp({
    enableViteDev: false,
    restoreWhatsApp: false,
    mcpInMemory: true,
    env: {
      NODE_ENV: 'production',
      META_API_KEY: options.apiKey,
      GEMINI_BILLING_TIER: 'free',
      ...(options.extraEnv ?? {}),
    },
    nowFn: () => options.nowMs ?? NOW_MS,
    orionMemoryStore: options.memoryStore,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function seedSharedMemories(store: InMemoryOrionMemoryStore) {
  const accountA = deriveOrionAccountId({ authMode: 'api_key', apiKey: KEY_A });
  const accountB = deriveOrionAccountId({ authMode: 'api_key', apiKey: KEY_B });
  const day = 86_400_000;

  // Account A / project p1
  await store.upsert({
    accountId: accountA,
    projectId: 'p1',
    id: 'a-p1-fact',
    content: 'Decisão do projeto Alfa: usar pgvector no Neon',
    kind: 'decision',
    source: 'orion',
    metadata: { category: 'objetivo' },
    createdAtMs: NOW_MS - 2 * day,
    updatedAtMs: NOW_MS - 2 * day,
  });
  await store.upsert({
    accountId: accountA,
    projectId: 'p1',
    id: 'a-p1-event',
    content: 'Concluí a migração do projeto Alfa ontem',
    kind: 'event',
    source: 'usuario',
    createdAtMs: NOW_MS - day,
    updatedAtMs: NOW_MS - day,
  });
  await store.upsert({
    accountId: accountA,
    projectId: 'p1',
    id: 'a-p1-note',
    content: 'Fluxo procedural: rodar lint antes de abrir PR',
    kind: 'note',
    createdAtMs: NOW_MS - 3 * day,
    updatedAtMs: NOW_MS - 3 * day,
  });
  await store.upsert({
    accountId: accountA,
    projectId: 'p1',
    id: 'a-p1-expired',
    content: 'Memória expirada do projeto Alfa',
    kind: 'fact',
    expiresAtMs: NOW_MS - 1000,
    createdAtMs: NOW_MS - 5 * day,
    updatedAtMs: NOW_MS - 5 * day,
  });

  // Account A / project p2
  await store.upsert({
    accountId: accountA,
    projectId: 'p2',
    id: 'a-p2-fact',
    content: 'Decisão do projeto Beta: manter Firestore local-first',
    kind: 'fact',
    createdAtMs: NOW_MS - day,
    updatedAtMs: NOW_MS - day,
  });

  // Account A / general bucket (no projectId)
  await store.upsert({
    accountId: accountA,
    projectId: 'general',
    id: 'a-general',
    content: 'Preferência geral: blocos de foco de 50 minutos',
    kind: 'preference',
    createdAtMs: NOW_MS - day,
    updatedAtMs: NOW_MS - day,
  });

  // Account B / project p1 (same project id, different account)
  await store.upsert({
    accountId: accountB,
    projectId: 'p1',
    id: 'b-p1-fact',
    content: 'Decisão secretíssima da conta B: nunca vazar para A',
    kind: 'decision',
    createdAtMs: NOW_MS - day,
    updatedAtMs: NOW_MS - day,
  });

  return { accountA, accountB };
}

test('GET /api/orion/memories enforces authenticated account + project isolation and DTO whitelist', async () => {
  const store = new InMemoryOrionMemoryStore();
  const { accountB } = await seedSharedMemories(store);
  const appA = await startApp({ apiKey: KEY_A, memoryStore: store });
  const appB = await startApp({ apiKey: KEY_B, memoryStore: store });

  try {
    // Unauthenticated requests are rejected by the API auth middleware.
    const unauth = await fetch(`${appA.baseUrl}/api/orion/memories?projectId=p1`);
    assert.equal(unauth.status, 401);

    const resA = await fetch(`${appA.baseUrl}/api/orion/memories?projectId=p1`, {
      headers: { Authorization: `Bearer ${KEY_A}` },
    });
    assert.equal(resA.status, 200);
    assert.equal(resA.headers.get('cache-control'), 'no-store');
    const bodyA = (await resA.json()) as {
      ok: boolean;
      storage: string;
      projectId: string;
      layer: string | null;
      memories: Array<Record<string, unknown>>;
    };
    assert.equal(bodyA.ok, true);
    assert.equal(bodyA.storage, 'memory');
    assert.equal(bodyA.projectId, 'p1');
    assert.equal(bodyA.layer, null);

    const idsA = bodyA.memories.map((item) => item.id).sort();
    assert.deepEqual(idsA, ['a-p1-event', 'a-p1-fact', 'a-p1-note']);
    assert.ok(!idsA.includes('a-p2-fact'));
    assert.ok(!idsA.includes('a-general'));
    assert.ok(!idsA.includes('a-p1-expired')); // expired memories are filtered out
    assert.ok(!bodyA.memories.some((item) => String(item.content).includes('conta B')));

    // DTO whitelist: no embeddings, account ids, raw metadata, subject/value or source table.
    const allowedKeys = new Set([
      'id', 'content', 'category', 'layer', 'projectId', 'source',
      'relevanceScore', 'contradictionDetected', 'supersededBy', 'createdAt', 'updatedAt',
    ]);
    for (const item of bodyA.memories) {
      for (const key of Object.keys(item)) {
        assert.ok(allowedKeys.has(key), `unexpected memory DTO key: ${key}`);
      }
      assert.ok(!JSON.stringify(item).includes('embedding'));
    }
    const fact = bodyA.memories.find((item) => item.id === 'a-p1-fact');
    assert.equal(fact?.category, 'objetivo');
    assert.equal(fact?.layer, 'semantic');
    assert.equal(fact?.projectId, 'p1');
    assert.equal(fact?.source, 'orion');
    const event = bodyA.memories.find((item) => item.id === 'a-p1-event');
    assert.equal(event?.layer, 'episodic');
    assert.equal(event?.source, 'usuario');

    // Passing another account's id in the query string is ignored: scope comes from auth only.
    const spoof = await fetch(
      `${appA.baseUrl}/api/orion/memories?projectId=p1&accountId=${encodeURIComponent(accountB)}`,
      { headers: { Authorization: `Bearer ${KEY_A}` } },
    );
    assert.equal(spoof.status, 200);
    const spoofBody = (await spoof.json()) as { memories: Array<{ id: string }> };
    assert.deepEqual(spoofBody.memories.map((m) => m.id).sort(), idsA);

    // Other project of the same account stays isolated.
    const resP2 = await fetch(`${appA.baseUrl}/api/orion/memories?projectId=p2`, {
      headers: { Authorization: `Bearer ${KEY_A}` },
    });
    const bodyP2 = (await resP2.json()) as { memories: Array<{ id: string }> };
    assert.deepEqual(bodyP2.memories.map((m) => m.id), ['a-p2-fact']);

    // Missing projectId -> dedicated general bucket, never all projects.
    const resGeneral = await fetch(`${appA.baseUrl}/api/orion/memories`, {
      headers: { Authorization: `Bearer ${KEY_A}` },
    });
    const bodyGeneral = (await resGeneral.json()) as { projectId: string; memories: Array<{ id: string }> };
    assert.equal(bodyGeneral.projectId, 'general');
    assert.deepEqual(bodyGeneral.memories.map((m) => m.id), ['a-general']);

    // Account B only sees its own memory in the same project id.
    const resB = await fetch(`${appB.baseUrl}/api/orion/memories?projectId=p1`, {
      headers: { Authorization: `Bearer ${KEY_B}` },
    });
    assert.equal(resB.status, 200);
    const bodyB = (await resB.json()) as { memories: Array<{ id: string; content: string }> };
    assert.deepEqual(bodyB.memories.map((m) => m.id), ['b-p1-fact']);
    assert.match(bodyB.memories[0].content, /conta B/);
  } finally {
    await appA.close();
    await appB.close();
  }
});

test('GET /api/orion/memories supports layer, q/query search, limit and rejects invalid query params', async () => {
  const store = new InMemoryOrionMemoryStore();
  await seedSharedMemories(store);
  const app = await startApp({ apiKey: KEY_A, memoryStore: store });
  const headers = { Authorization: `Bearer ${KEY_A}` };

  try {
    // Layer filters.
    const semantic = (await (await fetch(
      `${app.baseUrl}/api/orion/memories?projectId=p1&layer=semantic`,
      { headers },
    )).json()) as { layer: string; memories: Array<{ id: string; layer: string }> };
    assert.equal(semantic.layer, 'semantic');
    assert.deepEqual(semantic.memories.map((m) => m.id), ['a-p1-fact']);
    assert.ok(semantic.memories.every((m) => m.layer === 'semantic'));

    const episodic = (await (await fetch(
      `${app.baseUrl}/api/orion/memories?projectId=p1&layer=episodic`,
      { headers },
    )).json()) as { memories: Array<{ id: string; layer: string }> };
    assert.deepEqual(episodic.memories.map((m) => m.id), ['a-p1-event']);

    const procedural = (await (await fetch(
      `${app.baseUrl}/api/orion/memories?projectId=p1&layer=procedural`,
      { headers },
    )).json()) as { memories: Array<{ id: string; layer: string }> };
    assert.deepEqual(procedural.memories.map((m) => m.id), ['a-p1-note']);

    // Search with `q` (frontend contract) and `query` alias.
    for (const param of ['q', 'query']) {
      const searchRes = await fetch(
        `${app.baseUrl}/api/orion/memories?projectId=p1&${param}=pgvector%20Neon`,
        { headers },
      );
      assert.equal(searchRes.status, 200);
      const searchBody = (await searchRes.json()) as {
        memories: Array<{ id: string; relevanceScore?: number }>;
      };
      assert.ok(searchBody.memories.length >= 1);
      assert.equal(searchBody.memories[0].id, 'a-p1-fact');
      assert.equal(typeof searchBody.memories[0].relevanceScore, 'number');
      assert.ok((searchBody.memories[0].relevanceScore ?? -1) >= 0);
      assert.ok((searchBody.memories[0].relevanceScore ?? 2) <= 1);
    }

    // Search + layer combined, and limit applied.
    const searchLayer = (await (await fetch(
      `${app.baseUrl}/api/orion/memories?projectId=p1&q=migra%C3%A7%C3%A3o&layer=episodic`,
      { headers },
    )).json()) as { memories: Array<{ id: string }> };
    assert.deepEqual(searchLayer.memories.map((m) => m.id), ['a-p1-event']);

    const limited = (await (await fetch(
      `${app.baseUrl}/api/orion/memories?projectId=p1&limit=1`,
      { headers },
    )).json()) as { memories: Array<{ id: string }> };
    assert.equal(limited.memories.length, 1);
    assert.equal(limited.memories[0].id, 'a-p1-event'); // most recently updated

    // Invalid query params -> 400 (never fall back to an unscoped query).
    const invalidQueries = [
      'projectId=p1&layer=invalida',
      'projectId=p1&layer=',
      'projectId=p1&layer=semantic&layer=episodic',
      'projectId=p1&limit=0',
      'projectId=p1&limit=101',
      'projectId=p1&limit=abc',
      'projectId=p1&limit=1.5',
      'projectId=p1&q=a&q=b',
      'projectId=p1&query=a&query=b',
      `projectId=${'x'.repeat(129)}`,
      `projectId=p1&q=${'a'.repeat(501)}`,
    ];
    for (const qs of invalidQueries) {
      const res = await fetch(`${app.baseUrl}/api/orion/memories?${qs}`, { headers });
      assert.equal(res.status, 400, `expected 400 for query: ${qs}`);
      const body = (await res.json()) as { ok?: boolean; error?: string; memories?: unknown };
      assert.equal(body.ok, false);
      assert.equal(body.memories, undefined);
      assert.ok(typeof body.error === 'string' && body.error.length > 0);
    }
  } finally {
    await app.close();
  }
});

test('GET /api/orion/memories returns generic 503 without leaking store errors', async () => {
  const base = new InMemoryOrionMemoryStore();
  const throwingStore = Object.assign(Object.create(Object.getPrototypeOf(base)), base, {
    driver: 'memory' as const,
    list: async () => {
      throw new Error('password authentication failed for user secret-db-host-10.9.9.9');
    },
    search: async () => {
      throw new Error('secret SQL SELECT embedding FROM orion_memory_items');
    },
  });
  const app = await startApp({ apiKey: KEY_A, memoryStore: throwingStore });
  const headers = { Authorization: `Bearer ${KEY_A}` };
  try {
    const listRes = await fetch(`${app.baseUrl}/api/orion/memories?projectId=p1`, { headers });
    assert.equal(listRes.status, 503);
    const listText = await listRes.text();
    assert.ok(!listText.includes('secret-db-host'));
    assert.ok(!listText.includes('password'));
    assert.ok(!listText.includes('orion_memory_items'));
    assert.match(listText, /Memória semântica temporariamente indisponível/);

    const searchRes = await fetch(`${app.baseUrl}/api/orion/memories?projectId=p1&q=teste`, { headers });
    assert.equal(searchRes.status, 503);
    const searchText = await searchRes.text();
    assert.ok(!searchText.includes('SELECT'));
    assert.ok(!searchText.includes('orion_memory_items'));
  } finally {
    await app.close();
  }
});

test('deriveOrionAccountId is deterministic, non-reversible and rejects missing credentials', () => {
  const a1 = deriveOrionAccountId({ authMode: 'api_key', apiKey: KEY_A });
  const a2 = deriveOrionAccountId({ authMode: 'api_key', apiKey: KEY_A });
  const b = deriveOrionAccountId({ authMode: 'api_key', apiKey: KEY_B });
  const owner1 = deriveOrionAccountId({ authMode: 'owner_session', ownerSubject: 'sub-owner-1' });
  const owner2 = deriveOrionAccountId({ authMode: 'owner_session', ownerSubject: 'sub-owner-1' });
  const ownerOther = deriveOrionAccountId({ authMode: 'owner_session', ownerSubject: 'sub-owner-2' });

  assert.equal(a1, a2);
  assert.notEqual(a1, b);
  assert.equal(owner1, owner2);
  assert.notEqual(owner1, ownerOther);
  assert.ok(!a1.includes(KEY_A));
  assert.ok(!owner1.includes('sub-owner-1'));
  assert.match(a1, /^api:[0-9a-f]{24}$/);
  assert.match(owner1, /^owner:[0-9a-f]{24}$/);

  assert.throws(() => deriveOrionAccountId({ authMode: 'api_key', apiKey: '' }), /missing_api_identity/);
  assert.throws(() => deriveOrionAccountId({ authMode: 'owner_session', ownerSubject: ' ' }), /missing_owner_identity/);
});

test('GET /api/orion/budget exposes additive flat frontend fields while preserving legacy fields and privacy', async () => {
  const store = new InMemoryOrionMemoryStore();
  const app = await startApp({
    apiKey: KEY_A,
    memoryStore: store,
    extraEnv: { ORION_DAILY_TOKEN_BUDGET: '50000' },
  });
  try {
    const res = await fetch(`${app.baseUrl}/api/orion/budget`, {
      headers: { Authorization: `Bearer ${KEY_A}` },
    });
    assert.equal(res.status, 200);
    const payload = (await res.json()) as {
      ok: boolean;
      budget: Record<string, unknown> & {
        dateKey: string;
        dailyTokenBudget: number;
        totalTokens: number;
        utilizationRatio: number;
        requestCount: number;
        byTier: Record<string, { requests: number }>;
        desiredTier: string;
        activeTier: string;
        budgetDowngraded: boolean;
        downgradeReason?: string;
        cacheHitRate: number;
        cachedTokens: number;
        estimatedCostUsd: number;
        tierBreakdown: Record<string, { requests: number; tokens: number; estimatedCostUsd: number }>;
      };
      costEstimate: { estimated: boolean; currency: string; cache: { cacheHitRate: number } };
      privacy: { billingTier: string; trainingOptOutGuaranteed: boolean; storeStatelessDefault: boolean };
    };

    assert.equal(payload.ok, true);
    // Legacy fields preserved.
    assert.equal(payload.budget.dailyTokenBudget, 50000);
    assert.equal(payload.budget.totalTokens, 0);
    assert.equal(payload.budget.utilizationRatio, 0);
    assert.equal(payload.budget.requestCount, 0);
    assert.ok(typeof payload.budget.dateKey === 'string');
    // Additive flat fields for Atlas UI.
    assert.equal(payload.budget.desiredTier, 'deep');
    assert.equal(payload.budget.activeTier, 'deep');
    assert.equal(payload.budget.budgetDowngraded, false);
    assert.equal(payload.budget.downgradeReason, undefined);
    assert.equal(payload.budget.cacheHitRate, 0);
    assert.equal(payload.budget.cachedTokens, 0);
    assert.equal(payload.budget.estimatedCostUsd, 0);
    for (const tier of ORION_MODEL_TIERS) {
      assert.deepEqual(payload.budget.tierBreakdown[tier], {
        requests: 0,
        tokens: 0,
        estimatedCostUsd: 0,
      });
    }
    // costEstimate and privacy preserved.
    assert.equal(payload.costEstimate.estimated, true);
    assert.equal(payload.costEstimate.currency, 'USD');
    assert.equal(payload.costEstimate.cache.cacheHitRate, 0);
    assert.deepEqual(payload.privacy, {
      billingTier: 'free',
      trainingOptOutGuaranteed: false,
      storeStatelessDefault: true,
    });
  } finally {
    await app.close();
  }
});

test('P7-CST-06: without a configured budget activeTier is null and no downgrade is reported', async () => {
  const store = new InMemoryOrionMemoryStore();
  const app = await startApp({ apiKey: KEY_A, memoryStore: store });
  try {
    const res = await fetch(`${app.baseUrl}/api/orion/budget`, {
      headers: { Authorization: `Bearer ${KEY_A}` },
    });
    assert.equal(res.status, 200);
    const payload = (await res.json()) as {
      budget: {
        dailyTokenBudget: number | null;
        recommendedTier: string | null;
        desiredTier: string;
        activeTier: string | null;
        budgetDowngraded: boolean;
        downgradeReason?: string;
      };
    };
    assert.equal(payload.budget.dailyTokenBudget, null);
    assert.equal(payload.budget.recommendedTier, null);
    assert.equal(payload.budget.desiredTier, 'deep');
    assert.equal(payload.budget.activeTier, null);
    assert.equal(payload.budget.budgetDowngraded, false);
    assert.equal(payload.budget.downgradeReason, undefined);
  } finally {
    await app.close();
  }
});

test('buildOrionBudgetFlatView maps downgrade tiers and cost/cache/tier breakdown from snapshot', () => {
  const tracker = new OrionBudgetTracker({
    dailyTokenBudget: 100_000,
    nowFn: () => NOW_MS,
  });

  // 64,999% -> no downgrade even though display ratio rounds to 0.65.
  tracker.recordUsage({
    model: 'gemini-3.6-flash',
    tier: 'fast',
    promptTokens: 60_000,
    outputTokens: 4_999,
    cachedTokens: 10_000,
  });
  let flat = buildOrionBudgetFlatView(tracker.getSnapshot());
  assert.equal(flat.desiredTier, 'deep');
  assert.equal(flat.activeTier, 'deep');
  assert.equal(flat.budgetDowngraded, false);
  assert.equal(flat.downgradeReason, undefined);
  assert.equal(flat.cacheHitRate, 1);
  assert.equal(flat.cachedTokens, 10_000);
  assert.ok(flat.estimatedCostUsd > 0);
  assert.equal(flat.tierBreakdown.fast.requests, 1);
  assert.equal(flat.tierBreakdown.fast.tokens, 64_999);
  assert.ok(flat.tierBreakdown.fast.estimatedCostUsd > 0);
  assert.equal(flat.tierBreakdown.deep.requests, 0);

  // 65% -> Balanced.
  tracker.recordUsage({ model: 'gemini-4-hydrogen', tier: 'deep', promptTokens: 1, outputTokens: 0 });
  flat = buildOrionBudgetFlatView(tracker.getSnapshot());
  assert.equal(flat.activeTier, 'balanced');
  assert.equal(flat.budgetDowngraded, true);
  assert.match(flat.downgradeReason ?? '', /65%.*Balanced/);

  // 85% -> Fast.
  tracker.recordUsage({ model: 'gemini-4-hydrogen', tier: 'deep', promptTokens: 20_000, outputTokens: 0 });
  flat = buildOrionBudgetFlatView(tracker.getSnapshot());
  assert.equal(flat.activeTier, 'fast');
  assert.equal(flat.budgetDowngraded, true);
  assert.match(flat.downgradeReason ?? '', /85%.*Fast/);

  // 100% -> Fallback.
  tracker.recordUsage({ model: 'gemini-4-hydrogen', tier: 'deep', promptTokens: 15_000, outputTokens: 0 });
  flat = buildOrionBudgetFlatView(tracker.getSnapshot());
  assert.equal(flat.activeTier, 'fallback');
  assert.equal(flat.budgetDowngraded, true);
  assert.match(flat.downgradeReason ?? '', /esgotado.*fallback/i);
});
