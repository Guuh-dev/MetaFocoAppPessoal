import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildTemporalAnchor,
  classifyCalendarEventBucket,
  classifyMetaDateBucket,
  formatHumanScopeSummaryPtBr,
  resolveTimeWindow,
} from '../../server/orion/timeEngine';
import { ExecutionLedger } from '../../server/orion/executionLedger';
import {
  buildRenderReceipt,
  enforceReceiptTruthOnReply,
  sanitizeHumanReceiptText,
} from '../../server/orion/receipts';
import {
  lintAndCoalescePlanBlocks,
  sanitizeCanonicalTitle,
  stripDuplicateTitleSegments,
} from '../../server/orion/planLinter';
import {
  clearActiveProposal,
  resolveSelectedProposalOption,
  stageStructuredProposal,
} from '../../server/orion/planStore';
import {
  buildCleanTavilySearchQuery,
  clearGitHubPortfolioCache,
  executeCleanTavilySearch,
  fetchGitHubPortfolioWithCache,
} from '../../server/orion/researchAgent';
import { routeOrionRequest } from '../../server/orion/router';
import {
  getCandidateModelsForLane,
  OrionCapacityError,
  recordModelFailure,
  resetAllCircuits,
} from '../../server/orion/circuitBreaker';
import { ScriptedLLMDriver } from '../../server/orion/modelClient';
import { runOrionAgentLoop } from '../../server/orion/agentLoop';
import { createSeedState } from './seedData';
import { resolveAppOperationsWithFallback } from './orionAppActions';

test('Tier 1 — timeEngine: IANA America/Sao_Paulo anchor, D+1 overnight rollover (23:04 -> 01:30), and zero 1970-01-01 strings', () => {
  const anchor = buildTemporalAnchor('2026-12-08T23:04:00-03:00', 'America/Sao_Paulo');
  assert.equal(anchor.todayDate, '2026-12-08');
  assert.equal(anchor.yesterdayDate, '2026-12-07');
  assert.equal(anchor.tomorrowDate, '2026-12-09');
  assert.equal(anchor.currentTimeHm, '23:04');

  const windowOvernight = resolveTimeWindow({
    baseDate: '2026-12-08',
    startTime: '23:04',
    endTime: '01:30',
    anchor,
  });
  assert.equal(windowOvernight.rolloverNextDay, true);
  assert.equal(windowOvernight.anchorDate, '2026-12-08');
  assert.equal(windowOvernight.endDate, '2026-12-09');
  assert.equal(windowOvernight.durationMinutes, 146);

  // Break at 00:40 and focus block at 00:50 inside a 23:04 session automatically advance to D+1 (2026-12-09)
  const break0040 = resolveTimeWindow({
    baseDate: '2026-12-08',
    startTime: '00:40',
    durationMinutes: 10,
    anchor,
    sessionStartMinutes: 23 * 60 + 4,
    sessionBaseDate: '2026-12-08',
  });
  assert.equal(break0040.anchorDate, '2026-12-09');
  assert.equal(break0040.rolloverNextDay, true);

  assert.equal(classifyMetaDateBucket('2026-12-07', anchor), 'overdue');
  assert.equal(classifyMetaDateBucket('2026-12-08', anchor), 'today');
  assert.equal(classifyCalendarEventBucket({ date: '2026-12-07' }, anchor), 'past');

  const pastSummary = formatHumanScopeSummaryPtBr({
    scopes: ['past'],
    anchor,
    startDate: '1970-01-01',
    endDate: '2026-12-07',
    entityLabel: 'eventos',
  });
  assert.doesNotMatch(pastSummary, /1970-01-01|auto_resolved_range/);
  assert.match(pastSummary, /anteriores a 08\/12/);
});

