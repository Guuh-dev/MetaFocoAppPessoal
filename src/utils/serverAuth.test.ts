import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import {
  DEFAULT_CORS_ORIGINS,
  createMetaApp,
  extractApiKeyFromRequest,
  isOriginAllowed,
  isValidOtaAssetName,
  isValidOtaChannel,
  parseAllowedOrigins,
  resolveGoogleOAuthRedirectUri,
  resolveOtaBaseUrl,
  rewriteOtaManifestDownloadUrl,
  signOtaBundleParams,
  timingSafeKeyEquals,
  verifyOtaBundleSignature,
} from '../../server.ts';
import { clearWhatsAppAuthDir, getWhatsAppAuthDir } from '../../serverIntegrations.ts';

async function withEphemeralServer(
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
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

test('timingSafeKeyEquals handles equal, unequal same-length, different-length, and empty strings', () => {
  assert.equal(timingSafeKeyEquals('secret-123', 'secret-123'), true);
  assert.equal(timingSafeKeyEquals('secret-123', 'secret-124'), false);
  assert.equal(timingSafeKeyEquals('short', 'much-longer-secret-key'), false);
  assert.equal(timingSafeKeyEquals('', 'non-empty'), false);
  assert.equal(timingSafeKeyEquals('non-empty', ''), false);
  assert.equal(timingSafeKeyEquals('', ''), false);
});

test('extractApiKeyFromRequest reads Bearer, X-META-API-Key, X-API-Key and ignores query strings', () => {
  assert.equal(
    extractApiKeyFromRequest({ headers: { authorization: 'Bearer my-token-1' } }),
    'my-token-1',
  );
  assert.equal(
    extractApiKeyFromRequest({ headers: { authorization: 'bearer   spaced-token  ' } }),
    'spaced-token',
  );
  assert.equal(
    extractApiKeyFromRequest({ headers: { 'x-meta-api-key': 'meta-header-key' } }),
    'meta-header-key',
  );
  assert.equal(
    extractApiKeyFromRequest({ headers: { 'x-api-key': 'legacy-header-key' } }),
    'legacy-header-key',
  );
  assert.equal(extractApiKeyFromRequest({ headers: {} }), '');
});

test('parseAllowedOrigins and isOriginAllowed support Capacitor, APP_URL, CORS_ALLOWED_ORIGINS, and safe same-origin', () => {
  const allowed = parseAllowedOrigins({
    APP_URL: 'https://meta.meudominio.com/app',
    CORS_ALLOWED_ORIGINS: 'https://admin.meudominio.com, capacitor://localhost, invalid-url',
  });
  for (const def of DEFAULT_CORS_ORIGINS) {
    assert.equal(allowed.has(def), true);
  }
  assert.equal(allowed.has('https://meta.meudominio.com'), true);
  assert.equal(allowed.has('https://admin.meudominio.com'), true);

  assert.equal(isOriginAllowed('https://localhost', undefined, allowed), true);
  assert.equal(isOriginAllowed('capacitor://localhost', undefined, allowed), true);
  assert.equal(isOriginAllowed('http://127.0.0.1:4567', '127.0.0.1:4567', allowed), true);
  assert.equal(isOriginAllowed('https://evil.example.com', '127.0.0.1:4567', allowed), false);
  assert.equal(isOriginAllowed(undefined, '127.0.0.1:4567', allowed), false);
});

test('Host header injection is blocked in resolveOtaBaseUrl and resolveGoogleOAuthRedirectUri', () => {
  const maliciousReq = {
    protocol: 'https',
    headers: {
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'evil.com/injected@good.com',
      host: 'evil.com/bad',
    },
  };
  assert.equal(resolveOtaBaseUrl(maliciousReq, { PORT: '4210' }), 'https://localhost:4210');
  assert.equal(
    resolveGoogleOAuthRedirectUri(maliciousReq, undefined, { PORT: '4210' }),
    'https://localhost:4210/api/auth/google/callback',
  );

  const safeReq = {
    protocol: 'http',
    headers: {
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'api.metafoco.app:8443',
    },
  };
  assert.equal(resolveOtaBaseUrl(safeReq, {}), 'https://api.metafoco.app:8443');
  assert.equal(
    resolveGoogleOAuthRedirectUri(safeReq, 'https://prod.metafoco.app/', {}),
    'https://prod.metafoco.app/api/auth/google/callback',
  );
});

test('getWhatsAppAuthDir and clearWhatsAppAuthDir respect WA_AUTH_DIR and preserve mount directory itself', () => {
  const prevDir = process.env.WA_AUTH_DIR;
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'meta-wa-mount-'));
  try {
    process.env.WA_AUTH_DIR = tmpRoot;
    assert.equal(getWhatsAppAuthDir(), path.resolve(tmpRoot));

    fs.writeFileSync(path.join(tmpRoot, 'creds.json'), '{"me":"test"}');
    fs.writeFileSync(path.join(tmpRoot, '.hidden-session'), 'ok');
    const nested = path.join(tmpRoot, 'keys');
    fs.mkdirSync(nested);
    fs.writeFileSync(path.join(nested, 'pre-key-1.json'), '{}');

    clearWhatsAppAuthDir();

    // Parent mount directory MUST still exist, while all children are removed
    assert.equal(fs.existsSync(tmpRoot), true);
    assert.deepEqual(fs.readdirSync(tmpRoot), []);

    // Non-existent dir should not throw
    assert.doesNotThrow(() => clearWhatsAppAuthDir(path.join(tmpRoot, 'does-not-exist')));
  } finally {
    if (prevDir === undefined) delete process.env.WA_AUTH_DIR;
    else process.env.WA_AUTH_DIR = prevDir;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('CORS middleware runs before auth middleware, auth enforces timing-safe key, and /api/* returns JSON 404', async () => {
  // Production auth semantics require honest storage/vault configuration for health to be ready.
  // CI supplies a disposable local PostgreSQL; without one, health must honestly report 503.
  const testPgUrl = (process.env.MCP_TEST_DATABASE_URL || '').trim();
  const readyStorageEnv: NodeJS.ProcessEnv = testPgUrl
    ? { DATABASE_URL: testPgUrl, INTEGRATION_TOKEN_KEY: 'server-auth-test-vault-key-0123456789abcdef' }
    : {};
  await withEphemeralServer(
    {
      env: {
        NODE_ENV: 'production',
        META_API_KEY: 'super-secret-meta-key',
        APP_URL: 'https://app.metafoco.test',
        ...readyStorageEnv,
      },
    },
    async (baseUrl) => {
      // 1. OPTIONS preflight succeeds with 204 BEFORE auth middleware
      const optAllowed = await fetch(`${baseUrl}/api/ai/chat`, {
        method: 'OPTIONS',
        headers: { Origin: 'https://localhost' },
      });
      assert.equal(optAllowed.status, 204);
      assert.equal(optAllowed.headers.get('access-control-allow-origin'), 'https://localhost');
      assert.match(optAllowed.headers.get('access-control-allow-headers') || '', /X-META-API-Key/i);

      // 2. Disallowed origin gets 204 without Access-Control-Allow-Origin
      const optBlocked = await fetch(`${baseUrl}/api/ai/chat`, {
        method: 'OPTIONS',
        headers: { Origin: 'https://attacker.invalid' },
      });
      assert.equal(optBlocked.status, 204);
      assert.equal(optBlocked.headers.get('access-control-allow-origin'), null);

      // 3. GET /api/health is always PUBLIC even when META_API_KEY is configured.
      // It is 200 only with honest storage/vault; otherwise it must report 503, never a false positive.
      const healthRes = await fetch(`${baseUrl}/api/health`);
      const healthJson = (await healthRes.json()) as Record<string, unknown>;
      if (testPgUrl) {
        assert.equal(healthRes.status, 200);
        assert.equal(healthJson.ok, true);
      } else {
        assert.equal(healthRes.status, 503);
        assert.equal(healthJson.ok, false);
        assert.equal(healthJson.status, 'unhealthy');
        assert.ok(Array.isArray(healthJson.unhealthyReasons) && healthJson.unhealthyReasons.length > 0);
      }
      assert.equal(healthJson.authRequired, true);
      assert.equal(healthJson.googleOAuthConfigured, false);
      assert.equal(healthJson.version, '2.0.0');

      // 4. Protected routes return 401 + WWW-Authenticate without auth (and ignore query param apiKey)
      const unauthRes = await fetch(`${baseUrl}/api/orion/budget?apiKey=super-secret-meta-key`);
      assert.equal(unauthRes.status, 401);
      assert.equal(unauthRes.headers.get('www-authenticate'), 'Bearer realm="META API"');

      // 5. Protected routes accept Authorization: Bearer, X-META-API-Key, and X-API-Key
      const authHeaderVariants: Record<string, string>[] = [
        { Authorization: 'Bearer super-secret-meta-key' },
        { 'X-META-API-Key': 'super-secret-meta-key' },
        { 'X-API-Key': 'super-secret-meta-key' },
      ];
      for (const headers of authHeaderVariants) {
        const authed = await fetch(`${baseUrl}/api/orion/budget`, { headers });
        assert.equal(authed.status, 200);
      }

      // 6. GET /api/auth/google/callback is exempt from META_API_KEY (returns 400 HTML for missing state, NOT 401)
      const callbackRes = await fetch(`${baseUrl}/api/auth/google/callback`);
      assert.equal(callbackRes.status, 400);
      assert.match(callbackRes.headers.get('content-type') || '', /text\/html/i);

      // 7. Unknown /api/* returns JSON 404 (NOT HTML)
      const notFoundRes = await fetch(`${baseUrl}/api/nonexistent-endpoint`, {
        headers: { Authorization: 'Bearer super-secret-meta-key' },
      });
      assert.equal(notFoundRes.status, 404);
      assert.match(notFoundRes.headers.get('content-type') || '', /application\/json/i);
      const notFoundJson = (await notFoundRes.json()) as { error?: string };
      assert.ok(notFoundJson.error);
    },
  );
});

test('Development open mode (META_API_KEY unset) keeps /api/* open and reports authRequired: false', async () => {
  await withEphemeralServer({ env: { NODE_ENV: 'development' } }, async (baseUrl) => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    const healthJson = (await healthRes.json()) as Record<string, unknown>;
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.authRequired, false);

    const statusRes = await fetch(`${baseUrl}/api/orion/budget`);
    assert.equal(statusRes.status, 200);
  });
});

