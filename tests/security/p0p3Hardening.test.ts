/**
 * META 3.0 — Complementary Hardening Tests for P0–P3
 *
 * Verifies:
 *  - P1: Strict Google ID token claim validation (iss, aud, exp, iat, email_verified, sub)
 *  - P1: SameSite=Strict default vs opt-in SameSite=None; Partitioned & CSRF Sec-Fetch-Site guard
 *  - P1: Staging-only restriction for manual OIDC token diagnostic
 *  - P2: Versioned Postgres migrations (`v3_schema_migrations`) & Neon transient error retry
 *  - P3: Dedicated least-privilege `META_CRON_SECRET` strictly scoped to `POST /api/automations/tick`
 *  - P3: Kill Switch re-check before handler AND before notification dispatch (`halted_kill_switch`)
 *  - P3: Crash recovery for interrupted `'running'` runs (`recoverInterruptedRuns`) + logicalTriggerId dedup
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import {
  createOwnerSessionMiddleware,
  validateGoogleIdTokenPayload,
} from '../../server/auth/ownerSessionHttp';
import { isAuthorizedCronTickRequest } from '../../server/middleware/security';
import { isStagingManualOidcAllowed } from '../../src/components/PrivacySessionSection';
import {
  V3PostgresRepository,
  V3_VERSIONED_MIGRATIONS,
  isTransientNeonError,
  withNeonRetry,
} from '../../server/persistence/v3Schema';
import {
  type AutomationNotification,
  type AutomationRunPersistenceAdapter,
  DurableAutomationExecutor,
  type DurableAutomationRun,
  type KillSwitchState,
} from '../../server/proactivity/executor';
import type { AutomationRule } from '../../server/proactivity/scheduler';

test('P1 hardening: validateGoogleIdTokenPayload enforces iss, aud, exp, iat, email_verified, sub', () => {
  const nowMs = 1_780_000_000_000;
  const nowSec = Math.floor(nowMs / 1000);
  const basePayload = {
    iss: 'https://accounts.google.com',
    aud: 'client-123.apps.googleusercontent.com',
    sub: 'google-sub-owner-1',
    email: 'owner@example.com',
    email_verified: true,
    exp: nowSec + 3600,
    iat: nowSec - 60,
  };

  assert.equal(
    validateGoogleIdTokenPayload(basePayload, 'client-123.apps.googleusercontent.com', nowMs),
    'google-sub-owner-1',
  );

  // Wrong issuer
  assert.equal(
    validateGoogleIdTokenPayload(
      { ...basePayload, iss: 'https://evil.example.com' },
      'client-123.apps.googleusercontent.com',
      nowMs,
    ),
    null,
  );

  // Wrong audience
  assert.equal(
    validateGoogleIdTokenPayload(
      { ...basePayload, aud: 'other-client.apps.googleusercontent.com' },
      'client-123.apps.googleusercontent.com',
      nowMs,
    ),
    null,
  );

  // Expired token
  assert.equal(
    validateGoogleIdTokenPayload(
      { ...basePayload, exp: nowSec - 10 },
      'client-123.apps.googleusercontent.com',
      nowMs,
    ),
    null,
  );

  // Future iat beyond 5min clock skew
  assert.equal(
    validateGoogleIdTokenPayload(
      { ...basePayload, iat: nowSec + 600 },
      'client-123.apps.googleusercontent.com',
      nowMs,
    ),
    null,
  );

  // Unverified email
  assert.equal(
    validateGoogleIdTokenPayload(
      { ...basePayload, email_verified: false },
      'client-123.apps.googleusercontent.com',
      nowMs,
    ),
    null,
  );
});

test('P1 hardening: session cookie defaults to SameSite=Strict, supports SameSite=None; Partitioned, and blocks cross-site CSRF', async () => {
  const makeTestServer = async (sameSiteMode?: string) => {
    const app = express();
    app.set('trust proxy', 1);
    app.use(express.json());
    const store = {
      async issue(subject: string, ttlSeconds: number) {
        return {
          token: 'tok_synth_session_123',
          session: {
            id: 'sess_1',
            ownerSubject: subject,
            createdAt: new Date(),
            expiresAt: new Date(Date.now() + ttlSeconds * 1000),
            revokedAt: null,
          },
        };
      },
      async authenticate() {
        return null;
      },
      async revoke() {
        return true;
      },
    };
    app.use(
      '/api',
      createOwnerSessionMiddleware({
        env: {
          NODE_ENV: 'production',
          META_OWNER_GOOGLE_CLIENT_ID: 'client-123.apps.googleusercontent.com',
          META_OWNER_GOOGLE_SUB: 'owner-sub-1',
          META_OWNER_ORIGIN: 'https://staging.metafoco.dev',
          ...(sameSiteMode ? { META_OWNER_COOKIE_SAMESITE: sameSiteMode } : {}),
        } as NodeJS.ProcessEnv,
        store,
        verify: async () => 'owner-sub-1',
      }),
    );
    const srv = http.createServer(app);
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
    const addr = srv.address();
    assert.ok(addr && typeof addr === 'object');
    return { srv, url: `http://127.0.0.1:${addr.port}` };
  };

  // (a) Default SameSite=Strict + blocks Sec-Fetch-Site: cross-site
  const strictSrv = await makeTestServer();
  try {
    const blockedCsrf = await fetch(`${strictSrv.url}/api/auth/session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-Proto': 'https',
        Origin: 'https://staging.metafoco.dev',
        'Sec-Fetch-Site': 'cross-site',
      },
      body: JSON.stringify({ idToken: 'valid-token' }),
    });
    assert.equal(blockedCsrf.status, 403);

    const okLogin = await fetch(`${strictSrv.url}/api/auth/session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-Proto': 'https',
        Origin: 'https://staging.metafoco.dev',
        'Sec-Fetch-Site': 'same-origin',
      },
      body: JSON.stringify({ idToken: 'valid-token' }),
    });
    assert.equal(okLogin.status, 200);
    const cookie = okLogin.headers.get('set-cookie') || '';
    assert.ok(cookie.includes('SameSite=Strict'));
    assert.ok(cookie.includes('HttpOnly'));
    assert.ok(cookie.includes('Secure'));
  } finally {
    await new Promise<void>((resolve) => strictSrv.srv.close(() => resolve()));
  }

  // (b) Opt-in SameSite=None; Partitioned for cross-origin staging
  const crossSrv = await makeTestServer('none');
  try {
    const okCross = await fetch(`${crossSrv.url}/api/auth/session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-Proto': 'https',
        Origin: 'https://staging.metafoco.dev',
        'Sec-Fetch-Site': 'cross-site',
      },
      body: JSON.stringify({ idToken: 'valid-token' }),
    });
    assert.equal(okCross.status, 200);
    const cookie = okCross.headers.get('set-cookie') || '';
    assert.ok(cookie.includes('SameSite=None'));
    assert.ok(cookie.includes('Partitioned'));
    assert.ok(cookie.includes('Secure'));
  } finally {
    await new Promise<void>((resolve) => crossSrv.srv.close(() => resolve()));
  }
});

test('P1 hardening: manual OIDC token diagnostic is disabled on production hosts and allowed only on staging/dev', () => {
  assert.equal(isStagingManualOidcAllowed('metafocoapppessoal.onrender.com'), false);
  assert.equal(isStagingManualOidcAllowed('app.metafoco.com'), false);
  assert.equal(isStagingManualOidcAllowed('localhost'), true);
  assert.equal(isStagingManualOidcAllowed('127.0.0.1'), true);
  assert.equal(isStagingManualOidcAllowed('staging.metafoco.pages.dev'), true);
  assert.equal(isStagingManualOidcAllowed('preview-v3.metafoco.dev'), true);
});

test('P2 hardening: versioned Postgres migrations apply cleanly and withNeonRetry recovers from transient errors', async () => {
  const applied = new Map<number, { version: number; name: string; checksum: string }>();

  const fakePool = {
    async query(sql: string, params?: unknown[]) {
      if (sql.includes('SELECT version, name, checksum FROM v3_schema_migrations')) {
        return {
          rows: Array.from(applied.values()).map((row) => ({ ...row })),
          rowCount: applied.size,
        };
      }
      if (sql.includes('INSERT INTO v3_schema_migrations')) {
        const version = Number(params?.[0]);
        applied.set(version, { version, name: String(params?.[1]), checksum: String(params?.[2]) });
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('UPDATE v3_schema_migrations')) {
        const version = Number(params?.[0]);
        const row = applied.get(version);
        if (row) applied.set(version, { ...row, name: String(params?.[1]), checksum: String(params?.[2]) });
        return { rows: [], rowCount: row ? 1 : 0 };
      }
      return { rows: [{ ok: 1 }], rowCount: 1 };
    },
  };

  const repo = new V3PostgresRepository(fakePool as never);
  const first = await repo.migrateVersioned();
  assert.equal(first.appliedVersions.length, V3_VERSIONED_MIGRATIONS.length);

  // Second migrateVersioned must be idempotent (0 newly applied)
  const second = await repo.migrateVersioned();
  assert.equal(second.appliedVersions.length, 0);
  assert.equal(await repo.ping(), true);

  // Transient error classification & retry
  assert.equal(isTransientNeonError(Object.assign(new Error('admin shutdown'), { code: '57P01' })), true);
  assert.equal(isTransientNeonError(new Error('syntax error at or near SELECT')), false);

  let attempts = 0;
  const recovered = await withNeonRetry(
    async () => {
      attempts += 1;
      if (attempts < 2) {
        throw Object.assign(new Error('connection terminated unexpectedly'), { code: 'ECONNRESET' });
      }
      return 'ok_after_retry';
    },
    { maxAttempts: 3, baseDelayMs: 5 },
  );
  assert.equal(recovered, 'ok_after_retry');
  assert.equal(attempts, 2);
});

test('P3 hardening: META_CRON_SECRET is strictly scoped to POST /api/automations/tick and denied elsewhere', async () => {
  const env = { META_CRON_SECRET: 'cron-secret-least-privilege-2026' } as NodeJS.ProcessEnv;

  assert.equal(
    isAuthorizedCronTickRequest(
      {
        method: 'POST',
        path: '/automations/tick',
        headers: { 'x-meta-cron-secret': 'cron-secret-least-privilege-2026' },
      },
      env,
    ),
    true,
  );

  // Must NOT authorize other routes or methods
  assert.equal(
    isAuthorizedCronTickRequest(
      {
        method: 'GET',
        path: '/automations/rules',
        headers: { 'x-meta-cron-secret': 'cron-secret-least-privilege-2026' },
      },
      env,
    ),
    false,
  );

  // Full HTTP test against createMetaApp
  const prevApiKey = process.env.META_API_KEY;
  const prevCronSecret = process.env.META_CRON_SECRET;
  const prevAuthMode = process.env.META_AUTH_MODE;
  const prevDbUrl = process.env.META_OWNER_DATABASE_URL;
  process.env.META_API_KEY = 'full-admin-key-not-given-to-cron';
  process.env.META_CRON_SECRET = 'cron-secret-least-privilege-2026';
  process.env.META_AUTH_MODE = 'api_key';
  delete process.env.META_OWNER_DATABASE_URL;

  const { createMetaApp } = await import('../../server');
  const app = await createMetaApp({ enableViteDev: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // Cron secret works on POST /api/automations/tick
    const tickRes = await fetch(`${baseUrl}/api/automations/tick`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Meta-Cron-Secret': 'cron-secret-least-privilege-2026',
      },
      body: JSON.stringify({ useStoredRules: true, execute: false, logicalTriggerId: 'cf-cron:test:1' }),
    });
    assert.equal(tickRes.status, 200);

    // Cron secret is DENIED (401) on /api/orion/budget and /api/automations/kill-switch
    const budgetRes = await fetch(`${baseUrl}/api/orion/budget`, {
      headers: { 'X-Meta-Cron-Secret': 'cron-secret-least-privilege-2026' },
    });
    assert.equal(budgetRes.status, 401);

    const ksRes = await fetch(`${baseUrl}/api/automations/kill-switch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Meta-Cron-Secret': 'cron-secret-least-privilege-2026',
      },
      body: JSON.stringify({ active: true }),
    });
    assert.equal(ksRes.status, 401);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (prevApiKey === undefined) delete process.env.META_API_KEY;
    else process.env.META_API_KEY = prevApiKey;
    if (prevCronSecret === undefined) delete process.env.META_CRON_SECRET;
    else process.env.META_CRON_SECRET = prevCronSecret;
    if (prevAuthMode === undefined) delete process.env.META_AUTH_MODE;
    else process.env.META_AUTH_MODE = prevAuthMode;
    if (prevDbUrl === undefined) delete process.env.META_OWNER_DATABASE_URL;
    else process.env.META_OWNER_DATABASE_URL = prevDbUrl;
  }
});

test('P3 hardening: Kill Switch halts mid-flight before notification, interrupted runs recover, and logicalTriggerId deduplicates', async () => {
  const runs = new Map<string, DurableAutomationRun>();
  const rules = new Map<string, AutomationRule>();
  const notifications: AutomationNotification[] = [];
  let killSwitch: KillSwitchState = { active: false };

  const persistence: AutomationRunPersistenceAdapter = {
    loadRuns: async () => Array.from(runs.values()),
    saveRun: async (run) => {
      runs.set(run.idempotencyKey, structuredClone(run));
    },
    loadRules: async () => Array.from(rules.values()),
    saveRule: async (r) => {
      rules.set(r.id, structuredClone(r));
    },
    deleteRule: async (id) => rules.delete(id),
    loadKillSwitch: async () => structuredClone(killSwitch),
    saveKillSwitch: async (ks) => {
      killSwitch = structuredClone(ks);
    },
    loadNotifications: async () => [...notifications],
    saveNotification: async (n) => {
      notifications.push(structuredClone(n));
      return true;
    },
  };

  let handlerExecutions = 0;
  let triggerKillSwitchMidFlight = true;

  const executor = new DurableAutomationExecutor({
    persistence,
    maxAttempts: 2,
    baseBackoffMs: 500,
    handlers: {
      morning_briefing: async () => {
        handlerExecutions += 1;
        if (triggerKillSwitchMidFlight) {
          killSwitch = { active: true, reason: 'Acionado durante execução' };
        }
        return { summary: 'Briefing pronto', deliveredChannel: 'in_app' };
      },
    },
  });

  const rule: AutomationRule = {
    id: 'rule_ks_midflight',
    name: 'Briefing Mid-Flight Test',
    kind: 'morning_briefing',
    enabled: true,
    timezone: 'UTC',
    hour: 8,
    minute: 0,
  };
  await executor.upsertRule(rule);

  // (a) Kill Switch activated during handler -> halted before notification dispatch
  const midFlightTick = await executor.processTick({
    useStoredRules: true,
    execute: true,
    nowMs: Date.parse('2026-06-15T08:02:00.000Z'),
    logicalTriggerId: 'cf-cron:midflight:1',
  });
  assert.equal(midFlightTick.executedRuns[0]?.status, 'halted_kill_switch');
  assert.equal(notifications.length, 0, 'Notification MUST NOT be dispatched after Kill Switch activation');

  // (b) Deactivate Kill Switch and test crash recovery of an interrupted `running` checkpoint
  await executor.setKillSwitchDurable(false);
  runs.set('rule_crash::2026-06-15T07:00', {
    idempotencyKey: 'rule_crash::2026-06-15T07:00',
    ruleId: 'rule_crash',
    ruleName: 'Crash Test',
    kind: 'deadline_alert',
    status: 'running',
    executedAtIso: '2026-06-15T07:00:00.000Z',
    attempts: 1,
    maxAttempts: 3,
    durationMs: 0,
  });

  const restartedExecutor = new DurableAutomationExecutor({
    persistence,
    maxAttempts: 2,
    baseBackoffMs: 500,
    handlers: {
      morning_briefing: async () => {
        handlerExecutions += 1;
        return { summary: 'Executado uma única vez', deliveredChannel: 'in_app' };
      },
    },
  });
  const recovered = await restartedExecutor.recoverInterruptedRuns(Date.parse('2026-06-15T08:05:00.000Z'));
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0]?.status, 'interrupted');

  // (c) Logical trigger ID deduplicates repeated cron trigger on the next day
  triggerKillSwitchMidFlight = false;
  handlerExecutions = 0;
  const firstTick = await restartedExecutor.processTick({
    useStoredRules: true,
    execute: true,
    nowMs: Date.parse('2026-06-16T08:01:00.000Z'),
    logicalTriggerId: 'cf-cron:15min:1781596800',
  });
  const dupTick = await restartedExecutor.processTick({
    useStoredRules: true,
    execute: true,
    nowMs: Date.parse('2026-06-16T08:01:30.000Z'),
    logicalTriggerId: 'cf-cron:15min:1781596800',
  });
  assert.equal(firstTick.executedRuns[0]?.status, 'succeeded');
  assert.equal(dupTick.executedRuns.length, 0);
  assert.equal(handlerExecutions, 1);
});
