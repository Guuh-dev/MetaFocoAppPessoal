import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import pg from 'pg';
import { McpStore } from '../../server/mcp/store.ts';
import type { PgPoolLike } from '../../server/mcp/pgBackend.ts';

// Opt-in only. A unique schema isolates this test, but do not point it at personal data.
const url = process.env.MCP_TEST_DATABASE_URL;
test('real PostgreSQL rejects a stale MCP snapshot and survives restart', { skip: !url }, async () => {
  const connection = new URL(url!);
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(connection.hostname), 'only a local synthetic database is permitted');
  assert.equal(connection.pathname, '/meta_mcp_test', 'dedicated synthetic database required');
  const schema = `mcp_test_${crypto.randomBytes(8).toString('hex')}`;
  const admin = new pg.Pool({ connectionString: url });
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` });
  try {
    const a = new McpStore({ pgPool: pool as unknown as PgPoolLike });
    const b = new McpStore({ pgPool: pool as unknown as PgPoolLike });
    await a.init();
    await b.init();
    a.update((draft) => { draft.workspace.coins = 42; });
    b.update((draft) => { draft.workspace.coins = 7; });
    const results = await Promise.allSettled([a.flush(), b.flush()]);
    assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
    assert.equal(results.filter((x) => x.status === 'rejected').length, 1);
    const fresh = new McpStore({ pgPool: pool as unknown as PgPoolLike });
    await fresh.init();
    const winner = fresh.getWorkspace().coins;
    assert.ok(winner === 42 || winner === 7);
    fresh.update((draft) => { draft.workspace.coins = winner + 1; });
    await fresh.flush();
    const restarted = new McpStore({ pgPool: pool as unknown as PgPoolLike });
    await restarted.init();
    assert.equal(restarted.getWorkspace().coins, winner + 1);
  } finally {
    await pool.end();
    await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
    await admin.end();
  }
});
