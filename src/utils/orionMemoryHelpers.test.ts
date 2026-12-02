import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCalendarPermissionDescriptor,
  deriveChatTitle,
  mergeUniqueMemories,
  sanitizeFirestoreId,
} from './orionMemoryHelpers';
import type { ChatMessage, OrionMemory } from '../types/meta';

test('sanitizeFirestoreId strips disallowed characters and enforces max 128 chars', () => {
  assert.equal(sanitizeFirestoreId('chat-abc_123'), 'chat-abc_123');
  assert.equal(sanitizeFirestoreId('bad id/with$chars!'), 'bad_id_with_chars_');
  assert.ok(sanitizeFirestoreId('a'.repeat(200)).length === 128);
  assert.ok(sanitizeFirestoreId('!!!', 'mem').startsWith('___'));
});

test('mergeUniqueMemories deduplicates accent/case variants and clamps to 500 chars', () => {
  const existing: OrionMemory[] = [
    {
      id: 'mem-1',
      content: 'Acorda às 07:00 todos os dias',
      category: 'rotina',
      source: 'orion',
      createdAt: '2026-12-01T10:00:00Z',
      updatedAt: '2026-12-01T10:00:00Z',
    },
  ];

  const { nextMemories, added } = mergeUniqueMemories(
    existing,
    [
      { content: 'acorda as 07:00   todos os dias', category: 'rotina' },
      { content: 'Trabalha no projeto Antigravity à tarde', category: 'objetivo' },
      { content: 'x'.repeat(650), category: 'estudo' },
    ],
    '2026-12-02T12:00:00Z',
  );

  assert.equal(added.length, 2);
  assert.equal(nextMemories.length, 3);
  assert.equal(added[0].content, 'Trabalha no projeto Antigravity à tarde');
  assert.equal(added[1].content.length, 500);
});

test('deriveChatTitle extracts clean short title from first user message', () => {
  const msgs: ChatMessage[] = [
    {
      id: 'm1',
      role: 'user',
      content: 'Quero montar minha rotina perfeita com foco no projeto Antigravity à tarde',
      createdAt: '2026-12-02T12:00:00Z',
    },
  ];
  const title = deriveChatTitle(msgs);
  assert.ok(title.length <= 44);
  assert.ok(title.endsWith('…'));
  assert.equal(deriveChatTitle([]), 'Nova conversa');
});

test('buildCalendarPermissionDescriptor flags deletions as destructive and disables Always Allow', () => {
  const deleteDesc = buildCalendarPermissionDescriptor({
    tipo: 'gerenciar_google_calendar',
    eventosGoogleParaExcluir: [
      {
        googleEventId: 'evt-99',
        titulo: 'Reunião antiga',
        data: '2026-12-03',
        horario: '15:00',
        motivo: 'Solicitado pelo usuário',
      },
    ],
  });

  assert.ok(deleteDesc);
  assert.equal(deleteDesc.isDestructive, true);
  assert.equal(deleteDesc.canAlwaysAllow, false);
  assert.match(deleteDesc.headline, /excluir um evento/);
  assert.match(deleteDesc.targetPill, /Reunião antiga/);

  const createDesc = buildCalendarPermissionDescriptor({
    tipo: 'gerenciar_google_calendar',
    eventosGoogleParaCriar: [
      {
        titulo: 'Deep Work Antigravity',
        data: '2026-12-03',
        horario: '14:00',
        duracaoMin: 60,
      },
    ],
  });

  assert.ok(createDesc);
  assert.equal(createDesc.isDestructive, false);
  assert.equal(createDesc.canAlwaysAllow, true);
});
