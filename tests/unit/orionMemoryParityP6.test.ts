import test from 'node:test';
import assert from 'node:assert/strict';
import {
  InMemoryOrionMemoryStore,
  ORION_MEMORY_MAX_CANDIDATES,
  PgVectorOrionMemoryStore,
  computeDeterministicEmbedding,
  cosineSimilarity,
} from '../../server/orion/memoryStore';
import type { PgPoolLike } from '../../server/mcp/pgBackend';

type FakeRow = {
  id: string;
  account_id: string;
  project_id: string;
  content: string;
  kind: string;
  subject: string | null;
  value: string | null;
  status: string;
  importance: number;
  embedding: number[] | null;
  source: string | null;
  metadata_json: unknown;
  created_at: string;
  updated_at: string;
  expires_at: string | null;
  superseded_by: string | null;
};

function parseVectorLiteral(raw: unknown): number[] | null {
  if (Array.isArray(raw)) return raw.map(Number);
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.map(Number) : null;
  } catch {
    return null;
  }
}

/**
 * Faithful in-memory emulator of the SQL contracts used by PgVectorOrionMemoryStore:
 * scope filters, vector-distance ordering (`NULLS LAST`), updated_at/id tie-breaks,
 * LIMIT, and transactional supersession/upsert.
 */
