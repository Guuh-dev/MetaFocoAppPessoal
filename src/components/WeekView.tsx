import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  CalendarCheck,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Plus,
  Sparkles,
} from 'lucide-react';
import type { AppState, GoogleCalendarEvent, Mission } from '../types/meta';
import {
  DAY_NAMES_SHORT,
  MONTH_NAMES_PT,
  formatDateISO,
  formatFreeWindowLabel,
  formatShortDatePt,
  getOverdueDays,
  getWeekDatesISO,
  isMissionOverdue,
  parseDateISO,
} from '../utils/metaEngine';
import { COLOR_STYLES, IconBadge } from './IconBadge';
import { META_EASE, SPRING_SNAPPY } from './MotionPrimitives';

interface WeekViewProps {
  state: AppState;
  todayStr: string;
  googleConnected: boolean;
  googleEvents: GoogleCalendarEvent[];
  onOpenFreeWindows: () => void;
  onOpenCalendarSync: () => void;
  onOpenNewMission: (dateStr: string) => void;
  onToggleMission: (missionId: string) => void;
  onSelectMission: (mission: Mission) => void;
  onMoveMissionToDate: (missionId: string, newDate: string) => void;
  onOpenAIReplan: () => void;
  onExportWeekICS: (weekMissions: Mission[]) => void;
}

const WEEKDAY_HEADERS = ['S', 'T', 'Q', 'Q', 'S', 'S', 'D'];

