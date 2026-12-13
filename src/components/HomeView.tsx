import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Bell,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Coins,
  Moon,
  Plus,
  Shield,
  Sparkles,
  Sun,
  Sunrise,
  X,
} from 'lucide-react';
import type { AppState, Habit, Mission } from '../types/meta';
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
  onToggleMission: (missionId: string) => void;
  onSelectMission: (mission: Mission) => void;
  onToggleHabit: (habitId: string) => void;
  onOpenNewHabit: () => void;
  onDismissDeviationAlert: () => void;
  onOpenOrionChatWithGoal?: (goalText: string) => void;
  onDismissWelcomeGoal?: () => void;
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
  onToggleMission,
  onSelectMission,
  onToggleHabit,
  onOpenNewHabit,
  onDismissDeviationAlert,
  onOpenOrionChatWithGoal,
  onDismissWelcomeGoal,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [showCompletedToday, setShowCompletedToday] = useState(false);
  const [rewardBursts, setRewardBursts] = useState<
    { id: string; text: string; area: 'mission' | 'habit' }[]
  >([]);
  const burstTimersRef = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      burstTimersRef.current.forEach((t) => window.clearTimeout(t));
    };
  }, []);

  const triggerRewardBurst = (text: string, area: 'mission' | 'habit') => {
    const id = `${area}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setRewardBursts((prev) => [...prev.slice(-2), { id, text, area }]);
    const timer = window.setTimeout(() => {
      setRewardBursts((prev) => prev.filter((item) => item.id !== id));
    }, 1100);
    burstTimersRef.current.push(timer);
  };

  const levelInfo = calculateLevelProgress(state.totalXp);
  const summary = calculateWeeklySummary(state, todayStr);
  const hour = now.getHours();

  const attrMap = new Map(state.attributes.map((a) => [a.id, a]));

  // Active list: overdue missions sorted oldest first, then today's pending missions sorted by priority & time
  const overdueMissions = state.missions
    .filter((m) => isMissionOverdue(m, todayStr))
    .sort((a, b) => a.date.localeCompare(b.date));

  const todayPending = state.missions
    .filter((m) => !m.completed && m.date === todayStr)
    .sort((a, b) => {
      if (Boolean(a.priority) !== Boolean(b.priority)) return a.priority ? -1 : 1;
      return (a.time || '23:59').localeCompare(b.time || '23:59');
    });

  const activeList = [...overdueMissions, ...todayPending];

  const completedToday = state.missions.filter(
    (m) => m.completed && (toLocalDateISO(m.completedAt) === todayStr || m.date === todayStr),
  );

  // Detect real-time deviation (overdue or scheduled today mission passed its start time)
  const delayedToday = todayPending.filter((m) => isMissionDelayedToday(m, todayStr, now));
  const hasDeviation = overdueMissions.length > 0 || delayedToday.length > 0;
  const showDeviationBanner = hasDeviation && state.aiDeviationDismissedDate !== todayStr;

  // SVG Ring math
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (summary.completionPercent / 100) * circumference;

  const GreetingIcon = hour >= 5 && hour < 12 ? Sunrise : hour >= 12 && hour < 18 ? Sun : Moon;

  return (
    <div className="space-y-6 pb-28">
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
          <button
            type="button"
            onClick={onToggleDarkMode}
            aria-label={isDarkMode ? 'Ativar modo claro' : 'Ativar modo escuro'}
            title={isDarkMode ? 'Modo claro' : 'Modo escuro'}
            className="w-10 h-10 rounded-full flex items-center justify-center border transition-transform active:scale-95"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-subtle)',
              color: isDarkMode ? 'var(--accent)' : 'var(--text-secondary)',
            }}
          >
            {isDarkMode ? <Sun size={17} strokeWidth={2} /> : <Moon size={17} strokeWidth={2} />}
          </button>

          <button
            type="button"
            onClick={onOpenProfile}
            aria-label={`Abrir perfil e configurações, Nível ${levelInfo.level}`}
            className="w-12 h-12 rounded-full shrink-0 flex items-center justify-center text-[13px] font-bold tabular-nums transition-transform active:scale-95"
            style={{
              backgroundColor: 'var(--bg-hero)',
              color: 'var(--accent)',
            }}
          >
            Nv. {levelInfo.level}
          </button>
        </div>
      </header>

      {/* Hero Progress Card */}
      <section
        aria-label="Resumo semanal"
        className="rounded-[24px] p-5 flex items-center gap-5 animate-fade-up transition-colors duration-200"
        style={{ backgroundColor: 'var(--bg-hero)', animationDelay: '60ms' }}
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
              stroke="var(--accent)"
              strokeWidth="10"
              strokeLinecap="round"
              strokeDasharray={circumference}
              initial={prefersReducedMotion ? false : { strokeDashoffset: circumference }}
              animate={{ strokeDashoffset: dashOffset }}
              transition={{ duration: prefersReducedMotion ? 0.14 : 0.78, ease: META_EASE }}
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

        <div className="flex-1 min-w-0 space-y-3">
          <div className="flex items-center gap-2.5">
            <span
              className="w-[3px] h-5 rounded-full shrink-0"
              style={{ backgroundColor: 'var(--pastel-rose-fg)' }}
              aria-hidden="true"
            />
            <div className="text-[14px] leading-tight">
              <strong
                className="font-bold tabular-nums mr-1.5 text-[16px]"
                style={{ color: 'var(--text-primary)' }}
              >
                {summary.overdueCount}
              </strong>
              <span style={{ color: 'var(--text-secondary)' }}>
                {summary.overdueCount === 1 ? 'atrasada' : 'atrasadas'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <span
              className="w-[3px] h-5 rounded-full shrink-0"
              style={{ backgroundColor: 'var(--accent)' }}
              aria-hidden="true"
            />
            <div className="text-[14px] leading-tight">
              <strong
                className="font-bold tabular-nums mr-1.5 text-[16px]"
                style={{ color: 'var(--text-primary)' }}
              >
                {summary.remainingMissions}
              </strong>
              <span style={{ color: 'var(--text-secondary)' }}>
                {summary.remainingMissions === 1 ? 'restante' : 'restantes'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <span
              className="w-[3px] h-5 rounded-full shrink-0"
              style={{ backgroundColor: 'var(--pastel-amber-fg)' }}
              aria-hidden="true"
            />
            <div className="text-[14px] leading-tight">
              <strong
                className="font-bold tabular-nums mr-1.5 text-[16px]"
                style={{ color: 'var(--text-primary)' }}
              >
                {state.coins.toLocaleString('pt-BR')}
              </strong>
              <span style={{ color: 'var(--text-secondary)' }}>moedas</span>
            </div>
          </div>
        </div>
      </section>

      {/* Quick Action Pills Row */}
      <div
        className="flex items-center gap-2 overflow-x-auto no-scrollbar -mx-5 px-5 py-0.5 animate-fade-up"
        style={{ animationDelay: '120ms' }}
      >
        <button
          type="button"
          onClick={() => onOpenNewMission(todayStr)}
          className="min-h-[42px] pl-2 pr-3 rounded-full shrink-0 flex items-center gap-1.5 text-[12.5px] font-semibold transition-transform active:scale-95 whitespace-nowrap"
          style={{
            backgroundColor: 'var(--pastel-lavender-bg)',
            color: 'var(--text-primary)',
          }}
        >
          <span
            className="w-6 h-6 rounded-full flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--pastel-lavender-fg)', color: 'var(--bg-app)' }}
            aria-hidden="true"
          >
            <Plus size={14} strokeWidth={2.6} />
          </span>
          Missão
        </button>

        <button
          type="button"
          onClick={() => onOpenAIPlanner('goal')}
          className="min-h-[42px] pl-2 pr-3 rounded-full shrink-0 flex items-center gap-1.5 text-[12.5px] font-semibold transition-transform active:scale-95 whitespace-nowrap"
          style={{
            backgroundColor: 'var(--pastel-sage-bg)',
            color: 'var(--text-primary)',
          }}
        >
          <span
            className="w-6 h-6 rounded-full flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--pastel-sage-fg)', color: 'var(--bg-app)' }}
            aria-hidden="true"
          >
            <Sparkles size={13} strokeWidth={2.3} />
          </span>
          IA Planejar
        </button>

        <button
          type="button"
          onClick={() => onOpenFocus(activeList[0])}
          className="min-h-[42px] pl-2 pr-3 rounded-full shrink-0 flex items-center gap-1.5 text-[12.5px] font-semibold transition-transform active:scale-95 whitespace-nowrap"
          style={{
            backgroundColor: 'var(--pastel-slate-bg)',
            color: 'var(--text-primary)',
          }}
        >
          <span
            className="w-6 h-6 rounded-full flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--pastel-slate-fg)', color: 'var(--bg-app)' }}
            aria-hidden="true"
          >
            <Shield size={13} strokeWidth={2.3} />
          </span>
          Foco
        </button>

        <button
          type="button"
          onClick={onGoToShop}
          className="min-h-[42px] pl-2 pr-3 rounded-full shrink-0 flex items-center gap-1.5 text-[12.5px] font-semibold transition-transform active:scale-95 whitespace-nowrap"
          style={{
            backgroundColor: 'var(--pastel-amber-bg)',
            color: 'var(--text-primary)',
          }}
        >
          <span
            className="w-6 h-6 rounded-full flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--pastel-amber-fg)', color: 'var(--bg-app)' }}
            aria-hidden="true"
          >
            <Coins size={13} strokeWidth={2.3} />
          </span>
          Loja
        </button>
      </div>

      {/* Post-Onboarding 30-Day Goal Welcome Card */}
      <AnimatePresence initial={false}>
        {Boolean(state.profile.primaryGoal?.trim()) && !state.welcomeGoalDismissed && (
          <motion.div
            data-testid="welcome-goal-banner"
            role="region"
            aria-label="Meta principal de 30 dias"
            initial={{ opacity: 0, height: 0, y: -6 }}
            animate={{ opacity: 1, height: 'auto', y: 0 }}
            exit={{ opacity: 0, height: 0, y: -6 }}
            transition={{ duration: 0.36, ease: META_EASE }}
            className="overflow-hidden"
          >
            <div
              className="rounded-[20px] p-4 border flex items-center gap-3"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-strong)',
              }}
            >
              <span
                className="w-9 h-9 rounded-[12px] flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: 'var(--bg-hero)',
                  color: 'var(--accent)',
                }}
                aria-hidden="true"
              >
                <Sparkles size={17} strokeWidth={2.1} />
              </span>
              <div className="flex-1 min-w-0">
                <p
                  className="text-[11px] font-semibold uppercase tracking-[0.06em]"
                  style={{ color: 'var(--accent)' }}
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
                className="min-h-[38px] px-3.5 rounded-full text-[12px] font-semibold shrink-0 whitespace-nowrap transition-transform active:scale-95"
                style={{
                  backgroundColor: 'var(--accent)',
                  color: 'var(--accent-fg)',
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
                  style={{ color: 'var(--text-muted)' }}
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
            initial={{ opacity: 0, height: 0, y: -6 }}
            animate={{ opacity: 1, height: 'auto', y: 0 }}
            exit={{ opacity: 0, height: 0, y: -6 }}
            transition={{ duration: 0.38, ease: META_EASE }}
            className="overflow-hidden"
          >
            <div
              className="rounded-[20px] p-4 border flex items-center gap-3"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div className="flex-1 min-w-0">
                <p className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {overdueMissions.length > 0
                    ? `${overdueMissions.length} ${overdueMissions.length === 1 ? 'missão atrasada' : 'missões atrasadas'} na fila`
                    : `${delayedToday.length} ${delayedToday.length === 1 ? 'bloco passou' : 'blocos passaram'} do horário hoje`}
                </p>
                <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  A IA pode ajustar seu dia em tempo real sem culpa.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenAIPlanner('deviation')}
                className="min-h-[38px] px-3.5 rounded-full text-[12px] font-semibold shrink-0 whitespace-nowrap transition-transform active:scale-95"
                style={{
                  backgroundColor: 'var(--accent)',
                  color: 'var(--accent-fg)',
                }}
              >
                Ajustar
              </button>
              <button
                type="button"
                onClick={onDismissDeviationAlert}
                aria-label="Dispensar aviso por hoje"
                className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-90"
                style={{ color: 'var(--text-muted)' }}
              >
                <X size={16} />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Today & Overdue Missions Section */}
      <section
        aria-label="Missões de hoje e atrasadas"
        className="space-y-3 animate-fade-up"
        style={{ animationDelay: '180ms' }}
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
                    initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.9 }}
                    animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, y: -4, scale: 1 }}
                    exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -22, scale: 0.96 }}
                    transition={{ duration: 0.42, ease: META_EASE }}
                    className="pointer-events-none absolute right-20 -top-2 z-20 px-2.5 py-1 rounded-full border text-[11.5px] font-bold tabular-nums whitespace-nowrap shadow-sm"
                    style={{
                      backgroundColor: 'var(--bg-hero)',
                      borderColor: 'var(--accent)',
                      color: 'var(--accent)',
                    }}
                  >
                    {burst.text}
                  </motion.span>
                ))}
            </AnimatePresence>

            <button
              type="button"
              onClick={onGoToWeek}
              className="min-h-[36px] flex items-center gap-0.5 text-[14px] font-semibold"
              style={{ color: 'var(--accent)' }}
            >
              Semana
              <ChevronRight size={16} strokeWidth={2.2} />
            </button>
          </div>
        </div>

        {activeList.length === 0 ? (
          <div
            className="rounded-[20px] p-6 text-center border space-y-3"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <p className="text-[15px] font-semibold" style={{ color: 'var(--text-primary)' }}>
              Tudo em dia por aqui.
            </p>
            <p className="text-[13px]" style={{ color: 'var(--text-secondary)' }}>
              Você limpou suas missões de hoje. Crie uma nova missão curta ou aproveite a Loja.
            </p>
            <div className="flex justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => onOpenNewMission(todayStr)}
                className="min-h-[40px] px-4 rounded-full text-[13px] font-semibold"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                + Nova missão
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            {activeList.map((mission) => {
              const attr = attrMap.get(mission.attributeId) || state.attributes[0];
              const overdueDays = getOverdueDays(mission.date, todayStr);
              const isOverdue = overdueDays > 0;

              return (
                <div
                  key={mission.id}
                  className="rounded-[20px] p-3.5 border flex items-center gap-3 transition-shadow"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-subtle)',
                    boxShadow: '0 1px 4px rgba(28, 25, 23, 0.03)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => onSelectMission(mission)}
                    className="flex-1 min-w-0 flex items-center gap-3 text-left focus-visible:outline-2 rounded-xl"
                    style={{ outlineColor: 'var(--accent)' }}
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
                              className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap tabular-nums"
                              style={{
                                backgroundColor: 'var(--pastel-rose-bg)',
                                color: 'var(--pastel-rose-fg)',
                              }}
                            >
                              {overdueDays}d atrasada
                            </span>
                          )}
                          {mission.priority && (
                            <span
                              className="text-[11.5px] font-semibold"
                              style={{ color: 'var(--accent)' }}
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
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.82 }}
                    transition={SPRING_SNAPPY}
                    onClick={() => {
                      triggerRewardBurst(`+${mission.xp} XP · +${mission.coins} moedas`, 'mission');
                      onToggleMission(mission.id);
                    }}
                    aria-label={`Concluir missão "${mission.title}"`}
                    className="w-11 h-11 flex items-center justify-center rounded-full shrink-0"
                  >
                    <span
                      className="w-9 h-9 rounded-full flex items-center justify-center border transition-colors"
                      style={{
                        backgroundColor: 'var(--bg-card-soft)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--accent)',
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
                      className="rounded-[18px] p-3 border flex items-center gap-3 opacity-75 transition-opacity"
                      style={{
                        backgroundColor: 'var(--bg-card-soft)',
                        borderColor: 'var(--border-subtle)',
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
                          style={{ color: 'var(--text-muted)' }}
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
      </section>

      {/* Daily Habits Section */}
      <section
        aria-label="Hábitos diários"
        className="space-y-3 animate-fade-up"
        style={{ animationDelay: '240ms' }}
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
                    initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.9 }}
                    animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, y: -4, scale: 1 }}
                    exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -22, scale: 0.96 }}
                    transition={{ duration: 0.42, ease: META_EASE }}
                    className="pointer-events-none absolute right-20 -top-2 z-20 px-2.5 py-1 rounded-full border text-[11.5px] font-bold tabular-nums whitespace-nowrap shadow-sm"
                    style={{
                      backgroundColor: 'var(--bg-hero)',
                      borderColor: 'var(--accent)',
                      color: 'var(--accent)',
                    }}
                  >
                    {burst.text}
                  </motion.span>
                ))}
            </AnimatePresence>

            <button
              type="button"
              onClick={onOpenNewHabit}
              className="min-h-[36px] text-[13px] font-semibold flex items-center gap-1"
              style={{ color: 'var(--accent)' }}
            >
              <Plus size={15} strokeWidth={2.2} />
              Hábito
            </button>
          </div>
        </div>

        {state.habits.length === 0 ? (
          <div
            className="rounded-[20px] p-4 border flex items-center justify-between gap-3"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <p className="text-[13px]" style={{ color: 'var(--text-secondary)' }}>
              Adicione pequenos hábitos diários para acumular constância (+10 XP por dia).
            </p>
            <button
              type="button"
              onClick={onOpenNewHabit}
              className="min-h-[38px] px-3.5 rounded-full text-[12.5px] font-semibold shrink-0 whitespace-nowrap flex items-center gap-1.5"
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-fg)',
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
                  className="rounded-[18px] p-3 border flex items-center gap-3"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <IconBadge icon={habit.icon} color={habit.color} size="sm" />
                  <div className="flex-1 min-w-0">
                    <p
                      className={`text-[14px] font-semibold truncate ${doneToday ? 'line-through opacity-70' : ''}`}
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {habit.title}
                    </p>
                    <p
                      className="text-[12px] tabular-nums"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {streak > 0 ? `${streak}d seguidos` : 'Comece hoje'} · +10 XP · +5 moedas
                    </p>
                  </div>
                  <motion.button
                    type="button"
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.84 }}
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
                    className="w-11 h-11 flex items-center justify-center rounded-full shrink-0"
                  >
                    <span
                      className={`w-8 h-8 rounded-full flex items-center justify-center border transition-all duration-200 ${
                        doneToday ? 'animate-pop-check' : ''
                      }`}
                      style={{
                        backgroundColor: doneToday ? 'var(--accent)' : 'var(--bg-card-soft)',
                        borderColor: doneToday ? 'var(--accent)' : 'var(--border-subtle)',
                        color: doneToday ? 'var(--accent-fg)' : 'var(--text-muted)',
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
      </section>
    </div>
  );
};
