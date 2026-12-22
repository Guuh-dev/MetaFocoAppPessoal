import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { deleteApp } from 'firebase/app';
import { terminate } from 'firebase/firestore';
import type { UserCredential } from 'firebase/auth';
import { db, firebaseApp } from '../services/firebaseClient';
import {
  connectWithExternalGoogleToken,
  addExtraGoogleAccount,
  deleteMissionFromGoogleCalendar,
  removeExtraGoogleAccount,
  consumeGoogleRedirectResult,
  formatGoogleAuthErrorMessage,
  getCalendarAccessToken,
  getAccessTokenForGoogleAccount,
  tryRefreshGoogleAccessToken,
  createDirectGoogleCalendarEvent,
  updateDirectGoogleCalendarEvent,
  openExternalUrl,
  parseGoogleOAuthCallbackUrl,
  signInWithGoogleCalendarNative,
  signOutGoogleCalendar,
} from '../services/googleCalendarService';
import {
  GOOGLE_NATIVE_CALLBACK_URI,
  GOOGLE_OAUTH_SCOPES,
  createMetaApp,
} from '../../server.ts';

after(async () => {
  try {
    await terminate(db);
  } catch {
    // Ignore already terminated Firestore instance
  }
  try {
    await deleteApp(firebaseApp);
  } catch {
    // Ignore already deleted Firebase app
  }
});

