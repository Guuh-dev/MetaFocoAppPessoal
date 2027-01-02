import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createMetaApp } from '../../server';
import type { PgPoolLike } from '../../server/mcp/pgBackend';
import {
  OrionBudgetTracker,
  sanitizeBudgetPersistenceError,
  type OrionBudgetPersistenceAdapter,
} from '../../server/orion/budgetTracker';
import type { PersistedDailyTokenUsage } from '../../server/persistence/v3Schema';

const NOW_MS = Date.parse('2026-12-21T12:00:00.000Z');
const DATE_KEY = '2026-12-21';
const API_KEY = 'r4_p7_byp05_budget_degraded_key_1234567890';

function persistedUsage(totalPromptTokens: number): PersistedDailyTokenUsage {
  return {
    dateKey: DATE_KEY,
    totalPromptTokens,
    totalOutputTokens: 0,
    totalCachedTokens: 0,
    requestCount: 1,
    byModel: { 'gemini-4-hydrogen': totalPromptTokens },
  };
}

test('P7-BYP-05: sanitizeBudgetPersistenceError strips stacks, newlines and secret-like values', () => {
  const raw = new Error(
    'connect failed password=hunter2 token=abc123456\n    at Pool.connect (/secret/path.js:10:2)',
  );
  const sanitized = sanitizeBudgetPersistenceError(raw, 'budget_hydrate_error');
  assert.equal(sanitized.includes('\n'), false);
  assert.equal(sanitized.includes('at Pool.connect'), false);
  assert.equal(sanitized.includes('hunter2'), false);
  assert.ok(sanitized.includes('[REDACTED]'));
});

test('P7-BYP-05: failed initial hydration is exposed as degraded and retried until recovery', async () => {
  let failHydrate = true;
  let loadCalls = 0;
  let failWrite = false;
  let persistedTotal = 90_000;
  let persistedRequests = 1;
  const adapter: OrionBudgetPersistenceAdapter = {
    async loadDay(dateKey) {
      loadCalls += 1;
      if (failHydrate) {
        throw new Error('connection refused password=supersecret\n    at fakeStack');
      }
      return { ...persistedUsage(persistedTotal), dateKey, requestCount: persistedRequests };
    },
    async recordUsage(params) {
      if (failWrite) {
        throw new Error('write failed token=tok_live_123456789');
      }
      persistedTotal += params.promptTokens + params.outputTokens;
      persistedRequests += 1;
    },
  };
  const tracker = new OrionBudgetTracker({
    dailyTokenBudget: 100_000,
    nowFn: () => NOW_MS,
    persistence: adapter,
  });

  // Initial hydration fails during boot: fail-open must be visible, not silent.
  let snap = await tracker.hydrate();
  assert.equal(loadCalls, 1);
  assert.equal(snap.persistenceDegraded, true);
  assert.equal(snap.lastPersistenceError?.includes('supersecret'), false);
  assert.equal(snap.lastPersistenceError?.includes('fakeStack'), false);
  assert.match(snap.lastPersistenceError ?? '', /connection refused/);
  assert.equal(tracker.isPersistenceDegraded(), true);

  // Next hydrate() (even at the same instant) retries immediately and recovers persisted usage.
  failHydrate = false;
  snap = await tracker.hydrate();
  assert.equal(loadCalls, 2);
  assert.equal(snap.persistenceDegraded, false);
  assert.equal(snap.lastPersistenceError, null);
  assert.equal(snap.totalPromptTokens, 90_000);
  assert.equal(snap.recommendedTier, 'fast');

  // Write failure marks degraded again with a sanitized error.
  failWrite = true;
  tracker.recordUsage({ model: 'gemini-4-hydrogen', tier: 'deep', promptTokens: 10, outputTokens: 0 });
  await tracker.flushPendingPersistence();
  snap = tracker.getSnapshot();
  assert.equal(snap.persistenceDegraded, true);
  assert.equal(snap.lastPersistenceError?.includes('tok_live_123456789'), false);

  // While persisted totals still lag memory, hydrate(force) must NOT clear degraded.
  snap = await tracker.hydrate(NOW_MS + 60_000, { force: true });
  assert.equal(snap.persistenceDegraded, true);
  assert.equal(snap.pendingPersistenceWrites, 1);

  // Once writes recover, the outbox flushes and persisted catches up (90_000 + 10).
  failWrite = false;
  await tracker.flushPendingPersistence();
  snap = await tracker.hydrate(NOW_MS + 120_000, { force: true });
  assert.equal(snap.persistenceDegraded, false);
  assert.equal(snap.lastPersistenceError, null);
  assert.equal(snap.pendingPersistenceWrites, 0);
  assert.equal(persistedTotal, 90_010);

  // A fresh instance (simulated restart) hydrates the full total including the retried delta.
  failHydrate = false;
  const restarted = new OrionBudgetTracker({
    dailyTokenBudget: 100_000,
    nowFn: () => NOW_MS + 120_000,
    persistence: {
      loadDay: async (dateKey) => ({ ...persistedUsage(persistedTotal), dateKey, requestCount: persistedRequests }),
      async recordUsage() {},
    },
  });
  const restartedSnap = await restarted.hydrate();
  assert.equal(restartedSnap.totalPromptTokens, 90_010);
  assert.equal(restartedSnap.persistenceDegraded, false);
});

