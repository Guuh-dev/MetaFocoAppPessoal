import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { createMetaApp } from '../../server.ts';
import { createMcpSubsystem } from '../../server/mcp/index.ts';
import {
  McpPostgresBackend,
  resolvePgSslConfig,
  type PgClientLike,
  type PgPoolLike,
  type PgQueryResult,
} from '../../server/mcp/pgBackend.ts';
import { McpStore, resolveDefaultMcpDataDir } from '../../server/mcp/store.ts';
import { ALL_MCP_SCOPES } from '../../server/mcp/types.ts';
import { McpTokenService, hashMcpToken } from '../../server/mcp/tokenService.ts';
import { McpPolicyEngine } from '../../server/mcp/policyEngine.ts';
import { McpApprovalQueue } from '../../server/mcp/approvalQueue.ts';

test('an unconfirmed PostgreSQL write rejects flush and blocks later snapshots', async () => {
  let rejectWrite!: (error: Error) => void;
  let writes = 0;
  const backend = {
    saveSnapshot: async () => {
      writes += 1;
      await new Promise<void>((_resolve, reject) => { rejectWrite = reject; });
    },
  } as unknown as McpPostgresBackend;
  const store = new McpStore({ pgBackend: backend });

  store.update((draft) => { draft.workspace.coins = 1; });
  store.update((draft) => { draft.workspace.coins = 2; });
  await Promise.resolve();
  const failure = new Error('connection lost during COMMIT');
  rejectWrite(failure);

  await assert.rejects(store.flush(), { name: 'McpPersistenceError' });
  assert.equal(store.getLastPersistError(), failure);
  assert.equal(store.getWorkspace().coins, 2);
  assert.equal(writes, 1);

  store.update((draft) => { draft.workspace.coins = 3; });
  await assert.rejects(store.flush(), { name: 'McpPersistenceError' });
  assert.equal(store.getWorkspace().coins, 3);
  assert.equal(writes, 1);
});

test('queued PostgreSQL snapshots are persisted in order before flush resolves', async () => {
  const persisted: number[] = [];
  const backend = {
    saveSnapshot: async (snapshot: { workspace: { coins: number } }) => {
      persisted.push(snapshot.workspace.coins);
    },
  } as unknown as McpPostgresBackend;
  const store = new McpStore({ pgBackend: backend });
  store.update((draft) => { draft.workspace.coins = 1; });
  store.update((draft) => { draft.workspace.coins = 2; });

  await store.flush();
  assert.deepEqual(persisted, [1, 2]);
});

interface RecordedQuery {
  text: string;
  values?: unknown[];
}

/**
 * Deterministic in-memory PostgreSQL pool fake implementing the exact 5 MCP tables:
 * mcp_tokens, mcp_policies, mcp_approvals, mcp_logs, mcp_state.
 */
class FakePostgresPool implements PgPoolLike {
  public readonly queries: RecordedQuery[] = [];
  public readonly tables = {
    mcp_tokens: new Map<string, Record<string, unknown>>(),
    mcp_policies: new Map<string, Record<string, unknown>>(),
    mcp_approvals: new Map<string, Record<string, unknown>>(),
    mcp_logs: new Map<string, Record<string, unknown>>(),
    mcp_state: new Map<string, Record<string, unknown>>(),
  };
  public readonly createdTables = new Set<string>();
  public closed = false;
  public failWrites = false;
  public revision = 0;

