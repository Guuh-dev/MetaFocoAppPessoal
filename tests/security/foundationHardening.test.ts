import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { Pool } from 'pg';
import { createMetaApp } from '../../server';
import type { PgPoolLike } from '../../server/mcp/pgBackend';
import {
  V3SchemaChecksumMismatchError,
  V3PostgresRepository,
  V3_VERSIONED_MIGRATIONS,
  computeV3MigrationChecksum,
} from '../../server/persistence/v3Schema';
import { IntegrationsEngine } from '../../server/integrations/engine';
import {
  InMemoryIntegrationStore,
  IntegrationVaultError,
  createIntegrationStore,
  decryptIntegrationCredentials,
  deriveIntegrationVaultKey,
  encryptIntegrationCredentials,
  resolveIntegrationVaultSecret,
  validateIntegrationVaultSecret,
} from '../../server/integrations/engineStore';
import type { IntegrationConnection } from '../../server/integrations/engineTypes';

const ACTIVE_KEY = 'mission1-active-integration-vault-key-0123456789abcdef';
const LEGACY_SECRET = 'legacy-google-session-secret-used-before-hardening';
const PG_URL = process.env.MCP_TEST_DATABASE_URL || process.env.DATABASE_URL;
const REPO_ROOT = process.cwd();

function assertLocalDatabase(rawUrl: string): void {
  const parsed = new URL(rawUrl);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname), 'test only accepts a local synthetic PostgreSQL');
}

