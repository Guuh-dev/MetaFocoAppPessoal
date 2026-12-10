import test from 'node:test';
import assert from 'node:assert/strict';
import {
  adaptOrionLoopOutputToChatResponse,
  runOrionAgentLoop,
} from '../../server/orion/agentLoop';
import {
  detectActiveDayConflicts,
  detectScheduleConflicts,
} from '../../server/orion/conflictDetector';
import { buildOrionSystemInstruction } from '../../server/orion/contextBuilder';
import { clearActiveProposal } from '../../server/orion/planStore';
import { routeOrionRequest } from '../../server/orion/router';
import { buildTemporalAnchor } from '../../server/orion/timeEngine';
import type {
  LLMDriver,
  LLMGenerateStepInput,
  LLMGenerateStepOutput,
} from '../../server/orion/types';

class ScriptedLLMDriver implements LLMDriver {
  private readonly steps: Array<(input: LLMGenerateStepInput) => LLMGenerateStepOutput>;
  public readonly capturedInputs: LLMGenerateStepInput[] = [];
  private cursor = 0;

  constructor(steps: Array<(input: LLMGenerateStepInput) => LLMGenerateStepOutput>) {
    this.steps = steps;
  }

  async generateStep(input: LLMGenerateStepInput): Promise<LLMGenerateStepOutput> {
    this.capturedInputs.push(input);
    const fn = this.steps[this.cursor];
    this.cursor += 1;
    if (!fn) {
      return {
        modelUsed: input.model,
        text: 'Tudo certo.',
        toolCalls: [],
      };
    }
    return fn(input);
  }
}

test('Eval PR1-1 — contextBuilder injects user profile, tiered memories, free windows, mission durations, and daily load alert', () => {
  const anchor = buildTemporalAnchor('2026-12-10T14:00:00-03:00', 'America/Sao_Paulo');
  const instruction = buildOrionSystemInstruction({
    lane: 'plan_schedule',
    anchor,
    userProfile: {
      name: 'Gustavo',
      profession: 'Engenheiro de Software (Full-Stack)',
      primaryGoal: 'Lançar CLI open source com alta adoção',
    },
    memories: [
      {
        content: 'Prefere blocos de foco de 50/10 min à noite',
        category: 'preferencia',
        layer: 'procedural',
      },
      {
        content: 'Stack principal em TypeScript, Node.js e React',
        category: 'estudo',
        layer: 'semantic',
      },
    ],
    freeWindows: [
      { dayOfWeek: 4, day: 'Quinta-feira', enabled: true, start: '19:00', end: '22:00' },
      { dayOfWeek: 0, day: 'Domingo', enabled: false, start: '09:00', end: '12:00' },
    ],
    appSummary: {
      weeklyCompletionPercent: 82,
      weeklyCompletedMissions: 14,
      weeklyTotalMissions: 17,
      weeklyFocusMinutes: 310,
      topAttributeName: 'Projetos',
    },
    recentFocusSessions: [
      { missionTitle: 'Refatorar motor de tempo', durationMin: 55 },
    ],
    latestSundayReview: {
      whatBlocked: 'Reuniões sem pauta quebraram meu foco da tarde',
    },
    metaItems: [
      {
        id: 'm-1',
        kind: 'mission',
        title: 'Arquitetura Orion',
        date: '2026-12-10',
        scheduledTime: '14:30',
        durationMinutes: 180,
      },
      {
        id: 'm-2',
        kind: 'mission',
        title: 'Testes E2E',
        date: '2026-12-10',
        scheduledTime: '18:00',
        durationMinutes: 200,
      },
      {
        id: 'm-over-1',
        kind: 'mission',
        title: 'Revisar PR pendente',
        date: '2026-12-08',
        durationMinutes: 45,
      },
    ],
    calendarEvents: [
      {
        id: 'ev-1',
        summary: 'Sync de Produto',
        date: '2026-12-10',
        startTime: '16:00',
        endTime: '17:00',
        startIso: '2026-12-10T16:00:00-03:00',
        endIso: '2026-12-10T17:00:00-03:00',
      },
    ],
  });

  assert.match(instruction, /Usuário: Gustavo · Engenheiro de Software/);
  assert.match(instruction, /Objetivo principal atual: Lançar CLI open source/);
  assert.match(instruction, /Quinta-feira 19:00–22:00/);
  assert.doesNotMatch(instruction, /Domingo 09:00–12:00/);
  assert.match(instruction, /PROCEDURAL/);
  assert.match(instruction, /Prefere blocos de foco de 50\/10 min/);
  assert.match(instruction, /SEMÂNTICA/);
  assert.match(instruction, /Stack principal em TypeScript/);
  assert.match(instruction, /14:30, 180min/);
  assert.match(instruction, /16:00–17:00/);
  assert.match(instruction, /ALERTA: carga alta\/acúmulo/);
  assert.match(instruction, /Reuniões sem pauta quebraram meu foco/);
});