  public async query<Row = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<PgQueryResult<Row>> {
    const normalized = text.replace(/\s+/g, ' ').trim();
    this.queries.push({ text: normalized, values });

    if (this.failWrites && normalized === 'BEGIN') throw new Error('simulated disconnect');

    if (normalized === 'BEGIN' || normalized === 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' || normalized === 'COMMIT' || normalized === 'ROLLBACK') {
      return { rows: [], rowCount: 0 };
    }

    // Minimal V3 schema/runtime responses so the server health check runs against this same pool.
    if (/^SELECT 1 AS ok$/i.test(normalized)) {
      return { rows: [{ ok: 1 } as Row], rowCount: 1 };
    }
    if (/^(INSERT INTO|UPDATE) (v3_schema_migrations|mcp_idempotency_keys)/i.test(normalized)) {
      return { rows: [], rowCount: 1 };
    }
    if (/^DELETE FROM mcp_idempotency_keys/i.test(normalized)) {
      return { rows: [], rowCount: 0 };
    }
    if (/^SELECT .* FROM (v3_schema_migrations|orion_token_usage_daily|automation_rules|automation_runs|automation_control|automation_notifications|integration_connections|mcp_idempotency_keys)\b/i.test(normalized)) {
      return { rows: [], rowCount: 0 };
    }

    if (/^INSERT INTO mcp_snapshot_revision/i.test(normalized)) {
      return { rows: [], rowCount: 0 };
    }
    if (/^SELECT revision::text AS revision FROM mcp_snapshot_revision/i.test(normalized)) {
      return { rows: [{ revision: String(this.revision) } as Row], rowCount: 1 };
    }
    if (/^UPDATE mcp_snapshot_revision SET revision/i.test(normalized)) {
      if (String(this.revision) !== String(values?.[0])) return { rows: [], rowCount: 0 };
      this.revision += 1;
      return { rows: [{ revision: String(this.revision) } as Row], rowCount: 1 };
    }

    const createMatch = normalized.match(/^CREATE TABLE IF NOT EXISTS (\w+)/i);
    if (createMatch) {
      this.createdTables.add(createMatch[1]);
      return { rows: [], rowCount: 0 };
    }

    if (/^(ALTER TABLE|CREATE INDEX IF NOT EXISTS)/i.test(normalized)) {
      return { rows: [], rowCount: 0 };
    }

    // SELECTs
    if (/^SELECT .* FROM mcp_tokens/i.test(normalized)) {
      const rows = Array.from(this.tables.mcp_tokens.values()).sort((a, b) =>
        String(b.created_at || '').localeCompare(String(a.created_at || '')),
      );
      return { rows: rows as Row[], rowCount: rows.length };
    }
    if (/^SELECT .* FROM mcp_policies/i.test(normalized)) {
      const rows = Array.from(this.tables.mcp_policies.values());
      return { rows: rows as Row[], rowCount: rows.length };
    }
    if (/^SELECT .* FROM mcp_approvals/i.test(normalized)) {
      const rows = Array.from(this.tables.mcp_approvals.values()).sort((a, b) =>
        String(b.created_at || '').localeCompare(String(a.created_at || '')),
      );
      return { rows: rows as Row[], rowCount: rows.length };
    }
    if (/^SELECT .* FROM mcp_logs/i.test(normalized)) {
      const rows = Array.from(this.tables.mcp_logs.values()).sort((a, b) =>
        String(b.created_at || '').localeCompare(String(a.created_at || '')),
      );
      return { rows: rows as Row[], rowCount: rows.length };
    }
    if (/^SELECT .* FROM mcp_state/i.test(normalized)) {
      const rows = Array.from(this.tables.mcp_state.values());
      return { rows: rows as Row[], rowCount: rows.length };
    }

    // INSERT / UPSERTs
    if (/^INSERT INTO mcp_tokens/i.test(normalized) && values) {
      const [id, label, prefix, token_hash, scopes, expires_at, last_used_at, revoked_at, created_at] =
        values;
      this.tables.mcp_tokens.set(String(id), {
        id,
        label,
        prefix,
        token_hash,
        scopes: typeof scopes === 'string' ? JSON.parse(scopes) : scopes,
        expires_at,
        last_used_at,
        revoked_at,
        created_at,
      });
      return { rows: [], rowCount: 1 };
    }

    if (/^INSERT INTO mcp_policies/i.test(normalized) && values) {
      const [domain, policy, updated_at] = values;
      this.tables.mcp_policies.set(String(domain), { domain, policy, updated_at });
      return { rows: [], rowCount: 1 };
    }

    if (/^INSERT INTO mcp_approvals/i.test(normalized) && values) {
      const [
        id,
        client_label,
        tool_name,
        args_json,
        summary,
        status,
        result_json,
        created_at,
        expires_at,
        resolved_at,
      ] = values;
      this.tables.mcp_approvals.set(String(id), {
        id,
        client_label,
        tool_name,
        args_json: typeof args_json === 'string' ? JSON.parse(args_json) : args_json,
        summary,
        status,
        result_json: typeof result_json === 'string' ? JSON.parse(result_json) : result_json,
        created_at,
        expires_at,
        resolved_at,
      });
      return { rows: [], rowCount: 1 };
    }

    if (/^INSERT INTO mcp_logs/i.test(normalized) && values) {
      const [id, client_label, tool_name, status, receipt_id, payload_json, created_at] = values;
      this.tables.mcp_logs.set(String(id), {
        id,
        client_label,
        tool_name,
        status,
        receipt_id,
        payload_json: typeof payload_json === 'string' ? JSON.parse(payload_json) : payload_json,
        created_at,
      });
      return { rows: [], rowCount: 1 };
    }

    if (/^INSERT INTO mcp_state/i.test(normalized) && values) {
      const [key, payload_json, updated_at] = values;
      this.tables.mcp_state.set(String(key), {
        key,
        payload_json: typeof payload_json === 'string' ? JSON.parse(payload_json) : payload_json,
        updated_at,
      });
      return { rows: [], rowCount: 1 };
    }

    // DELETEs
    const deleteMatch = normalized.match(/^DELETE FROM (mcp_tokens|mcp_approvals|mcp_logs)(.*)/i);
    if (deleteMatch) {
      const tableName = deleteMatch[1] as 'mcp_tokens' | 'mcp_approvals' | 'mcp_logs';
      const table = this.tables[tableName];
      if (!deleteMatch[2].trim()) {
        table.clear();
      } else if (values && Array.isArray(values[0])) {
        const keep = new Set(values[0].map(String));
        for (const key of Array.from(table.keys())) {
          if (!keep.has(key)) table.delete(key);
        }
      }
      return { rows: [], rowCount: 0 };
    }

    throw new Error(`Unexpected SQL in FakePostgresPool: ${normalized}`);
  }

