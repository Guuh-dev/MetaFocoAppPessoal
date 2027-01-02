import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createMetaApp } from '../../server';

const API_KEY = 'r4_sec_19_ota_asset_url_key_1234567890';
const OTA_TOKEN = 'synthetic-ota-github-token-not-real';

test('R4-SEC-19: OTA proxy never sends the GitHub token to a non-GitHub asset URL', async () => {
  const calls: Array<{ url: string; authorization: string | null }> = [];
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url, authorization: headers.Authorization ?? null });
    if (url.includes('/releases/tags/')) {
      return new Response(
        JSON.stringify({
          assets: [
            {
              name: 'ota-manifest.json',
              url: 'https://evil.example/steal-github-token',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return new Response('unexpected', { status: 500 });
  }) as typeof fetch;

  const app = await createMetaApp({
    enableViteDev: false,
    restoreWhatsApp: false,
    mcpInMemory: true,
    fetchImpl: fakeFetch,
    env: {
      NODE_ENV: 'production',
      META_API_KEY: API_KEY,
      GITHUB_OTA_TOKEN: OTA_TOKEN,
    },
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
  try {
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/ota/manifest?channel=production`, {
      headers: { Authorization: `Bearer ${API_KEY}` },
    });
    assert.equal(res.status, 502);
    const body = (await res.json()) as { error?: string };
    assert.match(body.error ?? '', /URL de asset OTA/i);
    assert.equal(
      calls.some((call) => call.url.includes('evil.example')),
      false,
      'must not fetch attacker-controlled asset URL',
    );
    const releaseCall = calls.find((call) => call.url.includes('/releases/tags/'));
    assert.ok(releaseCall);
    assert.equal(releaseCall!.authorization, `Bearer ${OTA_TOKEN}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('R4-SEC-19: allowlisted GitHub asset URL still receives the Bearer token', async () => {
  const calls: Array<{ url: string; authorization: string | null }> = [];
  const assetUrl = 'https://api.github.com/repos/Guuh-dev/MetaFocoAppPessoal/releases/assets/42';
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url, authorization: headers.Authorization ?? null });
    if (url.includes('/releases/tags/')) {
      return new Response(
        JSON.stringify({
          assets: [{ name: 'ota-manifest.json', url: assetUrl }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    if (url === assetUrl) {
      return new Response(JSON.stringify({ assetName: 'meta-ota.zip', version: '1.0.0' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('unexpected', { status: 500 });
  }) as typeof fetch;

  const app = await createMetaApp({
    enableViteDev: false,
    restoreWhatsApp: false,
    mcpInMemory: true,
    fetchImpl: fakeFetch,
    env: {
      NODE_ENV: 'production',
      META_API_KEY: API_KEY,
      GITHUB_OTA_TOKEN: OTA_TOKEN,
    },
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
  try {
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/ota/manifest?channel=production`, {
      headers: { Authorization: `Bearer ${API_KEY}` },
    });
    assert.equal(res.status, 200);
    const assetCall = calls.find((call) => call.url === assetUrl);
    assert.ok(assetCall);
    assert.equal(assetCall!.authorization, `Bearer ${OTA_TOKEN}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