test('Eval PR1-2 — save_user_memory captures durable preferences, deduplicates repeats, and emits memoriasParaSalvar without fake mission receipts', async () => {
  const driver = new ScriptedLLMDriver([
    (input) => {
      assert.ok(input.allowedTools.includes('save_user_memory'));
      assert.match(input.systemInstruction, /Não marca reuniões após 19:00/);
      return {
        modelUsed: input.model,
        toolCalls: [
          {
            id: 'mem-1',
            name: 'save_user_memory',
            args: {
              content: 'Acorda às 06:00 nos dias úteis',
              category: 'rotina',
              layer: 'procedural',
            },
          },
          {
            id: 'mem-dup',
            name: 'save_user_memory',
            args: {
              content: 'Não marca reuniões após 19:00',
              category: 'restricao',
            },
          },
        ],
      };
    },
    (input) => ({
      modelUsed: input.model,
      text: 'Anotado! Vou considerar que você acorda às 06:00 nos dias úteis.',
      toolCalls: [],
    }),
  ]);

  const loopOutput = await runOrionAgentLoop({
    conversationId: 'eval-mem-thread',
    userPrompt: 'Anota aí que agora eu acordo às 06:00 nos dias úteis.',
    referenceNow: '2026-12-10T09:00:00-03:00',
    timezone: 'America/Sao_Paulo',
    memories: [
      {
        content: 'Não marca reuniões após 19:00',
        category: 'restricao',
        layer: 'procedural',
      },
    ],
    driver,
  });

  assert.equal(loopOutput.savedMemories.length, 1);
  assert.equal(loopOutput.savedMemories[0].content, 'Acorda às 06:00 nos dias úteis');
  assert.equal(loopOutput.savedMemories[0].category, 'rotina');
  assert.equal(loopOutput.executionAudit.overallStatus, 'advisory');
  assert.equal(loopOutput.renderReceipt.visible, false);

  const adapted = adaptOrionLoopOutputToChatResponse({
    loopOutput,
    todayDate: '2026-12-10',
    userPrompt: 'Anota aí que agora eu acordo às 06:00 nos dias úteis.',
    latencyMs: 120,
  });

  const savedPayload = adapted.memoriasParaSalvar as Array<{ content: string; category: string }>;
  assert.ok(Array.isArray(savedPayload));
  assert.equal(savedPayload.length, 1);
  assert.equal(savedPayload[0].content, 'Acorda às 06:00 nos dias úteis');
});

