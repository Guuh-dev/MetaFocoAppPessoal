import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { GMAIL_READ_SCOPES, GMAIL_SEND_SCOPES } from '../../server/integrations/catalog.ts';
import { IntegrationsEngine } from '../../server/integrations/engine.ts';
import { InMemoryIntegrationStore } from '../../server/integrations/engineStore.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function createHarness(fetchImpl: typeof fetch, nowMs = Date.parse('2026-12-31T12:00:00.000Z')) {
  const store = new InMemoryIntegrationStore(crypto.randomBytes(32));
  const engine = new IntegrationsEngine({
    env: {
      GOOGLE_OAUTH_CLIENT_ID: 'client-id.apps.googleusercontent.com',
      GOOGLE_OAUTH_CLIENT_SECRET: 'client-secret-placeholder',
      APP_URL: 'https://meta-v3-staging.onrender.com',
    },
    store,
    fetchImpl,
    nowFn: () => nowMs,
  });
  return { engine, store };
}

test('gmail_read OAuth disables include_granted_scopes and requests only gmail.readonly', async () => {
  const { engine } = createHarness(async () => jsonResponse({}));
  await engine.init();

  const started = await engine.startGoogleOAuth('owner-1', 'gmail', 'read');
  const authUrl = new URL(started.authUrl);

  assert.equal(started.level, 'gmail_read');
  assert.deepEqual(started.scopes, GMAIL_READ_SCOPES);
  assert.equal(authUrl.searchParams.get('include_granted_scopes'), 'false');
  assert.equal(authUrl.searchParams.get('scope'), GMAIL_READ_SCOPES[0]);
});

test('gmail_read callback fails closed on missing, excessive, or unknown scopes without leaking tokens', async () => {
  const secretAccess = 'ya29.secret_access_token_never_leak';
  const secretRefresh = '1//secret_refresh_token_never_leak';
  const cases = [
    { scope: '', expectedCode: 'OAUTH_SCOPE_MISSING' },
    { scope: `${GMAIL_READ_SCOPES[0]} ${GMAIL_SEND_SCOPES[2]}`, expectedCode: 'OAUTH_SCOPE_NOT_ALLOWED' },
    { scope: `${GMAIL_READ_SCOPES[0]} https://www.googleapis.com/auth/gmail.modify`, expectedCode: 'OAUTH_SCOPE_NOT_ALLOWED' },
    { scope: `${GMAIL_READ_SCOPES[0]} https://www.googleapis.com/auth/drive`, expectedCode: 'OAUTH_SCOPE_NOT_ALLOWED' },
  ];

  for (const tc of cases) {
    const { engine, store } = createHarness(async (input) => {
      const url = String(input);
      if (url.includes('oauth2.googleapis.com/token')) {
        return jsonResponse({
          access_token: secretAccess,
          refresh_token: secretRefresh,
          expires_in: 3600,
          token_type: 'Bearer',
          scope: tc.scope,
        });
      }
      return jsonResponse({ sub: 'sub-1', email: 'owner@example.com' });
    });
    await engine.init();

    const started = await engine.startGoogleOAuth('owner-1', 'gmail', 'read');
    const state = new URL(started.authUrl).searchParams.get('state') || '';

    let capturedError = '';
    await assert.rejects(
      () => engine.handleGoogleOAuthCallback({ state, code: 'auth-code-1' }),
      (err: { code?: string; status?: number; message?: string }) => {
        capturedError = err.message || '';
        return err.code === tc.expectedCode && err.status === 403;
      },
    );
    assert.equal(await store.getConnection('owner-1', 'gmail'), null);
    assert.ok(!capturedError.includes(secretAccess));
    assert.ok(!capturedError.includes(secretRefresh));

    const audit = await store.listAudit('owner-1', 10);
    assert.ok(!JSON.stringify(audit).includes(secretAccess));
    assert.ok(!JSON.stringify(audit).includes(secretRefresh));
  }
});