function createFakeIdToken(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.fake-signature`;
}

async function withOAuthServer(
  options: Parameters<typeof createMetaApp>[0],
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = await createMetaApp({
    enableViteDev: false,
    restoreWhatsApp: false,
    ...options,
  });
  const server: Server = await new Promise((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

test('formatGoogleAuthErrorMessage preserves AI Studio hints on web and shows native Android guidance without ↗/Preview on native', () => {
  const webInternal = formatGoogleAuthErrorMessage(
    Object.assign(new Error('internal'), { code: 'auth/internal-error' }),
    { isNative: false },
  );
  assert.match(webInternal, /↗/);
  assert.match(webInternal, /Preview/i);

  const webBlocked = formatGoogleAuthErrorMessage(
    Object.assign(new Error('blocked'), { code: 'auth/popup-blocked' }),
    { isNative: false },
  );
  assert.match(webBlocked, /↗/);

  const web403 = formatGoogleAuthErrorMessage(new Error('access_denied 403'), { isNative: false });
  assert.match(web403, /Usuários de teste/i);

  const nativeCodes = [
    'auth/internal-error',
    'auth/popup-blocked',
    'auth/popup-closed-by-user',
    'auth/unauthorized-domain',
    'GOOGLE_OAUTH_NOT_CONFIGURED',
    'OAUTH_CANCELLED',
    'OAUTH_TIMEOUT',
    'BACKEND_UNREACHABLE',
  ];

  for (const code of nativeCodes) {
    const msg = formatGoogleAuthErrorMessage(Object.assign(new Error('err'), { code }), {
      isNative: true,
    });
    assert.ok(msg.length > 20, `Expected non-empty native guidance for ${code}`);
    assert.equal(msg.includes('↗'), false, `Native guidance for ${code} must not mention ↗`);
    assert.equal(/preview/i.test(msg), false, `Native guidance for ${code} must not mention Preview`);
    assert.equal(
      /painel lateral/i.test(msg),
      false,
      `Native guidance for ${code} must not mention painel lateral`,
    );
  }
});

test('parseGoogleOAuthCallbackUrl parses valid native callback deep links and rejects malformed/non-matching URLs', () => {
  const validHandoff = 'handoff_token_0123456789_abcdef';
  assert.deepEqual(
    parseGoogleOAuthCallbackUrl(`${GOOGLE_NATIVE_CALLBACK_URI}?handoff=${validHandoff}`),
    { matched: true, handoff: validHandoff, error: undefined },
  );
  assert.deepEqual(
    parseGoogleOAuthCallbackUrl(`${GOOGLE_NATIVE_CALLBACK_URI}/?handoff=${validHandoff}`),
    { matched: true, handoff: validHandoff, error: undefined },
  );
  assert.deepEqual(
    parseGoogleOAuthCallbackUrl(`${GOOGLE_NATIVE_CALLBACK_URI}?error=access_denied`),
    { matched: true, handoff: undefined, error: 'access_denied' },
  );

  // Non-matching schemes / hosts / paths
  assert.deepEqual(parseGoogleOAuthCallbackUrl('metafoco://focus'), { matched: false });
  assert.deepEqual(
    parseGoogleOAuthCallbackUrl('https://attacker.tld/auth/callback?handoff=' + validHandoff),
    { matched: false },
  );
  assert.deepEqual(parseGoogleOAuthCallbackUrl('not-a-valid-url'), { matched: false });

  // Unsafe / short handoff rejected cleanly
  assert.deepEqual(
    parseGoogleOAuthCallbackUrl(`${GOOGLE_NATIVE_CALLBACK_URI}?handoff=short`),
    { matched: true, handoff: undefined, error: undefined },
  );
  assert.deepEqual(
    parseGoogleOAuthCallbackUrl(`${GOOGLE_NATIVE_CALLBACK_URI}?handoff=%3Cscript%3Ealert(1)%3C/script%3E`),
    { matched: true, handoff: undefined, error: undefined },
  );
});

test('openExternalUrl uses Chrome Custom Tabs on native, window.open on web, and blocks unsafe schemes', async () => {
  const openedNative: string[] = [];
  const openedWeb: Array<{ url: string; target?: string; features?: string }> = [];

  const nativeOk = await openExternalUrl('https://calendar.google.com/calendar/render', {
    isNative: true,
    browserOpen: async ({ url }) => {
      openedNative.push(url);
    },
    windowOpen: () => {
      throw new Error('should not call window.open on native');
    },
  });
  assert.equal(nativeOk, true);
  assert.deepEqual(openedNative, ['https://calendar.google.com/calendar/render']);

  const webOk = await openExternalUrl('https://calendar.google.com/calendar/render', {
    isNative: false,
    browserOpen: async () => {
      throw new Error('should not call Browser.open on web');
    },
    windowOpen: (url, target, features) => {
      openedWeb.push({ url, target, features });
    },
  });
  assert.equal(webOk, true);
  assert.deepEqual(openedWeb, [
    {
      url: 'https://calendar.google.com/calendar/render',
      target: '_blank',
      features: 'noopener,noreferrer',
    },
  ]);

  for (const unsafe of [
    'javascript:alert(1)',
    'data:text/html,x',
    'file:///etc/passwd',
    'not a url',
  ]) {
    const blocked = await openExternalUrl(unsafe, {
      isNative: true,
      browserOpen: async () => {
        throw new Error('must block unsafe URL');
      },
      windowOpen: () => {
        throw new Error('must block unsafe URL');
      },
    });
    assert.equal(blocked, false);
  }
});

test('connectWithExternalGoogleToken validates format, strips Bearer prefix, verifies userinfo, and rejects 401/403', async () => {
  await signOutGoogleCalendar();

  let fetchCalled = false;
  await assert.rejects(
    () =>
      connectWithExternalGoogleToken('too-short', {
        fetchFn: (async () => {
          fetchCalled = true;
          return new Response('{}', { status: 200 });
        }) as typeof fetch,
      }),
    /token OAuth do Google válido/i,
  );
  assert.equal(fetchCalled, false);

  const validToken = 'ya29.a0AfH6SMC_valid_test_token_1234567890';
  let capturedAuth = '';
  const connected = await connectWithExternalGoogleToken(`Bearer ${validToken}`, {
    fetchFn: (async (_url, init) => {
      capturedAuth = ((init?.headers as Record<string, string>) || {}).Authorization || '';
      return new Response(
        JSON.stringify({
          name: 'Gustavo Dev',
          email: 'gustavo@example.com',
          picture: 'https://lh3.googleusercontent.com/avatar.png',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch,
  });

  assert.equal(capturedAuth, `Bearer ${validToken}`);
  assert.equal(connected.accessToken, validToken);
  assert.equal(connected.user.email, 'gustavo@example.com');
  assert.equal(connected.user.displayName, 'Gustavo Dev');
  assert.equal(getCalendarAccessToken(), validToken);
  assert.equal(getAccessTokenForGoogleAccount('GUSTAVO@example.com'), validToken);
  assert.equal(getAccessTokenForGoogleAccount('someone-else@example.com'), null);
  assert.equal(await tryRefreshGoogleAccessToken('someone-else@example.com'), null);

  const create = { titulo: 'Synthetic', data: '2030-01-01', horario: '10:00', duracaoMin: 30, accountEmail: 'someone-else@example.com' };
  await assert.rejects(() => createDirectGoogleCalendarEvent(validToken, create), /Conta Google selecionada indisponível/);
  await assert.rejects(() => updateDirectGoogleCalendarEvent(validToken, { googleEventId: 'synthetic', tituloAtual: 'Synthetic', accountEmail: create.accountEmail }, '2030-01-01'), /Conta Google selecionada indisponível/);

  await signOutGoogleCalendar();
  assert.equal(getCalendarAccessToken(), null);

  await assert.rejects(
    () =>
      connectWithExternalGoogleToken('ya29.expired_token_123456789012345', {
        fetchFn: (async () => new Response('unauthorized', { status: 401 })) as typeof fetch,
      }),
    /inválido ou expirado/i,
  );
  assert.equal(getCalendarAccessToken(), null);
});

test('multi-account calendar operations retain the selected token and fail closed after removal or expiry', async () => {
  await signOutGoogleCalendar();
  const originalFetch = globalThis.fetch;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const primaryToken = 'synthetic-primary-token-1234567890';
  const extraToken = 'synthetic-extra-token-1234567890';
  const requests: Array<{ method: string; authorization: string; url: string }> = [];
  let expire = false;
  let identifyExtra = false;
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    google: { accounts: { oauth2: { initTokenClient: (config: { callback: (result: { access_token: string }) => void }) => ({
      requestAccessToken: () => config.callback({ access_token: extraToken }),
    }) } } },
  } });
  globalThis.fetch = (async (input, init) => {
    const url = String(input);
    const authorization = (init?.headers as Record<string, string> | undefined)?.Authorization || '';
    if (url.includes('/userinfo')) return new Response(JSON.stringify(identifyExtra ? { email: 'work@example.com', name: 'Work' } : {}), { status: 200 });
    requests.push({ method: init?.method || 'GET', authorization, url });
    return new Response(JSON.stringify({ id: 'event-1' }), { status: expire ? 401 : 200 });
  }) as typeof fetch;
  try {
    await connectWithExternalGoogleToken(primaryToken, { fetchFn: (async () =>
      new Response(JSON.stringify({ email: 'personal@example.com' }), { status: 200 })) as typeof fetch });
    await assert.rejects(() => addExtraGoogleAccount(), /verificar a identidade/);
    assert.equal(getAccessTokenForGoogleAccount('work@example.com'), null);
    identifyExtra = true;
    await addExtraGoogleAccount();
    assert.equal(getAccessTokenForGoogleAccount('personal@example.com'), primaryToken);
    assert.equal(getAccessTokenForGoogleAccount('work@example.com'), extraToken);
    const item = { titulo: 'Synthetic', data: '2030-01-01', horario: '10:00', duracaoMin: 30, accountEmail: 'work@example.com', calendarId: 'work-calendar' };
    await createDirectGoogleCalendarEvent(extraToken, item);
    await updateDirectGoogleCalendarEvent(extraToken, { accountEmail: item.accountEmail, calendarId: item.calendarId, googleEventId: 'event-1', tituloAtual: 'Synthetic', novoTitulo: 'Updated' }, item.data);
    await deleteMissionFromGoogleCalendar(extraToken, 'event-1', item.calendarId);
    assert.deepEqual(requests.map((r) => r.method), ['POST', 'PATCH', 'DELETE']);
    assert.ok(requests.every((r) => r.authorization === `Bearer ${extraToken}` && r.url.includes('work-calendar')));
    expire = true;
    await assert.rejects(() => createDirectGoogleCalendarEvent(extraToken, item), /expirou/);
    assert.equal(getCalendarAccessToken(), primaryToken);
    await assert.rejects(() => updateDirectGoogleCalendarEvent(extraToken, { accountEmail: item.accountEmail, calendarId: item.calendarId, googleEventId: 'event-1', tituloAtual: 'Synthetic', novoTitulo: 'Updated' }, item.data), /expirou/);
    await assert.rejects(() => deleteMissionFromGoogleCalendar(extraToken, 'event-1', item.calendarId), /expirou/);
    assert.equal(requests.length, 6, 'expired extra account must not retry with primary credentials');
    assert.ok(requests.every((r) => r.authorization === `Bearer ${extraToken}`));
    removeExtraGoogleAccount('work@example.com');
    assert.equal(getAccessTokenForGoogleAccount('work@example.com'), null);
    await assert.rejects(() => createDirectGoogleCalendarEvent(primaryToken, item), /Conta Google selecionada indisponível/);
    assert.equal(requests.length, 6);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    await signOutGoogleCalendar();
  }
});

test('consumeGoogleRedirectResult recovers accessToken when present and returns null safely otherwise', async () => {
  await signOutGoogleCalendar();

  const fakeResult = {
    user: {
      uid: 'fb-uid-1',
      displayName: 'Maria',
      email: 'maria@example.com',
      photoURL: null,
    },
  } as unknown as UserCredential;

  const recovered = await consumeGoogleRedirectResult({
    getRedirectResultFn: async () => fakeResult,
    extractAccessToken: () => 'ya29.redirect_recovered_token_12345',
  });
  assert.ok(recovered);
  assert.equal(recovered.user.uid, 'fb-uid-1');
  assert.equal(recovered.accessToken, 'ya29.redirect_recovered_token_12345');
  assert.equal(getCalendarAccessToken(), 'ya29.redirect_recovered_token_12345');

  const none = await consumeGoogleRedirectResult({
    getRedirectResultFn: async () => null,
  });
  assert.equal(none, null);

  const errSafe = await consumeGoogleRedirectResult({
    getRedirectResultFn: async () => {
      throw new Error('redirect unavailable');
    },
  });
  assert.equal(errSafe, null);

  await signOutGoogleCalendar();
});

test('signInWithGoogleCalendarNative completes full PKCE Custom Tabs happy path and cleans up listeners', async () => {
  await signOutGoogleCalendar();
  let urlCallback: ((event: { url: string }) => void) | null = null;
  let urlListenerRemoved = false;
  let finishListenerRemoved = false;
  let browserClosed = false;
  let credSignedIn = false;

  const handoff = 'native_handoff_1234567890abcdef';
  const result = await signInWithGoogleCalendarNative({
    apiFetchFn: (async (path, init) => {
      if (path === '/api/auth/google/start') {
        return new Response(
          JSON.stringify({ authUrl: 'https://accounts.google.com/o/oauth2/v2/auth?state=abc', state: 'abc' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (path === '/api/auth/google/exchange') {
        const body = JSON.parse(String(init?.body || '{}')) as { handoff?: string };
        assert.equal(body.handoff, handoff);
        return new Response(
          JSON.stringify({
            accessToken: 'ya29.native_pkce_access_token_999',
            idToken: createFakeIdToken({ email: 'native@example.com', name: 'Native User' }),
            expiresIn: 3600,
            user: { email: 'native@example.com', name: 'Native User' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected path: ${path}`);
    }) as typeof import('../services/apiClient').apiFetch,
    addAppUrlListener: async (cb) => {
      urlCallback = cb;
      return {
        remove: async () => {
          urlListenerRemoved = true;
        },
      };
    },
    addBrowserFinishedListener: async () => ({
      remove: async () => {
        finishListenerRemoved = true;
      },
    }),
    browserOpen: async ({ url }) => {
      assert.match(url, /^https:\/\/accounts\.google\.com/);
      // Emit unrelated deep link first (must be ignored), then actual callback
      urlCallback?.({ url: 'metafoco://focus' });
      urlCallback?.({ url: `${GOOGLE_NATIVE_CALLBACK_URI}?handoff=${handoff}` });
    },
    browserClose: async () => {
      browserClosed = true;
    },
    signInWithCredentialFn: async () => {
      credSignedIn = true;
      return {
        user: {
          uid: 'firebase-native-uid',
          displayName: 'Native User',
          email: 'native@example.com',
          photoURL: null,
        },
      } as unknown as UserCredential;
    },
  });

  assert.equal(credSignedIn, true);
  assert.equal(urlListenerRemoved, true);
  assert.equal(finishListenerRemoved, true);
  assert.equal(browserClosed, true);
  assert.equal(result.user.uid, 'firebase-native-uid');
  assert.equal(result.accessToken, 'ya29.native_pkce_access_token_999');
  assert.equal(getCalendarAccessToken(), 'ya29.native_pkce_access_token_999');

  await signOutGoogleCalendar();
});

