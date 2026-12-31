import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createMetaApp } from '../../server';
import type { OwnerSessionStore } from '../../server/auth/ownerSessionHttp';
import type { OwnerSession } from '../../server/auth/ownerSessionRepository';

const origin = 'https://meta.example';
const forwarded = { 'X-Forwarded-Proto': 'https' };
const baseEnv = { NODE_ENV: 'production', META_AUTH_MODE: 'owner_session', META_OWNER_ORIGIN: origin, META_OWNER_GOOGLE_CLIENT_ID: 'example-client', META_OWNER_GOOGLE_SUB: 'owner-sub', META_OWNER_TRUST_PROXY_IPS: '127.0.0.1' };

async function runServer(env: NodeJS.ProcessEnv, run: (url: string, state: { revoked: boolean }) => Promise<void>) {
  const state = { revoked: false };
  const token = `meta_session_${'A'.repeat(43)}`;
  const session: OwnerSession = { id: '00000000-0000-4000-8000-000000000001', ownerSubject: 'owner-sub', createdAt: new Date(), expiresAt: new Date(Date.now() + 1000), revokedAt: null };
  const store: OwnerSessionStore = {
    async issue(subject) { assert.equal(subject, 'owner-sub'); return { token, session }; },
    async authenticate(received) { return received === token && !state.revoked ? session : null; },
    async revoke(subject, id) { assert.equal(subject, 'owner-sub'); assert.equal(id, session.id); state.revoked = true; return true; },
  };
  const app = await createMetaApp({ env, enableViteDev: false, restoreWhatsApp: false, mcpInMemory: true, ownerSessionStore: store, verifyOwnerIdentity: async (idToken, audience) => {
    assert.equal(audience, 'example-client');
    return idToken === 'owner-id-token' ? 'owner-sub' : 'other-sub';
  } });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No address');
  try { await run(`http://127.0.0.1:${address.port}`, state); }
  finally { await new Promise<void>((resolve, reject) => server.close((e) => e ? reject(e) : resolve())); }
}

test('opt-in owner mode verifies identity, protects mutation origin and revokes the session', async () => {
  await runServer(baseEnv, async (url, state) => {
    const login = (idToken: string, requestOrigin = origin) => fetch(`${url}/api/auth/session`, { method: 'POST', headers: { ...forwarded, Origin: requestOrigin, 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken }) });
    assert.equal((await login('owner-id-token', 'https://evil.example')).status, 403);
    assert.equal((await login('other-id-token')).status, 401);
    const response = await login('owner-id-token');
    assert.equal(response.status, 200);
    const cookie = response.headers.get('set-cookie') || '';
    assert.match(cookie, /^__Host-meta_session=/);
    assert.match(cookie, /HttpOnly; Secure; SameSite=Strict/);
    assert.equal((await response.text()).includes('meta_session_'), false);
    const cookieHeader = cookie.split(';')[0];
    const current = await fetch(`${url}/api/auth/session`, { headers: { ...forwarded, Cookie: cookieHeader } });
    assert.equal(current.status, 200);
    assert.equal(current.headers.get('cache-control'), 'no-store');
    const currentBody = await current.json() as Record<string, unknown>;
    assert.equal(currentBody.ok, true);
    assert.equal(typeof currentBody.expiresAt, 'string');
    assert.equal('ownerSubject' in currentBody, false);
    assert.equal('token' in currentBody, false);
    assert.equal((await fetch(`${url}/api/orion/budget`, { headers: { ...forwarded, Cookie: cookieHeader } })).status, 200);
    const crossAccountFinance = await fetch(`${url}/api/finance/summary?accountId=other-account`, {
      headers: { ...forwarded, Origin: origin, Cookie: cookieHeader },
    });
    assert.equal(crossAccountFinance.status, 403);
    const crossAccountOrion = await fetch(`${url}/api/orion/intelligence/classify`, {
      method: 'POST',
      headers: { ...forwarded, Origin: origin, Cookie: cookieHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'planeje a semana', accountId: 'other-account' }),
    });
    assert.equal(crossAccountOrion.status, 403);
    const health = await fetch(`${url}/api/system-health`, {
      headers: { ...forwarded, Origin: origin, Cookie: cookieHeader },
    });
    assert.equal(health.status, 200);
    const healthBody = await health.json() as { report?: { metrics?: { http?: { requestsTotal?: number } } } };
    assert.ok((healthBody.report?.metrics?.http?.requestsTotal ?? 0) > 0);
    const unavailableResearch = await fetch(`${url}/api/orion/intelligence/research`, {
      method: 'POST',
      headers: { ...forwarded, Origin: origin, Cookie: cookieHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'documentação oficial do Health Connect' }),
    });
    assert.equal(unavailableResearch.status, 503);
    const afterOrion = await fetch(`${url}/api/system-health`, {
      headers: { ...forwarded, Origin: origin, Cookie: cookieHeader },
    });
    const afterOrionBody = await afterOrion.json() as { report?: { metrics?: { orion?: { count?: number } } } };
    assert.ok((afterOrionBody.report?.metrics?.orion?.count ?? 0) > 0);
    assert.equal((await fetch(`${url}/api/automations/tick`, { method: 'POST', headers: { ...forwarded, Cookie: cookieHeader, Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: JSON.stringify({ rules: [] }) })).status, 403);
    assert.equal((await fetch(`${url}/api/auth/session`, { method: 'DELETE', headers: { ...forwarded, Cookie: cookieHeader, Origin: origin } })).status, 200);
    assert.equal(state.revoked, true);
    const revoked = await fetch(`${url}/api/auth/session`, { headers: { ...forwarded, Cookie: cookieHeader } });
    assert.equal(revoked.status, 401);
    assert.equal(revoked.headers.get('cache-control'), 'no-store');
    assert.equal((await fetch(`${url}/api/orion/budget`, { headers: { ...forwarded, Cookie: cookieHeader } })).status, 401);
  });
});