test('Eval PR1-3 — conversationId isolates active staged proposals strictly across parallel chat threads', async () => {
  clearActiveProposal('thread-alpha');
  clearActiveProposal('thread-beta');

  const stageDriver = new ScriptedLLMDriver([
    (input) => ({
      modelUsed: input.model,
      toolCalls: [
        {
          id: 'stage-1',
          name: 'stage_plan_options',
          args: {
            topic: 'Projeto Thread A',
            recommendedOptionIndex: 1,
            options: [
              {
                optionIndex: 1,
                canonicalTitle: 'CLI Isolada A',
                summary: 'Ferramenta CLI para thread A',
                proposedBlocks: [
                  {
                    title: 'CLI Isolada A',
                    category: 'Projetos',
                    priority: 'high',
                    date: '2026-12-10',
                    startTime: '20:00',
                    durationMinutes: 90,
                  },
                ],
              },
            ],
          },
        },
      ],
    }),
    (input) => ({
      modelUsed: input.model,
      text: 'Preparei a Opção 1: CLI Isolada A.',
      toolCalls: [],
    }),
  ]);

  await runOrionAgentLoop({
    conversationId: 'thread-alpha',
    userPrompt: 'Planeja blocos de foco para um projeto CLI hoje à noite',
    referenceNow: '2026-12-10T18:00:00-03:00',
    timezone: 'America/Sao_Paulo',
    driver: stageDriver,
  });

  const inspectThreadBDriver = new ScriptedLLMDriver([
    (input) => ({
      modelUsed: input.model,
      text: 'Como posso ajudar hoje?',
      toolCalls: [],
    }),
  ]);

  await runOrionAgentLoop({
    conversationId: 'thread-beta',
    userPrompt: 'Como está meu dia?',
    referenceNow: '2026-12-10T18:05:00-03:00',
    timezone: 'America/Sao_Paulo',
    driver: inspectThreadBDriver,
  });

  assert.doesNotMatch(
    inspectThreadBDriver.capturedInputs[0].systemInstruction,
    /CLI Isolada A/,
  );

  const inspectThreadADriver = new ScriptedLLMDriver([
    (input) => ({
      modelUsed: input.model,
      text: 'Posso confirmar a Opção 1 quando quiser.',
      toolCalls: [],
    }),
  ]);

  await runOrionAgentLoop({
    conversationId: 'thread-alpha',
    userPrompt: 'Qual era a opção 1 mesmo?',
    referenceNow: '2026-12-10T18:06:00-03:00',
    timezone: 'America/Sao_Paulo',
    driver: inspectThreadADriver,
  });

  assert.match(
    inspectThreadADriver.capturedInputs[0].systemInstruction,
    /CLI Isolada A/,
  );

  clearActiveProposal('thread-alpha');
  clearActiveProposal('thread-beta');
});

test('Eval PR2-1 — router distinguishes edit/reschedule CRUD, single-day MEDIUM planning, and weekly HIGH replanning', () => {
  const editRoute = routeOrionRequest({
    userPrompt: 'Muda a missão Revisar PRs para 21:00 e aumenta para 60 min',
  });
  assert.equal(editRoute.lane, 'fast_crud');
  assert.equal(editRoute.mutationRequestedByUser, true);
  assert.ok(editRoute.allowedTools.includes('update_meta_items'));

  const singleDayPlan = routeOrionRequest({
    userPrompt: 'Planeja minha noite de hoje até 23:00',
  });
  assert.equal(singleDayPlan.lane, 'plan_schedule');
  assert.equal(singleDayPlan.thinkingLevel, 'MEDIUM');
  assert.ok(singleDayPlan.allowedTools.includes('update_meta_items'));

  const weeklyReplan = routeOrionRequest({
    userPrompt: 'Reorganiza minha semana inteira equilibrando trabalho e estudo',
  });
  assert.equal(weeklyReplan.lane, 'plan_schedule');
  assert.equal(weeklyReplan.thinkingLevel, 'HIGH');
});

