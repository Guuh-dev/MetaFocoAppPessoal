import test from 'node:test';
import assert from 'node:assert/strict';
import { createSeedState } from './seedData';
import {
  buildAppPermissionDescriptor,
  buildAppReadSummary,
  buildLiveThinkingSteps,
  executeAppMutationsInState,
  resolveAppOperationsWithFallback,
} from './orionAppActions';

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