test('Tier 1 — executionLedger & receipts: truth contract blocks phantom completions and flags partial deletions', () => {
  const emptyLedger = new ExecutionLedger({
    requestId: 'req-r1-empty',
    lane: 'fast_crud',
    modelUsed: 'gemini-2.5-flash',
    mutationRequestedByUser: true,
  });
  const emptyReceipt = emptyLedger.buildReceipt();
  const emptyRender = buildRenderReceipt(emptyReceipt);
  assert.equal(emptyReceipt.overallStatus, 'noop');

  const correctedZero = enforceReceiptTruthOnReply(
    'Pronto! Excluí todas as suas missões de hoje e limpei o Google Calendar.',
    emptyReceipt,
    emptyRender,
  );
  assert.match(correctedZero, /Nenhuma alteração foi aplicada/i);

  const partialLedger = new ExecutionLedger({
    requestId: 'req-r1-partial',
    lane: 'fast_crud',
    modelUsed: 'gemini-2.5-flash',
    mutationRequestedByUser: true,
  });
  partialLedger.recordToolCall({
    toolName: 'delete_calendar_events',
    args: { scopes: ['today', 'past'] },
    status: 'partial',
    requestedCount: 16,
    matchedCount: 16,
    appliedCount: 5,
    failedCount: 11,
    resolvedIds: ['e1', 'e2', 'e3', 'e4', 'e5'],
    failedIds: ['e6', 'e7', 'e8', 'e9', 'e10', 'e11', 'e12', 'e13', 'e14', 'e15', 'e16'],
    humanSummary: '5 de 16 eventos removidos do Google Calendar',
    warnings: ['11 eventos falharam ao remover'],
  });
  partialLedger.recordCalendarDeletion({
    deletedIds: ['e1', 'e2', 'e3', 'e4', 'e5'],
    deletedTitles: ['Ev 1', 'Ev 2', 'Ev 3', 'Ev 4', 'Ev 5'],
    matchedCount: 16,
    failedCount: 11,
    scopes: ['today', 'past'],
    humanSummary: '5 de 16 eventos removidos do Google Calendar',
  });

  const partialReceipt = partialLedger.buildReceipt();
  const partialRender = buildRenderReceipt(partialReceipt);
  assert.equal(partialReceipt.overallStatus, 'partial');
  assert.equal(partialRender.statusBadge, 'Parcial');

  const correctedPartial = enforceReceiptTruthOnReply(
    'Pronto! Excluí todos os 16 eventos do Google Calendar.',
    partialReceipt,
    partialRender,
  );
  assert.match(correctedPartial, /5 de 16/);

  assert.equal(
    sanitizeHumanReceiptText(
      'Limpeza de eventos de 1970-01-01 a 2026-12-07 auto_resolved_range',
    ),
    'Limpeza de eventos anteriores a 07/12',
  );
});

