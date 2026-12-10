import test from 'node:test';
import assert from 'node:assert/strict';
import {
  adaptOrionLoopOutputToChatResponse,
  runOrionAgentLoop,
} from '../../server/orion/agentLoop';
import { buildOrionSystemInstruction } from '../../server/orion/contextBuilder';
import { clearActiveProposal } from '../../server/orion/planStore';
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
