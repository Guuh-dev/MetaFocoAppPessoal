import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCalendarPermissionDescriptor,
  deriveChatTitle,
  extractCalendarEventsFromMarkdown,
  mergeUniqueMemories,
  resolveCalendarActionWithFallback,
  sanitizeFirestoreId,
  sanitizeQuickReplies,
} from './orionMemoryHelpers';
import { detectCalendarWriteIntent } from './calendarHelpers';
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

test('extractCalendarEventsFromMarkdown skips emoji metadata bullets like Data/Horário and prevents bogus events', () => {
  const markdown = [
    'Aqui está sua agenda atual:',
    '- 📅 **Data:** Hoje (05/12/2026)',
    '- ⏰ **Horário:** 14:00 às 14:45',
    '- 🎨 **Cor:** Uva (Foco Profundo)',
    '- 🎯 **Deep Work: Arquitetura de Software**',
    '  - 📅 Data: Hoje (05/12/2026)',
    '  - ⏰ Horário: 14:00 às 15:00',
    '  - 🎨 Cor: Uva (Foco Profundo)',
  ].join('\n');

  const events = extractCalendarEventsFromMarkdown(markdown, '2026-12-05');
  assert.equal(events.length, 1);
  assert.equal(events[0].titulo, 'Deep Work: Arquitetura de Software');
  assert.equal(events[0].horario, '14:00');
});

test('resolveCalendarActionWithFallback suppresses creations on read-only queries and builds delete pop-up with calendarId', () => {
  const sampleEvents = [
    {
      id: 'evt-prosp-1',
      calendarId: 'secondary@group.calendar.google.com',
      calendarName: 'Prospecção',
      calendarPrimary: false,
      canEdit: true,
      accountEmail: 'trabalho@gmail.com',
      summary: 'PROSPECÇÃO: verificar leads da semana',
      date: '2026-12-05',
      startTime: '10:00',
      endTime: '11:00',
      allDay: false,
      fromMeta: false,
    },
    {
      id: 'evt-dw-1',
      calendarId: 'primary',
      calendarName: 'Agenda Principal',
      calendarPrimary: true,
      canEdit: true,
      accountEmail: 'pessoal@gmail.com',
      summary: 'Deep Work: Arquitetura de Software',
      date: '2026-12-05',
      startTime: '14:00',
      endTime: '15:00',
      allDay: false,
      fromMeta: true,
    },
  ];

  // Read-only query must NOT trigger a create pop-up even if AI wrote bullet summaries
  const readOnlyResult = resolveCalendarActionWithFallback({
    rawAction: {
      tipo: 'gerenciar_google_calendar',
      eventosGoogleParaCriar: [
        { titulo: 'Horário:', data: '2026-12-05', horario: '14:00', duracaoMin: 45 },
      ],
    },
    userPrompt: 'Olhe meu google calendar atual inteiro',
    aiResponseText: '- 🎯 **Deep Work** (05/12 às 14:00)',
    todayStr: '2026-12-05',
    googleConnected: true,
    calendarEvents: sampleEvents,
  });
  assert.equal(readOnlyResult, undefined);

  // Explicit "Exclua tudo" must populate delete fallback with each event's calendarId and accountEmail
  const deleteAllResult = resolveCalendarActionWithFallback({
    rawAction: { tipo: 'nenhuma' },
    userPrompt: 'Exclua tudo do meu Google Calendar',
    aiResponseText: 'Preparei a exclusão dos seus eventos no pop-up.',
    todayStr: '2026-12-05',
    googleConnected: true,
    calendarEvents: sampleEvents,
  });
  assert.ok(deleteAllResult);
  assert.equal(deleteAllResult.tipo, 'gerenciar_google_calendar');
  assert.equal(deleteAllResult.eventosGoogleParaExcluir?.length, 2);
  assert.equal(
    deleteAllResult.eventosGoogleParaExcluir?.[0].calendarId,
    'secondary@group.calendar.google.com',
  );
  assert.equal(deleteAllResult.eventosGoogleParaExcluir?.[0].accountEmail, 'trabalho@gmail.com');
  assert.equal(deleteAllResult.eventosGoogleParaExcluir?.[1].calendarId, 'primary');
  assert.equal(deleteAllResult.eventosGoogleParaExcluir?.[1].accountEmail, 'pessoal@gmail.com');

  const desc = buildCalendarPermissionDescriptor(deleteAllResult);
  assert.ok(desc);
  assert.equal(desc.isDestructive, true);
  assert.equal(desc.canAlwaysAllow, false);
});

