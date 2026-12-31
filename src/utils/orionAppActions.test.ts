import test from 'node:test';
import assert from 'node:assert/strict';
import type { AppMutationOperation, ChatMessage } from '../types/meta';
import { createSeedState } from './seedData';
import {
  buildAppPermissionDescriptor,
  buildAppReadSummary,
  buildLiveThinkingSteps,
  buildUndoAppOperations,
  classifyOrionIntent,
  cleanMissionTitle,
  enforceCanonicalTodayDateInProse,
  enforceOrionResponseTruthContract,
  executeAppMutationsInState,
  extractChosenOptionTitleFromReply,
  extractProposedBlocksFromScheduleProse,
  extractSuggestedMissionsFromReply,
  findDuplicateMissions,
  injectChosenOptionTitleIntoBlocks,
  injectChosenOptionTitleIntoTitle,
  isMissionOverdueAtTime,
  pruneProposedBlocksForCleanHome,
  resolveAppOperationsWithFallback,
  upsertMissionsIdempotent,
} from './orionAppActions';
import { resolveToggledThemeVariant } from './themeHelpers';
import {
  forceScrollElementToBottom,
  sanitizeUnbalancedMarkdownBold,
  shouldShowScrollToBottomButton,
} from './textHelpers';
import {
  classifyMemoryLayer,
  formatMemoriesByLayer,
  mergeUniqueMemories,
  resolveCalendarActionWithFallback,
} from './orionMemoryHelpers';
import { decomposeOrionSubIntents, verifyOrionIntentCoverage } from './orionIntentHelpers';
import {
  clearGitHubPortfolioCache,
  clearOrionWebSearchCache,
  buildOrionSearchQueries,
  fetchGitHubPortfolioSummary,
  ORION_WEB_SEARCH_CACHE_TTL_MS,
  ORION_WEB_SEARCH_TIMEOUT_MS,
  runFreeWebSearchWithStatus,
  shouldFetchGitHubPortfolioContext,
  shouldTriggerOrionWebSearch,
} from '../../serverIntegrations';
import {
  generateStructuredJsonWithTelemetry,
  resolveOrionModelCandidates,
  selectOrionModelRoute,
} from '../../server';

test('limpar_missoes removes all current missions and produces accurate trace steps', () => {
  const initial = createSeedState();
  assert.ok(initial.missions.length > 0);

  const result = executeAppMutationsInState(
    initial,
    [{ tipo: 'limpar_missoes', escopo: 'todas', motivo: 'Começar rotina limpa do zero' }],
    '2026-12-02',
  );

  assert.equal(result.nextState.missions.length, 0);
  assert.equal(result.changedCount, initial.missions.length);
  assert.equal(result.traceSteps.length, 1);
  assert.match(result.traceSteps[0].title, /Removeu/);
  // Theme and profile remain untouched
  assert.equal(result.nextState.profile.theme, initial.profile.theme);
  assert.equal(result.nextState.profile.name, initial.profile.name);
});

test('editar_missoes reschedules an existing mission by ID or title preserving completion state', () => {
  const initial = createSeedState();
  const target = initial.missions[0];

  const result = executeAppMutationsInState(
    initial,
    [
      {
        tipo: 'editar_missoes',
        motivo: 'Imprevisto às 19h',
        edicoesMissoes: [
          {
            missionId: target.id,
            tituloAtual: target.title,
            novaData: '2026-12-03',
            novoHorario: '21:00',
            novaDuracaoMin: 30,
          },
        ],
      },
    ],
    '2026-12-02',
  );

  const updated = result.nextState.missions.find((m) => m.id === target.id);
  assert.ok(updated);
  assert.equal(updated.date, '2026-12-03');
  assert.equal(updated.time, '21:00');
  assert.equal(updated.durationMin, 30);
  assert.equal(result.changedCount, 1);
  assert.match(result.traceSteps[0].title, /Editou 1 missão/);
});

test('buildAppPermissionDescriptor marks deletions as destructive (no Always Allow) and edits as safe', () => {
  const initial = createSeedState();

  const deleteDesc = buildAppPermissionDescriptor(
    [{ tipo: 'limpar_missoes', escopo: 'todas' }],
    initial,
    '2026-12-02',
  );
  assert.ok(deleteDesc);
  assert.equal(deleteDesc.isDestructive, true);
  assert.equal(deleteDesc.canAlwaysAllow, false);
  assert.match(deleteDesc.targetPill, /^meta\.app/);

  const editDesc = buildAppPermissionDescriptor(
    [
      {
        tipo: 'editar_missoes',
        edicoesMissoes: [
          {
            missionId: initial.missions[0].id,
            tituloAtual: initial.missions[0].title,
            novoHorario: '21:15',
          },
        ],
      },
    ],
    initial,
    '2026-12-02',
  );
  assert.ok(editDesc);
  assert.equal(editDesc.isDestructive, false);
  assert.equal(editDesc.canAlwaysAllow, true);

  const summary = buildAppReadSummary(initial, '2026-12-02');
  assert.ok(summary.some((line) => line.includes('Missões:')));
  assert.ok(summary.some((line) => line.includes('Hábitos:')));
});

test('limpar_tudo_rotina wipes missions, habits, and focus sessions while keeping profile and attributes', () => {
  const initial = createSeedState();
  initial.focusSessions = [
    {
      id: 'f-1',
      missionTitle: 'Teste',
      durationMin: 25,
      distractionsBlocked: 1,
      completedAt: '2026-12-02T12:00:00.000Z',
    },
  ];

  const result = executeAppMutationsInState(initial, [{ tipo: 'limpar_tudo_rotina' }], '2026-12-02');

  assert.equal(result.nextState.missions.length, 0);
  assert.equal(result.nextState.habits.length, 0);
  assert.equal(result.nextState.focusSessions.length, 0);
  assert.equal(result.nextState.attributes.length, initial.attributes.length);
  assert.equal(result.nextState.profile.theme, initial.profile.theme);
});

test('multi-step operations add habits, rewards, missions, and delete by title cleanly', () => {
  const initial = createSeedState();

  const result = executeAppMutationsInState(
    initial,
    [
      { tipo: 'limpar_habitos' },
      {
        tipo: 'adicionar_habitos',
        habitos: [{ titulo: 'Meditar 10 min ao acordar', atributo: 'Saúde' }],
      },
      {
        tipo: 'adicionar_missoes',
        missoes: [
          {
            titulo: 'Estudar TypeScript 30 min',
            atributo: 'Estudo',
            data: '2026-12-03',
            horario: '19:30',
            duracaoMin: 30,
            xp: 45,
            moedas: 25,
            prioridade: true,
          },
        ],
      },
      {
        tipo: 'adicionar_recompensas',
        recompensas: [{ titulo: 'Sessão de filme sem culpa', custo: 80 }],
      },
    ],
    '2026-12-02',
  );

  assert.equal(result.nextState.habits.length, 1);
  assert.equal(result.nextState.habits[0].title, 'Meditar 10 min ao acordar');
  assert.equal(result.nextState.missions[0].title, 'Estudar TypeScript 30 min');
  assert.equal(result.nextState.rewards[0].title, 'Sessão de filme sem culpa');
  assert.equal(result.traceSteps.length, 4);
});

test('excluir_atributos keeps at least one safe fallback attribute and remaps orphaned missions', () => {
  const initial = createSeedState();
  const allAttrIds = initial.attributes.map((a) => a.id);

  const result = executeAppMutationsInState(
    initial,
    [{ tipo: 'excluir_atributos', ids: allAttrIds }],
    '2026-12-02',
  );

  assert.equal(result.nextState.attributes.length, 1);
  assert.equal(result.nextState.attributes[0].id, 'attr-geral');
  assert.ok(result.nextState.missions.every((m) => m.attributeId === 'attr-geral'));
});

test('buildLiveThinkingSteps detects calendar, read/reorganize, and delete prompts accurately', () => {
  const calSteps = buildLiveThinkingSteps('Olhe meu Google Calendar hoje', 'agenda', false);
  assert.ok(calSteps.some((s) => s.kind === 'calendar' && s.status === 'needs_auth'));

  const readSteps = buildLiveThinkingSteps(
    'Tive um problema na rotina, leia meu app e reorganize meu dia',
    'geral',
    false,
  );
  assert.ok(readSteps.some((s) => s.kind === 'tool' && /Lendo/i.test(s.title)));
});

test('resolveAppOperationsWithFallback infers limpar_missoes + limpar_habitos when LLM omits operacoesApp on delete prompt', () => {
  const state = createSeedState();
  const ops = resolveAppOperationsWithFallback(
    undefined,
    'Eu quero excluir todos as missões e habitos. Vou recriar tudo. Com sua ajuda',
    'Preparei a limpeza completa da sua rotina atual. Confirme no pop-up de permissão.',
    state,
  );
  assert.equal(ops.length, 2);
  assert.equal(ops[0].tipo, 'limpar_missoes');
  assert.equal(ops[1].tipo, 'limpar_habitos');

  const desc = buildAppPermissionDescriptor(ops, state, '2026-12-02');
  assert.ok(desc);
  assert.equal(desc.isDestructive, true);
  assert.equal(desc.operationCount, 2);
});

test('universal date-scoped deletions resolve exact META mission IDs and titles', () => {
  const today = '2026-12-06';
  const state = createSeedState(new Date(`${today}T12:00:00Z`));
  const tomorrowMissions = state.missions.filter((mission) => mission.date === '2026-12-07');
  assert.ok(tomorrowMissions.length > 0);

  const tomorrowOps = resolveAppOperationsWithFallback(
    undefined,
    'Preciso que exclua tudo de amanhã.',
    'Preparei a exclusão. Confirme no pop-up abaixo.',
    state,
    today,
  );
  assert.equal(tomorrowOps.length, 1);
  assert.equal(tomorrowOps[0].tipo, 'excluir_missoes');
  assert.deepEqual(tomorrowOps[0].ids, tomorrowMissions.map((mission) => mission.id));
  assert.deepEqual(tomorrowOps[0].titulos, tomorrowMissions.map((mission) => mission.title));

  const descriptor = buildAppPermissionDescriptor(tomorrowOps, state, today);
  assert.ok(descriptor);
  assert.equal(descriptor.details.length, tomorrowMissions.length);
  assert.deepEqual(
    descriptor.details.map((item) => item.title),
    tomorrowMissions.map((mission) => mission.title),
  );

  const todayOps = resolveAppOperationsWithFallback(
    undefined,
    'limpa minha agenda de hoje',
    '',
    state,
    today,
  );
  assert.deepEqual(
    todayOps[0]?.ids,
    state.missions.filter((mission) => mission.date === today).map((mission) => mission.id),
  );

  const mondayOps = resolveAppOperationsWithFallback(
    undefined,
    'apaga todas as missões de segunda',
    '',
    state,
    today,
  );
  assert.deepEqual(
    mondayOps[0]?.ids,
    state.missions.filter((mission) => mission.date === '2026-12-07').map((mission) => mission.id),
  );

  const weekOps = resolveAppOperationsWithFallback(
    undefined,
    'apaga todas as missões e eventos da semana',
    '',
    state,
    today,
  );
  assert.deepEqual(
    weekOps[0]?.ids,
    state.missions
      .filter((mission) => mission.date >= '2026-11-30' && mission.date <= '2026-12-06')
      .map((mission) => mission.id),
  );
});

test('multi-turn time edits resolve the two recently created mission IDs', () => {
  const today = '2026-12-06';
  const state = createSeedState(new Date(`${today}T12:00:00Z`));
  const targets = state.missions.slice(0, 2);
  const operations = resolveAppOperationsWithFallback(
    undefined,
    'muda os dois pras 16h',
    '',
    state,
    today,
    {
      conversationHistory: [
        {
          id: 'assistant-context',
          role: 'assistant',
          content: 'Criei duas missões.',
          createdAt: `${today}T12:00:00.000Z`,
          lastCreatedItems: targets.map((mission) => ({
            missionId: mission.id,
            title: mission.title,
            date: mission.date,
            time: mission.time,
          })),
          lastTargetPlatform: 'meta',
        },
      ],
    },
  );
  assert.equal(operations.length, 1);
  assert.equal(operations[0].tipo, 'editar_missoes');
  assert.deepEqual(
    operations[0].edicoesMissoes?.map((edit) => edit.missionId),
    targets.map((mission) => mission.id),
  );
  assert.ok(operations[0].edicoesMissoes?.every((edit) => edit.novoHorario === '16:00'));
});

test('empty date-scoped bulk deletion produces no action and an honest no-items reply', () => {
  const today = '2026-12-06';
  const state = createSeedState(new Date(`${today}T12:00:00Z`));
  state.missions = [];
  const operations = resolveAppOperationsWithFallback(
    undefined,
    'Preciso que exclua tudo de amanhã.',
    'Preparei a exclusão de todas as missões e eventos. Confirme nos pop-ups abaixo.',
    state,
    today,
  );
  assert.deepEqual(operations, []);
  const reply = enforceOrionResponseTruthContract({
    rawResponseText:
      'Preparei a exclusão de todas as missões e eventos. Confirme nos pop-ups abaixo.',
    appliedActions: [],
    queuedModals: [],
    hasConnectCard: false,
    noActionResponse: 'Não há missões nem eventos agendados para 2026-12-07.',
  });
  assert.equal(reply, 'Não há missões nem eventos agendados para 2026-12-07.');
});

test('deterministic completion fallback resolves mission and habit IDs from the live snapshot', () => {
  const today = '2026-12-06';
  const state = createSeedState(new Date(`${today}T12:00:00Z`));
  const missions = state.missions.filter((mission) => mission.date === today && !mission.completed);
  const missionOps = resolveAppOperationsWithFallback(
    undefined,
    'conclui todas as missões de hoje',
    '',
    state,
    today,
  );
  assert.equal(missionOps[0]?.tipo, 'concluir_missoes');
  assert.deepEqual(missionOps[0]?.ids, missions.map((mission) => mission.id));

  const habitOps = resolveAppOperationsWithFallback(
    undefined,
    'marca todos os hábitos como feitos',
    '',
    state,
    today,
  );
  assert.equal(habitOps[0]?.tipo, 'concluir_habitos');
  assert.deepEqual(habitOps[0]?.ids, state.habits.map((habit) => habit.id));
});

test('deterministic create fallback preserves a clean title, target date, time, and duration', () => {
  const today = '2026-12-06';
  const state = createSeedState(new Date(`${today}T12:00:00Z`));
  const operations = resolveAppOperationsWithFallback(
    undefined,
    'cria uma missão Estudar React amanhã às 14h por 30 min',
    '',
    state,
    today,
  );
  assert.equal(operations.length, 1);
  assert.equal(operations[0].tipo, 'adicionar_missoes');
  assert.equal(operations[0].missoes?.[0].titulo, 'Estudar React');
  assert.equal(operations[0].missoes?.[0].data, '2026-12-07');
  assert.equal(operations[0].missoes?.[0].horario, '14:00');
  assert.equal(operations[0].missoes?.[0].duracaoMin, 30);
});

test('resolveAppOperationsWithFallback normalizes LLM alias tipo and matches specific mission deletion', () => {
  const state = createSeedState();
  const aliased = resolveAppOperationsWithFallback(
    [{ tipo: 'limpar_missoes_e_habitos' as never }],
    'limpar tudo',
    '',
    state,
  );
  assert.equal(aliased.length, 2);
  assert.equal(aliased[0].tipo, 'limpar_missoes');
  assert.equal(aliased[1].tipo, 'limpar_habitos');

  const specific = resolveAppOperationsWithFallback(
    [],
    'Quero excluir a missão de inglês de hoje',
    '',
    state,
  );
  assert.equal(specific.length, 1);
  assert.equal(specific[0].tipo, 'excluir_missoes');
  assert.ok(specific[0].ids && specific[0].ids.length >= 1);
});