function createFaithfulPgPool() {
  let committed: FakeRow[] = [];
  const norm = (sql: string) => sql.replace(/\s+/g, ' ').trim();

  const applyInsert = (rows: FakeRow[], values: unknown[]): FakeRow[] => {
    const next = rows.map((row) => ({ ...row }));
    const [
      accountId, projectId, id, content, kind, subject, value, status, importance,
      embedding, source, metadataJson, createdAt, updatedAt, expiresAt, supersededBy,
    ] = values;
    const existingIdx = next.findIndex(
      (row) => row.account_id === accountId && row.project_id === projectId && row.id === id,
    );
    const row: FakeRow = {
      id: String(id),
      account_id: String(accountId),
      project_id: String(projectId),
      content: String(content),
      kind: String(kind),
      subject: subject == null ? '' : String(subject),
      value: value == null ? '' : String(value),
      status: String(status),
      importance: Number(importance),
      embedding: parseVectorLiteral(embedding),
      source: source == null ? '' : String(source),
      metadata_json: metadataJson,
      created_at: existingIdx >= 0 ? next[existingIdx].created_at : String(createdAt),
      updated_at: String(updatedAt),
      expires_at: expiresAt == null ? null : String(expiresAt),
      superseded_by: supersededBy == null ? null : String(supersededBy),
    };
    if (existingIdx >= 0) next[existingIdx] = row;
    else next.push(row);
    return next;
  };

  const applyUpdateSupersede = (rows: FakeRow[], values: unknown[]): FakeRow[] => {
    const [accountId, projectId, id, supersededBy, updatedAt] = values;
    return rows.map((row) =>
      row.account_id === accountId && row.project_id === projectId && row.id === id
        ? { ...row, status: 'superseded', superseded_by: String(supersededBy), updated_at: String(updatedAt) }
        : row,
    );
  };

  const runRead = (text: string, values: unknown[]) => {
    const rows = committed;
    const sql = norm(text);
    const [accountId, projectId] = values as [string, string];
    let scoped = rows.filter(
      (row) => row.account_id === accountId && row.project_id === projectId,
    );
    if (sql.includes('AND id = $3')) {
      scoped = scoped.filter((row) => row.id === values[2]);
      return scoped.slice(0, 1).map((row) => ({ ...row }));
    }
    if (sql.includes('COUNT(*)')) {
      if (sql.includes("status = 'active'")) scoped = scoped.filter((row) => row.status === 'active');
      return [{ count: scoped.length }];
    }
    if (sql.includes('embedding <=>')) {
      let idx = 2;
      let kind: string | undefined;
      if (sql.includes('kind = $')) kind = String(values[idx++]);
      let nowIso: string | undefined;
      if (sql.includes('expires_at IS NULL')) nowIso = String(values[idx++]);
      const queryEmbedding = parseVectorLiteral(values[idx++]) ?? [];
      const limit = Number(values[idx]);
      if (sql.includes("status = 'active'")) scoped = scoped.filter((row) => row.status === 'active');
      if (kind) scoped = scoped.filter((row) => row.kind === kind);
      if (nowIso) {
        scoped = scoped.filter((row) => row.expires_at === null || row.expires_at > nowIso!);
      }
      const scored = scoped.map((row) => ({
        row,
        similarity: row.embedding ? cosineSimilarity(queryEmbedding, row.embedding) : null,
      }));
      scored.sort((a, b) => {
        if (a.similarity === null && b.similarity !== null) return 1;
        if (a.similarity !== null && b.similarity === null) return -1;
        if (a.similarity !== null && b.similarity !== null && b.similarity !== a.similarity) {
          return b.similarity - a.similarity;
        }
        const timeDiff = Date.parse(b.row.updated_at) - Date.parse(a.row.updated_at);
        if (timeDiff !== 0) return timeDiff;
        return a.row.id.localeCompare(b.row.id);
      });
      return scored.slice(0, limit).map((entry) => ({ ...entry.row }));
    }
    // list() and listScopedRows(): scope filters + updated_at DESC, id ASC + LIMIT.
    let idx = 2;
    if (sql.includes('status = $')) {
      const status = String(values[idx++]);
      scoped = scoped.filter((row) => row.status === status);
    }
    if (sql.includes('kind = $')) {
      const kind = String(values[idx++]);
      scoped = scoped.filter((row) => row.kind === kind);
    }
    const limit = Number(values[idx]);
    scoped.sort((a, b) => {
      const timeDiff = Date.parse(b.updated_at) - Date.parse(a.updated_at);
      return timeDiff !== 0 ? timeDiff : a.id.localeCompare(b.id);
    });
    return scoped.slice(0, limit).map((row) => ({ ...row }));
  };

  const queryImpl = async (text: string, values: unknown[] = []) => {
    const sql = norm(text);
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
      return { rows: [], rowCount: 0 };
    }
    if (sql.startsWith('INSERT INTO orion_memory_items')) {
      committed = applyInsert(committed, values);
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE orion_memory_items')) {
      committed = applyUpdateSupersede(committed, values);
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('DELETE FROM orion_memory_items')) {
      const [accountId, projectId, id] = values as [string, string, string];
      const before = committed.length;
      committed = committed.filter(
        (row) => !(row.account_id === accountId && row.project_id === projectId && row.id === id),
      );
      return { rows: [], rowCount: before - committed.length };
    }
    if (sql.includes('FROM orion_memory_items')) {
      const rows = runRead(text, values);
      return { rows, rowCount: rows.length };
    }
    return { rows: [], rowCount: 0 };
  };

  const pool: PgPoolLike = {
    query: queryImpl as unknown as PgPoolLike['query'],
    async connect() {
      let snapshot: FakeRow[] | null = null;
      return {
        query: (async (text: string, values: unknown[] = []) => {
          const sql = norm(text);
          if (sql === 'BEGIN') {
            snapshot = committed.map((row) => ({ ...row }));
            return { rows: [], rowCount: 0 };
          }
          if (sql === 'COMMIT') {
            snapshot = null;
            return { rows: [], rowCount: 0 };
          }
          if (sql === 'ROLLBACK') {
            if (snapshot) committed = snapshot;
            snapshot = null;
            return { rows: [], rowCount: 0 };
          }
          return queryImpl(text, values);
        }) as unknown as PgPoolLike['query'],
        release() {},
      };
    },
    async end() {},
  };

  return { pool };
}

async function seedBattery(stores: Array<InMemoryOrionMemoryStore | PgVectorOrionMemoryStore>) {
  const now = Date.parse('2026-12-21T12:00:00.000Z');
  const records = [
    {
      id: 'm-focus',
      content: 'Prefiro blocos de foco de 45 minutos pela manhã',
      subject: 'rotina',
      value: 'blocos de foco',
      kind: 'preference' as const,
      updatedAtMs: now - 5_000,
    },
    {
      id: 'm-db',
      content: 'Decisão: usar pgvector no Neon para memória semântica',
      subject: 'arquitetura',
      value: 'pgvector',
      kind: 'decision' as const,
      updatedAtMs: now - 4_000,
    },
    {
      id: 'm-expired',
      content: 'Lembrete antigo de foco pela manhã',
      kind: 'event' as const,
      updatedAtMs: now - 3_000,
      expiresAtMs: now - 1_000,
    },
    {
      id: 'm-superseded',
      content: 'Decisão antiga: usar MySQL',
      subject: 'db_choice',
      value: 'mysql',
      kind: 'decision' as const,
      updatedAtMs: now - 2_000,
    },
    {
      id: 'm-event',
      content: 'Reunião de planejamento na sexta-feira',
      kind: 'event' as const,
      updatedAtMs: now - 1_000,
    },
  ];
  for (const store of stores) {
    for (const record of records) {
      await store.upsert(
        {
          accountId: 'acc-parity',
          projectId: 'proj-parity',
          ...record,
        },
        { nowMs: record.updatedAtMs },
      );
    }
    // Supersede one record deterministically in both drivers (exercises includeInactive).
    const replacement = await store.upsert(
      {
        accountId: 'acc-parity',
        projectId: 'proj-parity',
        id: 'm-replacement',
        content: 'Decisão nova: usar PostgreSQL',
        subject: 'db_choice',
        value: 'postgres',
        kind: 'decision',
        updatedAtMs: now - 1_500,
      },
      { nowMs: now - 1_500, supersedeContradictions: true },
    );
    assert.equal(replacement.contradictions.length, 1);
    assert.equal(replacement.contradictions[0]?.existingId, 'm-superseded');
  }
  return now;
}

