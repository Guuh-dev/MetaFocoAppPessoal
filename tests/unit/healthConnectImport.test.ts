import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import test from 'node:test';
import { V3DomainPgRepository } from '../../server/persistence/v3DomainPgRepository';
import { V3UnifiedApiBridge } from '../../server/persistence/v3UnifiedApiBridge';
import type { PgPoolLike } from '../../server/mcp/pgBackend';
import { createHealthRouter } from '../../server/health/healthEngine';

const testPgUrl = process.env.MCP_TEST_DATABASE_URL;
const testPgUrlIsDisposableLocal = (() => {
  if (!testPgUrl) return false;
  try {
    const url = new URL(testPgUrl);
    return ['localhost', '127.0.0.1', '::1'].includes(url.hostname) && url.pathname === '/meta_mcp_test';
  } catch {
    return false;
  }
})();

function createTestApp(dataDir: string) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const sub = req.header('x-test-account');
    if (sub) (req as express.Request & { ownerSession?: { sub: string } }).ownerSession = { sub };
    next();
  });
  app.use('/api/health-module', createHealthRouter({ dataDir, env: { NODE_ENV: 'test' } }));
  return app;
}

async function withServer<T>(dataDir: string, run: (baseUrl: string) => Promise<T>) {
  return withServerApp(createTestApp(dataDir), run);
}

