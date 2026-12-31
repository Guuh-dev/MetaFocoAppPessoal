import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Download,
  Edit3,
  PiggyBank,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Wallet,
} from 'lucide-react';
import { AnimatedProgressBar } from '../DesignSystem';
import { META_EASE, ORION_SPRING_SPATIAL, SPRING_SNAPPY } from '../MotionPrimitives';
import {
  createFinanceAccount,
  createFinanceBudget,
  createFinanceGoal,
  createFinanceTransaction,
  deleteFinanceTransaction,
  exportFinanceCsv,
  type FinanceAccount,
  type FinanceBudget,
  type FinanceGoal,
  type FinanceGoalProjection,
  type FinanceSummary,
  type FinanceTransaction,
  formatApiError,
  formatCurrencyCents,
  formatShortDatePt,
  getFinanceSummary,
  getTodayIsoDate,
  parseCurrencyToCents,
  pluralizePt,
  type ProjectionScenario,
  simulateFinanceGoal,
  type TransactionKind,
  updateFinanceTransaction,
} from '../../services/v3ApiClient';
import {
  type SpaceWorkspaceProps,
  WorkspaceEmptyState,
  WorkspaceErrorBanner,
  WorkspaceLoadingState,
  WorkspaceShell,
  workspaceInputStyle,
} from './WorkspaceShell';

type FinanceTab = 'overview' | 'transactions' | 'budgets' | 'goals';
type FinancePeriod = '7D' | '30D' | '90D' | 'ALL';
type FinanceSheetMode = 'transaction' | 'account' | 'budget' | 'goal';

const PERIOD_OPTIONS: Array<{ id: FinancePeriod; label: string; days: number | null }> = [
  { id: '7D', label: '7D', days: 7 },
  { id: '30D', label: '30D', days: 30 },
  { id: '90D', label: '90D', days: 90 },
  { id: 'ALL', label: 'Tudo', days: null },
];

const ACCOUNT_TYPE_LABELS: Record<FinanceAccount['type'], string> = {
  checking: 'Conta corrente',
  wallet: 'Carteira',
  savings: 'Poupança',
  investment: 'Investimentos',
  credit_card: 'Cartão de crédito',
};

const GOAL_CATEGORY_LABELS: Record<FinanceGoal['category'], string> = {
  reserve: 'Reserva de emergência',
  equipment: 'Equipamento',
  setup: 'Setup de trabalho',
  computer: 'Computador',
  smartphone: 'Smartphone',
  home_lab: 'Laboratório pessoal',
  travel: 'Viagem',
  simulator: 'Simulador',
  housing: 'Moradia',
  other: 'Outro objetivo',
};

const SCENARIO_LABELS: Record<ProjectionScenario, string> = {
  conservative: 'Conservador',
  base: 'Base',
  aggressive: 'Arrojado',
};

const DEFAULT_WALLETS = [
  { id: 'main', name: 'Conta principal' },
  { id: 'reserve', name: 'Reserva' },
];

function formatCompactCurrency(cents: number, currency: 'BRL' | 'USD' | 'EUR' = 'BRL'): string {
  const symbol = currency === 'BRL' ? 'R$' : currency === 'USD' ? 'US$' : '€';
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents) / 100;
  if (abs === 0) return `${symbol} 0`;
  if (abs >= 1_000_000) return `${sign}${symbol} ${(abs / 1_000_000).toFixed(1).replace('.', ',')}M`;
  if (abs >= 1_000) {
    const k = abs / 1_000;
    return `${sign}${symbol} ${(k >= 10 ? Math.round(k) : Number(k.toFixed(1))).toString().replace('.', ',')}k`;
  }
  return `${sign}${symbol} ${Math.round(abs)}`;
}

