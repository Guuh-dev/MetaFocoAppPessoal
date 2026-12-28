import assert from 'node:assert/strict';
import test from 'node:test';
import { executeCronTick, validateCronEnv } from '../../infra/cloudflare-cron/worker';

const VALID_SECRET = 'synth-cron-secret-1234567890';
const STAGING_URL = 'https://meta-v3-staging.onrender.com';
const PROD_URL = 'https://metafocoapppessoal.onrender.com';

test('staging guard strictly blocks production host', () => {
  assert.throws(
    () =>
      validateCronEnv({
        META_ENV: 'staging',
        META_BACKEND_URL: PROD_URL,
        META_CRON_SECRET: VALID_SECRET,
      }),
    /refuses to target production host/i,
  );

  const ok = validateCronEnv({
    META_ENV: 'staging',
    META_BACKEND_URL: `${STAGING_URL}/`,
    META_CRON_SECRET: VALID_SECRET,
  });
  assert.equal(ok.baseUrl, STAGING_URL);
});

test('rejects META_CRON_SECRET shorter than 16 chars and non-HTTPS URL', () => {
  assert.throws(
    () =>
      validateCronEnv({
        META_ENV: 'staging',
        META_BACKEND_URL: STAGING_URL,
        META_CRON_SECRET: 'too-short',
      }),
    /at least 16 characters/i,
  );

  assert.throws(
    () =>
      validateCronEnv({
        META_ENV: 'staging',
        META_BACKEND_URL: 'http://meta-v3-staging.onrender.com',
        META_CRON_SECRET: VALID_SECRET,
      }),
    /HTTPS URL/i,
  );
});

test('retries on 503 then succeeds and sends required headers', async () => {
  const calls: Array<{ url: string; headers: Headers; body: string }> = [];
  const logs: string[] = [];

  await executeCronTick(
    { scheduledTime: 1_767_000_000_000, cron: '*/30 * * * *' },
    {
      META_ENV: 'staging',
      META_BACKEND_URL: STAGING_URL,
      META_CRON_SECRET: VALID_SECRET,
    },
    {
      retryDelayMs: 0,
      maxRetries: 2,
      fetchImpl: async (input, init) => {
        calls.push({
          url: String(input),
          headers: new Headers(init?.headers),
          body: String(init?.body || ''),
        });
        if (calls.length === 1) {
          return new Response('temporary outage', { status: 503 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
      logger: {
        log: (m) => logs.push(String(m)),
        warn: (m) => logs.push(String(m)),
        error: (m) => logs.push(String(m)),
      },
    },
  );

  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, `${STAGING_URL}/api/automations/tick`);
  assert.equal(calls[0].headers.get('X-Meta-Cron-Secret'), VALID_SECRET);
  assert.equal(
    calls[0].headers.get('Idempotency-Key'),
    'cf-cron:*/30_*_*_*_*:1767000000000',
  );
  assert.equal(
    calls[0].headers.get('Idempotency-Key'),
    calls[1].headers.get('Idempotency-Key'),
  );
  assert.ok(logs.every((entry) => !entry.includes(VALID_SECRET)));
});

test('does not retry on 401 unauthorized and never logs secret', async () => {
  let attempts = 0;
  const logs: string[] = [];

  await assert.rejects(
    () =>
      executeCronTick(
        { scheduledTime: 1_767_000_000_000, cron: '*/30 * * * *' },
        {
          META_ENV: 'staging',
          META_BACKEND_URL: STAGING_URL,
          META_CRON_SECRET: VALID_SECRET,
        },
        {
          retryDelayMs: 0,
          maxRetries: 2,
          fetchImpl: async () => {
            attempts += 1;
            return new Response('unauthorized', { status: 401 });
          },
          logger: {
            log: (m) => logs.push(String(m)),
            warn: (m) => logs.push(String(m)),
            error: (m) => logs.push(String(m)),
          },
        },
      ),
    /HTTP 401/,
  );

  assert.equal(attempts, 1);
  assert.ok(logs.every((entry) => !entry.includes(VALID_SECRET)));
});

test('aborts timed out request and sanitizes leaked secret in error logs', async () => {
  let attempts = 0;
  const logs: string[] = [];

  await assert.rejects(
    () =>
      executeCronTick(
        { scheduledTime: 1_767_000_000_000, cron: '*/30 * * * *' },
        {
          META_ENV: 'staging',
          META_BACKEND_URL: STAGING_URL,
          META_CRON_SECRET: VALID_SECRET,
        },
        {
          timeoutMs: 25,
          retryDelayMs: 0,
          maxRetries: 1,
          fetchImpl: async (_input, init) => {
            attempts += 1;
            if (attempts === 1) {
              throw new Error(`network failure with ${VALID_SECRET}`);
            }
            return new Promise((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => {
                reject(init.signal?.reason ?? new Error('aborted'));
              });
            });
          },
          logger: {
            log: (m) => logs.push(String(m)),
            warn: (m) => logs.push(String(m)),
            error: (m) => logs.push(String(m)),
          },
        },
      ),
    /timed out/i,
  );

  assert.equal(attempts, 2);
  assert.ok(logs.every((entry) => !entry.includes(VALID_SECRET)));
  assert.ok(logs.some((entry) => entry.includes('[REDACTED]')));
});
