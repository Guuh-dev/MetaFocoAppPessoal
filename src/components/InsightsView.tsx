import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronDown, ChevronUp, Loader2, Sparkles } from 'lucide-react';
import type { AIWeeklyDiagnostic, AppState, SundayReview } from '../types/meta';
import {
  buildWeeklyChartSeries,
  calculateWeeklySummary,
  formatCompactNumber,
  getWeekStartISO,
} from '../utils/metaEngine';
import { COLOR_STYLES } from './IconBadge';
import { requestWeeklyDiagnostic } from '../services/aiService';
import { META_EASE, SmoothCollapse } from './MotionPrimitives';

interface InsightsViewProps {
  state: AppState;
  todayStr: string;
  onSaveSundayReview: (review: Omit<SundayReview, 'id' | 'createdAt'>) => void;
}

export const InsightsView: React.FC<InsightsViewProps> = ({
  state,
  todayStr,
  onSaveSundayReview,
}) => {
  const weeklySeries = useMemo(
    () => buildWeeklyChartSeries(state, todayStr),
    [state, todayStr],
  );
  const summary = useMemo(
    () => calculateWeeklySummary(state, todayStr),
    [state, todayStr],
  );

  const [selectedWeekIdx, setSelectedWeekIdx] = useState<number>(weeklySeries.length - 1);
  const [diagnostic, setDiagnostic] = useState<AIWeeklyDiagnostic | null>(null);
  const [diagLoading, setDiagLoading] = useState(false);
  const [diagError, setDiagError] = useState<string | null>(null);

  // Sunday Review form state
  const currentWeekStart = getWeekStartISO(todayStr);
  const [editingWeekStart, setEditingWeekStart] = useState(currentWeekStart);
  const existingForEditingWeek = state.sundayReviews.find(
    (r) => r.weekStart === editingWeekStart,
  );

  const [conversations, setConversations] = useState(existingForEditingWeek?.conversations ?? 0);
  const [deliveries, setDeliveries] = useState(existingForEditingWeek?.deliveries ?? 0);
  const [fixedCost, setFixedCost] = useState(existingForEditingWeek?.fixedCost ?? '');
  const [marginPerSale, setMarginPerSale] = useState(existingForEditingWeek?.marginPerSale ?? '');
  const [whatWorked, setWhatWorked] = useState(existingForEditingWeek?.whatWorked ?? '');
  const [whatBlocked, setWhatBlocked] = useState(existingForEditingWeek?.whatBlocked ?? '');
  const [showPastReviews, setShowPastReviews] = useState(false);

  useEffect(() => {
    setSelectedWeekIdx((prev) => Math.min(prev, Math.max(0, weeklySeries.length - 1)));
  }, [weeklySeries.length]);

  useEffect(() => {
    setEditingWeekStart(currentWeekStart);
  }, [currentWeekStart]);

  useEffect(() => {
    setConversations(existingForEditingWeek?.conversations ?? 0);
    setDeliveries(existingForEditingWeek?.deliveries ?? 0);
    setFixedCost(existingForEditingWeek?.fixedCost ?? '');
    setMarginPerSale(existingForEditingWeek?.marginPerSale ?? '');
    setWhatWorked(existingForEditingWeek?.whatWorked ?? '');
    setWhatBlocked(existingForEditingWeek?.whatBlocked ?? '');
  }, [existingForEditingWeek?.id, editingWeekStart]);

  // Last 4 weeks XP for monthly summary
  const last4Weeks = weeklySeries.slice(-4);
  const monthXp = last4Weeks.reduce((acc, w) => acc + w.xp, 0);
  const monthMissions = last4Weeks.reduce((acc, w) => acc + w.completedMissions, 0);
  const avgWeeklyXp =
    weeklySeries.length > 0
      ? Math.round(weeklySeries.reduce((acc, w) => acc + w.xp, 0) / weeklySeries.length)
      : 0;
  const maxWeekXp = Math.max(100, ...weeklySeries.map((w) => w.xp));
  const previousWeekXp =
    weeklySeries.length >= 2 ? weeklySeries[weeklySeries.length - 2].xp : 0;

  // Donut chart segments
  const totalAttrXp = state.attributes.reduce((acc, a) => acc + a.xp, 0);
  const donutRadius = 46;
  const donutCircumference = 2 * Math.PI * donutRadius;

  const donutSegments = useMemo(() => {
    let offset = 0;
    const denom = Math.max(1, totalAttrXp);
    return state.attributes
      .slice()
      .sort((a, b) => b.xp - a.xp)
      .map((attr) => {
        const fraction = attr.xp / denom;
        const dash = fraction * donutCircumference;
        const segment = {
          attr,
          color: (COLOR_STYLES[attr.color] || COLOR_STYLES.sage).fg,
          dash,
          offset,
        };
        offset += dash;
        return segment;
      });
  }, [state.attributes, totalAttrXp, donutCircumference]);

  const activeBar = weeklySeries[Math.min(selectedWeekIdx, weeklySeries.length - 1)];

  const handleGenerateDiagnostic = async () => {
    setDiagLoading(true);
    setDiagError(null);
    try {
      const result = await requestWeeklyDiagnostic({
        summary,
        previousWeekXp,
        sundayReview:
          whatWorked || whatBlocked
            ? { whatWorked, whatBlocked }
            : state.sundayReviews[0]
              ? {
                  whatWorked: state.sundayReviews[0].whatWorked,
                  whatBlocked: state.sundayReviews[0].whatBlocked,
                }
              : undefined,
      });
      setDiagnostic(result);
    } catch (err) {
      setDiagError(
        err instanceof Error
          ? err.message
          : 'Não foi possível gerar o diagnóstico agora.',
      );
    } finally {
      setDiagLoading(false);
    }
  };

  const handleSubmitReview = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveSundayReview({
      weekStart: editingWeekStart,
      conversations: Math.max(0, Number(conversations) || 0),
      deliveries: Math.max(0, Number(deliveries) || 0),
      fixedCost: fixedCost.trim(),
      marginPerSale: marginPerSale.trim(),
      whatWorked: whatWorked.trim(),
      whatBlocked: whatBlocked.trim(),
    });
  };

  const weekDeltaPct =
    previousWeekXp > 0
      ? Math.round(((summary.weekXp - previousWeekXp) / previousWeekXp) * 100)
      : null;

  return (
    <div className="space-y-5 pb-28">
      {/* Header */}
      <header className="pt-2">
        <h1
          className="font-serif-editorial text-[30px] font-semibold leading-tight"
          style={{ color: 'var(--text-primary)' }}
        >
          Insights
        </h1>
      </header>

      {/* Mint Hero Summary Card */}
      <section
        aria-label="XP no mês"
        className="rounded-[24px] p-5 animate-fade-up"
        style={{ backgroundColor: 'var(--bg-hero)', animationDelay: '60ms' }}
      >
        <p className="text-[13px] font-medium" style={{ color: 'var(--text-secondary)' }}>
          XP no mês
        </p>
        <p
          className="text-[36px] font-bold leading-tight mt-1 tabular-nums"
          style={{ color: 'var(--text-primary)' }}
        >
          {monthXp.toLocaleString('pt-BR')} XP
        </p>
        <p className="text-[13px] mt-1 tabular-nums" style={{ color: 'var(--text-secondary)' }}>
          {monthMissions} missões concluídas · {summary.completionPercent}% constância na semana
        </p>
      </section>

      {/* Weekly Consistency Bar Chart Card */}
      <section
        aria-label="Constância semanal"
        className="rounded-[24px] p-5 border space-y-4"
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-subtle)',
          boxShadow: '0 1px 4px rgba(28, 25, 23, 0.03)',
        }}
      >
        <div>
          <p className="text-[13px] font-medium" style={{ color: 'var(--text-secondary)' }}>
            Constância semanal
          </p>
          <p
            className="text-[18px] font-bold mt-0.5 tabular-nums"
            style={{ color: 'var(--text-primary)' }}
          >
            Média {avgWeeklyXp.toLocaleString('pt-BR')} XP / semana
          </p>
        </div>

        <div className="h-[156px] flex items-end justify-between gap-2 pt-4">
          {weeklySeries.map((entry, idx) => {
            const heightPct = Math.max(8, Math.round((entry.xp / maxWeekXp) * 100));
            const isSelected = idx === selectedWeekIdx;
            const isCurrent = idx === weeklySeries.length - 1;
            const barColor =
              isSelected || isCurrent ? 'var(--accent)' : 'var(--chart-bar-muted)';

            return (
              <button
                key={entry.weekLabel}
                type="button"
                onClick={() => setSelectedWeekIdx(idx)}
                aria-label={`${entry.weekLabel}: ${entry.xp} XP, ${entry.completedMissions} missões`}
                className="flex-1 h-full flex flex-col items-center justify-end gap-2 group"
              >
                <div className="w-full flex-1 flex items-end justify-center">
                  <div
                    className="w-full max-w-[22px] rounded-full transition-all duration-300"
                    style={{
                      height: `${heightPct}%`,
                      backgroundColor: barColor,
                      opacity: isSelected ? 1 : isCurrent ? 0.9 : 0.78,
                    }}
                  />
                </div>
                <span
                  className={`text-[11px] tabular-nums ${isSelected ? 'font-bold' : 'font-medium'}`}
                  style={{
                    color: isSelected ? 'var(--accent)' : 'var(--text-muted)',
                  }}
                >
                  {entry.weekLabel}
                </span>
              </button>
            );
          })}
        </div>

        {activeBar && (
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={activeBar.weekLabel}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.3, ease: META_EASE }}
              className="pt-3 border-t flex items-center justify-between text-[12.5px] tabular-nums"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
            >
              <span>
                <strong style={{ color: 'var(--text-primary)' }}>{activeBar.weekLabel}</strong> ·{' '}
                {activeBar.xp.toLocaleString('pt-BR')} XP
              </span>
              <span>
                {activeBar.completedMissions} missões · {activeBar.focusMinutes} min foco
              </span>
            </motion.div>
          </AnimatePresence>
        )}
      </section>

      {/* XP by Attribute Donut Chart Card */}
      <section
        aria-label="XP por atributo"
        className="rounded-[24px] p-5 border space-y-4"
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-subtle)',
          boxShadow: '0 1px 4px rgba(28, 25, 23, 0.03)',
        }}
      >
        <h2 className="text-[16px] font-semibold" style={{ color: 'var(--text-primary)' }}>
          XP por atributo
        </h2>

        <div className="flex items-center gap-5">
          <div className="relative w-[132px] h-[132px] shrink-0 flex items-center justify-center">
            <svg viewBox="0 0 120 120" className="w-full h-full -rotate-90" aria-hidden="true">
              <circle
                cx="60"
                cy="60"
                r={donutRadius}
                fill="none"
                stroke="var(--bg-card-soft)"
                strokeWidth="16"
              />
              {donutSegments.map((seg) => (
                <circle
                  key={seg.attr.id}
                  cx="60"
                  cy="60"
                  r={donutRadius}
                  fill="none"
                  stroke={seg.color}
                  strokeWidth="16"
                  strokeDasharray={`${Math.max(0, seg.dash - 2)} ${donutCircumference}`}
                  strokeDashoffset={-seg.offset}
                />
              ))}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
              <span
                className="text-[18px] font-bold leading-none tabular-nums"
                style={{ color: 'var(--text-primary)' }}
              >
                {formatCompactNumber(totalAttrXp)}
              </span>
              <span className="text-[11px] mt-1" style={{ color: 'var(--text-secondary)' }}>
                total
              </span>
            </div>
          </div>

          <div className="flex-1 min-w-0 space-y-2.5">
            {donutSegments.map((seg) => (
              <div
                key={seg.attr.id}
                className="flex items-center justify-between gap-2 text-[13.5px]"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: seg.color }}
                    aria-hidden="true"
                  />
                  <span className="truncate" style={{ color: 'var(--text-secondary)' }}>
                    {seg.attr.name}
                  </span>
                </div>
                <span
                  className="font-semibold tabular-nums shrink-0"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {seg.attr.xp.toLocaleString('pt-BR')} XP
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Detailed Weekly Progress Report */}
      <section
        aria-label="Relatório semanal detalhado"
        className="rounded-[24px] p-5 border space-y-4"
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-subtle)',
          boxShadow: '0 1px 4px rgba(28, 25, 23, 0.03)',
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[16px] font-semibold" style={{ color: 'var(--text-primary)' }}>
            Relatório semanal detalhado
          </h2>
          {weekDeltaPct !== null && (
            <span
              className="text-[12px] font-semibold tabular-nums"
              style={{
                color: weekDeltaPct >= 0 ? 'var(--accent)' : 'var(--pastel-rose-fg)',
              }}
            >
              {weekDeltaPct >= 0 ? `+${weekDeltaPct}%` : `${weekDeltaPct}%`} vs. sem. anterior
            </span>
          )}
        </div>

        <div
          className="grid grid-cols-2 gap-x-4 gap-y-3 pt-1 border-t"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div>
            <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
              Tempo em foco
            </p>
            <p
              className="text-[18px] font-bold tabular-nums mt-0.5"
              style={{ color: 'var(--text-primary)' }}
            >
              {summary.focusMinutes} min
            </p>
          </div>
          <div>
            <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
              Hábitos concluídos
            </p>
            <p
              className="text-[18px] font-bold tabular-nums mt-0.5"
              style={{ color: 'var(--text-primary)' }}
            >
              {summary.habitsDoneThisWeek} registros
            </p>
          </div>
          <div>
            <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
              Dias ativos
            </p>
            <p
              className="text-[18px] font-bold tabular-nums mt-0.5"
              style={{ color: 'var(--text-primary)' }}
            >
              {summary.activeDays} de 7 dias
            </p>
          </div>
          <div>
            <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
              Atributo destaque
            </p>
            <p
              className="text-[18px] font-bold truncate mt-0.5"
              style={{ color: 'var(--text-primary)' }}
            >
              {summary.topAttributeName}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleGenerateDiagnostic}
          disabled={diagLoading}
          className="w-full min-h-[44px] rounded-full px-4 flex items-center justify-center gap-2 text-[13.5px] font-semibold transition-opacity disabled:opacity-60"
          style={{
            backgroundColor: 'var(--bg-hero)',
            color: 'var(--accent)',
          }}
        >
          {diagLoading ? (
            <Loader2 size={16} className="animate-spin" />
          ) : (
            <Sparkles size={16} strokeWidth={2} />
          )}
          {diagLoading ? 'Analisando sua semana...' : 'Gerar diagnóstico semanal com IA'}
        </button>

        {diagError && (
          <p
            className="text-[12.5px] rounded-[14px] p-3"
            style={{
              backgroundColor: 'var(--pastel-rose-bg)',
              color: 'var(--pastel-rose-fg)',
            }}
          >
            {diagError}
          </p>
        )}

        <AnimatePresence>
          {diagnostic && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.4, ease: META_EASE }}
              className="rounded-[18px] p-4 space-y-2.5 text-[13px]"
              style={{ backgroundColor: 'var(--bg-card-soft)' }}
            >
              <p className="font-medium leading-relaxed" style={{ color: 'var(--text-primary)' }}>
                {diagnostic.resumo}
              </p>
              <div className="space-y-1.5 pt-1">
                <p style={{ color: 'var(--text-secondary)' }}>
                  <strong style={{ color: 'var(--accent)' }}>Ponto forte: </strong>
                  {diagnostic.pontoForte}
                </p>
                <p style={{ color: 'var(--text-secondary)' }}>
                  <strong style={{ color: 'var(--pastel-amber-fg)' }}>Ajuste principal: </strong>
                  {diagnostic.ajustePrincipal}
                </p>
                <p style={{ color: 'var(--text-secondary)' }}>
                  <strong style={{ color: 'var(--text-primary)' }}>Próximo passo: </strong>
                  {diagnostic.acaoImediata}
                </p>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </section>

      {/* Sunday Review Card */}
      <section
        aria-label="Revisão de Domingo"
        className="rounded-[24px] p-5 border space-y-4"
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-subtle)',
          boxShadow: '0 1px 4px rgba(28, 25, 23, 0.03)',
        }}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-[16px] font-semibold" style={{ color: 'var(--text-primary)' }}>
              Revisão de Domingo
            </h2>
            <p className="text-[12.5px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              {editingWeekStart === currentWeekStart
                ? 'Zero anotado ainda é dado. Registre os números reais da semana.'
                : `Editando revisão da semana de ${editingWeekStart}.`}
            </p>
          </div>
          {editingWeekStart !== currentWeekStart && (
            <button
              type="button"
              onClick={() => setEditingWeekStart(currentWeekStart)}
              className="min-h-[32px] px-3 rounded-full text-[11.5px] font-semibold shrink-0"
              style={{
                backgroundColor: 'var(--bg-hero)',
                color: 'var(--accent)',
              }}
            >
              Semana atual
            </button>
          )}
        </div>

        <form onSubmit={handleSubmitReview} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                Conversas feitas
              </span>
              <input
                type="number"
                min={0}
                value={conversations}
                onChange={(e) => setConversations(Number(e.target.value))}
                className="w-full min-h-[44px] rounded-[14px] px-3.5 text-[14px] tabular-nums border outline-none focus:ring-2"
                style={{
                  backgroundColor: 'var(--bg-card-soft)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                Entregas / vendas
              </span>
              <input
                type="number"
                min={0}
                value={deliveries}
                onChange={(e) => setDeliveries(Number(e.target.value))}
                className="w-full min-h-[44px] rounded-[14px] px-3.5 text-[14px] tabular-nums border outline-none focus:ring-2"
                style={{
                  backgroundColor: 'var(--bg-card-soft)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                Balde 1 · Custo fixo
              </span>
              <input
                type="text"
                placeholder="Ex.: R$ 180/mês"
                value={fixedCost}
                onChange={(e) => setFixedCost(e.target.value)}
                className="w-full min-h-[44px] rounded-[14px] px-3.5 text-[13.5px] border outline-none"
                style={{
                  backgroundColor: 'var(--bg-card-soft)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                Balde 2 · Margem/venda
              </span>
              <input
                type="text"
                placeholder="Ex.: R$ 250"
                value={marginPerSale}
                onChange={(e) => setMarginPerSale(e.target.value)}
                className="w-full min-h-[44px] rounded-[14px] px-3.5 text-[13.5px] border outline-none"
                style={{
                  backgroundColor: 'var(--bg-card-soft)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
              O que funcionou bem?
            </span>
            <textarea
              rows={2}
              placeholder="Ex.: Blocos de 30 min às 19h com celular longe."
              value={whatWorked}
              onChange={(e) => setWhatWorked(e.target.value)}
              className="w-full rounded-[14px] p-3 text-[13.5px] border outline-none resize-none"
              style={{
                backgroundColor: 'var(--bg-card-soft)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
              O que atrapalhou seu foco?
            </span>
            <textarea
              rows={2}
              placeholder="Ex.: Deixar notificações ligadas depois do almoço."
              value={whatBlocked}
              onChange={(e) => setWhatBlocked(e.target.value)}
              className="w-full rounded-[14px] p-3 text-[13.5px] border outline-none resize-none"
              style={{
                backgroundColor: 'var(--bg-card-soft)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
          </label>

          <button
            type="submit"
            className="w-full min-h-[46px] rounded-full text-[14px] font-semibold transition-transform active:scale-[0.99]"
            style={{
              backgroundColor: 'var(--accent)',
              color: 'var(--accent-fg)',
            }}
          >
            {editingWeekStart === currentWeekStart
              ? existingForEditingWeek
                ? 'Atualizar revisão desta semana'
                : 'Salvar revisão desta semana'
              : `Atualizar semana de ${editingWeekStart}`}
          </button>
        </form>

        {state.sundayReviews.length > 0 && (
          <div className="pt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
            <button
              type="button"
              onClick={() => setShowPastReviews((v) => !v)}
              aria-expanded={showPastReviews}
              className="w-full min-h-[38px] flex items-center justify-between text-[13px] font-semibold"
              style={{ color: 'var(--text-secondary)' }}
            >
              <span>Histórico de revisões ({state.sundayReviews.length})</span>
              {showPastReviews ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>

            <SmoothCollapse open={showPastReviews}>
              <div className="space-y-2.5 mt-2">
                {state.sundayReviews.map((rev) => {
                  const isEditingThis = rev.weekStart === editingWeekStart;
                  return (
                    <button
                      key={rev.id}
                      type="button"
                      onClick={() => setEditingWeekStart(rev.weekStart)}
                      aria-label={`Editar revisão da semana de ${rev.weekStart}`}
                      className="w-full text-left rounded-[16px] p-3.5 text-[12.5px] space-y-1 border transition-all duration-200 active:scale-[0.99]"
                      style={{
                        backgroundColor: 'var(--bg-card-soft)',
                        borderColor: isEditingThis ? 'var(--accent)' : 'transparent',
                      }}
                    >
                      <div
                        className="flex items-center justify-between font-semibold gap-2"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        <span>Semana de {rev.weekStart}</span>
                        <span className="tabular-nums text-[12px]">
                          {rev.conversations} conv. · {rev.deliveries} entr.
                        </span>
                      </div>
                      {rev.whatWorked && (
                        <p style={{ color: 'var(--text-secondary)' }}>
                          <strong>Funcionou:</strong> {rev.whatWorked}
                        </p>
                      )}
                      {rev.whatBlocked && (
                        <p style={{ color: 'var(--text-secondary)' }}>
                          <strong>Atrapalhou:</strong> {rev.whatBlocked}
                        </p>
                      )}
                      <p className="text-[11px] font-semibold pt-0.5" style={{ color: 'var(--accent)' }}>
                        {isEditingThis ? 'Editando agora' : 'Toque para editar'}
                      </p>
                    </button>
                  );
                })}
              </div>
            </SmoothCollapse>
          </div>
        )}
      </section>
    </div>
  );
};
