import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  META_APP_ID,
  META_APP_NAME,
  META_APP_VERSION,
  META_DEEP_LINK_SCHEME,
} from '../constants/release';
import { STORAGE_KEY as APP_STATE_STORAGE_KEY } from './seedData';
import {
  SERVER_CONNECTION_STORAGE_KEY,
  STORAGE_KEY,
  apiFetch,
  buildApiHeaders,
  canAutoAccessProtectedBackend,
  clearServerConnectionConfig,
  coerceBackendUrlInput,
  getServerConnectionConfig,
  normalizeBackendUrl,
  resetProtectedBackendAuthCache,
  resolveApiUrl,
  saveServerConnectionConfig,
  testServerConnection,
} from '../services/apiClient';
import { requestOrionChat } from '../services/aiService';
import { createCleanSlateState } from './seedData';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

async function withBrowserEnv<T>(
  opts: {
    storage?: Storage | null;
    fetchImpl?: typeof fetch;
    viteApiBaseUrl?: string;
    isNative?: boolean;
  },
  fn: () => Promise<T> | T,
): Promise<T> {
  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevLocalStorage = g.localStorage;
  const prevFetch = globalThis.fetch;
  const prevCapacitor = g.Capacitor;
  const prevEnvBase = process.env.VITE_API_BASE_URL;

  try {
    if (opts.storage === null) {
      delete g.window;
      delete g.localStorage;
    } else if (opts.storage !== undefined) {
      g.window = { localStorage: opts.storage };
      g.localStorage = opts.storage;
    }

    if (opts.fetchImpl !== undefined) {
      globalThis.fetch = opts.fetchImpl;
    }

    if (opts.viteApiBaseUrl !== undefined) {
      process.env.VITE_API_BASE_URL = opts.viteApiBaseUrl;
    } else {
      delete process.env.VITE_API_BASE_URL;
    }

    if (opts.isNative !== undefined) {
      g.Capacitor = { isNativePlatform: () => opts.isNative };
    } else {
      delete g.Capacitor;
    }

    return await fn();
  } finally {
    if (prevWindow === undefined) delete g.window;
    else g.window = prevWindow;

    if (prevLocalStorage === undefined) delete g.localStorage;
    else g.localStorage = prevLocalStorage;

    globalThis.fetch = prevFetch;

    if (prevCapacitor === undefined) delete g.Capacitor;
    else g.Capacitor = prevCapacitor;

    if (prevEnvBase === undefined) delete process.env.VITE_API_BASE_URL;
    else process.env.VITE_API_BASE_URL = prevEnvBase;
  }
}

test('normalizeBackendUrl normalizes valid http/https URLs and strips trailing slashes, query, hash, and credentials', () => {
  assert.equal(normalizeBackendUrl('https://api.metafoco.app/'), 'https://api.metafoco.app');
  assert.equal(normalizeBackendUrl('https://api.metafoco.app///'), 'https://api.metafoco.app');
  assert.equal(
    normalizeBackendUrl('  https://api.metafoco.app:8443/sub/  '),
    'https://api.metafoco.app:8443/sub',
  );
  assert.equal(normalizeBackendUrl('http://192.168.1.50:3000/'), 'http://192.168.1.50:3000');
  assert.equal(
    normalizeBackendUrl('https://user:pass@api.metafoco.app/base/?q=1#hash'),
    'https://api.metafoco.app/base',
  );
});

test('normalizeBackendUrl rejects non-http(s) protocols, protocol-relative URLs, control chars, and malformed input', () => {
  const invalidInputs = [
    '',
    '   ',
    'javascript:alert(1)',
    'JAVASCRIPT:void(0)',
    'data:text/html,<h1>x</h1>',
    'file:///etc/passwd',
    'ftp://example.com',
    'vbscript:msgbox(1)',
    '//evil.com',
    'not a url',
    'https://api.metafoco.app\nX-Bad: 1',
  ];
  for (const input of invalidInputs) {
    assert.equal(normalizeBackendUrl(input), '', `Expected empty string for: ${input}`);
  }
});

test('resolveApiUrl preserves relative /api/* verbatim on web when unconfigured and normalizes leading slash', async () => {
  const storage = createMemoryStorage();
  await withBrowserEnv({ storage }, () => {
    assert.equal(resolveApiUrl('/api/ai/chat'), '/api/ai/chat');
    assert.equal(resolveApiUrl('api/health'), '/api/health');
    assert.equal(
      resolveApiUrl('https://other.example.com/api/health'),
      'https://other.example.com/api/health',
    );
  });
});

