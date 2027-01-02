import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createMetaApp } from '../../server';

test('R4-SEC-14: responses include nosniff, strict referrer policy, frame denial and safe CSP', async () => {
  const app = await createMetaApp({
    enableViteDev: false,
    restoreWhatsApp: false,
    mcpInMemory: true,
    env: { NODE_ENV: 'production', META_API_KEY: 'r4_sec_14_headers_key_1234567890' },
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    for (const path of ['/healthz', '/', '/api/health']) {
      const res = await fetch(`${baseUrl}${path}`, {
        headers: { Authorization: 'Bearer r4_sec_14_headers_key_1234567890' },
      });
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff', path);
      assert.equal(
        res.headers.get('referrer-policy'),
        'strict-origin-when-cross-origin',
        path,
      );
      assert.equal(res.headers.get('x-frame-options'), 'DENY', path);
      const csp = res.headers.get('content-security-policy') ?? '';
      assert.match(csp, /frame-ancestors 'none'/, path);
      assert.match(csp, /object-src 'none'/, path);
      assert.match(csp, /base-uri 'self'/, path);
      // Inline shell styles/scripts, Firebase and Google Identity Services stay allowed.
      assert.match(csp, /script-src [^;]*'unsafe-inline'/, path);
      assert.match(csp, /script-src [^;]*https:\/\/accounts\.google\.com/, path);
      assert.match(csp, /script-src [^;]*https:\/\/\*\.firebaseapp\.com/, path);
      assert.match(csp, /style-src [^;]*'unsafe-inline'/, path);
      assert.match(csp, /style-src [^;]*https:\/\/fonts\.googleapis\.com/, path);
      assert.match(csp, /connect-src [^;]*https:\/\/\*\.googleapis\.com/, path);
      assert.match(csp, /connect-src [^;]*wss:\/\/\*\.firebaseio\.com/, path);
      assert.match(csp, /frame-src [^;]*https:\/\/accounts\.google\.com/, path);
      assert.match(csp, /frame-src [^;]*https:\/\/\*\.firebaseapp\.com/, path);
      // Never open things wide to arbitrary origins or inline plugins.
      assert.doesNotMatch(csp, /default-src [^;]*\*/, path);
      assert.doesNotMatch(csp, /object-src [^;]*\*/, path);
      assert.doesNotMatch(csp, /script-src [^;]*'unsafe-eval'/, path);
      // R4-SEC-14: localhost websockets are dev-only and must be absent in production.
      assert.doesNotMatch(csp, /ws:\/\/localhost/, path);
      assert.doesNotMatch(csp, /ws:\/\/127\.0\.0\.1/, path);
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('R4-SEC-14: localhost websocket sources remain available outside production (dev HMR)', async () => {
  const app = await createMetaApp({
    enableViteDev: false,
    restoreWhatsApp: false,
    mcpInMemory: true,
    env: { NODE_ENV: 'development', META_API_KEY: 'r4_sec_14_dev_headers_key_1234567890' },
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
  try {
    const res = await fetch(`http://127.0.0.1:${addr.port}/healthz`, {
      headers: { Authorization: 'Bearer r4_sec_14_dev_headers_key_1234567890' },
    });
    const csp = res.headers.get('content-security-policy') ?? '';
    assert.match(csp, /connect-src [^;]*ws:\/\/localhost:\*/);
    assert.match(csp, /connect-src [^;]*ws:\/\/127\.0\.0\.1:\*/);
    assert.match(csp, /frame-ancestors 'none'/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
