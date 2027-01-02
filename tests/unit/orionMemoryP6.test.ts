import test from 'node:test';
import assert from 'node:assert/strict';
import {
  InMemoryOrionMemoryStore,
  ORION_MEMORY_EMBEDDING_DIM,
  ORION_MEMORY_MAX_CANDIDATES,
  PgVectorOrionMemoryStore,
  computeDeterministicEmbedding,
  computeTemporalDecay,
  cosineSimilarity,
  createOrionMemoryStore,
  detectMemoryContradictions,
  hasNegation,
  tokenizeMemoryText,
} from '../../server/orion/memoryStore';
import {
  V3_VERSIONED_MIGRATIONS,
  V3_ORION_PGVECTOR_MIGRATION_VERSION,
  V3PostgresRepository,
} from '../../server/persistence/v3Schema';
import type { PgPoolLike } from '../../server/mcp/pgBackend';

const DAY_MS = 86_400_000;

test('P6 deterministic embedding is stable, normalized, and 768-dimensional', () => {
  const text = 'Prefiro blocos de foco de 45 minutos pela manhã';
  const a = computeDeterministicEmbedding(text);
  const b = computeDeterministicEmbedding(text);

  assert.equal(a.length, ORION_MEMORY_EMBEDDING_DIM);
  assert.deepEqual(a, b);
  assert.ok(Math.abs(cosineSimilarity(a, a) - 1) < 1e-6);
  assert.ok(cosineSimilarity(a, computeDeterministicEmbedding('Prefiro blocos de foco de 45 minutos')) > 0.9);
  assert.ok(cosineSimilarity(a, computeDeterministicEmbedding('Receita de bolo de cenoura')) < 0.5);
  assert.equal(hasNegation('Não gosto de reuniões cedo'), true);
  assert.equal(hasNegation('Gosto de reuniões cedo'), false);
  assert.ok(tokenizeMemoryText('Não gosto de reuniões cedo').includes('nao'));
});

test('P6 in-memory store enforces strict accountId + projectId isolation', async () => {
  const store = new InMemoryOrionMemoryStore();
  const nowMs = Date.parse('2026-12-21T12:00:00.000Z');

  await store.upsert({
    accountId: 'acc-1',
    projectId: 'proj-a',
    id: 'shared-id',
    content: 'Decisão do projeto A: usar PostgreSQL',
    subject: 'banco',
    value: 'postgres',
  }, { nowMs });
  await store.upsert({
    accountId: 'acc-1',
    projectId: 'proj-b',
    id: 'shared-id',
    content: 'Decisão do projeto B: usar SQLite',
    subject: 'banco',
    value: 'sqlite',
  }, { nowMs });
  await store.upsert({
    accountId: 'acc-2',
    projectId: 'proj-a',
    id: 'shared-id',
    content: 'Decisão de outra conta: usar arquivo JSON',
    subject: 'banco',
    value: 'json',
  }, { nowMs });

  const projA = await store.get({ accountId: 'acc-1', projectId: 'proj-a', id: 'shared-id' });
  assert.match(projA?.content ?? '', /projeto A/);
  assert.equal(projA?.accountId, 'acc-1');
  assert.equal(projA?.projectId, 'proj-a');

  const hits = await store.search({
    accountId: 'acc-1',
    projectId: 'proj-a',
    query: 'banco decisão projeto',
    nowMs,
  });
  assert.equal(hits.length, 1);
  assert.match(hits[0].memory.content, /projeto A/);

  const otherAccountHits = await store.search({
    accountId: 'acc-2',
    projectId: 'proj-a',
    query: 'banco decisão projeto',
    nowMs,
  });
  assert.equal(otherAccountHits.length, 1);
  assert.match(otherAccountHits[0].memory.content, /outra conta/);

  // Unknown scope cannot read an existing id.
  assert.equal(
    await store.get({ accountId: 'acc-1', projectId: 'proj-c', id: 'shared-id' }),
    null,
  );
  // Deleting in the wrong project does not remove the original scope.
  assert.equal(
    await store.delete({ accountId: 'acc-1', projectId: 'proj-b', id: 'shared-id' }),
    true,
  );
  assert.notEqual(
    await store.get({ accountId: 'acc-1', projectId: 'proj-a', id: 'shared-id' }),
    null,
  );
  assert.equal(await store.count({ accountId: 'acc-1', projectId: 'proj-b' }), 0);
  assert.equal(await store.count({ accountId: 'acc-1', projectId: 'proj-a' }), 1);

  await assert.rejects(
    () => store.upsert({ accountId: '', projectId: 'proj-a', content: 'x' }),
    /orion_memory_invalid_account_scope/,
  );
  await assert.rejects(
    () => store.upsert({ accountId: 'acc-1', projectId: '   ', content: 'x' }),
    /orion_memory_invalid_project_scope/,
  );
  await assert.rejects(
    () => store.search({ accountId: 'acc-1', projectId: '', query: 'x' }),
    /orion_memory_invalid_project_scope/,
  );
});