async function withServerApp<T>(app: express.Express, run: (baseUrl: string) => Promise<T>) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test HTTP server did not bind a TCP port.');
  try {
    return await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

function sample(windowEnd = new Date().toISOString()) {
  const end = new Date(windowEnd);
  return {
    consent: true,
    windowStart: new Date(end.getTime() - 7 * 24 * 60 * 60_000).toISOString(),
    windowEnd: end.toISOString(),
    steps: 3210,
    exerciseSessions: 2,
    exerciseMinutes: 76,
    sleepSessions: 5,
    sleepMinutes: 2180,
    sourcePackages: ['com.example.synthetichealth'],
  };
}

test('Health Connect import survives router restart in real PostgreSQL and remains account scoped', { skip: !testPgUrlIsDisposableLocal }, async () => {
  const pool = new pg.Pool({ connectionString: testPgUrl });
  const accountId = `synthetic-health-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const makePgApp = () => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const sessionAccount = req.header('x-test-account') || accountId;
      (req as express.Request & { ownerSession?: { sub: string } }).ownerSession = { sub: sessionAccount };
      next();
    });
    const repository = new V3DomainPgRepository(pool as unknown as PgPoolLike);
    const bridge = new V3UnifiedApiBridge(repository);
    app.use('/api/health-module', createHealthRouter({ bridge, env: { NODE_ENV: 'test' } }));
    return app;
  };
  try {
    await withServerApp(makePgApp(), async (baseUrl) => {
      const inserted = await fetch(`${baseUrl}/api/health-module/health-connect/import`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(sample()),
      });
      assert.equal(inserted.status, 201);
      const replay = await fetch(`${baseUrl}/api/health-module/health-connect/import`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(sample()),
      });
      assert.equal(replay.status, 200);
      assert.equal((await replay.json() as { duplicate: boolean }).duplicate, true);
    });

    await withServerApp(makePgApp(), async (baseUrl) => {
      const dashboard = await fetch(`${baseUrl}/api/health-module/dashboard`);
      const data = await dashboard.json() as { healthConnectImports: Array<{ steps: number; accountId: string }> };
      assert.equal(data.healthConnectImports.length, 1);
      assert.equal(data.healthConnectImports[0].steps, 3210);
      assert.equal(data.healthConnectImports[0].accountId, accountId);
      const crossAccount = await fetch(`${baseUrl}/api/health-module/dashboard`, { headers: { 'x-test-account': `${accountId}-other` } });
      assert.deepEqual((await crossAccount.json() as { healthConnectImports: unknown[] }).healthConnectImports, []);
      const deleted = await fetch(`${baseUrl}/api/health-module/health-connect/imports`, { method: 'DELETE' });
      assert.deepEqual(await deleted.json(), { ok: true, deleted: 1 });
    });
  } finally {
    await pool.query('DELETE FROM v3_domain_records WHERE account_id = $1 AND domain = $2', [accountId, 'health']).catch(() => undefined);
    await pool.end();
  }
});

test('Health Connect import requires consent, is idempotent per account/day, persists, and can be deleted', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meta-health-connect-qa-'));
  try {
    await withServer(dataDir, async (baseUrl) => {
      const first = await fetch(`${baseUrl}/api/health-module/health-connect/import`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-account': 'synthetic-account-a' },
        body: JSON.stringify(sample()),
      });
      assert.equal(first.status, 201);
      const firstData = await first.json() as { duplicate: boolean; record: { id: string; accountId: string } };
      assert.equal(firstData.duplicate, false);
      assert.equal(firstData.record.accountId, 'synthetic-account-a');

      const repeated = await fetch(`${baseUrl}/api/health-module/health-connect/import`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-account': 'synthetic-account-a' },
        body: JSON.stringify({ ...sample(), steps: 3456 }),
      });
      assert.equal(repeated.status, 200);
      const repeatedData = await repeated.json() as { duplicate: boolean; record: { id: string; steps: number } };
      assert.equal(repeatedData.duplicate, true);
      assert.equal(repeatedData.record.id, firstData.record.id);
      assert.equal(repeatedData.record.steps, 3456);
    });

    await withServer(dataDir, async (baseUrl) => {
      const denied = await fetch(`${baseUrl}/api/health-module/health-connect/import`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-account': 'synthetic-account-a' },
        body: JSON.stringify({ ...sample(), consent: false }),
      });
      assert.equal(denied.status, 400);
      const ownDashboard = await fetch(`${baseUrl}/api/health-module/dashboard`, { headers: { 'x-test-account': 'synthetic-account-a' } });
      const ownData = await ownDashboard.json() as { healthConnectImports: Array<{ steps: number; source: string }> };
      assert.equal(ownData.healthConnectImports.length, 1);
      assert.equal(ownData.healthConnectImports[0].steps, 3456);
      assert.equal(ownData.healthConnectImports[0].source, 'health_connect');

      const otherDashboard = await fetch(`${baseUrl}/api/health-module/dashboard`, { headers: { 'x-test-account': 'synthetic-account-b' } });
      const otherData = await otherDashboard.json() as { healthConnectImports: unknown[] };
      assert.deepEqual(otherData.healthConnectImports, []);

      const otherDelete = await fetch(`${baseUrl}/api/health-module/health-connect/imports`, {
        method: 'DELETE', headers: { 'x-test-account': 'synthetic-account-b' },
      });
      assert.equal(otherDelete.status, 200);
      assert.deepEqual(await otherDelete.json(), { ok: true, deleted: 0 });
      const ownerDelete = await fetch(`${baseUrl}/api/health-module/health-connect/imports`, {
        method: 'DELETE', headers: { 'x-test-account': 'synthetic-account-a' },
      });
      assert.deepEqual(await ownerDelete.json(), { ok: true, deleted: 1 });
    });
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Health Connect import rejects spoofed accounts, invalid metrics, and periods outside the allowed window', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meta-health-connect-invalid-'));
  try {
    await withServer(dataDir, async (baseUrl) => {
      const mismatchedAccount = await fetch(`${baseUrl}/api/health-module/health-connect/import`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-account': 'synthetic-account-a' },
        body: JSON.stringify({ ...sample(), accountId: 'synthetic-account-b' }),
      });
      assert.equal(mismatchedAccount.status, 403);

      const invalidMetric = await fetch(`${baseUrl}/api/health-module/health-connect/import`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-account': 'synthetic-account-a' },
        body: JSON.stringify({ ...sample(), steps: -1 }),
      });
      assert.equal(invalidMetric.status, 400);

      const invalidPeriod = await fetch(`${baseUrl}/api/health-module/health-connect/import`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-account': 'synthetic-account-a' },
        body: JSON.stringify({ ...sample(), windowStart: '2020-01-01T00:00:00Z' }),
      });
      assert.equal(invalidPeriod.status, 400);
    });
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
