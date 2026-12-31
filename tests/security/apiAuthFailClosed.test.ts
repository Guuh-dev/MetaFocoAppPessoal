import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createMetaApp } from '../../server';

async function withServer(env: NodeJS.ProcessEnv, run: (baseUrl: string) => Promise<void>) {
  const app = await createMetaApp({ env, enableViteDev: false, restoreWhatsApp: false, mcpInMemory: true });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No test address');
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

test('production without an API key blocks private routes while health remains public', async () => {
  await withServer({ NODE_ENV: 'production', META_API_KEY: '  ', API_SECRET_KEY: '' }, async (url) => {
    for (const [path, init] of [
      ['/api/orion/budget', {}],
      ['/api/automations/tick', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer arbitrary' }, body: JSON.stringify({ rules: [] }) }],
      ['/api/ota/bundle?channel=production&asset=meta-ota-test.zip&exp=9999999999&sig=test', {}],
    ] as const) {
      const response = await fetch(`${url}${path}`, init);
      assert.equal(response.status, 503, path);
      assert.deepEqual(await response.json(), { error: 'Serviço temporariamente indisponível.' });
    }
    const health = await fetch(`${url}/api/health`);
    assert.equal(health.status, 503);
    const healthBody = await health.json() as { ok: boolean; status: string; authRequired: boolean };
    assert.equal(healthBody.ok, false);
    assert.equal(healthBody.status, 'unhealthy');
    assert.equal(healthBody.authRequired, true);
    assert.equal((await fetch(`${url}/healthz`)).status, 503);
    // The OAuth callback is public because Google redirects the browser to it;
    // it must reach its own validation instead of the API-key middleware.
    assert.notEqual((await fetch(`${url}/api/auth/google/callback`, { redirect: 'manual' })).status, 503);
  });
});

test('configured production key is enforced and development open mode is preserved', async () => {
  await withServer({ NODE_ENV: 'production', META_API_KEY: 'test-only-key' }, async (url) => {
    assert.equal((await fetch(`${url}/api/orion/budget`)).status, 401);
    assert.equal((await fetch(`${url}/api/orion/budget`, { headers: { Authorization: 'Bearer wrong' } })).status, 401);
    assert.equal((await fetch(`${url}/api/orion/budget`, { headers: { Authorization: 'Bearer test-only-key' } })).status, 200);
  });
  await withServer({ NODE_ENV: 'development', META_API_KEY: '', API_SECRET_KEY: '' }, async (url) => {
    assert.equal((await fetch(`${url}/api/orion/budget`)).status, 200);
    assert.equal((await (await fetch(`${url}/api/health`)).json() as { authRequired: boolean }).authRequired, false);
  });
});
