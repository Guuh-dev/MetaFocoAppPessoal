import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createMetaApp } from '../../server';
import {
  InMemoryOrionMemoryStore,
  PgVectorOrionMemoryStore,
  ORION_MEMORY_REDACTED,
  computeDeterministicEmbedding,
  redactOrionMemorySecrets,
  sanitizeOrionMemoryMetadata,
} from '../../server/orion/memoryStore';
import type { PgPoolLike } from '../../server/mcp/pgBackend';

const NOW_MS = Date.parse('2026-12-21T12:00:00.000Z');

const SYNTHETIC_SECRETS = {
  openai: 'sk-proj-SYNTHSECRET1234567890abcdef',
  github: 'ghp_SYNTHSECRET1234567890abcdef',
  google: 'AIzaSySYNTHSECRET1234567890abcdefghij',
  tavily: 'tvly-SYNTHSECRET1234567890',
  bearer: 'Bearer SYNTHBEARERTOKEN123456',
  databaseUrl: 'postgres://meta_user:SYNTHDBPASS12345@db.example.com:5432/neondb',
  // Built dynamically so the repository secret scanner never flags this synthetic fixture.
  pem:
    '-----' + 'BEGIN PRIVATE KEY-----\n' +
    'SYNTHPEMMATERIAL1234567890\n' +
    '-----' + 'END PRIVATE KEY-----',
  jwt: 'eyJSYNTHHEADER1234.SYNTHPAYLOAD5678.SYNTHSIGNATURE90',
};

test('R4-SEC-03: redactOrionMemorySecrets redacts API keys, tokens, PEM, DB URLs and JWTs', () => {
  for (const secret of Object.values(SYNTHETIC_SECRETS)) {
    const redacted = redactOrionMemorySecrets(`valor sensível: ${secret} fim`);
    assert.ok(redacted.includes(ORION_MEMORY_REDACTED), `expected redaction marker for ${secret}`);
    assert.ok(!redacted.includes(secret), `secret leaked through redaction: ${secret}`);
    const fragments = secret.split(/[\s/:=@.]+/).filter((part) => part.length >= 10);
    for (const fragment of fragments) {
      assert.ok(!redacted.includes(fragment), `secret fragment leaked: ${fragment}`);
    }
  }

  // Benign productivity text stays intact (no over-redaction).
  const benign = 'Decisão do projeto: usar pgvector no Neon e revisar a semana às 19:30';
  assert.equal(redactOrionMemorySecrets(benign), benign);

  // Credential key=value pairs are redacted too.
  const kv = redactOrionMemorySecrets('password=SYNTHPASS9999 token: SYNTHTOKEN8888');
  assert.ok(!kv.includes('SYNTHPASS9999'));
  assert.ok(!kv.includes('SYNTHTOKEN8888'));
});

test('R4-SEC-03: sanitizeOrionMemoryMetadata redacts nested secrets and enforces limits', () => {
  const sanitized = sanitizeOrionMemoryMetadata({
    auth: SYNTHETIC_SECRETS.bearer,
    nested: {
      database: SYNTHETIC_SECRETS.databaseUrl,
      list: [SYNTHETIC_SECRETS.github, `ok ${SYNTHETIC_SECRETS.google}`],
    },
    big: 'x'.repeat(5000),
    deep: { a: { b: { c: { d: { e: { f: { g: 'too-deep-secret' } } } } } } },
  });
  const serialized = JSON.stringify(sanitized);
  for (const secret of Object.values(SYNTHETIC_SECRETS)) {
    assert.ok(!serialized.includes(secret), `metadata leaked secret: ${secret}`);
  }
  assert.ok(serialized.includes(ORION_MEMORY_REDACTED));
  assert.ok(String(sanitized.big).length <= 2000);
  assert.ok(serialized.includes('[TRUNCATED]'));

  // Circular structures do not throw and do not leak.
  const circular: Record<string, unknown> = { note: 'ok' };
  circular.self = circular;
  const safe = sanitizeOrionMemoryMetadata(circular);
  assert.equal(safe.note, 'ok');
  assert.ok(JSON.stringify(safe).includes('[CIRCULAR]'));

  // Oversized metadata collapses to a truncation marker.
  const huge: Record<string, unknown> = {};
  for (let i = 0; i < 100; i++) huge[`k${i}`] = 'y'.repeat(1900);
  const collapsed = sanitizeOrionMemoryMetadata(huge);
  assert.equal(collapsed.truncated, true);
});