function createDegradedBudgetPool() {
  const applied: number[] = [];
  let usageReads = 0;
  const queryImpl = async (text: string, values: unknown[] = []) => {
    if (text.includes('SELECT version FROM v3_schema_migrations')) {
      return { rows: applied.map((version) => ({ version })), rowCount: applied.length };
    }
    if (text.includes('INSERT INTO v3_schema_migrations')) {
      applied.push(Number(values[0]));
      return { rows: [], rowCount: 1 };
    }
    if (text.includes('FROM orion_token_usage_daily') && !text.includes('orion_token_usage_daily_tier')) {
      usageReads += 1;
      if (usageReads <= 2) {
        throw new Error('database unavailable password=supersecret\n    at fakeStack');
      }
      return {
        rows: [
          {
            model: 'gemini-4-hydrogen',
            prompt_tokens: '95000',
            output_tokens: '0',
            cached_tokens: '0',
            request_count: '1',
          },
        ],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  };
  const pool: PgPoolLike = {
    query: queryImpl as unknown as PgPoolLike['query'],
    async connect() {
      return { query: queryImpl as unknown as PgPoolLike['query'], release() {} };
    },
    async end() {},
  };
  return { pool, getUsageReads: () => usageReads };
}

test('R4-SEC / P7-BYP-05: /api/orion/budget exposes degraded state and retries hydration', async () => {
  const { pool, getUsageReads } = createDegradedBudgetPool();
  const app = await createMetaApp({
    enableViteDev: false,
    restoreWhatsApp: false,
    mcpInMemory: true,
    mcpPgPool: pool,
    v3PgPool: pool,
    env: {
      NODE_ENV: 'production',
      META_API_KEY: API_KEY,
      ORION_DAILY_TOKEN_BUDGET: '100000',
    },
    nowFn: () => NOW_MS,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    // Boot hydration failed; this budget request retries and still fails: state is exposed.
    const degradedRes = await fetch(`${baseUrl}/api/orion/budget`, {
      headers: { Authorization: `Bearer ${API_KEY}` },
    });
    assert.equal(degradedRes.status, 200);
    const degradedPayload = (await degradedRes.json()) as {
      budget: {
        persistenceDegraded: boolean;
        lastPersistenceError: string | null;
      };
    };
    assert.equal(getUsageReads(), 2);
    assert.equal(degradedPayload.budget.persistenceDegraded, true);
    assert.match(degradedPayload.budget.lastPersistenceError ?? '', /database unavailable/);
    assert.equal(degradedPayload.budget.lastPersistenceError?.includes('supersecret'), false);
    assert.equal(degradedPayload.budget.lastPersistenceError?.includes('fakeStack'), false);

    // Next request retries hydrate() immediately (same instant) and recovers.
    const budgetRes = await fetch(`${baseUrl}/api/orion/budget`, {
      headers: { Authorization: `Bearer ${API_KEY}` },
    });
    assert.equal(budgetRes.status, 200);
    const payload = (await budgetRes.json()) as {
      budget: {
        totalPromptTokens: number;
        persistenceDegraded: boolean;
        lastPersistenceError: string | null;
      };
    };
    assert.equal(getUsageReads(), 3);
    assert.equal(payload.budget.persistenceDegraded, false);
    assert.equal(payload.budget.lastPersistenceError, null);
    assert.equal(payload.budget.totalPromptTokens, 95_000);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

function createSharedBudgetBackend(initialPromptTokens = 50_000) {
  const state = {
    promptTokens: initialPromptTokens,
    outputTokens: 0,
    cachedTokens: 0,
    requestCount: initialPromptTokens > 0 ? 1 : 0,
    rejectWrites: false,
  };
  const adapter: OrionBudgetPersistenceAdapter = {
    async loadDay(dateKey) {
      return {
        dateKey,
        totalPromptTokens: state.promptTokens,
        totalOutputTokens: state.outputTokens,
        totalCachedTokens: state.cachedTokens,
        requestCount: state.requestCount,
        byModel: { 'gemini-4-hydrogen': state.promptTokens + state.outputTokens },
      };
    },
    async recordUsage(params) {
      if (state.rejectWrites) {
        throw new Error('simulated write outage');
      }
      state.promptTokens += params.promptTokens;
      state.outputTokens += params.outputTokens;
      state.cachedTokens += params.cachedTokens ?? 0;
      state.requestCount += 1;
    },
  };
  return { state, adapter };
}

test('P7-BYP-05: lost write delta is retained, retried, and hydrated by a fresh instance (50k + 40k = 90k)', async () => {
  const { state, adapter } = createSharedBudgetBackend(50_000);
  const now = Date.parse('2026-12-21T12:00:00.000Z');
  const tracker = new OrionBudgetTracker({
    dailyTokenBudget: 100_000,
    nowFn: () => now,
    persistence: adapter,
    hydrateRetryIntervalMs: 30_000,
  });
  await tracker.hydrate();
  assert.equal(tracker.getSnapshot().totalPromptTokens, 50_000);

  // Persistence rejects the 40k write: memory advances, outbox retains the delta.
  state.rejectWrites = true;
  tracker.recordUsage({
    model: 'gemini-4-hydrogen',
    tier: 'deep',
    promptTokens: 40_000,
    outputTokens: 0,
  });
  await tracker.flushPendingPersistence();
  let snap = tracker.getSnapshot();
  assert.equal(snap.totalPromptTokens, 90_000);
  assert.equal(snap.persistenceDegraded, true);
  assert.equal(snap.pendingPersistenceWrites, 1);
  assert.equal(state.promptTokens, 50_000);

  // Even an explicit force hydrate cannot clear degraded while persisted (50k) < memory (90k).
  snap = await tracker.hydrate(now, { force: true });
  assert.equal(snap.persistenceDegraded, true);
  assert.equal(snap.pendingPersistenceWrites, 1);
  assert.equal(snap.totalPromptTokens, 90_000);
  assert.equal(state.promptTokens, 50_000);

  // Adapter recovers: flush drains the outbox and persisted catches memory exactly once.
  state.rejectWrites = false;
  await tracker.flushPendingPersistence();
  await tracker.flushPendingPersistence();
  snap = await tracker.hydrate(now + 60_000, { force: true });
  assert.equal(state.promptTokens, 90_000);
  assert.equal(state.requestCount, 2);
  assert.equal(snap.persistenceDegraded, false);
  assert.equal(snap.lastPersistenceError, null);
  assert.equal(snap.pendingPersistenceWrites, 0);

  // A brand-new instance after restart hydrates 90k (never the stale 50k).
  const restarted = new OrionBudgetTracker({
    dailyTokenBudget: 100_000,
    nowFn: () => now + 60_000,
    persistence: adapter,
  });
  const hydrated = await restarted.hydrate();
  assert.equal(hydrated.totalPromptTokens, 90_000);
  assert.equal(hydrated.requestCount, 2);
  assert.equal(hydrated.persistenceDegraded, false);
});

test('P7-BYP-05: healthy instances periodically re-sync to bound multi-instance drift', async () => {
  const { adapter } = createSharedBudgetBackend(10_000);
  const now = Date.parse('2026-12-21T12:00:00.000Z');
  const trackerA = new OrionBudgetTracker({
    dailyTokenBudget: 1_000_000,
    nowFn: () => now,
    persistence: adapter,
    resyncIntervalMs: 30_000,
  });
  const trackerB = new OrionBudgetTracker({
    dailyTokenBudget: 1_000_000,
    nowFn: () => now,
    persistence: adapter,
    resyncIntervalMs: 30_000,
  });
  await trackerA.hydrate();
  await trackerB.hydrate();
  assert.equal(trackerA.getSnapshot().totalPromptTokens, 10_000);

  // Another instance records and persists 5k.
  trackerB.recordUsage({ model: 'gemini-3.6-flash', tier: 'fast', promptTokens: 5_000, outputTokens: 0 });
  await trackerB.flushPendingPersistence();
  // Within the cooldown, A stays unchanged.
  await trackerA.hydrate(now + 1_000);
  assert.equal(trackerA.getSnapshot().totalPromptTokens, 10_000);
  // After the resync interval, A picks up B's delta (15k total).
  const synced = await trackerA.hydrate(now + 31_000);
  assert.equal(synced.totalPromptTokens, 15_000);
  assert.equal(synced.persistenceDegraded, false);
});
