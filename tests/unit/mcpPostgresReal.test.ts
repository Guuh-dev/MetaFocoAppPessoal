import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import pg from 'pg';
import { OwnerSessionRepository, type SessionQuery } from '../../server/auth/ownerSessionRepository.ts';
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
    const oldApproval = {
      id: 'apr_unconfirmed',
      status: 'uncertain' as const,
      toolName: 'meta_create_mission',
      domain: 'routine_write' as const,
      requiredScope: 'routine:write' as const,
      tokenId: 'synthetic-token',
      tokenLabel: 'Fixture',
      args: {},
      preview: { summary: 'Synthetic action', domain: 'routine_write' as const, toolName: 'meta_create_mission' },
      createdAt: '2026-01-01T00:00:00.000Z',
      expiresAt: '2026-01-02T00:00:00.000Z',
    };
    fresh.update((draft) => {
      draft.workspace.coins = winner + 1;
      draft.approvals = Array.from({ length: 101 }, (_, index) => ({
        ...oldApproval,
        id: `apr_resolved_${index}`,
        status: 'executed',
        createdAt: '2026-01-02T00:00:00.000Z',
      }));
      draft.approvals.push(oldApproval);
    });
    await fresh.flush();
    const restarted = new McpStore({ pgPool: pool as unknown as PgPoolLike });
    await restarted.init();
    assert.equal(restarted.getWorkspace().coins, winner + 1);
    assert.equal(restarted.getApprovals().length, 101);
    assert.equal(restarted.getApprovals().find(({ id }) => id === oldApproval.id)?.status, 'uncertain');
  } finally {
    await pool.end();
    await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
    await admin.end();
  }
});

test('PostgreSQL owner sessions survive repository recreation and stop at revoke or expiry', { skip: !url }, async () => {
  const connection = new URL(url!);
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(connection.hostname), 'only a local synthetic database is permitted');
  assert.equal(connection.pathname, '/meta_mcp_test', 'dedicated synthetic database required');
  const schema = `session_test_${crypto.randomBytes(8).toString('hex')}`;
  const admin = new pg.Pool({ connectionString: url });
  const pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` });
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    const repo = new OwnerSessionRepository(pool as unknown as SessionQuery);
    await repo.migrate();
    const { token, session } = await repo.issue('synthetic-owner', 3600);
    const restarted = new OwnerSessionRepository(pool as unknown as SessionQuery);
    assert.equal((await restarted.authenticate(token))?.id, session.id);
    assert.equal(await restarted.revoke('different-owner', session.id), false);
    assert.equal(await restarted.revoke('synthetic-owner', session.id), true);
    assert.equal(await restarted.authenticate(token), null);
    const expiring = await repo.issue('synthetic-owner', 3600);
    await pool.query(
      "UPDATE meta_owner_sessions SET created_at = NOW() - INTERVAL '2 hours', expires_at = NOW() - INTERVAL '1 hour' WHERE id = $1",
      [expiring.session.id],
    );
    assert.equal(await restarted.authenticate(expiring.token), null);
  } finally {
    await pool.end();
    try {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      await admin.end();
    }
  }
});
