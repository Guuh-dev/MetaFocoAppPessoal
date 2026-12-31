import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Bell,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Coins,
  Layers,
  Moon,
  Plus,
  Shield,
  Sparkles,
  Sun,
  Sunrise,
  X,
} from 'lucide-react';
import type { AppState, GoogleCalendarEvent, Habit, Mission } from '../types/meta';
import {
  HABIT_REWARD,
  calculateHabitStreak,
  calculateLevelProgress,
  calculateWeeklySummary,
  formatEyebrowDate,
  getGreetingByHour,
  getOverdueDays,
  isMissionDelayedToday,
  isMissionOverdue,
  toLocalDateISO,
} from '../utils/metaEngine';
import { IconBadge } from './IconBadge';
import { META_EASE, SPRING_SNAPPY, SmoothCollapse } from './MotionPrimitives';

const RESTRAINED_REVEAL_EASE: [number, number, number, number] = [0.23, 1, 0.32, 1];
const SPECULAR_CAPSULE_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

const EXPRESSIVE_SPATIAL_SPRING = {
  type: 'spring' as const,
  stiffness: 260,
  damping: 27,
  mass: 1,
};

const SEGMENTED_PILL_SPRING = {
  type: 'spring' as const,
  stiffness: 340,
  damping: 32,
  mass: 1,
};

type HomeMissionFilter = 'all' | 'priority' | 'overdue';

const HOME_FILTER_OPTIONS: readonly { id: HomeMissionFilter; label: string }[] = [
  { id: 'all', label: 'Todas' },
  { id: 'priority', label: 'Prioritárias' },
  { id: 'overdue', label: 'Atrasadas' },
] as const;

const GLASS_SURFACE_STYLE: React.CSSProperties = {
  backgroundColor: 'var(--glass-surface, var(--bg-card))',
  borderColor: 'var(--glass-rim-side, var(--border-subtle))',
  boxShadow:
    'inset 0 1px 0 var(--glass-rim-top, rgba(255, 255, 255, 0.16)), 0 4px 16px rgba(0, 0, 0, 0.05)',
};

const GLASS_PILL_BADGE_STYLE: React.CSSProperties = {
  backgroundColor: 'var(--glass-surface, var(--bg-card-soft))',
  borderColor: 'var(--glass-rim-side, var(--border-subtle))',
  boxShadow:
    'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.24)), 0 4px 12px rgba(0, 0, 0, 0.08)',
};

interface HomeViewProps {
  state: AppState;
  todayStr: string;
  now: Date;
  isDarkMode: boolean;
  onToggleDarkMode: () => void;
  onOpenProfile: () => void;
  onOpenNewMission: (defaultDate?: string) => void;
  onOpenAIPlanner: (mode?: 'goal' | 'replan' | 'business' | 'deviation') => void;
  onOpenFocus: (mission?: Mission) => void;
  onGoToShop: () => void;
  onGoToWeek: () => void;
  onOpenSpaces?: () => void;
  onToggleMission: (missionId: string) => void;
  onSelectMission: (mission: Mission) => void;
  onToggleHabit: (habitId: string) => void;
  onOpenNewHabit: () => void;
  onDismissDeviationAlert: () => void;
  onOpenOrionChatWithGoal?: (goalText: string) => void;
  onDismissWelcomeGoal?: () => void;
  upcomingCalendarEvents?: GoogleCalendarEvent[];
}

