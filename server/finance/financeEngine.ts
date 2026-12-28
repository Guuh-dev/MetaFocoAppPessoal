/**
 * P12 — META Finance Engine.
 * Uses integer minor units (cents) exclusively to eliminate floating-point drift.
 * Internal transfers never count as income or expense.
 * Projections are explicitly flagged as `forecast` or `simulated`, never guarantees.
 */

import express from 'express';
import { resolveAuthenticatedAccountId } from '../auth/requestAccount';
import {
  createDomainStateAccessor,
  mapDomainRouteError,
  normalizeDomainRouterOptions,
  type DomainRouterInput,
} from '../persistence/v3UnifiedApiBridge';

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

export interface FinanceStoreState {
  accounts: FinanceAccount[];
  transactions: FinanceTransaction[];
  budgets: FinanceBudget[];
  goals: FinanceGoal[];
}

const VALID_ACCOUNT_TYPES = new Set<FinanceAccount['type']>([
  'checking',
  'wallet',
  'savings',
  'investment',
  'credit_card',
]);

const VALID_GOAL_CATEGORIES = new Set<FinanceGoal['category']>([
  'equipment',
  'setup',
  'computer',
  'smartphone',
  'home_lab',
  'travel',
  'simulator',
  'reserve',
  'housing',
  'other',
]);

