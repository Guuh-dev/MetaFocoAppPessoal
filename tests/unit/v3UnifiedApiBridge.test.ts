import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import pg from 'pg';
import {
  DomainRevisionConflictError,
  InvalidUnifiedDomainError,
  ProductionPersistenceRequiredError,
  V3UnifiedApiBridge,
  V3_UNIFIED_DOMAINS,
  assertPersistenceConfig,
  assertValidUnifiedDomain,
  type V3UnifiedDomain,
} from '../../server/persistence/v3UnifiedApiBridge.ts';
import type { PgPoolLike } from '../../server/mcp/pgBackend.ts';

// Opt-in for PG16 tests. Uses an isolated random schema inside local meta_mcp_test database.
const url = process.env.MCP_TEST_DATABASE_URL;

function assertLocalSyntheticDatabase(rawUrl: string): void {
  const connection = new URL(rawUrl);
  assert.ok(
    ['localhost', '127.0.0.1', '[::1]'].includes(connection.hostname),
    'only a local synthetic database is permitted',
  );
  assert.equal(connection.pathname, '/meta_mcp_test', 'dedicated synthetic database required');
}

async function withIsolatedBridge(
  fn: (ctx: { bridge: V3UnifiedApiBridge; pool: pg.Pool; schema: string }) => Promise<void>,
): Promise<void> {
  assertLocalSyntheticDatabase(url!);
  const schema = `v3_bridge_test_${crypto.randomBytes(8).toString('hex')}`;
  const admin = new pg.Pool({ connectionString: url });
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` });
  try {
    const bridge = V3UnifiedApiBridge.fromEnv({
      pool: pool as unknown as PgPoolLike,
      ownsPool: false,
    });
    await bridge.migrate();
    await fn({ bridge, pool, schema });
  } finally {
    await pool.end();
    try {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      await admin.end();
    }
  }
}

test('v3UnifiedApiBridge: fail-closed when NODE_ENV=production lacks DATABASE_URL', () => {
  assert.throws(
    () => assertPersistenceConfig({ NODE_ENV: 'production' }),
    (err: unknown) => {
      assert.ok(err instanceof ProductionPersistenceRequiredError);
      assert.equal(err.code, 'PRODUCTION_DATABASE_URL_REQUIRED');
      return true;
    },
  );

  assert.throws(
    () => assertPersistenceConfig({ NODE_ENV: 'production', DATABASE_URL: '   ' }),
    (err: unknown) => err instanceof ProductionPersistenceRequiredError,
  );

  assert.throws(
    () => V3UnifiedApiBridge.fromEnv({ env: { NODE_ENV: 'production' } }),
    (err: unknown) => err instanceof ProductionPersistenceRequiredError,
  );

  const nonProd = assertPersistenceConfig({ NODE_ENV: 'development' });
  assert.equal(nonProd.mode, 'unconfigured_non_production');
  assert.equal(nonProd.isProduction, false);

  const prodWithUrl = assertPersistenceConfig({
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/metafoco',
  });
  assert.equal(prodWithUrl.mode, 'postgres');
  assert.equal(prodWithUrl.isProduction, true);
});

test('v3UnifiedApiBridge: rejects unsupported domains and wildcard accountIds', () => {
  for (const domain of V3_UNIFIED_DOMAINS) {
    assert.equal(assertValidUnifiedDomain(domain), domain);
  }

  assert.throws(
    () => assertValidUnifiedDomain('unknown_domain'),
    (err: unknown) => {
      assert.ok(err instanceof InvalidUnifiedDomainError);
      assert.equal(err.code, 'INVALID_UNIFIED_DOMAIN');
      return true;
    },
  );
});

test('v3UnifiedApiBridge: PG16 round-trip across all 8 unified domains', { skip: !url }, async () => {
  await withIsolatedBridge(async ({ bridge }) => {
    const samplePayloads: Record<V3UnifiedDomain, Record<string, unknown>> = {
      finance: { balanceCents: 125000, currency: 'BRL', txCount: 4 },
      study: { decks: 3, streakDays: 12 },
      dev: { repos: ['MetaFocoAppPessoal'], openIssues: 2 },
      business: { leads: 5, activeDeals: 2 },
      health: { workoutsThisWeek: 4, waterMl: 2200 },
      objectives: { activeGoals: 3, focusHours: 6 },
      rpg: { level: 7, xp: 1450 },
      discovery: { savedQueries: 2, topics: ['pg16', 'mcp'] },
    };

    for (const domain of V3_UNIFIED_DOMAINS) {
      const saved = await bridge.saveDomainSnapshot({
        accountId: 'acc-owner',
        domain,
        state: samplePayloads[domain],
        expectedRevision: 0,
      });
      assert.equal(saved.domain, domain);
      assert.equal(saved.revision, 1);
      assert.deepEqual(saved.payload, samplePayloads[domain]);

      const fetched = await bridge.getDomainSnapshot({
        accountId: 'acc-owner',
        domain,
      });
      assert.ok(fetched);
      assert.equal(fetched.revision, 1);
      assert.deepEqual(fetched.payload, samplePayloads[domain]);
    }

    // Update one domain with valid revision check
    const updated = await bridge.saveDomainSnapshot({
      accountId: 'acc-owner',
      domain: 'finance',
      state: { balanceCents: 150000, currency: 'BRL', txCount: 5 },
      expectedRevision: 1,
    });
    assert.equal(updated.revision, 2);

    // Reject stale revision
    await assert.rejects(
      () =>
        bridge.saveDomainSnapshot({
          accountId: 'acc-owner',
          domain: 'finance',
          state: { balanceCents: 999999, currency: 'BRL', txCount: 1 },
          expectedRevision: 1,
        }),
      (err: unknown) => {
        assert.ok(err instanceof DomainRevisionConflictError);
        assert.equal(err.expectedRevision, 1);
        assert.equal(err.actualRevision, 2);
        return true;
      },
    );

    // Delete individual record and confirm absence
    await bridge.saveRecord({
      accountId: 'acc-owner',
      domain: 'study',
      recordId: 'card-1',
      payload: { front: 'ACID', back: 'Atomicity, Consistency, Isolation, Durability' },
      expectedRevision: 0,
    });
    const deleted = await bridge.deleteRecord({
      accountId: 'acc-owner',
      domain: 'study',
      recordId: 'card-1',
      expectedRevision: 1,
    });
    assert.equal(deleted, true);
    const missing = await bridge.getRecord({
      accountId: 'acc-owner',
      domain: 'study',
      recordId: 'card-1',
    });
    assert.equal(missing, null);
  });
});

test('v3UnifiedApiBridge: enforces strict cross-account isolation on PG16', { skip: !url }, async () => {
  await withIsolatedBridge(async ({ bridge }) => {
    await bridge.saveRecord({
      accountId: 'acc-alice',
      domain: 'finance',
      recordId: 'wallet-main',
      payload: { owner: 'Alice', amountCents: 50000 },
      expectedRevision: 0,
    });
    await bridge.saveRecord({
      accountId: 'acc-bob',
      domain: 'finance',
      recordId: 'wallet-main',
      payload: { owner: 'Bob', amountCents: 12000 },
      expectedRevision: 0,
    });

    const aliceList = await bridge.listRecords({ accountId: 'acc-alice', domain: 'finance' });
    const bobList = await bridge.listRecords({ accountId: 'acc-bob', domain: 'finance' });
    assert.equal(aliceList.length, 1);
    assert.equal(bobList.length, 1);
    assert.deepEqual(aliceList[0].payload, { owner: 'Alice', amountCents: 50000 });
    assert.deepEqual(bobList[0].payload, { owner: 'Bob', amountCents: 12000 });

    // Reject wildcard account scope
    await assert.rejects(() =>
      bridge.listRecords({ accountId: '*', domain: 'finance' }),
    );
    await assert.rejects(() =>
      bridge.listRecords({ accountId: '   ', domain: 'finance' }),
    );

    // Deleting Bob's record must not touch Alice's record
    assert.equal(
      await bridge.deleteRecord({
        accountId: 'acc-bob',
        domain: 'finance',
        recordId: 'wallet-main',
      }),
      true,
    );
    assert.equal(
      await bridge.getRecord({ accountId: 'acc-bob', domain: 'finance', recordId: 'wallet-main' }),
      null,
    );
    const aliceStillThere = await bridge.getRecord({
      accountId: 'acc-alice',
      domain: 'finance',
      recordId: 'wallet-main',
    });
    assert.ok(aliceStillThere);
    assert.deepEqual(aliceStillThere.payload, { owner: 'Alice', amountCents: 50000 });
  });
});