export const HomeView: React.FC<HomeViewProps> = ({
  state,
  todayStr,
  now,
  isDarkMode,
  onToggleDarkMode,
  onOpenProfile,
  onOpenNewMission,
  onOpenAIPlanner,
  onOpenFocus,
  onGoToShop,
  onGoToWeek,
  onOpenSpaces,
  onToggleMission,
  onSelectMission,
  onToggleHabit,
  onOpenNewHabit,
  onDismissDeviationAlert,
  onOpenOrionChatWithGoal,
  onDismissWelcomeGoal,
  upcomingCalendarEvents = [],
}) => {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const [showCompletedToday, setShowCompletedToday] = useState(false);
  const [missionFilter, setMissionFilter] = useState<HomeMissionFilter>('all');
  const [rewardBursts, setRewardBursts] = useState<
    { id: string; text: string; area: 'mission' | 'habit' }[]
  >([]);
  const burstTimersRef = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      burstTimersRef.current.forEach((t) => window.clearTimeout(t));
      burstTimersRef.current = [];
      setRewardBursts((bursts) => (bursts.length ? [] : bursts));
    };
  }, []);

  const triggerRewardBurst = (text: string, area: 'mission' | 'habit') => {
    const id = `${area}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setRewardBursts((prev) => [...prev.slice(-2), { id, text, area }]);
    const timer = window.setTimeout(() => {
      burstTimersRef.current = burstTimersRef.current.filter((pending) => pending !== timer);
      setRewardBursts((prev) => prev.filter((item) => item.id !== id));
    }, 1100);
    burstTimersRef.current.push(timer);
  };

  const levelInfo = calculateLevelProgress(state.totalXp);
  const { attributes, missions, habits, focusSessions } = state;
  const summary = useMemo(
    () => calculateWeeklySummary({ attributes, missions, habits, focusSessions }, todayStr),
    [attributes, missions, habits, focusSessions, todayStr],
  );
  const hour = now.getHours();
  const attrMap = useMemo(() => new Map(attributes.map((a) => [a.id, a])), [attributes]);

  const { overdueMissions, todayPending, completedToday, activeList } = useMemo(() => {
    const overdueMissions: Mission[] = [];
    const todayPending: Mission[] = [];
    const completedToday: Mission[] = [];
    for (const mission of missions) {
      if (mission.completed) {
        if (mission.date === todayStr || toLocalDateISO(mission.completedAt) === todayStr) {
          completedToday.push(mission);
        }
      } else if (isMissionOverdue(mission, todayStr)) {
        overdueMissions.push(mission);
      } else if (mission.date === todayStr) {
        todayPending.push(mission);
      }
    }

    overdueMissions.sort((a, b) => a.date.localeCompare(b.date));
    todayPending.sort((a, b) => {
      if (Boolean(a.priority) !== Boolean(b.priority)) return a.priority ? -1 : 1;
      return (a.time || '23:59').localeCompare(b.time || '23:59');
    });

    return { overdueMissions, todayPending, completedToday, activeList: [...overdueMissions, ...todayPending] };
  }, [missions, todayStr]);

  useEffect(() => {
    if (activeList.length === 0 && missionFilter !== 'all') {
      setMissionFilter('all');
    }
  }, [activeList.length, missionFilter]);

  const visibleActiveList =
    missionFilter === 'overdue'
      ? overdueMissions
      : missionFilter === 'priority'
        ? activeList.filter((m) => Boolean(m.priority))
        : activeList;

  const activeFilterIndex = HOME_FILTER_OPTIONS.findIndex((o) => o.id === missionFilter);

  // Detect real-time deviation (overdue or scheduled today mission passed its start time)
  const delayedTodayCount = todayPending.reduce(
    (count, mission) => count + Number(isMissionDelayedToday(mission, todayStr, now)),
    0,
  );
  const hasDeviation = overdueMissions.length > 0 || delayedTodayCount > 0;
  const showDeviationBanner = hasDeviation && state.aiDeviationDismissedDate !== todayStr;

  // SVG Ring math
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (summary.completionPercent / 100) * circumference;

  const GreetingIcon = hour >= 5 && hour < 12 ? Sunrise : hour >= 12 && hour < 18 ? Sun : Moon;

  return (
    <div className="space-y-6 pb-36">
      {/* Header */}
      <header className="flex items-start justify-between gap-4 pt-2">
        <div className="min-w-0">
          <div
            className="flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.06em]"
            style={{ color: 'var(--text-secondary)' }}
          >
            <GreetingIcon size={13} strokeWidth={2} style={{ color: 'var(--pastel-amber-fg)' }} />
            <span>{formatEyebrowDate(now)}</span>
          </div>
          <h1
            className="font-serif-editorial text-[32px] font-semibold leading-[1.12] mt-1.5"
            style={{ color: 'var(--text-primary)' }}
          >
            {getGreetingByHour(hour, state.profile.name)}
          </h1>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <motion.button
            type="button"
            onClick={onToggleDarkMode}
            initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: prefersReducedMotion ? 0.01 : 0.52, ease: SPECULAR_CAPSULE_EASE }}
            whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
            aria-label={isDarkMode ? 'Ativar modo claro' : 'Ativar modo escuro'}
            title={isDarkMode ? 'Modo claro' : 'Modo escuro'}
            className="meta-glass-pill w-10 h-10 rounded-full flex items-center justify-center border transition-transform active:scale-[0.97]"
            style={{
              backgroundColor: 'var(--glass-surface, var(--bg-card))',
              borderColor: 'var(--glass-rim-side, var(--border-subtle))',
              boxShadow:
                'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.26)), 0 4px 12px rgba(0, 0, 0, 0.08)',
              color: isDarkMode ? 'var(--glass-accent, var(--accent))' : 'var(--text-secondary)',
            }}
          >
            {isDarkMode ? <Sun size={17} strokeWidth={2} /> : <Moon size={17} strokeWidth={2} />}
          </motion.button>

          <motion.button
            type="button"
            onClick={onOpenProfile}
            initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              duration: prefersReducedMotion ? 0.01 : 0.52,
              delay: prefersReducedMotion ? 0 : 0.04,
              ease: SPECULAR_CAPSULE_EASE,
            }}
            whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
            aria-label={`Abrir perfil e configurações, Nv. ${levelInfo.level}`}
            className="meta-glass-pill h-11 px-3.5 rounded-full shrink-0 flex items-center justify-center border text-[13px] font-bold tabular-nums transition-transform active:scale-[0.97]"
            style={{
              backgroundColor: 'var(--glass-accent-soft, var(--bg-hero))',
              borderColor: 'var(--glass-rim-side, var(--border-subtle))',
              boxShadow:
                'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.28)), 0 4px 14px rgba(0, 0, 0, 0.09)',
              color: 'var(--text-primary)',
            }}
          >
            Nv. {levelInfo.level}
          </motion.button>
        </div>
      </header>

      {/* Hero Progress Card — Chromatic Rim Glass Card */}
      <motion.section
        aria-label="Resumo semanal"
        initial={false}
        animate={{ opacity: 1, y: 0 }}
        transition={{
          duration: prefersReducedMotion ? 0.01 : 0.78,
          ease: RESTRAINED_REVEAL_EASE,
        }}
        className="meta-chromatic-rim meta-glass-surface rounded-[24px] p-5 border flex items-center gap-5 transition-colors duration-200 will-change-transform"
        style={{
          backgroundColor: 'var(--glass-surface-strong, var(--bg-hero))',
          borderColor: 'var(--glass-rim-side, var(--border-subtle))',
          boxShadow:
            'inset 0 1px 0 var(--glass-rim-top, rgba(255, 255, 255, 0.26)), inset 0 -1px 0 var(--glass-rim-side, rgba(0, 0, 0, 0.06)), var(--glass-shadow, 0 10px 28px rgba(0, 0, 0, 0.08))',
        }}
      >
        <div className="relative w-[112px] h-[112px] shrink-0 flex items-center justify-center">
          <svg
            className="w-full h-full -rotate-90"
            viewBox="0 0 108 108"
            aria-hidden="true"
          >
            <circle
              cx="54"
              cy="54"
              r={radius}
              fill="none"
              stroke="var(--ring-track)"
              strokeWidth="10"
            />
            <motion.circle
              cx="54"
              cy="54"
              r={radius}
              fill="none"
              stroke="var(--glass-accent, var(--accent))"
              strokeWidth="10"
              strokeLinecap="round"
              strokeDasharray={circumference}
              initial={prefersReducedMotion ? false : { strokeDashoffset: circumference }}
              animate={{ strokeDashoffset: dashOffset }}
              transition={{ duration: prefersReducedMotion ? 0.14 : 0.78, ease: RESTRAINED_REVEAL_EASE }}
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
            <span
              className="text-[18px] font-bold leading-none tabular-nums"
              style={{ color: 'var(--text-primary)' }}
            >
              {summary.completionPercent}%
            </span>
            <span
              className="text-[10px] font-medium mt-0.5"
              style={{ color: 'var(--text-secondary)' }}
            >
              na semana
            </span>
          </div>
        </div>

        <div className="flex-1 min-w-0 space-y-2.5">
          <div
            className="meta-glass-pill h-[30px] px-3 rounded-full border inline-flex items-center gap-2 max-w-full"
            style={GLASS_PILL_BADGE_STYLE}
          >
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: 'var(--pastel-rose-fg)' }}
              aria-hidden="true"
            />
            <div className="text-[13px] leading-tight truncate">
              <strong
                className="font-bold tabular-nums mr-1 text-[14px]"
                style={{ color: 'var(--text-primary)' }}
              >
                {summary.overdueCount}
              </strong>
              <span style={{ color: 'var(--text-secondary)' }}>
                {summary.overdueCount === 1 ? 'atrasada' : 'atrasadas'}
              </span>
            </div>
          </div>

          <div
            className="meta-glass-pill h-[30px] px-3 rounded-full border inline-flex items-center gap-2 max-w-full"
            style={GLASS_PILL_BADGE_STYLE}
          >
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: 'var(--glass-accent, var(--accent))' }}
              aria-hidden="true"
            />
            <div className="text-[13px] leading-tight truncate">
              <strong
                className="font-bold tabular-nums mr-1 text-[14px]"
                style={{ color: 'var(--text-primary)' }}
              >
                {summary.remainingMissions}
              </strong>
              <span style={{ color: 'var(--text-secondary)' }}>
                {summary.remainingMissions === 1 ? 'restante' : 'restantes'}
              </span>
            </div>
          </div>

          <div
            className="meta-glass-pill h-[30px] px-3 rounded-full border inline-flex items-center gap-2 max-w-full"
            style={GLASS_PILL_BADGE_STYLE}
          >
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: 'var(--pastel-amber-fg)' }}
              aria-hidden="true"
            />
            <div className="text-[13px] leading-tight truncate">
              <strong
                className="font-bold tabular-nums mr-1 text-[14px]"
                style={{ color: 'var(--text-primary)' }}
              >
                {state.coins.toLocaleString('pt-BR')}
              </strong>
              <span style={{ color: 'var(--text-secondary)' }}>moedas</span>
            </div>
          </div>
        </div>
      </motion.section>

      {/* Quick Action Pills Row — visionOS Specular Capsules (520ms) & Expressive Spatial Spring CTA (620ms) */}
      <motion.div
        initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{
          duration: prefersReducedMotion ? 0.01 : 0.52,
          delay: prefersReducedMotion ? 0 : 0.06,
          ease: SPECULAR_CAPSULE_EASE,
        }}
        className="flex flex-wrap items-center gap-1.5 sm:gap-2 py-0.5 will-change-transform"
      >
        {onOpenSpaces && (
          <motion.button
            type="button"
            data-testid="home-open-spaces"
            onClick={onOpenSpaces}
            whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
            transition={prefersReducedMotion ? { duration: 0.01 } : EXPRESSIVE_SPATIAL_SPRING}
            className="meta-glass-pill min-h-[40px] pl-1.5 pr-2.5 sm:min-h-[42px] sm:pl-2 sm:pr-3.5 rounded-full shrink-0 flex items-center gap-1.5 border text-[11.5px] sm:text-[12.5px] font-semibold transition-transform active:scale-[0.97] whitespace-nowrap"
            style={{
              backgroundColor: 'var(--glass-accent-soft, var(--pastel-lavender-bg))',
              borderColor: 'var(--glass-accent, var(--glass-rim-side, var(--border-subtle)))',
              boxShadow:
                'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.34)), 0 6px 16px var(--glass-accent-soft, rgba(0, 0, 0, 0.08))',
              color: 'var(--text-primary)',
            }}
          >
            <span
              className="w-6 h-6 rounded-full flex items-center justify-center shrink-0"
              style={{
                backgroundColor: 'var(--glass-accent, var(--pastel-lavender-fg))',
                color: 'var(--glass-accent-fg, var(--bg-app))',
              }}
              aria-hidden="true"
            >
              <Layers size={13} strokeWidth={2.3} />
            </span>
            Espaços
          </motion.button>
        )}

        <motion.button
          type="button"
          onClick={() => onOpenNewMission(todayStr)}
          whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
          transition={prefersReducedMotion ? { duration: 0.01 } : EXPRESSIVE_SPATIAL_SPRING}
          className="meta-glass-pill min-h-[40px] pl-1.5 pr-2.5 sm:min-h-[42px] sm:pl-2 sm:pr-3.5 rounded-full shrink-0 flex items-center gap-1.5 border text-[11.5px] sm:text-[12.5px] font-semibold transition-transform active:scale-[0.97] whitespace-nowrap"
          style={{
            backgroundColor: 'var(--glass-accent-soft, var(--pastel-lavender-bg))',
            borderColor: 'var(--glass-accent, var(--glass-rim-side, var(--border-subtle)))',
            boxShadow:
              'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.34)), 0 6px 16px var(--glass-accent-soft, rgba(0, 0, 0, 0.08))',
            color: 'var(--text-primary)',
          }}
        >
          <span
            className="w-6 h-6 rounded-full flex items-center justify-center shrink-0"
            style={{
              backgroundColor: 'var(--glass-accent, var(--pastel-lavender-fg))',
              color: 'var(--glass-accent-fg, var(--bg-app))',
            }}
            aria-hidden="true"
          >
            <Plus size={14} strokeWidth={2.6} />
          </span>
          Missão
        </motion.button>

        <motion.button
          type="button"
          onClick={() => onOpenAIPlanner('goal')}
          whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
          transition={prefersReducedMotion ? { duration: 0.01 } : { duration: 0.52, ease: SPECULAR_CAPSULE_EASE }}
          className="meta-glass-pill min-h-[40px] pl-1.5 pr-2.5 sm:min-h-[42px] sm:pl-2 sm:pr-3.5 rounded-full shrink-0 flex items-center gap-1.5 border text-[11.5px] sm:text-[12.5px] font-semibold transition-transform active:scale-[0.97] whitespace-nowrap"
          style={{
            backgroundColor: 'var(--glass-surface, var(--pastel-sage-bg))',
            borderColor: 'var(--glass-rim-side, var(--border-subtle))',
            boxShadow:
              'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.28)), 0 4px 12px rgba(0, 0, 0, 0.07)',
            color: 'var(--text-primary)',
          }}
        >
          <span
            className="w-6 h-6 rounded-full flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--pastel-sage-fg)', color: 'var(--glass-accent-fg, var(--bg-app))' }}
            aria-hidden="true"
          >
            <Sparkles size={13} strokeWidth={2.3} />
          </span>
          IA Planejar
        </motion.button>

        <motion.button
          type="button"
          onClick={() => onOpenFocus(activeList[0])}
          whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
          transition={prefersReducedMotion ? { duration: 0.01 } : { duration: 0.52, ease: SPECULAR_CAPSULE_EASE }}
          className="meta-glass-pill min-h-[40px] pl-1.5 pr-2.5 sm:min-h-[42px] sm:pl-2 sm:pr-3.5 rounded-full shrink-0 flex items-center gap-1.5 border text-[11.5px] sm:text-[12.5px] font-semibold transition-transform active:scale-[0.97] whitespace-nowrap"
          style={{
            backgroundColor: 'var(--glass-surface, var(--pastel-slate-bg))',
            borderColor: 'var(--glass-rim-side, var(--border-subtle))',
            boxShadow:
              'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.28)), 0 4px 12px rgba(0, 0, 0, 0.07)',
            color: 'var(--text-primary)',
          }}
        >
          <span
            className="w-6 h-6 rounded-full flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--pastel-slate-fg)', color: 'var(--glass-accent-fg, var(--bg-app))' }}
            aria-hidden="true"
          >
            <Shield size={13} strokeWidth={2.3} />
          </span>
          Foco
        </motion.button>

        <motion.button
          type="button"
          onClick={onGoToShop}
          whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
          transition={prefersReducedMotion ? { duration: 0.01 } : { duration: 0.52, ease: SPECULAR_CAPSULE_EASE }}
          className="meta-glass-pill min-h-[40px] pl-1.5 pr-2.5 sm:min-h-[42px] sm:pl-2 sm:pr-3.5 rounded-full shrink-0 flex items-center gap-1.5 border text-[11.5px] sm:text-[12.5px] font-semibold transition-transform active:scale-[0.97] whitespace-nowrap"
          style={{
            backgroundColor: 'var(--glass-surface, var(--pastel-amber-bg))',
            borderColor: 'var(--glass-rim-side, var(--border-subtle))',
            boxShadow:
              'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.28)), 0 4px 12px rgba(0, 0, 0, 0.07)',
            color: 'var(--text-primary)',
          }}
        >
          <span
            className="w-6 h-6 rounded-full flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--pastel-amber-fg)', color: 'var(--glass-accent-fg, var(--bg-app))' }}
            aria-hidden="true"
          >
            <Coins size={13} strokeWidth={2.3} />
          </span>
          Loja
        </motion.button>
      </motion.div>

      {upcomingCalendarEvents.length > 0 && (
        <motion.section
          aria-label="Próximo evento do Google Calendar"
          data-testid="home-calendar-briefing"
          initial={prefersReducedMotion ? undefined : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: prefersReducedMotion ? 0.01 : 0.32, ease: META_EASE }}
          className="meta-glass-surface rounded-[20px] p-3.5 border flex items-center gap-3"
          style={GLASS_SURFACE_STYLE}
        >
          <span className="w-9 h-9 rounded-[12px] flex items-center justify-center shrink-0" style={{ backgroundColor: 'var(--pastel-lavender-bg)', color: 'var(--pastel-lavender-fg)' }} aria-hidden="true">
            <CalendarDays size={17} />
          </span>
          <div className="flex-1 min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-[0.08em]" style={{ color: 'var(--text-muted)' }}>Agenda Google · dado externo</p>
            <p className="text-[13px] font-semibold truncate mt-0.5">{upcomingCalendarEvents[0].summary}</p>
            <p className="text-[11px] truncate" style={{ color: 'var(--text-secondary)' }}>
              {upcomingCalendarEvents[0].date}{upcomingCalendarEvents[0].startTime ? ` · ${upcomingCalendarEvents[0].startTime}${upcomingCalendarEvents[0].endTime ? `–${upcomingCalendarEvents[0].endTime}` : ''}` : ' · dia inteiro'}
              {upcomingCalendarEvents.length > 1 ? ` · +${upcomingCalendarEvents.length - 1} evento(s)` : ''}
            </p>
          </div>
          <button type="button" onClick={onGoToWeek} className="text-[11px] font-semibold px-3 py-2 rounded-full shrink-0" style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--accent)' }}>
            Ver semana
          </button>
        </motion.section>
      )}

      {/* Post-Onboarding 30-Day Goal Welcome Card */}
      <AnimatePresence initial={false}>
        {Boolean(state.profile.primaryGoal?.trim()) && !state.welcomeGoalDismissed && (
          <motion.div
            data-testid="welcome-goal-banner"
            role="region"
            aria-label="Meta principal de 30 dias"
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, height: 0, y: -6 }}
            animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, height: 'auto', y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, height: 0, y: -6 }}
            transition={{ duration: prefersReducedMotion ? 0.01 : 0.36, ease: META_EASE }}
            className="overflow-hidden"
          >
            <div
              className="meta-glass-surface rounded-[20px] p-4 border flex items-center gap-3"
              style={GLASS_SURFACE_STYLE}
            >
              <span
                className="w-9 h-9 rounded-[12px] flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: 'var(--glass-accent-soft, var(--bg-hero))',
                  color: 'var(--glass-accent, var(--accent))',
                }}
                aria-hidden="true"
              >
                <Sparkles size={17} strokeWidth={2.1} />
              </span>
              <div className="flex-1 min-w-0">
                <p
                  className="text-[11px] font-semibold uppercase tracking-[0.06em]"
                  style={{ color: 'var(--glass-accent, var(--accent))' }}
                >
                  Meta de 30 dias
                </p>
                <p
                  className="text-[13px] font-semibold leading-snug mt-0.5"
                  style={{ color: 'var(--text-primary)' }}
                >
                  Pronto para transformar "{state.profile.primaryGoal!.trim()}" nas missões desta semana?
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const goalText = state.profile.primaryGoal!.trim();
                  if (onOpenOrionChatWithGoal) {
                    onOpenOrionChatWithGoal(goalText);
                  } else {
                    onOpenAIPlanner('goal');
                  }
                }}
                className="min-h-[38px] px-3.5 rounded-full text-[12px] font-semibold shrink-0 whitespace-nowrap transition-transform active:scale-[0.97]"
                style={{
                  backgroundColor: 'var(--glass-accent, var(--accent))',
                  color: 'var(--glass-accent-fg, var(--accent-fg))',
                }}
              >
                Criar com Orion
              </button>
              {onDismissWelcomeGoal && (
                <button
                  type="button"
                  onClick={onDismissWelcomeGoal}
                  aria-label="Dispensar meta"
                  className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-90"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <X size={16} />
                </button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Real-time AI Deviation Alert */}
      <AnimatePresence initial={false}>
        {showDeviationBanner && (
          <motion.div
            role="region"
            aria-label="Aviso de desvio na rotina"
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, height: 0, y: -6 }}
            animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, height: 'auto', y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, height: 0, y: -6 }}
            transition={{ duration: prefersReducedMotion ? 0.01 : 0.38, ease: META_EASE }}
            className="overflow-hidden"
          >
            <div
              className="meta-glass-surface rounded-[20px] p-4 border flex items-center gap-3"
              style={GLASS_SURFACE_STYLE}
            >
              <div className="flex-1 min-w-0">
                <p className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {overdueMissions.length > 0
                    ? `${overdueMissions.length} ${overdueMissions.length === 1 ? 'missão atrasada' : 'missões atrasadas'} na fila`
                    : `${delayedTodayCount} ${delayedTodayCount === 1 ? 'bloco passou' : 'blocos passaram'} do horário hoje`}
                </p>
                <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  A IA pode ajustar seu dia em tempo real sem culpa.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenAIPlanner('deviation')}
                className="min-h-[38px] px-3.5 rounded-full text-[12px] font-semibold shrink-0 whitespace-nowrap transition-transform active:scale-[0.97]"
                style={{
                  backgroundColor: 'var(--glass-accent, var(--accent))',
                  color: 'var(--glass-accent-fg, var(--accent-fg))',
                }}
              >
                Ajustar
              </button>
              <button
                type="button"
                onClick={onDismissDeviationAlert}
                aria-label="Dispensar aviso por hoje"
                className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-90"
                style={{ color: 'var(--text-secondary)' }}
              >
                <X size={16} />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Today & Overdue Missions Section — Section */}
      <motion.section
        aria-label="Missões de hoje e atrasadas"
        initial={false}
        animate={{ opacity: 1, y: 0 }}
        transition={{
          duration: prefersReducedMotion ? 0.01 : 0.58,
          delay: prefersReducedMotion ? 0 : 0.1,
          ease: RESTRAINED_REVEAL_EASE,
        }}
        className="space-y-3 will-change-transform"
      >
        <div className="relative flex items-center justify-between">
          <h2 className="text-[17px] font-semibold" style={{ color: 'var(--text-primary)' }}>
            Hoje
          </h2>

          <div className="flex items-center gap-2 relative">
            <AnimatePresence>
              {rewardBursts
                .filter((b) => b.area === 'mission')
                .slice(-1)
                .map((burst) => (
                  <motion.span
                    key={burst.id}
                    aria-hidden="true"
                    initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.92 }}
                    animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
                    exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -12, scale: 0.96 }}
                    transition={{ duration: prefersReducedMotion ? 0.01 : 0.42, ease: META_EASE }}
                    className="meta-glass-pill pointer-events-none absolute right-0 -top-8 z-20 px-2.5 py-1 rounded-full border text-[11.5px] font-bold tabular-nums whitespace-nowrap shadow-sm"
                    style={{
                      backgroundColor: 'var(--glass-dock-bg, var(--bg-hero))',
                      borderColor: 'var(--glass-accent, var(--accent))',
                      color: 'var(--glass-accent, var(--accent))',
                      boxShadow:
                        'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.28)), 0 6px 18px rgba(0, 0, 0, 0.14)',
                    }}
                  >
                    {burst.text}
                  </motion.span>
                ))}
            </AnimatePresence>

            <button
              type="button"
              onClick={onGoToWeek}
              className="min-h-[36px] flex items-center gap-0.5 text-[14px] font-semibold transition-transform active:scale-[0.97]"
              style={{ color: 'var(--glass-accent, var(--accent))' }}
            >
              Semana
              <ChevronRight size={16} strokeWidth={2.2} />
            </button>
          </div>
        </div>

        {/* Segmented Control Sliding Pill (420ms, GPU translate3d) */}
        {activeList.length > 0 && (
          <div
            role="tablist"
            aria-label="Filtrar missões de hoje"
            className="meta-glass-pill relative grid grid-cols-3 rounded-full p-[3px] border"
            style={{
              backgroundColor: 'var(--glass-surface, var(--bg-card))',
              borderColor: 'var(--glass-rim-side, var(--border-subtle))',
              boxShadow:
                'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.22)), 0 6px 18px rgba(0, 0, 0, 0.08)',
            }}
          >
            <motion.span
              aria-hidden="true"
              initial={false}
              animate={{ x: `${Math.max(0, activeFilterIndex) * 100}%` }}
              transformTemplate={({ x }) => `translate3d(${x ?? '0%'}, 0, 0)`}
              transition={prefersReducedMotion ? { duration: 0.01 } : SEGMENTED_PILL_SPRING}
              className="pointer-events-none absolute top-[3px] bottom-[3px] left-[3px] rounded-full will-change-transform"
              style={{
                width: 'calc((100% - 6px) / 3)',
                backgroundColor: 'var(--glass-accent-soft, var(--bg-hero))',
                boxShadow:
                  'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.30)), 0 2px 8px rgba(0, 0, 0, 0.10)',
              }}
            />
            {HOME_FILTER_OPTIONS.map((option) => {
              const active = missionFilter === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setMissionFilter(option.id)}
                  className="relative z-10 min-h-[32px] rounded-full text-[12px] font-semibold flex items-center justify-center transition-colors duration-200 active:scale-[0.97]"
                  style={{
                    color: active ? 'var(--glass-accent, var(--accent))' : 'var(--text-secondary)',
                  }}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        )}

        {visibleActiveList.length === 0 ? (
          <div
            className="meta-glass-surface rounded-[20px] p-6 text-center border space-y-3"
            style={GLASS_SURFACE_STYLE}
          >
            <p className="text-[15px] font-semibold" style={{ color: 'var(--text-primary)' }}>
              {activeList.length === 0
                ? 'Tudo em dia por aqui.'
                : 'Nenhuma missão neste filtro.'}
            </p>
            <p className="text-[13px]" style={{ color: 'var(--text-secondary)' }}>
              {activeList.length === 0
                ? 'Você limpou suas missões de hoje. Crie uma nova missão curta ou aproveite a Loja.'
                : 'Volte para "Todas" ou crie uma nova missão para hoje.'}
            </p>
            <div className="flex justify-center gap-2 pt-1">
              {activeList.length > 0 && missionFilter !== 'all' ? (
                <button
                  type="button"
                  onClick={() => setMissionFilter('all')}
                  className="meta-glass-pill min-h-[40px] px-4 rounded-full border text-[13px] font-semibold transition-transform active:scale-[0.97]"
                  style={{
                    backgroundColor: 'var(--glass-accent-soft, var(--bg-hero))',
                    borderColor: 'var(--glass-rim-side, var(--border-subtle))',
                    color: 'var(--glass-accent, var(--accent))',
                  }}
                >
                  Ver todas
                </button>
              ) : (
                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                  transition={prefersReducedMotion ? { duration: 0.01 } : EXPRESSIVE_SPATIAL_SPRING}
                  onClick={() => onOpenNewMission(todayStr)}
                  className="min-h-[40px] px-4 rounded-full text-[13px] font-semibold transition-transform active:scale-[0.97]"
                  style={{
                    backgroundColor: 'var(--glass-accent, var(--accent))',
                    color: 'var(--glass-accent-fg, var(--accent-fg))',
                    boxShadow:
                      'inset 0 1px 0 rgba(255, 255, 255, 0.32), 0 8px 20px var(--glass-accent-soft, rgba(0, 0, 0, 0.14))',
                  }}
                >
                  + Nova missão
                </motion.button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            {visibleActiveList.map((mission) => {
              const attr = attrMap.get(mission.attributeId) || state.attributes[0];
              const overdueDays = getOverdueDays(mission.date, todayStr);
              const isOverdue = overdueDays > 0;

              return (
                <div
                  key={mission.id}
                  className="meta-glass-surface rounded-[20px] p-3.5 border flex items-center gap-3 transition-shadow"
                  style={GLASS_SURFACE_STYLE}
                >
                  <button
                    type="button"
                    onClick={() => onSelectMission(mission)}
                    className="flex-1 min-w-0 flex items-center gap-3 text-left focus-visible:outline-2 rounded-xl transition-transform active:scale-[0.97]"
                    style={{ outlineColor: 'var(--glass-accent, var(--accent))' }}
                  >
                    <IconBadge
                      icon={attr?.icon || 'target'}
                      color={attr?.color || 'sage'}
                    />
                    <div className="flex-1 min-w-0">
                      <p
                        className="text-[14.5px] font-semibold leading-snug line-clamp-2"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {mission.title}
                      </p>
                      <div
                        className="flex items-center flex-wrap gap-x-1.5 gap-y-1 text-[12px] mt-1 tabular-nums"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        <span>+{mission.xp} XP</span>
                        <span aria-hidden="true">·</span>
                        <span>+{mission.coins} moedas</span>
                        <span aria-hidden="true">·</span>
                        <span>{mission.durationMin} min</span>
                        {mission.time && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{mission.time}</span>
                          </>
                        )}
                        {mission.reminder && (
                          <Bell
                            size={11}
                            strokeWidth={2}
                            className="inline"
                            aria-label="Lembrete ativo"
                          />
                        )}
                      </div>
                      {(isOverdue || mission.priority) && (
                        <div className="flex items-center flex-wrap gap-2 mt-1.5">
                          {isOverdue && (
                            <span
                              className="meta-glass-pill px-2.5 py-0.5 rounded-full border text-[11px] font-semibold whitespace-nowrap tabular-nums"
                              style={{
                                backgroundColor: 'var(--pastel-rose-bg)',
                                borderColor: 'var(--glass-rim-side, transparent)',
                                boxShadow: 'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.22))',
                                color: 'var(--pastel-rose-fg)',
                              }}
                            >
                              {overdueDays}d atrasada
                            </span>
                          )}
                          {mission.priority && (
                            <span
                              className="meta-glass-pill px-2.5 py-0.5 rounded-full border text-[11px] font-semibold whitespace-nowrap"
                              style={{
                                backgroundColor: 'var(--glass-accent-soft, var(--bg-hero))',
                                borderColor: 'var(--glass-rim-side, var(--border-subtle))',
                                boxShadow: 'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.24))',
                                color: 'var(--glass-accent, var(--accent))',
                              }}
                            >
                              Prioritária
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </button>

                  <motion.button
                    type="button"
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                    transition={SPRING_SNAPPY}
                    onClick={() => {
                      triggerRewardBurst(`+${mission.xp} XP · +${mission.coins} moedas`, 'mission');
                      onToggleMission(mission.id);
                    }}
                    aria-label={`Concluir missão "${mission.title}"`}
                    className="w-11 h-11 flex items-center justify-center rounded-full shrink-0 active:scale-[0.97]"
                  >
                    <span
                      className="w-9 h-9 rounded-full flex items-center justify-center border transition-colors"
                      style={{
                        backgroundColor: 'var(--glass-surface, var(--bg-card-soft))',
                        borderColor: 'var(--glass-rim-side, var(--border-subtle))',
                        boxShadow: 'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.20))',
                        color: 'var(--glass-accent, var(--accent))',
                      }}
                    >
                      <Check size={17} strokeWidth={2.2} />
                    </span>
                  </motion.button>
                </div>
              );
            })}
          </div>
        )}

        {/* Collapsible Completed Today */}
        {completedToday.length > 0 && (
          <div className="pt-1">
            <button
              type="button"
              onClick={() => setShowCompletedToday((v) => !v)}
              aria-expanded={showCompletedToday}
              className="w-full min-h-[40px] flex items-center justify-between px-2 text-[13px] font-semibold"
              style={{ color: 'var(--text-secondary)' }}
            >
              <span>Concluídas hoje ({completedToday.length})</span>
              {showCompletedToday ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>

            <SmoothCollapse open={showCompletedToday}>
              <div className="space-y-2 mt-1.5">
                {completedToday.map((mission) => {
                  const attr = attrMap.get(mission.attributeId) || state.attributes[0];
                  return (
                    <div
                      key={mission.id}
                      className="meta-glass-surface rounded-[18px] p-3 border flex items-center gap-3 opacity-80 transition-opacity"
                      style={{
                        backgroundColor: 'var(--glass-surface, var(--bg-card-soft))',
                        borderColor: 'var(--glass-rim-side, var(--border-subtle))',
                        boxShadow:
                          'inset 0 1px 0 var(--glass-rim-top, rgba(255, 255, 255, 0.16)), 0 4px 14px rgba(0, 0, 0, 0.05)',
                      }}
                    >
                      <IconBadge
                        icon={attr?.icon || 'target'}
                        color={attr?.color || 'sage'}
                        size="sm"
                      />
                      <button
                        type="button"
                        onClick={() => onSelectMission(mission)}
                        className="flex-1 min-w-0 text-left"
                      >
                        <p
                          className="text-[14px] font-medium line-through truncate"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {mission.title}
                        </p>
                        <p
                          className="text-[11.5px] tabular-nums"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          +{mission.xp} XP · +{mission.coins} moedas
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleMission(mission.id)}
                        aria-label={`Desmarcar missão "${mission.title}"`}
                        className="w-10 h-10 flex items-center justify-center rounded-full shrink-0 transition-transform active:scale-90"
                      >
                        <span
                          className="w-7 h-7 rounded-full flex items-center justify-center animate-pop-check"
                          style={{
                            backgroundColor: 'var(--accent)',
                            color: 'var(--accent-fg)',
                          }}
                        >
                          <Check size={14} strokeWidth={2.5} />
                        </span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </SmoothCollapse>
          </div>
        )}
      </motion.section>

      {/* Daily Habits Section — Section */}
      <motion.section
        aria-label="Hábitos diários"
        initial={false}
        animate={{ opacity: 1, y: 0 }}
        transition={{
          duration: prefersReducedMotion ? 0.01 : 0.58,
          delay: prefersReducedMotion ? 0 : 0.16,
          ease: RESTRAINED_REVEAL_EASE,
        }}
        className="space-y-3 will-change-transform"
      >
        <div className="relative flex items-center justify-between">
          <h2 className="text-[17px] font-semibold" style={{ color: 'var(--text-primary)' }}>
            Hábitos diários
          </h2>

          <div className="flex items-center gap-2 relative">
            <AnimatePresence>
              {rewardBursts
                .filter((b) => b.area === 'habit')
                .slice(-1)
                .map((burst) => (
                  <motion.span
                    key={burst.id}
                    aria-hidden="true"
                    initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.92 }}
                    animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
                    exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -12, scale: 0.96 }}
                    transition={{ duration: prefersReducedMotion ? 0.01 : 0.42, ease: META_EASE }}
                    className="meta-glass-pill pointer-events-none absolute right-0 -top-8 z-20 px-2.5 py-1 rounded-full border text-[11.5px] font-bold tabular-nums whitespace-nowrap shadow-sm"
                    style={{
                      backgroundColor: 'var(--glass-dock-bg, var(--bg-hero))',
                      borderColor: 'var(--glass-accent, var(--accent))',
                      color: 'var(--glass-accent, var(--accent))',
                      boxShadow:
                        'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.28)), 0 6px 18px rgba(0, 0, 0, 0.14)',
                    }}
                  >
                    {burst.text}
                  </motion.span>
                ))}
            </AnimatePresence>

            <button
              type="button"
              onClick={onOpenNewHabit}
              className="min-h-[36px] text-[13px] font-semibold flex items-center gap-1 transition-transform active:scale-[0.97]"
              style={{ color: 'var(--glass-accent, var(--accent))' }}
            >
              <Plus size={15} strokeWidth={2.2} />
              Hábito
            </button>
          </div>
        </div>

        {state.habits.length === 0 ? (
          <div
            className="meta-glass-surface rounded-[20px] p-4 border flex items-center justify-between gap-3"
            style={GLASS_SURFACE_STYLE}
          >
            <p className="text-[13px]" style={{ color: 'var(--text-secondary)' }}>
              Adicione pequenos hábitos diários para acumular constância (+10 XP por dia).
            </p>
            <button
              type="button"
              onClick={onOpenNewHabit}
              className="min-h-[38px] px-3.5 rounded-full text-[12.5px] font-semibold shrink-0 whitespace-nowrap flex items-center gap-1.5 transition-transform active:scale-[0.97]"
              style={{
                backgroundColor: 'var(--glass-accent, var(--accent))',
                color: 'var(--glass-accent-fg, var(--accent-fg))',
              }}
            >
              <Plus size={14} strokeWidth={2.3} />
              Criar hábito
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            {state.habits.map((habit: Habit) => {
              const doneToday = habit.completedDates.includes(todayStr);
              const streak = calculateHabitStreak(habit, todayStr);
              return (
                <div
                  key={habit.id}
                  className="meta-glass-surface rounded-[18px] p-3 border flex items-center gap-3"
                  style={GLASS_SURFACE_STYLE}
                >
                  <IconBadge icon={habit.icon} color={habit.color} size="sm" />
                  <div className="flex-1 min-w-0">
                    <p
                      className={`text-[14px] font-semibold truncate ${doneToday ? 'line-through opacity-70' : ''}`}
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {habit.title}
                    </p>
                    <div
                      className="flex items-center flex-wrap gap-1.5 text-[12px] mt-0.5 tabular-nums"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {streak > 0 ? (
                        <span
                          className="meta-glass-pill px-2 py-0.5 rounded-full border text-[11px] font-semibold"
                          style={{
                            ...GLASS_PILL_BADGE_STYLE,
                            color: 'var(--glass-accent, var(--accent))',
                          }}
                        >
                          {streak}d seguidos
                        </span>
                      ) : (
                        <span>Comece hoje</span>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>+10 XP · +5 moedas</span>
                    </div>
                  </div>
                  <motion.button
                    type="button"
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                    transition={SPRING_SNAPPY}
                    onClick={() => {
                      if (!doneToday) {
                        triggerRewardBurst(
                          `+${HABIT_REWARD.xp} XP · +${HABIT_REWARD.coins} moedas`,
                          'habit',
                        );
                      }
                      onToggleHabit(habit.id);
                    }}
                    aria-label={
                      doneToday
                        ? `Desmarcar hábito "${habit.title}"`
                        : `Concluir hábito "${habit.title}"`
                    }
                    aria-pressed={doneToday}
                    className="w-11 h-11 flex items-center justify-center rounded-full shrink-0 active:scale-[0.97]"
                  >
                    <span
                      className={`w-8 h-8 rounded-full flex items-center justify-center border transition-all duration-200 ${
                        doneToday ? 'animate-pop-check' : ''
                      }`}
                      style={{
                        backgroundColor: doneToday
                          ? 'var(--glass-accent, var(--accent))'
                          : 'var(--glass-surface, var(--bg-card-soft))',
                        borderColor: doneToday
                          ? 'var(--glass-accent, var(--accent))'
                          : 'var(--glass-rim-side, var(--border-subtle))',
                        color: doneToday
                          ? 'var(--glass-accent-fg, var(--accent-fg))'
                          : 'var(--text-secondary)',
                      }}
                    >
                      <Check size={15} strokeWidth={2.4} />
                    </span>
                  </motion.button>
                </div>
              );
            })}
          </div>
        )}
      </motion.section>
    </div>
  );
};