test('resolveAppOperationsWithFallback converts legacy adicionar_missoes action and NEVER scrapes prose bullets', () => {
  const state = createSeedState();

  // 1. Legacy `acao.tipo === "adicionar_missoes"` without operacoesApp
  const fromLegacy = resolveAppOperationsWithFallback(
    undefined,
    'Aprovar missões no META',
    'Criei a proposta no app.',
    state,
    '2026-12-05',
    {
      legacyAction: {
        tipo: 'adicionar_missoes',
        tituloCard: '4 missões da semana',
        adicionarAoCalendario: false,
        missoesParaAdicionar: [
          {
            titulo: 'Bloco de Deep Work: Código & Arquitetura',
            atributo: 'Projetos',
            data: '2026-12-05',
            horario: '14:00',
            duracaoMin: 60,
            xp: 70,
            moedas: 40,
          },
        ],
      },
    },
  );
  assert.equal(fromLegacy.length, 1);
  assert.equal(fromLegacy[0].tipo, 'adicionar_missoes');
  assert.equal(fromLegacy[0].missoes?.length, 1);

  // 2. Descriptive markdown bullets when Gemini forgets JSON operacoesApp MUST NOT be scraped into missions
  const markdownProse = [
    'Organizei uma sugestão descritiva:',
    '- Manter apenas a grade limpa e colorida para o restante do seu dia:',
    '  - ⏰ Horário: 14:00 - 15:00',
    '- 🎯 **Bloco de Deep Work: Código & Arquitetura** (Sexta, 05/12 às 14:00 - 60 min) | +70 XP / 40 moedas',
    'Por favor, toque em "Permitir uma vez" no pop-up de permissão que apareceu no app!',
  ].join('\n');

  const fromMarkdown = resolveAppOperationsWithFallback(
    undefined,
    'Aprovar missões no META',
    markdownProse,
    state,
    '2026-12-05',
  );
  assert.equal(fromMarkdown.length, 0);
});

test('deduplicar_missoes, limpar_missoes(hoje), strict ID excluir_missoes, idempotent upsert, pure-delete guard, and replace flow', () => {
  const initial = createSeedState();
  const today = '2026-12-06';
  const otherDay = '2026-12-07';
  const attrId = initial.attributes[0].id;

  const dupTodayA = {
    id: 'm-dup-a',
    title: '🚀 Deep Work API',
    attributeId: attrId,
    date: today,
    time: '14:00',
    durationMin: 60,
    difficulty: 'G' as const,
    xp: 70,
    coins: 40,
    completed: false,
    priority: false,
  };
  const dupTodayBLinked = {
    ...dupTodayA,
    id: 'm-dup-b',
    title: '[META] Deep Work API',
    googleEventId: 'evt-keep-1',
    priority: true,
  };
  const uniqueToday = {
    ...dupTodayA,
    id: 'm-unique-today',
    title: 'Treino de Calistenia',
    time: '19:00',
  };
  const tomorrowMission = {
    ...dupTodayA,
    id: 'm-tomorrow',
    title: 'Estudo Dominical',
    date: otherDay,
    time: '10:00',
  };

  const stateWithDups = {
    ...initial,
    missions: [dupTodayA, dupTodayBLinked, uniqueToday, tomorrowMission],
  };

  // 1. findDuplicateMissions finds excess copy while preserving linked/higher-priority keeper
  const dups = findDuplicateMissions(stateWithDups.missions, { date: today });
  assert.equal(dups.length, 1);
  assert.equal(dups[0].id, 'm-dup-a');

  // 2. Pure delete/dedupe prompt suppresses spurious LLM adicionar_missoes and emits deduplicar_missoes
  const resolvedDedup = resolveAppOperationsWithFallback(
    [
      {
        tipo: 'adicionar_missoes',
        missoes: [
          {
            titulo: 'Manter apenas a grade limpa e colorida para o restante do seu dia:',
            atributo: initial.attributes[0].name,
            data: today,
            horario: '14:00',
            duracaoMin: 60,
            xp: 70,
            moedas: 40,
          },
        ],
      },
    ],
    'Exclua as missões e eventos duplicados de hoje mantendo apenas 1 cópia',
    'Vou limpar os duplicados de hoje:',
    stateWithDups,
    today,
  );
  assert.equal(resolvedDedup.some((op) => op.tipo === 'adicionar_missoes'), false);
  assert.equal(resolvedDedup[0]?.tipo, 'deduplicar_missoes');

  const dedupResult = executeAppMutationsInState(stateWithDups, resolvedDedup, today);
  assert.equal(dedupResult.nextState.missions.some((m) => m.id === 'm-dup-b'), true);
  assert.equal(dedupResult.nextState.missions.some((m) => m.id === 'm-dup-a'), false);
  assert.equal(dedupResult.nextState.missions.some((m) => m.id === 'm-tomorrow'), true);

  // 3. excluir_missoes with explicit ids matches ONLY exact IDs (never substring collisions)
  const strictDeleteResult = executeAppMutationsInState(
    {
      ...initial,
      missions: [dupTodayBLinked, { ...uniqueToday, title: 'Deep Work API Extra' }],
    },
    [{ tipo: 'excluir_missoes', ids: ['m-dup-b'], titulos: ['Deep Work API'] }],
    today,
  );
  assert.equal(strictDeleteResult.nextState.missions.length, 1);
  assert.equal(strictDeleteResult.nextState.missions[0].id, 'm-unique-today');

  // 4. limpar_missoes with escopo 'hoje' keeps other days untouched
  const clearTodayRes = executeAppMutationsInState(
    stateWithDups,
    [{ tipo: 'limpar_missoes', escopo: 'hoje' }],
    today,
  );
  assert.equal(clearTodayRes.nextState.missions.length, 1);
  assert.equal(clearTodayRes.nextState.missions[0].id, 'm-tomorrow');

  // 5. Idempotent upsert updates instead of duplicating same (date, normalizedTitle, startTime)
  const upserted = upsertMissionsIdempotent([dupTodayBLinked], [
    {
      ...dupTodayA,
      id: 'm-new-random',
      title: 'Deep Work API',
      durationMin: 90,
      xp: 90,
    },
  ]);
  assert.equal(upserted.missions.length, 1);
  assert.equal(upserted.created.length, 0);
  assert.equal(upserted.updated.length, 1);
  assert.equal(upserted.missions[0].id, 'm-dup-b');
  assert.equal(upserted.missions[0].googleEventId, 'evt-keep-1');
  assert.equal(upserted.missions[0].durationMin, 90);

  // 6. Replace flow prepends limpar_missoes(hoje) before adicionar_missoes
  const replaceOps = resolveAppOperationsWithFallback(
    [
      {
        tipo: 'adicionar_missoes',
        missoes: [
          {
            titulo: 'Bloco Novo Substituto',
            atributo: initial.attributes[0].name,
            data: today,
            horario: '16:00',
            duracaoMin: 45,
            xp: 45,
            moedas: 25,
          },
        ],
      },
    ],
    'Substitua a grade de hoje no app META por este novo bloco',
    'Substituindo a grade de hoje.',
    stateWithDups,
    today,
  );
  assert.equal(replaceOps[0]?.tipo, 'limpar_missoes');
  assert.equal(replaceOps[0]?.escopo, 'hoje');
  assert.equal(replaceOps[1]?.tipo, 'adicionar_missoes');
});

test('full App CRUD operations edit/complete habits, edit attributes, manage rewards, record focus, save review, and update profile', () => {
  const initial = createSeedState();
  const firstHabit = initial.habits[0];
  const firstAttr = initial.attributes[0];
  const firstReward = initial.rewards[0];
  assert.ok(firstHabit && firstAttr && firstReward);

  // Ensure 2026-12-05 is not pre-marked so concluding adds +1 cleanly
  initial.habits[0] = {
    ...firstHabit,
    completedDates: firstHabit.completedDates.filter((d) => d !== '2026-12-05'),
  };
  const initialCompletedCount = initial.habits[0].completedDates.length;
  const initialCoins = initial.coins;

  const result = executeAppMutationsInState(
    initial,
    [
      {
        tipo: 'editar_habitos',
        edicoesHabitos: [
          {
            habitId: firstHabit.id,
            tituloAtual: firstHabit.title,
            novoTitulo: 'Hábito Atualizado Foco',
            atributo: firstAttr.name,
          },
        ],
      },
      {
        tipo: 'concluir_habitos',
        ids: [firstHabit.id],
        concluida: true,
      },
      {
        tipo: 'editar_atributos',
        edicoesAtributos: [
          {
            attributeId: firstAttr.id,
            nomeAtual: firstAttr.name,
            novoNome: 'Deep Projetos',
            cor: 'sage',
          },
        ],
      },
      {
        tipo: 'editar_recompensas',
        edicoesRecompensas: [
          {
            rewardId: firstReward.id,
            tituloAtual: firstReward.title,
            novoCusto: 10,
          },
        ],
      },
      {
        tipo: 'registrar_foco',
        sessoesFoco: [
          {
            titulo: 'Sprint AI Studio',
            duracaoMin: 50,
            distracoesBloqueadas: 3,
          },
        ],
        distracoes: ['Notificação WhatsApp'],
      },
      {
        tipo: 'salvar_revisao',
        revisao: {
          weekStart: '2026-12-01',
          conversas: 5,
          entregas: 3,
          funcionou: 'Entreguei a v1.0.6 com sessão persistente',
          atrapalhou: 'Distração no meio da tarde',
        },
      },
      {
        tipo: 'atualizar_perfil',
        perfil: {
          metaPrincipal: 'Engenharia & Negócios',
          horarioLembrete: '08:30',
        },
      },
    ],
    '2026-12-05',
  );

  const editedHabit = result.nextState.habits.find((h) => h.id === firstHabit.id);
  assert.equal(editedHabit?.title, 'Hábito Atualizado Foco');
  assert.equal(editedHabit?.completedDates.includes('2026-12-05'), true);
  assert.equal(editedHabit?.completedDates.length, initialCompletedCount + 1);

  const editedAttr = result.nextState.attributes.find((a) => a.id === firstAttr.id);
  assert.equal(editedAttr?.name, 'Deep Projetos');
  assert.equal(editedAttr?.color, 'sage');

  const editedReward = result.nextState.rewards.find((r) => r.id === firstReward.id);
  assert.equal(editedReward?.cost, 10);

  assert.ok(result.nextState.focusSessions.some((s) => s.missionTitle === 'Sprint AI Studio'));
  assert.ok(result.nextState.blockedDistractions.includes('Notificação WhatsApp'));
  assert.equal(
    result.nextState.sundayReviews[0].whatWorked,
    'Entreguei a v1.0.6 com sessão persistente',
  );
  assert.equal(result.nextState.profile.primaryGoal, 'Engenharia & Negócios');
  assert.equal(result.nextState.profile.dailyReminderTime, '08:30');
  assert.ok(result.nextState.coins >= initialCoins);

  // Now test resgatar_recompensas using the discounted cost
  const redeemRes = executeAppMutationsInState(
    result.nextState,
    [{ tipo: 'resgatar_recompensas', ids: [firstReward.id] }],
    '2026-12-05',
  );
  assert.equal(redeemRes.nextState.coins, result.nextState.coins - 10);
  assert.equal(redeemRes.nextState.redemptions.length, result.nextState.redemptions.length + 1);
});

test('follow-up Google Calendar delete ("Eu quero que exclua. Tudo que tiver lá") NEVER triggers limpar_tudo_rotina in App META', () => {
  const state = createSeedState();
  const ops = resolveAppOperationsWithFallback(
    undefined,
    'Eu quero que exclua. Tudo que tiver lá',
    'Preparei a exclusão de todos os 24 eventos editáveis da agenda no pop-up de permissão.',
    state,
    '2026-12-06',
    {
      conversationHistory: [
        {
          id: 'u-prev',
          role: 'user',
          content: 'Olhe meu Google Calendar e veja se tem eventos duplicados',
          createdAt: '2026-12-06T15:00:00Z',
        },
        {
          id: 'a-prev',
          role: 'assistant',
          content: 'Encontrei 24 eventos editáveis no Google Calendar.',
          createdAt: '2026-12-06T15:00:05Z',
        },
      ],
    },
  );
  assert.equal(ops.length, 0);
});

test('"Exclua os eventos de hoje no Google Calendar e recrie com a minha grade atual do app" NEVER deletes App META missions', () => {
  const state = createSeedState();
  const ops = resolveAppOperationsWithFallback(
    undefined,
    'Exclua os eventos de hoje no Google Calendar e recrie com a minha grade atual do app',
    'Os eventos de hoje já não existiam no Google Calendar. Preparei a recriação dos seus 3 blocos no pop-up de permissão.',
    state,
    '2026-12-06',
  );
  assert.equal(ops.length, 0);
});

test('"Coloca simbolos e notificações nas missões atuais" generates editar_missoes with symbols and applies to today missions', () => {
  const initial = createSeedState();
  const today = '2026-12-06';
  const attrId = initial.attributes[0].id;
  const state = {
    ...initial,
    missions: [
      {
        id: 'm-git',
        title: 'Sprint GitHub & PR',
        attributeId: attrId,
        date: today,
        time: '14:00',
        durationMin: 60,
        difficulty: 'G' as const,
        xp: 70,
        coins: 40,
        completed: false,
      },
      {
        id: 'm-sleep',
        title: 'Hora de dormir',
        attributeId: attrId,
        date: today,
        time: '22:30',
        durationMin: 30,
        difficulty: 'P' as const,
        xp: 25,
        coins: 15,
        completed: false,
      },
    ],
  };

  const ops = resolveAppOperationsWithFallback(
    undefined,
    'Coloca simbolos e notificações nas missões atuais',
    'Ativei notificações e símbolos nas suas missões atuais.',
    state,
    today,
  );

  assert.equal(ops.length, 1);
  assert.equal(ops[0].tipo, 'editar_missoes');
  assert.equal(ops[0].edicoesMissoes?.length, 2);

  const desc = buildAppPermissionDescriptor(ops, state, today);
  assert.ok(desc);
  assert.equal(desc.operationCount, 2);
  assert.match(desc.details[0].subtitle || '', /Símbolo: ✦/);

  const applied = executeAppMutationsInState(state, ops, today);
  assert.equal(applied.changedCount, 2);
  assert.equal(applied.nextState.missions[0].notificationEnabled, true);
  assert.equal(applied.nextState.missions[0].notificationSymbol, '✦');
  assert.equal(applied.nextState.missions[1].notificationSymbol, '☾');
});

test('incomplete LLM editar_missoes without edicoesMissoes falls back to symbol & notification assignment on current missions', () => {
  const initial = createSeedState();
  const today = '2026-12-06';
  const attrId = initial.attributes[0].id;
  const state = {
    ...initial,
    missions: [
      {
        id: 'm-code',
        title: 'Refatorar API Node',
        attributeId: attrId,
        date: today,
        time: '15:00',
        durationMin: 60,
        difficulty: 'G' as const,
        xp: 70,
        coins: 40,
        completed: false,
      },
      {
        id: 'm-train',
        title: 'Treino de Calistenia',
        attributeId: attrId,
        date: today,
        time: '18:30',
        durationMin: 45,
        difficulty: 'M' as const,
        xp: 45,
        coins: 25,
        completed: false,
      },
    ],
  };

  // Simulate Gemini returning an incomplete `editar_missoes` without `edicoesMissoes`
  const ops = resolveAppOperationsWithFallback(
    [{ tipo: 'editar_missoes', motivo: 'Adicionar símbolos e notificações' }],
    'Coloca simbolos e notificações nas missões atuais',
    'Atualizei suas missões no pop-up.',
    state,
    today,
  );

  assert.equal(ops.length, 1);
  assert.equal(ops[0].tipo, 'editar_missoes');
  assert.equal(ops[0].edicoesMissoes?.length, 2);

  const desc = buildAppPermissionDescriptor(ops, state, today);
  assert.ok(desc);
  assert.equal(desc.isDestructive, false);
  assert.equal(desc.details[0].symbol, '</>');
  assert.equal(desc.details[1].symbol, '🏋️');

  const applied = executeAppMutationsInState(state, ops, today);
  assert.equal(applied.changedCount, 2);
  assert.equal(applied.nextState.missions[0].notificationEnabled, true);
  assert.equal(applied.nextState.missions[0].notificationSymbol, '</>');
  assert.equal(applied.nextState.missions[1].notificationSymbol, '🏋️');
});