test('OTA validators and manifest downloadUrl rewriting enforce strict channel and filename rules', () => {
  assert.equal(isValidOtaChannel('production'), true);
  assert.equal(isValidOtaChannel('preview'), true);
  assert.equal(isValidOtaChannel('staging'), false);
  assert.equal(isValidOtaChannel('../production'), false);

  assert.equal(isValidOtaAssetName('meta-ota-production-v1.0.0-abc1234.zip'), true);
  assert.equal(isValidOtaAssetName('meta-ota-preview-1.0.0.zip'), true);
  assert.equal(isValidOtaAssetName('../meta-ota-evil.zip'), false);
  assert.equal(isValidOtaAssetName('meta-ota-..evil.zip'), false);
  assert.equal(isValidOtaAssetName('meta-ota-bad.tar.gz'), false);
  assert.equal(isValidOtaAssetName('other-file.zip'), false);
  assert.equal(isValidOtaAssetName('meta-ota-UPPER.zip'), false);

  const rewritten = rewriteOtaManifestDownloadUrl(
    {
      schemaVersion: 1,
      channel: 'production',
      assetName: 'meta-ota-production-v1.0.0-abc1234.zip',
      downloadUrl: 'https://github.com/Guuh-dev/MetaFocoAppPessoal/releases/download/ota-production/meta-ota-production-v1.0.0-abc1234.zip',
      history: [
        {
          bundleId: 'prev-1',
          assetName: 'meta-ota-production-v1.0.0-prev.zip',
          downloadUrl: 'https://github.com/old',
        },
      ],
    },
    'production',
    'https://api.metafoco.app/',
  );
  assert.equal(
    rewritten.downloadUrl,
    'https://api.metafoco.app/api/ota/bundle?channel=production&asset=meta-ota-production-v1.0.0-abc1234.zip',
  );
  const history = rewritten.history as Array<{ downloadUrl?: string }>;
  assert.equal(
    history[0].downloadUrl,
    'https://api.metafoco.app/api/ota/bundle?channel=production&asset=meta-ota-production-v1.0.0-prev.zip',
  );
});