test('signInWithGoogleCalendarNative honors browserFinished grace window and cancels cleanly without hanging', async () => {
  // Case A: browserFinished fires BEFORE appUrlOpen within grace window -> resolves cleanly
  let urlCbA: ((event: { url: string }) => void) | null = null;
  let finishCbA: (() => void) | null = null;
  const handoffA = 'grace_window_handoff_0123456789';

  const resA = await signInWithGoogleCalendarNative({
    browserFinishGraceMs: 80,
    apiFetchFn: (async (path) => {
      if (path === '/api/auth/google/start') {
        return new Response(JSON.stringify({ authUrl: 'https://accounts.google.com/auth', state: 's1' }), {
          status: 200,
        });
      }
      return new Response(
        JSON.stringify({ accessToken: 'ya29.grace_ok_token_12345678', user: { email: 'a@b.com' } }),
        { status: 200 },
      );
    }) as typeof import('../services/apiClient').apiFetch,
    addAppUrlListener: async (cb) => {
      urlCbA = cb;
      return { remove: async () => {} };
    },
    addBrowserFinishedListener: async (cb) => {
      finishCbA = cb;
      return { remove: async () => {} };
    },
    browserOpen: async () => {
      finishCbA?.();
      setTimeout(() => {
        urlCbA?.({ url: `${GOOGLE_NATIVE_CALLBACK_URI}?handoff=${handoffA}` });
      }, 15);
    },
    browserClose: async () => {},
  });
  assert.equal(resA.accessToken, 'ya29.grace_ok_token_12345678');

  // Case B: browserFinished fires with NO appUrlOpen -> rejects with OAUTH_CANCELLED
  let finishCbB: (() => void) | null = null;
  let removedB = false;
  await assert.rejects(
    () =>
      signInWithGoogleCalendarNative({
        browserFinishGraceMs: 25,
        apiFetchFn: (async () =>
          new Response(JSON.stringify({ authUrl: 'https://accounts.google.com/auth', state: 's2' }), {
            status: 200,
          })) as typeof import('../services/apiClient').apiFetch,
        addAppUrlListener: async () => ({
          remove: async () => {
            removedB = true;
          },
        }),
        addBrowserFinishedListener: async (cb) => {
          finishCbB = cb;
          return { remove: async () => {} };
        },
        browserOpen: async () => {
          finishCbB?.();
        },
        browserClose: async () => {},
      }),
    (err: unknown) => (err as { code?: string })?.code === 'OAUTH_CANCELLED',
  );
  assert.equal(removedB, true);
  await signOutGoogleCalendar();
});