test('implicit anaphora ("Crie pra mim isso por favor.") resolves prior schedule or symbol context without amnesia', () => {
  const initial = createSeedState();
  const today = '2026-12-06';
  const attrId = initial.attributes[0].id;
  const state = {
    ...initial,
    missions: [
      {
        id: 'm-study',
        title: 'Estudar Engenharia Limpa',
        attributeId: attrId,
        date: today,
        time: '19:00',
        durationMin: 45,
        difficulty: 'M' as const,
        xp: 45,
        coins: 25,
        completed: false,
      },
    ],
  };

  // Case A: Prior assistant message proposed timed blocks -> "Crie pra mim isso por favor." creates them
  const fromBlocks = resolveAppOperationsWithFallback(
    undefined,
    'Crie pra mim isso por favor.',
    'Criei as missões.',
    state,
    today,
    {
      conversationHistory: [
        {
          id: 'u1',
          role: 'user',
          content: 'Me sugira 2 blocos para amanhã de manhã',
          createdAt: '2026-12-06T12:00:00Z',
        },
        {
          id: 'a1',
          role: 'assistant',
          content: [
            'Aqui está uma sugestão de grade:',
            '- **08:00** — Sprint GitHub & PR (60 min)',
            '- **09:30** — Leitura Técnica (45 min)',
          ].join('\n'),
          createdAt: '2026-12-06T12:00:05Z',
        },
      ],
    },
  );
  assert.equal(fromBlocks.length, 1);
  assert.equal(fromBlocks[0].tipo, 'adicionar_missoes');
  assert.equal(fromBlocks[0].missoes?.length, 2);
  assert.equal(fromBlocks[0].missoes?.[0].horario, '08:00');
  assert.equal(fromBlocks[0].missoes?.[1].horario, '09:30');

  // Case B: Prior turns discussed symbols/notifications -> follow-up "Faz isso pra mim" applies editar_missoes
  const fromSymbolsFollowUp = resolveAppOperationsWithFallback(
    undefined,
    'Faz isso pra mim',
    '',
    state,
    today,
    {
      conversationHistory: [
        {
          id: 'u2',
          role: 'user',
          content: 'Coloca simbolos e notificações nas missões atuais',
          createdAt: '2026-12-06T12:05:00Z',
        },
        {
          id: 'a2',
          role: 'assistant',
          content: 'Posso adicionar símbolos visuais e notificações nas suas missões de hoje.',
          createdAt: '2026-12-06T12:05:05Z',
        },
      ],
    },
  );
  assert.equal(fromSymbolsFollowUp.length, 1);
  assert.equal(fromSymbolsFollowUp[0].tipo, 'editar_missoes');
  assert.equal(fromSymbolsFollowUp[0].edicoesMissoes?.[0].notificationSymbol, '📚');
});

test('anaphoric creation preserves tomorrow date and strips mission metadata from titles', () => {
  const state = createSeedState();
  const today = '2026-12-06';
  const ops = resolveAppOperationsWithFallback(
    undefined,
    'Cria isso pra mim por favor',
    'Pronto.',
    state,
    today,
    {
      conversationHistory: [
        {
          id: 'u1',
          role: 'user',
          content: 'Hoje é 2026-12-06; sugira dois blocos para amanhã (2026-12-07).',
          createdAt: '2026-12-06T12:00:00Z',
        },
        {
          id: 'a1',
          role: 'assistant',
          content: [
            'Preparei dois blocos para amanhã (2026-12-07):',
            '- 14:00 · 🎯 Python Avançado: Type Hints & Decorators (60min | Atributo: Estudo | +45 XP | +25 moedas)',
            '- 15:15 · ⚡ Mini-Sprint: Automação com Scripts & CLI (60min | Atributo: Projetos | +45 XP | +25 moedas)',
          ].join('\n'),
          createdAt: '2026-12-06T12:00:05Z',
        },
      ],
    },
  );

  assert.equal(ops.length, 1);
  assert.equal(ops[0].tipo, 'adicionar_missoes');
  assert.deepEqual(
    ops[0].missoes?.map((mission) => mission.data),
    ['2026-12-07', '2026-12-07'],
  );
  assert.deepEqual(
    ops[0].missoes?.map((mission) => mission.titulo),
    [
      'Python Avançado: Type Hints & Decorators',
      'Mini-Sprint: Automação com Scripts & CLI',
    ],
  );
});

test('anaphoric creation recovers date from structured proposal and removes an unclosed metadata suffix', () => {
  const state = createSeedState();
  const ops = resolveAppOperationsWithFallback(
    undefined,
    'Cria isso pra mim por favor',
    'Pronto.',
    state,
    '2026-12-06',
    {
      conversationHistory: [
        {
          id: 'a1',
          role: 'assistant',
          content: 'Separei dois blocos para você.',
          createdAt: '2026-12-06T12:00:00Z',
          operacoesAppPropostas: [
            {
              tipo: 'adicionar_missoes',
              missoes: [
                {
                  titulo: 'Python Avançado: Type Hints & Decorators (60min | Atributo: Estudo | +45 XP | +25 moedas',
                  atributo: 'Estudo',
                  data: '2026-12-07',
                  horario: '14:00',
                  duracaoMin: 60,
                  xp: 45,
                  moedas: 25,
                  prioridade: false,
                },
              ],
            },
          ],
        },
      ],
    },
  );

  assert.equal(ops[0].tipo, 'adicionar_missoes');
  assert.equal(ops[0].missoes?.[0].data, '2026-12-07');
  assert.equal(ops[0].missoes?.[0].titulo, 'Python Avançado: Type Hints & Decorators');
});

test('enforceOrionResponseTruthContract strips fake popup prompts and blocks empty-payload success lies', () => {
  // 1. When App META edits already auto-applied, never instruct user to confirm in a non-existent popup
  const cleanAutoApplied = enforceOrionResponseTruthContract({
    rawResponseText:
      'Adicionei os símbolos ✦ e ☾ nas suas missões de hoje.\n🎉 Adicionar ao App META\nConfirme as atualizações no pop-up de permissão que abriu na sua tela!',
    appliedActions: ['Editou 2 missões'],
    queuedModals: [],
    hasConnectCard: false,
  });
  assert.doesNotMatch(cleanAutoApplied, /pop-?up de permiss/i);
  assert.doesNotMatch(cleanAutoApplied, /Adicionar ao App META/i);
  assert.match(cleanAutoApplied, /Adicionei os símbolos/);

  // 2. When NO operation was applied and NO popup opened, block false past-tense mutation claim
  const blockedLie = enforceOrionResponseTruthContract({
    rawResponseText:
      'Suas missões de hoje foram atualizadas com sucesso! Confirme as atualizações no pop-up de permissão.',
    appliedActions: [],
    queuedModals: [],
    hasConnectCard: false,
  });
  assert.doesNotMatch(blockedLie, /foram atualizadas com sucesso/i);
  assert.doesNotMatch(blockedLie, /pop-?up de permiss/i);
  assert.match(blockedLie, /Ainda não consegui identificar/);

  const blockedCalendarClaim = enforceOrionResponseTruthContract({
    rawResponseText:
      'Preparei o espelhamento das duas missões de amanhã para o seu Google Calendar.',
    appliedActions: [],
    queuedModals: [],
    hasConnectCard: true,
  });
  assert.doesNotMatch(blockedCalendarClaim, /Preparei o espelhamento/i);

  const calendarClaimWithOnlyGmailQueued = enforceOrionResponseTruthContract({
    rawResponseText:
      'Preparei o espelhamento das missões para o Google Calendar. O envio no Gmail está pronto.',
    appliedActions: [],
    queuedModals: [],
    hasConnectCard: false,
  });
  assert.doesNotMatch(calendarClaimWithOnlyGmailQueued, /Preparei o espelhamento/i);

  const noPopupTruth = enforceOrionResponseTruthContract({
    rawResponseText:
      'Preparei a exclusão de todos os eventos. Confirme a remoção no pop-up abaixo.',
    appliedActions: [],
    queuedModals: [],
    hasConnectCard: false,
    noActionResponse: 'Não há missões nem eventos agendados para 2026-12-07.',
  });
  assert.equal(noPopupTruth, 'Não há missões nem eventos agendados para 2026-12-07.');

  const actualQueuedPopup = enforceOrionResponseTruthContract({
    rawResponseText: 'Preparei a exclusão. Confirme no pop-up abaixo.',
    appliedActions: [],
    queuedModals: [{ kind: 'app' }],
    hasConnectCard: false,
  });
  assert.match(actualQueuedPopup, /Confirme no pop-up/);
});