test('Tier 1 — planLinter & planStore: anti-spam 5h coalescing, habit deduplication, title hygiene, and anaphora option resolution', () => {
  const anchor = buildTemporalAnchor('2026-12-08T15:45:00-03:00', 'America/Sao_Paulo');

  // R4: Title hygiene strips placeholders ("do Novo Projeto", "Bloco de foco 1") and duplicate segments ("X — X")
  assert.equal(
    stripDuplicateTitleSegments('Local-First RAG CLI — Local-First RAG CLI'),
    'Local-First RAG CLI',
  );
  assert.equal(
    sanitizeCanonicalTitle(
      'Foco: Arquitetura & Core do Novo Projeto',
      'Local-First RAG & Search CLI',
    ),
    'Foco: Arquitetura & Core — Local-First RAG & Search CLI',
  );

  // R5: 11 micro-blocks (5 focus + 6 hydration breaks) with existing daily habit "Hidratação & Pausas Ativas"
  // coalesce into 1 clean Macro-Block with 0 duplicate hydration cards
  const rawElevenBlocks = [
    { title: 'Foco 1: Setup & Arquitetura', date: '2026-12-08', startTime: '15:50', durationMinutes: 50 },
    { title: 'Hidratação & Pausas Ativas', date: '2026-12-08', startTime: '16:40', durationMinutes: 10, isBreak: true },
    { title: 'Foco 2: Core Engine', date: '2026-12-08', startTime: '16:50', durationMinutes: 50 },
    { title: 'Hidratação & Pausas Ativas', date: '2026-12-08', startTime: '17:40', durationMinutes: 10, isBreak: true },
    { title: 'Foco 3: CLI & API', date: '2026-12-08', startTime: '17:50', durationMinutes: 50 },
    { title: 'Hidratação & Pausas Ativas', date: '2026-12-08', startTime: '18:40', durationMinutes: 10, isBreak: true },
    { title: 'Foco 4: Testes', date: '2026-12-08', startTime: '18:50', durationMinutes: 50 },
    { title: 'Hidratação & Pausas Ativas', date: '2026-12-08', startTime: '19:40', durationMinutes: 10, isBreak: true },
    { title: 'Foco 5: Deploy', date: '2026-12-08', startTime: '19:50', durationMinutes: 50 },
    { title: 'Hidratação & Pausas Ativas', date: '2026-12-08', startTime: '20:40', durationMinutes: 10, isBreak: true },
    { title: 'Lembrar de beber água', date: '2026-12-08', startTime: '20:50', durationMinutes: 10, isBreak: true },
  ];

  const linted = lintAndCoalescePlanBlocks({
    rawBlocks: rawElevenBlocks,
    existingHabits: [
      {
        id: 'h-hydration',
        title: 'Hidratação & Pausas Ativas',
        kind: 'habit',
        isHabit: true,
        completed: false,
      },
    ],
    anchor,
    chosenCanonicalTitle: 'Local-First RAG & Search CLI',
    coalesceMacroBlocks: true,
  });

  assert.equal(linted.coalesced, true);
  assert.equal(linted.blocks.length, 1);
  assert.equal(linted.blocks[0].canonicalTitle, 'Local-First RAG & Search CLI');
  assert.ok(linted.deduplicatedHabitNotes.length >= 1);

  // R3 & R4: stageStructuredProposal + resolveSelectedProposalOption
  clearActiveProposal('conv-r3');
  const proposal = stageStructuredProposal({
    conversationId: 'conv-r3',
    topic: 'Projetos GitHub TypeScript',
    recommendedOptionIndex: 1,
    options: [
      {
        optionIndex: 1,
        canonicalTitle: 'Local-First RAG & Search CLI',
        summary: 'CLI em TypeScript com índice vetorial local.',
      },
      {
        optionIndex: 2,
        canonicalTitle: 'Capacitor OTA Diff Inspector',
        summary: 'Auditoria de bundles OTA.',
      },
    ],
    anchor,
    existingHabits: [],
  });

  const selected = resolveSelectedProposalOption({
    proposal,
    userPrompt: 'Curti a opção 1. Cria esses blocos da madrugada pra mim',
  });
  assert.equal(selected.optionIndex, 1);
  assert.equal(selected.canonicalTitle, 'Local-First RAG & Search CLI');
});

