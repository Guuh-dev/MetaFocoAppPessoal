import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

function signedEnvelope(payload: Record<string, unknown>) {
  return {
    ...payload,
    signing: {
      algorithm: 'ES256',
      keyId: 'meta-ota-p256-v1',
      payload: Buffer.from(JSON.stringify(payload)).toString('base64url'),
      signature: 'AA',
    },
  } as import('../services/otaService').OtaManifest;
}
import {
  applyOtaUpdate,
  buildDirectGitHubAssetUrl,
  buildDirectGitHubManifestUrl,
  compareOtaSemver,
  fetchOtaManifest,
  formatOtaErrorMessage,
  isOtaUpdateAvailable,
  isMinNativeVersionSatisfied,
  isValidOtaManifest,
  parseSemverTuple,
  validateOtaManifest,
} from '../services/otaService';

describe('otaHelpers & otaService unit tests', () => {
  it('parses and compares SemVer tuples numerically (not lexicographically)', () => {
    assert.deepEqual(parseSemverTuple('1.0.0'), [1, 0, 0]);
    assert.deepEqual(parseSemverTuple('v1.10.2-rc1'), [1, 10, 2]);
    assert.equal(parseSemverTuple('invalid'), null);

    assert.ok((compareOtaSemver('1.10.0', '1.2.0') ?? 0) > 0);
    assert.equal(compareOtaSemver('1.0.0', '1.0.0'), 0);
    assert.ok((compareOtaSemver('1.0.0', '1.0.1') ?? 0) < 0);

    assert.equal(isMinNativeVersionSatisfied('1.0.0', '1.0.0'), true);
    assert.equal(isMinNativeVersionSatisfied('1.0.0', '1.2.0'), true);
    assert.equal(isMinNativeVersionSatisfied('2.0.0', '1.0.0'), false);
  });

  it('uses the active bundle identity to detect same-version OTA refreshes', () => {
    const manifest = { appVersion: '2.0.0', bundleId: 'v2.0.0-revision-b' };
    assert.equal(isOtaUpdateAvailable(manifest, 'v2.0.0-revision-a', '2.0.0'), true);
    assert.equal(isOtaUpdateAvailable(manifest, 'v2.0.0-revision-b', '2.0.0'), false);
    assert.equal(isOtaUpdateAvailable(manifest, null, '2.0.0'), true);

    assert.equal(
      isOtaUpdateAvailable({ appVersion: '2.0.0' }, null, '2.0.0'),
      false,
      'legacy semver-only state retains the prior same-version behavior',
    );
    assert.equal(isOtaUpdateAvailable({ appVersion: '2.0.1' }, null, '2.0.0'), true);
  });

  it('validates schemaVersion 1 OTA manifests and rejects invalid fields or high minNativeVersion', () => {
    const valid = {
      schemaVersion: 1,
      channel: 'production',
      appVersion: '1.0.0',
      minNativeVersion: '1.0.0',
      bundleId: 'v1.0.0-20261204-abc1234',
      commitSha: 'abc1234',
      message: 'Release OTA',
      assetName: 'meta-ota-production-v1.0.0-abc1234.zip',
      downloadUrl:
        'https://github.com/Guuh-dev/MetaFocoAppPessoal/releases/download/ota-production/meta-ota-production-v1.0.0-abc1234.zip',
      sha256: 'a'.repeat(64),
      sizeBytes: 2048,
      publishedAt: '2026-12-04T12:00:00Z',
      previousBundleId: null,
      history: [],
      sequence: 1,
      issuedAt: Date.now(),
      expiresAt: Date.now() + 60_000,
      rollbackOf: null,
    };

    const envelope = signedEnvelope(valid);
    const parsed = validateOtaManifest(envelope, '1.0.0');
    assert.ok(parsed);
    assert.equal(parsed.bundleId, valid.bundleId);
    assert.equal(isValidOtaManifest(envelope, '1.0.0'), true);
    assert.equal(validateOtaManifest(valid, '1.0.0'), null, 'unsigned manifests fail closed');

    // Rejects when minNativeVersion > currentNativeVersion
    assert.equal(validateOtaManifest(signedEnvelope({ ...valid, minNativeVersion: '1.1.0' }), '1.0.0'), null);
    // Rejects HTTP downloadUrl
    assert.equal(
      validateOtaManifest(signedEnvelope({ ...valid, downloadUrl: 'http://example.com/ota.zip' }), '1.0.0'),
      null,
    );
    // Rejects path traversal in bundleId
    assert.equal(validateOtaManifest(signedEnvelope({ ...valid, bundleId: '../evil' }), '1.0.0'), null);
    // Rejects invalid sha256
    assert.equal(validateOtaManifest(signedEnvelope({ ...valid, sha256: '12345' }), '1.0.0'), null);
  });

  it('builds direct GitHub release manifest and asset fallback URLs per channel', () => {
    assert.equal(
      buildDirectGitHubManifestUrl('production'),
      'https://github.com/Guuh-dev/MetaFocoAppPessoal/releases/download/ota-production/ota-manifest.json',
    );
    assert.equal(
      buildDirectGitHubManifestUrl('preview'),
      'https://github.com/Guuh-dev/MetaFocoAppPessoal/releases/download/ota-preview/ota-manifest.json',
    );
    assert.equal(
      buildDirectGitHubAssetUrl('production', 'meta-ota-production-v1.0.0-abc1234.zip'),
      'https://github.com/Guuh-dev/MetaFocoAppPessoal/releases/download/ota-production/meta-ota-production-v1.0.0-abc1234.zip',
    );
  });

  it('deduplicates repeated OTA error prefixes via formatOtaErrorMessage', () => {
    assert.equal(
      formatOtaErrorMessage(
        'Falha ao aplicar OTA',
        new Error('Falha ao aplicar OTA: Servidor OTA respondeu HTTP 401.'),
        'Erro genérico',
      ),
      'Falha ao aplicar OTA: Servidor OTA respondeu HTTP 401.',
    );
    assert.equal(
      formatOtaErrorMessage(
        'Falha ao aplicar OTA',
        new Error('Falha ao aplicar OTA: Falha ao aplicar OTA: Timeout'),
        'Erro genérico',
      ),
      'Falha ao aplicar OTA: Timeout',
    );
  });

  it('fetchOtaManifest uses native MetaOta.fetchManifest cleanly without Render URL or HTML proxy error', async () => {
    const g = globalThis as Record<string, unknown>;
    const prevCapacitor = g.Capacitor;
    const prevLocalStorage = g.localStorage;
    const prevFetch = globalThis.fetch;

    const validManifest = signedEnvelope({
      schemaVersion: 1,
      channel: 'production',
      appVersion: '1.0.0',
      minNativeVersion: '1.0.0',
      bundleId: 'v1.0.0-20261204-abc1234',
      assetName: 'meta-ota-production-v1.0.0-abc1234.zip',
      downloadUrl:
        'https://github.com/Guuh-dev/MetaFocoAppPessoal/releases/download/ota-production/meta-ota-production-v1.0.0-abc1234.zip',
      sha256: 'b'.repeat(64),
      sequence: 1, issuedAt: Date.now(), expiresAt: Date.now() + 60_000, rollbackOf: null,
    });

    try {
      let calledUrl = '';
      g.localStorage = {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      };
      g.Capacitor = {
        isNativePlatform: () => true,
        Plugins: {
          MetaOta: {
            fetchManifest: async ({ url }: { url: string }) => {
              calledUrl = url;
              return { body: JSON.stringify(validManifest) };
            },
          },
        },
      };
      globalThis.fetch = (async () => {
        throw new Error('WebView CORS blocked');
      }) as typeof fetch;

      const manifest = await fetchOtaManifest('production');
      assert.match(
        calledUrl,
        /^https:\/\/github\.com\/Guuh-dev\/MetaFocoAppPessoal\/releases\/download\/ota-production\/ota-manifest\.json\?ts=\d+$/,
      );
      assert.equal(manifest.bundleId, validManifest.bundleId);
    } finally {
      if (prevCapacitor === undefined) delete g.Capacitor;
      else g.Capacitor = prevCapacitor;
      if (prevLocalStorage === undefined) delete g.localStorage;
      else g.localStorage = prevLocalStorage;
      globalThis.fetch = prevFetch;
    }
  });

  it('applyOtaUpdate forwards same-origin authToken and falls back to direct GitHub Release zip on HTTP 401', async () => {
    const g = globalThis as Record<string, unknown>;
    const prevCapacitor = g.Capacitor;
    const prevLocalStorage = g.localStorage;

    const proxyManifest = signedEnvelope({
      schemaVersion: 1 as const,
      channel: 'production' as const,
      appVersion: '1.0.0',
      minNativeVersion: '1.0.0',
      bundleId: 'v1.0.0-20261205-abc1234',
      assetName: 'meta-ota-production-v1.0.0-abc1234.zip',
      downloadUrl:
        'https://metafocoapppessoal.onrender.com/api/ota/bundle?channel=production&asset=meta-ota-production-v1.0.0-abc1234.zip',
      sha256: 'c'.repeat(64),
      sequence: 1, issuedAt: Date.now(), expiresAt: Date.now() + 60_000, rollbackOf: null,
    });

    try {
      const calls: Array<{ manifest: Record<string, unknown>; authToken?: string }> = [];
      g.localStorage = {
        getItem: (key: string) =>
          key === 'meta_server_connection_v1'
            ? JSON.stringify({
                backendUrl: 'https://metafocoapppessoal.onrender.com',
                apiKey: 'secret-meta-key',
                otaChannel: 'production',
              })
            : null,
        setItem: () => {},
        removeItem: () => {},
      };
      g.Capacitor = {
        isNativePlatform: () => true,
        Plugins: {
          MetaOta: {
            downloadAndApply: async (opts: { manifest: string; authToken?: string }) => {
              const parsed = JSON.parse(opts.manifest) as Record<string, unknown>;
              calls.push({ manifest: parsed, authToken: opts.authToken });
              if (calls.length === 1) {
                throw new Error('Falha ao aplicar OTA: Servidor OTA respondeu HTTP 401.');
              }
              return { applied: true };
            },
          },
        },
      };

      await applyOtaUpdate(proxyManifest, '1.0.0');
      assert.equal(calls.length, 2);
      assert.equal(calls[0].authToken, 'secret-meta-key');
      assert.equal(calls[0].manifest.downloadUrl, proxyManifest.downloadUrl);
      assert.equal(calls[1].authToken, undefined);
      assert.equal(
        calls[1].manifest.downloadUrl,
        'https://github.com/Guuh-dev/MetaFocoAppPessoal/releases/download/ota-production/meta-ota-production-v1.0.0-abc1234.zip',
      );
    } finally {
      if (prevCapacitor === undefined) delete g.Capacitor;
      else g.Capacitor = prevCapacitor;
      if (prevLocalStorage === undefined) delete g.localStorage;
      else g.localStorage = prevLocalStorage;
    }
  });

  it('fetchOtaManifest aborts hanging fetch requests after timeoutMs instead of hanging indefinitely', async () => {
    const g = globalThis as Record<string, unknown>;
    const prevCapacitor = g.Capacitor;
    const prevLocalStorage = g.localStorage;
    const prevFetch = globalThis.fetch;

    try {
      g.localStorage = {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      };
      delete g.Capacitor;
      globalThis.fetch = ((_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortErr = new Error('The operation was aborted.');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        })) as typeof fetch;

      await assert.rejects(
        () => fetchOtaManifest('production', 25),
        /Tempo esgotado/i,
      );
    } finally {
      if (prevCapacitor === undefined) delete g.Capacitor;
      else g.Capacitor = prevCapacitor;
      if (prevLocalStorage === undefined) delete g.localStorage;
      else g.localStorage = prevLocalStorage;
      globalThis.fetch = prevFetch;
    }
  });

  it('fetchOtaManifest times out hanging native MetaOta.fetchManifest and surfaces clear 404 message', async () => {
    const g = globalThis as Record<string, unknown>;
    const prevCapacitor = g.Capacitor;
    const prevLocalStorage = g.localStorage;
    const prevFetch = globalThis.fetch;

    try {
      g.localStorage = {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      };
      g.Capacitor = {
        isNativePlatform: () => true,
        Plugins: {
          MetaOta: {
            fetchManifest: () => new Promise(() => {}),
          },
        },
      };

      await assert.rejects(
        () => fetchOtaManifest('production', 25),
        /Tempo esgotado/i,
      );

      delete g.Capacitor;
      let calls = 0;
      globalThis.fetch = (async () => {
        calls += 1;
        if (calls === 1) {
          return new Response(JSON.stringify({ error: 'Not found' }), {
            status: 404,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(null, { status: 404 });
      }) as typeof fetch;

      await assert.rejects(
        () => fetchOtaManifest('production', 50, 0),
        /Proxy OTA retornou HTTP 404|Not found/i,
      );
    } finally {
      if (prevCapacitor === undefined) delete g.Capacitor;
      else g.Capacitor = prevCapacitor;
      if (prevLocalStorage === undefined) delete g.localStorage;
      else g.localStorage = prevLocalStorage;
      globalThis.fetch = prevFetch;
    }
  });

  it('fetchOtaManifest retries once with short backoff on transient 503/network error and succeeds', async () => {
    const g = globalThis as Record<string, unknown>;
    const prevCapacitor = g.Capacitor;
    const prevLocalStorage = g.localStorage;
    const prevFetch = globalThis.fetch;

    const validManifest = signedEnvelope({
      schemaVersion: 1,
      channel: 'production',
      appVersion: '1.8.0',
      minNativeVersion: '1.0.0',
      bundleId: 'v1.8.0-20261206-abc1234',
      assetName: 'meta-ota-production-v1.8.0-abc1234.zip',
      downloadUrl:
        'https://github.com/Guuh-dev/MetaFocoAppPessoal/releases/download/ota-production/meta-ota-production-v1.8.0-abc1234.zip',
      sha256: 'd'.repeat(64),
      sequence: 1, issuedAt: Date.now(), expiresAt: Date.now() + 60_000, rollbackOf: null,
    });

    try {
      g.localStorage = {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      };
      delete g.Capacitor;
      let attempts = 0;
      globalThis.fetch = (async () => {
        attempts += 1;
        if (attempts <= 2) {
          return new Response(JSON.stringify({ error: 'Service Unavailable 503' }), {
            status: 503,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify(validManifest), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }) as typeof fetch;

      const manifest = await fetchOtaManifest('production', 200, 15);
      assert.equal(manifest.bundleId, validManifest.bundleId);
      assert.ok(attempts >= 3);
    } finally {
      if (prevCapacitor === undefined) delete g.Capacitor;
      else g.Capacitor = prevCapacitor;
      if (prevLocalStorage === undefined) delete g.localStorage;
      else g.localStorage = prevLocalStorage;
      globalThis.fetch = prevFetch;
    }
  });
});