test('resolveAppOperationsWithFallback prioritizes latest lastSuggestedItems (APIs 50min) over stale SQL history on "Cria os dois pra mim"', () => {
  const baseState = createSeedState();
  const history: ChatMessage[] = [
    {
      id: 'old-sql',
      role: 'assistant',
      content: 'Sugestão antiga de SQL',
      createdAt: '2026-12-06T12:00:00Z',
      operacoesAppPropostas: [
        {
          tipo: 'adicionar_missoes',
          motivo: 'SQL antigo',
          missoes: [
            {
              titulo: 'Otimização de Queries & Índices',
              atributo: 'Estudo',
              data: '2026-12-07',
              horario: '14:00',
              duracaoMin: 45,
              xp: 50,
              moedas: 25,
              prioridade: false,
            },
            {
              titulo: 'Modelagem Relacional & Procedures',
              atributo: 'Estudo',
              data: '2026-12-07',
              horario: '15:00',
              duracaoMin: 45,
              xp: 50,
              moedas: 25,
              prioridade: false,
            },
          ],
        },
      ],
      operacoesAppStatus: 'aplicado',
    },
    {
      id: 'new-apis',
      role: 'assistant',
      content: 'Posso criar esses dois blocos de APIs para amanhã?',
      createdAt: '2026-12-06T12:05:00Z',
      lastSuggestedItems: [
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
  ];

  const ops = resolveAppOperationsWithFallback(
    undefined,
    'Cria os dois pra mim',
    '',
    baseState,
    '2026-12-06',
    { conversationHistory: history },
  );

  assert.equal(ops.length, 1);
  assert.equal(ops[0].tipo, 'adicionar_missoes');
  assert.deepEqual(
    ops[0].missoes?.map((m) => [m.titulo, m.duracaoMin, m.data]),
    [
      ['APIs RESTful: Design, Verbos & Status Codes', 50, '2026-12-07'],
      ['Autenticação em APIs: OAuth2 & JWT', 50, '2026-12-07'],
    ],
  );
});

test('resolveAppOperationsWithFallback maps multiple times positionally on "Muda os dois pras 16h e 17h"', () => {
  const baseState = createSeedState();
  baseState.missions = [
    {
      id: 'api-1',
      title: 'APIs RESTful: Design, Verbos & Status Codes',
      attributeId: 'attr-study',
      date: '2026-12-07',
      time: '14:00',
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
      time: '15:00',
      durationMin: 50,
      difficulty: 'G',
      xp: 70,
      coins: 35,
      priority: false,
      completed: false,
    },
  ];
  const history: ChatMessage[] = [
    {
      id: 'created-apis',
      role: 'assistant',
      content: 'Pronto! Criei os dois blocos de APIs.',
      createdAt: '2026-12-06T12:06:00Z',
      lastCreatedItems: [
        { missionId: 'api-1', title: 'APIs RESTful: Design, Verbos & Status Codes', date: '2026-12-07', time: '14:00' },
        { missionId: 'api-2', title: 'Autenticação em APIs: OAuth2 & JWT', date: '2026-12-07', time: '15:00' },
      ],
    },
  ];

  const ops = resolveAppOperationsWithFallback(
    undefined,
    'Muda os dois pras 16h e 17h',
    '',
    baseState,
    '2026-12-06',
    { conversationHistory: history },
  );

  assert.equal(ops.length, 1);
  assert.equal(ops[0].tipo, 'editar_missoes');
  assert.deepEqual(
    ops[0].edicoesMissoes?.map((e) => [e.missionId, e.novoHorario]),
    [
      ['api-1', '16:00'],
      ['api-2', '17:00'],
    ],
  );
});

test('enforceOrionResponseTruthContract replaces server no-action placeholder when client applied action or queued modal', () => {
  const serverPlaceholder =
    'Ainda não consegui validar uma ação concreta para preparar. Especifique os itens que deseja alterar.';

  const appliedReply = enforceOrionResponseTruthContract({
    rawResponseText: serverPlaceholder,
    appliedActions: ['2 missões criadas'],
    queuedModals: [],
    hasConnectCard: false,
  });
  assert.doesNotMatch(appliedReply, /Ainda não consegui validar/i);
  assert.match(appliedReply, /Apliquei no seu App META/i);

  const queuedCalReply = enforceOrionResponseTruthContract({
    rawResponseText: serverPlaceholder,
    appliedActions: [],
    queuedModals: [{ kind: 'calendar' }],
    hasConnectCard: false,
  });
  assert.doesNotMatch(queuedCalReply, /Ainda não consegui validar/i);
  assert.match(queuedCalReply, /Google Calendar.*pop-up/i);
});

test('v1.7.0: study suggestion triggers curated web search, preserves advisory reply, and completes 4-turn Docker & CI/CD cycle', () => {
  const promptTurn1 = 'Me sugere 2 blocos de estudo de Docker e CI/CD pra amanhã de tarde';

  // 1. Web Search trigger & technical query extraction
  assert.equal(shouldTriggerOrionWebSearch(promptTurn1), true);
  assert.equal(shouldTriggerOrionWebSearch('Exclua tudo de amanhã'), false);
  const queries = buildOrionSearchQueries(promptTurn1);
  assert.ok(queries[0].toLowerCase().includes('docker'));

  // 2. Advisory intent classification & Truth Contract preservation (no overwrite)
  const intent1 = classifyOrionIntent(promptTurn1);
  assert.equal(intent1, 'ADVISORY_SUGGESTION');
  const rawAdvisoryReply = [
    'Montei duas sugestões de blocos práticos para amanhã à tarde:',
    '- 14:00 - Docker na Prática: Multi-stage Builds & Compose (50 min)',
    '- 15:00 - CI/CD com GitHub Actions: Testes & Deploy Automatizado (50 min)',
    'Quer que eu adicione esses dois blocos à sua grade?',
  ].join('\n');

  const truthReply1 = enforceOrionResponseTruthContract({
    rawResponseText: rawAdvisoryReply,
    appliedActions: [],
    queuedModals: [],
    hasConnectCard: false,
    intent: intent1,
  });

  assert.doesNotMatch(truthReply1, /Ainda não consegui validar/i);
  assert.match(truthReply1, /Docker na Prática/);
  assert.match(truthReply1, /CI\/CD com GitHub Actions/);

  // 3. Structured extraction -> Turn 2: "Cria os dois pra mim"
  const state = createSeedState();
  state.missions = [];
  const suggestedItems = extractSuggestedMissionsFromReply(
    truthReply1,
    state.attributes,
    '2026-12-06',
    undefined,
    promptTurn1,
  );
  assert.equal(suggestedItems.length, 2);
  assert.equal(suggestedItems[0].data, '2026-12-07');

  const historyTurn2: ChatMessage[] = [
    {
      id: 'u1',
      role: 'user',
      content: promptTurn1,
      createdAt: '2026-12-06T12:00:00Z',
    },
    {
      id: 'a1',
      role: 'assistant',
      content: truthReply1,
      createdAt: '2026-12-06T12:00:05Z',
      lastSuggestedItems: suggestedItems,
    },
  ];
  const createOps = resolveAppOperationsWithFallback(
    undefined,
    'Cria os dois pra mim',
    '',
    state,
    '2026-12-06',
    { conversationHistory: historyTurn2 },
  );
  assert.equal(createOps.length, 1);
  assert.equal(createOps[0].tipo, 'adicionar_missoes');
  assert.deepEqual(
    createOps[0].missoes?.map((m) => [m.titulo, m.data]),
    [
      ['Docker na Prática: Multi-stage Builds & Compose', '2026-12-07'],
      ['CI/CD com GitHub Actions: Testes & Deploy Automatizado', '2026-12-07'],
    ],
  );

  const afterCreate = executeAppMutationsInState(state, createOps, '2026-12-06');
  const createdMissions = afterCreate.nextState.missions.filter((m) => m.date === '2026-12-07');
  assert.equal(createdMissions.length, 2);

  // 4. Turn 3: "Muda os dois pras 16h e 17h" -> positional edit
  const historyTurn3: ChatMessage[] = [
    ...historyTurn2,
    {
      id: 'a2',
      role: 'assistant',
      content: 'Pronto! Criei os dois blocos.',
      createdAt: '2026-12-06T12:01:00Z',
      operacoesAppPropostas: createOps,
      operacoesAppStatus: 'aplicado',
      lastCreatedItems: createdMissions.map((m) => ({
        missionId: m.id,
        title: m.title,
        date: m.date,
        time: m.time,
      })),
    },
  ];
  const editOps = resolveAppOperationsWithFallback(
    undefined,
    'Muda os dois pras 16h e 17h',
    '',
    afterCreate.nextState,
    '2026-12-06',
    { conversationHistory: historyTurn3 },
  );
  assert.equal(editOps.length, 1);
  assert.equal(editOps[0].tipo, 'editar_missoes');
  assert.deepEqual(
    editOps[0].edicoesMissoes?.map((e) => e.novoHorario),
    ['16:00', '17:00'],
  );

  const afterEdit = executeAppMutationsInState(afterCreate.nextState, editOps, '2026-12-06');

  // 5. Turn 4: "Joga os dois pro meu Google Calendar" -> mirrors 16:00 and 17:00
  const calAction = resolveCalendarActionWithFallback({
    rawAction: undefined,
    userPrompt: 'Joga os dois pro meu Google Calendar',
    aiResponseText: '',
    todayStr: '2026-12-06',
    googleConnected: true,
    attributes: afterEdit.nextState.attributes,
    stateMissions: afterEdit.nextState.missions,
    conversationHistory: historyTurn3,
  });
  assert.ok(calAction);
  assert.equal(calAction.tipo, 'gerenciar_google_calendar');
  assert.deepEqual(
    calAction.eventosGoogleParaCriar?.map((e) => [e.titulo, e.horario]),
    [
      ['Docker na Prática: Multi-stage Builds & Compose', '16:00'],
      ['CI/CD com GitHub Actions: Testes & Deploy Automatizado', '17:00'],
    ],
  );
});

test('v2.0.0: technical search query strips planning chatter and preserves PostgreSQL terms', () => {
  const [query] = buildOrionSearchQueries(
    'Me monta um plano de 2 blocos pra amanhã de manhã estudando otimização de queries SQL e índices no Postgres',
  );
  assert.ok(query);
  assert.equal(query, 'otimizacao queries SQL indices PostgreSQL');
  assert.match(query, /PostgreSQL/i);
  assert.match(query, /otimiza[cç][aã]o/i);
  assert.match(query, /queries SQL/i);
  assert.match(query, /[ií]ndices/i);
  assert.doesNotMatch(query, /plano|2 blocos|amanh[ãa]|manh[ãa]|estudando/i);
});

test('v2.0.0: web search runs providers in parallel and caches successful results for 15 minutes', async () => {
  const previousFetch = globalThis.fetch;
  clearOrionWebSearchCache();
  let fetchCount = 0;
  let activeRequests = 0;
  let maximumConcurrentRequests = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    fetchCount += 1;
    activeRequests += 1;
    maximumConcurrentRequests = Math.max(maximumConcurrentRequests, activeRequests);
    const url = String(input);
    const payload = url.includes('duckduckgo')
      ? {
          Heading: 'PostgreSQL',
          AbstractText: 'Query planning',
          AbstractURL: 'https://www.postgresql.org/docs/current/',
        }
      : { query: { search: [{ title: 'PostgreSQL indexes', snippet: 'Index guide' }] } };
    await new Promise((resolve) => setTimeout(resolve, 20));
    activeRequests -= 1;
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const first = await runFreeWebSearchWithStatus('Rust Tokio async SQLx', 5);
    assert.equal(fetchCount, 3);
    assert.equal(maximumConcurrentRequests, 3);
    assert.equal(first.externalAvailable, true);
    assert.ok(first.results.length > 0);

    const second = await runFreeWebSearchWithStatus('Rust Tokio async SQLx', 5);
    assert.equal(fetchCount, 3);
    assert.deepEqual(second, first);
    assert.equal(ORION_WEB_SEARCH_CACHE_TTL_MS, 15 * 60 * 1_000);
  } finally {
    clearOrionWebSearchCache();
    globalThis.fetch = previousFetch;
  }
});

test('v2.0.0: official documentation fast path returns the clean technical query without external latency', async () => {
  const previousFetch = globalThis.fetch;
  clearOrionWebSearchCache();
  let fetchCount = 0;
  globalThis.fetch = (() => {
    fetchCount += 1;
    return new Promise<Response>(() => {});
  }) as typeof fetch;

  try {
    const startedAt = Date.now();
    const status = await runFreeWebSearchWithStatus(
      'Me monta um plano de 2 blocos pra amanhã de manhã estudando otimização de queries SQL e índices no Postgres',
      8,
    );
    const elapsedMs = Date.now() - startedAt;

    assert.ok(elapsedMs < 1_500);
    assert.equal(ORION_WEB_SEARCH_TIMEOUT_MS, 1_500);
    assert.equal(fetchCount, 0);
    assert.equal(status.externalAvailable, false);
    assert.equal(status.timedOut, false);
    assert.ok(status.results.some((result) => result.url === 'https://www.postgresql.org/docs/current/'));
  } finally {
    globalThis.fetch = previousFetch;
    clearOrionWebSearchCache();
  }
});

test('v2.0.0: web search aborts all providers at its latency budget', async () => {
  const previousFetch = globalThis.fetch;
  clearOrionWebSearchCache();
  globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      const rejectOnAbort = () => {
        const error = new Error('aborted');
        error.name = 'AbortError';
        reject(error);
      };
      if (init?.signal?.aborted) rejectOnAbort();
      else init?.signal?.addEventListener('abort', rejectOnAbort, { once: true });
    })) as typeof fetch;

  try {
    const startedAt = Date.now();
    const status = await runFreeWebSearchWithStatus('Rust slow query optimization', 5, 25);
    assert.equal(status.timedOut, true);
    assert.ok(Date.now() - startedAt < 500);
  } finally {
    globalThis.fetch = previousFetch;
    clearOrionWebSearchCache();
  }
});

test('v2.0.0: PostgreSQL planning request stays advisory through the Truth Contract', () => {
  const prompt =
    'Me monta um plano de 2 blocos pra amanhã de manhã estudando otimização de queries SQL e índices no Postgres';
  const intent = classifyOrionIntent(prompt);
  assert.equal(intent, 'ADVISORY_SUGGESTION');
  const accidentalMutation = resolveAppOperationsWithFallback(
    [
      {
        tipo: 'adicionar_missoes',
        missoes: [
          {
            titulo: 'Plano PostgreSQL',
            atributo: 'Estudo',
            data: '2026-12-08',
            horario: '08:00',
            duracaoMin: 50,
            xp: 70,
            moedas: 35,
          },
        ],
      },
    ],
    prompt,
    '',
    createSeedState(),
    '2026-12-07',
  );
  assert.deepEqual(accidentalMutation, []);

  const response = [
    '### Plano prático para amanhã de manhã',
    '- 08:00 — Otimização de queries PostgreSQL: use EXPLAIN ANALYZE para localizar gargalos (50 min).',
    '- 09:00 — Índices e consultas SQL: compare planos antes e depois de criar um índice (50 min).',
    'Faça uma pausa de 10 minutos entre os blocos. Quer que eu adicione esse plano à sua grade?',
  ].join('\n');
  const truthChecked = enforceOrionResponseTruthContract({
    rawResponseText: response,
    appliedActions: [],
    queuedModals: [],
    hasConnectCard: false,
    intent,
    ledgerOperations: [],
  });
  assert.equal(truthChecked, response);
  assert.doesNotMatch(truthChecked, /Ainda não consegui validar uma ação concreta/i);
  assert.match(truthChecked, /10 minutos/);
  assert.match(truthChecked, /Quer que eu adicione/);
});

test('v2.0.0: empty-day delete runs before three creates and preserves Calendar mirroring', () => {
  const today = '2026-12-07';
  const state = createSeedState(new Date(`${today}T12:00:00Z`));
  state.missions = [];
  const operations: AppMutationOperation[] = [
    {
      tipo: 'adicionar_missoes',
      missoes: [
        { titulo: 'EXPLAIN ANALYZE', atributo: 'Estudo', data: today, horario: '08:00', duracaoMin: 50, xp: 70, moedas: 35 },
        { titulo: 'Índices PostgreSQL', atributo: 'Estudo', data: today, horario: '09:00', duracaoMin: 50, xp: 70, moedas: 35 },
        { titulo: 'Prática de SQL', atributo: 'Estudo', data: today, horario: '10:00', duracaoMin: 50, xp: 70, moedas: 35 },
      ],
    },
    { tipo: 'limpar_missoes', escopo: 'data', data: today, motivo: 'Substituir a grade do dia' },
  ];

  const result = executeAppMutationsInState(state, operations, today);
  assert.deepEqual(
    result.nextState.missions.map((mission) => mission.title),
    ['EXPLAIN ANALYZE', 'Índices PostgreSQL', 'Prática de SQL'],
  );
  assert.equal(result.summaryLines.length, 1);
  assert.match(result.summaryLines[0], /Criou 3 missões/);
  assert.equal(result.traceSteps.length, 1);

  const descriptor = buildAppPermissionDescriptor(operations, state, today);
  assert.ok(descriptor);
  const deletion = descriptor.details.find((detail) => detail.isDelete);
  assert.ok(deletion);
  assert.match(deletion.title, /\(0\)/);
  assert.doesNotMatch(deletion.subtitle || '', /EXPLAIN ANALYZE|Índices PostgreSQL|Prática de SQL/);
  assert.ok(
    descriptor.details
      .filter((detail) => !detail.isDelete)
      .every((detail) => !/Já existe \(atualizar\)/.test(detail.subtitle || '')),
  );

  const mirrorAction = resolveCalendarActionWithFallback({
    rawAction: undefined,
    userPrompt: 'Substitua a grade de hoje e espelhe no Google Calendar',
    aiResponseText: '',
    todayStr: today,
    googleConnected: true,
    stateMissions: state.missions,
    attributes: state.attributes,
    currentAppOps: operations,
  });
  assert.equal(mirrorAction?.eventosGoogleParaCriar?.length, 3);
  assert.deepEqual(
    mirrorAction?.eventosGoogleParaCriar?.map((event) => event.horario),
    ['08:00', '09:00', '10:00'],
  );

  const truthfulReply = enforceOrionResponseTruthContract({
    rawResponseText: 'Excluí a rotina vazia e criei 3 missões novas.',
    appliedActions: result.summaryLines,
    queuedModals: [],
    hasConnectCard: false,
    intent: 'MUTATION_ACTION',
    ledgerOperations: operations,
  });
  assert.doesNotMatch(truthfulReply, /Excluí a rotina vazia/i);
  assert.match(truthfulReply, /Criou 3 missões/);
});

test('v2.0.0: one scroll-to-bottom action reaches the absolute content end', () => {
  const target = {
    scrollHeight: 2_400,
    clientHeight: 700,
    scrollTop: 200,
    scrollTo({ top }: ScrollToOptions) {
      this.scrollTop = top || 0;
    },
  };
  assert.equal(
    shouldShowScrollToBottomButton(
      target.scrollHeight - target.scrollTop - target.clientHeight,
    ),
    true,
  );

  const pendingFrames: FrameRequestCallback[] = [];
  let arrived = false;
  forceScrollElementToBottom(
    () => target,
    (callback) => {
      pendingFrames.push(callback);
      return pendingFrames.length;
    },
    () => {
      arrived = true;
    },
  );
  pendingFrames.shift()?.(0);
  assert.equal(arrived, true);
  assert.equal(target.scrollTop, 1_700);
  assert.equal(
    shouldShowScrollToBottomButton(
      target.scrollHeight - target.scrollTop - target.clientHeight,
    ),
    false,
  );
});

test('v1.8.0: compound create-and-mirror ("Cria uma missão de treino às 18h e já joga pro Google Calendar")', () => {
  const state = createSeedState();
  const prompt = 'Cria uma missão de treino às 18h e já joga pro Google Calendar';
  const appOps = resolveAppOperationsWithFallback(undefined, prompt, '', state, '2026-12-06');
  assert.equal(appOps.length, 1);
  assert.equal(appOps[0].tipo, 'adicionar_missoes');
  assert.equal(appOps[0].missoes?.[0].horario, '18:00');
  assert.doesNotMatch(appOps[0].missoes?.[0].titulo || '', /google calendar/i);

  const calAction = resolveCalendarActionWithFallback({
    rawAction: undefined,
    userPrompt: prompt,
    aiResponseText: '',
    todayStr: '2026-12-06',
    googleConnected: true,
    attributes: state.attributes,
    stateMissions: state.missions,
    currentAppOps: appOps,
  });
  assert.ok(calAction);
  assert.equal(calAction.tipo, 'gerenciar_google_calendar');
  assert.equal(calAction.eventosGoogleParaCriar?.[0].horario, '18:00');
});

test('v1.8.0: partial category delete ("Apaga só as missões de estudo de amanhã") only targets Estudo missions', () => {
  const state = createSeedState();
  const studyAttr = state.attributes.find((a) => /estudo/i.test(a.name)) || state.attributes[0];
  const otherAttr = state.attributes.find((a) => a.id !== studyAttr.id) || state.attributes[1];
  state.missions = [
    {
      id: 'm-study-1',
      title: 'Estudar Docker',
      attributeId: studyAttr.id,
      date: '2026-12-07',
      time: '14:00',
      durationMin: 50,
      difficulty: 'G',
      xp: 70,
      coins: 35,
      priority: false,
      completed: false,
    },
    {
      id: 'm-other-1',
      title: 'Treino Funcional',
      attributeId: otherAttr.id,
      date: '2026-12-07',
      time: '18:00',
      durationMin: 45,
      difficulty: 'M',
      xp: 50,
      coins: 25,
      priority: false,
      completed: false,
    },
  ];

  const ops = resolveAppOperationsWithFallback(
    undefined,
    `Apaga só as missões de ${studyAttr.name.toLowerCase()} de amanhã`,
    '',
    state,
    '2026-12-06',
  );
  assert.equal(ops.length, 1);
  assert.equal(ops[0].tipo, 'excluir_missoes');
  assert.deepEqual(ops[0].ids, ['m-study-1']);
});

