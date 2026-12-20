import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Calendar,
  CalendarCheck,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  Shield,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type { Attribute, Difficulty, Mission } from '../types/meta';
import { DIFFICULTY_REWARDS, addDaysISO, formatDateISO, parseDateISO } from '../utils/metaEngine';
import { buildGoogleCalendarTemplateUrl } from '../utils/calendarHelpers';
import { MISSION_NOTIFICATION_SYMBOLS } from '../services/nativeNotifications';
import { BottomSheetModal, SmoothCollapse } from './MotionPrimitives';

interface MissionModalProps {
  open: boolean;
  initialMission: Mission | null;
  defaultDate: string;
  todayStr: string;
  attributes: Attribute[];
  onClose: () => void;
  onSave: (
    mission: Omit<Mission, 'id' | 'completed' | 'completedAt'>,
    existingId?: string,
    options?: { syncToGoogleCalendar?: boolean },
  ) => void;
  onDelete?: (missionId: string) => void;
  onStartFocus?: (mission: Mission) => void;
  onSyncMissionToGoogle?: (mission: Mission) => void;
  onExportMissionICS?: (mission: Mission) => void;
}

export const MissionModal: React.FC<MissionModalProps> = ({
  open,
  initialMission,
  defaultDate,
  todayStr,
  attributes,
  onClose,
  onSave,
  onDelete,
  onStartFocus,
  onSyncMissionToGoogle,
  onExportMissionICS,
}) => {
  const [title, setTitle] = useState('');
  const [attributeId, setAttributeId] = useState(attributes[0]?.id || '');
  const [date, setDate] = useState(defaultDate);
  const [time, setTime] = useState('19:00');
  const [difficulty, setDifficulty] = useState<Difficulty>('M');
  const [durationMin, setDurationMin] = useState(30);
  const [priority, setPriority] = useState(false);
  const [notificationEnabled, setNotificationEnabled] = useState(true);
  const [notificationSymbol, setNotificationSymbol] = useState('');
  const [notificationLeadMinutes, setNotificationLeadMinutes] = useState<
    'default' | 0 | 5 | 10 | 15 | 30
  >('default');
  const [notificationNote, setNotificationNote] = useState('');
  const [notes, setNotes] = useState('');
  const [syncToGoogleOnSave, setSyncToGoogleOnSave] = useState(false);
  const [showMoreOptions, setShowMoreOptions] = useState(false);
  const [showCustomDate, setShowCustomDate] = useState(false);
  const [error, setError] = useState('');

  const tomorrowStr = addDaysISO(todayStr, 1);
  const prevOpenRef = useRef(false);
  const prevMissionIdRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!open) {
      prevOpenRef.current = false;
      prevMissionIdRef.current = undefined;
      return;
    }
    const currentMissionId = initialMission?.id;
    const justOpened = !prevOpenRef.current;
    const missionChanged = prevMissionIdRef.current !== currentMissionId;
    prevOpenRef.current = true;
    prevMissionIdRef.current = currentMissionId;
    if (!justOpened && !missionChanged) return;

    setError('');
    if (initialMission) {
      setTitle(initialMission.title);
      setAttributeId(initialMission.attributeId || attributes[0]?.id || '');
      setDate(initialMission.date);
      setTime(initialMission.time || '');
      setDifficulty(initialMission.difficulty);
      setDurationMin(initialMission.durationMin);
      setPriority(Boolean(initialMission.priority));
      const notifOn =
        initialMission.notificationEnabled !== undefined
          ? initialMission.notificationEnabled
          : initialMission.reminder !== false;
      setNotificationEnabled(notifOn);
      setNotificationSymbol(initialMission.notificationSymbol || '');
      setNotificationLeadMinutes(
        initialMission.notificationLeadMinutes !== undefined
          ? initialMission.notificationLeadMinutes
          : 'default',
      );
      setNotificationNote(initialMission.notificationNote || '');
      setNotes(initialMission.notes || '');
      setSyncToGoogleOnSave(false);
      setShowMoreOptions(Boolean(initialMission.notes || initialMission.priority));
      setShowCustomDate(initialMission.date !== todayStr && initialMission.date !== tomorrowStr);
    } else {
      const targetDate = defaultDate || todayStr;
      setTitle('');
      setAttributeId(attributes[0]?.id || '');
      setDate(targetDate);
      setTime('19:00');
      setDifficulty('M');
      setDurationMin(30);
      setPriority(false);
      setNotificationEnabled(true);
      setNotificationSymbol('');
      setNotificationLeadMinutes('default');
      setNotificationNote('');
      setNotes('');
      setSyncToGoogleOnSave(false);
      setShowMoreOptions(false);
      setShowCustomDate(targetDate !== todayStr && targetDate !== tomorrowStr);
    }
  }, [open, initialMission, defaultDate, todayStr, tomorrowStr, attributes]);

  const rewardSpec = DIFFICULTY_REWARDS[difficulty];
  const matchedAttrName =
    attributes.find((a) => a.id === attributeId)?.name || attributes[0]?.name || 'META';

  const handleDifficultyChange = (nextDiff: Difficulty) => {
    setDifficulty(nextDiff);
    setDurationMin(DIFFICULTY_REWARDS[nextDiff].defaultDuration);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      setError('Escreva o que você vai fazer.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setError('Escolha uma data válida.');
      return;
    }
    const parsedDate = parseDateISO(date);
    if (Number.isNaN(parsedDate.getTime()) || formatDateISO(parsedDate) !== date) {
      setError('Escolha uma data válida.');
      return;
    }
    onSave(
      {
        title: trimmed,
        attributeId: attributeId || attributes[0]?.id || 'attr-negocio',
        date,
        time: time.trim() || undefined,
        durationMin: Math.max(5, Math.min(180, Number(durationMin) || 30)),
        difficulty,
        xp: rewardSpec.xp,
        coins: rewardSpec.coins,
        priority,
        reminder: notificationEnabled,
        notificationEnabled,
        notificationSymbol: notificationSymbol.trim() || undefined,
        notificationLeadMinutes:
          notificationLeadMinutes === 'default' ? undefined : notificationLeadMinutes,
        notificationNote: notificationNote.trim().slice(0, 80) || undefined,
        notes: notes.trim() || undefined,
      },
      initialMission?.id,
      { syncToGoogleCalendar: syncToGoogleOnSave },
    );
    onClose();
  };

  const isTodaySelected = date === todayStr && !showCustomDate;
  const isTomorrowSelected = date === tomorrowStr && !showCustomDate;

  return (
    <BottomSheetModal
      open={open}
      ariaLabel={initialMission ? 'Editar missão' : 'Nova missão'}
      onBackdropClick={onClose}
    >
        <div
          className="w-10 h-1 rounded-full mx-auto mb-1 sm:hidden"
          style={{ backgroundColor: 'var(--border-strong)' }}
          aria-hidden="true"
        />

        <div className="flex items-center justify-between gap-2">
          <h2 className="font-serif-editorial text-[22px] font-semibold">
            {initialMission ? 'Editar missão' : 'Nova missão'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar modal"
            className="w-10 h-10 rounded-full flex items-center justify-center"
            style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Streamlined quick actions for existing mission */}
        {initialMission && (
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
            {onStartFocus && !initialMission.completed && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onStartFocus(initialMission);
                }}
                className="min-h-[38px] px-3.5 rounded-full text-[12.5px] font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                style={{
                  backgroundColor: 'var(--pastel-slate-bg)',
                  color: 'var(--pastel-slate-fg)',
                }}
              >
                <Shield size={14} />
                Foco
              </button>
            )}
            {onSyncMissionToGoogle && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onSyncMissionToGoogle(initialMission);
                }}
                className="min-h-[38px] px-3.5 rounded-full text-[12.5px] font-semibold border flex items-center gap-1.5 whitespace-nowrap shrink-0"
                style={{
                  backgroundColor: 'var(--bg-hero)',
                  borderColor: 'var(--accent)',
                  color: 'var(--accent)',
                }}
              >
                {initialMission.googleEventId ? <CalendarCheck size={14} /> : <CalendarPlus size={14} />}
                {initialMission.googleEventId ? 'Atualizar Google' : 'Google Calendar'}
              </button>
            )}
            <a
              href={buildGoogleCalendarTemplateUrl(initialMission, matchedAttrName)}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[38px] px-3.5 rounded-full text-[12.5px] font-semibold border flex items-center gap-1.5 whitespace-nowrap shrink-0"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <ExternalLink size={13} />
              Abrir no Google Agenda
            </a>
            {onExportMissionICS && (
              <button
                type="button"
                onClick={() => onExportMissionICS(initialMission)}
                className="min-h-[38px] px-3.5 rounded-full text-[12.5px] font-semibold border flex items-center gap-1.5 whitespace-nowrap shrink-0"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                <Download size={13} />
                .ics
              </button>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* 1. Title */}
          <label className="block space-y-1.5">
            <span className="text-[12.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
              O que você vai fazer?
            </span>
            <input
              type="text"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (error) setError('');
              }}
              placeholder="Ex.: 30 min de inglês + 10 frases"
              className="w-full min-h-[48px] rounded-[16px] px-4 text-[15px] border outline-none"
              style={{
                backgroundColor: 'var(--glass-surface, var(--bg-card))',
                borderColor: error ? 'var(--pastel-rose-fg)' : 'var(--glass-rim-side, var(--border-subtle))',
                color: 'var(--text-primary)',
              }}
            />
            {error && (
              <p className="text-[12px]" style={{ color: 'var(--pastel-rose-fg)' }}>
                {error}
              </p>
            )}
          </label>

          {/* 2. Quick Day + Time on compact row */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setDate(todayStr);
                  setShowCustomDate(false);
                }}
                className="min-h-[40px] px-3 rounded-full text-[12.5px] font-semibold border transition-colors"
                style={{
                  backgroundColor: isTodaySelected ? 'var(--bg-hero)' : 'var(--bg-card)',
                  borderColor: isTodaySelected ? 'var(--accent)' : 'var(--border-subtle)',
                  color: isTodaySelected ? 'var(--accent)' : 'var(--text-secondary)',
                }}
              >
                Hoje
              </button>
              <button
                type="button"
                onClick={() => {
                  setDate(tomorrowStr);
                  setShowCustomDate(false);
                }}
                className="min-h-[40px] px-3 rounded-full text-[12.5px] font-semibold border transition-colors"
                style={{
                  backgroundColor: isTomorrowSelected ? 'var(--bg-hero)' : 'var(--bg-card)',
                  borderColor: isTomorrowSelected ? 'var(--accent)' : 'var(--border-subtle)',
                  color: isTomorrowSelected ? 'var(--accent)' : 'var(--text-secondary)',
                }}
              >
                Amanhã
              </button>
              <button
                type="button"
                onClick={() => setShowCustomDate((v) => !v)}
                aria-label="Escolher outra data"
                className="min-h-[40px] px-2.5 rounded-full text-[12.5px] font-semibold border flex items-center gap-1 transition-colors"
                style={{
                  backgroundColor: showCustomDate ? 'var(--bg-hero)' : 'var(--bg-card)',
                  borderColor: showCustomDate ? 'var(--accent)' : 'var(--border-subtle)',
                  color: showCustomDate ? 'var(--accent)' : 'var(--text-secondary)',
                }}
              >
                <Calendar size={13} />
                Data
              </button>

              <input
                type="time"
                aria-label="Horário da missão"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                className="ml-auto min-w-[118px] min-h-[40px] rounded-full px-2.5 text-[12.5px] font-semibold tabular-nums border outline-none text-center"
                style={{
                  backgroundColor: 'var(--glass-surface, var(--bg-card))',
                  borderColor: 'var(--glass-rim-side, var(--border-subtle))',
                  color: 'var(--text-primary)',
                }}
              />
            </div>

            <SmoothCollapse open={showCustomDate}>
              <input
                type="date"
                aria-label="Data personalizada"
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  if (error) setError('');
                }}
                className="w-full min-h-[42px] rounded-[14px] px-3.5 text-[13.5px] tabular-nums border outline-none"
                style={{
                  backgroundColor: 'var(--glass-surface, var(--bg-card))',
                  borderColor: 'var(--glass-rim-side, var(--border-subtle))',
                  color: 'var(--text-primary)',
                }}
              />
            </SmoothCollapse>
          </div>

          {/* 3. Compact Size & XP selector */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[12.5px]">
              <span className="font-semibold" style={{ color: 'var(--text-secondary)' }}>
                Tamanho
              </span>
              <span className="font-semibold tabular-nums" style={{ color: 'var(--accent)' }}>
                +{rewardSpec.xp} XP · +{rewardSpec.coins} moedas
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(['P', 'M', 'G'] as Difficulty[]).map((d) => {
                const spec = DIFFICULTY_REWARDS[d];
                const active = difficulty === d;
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => handleDifficultyChange(d)}
                    className="min-h-[44px] rounded-[14px] px-2 border flex items-center justify-center gap-1.5 text-[13.5px] font-semibold tabular-nums transition-colors"
                    style={{
                      backgroundColor: active ? 'var(--bg-hero)' : 'var(--bg-card)',
                      borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                      color: active ? 'var(--accent)' : 'var(--text-primary)',
                    }}
                  >
                    <span>{d}</span>
                    <span className="text-[12px] font-normal opacity-80">· {spec.defaultDuration}m</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 4. Attribute selector */}
          <div className="flex flex-wrap gap-1.5" aria-label="Atributo da missão">
            {attributes.map((attr) => {
              const selected = attr.id === attributeId;
              return (
                <button
                  key={attr.id}
                  type="button"
                  onClick={() => setAttributeId(attr.id)}
                  className="min-h-[36px] px-3.5 rounded-full text-[12.5px] font-semibold border transition-colors"
                  style={{
                    backgroundColor: selected ? 'var(--bg-hero)' : 'var(--bg-card)',
                    borderColor: selected ? 'var(--accent)' : 'var(--border-subtle)',
                    color: selected ? 'var(--accent)' : 'var(--text-secondary)',
                  }}
                >
                  {attr.name}
                </button>
              );
            })}
          </div>

          {/* 5. Per-mission Notification (Clean Toggle + Progressive Expansion) */}
          <div
            className="rounded-[16px] p-3.5 border space-y-2.5"
            style={{
              backgroundColor: 'var(--glass-surface, var(--bg-card))',
              borderColor: 'var(--glass-rim-side, var(--border-subtle))',
            }}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Bell size={15} style={{ color: notificationEnabled ? 'var(--accent)' : 'var(--text-secondary)' }} />
                <span className="text-[13px] font-semibold">
                  Receber notificação desta missão
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Receber notificação desta missão"
                aria-checked={notificationEnabled}
                onClick={() => setNotificationEnabled((v) => !v)}
                className="w-11 h-6 rounded-full p-0.5 transition-colors flex items-center shrink-0"
                style={{
                  backgroundColor: notificationEnabled ? 'var(--accent)' : 'var(--border-strong)',
                  justifyContent: notificationEnabled ? 'flex-end' : 'flex-start',
                }}
              >
                <span className="w-5 h-5 rounded-full bg-white shadow-sm block" />
              </button>
            </div>

            <SmoothCollapse open={notificationEnabled}>
              <div
                className="pt-2.5 border-t space-y-3"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                      Símbolo na notificação
                    </span>
                    {notificationSymbol && (
                      <button
                        type="button"
                        onClick={() => setNotificationSymbol('')}
                        className="text-[11px] font-semibold"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        Limpar ({notificationSymbol})
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-6 gap-1.5">
                    {MISSION_NOTIFICATION_SYMBOLS.map((item) => {
                      const active = notificationSymbol === item.symbol;
                      return (
                        <button
                          key={item.symbol}
                          type="button"
                          title={item.label}
                          aria-label={`${item.label} (${item.symbol})`}
                          aria-pressed={active}
                          onClick={() =>
                            setNotificationSymbol((prev) => (prev === item.symbol ? '' : item.symbol))
                          }
                          className="min-h-[36px] rounded-[11px] border text-[14px] font-semibold flex items-center justify-center transition-colors"
                          style={{
                            backgroundColor: active ? 'var(--bg-hero)' : 'var(--bg-card-soft)',
                            borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                            color: active ? 'var(--accent)' : 'var(--text-primary)',
                          }}
                        >
                          {item.symbol}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="text-[11.5px] font-semibold block" style={{ color: 'var(--text-secondary)' }}>
                    Antecedência individual
                  </span>
                  <div className="grid grid-cols-6 gap-1">
                    {(['default', 0, 5, 10, 15, 30] as const).map((opt) => {
                      const active = notificationLeadMinutes === opt;
                      const label = opt === 'default' ? 'Padrão' : opt === 0 ? 'Hora' : `${opt}m`;
                      return (
                        <button
                          key={String(opt)}
                          type="button"
                          onClick={() => setNotificationLeadMinutes(opt)}
                          className="min-h-[32px] rounded-[10px] border text-[11px] font-semibold transition-colors"
                          style={{
                            backgroundColor: active ? 'var(--bg-hero)' : 'var(--bg-card-soft)',
                            borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                            color: active ? 'var(--accent)' : 'var(--text-secondary)',
                          }}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <input
                  type="text"
                  maxLength={80}
                  value={notificationNote}
                  onChange={(e) => setNotificationNote(e.target.value)}
                  placeholder="Texto curto na notificação (opcional)"
                  className="w-full min-h-[36px] rounded-[11px] px-3 text-[12px] border outline-none"
                  style={{
                    backgroundColor: 'var(--bg-card-soft)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
              </div>
            </SmoothCollapse>
          </div>

          {/* Collapsible Advanced Options */}
          <div className="border-t pt-2" style={{ borderColor: 'var(--border-subtle)' }}>
            <button
              type="button"
              onClick={() => setShowMoreOptions((v) => !v)}
              aria-expanded={showMoreOptions}
              className="w-full min-h-[38px] flex items-center justify-between text-[13px] font-semibold"
              style={{ color: 'var(--text-secondary)' }}
            >
              <span>Mais opções (prioridade, notas, calendário)</span>
              {showMoreOptions ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>

            <SmoothCollapse open={showMoreOptions}>
              <div className="space-y-3 pt-2.5">
                <div className="grid grid-cols-2 gap-2 items-end">
                  <label className="block space-y-1">
                    <span className="text-[11.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                      Minutos
                    </span>
                    <input
                      type="number"
                      min={5}
                      max={180}
                      step={5}
                      value={durationMin}
                      onChange={(e) => setDurationMin(Number(e.target.value))}
                      className="w-full min-h-[40px] rounded-[12px] px-3 text-[13px] tabular-nums border outline-none"
                      style={{
                        backgroundColor: 'var(--glass-surface, var(--bg-card))',
                        borderColor: 'var(--glass-rim-side, var(--border-subtle))',
                        color: 'var(--text-primary)',
                      }}
                    />
                  </label>

                  <button
                    type="button"
                    onClick={() => setPriority((v) => !v)}
                    aria-pressed={priority}
                    className="min-h-[40px] rounded-[12px] px-2 border text-[12px] font-semibold flex items-center justify-center gap-1 transition-colors"
                    style={{
                      backgroundColor: priority ? 'var(--bg-hero)' : 'var(--glass-surface, var(--bg-card))',
                      borderColor: priority ? 'var(--accent)' : 'var(--glass-rim-side, var(--border-subtle))',
                      color: priority ? 'var(--accent)' : 'var(--text-secondary)',
                    }}
                  >
                    <Star size={13} />
                    Prioridade
                  </button>
                </div>

                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Notas opcionais..."
                  aria-label="Notas da missão"
                  className="w-full rounded-[14px] p-3 text-[13px] border outline-none resize-none"
                  style={{
                    backgroundColor: 'var(--glass-surface, var(--bg-card))',
                    borderColor: 'var(--glass-rim-side, var(--border-subtle))',
                    color: 'var(--text-primary)',
                  }}
                />

                {!initialMission && (
                  <button
                    type="button"
                    onClick={() => setSyncToGoogleOnSave((v) => !v)}
                    aria-pressed={syncToGoogleOnSave}
                    className="w-full min-h-[42px] rounded-[14px] px-3.5 border flex items-center justify-between gap-2 text-left text-[12.5px] font-semibold transition-colors"
                    style={{
                      backgroundColor: syncToGoogleOnSave ? 'var(--bg-hero)' : 'var(--bg-card)',
                      borderColor: syncToGoogleOnSave ? 'var(--accent)' : 'var(--border-subtle)',
                      color: syncToGoogleOnSave ? 'var(--accent)' : 'var(--text-secondary)',
                    }}
                  >
                    <span className="flex items-center gap-2">
                      <CalendarPlus size={15} />
                      Enviar também ao Google Calendar
                    </span>
                    <span
                      className="w-5 h-5 rounded-full flex items-center justify-center border shrink-0 transition-colors"
                      style={{
                        backgroundColor: syncToGoogleOnSave ? 'var(--accent)' : 'transparent',
                        borderColor: syncToGoogleOnSave ? 'var(--accent)' : 'var(--border-strong)',
                        color: 'var(--accent-fg)',
                      }}
                    >
                      {syncToGoogleOnSave && <Check size={12} strokeWidth={3} />}
                    </span>
                  </button>
                )}
              </div>
            </SmoothCollapse>
          </div>

          {/* Primary Submit + Delete */}
          <div className="flex items-center gap-2.5 pt-1">
            {initialMission && onDelete && (
              <button
                type="button"
                onClick={() => {
                  onDelete(initialMission.id);
                  onClose();
                }}
                aria-label="Excluir missão"
                className="min-h-[48px] px-4 rounded-full flex items-center justify-center gap-1.5 text-[13.5px] font-semibold"
                style={{
                  backgroundColor: 'var(--pastel-rose-bg)',
                  color: 'var(--pastel-rose-fg)',
                }}
              >
                <Trash2 size={16} />
                Excluir
              </button>
            )}

            <button
              type="submit"
              className="flex-1 min-h-[48px] rounded-full text-[15px] font-semibold transition-transform active:scale-[0.99]"
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-fg)',
              }}
            >
              {initialMission ? 'Salvar' : 'Criar missão'}
            </button>
          </div>
        </form>
    </BottomSheetModal>
  );
};