test('resolveApiUrl prefixes configured backendUrl, honors overrideConfig, and falls back to VITE_API_BASE_URL', async () => {
  const storage = createMemoryStorage();
  await withBrowserEnv({ storage, viteApiBaseUrl: 'https://env.metafoco.app/' }, () => {
    assert.equal(resolveApiUrl('/api/health'), 'https://env.metafoco.app/api/health');

    saveServerConnectionConfig({ backendUrl: 'https://srv.metafoco.app/' });
    assert.equal(resolveApiUrl('/api/ai/plan'), 'https://srv.metafoco.app/api/ai/plan');

    assert.equal(
      resolveApiUrl('/api/ai/plan', { backendUrl: 'https://preview.metafoco.app///' }),
      'https://preview.metafoco.app/api/ai/plan',
    );
    assert.equal(resolveApiUrl('/api/ai/plan', { backendUrl: '' }), '/api/ai/plan');
  });

  const emptyStorage = createMemoryStorage();
  await withBrowserEnv({ storage: emptyStorage, viteApiBaseUrl: 'javascript:alert(1)' }, () => {
    assert.equal(resolveApiUrl('/api/health'), '/api/health');
  });
});

test('buildApiHeaders omits auth headers when apiKey is empty and attaches Authorization + X-META-API-Key when configured', async () => {
  const storage = createMemoryStorage();
  await withBrowserEnv({ storage }, () => {
    assert.deepEqual(buildApiHeaders(), {});
    assert.deepEqual(buildApiHeaders({ 'Content-Type': 'application/json' }), {
      'Content-Type': 'application/json',
    });

    saveServerConnectionConfig({ apiKey: '  my-secret-key  ' });
    const merged = buildApiHeaders(new Headers({ 'Content-Type': 'application/json' }));
    assert.equal(merged.Authorization, 'Bearer my-secret-key');
    assert.equal(merged['X-META-API-Key'], 'my-secret-key');
    assert.equal(merged['content-type'], 'application/json');
    assert.deepEqual(JSON.parse(JSON.stringify(merged)), merged);

    const tupleMerged = buildApiHeaders([
      ['Authorization', 'Bearer custom-override'],
      ['X-Trace', '123'],
    ]);
    assert.equal(tupleMerged.Authorization, 'Bearer custom-override');
    assert.equal(tupleMerged['X-META-API-Key'], 'my-secret-key');
    assert.equal(tupleMerged['X-Trace'], '123');

    const suppressed = buildApiHeaders({ Accept: 'application/json' }, { apiKey: '' });
    assert.deepEqual(suppressed, { Accept: 'application/json' });
  });
});

test('localStorage persistence recovers from corruption, is safe in pure Node, and stays strictly isolated from AppState', async () => {
  assert.equal(STORAGE_KEY, 'meta_server_connection_v1');
  assert.equal(SERVER_CONNECTION_STORAGE_KEY, 'meta_server_connection_v1');
  assert.notEqual(STORAGE_KEY, APP_STATE_STORAGE_KEY);

  const storage = createMemoryStorage();
  const sampleAppState = JSON.stringify({ profile: { name: 'Gustavo' }, missions: [] });
  storage.setItem(APP_STATE_STORAGE_KEY, sampleAppState);

  await withBrowserEnv({ storage }, () => {
    saveServerConnectionConfig({
      backendUrl: 'https://api.metafoco.app/',
      apiKey: 'secret-token-xyz',
      otaChannel: 'preview',
      otaManifestUrl: 'https://example.com/ota.json',
    });

    assert.equal(storage.getItem(APP_STATE_STORAGE_KEY), sampleAppState);
    assert.equal(storage.getItem(APP_STATE_STORAGE_KEY)?.includes('secret-token-xyz'), false);

    const loaded = getServerConnectionConfig();
    assert.deepEqual(loaded, {
      backendUrl: 'https://api.metafoco.app',
      apiKey: 'secret-token-xyz',
      otaChannel: 'preview',
      otaManifestUrl: 'https://example.com/ota.json',
    });

    saveServerConnectionConfig({ otaManifestUrl: 'javascript:alert(1)' });
    assert.equal(getServerConnectionConfig().otaManifestUrl, '');

    storage.setItem(STORAGE_KEY, '{corrupt-json');
    const recovered = getServerConnectionConfig();
    assert.equal(recovered.backendUrl, '');
    assert.equal(recovered.apiKey, '');
    assert.equal(recovered.otaChannel, 'production');

    clearServerConnectionConfig();
    assert.equal(storage.getItem(STORAGE_KEY), null);
    assert.equal(storage.getItem(APP_STATE_STORAGE_KEY), sampleAppState);
  });

  // Pure Node without window/localStorage
  await withBrowserEnv({ storage: null }, () => {
    const cfg = getServerConnectionConfig();
    assert.equal(cfg.backendUrl, '');
    assert.equal(cfg.apiKey, '');
    assert.equal(cfg.otaChannel, 'production');
  });
});