test('v1.8.0: buildUndoAppOperations restores created, edited, and deleted missions in one tap', () => {
  const state = createSeedState();
  const beforeMissions = [...state.missions];

  // Apply a create + edit mutation
  const afterCreate = executeAppMutationsInState(
    state,
    [
      {
        tipo: 'adicionar_missoes',
        motivo: 'Criar bloco teste',
        missoes: [
          {
            titulo: 'Bloco Temporário',
            atributo: state.attributes[0].name,
            data: '2026-12-07',
            horario: '14:00',
            duracaoMin: 50,
            xp: 70,
            moedas: 35,
            prioridade: false,
          },
        ],
      },
      {
        tipo: 'editar_missoes',
        motivo: 'Editar horário',
        edicoesMissoes: [
          {
            missionId: beforeMissions[0].id,
            tituloAtual: beforeMissions[0].title,
            novoHorario: '21:30',
          },
        ],
      },
    ],
    '2026-12-06',
  );

  const undoOps = buildUndoAppOperations(
    beforeMissions,
    afterCreate.nextState.missions,
    state.attributes,
  );
  const afterUndo = executeAppMutationsInState(afterCreate.nextState, undoOps, '2026-12-06');

  assert.equal(afterUndo.nextState.missions.length, beforeMissions.length);
  assert.equal(
    afterUndo.nextState.missions.find((m) => m.id === beforeMissions[0].id)?.time,
    beforeMissions[0].time,
  );
});

