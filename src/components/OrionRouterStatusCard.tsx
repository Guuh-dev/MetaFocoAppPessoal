import React from 'react';
import { AlertTriangle, Cpu, Gauge, Layers } from 'lucide-react';
import type { OrionPrivacyBudgetStatus, OrionRouterTier } from '../services/apiClient';

export const ORION_TIER_META: Record<
  OrionRouterTier,
  {
    label: string;
    shortLabel: string;
    description: string;
    tone: 'accent' | 'neutral' | 'amber' | 'rose';
  }
> = {
  fast: {
    label: 'Fast',
    shortLabel: 'Fast',
    description: 'Respostas rápidas de baixo custo para tarefas diretas.',
    tone: 'neutral',
  },
  balanced: {
    label: 'Balanced',
    shortLabel: 'Balanced',
    description: 'Equilíbrio entre raciocínio e eficiência de tokens.',
    tone: 'accent',
  },
  deep: {
    label: 'Deep Thinking',
    shortLabel: 'Deep',
    description: 'Raciocínio profundo para planejamento complexo.',
    tone: 'accent',
  },
  fallback: {
    label: 'Fallback',
    shortLabel: 'Fallback',
    description: 'Modo de contingência leve após limite de orçamento.',
    tone: 'rose',
  },
};

export interface DerivedRouterStatus {
  activeTier: OrionRouterTier;
  tierSource: 'backend' | 'inferred';
  utilizationPct: number;
  isWarning: boolean;
  isCritical: boolean;
  isDowngraded: boolean;
  downgradeMessage: string | null;
  cacheHitPct: number | null;
  estimatedCostLabel: string;
}

/**
 * Computes a deterministic P7 UI status summary from `/api/orion/budget`.
 * Never invents cache hit or cost numbers when absent in the backend payload.
 */
export function deriveOrionRouterStatus(
  budget?: OrionPrivacyBudgetStatus['budget'] | null,
): DerivedRouterStatus {
  const ratioRaw = budget?.utilizationRatio ?? 0;
  const ratio = Number.isFinite(ratioRaw) ? Math.max(0, ratioRaw) : 0;
  const utilizationPct = Math.min(100, Math.round(ratio * 100));

  let activeTier: OrionRouterTier;
  let tierSource: 'backend' | 'inferred';
  if (budget?.activeTier) {
    activeTier = budget.activeTier;
    tierSource = 'backend';
  } else {
    tierSource = 'inferred';
    if (ratio >= 1.0) {
      activeTier = 'fallback';
    } else if (ratio >= 0.85) {
      activeTier = 'fast';
    } else if (ratio >= 0.65) {
      activeTier = 'balanced';
    } else {
      activeTier = 'deep';
    }
  }

  const isCritical = ratio >= 0.85 || activeTier === 'fallback';
  const isWarning = !isCritical && ratio >= 0.65;
  // P7-CST-06: Only flag budget downgrade when the active tier actually suffers downgrade
  // (do not display a downgrade alert on `fast` before 100%/fallback unless backend flags it).
  const isExhausted = ratio >= 1.0 || activeTier === 'fallback';
  const isDowngraded =
    Boolean(budget?.budgetDowngraded) ||
    isExhausted ||
    (ratio >= 0.65 && activeTier !== 'fast');

  let downgradeMessage: string | null = null;
  if (isDowngraded) {
    if (budget?.downgradeReason && budget.downgradeReason.trim()) {
      downgradeMessage = budget.downgradeReason.trim();
    } else if (isExhausted) {
      downgradeMessage =
        'Teto diário atingido (100%): roteamento automático em Fallback leve até a renovação.';
    } else if (budget?.budgetDowngraded && budget.desiredTier) {
      downgradeMessage = `Ajuste automático de ${ORION_TIER_META[budget.desiredTier].label} para ${ORION_TIER_META[activeTier].label}.`;
    } else if (ratio >= 0.85) {
      downgradeMessage =
        'Orçamento em 85%+: requisições complexas degradadas automaticamente para Fast.';
    } else if (ratio >= 0.65) {
      downgradeMessage =
        'Orçamento em 65%+: requisições Deep Thinking ajustadas automaticamente para Balanced.';
    }
  }

  const cacheHitPct =
    typeof budget?.cacheHitRate === 'number' && Number.isFinite(budget.cacheHitRate)
      ? Math.max(0, Math.min(100, Math.round(budget.cacheHitRate * 100)))
      : null;

  const estimatedCostLabel =
    typeof budget?.estimatedCostUsd === 'number' && Number.isFinite(budget.estimatedCostUsd)
      ? `US$ ${budget.estimatedCostUsd.toFixed(4).replace('.', ',')}`
      : '—';

  return {
    activeTier,
    tierSource,
    utilizationPct,
    isWarning,
    isCritical,
    isDowngraded,
    downgradeMessage,
    cacheHitPct,
    estimatedCostLabel,
  };
}

