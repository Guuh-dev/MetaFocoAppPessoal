/**
 * P12 — META Finance Engine.
 * Uses integer minor units (cents) exclusively to eliminate floating-point drift.
 * Internal transfers never count as income or expense.
 * Projections are explicitly flagged as `forecast` or `simulated`, never guarantees.
 */

import express from 'express';
import { AtomicJsonStore } from '../persistence/jsonFileStore';

export type CurrencyCode = 'BRL' | 'USD' | 'EUR';
export type TransactionKind = 'income' | 'expense' | 'transfer';
export type RecordNature = 'real' | 'forecast' | 'simulated';
export type IncomeSourceTag =
  | 'personal'
  | 'work'
  | 'project'
  | 'recurring_revenue'
  | 'project_investment'
  | 'reinvestment'
  | 'reserve';

export type ProjectionScenario = 'conservative' | 'base' | 'aggressive';

export interface FinanceAccount {
  id: string;
  accountId: string;
  name: string;
  type: 'checking' | 'wallet' | 'savings' | 'investment' | 'credit_card';
  currency: CurrencyCode;
  openingBalanceCents: number;
  isReserve?: boolean;
}

export interface FinanceTransaction {
  id: string;
  accountId: string;
  walletId: string;
  toWalletId?: string;
  kind: TransactionKind;
  nature: RecordNature;
  amountCents: number; // Always positive integer minor units
  currency: CurrencyCode;
  date: string; // YYYY-MM-DD
  description: string;
  category: string;
  subcategory?: string;
  sourceTag?: IncomeSourceTag;
  tags?: string[];
  recurring?: { frequency: 'weekly' | 'monthly' | 'yearly'; active: boolean };
  installment?: { current: number; total: number; groupId: string };
  isSubscription?: boolean;
  settled: boolean;
}

export interface FinanceBudget {
  id: string;
  accountId: string;
  category: string;
  month: string; // YYYY-MM
  limitCents: number;
  alertThresholdRatio?: number; // default 0.8
}

export interface FinanceGoal {
  id: string;
  accountId: string;
  name: string;
  category:
    | 'equipment'
    | 'setup'
    | 'computer'
    | 'smartphone'
    | 'home_lab'
    | 'travel'
    | 'simulator'
    | 'reserve'
    | 'housing'
    | 'other';
  targetCents: number;
  savedCents: number;
  targetDate?: string; // YYYY-MM-DD
  priority: 'high' | 'medium' | 'low';
  monthlyContributionCents: number;
}

export function assertSafeCents(value: number, label = 'amountCents'): number {
  if (!Number.isInteger(value) || value < 0 || !Number.isSafeInteger(value)) {
    throw new Error(`Valor monetário inválido (${label}): deve ser inteiro não-negativo em centavos.`);
  }
  return value;
}