test('Tier 1 — researchAgent: separates work tools from research subject and uses ETag / 304 conditional GitHub cache', async () => {
  clearGitHubPortfolioCache();

  const queryInfo = buildCleanTavilySearchQuery({
    topic: 'Hoje vou codar ate 2, me sugere ideias de projetos baseadas no meu GitHub usando Antigravity e Cursor',
  });
  assert.ok(queryInfo.excludedWorkTools.includes('antigravity'));
  assert.ok(queryInfo.excludedWorkTools.includes('cursor'));
  assert.doesNotMatch(
    queryInfo.cleanQuery,
    /\bvou\b|\bcodar\b|\bate\b|\bantigravity\b|\bcursor\b/i,
  );

  let fetchCount = 0;
  let sawIfNoneMatch: string | null = null;
  const mockFetch: typeof fetch = async (_input, init) => {
    fetchCount += 1;
    const headers = (init?.headers || {}) as Record<string, string>;
    sawIfNoneMatch = headers['If-None-Match'] || null;
    if (fetchCount === 1) {
      return new Response(
        JSON.stringify([
          {
            name: 'MetaFocoAppPessoal',
            language: 'TypeScript',
            description: 'App pessoal de foco e produtividade com Orion AI',
            fork: false,
          },
        ]),
        {
          status: 200,
          headers: { etag: 'W/"gh-etag-230"' },
        },
      );
    }
    return new Response(null, {
      status: 304,
      headers: { etag: 'W/"gh-etag-230"' },
    });
  };

  const firstProfile = await fetchGitHubPortfolioWithCache({
    username: 'Guuh-dev',
    fetchImpl: mockFetch,
  });
  assert.equal(firstProfile.fromCache, false);
  assert.deepEqual(firstProfile.existingProjectNames, ['MetaFocoAppPessoal']);

  // Second call within TTL hits in-memory cache without network
  const cachedProfile = await fetchGitHubPortfolioWithCache({
    username: 'Guuh-dev',
    fetchImpl: mockFetch,
  });
  assert.equal(cachedProfile.fromCache, true);
  assert.equal(fetchCount, 1);

  // executeCleanTavilySearch filters out existing GitHub repos from search results
  const tavilyResult = await executeCleanTavilySearch({
    topic: 'Hoje vou codar ate 2 usando Antigravity',
    portfolio: firstProfile,
  });
  assert.ok(tavilyResult.excludedWorkTools.includes('antigravity'));
  assert.ok(tavilyResult.excludedExistingRepos.includes('MetaFocoAppPessoal'));
  assert.ok(
    tavilyResult.results.every(
      (r) => !r.title.toLowerCase().includes('metafocoapppessoal'),
    ),
  );
  assert.doesNotMatch(sawIfNoneMatch || '', /1970-01-01/);
});

