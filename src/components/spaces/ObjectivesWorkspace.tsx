import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Plus,
  Trash2,
} from 'lucide-react';
import { SmoothCollapse } from '../MotionPrimitives';
import {
  createObjective,
  deleteObjective,
  formatApiError,
  formatCurrencyCents,
  formatShortDatePt,
  getObjectives,
  type LinkedModuleRef,
  type MetaObjective,
  type ObjectiveHorizon,
  type ObjectiveMetricKind,
  type ObjectiveMilestone,
  parseCurrencyToCents,
  pluralizePt,
  updateObjectiveProgress,
} from '../../services/v3ApiClient';
import {
  type SpaceId,
  type SpaceWorkspaceProps,
  WorkspaceEmptyState,
  WorkspaceErrorBanner,
  WorkspaceLoadingState,
  WorkspaceShell,
  workspaceInputStyle,
} from './WorkspaceShell';

type ObjectivesTab = 'overview' | 'roadmap' | 'milestones';

const HORIZON_LABELS: Record<ObjectiveHorizon, string> = {
  monthly: 'Mensal',
  quarterly: 'Trimestral',
  annual: 'Anual',
  long_term: 'Longo prazo',
};

const HORIZON_ORDER: readonly ObjectiveHorizon[] = ['monthly', 'quarterly', 'annual', 'long_term'];

const MODULE_LABELS: Record<LinkedModuleRef, string> = {
  finance: 'Finanças',
  study: 'Estudos',
  dev: 'Dev',
  business: 'Negócios',
  health: 'Saúde',
  calendar: 'Agenda',
  rpg: 'RPG',
  none: 'Sem vínculo',
};

const MODULE_TO_SPACE: Partial<Record<LinkedModuleRef, SpaceId>> = {
  finance: 'finance',
  study: 'study',
  dev: 'dev',
  business: 'business',
  health: 'health',
};

const STATUS_LABELS: Record<string, { label: string; bg: string; fg: string }> = {
  completed: { label: 'Concluído', bg: 'var(--pastel-sage-bg)', fg: 'var(--pastel-sage-fg)' },
  in_progress: { label: 'Em andamento', bg: 'var(--pastel-slate-bg)', fg: 'var(--pastel-slate-fg)' },
  blocked: { label: 'Bloqueado', bg: 'var(--pastel-rose-bg)', fg: 'var(--pastel-rose-fg)' },
  not_started: { label: 'Não iniciado', bg: 'var(--bg-card-soft)', fg: 'var(--text-muted)' },
};

const METRIC_KIND_OPTIONS: ReadonlyArray<{ id: ObjectiveMetricKind; label: string }> = [
  { id: 'quantity', label: 'Quantidade (ex: 8 / 10)' },
  { id: 'percent', label: 'Percentual (%)' },
  { id: 'finance_cents', label: 'Valor monetário (R$)' },
  { id: 'time_minutes', label: 'Tempo (minutos)' },
  { id: 'milestones', label: 'Marcos / Etapas' },
];

function computeLocalPercent(obj: MetaObjective): number {
  if (obj.progress) return obj.progress.percent;
  if (obj.milestones.length > 0 && (obj.metricKind === 'milestones' || obj.metricKind === 'checklist')) {
    const done = obj.milestones.filter((m) => m.done).length;
    return Math.round((done / obj.milestones.length) * 100);
  }
  if (obj.metricKind === 'percent') {
    if (Number.isFinite(obj.targetValue) && obj.targetValue > 0 && obj.targetValue !== 100) {
      return Math.max(0, Math.min(100, Math.round((obj.currentValue / obj.targetValue) * 100)));
    }
    return Math.max(0, Math.min(100, Math.round(obj.currentValue)));
  }
  if (obj.targetValue <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((obj.currentValue / obj.targetValue) * 100)));
}

