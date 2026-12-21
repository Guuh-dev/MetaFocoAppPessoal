import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { OwnerSessionRepository, type SessionQuery } from '../../server/auth/ownerSessionRepository';

test('issue stores only a digest; authentication and owner-scoped revocation use bound parameters', async () => {
  const calls: { sql: string; values: unknown[] }[] = [];
  let row: Record<string, unknown> | undefined;
  const db: SessionQuery = { async query<Row>(sql: string, values: unknown[] = []) {
    calls.push({ sql, values });
    if (sql.includes('INSERT INTO')) {
      row = { id: values[0], owner_subject: values[1], created_at: new Date(), expires_at: new Date(Date.now() + 60_000), revoked_at: null };
      return { rows: [row as Row] };
    }
    if (sql.includes('SELECT')) return { rows: row && values[0] === calls[0].values[2] && !row.revoked_at ? [row as Row] : [] };
    if (sql.includes('UPDATE') && row && values[0] === row.id && values[1] === row.owner_subject) {
      row.revoked_at = new Date();
      return { rows: [{ id: row.id } as Row] };
    }
    return { rows: [] };
  } };
  const repo = new OwnerSessionRepository(db);
  const { token, session } = await repo.issue('owner-sub', 60);
  assert.notEqual(calls[0].values[2], token);
  assert.equal(calls[0].values[2], createHash('sha256').update(token).digest('hex'));
  assert.equal((await repo.authenticate(token))?.id, session.id);
  assert.match(calls[1].sql, /revoked_at IS NULL AND expires_at > NOW\(\)/);
  assert.equal(await repo.revoke('other-sub', session.id), false);
  assert.equal(await repo.revoke('owner-sub', session.id), true);
  assert.equal(await repo.authenticate(token), null);
});

test('rejects invalid credentials and issuance limits before touching the database', async () => {
  let queries = 0;
  const repo = new OwnerSessionRepository({ async query<Row>() { queries++; return { rows: [] as Row[] }; } });
  assert.equal(await repo.authenticate('bad-token'), null);
  await assert.rejects(repo.issue('', 60));
  await assert.rejects(repo.issue('owner', 0));
  await assert.rejects(repo.issue('owner', 31 * 86400));
  assert.equal(queries, 0);
});