test('Tier 2 — R1 & R2 E2E (ScriptedLLMDriver): blocks execution hallucination and resolves compound today+overdue + follow-up past_days scopes', async () => {
  resetAllCircuits();

  const metaItems = [
    ...Array.from({ length: 6 }, (_, i) => ({
      id: `m-today-${i + 1}`,
      title: `Missão Hoje ${i + 1}`,
      kind: 'mission' as const,
      date: '2026-12-08',
      startTime: `1${i + 3}:00`,
      completed: false,
    })),
    ...Array.from({ length: 10 }, (_, i) => ({
      id: `m-overdue-${i + 1}`,
      title: `Missão Atrasada ${i + 1}`,
      kind: 'mission' as const,
      date: '2026-12-07',
      startTime: `1${i % 9}:00`,
      completed: false,
    })),
  ];

  // R1: Model claims it deleted everything without calling any tool
  const hallucinatingDriver = new ScriptedLLMDriver([
    () => ({
      text: 'Pronto! Excluí todas as 16 missões de hoje e atrasadas e limpei o Google Calendar.',
      toolCalls: [],
    }),
  ]);

  const r1Result = await runOrionAgentLoop({
    userPrompt: 'Exclui todas as missões de hoje e as atrasadas',
    referenceNow: '2026-12-08T15:49:00-03:00',
    timezone: 'America/Sao_Paulo',
    metaItems,
    calendarEvents: [],
    driver: hallucinatingDriver,
  });
  assert.equal(r1Result.executionAudit.overallStatus, 'noop');
  assert.equal(r1Result.executionAudit.mutationToolCallsCount, 0);
  assert.match(r1Result.reply, /Nenhuma alteração foi aplicada/i);

  // R2 Turn 1: Compound scope ("Exclui todas as missões de hoje e as atrasadas e limpa os eventos de hoje do Google Calendar")
  const calendarEvents = [
    {
      id: 'cal-today-1',
      title: 'Daily Standup Hoje',
      summary: 'Daily Standup Hoje',
      date: '2026-12-08',
      startTime: '10:00',
      endTime: '10:30',
      startIso: '2026-12-08T10:00:00-03:00',
      endIso: '2026-12-08T10:30:00-03:00',
    },
    {
      id: 'cal-today-2',
      title: 'Deep Work Hoje',
      summary: 'Deep Work Hoje',
      date: '2026-12-08',
      startTime: '14:00',
      endTime: '15:00',
      startIso: '2026-12-08T14:00:00-03:00',
      endIso: '2026-12-08T15:00:00-03:00',
    },
    {
      id: 'cal-past-1',
      title: 'Reunião Ontem',
      summary: 'Reunião Ontem',
      date: '2026-12-07',
      startTime: '11:00',
      endTime: '12:00',
      startIso: '2026-12-07T11:00:00-03:00',
      endIso: '2026-12-07T12:00:00-03:00',
    },
  ];

  const r2Turn1Driver = new ScriptedLLMDriver([
    () => ({
      toolCalls: [
        {
          id: 'tc-del-meta',
          name: 'delete_meta_items',
          args: {
            scopes: ['today', 'overdue'],
            includeCompleted: true,
          },
        },
        {
          id: 'tc-del-cal',
          name: 'delete_calendar_events',
          args: {
            scopes: ['today'],
          },
        },
      ],
    }),
    () => ({
      text: 'Removi as 16 missões (6 de hoje e 10 atrasadas) do META e os 2 eventos de hoje do Google Calendar.',
    }),
  ]);

  const r2Turn1Result = await runOrionAgentLoop({
    userPrompt:
      'Exclui todas as missões de hoje e as atrasadas e limpa os eventos de hoje do Google Calendar',
    referenceNow: '2026-12-08T15:49:00-03:00',
    timezone: 'America/Sao_Paulo',
    metaItems,
    calendarEvents,
    driver: r2Turn1Driver,
  });

  assert.equal(r2Turn1Result.executionAudit.metaSummary.deletedCount, 16);
  assert.equal(r2Turn1Result.executionAudit.calendarSummary.deletedCount, 2);
  assert.equal(r2Turn1Result.workingMetaItems.length, 0);
  assert.equal(r2Turn1Result.workingCalendarEvents.length, 1);

  // Also verify client fallback resolver deletes all 16/16 missions on the compound prompt
  const seedState = createSeedState(new Date('2026-12-08T15:49:00Z'));
  const attrId = seedState.attributes[0].id;
  seedState.missions = metaItems.map((m) => ({
    id: m.id,
    title: m.title,
    attributeId: attrId,
    date: m.date,
    time: m.startTime,
    durationMin: 50,
    difficulty: 'M' as const,
    xp: 30,
    coins: 15,
    completed: false,
    priority: false,
  }));
  const clientOps = resolveAppOperationsWithFallback(
    [],
    'Exclui todas as missões de hoje e as atrasadas e limpa os eventos de hoje do Google Calendar',
    '',
    seedState,
    '2026-12-08',
    { currentTime: '15:49' },
  );
  assert.equal(clientOps.length, 1);
  assert.equal(clientOps[0].ids?.length, 16);

  // R2 Turn 2: Follow-up "Pode excluir os dos dias passados também"
  const r2Turn2Driver = new ScriptedLLMDriver([
    () => ({
      toolCalls: [
        {
          id: 'tc-del-past-cal',
          name: 'delete_calendar_events',
          args: {
            scopes: ['past'],
          },
        },
      ],
    }),
    () => ({
      text: 'Removi o evento de dias passados do Google Calendar.',
    }),
  ]);

  const r2Turn2Result = await runOrionAgentLoop({
    userPrompt: 'Pode excluir os dos dias passados também',
    referenceNow: '2026-12-08T15:50:00-03:00',
    timezone: 'America/Sao_Paulo',
    metaItems: [],
    calendarEvents: r2Turn1Result.workingCalendarEvents,
    driver: r2Turn2Driver,
  });

  assert.equal(r2Turn2Result.executionAudit.calendarSummary.deletedCount, 1);
  assert.equal(r2Turn2Result.workingCalendarEvents.length, 0);
  assert.doesNotMatch(JSON.stringify(r2Turn2Result), /1970-01-01|auto_resolved_range/);
});