test('R4-SEC-03: memory upsert never persists or embeds raw secrets (in-memory and pgvector)', async () => {
  const rawContent = [
    'Minha chave é',
    SYNTHETIC_SECRETS.openai,
    'e o token GitHub',
    SYNTHETIC_SECRETS.github,
    'com Google',
    SYNTHETIC_SECRETS.google,
    'e Tavily',
    SYNTHETIC_SECRETS.tavily,
    'além de',
    SYNTHETIC_SECRETS.bearer,
    'e banco',
    SYNTHETIC_SECRETS.databaseUrl,
    'e chave PEM',
    SYNTHETIC_SECRETS.pem,
    'e JWT',
    SYNTHETIC_SECRETS.jwt,
  ].join(' ');
  const rawSubject = `subject token=SYNTHTOKENVALUE1234 ${SYNTHETIC_SECRETS.openai}`;
  const rawValue = `${SYNTHETIC_SECRETS.google} ${SYNTHETIC_SECRETS.tavily}`;
  const rawMetadata = {
    authorization: SYNTHETIC_SECRETS.bearer,
    nested: { password: 'SYNTHPASSWORD9876', url: SYNTHETIC_SECRETS.databaseUrl },
    token: SYNTHETIC_SECRETS.github,
  };

  const rawEmbedding = computeDeterministicEmbedding(`${rawContent} ${rawSubject} ${rawValue}`);
  const rawMarkers = [
    ...Object.values(SYNTHETIC_SECRETS),
    'SYNTHTOKENVALUE1234',
    'SYNTHPASSWORD9876',
  ];

  // ── In-memory driver ──
  const memoryStore = new InMemoryOrionMemoryStore();
  const memoryResult = await memoryStore.upsert(
    {
      accountId: 'acc-sec',
      projectId: 'proj-sec',
      id: 'mem-secret',
      content: rawContent,
      subject: rawSubject,
      value: rawValue,
      metadata: rawMetadata,
      // Caller-supplied embedding from unsanitized text must be discarded when redaction occurs.
      embedding: rawEmbedding,
    },
    { nowMs: NOW_MS },
  );
  const storedMemory = await memoryStore.get({
    accountId: 'acc-sec',
    projectId: 'proj-sec',
    id: 'mem-secret',
  });
  assert.ok(storedMemory);
  const serializedMemory = JSON.stringify(storedMemory);
  for (const marker of rawMarkers) {
    assert.ok(!serializedMemory.includes(marker), `in-memory record leaked secret: ${marker}`);
  }
  assert.ok(storedMemory.content.includes(ORION_MEMORY_REDACTED));
  assert.ok(storedMemory.subject.includes(ORION_MEMORY_REDACTED));
  assert.ok(storedMemory.value.includes(ORION_MEMORY_REDACTED));
  const expectedEmbedding = computeDeterministicEmbedding(
    `${storedMemory.content} ${storedMemory.subject} ${storedMemory.value}`.trim(),
  );
  assert.deepEqual(storedMemory.embedding, expectedEmbedding);
  assert.notDeepEqual(storedMemory.embedding, rawEmbedding);
  assert.deepEqual(memoryResult.memory.embedding, expectedEmbedding);

  // ── pgvector driver ──
  const queries: Array<{ text: string; values?: unknown[] }> = [];
  const pool: PgPoolLike = {
    async query(text, values) {
      queries.push({ text, values });
      if (text.includes('FROM orion_memory_items')) return { rows: [], rowCount: 0 };
      return { rows: [], rowCount: 1 };
    },
    async connect() {
      return { query: pool.query, release() {} };
    },
    async end() {},
  };
  const pgStore = new PgVectorOrionMemoryStore(pool);
  const pgResult = await pgStore.upsert(
    {
      accountId: 'acc-sec',
      projectId: 'proj-sec',
      id: 'mem-secret',
      content: rawContent,
      subject: rawSubject,
      value: rawValue,
      metadata: rawMetadata,
      embedding: rawEmbedding,
    },
    { nowMs: NOW_MS },
  );
  const insertQuery = queries.find((q) => q.text.startsWith('INSERT INTO orion_memory_items'));
  assert.ok(insertQuery);
  const insertSerialized = JSON.stringify(insertQuery.values ?? []);
  for (const marker of rawMarkers) {
    assert.ok(!insertSerialized.includes(marker), `INSERT leaked secret: ${marker}`);
  }
  assert.equal(pgResult.memory.content, storedMemory.content);
  assert.deepEqual(pgResult.memory.embedding, expectedEmbedding);
  const insertedEmbedding = String(insertQuery.values?.[9] ?? '');
  assert.equal(insertedEmbedding, `[${expectedEmbedding.join(',')}]`);
});

