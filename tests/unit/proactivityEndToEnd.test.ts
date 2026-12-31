import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createMetaApp } from '../../server';
import { createStatefulV3FakePool } from './v3RuntimePostgres.test';

async function startTestServer(options: Parameters<typeof createMetaApp>[0]) {
  const app = await createMetaApp(options);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  const close = async () => {
    const dispose = app.locals.disposeMcp as (() => Promise<void>) | undefined;
    if (dispose) await dispose();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  return { baseUrl, close };
}

test('P2 + P3 HTTP end-to-end: Postgres-backed rules CRUD, tick execution, quiet hours, notifications ack, and persistent Kill Switch', async () => {
  const { pool } = createStatefulV3FakePool();
  const apiKey = 'test-proactivity-secret-key-12345';
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
  };

  const srv1 = await startTestServer({
    env: {
      ...process.env,
      NODE_ENV: 'test',
      META_API_KEY: apiKey,
      META_AUTH_MODE: 'api_key',
      INTEGRATION_TOKEN_KEY: 'test-integration-vault-key-0123456789abcdef',
    },
    enableViteDev: false,
    mcpInMemory: true,
    v3PgPool: pool,
    restoreWhatsApp: false,
  });

  try {
    // 1. Health reports v3PostgresStorage = postgres
    const healthRes = await fetch(`${srv1.baseUrl}/api/health`);
    const health = (await healthRes.json()) as { ok: boolean; v3PostgresStorage?: string };
    assert.equal(health.ok, true);
    assert.equal(health.v3PostgresStorage, 'postgres');

    // 2. Reject invalid rule payload
    const badRes = await fetch(`${srv1.baseUrl}/api/automations/rules/bad-rule`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ name: 'Bad', kind: 'morning_briefing', hour: 99, timezone: 'Invalid/TZ' }),
    });
    assert.equal(badRes.status, 400);

    // 3. Persist valid Morning Briefing rule (08:00 America/Sao_Paulo, quiet 22..07)
    const putRes = await fetch(`${srv1.baseUrl}/api/automations/rules/briefing-matinal`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        name: 'Briefing Matinal',
        kind: 'morning_briefing',
        enabled: true,
        timezone: 'America/Sao_Paulo',
        hour: 8,
        minute: 0,
        catchUpMinutes: 120,
        quietHours: { startHour: 22, endHour: 7 },
      }),
    });
    assert.equal(putRes.status, 200);
    const putData = (await putRes.json()) as { ok: boolean; storage: string; rule: { id: string } };
    assert.equal(putData.ok, true);
    assert.equal(putData.storage, 'postgres');
    assert.equal(putData.rule.id, 'briefing-matinal');

    // 4. Trigger tick with useStoredRules: true & execute: true at 08:15 BRT (11:15 UTC)
    const tickRes = await fetch(`${srv1.baseUrl}/api/automations/tick`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        useStoredRules: true,
        execute: true,
        nowIso: '2026-12-21T11:15:00.000Z',
      }),
    });
    assert.equal(tickRes.status, 200);
    const tickData = (await tickRes.json()) as {
      ok: boolean;
      executedRuns: Array<{ status: string; ruleId: string }>;
    };
    assert.equal(tickData.executedRuns.length, 1);
    assert.equal(tickData.executedRuns[0].status, 'succeeded');

    // 5. Verify notification was persisted and can be acknowledged
    const notifRes = await fetch(`${srv1.baseUrl}/api/automations/notifications`, { headers });
    const notifData = (await notifRes.json()) as {
      ok: boolean;
      notifications: Array<{ id: string; readAtIso?: string }>;
    };
    assert.equal(notifData.notifications.length, 1);
    assert.equal(notifData.notifications[0].readAtIso, undefined);

    const ackRes = await fetch(
      `${srv1.baseUrl}/api/automations/notifications/${notifData.notifications[0].id}/ack`,
      { method: 'POST', headers },
    );
    assert.equal(ackRes.status, 200);

    // 6. Activate Kill Switch persistently
    const ksRes = await fetch(`${srv1.baseUrl}/api/automations/kill-switch`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ active: true, reason: 'Pausa total de teste' }),
    });
    assert.equal(ksRes.status, 200);
  } finally {
    await srv1.close();
  }

  // 7. Restart fresh server instance against the same Postgres pool
  const srv2 = await startTestServer({
    env: {
      ...process.env,
      NODE_ENV: 'test',
      META_API_KEY: apiKey,
      META_AUTH_MODE: 'api_key',
      INTEGRATION_TOKEN_KEY: 'test-integration-vault-key-0123456789abcdef',
    },
    enableViteDev: false,
    mcpInMemory: true,
    v3PgPool: pool,
    restoreWhatsApp: false,
  });

  try {
    const rulesRes = await fetch(`${srv2.baseUrl}/api/automations/rules`, { headers });
    const rulesData = (await rulesRes.json()) as {
      ok: boolean;
      storage: string;
      killSwitch: { active: boolean; reason?: string };
      rules: Array<{ id: string }>;
    };
    assert.equal(rulesData.storage, 'postgres');
    assert.equal(rulesData.rules.length, 1);
    assert.equal(rulesData.killSwitch.active, true);
    assert.equal(rulesData.killSwitch.reason, 'Pausa total de teste');

    // Next day tick is still blocked by persisted Kill Switch
    const blockedTick = await fetch(`${srv2.baseUrl}/api/automations/tick`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        useStoredRules: true,
        execute: true,
        nowIso: '2026-12-22T11:15:00.000Z',
      }),
    });
    const blockedData = (await blockedTick.json()) as {
      killSwitchActive: boolean;
      executedRuns: unknown[];
    };
    assert.equal(blockedData.killSwitchActive, true);
    assert.equal(blockedData.executedRuns.length, 0);

    // Delete rule cleanly
    const delRes = await fetch(`${srv2.baseUrl}/api/automations/rules/briefing-matinal`, {
      method: 'DELETE',
      headers,
    });
    assert.equal(delRes.status, 200);
  } finally {
    await srv2.close();
  }
});