/** Deterministic integer-cents formatting (e.g. 12345 -> "R$ 123,45"). */
export function formatCents(cents: number, currency: CurrencyCode = 'BRL'): string {
  const safe = Number.isInteger(cents) ? cents : Math.round(cents);
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  const symbol = currency === 'BRL' ? 'R$' : currency === 'USD' ? '$' : '€';
  const wholeFormatted = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${symbol} ${wholeFormatted},${frac}`;
}

/** Generate installment transactions dividing cents deterministically (remainder goes to 1st installment). */
export function buildInstallments(params: {
  groupId: string;
  accountId: string;
  walletId: string;
  totalCents: number;
  installments: number;
  startDate: string; // YYYY-MM-DD
  description: string;
  category: string;
  sourceTag?: IncomeSourceTag;
}): FinanceTransaction[] {
  const total = assertSafeCents(params.totalCents, 'totalCents');
  const count = Math.max(1, Math.min(Math.trunc(params.installments), 120));
  const base = Math.floor(total / count);
  const remainder = total - base * count;
  const [y, m, d] = params.startDate.split('-').map(Number);

  const out: FinanceTransaction[] = [];
  for (let i = 0; i < count; i++) {
    const dt = new Date(Date.UTC(y, m - 1 + i, Math.min(d, 28)));
    const dateStr = dt.toISOString().slice(0, 10);
    out.push({
      id: `${params.groupId}_${i + 1}`,
      accountId: params.accountId,
      walletId: params.walletId,
      kind: 'expense',
      nature: i === 0 ? 'real' : 'forecast',
      amountCents: base + (i === 0 ? remainder : 0),
      currency: 'BRL',
      date: dateStr,
      description: `${params.description} (${i + 1}/${count})`,
      category: params.category,
      sourceTag: params.sourceTag ?? 'personal',
      installment: { current: i + 1, total: count, groupId: params.groupId },
      settled: i === 0,
    });
  }
  return out;
}

/** Compute wallet balances, consolidated cash flow, net worth, and budget alerts strictly isolated by accountId. */
export function computeFinanceSummary(params: {
  accountId: string;
  accounts: ReadonlyArray<FinanceAccount>;
  transactions: ReadonlyArray<FinanceTransaction>;
  budgets?: ReadonlyArray<FinanceBudget>;
  month?: string; // YYYY-MM
}) {
  const walletBalances = new Map<string, number>();
  let reserveCents = 0;
  let liabilitiesCents = 0;

  const userAccounts = params.accounts.filter((a) => a.accountId === params.accountId);
  for (const acc of userAccounts) {
    walletBalances.set(acc.id, acc.openingBalanceCents);
  }

  let realIncomeCents = 0;
  let realExpenseCents = 0;
  let forecastIncomeCents = 0;
  let forecastExpenseCents = 0;
  const spentByCategory = new Map<string, number>();
  const sourceTotals: Record<string, number> = {};
  const subscriptionMap = new Map<string, { description: string; amountCents: number; count: number }>();

  for (const tx of params.transactions) {
    if (tx.accountId !== params.accountId) continue;
    const amt = assertSafeCents(tx.amountCents, tx.id);
    const inMonth = !params.month || tx.date.startsWith(params.month);

    if (tx.kind === 'transfer') {
      // Internal transfers move balances between wallets WITHOUT inflating income or expense.
      if (tx.settled && tx.toWalletId) {
        walletBalances.set(tx.walletId, (walletBalances.get(tx.walletId) ?? 0) - amt);
        walletBalances.set(tx.toWalletId, (walletBalances.get(tx.toWalletId) ?? 0) + amt);
      }
      continue;
    }

    if (tx.settled && tx.nature === 'real') {
      const delta = tx.kind === 'income' ? amt : -amt;
      walletBalances.set(tx.walletId, (walletBalances.get(tx.walletId) ?? 0) + delta);
    }

    if (inMonth) {
      if (tx.nature === 'real') {
        if (tx.kind === 'income') realIncomeCents += amt;
        else {
          realExpenseCents += amt;
          spentByCategory.set(tx.category, (spentByCategory.get(tx.category) ?? 0) + amt);
        }
      } else if (tx.nature === 'forecast') {
        if (tx.kind === 'income') forecastIncomeCents += amt;
        else forecastExpenseCents += amt;
      }

      if (tx.sourceTag) {
        sourceTotals[tx.sourceTag] = (sourceTotals[tx.sourceTag] ?? 0) + (tx.kind === 'income' ? amt : -amt);
      }
    }

    if (tx.kind === 'expense' && (tx.isSubscription || tx.recurring?.active)) {
      const key = `${tx.description.toLowerCase().trim()}::${amt}`;
      const existing = subscriptionMap.get(key);
      if (existing) existing.count += 1;
      else subscriptionMap.set(key, { description: tx.description, amountCents: amt, count: 1 });
    }
  }

  let netWorthCents = 0;
  for (const acc of userAccounts) {
    const bal = walletBalances.get(acc.id) ?? 0;
    netWorthCents += bal;
    if (acc.isReserve && bal > 0) reserveCents += bal;
    if (acc.type === 'credit_card' && bal < 0) liabilitiesCents += Math.abs(bal);
  }

  const budgetAlerts = (params.budgets ?? [])
    .filter((b) => b.accountId === params.accountId && (!params.month || b.month === params.month))
    .map((b) => {
      const spentCents = spentByCategory.get(b.category) ?? 0;
      const ratio = b.limitCents > 0 ? spentCents / b.limitCents : 0;
      const threshold = b.alertThresholdRatio ?? 0.8;
      return {
        budgetId: b.id,
        category: b.category,
        limitCents: b.limitCents,
        spentCents,
        utilizationRatio: Number(ratio.toFixed(4)),
        status: ratio >= 1 ? 'exceeded' : ratio >= threshold ? 'warning' : 'ok',
      };
    });

  return {
    accountId: params.accountId,
    month: params.month ?? 'all',
    currency: 'BRL' as CurrencyCode,
    netWorthCents,
    reserveCents,
    liabilitiesCents,
    realCashFlow: {
      incomeCents: realIncomeCents,
      expenseCents: realExpenseCents,
      netCents: realIncomeCents - realExpenseCents,
      nature: 'real' as RecordNature,
    },
    forecastCashFlow: {
      incomeCents: forecastIncomeCents,
      expenseCents: forecastExpenseCents,
      netCents: forecastIncomeCents - forecastExpenseCents,
      nature: 'forecast' as RecordNature,
    },
    sourceTotals,
    budgetAlerts,
    recurringSubscriptions: Array.from(subscriptionMap.values()),
    walletBalances: Object.fromEntries(walletBalances.entries()),
  };
}

const SCENARIO_MONTHLY_RATE: Record<ProjectionScenario, number> = {
  conservative: 0.004, // ~4.9% a.a.
  base: 0.007,         // ~8.7% a.a.
  aggressive: 0.011,   // ~14.0% a.a.
};

/** Deterministic goal & net-worth simulation across conservative/base/aggressive scenarios. */
export function simulateGoalProjection(params: {
  goal: FinanceGoal;
  months: number;
  scenario: ProjectionScenario;
}) {
  const months = Math.max(1, Math.min(Math.trunc(params.months), 240));
  const rate = SCENARIO_MONTHLY_RATE[params.scenario];
  let balance = assertSafeCents(params.goal.savedCents, 'savedCents');
  const contribution = assertSafeCents(params.goal.monthlyContributionCents, 'monthlyContributionCents');
  const target = assertSafeCents(params.goal.targetCents, 'targetCents');

  let monthsToTarget: number | null = balance >= target ? 0 : null;
  const series: Array<{ month: number; balanceCents: number }> = [];

  for (let m = 1; m <= months; m++) {
    balance = Math.round(balance * (1 + rate)) + contribution;
    series.push({ month: m, balanceCents: balance });
    if (monthsToTarget === null && balance >= target) {
      monthsToTarget = m;
    }
  }

  return {
    goalId: params.goal.id,
    goalName: params.goal.name,
    scenario: params.scenario,
    nature: 'simulated' as RecordNature,
    disclaimer: 'Simulação determinística para planejamento; não representa garantia de retorno.',
    targetCents: target,
    finalBalanceCents: balance,
    reached: balance >= target,
    monthsToTarget,
    series,
  };
}

export function exportTransactionsCsv(transactions: ReadonlyArray<FinanceTransaction>): string {
  const escape = (s: string) => `"${String(s ?? '').replace(/"/g, '""')}"`;
  const header = 'id,date,kind,nature,category,description,amountCents,currency,settled';
  const rows = transactions.map((t) =>
    [t.id, t.date, t.kind, t.nature, escape(t.category), escape(t.description), t.amountCents, t.currency, t.settled].join(','),
  );
  return [header, ...rows].join('\n');
}