function formatObjectiveMetric(obj: MetaObjective): string {
  if (obj.metricKind === 'milestones' || obj.metricKind === 'checklist') {
    const done = obj.milestones.filter((m) => m.done).length;
    return `${done} / ${obj.milestones.length} marcos`;
  }
  if (obj.metricKind === 'finance_cents') {
    return `${formatCurrencyCents(obj.currentValue, 'BRL')} / ${formatCurrencyCents(obj.targetValue, 'BRL')}`;
  }
  if (obj.metricKind === 'time_minutes') {
    return `${obj.currentValue} / ${obj.targetValue} min`;
  }
  if (obj.metricKind === 'percent' && (!obj.targetValue || obj.targetValue === 100)) {
    return `${Math.max(0, Math.round(obj.currentValue))}%`;
  }
  return `${obj.currentValue} / ${obj.targetValue}`;
}

function resolveStepDelta(obj: MetaObjective): number {
  if (obj.metricKind === 'finance_cents') return 10000; // R$ 100
  if (obj.metricKind === 'time_minutes') return 15;
  if (obj.targetValue > 0 && obj.targetValue <= 20) return 1;
  if (obj.targetValue > 20 && obj.targetValue <= 50) return 5;
  return 10;
}

function formatStepLabel(obj: MetaObjective, delta: number): string {
  const prefix = delta > 0 ? '+' : '';
  if (obj.metricKind === 'finance_cents') {
    return `${prefix}${formatCurrencyCents(delta, 'BRL')}`;
  }
  if (obj.metricKind === 'time_minutes') {
    return `${prefix}${delta}m`;
  }
  return `${prefix}${delta}`;
}

const PRIORITY_DOT: Record<MetaObjective['priority'], string> = {
  high: 'var(--pastel-rose-fg)',
  medium: 'var(--pastel-amber-fg)',
  low: 'var(--text-muted)',
};