export function createFinanceRouter(options?: DomainRouterInput): express.Router {
  const router = express.Router();
  const opts = normalizeDomainRouterOptions(options);
  const accessor = createDomainStateAccessor<FinanceStoreState>(
    'finance',
    'meta-finance.json',
    () => ({ accounts: [], transactions: [], budgets: [], goals: [] }),
    opts,
  );

  router.get('/summary', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    const month = typeof req.query.month === 'string' ? req.query.month : undefined;
    try {
      const state = await accessor.load(accountId);
      return res.json({
        ok: true,
        summary: computeFinanceSummary({
          accountId,
          accounts: state.accounts,
          transactions: state.transactions,
          budgets: state.budgets,
          month,
        }),
        accounts: state.accounts.filter((a) => a.accountId === accountId),
        transactions: state.transactions.filter((t) => t.accountId === accountId),
        budgets: state.budgets.filter((b) => b.accountId === accountId),
        goals: state.goals.filter((g) => g.accountId === accountId),
      });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.post('/transactions', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    const body = (req.body ?? {}) as Partial<FinanceTransaction>;
    let amountCents: number;
    try {
      amountCents = assertSafeCents(Number(body.amountCents));
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'invalid_transaction' });
    }
    const tx: FinanceTransaction = {
      id: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      accountId,
      walletId: typeof body.walletId === 'string' && body.walletId.trim() ? body.walletId.trim() : 'main',
      toWalletId: typeof body.toWalletId === 'string' && body.toWalletId.trim() ? body.toWalletId.trim() : undefined,
      kind: body.kind === 'income' || body.kind === 'transfer' ? body.kind : 'expense',
      nature: body.nature === 'forecast' || body.nature === 'simulated' ? body.nature : 'real',
      amountCents,
      currency: body.currency === 'USD' || body.currency === 'EUR' ? body.currency : 'BRL',
      date: typeof body.date === 'string' && body.date.trim() ? body.date.trim() : new Date().toISOString().slice(0, 10),
      description: typeof body.description === 'string' ? body.description.slice(0, 140) : 'Lançamento',
      category: typeof body.category === 'string' ? body.category.slice(0, 60) : 'Geral',
      subcategory: typeof body.subcategory === 'string' ? body.subcategory.slice(0, 60) : undefined,
      sourceTag: body.sourceTag,
      tags: Array.isArray(body.tags) ? body.tags.map(String).slice(0, 12) : undefined,
      isSubscription: Boolean(body.isSubscription),
      settled: body.settled !== false,
    };
    try {
      await accessor.mutate(accountId, (d) => {
        d.transactions.push(tx);
      });
      return res.status(201).json({ ok: true, transaction: tx });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.patch('/transactions/:id', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    const body = (req.body ?? {}) as Partial<FinanceTransaction>;
    let validatedAmount: number | undefined;
    if (body.amountCents !== undefined) {
      try {
        validatedAmount = assertSafeCents(Number(body.amountCents));
      } catch (err) {
        return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'invalid_amount' });
      }
    }
    try {
      const { result: updated } = await accessor.mutate(accountId, (d) => {
        const target = d.transactions.find((t) => t.id === req.params.id && t.accountId === accountId);
        if (!target) return null;
        if (validatedAmount !== undefined) target.amountCents = validatedAmount;
        if (typeof body.walletId === 'string' && body.walletId.trim()) target.walletId = body.walletId.trim();
        if (body.toWalletId !== undefined) {
          target.toWalletId = typeof body.toWalletId === 'string' && body.toWalletId.trim() ? body.toWalletId.trim() : undefined;
        }
        if (body.kind === 'income' || body.kind === 'expense' || body.kind === 'transfer') target.kind = body.kind;
        if (body.nature === 'real' || body.nature === 'forecast' || body.nature === 'simulated') target.nature = body.nature;
        if (body.currency === 'BRL' || body.currency === 'USD' || body.currency === 'EUR') target.currency = body.currency;
        if (typeof body.date === 'string' && body.date.trim()) target.date = body.date.trim();
        if (typeof body.description === 'string') target.description = body.description.slice(0, 140);
        if (typeof body.category === 'string') target.category = body.category.slice(0, 60);
        if (typeof body.subcategory === 'string') target.subcategory = body.subcategory.slice(0, 60);
        if (body.sourceTag !== undefined) target.sourceTag = body.sourceTag;
        if (Array.isArray(body.tags)) target.tags = body.tags.map(String).slice(0, 12);
        if (typeof body.isSubscription === 'boolean') target.isSubscription = body.isSubscription;
        if (typeof body.settled === 'boolean') target.settled = body.settled;
        return { ...target };
      });
      if (!updated) return res.status(404).json({ ok: false, error: 'transaction_not_found' });
      return res.json({ ok: true, transaction: updated });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.delete('/transactions/:id', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    try {
      const { result: deleted } = await accessor.mutate(accountId, (d) => {
        const before = d.transactions.length;
        d.transactions = d.transactions.filter((t) => !(t.id === req.params.id && t.accountId === accountId));
        return d.transactions.length < before;
      });
      if (!deleted) return res.status(404).json({ ok: false, error: 'transaction_not_found' });
      return res.json({ ok: true, deletedId: req.params.id });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.post('/accounts', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    const body = (req.body ?? {}) as Partial<FinanceAccount>;
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) return res.status(400).json({ ok: false, error: 'name is required' });
    const openingRaw = Number(body.openingBalanceCents ?? 0);
    if (!Number.isInteger(openingRaw) || !Number.isSafeInteger(openingRaw)) {
      return res.status(400).json({ ok: false, error: 'openingBalanceCents deve ser um inteiro seguro em centavos.' });
    }
    const account: FinanceAccount = {
      id: typeof body.id === 'string' && body.id.trim()
        ? body.id.trim().slice(0, 64)
        : `acc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      accountId,
      name: name.slice(0, 80),
      type: body.type && VALID_ACCOUNT_TYPES.has(body.type) ? body.type : 'checking',
      currency: body.currency === 'USD' || body.currency === 'EUR' ? body.currency : 'BRL',
      openingBalanceCents: openingRaw,
      isReserve: Boolean(body.isReserve),
    };
    try {
      await accessor.mutate(accountId, (d) => {
        d.accounts.push(account);
      });
      return res.status(201).json({ ok: true, account });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.post('/budgets', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    const body = (req.body ?? {}) as Partial<FinanceBudget>;
    const category = typeof body.category === 'string' ? body.category.trim() : '';
    if (!category) return res.status(400).json({ ok: false, error: 'category is required' });
    let limitCents: number;
    try {
      limitCents = assertSafeCents(Number(body.limitCents), 'limitCents');
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'invalid_budget' });
    }
    const thresholdRaw = body.alertThresholdRatio !== undefined ? Number(body.alertThresholdRatio) : 0.8;
    const alertThresholdRatio = Number.isFinite(thresholdRaw)
      ? Math.max(0.1, Math.min(1, thresholdRaw))
      : 0.8;
    const budget: FinanceBudget = {
      id: `bdg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      accountId,
      category: category.slice(0, 60),
      month: typeof body.month === 'string' && body.month.trim() ? body.month.trim().slice(0, 7) : new Date().toISOString().slice(0, 7),
      limitCents,
      alertThresholdRatio,
    };
    try {
      await accessor.mutate(accountId, (d) => {
        d.budgets.push(budget);
      });
      return res.status(201).json({ ok: true, budget });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.post('/goals', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    const body = (req.body ?? {}) as Partial<FinanceGoal>;
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) return res.status(400).json({ ok: false, error: 'name is required' });
    let targetCents: number;
    let savedCents: number;
    let monthlyContributionCents: number;
    try {
      targetCents = assertSafeCents(Number(body.targetCents), 'targetCents');
      savedCents = assertSafeCents(Number(body.savedCents ?? 0), 'savedCents');
      monthlyContributionCents = assertSafeCents(
        Number(body.monthlyContributionCents ?? 0),
        'monthlyContributionCents',
      );
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'invalid_goal' });
    }
    const goal: FinanceGoal = {
      id: `fg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      accountId,
      name: name.slice(0, 100),
      category: body.category && VALID_GOAL_CATEGORIES.has(body.category) ? body.category : 'other',
      targetCents,
      savedCents,
      targetDate: typeof body.targetDate === 'string' ? body.targetDate : undefined,
      priority: body.priority === 'high' || body.priority === 'low' ? body.priority : 'medium',
      monthlyContributionCents,
    };
    try {
      await accessor.mutate(accountId, (d) => {
        d.goals.push(goal);
      });
      return res.status(201).json({ ok: true, goal });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.post('/goals/simulate', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    try {
      let goal = req.body?.goal as FinanceGoal | undefined;
      if (!goal && typeof req.body?.goalId === 'string') {
        const state = await accessor.load(accountId);
        goal = state.goals.find((g) => g.id === req.body.goalId && g.accountId === accountId);
        if (!goal) {
          return res.status(404).json({ ok: false, error: 'goal_not_found' });
        }
      }
      if (!goal) {
        return res.status(400).json({ ok: false, error: 'goal or goalId is required' });
      }
      const months = Number(req.body?.months ?? 12);
      const scenario: ProjectionScenario =
        req.body?.scenario === 'conservative' || req.body?.scenario === 'aggressive'
          ? req.body.scenario
          : 'base';
      return res.json({ ok: true, projection: simulateGoalProjection({ goal, months, scenario }) });
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Valor monetário inválido')) {
        return res.status(400).json({ ok: false, error: err.message });
      }
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.get('/export', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    const format = req.query.format === 'csv' ? 'csv' : 'json';
    try {
      const state = await accessor.load(accountId);
      const scoped = state.transactions.filter((t) => t.accountId === accountId);
      if (format === 'csv') {
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        return res.send(exportTransactionsCsv(scoped));
      }
      return res.json({ ok: true, transactions: scoped });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  return router;
}