test('P6-DB-02: in-memory and pgvector evaluate the same candidates and produce identical search hits', async () => {
  const memoryStore = new InMemoryOrionMemoryStore();
  const pgStore = new PgVectorOrionMemoryStore(createFaithfulPgPool().pool);
  const now = await seedBattery([memoryStore, pgStore]);

  const queries = [
    { query: 'foco pela manhã 45 minutos', limit: 2 },
    { query: 'decidir arquitetura banco pgvector', limit: 3 },
    { query: 'reunião planejamento sexta', limit: 2 },
    { query: 'foco', limit: 3, kind: 'event' as const, includeExpired: true, includeInactive: true },
    { query: 'foco', limit: 3, includeInactive: true },
    { query: '', limit: 4 },
  ];

  for (const params of queries) {
    const [memoryHits, pgHits] = await Promise.all([
      memoryStore.search({
        accountId: 'acc-parity',
        projectId: 'proj-parity',
        nowMs: now,
        ...params,
      }),
      pgStore.search({
        accountId: 'acc-parity',
        projectId: 'proj-parity',
        nowMs: now,
        ...params,
      }),
    ]);
    assert.deepEqual(
      pgHits.map((hit) => hit.memory.id),
      memoryHits.map((hit) => hit.memory.id),
      `candidate/ranking parity for ${JSON.stringify(params)}`,
    );
    assert.deepEqual(
      pgHits.map((hit) => hit.score),
      memoryHits.map((hit) => hit.score),
      `score parity for ${JSON.stringify(params)}`,
    );
  }
});

test('P6-DB-02: both drivers pre-select top candidates by similarity before applying the 1000 cap', async () => {
  const memoryStore = new InMemoryOrionMemoryStore();
  const pgStore = new PgVectorOrionMemoryStore(createFaithfulPgPool().pool);
  const now = Date.parse('2026-12-21T12:00:00.000Z');
  const total = ORION_MEMORY_MAX_CANDIDATES + 5;
  const targetContent = 'agulha semantica unica zeta';
  for (let i = 0; i < total; i++) {
    const id = i === total - 1 ? 'target-last' : `neutral-${String(i).padStart(4, '0')}`;
    const content = i === total - 1 ? targetContent : `registro neutro numero ${i} sobre rotina`;
    for (const store of [memoryStore, pgStore]) {
      await store.upsert(
        {
          accountId: 'acc-cap',
          projectId: 'proj-cap',
          id,
          content,
          kind: 'note',
        },
        { nowMs: now + i },
      );
    }
  }

  const [memoryHits, pgHits] = await Promise.all([
    memoryStore.search({
      accountId: 'acc-cap',
      projectId: 'proj-cap',
      query: targetContent,
      limit: 1,
      nowMs: now + total,
    }),
    pgStore.search({
      accountId: 'acc-cap',
      projectId: 'proj-cap',
      query: targetContent,
      limit: 1,
      nowMs: now + total,
    }),
  ]);
  // Inserted last (outside the first 1000). Old insertion-order slicing dropped it in-memory.
  assert.equal(pgHits[0]?.memory.id, 'target-last');
  assert.equal(memoryHits[0]?.memory.id, 'target-last');
  assert.deepEqual(
    pgHits.map((hit) => hit.memory.id),
    memoryHits.map((hit) => hit.memory.id),
  );
});
