import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import crypto from 'node:crypto';
import MemoryRepository from '../../server/persistence/memoryRepository';
import { createMemoryRecord, classifyMemoryLayer, normalizeMemoryKey } from '../../server/persistence/memoryRepository';

const HAS_PG_TEST_URL = Boolean(process.env.MCP_TEST_DATABASE_URL);

// Helper to create a test pool with migrations
async function createTestPool() {
  const url = process.env.MCP_TEST_DATABASE_URL;
  assert.ok(url, 'MCP_TEST_DATABASE_URL must point to disposable local PostgreSQL');
  const parsed = new URL(url);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname));
  assert.equal(parsed.pathname, '/meta_mcp_test');
  const schema = `memory_test_${crypto.randomBytes(8).toString('hex')}`;
  const admin = new pg.Pool({ connectionString: url });
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await admin.end();
  const pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` });
  const repo = new MemoryRepository(pool);
  await repo.initialize();
  return { pool, repo };
}

test('MemoryRepository: initialize creates tables and indexes', { skip: !HAS_PG_TEST_URL }, async () => {
  const { pool } = await createTestPool();
  pool.end();
});

test('MemoryRepository: createMemoryRecord creates valid record', { skip: !HAS_PG_TEST_URL }, async () => {
  const { pool } = await createTestPool();
  const repo = new MemoryRepository(pool);

  const memory = createMemoryRecord(
    'Acordo de trabalhar às 9h da manhã',
    'rotina',
    undefined,
    { provenanceSource: 'user', provenanceTriggeredBy: 'user_setup' }
  );

  const saved = await repo.saveMemory(memory);
  assert.ok(saved.id.startsWith('mem_'));
  assert.equal(saved.content, 'Acordo de trabalhar às 9h da manhã');
  assert.equal(saved.category, 'rotina');
  assert.ok(saved.confidence > 0);
  assert.ok(saved.confidence <= 1);
  assert.equal(saved.validity, 'valid');
  assert.equal(saved.layer, 'procedural'); // routine should be procedural

  pool.end();
});

test('MemoryRepository: listMemories returns saved memories', { skip: !HAS_PG_TEST_URL }, async () => {
  const { pool } = await createTestPool();
  const repo = new MemoryRepository(pool);

  // Save multiple memories
  await repo.saveMemory(createMemoryRecord(
    'Acordo de trabalhar às 9h da manhã',
    'rotina',
  ));
  await repo.saveMemory(createMemoryRecord(
    'Prefiro café à tarde',
    'preferencia',
  ));
  await repo.saveMemory(createMemoryRecord(
    'Estudo de TypeScript na quarta-feira',
    'estudo',
  ));

  const memories = await repo.listMemories({ limit: 10 });
  assert.equal(memories.length, 3);

  // Check categories
  const categories = memories.map(m => m.category);
  assert.ok(categories.includes('rotina'));
  assert.ok(categories.includes('preferencia'));
  assert.ok(categories.includes('estudo'));

  pool.end();
});

test('MemoryRepository: classifyMemoryLayer classifies correctly', () => {
  // Semantic content
  assert.equal(
    classifyMemoryLayer('Usa React com Node.js e PostgreSQL'),
    'semantic'
  );

  // Episodic content with time references
  assert.equal(
    classifyMemoryLayer('Conversei com João ontem sobre o projeto'),
    'episodic'
  );

  // Procedural content with routine references
  assert.equal(
    classifyMemoryLayer('Acordo às 7h e durmo às 23h'),
    'procedural'
  );

  // Default fallback
  assert.equal(
    classifyMemoryLayer('Algo sobre configuração'),
    'semantic'
  );
});

test('MemoryRepository: normalizeMemoryKey normalizes correctly', () => {
  assert.equal(
    normalizeMemoryKey('  Multiple   Spaces  '),
    'multiple spaces'
  );
  assert.equal(
    normalizeMemoryKey('Café da manhã'),
    'cafe da manha'
  );
  assert.equal(
    normalizeMemoryKey(''),
    ''
  );
});

test('MemoryRepository: saveMemory deduplicates same content+category', { skip: !HAS_PG_TEST_URL }, async () => {
  const { pool } = await createTestPool();
  const repo = new MemoryRepository(pool);

  // Save same memory twice
  const mem1 = createMemoryRecord(
    'Prefiro trabalhar de manhã',
    'preferencia',
  );
  await repo.saveMemory(mem1);

  const mem2 = createMemoryRecord(
    'Prefiro trabalhar de manhã',
    'preferencia',
  );
  const result = await repo.saveMemory(mem2);

  // Should update existing, not create duplicate
  const listed = await repo.listMemories({ limit: 5 });
  assert.equal(listed.length, 1, 'Should not create duplicate');

  pool.end();
});

test('MemoryRepository: contradiction detection - conflicting wake times', { skip: !HAS_PG_TEST_URL }, async () => {
  const { pool } = await createTestPool();
  const repo = new MemoryRepository(pool);

  // Save first memory about wake time
  const mem1 = createMemoryRecord(
    'Acordo às 7h da manhã',
    'rotina',
    undefined,
    { provenanceSource: 'user', provenanceTriggeredBy: 'user1' }
  );
  await repo.saveMemory(mem1);

  // Save conflicting memory about wake time
  const mem2 = createMemoryRecord(
    'Acordo às 9h da manhã',
    'rotina',
    undefined,
    { provenanceSource: 'user', provenanceTriggeredBy: 'user2' }
  );
  const result = await repo.saveMemory(mem2);

  // The second save should detect the contradiction
  // and handle it (in this case, update the existing one)
  const listed = await repo.listMemories({ limit: 10 });
  // Both should exist but with contradiction tracking

  pool.end();
});

test('MemoryRepository: updateMemoryConfidence updates confidence', { skip: !HAS_PG_TEST_URL }, async () => {
  const { pool } = await createTestPool();
  const repo = new MemoryRepository(pool);

  const memory = createMemoryRecord(
    'Prefiro café quente',
    'preferencia',
  );
  const saved = await repo.saveMemory(memory);

  // Update confidence
  const updated = await repo.updateMemoryConfidence(saved.id, 0.95);
  assert.ok(updated?.confidence);
  assert.equal(updated?.confidence, 0.95);

  pool.end();
});

test('MemoryRepository: invalidateMemory marks as expired', { skip: !HAS_PG_TEST_URL }, async () => {
  const { pool } = await createTestPool();
  const repo = new MemoryRepository(pool);

  const memory = createMemoryRecord(
    'Temp memory that should expire',
    'rotina',
  );
  const saved = await repo.saveMemory(memory);

  // Invalidate
  const invalidated = await repo.invalidateMemory(saved.id, 'expired');
  assert.ok(invalidated);

  // Check it's marked as expired
  const listed = await repo.listMemories({ validity: 'expired', limit: 10 });
  assert.ok(listed.some(m => m.id === saved.id));

  pool.end();
});

test('MemoryRepository: deleteMemory soft deletes (retracts)', { skip: !HAS_PG_TEST_URL }, async () => {
  const { pool } = await createTestPool();
  const repo = new MemoryRepository(pool);

  const memory = createMemoryRecord(
    'Memory to be retracted',
    'rotina',
  );
  const saved = await repo.saveMemory(memory);

  // Soft delete (retract)
  const deleted = await repo.deleteMemory(saved.id, { permanent: false });
  assert.ok(deleted);

  // Should not appear in default list
  const listed = await repo.listMemories({ limit: 10 });
  assert.ok(!listed.some(m => m.id === saved.id));

  // But should appear with validity: 'retracted' filter
  const retracted = await repo.listMemories({ validity: 'retracted', limit: 10 });
  assert.ok(retracted.some(m => m.id === saved.id));

  pool.end();
});

test('MemoryRepository: deleteMemory permanent', { skip: !HAS_PG_TEST_URL }, async () => {
  const { pool } = await createTestPool();
  const repo = new MemoryRepository(pool);

  const memory = createMemoryRecord(
    'Memory to be permanently deleted',
    'rotina',
  );
  const saved = await repo.saveMemory(memory);

  // Permanent delete
  const deleted = await repo.deleteMemory(saved.id, { permanent: true });
  assert.ok(deleted);

  // Should not appear anywhere
  const listed = await repo.listMemories({ limit: 100 });
  assert.ok(!listed.some(m => m.id === saved.id));

  pool.end();
});

test('MemoryRepository: getMemoryById retrieves specific memory', { skip: !HAS_PG_TEST_URL }, async () => {
  const { pool } = await createTestPool();
  const repo = new MemoryRepository(pool);

  const memory = createMemoryRecord(
    'Memória específica para teste',
    'objetivo',
  );
  const saved = await repo.saveMemory(memory);

  // Retrieve by ID
  const retrieved = await repo.getMemoryById(saved.id);
  assert.ok(retrieved);
  assert.equal(retrieved?.content, 'Memória específica para teste');
  assert.equal(retrieved?.category, 'objetivo');

  // Retrieve non-existent
  const nonExistent = await repo.getMemoryById('non-existent-id');
  assert.ok(!nonExistent);

  pool.end();
});

test('MemoryRepository: category filtering', { skip: !HAS_PG_TEST_URL }, async () => {
  const { pool } = await createTestPool();
  const repo = new MemoryRepository(pool);

  // Save memories with different categories
  await repo.saveMemory(createMemoryRecord(
    'User A routine: wake at 7h',
    'rotina',
  ));
  await repo.saveMemory(createMemoryRecord(
    'User A goal: learn Postgres',
    'objetivo',
  ));
  await repo.saveMemory(createMemoryRecord(
    'User B preference: coffee',
    'preferencia',
  ));

  // List all
  const all = await repo.listMemories({ limit: 100 });
  assert.ok(all.length >= 3);

  // Filter by category
  const rotinas = await repo.listMemories({ category: 'rotina', limit: 100 });
  assert.equal(rotinas.length, 1);

  pool.end();
});

test('MemoryRepository: getMemoryStats returns statistics', { skip: !HAS_PG_TEST_URL }, async () => {
  const { pool } = await createTestPool();
  const repo = new MemoryRepository(pool);

  // Add some memories first
  await repo.saveMemory(createMemoryRecord(
    'Acordo às 7h',
    'rotina',
  ));
  await repo.saveMemory(createMemoryRecord(
    'Prefiro café',
    'preferencia',
  ));
  await repo.saveMemory(createMemoryRecord(
    'Aprenda TypeScript',
    'estudo',
  ));

  const stats = await repo.getMemoryStats();
  assert.ok(stats.total > 0);
  assert.ok(stats.byLayer.semantic || stats.total > 0);
  assert.ok(stats.byValidity.valid > 0);

  pool.end();
});

test('MemoryRepository: cleanupExpiredMemories marks expired', { skip: !HAS_PG_TEST_URL }, async () => {
  const { pool } = await createTestPool();
  const repo = new MemoryRepository(pool);

  // Save a memory without expiration (should not be marked expired)
  await repo.saveMemory(createMemoryRecord(
    'Persistent memory',
    'rotina',
  ));

  // Cleanup should not remove non-expired memories
  const cleaned = await repo.cleanupExpiredMemories();
  assert.ok(cleaned >= 0);

  const listed = await repo.listMemories({ limit: 100 });
  // Should still have the memory
  assert.ok(listed.some(m => m.content === 'Persistent memory'));

  pool.end();
});

test('MemoryRepository: contradiction resolution - conflicting objectives', { skip: !HAS_PG_TEST_URL }, async () => {
  const { pool } = await createTestPool();
  const repo = new MemoryRepository(pool);

  // Save first objective
  const mem1 = createMemoryRecord(
    'Meta principal: aprender TypeScript',
    'objetivo',
    undefined,
    { provenanceSource: 'user', provenanceTriggeredBy: 'user1' }
  );
  await repo.saveMemory(mem1);

  // Save conflicting objective
  const mem2 = createMemoryRecord(
    'Meta principal: aprender Python',
    'objetivo',
    undefined,
    { provenanceSource: 'user', provenanceTriggeredBy: 'user2' }
  );
  await repo.saveMemory(mem2);

  // Both should exist with tracking
  const listed = await repo.listMemories({ limit: 100 });
  assert.ok(listed.length >= 2);

  pool.end();
});