export const WeekView: React.FC<WeekViewProps> = ({
  state,
  todayStr,
  googleConnected,
  googleEvents,
  onOpenFreeWindows,
  onOpenCalendarSync,
  onOpenNewMission,
  onToggleMission,
  onSelectMission,
  onMoveMissionToDate,
  onOpenAIReplan,
  onExportWeekICS,
}) => {
  const [viewMode, setViewMode] = useState<'week' | 'month'>('month');
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);
  const [filterMode, setFilterMode] = useState<string>('all'); // 'all' | 'overdue' | 'priority' | attrId
  const [displayMonth, setDisplayMonth] = useState(() => {
    const d = parseDateISO(todayStr);
    return { year: d.getFullYear(), month: d.getMonth() };
  });

  const attrMap = useMemo(
    () => new Map(state.attributes.map((a) => [a.id, a])),
    [state.attributes],
  );

  const filteredMissions = useMemo(() => {
    return state.missions.filter((m) => {
      if (filterMode === 'overdue') return isMissionOverdue(m, todayStr);
      if (filterMode === 'priority') return Boolean(m.priority);
      if (filterMode !== 'all') return m.attributeId === filterMode;
      return true;
    });
  }, [state.missions, filterMode, todayStr]);

  // Missions grouped by date
  const missionsByDate = useMemo(() => {
    const map = new Map<string, Mission[]>();
    filteredMissions.forEach((m) => {
      const list = map.get(m.date) || [];
      list.push(m);
      map.set(m.date, list);
    });
    return map;
  }, [filteredMissions]);

  const selectedDayMissions = useMemo(() => {
    return (missionsByDate.get(selectedDate) || []).slice().sort((a, b) => {
      if (a.completed !== b.completed) return a.completed ? 1 : -1;
      return (a.time || '23:59').localeCompare(b.time || '23:59');
    });
  }, [missionsByDate, selectedDate]);

  const selectedDayGoogleEvents = useMemo(() => {
    return googleEvents.filter((e) => e.date === selectedDate && !e.fromMeta);
  }, [googleEvents, selectedDate]);

  const overdueList = useMemo(
    () =>
      filteredMissions
        .filter((m) => isMissionOverdue(m, todayStr))
        .sort((a, b) => a.date.localeCompare(b.date)),
    [filteredMissions, todayStr],
  );

  // Month grid cells (Monday-first)
  const monthCells = useMemo(() => {
    const firstOfMonth = new Date(displayMonth.year, displayMonth.month, 1);
    const daysInMonth = new Date(displayMonth.year, displayMonth.month + 1, 0).getDate();
    const startOffset = (firstOfMonth.getDay() + 6) % 7; // Mon=0..Sun=6
    const cells: (string | null)[] = Array(startOffset).fill(null);
    for (let day = 1; day <= daysInMonth; day++) {
      cells.push(formatDateISO(new Date(displayMonth.year, displayMonth.month, day)));
    }
    return cells;
  }, [displayMonth]);

  const weekDates = useMemo(() => getWeekDatesISO(selectedDate), [selectedDate]);
  const selectedWeekMissions = useMemo(() => {
    const weekSet = new Set(weekDates);
    return state.missions.filter((m) => weekSet.has(m.date));
  }, [state.missions, weekDates]);
  const freeWindowLabel = formatFreeWindowLabel(selectedDate, state.freeWindows);

  const shiftMonth = (delta: number) => {
    setDisplayMonth((prev) => {
      const d = new Date(prev.year, prev.month + delta, 1);
      return { year: d.getFullYear(), month: d.getMonth() };
    });
  };

  return (
    <div className="space-y-5 pb-28">
      {/* Header */}
      <header className="flex items-center justify-between gap-2 pt-2">
        <h1
          className="font-serif-editorial text-[30px] font-semibold leading-tight"
          style={{ color: 'var(--text-primary)' }}
        >
          Semana
        </h1>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenCalendarSync}
            aria-label="Vincular com Google Calendar ou calendário do celular"
            title="Google Calendar e calendário do celular"
            className="min-h-[42px] px-3.5 rounded-full flex items-center gap-1.5 text-[12.5px] font-semibold transition-colors"
            style={{
              backgroundColor: googleConnected ? 'var(--bg-hero)' : 'var(--bg-card)',
              border: `1px solid ${googleConnected ? 'var(--accent)' : 'var(--border-subtle)'}`,
              color: googleConnected ? 'var(--accent)' : 'var(--text-primary)',
            }}
          >
            {googleConnected ? (
              <CalendarCheck size={16} strokeWidth={2} />
            ) : (
              <CalendarPlus size={16} strokeWidth={2} />
            )}
            <span>{googleConnected ? 'Agenda ativa' : 'Calendários'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenFreeWindows}
            aria-label="Configurar janelas livres da semana"
            title="Janelas livres"
            className="w-11 h-11 rounded-full flex items-center justify-center transition-colors"
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <Clock size={19} strokeWidth={1.85} />
          </button>
        </div>
      </header>

      {/* Segmented Control: Semana | Mês */}
      <div
        role="tablist"
        aria-label="Modo de visualização do calendário"
        className="grid grid-cols-2 rounded-full p-1 border"
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-strong)',
        }}
      >
        {([
          { id: 'week', label: 'Semana' },
          { id: 'month', label: 'Mês' },
        ] as const).map((tab) => {
          const active = viewMode === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setViewMode(tab.id)}
              className="relative min-h-[38px] rounded-full text-[13.5px] font-semibold flex items-center justify-center gap-1.5 transition-colors duration-200"
              style={{
                color: active ? 'var(--accent)' : 'var(--text-secondary)',
              }}
            >
              {active && (
                <motion.span
                  layoutId="week-segmented-pill"
                  transition={SPRING_SNAPPY}
                  className="absolute inset-0 rounded-full"
                  style={{ backgroundColor: 'var(--bg-hero)' }}
                  aria-hidden="true"
                />
              )}
              <span className="relative z-10 flex items-center gap-1.5">
                {active && <Check size={14} strokeWidth={2.5} />}
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>

      {/* Filter Chips */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar -mx-5 px-5 py-0.5">
        {[
          { id: 'overdue', label: 'Só atrasadas' },
          { id: 'priority', label: 'Prioritárias' },
          { id: 'all', label: 'Todos' },
          ...state.attributes.map((a) => ({ id: a.id, label: a.name })),
        ].map((chip) => {
          const active = filterMode === chip.id;
          return (
            <button
              key={chip.id}
              type="button"
              onClick={() => setFilterMode(chip.id)}
              className="min-h-[36px] px-3.5 rounded-full text-[12.5px] font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5 border transition-all duration-200 active:scale-95"
              style={{
                backgroundColor: active ? 'var(--bg-hero)' : 'var(--bg-card)',
                borderColor: active ? 'var(--accent)' : 'var(--border-strong)',
                color: active ? 'var(--accent)' : 'var(--text-secondary)',
              }}
            >
              {active && <Check size={13} strokeWidth={2.5} />}
              {chip.label}
            </button>
          );
        })}
      </div>

      {/* Calendar Surface */}
      <section
        aria-label={viewMode === 'month' ? 'Calendário mensal' : 'Faixa semanal'}
        className="rounded-[24px] p-4 border overflow-hidden"
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-subtle)',
          boxShadow: '0 1px 4px rgba(28, 25, 23, 0.03)',
        }}
      >
        <AnimatePresence mode="wait" initial={false}>
        {viewMode === 'month' ? (
          <motion.div
            key={`month-${displayMonth.year}-${displayMonth.month}`}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.34, ease: META_EASE }}
          >
            <div className="flex items-center justify-between mb-3 px-1">
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                aria-label="Mês anterior"
                className="w-9 h-9 rounded-full flex items-center justify-center"
                style={{ color: 'var(--text-secondary)' }}
              >
                <ChevronLeft size={18} />
              </button>
              <span className="text-[15px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                {MONTH_NAMES_PT[displayMonth.month]} {displayMonth.year}
              </span>
              <button
                type="button"
                onClick={() => shiftMonth(1)}
                aria-label="Próximo mês"
                className="w-9 h-9 rounded-full flex items-center justify-center"
                style={{ color: 'var(--text-secondary)' }}
              >
                <ChevronRight size={18} />
              </button>
            </div>

            <div className="grid grid-cols-7 gap-y-1 text-center mb-1.5">
              {WEEKDAY_HEADERS.map((letter, idx) => (
                <span
                  key={idx}
                  className="text-[11px] font-semibold py-1"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {letter}
                </span>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-y-1.5 text-center">
              {monthCells.map((iso, idx) => {
                if (!iso) return <div key={`empty-${idx}`} />;
                const dayNum = Number(iso.slice(8, 10));
                const isSelected = iso === selectedDate;
                const isToday = iso === todayStr;
                const dayMissions = missionsByDate.get(iso) || [];
                const hasOverdue = dayMissions.some((m) => isMissionOverdue(m, todayStr));
                const hasPending = dayMissions.some((m) => !m.completed && !isMissionOverdue(m, todayStr));
                const hasDone = dayMissions.some((m) => m.completed);

                return (
                  <button
                    key={iso}
                    type="button"
                    onClick={() => setSelectedDate(iso)}
                    aria-label={`Selecionar dia ${dayNum} de ${MONTH_NAMES_PT[displayMonth.month]}`}
                    aria-pressed={isSelected}
                    className="flex flex-col items-center justify-center py-1 rounded-xl"
                  >
                    <span
                      className="w-9 h-9 rounded-full flex items-center justify-center text-[13.5px] font-semibold tabular-nums transition-colors"
                      style={{
                        backgroundColor: isSelected
                          ? 'var(--accent)'
                          : isToday
                            ? 'var(--bg-hero)'
                            : 'transparent',
                        color: isSelected
                          ? 'var(--accent-fg)'
                          : isToday
                            ? 'var(--accent)'
                            : 'var(--text-primary)',
                      }}
                    >
                      {dayNum}
                    </span>
                    <span className="h-1.5 flex items-center gap-0.5 mt-0.5" aria-hidden="true">
                      {hasOverdue && (
                        <span
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: 'var(--pastel-rose-fg)' }}
                        />
                      )}
                      {hasPending && (
                        <span
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: 'var(--accent)' }}
                        />
                      )}
                      {!hasOverdue && !hasPending && hasDone && (
                        <span
                          className="w-1.5 h-1.5 rounded-full opacity-55"
                          style={{ backgroundColor: 'var(--accent)' }}
                        />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="week-strip"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.34, ease: META_EASE }}
            className="grid grid-cols-7 gap-1.5"
          >
            {weekDates.map((iso) => {
              const d = parseDateISO(iso);
              const dayShort = DAY_NAMES_SHORT[d.getDay()];
              const dayNum = d.getDate();
              const isSelected = iso === selectedDate;
              const isToday = iso === todayStr;
              const dayMissions = missionsByDate.get(iso) || [];
              const doneCount = dayMissions.filter((m) => m.completed).length;
              const pct = dayMissions.length > 0 ? Math.round((doneCount / dayMissions.length) * 100) : 0;

              return (
                <button
                  key={iso}
                  type="button"
                  onClick={() => setSelectedDate(iso)}
                  aria-pressed={isSelected}
                  className="flex flex-col items-center py-2 px-1 rounded-[16px] transition-colors"
                  style={{
                    backgroundColor: isSelected
                      ? 'var(--accent)'
                      : isToday
                        ? 'var(--bg-hero)'
                        : 'var(--bg-card-soft)',
                    color: isSelected ? 'var(--accent-fg)' : 'var(--text-primary)',
                  }}
                >
                  <span
                    className="text-[11px] font-medium"
                    style={{
                      color: isSelected ? 'var(--accent-fg)' : 'var(--text-secondary)',
                      opacity: isSelected ? 0.85 : 1,
                    }}
                  >
                    {dayShort}
                  </span>
                  <span className="text-[15px] font-bold tabular-nums mt-1">{dayNum}</span>
                  <div
                    className="w-6 h-1 rounded-full overflow-hidden mt-2"
                    style={{
                      backgroundColor: isSelected
                        ? 'rgba(255,255,255,0.28)'
                        : 'var(--border-strong)',
                    }}
                  >
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${dayMissions.length > 0 ? Math.max(25, pct) : 0}%`,
                        backgroundColor: isSelected ? 'var(--accent-fg)' : 'var(--accent)',
                      }}
                    />
                  </div>
                </button>
              );
            })}
          </motion.div>
        )}
        </AnimatePresence>
      </section>

      {/* Selected Day Missions */}
      <section
        key={selectedDate}
        aria-label="Missões do dia selecionado"
        className="space-y-2.5 animate-fade-up"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-[16px] font-semibold" style={{ color: 'var(--text-primary)' }}>
              {formatShortDatePt(selectedDate, todayStr)}
              {freeWindowLabel ? (
                <span
                  className="font-normal text-[13.5px]"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {' '}
                  · {freeWindowLabel}
                </span>
              ) : null}
            </h2>
          </div>

          <button
            type="button"
            onClick={() => onOpenNewMission(selectedDate)}
            className="min-h-[36px] flex items-center gap-1 text-[13px] font-semibold shrink-0"
            style={{ color: 'var(--accent)' }}
          >
            <Plus size={15} strokeWidth={2.2} />
            Adicionar
          </button>
        </div>

        {selectedDayMissions.length === 0 ? (
          <div
            className="rounded-[18px] px-4 py-4 border text-[13.5px] flex items-center justify-between gap-3"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <span>Nada agendado para este dia.</span>
            <button
              type="button"
              onClick={onOpenAIReplan}
              aria-label="Pedir ao Orion para planejar este dia"
              className="min-h-[34px] px-3 rounded-full text-[12px] font-semibold shrink-0 transition-transform active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2"
              style={{
                backgroundColor: 'var(--bg-hero)',
                color: 'var(--accent)',
              }}
            >
              Planejar com Orion
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            {selectedDayMissions.map((mission) => {
              const attr = attrMap.get(mission.attributeId) || state.attributes[0];
              const colorToken = COLOR_STYLES[attr?.color || 'sage'];

              return (
                <div
                  key={mission.id}
                  className="rounded-[18px] p-3.5 border flex items-center gap-3"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-subtle)',
                    opacity: mission.completed ? 0.72 : 1,
                  }}
                >
                  <button
                    type="button"
                    onClick={() => onSelectMission(mission)}
                    className="flex-1 min-w-0 flex items-center gap-3 text-left"
                  >
                    <IconBadge icon={attr?.icon || 'target'} color={attr?.color || 'sage'} size="sm" />
                    <div className="flex-1 min-w-0">
                      <p
                        className={`text-[14px] font-semibold truncate ${mission.completed ? 'line-through' : ''}`}
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {mission.title}
                      </p>
                      <p
                        className="text-[12px] tabular-nums mt-0.5"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {mission.time ? `${mission.time} · ` : ''}
                        {mission.durationMin} min ·{' '}
                        <span style={{ color: colorToken.fg, fontWeight: 600 }}>
                          +{mission.xp} XP
                        </span>
                        {mission.priority ? ' · Prioritária' : ''}
                        {mission.googleEventId ? ' · Google Calendar' : ''}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleMission(mission.id)}
                    aria-label={
                      mission.completed
                        ? `Desmarcar "${mission.title}"`
                        : `Concluir "${mission.title}"`
                    }
                    className="w-10 h-10 rounded-full flex items-center justify-center shrink-0"
                  >
                    <span
                      className="w-8 h-8 rounded-full flex items-center justify-center border"
                      style={{
                        backgroundColor: mission.completed ? 'var(--accent)' : 'var(--bg-card-soft)',
                        borderColor: mission.completed ? 'var(--accent)' : 'var(--border-subtle)',
                        color: mission.completed ? 'var(--accent-fg)' : 'var(--accent)',
                      }}
                    >
                      <Check size={15} strokeWidth={2.4} />
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* External Google Calendar events for the selected day */}
        {selectedDayGoogleEvents.length > 0 && (
          <div className="pt-1 space-y-2">
            <p className="text-[12px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
              Compromissos no Google Calendar
            </p>
            {selectedDayGoogleEvents.map((evt) => (
              <div
                key={evt.id}
                className="rounded-[16px] px-3.5 py-2.5 border flex items-center justify-between gap-2"
                style={{
                  backgroundColor: 'var(--bg-card-soft)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="min-w-0">
                  <p className="text-[13.5px] font-semibold truncate">{evt.summary}</p>
                  <p className="text-[12px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                    {evt.allDay
                      ? 'Dia inteiro'
                      : `${evt.startTime || ''}${evt.endTime ? ` – ${evt.endTime}` : ''}`}
                  </p>
                </div>
                <span
                  className="text-[11px] font-semibold px-2.5 py-1 rounded-full shrink-0"
                  style={{ backgroundColor: 'var(--bg-hero)', color: 'var(--accent)' }}
                >
                  {!evt.calendarPrimary && evt.calendarName ? evt.calendarName : 'Google'}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Overdue Block */}
      {overdueList.length > 0 && (
        <section aria-label="Missões atrasadas" className="space-y-2.5">
          <h3 className="text-[15px] font-semibold" style={{ color: 'var(--text-primary)' }}>
            Atrasadas ({overdueList.length})
          </h3>
          <div className="space-y-2">
            {overdueList.map((mission) => {
              const days = getOverdueDays(mission.date, todayStr);
              return (
                <div
                  key={mission.id}
                  className="rounded-[18px] p-3.5 border flex items-center justify-between gap-3"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => onSelectMission(mission)}
                    className="flex-1 min-w-0 text-left"
                  >
                    <p
                      className="text-[14px] font-semibold truncate"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {mission.title}
                    </p>
                    <p
                      className="text-[12px] mt-0.5 tabular-nums"
                      style={{ color: 'var(--pastel-rose-fg)' }}
                    >
                      {days}d atrasada · {mission.durationMin} min
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => onMoveMissionToDate(mission.id, todayStr)}
                    className="min-h-[38px] px-3 rounded-full text-[12px] font-semibold whitespace-nowrap shrink-0"
                    style={{
                      backgroundColor: 'var(--bg-hero)',
                      color: 'var(--accent)',
                    }}
                  >
                    Mover para hoje
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Prominent AI Replan & Frictionless ICS Export Actions */}
      <div className="space-y-2.5">
        <button
          type="button"
          onClick={onOpenAIReplan}
          className="w-full min-h-[54px] rounded-[20px] px-5 flex items-center justify-center gap-2.5 text-[15px] font-semibold transition-transform active:scale-[0.99]"
          style={{
            backgroundColor: 'var(--bg-hero)',
            color: 'var(--accent)',
          }}
        >
          <Sparkles size={18} strokeWidth={2.1} />
          Replanejar semana com IA
        </button>

        <button
          type="button"
          onClick={() => onExportWeekICS(selectedWeekMissions)}
          className="w-full min-h-[46px] rounded-[18px] px-4 border flex items-center justify-center gap-2 text-[13.5px] font-semibold transition-transform active:scale-[0.99]"
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)',
          }}
        >
          <Download size={16} strokeWidth={2} style={{ color: 'var(--accent)' }} />
          Exportar semana (.ics)
        </button>
      </div>
    </div>
  );
};