test('P6 temporal decay ranks fresh memories above stale ones and respects expiry', async () => {
  const store = new InMemoryOrionMemoryStore();
  const nowMs = Date.parse('2026-12-21T12:00:00.000Z');
  const oldMs = nowMs - 90 * DAY_MS;

  assert.ok(Math.abs(computeTemporalDecay(90 * DAY_MS, 30) - 0.125) < 1e-9);
  assert.equal(computeTemporalDecay(-1000, 30), 1);

  await store.upsert({
    accountId: 'acc-1',
    projectId: 'p1',
    id: 'old',
    content: 'Rotina de estudo: revisar flashcards todos os dias',
  }, { nowMs: oldMs });
  await store.upsert({
    accountId: 'acc-1',
    projectId: 'p1',
    id: 'new',
    content: 'Rotina de estudo: revisar flashcards todos os dias',
  }, { nowMs });
  await store.upsert({
    accountId: 'acc-1',
    projectId: 'p1',
    id: 'expired',
    content: 'Rotina de estudo antiga e expirada',
    expiresAtMs: nowMs - 1000,
  }, { nowMs: oldMs });

  const hits = await store.search({
    accountId: 'acc-1',
    projectId: 'p1',
    query: 'rotina de estudo flashcards',
    nowMs,
    halfLifeDays: 30,
  });

  assert.equal(hits.length, 2);
  assert.equal(hits[0].memory.id, 'new');
  assert.equal(hits[1].memory.id, 'old');
  assert.ok(hits[0].score > hits[1].score);
  assert.ok(hits[1].temporalDecay < hits[0].temporalDecay);
  assert.ok(Math.abs(hits[1].temporalDecay - 0.125) < 1e-6);

  const withExpired = await store.search({
    accountId: 'acc-1',
    projectId: 'p1',
    query: 'rotina de estudo',
    nowMs,
    includeExpired: true,
  });
  assert.ok(withExpired.some((hit) => hit.memory.id === 'expired'));
});