test('resolveCalendarActionWithFallback strips Google birthday/fromGmail read-only events from delete actions', () => {
  const eventsWithBirthday = [
    {
      id: 'evt-normal-1',
      calendarId: 'primary',
      calendarName: 'Principal',
      calendarPrimary: true,
      canEdit: true,
      eventType: 'default',
      summary: 'Deep Work: Arquitetura de Software',
      date: '2026-12-05',
      startTime: '14:00',
      allDay: false,
      fromMeta: true,
    },
    {
      id: 'evt-birthday-1',
      calendarId: 'primary',
      calendarName: 'Principal',
      calendarPrimary: true,
      canEdit: false,
      eventType: 'birthday',
      summary: 'Happy birthday!',
      date: '2026-12-28',
      allDay: true,
      fromMeta: false,
    },
  ];

  const resolved = resolveCalendarActionWithFallback({
    rawAction: {
      tipo: 'gerenciar_google_calendar',
      adicionarAoCalendario: true,
      eventosGoogleParaExcluir: [
        {
          googleEventId: 'evt-normal-1',
          titulo: 'Deep Work: Arquitetura de Software',
          data: '2026-12-05',
          horario: '14:00',
        },
        {
          googleEventId: 'evt-birthday-1',
          titulo: 'Happy birthday!',
          data: '2026-12-28',
          horario: 'Dia todo',
        },
      ],
    },
    userPrompt: 'Exclua tudo do meu Google Calendar',
    aiResponseText: 'Abri o pop-up para excluir.',
    todayStr: '2026-12-05',
    googleConnected: true,
    calendarEvents: eventsWithBirthday,
  });

  assert.ok(resolved);
  assert.equal(resolved.eventosGoogleParaExcluir?.length, 1);
  assert.equal(resolved.eventosGoogleParaExcluir?.[0].googleEventId, 'evt-normal-1');
});

test('resolveCalendarActionWithFallback mirrors currentAppOps missions into Google Calendar create popup and preserves calendarId', () => {
  const resolved = resolveCalendarActionWithFallback({
    rawAction: { tipo: 'nenhuma' },
    userPrompt: 'Pode sim. Crie as missões no meta e habitos, e também adicione em meu google calendar',
    aiResponseText: 'Preparei tudo no META e no Google Calendar!',
    todayStr: '2026-12-05',
    googleConnected: true,
    currentAppOps: [
      {
        tipo: 'adicionar_missoes',
        missoes: [
          {
            titulo: 'Dev & Projetos AI Studio',
            atributo: 'Projetos',
            data: '2026-12-05',
            horario: '14:00',
            duracaoMin: 180,
            xp: 80,
            moedas: 40,
          },
          {
            titulo: 'Treino de Calistenia',
            atributo: 'Saúde',
            data: '2026-12-05',
            horario: '19:00',
            duracaoMin: 60,
            xp: 60,
            moedas: 30,
          },
        ],
      },
    ],
  });

  assert.ok(resolved);
  assert.equal(resolved.tipo, 'gerenciar_google_calendar');
  assert.equal(resolved.eventosGoogleParaCriar?.length, 2);
  assert.equal(resolved.eventosGoogleParaCriar?.[0].titulo, 'Dev & Projetos AI Studio');
  assert.equal(resolved.eventosGoogleParaCriar?.[0].duracaoMin, 180);

  // Preserves calendarId when explicitly passed on rawAction
  const withCalendarId = resolveCalendarActionWithFallback({
    rawAction: {
      tipo: 'gerenciar_google_calendar',
      eventosGoogleParaCriar: [
        {
          calendarId: 'trabalho@group.calendar.google.com',
          titulo: 'Reunião de Cliente',
          data: '2026-12-06',
          horario: '10:00',
          duracaoMin: 45,
        },
      ],
    },
    userPrompt: 'Adicione na agenda de trabalho',
    aiResponseText: 'Pronto!',
    todayStr: '2026-12-05',
    googleConnected: true,
  });
  assert.equal(
    withCalendarId?.eventosGoogleParaCriar?.[0].calendarId,
    'trabalho@group.calendar.google.com',
  );
});

test('resolveCalendarActionWithFallback recovers prior Google Calendar intent after post-connect continuation prompt', () => {
  const history: ChatMessage[] = [
    {
      id: 'u1',
      role: 'user',
      content: 'Pode sim. Crie as missões no meta e habitos, e também adicione em meu google calendar',
      createdAt: '2026-12-05T12:38:00Z',
    },
    {
      id: 'a1',
      role: 'assistant',
      content: [
        'Missões para Hoje (05/12):',
        '- 🎯 [14:00 - 17:00] Dev & Projetos AI Studio (180 min | Pilar Projetos)',
        '- 🚀 [20:30 - 22:30] Sprint GitHub & Melhorias no Código (120 min | Pilar Projetos)',
      ].join('\n'),
      createdAt: '2026-12-05T12:38:05Z',
    },
  ];

  const resolved = resolveCalendarActionWithFallback({
    rawAction: { tipo: 'nenhuma' },
    userPrompt: 'Acabei de conectar o Google Calendar. Pode continuar!',
    aiResponseText: 'Perfeito! Agora que conectou, toque em Permitir uma vez no pop-up da agenda.',
    todayStr: '2026-12-05',
    googleConnected: true,
    conversationHistory: history,
  });

  assert.ok(resolved);
  assert.equal(resolved.tipo, 'gerenciar_google_calendar');
  assert.equal(resolved.eventosGoogleParaCriar?.length, 2);
  assert.equal(resolved.eventosGoogleParaCriar?.[0].titulo, 'Dev & Projetos AI Studio');
  assert.equal(resolved.eventosGoogleParaCriar?.[0].duracaoMin, 180);
});