  public async connect(): Promise<PgClientLike> {
    return {
      query: <Row = Record<string, unknown>>(text: string, values?: unknown[]) =>
        this.query<Row>(text, values),
      release: () => {
        // no-op
      },
    };
  }

  public async end(): Promise<void> {
    this.closed = true;
  }
}

test('HTTP mutation fails closed after a database disconnect', async () => {
  const pool = new FakePostgresPool();
  const apiKey = 'test_key_for_mcp_disconnect';
  const app = await createMetaApp({
    env: { NODE_ENV: 'test', META_API_KEY: apiKey, DATABASE_URL: 'postgres://localhost/meta' },
    enableViteDev: false,
    restoreWhatsApp: false,
    mcpPgPool: pool,
    v3PgPool: pool,
  });
  const server = await startTestServer(app);
  try {
    pool.failWrites = true;
    const request = () => fetch(`${server.baseUrl}/api/mcp/tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-meta-api-key': apiKey },
      body: JSON.stringify({ label: 'test token', scopes: [...ALL_MCP_SCOPES] }),
    });
    const first = await request();
    assert.equal(first.status, 503);
    assert.equal((await first.json() as { code: string }).code, 'MCP_PERSISTENCE_UNCONFIRMED');
    pool.failWrites = false;
    const second = await request();
    assert.equal(second.status, 503);
    const rpc = await fetch(`${server.baseUrl}/mcp`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(rpc.status, 503);
  } finally {
    await assert.rejects(server.close(), { name: 'McpPersistenceError' });
  }
});

test('admin returns a persistence error when a mutation fails after its preflight check', async () => {
  let failWrites = false;
  const backend = {
    saveSnapshot: async () => { if (failWrites) throw new Error('disconnected'); },
    close: async () => {},
  } as unknown as McpPostgresBackend;
  const mcp = createMcpSubsystem({ pgBackend: backend, env: { NODE_ENV: 'test' } });
  await mcp.store.flush();
  const app = express();
  app.use(express.json());
  app.use('/admin', mcp.adminRouter);
  const server = await startTestServer(app);
  try {
    failWrites = true;
    const response = await fetch(`${server.baseUrl}/admin/policies`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ policies: { routine_write: 'deny' } }),
    });
    assert.equal(response.status, 503);
    assert.equal((await response.json() as { code: string }).code, 'MCP_PERSISTENCE_UNCONFIRMED');
  } finally {
    await server.close();
    await mcp.dispose().catch(() => {});
  }
});

test('admin reports an uncertain undo when persistence fails after execution', async () => {
  let failWrites = false;
  const backend = {
    saveSnapshot: async () => { if (failWrites) throw new Error('disconnected'); },
    close: async () => {},
  } as unknown as McpPostgresBackend;
  const mcp = createMcpSubsystem({ pgBackend: backend, env: { NODE_ENV: 'test' } });
  await mcp.store.flush();
  mcp.executor.undoAuditLog = async () => {
    failWrites = true;
    mcp.store.update((draft) => { draft.workspace.coins = 1; });
    return { ok: true, summary: 'undone', data: {} };
  };
  const app = express();
  app.use(express.json());
  app.use('/admin', mcp.adminRouter);
  const server = await startTestServer(app);
  try {
    const response = await fetch(`${server.baseUrl}/admin/logs/test/undo`, { method: 'POST' });
    assert.equal(response.status, 503);
    assert.equal((await response.json() as { code: string }).code, 'MCP_ACTION_UNCERTAIN');
  } finally {
    await server.close();
    await mcp.dispose().catch(() => {});
  }
});

test('approval execution exception remains uncertain even if recording it also fails', async () => {
  let failWrites = false;
  const backend = {
    saveSnapshot: async () => { if (failWrites) throw new Error('disconnected'); },
    close: async () => {},
  } as unknown as McpPostgresBackend;
  const mcp = createMcpSubsystem({ pgBackend: backend, env: { NODE_ENV: 'test' } });
  const approval = mcp.approvalQueue.enqueue({
    toolName: 'meta_create_mission', domain: 'routine_write', requiredScope: 'routine:write',
    tokenId: 'token', tokenLabel: 'test', args: {},
    preview: { summary: 'test', domain: 'routine_write', toolName: 'meta_create_mission' },
  });
  await mcp.store.flush();
  let executions = 0;
  mcp.executor.executeTool = async () => {
    executions += 1;
    failWrites = true;
    throw new Error('connection lost after external request');
  };
  const app = express();
  app.use(express.json());
  app.use('/admin', mcp.adminRouter);
  const server = await startTestServer(app);
  try {
    const response = await fetch(`${server.baseUrl}/admin/approvals/${approval.id}/approve`, { method: 'POST' });
    assert.equal(response.status, 503);
    assert.equal((await response.json() as { code: string }).code, 'MCP_ACTION_UNCERTAIN');
    assert.equal(mcp.approvalQueue.getById(approval.id)?.status, 'uncertain');
    const retry = await fetch(`${server.baseUrl}/admin/approvals/${approval.id}/approve`, { method: 'POST' });
    assert.equal(retry.status, 503);
    assert.equal(executions, 1);
  } finally {
    await server.close();
    await mcp.dispose().catch(() => {});
  }
});

test('MCP reports an uncertain result when persistence fails after tool execution', async () => {
  let failWrites = false;
  const backend = {
    saveSnapshot: async () => { if (failWrites) throw new Error('disconnected'); },
    close: async () => {},
  } as unknown as McpPostgresBackend;
  const bearer = 'meta_mcp_test_bearer_1234567890';
  const mcp = createMcpSubsystem({ pgBackend: backend, env: {
    NODE_ENV: 'test', MCP_STATIC_TOKEN_HASH: hashMcpToken(bearer), MCP_STATIC_TOKEN_SCOPES: 'routine:write',
  } });
  mcp.policyEngine.updatePolicies({ policies: { routine_write: 'allow' } });
  await mcp.store.flush();
  let executions = 0;
  mcp.executor.executeTool = async () => {
    executions += 1;
    failWrites = true;
    return { ok: true, summary: 'executed', data: {} };
  };
  const app = express();
  app.use(express.json());
  app.use('/mcp', mcp.mcpRouter);
  const server = await startTestServer(app);
  try {
    const response = await fetch(`${server.baseUrl}/mcp`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bearer}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
        name: 'meta_create_missions', arguments: { items: [{ title: 'test' }] },
      } }),
    });
    assert.equal(response.status, 503);
    const body = await response.json() as { error: { data: { code: string } } };
    assert.equal(body.error.data.code, 'MCP_ACTION_UNCERTAIN');
    assert.equal(executions, 1);
  } finally {
    await server.close();
    await mcp.dispose().catch(() => {});
  }
});

async function startTestServer(app: Awaited<ReturnType<typeof createMetaApp>>) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: async () => {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
      const disposeMcp = app.locals.disposeMcp as (() => Promise<void>) | undefined;
      if (disposeMcp) await disposeMcp();
    },
  };
}

test('a stale PostgreSQL instance cannot overwrite a newer snapshot', async () => {
  const pool = new FakePostgresPool();
  const first = new McpStore({ pgPool: pool });
  const stale = new McpStore({ pgPool: pool });
  await first.init();
  await stale.init();
  first.update((draft) => { draft.workspace.coins = 42; });
  await first.flush();
  stale.update((draft) => { draft.workspace.coins = 7; });
  await assert.rejects(stale.flush(), { name: 'McpPersistenceError' });
  assert.match(stale.getLastPersistError()?.message ?? '', /version conflict/);
  const reloaded = new McpStore({ pgPool: pool });
  await reloaded.init();
  assert.equal(reloaded.getWorkspace().coins, 42);
  assert.equal(stale.getWorkspace().coins, 7);
});

test('concurrent snapshot writers cannot both commit the same revision', async () => {
  const pool = new FakePostgresPool();
  const a = new McpStore({ pgPool: pool });
  const b = new McpStore({ pgPool: pool });
  await a.init();
  await b.init();
  a.update((draft) => { draft.workspace.coins = 10; });
  b.update((draft) => { draft.workspace.coins = 20; });
  const outcomes = await Promise.allSettled([a.flush(), b.flush()]);
  assert.equal(outcomes.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(outcomes.filter((result) => result.status === 'rejected').length, 1);
  const reloaded = new McpStore({ pgPool: pool });
  await reloaded.init();
  assert.ok([10, 20].includes(reloaded.getWorkspace().coins));
});

test('file store refuses corrupt snapshots without replacing their original bytes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-corrupt-test-'));
  const filePath = path.join(dir, 'mcp-store.json');
  try {
    for (const original of ['{broken', '', 'null', '[]']) {
      fs.writeFileSync(filePath, original);
      assert.throws(() => new McpStore({ filePath }), /MCP store is invalid/);
      assert.equal(fs.readFileSync(filePath, 'utf8'), original);
    }
    fs.unlinkSync(filePath);
    const fresh = new McpStore({ filePath });
    fresh.update((draft) => { draft.workspace.coins = 10; });
    assert.equal(JSON.parse(fs.readFileSync(filePath, 'utf8')).workspace.coins, 10);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('default MCP fallback resolves inside os.tmpdir() instead of process.cwd() and writes without EACCES', () => {
  const defaultDir = resolveDefaultMcpDataDir({});
  assert.equal(defaultDir, path.join(os.tmpdir(), 'meta-mcp-data'));
  assert.ok(
    !defaultDir.startsWith(path.join(process.cwd(), '.meta-mcp-data')),
    'Default MCP data directory must never point inside process.cwd()',
  );

  // Use an isolated subdir inside os.tmpdir() via MCP_DATA_DIR to avoid colliding with concurrent runs
  const isolatedDir = path.join(os.tmpdir(), `meta-mcp-fallback-${crypto.randomUUID()}`);
  try {
    const store = new McpStore({ env: { MCP_DATA_DIR: isolatedDir } });
    assert.equal(store.getStorageMode(), 'file');
    assert.equal(store.getFilePath(), path.join(isolatedDir, 'mcp-store.json'));

    const tokenService = new McpTokenService(store, {});
    const created = tokenService.createToken({ label: 'Fallback Check', scopes: ['routine:read'] });
    assert.ok(fs.existsSync(path.join(isolatedDir, 'mcp-store.json')));

    // Reload from disk in a fresh store instance
    const reloaded = new McpStore({ env: { MCP_DATA_DIR: isolatedDir } });
    const reloadedTokenService = new McpTokenService(reloaded, {});
    const verified = reloadedTokenService.verifyToken(created.token);
    assert.equal(verified.ok, true);
  } finally {
    fs.rmSync(isolatedDir, { recursive: true, force: true });
  }
});

test('resolvePgSslConfig disables SSL on localhost and enables TLS for hosted Render Postgres', () => {
  assert.equal(resolvePgSslConfig('postgres://user:pass@localhost:5432/meta', {}), false);
  assert.equal(resolvePgSslConfig('postgres://user:pass@127.0.0.1:5432/meta', {}), false);
  assert.deepEqual(
    resolvePgSslConfig('postgres://user:pass@dpg-abc123.oregon-postgres.render.com/meta', {}),
    { rejectUnauthorized: true },
  );
  assert.deepEqual(
    resolvePgSslConfig('postgres://user:pass@dpg-abc123.oregon-postgres.render.com/meta', {
      DATABASE_SSL_REJECT_UNAUTHORIZED: 'true',
    }),
    { rejectUnauthorized: true },
  );
  assert.deepEqual(
    resolvePgSslConfig('postgres://user:pass@dpg-abc123.oregon-postgres.render.com/meta', {
      NODE_ENV: 'development',
      DATABASE_SSL_REJECT_UNAUTHORIZED: 'false',
    }),
    { rejectUnauthorized: false },
  );
  assert.throws(
    () =>
      resolvePgSslConfig(
        'postgres://user:pass@dpg-abc123.oregon-postgres.render.com/meta?sslmode=disable',
        { NODE_ENV: 'production' },
      ),
    /sslmode=disable/i,
  );
  assert.throws(
    () =>
      resolvePgSslConfig('postgres://user:pass@dpg-abc123.oregon-postgres.render.com/meta', {
        NODE_ENV: 'production',
        PGSSLMODE: 'disable',
      }),
    /PGSSLMODE=disable/i,
  );
  assert.equal(
    resolvePgSslConfig(
      'postgres://user:pass@dpg-abc123.oregon-postgres.render.com/meta?sslmode=disable',
      { NODE_ENV: 'development' },
    ),
    false,
  );
  assert.equal(
    resolvePgSslConfig('postgres://user:pass@dpg-abc123.oregon-postgres.render.com/meta', {
      NODE_ENV: 'development',
      PGSSLMODE: 'disable',
    }),
    false,
  );
});

test('McpPostgresBackend auto-migrates all 5 tables idempotently and uses parameterized SQL', async () => {
  const pool = new FakePostgresPool();
  const backend = new McpPostgresBackend({ pool });

  await backend.migrate();
  await backend.migrate(); // Idempotent second call

  for (const requiredTable of [
    'mcp_tokens',
    'mcp_policies',
    'mcp_approvals',
    'mcp_logs',
    'mcp_state',
  ]) {
    assert.ok(
      pool.createdTables.has(requiredTable),
      `Expected idempotent migration for table ${requiredTable}`,
    );
  }

  const store = new McpStore({ pgPool: pool, nowFn: () => Date.parse('2026-12-11T12:00:00Z') });
  assert.equal(store.getStorageMode(), 'postgres');
  assert.equal(store.getFilePath(), null);
  await store.init();

  const injectionLabel = `Muse AI'; DROP TABLE mcp_tokens; --`;
  const tokenService = new McpTokenService(store, {});
  const created = tokenService.createToken({ label: injectionLabel, scopes: ['routine:read'] });
  await store.flush();

  // Verify untrusted payload was never interpolated directly into SQL text
  for (const q of pool.queries) {
    assert.ok(
      !q.text.includes('DROP TABLE'),
      `Untrusted input must never be interpolated into SQL text: ${q.text}`,
    );
  }

  // Verify token survived reload in a fresh McpStore
  const restartedStore = new McpStore({
    pgPool: pool,
    nowFn: () => Date.parse('2026-12-11T12:05:00Z'),
  });
  await restartedStore.init();

  const restartedTokenService = new McpTokenService(restartedStore, {});
  const verified = restartedTokenService.verifyToken(created.token);
  assert.equal(verified.ok, true);
  if (verified.ok) {
    assert.equal(verified.label, injectionLabel);
  }

  // Revoke token and verify revocation persists across another restart
  const revoked = restartedTokenService.revokeToken(created.record.id);
  assert.ok(revoked?.revokedAt);
  await restartedStore.flush();

  const afterRevokeStore = new McpStore({ pgPool: pool });
  await afterRevokeStore.init();
  const afterRevokeCheck = new McpTokenService(afterRevokeStore, {}).verifyToken(created.token);
  assert.equal(afterRevokeCheck.ok, false);
  if (!afterRevokeCheck.ok) {
    assert.equal(afterRevokeCheck.code, 'REVOKED_TOKEN');
  }
});

test('MCP_STATIC_TOKEN_HASH remains fully compatible alongside PostgreSQL persistence', async () => {
  const pool = new FakePostgresPool();
  const staticRawToken = 'meta_mcp_emergency_static_token_for_render';
  const env = {
    MCP_STATIC_TOKEN_HASH: hashMcpToken(staticRawToken),
    MCP_STATIC_TOKEN_LABEL: 'Render Static Emergency',
    MCP_STATIC_TOKEN_SCOPES: 'routine:read',
  };

  const store = new McpStore({ pgPool: pool, env });
  await store.init();
  const tokenService = new McpTokenService(store, env);

  const verified = tokenService.verifyToken(staticRawToken);
  assert.equal(verified.ok, true);
  if (verified.ok) {
    assert.equal(verified.isStatic, true);
    assert.equal(verified.label, 'Render Static Emergency');
  }
});

test('Policies, toolOverrides, and HITL approvals persist across McpStore restarts in Postgres', async () => {
  const pool = new FakePostgresPool();
  const now = Date.parse('2026-12-11T14:00:00Z');

  const store1 = new McpStore({ pgPool: pool, nowFn: () => now });
  await store1.init();

  const policyEngine1 = new McpPolicyEngine(store1);
  policyEngine1.updatePolicies({
    policies: { routine_write: 'allow', calendar_write: 'deny' },
    toolOverrides: { meta_delete_mission: 'deny' },
  });

  const queue1 = new McpApprovalQueue(store1);
  const queued = queue1.enqueue({
    toolName: 'meta_create_mission',
    domain: 'routine_write',
    requiredScope: 'routine:write',
    tokenId: 'tok_1',
    tokenLabel: 'Muse AI',
    args: { title: 'Deep Work Postgres', durationMin: 60 },
    preview: {
      summary: 'Criar missão "Deep Work Postgres" (60 min)',
      domain: 'routine_write',
      toolName: 'meta_create_mission',
      added: ['Deep Work Postgres'],
    },
  });
  await store1.flush();

  // Verify raw Postgres rows exist in mcp_policies and mcp_approvals
  assert.equal(pool.tables.mcp_policies.get('routine_write')?.policy, 'allow');
  assert.equal(pool.tables.mcp_policies.get('calendar_write')?.policy, 'deny');
  assert.equal(pool.tables.mcp_approvals.get(queued.id)?.status, 'pending');
  assert.equal(pool.tables.mcp_approvals.get(queued.id)?.client_label, 'Muse AI');

  // Simulate server restart with a brand-new McpStore attached to the same Postgres pool
  const store2 = new McpStore({ pgPool: pool, nowFn: () => now + 60_000 });
  await store2.init();

  const policies2 = new McpPolicyEngine(store2).getPolicies();
  assert.equal(policies2.policies.routine_write, 'allow');
  assert.equal(policies2.policies.calendar_write, 'deny');
  assert.equal(policies2.toolOverrides.meta_delete_mission, 'deny');

  const queue2 = new McpApprovalQueue(store2);
  const reloadedApproval = queue2.getById(queued.id);
  assert.ok(reloadedApproval);
  assert.equal(reloadedApproval.status, 'pending');
  assert.equal(reloadedApproval.toolName, 'meta_create_mission');
  assert.equal(reloadedApproval.tokenLabel, 'Muse AI');
  assert.deepEqual(reloadedApproval.args, { title: 'Deep Work Postgres', durationMin: 60 });
});

test('End-to-end HTTP server persists tokens, HITL approvals, executed receipts, and workspace across restarts in Postgres', async () => {
  const pool = new FakePostgresPool();
  const apiKey = 'test_meta_api_key_pg_123';
  const fakeDbUrl = 'postgres://meta_user:super_secret_pw@dpg-test.oregon-postgres.render.com/meta';
  const baseEnv: NodeJS.ProcessEnv = {
    NODE_ENV: 'test',
    META_API_KEY: apiKey,
    DATABASE_URL: fakeDbUrl,
    INTEGRATION_TOKEN_KEY: 'mcp-persistence-test-vault-key-0123456789abcdef',
  };

  // Boot Instance #1
  const app1 = await createMetaApp({
    env: baseEnv,
    enableViteDev: false,
    restoreWhatsApp: false,
    mcpPgPool: pool,
    v3PgPool: pool,
    nowFn: () => Date.parse('2026-12-11T15:00:00Z'),
  });
  const srv1 = await startTestServer(app1);

  let rawBearerToken = '';
  let approvalId = '';

  try {
    // 1. Health endpoint reports postgres mode and NEVER leaks DATABASE_URL
    const healthRes = await fetch(`${srv1.baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthText = await healthRes.text();
    assert.ok(!healthText.includes('super_secret_pw'));
    assert.ok(!healthText.includes('dpg-test'));
    const health = JSON.parse(healthText);
    assert.equal(health.mcpEnabled, true);
    assert.equal(health.mcpStorage, 'postgres');

    // 2. Create MCP token via admin API
    const tokRes = await fetch(`${srv1.baseUrl}/api/mcp/tokens`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-meta-api-key': apiKey,
      },
      body: JSON.stringify({ label: 'Muse AI Render Test', scopes: [...ALL_MCP_SCOPES] }),
    });
    assert.equal(tokRes.status, 201);
    const tokData = (await tokRes.json()) as { token: string };
    rawBearerToken = tokData.token;
    assert.ok(rawBearerToken.startsWith('meta_mcp_'));

    // 3. Call write tool over /mcp -> queued for HITL approval
    const callRes = await fetch(`${srv1.baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${rawBearerToken}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'meta_create_missions',
          arguments: {
            items: [
              {
                title: 'Revisar arquitetura Postgres',
                date: '2026-12-11',
                startTime: '16:00',
                durationMinutes: 45,
              },
            ],
          },
        },
      }),
    });
    assert.equal(callRes.status, 200);
    const callJson = (await callRes.json()) as {
      result?: { content: Array<{ text: string }> };
      error?: { message: string };
    };
    assert.ok(callJson.result, `Unexpected JSON-RPC error: ${JSON.stringify(callJson.error)}`);
    const toolPayload = JSON.parse(callJson.result.content[0].text) as {
      status: string;
      approvalId: string;
    };
    assert.equal(toolPayload.status, 'pending_approval');
    approvalId = toolPayload.approvalId;
  } finally {
    await srv1.close();
  }

  // Boot Instance #2 (simulated Render restart / redeploy against same Postgres DB)
  const app2 = await createMetaApp({
    env: baseEnv,
    enableViteDev: false,
    restoreWhatsApp: false,
    mcpPgPool: pool,
    v3PgPool: pool,
    nowFn: () => Date.parse('2026-12-11T15:02:00Z'),
  });
  const srv2 = await startTestServer(app2);

  try {
    // 4. Bootstrap sees persisted token, storageMode = 'postgres', and pending HITL approval
    const bootRes = await fetch(`${srv2.baseUrl}/api/mcp/bootstrap`, {
      headers: { 'x-meta-api-key': apiKey },
    });
    assert.equal(bootRes.status, 200);
    const boot = (await bootRes.json()) as {
      storageMode: string;
      tokens: Array<{ label: string }>;
      pendingApprovalsCount: number;
      approvals: Array<{ id: string; status: string }>;
    };
    assert.equal(boot.storageMode, 'postgres');
    assert.equal(boot.tokens.length, 1);
    assert.equal(boot.tokens[0].label, 'Muse AI Render Test');
    assert.equal(boot.pendingApprovalsCount, 1);
    assert.equal(boot.approvals[0].id, approvalId);

    // 5. Approve HITL action on Instance #2
    const approveRes = await fetch(`${srv2.baseUrl}/api/mcp/approvals/${approvalId}/approve`, {
      method: 'POST',
      headers: { 'x-meta-api-key': apiKey },
    });
    assert.equal(approveRes.status, 200);
    const approved = (await approveRes.json()) as { ok: boolean; approval: { status: string } };
    assert.equal(approved.ok, true);
    assert.equal(approved.approval.status, 'executed');
  } finally {
    await srv2.close();
  }

  // Boot Instance #3 (verify executed approval, audit log with receipt_id, and created mission persisted!)
  const app3 = await createMetaApp({
    env: baseEnv,
    enableViteDev: false,
    restoreWhatsApp: false,
    mcpPgPool: pool,
    v3PgPool: pool,
    nowFn: () => Date.parse('2026-12-11T15:05:00Z'),
  });
  const srv3 = await startTestServer(app3);

  try {
    // 6. External client polls meta_check_approval with the original persisted Bearer token
    const checkRes = await fetch(`${srv3.baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${rawBearerToken}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'meta_check_approval',
          arguments: { approvalId },
        },
      }),
    });
    assert.equal(checkRes.status, 200);
    const checkJson = (await checkRes.json()) as {
      result: { content: Array<{ text: string }> };
    };
    const checkPayload = JSON.parse(checkJson.result.content[0].text) as {
      data: { status: string };
    };
    assert.equal(checkPayload.data.status, 'executed');

    // 7. Verify mcp_logs persisted the receipt_id and mcp_state persisted the created mission
    const executedLog = Array.from(pool.tables.mcp_logs.values()).find(
      (row) => row.status === 'approved_executed',
    );
    assert.ok(executedLog, 'Expected approved_executed entry in mcp_logs');
    assert.ok(
      typeof executedLog.receipt_id === 'string' && executedLog.receipt_id.length > 0,
      'Expected receipt_id populated in mcp_logs',
    );

    const workspaceState = pool.tables.mcp_state.get('workspace')?.payload_json as {
      missions?: Array<{ title: string }>;
    };
    assert.ok(
      workspaceState?.missions?.some((m) => m.title === 'Revisar arquitetura Postgres'),
      'Expected created mission to persist in mcp_state.workspace',
    );
  } finally {
    await srv3.close();
  }
});

test('unacknowledged client operations survive a backlog and file restart', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meta-mcp-backlog-'));
  try {
    const store = new McpStore({ dataDir });
    const ids = Array.from({ length: 121 }, (_, index) =>
      store.enqueueClientOp({
        kind: 'workspace_patch',
        auditLogId: 'synthetic-audit',
        summary: 'Synthetic workspace update',
        workspacePatch: { coins: index },
      }).id,
    );
    const restarted = new McpStore({ dataDir });
    assert.deepEqual(restarted.getPendingClientOps().map((op) => op.id), ids);
    assert.equal(restarted.ackClientOps([ids[0]]), 1);
    const afterAck = new McpStore({ dataDir });
    assert.deepEqual(afterAck.getPendingClientOps().map((op) => op.id), ids.slice(1));
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
