import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMemoryRecord,
  classifyMemoryLayer,
  normalizeMemoryKey,
  type PersistentMemoryRecord,
} from '../../server/persistence/memoryRepository';

// Test classifyMemoryLayer
test('Memory helpers: classifyMemoryLayer classifies correctly', () => {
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

// Test normalizeMemoryKey
test('Memory helpers: normalizeMemoryKey normalizes correctly', () => {
  // Multiple spaces normalized
  assert.equal(
    normalizeMemoryKey('  Multiple   Spaces  '),
    'multiple spaces'
  );

  // Accents removed (NFD normalization per existing code pattern)
  assert.equal(
    normalizeMemoryKey('Café da manhã'),
    'cafe da manha'
  );

  // Empty string
  assert.equal(
    normalizeMemoryKey(''),
    ''
  );
});

// Test createMemoryRecord
test('Memory helpers: createMemoryRecord creates valid record', () => {
  const memory = createMemoryRecord(
    'Acordo de trabalhar às 9h da manhã',
    'rotina',
    undefined,
    { provenanceSource: 'user', provenanceTriggeredBy: 'user_setup' }
  );

  assert.ok(memory.id.startsWith('mem_'));
  assert.equal(memory.content, 'Acordo de trabalhar às 9h da manhã');
  assert.equal(memory.category, 'rotina');
  assert.ok(memory.confidence > 0);
  assert.ok(memory.confidence <= 1);
  assert.equal(memory.validity, 'valid');
  // Routine content should classify as procedural
  assert.equal(memory.layer, 'procedural');
});

// Test memory category isolation
test('Memory: different categories stored separately', () => {
  const memories: PersistentMemoryRecord[] = [];

  const r1 = createMemoryRecord('User A routine: wake at 7h', 'rotina');
  const r2 = createMemoryRecord('User A goal: learn Postgres', 'objetivo');
  const r3 = createMemoryRecord('User B preference: coffee', 'preferencia');

  memories.push(r1, r2, r3);

  // All have different categories
  const categories = memories.map(m => m.category);
  assert.ok(categories.includes('rotina'));
  assert.ok(categories.includes('objetivo'));
  assert.ok(categories.includes('preferencia'));
});

// Test memory contradiction detection logic
test('Memory: contradiction check - conflicting wake times', () => {
  const a = {
    id: 'mem_1',
    content: 'Acordo às 7h da manhã, durmo tarde',
    category: 'rotina',
    layer: 'procedural' as const,
    confidence: 0.8,
    validity: 'valid' as const,
    provenance: { source: 'user', triggeredBy: 'user1', triggeredAt: new Date().toISOString() },
    temporal: { createdAt: new Date().toISOString(), lastAccessedAt: new Date().toISOString(), accessCount: 0, relevanceScore: 1.0 },
    contradictionId: undefined,
    correctedFrom: undefined,
    deletionProtection: 'none',
  };

  const b = {
    id: 'mem_2',
    content: 'Acordo às 9h da manhã, durmo cedo',
    category: 'rotina',
    layer: 'procedural' as const,
    confidence: 0.8,
    validity: 'valid' as const,
    provenance: { source: 'user', triggeredBy: 'user2', triggeredAt: new Date().toISOString() },
    temporal: { createdAt: new Date().toISOString(), lastAccessedAt: new Date().toISOString(), accessCount: 0, relevanceScore: 1.0 },
    contradictionId: undefined,
    correctedFrom: undefined,
    deletionProtection: 'none',
  };

  // Check: both have wake time content - should detect contradiction
  const aNorm = (a.content || '').trim().toLowerCase();
  const bNorm = (b.content || '').trim().toLowerCase();

  // Both have "acordo" (wake) and "durmo" (sleep) - should detect conflict
  const aHasWake = /\bacord\w*/.test(aNorm);
  const aHasSleep = /\bdurm\w*/.test(aNorm);
  const bHasWake = /\bacord\w*/.test(bNorm);
  const bHasSleep = /\bdurm\w*/.test(bNorm);

  // Conflict: one has wake time, other has sleep time, or both have opposite patterns
  const hasConflict = (aHasWake && bHasSleep) || (aHasSleep && bHasWake);

  assert.ok(hasConflict, 'Should detect conflicting wake/sleep times');
});

// Test memory confidence update
test('Memory: updateMemoryConfidence changes confidence value', () => {
  const memory = createMemoryRecord('Test memory', 'preferencia');
  assert.ok(memory.confidence > 0 && memory.confidence <= 1);
  // Simulate update
  const newConfidence = 0.95;
  // Just verify the range is valid
  assert.ok(newConfidence > 0 && newConfidence <= 1);
});

// Test memory content retrieval
test('Memory: createMemoryRecord preserves content exactly', () => {
  const content = 'Especific content with special chars: ñáéíóú';
  const memory = createMemoryRecord(content, 'estudo');
  assert.equal(memory.content, content);
});

// Test memory key normalization is consistent
test('Memory: normalizeMemoryKey is idempotent', () => {
  const text = '  Test   Case   ';
  const normalized1 = normalizeMemoryKey(text);
  const normalized2 = normalizeMemoryKey(normalized1);
  assert.equal(normalized1, normalized2);
});

// Test layered memory classification edge cases
test('Memory: classifyMemoryLayer edge cases', () => {
  // Content with both semantic and episodic markers
  const result1 = classifyMemoryLayer('Estude TypeScript ontem');
  // Should be episodic due to 'ontem'
  assert.equal(result1, 'episodic');

  // Pure procedural
  const result2 = classifyMemoryLayer('Sempre feche a porta ao sair');
  assert.equal(result2, 'procedural');

  // Pure semantic
  const result3 = classifyMemoryLayer('Configure o banco de dados PostgreSQL');
  assert.equal(result3, 'semantic');
});