test('P6 contradiction detection flags subject/value conflicts and negation, scoped per project', async () => {
  const store = new InMemoryOrionMemoryStore();
  const nowMs = Date.parse('2026-12-21T12:00:00.000Z');

  const first = await store.upsert({
    accountId: 'acc-1',
    projectId: 'p1',
    id: 'm1',
    content: 'Prefiro blocos de foco de 45 minutos',
    subject: 'preferencia.blocos',
    value: '45 min',
  }, { nowMs });
  assert.equal(first.contradictions.length, 0);

  // Same subject + same value is NOT a contradiction.
  const same = await store.upsert({
    accountId: 'acc-1',
    projectId: 'p1',
    id: 'm1b',
    content: 'Blocos de foco de 45 minutos funcionam bem',
    subject: 'preferencia.blocos',
    value: '45 min',
  }, { nowMs });
  assert.equal(same.contradictions.length, 0);

  // Different value for the same subject IS a contradiction.
  const conflict = await store.upsert({
    accountId: 'acc-1',
    projectId: 'p1',
    id: 'm2',
    content: 'Prefiro blocos de foco de 25 minutos',
    subject: 'preferencia.blocos',
    value: '25 min',
  }, { nowMs });
  // Both active memories with the same subject/value 45 min conflict with the new 25 min value.
  assert.equal(conflict.contradictions.length, 2);
  const m1Conflict = conflict.contradictions.find((item) => item.existingId === 'm1');
  assert.ok(m1Conflict);
  assert.equal(m1Conflict.reason, 'subject_value_conflict');

  // Same subject/value in another project never leaks into this scope.
  const otherProject = await store.upsert({
    accountId: 'acc-1',
    projectId: 'p2',
    id: 'm3',
    content: 'Prefiro blocos de foco de 90 minutos',
    subject: 'preferencia.blocos',
    value: '90 min',
  }, { nowMs });
  assert.equal(otherProject.contradictions.length, 0);

  // Negation conflict without explicit subject/value.
  await store.upsert({
    accountId: 'acc-1',
    projectId: 'p3',
    id: 'n1',
    content: 'Gosto de trabalhar de manhã',
  }, { nowMs });
  const negated = await store.upsert({
    accountId: 'acc-1',
    projectId: 'p3',
    id: 'n2',
    content: 'Não gosto de trabalhar de manhã',
  }, { nowMs });
  assert.equal(negated.contradictions.length, 1);
  assert.equal(negated.contradictions[0].reason, 'negation_conflict');

  // Optional supersede marks the older conflicting memory as superseded.
  const superseding = await store.upsert({
    accountId: 'acc-1',
    projectId: 'p1',
    id: 'm4',
    content: 'Prefiro blocos de foco de 50 minutos',
    subject: 'preferencia.blocos',
    value: '50 min',
  }, { nowMs, supersedeContradictions: true });
  assert.ok(superseding.contradictions.length >= 2);
  const old = await store.get({ accountId: 'acc-1', projectId: 'p1', id: 'm1' });
  assert.equal(old?.status, 'superseded');
  assert.equal(old?.supersededBy, 'm4');

  const activeHits = await store.search({
    accountId: 'acc-1',
    projectId: 'p1',
    query: 'blocos de foco',
    nowMs,
  });
  assert.ok(activeHits.every((hit) => hit.memory.id !== 'm1'));
  const allHits = await store.search({
    accountId: 'acc-1',
    projectId: 'p1',
    query: 'blocos de foco',
    nowMs,
    includeInactive: true,
  });
  assert.ok(allHits.some((hit) => hit.memory.id === 'm1'));

  // Pure helper does not mutate and supports direct unit use.
  const pure = detectMemoryContradictions(
    { id: 'x', content: 'Prefiro blocos de foco de 25 minutos', subject: 'preferencia.blocos', value: '25 min' },
    [{
      id: 'm1',
      accountId: 'acc-1',
      projectId: 'p1',
      content: 'Prefiro blocos de foco de 45 minutos',
      kind: 'preference',
      subject: 'preferencia.blocos',
      value: '45 min',
      status: 'active',
      importance: 0.5,
      embedding: null,
      source: '',
      metadata: {},
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
      expiresAtMs: null,
      supersededBy: null,
    }],
  );
  assert.equal(pure.length, 1);
});

