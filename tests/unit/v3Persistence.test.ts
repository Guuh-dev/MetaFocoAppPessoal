import test from 'node:test';
import assert from 'node:assert/strict';
import {
  V3_POSTGRES_MIGRATIONS,
  V3PostgresRepository,
} from '../../server/persistence/v3Schema';
import type { PgPoolLike } from '../../server/mcp/pgBackend';

function createFakePool() {
  const calls: Array<{ text: string; values?: unknown[] }> = [];
  const pool: PgPoolLike = {
    async query(text, values) {
      calls.push({ text, values });
      return { rows: [], rowCount: 1 };
    },
    async connect() {
      return {
        query: pool.query,
        release() {},
      };
    },
    async end() {},
  };
  return { pool, calls };
}

test('V3PostgresRepository runs idempotent migrations and parameterized SQL', async () => {
  const { pool, calls } = createFakePool();
  const repo = new V3PostgresRepository(pool);

  await repo.migrate();
  assert.equal(calls.length, V3_POSTGRES_MIGRATIONS.length);
  for (const sql of V3_POSTGRES_MIGRATIONS) {
    assert.match(sql, /IF NOT EXISTS/i);
  }

  await repo.recordDailyTokenUsage({
    dateKey: '2026-12-20',
    model: 'gemini-3.6-flash',
    promptTokens: 120,
    outputTokens: 80,
    cachedTokens: 20,
  });
  await repo.upsertAutomationRule({
    id: 'morning',
    name: 'Morning Briefing',
    kind: 'morning_briefing',
    enabled: true,
    timezone: 'America/Sao_Paulo',
    hour: 8,
    minute: 0,
  });
  const inserted = await repo.recordAutomationRun({
    idempotencyKey: 'morning:2026-12-20:0800',
    ruleId: 'morning',
    status: 'succeeded',
    executedAtIso: '2026-12-20T11:00:00.000Z',
  });
  assert.equal(inserted, true);

  await repo.recordBackupMetadata({
    id: 'bak_1',
    sha256: 'a'.repeat(64),
    byteSize: 2048,
    schemaVersion: 1,
    createdAtIso: '2026-12-20T12:00:00.000Z',
  });

  const nonMigrationCalls = calls.slice(V3_POSTGRES_MIGRATIONS.length);
  // recordDailyTokenUsage writes the model + per-tier aggregates atomically (BEGIN/COMMIT),
  // followed by rule, run and backup metadata inserts.
  assert.equal(nonMigrationCalls.length, 7);
  for (const call of nonMigrationCalls) {
    if (call.text === 'BEGIN' || call.text === 'COMMIT') continue;
    assert.match(call.text, /\$1/);
  }
});
