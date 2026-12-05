import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildDirectGitHubManifestUrl,
  compareOtaSemver,
  fetchOtaManifest,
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
    };

    const parsed = validateOtaManifest(valid, '1.0.0');
    assert.ok(parsed);
    assert.equal(parsed.bundleId, valid.bundleId);
    assert.equal(isValidOtaManifest(valid, '1.0.0'), true);

    // Rejects when minNativeVersion > currentNativeVersion
    assert.equal(validateOtaManifest({ ...valid, minNativeVersion: '1.1.0' }, '1.0.0'), null);
    // Rejects HTTP downloadUrl
    assert.equal(
      validateOtaManifest({ ...valid, downloadUrl: 'http://example.com/ota.zip' }, '1.0.0'),
      null,
    );
    // Rejects path traversal in bundleId
    assert.equal(validateOtaManifest({ ...valid, bundleId: '../evil' }, '1.0.0'), null);
    // Rejects invalid sha256
    assert.equal(validateOtaManifest({ ...valid, sha256: '12345' }, '1.0.0'), null);
  });

  it('builds direct GitHub release manifest fallback URL per channel', () => {
    assert.equal(
      buildDirectGitHubManifestUrl('production'),
      'https://github.com/Guuh-dev/MetaFocoAppPessoal/releases/download/ota-production/ota-manifest.json',
    );
    assert.equal(
      buildDirectGitHubManifestUrl('preview'),
      'https://github.com/Guuh-dev/MetaFocoAppPessoal/releases/download/ota-preview/ota-manifest.json',
    );
  });

  it('fetchOtaManifest uses native MetaOta.fetchManifest cleanly without Render URL or HTML proxy error', async () => {
    const g = globalThis as Record<string, unknown>;
    const prevCapacitor = g.Capacitor;
    const prevLocalStorage = g.localStorage;
    const prevFetch = globalThis.fetch;

    const validManifest = {
      schemaVersion: 1,
      channel: 'production',
      appVersion: '1.0.0',
      minNativeVersion: '1.0.0',
      bundleId: 'v1.0.0-20261204-abc1234',
      assetName: 'meta-ota-production-v1.0.0-abc1234.zip',
      downloadUrl:
        'https://github.com/Guuh-dev/MetaFocoAppPessoal/releases/download/ota-production/meta-ota-production-v1.0.0-abc1234.zip',
      sha256: 'b'.repeat(64),
    };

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
      assert.equal(
        calledUrl,
        'https://github.com/Guuh-dev/MetaFocoAppPessoal/releases/download/ota-production/ota-manifest.json',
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
});
