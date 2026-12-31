import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { createCorsMiddleware } from '../../server/middleware/security';
import {
  createOwnerSession,
  fetchOwnerSessionStatus,
  revokeOwnerSession,
} from '../../src/services/apiClient';

test('owner_session CORS emits Access-Control-Allow-Credentials strictly for allowlisted origin and never for untrusted origins', async () => {
  const app = express();
  app.use(
    createCorsMiddleware({
      env: {
        META_AUTH_MODE: 'owner_session',
        META_OWNER_ORIGIN: 'https://meta.example.com',
      },
    }),
  );
  app.get('/api/ping', (_req, res) => res.json({ ok: true }));

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Bind failed');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const allowed = await fetch(`${baseUrl}/api/ping`, {
      headers: { Origin: 'https://meta.example.com' },
    });
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://meta.example.com');
    assert.equal(allowed.headers.get('access-control-allow-credentials'), 'true');
    assert.match(allowed.headers.get('access-control-allow-headers') || '', /Idempotency-Key/i);

    const blocked = await fetch(`${baseUrl}/api/ping`, {
      headers: { Origin: 'https://evil.example.net' },
    });
    assert.equal(blocked.headers.get('access-control-allow-origin'), null);
    assert.equal(blocked.headers.get('access-control-allow-credentials'), null);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('api_key CORS also allows credentialed requests from the Capacitor WebView origin, never from untrusted origins', async () => {
  const app = express();
  app.use(
    createCorsMiddleware({
      env: {
        META_API_KEY: 'qa-cors-key',
        CORS_ALLOWED_ORIGINS: 'http://localhost:4406',
      },
    }),
  );
  app.get('/api/ping', (_req, res) => res.json({ ok: true }));

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Bind failed');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    for (const allowed of ['http://localhost', 'capacitor://localhost', 'http://localhost:4406']) {
      const res = await fetch(`${baseUrl}/api/ping`, {
        headers: { Origin: allowed, Authorization: 'Bearer qa-cors-key' },
      });
      assert.equal(res.headers.get('access-control-allow-origin'), allowed);
      assert.equal(
        res.headers.get('access-control-allow-credentials'),
        'true',
        `Credentialed WebView fetches from ${allowed} require Access-Control-Allow-Credentials`,
      );
    }

    const blocked = await fetch(`${baseUrl}/api/ping`, {
      headers: { Origin: 'https://evil.example.net', Authorization: 'Bearer qa-cors-key' },
    });
    assert.equal(blocked.headers.get('access-control-allow-origin'), null);
    assert.equal(blocked.headers.get('access-control-allow-credentials'), null);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('owner session client helpers enforce HTTPS for remote backends and send credentials: include without writing localStorage', async () => {
  await assert.rejects(
    () => createOwnerSession('fake-id-token', { backendUrl: 'http://remote-meta.example.com' }),
    /HTTPS/i,
  );
  await assert.rejects(
    () => fetchOwnerSessionStatus({ backendUrl: 'http://remote-meta.example.com' }),
    /HTTPS/i,
  );
  await assert.rejects(
    () => revokeOwnerSession({ backendUrl: 'http://remote-meta.example.com' }),
    /HTTPS/i,
  );

  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    if (init?.method === 'GET') {
      return new Response(JSON.stringify({ ok: true, expiresAt: '2026-12-22T00:00:00.000Z' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const created = await createOwnerSession('valid-oidc-token', {
      backendUrl: 'https://meta.example.com',
    });
    assert.equal(created.ok, true);
    assert.equal(created.authenticated, true);

    const status = await fetchOwnerSessionStatus({ backendUrl: 'https://meta.example.com' });
    assert.equal(status.ok, true);
    assert.equal(status.expiresAt, '2026-12-22T00:00:00.000Z');

    const revoked = await revokeOwnerSession({ backendUrl: 'https://meta.example.com' });
    assert.equal(revoked.ok, true);
    assert.equal(revoked.authenticated, false);

    assert.equal(calls.length, 3);
    for (const call of calls) {
      assert.equal(call.url, 'https://meta.example.com/api/auth/session');
      assert.equal(call.init?.credentials, 'include');
      assert.equal(call.init?.cache, 'no-store');
      assert.equal(call.init?.redirect, 'error');
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('fetchOrionPrivacyBudgetStatus uses credentials: include and parses Gemini privacy tier + budget safely', async () => {
  const { fetchOrionPrivacyBudgetStatus } = await import('../../src/services/apiClient');
  const originalFetch = globalThis.fetch;
  let capturedInit: RequestInit | undefined;

  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    capturedInit = init;
    return new Response(
      JSON.stringify({
        ok: true,
        budget: {
          dateKey: '2026-12-21',
          totalTokens: 4200,
          dailyTokenBudget: 50000,
          utilizationRatio: 0.084,
          requestsCount: 5,
        },
        privacy: {
          billingTier: 'free',
          trainingOptOutGuaranteed: false,
          storeStatelessDefault: true,
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  try {
    const result = await fetchOrionPrivacyBudgetStatus({ backendUrl: 'https://meta.example.com' });
    assert.equal(result.ok, true);
    assert.equal(result.privacy?.billingTier, 'free');
    assert.equal(result.privacy?.trainingOptOutGuaranteed, false);
    assert.equal(result.privacy?.storeStatelessDefault, true);
    assert.equal(result.budget?.totalTokens, 4200);
    assert.equal(capturedInit?.credentials, 'include');
    assert.equal(capturedInit?.cache, 'no-store');
    assert.equal(capturedInit?.redirect, 'error');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GET /api/auth/session/config returns non-secret GIS clientId with no-store cache and never leaks owner subject or DB credentials', async () => {
  const { createMetaApp } = await import('../../server');
  const app = await createMetaApp({
    env: {
      ...process.env,
      NODE_ENV: 'test',
      META_AUTH_MODE: 'owner_session',
      META_OWNER_GOOGLE_CLIENT_ID: '1234567890-public.apps.googleusercontent.com',
      META_OWNER_GOOGLE_SUB: 'secret-owner-subject-99999',
      META_OWNER_ORIGIN: 'https://meta.example.com',
      META_OWNER_DATABASE_URL: 'postgresql://user:supersecret@neon.example.com/db',
    },
    enableViteDev: false,
    mcpInMemory: true,
    restoreWhatsApp: false,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Bind failed');

  try {
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/auth/session/config`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const rawText = await res.text();
    assert.equal(rawText.includes('secret-owner-subject-99999'), false);
    assert.equal(rawText.includes('supersecret'), false);
    const data = JSON.parse(rawText) as {
      ok: boolean;
      authMode: string;
      ownerSessionConfigured: boolean;
      googleClientId: string | null;
    };
    assert.equal(data.ok, true);
    assert.equal(data.authMode, 'owner_session');
    assert.equal(data.ownerSessionConfigured, true);
    assert.equal(data.googleClientId, '1234567890-public.apps.googleusercontent.com');
  } finally {
    const dispose = app.locals.disposeMcp as (() => Promise<void>) | undefined;
    if (dispose) await dispose();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