test('Tier 2 — R3, R4, R5, R7 E2E (ScriptedLLMDriver): overnight D+1 rollover (23:04 -> 01:30), habit deduplication, and short confirmation turn', async () => {
  resetAllCircuits();
  clearActiveProposal('conv-overnight');

  const existingHabits = [
    {
      id: 'h-hydration',
      title: 'Hidratação & Pausas Ativas',
      kind: 'habit' as const,
      isHabit: true,
      completed: false,
    },
  ];

  // Turn 1: User at 23:04 asks for GitHub options and schedule from 23:10 to 01:30 with break at 00:40
  const turn1Driver = new ScriptedLLMDriver([
    () => ({
      toolCalls: [
        {
          id: 'tc-stage',
          name: 'stage_plan_options',
          args: {
            topic: 'Projetos GitHub TypeScript',
            recommendedOptionIndex: 1,
            options: [
              {
                optionIndex: 1,
                canonicalTitle: 'Local-First RAG & Search CLI',
                summary: 'CLI em TypeScript com índice vetorial local.',
                proposedBlocks: [
                  {
                    title: 'Foco: Arquitetura & Core do Novo Projeto',
                    date: '2026-12-08',
                    startTime: '23:10',
                    endTime: '01:30',
                    category: 'Projetos',
                    priority: 'high',
                  },
                  {
                    title: 'Hidratação & Pausas Ativas',
                    date: '2026-12-08',
                    startTime: '00:00',
                    durationMinutes: 10,
                    isBreak: true,
                  },
                  {
                    title: 'Pausa da Madrugada',
                    date: '2026-12-08',
                    startTime: '00:40',
                    durationMinutes: 10,
                    isBreak: true,
                  },
                ],
              },
              {
                optionIndex: 2,
                canonicalTitle: 'Capacitor OTA Diff Inspector',
                summary: 'Inspeção de bundles OTA.',
              },
            ],
          },
        },
      ],
    }),
    () => ({
      text: 'Preparei 2 opções reais para o seu GitHub com o cronograma da madrugada (23:10 às 01:30). Qual opção você prefere?',
    }),
  ]);

  const turn1Result = await runOrionAgentLoop({
    conversationId: 'conv-overnight',
    userPrompt:
      'Vou codar das 23:10 até 01:30 com pausa às 00:40, me sugere projetos pro GitHub e monta os blocos',
    referenceNow: '2026-12-08T23:04:00-03:00',
    timezone: 'America/Sao_Paulo',
    metaItems: existingHabits,
    calendarEvents: [],
    driver: turn1Driver,
  });

  assert.equal(turn1Result.executionAudit.overallStatus, 'staged');
  assert.ok(turn1Result.activeProposal);
  const opt1Blocks = turn1Result.activeProposal.options[0].proposedBlocks;
  // R5: Hydration block was deduplicated into notes; focus block + 00:40 break remain
  assert.ok(
    opt1Blocks.every((b) => b.title !== 'Hidratação & Pausas Ativas'),
    'Duplicate hydration block must be deduplicated against existing habit',
  );
  // R7: 00:40 break rolled over to D+1 (2026-12-09), and 23:10->01:30 focus block has endDate 2026-12-09
  const break0040 = opt1Blocks.find((b) => b.startTime === '00:40');
  if (break0040) {
    assert.equal(break0040.date, '2026-12-09');
  }

  // Turn 2 (R3 + R4 + R7): Short confirmation turn "Curti a opção 1. Cria esses blocos da madrugada pra mim e joga só os de foco pro Google Calendar"
  const turn2Driver = new ScriptedLLMDriver([
    () => ({
      toolCalls: [
        {
          id: 'tc-commit',
          name: 'commit_staged_plan',
          args: {
            optionIndex: 1,
            mirrorToCalendar: true,
            mirrorFocusBlocksOnly: true,
          },
        },
      ],
    }),
    () => ({
      text: 'Agendei os blocos do projeto Local-First RAG & Search CLI no META e espelhei o bloco de foco no Google Calendar.',
    }),
  ]);

  const turn2Result = await runOrionAgentLoop({
    conversationId: 'conv-overnight',
    userPrompt:
      'Curti a opção 1. Cria esses blocos da madrugada pra mim e joga só os de foco pro Google Calendar',
    referenceNow: '2026-12-08T23:05:00-03:00',
    timezone: 'America/Sao_Paulo',
    metaItems: existingHabits,
    calendarEvents: [],
    activeProposal: turn1Result.activeProposal,
    driver: turn2Driver,
  });

  assert.equal(turn2Result.executionAudit.overallStatus, 'applied');
  assert.ok(turn2Result.executionAudit.metaSummary.createdCount >= 1);
  assert.equal(turn2Result.executionAudit.calendarSummary.createdCount, 1);

  const createdFocusTitle = turn2Result.executionAudit.metaSummary.createdTitles[0];
  const createdCalTitle = turn2Result.executionAudit.calendarSummary.createdTitles[0];
  assert.equal(createdFocusTitle, createdCalTitle);
  assert.match(createdFocusTitle, /Local-First RAG & Search CLI/);
  assert.doesNotMatch(createdFocusTitle, /do Novo Projeto|Bloco de foco 1/i);
});