test('gmail_read callback replaces old broader scopes and does not reuse old refresh token', async () => {
  const newAccess = 'ya29.new_readonly_access_token';
  const oldRefresh = '1//old_broad_refresh_token';
  const { engine, store } = createHarness(async (input) => {
    const url = String(input);
    if (url.includes('oauth2.googleapis.com/token')) {
      return jsonResponse({
        access_token: newAccess,
        expires_in: 3600,
        token_type: 'Bearer',
        scope: GMAIL_READ_SCOPES[0],
      });
    }
    return jsonResponse({ sub: 'sub-1', email: 'owner@example.com' });
  });
  await engine.init();

  await store.saveConnection({
    accountId: 'owner-1',
    provider: 'gmail',
    status: 'connected',
    authKind: 'oauth2',
    scopes: GMAIL_SEND_SCOPES,
    credentials: {
      accessToken: 'ya29.old_broad_access_token',
      refreshToken: oldRefresh,
      grantedScopes: GMAIL_SEND_SCOPES.join(' '),
    },
    tokenExpiresAt: '2026-12-31T13:00:00.000Z',
    settings: { oauthLevel: 'gmail_send' },
    createdAt: '2026-12-31T00:00:00.000Z',
    updatedAt: '2026-12-31T00:00:00.000Z',
  });

  const started = await engine.startGoogleOAuth('owner-1', 'gmail', 'read');
  const state = new URL(started.authUrl).searchParams.get('state') || '';
  const result = await engine.handleGoogleOAuthCallback({ state, code: 'auth-code-2' });

  assert.equal(result.connected, false);
  assert.equal(result.missingRefreshToken, true);
  assert.deepEqual(result.grantedScopes, GMAIL_READ_SCOPES);

  const saved = await store.getConnection('owner-1', 'gmail');
  assert.deepEqual(saved?.scopes, GMAIL_READ_SCOPES);
  assert.equal(saved?.settings?.oauthLevel, 'gmail_read');
  assert.equal(saved?.credentials?.refreshToken, undefined);
});

test('gmail_read fails closed on token refresh and usage when scopes are excessive or unknown', async () => {
  const leakedOnRefresh = 'ya29.refreshed_broad_token_never_leak';
  const now = Date.parse('2026-12-31T12:00:00.000Z');
  const { engine, store } = createHarness(async () => jsonResponse({
    access_token: leakedOnRefresh,
    expires_in: 3600,
    token_type: 'Bearer',
    scope: `${GMAIL_READ_SCOPES[0]} ${GMAIL_SEND_SCOPES[2]}`,
  }), now);
  await engine.init();

  // Expired gmail_read connection triggers refresh which returns excessive scope.
  await store.saveConnection({
    accountId: 'owner-1',
    provider: 'gmail',
    status: 'connected',
    authKind: 'oauth2',
    scopes: GMAIL_READ_SCOPES,
    credentials: {
      accessToken: 'ya29.expired_token',
      refreshToken: '1//readonly_refresh',
      grantedScopes: GMAIL_READ_SCOPES[0],
    },
    tokenExpiresAt: new Date(now - 60_000).toISOString(),
    settings: { oauthLevel: 'gmail_read' },
    createdAt: new Date(now - 3600_000).toISOString(),
    updatedAt: new Date(now - 3600_000).toISOString(),
  });

  await assert.rejects(
    () => engine.getGoogleAccessToken('owner-1', 'gmail', GMAIL_READ_SCOPES),
    (err: { code?: string; status?: number; message?: string }) =>
      err.code === 'OAUTH_SCOPE_NOT_ALLOWED' && err.status === 403 && !(err.message || '').includes(leakedOnRefresh),
  );

  // Stored gmail_read connection tampered/broadened with extra scope must fail closed on use.
  await store.saveConnection({
    accountId: 'owner-1',
    provider: 'gmail',
    status: 'connected',
    authKind: 'oauth2',
    scopes: [...GMAIL_READ_SCOPES, GMAIL_SEND_SCOPES[2]],
    credentials: {
      accessToken: 'ya29.must_not_be_returned',
      grantedScopes: `${GMAIL_READ_SCOPES[0]} ${GMAIL_SEND_SCOPES[2]}`,
    },
    tokenExpiresAt: new Date(now + 3600_000).toISOString(),
    settings: { oauthLevel: 'gmail_read' },
    createdAt: new Date(now - 3600_000).toISOString(),
    updatedAt: new Date(now).toISOString(),
  });

  await assert.rejects(
    () => engine.getGoogleAccessToken('owner-1', 'gmail', GMAIL_READ_SCOPES),
    (err: { code?: string; status?: number }) => err.code === 'OAUTH_SCOPE_NOT_ALLOWED' && err.status === 403,
  );

  const audit = await store.listAudit('owner-1', 10);
  assert.ok(!JSON.stringify(audit).includes(leakedOnRefresh));
  assert.ok(!JSON.stringify(audit).includes('ya29.must_not_be_returned'));
});
