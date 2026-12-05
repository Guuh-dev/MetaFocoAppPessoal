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
  await withEphemeralServer(
    {
      env: {
        NODE_ENV: 'production',
        META_API_KEY: 'super-secret-meta-key',
        APP_URL: 'https://app.metafoco.test',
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

      // 3. GET /api/health is always PUBLIC even when META_API_KEY is configured
      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      const healthJson = (await healthRes.json()) as Record<string, unknown>;
      assert.equal(healthJson.ok, true);
      assert.equal(healthJson.authRequired, true);
      assert.equal(healthJson.googleOAuthConfigured, false);
      assert.equal(healthJson.version, '1.0.0');

      // 4. Protected routes return 401 + WWW-Authenticate without auth (and ignore query param apiKey)
      const unauthRes = await fetch(`${baseUrl}/api/whatsapp/status?apiKey=super-secret-meta-key`);
      assert.equal(unauthRes.status, 401);
      assert.equal(unauthRes.headers.get('www-authenticate'), 'Bearer realm="META API"');

      // 5. Protected routes accept Authorization: Bearer, X-META-API-Key, and X-API-Key
      const authHeaderVariants: Record<string, string>[] = [
        { Authorization: 'Bearer super-secret-meta-key' },
        { 'X-META-API-Key': 'super-secret-meta-key' },
        { 'X-API-Key': 'super-secret-meta-key' },
      ];
      for (const headers of authHeaderVariants) {
        const authed = await fetch(`${baseUrl}/api/whatsapp/status`, { headers });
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

test('Open mode (META_API_KEY unset) keeps /api/* open and reports authRequired: false', async () => {
  await withEphemeralServer({ env: { NODE_ENV: 'production' } }, async (baseUrl) => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    const healthJson = (await healthRes.json()) as Record<string, unknown>;
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.authRequired, false);

    const statusRes = await fetch(`${baseUrl}/api/whatsapp/status`);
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
      env: { NODE_ENV: 'production', APP_URL: 'https://public.metafoco.app' },
      fetchImpl: publicFetch,
    },
    async (baseUrl) => {
      const okPreview = await fetch(`${baseUrl}/api/ota/manifest?channel=preview`);
      assert.equal(okPreview.status, 200);
      const previewJson = (await okPreview.json()) as Record<string, unknown>;
      assert.equal(
        previewJson.downloadUrl,
        'https://public.metafoco.app/api/ota/bundle?channel=preview&asset=meta-ota-production-v1.0.0-abc1234.zip',
      );

      const errProd = await fetch(`${baseUrl}/api/ota/manifest?channel=production`);
      assert.equal(errProd.status, 502);
    },
  );
});