test('misconfigured owner mode is fail closed and never falls back to API key', async () => {
  await runServer({ ...baseEnv, META_OWNER_GOOGLE_SUB: '', META_API_KEY: 'legacy-key' }, async (url) => {
    assert.equal((await fetch(`${url}/api/orion/budget`, { headers: { ...forwarded, Authorization: 'Bearer legacy-key' } })).status, 503);
    const health = await fetch(`${url}/api/health`);
    assert.equal(health.status, 503);
    assert.equal((await health.json() as { status: string }).status, 'unhealthy');
  });
});


test('explicit trusted proxy hop count accepts Render-style forwarded HTTPS', async () => {
  await runServer(
    { ...baseEnv, META_OWNER_TRUST_PROXY_IPS: '', META_OWNER_TRUST_PROXY_HOPS: '1' },
    async (url, state) => {
      const login = await fetch(`${url}/api/auth/session`, {
        method: 'POST',
        headers: { ...forwarded, Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: 'owner-id-token' }),
      });
      assert.equal(login.status, 200);
      const cookieHeader = (login.headers.get('set-cookie') || '').split(';')[0];
      assert.equal((await fetch(`${url}/api/auth/session`, { headers: { ...forwarded, Cookie: cookieHeader } })).status, 200);
      assert.equal((await fetch(`${url}/api/auth/session`, { method: 'DELETE', headers: { ...forwarded, Cookie: cookieHeader, Origin: origin } })).status, 200);
      assert.equal(state.revoked, true);
    },
  );
});

test('untrusted forwarded protocol does not bypass HTTPS', async () => {
  await runServer({ ...baseEnv, META_OWNER_TRUST_PROXY_IPS: '' }, async (url) => {
    const res = await fetch(`${url}/api/auth/session`, { method: 'POST', headers: { ...forwarded, Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: 'owner-id-token' }) });
    assert.equal(res.status, 403);
  });
});

test('login attempts are locally throttled', async () => {
  await runServer(baseEnv, async (url) => {
    for (let n = 0; n < 6; n++) {
      const res = await fetch(`${url}/api/auth/session`, { method: 'POST', headers: { ...forwarded, Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: 'bad-token' }) });
      assert.equal(res.status, n < 5 ? 401 : 429);
    }
  });
});
