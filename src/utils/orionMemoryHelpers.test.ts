import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCalendarPermissionDescriptor,
  buildCalendarReverseDeleteAction,
  buildConversationTurnSummary,
  deriveChatTitle,
  extractImplicitUserMemories,
  extractMemoryTopicSlot,
  findDuplicateCalendarEvents,
  mergeUniqueMemories,
  rankMemoriesForPrompt,
  resolveCalendarActionWithFallback,
  sanitizeFirestoreId,
  sanitizeQuickReplies,
} from './orionMemoryHelpers';
import { detectCalendarWriteIntent } from './calendarHelpers';
import type { ChatMessage, GoogleCalendarEvent, OrionMemory } from '../types/meta';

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

test('universal tomorrow deletion queues only real editable Calendar events', () => {
  const tomorrowEvents: GoogleCalendarEvent[] = [
    {
      id: 'evt-tomorrow',
      calendarId: 'primary',
      summary: 'Consulta',
      date: '2026-12-07',
      startTime: '10:00',
      canEdit: true,
    },
    {
      id: 'evt-other-day',
      calendarId: 'primary',
      summary: 'Outra data',
      date: '2026-12-08',
      canEdit: true,
    },
    {
      id: 'evt-readonly',
      calendarId: 'primary',
      summary: 'Aniversário',
      date: '2026-12-07',
      canEdit: false,
    },
  ];
  const resolved = resolveCalendarActionWithFallback({
    rawAction: {
      tipo: 'gerenciar_google_calendar',
      adicionarAoCalendario: true,
      eventosGoogleParaExcluir: [
        { googleEventId: 'evt-other-day', titulo: 'Outra data', data: '2026-12-08' },
      ],
    },
    userPrompt: 'Preciso que exclua tudo de amanhã.',
    aiResponseText: 'Preparei a exclusão.',
    todayStr: '2026-12-06',
    googleConnected: true,
    calendarEvents: tomorrowEvents,
  });
  assert.ok(resolved);
  assert.deepEqual(
    resolved.eventosGoogleParaExcluir?.map((event) => event.googleEventId),
    ['evt-tomorrow'],
  );
  const descriptor = buildCalendarPermissionDescriptor(resolved);
  assert.ok(descriptor);
  assert.deepEqual(descriptor.details.map((item) => item.title), ['Consulta']);

  assert.equal(
    resolveCalendarActionWithFallback({
      rawAction: { tipo: 'nenhuma' },
      userPrompt: 'Preciso que exclua tudo de amanhã.',
      aiResponseText: 'Preparei a exclusão.',
      todayStr: '2026-12-06',
      googleConnected: true,
      calendarEvents: [],
    }),
    undefined,
  );
});