function connectionFixture(overrides: Partial<IntegrationConnection> = {}): IntegrationConnection {
  const now = new Date().toISOString();
  return {
    accountId: 'owner-sub',
    provider: 'gmail',
    status: 'connected',
    authKind: 'oauth2',
    scopes: ['https://www.googleapis.com/auth/gmail.readonly'],
    credentials: { accessToken: 'access-token', refreshToken: 'refresh-token' },
    settings: {},
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function createVaultFakePool(initialRows: Array<Record<string, unknown>>) {
  const rows = new Map<string, Record<string, unknown>>();
  for (const row of initialRows) rows.set(`${String(row.account_id)}::${String(row.provider)}`, { ...row });
  const updates: Array<{ accountId: string; provider: string; previous: string; next: string }> = [];
  const pool = {
    async query(text: string, values: unknown[] = []) {
      const sql = text.replace(/\s+/g, ' ').trim();
      if (/^(CREATE|ALTER)/i.test(sql)) return { rows: [], rowCount: 0 };
      if (sql.startsWith('SELECT account_id, provider, credentials_encrypted FROM integration_connections')) {
        const list = [...rows.values()].map((row) => ({
          account_id: row.account_id,
          provider: row.provider,
          credentials_encrypted: row.credentials_encrypted,
        }));
        return { rows: list, rowCount: list.length };
      }
      if (sql.startsWith('UPDATE integration_connections SET credentials_encrypted')) {
        const [next, accountId, provider, previous] = values as [string, string, string, string];
        const row = rows.get(`${accountId}::${provider}`);
        if (!row || row.credentials_encrypted !== previous) return { rows: [], rowCount: 0 };
        row.credentials_encrypted = next;
        updates.push({ accountId, provider, previous, next });
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('SELECT * FROM integration_connections WHERE account_id = $1 AND provider = $2')) {
        const [accountId, provider] = values as [string, string];
        const row = rows.get(`${accountId}::${provider}`);
        return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
      }
      return { rows: [], rowCount: 0 };
    },
    async connect() {
      return { query: pool.query, release() {} };
    },
    async end() {},
  };
  return { pool: pool as unknown as PgPoolLike, rows, updates };
}

function storedConnectionRow(envelope: string): Record<string, unknown> {
  const now = new Date().toISOString();
  return {
    account_id: 'owner-sub',
    provider: 'gmail',
    status: 'connected',
    auth_kind: 'oauth2',
    external_account_id: null,
    external_account_label: 'owner@example.test',
    scopes_json: ['https://www.googleapis.com/auth/gmail.readonly'],
    credentials_encrypted: envelope,
    token_expires_at: null,
    settings_json: {},
    last_sync_at: null,
    last_error: null,
    last_error_code: null,
    created_at: now,
    updated_at: now,
  };
}

function createMigrationFakePool(
  seeded: Array<{ version: number; name: string; checksum: string }> = [],
) {
  const migrated = new Map<number, { version: number; name: string; checksum: string }>();
  for (const row of seeded) migrated.set(row.version, { ...row });
  const ddl: string[] = [];
  const pool = {
    async query(text: string, values: unknown[] = []) {
      const sql = text.replace(/\s+/g, ' ').trim();
      if (sql.includes('SELECT version, name, checksum FROM v3_schema_migrations')) {
        const rows = [...migrated.values()].sort((a, b) => a.version - b.version).map((row) => ({ ...row }));
        return { rows, rowCount: rows.length };
      }
      if (sql.includes('INSERT INTO v3_schema_migrations')) {
        const version = Number(values[0]);
        migrated.set(version, { version, name: String(values[1]), checksum: String(values[2]) });
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('UPDATE v3_schema_migrations')) {
        const version = Number(values[0]);
        migrated.set(version, { version, name: String(values[1]), checksum: String(values[2]) });
        return { rows: [], rowCount: 1 };
      }
      ddl.push(sql);
      return { rows: [], rowCount: 1 };
    },
    async connect() {
      return { query: pool.query, release() {} };
    },
    async end() {},
  };
  return { pool: pool as unknown as PgPoolLike, migrated, ddl };
}

function createHealthFakePool() {
  let down = false;
  const pool = {
    async query(text: string) {
      const sql = text.replace(/\s+/g, ' ').trim();
      if (/^SELECT 1 AS ok$/i.test(sql)) {
        if (down) throw Object.assign(new Error('database offline'), { code: 'ECONNREFUSED' });
        return { rows: [{ ok: 1 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    async connect() {
      return { query: pool.query, release() {} };
    },
    async end() {},
  };
  return {
    pool: pool as unknown as PgPoolLike,
    setDown(value: boolean) { down = value; },
  };
}

async function withTestApp(
  options: Parameters<typeof createMetaApp>[0],
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = await createMetaApp({
    enableViteDev: false,
    restoreWhatsApp: false,
    ...options,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No test address');
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    const disposeMcp = app.locals.disposeMcp as (() => Promise<void>) | undefined;
    if (disposeMcp) await disposeMcp();
    const disposeOwnerSession = app.locals.disposeOwnerSession as (() => Promise<void>) | undefined;
    if (disposeOwnerSession) await disposeOwnerSession();
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

test('vault key is dedicated: borrowed secrets are ignored and production without INTEGRATION_TOKEN_KEY fails closed', async () => {
  const borrowedEnv: NodeJS.ProcessEnv = {
    NODE_ENV: 'production',
    GOOGLE_OAUTH_SESSION_SECRET: 'borrowed-google-session-secret-0123456789',
    META_API_KEY: 'borrowed-meta-api-key-0123456789abcdef',
  };
  assert.equal(resolveIntegrationVaultSecret(borrowedEnv), '');
  assert.equal(validateIntegrationVaultSecret(''), 'missing');
  assert.equal(validateIntegrationVaultSecret('short-key'), 'invalid');
  assert.equal(validateIntegrationVaultSecret('<SET_IN_RENDER>'), 'invalid');
  assert.equal(validateIntegrationVaultSecret(ACTIVE_KEY), 'ok');

  const strict = createIntegrationStore({ env: borrowedEnv });
  assert.equal(strict.vaultReady, false);
  assert.equal(strict.persistent, false);
  assert.equal(strict.vaultIssue, 'INTEGRATION_TOKEN_KEY_MISSING');

  const connection = connectionFixture();
  await assert.rejects(
    () => strict.store.saveConnection(connection),
    (err: unknown) => err instanceof IntegrationVaultError && err.code === 'INTEGRATION_TOKEN_KEY_MISSING',
  );

  const engine = new IntegrationsEngine({ env: borrowedEnv });
  await assert.rejects(
    () => engine.init(),
    (err: unknown) => err instanceof IntegrationVaultError && err.code === 'INTEGRATION_TOKEN_KEY_MISSING',
  );
  assert.equal(engine.isReady(), false);

  const invalid = createIntegrationStore({ env: { NODE_ENV: 'development', INTEGRATION_TOKEN_KEY: 'too-short' } });
  assert.equal(invalid.vaultReady, false);
  assert.equal(invalid.vaultIssue, 'INTEGRATION_TOKEN_KEY_INVALID');

  const noKeyMemoryStore = new InMemoryIntegrationStore();
  await assert.rejects(
    () => noKeyMemoryStore.saveConnection(connection),
    (err: unknown) => err instanceof IntegrationVaultError && err.code === 'INTEGRATION_TOKEN_KEY_MISSING',
  );

  // Non-strict local in-memory usage may use a volatile key, and it is reported honestly.
  const local = createIntegrationStore({ env: { NODE_ENV: 'test' } });
  assert.equal(local.vaultReady, true);
  assert.equal(local.volatileVaultKey, true);
  await local.store.saveConnection(connection);
  assert.deepEqual((await local.store.getConnection('owner-sub', 'gmail'))?.credentials, connection.credentials);
});

test('production/staging with a valid vault key but no persistent database fails closed instead of using memory', async () => {
  for (const env of [
    { NODE_ENV: 'production', INTEGRATION_TOKEN_KEY: ACTIVE_KEY },
    { NODE_ENV: 'development', META_ENV: 'staging', INTEGRATION_TOKEN_KEY: ACTIVE_KEY },
  ] satisfies NodeJS.ProcessEnv[]) {
    const created = createIntegrationStore({ env });
    assert.equal(created.persistent, false);
    assert.equal(created.vaultReady, false);
    assert.equal(created.vaultIssue, 'INTEGRATION_STORAGE_REQUIRES_POSTGRES');

    const engine = new IntegrationsEngine({ env });
    assert.equal(engine.persistentStore, false);
    assert.equal(engine.vaultReady, false);
    await assert.rejects(
      () => engine.init(),
      (err: unknown) => err instanceof IntegrationVaultError && err.code === 'INTEGRATION_STORAGE_REQUIRES_POSTGRES',
    );
    assert.equal(engine.isReady(), false);
  }

  // Non-strict local usage with an explicit key may still use the in-memory store.
  const local = createIntegrationStore({ env: { NODE_ENV: 'test', INTEGRATION_TOKEN_KEY: ACTIVE_KEY } });
  assert.equal(local.persistent, false);
  assert.equal(local.vaultReady, true);
  assert.equal(local.vaultIssue, undefined);
});

test('vault migrates legacy envelopes only through explicit legacy keys and fails loudly without deleting ciphertext', async () => {
  const legacyEnvelope = encryptIntegrationCredentials(
    deriveIntegrationVaultKey(LEGACY_SECRET),
    'owner-sub',
    'gmail',
    connectionFixture().credentials!,
  );

  const migratedPool = createVaultFakePool([storedConnectionRow(legacyEnvelope)]);
  const migrated = createIntegrationStore({
    env: {
      NODE_ENV: 'production',
      INTEGRATION_TOKEN_KEY: ACTIVE_KEY,
      INTEGRATION_TOKEN_LEGACY_KEYS: LEGACY_SECRET,
    },
    pool: migratedPool.pool,
  });
  assert.equal(migrated.vaultReady, true);
  assert.equal(migrated.persistent, true);
  await migrated.store.init();
  assert.equal(migratedPool.updates.length, 1);
  const rotatedEnvelope = String(migratedPool.rows.get('owner-sub::gmail')?.credentials_encrypted);
  assert.notEqual(rotatedEnvelope, legacyEnvelope);
  assert.equal(
    decryptIntegrationCredentials(deriveIntegrationVaultKey(LEGACY_SECRET), 'owner-sub', 'gmail', rotatedEnvelope),
    undefined,
  );
  assert.deepEqual(
    decryptIntegrationCredentials(deriveIntegrationVaultKey(ACTIVE_KEY), 'owner-sub', 'gmail', rotatedEnvelope),
    connectionFixture().credentials,
  );
  const loaded = await migrated.store.getConnection('owner-sub', 'gmail');
  assert.deepEqual(loaded?.credentials, connectionFixture().credentials);

  const mismatchedPool = createVaultFakePool([storedConnectionRow(legacyEnvelope)]);
  const mismatched = createIntegrationStore({
    env: { NODE_ENV: 'production', INTEGRATION_TOKEN_KEY: ACTIVE_KEY },
    pool: mismatchedPool.pool,
  });
  await assert.rejects(
    () => mismatched.store.init(),
    (err: unknown) => err instanceof IntegrationVaultError && err.code === 'INTEGRATION_VAULT_KEY_MISMATCH',
  );
  assert.equal(mismatchedPool.updates.length, 0);
  assert.equal(mismatchedPool.rows.get('owner-sub::gmail')?.credentials_encrypted, legacyEnvelope);
});

test('versioned migrations cover 3 and 5, normalize the known legacy checksum, and reject unknown divergence before DDL', async () => {
  assert.deepEqual(V3_VERSIONED_MIGRATIONS.map((migration) => migration.version), [1, 2, 3, 4, 5, 6]);
  const migration3 = V3_VERSIONED_MIGRATIONS.find((migration) => migration.version === 3);
  assert.ok(migration3);
  assert.ok(migration3.legacyChecksums?.includes('333d194c4db32eca'));

  const fresh = createMigrationFakePool();
  const freshRepo = new V3PostgresRepository(fresh.pool);
  const first = await freshRepo.migrateVersioned();
  assert.deepEqual(first.appliedVersions, [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(first.normalizedVersions, []);
  assert.equal(first.currentVersion, 6);
  for (const migration of V3_VERSIONED_MIGRATIONS) {
    assert.equal(fresh.migrated.get(migration.version)?.checksum, computeV3MigrationChecksum(migration));
  }
  const second = await freshRepo.migrateVersioned();
  assert.deepEqual(second.appliedVersions, []);
  assert.deepEqual(second.normalizedVersions, []);

  const legacySeeded = V3_VERSIONED_MIGRATIONS
    // Emulates a database that predates versions 5 and 6 (legacy migration 3 checksum included).
    .filter((migration) => migration.version !== 3 && migration.version !== 5 && migration.version !== 6)
    .map((migration) => ({
      version: migration.version,
      name: migration.name,
      checksum: computeV3MigrationChecksum(migration),
    }));
  legacySeeded.push({ version: 3, name: 'v3_p6_p7_orion_intelligence_and_router', checksum: '333d194c4db32eca' });
  const legacy = createMigrationFakePool(legacySeeded);
  const legacyRepo = new V3PostgresRepository(legacy.pool);
  const legacyRun = await legacyRepo.migrateVersioned();
  assert.deepEqual(legacyRun.appliedVersions, [5, 6]);
  assert.deepEqual(legacyRun.normalizedVersions, [3]);
  assert.equal(legacy.migrated.get(3)?.checksum, computeV3MigrationChecksum(migration3));
  assert.ok(legacy.ddl.some((sql) => sql.includes('CREATE TABLE IF NOT EXISTS orion_usage_ledger')));
  assert.ok(legacy.ddl.some((sql) => sql.includes('CREATE TABLE IF NOT EXISTS integration_usage_reservations')));
  const legacySecond = await legacyRepo.migrateVersioned();
  assert.deepEqual(legacySecond.appliedVersions, []);
  assert.deepEqual(legacySecond.normalizedVersions, []);

  const diverged = createMigrationFakePool([
    { version: 1, name: V3_VERSIONED_MIGRATIONS[0].name, checksum: 'deadbeefdeadbeef' },
  ]);
  const divergedRepo = new V3PostgresRepository(diverged.pool);
  await assert.rejects(
    () => divergedRepo.migrateVersioned(),
    (err: unknown) => err instanceof V3SchemaChecksumMismatchError && err.version === 1,
  );
  assert.equal(diverged.ddl.length, 0);
});

test(
  'real PostgreSQL: empty schema migrates from source, is idempotent, and converges the legacy migration 3 checksum',
  { skip: !PG_URL },
  async () => {
    const rawUrl = PG_URL as string;
    assertLocalDatabase(rawUrl);
    const schema = `m1_schema_${crypto.randomBytes(5).toString('hex')}`;
    const admin = new Pool({ connectionString: rawUrl });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    const pool = new Pool({ connectionString: rawUrl, options: `-c search_path=${schema}` });
    try {
      const before = await pool.query(`SELECT tablename FROM pg_tables WHERE schemaname = $1`, [schema]);
      assert.equal(before.rowCount, 0);

      const repo = new V3PostgresRepository(pool as unknown as PgPoolLike);
      const first = await repo.migrateVersioned();
      assert.deepEqual(first.appliedVersions, [1, 2, 3, 4, 5, 6]);
      assert.equal(first.currentVersion, 6);

      const tablesRes = await pool.query<{ tablename: string }>(
        `SELECT tablename FROM pg_tables WHERE schemaname = $1`,
        [schema],
      );
      const tables = new Set(tablesRes.rows.map((row) => row.tablename));
      for (const name of [
        'v3_schema_migrations',
        'orion_budget_limits',
        'orion_memories_v3',
        'orion_memory_preferences',
        'orion_usage_ledger',
        'integration_connections',
        'integration_items',
        'integration_actions',
        'v3_domain_records',
        'integration_usage_reservations',
      ]) {
        assert.equal(tables.has(name), true, `missing table ${name}`);
      }
      const domainIndex = await pool.query(
        `SELECT 1 FROM pg_indexes WHERE schemaname = $1 AND indexname = 'idx_v3_domain_records_account_domain_updated'`,
        [schema],
      );
      assert.equal(domainIndex.rowCount, 1);

      const applied = await pool.query<{ version: number; checksum: string }>(
        `SELECT version, checksum FROM v3_schema_migrations ORDER BY version`,
      );
      assert.deepEqual(applied.rows.map((row) => Number(row.version)), [1, 2, 3, 4, 5, 6]);
      for (const migration of V3_VERSIONED_MIGRATIONS) {
        assert.equal(
          applied.rows.find((row) => Number(row.version) === migration.version)?.checksum,
          computeV3MigrationChecksum(migration),
        );
      }

      const second = await repo.migrateVersioned();
      assert.deepEqual(second.appliedVersions, []);
      assert.deepEqual(second.normalizedVersions, []);

      await pool.query(`UPDATE v3_schema_migrations SET checksum = '333d194c4db32eca' WHERE version = 3`);
      await pool.query(`DROP TABLE orion_usage_ledger`);
      const third = await repo.migrateVersioned();
      assert.deepEqual(third.appliedVersions, []);
      assert.deepEqual(third.normalizedVersions, [3]);
      const restored = await pool.query(`SELECT to_regclass('orion_usage_ledger') AS table_name`);
      assert.ok(restored.rows[0]?.table_name);
      const normalizedChecksum = await pool.query<{ checksum: string }>(
        `SELECT checksum FROM v3_schema_migrations WHERE version = 3`,
      );
      assert.equal(normalizedChecksum.rows[0]?.checksum, computeV3MigrationChecksum(V3_VERSIONED_MIGRATIONS[2]));

      await pool.query(`UPDATE v3_schema_migrations SET checksum = 'deadbeefdeadbeef' WHERE version = 1`);
      await assert.rejects(
        () => repo.migrateVersioned(),
        (err: unknown) => err instanceof V3SchemaChecksumMismatchError && err.version === 1,
      );
    } finally {
      await pool.end().catch(() => {});
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => {});
      await admin.end().catch(() => {});
    }
  },
);

test('health is 503 on boot bridge failure, 503 when the bridge becomes unreachable later, and 503 without the vault key', async () => {
  const failingPool: PgPoolLike = {
    async query() { throw Object.assign(new Error('postgres unavailable'), { code: 'ECONNREFUSED' }); },
    async connect() { throw Object.assign(new Error('postgres unavailable'), { code: 'ECONNREFUSED' }); },
    async end() {},
  };
  await withTestApp({
    env: {
      NODE_ENV: 'production',
      META_API_KEY: 'm1-production-api-key-0123456789abcdef',
      INTEGRATION_TOKEN_KEY: ACTIVE_KEY,
    },
    mcpInMemory: true,
    v3PgPool: failingPool,
  }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 503);
    const body = await res.json() as Record<string, unknown>;
    assert.equal(body.ok, false);
    assert.equal(body.status, 'unhealthy');
    assert.equal(body.v3CorePostgresReady, false);
    assert.equal(body.v3UnifiedBridgeReady, false);
    assert.equal(body.v3UnifiedBridgeReachable, false);
    assert.ok(Array.isArray(body.unhealthyReasons));
    assert.ok((body.unhealthyReasons as string[]).includes('V3_CORE_STORAGE_UNAVAILABLE'));
    assert.ok((body.unhealthyReasons as string[]).includes('V3_UNIFIED_BRIDGE_UNAVAILABLE'));
    assert.ok((body.unhealthyReasons as string[]).includes('INTEGRATIONS_STORAGE_UNAVAILABLE'));
    assert.equal((await fetch(`${baseUrl}/healthz`)).status, 503);
  });

  const healthPool = createHealthFakePool();
  await withTestApp({
    env: {
      NODE_ENV: 'production',
      META_API_KEY: 'm1-production-api-key-0123456789abcdef',
      INTEGRATION_TOKEN_KEY: ACTIVE_KEY,
    },
    mcpInMemory: true,
    v3PgPool: healthPool.pool,
  }, async (baseUrl) => {
    const healthyRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthyRes.status, 200);
    const healthy = await healthyRes.json() as Record<string, unknown>;
    assert.equal(healthy.ok, true);
    assert.equal(healthy.status, 'ok');
    assert.equal(healthy.v3CorePostgresReady, true);
    assert.equal(healthy.v3UnifiedBridgeReady, true);
    assert.equal(healthy.v3UnifiedBridgeReachable, true);
    assert.equal(healthy.integrationsStorageReady, true);
    assert.equal(healthy.integrationsVaultReady, true);
    assert.deepEqual(healthy.unhealthyReasons, []);

    healthPool.setDown(true);
    const downRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(downRes.status, 503);
    const down = await downRes.json() as Record<string, unknown>;
    assert.equal(down.ok, false);
    assert.equal(down.status, 'unhealthy');
    assert.equal(down.v3UnifiedBridgeReachable, false);
    assert.deepEqual(down.unhealthyReasons, ['V3_UNIFIED_BRIDGE_UNREACHABLE']);
    healthPool.setDown(false);
  });

  const noVaultPool = createHealthFakePool();
  const apiKey = 'm1-production-api-key-0123456789abcdef';
  await withTestApp({
    env: { NODE_ENV: 'production', META_API_KEY: apiKey },
    mcpInMemory: true,
    v3PgPool: noVaultPool.pool,
  }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 503);
    const body = await res.json() as Record<string, unknown>;
    assert.equal(body.ok, false);
    assert.equal(body.integrationsStorageReady, false);
    assert.equal(body.integrationsVaultReady, false);
    assert.deepEqual(body.unhealthyReasons, ['INTEGRATIONS_STORAGE_UNAVAILABLE']);

    const overview = await fetch(`${baseUrl}/api/integrations/overview`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    assert.equal(overview.status, 503);
    const overviewBody = await overview.json() as { code?: string };
    assert.equal(overviewBody.code, 'INTEGRATIONS_UNAVAILABLE');
  });
});

test('CI, Docker, staging blueprint, and preflight stay aligned with the hardened foundation', () => {
  const ci = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');
  const security = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/security.yml'), 'utf8');
  const dockerfile = fs.readFileSync(path.join(REPO_ROOT, 'Dockerfile'), 'utf8');
  const staging = fs.readFileSync(path.join(REPO_ROOT, 'render.staging.yaml'), 'utf8');
  const preflight = fs.readFileSync(path.join(REPO_ROOT, 'scripts/p29-preflight.mjs'), 'utf8');

  assert.match(ci, /recovery\/\*\*/);
  assert.match(security, /recovery\/\*\*/);
  assert.match(dockerfile, /bun install --frozen-lockfile/);
  assert.match(dockerfile, /bun install --frozen-lockfile --production/);
  assert.doesNotMatch(dockerfile, /npm install/);
  assert.match(staging, /key: INTEGRATION_TOKEN_KEY/);
  assert.match(staging, /key: TAVILY_INTEGRATION_API_KEY/);
  assert.match(staging, /key: GITHUB_INTEGRATION_TOKEN/);
  assert.match(staging, /key: WHATSAPP_CLOUD_ACCESS_TOKEN/);
  assert.match(preflight, /'INTEGRATION_TOKEN_KEY'/);
});
