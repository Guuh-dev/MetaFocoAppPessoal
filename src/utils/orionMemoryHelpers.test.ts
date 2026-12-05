import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCalendarPermissionDescriptor,
  deriveChatTitle,
  extractCalendarEventsFromMarkdown,
  mergeUniqueMemories,
  resolveCalendarActionWithFallback,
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

test('extractCalendarEventsFromMarkdown & resolveCalendarActionWithFallback recover Google Calendar popup payloads', () => {
  const calProse = [
    'Perfeito, Gustavo! Montei a sincronização exata das suas 4 novas missões da semana direto para o seu Google Calendar:',
    '- 🎯 **Deep Work: Código & Arquitetura** (05/12 às 14:00) — *Cor: Uva (Foco Profundo)*',
    '- 📚 **Estudo Técnico de Engenharia** (06/12 às 10:00) — *Cor: Pavão (Estudos)*',
    '- 🧘 **Pausa Intencional & Desconexão** (08/12 às 14:00) — *Cor: Manjericão (Saúde)*',
    '- 📊 **Planejamento & Organização Semanal** (08/12 às 14:30) — *Cor: Lavanda (Rotina)*',
    'Abri o **pop-up de permissão** na tela para você aprovar o envio ao Google Calendar.',
  ].join('\n');

  const events = extractCalendarEventsFromMarkdown(calProse, '2026-12-05');
  assert.equal(events.length, 4);
  assert.equal(events[0].data, '2026-12-05');
  assert.equal(events[0].horario, '14:00');
  assert.equal(events[0].colorId, '3'); // Uva
  assert.equal(events[1].colorId, '7'); // Pavão
  assert.equal(events[2].colorId, '10'); // Manjericão
  assert.equal(events[3].colorId, '1'); // Lavanda

  const resolved = resolveCalendarActionWithFallback({
    rawAction: { tipo: 'nenhuma' },
    userPrompt: 'Sincronizar no Google Calendar',
    aiResponseText: calProse,
    todayStr: '2026-12-05',
    googleConnected: true,
  });

  assert.ok(resolved);
  assert.equal(resolved.tipo, 'gerenciar_google_calendar');
  assert.equal(resolved.eventosGoogleParaCriar?.length, 4);

  const descriptor = buildCalendarPermissionDescriptor(resolved);
  assert.ok(descriptor);
  assert.equal(descriptor.operationCount, 4);
  assert.equal(descriptor.details[0].colorName, 'Uva');
});