test('v1.8.0: runFreeWebSearchWithStatus degrades gracefully when external search fails or times out', async () => {
  const prevFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () => {
      throw new Error('Network unreachable');
    }) as typeof fetch;

    const status = await runFreeWebSearchWithStatus('Me sugere 2 blocos de estudo de Rust', 5, 50);
    assert.equal(status.externalAvailable, false);
    assert.ok(Array.isArray(status.results));
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('v1.9.0: cleanMissionTitle capitalizes extracted titles and fallback duration uses 50-min focus preference', () => {
  assert.equal(cleanMissionTitle('  treino funcional  '), 'Treino funcional');
  assert.equal(cleanMissionTitle('revisar docker.'), 'Revisar docker');

  const state = createSeedState();
  state.orionMemories = [
    {
      id: 'mem-focus-50',
      content: 'Prefere blocos de 50 minutos de foco com 10 de pausa',
      category: 'preferencia',
      source: 'usuario',
      createdAt: '2026-12-06T10:00:00Z',
      updatedAt: '2026-12-06T10:00:00Z',
    },
  ];
  const ops = resolveAppOperationsWithFallback(
    undefined,
    'Cria uma missão de treino às 18h',
    '',
    state,
    '2026-12-06',
  );
  assert.equal(ops.length, 1);
  assert.equal(ops[0].tipo, 'adicionar_missoes');
  assert.equal(ops[0].missoes?.[0].titulo, 'Treino');
  assert.equal(ops[0].missoes?.[0].duracaoMin, 50);
});

test('v1.9.1: resolveToggledThemeVariant preserves Carvão & Terracota (claude) across light/dark toggles', () => {
  const toLight = resolveToggledThemeVariant('claude', 'claude', null);
  assert.equal(toLight, 'terracotta');

  const backToDark = resolveToggledThemeVariant('terracotta', 'claude', 'terracotta');
  assert.equal(backToDark, 'claude');

  const obsidianToLight = resolveToggledThemeVariant('obsidian', 'obsidian', null);
  assert.equal(obsidianToLight, 'sage');
});

test('v1.9.1: overdue multi-intent deletion + planning resolves overdue IDs and preserves plan reply', () => {
  const state = createSeedState();
  state.missions = [
    {
      id: 'overdue-1',
      title: 'Revisar SQL antigo',
      attributeId: state.attributes[0].id,
      date: '2026-12-05',
      time: '10:00',
      durationMin: 45,
      difficulty: 'M',
      xp: 45,
      coins: 25,
      priority: false,
      completed: false,
    },
    {
      id: 'today-1',
      title: 'Missão de hoje',
      attributeId: state.attributes[0].id,
      date: '2026-12-07',
      time: '16:00',
      durationMin: 50,
      difficulty: 'G',
      xp: 70,
      coins: 40,
      priority: false,
      completed: false,
    },
  ];

  const prompt =
    'As rotinas atrasadas também por favor. Pode excluir elas. Só vou querer quando for 14:30 eu vou focar no github. Planeja aí.';
  const ops = resolveAppOperationsWithFallback(
    [
      {
        tipo: 'adicionar_missoes',
        motivo: 'Planejar foco no GitHub às 14:30',
        missoes: [
          {
            titulo: 'Focar no GitHub',
            atributo: state.attributes[0].name,
            data: '2026-12-07',
            horario: '14:30',
            duracaoMin: 50,
            xp: 70,
            moedas: 40,
            prioridade: true,
          },
        ],
      },
    ],
    prompt,
    '',
    state,
    '2026-12-07',
  );

  assert.equal(ops[0].tipo, 'excluir_missoes');
  assert.deepEqual(ops[0].ids, ['overdue-1']);
  assert.equal(ops[1].tipo, 'adicionar_missoes');

  const reply = enforceOrionResponseTruthContract({
    rawResponseText:
      'Preparei a exclusão das atrasadas e sugeri:\n- 14:30 - Focar no GitHub (50 min)\n- 15:30 - Hidratação (15 min)',
    appliedActions: [],
    queuedModals: [],
    hasConnectCard: false,
  });
  assert.doesNotMatch(reply, /Ainda não consegui validar/i);
  assert.match(reply, /Focar no GitHub/);
});

test('v1.9.1: enforceCanonicalTodayDateInProse replaces hallucinated date for hoje and scroll button uses > 180px threshold', () => {
  const fixed = enforceCanonicalTodayDateInProse(
    'Preparei a limpeza da sua grade de hoje (20/12/2026).',
    '2026-12-07',
  );
  assert.equal(fixed, 'Preparei a limpeza da sua grade de hoje (07/12/2026).');

  assert.equal(shouldShowScrollToBottomButton(0), false);
  assert.equal(shouldShowScrollToBottomButton(180), false);
  assert.equal(shouldShowScrollToBottomButton(181), true);
});

test('v2.0.0: decomposeOrionSubIntents decomposes overdue delete + focus with notification + hydration into 3 distinct sub-intents', () => {
  const prompt =
    'Pode excluir minhas rotinas atrasadas, por favor. Quero focar no GitHub às 14:45 com notificação e coloca lembretes de hidratação pra hoje.';
  const subIntents = decomposeOrionSubIntents(prompt, '2026-12-07');

  const kinds = subIntents.map((s) => s.kind);
  assert.ok(kinds.includes('delete_overdue_missions'), 'must detect delete_overdue_missions');
  assert.ok(
    kinds.includes('create_focus_mission_with_notification'),
    'must detect create_focus_mission_with_notification',
  );
  assert.ok(
    kinds.includes('create_hydration_reminders'),
    'must detect create_hydration_reminders',
  );

  const focusIntent = subIntents.find((s) => s.kind === 'create_focus_mission_with_notification');
  assert.equal(focusIntent?.timeHint, '14:45');
  assert.equal(focusIntent?.wantsNotification, true);
  assert.match(focusIntent?.detail || '', /14:45/);
});

test('v2.0.0: verifyOrionIntentCoverage flags missing focus & hydration sub-intents when LLM only outputs delete', () => {
  const prompt =
    'Pode excluir minhas rotinas atrasadas, por favor. Quero focar no GitHub às 14:45 com notificação e coloca lembretes de hidratação pra hoje.';
  const subIntents = decomposeOrionSubIntents(prompt, '2026-12-07');

  const partialCoverage = verifyOrionIntentCoverage({
    intents: subIntents,
    operacoesApp: [{ tipo: 'excluir_missoes', ids: ['overdue-1', 'overdue-2'] }],
    hasOverdueMissionsInState: true,
  });

  assert.ok(partialCoverage.missing.length >= 2);
  assert.ok(partialCoverage.missing.some((m) => m.kind === 'create_focus_mission_with_notification'));
  assert.ok(partialCoverage.missing.some((m) => m.kind === 'create_hydration_reminders'));

  const fullCoverage = verifyOrionIntentCoverage({
    intents: subIntents,
    operacoesApp: [
      { tipo: 'excluir_missoes', ids: ['overdue-1'] },
      {
        tipo: 'adicionar_missoes',
        missoes: [
          {
            titulo: 'Focar no GitHub',
            horario: '14:45',
            notificationEnabled: true,
          },
          {
            titulo: 'Hidratação (Manhã)',
            horario: '10:30',
            notificationEnabled: true,
          },
        ],
      },
    ],
    hasOverdueMissionsInState: true,
  });

  assert.equal(fullCoverage.missing.length, 0);
  assert.equal(fullCoverage.covered.length, subIntents.length);
});

test('v2.0.0: resolveAppOperationsWithFallback resolves overdue delete + GitHub focus 14:45 (50m + notification) + conflict-free hydration in one pass', () => {
  const state = createSeedState();
  state.missions = [
    {
      id: 'overdue-1',
      title: 'Revisão atrasada',
      attributeId: state.attributes[0].id,
      date: '2026-12-05',
      time: '09:00',
      durationMin: 40,
      difficulty: 'M',
      xp: 45,
      coins: 25,
      priority: false,
      completed: false,
    },
    {
      id: 'overdue-2',
      title: 'Estudo atrasado',
      attributeId: state.attributes[0].id,
      date: '2026-12-06',
      time: '11:00',
      durationMin: 45,
      difficulty: 'M',
      xp: 45,
      coins: 25,
      priority: false,
      completed: false,
    },
  ];
  state.orionMemories = [
    {
      id: 'mem-1',
      content: 'Prefere blocos de foco de 50 minutos',
      category: 'preferencia',
      source: 'usuario',
      createdAt: '2026-12-01T10:00:00Z',
      updatedAt: '2026-12-01T10:00:00Z',
    },
  ];

  const prompt =
    'Pode excluir minhas rotinas atrasadas, por favor. Quero focar no GitHub às 14:45 com notificação e coloca lembretes de hidratação pra hoje.';
  // Simulate partial LLM output that ONLY returned delete (the exact pre-v2.0.0 bug)
  const ops = resolveAppOperationsWithFallback(
    [{ tipo: 'excluir_missoes', ids: ['overdue-1', 'overdue-2'], motivo: 'Limpar atrasadas' }],
    prompt,
    '',
    state,
    '2026-12-07',
  );

  const deleteOp = ops.find((op) => op.tipo === 'excluir_missoes');
  const addOp = ops.find((op) => op.tipo === 'adicionar_missoes');
  assert.ok(deleteOp && deleteOp.tipo === 'excluir_missoes');
  assert.deepEqual(deleteOp.ids, ['overdue-1', 'overdue-2']);
  assert.ok(addOp && addOp.tipo === 'adicionar_missoes');

  const addedMissions = addOp.missoes || [];
  const githubMission = addedMissions.find((m) => /github/i.test(m.titulo));
  assert.ok(githubMission, 'must synthesize GitHub focus mission');
  assert.equal(githubMission.horario, '14:45');
  assert.equal(githubMission.data, '2026-12-07');
  assert.equal(githubMission.duracaoMin, 50);
  assert.equal(githubMission.notificationEnabled, true);
  assert.equal(githubMission.notificationSymbol, '✦');

  const hydrationMissions = addedMissions.filter((m) => /hidrat/i.test(m.titulo));
  assert.ok(hydrationMissions.length >= 2, 'must synthesize multiple hydration reminders');
  assert.ok(
    hydrationMissions.every((h) => h.notificationEnabled === true && h.horario !== '14:45'),
    'hydration reminders must have notifications enabled and avoid colliding with 14:45 focus block',
  );
});

test('v2.0.0: enforceOrionResponseTruthContract catches partial hallucination when ledger only has delete but prose claims creation', () => {
  const reply = enforceOrionResponseTruthContract({
    rawResponseText:
      'Pronto! Excluí suas rotinas atrasadas e já criei o bloco de foco no GitHub às 14:45 e os lembretes de hidratação.',
    appliedActions: [],
    queuedModals: [{ kind: 'app' }],
    hasConnectCard: false,
    ledgerOperations: [{ tipo: 'excluir_missoes', ids: ['overdue-1', 'overdue-2'] }],
  });

  assert.match(reply, /Preparei apenas as ações validadas no App META/i);
  assert.match(reply, /remover 2 itens/i);
  assert.doesNotMatch(reply, /já criei o bloco de foco/i);
});

test('v2.1.0: Tavily + Exa search cascade runs in parallel, caches 15 min, and falls back cleanly on failure/timeout', async () => {
  clearOrionWebSearchCache();
  const prevTavily = process.env.TAVILY_INTEGRATION_API_KEY;
  const prevExa = process.env.EXA_API_KEY;
  const prevFetch = globalThis.fetch;

  process.env.TAVILY_INTEGRATION_API_KEY = 'tvly-test-key';
  process.env.EXA_API_KEY = 'exa-test-key';

  let tavilyCalls = 0;
  let exaCalls = 0;

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('api.tavily.com/search')) {
      tavilyCalls += 1;
      return new Response(
        JSON.stringify({
          results: [
            {
              title: 'Edge Agentic Architecture Pattern',
              url: 'https://example.dev/tavily-agentic',
              content: 'Parallel tool execution and ledger verification.',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('api.exa.ai/search')) {
      exaCalls += 1;
      return new Response(
        JSON.stringify({
          results: [
            {
              title: 'Exa Neural Systems Paper',
              url: 'https://example.dev/exa-neural',
              highlights: ['Hybrid semantic retrieval with low-latency caching.'],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  try {
    const first = await runFreeWebSearchWithStatus('arquitetura agêntica 2026', 5, 2500);
    assert.equal(tavilyCalls, 1);
    assert.equal(exaCalls, 1);
    assert.equal(first.externalAvailable, true);
    assert.ok(first.results.some((r) => r.url === 'https://example.dev/tavily-agentic'));
    assert.ok(first.results.some((r) => r.url === 'https://example.dev/exa-neural'));

    // Second call hits 15-min cache with zero extra network calls
    const second = await runFreeWebSearchWithStatus('arquitetura agêntica 2026', 5, 2500);
    assert.equal(tavilyCalls, 1);
    assert.equal(exaCalls, 1);
    assert.equal(second.results.length, first.results.length);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevTavily === undefined) delete process.env.TAVILY_INTEGRATION_API_KEY;
    else process.env.TAVILY_INTEGRATION_API_KEY = prevTavily;
    if (prevExa === undefined) delete process.env.EXA_API_KEY;
    else process.env.EXA_API_KEY = prevExa;
    clearOrionWebSearchCache();
  }
});

test('v2.1.0: GitHub portfolio connector triggers on portfolio prompts and caches repo summaries', async () => {
  clearGitHubPortfolioCache();
  assert.equal(shouldFetchGitHubPortfolioContext('Quais projetos posso subir no meu GitHub?'), true);
  assert.equal(shouldFetchGitHubPortfolioContext('Exclui minha missão de hoje'), false);

  const prevFetch = globalThis.fetch;
  let ghCalls = 0;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('api.github.com/users/Guuh-dev/repos')) {
      ghCalls += 1;
      return new Response(
        JSON.stringify([
          {
            name: 'MetaFocoAppPessoal',
            language: 'TypeScript',
            description: 'Routine & RPG assistant with Orion Core v3',
            updated_at: '2026-12-07T20:00:00Z',
            html_url: 'https://github.com/Guuh-dev/MetaFocoAppPessoal',
            fork: false,
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('[]', { status: 404 });
  }) as typeof fetch;

  try {
    const repos1 = await fetchGitHubPortfolioSummary({ username: 'Guuh-dev' });
    assert.equal(ghCalls, 1);
    assert.equal(repos1.length, 1);
    assert.equal(repos1[0].name, 'MetaFocoAppPessoal');
    assert.equal(repos1[0].language, 'TypeScript');

    const repos2 = await fetchGitHubPortfolioSummary({ username: 'Guuh-dev' });
    assert.equal(ghCalls, 1);
    assert.equal(repos2.length, 1);
  } finally {
    globalThis.fetch = prevFetch;
    clearGitHubPortfolioCache();
  }
});

test('v2.1.0: 2-tier model router defaults thinking route to gemini-4-hydrogen with fast fallback', () => {
  assert.equal(
    selectOrionModelRoute({ userText: 'Exclua as missões de hoje' }),
    'fast',
  );
  assert.equal(
    selectOrionModelRoute({ userText: 'Me sugere 2 ideias de projetos avançados pro meu GitHub', hasGitHubContext: true }),
    'thinking',
  );
  assert.equal(
    selectOrionModelRoute({ userText: 'Vou dormir umas 02:00, organiza meu tempo', hasTimeWindow: true }),
    'thinking',
  );

  const thinkingChain = resolveOrionModelCandidates('thinking');
  assert.equal(thinkingChain[0].model, 'gemini-4-hydrogen');
  assert.equal(thinkingChain[1].model, 'gemini-3.6-flash');
  assert.equal(thinkingChain[2].model, 'gemini-3.5-flash');
  assert.equal(thinkingChain[3].model, 'gemini-3.8-flash');
  assert.equal(thinkingChain[4].model, 'gemini-3.5-flash-lite');

  const fastChain = resolveOrionModelCandidates('fast');
  assert.equal(fastChain[0].model, 'gemini-3.6-flash');
  assert.equal(fastChain[0].thinkingLevel, 'MINIMAL');
  assert.equal(fastChain[1].model, 'gemini-3.5-flash');
  assert.equal(fastChain[1].thinkingLevel, 'LOW');

  // Dynamic validation against real available /v1beta/models skips unavailable models
  const validatedThinking = resolveOrionModelCandidates(
    'thinking',
    new Set(['gemini-3.5-flash', 'gemini-3.5-flash-lite']),
  );
  assert.equal(validatedThinking[0].model, 'gemini-3.5-flash');
  assert.equal(validatedThinking[1].model, 'gemini-3.5-flash-lite');
});

test('v2.1.0: 3-layer memory classifies semantic, episodic, and procedural layers with backward compatibility', () => {
  assert.equal(
    classifyMemoryLayer('Antigravity é um ambiente de desenvolvimento web com agentes, não biblioteca Python', 'estudo'),
    'semantic',
  );
  assert.equal(
    classifyMemoryLayer('Lançou o META v2.0.0 no GitHub Releases recentemente', 'objetivo'),
    'episodic',
  );
  assert.equal(
    classifyMemoryLayer('Sempre preencher toda a janela de horário em blocos 50/10 min', 'preferencia'),
    'procedural',
  );

  // Legacy memory without layer field formats cleanly into structured sections
  const formatted = formatMemoriesByLayer([
    { content: 'Stack principal: TypeScript, React 19, Capacitor', category: 'estudo' },
    { content: 'Lançou o META v2.0.0 esta semana', category: 'objetivo' },
    { content: 'Proibido sugerir ideias de iniciante', category: 'restricao' },
  ]);
  assert.match(formatted, /SEMÂNTICA/);
  assert.match(formatted, /EPISÓDICA/);
  assert.match(formatted, /PROCEDURAL/);

  const merged = mergeUniqueMemories([], [
    { content: 'Prefere blocos de 50 minutos', category: 'preferencia' },
  ]);
  assert.equal(merged.added[0].layer, 'procedural');
});

test('v2.1.0: enforceOrionResponseTruthContract seals phantom card claims and past-tense applied-in-META lies', () => {
  const reply = enforceOrionResponseTruthContract({
    rawResponseText:
      '1. **Bloco 1 (22:40–23:30):** Arquitetura do conector.\n2. **Bloco 2 (23:40–00:30):** Testes e deploy.\n\nPreparei as missões com os alertas visuais no app. Confira os detalhes no cartão abaixo!',
    appliedActions: [],
    queuedModals: [],
    hasConnectCard: false,
    intent: 'ADVISORY_SUGGESTION',
  });

  assert.match(reply, /Bloco 1 \(22:40–23:30\)/);
  assert.doesNotMatch(reply, /cartão abaixo|card abaixo|alertas visuais/i);
  assert.match(reply, /Quer que eu adicione esse plano como missões na sua grade\?/i);

  const pastTenseLie = enforceOrionResponseTruthContract({
    rawResponseText:
      'Já organizei sua madrugada inteira no app META.\n\n### Grade da Madrugada (Aplicada no META)\n- 23:10–00:00: Foco 1',
    appliedActions: [],
    queuedModals: [],
    hasConnectCard: false,
    intent: 'ADVISORY_SUGGESTION',
  });
  assert.doesNotMatch(pastTenseLie, /já organizei sua madrugada inteira no app META/i);
  assert.doesNotMatch(pastTenseLie, /\(Aplicada no META\)/i);
  assert.match(pastTenseLie, /\(Proposta para o META\)/);
});

test('v2.1.0: surgical Tavily query strips sleep/skincare noise and filters Climatempo/Homeopatia/dental junk', async () => {
  const prompt =
    'Hoje vou dormir 02:00 quero agir bastante GitHub. Pesquisa me sugestoes reais pro meu perfil com Antigravity e já organiza hidratação e cuidado pra pele e espinhas';
  const queries = buildOrionSearchQueries(prompt);
  assert.ok(queries.length >= 1 && queries.length <= 2);
  for (const q of queries) {
    assert.doesNotMatch(q, /dormir|02:00|pele|espinha|hidrat|madrugada/i);
  }
  // Simple edit command must NOT trigger web search or GitHub API
  assert.equal(shouldTriggerOrionWebSearch('Muda o horário do último lembrete de hidratação pra 01:30'), false);
  assert.equal(shouldFetchGitHubPortfolioContext('Muda o horário do último lembrete de hidratação pra 01:30'), false);

  clearOrionWebSearchCache();
  const prevTavily = process.env.TAVILY_INTEGRATION_API_KEY;
  const prevExa = process.env.EXA_API_KEY;
  const prevFetch = globalThis.fetch;
  process.env.TAVILY_INTEGRATION_API_KEY = 'tvly-test-key';
  delete process.env.EXA_API_KEY;

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('api.tavily.com/search')) {
      return new Response(
        JSON.stringify({
          results: [
            {
              title: 'Climatempo: Previsão do tempo para madrugada',
              url: 'https://www.climatempo.com.br/previsao',
              content: 'Tempo nublado de madrugada.',
              score: 0.72,
            },
            {
              title: 'Homeopatia CRF/SE — Conselho Regional de Farmácia',
              url: 'https://crfse.org.br/homeopatia',
              content: 'Cuidados farmacêuticos e homeopatia.',
              score: 0.65,
            },
            {
              title: 'Clínica ImplaOrto — Dra. Nádia Odontologia',
              url: 'https://implaorto.com.br/video',
              content: 'Tratamento odontológico.',
              score: 0.31,
            },
            {
              title: 'Google Antigravity Agentic Coding Workflow on GitHub',
              url: 'https://github.com/topics/agentic-coding',
              content: 'Open source AI agent projects and MCP workflows for TypeScript developers.',
              score: 0.89,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  try {
    const status = await runFreeWebSearchWithStatus(prompt, 5, 2500);
    assert.equal(status.externalAvailable, true);
    assert.equal(status.provider, 'tavily');
    assert.equal(status.results.length, 1);
    assert.match(status.results[0].title, /Antigravity/i);
    assert.ok(status.results.every((r) => !/climatempo|homeopatia|implaorto/i.test(`${r.title} ${r.url}`)));
  } finally {
    globalThis.fetch = prevFetch;
    if (prevTavily === undefined) delete process.env.TAVILY_INTEGRATION_API_KEY;
    else process.env.TAVILY_INTEGRATION_API_KEY = prevTavily;
    if (prevExa === undefined) delete process.env.EXA_API_KEY;
    else process.env.EXA_API_KEY = prevExa;
    clearOrionWebSearchCache();
  }
});

test('v2.1.0: structured proposedBlocks anaphora preserves overnight dates, rejects prose headings, and mirrors ONLY focus blocks to Calendar', () => {
  const state = createSeedState(new Date('2026-12-07T12:00:00Z'));

  // Prose extractor must reject analysis/section headings
  const scraped = extractSuggestedMissionsFromReply(
    [
      '### Sugestões reais para seu GitHub com Antigravity',
      '- **Impacto x Esforço:** Alto impacto, esforço médio',
      '### Grade da Madrugada (Proposta para o META)',
      '- **Próximos passos:** Escolher a opção 1',
    ].join('\n'),
    state.attributes,
    '2026-12-07',
  );
  assert.equal(scraped.length, 0);

  const priorAssistantMsg: ChatMessage = {
    id: 'a-1',
    role: 'assistant',
    content: '### Sugestões reais para seu GitHub\n- **Impacto x Esforço:** Alto impacto\nQuer que eu crie esses blocos?',
    createdAt: '2026-12-07T23:02:00Z',
    proposedBlocks: [
      {
        title: 'MCP Server para Automação de PRs',
        date: '2026-12-07',
        startTime: '23:10',
        durationMinutes: 50,
        category: 'Estudos',
        isFocus: true,
        notificationMinutes: 10,
      },
      {
        title: 'Pausa: hidratação + cuidado com a pele',
        date: '2026-12-08',
        startTime: '00:00',
        durationMinutes: 10,
        category: 'Saúde',
        isFocus: false,
        notificationMinutes: 5,
      },
      {
        title: 'Implementar testes e README do MCP Server',
        date: '2026-12-08',
        startTime: '00:10',
        durationMinutes: 50,
        category: 'Estudos',
        isFocus: true,
        notificationMinutes: 10,
      },
    ],
  };

  const confirmPrompt = 'Curti a opção 1. Cria esses blocos da madrugada pra mim e joga os de foco pro Google Calendar';
  const appOps = resolveAppOperationsWithFallback(
    undefined,
    confirmPrompt,
    '',
    state,
    '2026-12-07',
    { conversationHistory: [priorAssistantMsg], currentTime: '23:03' },
  );
  assert.equal(appOps.length, 1);
  assert.equal(appOps[0].tipo, 'adicionar_missoes');
  assert.equal(appOps[0].missoes?.length, 3);
  assert.equal(appOps[0].missoes?.[0].data, '2026-12-07');
  assert.equal(appOps[0].missoes?.[0].horario, '23:10');
  assert.equal(appOps[0].missoes?.[1].data, '2026-12-08');
  assert.equal(appOps[0].missoes?.[2].data, '2026-12-08');

  // Focus-only Calendar mirroring must include ONLY the 2 focus blocks and exclude the hydration break
  const calAction = resolveCalendarActionWithFallback({
    rawAction: undefined,
    userPrompt: confirmPrompt,
    aiResponseText: '',
    googleConnected: true,
    todayStr: '2026-12-07',
    currentAppOps: appOps,
    conversationHistory: [priorAssistantMsg],
    calendarEvents: [],
    stateMissions: state.missions,
    attributes: state.attributes,
  });
  assert.ok(calAction);
  assert.equal(calAction?.tipo, 'gerenciar_google_calendar');
  assert.equal(calAction?.eventosGoogleParaCriar?.length, 2);
  assert.ok(calAction?.eventosGoogleParaCriar?.every((e) => !/pausa|hidrat/i.test(e.titulo)));
});

test('v2.1.0: late-night single-target hydration edit resolves 01:30 to tomorrowIso without duplicate mission or spurious Calendar create', () => {
  const state = createSeedState(new Date('2026-12-07T12:00:00Z'));
  const healthAttrId = state.attributes[0].id;
  state.missions = [
    {
      id: 'm-hyd-1',
      title: 'Pausa: hidratação rápida',
      attributeId: healthAttrId,
      date: '2026-12-07',
      time: '23:30',
      durationMin: 10,
      difficulty: 'P',
      xp: 15,
      coins: 5,
      completed: false,
    },
    {
      id: 'm-hyd-2',
      title: 'Pausa: hidratação + cuidado com a pele',
      attributeId: healthAttrId,
      date: '2026-12-08',
      time: '01:00',
      durationMin: 10,
      difficulty: 'P',
      xp: 15,
      coins: 5,
      completed: false,
    },
  ];

  const editPrompt = 'Muda o horário do último lembrete de hidratação pra 01:30';
  // Simulate LLM mistakenly returning both a stale-date edit (2026-12-07) AND a spurious duplicate create
  const rawOps: AppMutationOperation[] = [
    {
      tipo: 'editar_missoes',
      edicoesMissoes: [
        {
          missionId: 'm-hyd-1',
          tituloAtual: 'Pausa: hidratação rápida',
          novoHorario: '01:30',
          novaData: '2026-12-07',
        },
        {
          missionId: 'm-hyd-2',
          tituloAtual: 'Pausa: hidratação + cuidado com a pele',
          novoHorario: '01:30',
          novaData: '2026-12-07',
        },
      ],
    },
    {
      tipo: 'adicionar_missoes',
      missoes: [
        {
          titulo: 'Lembrete de hidratação',
          atributo: 'Saúde',
          data: '2026-12-07',
          horario: '01:30',
          duracaoMin: 10,
          xp: 15,
          moedas: 5,
        },
      ],
    },
  ];

  const resolvedOps = resolveAppOperationsWithFallback(
    rawOps,
    editPrompt,
    '',
    state,
    '2026-12-07',
    { currentTime: '23:04' },
  );
  assert.equal(resolvedOps.length, 1);
  assert.equal(resolvedOps[0].tipo, 'editar_missoes');
  assert.equal(resolvedOps[0].edicoesMissoes?.length, 1);
  assert.equal(resolvedOps[0].edicoesMissoes?.[0].missionId, 'm-hyd-2');
  assert.equal(resolvedOps[0].edicoesMissoes?.[0].novoHorario, '01:30');
  assert.equal(resolvedOps[0].edicoesMissoes?.[0].novaData, '2026-12-08');

  // Calendar fallback must NEVER emit a spurious Criar when the user only edited an existing reminder
  const calAction = resolveCalendarActionWithFallback({
    rawAction: {
      tipo: 'gerenciar_google_calendar',
      tituloCard: 'Criar lembrete',
      adicionarAoCalendario: true,
      eventosGoogleParaCriar: [
        {
          titulo: 'Lembrete de hidratação',
          data: '2026-12-07',
          horario: '01:30',
          duracaoMin: 10,
        },
      ],
    },
    userPrompt: editPrompt,
    aiResponseText: '',
    googleConnected: true,
    todayStr: '2026-12-07',
    currentAppOps: resolvedOps,
    conversationHistory: [],
    calendarEvents: [],
    stateMissions: state.missions,
    attributes: state.attributes,
  });
  assert.equal(calAction, undefined);
});

test('v2.1.0: tool-vs-topic separation turns "sugestões reais pro meu perfil usando o Antigravity" into product discovery queries (not IDE tutorial)', () => {
  const prompt =
    'Hoje vou dormir umas 02:30 e quero agir bastante no GitHub. Pesquisa e me dá sugestões reais pro meu perfil usando o Antigravity, e já organiza minha madrugada com hidratação e cuidado pra pele.';
  const queries = buildOrionSearchQueries(prompt);
  assert.ok(queries.length >= 1 && queries.length <= 2);
  assert.match(queries[0], /high impact|micro-SaaS|developer tools|open source/i);
  for (const q of queries) {
    assert.doesNotMatch(q, /antigravity\s+agentic\s+coding\s+workflow|tutorial|dormir|02:30|pele|hidrat/i);
  }
});

test('v2.1.0: confirmation extracts ALL concrete schedule blocks with Projetos/Saúde categories and never leaks "Bloco de foco 1" placeholders', () => {
  const state = createSeedState(new Date('2026-12-07T12:00:00Z'));
  const priorReply = [
    '### Sugestões reais de produtos para seu GitHub',
    '1. **TracePulse** — Observability lightweight para agentes LLM em TypeScript + SQLite',
    '',
    '### Sua Grade da Madrugada (Proposta para o META)',
    '- 23:50 - 00:40 (50 min): Foco GitHub — Arquitetura e Core do TracePulse',
    '- 00:40 - 00:50 (10 min): Pausa: Beber água + lavar o rosto / skincare leve',
    '- 00:50 - 01:40 (50 min): Foco GitHub — Dashboard em tempo real + testes do TracePulse',
    '- 01:40 - 01:50 (10 min): Pausa: Hidratação + alongamento rápido',
    '- 01:50 - 02:30 (40 min): Encerramento, hidratação final, skincare noturno e preparo para dormir às 02:30',
  ].join('\n');

  const extracted = extractProposedBlocksFromScheduleProse({
    replyText: priorReply,
    todayDate: '2026-12-07',
    currentTime: '23:44',
    userPrompt: 'Quero agir bastante no GitHub',
  });
  assert.equal(extracted.length, 5);
  assert.equal(extracted[0].date, '2026-12-07');
  assert.equal(extracted[0].category, 'Projetos');
  assert.equal(extracted[1].date, '2026-12-08');
  assert.equal(extracted[1].startTime, '00:40');
  assert.equal(extracted[1].category, 'Saúde');
  assert.equal(extracted[2].date, '2026-12-08');
  assert.equal(extracted[2].startTime, '00:50');
  assert.equal(extracted[2].category, 'Projetos');

  // Even if stored proposedBlocks had generic placeholders, anaphora must upgrade to all 5 concrete blocks
  const priorAssistantMsg: ChatMessage = {
    id: 'a-concrete',
    role: 'assistant',
    content: priorReply,
    createdAt: '2026-12-07T23:45:00Z',
    proposedBlocks: [
      {
        title: 'Bloco de foco 1',
        date: '2026-12-07',
        startTime: '23:50',
        durationMinutes: 50,
        category: 'Estudo',
        isFocus: true,
      },
      {
        title: 'Bloco de foco 2',
        date: '2026-12-08',
        startTime: '00:50',
        durationMinutes: 50,
        category: 'Estudo',
        isFocus: true,
      },
    ],
  };

  const confirmPrompt =
    'Curti a opção 1. Cria esses blocos da madrugada pra mim e joga só os de foco pro Google Calendar';
  const appOps = resolveAppOperationsWithFallback(
    undefined,
    confirmPrompt,
    '',
    state,
    '2026-12-07',
    { conversationHistory: [priorAssistantMsg], currentTime: '23:46' },
  );
  assert.equal(appOps.length, 1);
  assert.equal(appOps[0].tipo, 'adicionar_missoes');
  assert.equal(appOps[0].missoes?.length, 5);
  assert.ok(appOps[0].missoes?.every((m) => !/^bloco de foco \d+$/i.test(m.titulo)));
  assert.match(appOps[0].missoes?.[0].titulo || '', /TracePulse/i);
  assert.equal(appOps[0].missoes?.[0].atributo, 'Projetos');
  assert.equal(appOps[0].missoes?.[1].data, '2026-12-08');
  assert.equal(appOps[0].missoes?.[1].horario, '00:40');
  assert.equal(appOps[0].missoes?.[2].data, '2026-12-08');
  assert.equal(appOps[0].missoes?.[2].horario, '00:50');

  // Google Calendar mirroring must preserve 2026-12-08 for the 00:50 focus block (NEVER regress to 2026-12-07)
  const calAction = resolveCalendarActionWithFallback({
    rawAction: {
      tipo: 'gerenciar_google_calendar',
      tituloCard: 'Espelhar foco',
      adicionarAoCalendario: true,
      eventosGoogleParaCriar: [
        {
          titulo: 'Foco GitHub — Arquitetura e Core do TracePulse',
          data: '2026-12-07',
          horario: '23:50',
          duracaoMin: 50,
        },
        {
          titulo: 'Foco GitHub — Dashboard em tempo real + testes do TracePulse',
          data: '2026-12-07', // Simulated stale LLM date
          horario: '00:50',
          duracaoMin: 50,
        },
      ],
    },
    userPrompt: confirmPrompt,
    aiResponseText: '',
    googleConnected: true,
    todayStr: '2026-12-07',
    currentAppOps: appOps,
    conversationHistory: [priorAssistantMsg],
    calendarEvents: [],
    stateMissions: state.missions,
    attributes: state.attributes,
  });
  assert.ok(calAction);
  assert.equal(calAction?.eventosGoogleParaCriar?.length, 2);
  assert.equal(calAction?.eventosGoogleParaCriar?.[0].data, '2026-12-07');
  assert.equal(calAction?.eventosGoogleParaCriar?.[1].data, '2026-12-08');
  assert.equal(calAction?.eventosGoogleParaCriar?.[1].horario, '00:50');
});

test('v2.1.0: Truth Contract strips passive-voice "Todas as missões já foram adicionadas..." and balances broken Markdown bold', () => {
  const reply = enforceOrionResponseTruthContract({
    rawResponseText: [
      'Boa noite, Gustavo! Pesquisei as novidades do **Google Antigravity 2.',
      '',
      '### Sua Grade da Madrugada (Proposta para o META)',
      '- 23:50 - 00:40 (50 min): Foco GitHub — Arquitetura',
      '',
      'Todas as missões já foram adicionadas ao seu app META com lembretes e símbolos ativados.',
    ].join('\n'),
    appliedActions: [],
    queuedModals: [],
    hasConnectCard: false,
    intent: 'ADVISORY_SUGGESTION',
  });

  assert.doesNotMatch(reply, /todas as missões já foram adicionadas/i);
  assert.doesNotMatch(reply, /lembretes e símbolos ativados/i);
  assert.match(reply, /\*\*Google Antigravity 2\*\*\./);
  assert.match(reply, /Quer que eu adicione esse plano como missões na sua grade\?/i);

  assert.equal(
    sanitizeUnbalancedMarkdownBold('Pesquisei **Google Antigravity 2.'),
    'Pesquisei **Google Antigravity 2**.',
  );
  assert.equal(
    sanitizeUnbalancedMarkdownBold('Texto **normal** intacto.'),
    'Texto **normal** intacto.',
  );
});

test('v2.1.0 hotfix: generateStructuredJsonWithTelemetry recovers via relaxed JSON retry on schema/thinking rejection', async () => {
  let calls = 0;
  const seenConfigs: Array<Record<string, unknown>> = [];
  const fakeAi = {
    models: {
      generateContent: async (req: { model: string; config?: Record<string, unknown> }) => {
        calls += 1;
        seenConfigs.push({ ...(req.config || {}) });
        if (calls === 1) {
          throw new Error('400 INVALID_ARGUMENT: responseSchema nesting depth exceeded');
        }
        return {
          text: JSON.stringify({
            resposta: 'Blocos criados com sucesso.',
            modoAtual: 'geral',
          }),
        };
      },
    },
  } as unknown as Parameters<typeof generateStructuredJsonWithTelemetry>[0];

  const { data, telemetry } = await generateStructuredJsonWithTelemetry<{
    resposta: string;
    modoAtual: string;
  }>(
    fakeAi,
    {
      contents: 'Curti a opção 1. Cria esses blocos da madrugada pra mim',
      config: {
        responseMimeType: 'application/json',
        responseSchema: { type: 'OBJECT' } as unknown as never,
      },
    },
    { route: 'fast', apiKey: '' },
  );

  assert.equal(calls, 2);
  assert.equal(data.resposta, 'Blocos criados com sucesso.');
  assert.equal(telemetry.modelUsed, 'gemini-3.6-flash');
  assert.equal(telemetry.fallbackUsed, false);
  assert.match(telemetry.fallbackReason || '', /json relaxado/i);
  assert.equal('responseSchema' in seenConfigs[1], false);
  assert.equal('thinkingConfig' in seenConfigs[1], false);
});

test('v2.1.0 hotfix: 2-turn pipe-delimited LocalRAG-Mini proposal -> confirmation creates concrete missions and mirrors ONLY focus block to Calendar', () => {
  const state = createSeedState(new Date('2026-12-08T00:15:00Z'));
  const turn1Reply = [
    '⚡ Grade de Blocos da Madrugada (Proposta para o META)',
    '- 01:45 – 02:35 | 🎯 Foco GitHub: Arquitetura e Core de `LocalRAG-Mini` (Categoria: Projetos)',
    '- 02:35 – 02:45 | 💧 Pausa: Hidratação & Cuidados Pessoais (Categoria: Saúde)',
    '- 02:45 – 03:00 | 🌙 Fechamento, Hidratação e Preparo para Dormir (Categoria: Saúde)',
    '',
    'Quer que eu adicione esse plano como missões na sua grade?',
  ].join('\n');

  const extracted = extractProposedBlocksFromScheduleProse({
    replyText: turn1Reply,
    todayDate: '2026-12-08',
    currentTime: '00:15',
    userPrompt: 'Quero agir bastante no GitHub',
  });
  assert.equal(extracted.length, 3);
  assert.equal(extracted[0].title, 'Foco GitHub: Arquitetura e Core de LocalRAG-Mini');
  assert.equal(extracted[0].category, 'Projetos');
  assert.equal(extracted[0].isFocus, true);
  assert.equal(extracted[0].date, '2026-12-08');
  assert.equal(extracted[1].category, 'Saúde');
  assert.equal(extracted[1].isFocus, false);
  assert.equal(extracted[2].category, 'Saúde');
  assert.equal(extracted[2].isFocus, false);

  const priorAssistantMsg: ChatMessage = {
    id: 'a-localrag',
    role: 'assistant',
    content: turn1Reply,
    createdAt: '2026-12-08T00:15:00Z',
    proposedBlocks: extracted,
  };
  const confirmPrompt =
    'Curti a opção 1. Cria esses blocos da madrugada pra mim e joga só os de foco pro Google Calendar';
  const appOps = resolveAppOperationsWithFallback(
    undefined,
    confirmPrompt,
    '',
    state,
    '2026-12-08',
    { conversationHistory: [priorAssistantMsg], currentTime: '00:16' },
  );
  assert.equal(appOps.length, 1);
  assert.equal(appOps[0].tipo, 'adicionar_missoes');
  assert.equal(appOps[0].missoes?.length, 3);
  assert.equal(appOps[0].missoes?.[0].titulo, 'Foco GitHub: Arquitetura e Core de LocalRAG-Mini');
  assert.equal(appOps[0].missoes?.[0].atributo, 'Projetos');

  const calAction = resolveCalendarActionWithFallback({
    rawAction: undefined,
    userPrompt: confirmPrompt,
    aiResponseText: '',
    googleConnected: true,
    todayStr: '2026-12-08',
    currentAppOps: appOps,
    conversationHistory: [priorAssistantMsg],
    calendarEvents: [],
    stateMissions: state.missions,
    attributes: state.attributes,
  });
  assert.ok(calAction);
  assert.equal(calAction?.eventosGoogleParaCriar?.length, 1);
  assert.equal(
    calAction?.eventosGoogleParaCriar?.[0].titulo,
    'Foco GitHub: Arquitetura e Core de LocalRAG-Mini',
  );
  assert.equal(calAction?.eventosGoogleParaCriar?.[0].data, '2026-12-08');
  assert.equal(calAction?.eventosGoogleParaCriar?.[0].horario, '01:45');
});

test('v2.1.0 hotfix: Truth Contract seals parenthetical "(Aplicada no META e sincronizada com o Google Calendar)"', () => {
  const reply = enforceOrionResponseTruthContract({
    rawResponseText:
      '### Grade da Madrugada (Aplicada no META e sincronizada com o Google Calendar)\n- 01:45 – 02:35 | Foco GitHub: LocalRAG-Mini',
    appliedActions: [],
    queuedModals: [],
    hasConnectCard: false,
    intent: 'ADVISORY_SUGGESTION',
  });
  assert.doesNotMatch(reply, /aplicada no meta/i);
  assert.doesNotMatch(reply, /sincronizada com o google calendar/i);
  assert.match(reply, /\(Proposta para o META\)/);
});

test('v2.1.0 hotfix: POST /api/ai/chat Turn 2 with proposedBlocks in history returns HTTP 200 and clean telemetry', async () => {
  const { createServer } = await import('node:http');
  const { createMetaApp } = await import('../../server');
  const prevFetch = globalThis.fetch;
  const realFetch = prevFetch;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    if (url.includes('generativelanguage.googleapis.com/v1beta/models?')) {
      return new Response(
        JSON.stringify({
          models: [
            { name: 'models/gemini-3.6-flash', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-3.5-flash', supportedGenerationMethods: ['generateContent'] },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('generativelanguage.googleapis.com') && url.includes(':generateContent')) {
      // Simulate primary 503 high demand -> immediate failover to gemini-3.5-flash
      if (url.includes('gemini-3.6-flash')) {
        return new Response(
          JSON.stringify({
            error: { code: 503, message: 'This model is currently experiencing high demand.', status: 'UNAVAILABLE' },
          }),
          { status: 503, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [
                  {
                    text: JSON.stringify({
                      pensamentoCurto: 'Criei os 3 blocos propostos da madrugada e preparei o bloco de foco no Google Calendar.',
                      resposta: 'Pronto! Criei os blocos da madrugada no META e preparei o foco no Google Calendar.',
                      modoAtual: 'geral',
                      operacoesApp: [
                        {
                          tipo: 'adicionar_missoes',
                          motivo: 'Criar blocos propostos da madrugada',
                          missoes: [
                            {
                              titulo: 'Foco GitHub: Arquitetura e Core de LocalRAG-Mini',
                              atributo: 'Projetos',
                              data: '2026-12-08',
                              horario: '01:45',
                              duracaoMin: 50,
                              xp: 70,
                              moedas: 40,
                              prioridade: true,
                            },
                          ],
                        },
                      ],
                      acao: {
                        tipo: 'gerenciar_google_calendar',
                        tituloCard: 'Espelhar foco no Google Calendar',
                        adicionarAoCalendario: true,
                        eventosGoogleParaCriar: [
                          {
                            titulo: 'Foco GitHub: Arquitetura e Core de LocalRAG-Mini',
                            data: '2026-12-08',
                            horario: '01:45',
                            duracaoMin: 50,
                          },
                        ],
                      },
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return realFetch(input, init);
  }) as typeof fetch;

  const app = await createMetaApp({
    env: { ...process.env, GEMINI_API_KEY: 'test-gemini-key-for-unit', META_API_KEY: 'orion-test-key', NODE_ENV: 'production' },
    enableViteDev: false,
  });
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(4398, '127.0.0.1', resolve));

  try {
    const res = await realFetch('http://127.0.0.1:4398/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer orion-test-key' },
      body: JSON.stringify({
        preferredMode: 'geral',
        userName: 'Gustavo',
        todayDate: '2026-12-08',
        currentTime: '00:16',
        googleConnected: true,
        gmailConnected: false,
        attributes: [
          { id: 'a1', name: 'Projetos' },
          { id: 'a2', name: 'Saúde' },
        ],
        missions: [],
        habits: [],
        calendarEvents: [],
        memories: [],
        messages: [
          {
            role: 'assistant',
            content: '⚡ Grade de Blocos da Madrugada (Proposta para o META)',
            context: {
              proposedBlocks: [
                {
                  title: 'Foco GitHub: Arquitetura e Core de LocalRAG-Mini',
                  date: '2026-12-08',
                  startTime: '01:45',
                  durationMinutes: 50,
                  category: 'Projetos',
                  isFocus: true,
                },
              ],
            },
          },
          {
            role: 'user',
            content: 'Curti a opção 1. Cria esses blocos da madrugada pra mim e joga só os de foco pro Google Calendar',
          },
        ],
      }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      orionTelemetry?: { modelUsed: string; fallbackUsed: boolean; fallbackReason?: string };
      operacoesApp?: unknown[];
      acao?: { tipo?: string };
    };
    assert.equal(body.orionTelemetry?.modelUsed, 'gemini-3.8-flash');
    assert.equal(body.orionTelemetry?.fallbackUsed, true);
    assert.match(body.orionTelemetry?.fallbackReason || '', /503 high demand/i);
    assert.equal(Array.isArray(body.operacoesApp) && body.operacoesApp.length, 1);
    assert.equal(body.acao?.tipo, 'gerenciar_google_calendar');
  } finally {
    globalThis.fetch = prevFetch;
    server.close();
  }
});

test('v2.1.0: past/overdue bulk deletes remove date < todayIso missions in META and queue editable past Calendar events', () => {
  const state = createSeedState(new Date('2026-12-08T12:00:00Z'));
  const todayIso = '2026-12-08';
  state.missions = [
    {
      id: 'm-past-1',
      title: 'Bloco atrasado 1',
      attributeId: state.attributes[0].id,
      date: '2026-12-07',
      time: '23:10',
      durationMin: 50,
      difficulty: 'G',
      xp: 30,
      coins: 15,
      completed: false,
      priority: true,
    },
    {
      id: 'm-past-2',
      title: 'Hidratação ontem (concluída)',
      attributeId: state.attributes[0].id,
      date: '2026-12-07',
      time: '22:00',
      durationMin: 15,
      difficulty: 'P',
      xp: 10,
      coins: 5,
      completed: true,
      priority: false,
    },
    {
      id: 'm-today-1',
      title: 'Missão de hoje',
      attributeId: state.attributes[0].id,
      date: todayIso,
      time: '14:00',
      durationMin: 50,
      difficulty: 'G',
      xp: 30,
      coins: 15,
      completed: false,
      priority: false,
    },
  ];

  const pastDaysOps = resolveAppOperationsWithFallback(
    [],
    'Pode excluir os dos dias passados também',
    '',
    state,
    todayIso,
  );
  assert.equal(pastDaysOps.length, 1);
  assert.equal(pastDaysOps[0].tipo, 'excluir_missoes');
  assert.deepEqual(pastDaysOps[0].ids, ['m-past-1', 'm-past-2']);

  const overdueOnlyOps = resolveAppOperationsWithFallback(
    [],
    'Limpa todas as missões atrasadas do app META',
    '',
    state,
    todayIso,
  );
  assert.equal(overdueOnlyOps.length, 1);
  assert.equal(overdueOnlyOps[0].tipo, 'excluir_missoes');
  assert.deepEqual(overdueOnlyOps[0].ids, ['m-past-1']);

  const calAction = resolveCalendarActionWithFallback({
    rawAction: undefined,
    userPrompt: 'Pode excluir os dos dias passados também',
    aiResponseText: '',
    googleConnected: true,
    todayStr: todayIso,
    currentAppOps: pastDaysOps,
    calendarEvents: [
      {
        id: 'cal-past-1',
        summary: 'Foco Ontem',
        date: '2026-12-07',
        startTime: '23:10',
        endTime: '00:00',
        calendarId: 'primary',
        canEdit: true,
      },
      {
        id: 'cal-today-1',
        summary: 'Foco Hoje',
        date: todayIso,
        startTime: '14:00',
        endTime: '14:50',
        calendarId: 'primary',
        canEdit: true,
      },
    ],
  });
  assert.ok(calAction, 'Expected Calendar delete confirmation action for past days');
  assert.equal(calAction.tipo, 'gerenciar_google_calendar');
  assert.deepEqual(
    (calAction.eventosGoogleParaExcluir || []).map((e) => e.googleEventId),
    ['cal-past-1'],
  );
});

test('v2.1.0: chosen option title replaces generic project placeholders in proposedBlocks for BOTH META and mirrored Calendar events', () => {
  const state = createSeedState(new Date('2026-12-08T00:50:00Z'));
  const todayIso = '2026-12-08';

  const priorReply = [
    '### Sugestões reais para seu portfólio GitHub',
    '1. **Local-First RAG & Search CLI**: Ferramenta CLI em TypeScript com índice vetorial local e zero nuvem.',
    '2. **Capacitor OTA Diff Inspector**: CLI de auditoria de bundles web.',
    '',
    '### ⚡ Grade de Blocos da Madrugada (Proposta para o META)',
    '- 00:55–01:45 — Foco: Arquitetura & Core do Novo Projeto',
    '- 01:45–01:55 — Pausa & Hidratação',
    '- 01:55–02:45 — Foco: Implementação MVP & Testes do Novo Projeto',
  ].join('\n');

  const userConfirm =
    'Curti a opção 1. Cria esses blocos da madrugada pra mim e joga só os de foco pro Google Calendar';

  assert.equal(
    extractChosenOptionTitleFromReply(priorReply, userConfirm),
    'Local-First RAG & Search CLI',
  );

  const blocks = [
    {
      title: 'Foco: Arquitetura & Core do Novo Projeto',
      date: todayIso,
      startTime: '00:55',
      durationMinutes: 50,
      category: 'Projetos',
      isFocus: true,
      notificationMinutes: 10,
    },
    {
      title: 'Pausa & Hidratação',
      date: todayIso,
      startTime: '01:45',
      durationMinutes: 10,
      category: 'Saúde',
      isFocus: false,
      notificationMinutes: 0,
    },
    {
      title: 'Foco: Implementação MVP & Testes do Novo Projeto',
      date: todayIso,
      startTime: '01:55',
      durationMinutes: 50,
      category: 'Projetos',
      isFocus: true,
      notificationMinutes: 10,
    },
  ];

  const injected = injectChosenOptionTitleIntoBlocks(blocks, 'Local-First RAG & Search CLI');
  assert.equal(injected[0].title, 'Foco: Arquitetura & Core — Local-First RAG & Search CLI');
  assert.equal(injected[1].title, 'Pausa & Hidratação');
  assert.equal(
    injected[2].title,
    'Foco: Implementação MVP & Testes — Local-First RAG & Search CLI',
  );

  const history: ChatMessage[] = [
    {
      id: 'a-opt-1',
      role: 'assistant',
      content: priorReply,
      createdAt: '2026-12-08T00:50:00Z',
      proposedBlocks: blocks,
    },
  ];

  const appOps = resolveAppOperationsWithFallback([], userConfirm, '', state, todayIso, {
    conversationHistory: history,
    currentTime: '00:51',
  });
  assert.equal(appOps.length, 1);
  assert.equal(appOps[0].tipo, 'adicionar_missoes');
  const createdTitles = (appOps[0].missoes || []).map((m) => m.titulo);
  assert.ok(createdTitles.includes('Foco: Arquitetura & Core — Local-First RAG & Search CLI'));
  assert.ok(createdTitles.includes('Pausa & Hidratação'));
  assert.ok(
    createdTitles.includes('Foco: Implementação MVP & Testes — Local-First RAG & Search CLI'),
  );
  assert.ok(createdTitles.every((t) => !/do Novo Projeto/i.test(t)));

  const calAction = resolveCalendarActionWithFallback({
    rawAction: undefined,
    userPrompt: userConfirm,
    aiResponseText: '',
    googleConnected: true,
    todayStr: todayIso,
    currentAppOps: appOps,
    conversationHistory: history,
  });
  assert.ok(calAction);
  assert.equal(calAction.tipo, 'gerenciar_google_calendar');
  const calTitles = (calAction.eventosGoogleParaCriar || []).map((e) => e.titulo);
  assert.deepEqual(calTitles, [
    'Foco: Arquitetura & Core — Local-First RAG & Search CLI',
    'Foco: Implementação MVP & Testes — Local-First RAG & Search CLI',
  ]);
});

test('v2.1.0: 5h window (15:50-21:00) caps proposedBlocks to 3 focus blocks without 10m break mission spam', () => {
  const rawElevenBlocks = [
    { title: 'Foco 1: Setup & Arquitetura', date: '2026-12-08', startTime: '15:50', durationMinutes: 50, category: 'Projetos', isFocus: true },
    { title: 'Hidratação & Cuidados Pessoais', date: '2026-12-08', startTime: '16:40', durationMinutes: 10, category: 'Saúde', isFocus: false },
    { title: 'Foco 2: Core Engine', date: '2026-12-08', startTime: '16:50', durationMinutes: 50, category: 'Projetos', isFocus: true },
    { title: 'Hidratação & Cuidados Pessoais', date: '2026-12-08', startTime: '17:40', durationMinutes: 10, category: 'Saúde', isFocus: false },
    { title: 'Foco 3: CLI & API', date: '2026-12-08', startTime: '17:50', durationMinutes: 50, category: 'Projetos', isFocus: true },
    { title: 'Hidratação & Cuidados Pessoais', date: '2026-12-08', startTime: '18:40', durationMinutes: 10, category: 'Saúde', isFocus: false },
    { title: 'Foco 4: Testes', date: '2026-12-08', startTime: '18:50', durationMinutes: 50, category: 'Projetos', isFocus: true },
    { title: 'Hidratação & Cuidados Pessoais', date: '2026-12-08', startTime: '19:40', durationMinutes: 10, category: 'Saúde', isFocus: false },
    { title: 'Foco 5: Deploy', date: '2026-12-08', startTime: '19:50', durationMinutes: 50, category: 'Projetos', isFocus: true },
    { title: 'Hidratação & Cuidados Pessoais', date: '2026-12-08', startTime: '20:40', durationMinutes: 10, category: 'Saúde', isFocus: false },
    { title: 'Fechamento do Dia', date: '2026-12-08', startTime: '20:50', durationMinutes: 10, category: 'Saúde', isFocus: false },
  ];

  // Without explicit hydration request: max 3 focus blocks, 0 break missions
  const cleanDefault = pruneProposedBlocksForCleanHome(
    rawElevenBlocks,
    'Quero codar das 15:50 até 21:00, me sugere projetos pro GitHub',
  );
  assert.equal(cleanDefault.length, 3);
  assert.ok(cleanDefault.every((b) => b.isFocus));

  // With explicit hydration request: max 3 focus blocks + at most 1 consolidated care reminder
  const cleanWithHydration = pruneProposedBlocksForCleanHome(
    rawElevenBlocks,
    'Quero codar das 15:50 até 21:00 e lembra de hidratação e skincare',
  );
  assert.equal(cleanWithHydration.filter((b) => b.isFocus).length, 3);
  assert.equal(cleanWithHydration.filter((b) => !b.isFocus).length, 1);

  // Explicit user request for 5 blocks honors the user's requested count
  const explicitFive = pruneProposedBlocksForCleanHome(
    rawElevenBlocks,
    'Monta 5 blocos de foco das 15:50 até 21:00',
  );
  assert.equal(explicitFive.filter((b) => b.isFocus).length, 5);
  assert.equal(explicitFive.filter((b) => !b.isFocus).length, 0);
});

test('v2.1.0: overdue bulk delete at 15:49 removes both previous-day and expired same-day (00:50-02:50) pending missions', () => {
  const state = createSeedState(new Date('2026-12-08T15:49:00Z'));
  const todayIso = '2026-12-08';
  state.missions = [
    {
      id: 'm-yesterday',
      title: 'Missão de ontem',
      attributeId: state.attributes[0].id,
      date: '2026-12-07',
      time: '20:00',
      durationMin: 50,
      difficulty: 'G',
      xp: 30,
      coins: 15,
      completed: false,
      priority: false,
    },
    {
      id: 'm-today-dawn-1',
      title: 'Foco Madrugada 1',
      attributeId: state.attributes[0].id,
      date: todayIso,
      time: '00:50',
      durationMin: 50,
      difficulty: 'G',
      xp: 30,
      coins: 15,
      completed: false,
      priority: true,
    },
    {
      id: 'm-today-dawn-2',
      title: 'Foco Madrugada 2',
      attributeId: state.attributes[0].id,
      date: todayIso,
      time: '02:00',
      durationMin: 50,
      difficulty: 'G',
      xp: 30,
      coins: 15,
      completed: false,
      priority: true,
    },
    {
      id: 'm-today-future',
      title: 'Foco Tarde (ainda não venceu)',
      attributeId: state.attributes[0].id,
      date: todayIso,
      time: '16:30',
      durationMin: 50,
      difficulty: 'G',
      xp: 30,
      coins: 15,
      completed: false,
      priority: true,
    },
  ];

  assert.equal(isMissionOverdueAtTime(state.missions[0], todayIso, '15:49'), true);
  assert.equal(isMissionOverdueAtTime(state.missions[1], todayIso, '15:49'), true);
  assert.equal(isMissionOverdueAtTime(state.missions[2], todayIso, '15:49'), true);
  assert.equal(isMissionOverdueAtTime(state.missions[3], todayIso, '15:49'), false);

  const ops = resolveAppOperationsWithFallback(
    [],
    'Exclui todas as missões atrasadas do app META',
    '',
    state,
    todayIso,
    { currentTime: '15:49' },
  );
  assert.equal(ops.length, 1);
  assert.equal(ops[0].tipo, 'excluir_missoes');
  assert.deepEqual(ops[0].ids, ['m-yesterday', 'm-today-dawn-1', 'm-today-dawn-2']);
});

test('v2.1.0: title dedup strips parenthetical subtitles, avoids duplicate project names, humanizes 1970-01-01 Calendar label, and cleans Tavily queries', () => {
  // 1. Parenthetical subtitle stripped & no duplicate project name when already present
  assert.equal(
    extractChosenOptionTitleFromReply(
      '1. **DevPulse Observability (CLI + Dashboard Web)**: Monitoramento local de APIs.',
      'Curti a opção 1',
    ),
    'DevPulse Observability',
  );
  assert.equal(
    injectChosenOptionTitleIntoTitle(
      'Foco GitHub: Arquitetura de DevPulse (CLI + Dashboard Web)',
      'DevPulse Observability (CLI + Dashboard Web)',
      true,
    ),
    'Foco GitHub: Arquitetura de DevPulse',
  );
  assert.equal(
    injectChosenOptionTitleIntoTitle(
      'Foco: Core do Novo Projeto',
      'DevPulse Observability (CLI + Dashboard Web)',
      true,
    ),
    'Foco: Core — DevPulse Observability',
  );

  // 2. Past Calendar bulk-delete reason never leaks "1970-01-01"
  const calAction = resolveCalendarActionWithFallback({
    rawAction: undefined,
    userPrompt: 'Pode excluir os dos dias passados também',
    aiResponseText: '',
    googleConnected: true,
    todayStr: '2026-12-08',
    calendarEvents: [
      {
        id: 'cal-old-1',
        summary: 'Evento Antigo',
        date: '2026-12-07',
        startTime: '10:00',
        endTime: '11:00',
        calendarId: 'primary',
        canEdit: true,
      },
    ],
  });
  assert.ok(calAction);
  assert.equal(calAction.eventosGoogleParaExcluir?.[0]?.motivo, 'Eventos de dias passados');
  assert.doesNotMatch(JSON.stringify(calAction), /1970-01-01/);

  // 3. Tavily query strips "vou codar ate 2" conversational fragments
  const queries = buildOrionSearchQueries(
    'Hoje vou codar ate 2, me sugere projetos reais pro meu GitHub usando Antigravity',
  );
  assert.ok(queries.length >= 1);
  for (const q of queries) {
    assert.doesNotMatch(q, /\bvou\b|\bcodar\b|\bate\s*2\b/i);
  }
});