export const ObjectivesWorkspace: React.FC<SpaceWorkspaceProps> = ({
  onBack,
  onClose,
  onSelectSpace,
  favoriteSpaces,
  onToggleFavorite,
}) => {
  const [activeTab, setActiveTab] = useState<ObjectivesTab>('overview');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [objectives, setObjectives] = useState<MetaObjective[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [horizonFilter, setHorizonFilter] = useState<'all' | ObjectiveHorizon>('all');

  // Sheet form
  const [sheetOpen, setSheetOpen] = useState(false);
  const [objTitle, setObjTitle] = useState('');
  const [objCategory, setObjCategory] = useState('Pessoal');
  const [objHorizon, setObjHorizon] = useState<ObjectiveHorizon>('quarterly');
  const [objPriority, setObjPriority] = useState<'high' | 'medium' | 'low'>('medium');
  const [objModule, setObjModule] = useState<LinkedModuleRef>('none');
  const [objMetricKind, setObjMetricKind] = useState<ObjectiveMetricKind>('quantity');
  const [objTarget, setObjTarget] = useState('10');
  const [objCurrent, setObjCurrent] = useState('0');
  const [objTargetDate, setObjTargetDate] = useState('');
  const [objMilestonesText, setObjMilestonesText] = useState('');

  // Inline milestone add
  const [newMilestoneByObj, setNewMilestoneByObj] = useState<Record<string, string>>({});

  const loadObjectives = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getObjectives();
      setObjectives(res.objectives ?? []);
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível carregar seus objetivos.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadObjectives();
  }, [loadObjectives]);

  const filteredObjectives = useMemo(() => {
    if (horizonFilter === 'all') return objectives;
    return objectives.filter((o) => o.horizon === horizonFilter);
  }, [objectives, horizonFilter]);

  const summaryStats = useMemo(() => {
    const total = objectives.length;
    const completed = objectives.filter((o) => computeLocalPercent(o) >= 100).length;
    const inProgress = objectives.filter((o) => {
      const pct = computeLocalPercent(o);
      return pct > 0 && pct < 100;
    }).length;
    const avgPercent =
      total > 0
        ? Math.round(objectives.reduce((acc, o) => acc + computeLocalPercent(o), 0) / total)
        : 0;
    return { total, completed, inProgress, avgPercent };
  }, [objectives]);

  const allMilestones = useMemo(() => {
    const rows: Array<{ objective: MetaObjective; milestone: ObjectiveMilestone }> = [];
    for (const obj of objectives) {
      for (const ms of obj.milestones) {
        rows.push({ objective: obj, milestone: ms });
      }
    }
    return rows;
  }, [objectives]);

  const handleCreateObjective = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!objTitle.trim()) {
      setFormError('Informe o título do objetivo.');
      return;
    }
    setSubmitting(true);
    try {
      const milestones = objMilestonesText
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((title) => ({ title, done: false }));

      const isFinance = objMetricKind === 'finance_cents';
      const parsedTarget = isFinance
        ? (parseCurrencyToCents(objTarget) ?? 0)
        : Math.max(1, Number(objTarget) || (objMetricKind === 'percent' ? 100 : 10));
      const parsedCurrent = isFinance
        ? (parseCurrencyToCents(objCurrent) ?? 0)
        : Math.max(0, Number(objCurrent) || 0);

      let resolvedMetricKind: ObjectiveMetricKind = objMetricKind;
      if (milestones.length > 0 && objMetricKind === 'milestones') {
        resolvedMetricKind = 'milestones';
      } else if (objMetricKind === 'percent' && parsedTarget > 0 && parsedTarget !== 100) {
        resolvedMetricKind = 'quantity';
      }

      await createObjective({
        title: objTitle.trim(),
        category: objCategory.trim() || 'Geral',
        horizon: objHorizon,
        priority: objPriority,
        linkedModule: objModule,
        metricKind: resolvedMetricKind,
        targetValue: parsedTarget,
        currentValue: parsedCurrent,
        targetDate: objTargetDate || undefined,
        milestones,
      });

      setObjTitle('');
      setObjCurrent('0');
      setObjTarget('10');
      setObjMetricKind('quantity');
      setObjTargetDate('');
      setObjMilestonesText('');
      setSheetOpen(false);
      setFeedback('Objetivo criado.');
      await loadObjectives();
    } catch (err) {
      setFormError(formatApiError(err, 'Não foi possível criar o objetivo.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleStepProgress = async (obj: MetaObjective, delta: number) => {
    setError(null);
    const nextValue = Math.max(0, Math.min(obj.targetValue || 100, obj.currentValue + delta));
    try {
      await updateObjectiveProgress(obj.id, { currentValue: nextValue });
      await loadObjectives();
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível atualizar o progresso.'));
    }
  };

  const handleToggleMilestone = async (obj: MetaObjective, milestoneId: string) => {
    setError(null);
    const updatedMilestones = obj.milestones.map((m) =>
      m.id === milestoneId ? { ...m, done: !m.done } : m,
    );
    try {
      await updateObjectiveProgress(obj.id, { milestones: updatedMilestones });
      await loadObjectives();
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível atualizar a etapa.'));
    }
  };

  const handleAddMilestone = async (obj: MetaObjective) => {
    const title = (newMilestoneByObj[obj.id] || '').trim();
    if (!title) return;
    setError(null);
    const updatedMilestones: ObjectiveMilestone[] = [
      ...obj.milestones,
      { id: `ms_${Date.now()}`, title, done: false },
    ];
    try {
      await updateObjectiveProgress(obj.id, { milestones: updatedMilestones });
      setNewMilestoneByObj((prev) => ({ ...prev, [obj.id]: '' }));
      await loadObjectives();
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível adicionar o marco.'));
    }
  };

  const handleDeleteObjective = async (id: string) => {
    setError(null);
    try {
      await deleteObjective(id);
      setFeedback('Objetivo removido.');
      await loadObjectives();
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível excluir o objetivo.'));
    }
  };

  const tabs: Array<{ id: ObjectivesTab; label: string; count?: number }> = [
    { id: 'overview', label: 'Visão geral', count: objectives.length },
    { id: 'roadmap', label: 'Roadmap' },
    { id: 'milestones', label: 'Milestones', count: allMilestones.length },
  ];

  const renderObjectiveRow = (obj: MetaObjective, index: number) => {
    const pct = computeLocalPercent(obj);
    const statusKey = obj.progress?.status ?? (pct >= 100 ? 'completed' : pct > 0 ? 'in_progress' : 'not_started');
    const st = STATUS_LABELS[statusKey] ?? STATUS_LABELS.not_started;
    const isExpanded = expandedId === obj.id;
    const targetSpace = MODULE_TO_SPACE[obj.linkedModule];
    const step = resolveStepDelta(obj);
    const doneMilestones = obj.milestones.filter((m) => m.done).length;

    return (
      <article
        key={obj.id}
        className="px-4 py-4 sm:px-6 sm:py-5 space-y-3"
        style={index > 0 ? { borderTop: '1px solid var(--border-subtle)' } : undefined}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: PRIORITY_DOT[obj.priority] }}
                title={`Prioridade ${obj.priority === 'high' ? 'alta' : obj.priority === 'low' ? 'baixa' : 'média'}`}
              />
              <h3
                className="text-lg sm:text-xl font-normal tracking-tight leading-snug"
                style={{ fontFamily: 'var(--font-editorial)' }}
              >
                {obj.title}
              </h3>
            </div>

            <div className="flex items-center gap-2 flex-wrap text-[11px]">
              <span
                className="font-medium px-2 py-0.5 rounded-full"
                style={{ backgroundColor: st.bg, color: st.fg }}
              >
                {st.label}
              </span>
              <span style={{ color: 'var(--text-secondary)' }}>
                {HORIZON_LABELS[obj.horizon]}
              </span>
              {obj.targetDate && (
                <span className="tabular-nums" style={{ color: 'var(--text-muted)' }}>
                  · Prazo {formatShortDatePt(obj.targetDate)}
                </span>
              )}
              {obj.linkedModule !== 'none' && (
                <button
                  type="button"
                  disabled={!targetSpace || !onSelectSpace}
                  onClick={() => targetSpace && onSelectSpace?.(targetSpace)}
                  className="inline-flex items-center gap-0.5 font-medium px-2 py-0.5 rounded-full disabled:cursor-default"
                  style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                >
                  {MODULE_LABELS[obj.linkedModule]}
                  {targetSpace && onSelectSpace && <ArrowUpRight size={11} />}
                </button>
              )}
              {obj.milestones.length > 0 && (
                <span className="tabular-nums" style={{ color: 'var(--text-muted)' }}>
                  · {doneMilestones}/{obj.milestones.length} marcos
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <div className="text-right pr-1">
              <p
                className="text-xl sm:text-2xl font-normal tabular-nums leading-none"
                style={{ fontFamily: 'var(--font-editorial)', color: 'var(--accent)' }}
              >
                {pct}%
              </p>
              <p className="text-[11px] tabular-nums mt-0.5" style={{ color: 'var(--text-muted)' }}>
                {formatObjectiveMetric(obj)}
              </p>
            </div>
            <button
              type="button"
              aria-label={isExpanded ? 'Recolher detalhes' : 'Expandir detalhes'}
              aria-expanded={isExpanded}
              onClick={() => setExpandedId(isExpanded ? null : obj.id)}
              className="w-8 h-8 rounded-full inline-flex items-center justify-center transition-colors"
              style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}
            >
              {isExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            </button>
            <button
              type="button"
              aria-label={`Excluir objetivo ${obj.title}`}
              onClick={() => void handleDeleteObjective(obj.id)}
              className="w-8 h-8 rounded-full inline-flex items-center justify-center transition-opacity hover:opacity-80"
              style={{ backgroundColor: 'var(--pastel-rose-bg)', color: 'var(--pastel-rose-fg)' }}
            >
              <Trash2 size={13} />
            </button>
          </div>
        </div>

        {/* Soft Things-3 progress bar */}
        <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--ring-track)' }}>
          <div
            className="h-full rounded-full transition-[width] duration-300"
            style={{
              width: `${pct}%`,
              backgroundColor: statusKey === 'completed' ? 'var(--pastel-sage-fg)' : 'var(--accent)',
            }}
          />
        </div>

        {/* Direct Progress Controls */}
        {obj.metricKind !== 'milestones' && obj.metricKind !== 'checklist' && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <span className="text-xs tabular-nums" style={{ color: 'var(--text-secondary)' }}>
              {formatObjectiveMetric(obj)}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleStepProgress(obj, -step)}
                className="meta-glass-pill px-3 min-h-[32px] text-xs font-medium tabular-nums active:scale-[0.96]"
                style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}
              >
                {formatStepLabel(obj, -step)}
              </button>
              <button
                type="button"
                onClick={() => void handleStepProgress(obj, step)}
                className="meta-glass-pill px-3 min-h-[32px] text-xs font-semibold tabular-nums active:scale-[0.96]"
                style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                {formatStepLabel(obj, step)}
              </button>
            </div>
          </div>
        )}

        {/* Expandable Milestones Disclosure */}
        <SmoothCollapse open={isExpanded}>
          <div
            className="pt-3.5 mt-2 space-y-2.5"
            style={{ borderTop: '1px solid var(--border-subtle)' }}
          >
            <p className="text-xs font-semibold tabular-nums" style={{ color: 'var(--text-secondary)' }}>
              Marcos ({doneMilestones}/{obj.milestones.length})
            </p>
            {obj.milestones.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Nenhum marco cadastrado ainda.
              </p>
            ) : (
              <ul className="space-y-1">
                {obj.milestones.map((ms) => (
                  <li key={ms.id}>
                    <button
                      type="button"
                      onClick={() => void handleToggleMilestone(obj, ms.id)}
                      className="w-full flex items-center gap-2.5 text-left py-1.5 px-2 -mx-2 rounded-xl text-xs sm:text-sm transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.03] active:scale-[0.99]"
                    >
                      {ms.done ? (
                        <CheckCircle2
                          size={17}
                          style={{ color: 'var(--pastel-sage-fg)' }}
                          className="shrink-0 animate-pop-check"
                        />
                      ) : (
                        <Circle size={17} style={{ color: 'var(--text-muted)' }} className="shrink-0" />
                      )}
                      <span className={ms.done ? 'line-through opacity-60' : ''}>{ms.title}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <div className="flex gap-2 pt-1">
              <input
                aria-label={`Novo marco para ${obj.title}`}
                placeholder="Adicionar novo marco..."
                value={newMilestoneByObj[obj.id] ?? ''}
                onChange={(e) =>
                  setNewMilestoneByObj((prev) => ({ ...prev, [obj.id]: e.target.value }))
                }
                style={workspaceInputStyle}
              />
              <button
                type="button"
                onClick={() => void handleAddMilestone(obj)}
                className="meta-glass-pill px-4 min-h-[44px] text-xs font-semibold shrink-0 active:scale-[0.97]"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                Adicionar
              </button>
            </div>
          </div>
        </SmoothCollapse>
      </article>
    );
  };

  return (
    <WorkspaceShell
      spaceId="objectives"
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      onBack={onBack}
      onClose={onClose}
      onSelectSpace={onSelectSpace}
      favoriteSpaces={favoriteSpaces}
      onToggleFavorite={onToggleFavorite}
      onRefresh={() => void loadObjectives()}
      loading={loading}
      primaryAction={
        <button
          type="button"
          data-testid="objectives-primary-cta"
          aria-label="Novo objetivo"
          title="Novo objetivo"
          onClick={() => {
            setFormError(null);
            setSheetOpen(true);
          }}
          className="inline-flex items-center gap-1.5 px-3.5 min-h-[44px] md:min-h-[36px] rounded-full text-xs font-medium transition-opacity hover:opacity-90"
          style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
        >
          <Plus size={14} />
          <span className="hidden sm:inline">Novo objetivo</span>
        </button>
      }
      sheetOpen={sheetOpen}
      sheetTitle="Novo objetivo"
      onCloseSheet={() => setSheetOpen(false)}
      sheetContent={
        <form onSubmit={handleCreateObjective} className="space-y-3.5">
          {formError && <WorkspaceErrorBanner message={formError} />}

          <div className="space-y-1.5">
            <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              Título do objetivo
            </label>
            <input
              required
              placeholder="Ex: Consolidar reserva financeira, Lançar versão 3.0"
              value={objTitle}
              onChange={(e) => setObjTitle(e.target.value)}
              style={workspaceInputStyle}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Horizonte
              </label>
              <select
                value={objHorizon}
                onChange={(e) => setObjHorizon(e.target.value as ObjectiveHorizon)}
                style={workspaceInputStyle}
              >
                {HORIZON_ORDER.map((h) => (
                  <option key={h} value={h}>
                    {HORIZON_LABELS[h]}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Espaço vinculado
              </label>
              <select
                value={objModule}
                onChange={(e) => setObjModule(e.target.value as LinkedModuleRef)}
                style={workspaceInputStyle}
              >
                {(Object.keys(MODULE_LABELS) as LinkedModuleRef[]).map((mod) => (
                  <option key={mod} value={mod}>
                    {MODULE_LABELS[mod]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Tipo de meta
              </label>
              <select
                value={objMetricKind}
                onChange={(e) => {
                  const nextKind = e.target.value as ObjectiveMetricKind;
                  setObjMetricKind(nextKind);
                  if (nextKind === 'percent') setObjTarget('100');
                  else if (nextKind === 'quantity' && objTarget === '100') setObjTarget('10');
                  else if (nextKind === 'finance_cents') setObjTarget('1000,00');
                  else if (nextKind === 'time_minutes') setObjTarget('120');
                }}
                style={workspaceInputStyle}
              >
                {METRIC_KIND_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Prioridade
              </label>
              <select
                value={objPriority}
                onChange={(e) => setObjPriority(e.target.value as 'high' | 'medium' | 'low')}
                style={workspaceInputStyle}
              >
                <option value="high">Alta</option>
                <option value="medium">Média</option>
                <option value="low">Baixa</option>
              </select>
            </div>
          </div>

          {objMetricKind !== 'milestones' && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  {objMetricKind === 'finance_cents' ? 'Valor atual (R$)' : 'Valor atual'}
                </label>
                <input
                  type={objMetricKind === 'finance_cents' ? 'text' : 'number'}
                  inputMode={objMetricKind === 'finance_cents' ? 'decimal' : 'numeric'}
                  min={0}
                  value={objCurrent}
                  onChange={(e) => setObjCurrent(e.target.value)}
                  style={workspaceInputStyle}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  {objMetricKind === 'finance_cents' ? 'Meta final (R$)' : 'Meta final'}
                </label>
                <input
                  type={objMetricKind === 'finance_cents' ? 'text' : 'number'}
                  inputMode={objMetricKind === 'finance_cents' ? 'decimal' : 'numeric'}
                  min={1}
                  value={objTarget}
                  onChange={(e) => setObjTarget(e.target.value)}
                  style={workspaceInputStyle}
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Categoria
              </label>
              <input
                value={objCategory}
                onChange={(e) => setObjCategory(e.target.value)}
                style={workspaceInputStyle}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Data alvo (opcional)
              </label>
              <input
                type="date"
                value={objTargetDate}
                onChange={(e) => setObjTargetDate(e.target.value)}
                style={workspaceInputStyle}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              Marcos iniciais (um por linha, opcional)
            </label>
            <textarea
              rows={3}
              placeholder={'Definir escopo\nConcluir primeira entrega\nValidar resultado'}
              value={objMilestonesText}
              onChange={(e) => setObjMilestonesText(e.target.value)}
              style={{ ...workspaceInputStyle, minHeight: '84px' }}
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[44px] rounded-full text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            {submitting ? 'Salvando...' : 'Criar objetivo'}
          </button>
        </form>
      }
    >
      {error && <WorkspaceErrorBanner message={error} onRetry={() => void loadObjectives()} />}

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

      {loading && objectives.length === 0 ? (
        <WorkspaceLoadingState label="Carregando objetivos..." />
      ) : (
        <>
          {activeTab === 'overview' && (
            <div className="space-y-5">
              {/* Asymmetric Things-3 Summary Hero + Hairline Stats */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
                <div className="meta-glass-card-hero lg:col-span-5 p-5 sm:p-6 flex flex-col justify-between gap-4">
                  <div>
                    <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                      Progresso médio observado
                    </span>
                    <p
                      className="text-4xl sm:text-5xl font-normal tracking-tight tabular-nums mt-1.5 leading-none"
                      style={{ fontFamily: 'var(--font-editorial)' }}
                    >
                      {summaryStats.avgPercent}%
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--ring-track)' }}>
                      <div
                        className="h-full rounded-full transition-[width] duration-300"
                        style={{ width: `${summaryStats.avgPercent}%`, backgroundColor: 'var(--accent)' }}
                      />
                    </div>
                    <p className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                      {pluralizePt(summaryStats.total, 'objetivo acompanhado', 'objetivos acompanhados')}
                    </p>
                  </div>
                </div>

                <div className="meta-glass-card lg:col-span-7 grid grid-cols-3 divide-x" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="p-4 sm:p-6 flex flex-col justify-center">
                    <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                      Ativos
                    </span>
                    <p
                      className="text-3xl sm:text-4xl font-normal tabular-nums mt-2"
                      style={{ fontFamily: 'var(--font-editorial)' }}
                    >
                      {summaryStats.total}
                    </p>
                  </div>
                  <div className="p-4 sm:p-6 flex flex-col justify-center" style={{ borderColor: 'var(--border-subtle)' }}>
                    <span className="text-xs font-medium" style={{ color: 'var(--pastel-slate-fg)' }}>
                      Andamento
                    </span>
                    <p
                      className="text-3xl sm:text-4xl font-normal tabular-nums mt-2"
                      style={{ fontFamily: 'var(--font-editorial)' }}
                    >
                      {summaryStats.inProgress}
                    </p>
                  </div>
                  <div className="p-4 sm:p-6 flex flex-col justify-center" style={{ borderColor: 'var(--border-subtle)' }}>
                    <span className="text-xs font-medium" style={{ color: 'var(--pastel-sage-fg)' }}>
                      Concluídos
                    </span>
                    <p
                      className="text-3xl sm:text-4xl font-normal tabular-nums mt-2"
                      style={{ fontFamily: 'var(--font-editorial)' }}
                    >
                      {summaryStats.completed}
                    </p>
                  </div>
                </div>
              </div>

              {/* Horizon Filter Pills */}
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {(
                  [
                    { id: 'all', label: 'Todos os horizontes' },
                    ...HORIZON_ORDER.map((h) => ({ id: h, label: HORIZON_LABELS[h] })),
                  ] as Array<{ id: 'all' | ObjectiveHorizon; label: string }>
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setHorizonFilter(item.id)}
                    className="meta-glass-pill px-3.5 min-h-[36px] text-xs font-medium whitespace-nowrap active:scale-[0.97]"
                    style={{
                      backgroundColor:
                        horizonFilter === item.id ? 'var(--accent)' : 'var(--bg-card)',
                      color:
                        horizonFilter === item.id ? 'var(--accent-fg)' : 'var(--text-secondary)',
                    }}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {filteredObjectives.length === 0 ? (
                <WorkspaceEmptyState
                  title="Nenhum objetivo cadastrado"
                  description="Defina objetivos mensais, trimestrais, anuais ou de longo prazo com marcos verificáveis."
                  actionLabel="Criar primeiro objetivo"
                  onAction={() => setSheetOpen(true)}
                />
              ) : (
                <div className="meta-glass-card overflow-hidden">
                  {filteredObjectives.map(renderObjectiveRow)}
                </div>
              )}
            </div>
          )}

          {activeTab === 'roadmap' && (
            <div className="space-y-5">
              {objectives.length === 0 ? (
                <WorkspaceEmptyState
                  title="Seu roadmap está vazio"
                  description="Crie objetivos para distribuí-los entre Mensal, Trimestral, Anual e Longo prazo."
                  actionLabel="Criar objetivo"
                  onAction={() => setSheetOpen(true)}
                />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {HORIZON_ORDER.map((horizon) => {
                    const group = objectives.filter((o) => o.horizon === horizon);
                    return (
                      <section key={horizon} className="meta-glass-card p-5 space-y-3">
                        <div className="flex items-center justify-between">
                          <h2 className="text-sm font-semibold">{HORIZON_LABELS[horizon]}</h2>
                          <span className="text-xs tabular-nums" style={{ color: 'var(--text-muted)' }}>
                            {pluralizePt(group.length, 'objetivo', 'objetivos')}
                          </span>
                        </div>
                        {group.length === 0 ? (
                          <p className="text-xs py-4" style={{ color: 'var(--text-muted)' }}>
                            Nenhum objetivo neste horizonte.
                          </p>
                        ) : (
                          <div>
                            {group.map((o, idx) => {
                              const pct = computeLocalPercent(o);
                              return (
                                <div
                                  key={o.id}
                                  className="py-3 space-y-2"
                                  style={idx > 0 ? { borderTop: '1px solid var(--border-subtle)' } : undefined}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <p className="text-sm font-medium leading-snug">{o.title}</p>
                                    <span className="text-xs font-semibold tabular-nums shrink-0" style={{ color: 'var(--accent)' }}>
                                      {pct}%
                                    </span>
                                  </div>
                                  <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--ring-track)' }}>
                                    <div
                                      className="h-full rounded-full transition-[width] duration-300"
                                      style={{ width: `${pct}%`, backgroundColor: 'var(--accent)' }}
                                    />
                                  </div>
                                  <p className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                                    {formatObjectiveMetric(o)}
                                  </p>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </section>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === 'milestones' && (
            <div className="space-y-4">
              {allMilestones.length === 0 ? (
                <WorkspaceEmptyState
                  title="Nenhum marco cadastrado"
                  description="Expanda qualquer objetivo na Visão geral para adicionar marcos e acompanhar sua execução passo a passo."
                  actionLabel="Ir para Visão geral"
                  onAction={() => setActiveTab('overview')}
                />
              ) : (
                <div className="meta-glass-card overflow-hidden">
                  <ul>
                    {allMilestones.map(({ objective, milestone }, idx) => (
                      <li
                        key={`${objective.id}_${milestone.id}`}
                        className="px-5 py-3.5"
                        style={idx > 0 ? { borderTop: '1px solid var(--border-subtle)' } : undefined}
                      >
                        <button
                          type="button"
                          onClick={() => void handleToggleMilestone(objective, milestone.id)}
                          className="w-full flex items-center justify-between gap-3 text-left"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            {milestone.done ? (
                              <CheckCircle2 size={17} style={{ color: 'var(--pastel-sage-fg)' }} className="shrink-0" />
                            ) : (
                              <Circle size={17} style={{ color: 'var(--text-muted)' }} className="shrink-0" />
                            )}
                            <div className="min-w-0">
                              <p
                                className={`text-sm font-medium truncate ${
                                  milestone.done ? 'line-through opacity-65' : ''
                                }`}
                              >
                                {milestone.title}
                              </p>
                              <p className="text-xs truncate mt-0.5" style={{ color: 'var(--text-muted)' }}>
                                {objective.title} · {HORIZON_LABELS[objective.horizon]}
                              </p>
                            </div>
                          </div>
                          <span
                            className="text-[11px] font-medium px-2.5 py-0.5 rounded-full shrink-0"
                            style={{
                              backgroundColor: milestone.done
                                ? 'var(--pastel-sage-bg)'
                                : 'var(--bg-card-soft)',
                              color: milestone.done
                                ? 'var(--pastel-sage-fg)'
                                : 'var(--text-secondary)',
                            }}
                          >
                            {milestone.done ? 'Feito' : 'Pendente'}
                          </span>
                        </button>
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