test('P6 search ranks relevant memories first and honors kind/limit filters', async () => {
  const store = new InMemoryOrionMemoryStore();
  const nowMs = Date.parse('2026-12-21T12:00:00.000Z');

  await store.upsert({
    accountId: 'acc-1',
    projectId: 'p1',
    id: 'late',
    content: 'Prefiro reuniões à tarde',
    kind: 'preference',
  }, { nowMs });
  await store.upsert({
    accountId: 'acc-1',
    projectId: 'p1',
    id: 'night',
    content: 'Prefiro estudar de madrugada',
    kind: 'preference',
  }, { nowMs });
  await store.upsert({
    accountId: 'acc-1',
    projectId: 'p1',
    id: 'fact',
    content: 'A reunião de arquitetura foi movida para quarta',
    kind: 'fact',
  }, { nowMs });

  const hits = await store.search({
    accountId: 'acc-1',
    projectId: 'p1',
    query: 'reuniões à tarde',
    nowMs,
  });
  assert.ok(hits.length >= 1);
  assert.equal(hits[0].memory.id, 'late');
  assert.ok(hits[0].lexicalSimilarity > 0);

  const onlyFacts = await store.search({
    accountId: 'acc-1',
    projectId: 'p1',
    query: 'reunião',
    nowMs,
    kind: 'fact',
  });
  assert.equal(onlyFacts.length, 1);
  assert.equal(onlyFacts[0].memory.id, 'fact');

  const limited = await store.search({
    accountId: 'acc-1',
    projectId: 'p1',
    query: 'prefiro',
    nowMs,
    limit: 1,
  });
  assert.equal(limited.length, 1);
});

// ── pgvector driver with a scope-aware in-memory fake pool ──────────────────

type FakeMemoryRow = {
  id: string;
  account_id: string;
  project_id: string;
  content: string;
  kind: string;
  subject: string | null;
  value: string | null;
  status: string;
  importance: number;
  embedding: unknown;
  source: string | null;
  metadata_json: unknown;
  created_at: unknown;
  updated_at: unknown;
  expires_at: unknown;
  superseded_by: string | null;
};

function createScopeAwareFakePool() {
  const rows: FakeMemoryRow[] = [];
  const queries: Array<{ text: string; values?: unknown[] }> = [];

  const queryImpl = async (text: string, values: unknown[] = []) => {
      queries.push({ text, values });
      if (/^(CREATE|ALTER)/i.test(text) || text.includes('v3_schema_migrations')) {
        return { rows: [], rowCount: 0 };
      }
      if (text.startsWith('INSERT INTO orion_memory_items')) {
        const [
          accountId, projectId, id, content, kind, subject, value, status, importance,
          embedding, source, metadataJson, createdAt, updatedAt, expiresAt, supersededBy,
        ] = values;
        const row: FakeMemoryRow = {
          id: String(id),
          account_id: String(accountId),
          project_id: String(projectId),
          content: String(content),
          kind: String(kind),
          subject: String(subject ?? ''),
          value: String(value ?? ''),
          status: String(status),
          importance: Number(importance),
          embedding: String(embedding),
          source: String(source ?? ''),
          metadata_json: metadataJson,
          created_at: createdAt,
          updated_at: updatedAt,
          expires_at: expiresAt ?? null,
          superseded_by: supersededBy == null ? null : String(supersededBy),
        };
        const existingIndex = rows.findIndex(
          (r) => r.account_id === row.account_id && r.project_id === row.project_id && r.id === row.id,
        );
        if (existingIndex >= 0) {
          row.created_at = rows[existingIndex].created_at;
          rows[existingIndex] = row;
        } else {
          rows.push(row);
        }
        return { rows: [], rowCount: 1 };
      }
      if (text.startsWith('UPDATE orion_memory_items')) {
        const [accountId, projectId, id, supersededBy, updatedAt] = values;
        let count = 0;
        for (const row of rows) {
          if (row.account_id === accountId && row.project_id === projectId && row.id === id) {
            row.status = 'superseded';
            row.superseded_by = String(supersededBy);
            row.updated_at = updatedAt;
            count += 1;
          }
        }
        return { rows: [], rowCount: count };
      }
      if (text.startsWith('DELETE FROM orion_memory_items')) {
        const [accountId, projectId, id] = values;
        const before = rows.length;
        for (let i = rows.length - 1; i >= 0; i--) {
          if (rows[i].account_id === accountId && rows[i].project_id === projectId && rows[i].id === id) {
            rows.splice(i, 1);
          }
        }
        return { rows: [], rowCount: before - rows.length };
      }
      if (text.includes('COUNT(*)')) {
        const [accountId, projectId] = values;
        const count = rows.filter(
          (r) => r.account_id === accountId && r.project_id === projectId && (!text.includes("status = 'active'") || r.status === 'active'),
        ).length;
        return { rows: [{ count }], rowCount: 1 };
      }
      if (text.includes('FROM orion_memory_items')) {
        const [accountId, projectId] = values;
        let scoped = rows.filter((r) => r.account_id === accountId && r.project_id === projectId);
        if (text.includes('AND id = $3')) {
          scoped = scoped.filter((r) => r.id === values[2]);
        }
        // Best-effort status / kind filters used by search()
        if (text.includes("status = 'active'") && !text.includes('$3')) {
          scoped = scoped.filter((r) => r.status === 'active');
        }
        return { rows: scoped.map((r) => ({ ...r })), rowCount: scoped.length };
      }
      return { rows: [], rowCount: 0 };
  };

  const pool: PgPoolLike = {
    query: queryImpl as unknown as PgPoolLike['query'],
    async connect() {
      return { query: pool.query, release() {} };
    },
    async end() {},
  };

  return { pool, queries, rows };
}

