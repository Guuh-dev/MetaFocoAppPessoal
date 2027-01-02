import test from 'node:test';
import assert from 'node:assert/strict';
import {
  apiFetch,
  buildApiHeaders,
  canAutoAccessProtectedBackend,
  clearServerConnectionConfig,
  fetchOwnerSessionStatus,
  isOwnerSessionActive,
  resetProtectedBackendAuthCache,
  revokeOwnerSession,
  saveServerConnectionConfig,
  setOwnerSessionActive,
  shouldAttachStaticApiKeyHeader,
  testServerConnection,
} from '../../src/services/apiClient';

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

async function withMockEnv<T>(
  opts: {
    storage?: Storage | null;
    isNative?: boolean;
    fetchImpl?: typeof fetch;
    origin?: string;
  },
  fn: () => Promise<T> | T,
): Promise<T> {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;
  const prevFetch = globalThis.fetch;
  const prevCapacitor = (globalThis as { Capacitor?: unknown }).Capacitor;

  const origin = opts.origin ?? 'https://meta.example.com';
  const mockWindow = {
    location: { origin, href: `${origin}/` },
    ...(opts.storage !== undefined ? { localStorage: opts.storage } : {}),
  };

  Object.defineProperty(globalThis, 'window', { value: mockWindow, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'localStorage', {
    value: opts.storage ?? undefined,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'Capacitor', {
    value: opts.isNative ? { isNativePlatform: () => true } : undefined,
    configurable: true,
    writable: true,
  });
  if (opts.fetchImpl) {
    globalThis.fetch = opts.fetchImpl;
  }

  try {
    return await fn();
  } finally {
    Object.defineProperty(globalThis, 'window', { value: prevWindow, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'localStorage', {
      value: prevLocalStorage,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'Capacitor', {
      value: prevCapacitor,
      configurable: true,
      writable: true,
    });
    globalThis.fetch = prevFetch;
    setOwnerSessionActive(false);
    resetProtectedBackendAuthCache();
  }
}

test('R4-SEC-15: browser with active owner_session sends credentials include and omits static API key headers', async () => {
  const storage = createMemoryStorage();
  const captured: Array<{ url: string; init?: RequestInit }> = [];
  const legacyKey = 'legacy-browser-stored-key-do-not-send';

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    captured.push({ url: String(input), init });
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  await withMockEnv({ storage, isNative: false, fetchImpl: mockFetch }, async () => {
    saveServerConnectionConfig({ backendUrl: 'https://meta.example.com', apiKey: legacyKey });
    setOwnerSessionActive(true);

    assert.equal(isOwnerSessionActive(), true);
    assert.equal(shouldAttachStaticApiKeyHeader(), false);

    const headers = buildApiHeaders({ 'Content-Type': 'application/json' });
    assert.equal(headers.Authorization, undefined);
    assert.equal(headers['X-META-API-Key'], undefined);
    assert.equal(headers['Content-Type'], 'application/json');

    await apiFetch('/api/orion/budget', { method: 'GET' });
    assert.equal(captured.length, 1);
    assert.equal(captured[0].url, 'https://meta.example.com/api/orion/budget');
    assert.equal(captured[0].init?.credentials, 'include');
    const reqHeaders = (captured[0].init?.headers ?? {}) as Record<string, string>;
    assert.equal(reqHeaders.Authorization, undefined);
    assert.equal(reqHeaders['X-META-API-Key'], undefined);

    // Caller-supplied credentials option is still respected
    await apiFetch('/api/health', { method: 'GET', credentials: 'same-origin' });
    assert.equal(captured[1].init?.credentials, 'same-origin');
  });
});

test('R4-SEC-15: explicit overrideConfig.apiKey and native Capacitor runtime keep static API key headers', async () => {
  const storage = createMemoryStorage();
  const captured: Array<{ url: string; init?: RequestInit }> = [];
  const storedKey = 'native-or-stored-key-12345';
  const overrideKey = 'explicit-m2m-override-67890';

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    captured.push({ url: String(input), init });
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  // Browser with active session + explicit overrideConfig.apiKey
  await withMockEnv({ storage, isNative: false, fetchImpl: mockFetch }, async () => {
    saveServerConnectionConfig({ backendUrl: 'https://meta.example.com', apiKey: storedKey });
    setOwnerSessionActive(true);

    assert.equal(shouldAttachStaticApiKeyHeader({ apiKey: overrideKey }), true);
    assert.equal(shouldAttachStaticApiKeyHeader({ apiKey: '' }), false);

    await apiFetch('/api/orion/routing', { method: 'GET' }, { apiKey: overrideKey });
    const reqHeaders = (captured[0].init?.headers ?? {}) as Record<string, string>;
    assert.equal(reqHeaders.Authorization, `Bearer ${overrideKey}`);
    assert.equal(reqHeaders['X-META-API-Key'], overrideKey);
    assert.equal(captured[0].init?.credentials, 'include');
  });

  // Native Capacitor runtime with stored apiKey (even if session flag happens to be true)
  captured.length = 0;
  await withMockEnv({ storage, isNative: true, fetchImpl: mockFetch }, async () => {
    saveServerConnectionConfig({ backendUrl: 'https://meta.example.com', apiKey: storedKey });
    setOwnerSessionActive(true);

    assert.equal(shouldAttachStaticApiKeyHeader(), true);
    await apiFetch('/api/whatsapp/status', { method: 'GET' });
    const reqHeaders = (captured[0].init?.headers ?? {}) as Record<string, string>;
    assert.equal(reqHeaders.Authorization, `Bearer ${storedKey}`);
    assert.equal(reqHeaders['X-META-API-Key'], storedKey);
    assert.equal(captured[0].init?.credentials, 'include');
  });
});

test('R4-SEC-15: canAutoAccessProtectedBackend sends credentials include and recognizes active owner_session', async () => {
  const storage = createMemoryStorage();
  const captured: Array<{ url: string; init?: RequestInit }> = [];

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    captured.push({ url, init });
    if (url.endsWith('/api/auth/session') && init?.method === 'GET') {
      return new Response(JSON.stringify({ ok: true, expiresAt: '2027-01-03T00:00:00.000Z' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.endsWith('/api/auth/session') && init?.method === 'DELETE') {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(
      JSON.stringify({ ok: true, authRequired: true, ownerSessionActive: true }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  await withMockEnv({ storage, isNative: false, fetchImpl: mockFetch }, async () => {
    clearServerConnectionConfig();
    saveServerConnectionConfig({ backendUrl: 'https://meta.example.com', apiKey: '' });

    // /api/health probe includes credentials and honors ownerSessionActive: true
    assert.equal(await canAutoAccessProtectedBackend(), true);
    assert.equal(captured[0].url, 'https://meta.example.com/api/health');
    assert.equal(captured[0].init?.credentials, 'include');
    assert.equal(isOwnerSessionActive(), true);

    // Revoking session resets flag cleanly
    const revoked = await revokeOwnerSession();
    assert.equal(revoked.ok, true);
    assert.equal(isOwnerSessionActive(), false);

    // Checking active session re-enables owner_session without storing any apiKey
    const status = await fetchOwnerSessionStatus();
    assert.equal(status.authenticated, true);
    assert.equal(isOwnerSessionActive(), true);
    assert.equal(storage.getItem('meta_server_connection_v1')?.includes('session'), false);
  });
});

test('R4-SEC-15: apiKey is never leaked in errors or console logs', async () => {
  const storage = createMemoryStorage();
  const secretKey = 'super-sensitive-api-key-never-log-999';
  const logged: string[] = [];
  const origLog = console.log;
  const origWarn = console.warn;
  const origError = console.error;
  console.log = (...args: unknown[]) => logged.push(args.map(String).join(' '));
  console.warn = (...args: unknown[]) => logged.push(args.map(String).join(' '));
  console.error = (...args: unknown[]) => logged.push(args.map(String).join(' '));

  const mockFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith('/api/health')) {
      return new Response(JSON.stringify({ ok: true, authRequired: true, aiConfigured: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ error: 'Não autorizado.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    await withMockEnv({ storage, isNative: false, fetchImpl: mockFetch }, async () => {
      // Insecure remote HTTP rejection must not leak the key
      await assert.rejects(
        () => apiFetch('/api/health', {}, { backendUrl: 'http://remote.example.com', apiKey: secretKey }),
        (err: unknown) => {
          assert.ok(err instanceof Error);
          assert.equal(err.message.includes(secretKey), false);
          return true;
        },
      );

      // Failed testServerConnection must not leak the key
      const probe = await testServerConnection({
        backendUrl: 'https://meta.example.com',
        apiKey: secretKey,
      });
      assert.equal(probe.ok, false);
      assert.equal((probe.error ?? '').includes(secretKey), false);
    });
  } finally {
    console.log = origLog;
    console.warn = origWarn;
    console.error = origError;
  }

  for (const entry of logged) {
    assert.equal(entry.includes(secretKey), false);
  }
});