test('signInWithGoogleCalendarNative maps 503 GOOGLE_OAUTH_NOT_CONFIGURED and falls back cleanly when idToken is absent or Firebase sign-in fails', async () => {
  await assert.rejects(
    () =>
      signInWithGoogleCalendarNative({
        apiFetchFn: (async () =>
          new Response(
            JSON.stringify({ error: 'Not configured', code: 'GOOGLE_OAUTH_NOT_CONFIGURED' }),
            { status: 503 },
          )) as typeof import('../services/apiClient').apiFetch,
      }),
    (err: unknown) => (err as { code?: string })?.code === 'GOOGLE_OAUTH_NOT_CONFIGURED',
  );

  let urlCb: ((event: { url: string }) => void) | null = null;
  const res = await signInWithGoogleCalendarNative({
    apiFetchFn: (async (path) => {
      if (path === '/api/auth/google/start') {
        return new Response(JSON.stringify({ authUrl: 'https://accounts.google.com/auth', state: 's3' }), {
          status: 200,
        });
      }
      return new Response(
        JSON.stringify({
          accessToken: 'ya29.fallback_without_fb_123456',
          idToken: createFakeIdToken({ email: 'fb-fail@example.com', name: 'Fallback User' }),
          user: { email: 'fb-fail@example.com', name: 'Fallback User' },
        }),
        { status: 200 },
      );
    }) as typeof import('../services/apiClient').apiFetch,
    addAppUrlListener: async (cb) => {
      urlCb = cb;
      return { remove: async () => {} };
    },
    addBrowserFinishedListener: async () => ({ remove: async () => {} }),
    browserOpen: async () => {
      urlCb?.({ url: `${GOOGLE_NATIVE_CALLBACK_URI}?handoff=handoff_fallback_1234567890` });
    },
    browserClose: async () => {},
    signInWithCredentialFn: async () => {
      throw new Error('Firebase auth offline');
    },
  });

  assert.equal(res.accessToken, 'ya29.fallback_without_fb_123456');
  assert.equal(res.user.uid, 'google-calendar-oauth');
  assert.equal(res.user.email, 'fb-fail@example.com');
  await signOutGoogleCalendar();
});