test('apiFetch routes requests with normalized URL, merged headers, and overrideConfig', async () => {
  const storage = createMemoryStorage();
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  await withBrowserEnv({ storage, fetchImpl: mockFetch }, async () => {
    await apiFetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [] }),
    });
    assert.equal(calls[0].url, '/api/ai/chat');
    assert.deepEqual(calls[0].init?.headers, { 'Content-Type': 'application/json' });

    await apiFetch(
      '/api/whatsapp/status',
      { method: 'GET' },
      { backendUrl: 'https://meta.example.com/', apiKey: 'token-abc' },
    );
    assert.equal(calls[1].url, 'https://meta.example.com/api/whatsapp/status');
    assert.deepEqual(calls[1].init?.headers, {
      Authorization: 'Bearer token-abc',
      'X-META-API-Key': 'token-abc',
    });
  });
});

test('apiFetch confines credentials to the configured origin and HTTPS', async () => {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    calls.push(String(input));
    return new Response('{}');
  }) as typeof fetch;
  await withBrowserEnv({ storage: createMemoryStorage(), fetchImpl }, async () => {
    const config = { backendUrl: 'https://meta.example.com', apiKey: 'synthetic-key' };
    await assert.rejects(apiFetch('https://attacker.example/api', {}, config), /não autorizado/);
    await assert.rejects(apiFetch('//attacker.example/api', {}, config), /inválido/);
    await assert.rejects(apiFetch('/\\attacker.example/api', {}, config), /inválido/);
    await assert.rejects(apiFetch('/api/health', {}, { backendUrl: 'http://remote.example', apiKey: 'synthetic-key' }), /HTTPS/);
    assert.deepEqual(calls, []);
    await apiFetch('https://meta.example.com/api/health', {}, config);
    assert.deepEqual(calls, ['https://meta.example.com/api/health']);
  });
});

test('apiFetch does not forward credential headers through redirects', async () => {
  let attackerRequests = 0;
  const attacker = http.createServer((_req, res) => { attackerRequests++; res.end('unexpected'); });
  await new Promise<void>((resolve) => attacker.listen(0, '127.0.0.1', resolve));
  const attackerAddress = attacker.address();
  assert.ok(attackerAddress && typeof attackerAddress !== 'string');
  const origin = http.createServer((_req, res) => {
    res.writeHead(302, { Location: `http://127.0.0.1:${attackerAddress.port}/stolen` });
    res.end();
  });
  await new Promise<void>((resolve) => origin.listen(0, '127.0.0.1', resolve));
  const address = origin.address();
  assert.ok(address && typeof address !== 'string');
  try {
    await assert.rejects(apiFetch('/api/health', { redirect: 'follow' }, {
      backendUrl: `http://127.0.0.1:${address.port}`,
      apiKey: 'synthetic-key',
    }));
    assert.equal(attackerRequests, 0);
  } finally {
    await Promise.all([new Promise<void>((resolve) => origin.close(() => resolve())), new Promise<void>((resolve) => attacker.close(() => resolve()))]);
  }
});

