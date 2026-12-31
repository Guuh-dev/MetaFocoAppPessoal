import assert from 'node:assert/strict';
import test from 'node:test';
import { dispatchGithubWorkflow, executeCronTick, OPS_DISPATCH_CRON, validateCronEnv } from '../../infra/cloudflare-cron/worker';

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

test('twice-daily ops cron dispatches smoke and backup via ephemeral tags on the QA branch', async () => {
  const calls: Array<{ url: string; method: string; headers: Headers; body: Record<string, unknown> }> = [];
  const logs: string[] = [];
  const SHA = 'a'.repeat(40);
  const env = {
    META_ENV: 'staging',
    META_BACKEND_URL: STAGING_URL,
    META_CRON_SECRET: VALID_SECRET,
    GITHUB_DISPATCH_TOKEN: VALID_SECRET,
    GITHUB_BACKUP_REPO: 'Guuh-dev/MetaFocoAppPessoal',
    GITHUB_BACKUP_REF: 'recovery/v3-termux-qa',
  };
  const options = {
    retryDelayMs: 0,
    fetchImpl: async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = String(init?.method || 'GET');
      if (url.endsWith('/git/ref/heads/recovery/v3-termux-qa') && method === 'GET') {
        return new Response(JSON.stringify({ object: { sha: SHA } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.endsWith('/git/refs') && method === 'POST') {
        calls.push({
          url,
          method,
          headers: new Headers(init?.headers),
          body: JSON.parse(String(init?.body || '{}')) as Record<string, unknown>,
        });
        return new Response(JSON.stringify({ ref: 'refs/tags/created' }), { status: 201 });
      }
      return new Response('unexpected', { status: 500 });
    },
    logger: { log: (m: unknown) => logs.push(String(m)), warn: (m: unknown) => logs.push(String(m)), error: (m: unknown) => logs.push(String(m)) },
  };
  await Promise.all([dispatchGithubWorkflow('smoke', env, options), dispatchGithubWorkflow('backup', env, options)]);
  assert.equal(OPS_DISPATCH_CRON, '0 6,18 * * *');
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.url, 'https://api.github.com/repos/Guuh-dev/MetaFocoAppPessoal/git/refs');
    assert.equal(call.method, 'POST');
    assert.equal(call.headers.get('authorization'), `Bearer ${VALID_SECRET}`);
    assert.equal(call.body.sha, SHA);
    assert.match(String(call.body.ref), /^refs\/tags\/ops-(smoke|backup)-/);
  }
  assert.ok(calls.some((call) => String(call.body.ref).startsWith('refs/tags/ops-smoke-')));
  assert.ok(calls.some((call) => String(call.body.ref).startsWith('refs/tags/ops-backup-')));
  assert.ok(logs.every((entry) => !entry.includes(VALID_SECRET)));
});

test('tag dispatch retries 5xx and fails fast on 403 without leaking token', async () => {
  const logs: string[] = [];
  const logger = { log: (m: unknown) => logs.push(String(m)), warn: (m: unknown) => logs.push(String(m)), error: (m: unknown) => logs.push(String(m)) };
  const SHA = 'b'.repeat(40);
  let postAttempts = 0;
  await dispatchGithubWorkflow(
    'backup',
    { META_ENV: 'staging', META_BACKEND_URL: STAGING_URL, META_CRON_SECRET: VALID_SECRET, GITHUB_DISPATCH_TOKEN: VALID_SECRET },
    {
      retryDelayMs: 0,
      fetchImpl: async (input, init) => {
        if (String(init?.method || 'GET') === 'GET') {
          return new Response(JSON.stringify({ object: { sha: SHA } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        postAttempts += 1;
        return postAttempts === 1 ? new Response('busy', { status: 503 }) : new Response('{}', { status: 201 });
      },
      logger,
    },
  );
  assert.equal(postAttempts, 2);

  let forbiddenAttempts = 0;
  await assert.rejects(
    () =>
      dispatchGithubWorkflow(
        'smoke',
        { META_ENV: 'staging', META_BACKEND_URL: STAGING_URL, META_CRON_SECRET: VALID_SECRET, GITHUB_DISPATCH_TOKEN: VALID_SECRET },
        {
          retryDelayMs: 0,
          fetchImpl: async (input, init) => {
            if (String(init?.method || 'GET') === 'GET') {
              return new Response(JSON.stringify({ object: { sha: SHA } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
            }
            forbiddenAttempts += 1;
            return new Response('forbidden', { status: 403 });
          },
          logger,
        },
      ),
    /HTTP 403/,
  );
  assert.equal(forbiddenAttempts, 1);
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
