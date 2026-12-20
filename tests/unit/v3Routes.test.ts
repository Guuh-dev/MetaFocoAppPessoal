import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createMetaApp } from '../../server';

async function startTestApp(env: Record<string, string>) {
  const app = await createMetaApp({
    enableViteDev: false,
    restoreWhatsApp: false,
    mcpInMemory: true,
    env: { NODE_ENV: 'production', ...env },
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to start test server');
  }
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('v3 routes: /api/orion/budget and /api/automations/tick require auth and validate payloads', async () => {
  const apiKey = 'v3_test_secret_key_123';
  const srv = await startTestApp({
    META_API_KEY: apiKey,
    ORION_DAILY_TOKEN_BUDGET: '50000',
  });

  try {
    // 1. Unauthenticated requests rejected
    const unauthBudget = await fetch(`${srv.baseUrl}/api/orion/budget`);
    assert.equal(unauthBudget.status, 401);

    const unauthTick = await fetch(`${srv.baseUrl}/api/automations/tick`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rules: [] }),
    });
    assert.equal(unauthTick.status, 401);

    // 2. Authenticated /api/orion/budget returns configured budget snapshot
    const budgetRes = await fetch(`${srv.baseUrl}/api/orion/budget`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    assert.equal(budgetRes.status, 200);
    const budgetJson = (await budgetRes.json()) as {
      ok: boolean;
      budget: { dailyTokenBudget: number; totalTokens: number };
    };
    assert.equal(budgetJson.ok, true);
    assert.equal(budgetJson.budget.dailyTokenBudget, 50000);
    assert.equal(budgetJson.budget.totalTokens, 0);

    // 3. Invalid tick payload rejected with 400
    const badTick = await fetch(`${srv.baseUrl}/api/automations/tick`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ rules: 'not-an-array' }),
    });
    assert.equal(badTick.status, 400);

    // 4. Valid tick evaluates due rules and deduplicates already succeeded runs
    const payload = {
      nowIso: '2026-12-20T12:30:00.000Z',
      rules: [
        {
          id: 'morning',
          name: 'Morning Briefing',
          kind: 'morning_briefing',
          enabled: true,
          timezone: 'America/Sao_Paulo',
          hour: 8,
          minute: 0,
          catchUpMinutes: 120,
        },
      ],
      existingRuns: [],
    };
    const tick1 = await fetch(`${srv.baseUrl}/api/automations/tick`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
    });
    assert.equal(tick1.status, 200);
    const tick1Json = (await tick1.json()) as {
      ok: boolean;
      dueCount: number;
      candidates: Array<{ idempotencyKey: string }>;
    };
    assert.equal(tick1Json.ok, true);
    assert.equal(tick1Json.dueCount, 1);

    const tick2 = await fetch(`${srv.baseUrl}/api/automations/tick`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        ...payload,
        existingRuns: [
          {
            idempotencyKey: tick1Json.candidates[0].idempotencyKey,
            ruleId: 'morning',
            status: 'succeeded',
            executedAtIso: payload.nowIso,
          },
        ],
      }),
    });
    assert.equal(tick2.status, 200);
    const tick2Json = (await tick2.json()) as { dueCount: number };
    assert.equal(tick2Json.dueCount, 0);
  } finally {
    await srv.close();
  }
});