test('Backend /api/auth/google/start returns 503 when unconfigured (or placeholder) and generates valid PKCE S256 URL when configured', async () => {
  await withOAuthServer(
    {
      env: {
        NODE_ENV: 'production',
        META_API_KEY: 'oauth-test-key',
        GOOGLE_OAUTH_CLIENT_SECRET: 'MY_GOOGLE_OAUTH_CLIENT_SECRET',
      },
    },
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/auth/google/start`, { method: 'POST', headers: { Authorization: 'Bearer oauth-test-key' } });
      assert.equal(res.status, 503);
      const body = (await res.json()) as { code?: string; error?: string };
      assert.equal(body.code, 'GOOGLE_OAUTH_NOT_CONFIGURED');
    },
  );

  await withOAuthServer(
    {
      env: {
        NODE_ENV: 'production',
        META_API_KEY: 'oauth-test-key',
        APP_URL: 'https://api.metafoco.app',
        GOOGLE_OAUTH_CLIENT_ID: 'test-client-id.apps.googleusercontent.com',
        GOOGLE_OAUTH_CLIENT_SECRET: 'real-test-secret',
      },
    },
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/auth/google/start`, { method: 'POST', headers: { Authorization: 'Bearer oauth-test-key' } });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { authUrl: string; state: string };
      const authUrl = new URL(body.authUrl);
      assert.equal(authUrl.origin, 'https://accounts.google.com');
      assert.equal(authUrl.searchParams.get('client_id'), 'test-client-id.apps.googleusercontent.com');
      assert.equal(
        authUrl.searchParams.get('redirect_uri'),
        'https://api.metafoco.app/api/auth/google/callback',
      );
      assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
      assert.equal(authUrl.searchParams.get('access_type'), 'offline');
      assert.equal(authUrl.searchParams.get('prompt'), 'select_account consent');
      assert.equal(authUrl.searchParams.get('state'), body.state);
      const scopes = (authUrl.searchParams.get('scope') || '').split(' ');
      for (const reqScope of GOOGLE_OAUTH_SCOPES) {
        assert.ok(scopes.includes(reqScope), `Missing scope: ${reqScope}`);
      }
    },
  );
});

