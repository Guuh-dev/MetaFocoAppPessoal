import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createMetaApp } from '../../server';
import { getOrionRuntimeStatus, parseOrionEnabledFlag } from '../../server/orion/availability';

async function withApp(env: NodeJS.ProcessEnv, run: (url: string) => Promise<void>): Promise<void> {
  const app = await createMetaApp({
    env: { NODE_ENV: 'test', META_AUTH_MODE: 'api_key', META_API_KEY: '', ...env },
    enableViteDev: false,
    restoreWhatsApp: false,
    mcpInMemory: true,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No address');
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    const dispose = app.locals.disposeMcp as (() => Promise<void>) | undefined;
    if (dispose) await dispose();
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

test('ORION_ENABLED=false disables runtime even when a Gemini key is present and fails closed with 503', async () => {
  assert.equal(parseOrionEnabledFlag({ ORION_ENABLED: 'false' }), 'disabled');
  assert.equal(parseOrionEnabledFlag({ ORION_ENABLED: 'maybe' }), 'invalid');
  assert.equal(getOrionRuntimeStatus({ ORION_ENABLED: 'false', GEMINI_API_KEY: 'test-sentinel' }).status, 'disabled');

  await withApp({ ORION_ENABLED: 'false', GEMINI_API_KEY: 'test-sentinel-not-a-real-key' }, async (url) => {
    const healthRes = await fetch(`${url}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json() as Record<string, unknown>;
    assert.equal(health.aiConfigured, false);
    assert.equal(health.orionEnabled, false);
    assert.equal(health.orionStatus, 'disabled');

    const planRes = await fetch(`${url}/api/ai/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'balanced', todayDate: '2026-12-31' }),
    });
    assert.equal(planRes.status, 503);
    const plan = await planRes.json() as { code?: string; error?: string };
    assert.equal(plan.code, 'ORION_DISABLED');
    assert.match(plan.error || '', /ORION_ENABLED=false/);

    const diagnosticRes = await fetch(`${url}/api/ai/weekly-diagnostic`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ summary: {} }),
    });
    assert.equal(diagnosticRes.status, 503);
    assert.equal((await diagnosticRes.json() as { code?: string }).code, 'ORION_DISABLED');

    const budgetRes = await fetch(`${url}/api/orion/budget`);
    assert.equal(budgetRes.status, 200);
    const budget = await budgetRes.json() as { privacy?: { orionStatus?: string } };
    assert.equal(budget.privacy?.orionStatus, 'disabled');
  });
});

test('invalid ORION_ENABLED fails closed and does not construct a provider', async () => {
  await withApp({ ORION_ENABLED: 'sometimes', GEMINI_API_KEY: 'test-sentinel-not-a-real-key' }, async (url) => {
    const health = await (await fetch(`${url}/api/health`)).json() as Record<string, unknown>;
    assert.equal(health.aiConfigured, false);
    assert.equal(health.orionEnabled, false);
    assert.equal(health.orionStatus, 'invalid');
    const planRes = await fetch(`${url}/api/ai/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'balanced', todayDate: '2026-12-31' }),
    });
    assert.equal(planRes.status, 503);
    assert.equal((await planRes.json() as { code?: string }).code, 'ORION_CONFIG_INVALID');
  });
});