test('Eval PR2-2 — native update_meta_items edits mission in-place, emits editar_missoes and updates execution receipt', async () => {
  const driver = new ScriptedLLMDriver([
    (input) => ({
      modelUsed: input.model,
      toolCalls: [
        {
          id: 'edit-1',
          name: 'update_meta_items',
          args: {
            updates: [
              {
                targetId: 'mission-pr',
                newTitle: 'Revisar PRs críticos',
                newTime: '21:00',
                durationMinutes: 60,
                priority: 'high',
                reason: 'Reagendamento pedido pelo usuário',
              },
            ],
          },
        },
      ],
    }),
    (input) => ({
      modelUsed: input.model,
      text: 'Atualizei a missão Revisar PRs críticos para hoje às 21:00 (60 min).',
      toolCalls: [],
    }),
  ]);

  const loopOutput = await runOrionAgentLoop({
    conversationId: 'eval-edit-thread',
    userPrompt: 'Muda a missão Revisar PRs para 21:00 com 60 min e renomeia para Revisar PRs críticos',
    referenceNow: '2026-12-10T18:00:00-03:00',
    timezone: 'America/Sao_Paulo',
    metaItems: [
      {
        id: 'mission-pr',
        kind: 'mission',
        title: 'Revisar PRs',
        category: 'Projetos',
        priority: 'medium',
        date: '2026-12-10',
        scheduledTime: '19:30',
        durationMinutes: 30,
        completed: false,
      },
    ],
    driver,
  });

  assert.equal(loopOutput.executionAudit.overallStatus, 'applied');
  assert.equal(loopOutput.executionAudit.metaSummary.updatedCount, 1);
  assert.deepEqual(loopOutput.executionAudit.metaSummary.updatedTitles, [
    'Revisar PRs críticos',
  ]);
  assert.equal(loopOutput.renderReceipt.visible, true);
  assert.equal(
    loopOutput.renderReceipt.metaCardSummary,
    '1 missão atualizada no META: Revisar PRs críticos'
  );
  assert.equal(loopOutput.workingMetaItems[0].scheduledTime, '21:00');
  assert.equal(loopOutput.workingMetaItems[0].durationMinutes, 60);

  const adapted = adaptOrionLoopOutputToChatResponse({
    loopOutput,
    todayDate: '2026-12-10',
    userPrompt: 'Muda a missão Revisar PRs para 21:00',
    latencyMs: 95,
  });

  const ops = adapted.operacoesApp as Array<{
    tipo: string;
    edicoesMissoes?: Array<{
      missionId?: string;
      tituloAtual: string;
      novoTitulo?: string;
      novoHorario?: string;
      novaDuracaoMin?: number;
    }>;
  }>;
  assert.equal(ops.length, 1);
  assert.equal(ops[0].tipo, 'editar_missoes');
  assert.equal(ops[0].edicoesMissoes?.[0].missionId, 'mission-pr');
  assert.equal(ops[0].edicoesMissoes?.[0].tituloAtual, 'Revisar PRs');
  assert.equal(ops[0].edicoesMissoes?.[0].novoTitulo, 'Revisar PRs críticos');
  assert.equal(ops[0].edicoesMissoes?.[0].novoHorario, '21:00');
  assert.equal(ops[0].edicoesMissoes?.[0].novaDuracaoMin, 60);
});