test('Backend PKCE /start -> /callback -> /exchange verifies S256 verifier, single-use replay protection, CSP nonce, and zero raw tokens in HTML', async () => {
  const rawAccessToken = 'ya29.super_secret_access_token_never_in_html';
  const rawIdToken = createFakeIdToken({
    email: 'gustavo@metafoco.app',
    name: 'Gustavo',
    picture: 'https://example.com/pic.png',
  });
  let capturedVerifier = '';

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === 'https://oauth2.googleapis.com/token') {
      const form = new URLSearchParams(String(init?.body || ''));
      capturedVerifier = form.get('code_verifier') || '';
      assert.equal(form.get('grant_type'), 'authorization_code');
      assert.equal(form.get('code'), 'google-auth-code-123');
      return new Response(
        JSON.stringify({
          access_token: rawAccessToken,
          id_token: rawIdToken,
          expires_in: 3599,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }) as typeof fetch;

  await withOAuthServer(
    {
      env: {
        NODE_ENV: 'production',
        META_API_KEY: 'api-secret-xyz',
        APP_URL: 'https://api.metafoco.app',
        GOOGLE_OAUTH_CLIENT_ID: 'client-123',
        GOOGLE_OAUTH_CLIENT_SECRET: 'secret-123',
      },
      fetchImpl: mockFetch,
    },
    async (baseUrl) => {
      const authHeaders = { Authorization: 'Bearer api-secret-xyz', 'Content-Type': 'application/json' };

      // 1. Start
      const startRes = await fetch(`${baseUrl}/api/auth/google/start`, {
        method: 'POST',
        headers: authHeaders,
      });
      assert.equal(startRes.status, 200);
      const { authUrl, state } = (await startRes.json()) as { authUrl: string; state: string };
      const expectedChallenge = new URL(authUrl).searchParams.get('code_challenge');

      // 2. Callback (NO API key — public callback authenticated by single-use state!)
      const cbRes = await fetch(
        `${baseUrl}/api/auth/google/callback?code=google-auth-code-123&state=${encodeURIComponent(state)}`,
      );
      assert.equal(cbRes.status, 200);
      assert.match(cbRes.headers.get('content-type') || '', /text\/html/i);
      assert.match(cbRes.headers.get('cache-control') || '', /no-store/i);
      assert.equal(cbRes.headers.get('referrer-policy'), 'no-referrer');
      assert.equal(cbRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(cbRes.headers.get('x-frame-options'), 'DENY');
      const csp = cbRes.headers.get('content-security-policy') || '';
      const nonceMatch = csp.match(/script-src 'nonce-([^']+)'/);
      assert.ok(nonceMatch?.[1], 'Expected CSP script nonce');

      // Verify S256 PKCE code_verifier matches code_challenge from /start
      const computedChallenge = crypto
        .createHash('sha256')
        .update(capturedVerifier)
        .digest('base64url');
      assert.equal(computedChallenge, expectedChallenge);

      const html = await cbRes.text();
      assert.ok(html.includes(`nonce="${nonceMatch[1]}"`));
      assert.ok(html.includes('Voltar para o META'));
      assert.equal(html.includes(rawAccessToken), false, 'Raw access token must NEVER appear in HTML');
      assert.equal(html.includes(rawIdToken), false, 'Raw id_token must NEVER appear in HTML');

      const handoffMatch = html.match(/app\.metafoco\.android:\/\/auth\/callback\?handoff=([A-Za-z0-9_-]+)/);
      assert.ok(handoffMatch?.[1], 'Expected handoff deep link in callback HTML');
      const handoff = handoffMatch[1];

      // 3. Replaying same state on /callback fails with 400
      const replayStateRes = await fetch(
        `${baseUrl}/api/auth/google/callback?code=google-auth-code-123&state=${encodeURIComponent(state)}`,
      );
      assert.equal(replayStateRes.status, 400);

      // 4. First /exchange succeeds
      const exRes = await fetch(`${baseUrl}/api/auth/google/exchange`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ handoff }),
      });
      assert.equal(exRes.status, 200);
      const exJson = (await exRes.json()) as {
        accessToken: string;
        idToken: string;
        expiresIn: number;
        user: { email: string; name: string };
      };
      assert.equal(exJson.accessToken, rawAccessToken);
      assert.equal(exJson.idToken, rawIdToken);
      assert.equal(exJson.expiresIn, 3599);
      assert.equal(exJson.user.email, 'gustavo@metafoco.app');

      // 5. Immediate replay of handoff returns uniform 401
      const replayHandoffRes = await fetch(`${baseUrl}/api/auth/google/exchange`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ handoff }),
      });
      assert.equal(replayHandoffRes.status, 401);
    },
  );
});