test('GET /api/ota/manifest and GET /api/ota/bundle proxy both private token API and public releases cleanly', async () => {
  const sampleZipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x01, 0x02, 0x03, 0x04]);
  const sampleManifest = {
    schemaVersion: 1,
    channel: 'production',
    appVersion: '1.0.0',
    minNativeVersion: '1.0.0',
    bundleId: 'v1.0.0-abc1234',
    assetName: 'meta-ota-production-v1.0.0-abc1234.zip',
    downloadUrl: 'https://github.com/private/raw.zip',
    sha256: 'a'.repeat(64),
  };

  // Private repo via GITHUB_OTA_TOKEN
  const privateFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    assert.equal(headers.Authorization, 'Bearer gh-ota-test-token');

    if (url.includes('/releases/tags/ota-production')) {
      return new Response(
        JSON.stringify({
          assets: [
            { name: 'ota-manifest.json', url: 'https://api.github.com/assets/101' },
            {
              name: 'meta-ota-production-v1.0.0-abc1234.zip',
              url: 'https://api.github.com/assets/202',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url === 'https://api.github.com/assets/101') {
      return new Response(JSON.stringify(sampleManifest), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url === 'https://api.github.com/assets/202') {
      return new Response(sampleZipBytes, {
        status: 200,
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(sampleZipBytes.byteLength),
        },
      });
    }
    return new Response('not found', { status: 404 });
  }) as typeof fetch;

  await withEphemeralServer(
    {
      env: {
        NODE_ENV: 'production',
        META_API_KEY: 'ota-key',
        APP_URL: 'https://backend.metafoco.app',
        GITHUB_OTA_TOKEN: 'gh-ota-test-token',
      },
      fetchImpl: privateFetch,
    },
    async (baseUrl) => {
      const authHeaders = { 'X-META-API-Key': 'ota-key' };

      // Invalid channel -> 400
      const badChan = await fetch(`${baseUrl}/api/ota/manifest?channel=beta`, {
        headers: authHeaders,
      });
      assert.equal(badChan.status, 400);

      // Valid manifest -> 200 + HMAC-signed downloadUrl when META_API_KEY is configured
      const manifestRes = await fetch(`${baseUrl}/api/ota/manifest?channel=production`, {
        headers: authHeaders,
      });
      assert.equal(manifestRes.status, 200);
      const manifest = (await manifestRes.json()) as Record<string, unknown>;
      assert.equal(typeof manifest.downloadUrl, 'string');
      const signedParsedUrl = new URL(String(manifest.downloadUrl));
      assert.equal(
        `${signedParsedUrl.origin}${signedParsedUrl.pathname}`,
        'https://backend.metafoco.app/api/ota/bundle',
      );
      assert.equal(signedParsedUrl.searchParams.get('channel'), 'production');
      assert.equal(signedParsedUrl.searchParams.get('asset'), 'meta-ota-production-v1.0.0-abc1234.zip');
      const expParam = signedParsedUrl.searchParams.get('exp');
      const sigParam = signedParsedUrl.searchParams.get('sig');
      assert.ok(expParam && /^\d{10,16}$/.test(expParam));
      assert.ok(sigParam && /^[a-f0-9]{64}$/.test(sigParam));

      // Native Android downloads the signed bundle URL WITHOUT custom headers -> must succeed (200)
      const signedBundleNoHeaders = await fetch(
        `${baseUrl}/api/ota/bundle${signedParsedUrl.search}`,
      );
      assert.equal(signedBundleNoHeaders.status, 200);
      assert.equal(signedBundleNoHeaders.headers.get('content-type'), 'application/zip');
      assert.deepEqual(new Uint8Array(await signedBundleNoHeaders.arrayBuffer()), sampleZipBytes);

      // Tampered or expired signed URL without headers -> must reject with 401
      const tamperedSigRes = await fetch(
        `${baseUrl}/api/ota/bundle?channel=production&asset=meta-ota-production-v1.0.0-abc1234.zip&exp=${expParam}&sig=${'0'.repeat(64)}`,
      );
      assert.equal(tamperedSigRes.status, 401);

      const expiredTs = Date.now() - 10_000;
      const expiredSig = signOtaBundleParams({
        channel: 'production',
        asset: 'meta-ota-production-v1.0.0-abc1234.zip',
        expiresAtMs: expiredTs,
        secret: 'ota-key',
      });
      const expiredSigRes = await fetch(
        `${baseUrl}/api/ota/bundle?channel=production&asset=meta-ota-production-v1.0.0-abc1234.zip&exp=${expiredTs}&sig=${expiredSig}`,
      );
      assert.equal(expiredSigRes.status, 401);
      assert.equal(
        verifyOtaBundleSignature({
          channel: 'production',
          asset: 'meta-ota-production-v1.0.0-abc1234.zip',
          expRaw: String(expiredTs),
          sigRaw: expiredSig,
          secret: 'ota-key',
        }),
        false,
      );

      // Path traversal / bad asset -> 400
      const badAsset = await fetch(
        `${baseUrl}/api/ota/bundle?channel=production&asset=..%2Fsecret.zip`,
        { headers: authHeaders },
      );
      assert.equal(badAsset.status, 400);

      // Missing asset -> 404
      const missingAsset = await fetch(
        `${baseUrl}/api/ota/bundle?channel=production&asset=meta-ota-missing.zip`,
        { headers: authHeaders },
      );
      assert.equal(missingAsset.status, 404);

      // Valid bundle -> 200 application/zip streaming exact bytes
      const bundleRes = await fetch(
        `${baseUrl}/api/ota/bundle?channel=production&asset=meta-ota-production-v1.0.0-abc1234.zip`,
        { headers: authHeaders },
      );
      assert.equal(bundleRes.status, 200);
      assert.equal(bundleRes.headers.get('content-type'), 'application/zip');
      const receivedBytes = new Uint8Array(await bundleRes.arrayBuffer());
      assert.deepEqual(receivedBytes, sampleZipBytes);
    },
  );

  // Public release fallback (no GITHUB_OTA_TOKEN) & upstream 502 error handling
  const publicFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith('/ota-preview/ota-manifest.json')) {
      return new Response(JSON.stringify({ ...sampleManifest, channel: 'preview' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('upstream error', { status: 500 });
  }) as typeof fetch;

  await withEphemeralServer(
    {
      env: { NODE_ENV: 'production', APP_URL: 'https://public.metafoco.app', META_API_KEY: 'ota-public-test-key' },
      fetchImpl: publicFetch,
    },
    async (baseUrl) => {
      const okPreview = await fetch(`${baseUrl}/api/ota/manifest?channel=preview`, { headers: { Authorization: 'Bearer ota-public-test-key' } });
      assert.equal(okPreview.status, 200);
      const previewJson = (await okPreview.json()) as Record<string, unknown>;
      const previewUrl = new URL(String(previewJson.downloadUrl));
      assert.equal(
        previewUrl.origin + previewUrl.pathname,
        'https://public.metafoco.app/api/ota/bundle',
      );
      assert.equal(previewUrl.searchParams.get('channel'), 'preview');
      assert.equal(previewUrl.searchParams.get('asset'), 'meta-ota-production-v1.0.0-abc1234.zip');
      assert.ok(previewUrl.searchParams.get('sig'));

      const errProd = await fetch(`${baseUrl}/api/ota/manifest?channel=production`, { headers: { Authorization: 'Bearer ota-public-test-key' } });
      assert.equal(errProd.status, 502);
    },
  );
});

test('Google OAuth bridge issues sealed sessionHandle on exchange and refreshes/rotates tokens securely', async () => {
  let refreshCallCount = 0;
  let shouldRevokeRefresh = false;

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === 'https://oauth2.googleapis.com/token') {
      const bodyStr = String(init?.body ?? '');
      const params = new URLSearchParams(bodyStr);
      const grantType = params.get('grant_type');

      if (grantType === 'authorization_code') {
        return new Response(
          JSON.stringify({
            access_token: 'ya29.initial-access-token',
            refresh_token: '1//initial-refresh-token',
            expires_in: 3600,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (grantType === 'refresh_token') {
        refreshCallCount += 1;
        if (shouldRevokeRefresh) {
          return new Response(JSON.stringify({ error: 'invalid_grant' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        assert.equal(
          params.get('refresh_token'),
          refreshCallCount === 1 ? '1//initial-refresh-token' : '1//rotated-refresh-token',
        );
        return new Response(
          JSON.stringify({
            access_token: `ya29.refreshed-token-${refreshCallCount}`,
            refresh_token: refreshCallCount === 1 ? '1//rotated-refresh-token' : undefined,
            expires_in: 3599,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
    }

    if (url === 'https://www.googleapis.com/oauth2/v3/userinfo') {
      return new Response(
        JSON.stringify({
          email: 'gustavo@metafoco.app',
          name: 'Gustavo Dev',
          picture: 'https://example.com/avatar.png',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    return new Response('not found', { status: 404 });
  }) as typeof fetch;

  await withEphemeralServer(
    {
      env: {
        NODE_ENV: 'production',
        META_API_KEY: 'oauth-meta-key',
        APP_URL: 'https://api.metafoco.app',
        GOOGLE_OAUTH_CLIENT_ID: 'client-123.apps.googleusercontent.com',
        GOOGLE_OAUTH_CLIENT_SECRET: 'client-secret-xyz',
      },
      fetchImpl: mockFetch,
    },
    async (baseUrl) => {
      const authHeaders = {
        'Content-Type': 'application/json',
        'X-META-API-Key': 'oauth-meta-key',
      };

      // 1. /api/auth/google/refresh must reject unauthenticated calls when META_API_KEY is active
      const unauthRefresh = await fetch(`${baseUrl}/api/auth/google/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionHandle: 'meta-grt-v1.abc.def.ghi' }),
      });
      assert.equal(unauthRefresh.status, 401);

      // 2. Start OAuth flow
      const startRes = await fetch(`${baseUrl}/api/auth/google/start`, {
        method: 'POST',
        headers: authHeaders,
      });
      assert.equal(startRes.status, 200);
      const startJson = (await startRes.json()) as { authUrl: string; state: string };
      assert.match(startJson.authUrl, /accounts\.google\.com\/o\/oauth2\/v2\/auth/);

      // 3. Simulated callback -> returns deep link containing handoff
      const callbackRes = await fetch(
        `${baseUrl}/api/auth/google/callback?state=${encodeURIComponent(startJson.state)}&code=auth-code-123`,
      );
      assert.equal(callbackRes.status, 200);
      const callbackHtml = await callbackRes.text();
      const handoffMatch = callbackHtml.match(/handoff=([A-Za-z0-9_-]+)/);
      assert.ok(handoffMatch?.[1]);

      // 4. Exchange handoff -> returns accessToken, user, and AES-GCM sealed sessionHandle
      const exchangeRes = await fetch(`${baseUrl}/api/auth/google/exchange`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ handoff: handoffMatch[1] }),
      });
      assert.equal(exchangeRes.status, 200);
      const exchangeJson = (await exchangeRes.json()) as {
        accessToken: string;
        sessionHandle?: string;
        user?: { email?: string; name?: string };
      };
      assert.equal(exchangeJson.accessToken, 'ya29.initial-access-token');
      assert.equal(exchangeJson.user?.email, 'gustavo@metafoco.app');
      assert.ok(exchangeJson.sessionHandle?.startsWith('meta-grt-v1.'));
      // Raw refresh token must NEVER appear in exchange response JSON
      assert.equal(JSON.stringify(exchangeJson).includes('1//initial-refresh-token'), false);

      // 5. Tampered or malformed sessionHandle -> 401 INVALID_SESSION_HANDLE
      const tamperedHandle = `${exchangeJson.sessionHandle}tampered`;
      const tamperedRes = await fetch(`${baseUrl}/api/auth/google/refresh`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ sessionHandle: tamperedHandle }),
      });
      assert.equal(tamperedRes.status, 401);

      // 6. Valid refresh -> returns fresh accessToken and rotated sessionHandle
      const refreshRes1 = await fetch(`${baseUrl}/api/auth/google/refresh`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ sessionHandle: exchangeJson.sessionHandle }),
      });
      assert.equal(refreshRes1.status, 200);
      const refreshJson1 = (await refreshRes1.json()) as {
        accessToken: string;
        sessionHandle?: string;
        user?: { email?: string };
      };
      assert.equal(refreshJson1.accessToken, 'ya29.refreshed-token-1');
      assert.equal(refreshJson1.user?.email, 'gustavo@metafoco.app');
      assert.ok(refreshJson1.sessionHandle?.startsWith('meta-grt-v1.'));

      // 7. Second refresh using rotated handle works cleanly
      const refreshRes2 = await fetch(`${baseUrl}/api/auth/google/refresh`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ sessionHandle: refreshJson1.sessionHandle }),
      });
      assert.equal(refreshRes2.status, 200);
      const refreshJson2 = (await refreshRes2.json()) as { accessToken: string };
      assert.equal(refreshJson2.accessToken, 'ya29.refreshed-token-2');

      // 8. Upstream invalid_grant -> 401 REFRESH_REVOKED
      shouldRevokeRefresh = true;
      const revokedRes = await fetch(`${baseUrl}/api/auth/google/refresh`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ sessionHandle: refreshJson1.sessionHandle }),
      });
      assert.equal(revokedRes.status, 401);
      const revokedJson = (await revokedRes.json()) as { code?: string };
      assert.equal(revokedJson.code, 'REFRESH_REVOKED');
    },
  );
});

test('v1.9.0: API responses include X-Request-Id & X-Response-Time-Ms headers and Orion endpoints return clean 400 on invalid payloads', async () => {
  await withEphemeralServer({ env: { NODE_ENV: 'test' } }, async (baseUrl) => {
    const healthRes = await fetch(`${baseUrl}/api/health`, {
      headers: { 'X-Request-Id': 'req-v190-check' },
    });
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-request-id'), 'req-v190-check');
    assert.ok(/^\d+(?:\.\d+)?$/.test(healthRes.headers.get('x-response-time-ms') || ''));

    const emptyChatRes = await fetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [], todayDate: '2026-12-06' }),
    });
    assert.equal(emptyChatRes.status, 400);
    const emptyChatJson = (await emptyChatRes.json()) as { error?: string };
    assert.match(emptyChatJson.error || '', /messages/i);

    const badDatePlanRes = await fetch(`${baseUrl}/api/ai/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'organizar', todayDate: 'invalid-date' }),
    });
    assert.equal(badDatePlanRes.status, 400);

    const malformedJsonRes = await fetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not-valid-json',
    });
    assert.equal(malformedJsonRes.status, 400);
    const malformedJson = (await malformedJsonRes.json()) as { error?: string };
    assert.match(malformedJson.error || '', /JSON inválido/i);
  });
});

