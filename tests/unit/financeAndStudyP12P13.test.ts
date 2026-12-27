import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  assertSafeCents,
  buildInstallments,
  computeFinanceSummary,
  exportTransactionsCsv,
  formatCents,
  simulateGoalProjection,
  type FinanceAccount,
  type FinanceTransaction,
} from '../../server/finance/financeEngine';
import {
  computeRetentionStats,
  computeSubjectGrade,
  detectStudyConflicts,
  reviewFlashcardSm2,
  type Flashcard,
} from '../../server/study/studyEngine';

describe('P12 — META Finance Engine', () => {
  it('enforces integer cents and formats BRL cleanly without float drift', () => {
    assert.equal(assertSafeCents(12345), 12345);
    assert.throws(() => assertSafeCents(12.34));
    assert.throws(() => assertSafeCents(-100));
    assert.equal(formatCents(123456, 'BRL'), 'R$ 1.234,56');
    assert.equal(formatCents(-5000, 'BRL'), '-R$ 50,00');
  });

  it('splits installments deterministically with remainder on 1st installment', () => {
    const parts = buildInstallments({
      groupId: 'grp_1',
      accountId: 'acc_1',
      walletId: 'w_main',
      totalCents: 10000,
      installments: 3,
      startDate: '2026-12-01',
      description: 'Notebook',
      category: 'Equipamentos',
    });
    assert.equal(parts.length, 3);
    assert.equal(parts[0].amountCents, 3334);
    assert.equal(parts[1].amountCents, 3333);
    assert.equal(parts[2].amountCents, 3333);
    assert.equal(
      parts.reduce((acc, p) => acc + p.amountCents, 0),
      10000,
    );
    assert.equal(parts[0].nature, 'real');
    assert.equal(parts[1].nature, 'forecast');
  });

  it('excludes internal transfers from income/expense while moving wallet balances and isolates accounts', () => {
    const accounts: FinanceAccount[] = [
      { id: 'w_check', accountId: 'acc_1', name: 'Conta', type: 'checking', currency: 'BRL', openingBalanceCents: 100000 },
      { id: 'w_res', accountId: 'acc_1', name: 'Reserva', type: 'savings', currency: 'BRL', openingBalanceCents: 50000, isReserve: true },
      { id: 'w_other', accountId: 'acc_2', name: 'Outra', type: 'checking', currency: 'BRL', openingBalanceCents: 999999 },
    ];
    const txs: FinanceTransaction[] = [
      {
        id: 't1', accountId: 'acc_1', walletId: 'w_check', kind: 'income', nature: 'real',
        amountCents: 300000, currency: 'BRL', date: '2026-12-05', description: 'Salário', category: 'Renda', sourceTag: 'work', settled: true,
      },
      {
        id: 't2', accountId: 'acc_1', walletId: 'w_check', toWalletId: 'w_res', kind: 'transfer', nature: 'real',
        amountCents: 100000, currency: 'BRL', date: '2026-12-06', description: 'Aporte reserva', category: 'Transferência', settled: true,
      },
      {
        id: 't3', accountId: 'acc_1', walletId: 'w_check', kind: 'expense', nature: 'real',
        amountCents: 9000, currency: 'BRL', date: '2026-12-07', description: 'Cloud', category: 'Assinaturas', isSubscription: true, settled: true,
      },
      {
        id: 't4', accountId: 'acc_1', walletId: 'w_check', kind: 'expense', nature: 'forecast',
        amountCents: 20000, currency: 'BRL', date: '2026-12-20', description: 'Conta prevista', category: 'Contas', settled: false,
      },
      {
        id: 't_other', accountId: 'acc_2', walletId: 'w_other', kind: 'income', nature: 'real',
        amountCents: 500000, currency: 'BRL', date: '2026-12-01', description: 'Outro usuário', category: 'Renda', settled: true,
      },
    ];

    const summary = computeFinanceSummary({
      accountId: 'acc_1',
      accounts,
      transactions: txs,
      budgets: [{ id: 'b1', accountId: 'acc_1', category: 'Assinaturas', month: '2026-12', limitCents: 10000 }],
      month: '2026-12',
    });

    assert.equal(summary.realCashFlow.incomeCents, 300000);
    assert.equal(summary.realCashFlow.expenseCents, 9000);
    assert.equal(summary.forecastCashFlow.expenseCents, 20000);
    assert.equal(summary.walletBalances.w_check, 291000);
    assert.equal(summary.walletBalances.w_res, 150000);
    assert.equal(summary.netWorthCents, 441000);
    assert.equal(summary.reserveCents, 150000);
    assert.equal(summary.budgetAlerts[0].status, 'warning');
    assert.equal(summary.recurringSubscriptions.length, 1);

    const csv = exportTransactionsCsv([txs[0]]);
    assert.ok(csv.includes('amountCents'));
    assert.ok(csv.includes('300000'));
  });

  it('simulates goals across conservative, base, and aggressive scenarios marked as simulated', () => {
    const goal = {
      id: 'g1',
      accountId: 'acc_1',
      name: 'Setup Home Lab',
      category: 'home_lab' as const,
      targetCents: 500000,
      savedCents: 100000,
      priority: 'high' as const,
      monthlyContributionCents: 50000,
    };
    const cons = simulateGoalProjection({ goal, months: 12, scenario: 'conservative' });
    const aggr = simulateGoalProjection({ goal, months: 12, scenario: 'aggressive' });
    assert.equal(cons.nature, 'simulated');
    assert.ok(aggr.finalBalanceCents > cons.finalBalanceCents);
    assert.equal(aggr.reached, true);
    assert.ok(aggr.monthsToTarget !== null);
  });
});