test('Backend /api/auth/google/callback escapes XSS payloads and handles unknown state safely', async () => {
  await withOAuthServer(
    {
      env: {
        NODE_ENV: 'production',
        META_API_KEY: 'oauth-test-key',
        APP_URL: 'https://api.metafoco.app',
        GOOGLE_OAUTH_CLIENT_ID: 'client-123',
        GOOGLE_OAUTH_CLIENT_SECRET: 'secret-123',
      },
    },
    async (baseUrl) => {
      // Unknown state -> 400 HTML
      const badState = await fetch(`${baseUrl}/api/auth/google/callback?state=unknown-state`);
      assert.equal(badState.status, 400);

      // Valid state + malicious XSS error param -> escaped HTML & sanitized deep-link error
      const startRes = await fetch(`${baseUrl}/api/auth/google/start`, { method: 'POST', headers: { Authorization: 'Bearer oauth-test-key' } });
      const { state } = (await startRes.json()) as { state: string };

      const xssRes = await fetch(
        `${baseUrl}/api/auth/google/callback?error=${encodeURIComponent('<script>alert(1)</script>')}&state=${encodeURIComponent(state)}`,
      );
      assert.equal(xssRes.status, 400);
      const html = await xssRes.text();
      assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
      assert.equal(html.includes('<script>alert(1)'), false);
      assert.ok(html.includes(`${GOOGLE_NATIVE_CALLBACK_URI}?error=oauth_error`));
    },
  );
});