export const FinanceWorkspace: React.FC<SpaceWorkspaceProps> = ({
  onBack,
  onClose,
  onSelectSpace,
  favoriteSpaces,
  onToggleFavorite,
}) => {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const [activeTab, setActiveTab] = useState<FinanceTab>('overview');
  const [period, setPeriod] = useState<FinancePeriod>('30D');
  const [activeChartIdx, setActiveChartIdx] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [summary, setSummary] = useState<FinanceSummary | null>(null);
  const [transactions, setTransactions] = useState<FinanceTransaction[]>([]);
  const [accounts, setAccounts] = useState<FinanceAccount[]>([]);
  const [budgets, setBudgets] = useState<FinanceBudget[]>([]);
  const [goals, setGoals] = useState<FinanceGoal[]>([]);

  // Search & filter
  const [searchQuery, setSearchQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | TransactionKind>('all');
  const [categoryFilter, setCategoryFilter] = useState('all');

  // Sheet state
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetMode, setSheetMode] = useState<FinanceSheetMode>('transaction');
  const [editingTxId, setEditingTxId] = useState<string | null>(null);

  // Transaction form
  const [txKind, setTxKind] = useState<TransactionKind>('expense');
  const [txDescription, setTxDescription] = useState('');
  const [txAmount, setTxAmount] = useState('');
  const [txCategory, setTxCategory] = useState('Geral');
  const [txDate, setTxDate] = useState(getTodayIsoDate());
  const [txWalletId, setTxWalletId] = useState('main');
  const [txToWalletId, setTxToWalletId] = useState('reserve');
  const [txIsSubscription, setTxIsSubscription] = useState(false);

  // Account form
  const [accName, setAccName] = useState('');
  const [accType, setAccType] = useState<FinanceAccount['type']>('checking');
  const [accOpening, setAccOpening] = useState('0,00');
  const [accIsReserve, setAccIsReserve] = useState(false);

  // Budget form
  const [budgetCategory, setBudgetCategory] = useState('');
  const [budgetMonth, setBudgetMonth] = useState(() => getTodayIsoDate().slice(0, 7));
  const [budgetLimit, setBudgetLimit] = useState('');

  // Goal form + simulation
  const [goalName, setGoalName] = useState('');
  const [goalCategory, setGoalCategory] = useState<FinanceGoal['category']>('reserve');
  const [goalTarget, setGoalTarget] = useState('');
  const [goalSaved, setGoalSaved] = useState('0,00');
  const [goalMonthly, setGoalMonthly] = useState('');
  const [simScenario, setSimScenario] = useState<ProjectionScenario>('base');
  const [simMonths, setSimMonths] = useState(12);
  const [projection, setProjection] = useState<FinanceGoalProjection | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getFinanceSummary();
      setSummary(res.summary);
      setTransactions(res.transactions ?? []);
      setAccounts(res.accounts ?? []);
      setBudgets(res.budgets ?? []);
      setGoals(res.goals ?? []);
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível carregar os dados financeiros.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const walletOptions = useMemo(() => {
    if (accounts.length > 0) {
      return accounts.map((a) => ({ id: a.id, name: a.name }));
    }
    return DEFAULT_WALLETS;
  }, [accounts]);

  const walletNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const w of walletOptions) map.set(w.id, w.name);
    map.set('main', map.get('main') ?? 'Conta principal');
    map.set('reserve', map.get('reserve') ?? 'Reserva');
    return map;
  }, [walletOptions]);

  const periodTransactions = useMemo(() => {
    const option = PERIOD_OPTIONS.find((p) => p.id === period);
    const sorted = [...transactions].sort((a, b) => b.date.localeCompare(a.date));
    if (!option?.days) return sorted;
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - (option.days - 1));
    const cutoffIso = cutoff.toISOString().slice(0, 10);
    return sorted.filter((t) => t.date >= cutoffIso);
  }, [transactions, period]);

  const periodTotals = useMemo(() => {
    let income = 0;
    let expense = 0;
    for (const tx of periodTransactions) {
      if (tx.nature !== 'real') continue;
      if (tx.kind === 'income') income += tx.amountCents;
      else if (tx.kind === 'expense') expense += tx.amountCents;
    }
    return { income, expense, net: income - expense };
  }, [periodTransactions]);

  // Real chart series grouped by date (exclusively from recorded transactions)
  const chartSeries = useMemo(() => {
    const realTxs = periodTransactions.filter(
      (t) => t.nature === 'real' && (t.kind === 'income' || t.kind === 'expense'),
    );
    if (realTxs.length === 0) return [];
    const byDate = new Map<string, { date: string; income: number; expense: number }>();
    for (const tx of realTxs) {
      const current = byDate.get(tx.date) ?? { date: tx.date, income: 0, expense: 0 };
      if (tx.kind === 'income') current.income += tx.amountCents;
      else current.expense += tx.amountCents;
      byDate.set(tx.date, current);
    }
    const ordered = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
    let runningNet = 0;
    return ordered.slice(-14).map((point) => {
      runningNet += point.income - point.expense;
      return { ...point, cumulativeNet: runningNet };
    });
  }, [periodTransactions]);

  // Real expense breakdown by category (strictly from recorded expenses — zero invented data)
  const expenseCategoryBreakdown = useMemo(() => {
    const realExpenses = periodTransactions.filter(
      (t) => t.nature === 'real' && t.kind === 'expense' && t.amountCents > 0,
    );
    if (realExpenses.length === 0) return { totalCents: 0, items: [] as Array<{ category: string; amountCents: number; percent: number }> };
    const byCategory = new Map<string, number>();
    let totalCents = 0;
    for (const tx of realExpenses) {
      const cat = (tx.category || 'Geral').trim() || 'Geral';
      byCategory.set(cat, (byCategory.get(cat) ?? 0) + tx.amountCents);
      totalCents += tx.amountCents;
    }
    const items = Array.from(byCategory.entries())
      .map(([category, amountCents]) => ({
        category,
        amountCents,
        percent: totalCents > 0 ? Math.round((amountCents / totalCents) * 100) : 0,
      }))
      .sort((a, b) => b.amountCents - a.amountCents)
      .slice(0, 6);
    return { totalCents, items };
  }, [periodTransactions]);

  useEffect(() => {
    setActiveChartIdx(null);
  }, [period, chartSeries.length]);

  const availableCategories = useMemo(() => {
    const set = new Set<string>();
    for (const t of transactions) {
      if (t.category) set.add(t.category);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [transactions]);

  const filteredTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return periodTransactions.filter((tx) => {
      if (kindFilter !== 'all' && tx.kind !== kindFilter) return false;
      if (categoryFilter !== 'all' && tx.category !== categoryFilter) return false;
      if (
        q &&
        !`${tx.description} ${tx.category}`.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [periodTransactions, kindFilter, categoryFilter, searchQuery]);

  const openCreateSheet = (mode: FinanceSheetMode) => {
    setFormError(null);
    setSheetMode(mode);
    setEditingTxId(null);
    if (mode === 'transaction') {
      setTxKind('expense');
      setTxDescription('');
      setTxAmount('');
      setTxCategory('Geral');
      setTxDate(getTodayIsoDate());
      setTxWalletId(walletOptions[0]?.id ?? 'main');
      setTxToWalletId(walletOptions[1]?.id ?? walletOptions[0]?.id ?? 'reserve');
      setTxIsSubscription(false);
    }
    setSheetOpen(true);
  };

  const openEditTransaction = (tx: FinanceTransaction) => {
    setFormError(null);
    setSheetMode('transaction');
    setEditingTxId(tx.id);
    setTxKind(tx.kind);
    setTxDescription(tx.description);
    setTxAmount((tx.amountCents / 100).toFixed(2).replace('.', ','));
    setTxCategory(tx.category);
    setTxDate(tx.date);
    setTxWalletId(tx.walletId || 'main');
    setTxToWalletId(tx.toWalletId || 'reserve');
    setTxIsSubscription(Boolean(tx.isSubscription));
    setSheetOpen(true);
  };

  const handleSubmitSheet = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      if (sheetMode === 'transaction') {
        const amountCents = parseCurrencyToCents(txAmount);
        if (!txDescription.trim() || amountCents === null || amountCents <= 0) {
          setFormError('Informe uma descrição e um valor maior que zero.');
          setSubmitting(false);
          return;
        }
        if (txKind === 'transfer' && txWalletId === txToWalletId) {
          setFormError('Escolha contas diferentes para origem e destino da transferência.');
          setSubmitting(false);
          return;
        }
        const payload = {
          kind: txKind,
          amountCents,
          description: txDescription.trim(),
          category: txKind === 'transfer' ? 'Transferência' : txCategory.trim() || 'Geral',
          date: txDate || getTodayIsoDate(),
          walletId: txWalletId,
          toWalletId: txKind === 'transfer' ? txToWalletId : undefined,
          isSubscription: txKind === 'expense' ? txIsSubscription : false,
          settled: true,
        };
        if (editingTxId) {
          await updateFinanceTransaction(editingTxId, payload);
          setFeedback('Lançamento atualizado.');
        } else {
          await createFinanceTransaction(payload);
          setFeedback('Lançamento salvo.');
        }
      } else if (sheetMode === 'account') {
        if (!accName.trim()) {
          setFormError('Informe o nome da conta ou carteira.');
          setSubmitting(false);
          return;
        }
        const openingBalanceCents = parseCurrencyToCents(accOpening) ?? 0;
        await createFinanceAccount({
          name: accName.trim(),
          type: accType,
          currency: 'BRL',
          openingBalanceCents,
          isReserve: accIsReserve,
        });
        setAccName('');
        setAccOpening('0,00');
        setAccIsReserve(false);
        setFeedback('Conta criada.');
      } else if (sheetMode === 'budget') {
        const limitCents = parseCurrencyToCents(budgetLimit);
        if (!budgetCategory.trim() || limitCents === null || limitCents <= 0) {
          setFormError('Informe a categoria e o limite mensal.');
          setSubmitting(false);
          return;
        }
        await createFinanceBudget({
          category: budgetCategory.trim(),
          month: budgetMonth,
          limitCents,
        });
        setBudgetCategory('');
        setBudgetLimit('');
        setFeedback('Orçamento criado.');
      } else if (sheetMode === 'goal') {
        const targetCents = parseCurrencyToCents(goalTarget);
        const savedCents = parseCurrencyToCents(goalSaved) ?? 0;
        const monthlyContributionCents = parseCurrencyToCents(goalMonthly) ?? 0;
        if (!goalName.trim() || targetCents === null || targetCents <= 0) {
          setFormError('Informe o nome da meta e o valor desejado.');
          setSubmitting(false);
          return;
        }
        await createFinanceGoal({
          name: goalName.trim(),
          category: goalCategory,
          targetCents,
          savedCents,
          monthlyContributionCents,
        });
        setGoalName('');
        setGoalTarget('');
        setGoalSaved('0,00');
        setGoalMonthly('');
        setFeedback('Meta financeira criada.');
      }

      setSheetOpen(false);
      await loadData();
    } catch (err) {
      setFormError(formatApiError(err, 'Não foi possível salvar.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteTransaction = async (id: string) => {
    setError(null);
    try {
      await deleteFinanceTransaction(id);
      setFeedback('Lançamento removido.');
      await loadData();
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível excluir o lançamento.'));
    }
  };

  const handleExportCsv = async () => {
    setError(null);
    try {
      const csvText = await exportFinanceCsv();
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `meta-financas-${getTodayIsoDate()}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      setFeedback('Arquivo CSV exportado.');
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível exportar o CSV.'));
    }
  };

  const handleSimulateGoal = async (goal: FinanceGoal) => {
    setError(null);
    try {
      const res = await simulateFinanceGoal({
        goal,
        months: simMonths,
        scenario: simScenario,
      });
      setProjection(res.projection);
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível calcular a simulação.'));
    }
  };

  const currency = summary?.currency ?? 'BRL';
  const netWorthCents =
    accounts.length > 0
      ? (summary?.netWorthCents ?? 0)
      : (summary?.realCashFlow.netCents ?? periodTotals.net);

  const tabs: Array<{ id: FinanceTab; label: string; count?: number }> = [
    { id: 'overview', label: 'Visão geral' },
    { id: 'transactions', label: 'Transações', count: transactions.length },
    { id: 'budgets', label: 'Orçamentos', count: summary?.budgetAlerts.length ?? budgets.length },
    { id: 'goals', label: 'Metas', count: goals.length },
  ];

  const primaryActionLabel =
    activeTab === 'budgets'
      ? 'Novo orçamento'
      : activeTab === 'goals'
        ? 'Nova meta'
        : 'Novo lançamento';

  const handlePrimaryCta = () => {
    if (activeTab === 'budgets') openCreateSheet('budget');
    else if (activeTab === 'goals') openCreateSheet('goal');
    else openCreateSheet('transaction');
  };

  const sheetTitle =
    sheetMode === 'transaction'
      ? editingTxId
        ? 'Editar lançamento'
        : 'Novo lançamento'
      : sheetMode === 'account'
        ? 'Nova conta ou carteira'
        : sheetMode === 'budget'
          ? 'Novo orçamento mensal'
          : 'Nova meta financeira';

  return (
    <WorkspaceShell
      spaceId="finance"
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      onBack={onBack}
      onClose={onClose}
      onSelectSpace={onSelectSpace}
      favoriteSpaces={favoriteSpaces}
      onToggleFavorite={onToggleFavorite}
      onRefresh={() => void loadData()}
      loading={loading}
      primaryAction={
        <button
          type="button"
          data-testid="finance-primary-cta"
          aria-label={primaryActionLabel}
          title={primaryActionLabel}
          onClick={handlePrimaryCta}
          className="meta-glass-pill inline-flex items-center gap-1.5 px-3 sm:px-3.5 min-h-[36px] rounded-full text-xs font-medium transition-transform active:scale-[0.97] hover:opacity-90"
          style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
        >
          <Plus size={14} />
          <span className="hidden sm:inline">{primaryActionLabel}</span>
        </button>
      }
      sheetOpen={sheetOpen}
      sheetTitle={sheetTitle}
      onCloseSheet={() => setSheetOpen(false)}
      sheetContent={
        <form onSubmit={handleSubmitSheet} className="space-y-3.5">
          {formError && <WorkspaceErrorBanner message={formError} />}

          {sheetMode === 'transaction' && (
            <>
              <div className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl" style={{ backgroundColor: 'var(--bg-card-soft)' }}>
                {(
                  [
                    { id: 'expense', label: 'Despesa' },
                    { id: 'income', label: 'Receita' },
                    { id: 'transfer', label: 'Transferência' },
                  ] as const
                ).map((item) => {
                  const active = txKind === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setTxKind(item.id)}
                      className="min-h-[40px] rounded-xl text-xs font-medium transition-colors"
                      style={{
                        backgroundColor: active ? 'var(--accent)' : 'transparent',
                        color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                      }}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Descrição
                </label>
                <input
                  required
                  placeholder={txKind === 'transfer' ? 'Ex: Aporte na reserva' : 'Ex: Supermercado ou consultoria'}
                  value={txDescription}
                  onChange={(e) => setTxDescription(e.target.value)}
                  style={workspaceInputStyle}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Valor (R$)
                  </label>
                  <input
                    required
                    inputMode="decimal"
                    placeholder="0,00"
                    value={txAmount}
                    onChange={(e) => setTxAmount(e.target.value)}
                    style={workspaceInputStyle}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Data
                  </label>
                  <input
                    type="date"
                    value={txDate}
                    onChange={(e) => setTxDate(e.target.value)}
                    style={workspaceInputStyle}
                  />
                </div>
              </div>

              {txKind === 'transfer' ? (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                      Origem
                    </label>
                    <select
                      value={txWalletId}
                      onChange={(e) => setTxWalletId(e.target.value)}
                      style={workspaceInputStyle}
                    >
                      {walletOptions.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                      Destino
                    </label>
                    <select
                      value={txToWalletId}
                      onChange={(e) => setTxToWalletId(e.target.value)}
                      style={workspaceInputStyle}
                    >
                      {walletOptions.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                      Categoria
                    </label>
                    <input
                      placeholder="Ex: Alimentação, Projetos"
                      value={txCategory}
                      onChange={(e) => setTxCategory(e.target.value)}
                      style={workspaceInputStyle}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                      Conta
                    </label>
                    <select
                      value={txWalletId}
                      onChange={(e) => setTxWalletId(e.target.value)}
                      style={workspaceInputStyle}
                    >
                      {walletOptions.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {txKind === 'expense' && (
                <label className="flex items-center gap-2.5 text-xs pt-1" style={{ color: 'var(--text-secondary)' }}>
                  <input
                    type="checkbox"
                    checked={txIsSubscription}
                    onChange={(e) => setTxIsSubscription(e.target.checked)}
                    className="w-4 h-4 rounded"
                  />
                  Marcar como assinatura ou cobrança recorrente
                </label>
              )}
            </>
          )}

          {sheetMode === 'account' && (
            <>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Nome da conta
                </label>
                <input
                  required
                  placeholder="Ex: Conta principal, Reserva CDB"
                  value={accName}
                  onChange={(e) => setAccName(e.target.value)}
                  style={workspaceInputStyle}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Tipo
                  </label>
                  <select
                    value={accType}
                    onChange={(e) => setAccType(e.target.value as FinanceAccount['type'])}
                    style={workspaceInputStyle}
                  >
                    {Object.entries(ACCOUNT_TYPE_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Saldo inicial (R$)
                  </label>
                  <input
                    inputMode="decimal"
                    value={accOpening}
                    onChange={(e) => setAccOpening(e.target.value)}
                    style={workspaceInputStyle}
                  />
                </div>
              </div>
              <label className="flex items-center gap-2.5 text-xs pt-1" style={{ color: 'var(--text-secondary)' }}>
                <input
                  type="checkbox"
                  checked={accIsReserve}
                  onChange={(e) => setAccIsReserve(e.target.checked)}
                  className="w-4 h-4 rounded"
                />
                Considerar esta conta parte da reserva financeira
              </label>
            </>
          )}

          {sheetMode === 'budget' && (
            <>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Categoria
                </label>
                <input
                  required
                  placeholder="Ex: Alimentação, Moradia, Ferramentas"
                  value={budgetCategory}
                  onChange={(e) => setBudgetCategory(e.target.value)}
                  style={workspaceInputStyle}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Mês de referência
                  </label>
                  <input
                    type="month"
                    value={budgetMonth}
                    onChange={(e) => setBudgetMonth(e.target.value)}
                    style={workspaceInputStyle}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Limite mensal (R$)
                  </label>
                  <input
                    required
                    inputMode="decimal"
                    placeholder="1200,00"
                    value={budgetLimit}
                    onChange={(e) => setBudgetLimit(e.target.value)}
                    style={workspaceInputStyle}
                  />
                </div>
              </div>
            </>
          )}

          {sheetMode === 'goal' && (
            <>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Nome da meta
                </label>
                <input
                  required
                  placeholder="Ex: Reserva de 6 meses, Notebook novo"
                  value={goalName}
                  onChange={(e) => setGoalName(e.target.value)}
                  style={workspaceInputStyle}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Categoria
                </label>
                <select
                  value={goalCategory}
                  onChange={(e) => setGoalCategory(e.target.value as FinanceGoal['category'])}
                  style={workspaceInputStyle}
                >
                  {Object.entries(GOAL_CATEGORY_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Objetivo (R$)
                  </label>
                  <input
                    required
                    inputMode="decimal"
                    placeholder="10000,00"
                    value={goalTarget}
                    onChange={(e) => setGoalTarget(e.target.value)}
                    style={workspaceInputStyle}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Guardado (R$)
                  </label>
                  <input
                    inputMode="decimal"
                    value={goalSaved}
                    onChange={(e) => setGoalSaved(e.target.value)}
                    style={workspaceInputStyle}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Aporte/mês (R$)
                  </label>
                  <input
                    inputMode="decimal"
                    placeholder="800,00"
                    value={goalMonthly}
                    onChange={(e) => setGoalMonthly(e.target.value)}
                    style={workspaceInputStyle}
                  />
                </div>
              </div>
            </>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[44px] rounded-full text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            {submitting ? 'Salvando...' : editingTxId ? 'Salvar alterações' : 'Confirmar'}
          </button>
        </form>
      }
    >
      {error && <WorkspaceErrorBanner message={error} onRetry={() => void loadData()} />}

      {feedback && (
        <div
          className="px-4 py-2.5 rounded-2xl text-xs flex items-center justify-between"
          style={{ backgroundColor: 'var(--pastel-sage-bg)', color: 'var(--pastel-sage-fg)' }}
        >
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback(null)} className="font-semibold ml-3">
            Fechar
          </button>
        </div>
      )}

      {loading && !summary ? (
        <WorkspaceLoadingState label="Carregando resumo financeiro..." />
      ) : (
        <>
          {activeTab === 'overview' && (
            <div className="space-y-5">
              {/* Hero Net Worth + Period Pills */}
              <section className="meta-glass-card-hero p-6 rounded-[24px] space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div>
                    <p
                      className="text-xs font-medium uppercase tracking-wider"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      Patrimônio consolidado
                    </p>
                    <p
                      className="text-3xl sm:text-4xl font-normal tracking-tight tabular-nums mt-1.5"
                      style={{ fontFamily: 'var(--font-editorial)' }}
                      data-testid="finance-net-worth"
                    >
                      {formatCurrencyCents(netWorthCents, currency)}
                    </p>
                    <p className="text-xs mt-1.5" style={{ color: 'var(--text-secondary)' }}>
                      Transferências internas movimentam saldos sem distorcer receitas ou despesas.
                    </p>
                  </div>

                  {/* Period Selector */}
                  <div
                    role="group"
                    aria-label="Período de análise"
                    className="inline-flex items-center gap-1 p-1 rounded-full self-start"
                    style={{
                      backgroundColor: 'var(--bg-card)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    {PERIOD_OPTIONS.map((p) => {
                      const active = period === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setPeriod(p.id)}
                          className={`relative px-3 min-h-[34px] rounded-full text-xs font-medium transition-transform active:scale-[0.96] ${
                            active ? 'meta-glass-pill' : ''
                          }`}
                          style={{
                            backgroundColor: active ? 'var(--accent)' : 'transparent',
                            color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                          }}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="p-4 rounded-2xl" style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)' }}>
                    <span className="text-xs font-medium" style={{ color: 'var(--pastel-sage-fg)' }}>
                      Receitas no período
                    </span>
                    <p className="text-xl font-semibold tabular-nums mt-1">
                      {formatCurrencyCents(periodTotals.income, currency)}
                    </p>
                  </div>
                  <div className="p-4 rounded-2xl" style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)' }}>
                    <span className="text-xs font-medium" style={{ color: 'var(--pastel-rose-fg)' }}>
                      Despesas no período
                    </span>
                    <p className="text-xl font-semibold tabular-nums mt-1">
                      {formatCurrencyCents(periodTotals.expense, currency)}
                    </p>
                  </div>
                  <div className="p-4 rounded-2xl" style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)' }}>
                    <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                      Fluxo líquido
                    </span>
                    <p
                      className="text-xl font-semibold tabular-nums mt-1"
                      style={{
                        color:
                          periodTotals.net >= 0
                            ? 'var(--pastel-sage-fg)'
                            : 'var(--pastel-rose-fg)',
                      }}
                    >
                      {formatCurrencyCents(periodTotals.net, currency)}
                    </p>
                  </div>
                </div>
              </section>

              {/* Real SVG Cashflow Chart — Copilot Money / Monarch inspired */}
              <section className="meta-glass-card p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold">Fluxo registrado por dia</h2>
                    <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                      Passe o cursor ou toque em uma coluna para inspecionar os valores reais do dia.
                    </p>
                  </div>
                  <div className="flex items-center gap-3 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: 'var(--pastel-sage-fg)' }} />
                      Receitas
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: 'var(--pastel-rose-fg)' }} />
                      Despesas
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-0.5 rounded-full" style={{ backgroundColor: 'var(--accent)' }} />
                      Saldo acum.
                    </span>
                  </div>
                </div>

                {/* Interactive tooltip readout */}
                <div className="min-h-[42px] flex items-center">
                  <AnimatePresence mode="wait" initial={false}>
                    {activeChartIdx !== null && chartSeries[activeChartIdx] ? (
                      <motion.div
                        key={chartSeries[activeChartIdx].date}
                        initial={prefersReducedMotion ? false : { opacity: 0, y: 3 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={prefersReducedMotion ? undefined : { opacity: 0, y: -2 }}
                        transition={{ duration: prefersReducedMotion ? 0.04 : 0.14, ease: META_EASE }}
                        role="status"
                        aria-live="polite"
                        className="w-full px-3.5 py-2 rounded-2xl flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs tabular-nums"
                        style={{
                          backgroundColor: 'var(--bg-card-soft)',
                          border: '1px solid var(--border-subtle)',
                        }}
                      >
                        <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                          {formatShortDatePt(chartSeries[activeChartIdx].date)}
                        </span>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5">
                          <span style={{ color: 'var(--pastel-sage-fg)' }}>
                            Receitas: <strong>{formatCurrencyCents(chartSeries[activeChartIdx].income, currency)}</strong>
                          </span>
                          <span style={{ color: 'var(--pastel-rose-fg)' }}>
                            Despesas: <strong>{formatCurrencyCents(chartSeries[activeChartIdx].expense, currency)}</strong>
                          </span>
                          <span style={{ color: 'var(--accent)' }}>
                            Saldo acum.: <strong>{formatCurrencyCents(chartSeries[activeChartIdx].cumulativeNet, currency)}</strong>
                          </span>
                        </div>
                      </motion.div>
                    ) : chartSeries.length > 0 ? (
                      <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        Exibindo {pluralizePt(chartSeries.length, 'dia com movimento', 'dias com movimento')} no período selecionado.
                      </p>
                    ) : null}
                  </AnimatePresence>
                </div>

                {chartSeries.length === 0 ? (
                  <div
                    className="py-10 px-4 rounded-2xl text-center space-y-2"
                    style={{ backgroundColor: 'var(--bg-card-soft)' }}
                  >
                    <p className="text-sm font-medium">Nenhum lançamento neste período</p>
                    <p className="text-xs max-w-sm mx-auto" style={{ color: 'var(--text-secondary)' }}>
                      Adicione sua primeira receita ou despesa para visualizar a evolução real do seu fluxo de caixa.
                    </p>
                  </div>
                ) : (
                  <div
                    className="overflow-x-auto no-scrollbar"
                    onMouseLeave={() => setActiveChartIdx(null)}
                  >
                    <svg
                      viewBox="0 0 640 218"
                      className="w-full min-w-[380px] h-[218px]"
                      role="group"
                      aria-label="Gráfico interativo de receitas, despesas e saldo acumulado"
                    >
                      {(() => {
                        const maxVal = Math.max(
                          1,
                          ...chartSeries.flatMap((d) => [d.income, d.expense]),
                        );
                        const padLeft = 58;
                        const padRight = 18;
                        const padTop = 18;
                        const chartH = 154;
                        const baselineY = padTop + chartH;
                        const innerW = 640 - padLeft - padRight;
                        const step = innerW / Math.max(chartSeries.length, 1);
                        const barW = Math.min(20, Math.max(7, step * 0.28));

                        const netMax = Math.max(
                          1,
                          ...chartSeries.map((p) => Math.abs(p.cumulativeNet)),
                        );
                        const points = chartSeries.map((d, idx) => {
                          const cx = padLeft + idx * step + step / 2;
                          const norm = 0.5 - d.cumulativeNet / (netMax * 2.2);
                          const cy = padTop + Math.max(0.08, Math.min(0.92, norm)) * chartH;
                          return { cx, cy, data: d };
                        });
                        const linePathD = points
                          .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.cx.toFixed(1)} ${pt.cy.toFixed(1)}`)
                          .join(' ');

                        return (
                          <>
                            {/* Horizontal gridlines + Y-axis monetary scale */}
                            {[
                              { y: padTop + 8, label: formatCompactCurrency(maxVal, currency) },
                              { y: padTop + chartH / 2, label: formatCompactCurrency(Math.round(maxVal / 2), currency) },
                              { y: baselineY, label: formatCompactCurrency(0, currency) },
                            ].map((tick, tIdx) => (
                              <g key={tIdx}>
                                <line
                                  x1={padLeft}
                                  y1={tick.y}
                                  x2={640 - padRight}
                                  y2={tick.y}
                                  stroke={tIdx === 2 ? 'var(--border-strong)' : 'var(--border-subtle)'}
                                  strokeDasharray={tIdx === 2 ? undefined : '3 4'}
                                  strokeWidth="1"
                                />
                                <text
                                  x={padLeft - 8}
                                  y={tick.y + 3.5}
                                  textAnchor="end"
                                  fontSize="10"
                                  fill="var(--text-muted)"
                                  style={{ fontVariantNumeric: 'tabular-nums' }}
                                >
                                  {tick.label}
                                </text>
                              </g>
                            ))}

                            {/* Animated bars per date */}
                            {chartSeries.map((d, idx) => {
                              const cx = padLeft + idx * step + step / 2;
                              const incH = d.income > 0 ? Math.max(4, (d.income / maxVal) * (chartH - 10)) : 0;
                              const expH = d.expense > 0 ? Math.max(4, (d.expense / maxVal) * (chartH - 10)) : 0;
                              const isActive = activeChartIdx === idx;
                              const isDimmed = activeChartIdx !== null && !isActive;

                              return (
                                <g key={`${period}-${d.date}`}>
                                  {isActive && (
                                    <rect
                                      x={padLeft + idx * step + 2}
                                      y={padTop}
                                      width={Math.max(8, step - 4)}
                                      height={chartH}
                                      rx="8"
                                      fill="var(--accent-soft)"
                                      opacity="0.45"
                                    />
                                  )}

                                  {d.income > 0 && (
                                    <motion.rect
                                      x={cx - barW - 1.5}
                                      y={baselineY - incH}
                                      width={barW}
                                      height={incH}
                                      rx="4"
                                      fill="var(--pastel-sage-fg)"
                                      initial={prefersReducedMotion ? false : { scaleY: 0, opacity: 0.4 }}
                                      animate={{ scaleY: 1, opacity: isDimmed ? 0.35 : 0.92 }}
                                      transition={
                                        prefersReducedMotion
                                          ? { duration: 0.08 }
                                          : { ...ORION_SPRING_SPATIAL, delay: Math.min(idx * 0.025, 0.25) }
                                      }
                                      style={{ transformBox: 'fill-box', transformOrigin: 'center bottom' }}
                                    />
                                  )}

                                  {d.expense > 0 && (
                                    <motion.rect
                                      x={cx + 1.5}
                                      y={baselineY - expH}
                                      width={barW}
                                      height={expH}
                                      rx="4"
                                      fill="var(--pastel-rose-fg)"
                                      initial={prefersReducedMotion ? false : { scaleY: 0, opacity: 0.4 }}
                                      animate={{ scaleY: 1, opacity: isDimmed ? 0.35 : 0.92 }}
                                      transition={
                                        prefersReducedMotion
                                          ? { duration: 0.08 }
                                          : { ...ORION_SPRING_SPATIAL, delay: Math.min(idx * 0.025 + 0.04, 0.3) }
                                      }
                                      style={{ transformBox: 'fill-box', transformOrigin: 'center bottom' }}
                                    />
                                  )}

                                  <text
                                    x={cx}
                                    y={baselineY + 18}
                                    textAnchor="middle"
                                    fontSize="10"
                                    fontWeight={isActive ? 600 : 400}
                                    fill={isActive ? 'var(--text-primary)' : 'var(--text-muted)'}
                                    style={{ fontVariantNumeric: 'tabular-nums' }}
                                  >
                                    {d.date.slice(8, 10)}/{d.date.slice(5, 7)}
                                  </text>

                                  {/* Accessible interactive hit area */}
                                  <rect
                                    x={padLeft + idx * step}
                                    y={padTop}
                                    width={step}
                                    height={chartH + 24}
                                    fill="transparent"
                                    className="cursor-pointer focus:outline-none"
                                    tabIndex={0}
                                    role="button"
                                    aria-label={`${formatShortDatePt(d.date)}: Receitas ${formatCurrencyCents(d.income, currency)}, Despesas ${formatCurrencyCents(d.expense, currency)}, Saldo acumulado ${formatCurrencyCents(d.cumulativeNet, currency)}`}
                                    onMouseEnter={() => setActiveChartIdx(idx)}
                                    onFocus={() => setActiveChartIdx(idx)}
                                    onBlur={() => setActiveChartIdx((curr) => (curr === idx ? null : curr))}
                                    onClick={() => setActiveChartIdx((curr) => (curr === idx ? null : idx))}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter' || e.key === ' ') {
                                        e.preventDefault();
                                        setActiveChartIdx((curr) => (curr === idx ? null : idx));
                                      }
                                    }}
                                  />
                                </g>
                              );
                            })}

                            {/* Animated cumulative net line */}
                            {points.length > 1 && (
                              <motion.path
                                key={`line-${period}-${points.length}`}
                                d={linePathD}
                                fill="none"
                                stroke="var(--accent)"
                                strokeWidth="2.2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                pointerEvents="none"
                                initial={prefersReducedMotion ? false : { pathLength: 0, opacity: 0.3 }}
                                animate={{ pathLength: 1, opacity: 1 }}
                                transition={
                                  prefersReducedMotion
                                    ? { duration: 0.08 }
                                    : { duration: 0.72, ease: META_EASE, delay: 0.08 }
                                }
                              />
                            )}

                            {/* Active dot highlight */}
                            {activeChartIdx !== null && points[activeChartIdx] && (
                              <motion.circle
                                cx={points[activeChartIdx].cx}
                                cy={points[activeChartIdx].cy}
                                r={5}
                                fill="var(--accent)"
                                stroke="var(--bg-card)"
                                strokeWidth={2}
                                pointerEvents="none"
                                initial={prefersReducedMotion ? false : { scale: 0.4, opacity: 0 }}
                                animate={{ scale: 1, opacity: 1 }}
                                transition={prefersReducedMotion ? { duration: 0.06 } : SPRING_SNAPPY}
                              />
                            )}
                          </>
                        );
                      })()}
                    </svg>
                  </div>
                )}
              </section>

              {/* Real Expense Category Breakdown (only when real expenses exist) */}
              {expenseCategoryBreakdown.items.length > 0 && (
                <section className="meta-glass-card p-5 space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold">Distribuição real por categoria</h2>
                      <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        Apenas despesas efetivadas registradas neste período.
                      </p>
                    </div>
                    <span className="text-xs font-semibold tabular-nums" style={{ color: 'var(--pastel-rose-fg)' }}>
                      {formatCurrencyCents(expenseCategoryBreakdown.totalCents, currency)}
                    </span>
                  </div>
                  <div className="space-y-3">
                    {expenseCategoryBreakdown.items.map((item, idx) => (
                      <div key={item.category} className="space-y-1.5">
                        <div className="flex items-center justify-between gap-3 text-xs">
                          <span className="font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                            {item.category}
                          </span>
                          <span className="tabular-nums shrink-0" style={{ color: 'var(--text-secondary)' }}>
                            <strong style={{ color: 'var(--text-primary)' }}>
                              {formatCurrencyCents(item.amountCents, currency)}
                            </strong>{' '}
                            · {item.percent}%
                          </span>
                        </div>
                        <AnimatedProgressBar
                          percent={item.percent}
                          height={6}
                          colorVar="var(--pastel-rose-fg)"
                          delay={Math.min(idx * 0.04, 0.2)}
                          ariaLabel={`${item.category}: ${item.percent}%`}
                        />
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Wallets & Recent Quick View */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <section className="meta-glass-card p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold">Contas e carteiras</h2>
                    <button
                      type="button"
                      onClick={() => openCreateSheet('account')}
                      className="text-xs font-medium px-3 py-1.5 rounded-full"
                      style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--accent)' }}
                    >
                      + Nova conta
                    </button>
                  </div>
                  {accounts.length === 0 ? (
                    <p className="text-xs py-4" style={{ color: 'var(--text-secondary)' }}>
                      Nenhuma conta personalizada cadastrada. Você já pode registrar lançamentos ou criar contas para acompanhar saldos e transferências.
                    </p>
                  ) : (
                    <ul className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                      {accounts.map((acc) => {
                        const bal = summary?.walletBalances[acc.id] ?? acc.openingBalanceCents;
                        return (
                          <li key={acc.id} className="py-3 flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span
                                className="w-8 h-8 rounded-xl inline-flex items-center justify-center shrink-0"
                                style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--accent)' }}
                              >
                                {acc.isReserve ? <PiggyBank size={15} /> : <Wallet size={15} />}
                              </span>
                              <div className="min-w-0">
                                <p className="text-sm font-medium truncate">{acc.name}</p>
                                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                                  {ACCOUNT_TYPE_LABELS[acc.type]}
                                  {acc.isReserve ? ' · Reserva' : ''}
                                </p>
                              </div>
                            </div>
                            <span className="text-sm font-semibold tabular-nums shrink-0">
                              {formatCurrencyCents(bal, acc.currency)}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>

                <section className="meta-glass-card p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold">Lançamentos recentes</h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab('transactions')}
                      className="text-xs font-medium"
                      style={{ color: 'var(--accent)' }}
                    >
                      Ver todos
                    </button>
                  </div>
                  {periodTransactions.length === 0 ? (
                    <p className="text-xs py-4" style={{ color: 'var(--text-secondary)' }}>
                      Nenhum lançamento encontrado no período selecionado.
                    </p>
                  ) : (
                    <ul className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                      {periodTransactions.slice(0, 5).map((tx) => (
                        <li key={tx.id} className="py-2.5 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm font-medium truncate">{tx.description}</p>
                            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                              {tx.category} · {formatShortDatePt(tx.date)}
                            </p>
                          </div>
                          <span
                            className="text-sm font-semibold tabular-nums shrink-0"
                            style={{
                              color:
                                tx.kind === 'income'
                                  ? 'var(--pastel-sage-fg)'
                                  : tx.kind === 'expense'
                                    ? 'var(--pastel-rose-fg)'
                                    : 'var(--text-secondary)',
                            }}
                          >
                            {tx.kind === 'expense' ? '-' : tx.kind === 'income' ? '+' : ''}
                            {formatCurrencyCents(tx.amountCents, tx.currency)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            </div>
          )}

          {activeTab === 'transactions' && (
            <div className="space-y-4">
              {/* Search, Filters & CSV Export */}
              <div className="meta-glass-card p-4 space-y-3">
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <div className="relative flex-1">
                    <Search
                      size={15}
                      className="absolute left-3.5 top-1/2 -translate-y-1/2"
                      style={{ color: 'var(--text-muted)' }}
                    />
                    <input
                      aria-label="Buscar lançamentos"
                      placeholder="Buscar por descrição ou categoria..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      style={{ ...workspaceInputStyle, paddingLeft: '38px' }}
                    />
                  </div>
                  <select
                    aria-label="Filtrar por tipo"
                    value={kindFilter}
                    onChange={(e) => setKindFilter(e.target.value as 'all' | TransactionKind)}
                    style={{ ...workspaceInputStyle, width: 'auto', minWidth: '150px' }}
                  >
                    <option value="all">Todos os tipos</option>
                    <option value="income">Receitas</option>
                    <option value="expense">Despesas</option>
                    <option value="transfer">Transferências</option>
                  </select>
                  <select
                    aria-label="Filtrar por categoria"
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                    style={{ ...workspaceInputStyle, width: 'auto', minWidth: '150px' }}
                  >
                    <option value="all">Todas categorias</option>
                    {availableCategories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => void handleExportCsv()}
                    className="inline-flex items-center justify-center gap-1.5 px-4 min-h-[44px] rounded-xl text-xs font-medium shrink-0"
                    style={{
                      backgroundColor: 'var(--bg-card-soft)',
                      color: 'var(--text-primary)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <Download size={14} /> Exportar CSV
                  </button>
                </div>
              </div>

              {filteredTransactions.length === 0 ? (
                <WorkspaceEmptyState
                  title="Nenhum lançamento encontrado"
                  description="Registre receitas, despesas ou transferências entre contas para acompanhar seu fluxo financeiro real."
                  actionLabel="Novo lançamento"
                  onAction={() => openCreateSheet('transaction')}
                />
              ) : (
                <div className="meta-glass-card overflow-hidden">
                  <ul className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                    {filteredTransactions.map((tx) => (
                      <li
                        key={tx.id}
                        className="px-4 py-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <span
                            className="w-9 h-9 rounded-xl inline-flex items-center justify-center shrink-0 mt-0.5"
                            style={{
                              backgroundColor:
                                tx.kind === 'income'
                                  ? 'var(--pastel-sage-bg)'
                                  : tx.kind === 'expense'
                                    ? 'var(--pastel-rose-bg)'
                                    : 'var(--pastel-slate-bg)',
                              color:
                                tx.kind === 'income'
                                  ? 'var(--pastel-sage-fg)'
                                  : tx.kind === 'expense'
                                    ? 'var(--pastel-rose-fg)'
                                    : 'var(--pastel-slate-fg)',
                            }}
                          >
                            {tx.kind === 'income' ? (
                              <ArrowDownLeft size={15} />
                            ) : tx.kind === 'expense' ? (
                              <ArrowUpRight size={15} />
                            ) : (
                              <ArrowLeftRight size={15} />
                            )}
                          </span>
                          <div className="min-w-0">
                            <p className="text-sm font-medium truncate">{tx.description}</p>
                            <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                              {tx.kind === 'transfer'
                                ? `${walletNameMap.get(tx.walletId) ?? tx.walletId} → ${walletNameMap.get(tx.toWalletId ?? '') ?? tx.toWalletId ?? 'Destino'}`
                                : `${tx.category} · ${walletNameMap.get(tx.walletId) ?? 'Conta principal'}`}
                              {' · '}
                              {formatShortDatePt(tx.date)}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                          <span
                            className="text-sm font-semibold tabular-nums"
                            style={{
                              color:
                                tx.kind === 'income'
                                  ? 'var(--pastel-sage-fg)'
                                  : tx.kind === 'expense'
                                    ? 'var(--pastel-rose-fg)'
                                    : 'var(--text-secondary)',
                            }}
                          >
                            {tx.kind === 'expense' ? '-' : tx.kind === 'income' ? '+' : ''}
                            {formatCurrencyCents(tx.amountCents, tx.currency)}
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              aria-label={`Editar ${tx.description}`}
                              onClick={() => openEditTransaction(tx)}
                              className="inline-flex items-center justify-center w-9 h-9 rounded-full"
                              style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}
                            >
                              <Edit3 size={14} />
                            </button>
                            <button
                              type="button"
                              aria-label={`Excluir ${tx.description}`}
                              onClick={() => void handleDeleteTransaction(tx.id)}
                              className="inline-flex items-center justify-center w-9 h-9 rounded-full"
                              style={{ backgroundColor: 'var(--pastel-rose-bg)', color: 'var(--pastel-rose-fg)' }}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {activeTab === 'budgets' && (
            <div className="space-y-4">
              {(summary?.budgetAlerts.length ?? 0) === 0 && budgets.length === 0 ? (
                <WorkspaceEmptyState
                  title="Nenhum orçamento mensal definido"
                  description="Defina limites por categoria para acompanhar seus gastos com alertas visuais claros antes de estourar o teto."
                  actionLabel="Criar primeiro orçamento"
                  onAction={() => openCreateSheet('budget')}
                />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {(summary?.budgetAlerts ?? []).map((b) => {
                    const pct = Math.min(100, Math.round(b.utilizationRatio * 100));
                    const statusColors =
                      b.status === 'exceeded'
                        ? { bg: 'var(--pastel-rose-bg)', fg: 'var(--pastel-rose-fg)', label: 'Acima do limite' }
                        : b.status === 'warning'
                          ? { bg: 'var(--pastel-amber-bg)', fg: 'var(--pastel-amber-fg)', label: 'Atenção' }
                          : { bg: 'var(--pastel-sage-bg)', fg: 'var(--pastel-sage-fg)', label: 'Dentro do limite' };
                    return (
                      <div key={b.budgetId} className="meta-glass-card p-5 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm font-semibold">{b.category}</h3>
                          <span
                            className="text-[11px] font-medium px-2.5 py-0.5 rounded-full"
                            style={{ backgroundColor: statusColors.bg, color: statusColors.fg }}
                          >
                            {statusColors.label}
                          </span>
                        </div>
                        <div className="flex items-baseline justify-between text-xs tabular-nums">
                          <span style={{ color: 'var(--text-primary)' }}>
                            Gasto: <strong>{formatCurrencyCents(b.spentCents, currency)}</strong>
                          </span>
                          <span style={{ color: 'var(--text-muted)' }}>
                            Limite: {formatCurrencyCents(b.limitCents, currency)}
                          </span>
                        </div>
                        <AnimatedProgressBar
                          percent={pct}
                          colorVar={statusColors.fg}
                          ariaLabel={`Orçamento ${b.category}`}
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === 'goals' && (
            <div className="space-y-4">
              {goals.length === 0 ? (
                <WorkspaceEmptyState
                  title="Nenhuma meta financeira criada"
                  description="Crie metas para reserva de emergência, equipamentos ou viagens e simule cenários de evolução."
                  actionLabel="Criar primeira meta"
                  onAction={() => openCreateSheet('goal')}
                />
              ) : (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {goals.map((g) => {
                      const pct =
                        g.targetCents > 0
                          ? Math.min(100, Math.round((g.savedCents / g.targetCents) * 100))
                          : 0;
                      return (
                        <div key={g.id} className="meta-glass-card p-5 space-y-3">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <h3 className="text-sm font-semibold">{g.name}</h3>
                              <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                                {GOAL_CATEGORY_LABELS[g.category] ?? 'Meta financeira'}
                              </p>
                            </div>
                            <span
                              className="text-xs font-semibold tabular-nums px-2.5 py-1 rounded-full"
                              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                            >
                              {pct}%
                            </span>
                          </div>
                          <AnimatedProgressBar
                            percent={pct}
                            colorVar="var(--accent)"
                            ariaLabel={`Meta ${g.name}`}
                          />
                          <div className="flex items-center justify-between text-xs tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                            <span>Guardado: {formatCurrencyCents(g.savedCents, currency)}</span>
                            <span>Alvo: {formatCurrencyCents(g.targetCents, currency)}</span>
                          </div>
                          <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                              Aporte mensal: {formatCurrencyCents(g.monthlyContributionCents, currency)}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleSimulateGoal(g)}
                              className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-full transition-transform active:scale-[0.97]"
                              style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--accent)' }}
                            >
                              <Sparkles size={13} /> Simular cenário
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Simulation Controls & Result */}
                  <div className="meta-glass-card p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-semibold">Parâmetros de simulação</h3>
                        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                          Simulação de planejamento — nunca representa garantia de rendimento.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {(Object.keys(SCENARIO_LABELS) as ProjectionScenario[]).map((sc) => (
                          <button
                            key={sc}
                            type="button"
                            onClick={() => setSimScenario(sc)}
                            className="px-3 py-1.5 rounded-full text-xs font-medium"
                            style={{
                              backgroundColor: simScenario === sc ? 'var(--accent)' : 'var(--bg-card-soft)',
                              color: simScenario === sc ? 'var(--accent-fg)' : 'var(--text-secondary)',
                            }}
                          >
                            {SCENARIO_LABELS[sc]}
                          </button>
                        ))}
                        <select
                          aria-label="Prazo em meses"
                          value={simMonths}
                          onChange={(e) => setSimMonths(Number(e.target.value))}
                          className="px-3 py-1.5 rounded-full text-xs"
                          style={{
                            backgroundColor: 'var(--bg-card-soft)',
                            color: 'var(--text-primary)',
                            border: '1px solid var(--border-subtle)',
                          }}
                        >
                          {[6, 12, 24, 36, 60].map((m) => (
                            <option key={m} value={m}>
                              {m} meses
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {projection && (
                      <div
                        className="p-4 rounded-2xl space-y-2"
                        style={{ backgroundColor: 'var(--bg-card-soft)' }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-sm font-semibold">
                            {projection.goalName} · Cenário {SCENARIO_LABELS[projection.scenario]}
                          </p>
                          <span
                            className="text-xs px-2.5 py-0.5 rounded-full font-medium"
                            style={{
                              backgroundColor: projection.reached
                                ? 'var(--pastel-sage-bg)'
                                : 'var(--pastel-amber-bg)',
                              color: projection.reached
                                ? 'var(--pastel-sage-fg)'
                                : 'var(--pastel-amber-fg)',
                            }}
                          >
                            {projection.monthsToTarget !== null
                              ? `Atinge em ${pluralizePt(projection.monthsToTarget, 'mês', 'meses')}`
                              : 'Ainda abaixo do alvo no prazo'}
                          </span>
                        </div>
                        <p className="text-xs tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                          Saldo projetado: <strong>{formatCurrencyCents(projection.finalBalanceCents, currency)}</strong> (meta:{' '}
                          {formatCurrencyCents(projection.targetCents, currency)})
                        </p>
                        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          {projection.disclaimer}
                        </p>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </>
      )}
    </WorkspaceShell>
  );
};