test('resolveCalendarActionWithFallback NEVER scrapes prose bullets (including schedule headers) into Calendar events', () => {
  const descriptiveProse = [
    'Organizei a sugestão para o restante do seu dia:',
    '- Manter apenas a grade limpa e colorida para o restante do seu dia:',
    '  - ⏰ Horário: 14:00 às 15:00',
    '  - 🎨 Cor: Uva (Foco Profundo)',
    '- 🎯 **Deep Work: Código & Arquitetura** (05/12 às 14:00) — *Cor: Uva (Foco Profundo)*',
    '- 📊 **Planejamento & Organização Semanal** (08/12 às 14:30) — *Cor: Lavanda (Rotina)*',
    'Abri o **pop-up de permissão** na tela para você aprovar o envio ao Google Calendar.',
  ].join('\n');

  const resolved = resolveCalendarActionWithFallback({
    rawAction: { tipo: 'nenhuma' },
    userPrompt: 'Sincronizar no Google Calendar',
    aiResponseText: descriptiveProse,
    todayStr: '2026-12-05',
    googleConnected: true,
  });

  assert.equal(resolved, undefined);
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

test('v2.0.0: same-day META cleanup queues Calendar deletes before replacement creates', () => {
  const today = '2026-12-07';
  const events: GoogleCalendarEvent[] = [
    {
      id: 'evt-old-19',
      calendarId: 'primary',
      calendarName: 'Principal',
      calendarPrimary: true,
      canEdit: true,
      summary: 'Bloco anterior',
      date: today,
      startTime: '19:00',
      endTime: '20:00',
      allDay: false,
      fromMeta: true,
    },
    {
      id: 'evt-old-20',
      calendarId: 'primary',
      calendarName: 'Principal',
      calendarPrimary: true,
      canEdit: true,
      summary: 'GitHub Focus antigo',
      date: today,
      startTime: '20:00',
      endTime: '21:00',
      allDay: false,
      fromMeta: true,
    },
    {
      id: 'evt-tomorrow',
      calendarId: 'primary',
      calendarName: 'Principal',
      calendarPrimary: true,
      canEdit: true,
      summary: 'Não remover',
      date: '2026-12-08',
      startTime: '20:00',
      endTime: '21:00',
      allDay: false,
      fromMeta: false,
    },
    {
      id: 'evt-readonly',
      calendarId: 'primary',
      calendarName: 'Principal',
      calendarPrimary: true,
      canEdit: false,
      eventType: 'birthday',
      summary: 'Aniversário',
      date: today,
      allDay: true,
      fromMeta: false,
    },
  ];
  const action = resolveCalendarActionWithFallback({
    rawAction: {
      tipo: 'gerenciar_google_calendar',
      eventosGoogleParaCriar: [
        {
          titulo: 'GitHub Focus novo',
          data: today,
          horario: '20:00',
          duracaoMin: 50,
        },
        {
          titulo: 'Lembrete de hidratação',
          data: today,
          horario: '21:00',
          duracaoMin: 5,
        },
      ],
    },
    userPrompt:
      'Limpa o que sobrou de hoje, cria um bloco de foco no GitHub às 20h com notificação e coloca 1 lembrete de hidratação pra noite',
    aiResponseText: '',
    todayStr: today,
    googleConnected: true,
    calendarEvents: events,
    currentAppOps: [
      { tipo: 'limpar_missoes', escopo: 'hoje' },
      {
        tipo: 'adicionar_missoes',
        missoes: [
          {
            titulo: 'GitHub Focus novo',
            atributo: 'Trabalho',
            data: today,
            horario: '20:00',
            duracaoMin: 50,
            xp: 70,
            moedas: 35,
          },
          {
            titulo: 'Lembrete de hidratação',
            atributo: 'Saúde',
            data: today,
            horario: '21:00',
            duracaoMin: 5,
            xp: 10,
            moedas: 5,
          },
        ],
      },
    ],
  });

  assert.ok(action);
  assert.deepEqual(
    action.eventosGoogleParaExcluir?.map((event) => event.googleEventId),
    ['evt-old-19', 'evt-old-20'],
  );
  assert.deepEqual(
    action.eventosGoogleParaCriar?.map((event) => event.titulo),
    ['GitHub Focus novo', 'Lembrete de hidratação'],
  );
  assert.equal(action.eventosGoogleParaEditar?.length || 0, 0);
});

test('v2.0.0: compound Calendar-wide cleanup keeps the requested creates in the same action', () => {
  const today = '2026-12-07';
  const action = resolveCalendarActionWithFallback({
    rawAction: {
      tipo: 'gerenciar_google_calendar',
      eventosGoogleParaCriar: [
        {
          titulo: 'GitHub Focus',
          data: today,
          horario: '20:00',
          duracaoMin: 50,
        },
      ],
    },
    userPrompt: 'Limpa tudo de hoje no Google Calendar e cria um bloco de foco às 20h',
    aiResponseText: '',
    todayStr: today,
    googleConnected: true,
    calendarEvents: [
      {
        id: 'evt-old',
        calendarId: 'primary',
        calendarName: 'Principal',
        calendarPrimary: true,
        canEdit: true,
        summary: 'Bloco anterior',
        date: today,
        startTime: '20:00',
        endTime: '21:00',
        allDay: false,
        fromMeta: true,
      },
    ],
    currentAppOps: [
      { tipo: 'limpar_missoes', escopo: 'hoje' },
      {
        tipo: 'adicionar_missoes',
        missoes: [
          {
            titulo: 'GitHub Focus',
            atributo: 'Trabalho',
            data: today,
            horario: '20:00',
            duracaoMin: 50,
            xp: 70,
            moedas: 35,
          },
        ],
      },
    ],
  });

  assert.ok(action);
  assert.deepEqual(action.eventosGoogleParaExcluir?.map((event) => event.googleEventId), ['evt-old']);
  assert.deepEqual(action.eventosGoogleParaCriar?.map((event) => event.titulo), ['GitHub Focus']);
  assert.equal(action.eventosGoogleParaEditar?.length || 0, 0);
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

test('resolveCalendarActionWithFallback recovers prior structured proposal after post-connect continuation prompt', () => {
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
      content: 'Preparei suas 2 missões da rotina e abri o pop-up.',
      operacoesAppPropostas: [
        {
          tipo: 'adicionar_missoes',
          missoes: [
            {
              titulo: 'Dev & Projetos AI Studio',
              atributo: 'Projetos',
              data: '2026-12-05',
              horario: '14:00',
              duracaoMin: 180,
              xp: 70,
              moedas: 40,
            },
            {
              titulo: 'Sprint GitHub & Melhorias no Código',
              atributo: 'Projetos',
              data: '2026-12-05',
              horario: '20:30',
              duracaoMin: 120,
              xp: 70,
              moedas: 40,
            },
          ],
        },
      ],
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

test('deduplicar eventos do dia, bloquear criacoes em pedidos de exclusao, limpar apenas hoje e reconciliar duplicatas existentes para editar', () => {
  const today = '2026-12-06';
  const events: GoogleCalendarEvent[] = [
    {
      id: 'evt-keep-linked',
      calendarId: 'primary',
      canEdit: true,
      summary: '[META] 🚀 Deep Work API',
      date: today,
      startTime: '14:00',
      endTime: '15:00',
      fromMeta: true,
    },
    {
      id: 'evt-dup-excess',
      calendarId: 'primary',
      canEdit: true,
      summary: 'Deep Work API',
      date: today,
      startTime: '14:00',
      endTime: '15:00',
      fromMeta: false,
    },
    {
      id: 'evt-broken-meta',
      calendarId: 'primary',
      canEdit: true,
      summary: 'Horário:',
      date: today,
      startTime: '15:00',
      endTime: '15:30',
      fromMeta: false,
    },
    {
      id: 'evt-holiday-readonly',
      calendarId: 'br.brazilian#holiday@group.v.calendar.google.com',
      canEdit: false,
      eventType: 'birthday',
      summary: 'Happy birthday!',
      date: today,
      allDay: true,
    },
    {
      id: 'evt-tomorrow-unique',
      calendarId: 'primary',
      canEdit: true,
      summary: 'Revisão Semanal',
      date: '2026-12-07',
      startTime: '10:00',
      endTime: '11:00',
      fromMeta: true,
    },
  ];

  // 1. findDuplicateCalendarEvents keeps META/linked copy and targets excess copy + broken metadata (never read-only/other-day)
  const duplicates = findDuplicateCalendarEvents(events, {
    date: today,
    includeBrokenMetadata: true,
    linkedEventIds: new Set(['evt-keep-linked']),
  });
  assert.deepEqual(
    duplicates.map((d) => d.id),
    ['evt-dup-excess', 'evt-broken-meta'],
  );

  // 2. Pure delete/dedupe prompt suppresses spurious LLM eventosGoogleParaCriar and emits Excluir popup
  const dedupResolved = resolveCalendarActionWithFallback({
    rawAction: {
      tipo: 'gerenciar_google_calendar',
      adicionarAoCalendario: true,
      eventosGoogleParaCriar: [
        {
          titulo: 'Manter apenas a grade limpa e colorida para o restante do seu dia:',
          data: today,
          horario: '14:00',
          duracaoMin: 60,
        },
      ],
    },
    userPrompt: 'Exclua as missões e eventos duplicados de hoje do Google Calendar',
    aiResponseText: 'Vou remover as cópias repetidas de hoje.',
    todayStr: today,
    googleConnected: true,
    calendarEvents: events,
    stateMissions: [
      {
        id: 'm1',
        title: 'Deep Work API',
        attributeId: 'attr-proj',
        date: today,
        time: '14:00',
        durationMin: 60,
        difficulty: 'G',
        xp: 70,
        coins: 40,
        completed: false,
        priority: false,
        googleEventId: 'evt-keep-linked',
      },
    ],
  });

  assert.ok(dedupResolved);
  assert.equal(dedupResolved.tipo, 'gerenciar_google_calendar');
  assert.equal(dedupResolved.eventosGoogleParaCriar?.length || 0, 0);
  assert.deepEqual(
    dedupResolved.eventosGoogleParaExcluir?.map((e) => e.googleEventId),
    ['evt-dup-excess', 'evt-broken-meta'],
  );

  const descriptor = buildCalendarPermissionDescriptor(dedupResolved);
  assert.ok(descriptor);
  assert.equal(descriptor.isDestructive, true);
  assert.equal(descriptor.canAlwaysAllow, false);
  assert.equal(descriptor.details.every((d) => d.actionLabel === 'Excluir'), true);

  // 3. Clearing today in Google Calendar NEVER includes tomorrow or read-only events
  const clearTodayResolved = resolveCalendarActionWithFallback({
    rawAction: { tipo: 'nenhuma' },
    userPrompt: 'Limpe o dia de hoje do meu Google Calendar',
    aiResponseText: 'Vou limpar os eventos de hoje.',
    todayStr: today,
    googleConnected: true,
    calendarEvents: events,
  });
  assert.ok(clearTodayResolved);
  assert.deepEqual(
    clearTodayResolved.eventosGoogleParaExcluir?.map((e) => e.googleEventId),
    ['evt-keep-linked', 'evt-dup-excess', 'evt-broken-meta'],
  );

  // 4. Idempotent reconciliation converts duplicate create into edit on existing event
  const idempotentResolved = resolveCalendarActionWithFallback({
    rawAction: {
      tipo: 'gerenciar_google_calendar',
      adicionarAoCalendario: true,
      eventosGoogleParaCriar: [
        {
          titulo: 'Deep Work API',
          data: today,
          horario: '14:00',
          duracaoMin: 90,
          colorId: '3',
        },
        {
          titulo: 'Novo Bloco Noturno',
          data: today,
          horario: '20:00',
          duracaoMin: 45,
          colorId: '7',
        },
      ],
    },
    userPrompt: 'Sincronize esses blocos de hoje no Google Calendar',
    aiResponseText: 'Sincronizando blocos.',
    todayStr: today,
    googleConnected: true,
    calendarEvents: [events[0]],
  });

  assert.ok(idempotentResolved);
  assert.equal(idempotentResolved.eventosGoogleParaCriar?.length, 1);
  assert.equal(idempotentResolved.eventosGoogleParaCriar?.[0].titulo, 'Novo Bloco Noturno');
  assert.equal(idempotentResolved.eventosGoogleParaEditar?.length, 1);
  assert.equal(idempotentResolved.eventosGoogleParaEditar?.[0].googleEventId, 'evt-keep-linked');
});

test('exclude-and-recreate ("Exclua o do google calendar também, e recrie") proceeds with creates when today has 0 events to delete', () => {
  const today = '2026-12-06';
  const yesterdayEvents: GoogleCalendarEvent[] = [
    {
      id: 'evt-yday-1',
      calendarId: 'primary',
      canEdit: true,
      summary: 'Bloco Ontem',
      date: '2026-12-05',
      startTime: '14:00',
      endTime: '15:00',
      fromMeta: true,
    },
  ];

  const resolved = resolveCalendarActionWithFallback({
    rawAction: {
      tipo: 'gerenciar_google_calendar',
      adicionarAoCalendario: true,
      eventosGoogleParaExcluir: [
        {
          googleEventId: 'non-existent-today',
          titulo: 'Inexistente Hoje',
          data: today,
        },
      ],
      eventosGoogleParaCriar: [
        {
          titulo: 'Novo Bloco Hoje 1',
          data: today,
          horario: '14:00',
          duracaoMin: 60,
          colorId: '3',
        },
        {
          titulo: 'Novo Bloco Hoje 2',
          data: today,
          horario: '16:00',
          duracaoMin: 45,
          colorId: '7',
        },
      ],
    },
    userPrompt: 'Exclua o do google calendar também, e recrie',
    aiResponseText: 'Preparei os 2 novos blocos de hoje.',
    todayStr: today,
    googleConnected: true,
    calendarEvents: yesterdayEvents,
  });

  assert.ok(resolved);
  assert.equal(resolved.tipo, 'gerenciar_google_calendar');
  assert.equal(resolved.eventosGoogleParaExcluir?.length || 0, 0);
  assert.equal(resolved.eventosGoogleParaCriar?.length, 2);
});

test('"Exclua os eventos de hoje no Google Calendar e recrie com a minha grade atual do app" builds Calendar creates from stateMissions', () => {
  const today = '2026-12-06';
  const resolved = resolveCalendarActionWithFallback({
    rawAction: { tipo: 'nenhuma' },
    userPrompt: 'Exclua os eventos de hoje no Google Calendar e recrie com a minha grade atual do app',
    aiResponseText: 'Preparei a recriação dos 3 blocos de hoje no pop-up.',
    todayStr: today,
    googleConnected: true,
    calendarEvents: [],
    attributes: [
      { id: 'attr-proj', name: 'Projetos', color: 'lavender', icon: 'code', xp: 0 },
    ],
    stateMissions: [
      {
        id: 'm1',
        title: 'Sprint GitHub & Melhorias',
        attributeId: 'attr-proj',
        date: today,
        time: '14:00',
        durationMin: 60,
        difficulty: 'G',
        xp: 70,
        coins: 40,
        completed: false,
        priority: true,
      },
      {
        id: 'm2',
        title: 'Revisão de Arquitetura',
        attributeId: 'attr-proj',
        date: today,
        time: '15:15',
        durationMin: 45,
        difficulty: 'G',
        xp: 70,
        coins: 40,
        completed: false,
        priority: false,
      },
    ],
  });

  assert.ok(resolved);
  assert.equal(resolved.tipo, 'gerenciar_google_calendar');
  assert.equal(resolved.eventosGoogleParaCriar?.length, 2);
  assert.equal(resolved.eventosGoogleParaCriar?.[0].titulo, 'Sprint GitHub & Melhorias');
  assert.equal(resolved.eventosGoogleParaCriar?.[0].horario, '14:00');
  assert.equal(resolved.eventosGoogleParaCriar?.[1].horario, '15:15');
});

test('sanitizeQuickReplies blocks fake confirmation chips while preserving real next steps', () => {
  const sanitized = sanitizeQuickReplies([
    'Confirmar símbolos e notificações',
    'Confirmar alterações',
    'Confirmar limpeza do dia',
    'Aprovar alterações',
    'Permitir uma vez',
    'Iniciar foco agora',
    'Ver minha semana',
    'Bom jogo com sua irmã!',
  ]);
  assert.deepEqual(sanitized, ['Iniciar foco agora', 'Ver minha semana']);
});

test('buildConversationTurnSummary and extractImplicitUserMemories preserve turn context and routine facts', () => {
  const msg: ChatMessage = {
    id: 'a-1',
    role: 'assistant',
    content: 'Apliquei os símbolos nas suas missões atuais.',
    createdAt: '2026-12-06T15:00:00Z',
    operacoesAppStatus: 'aplicado',
    resumoExecucaoApp: ['Editou 2 missões'],
    operacoesAppPropostas: [
      {
        tipo: 'editar_missoes',
        edicoesMissoes: [
          {
            missionId: 'm1',
            tituloAtual: 'GitHub Sprint',
            notificationSymbol: '✦',
            notificationEnabled: true,
          },
        ],
      },
    ],
  };

  const formatted = buildConversationTurnSummary(msg);
  assert.match(formatted, /CONTEXTO DE AÇÕES DO TURNO/);
  assert.match(formatted, /App META \(aplicado\): Editou 2 missões/);

  const datedProposal = buildConversationTurnSummary({
    role: 'assistant',
    content: 'Separei um bloco para amanhã.',
    operacoesAppPropostas: [
      {
        tipo: 'adicionar_missoes',
        missoes: [
          {
            titulo: 'Sprint GitHub',
            atributo: 'Projetos',
            data: '2026-12-07',
            horario: '14:00',
            duracaoMin: 60,
            xp: 70,
            moedas: 40,
            prioridade: false,
          },
        ],
      },
    ],
  });
  assert.match(datedProposal, /2026-12-07 14:00/);

  const structuredContext = buildConversationTurnSummary({
    role: 'assistant',
    content: 'Criei duas missões.',
    lastSuggestedItems: [
      {
        titulo: 'Sprint',
        atributo: 'Projetos',
        data: '2026-12-07',
        horario: '14:00',
        duracaoMin: 45,
        xp: 45,
        moedas: 25,
      },
    ],
    lastCreatedItems: [
      { missionId: 'm1', title: 'Sprint', date: '2026-12-07', time: '14:00' },
    ],
    lastTargetDate: '2026-12-07',
    lastTargetPlatform: 'meta',
  });
  assert.match(structuredContext, /lastCreatedItems/);
  assert.match(structuredContext, /"lastTargetDate":"2026-12-07"/);
  assert.match(structuredContext, /"lastTargetPlatform":"meta"/);

  const extracted = extractImplicitUserMemories(
    'Eu sempre treino calistenia às 18:30. Meu foco principal é lançar meu SaaS este mês.',
  );
  assert.equal(extracted.length, 2);
  assert.equal(extracted[0].category, 'rotina');
  assert.equal(extracted[1].category, 'objetivo');

  const ignoredCommand = extractImplicitUserMemories(
    'Coloca simbolos e notificações nas missões atuais',
  );
  assert.equal(ignoredCommand.length, 0);
});

test('explicitly mirroring two missions for tomorrow builds a Calendar permission action', () => {
  const tomorrowMissions = [
    {
      titulo: 'Python Avançado: Type Hints & Decorators',
      atributo: 'Estudo',
      data: '2026-12-07',
      horario: '14:00',
      duracaoMin: 60,
      xp: 70,
      moedas: 40,
      prioridade: false,
    },
    {
      titulo: 'Mini-Sprint: Automação com Scripts & CLI',
      atributo: 'Projetos',
      data: '2026-12-07',
      horario: '15:15',
      duracaoMin: 60,
      xp: 70,
      moedas: 40,
      prioridade: false,
    },
  ];
  const resolved = resolveCalendarActionWithFallback({
    rawAction: { tipo: 'nenhuma' },
    userPrompt: 'Joga essas duas missões de amanhã pro meu Google Calendar também',
    aiResponseText: 'Preparei o espelhamento das duas missões para o Google Calendar.',
    todayStr: '2026-12-06',
    googleConnected: true,
    conversationHistory: [
      {
        id: 'a1',
        role: 'assistant',
        content: 'Dois blocos para amanhã (2026-12-07).',
        createdAt: '2026-12-06T12:00:00Z',
        operacoesAppPropostas: [{ tipo: 'adicionar_missoes', missoes: tomorrowMissions }],
        operacoesAppStatus: 'aplicado',
      },
    ],
  });

  assert.ok(resolved);
  assert.equal(resolved.tipo, 'gerenciar_google_calendar');
  assert.equal(resolved.adicionarAoCalendario, true);
  assert.deepEqual(
    resolved.eventosGoogleParaCriar?.map((event) => event.data),
    ['2026-12-07', '2026-12-07'],
  );
  assert.equal(buildCalendarPermissionDescriptor(resolved)?.details.length, 2);

  const anaphoricMirror = resolveCalendarActionWithFallback({
    rawAction: { tipo: 'nenhuma' },
    userPrompt: 'joga pro calendar',
    aiResponseText: '',
    todayStr: '2026-12-06',
    googleConnected: true,
    conversationHistory: [
      {
        id: 'a1',
        role: 'assistant',
        content: 'Dois blocos para amanhã (2026-12-07).',
        createdAt: '2026-12-06T12:00:00Z',
        operacoesAppPropostas: [{ tipo: 'adicionar_missoes', missoes: tomorrowMissions }],
        operacoesAppStatus: 'aplicado',
        lastTargetDate: '2026-12-07',
        lastTargetPlatform: 'meta',
      },
    ],
  });
  assert.equal(anaphoricMirror?.eventosGoogleParaCriar?.length, 2);
});

test('explicit mission mirroring converts a legacy add-missions payload into a Calendar permission action', () => {
  const tomorrowMissions = [
    {
      titulo: 'Python Avançado: Type Hints & Decorators',
      atributo: 'Estudo',
      data: '2026-12-06',
      horario: '14:00',
      duracaoMin: 60,
      xp: 70,
      moedas: 40,
      prioridade: false,
    },
    {
      titulo: 'Mini-Sprint: Automação com Scripts & CLI',
      atributo: 'Projetos',
      data: '2026-12-06',
      horario: '15:15',
      duracaoMin: 60,
      xp: 70,
      moedas: 40,
      prioridade: false,
    },
  ];
  const resolved = resolveCalendarActionWithFallback({
    rawAction: { tipo: 'adicionar_missoes', missoesParaAdicionar: tomorrowMissions },
    userPrompt: 'Joga essas duas missões de amanhã pro meu Google Calendar também',
    aiResponseText: 'Preparei o espelhamento das duas missões para o Google Calendar.',
    todayStr: '2026-12-06',
    googleConnected: true,
  });

  assert.ok(resolved);
  assert.equal(resolved.tipo, 'gerenciar_google_calendar');
  assert.equal(resolved.adicionarAoCalendario, true);
  assert.deepEqual(
    resolved.eventosGoogleParaCriar?.map((event) => event.data),
    ['2026-12-07', '2026-12-07'],
  );
  assert.equal(buildCalendarPermissionDescriptor(resolved)?.details.length, 2);
});

test('implicit memory removes conversational imperatives and stores a direct preference', () => {
  const cases = [
    'Anota aí que eu sempre prefiro blocos de 50 minutos de foco com 10 de pausa',
    'Lembra que eu prefiro estudar no período da manhã',
    'Salva que eu prefiro treinos curtos durante a semana',
  ];

  for (const prompt of cases) {
    const memories = extractImplicitUserMemories(prompt);
    assert.equal(memories.length, 1);
    assert.equal(memories[0].category, 'preferencia');
    assert.doesNotMatch(memories[0].content, /^(?:Anota aí que|Lembra que|Salva que)/i);
  }

  assert.equal(
    extractImplicitUserMemories(cases[0])[0].content,
    'Prefere blocos de 50 minutos de foco com 10 de pausa',
  );
});

test('resolveCalendarActionWithFallback mirrors updated stateMissions times (16:00, 17:00) instead of stale creation times (14:00, 15:00)', () => {
  const resolved = resolveCalendarActionWithFallback({
    rawAction: undefined,
    userPrompt: 'Joga os dois pro meu Google Calendar',
    aiResponseText: '',
    todayStr: '2026-12-06',
    googleConnected: true,
    attributes: [{ id: 'attr-study', name: 'Estudo', color: 'sage', icon: 'book', xp: 0 }],
    stateMissions: [
      {
        id: 'api-1',
        title: 'APIs RESTful: Design, Verbos & Status Codes',
        attributeId: 'attr-study',
        date: '2026-12-07',
        time: '16:00',
        durationMin: 50,
        difficulty: 'G',
        xp: 70,
        coins: 35,
        priority: false,
        completed: false,
      },
      {
        id: 'api-2',
        title: 'Autenticação em APIs: OAuth2 & JWT',
        attributeId: 'attr-study',
        date: '2026-12-07',
        time: '17:00',
        durationMin: 50,
        difficulty: 'G',
        xp: 70,
        coins: 35,
        priority: false,
        completed: false,
      },
    ],
    conversationHistory: [
      {
        id: 'created-apis',
        role: 'assistant',
        content: 'Pronto! Criei os dois blocos de APIs.',
        createdAt: '2026-12-06T12:06:00Z',
        operacoesAppPropostas: [
          {
            tipo: 'adicionar_missoes',
            motivo: 'Criar APIs',
            missoes: [
              {
                titulo: 'APIs RESTful: Design, Verbos & Status Codes',
                atributo: 'Estudo',
                data: '2026-12-07',
                horario: '14:00',
                duracaoMin: 50,
                xp: 70,
                moedas: 35,
                prioridade: false,
              },
              {
                titulo: 'Autenticação em APIs: OAuth2 & JWT',
                atributo: 'Estudo',
                data: '2026-12-07',
                horario: '15:00',
                duracaoMin: 50,
                xp: 70,
                moedas: 35,
                prioridade: false,
              },
            ],
          },
        ],
        lastCreatedItems: [
          { missionId: 'api-1', title: 'APIs RESTful: Design, Verbos & Status Codes', date: '2026-12-07', time: '14:00' },
          { missionId: 'api-2', title: 'Autenticação em APIs: OAuth2 & JWT', date: '2026-12-07', time: '15:00' },
        ],
      },
    ],
  });

  assert.ok(resolved);
  assert.equal(resolved.tipo, 'gerenciar_google_calendar');
  assert.deepEqual(
    resolved.eventosGoogleParaCriar?.map((e) => [e.titulo, e.horario, e.duracaoMin]),
    [
      ['APIs RESTful: Design, Verbos & Status Codes', '16:00', 50],
      ['Autenticação em APIs: OAuth2 & JWT', '17:00', 50],
    ],
  );
});

test('v1.9.0: buildCalendarReverseDeleteAction queues Calendar reverse-delete when undoing mirrored Orion cards', () => {
  const msg: ChatMessage = {
    id: 'msg-mirrored',
    role: 'assistant',
    content: 'Criei e espelhei no Calendar.',
    createdAt: '2026-12-06T12:00:00Z',
    acao: {
      tipo: 'gerenciar_google_calendar',
      adicionarAoCalendario: true,
      eventosGoogleParaCriar: [
        {
          titulo: 'Treino',
          data: '2026-12-07',
          horario: '18:00',
          duracaoMin: 50,
          colorId: '10',
          descricao: '',
          lembreteMinutos: 15,
        },
      ],
      aplicado: true,
      recusado: false,
    },
  };

  const reverseAction = buildCalendarReverseDeleteAction({
    message: msg,
    previousMissions: [],
    currentMissions: [
      {
        id: 'm-treino',
        title: 'Treino',
        attributeId: 'attr-health',
        date: '2026-12-07',
        time: '18:00',
        durationMin: 50,
        difficulty: 'G',
        xp: 70,
        coins: 35,
        priority: false,
        completed: false,
        googleEventId: 'g-ev-1',
      },
    ],
    calendarEvents: [
      {
        id: 'g-ev-1',
        calendarId: 'primary',
        accountEmail: 'user@example.com',
        summary: 'Treino',
        date: '2026-12-07',
        startTime: '18:00',
        endTime: '18:50',
        allDay: false,
        canEdit: true,
      },
      {
        id: 'g-bday',
        calendarId: 'addressbook',
        summary: 'Birthday',
        date: '2026-12-07',
        startTime: '00:00',
        endTime: '23:59',
        allDay: true,
        canEdit: false,
        eventType: 'birthday',
      },
    ],
  });

  assert.ok(reverseAction);
  assert.equal(reverseAction.tipo, 'gerenciar_google_calendar');
  assert.equal(reverseAction.eventosGoogleParaExcluir?.length, 1);
  assert.equal(reverseAction.eventosGoogleParaExcluir?.[0].googleEventId, 'g-ev-1');
  assert.equal(reverseAction.eventosGoogleParaExcluir?.[0].calendarId, 'primary');
});

test('mergeUniqueMemories supersedes contradictory routine slot facts while preserving unrelated memories', () => {
  assert.equal(extractMemoryTopicSlot('Acorda às 07:00 todos os dias', 'rotina'), 'routine:wake_time');
  assert.equal(extractMemoryTopicSlot('Treina musculação à noite', 'rotina'), 'routine:workout_time');
  assert.equal(extractMemoryTopicSlot('Gosta de TypeScript e React', 'estudo'), null);

  const existing: OrionMemory[] = [
    {
      id: 'mem-wake-old',
      content: 'Acorda às 07:00 todos os dias',
      category: 'rotina',
      layer: 'procedural',
      source: 'orion',
      createdAt: '2026-12-01T08:00:00Z',
      updatedAt: '2026-12-01T08:00:00Z',
    },
    {
      id: 'mem-stack',
      content: 'Foco técnico em TypeScript e Node.js',
      category: 'estudo',
      layer: 'semantic',
      source: 'orion',
      createdAt: '2026-12-01T08:00:00Z',
      updatedAt: '2026-12-01T08:00:00Z',
    },
  ];

  const { nextMemories, added } = mergeUniqueMemories(
    existing,
    [
      { content: 'Acorda às 06:00 de segunda a sexta', category: 'rotina' },
    ],
    '2026-12-10T08:00:00Z',
  );

  assert.equal(added.length, 1);
  assert.equal(nextMemories.length, 2);
  assert.ok(nextMemories.some((m) => m.content.includes('06:00')));
  assert.ok(!nextMemories.some((m) => m.content.includes('07:00')));
  assert.ok(nextMemories.some((m) => m.id === 'mem-stack'));
});

test('rankMemoriesForPrompt prioritizes prompt-relevant memories and procedural restrictions first', () => {
  const memories: OrionMemory[] = [
    {
      id: 'm-epi',
      content: 'Concluiu maratona de estudos ontem',
      category: 'estudo',
      layer: 'episodic',
      source: 'orion',
      createdAt: '2026-12-05T10:00:00Z',
      updatedAt: '2026-12-05T10:00:00Z',
    },
    {
      id: 'm-rest',
      content: 'Não pode fazer reuniões depois das 19:00',
      category: 'restricao',
      layer: 'procedural',
      source: 'usuario',
      createdAt: '2026-12-06T10:00:00Z',
      updatedAt: '2026-12-06T10:00:00Z',
    },
    {
      id: 'm-github',
      content: 'Desenvolve projetos open source em Rust e TypeScript no GitHub',
      category: 'objetivo',
      layer: 'semantic',
      source: 'orion',
      createdAt: '2026-12-07T10:00:00Z',
      updatedAt: '2026-12-07T10:00:00Z',
    },
  ];

  const ranked = rankMemoriesForPrompt(memories, 'Me sugere ideias em Rust para o GitHub', 2);
  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].id, 'm-github');
  assert.equal(ranked[1].id, 'm-rest');
});







