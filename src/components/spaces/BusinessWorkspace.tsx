import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Plus,
  Send,
  Trash2,
  Users,
} from 'lucide-react';
import {
  type BusinessDashboardResponse,
  type BusinessLead,
  type BusinessSubscription,
  createBusinessLead,
  createBusinessSubscription,
  type CrmStage,
  deleteBusinessLead,
  deleteBusinessSubscription,
  type FinanceSyncPreviewResponse,
  formatApiError,
  formatCurrencyCents,
  getBusinessDashboard,
  parseCurrencyToCents,
  pluralizePt,
  previewSubscriptionFinanceSync,
  type RevenueStatus,
  updateBusinessLead,
  updateBusinessSubscription,
} from '../../services/v3ApiClient';
import {
  type SpaceWorkspaceProps,
  WorkspaceEmptyState,
  WorkspaceErrorBanner,
  WorkspaceLoadingState,
  WorkspaceShell,
  workspaceInputStyle,
} from './WorkspaceShell';

type BusinessTab = 'overview' | 'kanban' | 'revenue';
type BusinessSheetMode = 'lead' | 'subscription' | 'sync_preview';

const KANBAN_COLUMNS: ReadonlyArray<{
  stage: CrmStage;
  label: string;
  badgeBg: string;
  badgeFg: string;
}> = [
  { stage: 'lead', label: 'Lead', badgeBg: 'var(--pastel-slate-bg)', badgeFg: 'var(--pastel-slate-fg)' },
  { stage: 'qualified', label: 'Qualificado', badgeBg: 'var(--pastel-lavender-bg)', badgeFg: 'var(--pastel-lavender-fg)' },
  { stage: 'proposal', label: 'Proposta', badgeBg: 'var(--pastel-amber-bg)', badgeFg: 'var(--pastel-amber-fg)' },
  { stage: 'won', label: 'Fechado', badgeBg: 'var(--pastel-sage-bg)', badgeFg: 'var(--pastel-sage-fg)' },
];

const SUB_STATUS_LABELS: Record<BusinessSubscription['status'], string> = {
  active: 'Ativa',
  paused: 'Pausada',
  churned: 'Cancelada',
};

const REVENUE_STATUS_LABELS: Record<RevenueStatus, string> = {
  contracted: 'Contratada',
  invoiced: 'Faturada',
  received: 'Recebida',
  forecast: 'Prevista',
  simulated: 'Simulada',
};

function mapStageToKanbanColumn(stage: CrmStage): CrmStage {
  if (stage === 'negotiation') return 'proposal';
  if (stage === 'lost') return 'lead';
  return stage;
}

