import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createMetaApp } from '../../server';

const API_KEY = 'r4_sec_11_whatsapp_optin_failclosed_key_123456';

test('R4-SEC-11: POST /api/whatsapp/send rejects missing/falsy optInConfirmed before any send', async () => {
  const app = await createMetaApp({
    enableViteDev: false,
    restoreWhatsApp: false,
    mcpInMemory: true,
    env: { NODE_ENV: 'production', META_API_KEY: API_KEY },
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const payloads = [
      { to: '+5511999990000', text: 'Mensagem sem opt-in explícito' },
      { to: '+5511999990000', text: 'Opt-in falso', optInConfirmed: false },
      { to: '+5511999990000', text: 'Opt-in string', optInConfirmed: 'true' },
    ];
    for (const payload of payloads) {
      const res = await fetch(`${baseUrl}/api/whatsapp/send`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      assert.equal(res.status, 400, `payload should be rejected: ${JSON.stringify(payload)}`);
      const body = (await res.json()) as { code?: string };
      assert.equal(body.code, 'OPT_IN_REQUIRED');
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
