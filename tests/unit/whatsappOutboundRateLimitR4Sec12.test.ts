import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createMetaApp } from '../../server';
import { clearWhatsAppAuthDir } from '../../serverIntegrations';
import {
  WHATSAPP_OUTBOUND_RATE_LIMIT_FILENAME,
  WHATSAPP_OUTBOUND_WINDOW_MS,
  WhatsAppOutboundRateLimiter,
  resolveWhatsAppOutboundRateLimitFilePath,
} from '../../server/integrations/whatsappOutboundRateLimit';
import { WHATSAPP_MAX_OUTBOUND_PER_HOUR } from '../../server/integrations/whatsappSafety';

const API_KEY = 'r4_sec_12_whatsapp_rate_limit_key_1234567890';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('R4-SEC-12: rate limiter persists the sliding window and survives a reload', () => {
  const dir = makeTempDir('meta-wa-rate-reload-');
  const filePath = resolveWhatsAppOutboundRateLimitFilePath(dir);
  const start = Date.parse('2027-01-02T12:00:00.000Z');
  try {
    const writer = new WhatsAppOutboundRateLimiter({ filePath, nowFn: () => start });
    for (let i = 0; i < WHATSAPP_MAX_OUTBOUND_PER_HOUR; i += 1) {
      writer.record(start - i * 1000);
    }
    assert.equal(writer.countRecent(start), WHATSAPP_MAX_OUTBOUND_PER_HOUR);
    assert.equal(fs.existsSync(filePath), true);
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(filePath).mode & 0o777, 0o600);
    }

    // A brand-new store instance (simulating a restart) reads the same persisted window.
    const reloaded = new WhatsAppOutboundRateLimiter({ filePath, nowFn: () => start });
    assert.equal(reloaded.countRecent(start), WHATSAPP_MAX_OUTBOUND_PER_HOUR);
    assert.equal(reloaded.countRecent(start + 30 * 60 * 1000), WHATSAPP_MAX_OUTBOUND_PER_HOUR);
    // Strict pruning: at exactly +1h only the newest entry (at `start`) remains; one ms later none.
    assert.equal(reloaded.countRecent(start + WHATSAPP_OUTBOUND_WINDOW_MS), 1);
    assert.equal(reloaded.countRecent(start + WHATSAPP_OUTBOUND_WINDOW_MS + 1), 0);
    assert.equal(
      reloaded.countRecent(start + WHATSAPP_OUTBOUND_WINDOW_MS + (WHATSAPP_MAX_OUTBOUND_PER_HOUR - 1) * 1000 + 1),
      0,
    );
    reloaded.record(start + WHATSAPP_OUTBOUND_WINDOW_MS + 60_000);
    assert.equal(
      new WhatsAppOutboundRateLimiter({
        filePath,
        nowFn: () => start + WHATSAPP_OUTBOUND_WINDOW_MS + 60_000,
      }).countRecent(start + WHATSAPP_OUTBOUND_WINDOW_MS + 60_000),
      1,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('R4-SEC-12: persisted state is bounded and ignores stale, future and invalid timestamps', () => {
  const dir = makeTempDir('meta-wa-rate-bounds-');
  const filePath = resolveWhatsAppOutboundRateLimitFilePath(dir);
  const now = Date.parse('2027-01-02T12:00:00.000Z');
  try {
    fs.writeFileSync(
      filePath,
      JSON.stringify({
        version: 1,
        updatedAtMs: now,
        timestamps: [
          now - WHATSAPP_OUTBOUND_WINDOW_MS - 1,
          now - WHATSAPP_OUTBOUND_WINDOW_MS - 5000,
          now + 10 * 60 * 1000,
          'not-a-number',
          null,
          ...Array.from({ length: 150 }, (_, i) => now - i * 1000),
        ],
      }),
      { encoding: 'utf8', mode: 0o600 },
    );
    const limiter = new WhatsAppOutboundRateLimiter({ filePath, nowFn: () => now });
    assert.equal(limiter.countRecent(now), WHATSAPP_MAX_OUTBOUND_PER_HOUR);
    assert.equal(limiter.countRecent(now + WHATSAPP_OUTBOUND_WINDOW_MS + 1), 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('R4-SEC-12: unwritable storage falls back to an in-memory safe window', () => {
  const dir = makeTempDir('meta-wa-rate-fallback-');
  const blocker = path.join(dir, 'not-a-directory');
  fs.writeFileSync(blocker, 'file');
  const filePath = path.join(blocker, WHATSAPP_OUTBOUND_RATE_LIMIT_FILENAME);
  const now = Date.parse('2027-01-02T12:00:00.000Z');
  try {
    const limiter = new WhatsAppOutboundRateLimiter({ filePath, nowFn: () => now });
    for (let i = 0; i < WHATSAPP_MAX_OUTBOUND_PER_HOUR; i += 1) {
      limiter.record(now - i * 1000);
    }
    assert.equal(limiter.isPersistenceDegraded(), true);
    assert.equal(limiter.countRecent(now), WHATSAPP_MAX_OUTBOUND_PER_HOUR);
    assert.equal(limiter.countRecent(now + WHATSAPP_OUTBOUND_WINDOW_MS + 1), 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('R4-SEC-12: clearWhatsAppAuthDir preserves the persisted rate-limit file', () => {
  const dir = makeTempDir('meta-wa-rate-clear-');
  const prevDir = process.env.WA_AUTH_DIR;
  try {
    process.env.WA_AUTH_DIR = dir;
    const filePath = resolveWhatsAppOutboundRateLimitFilePath(dir);
    fs.writeFileSync(path.join(dir, 'creds.json'), '{"registered":true}');
    fs.writeFileSync(filePath, JSON.stringify({ version: 1, updatedAtMs: 1, timestamps: [] }));
    clearWhatsAppAuthDir(dir);
    assert.equal(fs.existsSync(path.join(dir, 'creds.json')), false);
    assert.equal(fs.existsSync(filePath), true);
  } finally {
    if (prevDir === undefined) delete process.env.WA_AUTH_DIR;
    else process.env.WA_AUTH_DIR = prevDir;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('R4-SEC-12: HTTP /api/whatsapp/send keeps enforcing the persisted limit across new app instances', async () => {
  const dir = makeTempDir('meta-wa-rate-http-');
  const filePath = resolveWhatsAppOutboundRateLimitFilePath(dir);
  const start = Date.parse('2027-01-02T12:00:00.000Z');
  let now = start;
  const makeApp = () =>
    createMetaApp({
      enableViteDev: false,
      restoreWhatsApp: false,
      mcpInMemory: true,
      nowFn: () => now,
      env: { NODE_ENV: 'production', META_API_KEY: API_KEY, WA_AUTH_DIR: dir },
    });

  const send = async (baseUrl: string) =>
    fetch(`${baseUrl}/api/whatsapp/send`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        to: '+5511999990000',
        text: 'Mensagem com opt-in explícito',
        optInConfirmed: true,
      }),
    });

  try {
    const seed = new WhatsAppOutboundRateLimiter({ filePath, nowFn: () => now });
    for (let i = 0; i < WHATSAPP_MAX_OUTBOUND_PER_HOUR; i += 1) {
      seed.record(start - i * 1000);
    }

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const app = await makeApp();
      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
      try {
        const res = await send(`http://127.0.0.1:${addr.port}`);
        assert.equal(res.status, 429, `attempt ${attempt + 1} should stay rate limited after reload`);
        const body = (await res.json()) as { code?: string };
        assert.equal(body.code, 'RATE_LIMIT_EXCEEDED');
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    }

    // Once the window expires, the same persisted state no longer returns 429.
    now = start + WHATSAPP_OUTBOUND_WINDOW_MS + 20_000;
    const app = await makeApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
    try {
      const res = await send(`http://127.0.0.1:${addr.port}`);
      assert.notEqual(res.status, 429);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