test('Backend PKCE bridge enforces 10-minute state TTL and 60-second handoff TTL via nowFn', async () => {
  let fakeNow = 1_700_000_000_000;
  const mockFetch = (async () =>
    new Response(
      JSON.stringify({
        access_token: 'ya29.ttl_test_token',
        expires_in: 3600,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch;

  await withOAuthServer(
    {
      env: {
        NODE_ENV: 'production',
        META_API_KEY: 'oauth-test-key',
        APP_URL: 'https://api.metafoco.app',
        GOOGLE_OAUTH_CLIENT_ID: 'client-123',
        GOOGLE_OAUTH_CLIENT_SECRET: 'secret-123',
      },
      fetchImpl: mockFetch,
      nowFn: () => fakeNow,
    },
    async (baseUrl) => {
      // Test 10-minute state expiry
      const s1 = (await (await fetch(`${baseUrl}/api/auth/google/start`, { method: 'POST', headers: { Authorization: 'Bearer oauth-test-key' } })).json()) as {
        state: string;
      };
      fakeNow += 11 * 60 * 1000;
      const expiredStateRes = await fetch(
        `${baseUrl}/api/auth/google/callback?code=abc&state=${encodeURIComponent(s1.state)}`,
      );
      assert.equal(expiredStateRes.status, 400);

      // Test 60-second handoff expiry
      const s2 = (await (await fetch(`${baseUrl}/api/auth/google/start`, { method: 'POST', headers: { Authorization: 'Bearer oauth-test-key' } })).json()) as {
        state: string;
      };
      const cbRes = await fetch(
        `${baseUrl}/api/auth/google/callback?code=abc&state=${encodeURIComponent(s2.state)}`,
      );
      assert.equal(cbRes.status, 200);
      const html = await cbRes.text();
      const handoff = html.match(/handoff=([A-Za-z0-9_-]+)/)?.[1];
      assert.ok(handoff);

      fakeNow += 61 * 1000;
      const expiredHandoffRes = await fetch(`${baseUrl}/api/auth/google/exchange`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer oauth-test-key' },
        body: JSON.stringify({ handoff }),
      });
      assert.equal(expiredHandoffRes.status, 401);
    },
  );
});
