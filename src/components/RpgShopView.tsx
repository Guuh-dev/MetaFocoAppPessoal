import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Coins,
  Crown,
  Lock,
  Plus,
  ShoppingBag,
  Trash2,
} from 'lucide-react';
import type { AppState, Attribute, Reward } from '../types/meta';
import { calculateLevelProgress } from '../utils/metaEngine';
import { isDarkResolvedTheme, resolveTheme } from '../utils/themeHelpers';
import {
  RANK_TIERS,
  type RankTierInfo,
  getRankSummary,
  getRewardTierInfo,
} from '../utils/rankHelpers';
import { COLOR_STYLES, IconBadge } from './IconBadge';
import { META_EASE, SmoothCollapse } from './MotionPrimitives';

const CRITICALLY_DAMPED_SPRING = {
  type: 'spring' as const,
  stiffness: 290,
  damping: 34,
  mass: 1,
};

const IRIDESCENT_PILL_EASE: [number, number, number, number] = [0.23, 1, 0.32, 1];

interface RpgShopViewProps {
  state: AppState;
  onOpenNewAttribute: () => void;
  onEditAttribute: (attribute: Attribute) => void;
  onOpenNewReward: () => void;
  onRedeemReward: (reward: Reward) => void;
  onDeleteReward: (rewardId: string) => void;
}

/**
 * Custom vector crest emblem tailored to each RPG rank tier.
 */
const RankCrestSvg: React.FC<{ tier: RankTierInfo; size?: number; locked?: boolean }> = ({
  tier,
  size = 52,
  locked = false,
}) => {
  const gradId = `crest-${tier.id}-${size}`;
  const strokeColor = locked ? 'var(--border-strong)' : tier.primary;
  const fillStart = locked ? 'var(--bg-card-soft)' : tier.secondary;
  const fillEnd = locked ? 'var(--bg-card-soft)' : tier.primary;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <defs>
        <linearGradient id={gradId} x1="12" y1="6" x2="52" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={fillStart} />
          <stop offset="100%" stopColor={fillEnd} />
        </linearGradient>
      </defs>
      {/* Outer heraldic shield */}
      <path
        d="M32 5L54 14V31C54 45.2 44.5 54.8 32 59C19.5 54.8 10 45.2 10 31V14L32 5Z"
        fill={`url(#${gradId})`}
        fillOpacity={locked ? 0.45 : 0.22}
        stroke={strokeColor}
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      {/* Inner faceted frame */}
      <path
        d="M32 11.5L47.5 18V30.8C47.5 41.3 40.7 48.8 32 52.3C23.3 48.8 16.5 41.3 16.5 30.8V18L32 11.5Z"
        fill={`url(#${gradId})`}
        fillOpacity={locked ? 0.25 : 0.88}
      />
      {/* Center tier emblem */}
      {tier.id === 'bronze' && (
        <circle cx="32" cy="31" r="6" fill="#FFFFFF" fillOpacity={locked ? 0.4 : 0.92} />
      )}
      {tier.id === 'prata' && (
        <path
          d="M32 22L38 31L32 40L26 31L32 22Z"
          fill="#FFFFFF"
          fillOpacity={locked ? 0.4 : 0.92}
        />
      )}
      {tier.id === 'ouro' && (
        <path
          d="M32 20L35.2 27.6L43.4 28.3L37.1 33.7L39 41.8L32 37.4L25 41.8L26.9 33.7L20.6 28.3L28.8 27.6L32 20Z"
          fill="#FFFFFF"
          fillOpacity={locked ? 0.4 : 0.94}
        />
      )}
      {tier.id === 'platina' && (
        <path
          d="M32 19L41 26.5L37.5 40.5H26.5L23 26.5L32 19Z"
          fill="#FFFFFF"
          fillOpacity={locked ? 0.4 : 0.92}
        />
      )}
      {tier.id === 'diamante' && (
        <path
          d="M24 23H40L44 30L32 43L20 30L24 23Z"
          fill="#FFFFFF"
          fillOpacity={locked ? 0.4 : 0.94}
        />
      )}
      {tier.id === 'mestre' && (
        <path
          d="M21 37L23.5 24L29.5 29.5L32 21L34.5 29.5L40.5 24L43 37H21Z"
          fill="#FFFFFF"
          fillOpacity={locked ? 0.4 : 0.96}
        />
      )}
    </svg>
  );
};