test('Eval PR2-3 — schedule conflict detector catches cross-surface overlaps and ignores exact self-mirrors', async () => {
  const calendarEvents = [
    {
      id: 'cal-sync',
      summary: 'Daily Engineering',
      date: '2026-12-10',
      startTime: '19:00',
      endTime: '20:00',
      startIso: '2026-12-10T19:00:00-03:00',
      endIso: '2026-12-10T20:00:00-03:00',
    },
  ];
  const metaItems = [
    {
      id: 'm-focus',
      kind: 'mission' as const,
      title: 'Deep Work CLI',
      date: '2026-12-10',
      scheduledTime: '20:30',
      endTime: '22:00',
      durationMinutes: 90,
      completed: false,
    },
  ];

  // Candidate colliding with Google Calendar event
  const calOverlap = detectScheduleConflicts({
    candidate: {
      title: 'Estudar Rust',
      date: '2026-12-10',
      startTime: '19:30',
      durationMinutes: 60,
      surface: 'meta',
    },
    metaItems,
    calendarEvents,
  });
  assert.equal(calOverlap.length, 1);
  assert.equal(calOverlap[0].source, 'calendar');
  assert.equal(calOverlap[0].overlapMinutes, 30);

  // Exact same-title same-time calendar mirror of META mission must NOT be flagged as a conflict
  const selfMirror = detectScheduleConflicts({
    candidate: {
      title: 'Deep Work CLI',
      date: '2026-12-10',
      startTime: '20:30',
      durationMinutes: 90,
      surface: 'calendar',
    },
    metaItems,
    calendarEvents,
  });
  assert.equal(selfMirror.length, 0);

  // Active day conflict scan detects cross-surface overlap when META item overlaps Calendar
  const dayConflicts = detectActiveDayConflicts({
    date: '2026-12-10',
    metaItems: [
      ...metaItems,
      {
        id: 'm-clash',
        kind: 'mission',
        title: 'Refatorar API',
        date: '2026-12-10',
        scheduledTime: '19:15',
        durationMinutes: 45,
        completed: false,
      },
    ],
    calendarEvents,
  });
  assert.equal(dayConflicts.length, 1);
  assert.equal(dayConflicts[0].title, 'Daily Engineering');

  // Tool integration: create_meta_items reports conflict warning into tool response and ledger
  const conflictDriver = new ScriptedLLMDriver([
    (input) => ({
      modelUsed: input.model,
      toolCalls: [
        {
          id: 'create-clash-1',
          name: 'create_meta_items',
          args: {
            items: [
              {
                kind: 'mission',
                title: 'Estudar Rust',
                date: '2026-12-10',
                scheduledTime: '19:30',
                durationMinutes: 60,
              },
            ],
            coalesceMacroBlocks: false,
          },
        },
      ],
    }),
    (input) => {
      const firstToolResp = input.previousSteps[0]?.toolResponses[0]?.response as {
        conflicts?: Array<{ title: string }>;
      };
      assert.equal(firstToolResp.conflicts?.length, 1);
      assert.equal(firstToolResp.conflicts?.[0].title, 'Daily Engineering');
      return {
        modelUsed: input.model,
        text: 'Criei Estudar Rust às 19:30, mas aviso que sobrepõe Daily Engineering (19:00–20:00).',
        toolCalls: [],
      };
    },
  ]);

  const conflictOut = await runOrionAgentLoop({
    conversationId: 'eval-conflict-thread',
    userPrompt: 'Cria missão Estudar Rust hoje às 19:30 por 60 min',
    referenceNow: '2026-12-10T18:00:00-03:00',
    timezone: 'America/Sao_Paulo',
    metaItems,
    calendarEvents,
    driver: conflictDriver,
  });
  assert.ok(
    conflictOut.executionAudit.warnings.some((w) =>
      w.includes('Daily Engineering')
    )
  );
});

test('Eval PR2-4 — read-only tool batches execute in parallel and preserve functionCall IDs', async () => {
  let activeInFlight = 0;
  let maxObservedConcurrency = 0;

  const parallelDriver = new ScriptedLLMDriver([
    (input) => ({
      modelUsed: input.model,
      toolCalls: [
        {
          id: 'call-cal-today',
          name: 'list_calendar_events',
          args: { scopes: ['today'] },
        },
        {
          id: 'call-cal-future',
          name: 'list_calendar_events',
          args: { scopes: ['future'] },
        },
      ],
    }),
    (input) => {
      const responses = input.previousSteps[0]?.toolResponses || [];
      assert.equal(responses.length, 2);
      assert.equal(responses[0].id, 'call-cal-today');
      assert.equal(responses[1].id, 'call-cal-future');
      return {
        modelUsed: input.model,
        text: 'Consultei sua agenda de hoje e dos próximos dias.',
        toolCalls: [],
      };
    },
  ]);

  await runOrionAgentLoop({
    conversationId: 'eval-parallel-thread',
    userPrompt: 'Quais eventos tenho hoje e nos próximos dias na agenda?',
    referenceNow: '2026-12-10T10:00:00-03:00',
    timezone: 'America/Sao_Paulo',
    calendarAdapter: {
      listEvents: async () => {
        activeInFlight += 1;
        maxObservedConcurrency = Math.max(maxObservedConcurrency, activeInFlight);
        await new Promise((resolve) => setTimeout(resolve, 35));
        activeInFlight -= 1;
        return [];
      },
    },
    driver: parallelDriver,
  });

  assert.equal(
    maxObservedConcurrency,
    2,
    'Expected two read-only tool calls in the same step to execute concurrently'
  );
});

