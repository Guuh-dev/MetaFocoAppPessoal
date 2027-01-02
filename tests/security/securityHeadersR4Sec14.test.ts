import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createMetaApp } from '../../server';

test('R4-SEC-14: responses include nosniff, strict referrer policy and frame denial headers', async () => {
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
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