export const RpgShopView: React.FC<RpgShopViewProps> = ({
  state,
  onOpenNewAttribute,
  onEditAttribute,
  onOpenNewReward,
  onRedeemReward,
  onDeleteReward,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [showRedemptions, setShowRedemptions] = useState(false);
  const [redeemedFlashId, setRedeemedFlashId] = useState<string | null>(null);
  const redeemTimerRef = useRef<number | null>(null);
  const redeemLockRef = useRef<string | null>(null);
  const isDarkOrGlass = isDarkResolvedTheme(resolveTheme(state.profile.theme));
  const globalLevel = calculateLevelProgress(state.totalXp);
  const rankSummary = getRankSummary(globalLevel.level);
  const [inspectedRankId, setInspectedRankId] = useState<RankTierInfo['id']>(
    rankSummary.current.id,
  );

  useEffect(() => {
    setInspectedRankId(rankSummary.current.id);
  }, [rankSummary.current.id]);

  useEffect(() => {
    return () => {
      if (redeemTimerRef.current) window.clearTimeout(redeemTimerRef.current);
      redeemTimerRef.current = null;
      redeemLockRef.current = null;
      setRedeemedFlashId(null);
    };
  }, []);

  const handleTriggerRedeem = (reward: Reward) => {
    if (state.coins < reward.cost) return;
    if (redeemLockRef.current === reward.id || redeemedFlashId === reward.id) return;
    redeemLockRef.current = reward.id;
    setRedeemedFlashId(reward.id);
    if (redeemTimerRef.current) window.clearTimeout(redeemTimerRef.current);
    redeemTimerRef.current = window.setTimeout(() => {
      redeemTimerRef.current = null;
      if (redeemLockRef.current === reward.id) {
        redeemLockRef.current = null;
      }
      setRedeemedFlashId((prev) => (prev === reward.id ? null : prev));
    }, 1250);
    onRedeemReward(reward);
  };

  const inspectedRank =
    RANK_TIERS.find((r) => r.id === inspectedRankId) || rankSummary.current;

  const affordableCount = state.rewards.filter((r) => state.coins >= r.cost).length;
  const closestLockedReward = state.rewards
    .filter((r) => state.coins < r.cost)
    .sort((a, b) => a.cost - b.cost)[0];

  return (
    <div className="space-y-6 pb-28">
      {/* Header */}
      <header className="flex items-center justify-between gap-3 pt-2">
        <h1
          className="font-serif-editorial text-[30px] font-semibold leading-tight"
          style={{ color: 'var(--text-primary)' }}
        >
          RPG & Loja
        </h1>

        <div
          className="meta-glass-pill flex items-center gap-1.5 min-h-[28px] px-3.5 py-1.5 rounded-full text-[13px] font-bold tabular-nums shrink-0 border"
          style={{
            backgroundColor: 'var(--glass-surface, var(--pastel-amber-bg))',
            borderColor: 'var(--glass-rim-side, rgba(184, 115, 20, 0.28))',
            color: 'var(--pastel-amber-fg)',
            boxShadow:
              'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.26)), inset 0 0 0 1px var(--glass-inner-glow, transparent), 0 4px 12px rgba(0, 0, 0, 0.10)',
          }}
        >
          <Coins size={15} strokeWidth={2.2} aria-hidden="true" />
          <span>{state.coins.toLocaleString('pt-BR')} moedas</span>
        </div>
      </header>

      {/* Decorated Rank Showcase & Progression Track — Critically Damped Fluid Appear (560ms) */}
      <motion.section
        aria-label="Rank e evolução geral"
        initial={false}
        animate={{ opacity: 1, y: 0 }}
        transition={prefersReducedMotion ? { duration: 0.12 } : CRITICALLY_DAMPED_SPRING}
        className="rounded-[24px] p-5 border space-y-4 relative overflow-hidden meta-glass-surface"
        style={{
          backgroundColor: 'var(--glass-surface, var(--bg-card))',
          borderColor: rankSummary.current.border,
          boxShadow:
            'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.2)), var(--glass-shadow, 0 2px 10px rgba(28, 25, 23, 0.04))',
        }}
      >
        {/* Subtle decorative corner glow matching current rank tier */}
        <div
          className="pointer-events-none absolute -top-12 -right-12 w-36 h-36 rounded-full opacity-35 blur-2xl"
          style={{ backgroundColor: rankSummary.current.secondary }}
          aria-hidden="true"
        />

        <div className="relative flex items-center gap-3.5">
          <RankCrestSvg tier={rankSummary.current} size={56} />

          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <motion.span
                initial={prefersReducedMotion ? false : { opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: prefersReducedMotion ? 0.1 : 0.6, ease: IRIDESCENT_PILL_EASE }}
                className="meta-iridescent-pill inline-flex items-center min-h-[24px] px-2.5 rounded-full text-[11px] font-semibold tracking-wide border"
                style={{
                  backgroundColor: 'var(--glass-surface-strong, var(--bg-card-soft))',
                  borderColor: rankSummary.current.border,
                  color: isDarkOrGlass ? 'var(--text-primary)' : rankSummary.current.primary,
                  boxShadow:
                    'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.28)), 0 4px 12px rgba(0,0,0,0.08)',
                }}
              >
                Rank atual · {rankSummary.current.tagline}
              </motion.span>
            </div>
            <p
              className="font-serif-editorial text-[22px] font-semibold leading-tight tabular-nums mt-1"
              style={{ color: 'var(--text-primary)' }}
            >
              {rankSummary.current.name} · Nível {globalLevel.level}
            </p>
            <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
              <span
                className="meta-glass-pill inline-flex items-center min-h-[26px] px-2.5 rounded-full text-[11.5px] font-semibold tabular-nums border"
                style={{
                  backgroundColor: 'var(--glass-surface, var(--bg-card-soft))',
                  borderColor: 'var(--glass-rim-side, var(--border-subtle))',
                  color: 'var(--text-secondary)',
                  boxShadow: 'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.18))',
                }}
              >
                {globalLevel.currentXpInLevel.toLocaleString('pt-BR')} /{' '}
                {globalLevel.xpForNextLevel.toLocaleString('pt-BR')} XP
              </span>
              <span
                className="meta-glass-pill inline-flex items-center min-h-[26px] px-2.5 rounded-full text-[11.5px] font-semibold tabular-nums border"
                style={{
                  backgroundColor: 'var(--glass-surface, var(--bg-card-soft))',
                  borderColor: 'var(--glass-rim-side, var(--border-subtle))',
                  color: 'var(--text-secondary)',
                  boxShadow: 'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.18))',
                }}
              >
                {state.lifetimeCompleted}{' '}
                {state.lifetimeCompleted === 1 ? 'missão concluída' : 'missões concluídas'}
              </span>
            </div>
          </div>
        </div>

        {/* XP Bar */}
        <div className="space-y-1.5">
          <div
            className="h-2.5 w-full rounded-full overflow-hidden"
            style={{ backgroundColor: 'var(--bg-card-soft)' }}
          >
            <motion.div
              className="h-full origin-left rounded-full"
              initial={false}
              animate={{ scaleX: Math.max(3, globalLevel.progressPercent) / 100 }}
              transition={{ duration: prefersReducedMotion ? 0 : 0.32, ease: META_EASE }}
              style={{
                background: `linear-gradient(90deg, ${rankSummary.current.primary}, ${rankSummary.current.secondary})`,
              }}
            />
          </div>
          <div className="flex items-center justify-between text-[11.5px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
            <span>{globalLevel.progressPercent}% do nível</span>
            <span>
              {rankSummary.next
                ? `Faltam ${rankSummary.levelsToNext} ${rankSummary.levelsToNext === 1 ? 'nível' : 'níveis'} para ${rankSummary.next.name}`
                : 'Rank máximo alcançado'}
            </span>
          </div>
        </div>

        {/* 6-Tier Rank Progression Ladder */}
        <div
          className="pt-3 border-t space-y-2.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between text-[12px]">
            <span className="font-semibold flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
              <Crown size={13} style={{ color: rankSummary.current.primary }} />
              Trilha de Ranks
            </span>
            <span className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
              {inspectedRank.name} · Nv. {inspectedRank.minLevel}+
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {RANK_TIERS.map((tier, idx) => {
              const unlocked = idx <= rankSummary.currentIndex;
              const isCurrent = tier.id === rankSummary.current.id;
              const isInspected = tier.id === inspectedRank.id;
              return (
                <button
                  key={tier.id}
                  type="button"
                  onClick={() => setInspectedRankId(tier.id)}
                  aria-label={`${tier.name} Nv. ${tier.minLevel}+ — Rank ${tier.name} a partir do nível ${tier.minLevel}`}
                  aria-pressed={isInspected}
                  className="rounded-[16px] py-2.5 px-2 flex flex-col items-center gap-1 border transition-transform duration-200 active:scale-[0.97] meta-press-tactile"
                  style={{
                    backgroundColor: isInspected
                      ? tier.surface
                      : isCurrent
                        ? 'var(--bg-card-soft)'
                        : 'transparent',
                    borderColor: isInspected
                      ? tier.primary
                      : isCurrent
                        ? tier.border
                        : 'var(--border-subtle)',
                  }}
                >
                  <div className="relative">
                    <RankCrestSvg tier={tier} size={32} locked={!unlocked} />
                    {!unlocked && (
                      <span
                        className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full flex items-center justify-center"
                        style={{
                          backgroundColor: 'var(--glass-card-bg, var(--bg-card))',
                          color: 'var(--text-muted)',
                        }}
                      >
                        <Lock size={9} />
                      </span>
                    )}
                  </div>
                  <span
                    className="text-[11.5px] font-semibold leading-tight text-center"
                    style={{
                      color: unlocked ? 'var(--text-primary)' : 'var(--text-muted)',
                    }}
                  >
                    {tier.name}
                  </span>{' '}
                  <span
                    className="text-[10px] tabular-nums"
                    style={{
                      color: isInspected
                        ? isDarkOrGlass
                          ? tier.primary
                          : 'var(--text-primary)'
                        : 'var(--text-muted)',
                    }}
                  >
                    Nv. {tier.minLevel}+
                  </span>
                </button>
              );
            })}
          </div>

          <AnimatePresence mode="wait" initial={false}>
            <motion.p
              key={inspectedRank.id}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.3, ease: META_EASE }}
              className="text-[12px]"
              style={{ color: 'var(--text-secondary)' }}
            >
              <strong style={{ color: inspectedRank.primary }}>{inspectedRank.name}:</strong>{' '}
              {inspectedRank.tagline} (desbloqueado no nível {inspectedRank.minLevel}).
            </motion.p>
          </AnimatePresence>
        </div>
      </motion.section>

      {/* Attributes Section */}
      <motion.section
        aria-label="Seus Atributos"
        initial={false}
        animate={{ opacity: 1, y: 0 }}
        transition={
          prefersReducedMotion
            ? { duration: 0.12 }
            : { ...CRITICALLY_DAMPED_SPRING, delay: 0.06 }
        }
        className="space-y-3"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-[17px] font-semibold" style={{ color: 'var(--text-primary)' }}>
            Seus Atributos
          </h2>
          <button
            type="button"
            onClick={onOpenNewAttribute}
            className="meta-glass-pill meta-press-tactile min-h-[34px] px-3 rounded-full border flex items-center gap-1 text-[12.5px] font-semibold transition-transform active:scale-[0.97]"
            style={{
              backgroundColor: 'var(--glass-surface, var(--bg-card-soft))',
              borderColor: 'var(--glass-rim-side, var(--border-subtle))',
              color: 'var(--glass-accent, var(--accent))',
              boxShadow: 'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.2))',
            }}
          >
            <Plus size={15} strokeWidth={2.2} />
            Atributo
          </button>
        </div>

        <div className="space-y-2.5">
          {state.attributes.map((attr) => {
            const prog = calculateLevelProgress(attr.xp);
            const colorStyle = COLOR_STYLES[attr.color] || COLOR_STYLES.sage;

            return (
              <button
                key={attr.id}
                type="button"
                onClick={() => onEditAttribute(attr)}
                className="w-full rounded-[20px] p-4 border flex items-center gap-3.5 text-left transition-transform active:scale-[0.97] meta-glass-surface meta-press-tactile"
                style={{
                  backgroundColor: 'var(--glass-surface, var(--bg-card))',
                  borderColor: 'var(--glass-rim-side, var(--border-subtle))',
                  boxShadow:
                    'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.16)), var(--glass-shadow, 0 1px 4px rgba(28, 25, 23, 0.03))',
                }}
              >
                <IconBadge icon={attr.icon} color={attr.color} />

                <div className="flex-1 min-w-0">
                  <p className="text-[15.5px] font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                    {attr.name}
                  </p>
                  <p
                    className="text-[12.5px] tabular-nums mt-0.5"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    Nv. {prog.level} · {prog.currentXpInLevel}/{prog.xpForNextLevel} XP
                  </p>
                  <div
                    className="h-1.5 w-full rounded-full overflow-hidden mt-2"
                    style={{ backgroundColor: 'var(--bg-card-soft)' }}
                  >
                    <motion.div
                      className="h-full origin-left rounded-full"
                      initial={false}
                      animate={{ scaleX: Math.max(4, prog.progressPercent) / 100 }}
                      transition={{ duration: prefersReducedMotion ? 0 : 0.32, ease: META_EASE }}
                      style={{ backgroundColor: colorStyle.fg }}
                    />
                  </div>
                </div>

                <div
                  className="meta-glass-pill flex items-center gap-1 min-h-[28px] px-2.5 rounded-full border shrink-0 text-[13px] font-bold tabular-nums"
                  style={{
                    backgroundColor: 'var(--glass-surface, var(--bg-card-soft))',
                    borderColor: 'var(--glass-rim-side, var(--border-subtle))',
                    color: 'var(--text-primary)',
                    boxShadow: 'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.2))',
                  }}
                >
                  <span>Nv. {prog.level}</span>
                  <ChevronRight size={15} style={{ color: 'var(--text-muted)' }} />
                </div>
              </button>
            );
          })}
        </div>
      </motion.section>

      {/* Decorated Reward Shop Section */}
      <motion.section
        id="loja-section"
        aria-label="Loja de Recompensas"
        initial={false}
        animate={{ opacity: 1, y: 0 }}
        transition={
          prefersReducedMotion
            ? { duration: 0.12 }
            : { ...CRITICALLY_DAMPED_SPRING, delay: 0.1 }
        }
        className="space-y-3"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShoppingBag size={18} style={{ color: 'var(--pastel-amber-fg)' }} aria-hidden="true" />
            <h2 className="text-[17px] font-semibold" style={{ color: 'var(--text-primary)' }}>
              Loja de Recompensas
            </h2>
          </div>
          <button
            type="button"
            onClick={onOpenNewReward}
            className="meta-glass-pill meta-press-tactile min-h-[34px] px-3 rounded-full border flex items-center gap-1 text-[12.5px] font-semibold transition-transform active:scale-[0.97]"
            style={{
              backgroundColor: 'var(--glass-surface, var(--bg-card-soft))',
              borderColor: 'var(--glass-rim-side, var(--border-subtle))',
              color: 'var(--glass-accent, var(--accent))',
              boxShadow: 'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.2))',
            }}
          >
            <Plus size={15} strokeWidth={2.2} />
            Recompensa
          </button>
        </div>

        {/* Shop Status Strip */}
        <div
          className="rounded-[20px] p-4 flex items-center justify-between gap-3 border meta-glass-surface"
          style={{
            backgroundColor: 'var(--glass-surface, var(--pastel-amber-bg))',
            borderColor: 'var(--glass-rim-side, rgba(184, 115, 20, 0.22))',
            boxShadow:
              'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.2)), var(--glass-shadow, 0 4px 12px rgba(0,0,0,0.06))',
          }}
        >
          <div className="min-w-0">
            <p className="text-[13.5px] font-bold" style={{ color: 'var(--pastel-amber-fg)' }}>
              {affordableCount > 0
                ? `${affordableCount} ${affordableCount === 1 ? 'recompensa liberada' : 'recompensas liberadas'} para resgate`
                : 'Troque disciplina por lazer sem culpa'}
            </p>
            <p className="text-[12px] mt-0.5 tabular-nums" style={{ color: 'var(--text-secondary)' }}>
              {affordableCount > 0
                ? 'Você conquistou esse descanso com sua constância.'
                : closestLockedReward
                  ? `Faltam ${closestLockedReward.cost - state.coins} moedas para "${closestLockedReward.title}".`
                  : 'Adicione seus prêmios pessoais abaixo.'}
            </p>
          </div>
          <div
            className="w-11 h-11 rounded-[14px] flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--bg-card)', color: 'var(--pastel-amber-fg)' }}
            aria-hidden="true"
          >
            <Coins size={20} strokeWidth={2} />
          </div>
        </div>

        {state.rewards.length === 0 ? (
          <div
            className="rounded-[20px] p-5 border flex flex-col items-center text-center gap-3"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <p className="text-[13px]" style={{ color: 'var(--text-secondary)' }}>
              Cadastre seus lazeres favoritos para resgatar sem culpa usando suas moedas.
            </p>
            <button
              type="button"
              onClick={onOpenNewReward}
              className="meta-iridescent-pill meta-press-tactile min-h-[40px] px-4 rounded-full text-[13px] font-semibold inline-flex items-center gap-1.5 transition-transform active:scale-[0.97]"
              style={{
                backgroundColor: 'var(--glass-accent, var(--accent))',
                color: 'var(--glass-accent-fg, var(--accent-fg))',
                boxShadow:
                  'inset 0 1px 0 rgba(255,255,255,0.34), 0 8px 20px var(--glass-accent-soft, transparent)',
              }}
            >
              <Plus size={15} strokeWidth={2.3} />
              Criar recompensa
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {state.rewards.map((reward, rewardIdx) => {
              const tier = getRewardTierInfo(reward.cost, state.coins);
              const justRedeemed = redeemedFlashId === reward.id;

              return (
                <motion.div
                  key={reward.id}
                  initial={false}
                  animate={
                    justRedeemed && !prefersReducedMotion
                      ? { opacity: 1, y: 0, scale: [1, 1.018, 1] }
                      : { opacity: 1, y: 0, scale: 1 }
                  }
                  transition={
                    prefersReducedMotion
                      ? { duration: 0.1 }
                      : {
                          ...CRITICALLY_DAMPED_SPRING,
                          delay: Math.min(rewardIdx * 0.04, 0.2),
                        }
                  }
                  className="rounded-[22px] p-4 border space-y-3 relative overflow-hidden meta-glass-surface"
                  style={{
                    backgroundColor: 'var(--glass-surface, var(--bg-card))',
                    borderColor:
                      justRedeemed || tier.canAfford
                        ? 'var(--glass-accent, var(--accent))'
                        : 'var(--glass-rim-side, var(--border-subtle))',
                    boxShadow: justRedeemed
                      ? '0 0 0 2px var(--ring-track)'
                      : tier.canAfford
                        ? 'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.22)), 0 6px 18px var(--glass-accent-soft, rgba(27, 107, 82, 0.08))'
                        : 'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.16)), var(--glass-shadow, 0 1px 4px rgba(28, 25, 23, 0.03))',
                  }}
                >
                  <div className="flex items-start gap-3">
                    <IconBadge icon={reward.icon} color="amber" />

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="meta-glass-pill inline-flex items-center min-h-[24px] px-2.5 rounded-full text-[11px] font-semibold tabular-nums border"
                          style={{
                            backgroundColor: 'var(--glass-surface-strong, var(--bg-card-soft))',
                            borderColor: 'var(--glass-rim-side, var(--border-subtle))',
                            color: tier.accent,
                            boxShadow: 'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.2))',
                          }}
                        >
                          {tier.label} · {reward.cost} moedas
                        </span>
                        <button
                          type="button"
                          onClick={() => onDeleteReward(reward.id)}
                          aria-label={`Remover recompensa "${reward.title}"`}
                          className="w-8 h-8 -mr-1.5 -mt-1 rounded-full flex items-center justify-center transition-transform active:scale-[0.97] meta-press-tactile"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                      <p
                        className="text-[15px] font-semibold leading-snug mt-1"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {reward.title}
                      </p>
                      <p
                        className="text-[12.5px] mt-0.5 line-clamp-2"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {reward.subtitle}
                      </p>
                    </div>
                  </div>

                  {/* Progress toward reward + Iridescent Specular Redeem CTA */}
                  <div className="flex items-center gap-3 pt-1">
                    <div className="flex-1 space-y-1">
                      <div
                        className="h-1.5 w-full rounded-full overflow-hidden"
                        style={{ backgroundColor: 'var(--bg-card-soft)' }}
                      >
                        <motion.div
                          className="h-full origin-left rounded-full"
                          initial={false}
                          animate={{ scaleX: Math.max(4, tier.progressPercent) / 100 }}
                          transition={{ duration: prefersReducedMotion ? 0 : 0.32, ease: IRIDESCENT_PILL_EASE }}
                          style={{
                            backgroundColor: tier.canAfford
                              ? 'var(--accent)'
                              : 'var(--pastel-amber-fg)',
                          }}
                        />
                      </div>
                      <p className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                        {justRedeemed
                          ? 'Recompensa resgatada com sucesso'
                          : tier.canAfford
                            ? 'Disponível para resgate'
                            : `${tier.progressPercent}% · faltam ${tier.missingCoins} moedas`}
                      </p>
                    </div>

                    <motion.button
                      type="button"
                      disabled={!tier.canAfford || justRedeemed}
                      whileTap={
                        tier.canAfford && !justRedeemed && !prefersReducedMotion
                          ? { scale: 0.97 }
                          : undefined
                      }
                      transition={CRITICALLY_DAMPED_SPRING}
                      onClick={() => handleTriggerRedeem(reward)}
                      aria-label={
                        justRedeemed
                          ? `Resgatado! "${reward.title}"`
                          : tier.canAfford
                            ? `Resgatar "${reward.title}" por ${reward.cost} moedas`
                            : `${reward.cost}m — faltam ${tier.missingCoins} moedas para "${reward.title}"`
                      }
                      className={`min-h-[40px] px-4 rounded-full text-[12.5px] font-semibold whitespace-nowrap tabular-nums shrink-0 flex items-center justify-center gap-1.5 border ${
                        justRedeemed
                          ? 'cursor-default'
                          : 'disabled:opacity-55 disabled:cursor-not-allowed'
                      } meta-press-tactile ${
                        justRedeemed || tier.canAfford ? 'meta-iridescent-pill' : 'meta-glass-pill'
                      }`}
                      style={{
                        backgroundColor:
                          justRedeemed || tier.canAfford
                            ? 'var(--glass-accent, var(--accent))'
                            : 'var(--glass-surface, var(--bg-card-soft))',
                        borderColor:
                          justRedeemed || tier.canAfford
                            ? 'var(--glass-accent, var(--accent))'
                            : 'var(--glass-rim-side, var(--border-subtle))',
                        color:
                          justRedeemed || tier.canAfford
                            ? 'var(--glass-accent-fg, var(--accent-fg))'
                            : 'var(--text-secondary)',
                        boxShadow:
                          justRedeemed || tier.canAfford
                            ? 'inset 0 1px 0 rgba(255,255,255,0.36), 0 8px 20px var(--glass-accent-soft, transparent)'
                            : 'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.16))',
                      }}
                    >
                      {justRedeemed ? (
                        <>
                          <Check size={14} strokeWidth={2.6} aria-hidden="true" />
                          <span>Resgatado!</span>
                        </>
                      ) : tier.canAfford ? (
                        'Resgatar'
                      ) : (
                        `${reward.cost}m`
                      )}
                    </motion.button>
                  </div>
                </motion.div>
              );
            })}
          </div>
        )}

        {/* Recent Redemptions */}
        <div className="pt-1">
          <button
            type="button"
            onClick={() => setShowRedemptions((v) => !v)}
            aria-expanded={showRedemptions}
            className="w-full min-h-[40px] flex items-center justify-between px-2 text-[13px] font-semibold"
            style={{ color: 'var(--text-secondary)' }}
          >
            <span>Últimos resgates ({state.redemptions.length})</span>
            {showRedemptions ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </button>

          <SmoothCollapse open={showRedemptions}>
            <div className="space-y-2 mt-1.5">
              {state.redemptions.length === 0 ? (
                <p
                  className="text-[13px] px-2 py-2"
                  style={{ color: 'var(--text-muted)' }}
                >
                  Nenhum resgate ainda. Conclua missões para ganhar moedas!
                </p>
              ) : (
                state.redemptions.slice(0, 10).map((item) => {
                  const dt = new Date(item.redeemedAt);
                  const dateLabel = dt.toLocaleDateString('pt-BR', {
                    day: '2-digit',
                    month: 'short',
                  });
                  return (
                    <div
                      key={item.id}
                      className="rounded-[16px] px-4 py-3 border flex items-center justify-between gap-3"
                      style={{
                        backgroundColor: 'var(--bg-card-soft)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      <div className="min-w-0">
                        <p
                          className="text-[13.5px] font-medium truncate"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {item.rewardTitle}
                        </p>
                        <p className="text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                          Resgatado em {dateLabel}
                        </p>
                      </div>
                      <span
                        className="text-[12.5px] font-semibold tabular-nums shrink-0"
                        style={{ color: 'var(--pastel-amber-fg)' }}
                      >
                        −{item.cost} moedas
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </SmoothCollapse>
        </div>
      </motion.section>
    </div>
  );
};