test('testServerConnection succeeds on open backend (authRequired: false) with single /api/health request', async () => {
  const storage = createMemoryStorage();
  let callCount = 0;
  const mockFetch = (async (input: string | URL | Request) => {
    callCount += 1;
    assert.equal(String(input), 'https://open.metafoco.app/api/health');
    return new Response(
      JSON.stringify({
        ok: true,
        aiConfigured: true,
        authRequired: false,
        googleOAuthConfigured: false,
        version: META_APP_VERSION,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  await withBrowserEnv({ storage, fetchImpl: mockFetch }, async () => {
    const res = await testServerConnection({ backendUrl: 'https://open.metafoco.app/' });
    assert.equal(callCount, 1);
    assert.equal(res.ok, true);
    assert.equal(res.reachable, true);
    assert.equal(res.authenticated, true);
    assert.equal(res.authRequired, false);
    assert.equal(res.aiConfigured, true);
    assert.equal(res.googleOAuthConfigured, false);
    assert.equal(res.version, META_APP_VERSION);
  });
});

test('testServerConnection reports authenticated: false (401) when authRequired: true and key is rejected', async () => {
  const storage = createMemoryStorage();
  const mockFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith('/api/health')) {
      return new Response(
        JSON.stringify({
          ok: true,
          aiConfigured: true,
          authRequired: true,
          googleOAuthConfigured: true,
          version: META_APP_VERSION,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify({ error: 'Chave inválida' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  await withBrowserEnv({ storage, fetchImpl: mockFetch }, async () => {
    const res = await testServerConnection({
      backendUrl: 'https://secure.metafoco.app',
      apiKey: 'wrong-key',
    });
    assert.equal(res.ok, false);
    assert.equal(res.reachable, true);
    assert.equal(res.authenticated, false);
    assert.equal(res.authRequired, true);
    assert.equal(res.status, 401);
    assert.equal(res.error, 'Chave inválida');
  });
});

test('testServerConnection succeeds (authenticated: true) when authRequired: true and valid apiKey is accepted', async () => {
  const storage = createMemoryStorage();
  let sawAuthHeaders = false;
  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/api/health')) {
      return new Response(
        JSON.stringify({
          ok: true,
          aiConfigured: true,
          authRequired: true,
          googleOAuthConfigured: true,
          version: META_APP_VERSION,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    const headers = (init?.headers ?? {}) as Record<string, string>;
    sawAuthHeaders =
      headers.Authorization === 'Bearer valid-key-123' &&
      headers['X-META-API-Key'] === 'valid-key-123';
    return new Response(JSON.stringify({ status: 'disconnected' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  await withBrowserEnv({ storage, fetchImpl: mockFetch }, async () => {
    const res = await testServerConnection({
      backendUrl: 'https://secure.metafoco.app',
      apiKey: 'valid-key-123',
    });
    assert.equal(sawAuthHeaders, true);
    assert.equal(res.ok, true);
    assert.equal(res.reachable, true);
    assert.equal(res.authenticated, true);
    assert.equal(res.authRequired, true);
    assert.equal(res.status, 200);
  });
});

test('testServerConnection handles network errors, non-200 health status, and native missing-URL guard', async () => {
  const storage = createMemoryStorage();

  await withBrowserEnv(
    {
      storage,
      fetchImpl: (async () => {
        throw new TypeError('fetch failed');
      }) as typeof fetch,
    },
    async () => {
      const res = await testServerConnection({ backendUrl: 'https://offline.metafoco.app' });
      assert.equal(res.ok, false);
      assert.equal(res.reachable, false);
      assert.equal(res.authenticated, false);
      assert.ok(res.error && res.error.length > 0);
    },
  );

  await withBrowserEnv(
    {
      storage,
      fetchImpl: (async () => new Response('down', { status: 503 })) as typeof fetch,
    },
    async () => {
      const res = await testServerConnection({ backendUrl: 'https://down.metafoco.app' });
      assert.equal(res.ok, false);
      assert.equal(res.reachable, true);
      assert.equal(res.authenticated, false);
      assert.equal(res.status, 503);
    },
  );

  let fetchCalledOnNative = false;
  await withBrowserEnv(
    {
      storage,
      isNative: true,
      fetchImpl: (async () => {
        fetchCalledOnNative = true;
        return new Response('{}', { status: 200 });
      }) as typeof fetch,
    },
    async () => {
      const res = await testServerConnection({ backendUrl: '' });
      assert.equal(fetchCalledOnNative, false);
      assert.equal(res.ok, false);
      assert.equal(res.reachable, false);
      assert.match(res.error || '', /URL HTTPS/i);
    },
  );
});

test('coerceBackendUrlInput prepends https:// for bare domains while still rejecting dangerous schemes', () => {
  assert.equal(coerceBackendUrlInput('meu-app.onrender.com/'), 'https://meu-app.onrender.com');
  assert.equal(
    coerceBackendUrlInput('https://meu-app.onrender.com///'),
    'https://meu-app.onrender.com',
  );
  assert.equal(coerceBackendUrlInput('javascript:alert(1)'), '');
  assert.equal(coerceBackendUrlInput('//evil.com'), '');
  assert.equal(coerceBackendUrlInput('invalid host name'), '');
});

test('testServerConnection flags HTTP 200 text/html responses with Render Docker guidance', async () => {
  const storage = createMemoryStorage();
  await withBrowserEnv(
    {
      storage,
      fetchImpl: (async () =>
        new Response('<!doctype html><html><body>META</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        })) as typeof fetch,
    },
    async () => {
      const res = await testServerConnection({ backendUrl: 'https://static-site.onrender.com' });
      assert.equal(res.ok, false);
      assert.equal(res.reachable, true);
      assert.match(res.error || '', /Docker|HTML/i);
    },
  );
});

test('requestOrionChat fails loudly on native without URL or when backend returns 200 HTML/empty JSON', async () => {
  const storage = createMemoryStorage();
  const state = createCleanSlateState();

  await withBrowserEnv(
    {
      storage,
      isNative: true,
      fetchImpl: (async () => new Response('{}', { status: 200 })) as typeof fetch,
    },
    async () => {
      await assert.rejects(
        () =>
          requestOrionChat({
            messages: [{ role: 'user', content: 'Olá' }],
            preferredMode: 'geral',
            state,
          }),
        /Servidor META não configurado/i,
      );
    },
  );

  await withBrowserEnv(
    {
      storage,
      isNative: true,
      fetchImpl: (async () =>
        new Response('<!doctype html><html></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        })) as typeof fetch,
    },
    async () => {
      saveServerConnectionConfig({ backendUrl: 'https://static.onrender.com' });
      await assert.rejects(
        () =>
          requestOrionChat({
            messages: [{ role: 'user', content: 'Olá' }],
            preferredMode: 'geral',
            state,
          }),
        /HTML|Docker/i,
      );
    },
  );

  await withBrowserEnv(
    {
      storage,
      isNative: true,
      fetchImpl: (async () =>
        new Response('{}', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch,
    },
    async () => {
      saveServerConnectionConfig({ backendUrl: 'https://api.onrender.com' });
      await assert.rejects(
        () =>
          requestOrionChat({
            messages: [{ role: 'user', content: 'Oi' }],
            preferredMode: 'geral',
            state,
          }),
        /HTML|vazia|JSON/i,
      );
    },
  );
});

test('src/constants/release.ts contract constants match v2.0.0 native release invariants', () => {
  assert.equal(META_APP_VERSION, '2.0.0');
  assert.equal(META_APP_ID, 'app.metafoco.android');
  assert.equal(META_APP_NAME, 'META');
  assert.equal(META_DEEP_LINK_SCHEME, 'metafoco');
});

test('canAutoAccessProtectedBackend blocks background 401 calls when authRequired is true, caches probes, and resets on config changes', async () => {
  const storage = createMemoryStorage();
  resetProtectedBackendAuthCache();
  let probeCalls = 0;
  let authRequiredFlag = true;

  const mockFetch = (async (input: string | URL | Request) => {
    probeCalls += 1;
    assert.equal(String(input), 'https://boot-guard.metafoco.app/api/health');
    return new Response(
      JSON.stringify({
        ok: true,
        authRequired: authRequiredFlag,
        aiConfigured: true,
        googleOAuthConfigured: false,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  await withBrowserEnv({ storage, fetchImpl: mockFetch }, async () => {
    // 1. Protected backend without local apiKey -> false, single /api/health probe cached
    saveServerConnectionConfig({ backendUrl: 'https://boot-guard.metafoco.app', apiKey: '' });
    assert.equal(await canAutoAccessProtectedBackend(), false);
    assert.equal(await canAutoAccessProtectedBackend(), false);
    assert.equal(probeCalls, 1);

    // 2. Explicit or stored apiKey bypasses health probe -> true immediately
    saveServerConnectionConfig({ backendUrl: 'https://boot-guard.metafoco.app', apiKey: 'secret-key' });
    assert.equal(await canAutoAccessProtectedBackend(), true);
    assert.equal(probeCalls, 1);

    // 3. Clearing config resets cache so next probe runs cleanly against open backend
    authRequiredFlag = false;
    clearServerConnectionConfig();
    saveServerConnectionConfig({ backendUrl: 'https://boot-guard.metafoco.app', apiKey: '' });
    assert.equal(await canAutoAccessProtectedBackend(), true);
    assert.equal(probeCalls, 2);

    // 4. Manual reset triggers fresh probe
    authRequiredFlag = true;
    resetProtectedBackendAuthCache();
    assert.equal(await canAutoAccessProtectedBackend(), false);
    assert.equal(probeCalls, 3);
  });

  // 5. Native runtime without backendUrl -> immediate false with zero fetch calls
  resetProtectedBackendAuthCache();
  let nativeFetchCalled = false;
  await withBrowserEnv(
    {
      storage: createMemoryStorage(),
      isNative: true,
      fetchImpl: (async () => {
        nativeFetchCalled = true;
        return new Response('{}', { status: 200 });
      }) as typeof fetch,
    },
    async () => {
      assert.equal(await canAutoAccessProtectedBackend({ backendUrl: '', apiKey: '' }), false);
      assert.equal(nativeFetchCalled, false);
    },
  );
});