function getTierBadgeColors(tier: OrionRouterTier): { bg: string; fg: string } {
  const tone = ORION_TIER_META[tier].tone;
  if (tone === 'rose') {
    return { bg: 'var(--pastel-rose-bg)', fg: 'var(--pastel-rose-fg)' };
  }
  if (tone === 'amber') {
    return { bg: 'var(--pastel-amber-bg)', fg: 'var(--pastel-amber-fg)' };
  }
  if (tone === 'accent') {
    return { bg: 'var(--bg-hero)', fg: 'var(--accent)' };
  }
  return { bg: 'var(--bg-card)', fg: 'var(--text-primary)' };
}

export interface OrionRouterStatusCardProps {
  budget: NonNullable<OrionPrivacyBudgetStatus['budget']>;
}

export const OrionRouterStatusCard: React.FC<OrionRouterStatusCardProps> = ({ budget }) => {
  const derived = deriveOrionRouterStatus(budget);
  const tierMeta = ORION_TIER_META[derived.activeTier];
  const badgeColors = getTierBadgeColors(derived.activeTier);
  const barColor = derived.isCritical
    ? 'var(--pastel-rose-fg)'
    : derived.isWarning
      ? 'var(--pastel-amber-fg)'
      : 'var(--accent)';

  return (
    <div
      className="rounded-[14px] p-3 border space-y-2.5 text-[12px]"
      style={{
        backgroundColor: 'var(--bg-card-soft)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Tier header */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 min-w-0">
          <Cpu size={14} style={{ color: 'var(--accent)' }} className="shrink-0" />
          <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
            Model Router ativo
          </span>
        </div>
        <span
          className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
          style={{ backgroundColor: badgeColors.bg, color: badgeColors.fg }}
          title={
            derived.tierSource === 'backend'
              ? tierMeta.description
              : `${tierMeta.description} (estimado pela utilização do orçamento)`
          }
        >
          <Layers size={11} />
          {tierMeta.label}
        </span>
      </div>

      {/* Daily token utilization bar */}
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1" style={{ color: 'var(--text-secondary)' }}>
            <Gauge size={12} />
            Orçamento diário
          </span>
          <span className="font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>
            {budget.totalTokens.toLocaleString('pt-BR')}
            {budget.dailyTokenBudget
              ? ` / ${budget.dailyTokenBudget.toLocaleString('pt-BR')} (${derived.utilizationPct}%)`
              : ' (sem teto)'}
          </span>
        </div>
        {budget.dailyTokenBudget ? (
          <div
            className="w-full h-1.5 rounded-full overflow-hidden"
            style={{ backgroundColor: 'var(--bg-card)' }}
            role="progressbar"
            aria-valuenow={derived.utilizationPct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Utilização do orçamento diário do Orion"
          >
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${Math.max(derived.utilizationPct > 0 ? 3 : 0, derived.utilizationPct)}%`,
                backgroundColor: barColor,
              }}
            />
          </div>
        ) : null}
      </div>

      {/* Compact telemetry row */}
      <div className="grid grid-cols-3 gap-1.5 sm:gap-2 pt-0.5 text-center">
        <div
          className="rounded-[10px] py-1.5 px-1 border min-w-0"
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
        >
          <p className="text-[11.5px] sm:text-[12.5px] font-semibold tabular-nums truncate">
            {(budget.requestsCount ?? 0).toLocaleString('pt-BR')}
          </p>
          <p className="text-[10px] truncate" style={{ color: 'var(--text-muted)' }}>
            Chamadas
          </p>
        </div>
        <div
          className="rounded-[10px] py-1.5 px-1 border min-w-0"
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
        >
          <p className="text-[11.5px] sm:text-[12.5px] font-semibold tabular-nums truncate">
            {derived.cacheHitPct !== null ? `${derived.cacheHitPct}%` : '—'}
          </p>
          <p className="text-[10px] truncate" style={{ color: 'var(--text-muted)' }}>
            Cache hit
          </p>
        </div>
        <div
          className="rounded-[10px] py-1.5 px-1 border min-w-0"
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
        >
          <p className="text-[11.5px] sm:text-[12.5px] font-semibold tabular-nums truncate">
            {derived.estimatedCostLabel}
          </p>
          <p className="text-[10px] truncate" style={{ color: 'var(--text-muted)' }}>
            Custo est.
          </p>
        </div>
      </div>

      {/* Discreet degradation warning */}
      {derived.isDowngraded && derived.downgradeMessage && (
        <div
          role="status"
          className="rounded-[11px] px-2.5 py-2 flex items-start gap-2 text-[11.5px] leading-snug"
          style={{
            backgroundColor: derived.isCritical
              ? 'var(--pastel-rose-bg)'
              : 'var(--pastel-amber-bg)',
            color: derived.isCritical ? 'var(--pastel-rose-fg)' : 'var(--pastel-amber-fg)',
          }}
        >
          <AlertTriangle size={14} className="shrink-0 mt-0.5" />
          <span>{derived.downgradeMessage}</span>
        </div>
      )}
    </div>
  );
};