export const BusinessWorkspace: React.FC<SpaceWorkspaceProps> = ({
  onBack,
  onClose,
  onSelectSpace,
  favoriteSpaces,
  onToggleFavorite,
}) => {
  const [activeTab, setActiveTab] = useState<BusinessTab>('overview');
  const [currency, setCurrency] = useState<'BRL' | 'USD'>('BRL');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [dashboard, setDashboard] = useState<BusinessDashboardResponse | null>(null);
  const [draggingLeadId, setDraggingLeadId] = useState<string | null>(null);

  // Sheet state
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetMode, setSheetMode] = useState<BusinessSheetMode>('lead');
  const [editingSubId, setEditingSubId] = useState<string | null>(null);
  const [syncPreviewSubId, setSyncPreviewSubId] = useState<string | null>(null);
  const [syncPreview, setSyncPreview] = useState<FinanceSyncPreviewResponse | null>(null);

  // Lead form
  const [leadName, setLeadName] = useState('');
  const [leadCompany, setLeadCompany] = useState('');
  const [leadStage, setLeadStage] = useState<CrmStage>('lead');
  const [leadEstimate, setLeadEstimate] = useState('');
  const [leadNextAction, setLeadNextAction] = useState('');

  // Subscription form
  const [subClient, setSubClient] = useState('');
  const [subMonthly, setSubMonthly] = useState('');
  const [subSetup, setSubSetup] = useState('0,00');
  const [subCost, setSubCost] = useState('0,00');
  const [subStatus, setSubStatus] = useState<BusinessSubscription['status']>('active');
  const [subRevStatus, setSubRevStatus] = useState<RevenueStatus>('contracted');

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getBusinessDashboard(currency);
      setDashboard(data);
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível carregar os dados de negócios.'));
    } finally {
      setLoading(false);
    }
  }, [currency]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const leads = dashboard?.leads ?? [];
  const subscriptions = dashboard?.subscriptions ?? [];
  const metrics = dashboard?.metrics;

  const scopedSubscriptions = useMemo(
    () => subscriptions.filter((s) => s.currency === currency),
    [subscriptions, currency],
  );

  const pipelineBreakdown = useMemo(() => {
    const counts: Record<CrmStage, { count: number; valueCents: number }> = {
      lead: { count: 0, valueCents: 0 },
      qualified: { count: 0, valueCents: 0 },
      proposal: { count: 0, valueCents: 0 },
      negotiation: { count: 0, valueCents: 0 },
      won: { count: 0, valueCents: 0 },
      lost: { count: 0, valueCents: 0 },
    };
    for (const lead of leads) {
      const col = mapStageToKanbanColumn(lead.stage);
      counts[col].count += 1;
      if (lead.currency === currency) {
        counts[col].valueCents += lead.estimatedValueCents;
      }
    }
    const total = KANBAN_COLUMNS.reduce((acc, c) => acc + counts[c.stage].count, 0);
    return {
      total,
      rows: KANBAN_COLUMNS.map((col) => ({
        ...col,
        count: counts[col.stage].count,
        valueCents: counts[col.stage].valueCents,
        pct: total > 0 ? Math.round((counts[col.stage].count / total) * 100) : 0,
      })),
    };
  }, [leads, currency]);

  const extendedMetrics = metrics as
    | (NonNullable<typeof metrics> & { closedLeadsCount?: number; wonLeadsCount?: number })
    | undefined;
  const closedLeadsCount =
    extendedMetrics?.closedLeadsCount ??
    leads.filter((l) => l.stage === 'won' || l.stage === 'lost').length;
  const wonLeadsCount =
    extendedMetrics?.wonLeadsCount ??
    leads.filter((l) => l.stage === 'won').length;

  const openLeadSheet = (initialStage: CrmStage = 'lead') => {
    setFormError(null);
    setSheetMode('lead');
    setLeadName('');
    setLeadCompany('');
    setLeadStage(initialStage);
    setLeadEstimate('');
    setLeadNextAction('');
    setSheetOpen(true);
  };

  const openSubscriptionSheet = (sub?: BusinessSubscription) => {
    setFormError(null);
    setSheetMode('subscription');
    if (sub) {
      setEditingSubId(sub.id);
      setSubClient(sub.clientId);
      setSubMonthly((sub.monthlyCents / 100).toFixed(2).replace('.', ','));
      setSubSetup((sub.setupFeeCents / 100).toFixed(2).replace('.', ','));
      setSubCost((sub.operatingCostCents / 100).toFixed(2).replace('.', ','));
      setSubStatus(sub.status);
      setSubRevStatus(sub.revenueStatus);
    } else {
      setEditingSubId(null);
      setSubClient('');
      setSubMonthly('');
      setSubSetup('0,00');
      setSubCost('0,00');
      setSubStatus('active');
      setSubRevStatus('contracted');
    }
    setSheetOpen(true);
  };

  const handleOpenFinancePreview = async (subId: string) => {
    setError(null);
    setFormError(null);
    setSyncPreviewSubId(subId);
    setSyncPreview(null);
    setSheetMode('sync_preview');
    setSheetOpen(true);
    try {
      const preview = await previewSubscriptionFinanceSync(subId, { confirm: false });
      setSyncPreview(preview);
    } catch (err) {
      setFormError(formatApiError(err, 'Não foi possível gerar a prévia de sincronização.'));
    }
  };

  const handleConfirmFinanceSync = async () => {
    if (!syncPreviewSubId) return;
    setSubmitting(true);
    setFormError(null);
    try {
      const res = await previewSubscriptionFinanceSync(syncPreviewSubId, { confirm: true });
      setSyncPreview(res);
      setFeedback('Prévia confirmada com proteção contra duplicidade.');
      await loadDashboard();
    } catch (err) {
      setFormError(formatApiError(err, 'Não foi possível confirmar o envio.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSheetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      if (sheetMode === 'lead') {
        if (!leadName.trim()) {
          setFormError('Informe o nome do contato ou oportunidade.');
          setSubmitting(false);
          return;
        }
        const estimatedValueCents = parseCurrencyToCents(leadEstimate) ?? 0;
        await createBusinessLead({
          name: leadName.trim(),
          company: leadCompany.trim() || undefined,
          stage: leadStage,
          estimatedValueCents,
          currency,
          nextAction: leadNextAction.trim() || undefined,
        });
        setFeedback('Oportunidade adicionada ao pipeline.');
      } else if (sheetMode === 'subscription') {
        const monthlyCents = parseCurrencyToCents(subMonthly);
        const setupFeeCents = parseCurrencyToCents(subSetup) ?? 0;
        const operatingCostCents = parseCurrencyToCents(subCost) ?? 0;
        if (!subClient.trim() || monthlyCents === null) {
          setFormError('Informe o cliente e um valor mensal recorrente válido.');
          setSubmitting(false);
          return;
        }
        const payload = {
          clientId: subClient.trim(),
          currency,
          monthlyCents,
          setupFeeCents,
          operatingCostCents,
          status: subStatus,
          revenueStatus: subRevStatus,
        };
        if (editingSubId) {
          await updateBusinessSubscription(editingSubId, payload);
          setFeedback('Assinatura atualizada.');
        } else {
          await createBusinessSubscription(payload);
          setFeedback('Assinatura criada.');
        }
      }

      setSheetOpen(false);
      await loadDashboard();
    } catch (err) {
      setFormError(formatApiError(err, 'Não foi possível salvar.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleMoveLeadStage = async (lead: BusinessLead, nextStage: CrmStage) => {
    if (lead.stage === nextStage) return;
    setError(null);
    try {
      await updateBusinessLead(lead.id, { stage: nextStage });
      setFeedback(`"${lead.name}" movido para ${KANBAN_COLUMNS.find((c) => c.stage === nextStage)?.label ?? nextStage}.`);
      await loadDashboard();
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível mover a oportunidade.'));
    }
  };

  const handleDeleteLead = async (leadId: string) => {
    setError(null);
    try {
      await deleteBusinessLead(leadId);
      setFeedback('Oportunidade removida.');
      await loadDashboard();
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível excluir a oportunidade.'));
    }
  };

  const handleDeleteSubscription = async (subId: string) => {
    setError(null);
    try {
      await deleteBusinessSubscription(subId);
      setFeedback('Assinatura removida.');
      await loadDashboard();
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível excluir a assinatura.'));
    }
  };

  const tabs: Array<{ id: BusinessTab; label: string; count?: number }> = [
    { id: 'overview', label: 'Visão geral' },
    { id: 'kanban', label: 'CRM Kanban', count: leads.length },
    { id: 'revenue', label: 'Receita', count: scopedSubscriptions.length },
  ];

  const primaryActionLabel =
    activeTab === 'kanban' ? 'Novo lead' : 'Nova assinatura';

  return (
    <WorkspaceShell
      spaceId="business"
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      onBack={onBack}
      onClose={onClose}
      onSelectSpace={onSelectSpace}
      favoriteSpaces={favoriteSpaces}
      onToggleFavorite={onToggleFavorite}
      onRefresh={() => void loadDashboard()}
      loading={loading}
      headerExtra={
        <div
          role="group"
          aria-label="Moeda de exibição"
          className="inline-flex items-center p-0.5 rounded-full"
          style={{
            backgroundColor: 'var(--bg-card-soft)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          {(['BRL', 'USD'] as const).map((cur) => (
            <button
              key={cur}
              type="button"
              onClick={() => setCurrency(cur)}
              className="px-2.5 h-8 rounded-full text-[11px] font-semibold transition-colors"
              style={{
                backgroundColor: currency === cur ? 'var(--accent)' : 'transparent',
                color: currency === cur ? 'var(--accent-fg)' : 'var(--text-secondary)',
              }}
            >
              {cur}
            </button>
          ))}
        </div>
      }
      primaryAction={
        <button
          type="button"
          data-testid="business-primary-cta"
          aria-label={primaryActionLabel}
          title={primaryActionLabel}
          onClick={() => (activeTab === 'kanban' ? openLeadSheet() : openSubscriptionSheet())}
          className="inline-flex items-center gap-1.5 px-3.5 min-h-[44px] md:min-h-[36px] rounded-full text-xs font-medium transition-opacity hover:opacity-90"
          style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
        >
          <Plus size={14} />
          <span className="hidden sm:inline">{primaryActionLabel}</span>
        </button>
      }
      sheetOpen={sheetOpen}
      sheetTitle={
        sheetMode === 'lead'
          ? 'Nova oportunidade'
          : sheetMode === 'subscription'
            ? editingSubId
              ? 'Editar assinatura'
              : 'Nova assinatura recorrente'
            : 'Prévia de envio para Finanças'
      }
      onCloseSheet={() => setSheetOpen(false)}
      sheetContent={
        sheetMode === 'sync_preview' ? (
          <div className="space-y-4">
            {formError && <WorkspaceErrorBanner message={formError} />}
            {!syncPreview ? (
              <WorkspaceLoadingState label="Preparando prévia de lançamento..." />
            ) : (
              <>
                <div className="p-4 rounded-2xl space-y-2" style={{ backgroundColor: 'var(--bg-card-soft)' }}>
                  <p className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
                    Lançamento proposto
                  </p>
                  <p className="text-sm font-semibold">
                    {syncPreview.proposedFinanceEntry.description}
                  </p>
                  <p className="text-xl font-normal tabular-nums" style={{ fontFamily: 'var(--font-editorial)' }}>
                    {formatCurrencyCents(
                      syncPreview.proposedFinanceEntry.amountCents,
                      syncPreview.proposedFinanceEntry.currency,
                    )}
                  </p>
                  <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                    Natureza:{' '}
                    {syncPreview.proposedFinanceEntry.nature === 'real' ? 'Receita recebida' : 'Receita prevista'}
                  </p>
                </div>

                {syncPreview.alreadySynced ? (
                  <div
                    className="p-3.5 rounded-2xl text-xs flex items-center gap-2"
                    style={{ backgroundColor: 'var(--pastel-sage-bg)', color: 'var(--pastel-sage-fg)' }}
                  >
                    <CheckCircle2 size={15} />
                    <span>Esta parcela já foi marcada como sincronizada neste mês.</span>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleConfirmFinanceSync()}
                    className="w-full min-h-[44px] rounded-full text-xs font-semibold"
                    style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                  >
                    {submitting ? 'Confirmando...' : 'Confirmar sincronização'}
                  </button>
                )}
              </>
            )}
          </div>
        ) : (
          <form onSubmit={handleSheetSubmit} className="space-y-3.5">
            {formError && <WorkspaceErrorBanner message={formError} />}

            {sheetMode === 'lead' && (
              <>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Nome do contato ou projeto
                  </label>
                  <input
                    required
                    placeholder="Ex: Clínica Aurora"
                    value={leadName}
                    onChange={(e) => setLeadName(e.target.value)}
                    style={workspaceInputStyle}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                      Empresa (opcional)
                    </label>
                    <input
                      placeholder="Empresa ou clínica"
                      value={leadCompany}
                      onChange={(e) => setLeadCompany(e.target.value)}
                      style={workspaceInputStyle}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                      Etapa
                    </label>
                    <select
                      value={leadStage}
                      onChange={(e) => setLeadStage(e.target.value as CrmStage)}
                      style={workspaceInputStyle}
                    >
                      {KANBAN_COLUMNS.map((c) => (
                        <option key={c.stage} value={c.stage}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Valor estimado ({currency})
                  </label>
                  <input
                    inputMode="decimal"
                    placeholder="2500,00"
                    value={leadEstimate}
                    onChange={(e) => setLeadEstimate(e.target.value)}
                    style={workspaceInputStyle}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Próxima ação
                  </label>
                  <input
                    placeholder="Ex: Enviar proposta comercial revisada"
                    value={leadNextAction}
                    onChange={(e) => setLeadNextAction(e.target.value)}
                    style={workspaceInputStyle}
                  />
                </div>
              </>
            )}

            {sheetMode === 'subscription' && (
              <>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Cliente
                  </label>
                  <input
                    required
                    placeholder="Ex: Estúdio Horizonte"
                    value={subClient}
                    onChange={(e) => setSubClient(e.target.value)}
                    style={workspaceInputStyle}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                      Mensalidade MRR ({currency})
                    </label>
                    <input
                      required
                      inputMode="decimal"
                      placeholder="1500,00"
                      value={subMonthly}
                      onChange={(e) => setSubMonthly(e.target.value)}
                      style={workspaceInputStyle}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                      Taxa de implantação ({currency})
                    </label>
                    <input
                      inputMode="decimal"
                      placeholder="0,00"
                      value={subSetup}
                      onChange={(e) => setSubSetup(e.target.value)}
                      style={workspaceInputStyle}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2.5">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                      Custo/mês
                    </label>
                    <input
                      inputMode="decimal"
                      value={subCost}
                      onChange={(e) => setSubCost(e.target.value)}
                      style={workspaceInputStyle}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                      Situação
                    </label>
                    <select
                      value={subStatus}
                      onChange={(e) => setSubStatus(e.target.value as BusinessSubscription['status'])}
                      style={workspaceInputStyle}
                    >
                      {(Object.keys(SUB_STATUS_LABELS) as BusinessSubscription['status'][]).map((st) => (
                        <option key={st} value={st}>
                          {SUB_STATUS_LABELS[st]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                      Recebimento
                    </label>
                    <select
                      value={subRevStatus}
                      onChange={(e) => setSubRevStatus(e.target.value as RevenueStatus)}
                      style={workspaceInputStyle}
                    >
                      {(Object.keys(REVENUE_STATUS_LABELS) as RevenueStatus[]).map((rs) => (
                        <option key={rs} value={rs}>
                          {REVENUE_STATUS_LABELS[rs]}
                        </option>
                      ))}
                    </select>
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
              {submitting ? 'Salvando...' : 'Salvar'}
            </button>
          </form>
        )
      }
    >
      {error && <WorkspaceErrorBanner message={error} onRetry={() => void loadDashboard()} />}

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

      {loading && !dashboard ? (
        <WorkspaceLoadingState label="Carregando painel de negócios..." />
      ) : (
        <>
          {activeTab === 'overview' && (
            <div className="space-y-5">
              {/* Separated MRR, ARR, Setup Fee */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div className="meta-glass-card-hero p-5 sm:p-6">
                  <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    MRR recorrente ({currency})
                  </span>
                  <p
                    className="text-3xl sm:text-4xl font-normal tracking-tight tabular-nums mt-2"
                    style={{ fontFamily: 'var(--font-editorial)' }}
                    data-testid="business-mrr-value"
                  >
                    {formatCurrencyCents(metrics?.mrrCents ?? 0, currency)}
                  </p>
                  <p className="text-xs mt-1.5" style={{ color: 'var(--text-muted)' }}>
                    Exclui taxas únicas de implantação
                  </p>
                </div>

                <div className="meta-glass-card p-5 sm:p-6">
                  <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    ARR anualizado ({currency})
                  </span>
                  <p
                    className="text-3xl sm:text-4xl font-normal tracking-tight tabular-nums mt-2"
                    style={{ fontFamily: 'var(--font-editorial)' }}
                  >
                    {formatCurrencyCents(metrics?.arrCents ?? 0, currency)}
                  </p>
                  <p className="text-xs mt-1.5" style={{ color: 'var(--text-muted)' }}>
                    12 meses da base ativa em {currency}
                  </p>
                </div>

                <div className="meta-glass-card p-5 sm:p-6">
                  <span className="text-xs font-medium" style={{ color: 'var(--pastel-amber-fg)' }}>
                    Taxas de implantação (Setup)
                  </span>
                  <p
                    className="text-3xl sm:text-4xl font-normal tracking-tight tabular-nums mt-2"
                    style={{ fontFamily: 'var(--font-editorial)' }}
                  >
                    {formatCurrencyCents(metrics?.nonRecurringSetupCents ?? 0, currency)}
                  </p>
                  <p className="text-xs mt-1.5" style={{ color: 'var(--text-muted)' }}>
                    Receita pontual separada do MRR
                  </p>
                </div>
              </div>

              {/* Honest Secondary KPIs */}
              <div className="meta-glass-card overflow-hidden grid grid-cols-2 lg:grid-cols-4">
                <div className="p-4 sm:p-5">
                  <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    Clientes ativos
                  </span>
                  <p className="text-2xl font-normal tabular-nums mt-1" style={{ fontFamily: 'var(--font-editorial)' }}>
                    {metrics?.activeClientCount ?? 0}
                  </p>
                  <p className="text-[11px] mt-0.5 tabular-nums" style={{ color: 'var(--text-muted)' }}>
                    {metrics?.arpaCents !== null && metrics?.arpaCents !== undefined
                      ? `ARPA ${formatCurrencyCents(metrics.arpaCents, currency)}`
                      : 'Sem base ativa'}
                  </p>
                </div>

                <div
                  className="p-4 sm:p-5 border-l"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    Pipeline aberto
                  </span>
                  <p className="text-2xl font-normal tabular-nums mt-1" style={{ fontFamily: 'var(--font-editorial)' }}>
                    {metrics?.openPipelineCount ?? 0}
                  </p>
                  <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    {pluralizePt(leads.length, 'oportunidade total', 'oportunidades totais')}
                  </p>
                </div>

                <div
                  className="p-4 sm:p-5 border-t lg:border-t-0 lg:border-l"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    Margem bruta
                  </span>
                  {metrics?.grossMarginRatio !== null && metrics?.grossMarginRatio !== undefined ? (
                    <>
                      <p className="text-2xl font-normal tabular-nums mt-1" style={{ fontFamily: 'var(--font-editorial)' }}>
                        {Math.round(metrics.grossMarginRatio * 100)}%
                      </p>
                      <p className="text-[11px] mt-0.5 tabular-nums" style={{ color: 'var(--text-muted)' }}>
                        Lucro {formatCurrencyCents(metrics.grossProfitCents, currency)}
                      </p>
                    </>
                  ) : (metrics?.mrrCents ?? 0) > 0 ? (
                    <>
                      <p
                        className="text-sm font-medium mt-2 leading-snug"
                        style={{ color: 'var(--pastel-amber-fg)' }}
                        data-testid="business-gross-margin-unreported"
                      >
                        Custos não informados
                      </p>
                      <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        Informe o custo/mês nas assinaturas
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="text-2xl font-normal tabular-nums mt-1" style={{ fontFamily: 'var(--font-editorial)' }}>
                        —
                      </p>
                      <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        Sem receita ativa
                      </p>
                    </>
                  )}
                </div>

                <div
                  className="p-4 sm:p-5 border-t border-l lg:border-t-0"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    Taxa de conversão
                  </span>
                  {metrics?.conversionRate !== null && metrics?.conversionRate !== undefined ? (
                    <>
                      <p className="text-2xl font-normal tabular-nums mt-1" style={{ fontFamily: 'var(--font-editorial)' }}>
                        {Math.round(metrics.conversionRate * 100)}%
                      </p>
                      <p className="text-[11px] mt-0.5 tabular-nums" style={{ color: 'var(--text-muted)' }}>
                        {wonLeadsCount}/{closedLeadsCount}{' '}
                        {closedLeadsCount === 1 ? 'fechado' : 'fechados'}
                        {closedLeadsCount < 5 ? ' · amostra inicial' : ''}
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="text-2xl font-normal tabular-nums mt-1" style={{ fontFamily: 'var(--font-editorial)' }}>
                        —
                      </p>
                      <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        Sem negócios fechados
                      </p>
                    </>
                  )}
                </div>
              </div>

              {/* Attio/Stripe-style Proportional Pipeline Bar */}
              <section className="meta-glass-card p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold">Distribuição do pipeline</h2>
                    <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                      Proporção real das oportunidades registradas por etapa.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('kanban')}
                    className="text-xs font-medium inline-flex items-center gap-1 hover:underline"
                    style={{ color: 'var(--accent)' }}
                  >
                    Abrir CRM <ArrowUpRight size={13} />
                  </button>
                </div>

                {pipelineBreakdown.total === 0 ? (
                  <p className="text-xs py-2" style={{ color: 'var(--text-muted)' }}>
                    Nenhuma oportunidade cadastrada ainda.
                  </p>
                ) : (
                  <>
                    <div
                      className="h-2.5 w-full rounded-full overflow-hidden flex gap-0.5"
                      style={{ backgroundColor: 'var(--bg-card-soft)' }}
                      aria-label="Barra proporcional do pipeline"
                    >
                      {pipelineBreakdown.rows
                        .filter((r) => r.count > 0)
                        .map((row) => (
                          <div
                            key={row.stage}
                            style={{
                              width: `${Math.max(4, (row.count / pipelineBreakdown.total) * 100)}%`,
                              backgroundColor: row.badgeFg,
                            }}
                            title={`${row.label}: ${row.count}`}
                          />
                        ))}
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr style={{ color: 'var(--text-muted)' }}>
                            <th className="text-left font-medium pb-2">Etapa</th>
                            <th className="text-right font-medium pb-2">Negócios</th>
                            <th className="text-right font-medium pb-2">Participação</th>
                            <th className="text-right font-medium pb-2">Valor ({currency})</th>
                          </tr>
                        </thead>
                        <tbody>
                          {pipelineBreakdown.rows.map((row) => (
                            <tr
                              key={row.stage}
                              style={{ borderTop: '1px solid var(--border-subtle)' }}
                            >
                              <td className="py-2.5 flex items-center gap-2">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: row.badgeFg }}
                                />
                                <span className="font-medium">{row.label}</span>
                              </td>
                              <td className="py-2.5 text-right tabular-nums">{row.count}</td>
                              <td className="py-2.5 text-right tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                                {row.pct}%
                              </td>
                              <td className="py-2.5 text-right tabular-nums font-medium">
                                {formatCurrencyCents(row.valueCents, currency)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </section>

              {/* Quick Navigation Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <button
                  type="button"
                  onClick={() => setActiveTab('kanban')}
                  className="meta-glass-card p-5 text-left flex items-center justify-between gap-3 active:scale-[0.99]"
                >
                  <div>
                    <p className="text-sm font-semibold flex items-center gap-2">
                      <Users size={15} style={{ color: 'var(--accent)' }} />
                      Pipeline de vendas
                    </p>
                    <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
                      {leads.length === 0
                        ? 'Nenhuma oportunidade cadastrada ainda.'
                        : pluralizePt(leads.length, 'oportunidade acompanhada', 'oportunidades acompanhadas')}
                    </p>
                  </div>
                  <ArrowUpRight size={16} style={{ color: 'var(--text-muted)' }} />
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('revenue')}
                  className="meta-glass-card p-5 text-left flex items-center justify-between gap-3 active:scale-[0.99]"
                >
                  <div>
                    <p className="text-sm font-semibold">Assinaturas e receita recorrente</p>
                    <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
                      {scopedSubscriptions.length === 0
                        ? `Nenhuma assinatura registrada em ${currency}.`
                        : pluralizePt(scopedSubscriptions.length, 'contrato registrado', 'contratos registrados')}
                    </p>
                  </div>
                  <ArrowUpRight size={16} style={{ color: 'var(--text-muted)' }} />
                </button>
              </div>
            </div>
          )}

          {activeTab === 'kanban' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
                {KANBAN_COLUMNS.map((col, colIdx) => {
                  const colLeads = leads.filter(
                    (l) => mapStageToKanbanColumn(l.stage) === col.stage,
                  );
                  const prevCol = KANBAN_COLUMNS[colIdx - 1];
                  const nextCol = KANBAN_COLUMNS[colIdx + 1];

                  return (
                    <section
                      key={col.stage}
                      aria-label={`Coluna ${col.label}`}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        if (!draggingLeadId) return;
                        const found = leads.find((l) => l.id === draggingLeadId);
                        setDraggingLeadId(null);
                        if (found) void handleMoveLeadStage(found, col.stage);
                      }}
                      className="meta-glass-card p-3.5 flex flex-col gap-3 min-h-[280px]"
                    >
                      <div className="flex items-center justify-between gap-2 px-1">
                        <span
                          className="text-xs font-semibold px-2.5 py-1 rounded-full"
                          style={{ backgroundColor: col.badgeBg, color: col.badgeFg }}
                        >
                          {col.label}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs tabular-nums" style={{ color: 'var(--text-muted)' }}>
                            {colLeads.length}
                          </span>
                          <button
                            type="button"
                            aria-label={`Adicionar oportunidade em ${col.label}`}
                            onClick={() => openLeadSheet(col.stage)}
                            className="w-7 h-7 rounded-full inline-flex items-center justify-center"
                            style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}
                          >
                            <Plus size={13} />
                          </button>
                        </div>
                      </div>

                      {colLeads.length === 0 ? (
                        <div
                          className="flex-1 rounded-2xl p-4 flex items-center justify-center text-center"
                          style={{ backgroundColor: 'var(--bg-card-soft)' }}
                        >
                          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                            Nenhuma oportunidade nesta etapa
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          {colLeads.map((lead) => (
                            <div
                              key={lead.id}
                              draggable
                              onDragStart={() => setDraggingLeadId(lead.id)}
                              className="p-3.5 rounded-2xl space-y-2 cursor-grab active:cursor-grabbing"
                              style={{
                                backgroundColor: 'var(--bg-card-soft)',
                                border: '1px solid var(--border-subtle)',
                              }}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <p className="text-sm font-semibold truncate">{lead.name}</p>
                                  {lead.company && (
                                    <p className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                                      {lead.company}
                                    </p>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  aria-label={`Excluir ${lead.name}`}
                                  onClick={() => void handleDeleteLead(lead.id)}
                                  className="p-1 rounded-full shrink-0"
                                  style={{ color: 'var(--text-muted)' }}
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>

                              <p className="text-xs font-semibold tabular-nums" style={{ color: 'var(--accent)' }}>
                                {formatCurrencyCents(lead.estimatedValueCents, lead.currency)}
                              </p>

                              {lead.nextAction && (
                                <p className="text-[11px] leading-snug" style={{ color: 'var(--text-secondary)' }}>
                                  Próximo passo: {lead.nextAction}
                                </p>
                              )}

                              <div className="flex items-center justify-between gap-1.5 pt-1">
                                {prevCol ? (
                                  <button
                                    type="button"
                                    aria-label={`Voltar ${lead.name} para ${prevCol.label}`}
                                    onClick={() => void handleMoveLeadStage(lead, prevCol.stage)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium"
                                    style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
                                  >
                                    <ArrowLeft size={11} /> {prevCol.label}
                                  </button>
                                ) : (
                                  <span />
                                )}
                                {nextCol && (
                                  <button
                                    type="button"
                                    aria-label={`Avançar ${lead.name} para ${nextCol.label}`}
                                    onClick={() => void handleMoveLeadStage(lead, nextCol.stage)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium"
                                    style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                                  >
                                    {nextCol.label} <ArrowRight size={11} />
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>
            </div>
          )}

          {activeTab === 'revenue' && (
            <div className="space-y-4">
              {scopedSubscriptions.length === 0 ? (
                <WorkspaceEmptyState
                  title={`Nenhuma assinatura cadastrada em ${currency}`}
                  description="Cadastre contratos recorrentes mantendo mensalidades (MRR) e taxas de implantação rigorosamente separados."
                  actionLabel="Nova assinatura"
                  onAction={() => openSubscriptionSheet()}
                />
              ) : (
                <div className="meta-glass-card overflow-hidden">
                  {/* Desktop Attio/Stripe hairline table */}
                  <div className="hidden lg:block overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr style={{ color: 'var(--text-muted)' }}>
                          <th className="text-left font-medium px-5 py-3.5">Cliente</th>
                          <th className="text-left font-medium px-3 py-3.5">Situação</th>
                          <th className="text-left font-medium px-3 py-3.5">Recebimento</th>
                          <th className="text-right font-medium px-3 py-3.5">MRR</th>
                          <th className="text-right font-medium px-3 py-3.5">Setup</th>
                          <th className="text-right font-medium px-3 py-3.5">Custo/mês</th>
                          <th className="text-right font-medium px-5 py-3.5">Ações</th>
                        </tr>
                      </thead>
                      <tbody>
                        {scopedSubscriptions.map((sub) => (
                          <tr
                            key={sub.id}
                            style={{ borderTop: '1px solid var(--border-subtle)' }}
                          >
                            <td className="px-5 py-3.5 text-sm font-semibold">{sub.clientId}</td>
                            <td className="px-3 py-3.5">
                              <span
                                className="text-[11px] font-medium px-2.5 py-0.5 rounded-full"
                                style={{
                                  backgroundColor:
                                    sub.status === 'active'
                                      ? 'var(--pastel-sage-bg)'
                                      : sub.status === 'paused'
                                        ? 'var(--pastel-amber-bg)'
                                        : 'var(--pastel-rose-bg)',
                                  color:
                                    sub.status === 'active'
                                      ? 'var(--pastel-sage-fg)'
                                      : sub.status === 'paused'
                                        ? 'var(--pastel-amber-fg)'
                                        : 'var(--pastel-rose-fg)',
                                }}
                              >
                                {SUB_STATUS_LABELS[sub.status]}
                              </span>
                            </td>
                            <td className="px-3 py-3.5" style={{ color: 'var(--text-secondary)' }}>
                              {REVENUE_STATUS_LABELS[sub.revenueStatus]}
                            </td>
                            <td className="px-3 py-3.5 text-right tabular-nums font-semibold">
                              {formatCurrencyCents(sub.monthlyCents, sub.currency)}
                            </td>
                            <td className="px-3 py-3.5 text-right tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                              {formatCurrencyCents(sub.setupFeeCents, sub.currency)}
                            </td>
                            <td className="px-3 py-3.5 text-right tabular-nums" style={{ color: sub.operatingCostCents > 0 ? 'var(--text-secondary)' : 'var(--text-muted)' }}>
                              {sub.operatingCostCents > 0
                                ? formatCurrencyCents(sub.operatingCostCents, sub.currency)
                                : 'Não inf.'}
                            </td>
                            <td className="px-5 py-3.5">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleOpenFinancePreview(sub.id)}
                                  className="inline-flex items-center gap-1 px-2.5 h-8 rounded-full text-[11px] font-medium"
                                  style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                                >
                                  <Send size={11} /> Finanças
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openSubscriptionSheet(sub)}
                                  className="px-2.5 h-8 rounded-full text-[11px] font-medium"
                                  style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-primary)' }}
                                >
                                  Editar
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Excluir assinatura de ${sub.clientId}`}
                                  onClick={() => void handleDeleteSubscription(sub.id)}
                                  className="inline-flex items-center justify-center w-8 h-8 rounded-full"
                                  style={{
                                    backgroundColor: 'var(--pastel-rose-bg)',
                                    color: 'var(--pastel-rose-fg)',
                                  }}
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile / Tablet stacked hairline list */}
                  <ul className="lg:hidden">
                    {scopedSubscriptions.map((sub, idx) => (
                      <li
                        key={sub.id}
                        className="p-4 sm:p-5 flex flex-col gap-3"
                        style={idx > 0 ? { borderTop: '1px solid var(--border-subtle)' } : undefined}
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-sm font-semibold truncate">{sub.clientId}</p>
                            <span
                              className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                              style={{
                                backgroundColor:
                                  sub.status === 'active'
                                    ? 'var(--pastel-sage-bg)'
                                    : sub.status === 'paused'
                                      ? 'var(--pastel-amber-bg)'
                                      : 'var(--pastel-rose-bg)',
                                color:
                                  sub.status === 'active'
                                    ? 'var(--pastel-sage-fg)'
                                    : sub.status === 'paused'
                                      ? 'var(--pastel-amber-fg)'
                                      : 'var(--pastel-rose-fg)',
                              }}
                            >
                              {SUB_STATUS_LABELS[sub.status]}
                            </span>
                            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                              {REVENUE_STATUS_LABELS[sub.revenueStatus]}
                            </span>
                          </div>
                          <p className="text-xs tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                            MRR: <strong>{formatCurrencyCents(sub.monthlyCents, sub.currency)}</strong> · Setup:{' '}
                            {formatCurrencyCents(sub.setupFeeCents, sub.currency)} · Custo:{' '}
                            {sub.operatingCostCents > 0
                              ? formatCurrencyCents(sub.operatingCostCents, sub.currency)
                              : 'Não inf.'}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleOpenFinancePreview(sub.id)}
                            className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-full text-xs font-medium"
                            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                          >
                            <Send size={12} /> Enviar para Finanças
                          </button>
                          <button
                            type="button"
                            onClick={() => openSubscriptionSheet(sub)}
                            className="px-3 min-h-[38px] rounded-full text-xs font-medium"
                            style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-primary)' }}
                          >
                            Editar
                          </button>
                          <button
                            type="button"
                            aria-label={`Excluir assinatura de ${sub.clientId}`}
                            onClick={() => void handleDeleteSubscription(sub.id)}
                            className="inline-flex items-center justify-center w-9 h-9 rounded-full"
                            style={{
                              backgroundColor: 'var(--pastel-rose-bg)',
                              color: 'var(--pastel-rose-fg)',
                            }}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </WorkspaceShell>
  );
};