test('Eval PR3-1 — multi-step self-healing recovers from typo via suggestedCandidates in update_meta_items', async () => {
  const selfHealDriver = new ScriptedLLMDriver([
    (input) => ({
      modelUsed: input.model,
      toolCalls: [
        {
          id: 'heal-step-1',
          name: 'update_meta_items',
          args: {
            updates: [
              {
                titleMatch: 'Revsar PR',
                newTime: '22:00',
              },
            ],
          },
        },
      ],
    }),
    (input) => {
      const resp1 = input.previousSteps[0]?.toolResponses[0]?.response as {
        errorCode?: string;
        suggestedCandidates?: Array<{ id: string; title: string }>;
        hint?: string;
      };
      assert.equal(resp1.errorCode, 'NO_MATCH_FOUND');
      assert.ok(resp1.suggestedCandidates && resp1.suggestedCandidates.length >= 1);
      assert.equal(resp1.suggestedCandidates[0].id, 'mission-pr-42');
      assert.ok(resp1.hint && resp1.hint.includes('mission-pr-42'));

      return {
        modelUsed: input.model,
        toolCalls: [
          {
            id: 'heal-step-2',
            name: 'update_meta_items',
            args: {
              updates: [
                {
                  targetId: resp1.suggestedCandidates[0].id,
                  newTime: '22:00',
                },
              ],
            },
          },
        ],
      };
    },
    (input) => ({
      modelUsed: input.model,
      text: 'Pronto! Reagendei Revisar PRs para hoje às 22:00.',
      toolCalls: [],
    }),
  ]);

  const out = await runOrionAgentLoop({
    conversationId: 'eval-self-heal-thread',
    userPrompt: 'Muda a missão Revsar PR para 22:00',
    referenceNow: '2026-12-10T18:00:00-03:00',
    timezone: 'America/Sao_Paulo',
    metaItems: [
      {
        id: 'mission-pr-42',
        kind: 'mission',
        title: 'Revisar PRs',
        date: '2026-12-10',
        scheduledTime: '19:00',
        durationMinutes: 40,
        completed: false,
      },
    ],
    driver: selfHealDriver,
  });

  assert.equal(out.executionAudit.metaSummary.updatedCount, 1);
  assert.equal(out.workingMetaItems[0].scheduledTime, '22:00');
  assert.equal(selfHealDriver.capturedInputs.length, 3);
});

test('Eval PR3-2 — invalid Zod tool args return structured INVALID_TOOL_ARGS error with issues and recovery hint', async () => {
  const zodRecoveryDriver = new ScriptedLLMDriver([
    (input) => ({
      modelUsed: input.model,
      toolCalls: [
        {
          id: 'bad-create-1',
          name: 'create_meta_items',
          args: {
            items: [],
          },
        },
      ],
    }),
    (input) => {
      const resp = input.previousSteps[0]?.toolResponses[0]?.response as {
        ok?: boolean;
        errorCode?: string;
        issues?: Array<{ path: string; message: string }>;
        hint?: string;
      };
      assert.equal(resp.ok, false);
      assert.equal(resp.errorCode, 'INVALID_TOOL_ARGS');
      assert.ok(Array.isArray(resp.issues) && resp.issues.length > 0);
      assert.ok(typeof resp.hint === 'string' && resp.hint.length > 10);

      return {
        modelUsed: input.model,
        toolCalls: [
          {
            id: 'fixed-create-2',
            name: 'create_meta_items',
            args: {
              items: [
                {
                  kind: 'mission',
                  title: 'Escrever testes de contrato',
                  scheduledTime: '20:00',
                  durationMinutes: 45,
                },
              ],
              coalesceMacroBlocks: false,
            },
          },
        ],
      };
    },
    (input) => ({
      modelUsed: input.model,
      text: 'Criei a missão Escrever testes de contrato às 20:00.',
      toolCalls: [],
    }),
  ]);

  const out = await runOrionAgentLoop({
    conversationId: 'eval-zod-recovery',
    userPrompt: 'Cria missão Escrever testes de contrato às 20:00',
    referenceNow: '2026-12-10T18:00:00-03:00',
    timezone: 'America/Sao_Paulo',
    driver: zodRecoveryDriver,
  });

  assert.equal(out.executionAudit.metaSummary.createdCount, 1);
  assert.equal(out.workingMetaItems[0].title, 'Escrever testes de contrato');
});