test('R4-SEC-04: pgvector upsert rolls back supersession when the INSERT fails', async () => {
  type Row = Record<string, unknown>;
  let committed: Row[] = [
    {
      id: 'old',
      account_id: 'acc-tx',
      project_id: 'proj-tx',
      content: 'Decisão: usar MySQL',
      kind: 'decision',
      subject: 'db',
      value: 'mysql',
      status: 'active',
      importance: 0.5,
      embedding: null,
      source: 'orion',
      metadata_json: {},
      created_at: new Date(NOW_MS - 1000).toISOString(),
      updated_at: new Date(NOW_MS - 1000).toISOString(),
      expires_at: null,
      superseded_by: null,
    },
  ];
  const statements: string[] = [];

  const pool: PgPoolLike = {
    async query(text, values = []) {
      statements.push(text);
      if (text.includes('FROM orion_memory_items')) {
        const [accountId, projectId] = values;
        const scoped = committed.filter(
          (r) => r.account_id === accountId && r.project_id === projectId,
        );
        return { rows: scoped.map((r) => ({ ...r })) as never[], rowCount: scoped.length };
      }
      return { rows: [], rowCount: 1 };
    },
    async connect() {
      let working: Row[] | null = null;
      const c = {
        async query(text: string, values: unknown[] = []) {
          statements.push(text);
          if (text === 'BEGIN') {
            working = committed.map((r) => ({ ...r }));
            return { rows: [], rowCount: 0 };
          }
          if (text === 'COMMIT') {
            if (working) committed = working;
            working = null;
            return { rows: [], rowCount: 0 };
          }
          if (text === 'ROLLBACK') {
            working = null;
            return { rows: [], rowCount: 0 };
          }
          if (text.startsWith('UPDATE orion_memory_items')) {
            const [accountId, projectId, id, supersededBy, updatedAt] = values;
            const rows = working ?? committed;
            for (const row of rows) {
              if (row.account_id === accountId && row.project_id === projectId && row.id === id) {
                row.status = 'superseded';
                row.superseded_by = String(supersededBy);
                row.updated_at = updatedAt;
              }
            }
            return { rows: [], rowCount: 1 };
          }
          if (text.startsWith('INSERT INTO orion_memory_items')) {
            throw new Error('synthetic_insert_failure');
          }
          return { rows: [], rowCount: 0 };
        },
        release() {},
      };
      return c;
    },
    async end() {},
  };

  const store = new PgVectorOrionMemoryStore(pool);
  await assert.rejects(
    store.upsert(
      {
        accountId: 'acc-tx',
        projectId: 'proj-tx',
        id: 'new',
        content: 'Decisão: usar PostgreSQL',
        subject: 'db',
        value: 'postgres',
        kind: 'decision',
      },
      { nowMs: NOW_MS, supersedeContradictions: true },
    ),
    /synthetic_insert_failure/,
  );

  assert.ok(statements.includes('BEGIN'));
  assert.ok(statements.indexOf('BEGIN') < statements.findIndex((s) => s.startsWith('UPDATE orion_memory_items')));
  assert.ok(statements.some((s) => s.startsWith('UPDATE orion_memory_items')));
  assert.ok(statements.some((s) => s.startsWith('INSERT INTO orion_memory_items')));
  assert.equal(statements[statements.length - 1], 'ROLLBACK');
  assert.ok(!statements.includes('COMMIT'));

  // The old memory stayed active and unlinked after the failed transaction.
  assert.equal(committed.length, 1);
  assert.equal(committed[0].status, 'active');
  assert.equal(committed[0].superseded_by, null);
});

test('R4-SEC-05: without pgvector, base v3 stays on Postgres and the memory API answers 503', async () => {
  const apiKey = 'r4_sec_05_optional_pgvector_key_123456';
  const applied: number[] = [];
  const queryImpl = async (text: string, values: unknown[] = []) => {
    if (/CREATE EXTENSION IF NOT EXISTS vector|vector\(768\)|USING hnsw/i.test(text)) {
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

  const app = await createMetaApp({
    enableViteDev: false,
    restoreWhatsApp: false,
    mcpInMemory: true,
    v3PgPool: pool,
    env: { NODE_ENV: 'production', META_API_KEY: apiKey },
    nowFn: () => NOW_MS,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const headers = { Authorization: `Bearer ${apiKey}` };

  try {
    const healthRes = await fetch(`${baseUrl}/api/health`, { headers });
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as {
      v3PostgresStorage: string;
      orionMemoryStorage: string;
    };
    assert.equal(health.v3PostgresStorage, 'postgres');
    assert.equal(health.orionMemoryStorage, 'unavailable');
    assert.ok(applied.includes(3));
    assert.ok(!applied.includes(4));

    const memoriesRes = await fetch(`${baseUrl}/api/orion/memories?projectId=p1`, { headers });
    assert.equal(memoriesRes.status, 503);
    const memoriesText = await memoriesRes.text();
    assert.ok(!memoriesText.includes('orion_memory_pgvector_unavailable'));
    assert.ok(!memoriesText.includes('vector'));

    const budgetRes = await fetch(`${baseUrl}/api/orion/budget`, { headers });
    assert.equal(budgetRes.status, 200);
    const budget = (await budgetRes.json()) as { storage: string };
    assert.equal(budget.storage, 'postgres');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
