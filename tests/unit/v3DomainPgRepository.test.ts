import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import pg from 'pg';
import {
  DomainRevisionConflictError,
  V3DomainPgRepository,
} from '../../server/persistence/v3DomainPgRepository.ts';
import type { PgPoolLike } from '../../server/mcp/pgBackend.ts';

// Opt-in only. Uses an isolated random schema inside local meta_mcp_test database.
const url = process.env.MCP_TEST_DATABASE_URL;

function assertLocalSyntheticDatabase(rawUrl: string): void {
  const connection = new URL(rawUrl);
  assert.ok(
    ['localhost', '127.0.0.1', '[::1]'].includes(connection.hostname),
    'only a local synthetic database is permitted',
  );
  assert.equal(connection.pathname, '/meta_mcp_test', 'dedicated synthetic database required');
}

async function withIsolatedPgRepo(
  fn: (ctx: { repo: V3DomainPgRepository; pool: pg.Pool; schema: string }) => Promise<void>,
): Promise<void> {
  assertLocalSyntheticDatabase(url!);
  const schema = `v3_domain_test_${crypto.randomBytes(8).toString('hex')}`;
  const admin = new pg.Pool({ connectionString: url });
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` });
  try {
    const repo = new V3DomainPgRepository(pool as unknown as PgPoolLike);
    await repo.migrate();
    await fn({ repo, pool, schema });
  } finally {
    await pool.end();
    try {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      await admin.end();
    }
  }
}

test('v3DomainPgRepository: migrate is idempotent and creates table + index', { skip: !url }, async () => {
  await withIsolatedPgRepo(async ({ repo, pool, schema }) => {
    assert.equal(repo.isMigrated(), true);
    // Run migrate a second time to verify idempotency
    await repo.migrate();

    const tables = await pool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = $1 AND table_name = 'v3_domain_records'`,
      [schema],
    );
    assert.equal(tables.rows.length, 1);

    const indexes = await pool.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes
       WHERE schemaname = $1 AND tablename = 'v3_domain_records'`,
      [schema],
    );
    assert.ok(
      indexes.rows.some((r) => r.indexname === 'idx_v3_domain_records_account_domain_updated'),
      'expected lookup index to exist',
    );
  });
});

test('v3DomainPgRepository: save, list, update, delete round-trip', { skip: !url }, async () => {
  await withIsolatedPgRepo(async ({ repo }) => {
    const saved1 = await repo.saveRecord({
      accountId: 'acc-1',
      domain: 'finance',
      recordId: 'tx-100',
      payload: { amountCents: 25000, description: 'Curso PG16', kind: 'expense' },
      expectedRevision: 0,
    });
    assert.equal(saved1.revision, 1);
    assert.equal(saved1.accountId, 'acc-1');
    assert.equal(saved1.domain, 'finance');
    assert.equal(saved1.recordId, 'tx-100');
    assert.deepEqual(saved1.payload, {
      amountCents: 25000,
      description: 'Curso PG16',
      kind: 'expense',
    });

    const saved2 = await repo.saveRecord({
      accountId: 'acc-1',
      domain: 'finance',
      recordId: 'tx-100',
      payload: { amountCents: 30000, description: 'Curso PG16 (ajustado)', kind: 'expense' },
      expectedRevision: 1,
    });
    assert.equal(saved2.revision, 2);

    const listed = await repo.listRecords({ accountId: 'acc-1', domain: 'finance' });
    assert.equal(listed.length, 1);
    assert.equal(listed[0].revision, 2);
    assert.equal((listed[0].payload as { amountCents: number }).amountCents, 30000);

    const deleted = await repo.deleteRecord({
      accountId: 'acc-1',
      domain: 'finance',
      recordId: 'tx-100',
    });
    assert.equal(deleted, true);

    const deletedAgain = await repo.deleteRecord({
      accountId: 'acc-1',
      domain: 'finance',
      recordId: 'tx-100',
    });
    assert.equal(deletedAgain, false);

    const afterDelete = await repo.listRecords({ accountId: 'acc-1', domain: 'finance' });
    assert.equal(afterDelete.length, 0);
  });
});

test('v3DomainPgRepository: enforces account and domain isolation', { skip: !url }, async () => {
  await withIsolatedPgRepo(async ({ repo }) => {
    await repo.saveRecord({
      accountId: 'acc-alpha',
      domain: 'study',
      recordId: 'rec-shared',
      payload: { topic: 'PostgreSQL internals' },
    });
    await repo.saveRecord({
      accountId: 'acc-beta',
      domain: 'study',
      recordId: 'rec-shared',
      payload: { topic: 'TypeScript type system' },
    });
    await repo.saveRecord({
      accountId: 'acc-alpha',
      domain: 'dev',
      recordId: 'rec-shared',
      payload: { repo: 'metafoco' },
    });

    const alphaStudy = await repo.listRecords({ accountId: 'acc-alpha', domain: 'study' });
    assert.equal(alphaStudy.length, 1);
    assert.deepEqual(alphaStudy[0].payload, { topic: 'PostgreSQL internals' });

    const betaStudy = await repo.listRecords({ accountId: 'acc-beta', domain: 'study' });
    assert.equal(betaStudy.length, 1);
    assert.deepEqual(betaStudy[0].payload, { topic: 'TypeScript type system' });

    // Deleting from acc-beta must not affect acc-alpha
    assert.equal(
      await repo.deleteRecord({ accountId: 'acc-beta', domain: 'study', recordId: 'rec-shared' }),
      true,
    );
    assert.equal((await repo.listRecords({ accountId: 'acc-alpha', domain: 'study' })).length, 1);
    assert.equal((await repo.listRecords({ accountId: 'acc-alpha', domain: 'dev' })).length, 1);
  });
});

test('v3DomainPgRepository: rejects stale revision conflicts on save and delete', { skip: !url }, async () => {
  await withIsolatedPgRepo(async ({ repo }) => {
    await repo.saveRecord({
      accountId: 'acc-1',
      domain: 'business',
      recordId: 'deal-1',
      payload: { stage: 'lead' },
      expectedRevision: 0,
    });

    // Duplicate insert with expectedRevision: 0 must conflict
    await assert.rejects(
      () =>
        repo.saveRecord({
          accountId: 'acc-1',
          domain: 'business',
          recordId: 'deal-1',
          payload: { stage: 'duplicate' },
          expectedRevision: 0,
        }),
      (err: unknown) => {
        assert.ok(err instanceof DomainRevisionConflictError);
        assert.equal(err.expectedRevision, 0);
        assert.equal(err.actualRevision, 1);
        return true;
      },
    );

    // Concurrent updates with expectedRevision: 1 -> exactly one wins
    const results = await Promise.allSettled([
      repo.saveRecord({
        accountId: 'acc-1',
        domain: 'business',
        recordId: 'deal-1',
        payload: { stage: 'proposal' },
        expectedRevision: 1,
      }),
      repo.saveRecord({
        accountId: 'acc-1',
        domain: 'business',
        recordId: 'deal-1',
        payload: { stage: 'qualified' },
        expectedRevision: 1,
      }),
    ]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    assert.ok(rejected.reason instanceof DomainRevisionConflictError);
    assert.equal(rejected.reason.actualRevision, 2);

    // Delete with stale revision must conflict and keep record intact
    await assert.rejects(
      () =>
        repo.deleteRecord({
          accountId: 'acc-1',
          domain: 'business',
          recordId: 'deal-1',
          expectedRevision: 1,
        }),
      (err: unknown) => {
        assert.ok(err instanceof DomainRevisionConflictError);
        assert.equal(err.actualRevision, 2);
        return true;
      },
    );
    const stillThere = await repo.getRecord({
      accountId: 'acc-1',
      domain: 'business',
      recordId: 'deal-1',
    });
    assert.equal(stillThere?.revision, 2);
  });
});

test('v3DomainPgRepository: dryRunJsonImport validates and diffs without mutating DB', { skip: !url }, async () => {
  await withIsolatedPgRepo(async ({ repo }) => {
    await repo.saveRecord({
      accountId: 'acc-1',
      domain: 'finance',
      recordId: 'tx-existing',
      payload: { amount: 100, note: 'orig' },
    });
    await repo.saveRecord({
      accountId: 'acc-1',
      domain: 'finance',
      recordId: 'tx-same',
      payload: { b: 2, a: 1 },
    });
    await repo.saveRecord({
      accountId: 'acc-1',
      domain: 'finance',
      recordId: 'tx-conflict',
      payload: { amount: 50 },
    });

    const report = await repo.dryRunJsonImport({
      accountId: 'acc-1',
      domain: 'finance',
      records: [
        { recordId: 'tx-new', payload: { amount: 75 } },
        { recordId: 'tx-existing', payload: { amount: 150, note: 'updated' }, expectedRevision: 1 },
        { recordId: 'tx-same', payload: { a: 1, b: 2 } },
        { recordId: 'tx-conflict', payload: { amount: 99 }, expectedRevision: 9 },
        { recordId: '', payload: { bad: true } },
        { recordId: 'tx-new', payload: { duplicate: true } },
        { recordId: 'tx-bad-payload', payload: null },
      ],
    });

    assert.equal(report.dryRun, true);
    assert.equal(report.total, 7);
    assert.equal(report.valid, 4);
    assert.equal(report.invalid, 3);
    assert.equal(report.toInsert, 1);
    assert.equal(report.toUpdate, 1);
    assert.equal(report.unchanged, 1);
    assert.equal(report.conflicts, 1);

    // Ensure DB was NOT mutated by dry-run
    const allRows = await repo.listRecords({ accountId: 'acc-1', domain: 'finance' });
    assert.equal(allRows.length, 3);
    const existing = await repo.getRecord({
      accountId: 'acc-1',
      domain: 'finance',
      recordId: 'tx-existing',
    });
    assert.equal(existing?.revision, 1);
    assert.deepEqual(existing?.payload, { amount: 100, note: 'orig' });
  });
});
