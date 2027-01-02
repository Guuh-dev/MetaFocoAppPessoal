import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createMetaApp, resolveTrustProxySetting } from '../../server';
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
    assert.equal((await fetch(`${url}/api/health`)).status, 200);
  });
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

test('resolveTrustProxySetting: hops 1..3, _IPS precedence and fail-closed edges', () => {
  const base = { NODE_ENV: 'production', META_AUTH_MODE: 'owner_session' } as NodeJS.ProcessEnv;
  assert.equal(resolveTrustProxySetting({ ...base }), null);
  assert.equal(resolveTrustProxySetting({ ...base, META_OWNER_TRUST_PROXY_HOPS: '1' }), 1);
  assert.equal(resolveTrustProxySetting({ ...base, META_OWNER_TRUST_PROXY_HOPS: '2' }), 2);
  assert.equal(resolveTrustProxySetting({ ...base, META_OWNER_TRUST_PROXY_HOPS: '3' }), 3);
  assert.equal(resolveTrustProxySetting({ ...base, META_OWNER_TRUST_PROXY_HOPS: ' 2 ' }), 2);
  for (const bad of ['0', '-1', '4', '1.5', 'abc', '', '01', '1,2', '+1', '1e0', '0x1', '3.0']) {
    assert.equal(
      resolveTrustProxySetting({ ...base, META_OWNER_TRUST_PROXY_HOPS: bad }),
      null,
      `hops=${JSON.stringify(bad)} must fail closed`,
    );
  }
  // _IPS always takes precedence, even when _HOPS is present (valid or invalid).
  assert.deepEqual(
    resolveTrustProxySetting({
      ...base,
      META_OWNER_TRUST_PROXY_IPS: '127.0.0.1, ::1',
      META_OWNER_TRUST_PROXY_HOPS: '0',
    }),
    ['127.0.0.1', '::1'],
  );
  // Invalid _IPS fails closed and never falls back to _HOPS.
  assert.equal(
    resolveTrustProxySetting({
      ...base,
      META_OWNER_TRUST_PROXY_IPS: 'not-an-ip',
      META_OWNER_TRUST_PROXY_HOPS: '1',
    }),
    null,
  );
  // Non-owner_session mode never trusts forwarding headers.
  assert.equal(
    resolveTrustProxySetting({ ...base, META_AUTH_MODE: 'api_key', META_OWNER_TRUST_PROXY_HOPS: '1' }),
    null,
  );
  assert.equal(
    resolveTrustProxySetting({ ...base, META_AUTH_MODE: 'api_key', META_OWNER_TRUST_PROXY_IPS: '127.0.0.1' }),
    null,
  );
});

test('owner_session accepts X-Forwarded-Proto HTTPS via validated META_OWNER_TRUST_PROXY_HOPS (1..3)', async () => {
  for (const hops of ['1', '2', '3']) {
    await runServer(
      { ...baseEnv, META_OWNER_TRUST_PROXY_IPS: '', META_OWNER_TRUST_PROXY_HOPS: hops },
      async (url) => {
        const res = await fetch(`${url}/api/auth/session`, {
          method: 'POST',
          headers: { ...forwarded, Origin: origin, 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken: 'owner-id-token' }),
        });
        assert.equal(res.status, 200, `hops=${hops} should trust X-Forwarded-Proto: https`);
      },
    );
  }
});

test('owner_session trust proxy: _IPS precedes _HOPS, and invalid _IPS fails closed', async () => {
  await runServer(
    { ...baseEnv, META_OWNER_TRUST_PROXY_IPS: '127.0.0.1', META_OWNER_TRUST_PROXY_HOPS: '0' },
    async (url) => {
      const res = await fetch(`${url}/api/auth/session`, {
        method: 'POST',
        headers: { ...forwarded, Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: 'owner-id-token' }),
      });
      assert.equal(res.status, 200, 'valid _IPS must win over invalid _HOPS');
    },
  );
  await runServer(
    { ...baseEnv, META_OWNER_TRUST_PROXY_IPS: 'not-an-ip', META_OWNER_TRUST_PROXY_HOPS: '1' },
    async (url) => {
      const res = await fetch(`${url}/api/auth/session`, {
        method: 'POST',
        headers: { ...forwarded, Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: 'owner-id-token' }),
      });
      assert.equal(res.status, 403, 'invalid _IPS must fail closed instead of falling back to _HOPS');
    },
  );
});

test('owner_session fails closed for invalid/out-of-range hops and when no proxy config exists', async () => {
  for (const bad of ['0', '-1', '4', '1.5', 'abc']) {
    await runServer(
      { ...baseEnv, META_OWNER_TRUST_PROXY_IPS: '', META_OWNER_TRUST_PROXY_HOPS: bad },
      async (url) => {
        const res = await fetch(`${url}/api/auth/session`, {
          method: 'POST',
          headers: { ...forwarded, Origin: origin, 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken: 'owner-id-token' }),
        });
        assert.equal(res.status, 403, `hops=${bad} must not trust forwarding headers`);
        const body = (await res.json()) as { error?: string };
        assert.equal(body.error, 'HTTPS obrigatório.');
      },
    );
  }
  const envWithoutHops: NodeJS.ProcessEnv = { ...baseEnv, META_OWNER_TRUST_PROXY_IPS: '' };
  delete envWithoutHops.META_OWNER_TRUST_PROXY_HOPS;
  await runServer(envWithoutHops, async (url) => {
    const res = await fetch(`${url}/api/auth/session`, {
      method: 'POST',
      headers: { ...forwarded, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: 'owner-id-token' }),
    });
    assert.equal(res.status, 403);
  });
  const envWithoutBoth: NodeJS.ProcessEnv = { ...baseEnv };
  delete envWithoutBoth.META_OWNER_TRUST_PROXY_IPS;
  delete envWithoutBoth.META_OWNER_TRUST_PROXY_HOPS;
  await runServer(envWithoutBoth, async (url) => {
    const res = await fetch(`${url}/api/auth/session`, {
      method: 'POST',
      headers: { ...forwarded, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: 'owner-id-token' }),
    });
    assert.equal(res.status, 403);
  });
  await runServer(
    { ...baseEnv, META_OWNER_TRUST_PROXY_IPS: '', META_OWNER_TRUST_PROXY_HOPS: '' },
    async (url) => {
      const res = await fetch(`${url}/api/auth/session`, {
        method: 'POST',
        headers: { ...forwarded, Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: 'owner-id-token' }),
      });
      assert.equal(res.status, 403);
    },
  );
});