describe('P13 — META Study Engine', () => {
  it('supports weighted, arithmetic, and sum grade policies', () => {
    const entries = [
      { id: 'e1', label: 'P1', score: 8, weight: 2 },
      { id: 'e2', label: 'P2', score: 5, weight: 1 },
    ];
    assert.deepEqual(computeSubjectGrade([], 'weighted_average'), { average: null, status: 'no_data', totalWeight: 0 });
    assert.equal(computeSubjectGrade(entries, 'weighted_average', 6).average, 7);
    assert.equal(computeSubjectGrade(entries, 'weighted_average', 6).status, 'approved');
    assert.equal(computeSubjectGrade(entries, 'arithmetic_average', 7).status, 'at_risk');
    assert.equal(computeSubjectGrade(entries, 'sum_points', 12).average, 13);
  });

  it('applies deterministic SM-2 spaced repetition and reports honest retention stats', () => {
    const nowMs = Date.parse('2026-12-20T12:00:00.000Z');
    const card: Flashcard = {
      id: 'c1',
      accountId: 'acc_1',
      subjectId: 's1',
      deck: 'IA',
      front: 'O que é overfitting?',
      back: 'Quando o modelo memoriza o treino e perde generalização.',
      intervalDays: 0,
      easeFactor: 2.5,
      repetitions: 0,
      lapses: 0,
      nextReviewAt: new Date(nowMs - 1000).toISOString(),
    };

    // Before any review, retentionRate must be null (no invented metric)
    assert.equal(computeRetentionStats([card], 'acc_1', nowMs).retentionRate, null);

    const r1 = reviewFlashcardSm2(card, 4, nowMs);
    assert.equal(r1.repetitions, 1);
    assert.equal(r1.intervalDays, 1);

    const r2 = reviewFlashcardSm2(r1, 5, nowMs + 86_400_000);
    assert.equal(r2.repetitions, 2);
    assert.equal(r2.intervalDays, 6);

    const failed = reviewFlashcardSm2(r2, 1, nowMs + 2 * 86_400_000);
    assert.equal(failed.repetitions, 0);
    assert.equal(failed.intervalDays, 1);
    assert.equal(failed.lapses, 1);

    const stats = computeRetentionStats([r2, failed], 'acc_1', nowMs);
    assert.equal(stats.reviewedCards, 2);
    assert.equal(stats.retentionRate, 0.5);
    assert.deepEqual(stats.weakCardIds, ['c1']);
  });

  it('detects schedule conflicts to protect rest and prevent double-booking', () => {
    const conflicts = detectStudyConflicts(
      { date: '2026-12-20', startMinute: 19 * 60, endMinute: 21 * 60 },
      [
        { id: 'aula_1', date: '2026-12-20', startMinute: 20 * 60, endMinute: 22 * 60 },
        { id: 'manha', date: '2026-12-20', startMinute: 8 * 60, endMinute: 10 * 60 },
      ],
    );
    assert.deepEqual(conflicts, ['aula_1']);
    assert.throws(() => detectStudyConflicts({ date: '2026-12-20', startMinute: 600, endMinute: 500 }, []));
  });
});