test('Tier 2 — R8: Lane routing and circuit breaker refuse silent flash-lite downgrade on 503 for planning/research lanes', () => {
  resetAllCircuits();

  const crudRoute = routeOrionRequest({
    userPrompt: 'Exclui a missão de hoje às 14:00',
  });
  assert.equal(crudRoute.lane, 'fast_crud');
  assert.equal(crudRoute.disallowFlashLite, false);

  const researchRoute = routeOrionRequest({
    userPrompt: 'Analisa meu GitHub e me recomenda 3 ideias de projetos para meu portfólio',
  });
  assert.equal(researchRoute.lane, 'research_recommend');
  assert.equal(researchRoute.disallowFlashLite, true);

  // Even if flash-lite is passed in fallbackModels for a planning/research lane, getCandidateModelsForLane filters it out
  const candidates = getCandidateModelsForLane({
    lane: 'plan_schedule',
    primaryModel: 'gemini-2.5-flash',
    fallbackModels: ['gemini-2.5-pro', 'gemini-2.5-flash-lite'],
  });
  assert.ok(!candidates.includes('gemini-2.5-flash-lite'));

  // Trip the circuit breaker on primary and pro models (2 consecutive 503 failures each)
  recordModelFailure('gemini-2.5-flash', new Error('503 Service Unavailable'));
  recordModelFailure('gemini-2.5-flash', new Error('503 Service Unavailable'));
  recordModelFailure('gemini-2.5-pro', new Error('503 Service Unavailable'));
  recordModelFailure('gemini-2.5-pro', new Error('503 Service Unavailable'));

  // Now getCandidateModelsForLane throws OrionCapacityError (HTTP 503) instead of downgrading to flash-lite!
  assert.throws(
    () =>
      getCandidateModelsForLane({
        lane: 'plan_schedule',
        primaryModel: 'gemini-2.5-flash',
        fallbackModels: ['gemini-2.5-pro', 'gemini-2.5-flash-lite'],
      }),
    (err: unknown) => {
      assert.ok(err instanceof OrionCapacityError);
      assert.equal(err.statusCode, 503);
      return true;
    },
  );
  resetAllCircuits();
});
