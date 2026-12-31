import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import { createMetaApp } from '../../server';
import type { OwnerSessionStore } from '../../server/auth/ownerSessionHttp';
import type { OwnerSession } from '../../server/auth/ownerSessionRepository';

const ORIGIN = 'https://meta.example';
const FORWARDED = { 'X-Forwarded-Proto': 'https' };
const SESSION_TOKEN = `meta_session_${'B'.repeat(43)}`;

async function runServer(
  options: { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch },
  run: (url: string, cookieHeader: string) => Promise<void>,
) {
  const session: OwnerSession = {
    id: '00000000-0000-4000-8000-000000000010',
    ownerSubject: 'owner-sub',
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + 60_000),
    revokedAt: null,
  };
  const store: OwnerSessionStore = {
    async issue() { return { token: SESSION_TOKEN, session }; },
    async authenticate(token) { return token === SESSION_TOKEN ? session : null; },
    async revoke() { return true; },
  };
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: 'test',
    META_AUTH_MODE: 'owner_session',
    META_OWNER_ORIGIN: ORIGIN,
    META_OWNER_GOOGLE_CLIENT_ID: 'owner-client.apps.googleusercontent.com',
    META_OWNER_GOOGLE_SUB: 'owner-sub',
    META_OWNER_TRUST_PROXY_HOPS: '1',
    GOOGLE_OAUTH_CLIENT_ID: 'integration-client.apps.googleusercontent.com',
    GOOGLE_OAUTH_CLIENT_SECRET: 'integration-secret-for-test',
    APP_URL: ORIGIN,
    ORION_ENABLED: 'false',
    WHATSAPP_CLOUD_ACCESS_TOKEN: 'wa-test-token',
    WHATSAPP_PHONE_NUMBER_ID: '1234567890',
    WHATSAPP_BUSINESS_ACCOUNT_ID: '999000111',
    WHATSAPP_APP_SECRET: 'wa-app-secret',
    WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'wa-verify-token',
    ...(options.env ?? {}),
  };
  const app = await createMetaApp({
    env,
    enableViteDev: false,
    restoreWhatsApp: false,
    mcpInMemory: true,
    ownerSessionStore: store,
    verifyOwnerIdentity: async () => 'owner-sub',
    fetchImpl: options.fetchImpl,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No address');
  try {
    await run(`http://127.0.0.1:${address.port}`, `__Host-meta_session=${SESSION_TOKEN}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
}

test('Integration Hub HTTP enforces owner auth, retires legacy WhatsApp, verifies webhook signatures and completes granular Google OAuth', async () => {
  const googleFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === 'https://oauth2.googleapis.com/token') {
      return new Response(JSON.stringify({
        access_token: 'oauth-access-token',
        refresh_token: 'oauth-refresh-token',
        expires_in: 3600,
        scope: 'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose',
        token_type: 'Bearer',
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url === 'https://www.googleapis.com/oauth2/v3/userinfo') {
      return new Response(JSON.stringify({ sub: 'google-sub', email: 'owner@example.test' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ error: 'unexpected', url }), { status: 599 });
  }) as typeof fetch;

  await runServer({ fetchImpl: googleFetch }, async (url, cookie) => {
    const authHeaders = { ...FORWARDED, Cookie: cookie, Origin: ORIGIN, 'Content-Type': 'application/json' };

    // Unauthenticated API is rejected; health remains public.
    assert.equal((await fetch(`${url}/api/integrations/overview`, { headers: FORWARDED })).status, 401);
    assert.equal((await fetch(`${url}/api/health`, { headers: FORWARDED })).status, 200);

    // Overview reports five real integrations and honest blocked/needs_auth states.
    const overviewRes = await fetch(`${url}/api/integrations/overview`, { headers: { ...FORWARDED, Cookie: cookie } });
    assert.equal(overviewRes.status, 200);
    const overview = (await overviewRes.json()) as { integrations: Array<{ id: string; configured: boolean; connected: boolean; missingConfig: string[]; counts: Record<string, number> }> };
    assert.deepEqual(overview.integrations.map((i) => i.id), ['github', 'google_calendar', 'gmail', 'whatsapp', 'tavily']);
    assert.equal(overview.integrations.find((i) => i.id === 'whatsapp')?.configured, true);
    assert.equal(overview.integrations.find((i) => i.id === 'gmail')?.connected, false);
    assert.ok(overview.integrations.find((i) => i.id === 'tavily')?.missingConfig.includes('TAVILY_INTEGRATION_API_KEY'));
    assert.equal(overview.integrations.find((i) => i.id === 'github')?.connected, false);

    // Legacy unofficial WhatsApp routes are retired and never reach Baileys.
    const legacy = await fetch(`${url}/api/whatsapp/status`, { headers: { ...FORWARDED, Cookie: cookie } });
    assert.equal(legacy.status, 410);
    const legacyBody = (await legacy.json()) as { code?: string; officialEndpoint?: string };
    assert.equal(legacyBody.code, 'UNOFFICIAL_WHATSAPP_RETIRED');
    assert.equal(legacyBody.officialEndpoint, '/api/integrations/whatsapp');

    // WhatsApp webhook GET/POST bypass owner session but authenticate via verify token / HMAC.
    const challenge = await fetch(`${url}/api/integrations/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wa-verify-token&hub.challenge=abc123`, { headers: FORWARDED });
    assert.equal(challenge.status, 200);
    assert.equal(await challenge.text(), 'abc123');
    assert.equal((await fetch(`${url}/api/integrations/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=abc123`, { headers: FORWARDED })).status, 403);

    const payload = {
      object: 'whatsapp_business_account',
      entry: [{ changes: [{ value: {
        metadata: { phone_number_id: '1234567890' },
        contacts: [{ wa_id: '5511999998888', profile: { name: 'Cliente HTTP' } }],
        messages: [{ id: 'wamid.http.1', from: '5511999998888', timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'Olá via webhook' } }],
      } }] }],
    };
    const rawBody = JSON.stringify(payload);
    const bad = await fetch(`${url}/api/integrations/whatsapp/webhook`, {
      method: 'POST',
      headers: { ...FORWARDED, 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=' + '0'.repeat(64) },
      body: rawBody,
    });
    assert.equal(bad.status, 401);
    const signature = `sha256=${crypto.createHmac('sha256', 'wa-app-secret').update(rawBody).digest('hex')}`;
    const good = await fetch(`${url}/api/integrations/whatsapp/webhook`, {
      method: 'POST',
      headers: { ...FORWARDED, 'Content-Type': 'application/json', 'X-Hub-Signature-256': signature },
      body: rawBody,
    });
    assert.equal(good.status, 200);
    const goodBody = (await good.json()) as { processedMessages: number };
    assert.equal(goodBody.processedMessages, 1);
    const replay = await fetch(`${url}/api/integrations/whatsapp/webhook`, {
      method: 'POST',
      headers: { ...FORWARDED, 'Content-Type': 'application/json', 'X-Hub-Signature-256': signature },
      body: rawBody,
    });
    assert.equal(((await replay.json()) as { duplicate?: boolean }).duplicate, true);

    // OAuth start requires authenticated origin and only requests compose/read scopes (not send).
    assert.equal((await fetch(`${url}/api/integrations/gmail/oauth/start`, {
      method: 'POST', headers: { ...FORWARDED, Cookie: cookie, Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: JSON.stringify({ level: 'draft' }),
    })).status, 403);
    const startRes = await fetch(`${url}/api/integrations/gmail/oauth/start`, {
      method: 'POST', headers: authHeaders, body: JSON.stringify({ level: 'draft' }),
    });
    assert.equal(startRes.status, 200);
    const start = (await startRes.json()) as { authUrl: string; redirectUri: string; scopes: string[] };
    const authUrl = new URL(start.authUrl);
    assert.equal(authUrl.searchParams.get('scope'), 'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose');
    assert.equal(start.redirectUri, `${ORIGIN}/api/auth/google/callback`);
    const state = authUrl.searchParams.get('state') as string;

    // Callback exchanges code using already-registered callback URI, stores connection and redirects back to hub.
    const callback = await fetch(`${url}/api/auth/google/callback?state=${encodeURIComponent(state)}&code=auth-code-test`, {
      headers: { ...FORWARDED, Origin: 'https://evil.example' }, redirect: 'manual',
    });
    assert.equal(callback.status, 302);
    assert.equal(new URL(callback.headers.get('location') || '').origin, ORIGIN);
    assert.match(callback.headers.get('location') || '', /#v3-integrations\?oauth=connected&provider=gmail&connected=1/);

    const after = (await (await fetch(`${url}/api/integrations/overview`, { headers: { ...FORWARDED, Cookie: cookie } })).json()) as {
      integrations: Array<{ id: string; connected: boolean; grantedScopes: string[]; externalAccountLabel?: string }>;
    };
    const gmail = after.integrations.find((i) => i.id === 'gmail');
    assert.equal(gmail?.connected, true);
    assert.equal(gmail?.externalAccountLabel, 'owner@example.test');
    assert.ok(gmail?.grantedScopes.includes('https://www.googleapis.com/auth/gmail.compose'));
    assert.equal(gmail?.grantedScopes.includes('https://www.googleapis.com/auth/gmail.send'), false);

    // Command Center exposes the integration briefing (real persisted counts, no secrets).
    const briefingRes = await fetch(`${url}/api/command-center/briefing`, { headers: { ...FORWARDED, Cookie: cookie } });
    assert.equal(briefingRes.status, 200);
    const briefing = (await briefingRes.json()) as { integrationBriefing?: { connectedCount: number; connectedProviders: string[] }; recordedFacts?: { externalIntegrationsConnected?: number } };
    assert.equal(briefing.integrationBriefing?.connectedCount, 1);
    assert.ok(briefing.integrationBriefing?.connectedProviders.includes('gmail'));
    assert.equal(briefing.recordedFacts?.externalIntegrationsConnected, 1);
    assert.equal(JSON.stringify(briefing).includes('oauth-refresh-token'), false);
    assert.equal(JSON.stringify(briefing).includes('oauth-access-token'), false);

    // Missions endpoint and audit are authenticated and sanitized.
    const missions = await fetch(`${url}/api/integrations/missions`, { headers: { ...FORWARDED, Cookie: cookie } });
    assert.equal(missions.status, 200);
    const audit = await fetch(`${url}/api/integrations/audit`, { headers: { ...FORWARDED, Cookie: cookie } });
    const auditText = await audit.text();
    assert.equal(auditText.includes('oauth-refresh-token'), false);
    assert.match(auditText, /oauth_connected/);

    // Unsupported Orion remains off and read-only contracts expose zero autonomous writes.
    const contracts = await fetch(`${url}/api/integrations/orion/contracts`, { headers: { ...FORWARDED, Cookie: cookie } });
    const contractsBody = (await contracts.json()) as { orionEnabled: boolean; contracts: Array<{ executesExternalWrites: boolean }> };
    assert.equal(contractsBody.orionEnabled, false);
    assert.equal(contractsBody.contracts.every((c) => c.executesExternalWrites === false), true);
  });
});

test('Integration OAuth callback fails closed when redirect origin is absent or not allowed', async () => {
  const invalidEnvs: NodeJS.ProcessEnv[] = [
    { APP_URL: '', META_BACKEND_URL: '', META_OWNER_ORIGIN: '' },
    { APP_URL: 'http://meta.example', META_OWNER_ORIGIN: '' },
    { APP_URL: 'https://user:pass@meta.example', META_OWNER_ORIGIN: '' },
    { APP_URL: '<SET_IN_RENDER>', META_BACKEND_URL: '', META_OWNER_ORIGIN: '' },
    { APP_URL: 'http://localhost:3000', META_ENV: 'staging', META_OWNER_ORIGIN: '' },
  ];
  for (const env of invalidEnvs) {
    await runServer({ env }, async (url) => {
      const response = await fetch(`${url}/api/auth/google/callback?state=int_untrusted&error=access_denied`, {
        headers: { ...FORWARDED, Origin: 'https://evil.example' },
        redirect: 'manual',
      });
      assert.equal(response.status, 503);
      assert.equal(response.headers.get('location'), null);
      assert.equal((await response.json()).code, 'OAUTH_REDIRECT_ORIGIN_NOT_ALLOWED');
    });
  }
});