test('detectCalendarWriteIntent catches reajuste/ajuste prompts and batch resolve preserves create+edit+delete together', () => {
  assert.equal(detectCalendarWriteIntent('Reajuste o google calendar também'), true);
  assert.equal(detectCalendarWriteIntent('Ajuste minha agenda de hoje'), true);

  const existingEvents = [
    {
      id: 'evt-dev-1',
      calendarId: 'primary',
      calendarName: 'Principal',
      calendarPrimary: true,
      canEdit: true,
      summary: '🎯 Dev & Projetos AI Studio',
      date: '2026-12-05',
      startTime: '14:00',
      endTime: '17:00',
      allDay: false,
      fromMeta: true,
    },
    {
      id: 'evt-prosp-1',
      calendarId: 'trabalho@group.calendar.google.com',
      calendarName: 'Trabalho',
      calendarPrimary: false,
      canEdit: true,
      summary: 'Pesquisa & Prospecção Freelance IA',
      date: '2026-12-05',
      startTime: '17:15',
      endTime: '18:15',
      allDay: false,
      fromMeta: true,
    },
    {
      id: 'evt-old-1',
      calendarId: 'primary',
      calendarName: 'Principal',
      calendarPrimary: true,
      canEdit: true,
      summary: 'Bloco Antigo Removido',
      date: '2026-12-05',
      startTime: '13:00',
      endTime: '13:45',
      allDay: false,
      fromMeta: false,
    },
  ];

  // Model returned arrays even with tipo === 'nenhuma', emoji-prefixed title, H:MM, and numeric colorId
  const batchResolved = resolveCalendarActionWithFallback({
    rawAction: {
      tipo: 'nenhuma',
      eventosGoogleParaCriar: [
        {
          titulo: '🎮 Tempo com Irmã / Roblox',
          data: '2026-12-05',
          horario: '9:05',
          duracaoMin: 70,
          colorId: 'colorId: 5 - Banana',
        },
      ],
      eventosGoogleParaEditar: [
        {
          googleEventId: '',
          tituloAtual: 'Dev & Projetos AI Studio',
          novaData: '2026-12-05',
          novoHorario: '16:00',
          novaDuracaoMin: 90,
          colorId: '3',
        },
        {
          googleEventId: 'evt-prosp-1',
          tituloAtual: 'Pesquisa & Prospecção Freelance IA',
          novoHorario: '17:35',
        },
      ],
      eventosGoogleParaExcluir: [
        {
          googleEventId: 'evt-old-1',
          titulo: 'Bloco Antigo Removido',
        },
      ],
    },
    userPrompt: 'Reajuste o google calendar também',
    aiResponseText: 'Abri o pop-up de permissão para você aprovar as 4 alterações.',
    todayStr: '2026-12-05',
    googleConnected: true,
    calendarEvents: existingEvents,
  });

  assert.ok(batchResolved);
  assert.equal(batchResolved.tipo, 'gerenciar_google_calendar');
  assert.equal(batchResolved.eventosGoogleParaCriar?.length, 1);
  assert.equal(batchResolved.eventosGoogleParaCriar?.[0].horario, '09:05');
  assert.equal(batchResolved.eventosGoogleParaCriar?.[0].colorId, '5');
  assert.equal(batchResolved.eventosGoogleParaEditar?.length, 2);
  assert.equal(batchResolved.eventosGoogleParaEditar?.[0].googleEventId, 'evt-dev-1');
  assert.equal(
    batchResolved.eventosGoogleParaEditar?.[1].calendarId,
    'trabalho@group.calendar.google.com',
  );
  assert.equal(batchResolved.eventosGoogleParaExcluir?.length, 1);

  const descriptor = buildCalendarPermissionDescriptor(batchResolved);
  assert.ok(descriptor);
  assert.equal(descriptor.operationCount, 4);
  assert.equal(descriptor.isDestructive, true);
  assert.equal(descriptor.details.map((d) => d.actionLabel).join(','), 'Criar,Editar,Editar,Excluir');
});

test('sanitizeQuickReplies removes assistant-to-user remarks and preserves 1st-person user chips', () => {
  const sanitized = sanitizeQuickReplies([
    'Bom jogo com sua irmã!',
    'Como ficaram os horários?',
    'Ver minha agenda de hoje',
    'Divirta-se bastante!',
  ]);

  assert.deepEqual(sanitized, [
    'Como ficaram os horários?',
    'Ver minha agenda de hoje',
  ]);
});