test('Eval PR3-3 — contextBuilder surfaces active-day conflicts and final step-budget convergence hint', () => {
  const anchor = buildTemporalAnchor('2026-12-10T14:00:00-03:00', 'America/Sao_Paulo');
  const instruction = buildOrionSystemInstruction({
    lane: 'plan_schedule',
    anchor,
    stepBudget: { currentStep: 4, maxSteps: 4 },
    metaItems: [
      {
        id: 'm-1',
        kind: 'mission',
        title: 'Build Orion',
        date: '2026-12-10',
        scheduledTime: '16:15',
        durationMinutes: 60,
        completed: false,
      },
    ],
    calendarEvents: [
      {
        id: 'ev-1',
        summary: 'Product Sync',
        date: '2026-12-10',
        startTime: '16:00',
        endTime: '17:00',
        startIso: '2026-12-10T16:00:00-03:00',
        endIso: '2026-12-10T17:00:00-03:00',
      },
    ],
  });

  assert.match(instruction, /CONFLITOS ATIVOS HOJE \(1\)/);
  assert.match(instruction, /"Build Orion" \(16:15–17:15\) × "Product Sync" \(16:00–17:00\)/);
  assert.match(instruction, /ORÇAMENTO DE PASSOS \(4\/4\)/);
  assert.match(instruction, /ÚLTIMO PASSO DE TOOLS/);
});

test('Eval PR3-4 — context-aware quick replies suppress redundant Calendar chip and surface overdue cleanup', async () => {
  const driver = new ScriptedLLMDriver([
    (input) => ({
      modelUsed: input.model,
      toolCalls: [
        {
          id: 'cm-1',
          name: 'create_meta_items',
          args: {
            items: [
              {
                kind: 'mission',
                title: 'Sessão Arquitetura',
                date: '2026-12-10',
                scheduledTime: '20:00',
                durationMinutes: 60,
              },
            ],
            coalesceMacroBlocks: false,
          },
        },
        {
          id: 'cc-1',
          name: 'create_calendar_events',
          args: {
            events: [
              {
                title: 'Sessão Arquitetura',
                date: '2026-12-10',
                startTime: '20:00',
                durationMinutes: 60,
              },
            ],
          },
        },
      ],
    }),
    (input) => ({
      modelUsed: input.model,
      text: 'Criei Sessão Arquitetura no META e no Google Calendar às 20:00.',
      toolCalls: [],
    }),
  ]);

  const loopOutput = await runOrionAgentLoop({
    conversationId: 'eval-quick-replies',
    userPrompt: 'Cria Sessão Arquitetura hoje às 20:00 no META e no Google Calendar',
    referenceNow: '2026-12-10T18:00:00-03:00',
    timezone: 'America/Sao_Paulo',
    metaItems: [
      {
        id: 'old-1',
        kind: 'mission',
        title: 'Pendência antiga',
        date: '2026-12-07',
        completed: false,
      },
    ],
    driver,
  });

  const adapted = adaptOrionLoopOutputToChatResponse({
    loopOutput,
    todayDate: '2026-12-10',
    googleConnected: true,
    userPrompt: 'Cria Sessão Arquitetura hoje às 20:00 no META e no Google Calendar',
    latencyMs: 110,
  });

  const chips = adapted.sugestoesRapidas as string[];
  assert.ok(!chips.includes('Espelhar no Google Calendar'));
  assert.ok(chips.includes('Reorganizar atrasadas'));
});