test('P6 pgvector driver always scopes queries by accountId and projectId', async () => {
  const { pool, queries } = createScopeAwareFakePool();
  const store = new PgVectorOrionMemoryStore(pool);
  assert.equal(store.driver, 'pgvector');
  const nowMs = Date.parse('2026-12-21T12:00:00.000Z');

  await store.upsert({
    accountId: 'acc-1',
    projectId: 'proj-a',
    id: 'm1',
    content: 'Decisão A: usar pgvector no Neon',
    subject: 'db',
    value: 'pgvector',
    kind: 'decision',
  }, { nowMs });
  await store.upsert({
    accountId: 'acc-1',
    projectId: 'proj-b',
    id: 'm1',
    content: 'Decisão B: usar SQLite local',
    subject: 'db',
    value: 'sqlite',
    kind: 'decision',
  }, { nowMs });

  // Same id in another project is isolated.
  const a = await store.get({ accountId: 'acc-1', projectId: 'proj-a', id: 'm1' });
  const b = await store.get({ accountId: 'acc-1', projectId: 'proj-b', id: 'm1' });
  assert.match(a?.content ?? '', /pgvector/);
  assert.match(b?.content ?? '', /SQLite/);
  assert.equal(await store.get({ accountId: 'acc-2', projectId: 'proj-a', id: 'm1' }), null);

  const hits = await store.search({
    accountId: 'acc-1',
    projectId: 'proj-a',
    query: 'decisão pgvector Neon',
    nowMs,
  });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].memory.id, 'm1');
  assert.match(hits[0].memory.content, /pgvector/);

  // Contradictions are computed only inside the scope.
  const externalConflict = await store.upsert({
    accountId: 'acc-1',
    projectId: 'proj-b',
    id: 'm2',
    content: 'Decisão B: usar MySQL',
    subject: 'db',
    value: 'mysql',
    kind: 'decision',
  }, { nowMs });
  assert.equal(externalConflict.contradictions.length, 1);
  assert.equal(externalConflict.contradictions[0].existingId, 'm1');

  const otherScope = await store.upsert({
    accountId: 'acc-2',
    projectId: 'proj-a',
    id: 'm9',
    content: 'Decisão de outra conta: usar Oracle',
    subject: 'db',
    value: 'oracle',
    kind: 'decision',
  }, { nowMs });
  assert.equal(otherScope.contradictions.length, 0);

  // Cross-scope delete cannot remove the original memory.
  assert.equal(await store.delete({ accountId: 'acc-1', projectId: 'proj-b', id: 'm1' }), true);
  assert.notEqual(await store.get({ accountId: 'acc-1', projectId: 'proj-a', id: 'm1' }), null);
  assert.equal(await store.count({ accountId: 'acc-1', projectId: 'proj-a' }), 1);

  // Every SQL statement touching the table must be scoped and parameterized.
  const memoryQueries = queries.filter((q) => q.text.includes('orion_memory_items'));
  assert.ok(memoryQueries.length > 0);
  for (const q of memoryQueries) {
    assert.ok(['acc-1', 'acc-2'].includes(String(q.values?.[0])));
    assert.ok(['proj-a', 'proj-b'].includes(String(q.values?.[1])));
    if (q.text.startsWith('INSERT INTO orion_memory_items')) {
      assert.match(q.text, /\(account_id, project_id, id,/);
      assert.match(q.text, /VALUES \(\$1, \$2, \$3/);
      assert.match(q.text, /ON CONFLICT \(account_id, project_id, id\)/);
    } else {
      assert.match(q.text, /account_id = \$1/);
      assert.match(q.text, /project_id = \$2/);
    }
  }
  const insert = memoryQueries.find((q) => q.text.startsWith('INSERT INTO orion_memory_items'));
  assert.match(insert?.text ?? '', /\$10::vector/);
  assert.match(String(insert?.values?.[9]), /^\[/);
});

test('P6 migration v3 adds tier costs and optional v4 adds pgvector memory table and indexes', async () => {
  const migration = V3_VERSIONED_MIGRATIONS.find((item) => item.version === 3);
  assert.ok(migration);
  assert.equal(migration.name, 'v3_p6_p7_orion_tier_costs');
  assert.ok(!migration.optional);
  for (const sql of migration.statements) {
    assert.match(sql, /IF NOT EXISTS/i);
  }
  assert.match(migration.statements.join('\n'), /orion_token_usage_daily_tier/);
  assert.ok(!migration.statements.join('\n').includes('vector'));

  const memoryMigration = V3_VERSIONED_MIGRATIONS.find(
    (item) => item.version === V3_ORION_PGVECTOR_MIGRATION_VERSION,
  );
  assert.ok(memoryMigration);
  assert.equal(memoryMigration.optional, true);
  for (const sql of memoryMigration.statements) {
    assert.match(sql, /IF NOT EXISTS/i);
  }
  const joined = memoryMigration.statements.join('\n');
  assert.match(joined, /CREATE EXTENSION IF NOT EXISTS vector/i);
  assert.match(joined, /orion_memory_items/);
  assert.match(joined, /embedding vector\(768\)/);
  assert.match(joined, /USING hnsw \(embedding vector_cosine_ops\)/);
  assert.match(joined, /PRIMARY KEY \(account_id, project_id, id\)/);

  const { pool, queries } = createScopeAwareFakePool();
  const repo = new V3PostgresRepository(pool);
  const result = await repo.migrateVersioned();
  assert.deepEqual(result.appliedVersions, [1, 2, 3, 4]);
  assert.equal(result.currentVersion, 4);
  assert.deepEqual(result.failedOptionalVersions, []);
  assert.equal(repo.isPgVectorMemoryAvailable(), true);
  assert.ok(queries.some((q) => /CREATE TABLE IF NOT EXISTS orion_memory_items/.test(q.text)));
});

test('P6 optional pgvector migration failure keeps base v3 schema in Postgres', async () => {
  const applied: number[] = [];
  const executed: string[] = [];
  const queryImpl = async (text: string, values: unknown[] = []) => {
    executed.push(text);
    if (/CREATE EXTENSION IF NOT EXISTS vector|vector\(768\)|hnsw/i.test(text)) {
      throw Object.assign(new Error('extension "vector" is not available'), { code: '0A000' });
    }
    if (text.includes('SELECT version FROM v3_schema_migrations')) {
      return { rows: applied.map((version) => ({ version })), rowCount: applied.length };
    }
    if (text.includes('INSERT INTO v3_schema_migrations')) {
      applied.push(Number(values[0]));
      return { rows: [], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  };
  const pool: PgPoolLike = {
    query: queryImpl as unknown as PgPoolLike['query'],
    async connect() {
      return { query: queryImpl as unknown as PgPoolLike['query'], release() {} };
    },
    async end() {},
  };

  const repo = new V3PostgresRepository(pool);
  const result = await repo.migrateVersioned();
  assert.deepEqual(result.appliedVersions, [1, 2, 3]);
  assert.deepEqual(result.failedOptionalVersions, [V3_ORION_PGVECTOR_MIGRATION_VERSION]);
  assert.equal(result.currentVersion, 3);
  assert.equal(repo.isMigrated(), true);
  assert.equal(repo.isPgVectorMemoryAvailable(), false);
  // Base tier-cost table was still applied; version 4 is not recorded so it retries next boot.
  assert.ok(executed.some((sql) => /orion_token_usage_daily_tier/.test(sql)));
  assert.ok(!applied.includes(V3_ORION_PGVECTOR_MIGRATION_VERSION));
  // A second boot retries the optional migration but still keeps the base repo operational.
  const second = await repo.migrateVersioned();
  assert.deepEqual(second.appliedVersions, []);
  assert.deepEqual(second.failedOptionalVersions, [V3_ORION_PGVECTOR_MIGRATION_VERSION]);
});

test('P6 factory picks memory fallback without pool and pgvector driver with pool', async () => {
  const memoryStore = createOrionMemoryStore();
  assert.equal(memoryStore.driver, 'memory');

  const { pool } = createScopeAwareFakePool();
  const pgStore = createOrionMemoryStore({ pool });
  assert.equal(pgStore.driver, 'pgvector');

  const result = await memoryStore.upsert({
    accountId: 'acc-1',
    projectId: 'p1',
    content: 'Memória de teste',
  }, { nowMs: Date.parse('2026-12-21T12:00:00.000Z') });
  assert.equal(result.contradictions.length, 0);
  assert.match(result.memory.embedding ? 'has-embedding' : 'missing', /has-embedding/);
});

test('P6-DB-02: in-memory and pgvector stores share one candidate cap constant', async () => {
  const calls: Array<{ text: string; values: unknown[] }> = [];
  const pool = {
    async query(text: string, values: unknown[] = []) {
      calls.push({ text, values });
      return { rows: [], rowCount: 0 };
    },
    async connect() {
      return { query: pool.query, release() {} };
    },
    async end() {},
  } as unknown as PgPoolLike;

  const pgStore = new PgVectorOrionMemoryStore(pool);
  await pgStore.search({
    accountId: 'acc-1',
    projectId: 'proj-a',
    query: 'foco pela manhã',
    limit: 100,
  });
  const searchCall = calls.find((call) => call.text.includes('embedding <=>'));
  assert.ok(searchCall, 'expected a pgvector search query');
  assert.equal(searchCall!.values[searchCall!.values.length - 1], ORION_MEMORY_MAX_CANDIDATES);

  // The in-memory store accepts the same maximum and still enforces scoping/ranking.
  const memoryStore = new InMemoryOrionMemoryStore();
  await memoryStore.upsert({
    accountId: 'acc-1',
    projectId: 'proj-a',
    content: 'Prefiro blocos de foco de 45 minutos pela manhã',
  });
  const hits = await memoryStore.search({
    accountId: 'acc-1',
    projectId: 'proj-a',
    query: 'foco manhã',
    limit: 100,
  });
  assert.equal(hits.length, 1);
});