export function createFinanceRouter(dataDir?: string): express.Router {
  const router = express.Router();
  const store = new AtomicJsonStore<{
    accounts: FinanceAccount[];
    transactions: FinanceTransaction[];
    budgets: FinanceBudget[];
  }>('meta-finance.json', () => ({ accounts: [], transactions: [], budgets: [] }), dataDir);

  router.get('/summary', (req, res) => {
    const accountId = typeof req.query.accountId === 'string' ? req.query.accountId : 'owner';
    const month = typeof req.query.month === 'string' ? req.query.month : undefined;
    const state = store.read();
    res.json({
      ok: true,
      summary: computeFinanceSummary({
        accountId,
        accounts: state.accounts,
        transactions: state.transactions,
        budgets: state.budgets,
        month,
      }),
      transactions: state.transactions.filter((t) => t.accountId === accountId),
    });
  });

  router.post('/transactions', (req, res) => {
    try {
      const body = req.body as Partial<FinanceTransaction>;
      const amountCents = assertSafeCents(Number(body.amountCents));
      const tx: FinanceTransaction = {
        id: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        accountId: typeof body.accountId === 'string' ? body.accountId : 'owner',
        walletId: typeof body.walletId === 'string' ? body.walletId : 'main',
        toWalletId: typeof body.toWalletId === 'string' ? body.toWalletId : undefined,
        kind: body.kind === 'income' || body.kind === 'transfer' ? body.kind : 'expense',
        nature: body.nature === 'forecast' || body.nature === 'simulated' ? body.nature : 'real',
        amountCents,
        currency: body.currency === 'USD' || body.currency === 'EUR' ? body.currency : 'BRL',
        date: typeof body.date === 'string' ? body.date : new Date().toISOString().slice(0, 10),
        description: typeof body.description === 'string' ? body.description.slice(0, 140) : 'Lançamento',
        category: typeof body.category === 'string' ? body.category.slice(0, 60) : 'Geral',
        sourceTag: body.sourceTag,
        isSubscription: Boolean(body.isSubscription),
        settled: body.settled !== false,
      };
      store.update((d) => { d.transactions.push(tx); });
      return res.status(201).json({ ok: true, transaction: tx });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'invalid_transaction' });
    }
  });

  router.post('/goals/simulate', (req, res) => {
    try {
      const goal = req.body?.goal as FinanceGoal;
      const months = Number(req.body?.months ?? 12);
      const scenario: ProjectionScenario =
        req.body?.scenario === 'conservative' || req.body?.scenario === 'aggressive'
          ? req.body.scenario
          : 'base';
      return res.json({ ok: true, projection: simulateGoalProjection({ goal, months, scenario }) });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'invalid_simulation' });
    }
  });

  router.get('/export', (req, res) => {
    const accountId = typeof req.query.accountId === 'string' ? req.query.accountId : 'owner';
    const format = req.query.format === 'csv' ? 'csv' : 'json';
    const scoped = store.read().transactions.filter((t) => t.accountId === accountId);
    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      return res.send(exportTransactionsCsv(scoped));
    }
    return res.json({ ok: true, transactions: scoped });
  });

  return router;
}
