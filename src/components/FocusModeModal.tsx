import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Pause,
  Play,
  Plus,
  Shield,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { Mission } from '../types/meta';
import { FOCUS_BONUS_REWARD } from '../utils/metaEngine';
import {
  cancelFocusEndNotification,
  scheduleFocusEndNotification,
} from '../services/nativeNotifications';
import { BottomSheetModal } from './MotionPrimitives';

interface FocusModeModalProps {
  open: boolean;
  initialMission?: Mission;
  availableMissions: Mission[];
  blockedDistractions: string[];
  focusEndAlertEnabled?: boolean;
  onUpdateBlockedDistractions: (list: string[]) => void;
  onCompleteSession: (payload: {
    missionId?: string;
    missionTitle: string;
    durationMin: number;
    distractionsBlocked: number;
    markMissionCompleted: boolean;
  }) => void;
  onClose: () => void;
}

const DURATION_PRESETS = [15, 25, 45, 60];

function playSoftChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(528, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(660, ctx.currentTime + 0.35);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.8);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.8);
  } catch {
    // Ignore audio context restrictions
  }
}

export const FocusModeModal: React.FC<FocusModeModalProps> = ({
  open,
  initialMission,
  availableMissions,
  blockedDistractions,
  focusEndAlertEnabled = true,
  onUpdateBlockedDistractions,
  onCompleteSession,
  onClose,
}) => {
  const [phase, setPhase] = useState<'setup' | 'active' | 'done'>('setup');
  const [selectedMissionId, setSelectedMissionId] = useState<string>('');
  const [durationMin, setDurationMin] = useState<number>(25);
  const [secondsLeft, setSecondsLeft] = useState<number>(25 * 60);
  const [endAtMs, setEndAtMs] = useState<number | null>(null);
  const [paused, setPaused] = useState(false);
  const [distractionsBlocked, setDistractionsBlocked] = useState(0);
  const [newDistraction, setNewDistraction] = useState('');
  const [showBlockerSettings, setShowBlockerSettings] = useState(false);
  const [confirmExit, setConfirmExit] = useState(false);
  const [markMissionCompleted, setMarkMissionCompleted] = useState(true);
  const intervalRef = useRef<number | null>(null);
  const endAtMsRef = useRef<number | null>(null);
  const prevOpenRef = useRef(false);

  const selectedMission = availableMissions.find((m) => m.id === selectedMissionId);
  const missionLabel = selectedMission?.title || 'Foco livre';

  useEffect(() => {
    endAtMsRef.current = endAtMs;
  }, [endAtMs]);

  useEffect(() => {
    if (!open) {
      prevOpenRef.current = false;
      if (intervalRef.current) window.clearInterval(intervalRef.current);
      return;
    }
    if (prevOpenRef.current) return;
    prevOpenRef.current = true;

    setPhase('setup');
    setPaused(false);
    setEndAtMs(null);
    endAtMsRef.current = null;
    setConfirmExit(false);
    setShowBlockerSettings(false);
    setDistractionsBlocked(0);
    setMarkMissionCompleted(true);
    if (initialMission) {
      setSelectedMissionId(initialMission.id);
      const initialDur = Math.min(60, Math.max(15, initialMission.durationMin || 25));
      setDurationMin(initialDur);
      setSecondsLeft(initialDur * 60);
    } else if (availableMissions[0]) {
      setSelectedMissionId(availableMissions[0].id);
      setDurationMin(25);
      setSecondsLeft(25 * 60);
    } else {
      setSelectedMissionId('');
      setDurationMin(25);
      setSecondsLeft(25 * 60);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialMission]);

  const syncWallClockRemaining = useCallback(() => {
    const targetEndMs = endAtMsRef.current;
    if (phase !== 'active' || paused || !targetEndMs) return;
    const remainingSec = Math.max(0, Math.ceil((targetEndMs - Date.now()) / 1000));
    if (remainingSec <= 0) {
      if (intervalRef.current) window.clearInterval(intervalRef.current);
      setSecondsLeft(0);
      setEndAtMs(null);
      endAtMsRef.current = null;
      void cancelFocusEndNotification();
      playSoftChime();
      setPhase('done');
      return;
    }
    setSecondsLeft(remainingSec);
  }, [phase, paused]);

  useEffect(() => {
    if (phase !== 'active' || paused || !endAtMs) {
      if (intervalRef.current) window.clearInterval(intervalRef.current);
      return;
    }

    syncWallClockRemaining();
    intervalRef.current = window.setInterval(() => {
      syncWallClockRemaining();
    }, 500);

    const handleVisibilityChange = () => {
      if (!document.hidden) {
        syncWallClockRemaining();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      if (intervalRef.current) window.clearInterval(intervalRef.current);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [phase, paused, endAtMs, syncWallClockRemaining]);

  const startFocus = () => {
    const totalSeconds = durationMin * 60;
    const targetEndAtMs = Date.now() + totalSeconds * 1000;
    setSecondsLeft(totalSeconds);
    setEndAtMs(targetEndAtMs);
    endAtMsRef.current = targetEndAtMs;
    setPaused(false);
    setConfirmExit(false);
    setDistractionsBlocked(0);
    setPhase('active');
    if (focusEndAlertEnabled) {
      void scheduleFocusEndNotification({
        endAtMs: targetEndAtMs,
        missionTitle: missionLabel,
        missionId: selectedMission?.id,
      });
    }
  };

  const togglePause = () => {
    if (phase !== 'active') return;
    if (!paused) {
      const targetEndMs = endAtMsRef.current;
      const remainingSec = targetEndMs
        ? Math.max(1, Math.ceil((targetEndMs - Date.now()) / 1000))
        : Math.max(1, secondsLeft);
      setSecondsLeft(remainingSec);
      setEndAtMs(null);
      endAtMsRef.current = null;
      setPaused(true);
      void cancelFocusEndNotification();
    } else {
      const resumedEndAtMs = Date.now() + Math.max(1, secondsLeft) * 1000;
      setEndAtMs(resumedEndAtMs);
      endAtMsRef.current = resumedEndAtMs;
      setPaused(false);
      if (focusEndAlertEnabled) {
        void scheduleFocusEndNotification({
          endAtMs: resumedEndAtMs,
          missionTitle: missionLabel,
          missionId: selectedMission?.id,
        });
      }
    }
  };

  const handleManualComplete = () => {
    if (intervalRef.current) window.clearInterval(intervalRef.current);
    setEndAtMs(null);
    endAtMsRef.current = null;
    void cancelFocusEndNotification();
    playSoftChime();
    setPhase('done');
  };

  const handleAbortClose = () => {
    if (intervalRef.current) window.clearInterval(intervalRef.current);
    setEndAtMs(null);
    endAtMsRef.current = null;
    void cancelFocusEndNotification();
    onClose();
  };

  const addDistraction = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newDistraction.trim();
    if (!cleaned || blockedDistractions.includes(cleaned)) return;
    onUpdateBlockedDistractions([...blockedDistractions, cleaned]);
    setNewDistraction('');
  };

  const removeDistraction = (name: string) => {
    onUpdateBlockedDistractions(blockedDistractions.filter((d) => d !== name));
  };

  const totalSec = durationMin * 60;
  const elapsedPct = totalSec > 0 ? Math.min(100, ((totalSec - secondsLeft) / totalSec) * 100) : 0;
  const mins = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const secs = String(secondsLeft % 60).padStart(2, '0');
  const ringR = 86;
  const ringC = 2 * Math.PI * ringR;
  const ringOffset = ringC - (elapsedPct / 100) * ringC;

  const finishAndClaim = () => {
    void cancelFocusEndNotification();
    onCompleteSession({
      missionId: selectedMission?.id,
      missionTitle: missionLabel,
      durationMin,
      distractionsBlocked,
      markMissionCompleted: Boolean(selectedMission && markMissionCompleted),
    });
    onClose();
  };

  return (
    <BottomSheetModal
      open={open}
      ariaLabel="Modo Foco e Bloqueador de Distrações"
      backdropClassName="bg-black/55"
      sheetClassName="w-full md:max-w-[430px] max-h-[94dvh] overflow-y-auto rounded-t-[28px] md:rounded-[28px] p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-5"
    >
      <div key={phase} className="space-y-5 animate-fade-up">
        {phase === 'setup' && (
          <>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span
                  className="w-9 h-9 rounded-[12px] flex items-center justify-center"
                  style={{
                    backgroundColor: 'var(--pastel-slate-bg)',
                    color: 'var(--pastel-slate-fg)',
                  }}
                  aria-hidden="true"
                >
                  <Shield size={18} strokeWidth={2} />
                </span>
                <div>
                  <h2 className="font-serif-editorial text-[22px] font-semibold leading-tight">
                    Modo Foco
                  </h2>
                  <p className="text-[12px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                    +{FOCUS_BONUS_REWARD.xp} XP e +{FOCUS_BONUS_REWARD.coins} moedas ao concluir
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleAbortClose}
                aria-label="Fechar Modo Foco"
                className="w-10 h-10 rounded-full flex items-center justify-center"
                style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}
              >
                <X size={18} />
              </button>
            </div>

            {/* Clean centered timer display + 4 quick duration taps */}
            <div
              className="rounded-[24px] p-5 text-center space-y-4 border"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <p className="text-[44px] font-bold leading-none tabular-nums" style={{ color: 'var(--text-primary)' }}>
                {String(durationMin).padStart(2, '0')}:00
              </p>

              <div className="grid grid-cols-4 gap-2">
                {DURATION_PRESETS.map((preset) => {
                  const active = durationMin === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setDurationMin(preset)}
                      className="min-h-[42px] rounded-full text-[13.5px] font-semibold tabular-nums border transition-colors"
                      style={{
                        backgroundColor: active ? 'var(--accent)' : 'var(--bg-card-soft)',
                        borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                        color: active ? 'var(--accent-fg)' : 'var(--text-primary)',
                      }}
                    >
                      {preset}m
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Mission picker (1 clean select) */}
            <label className="block space-y-1.5">
              <span className="text-[12.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                O que vai executar agora?
              </span>
              <select
                value={selectedMissionId}
                onChange={(e) => setSelectedMissionId(e.target.value)}
                className="w-full min-h-[46px] rounded-[16px] px-3.5 text-[14px] border outline-none"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <option
                  value=""
                  style={{
                    backgroundColor: 'var(--claude-popover-bg, var(--bg-card))',
                    color: 'var(--text-primary)',
                  }}
                >
                  Foco livre
                </option>
                {availableMissions.map((m) => (
                  <option
                    key={m.id}
                    value={m.id}
                    style={{
                      backgroundColor: 'var(--claude-popover-bg, var(--bg-card))',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {m.title} ({m.durationMin}m)
                  </option>
                ))}
              </select>
            </label>

            {/* Primary 1-tap start CTA */}
            <button
              type="button"
              onClick={startFocus}
              className="w-full min-h-[52px] rounded-full text-[15px] font-semibold flex items-center justify-center gap-2 transition-transform active:scale-[0.99]"
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-fg)',
              }}
            >
              <ShieldCheck size={19} />
              Iniciar foco agora
            </button>

            {/* Collapsible Distraction Blocker & Custom Duration */}
            <div className="border-t pt-2" style={{ borderColor: 'var(--border-subtle)' }}>
              <button
                type="button"
                onClick={() => setShowBlockerSettings((v) => !v)}
                aria-expanded={showBlockerSettings}
                className="w-full min-h-[38px] flex items-center justify-between text-[13px] font-semibold"
                style={{ color: 'var(--text-secondary)' }}
              >
                <span>
                  Bloqueador de distrações ({blockedDistractions.length}) · tempo exato
                </span>
                {showBlockerSettings ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </button>

              {showBlockerSettings && (
                <div className="space-y-3 pt-3">
                  <div className="space-y-1">
                    <div className="flex justify-between text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                      <span>Ajuste fino</span>
                      <span className="font-semibold tabular-nums">{durationMin} min</span>
                    </div>
                    <input
                      type="range"
                      min={5}
                      max={90}
                      step={5}
                      value={durationMin}
                      onChange={(e) => setDurationMin(Number(e.target.value))}
                      aria-label="Ajustar duração personalizada em minutos"
                      className="w-full accent-[var(--accent)]"
                    />
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {blockedDistractions.map((item) => (
                      <button
                        key={item}
                        type="button"
                        onClick={() => removeDistraction(item)}
                        aria-label={`Remover ${item} da lista de bloqueio`}
                        className="min-h-[34px] px-3 rounded-full text-[12px] font-medium flex items-center gap-1.5 border"
                        style={{
                          backgroundColor: 'var(--bg-card)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <span>{item}</span>
                        <X size={12} style={{ color: 'var(--text-muted)' }} />
                      </button>
                    ))}
                  </div>

                  <form onSubmit={addDistraction} className="flex gap-2">
                    <input
                      type="text"
                      value={newDistraction}
                      onChange={(e) => setNewDistraction(e.target.value)}
                      placeholder="Adicionar app ou site..."
                      className="flex-1 min-h-[40px] rounded-[14px] px-3.5 text-[13px] border outline-none"
                      style={{
                        backgroundColor: 'var(--bg-card)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)',
                      }}
                    />
                    <button
                      type="submit"
                      aria-label="Adicionar distração"
                      className="w-10 h-10 rounded-[14px] flex items-center justify-center shrink-0"
                      style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--accent)' }}
                    >
                      <Plus size={18} />
                    </button>
                  </form>
                </div>
              )}
            </div>
          </>
        )}

        {phase === 'active' && (
          <div className="text-center space-y-5 py-2">
            <div className="flex items-center justify-between">
              <span
                className="text-[12.5px] font-semibold flex items-center gap-1.5"
                style={{ color: 'var(--accent)' }}
              >
                <ShieldCheck size={15} />
                Escudo ativo
              </span>

              <button
                type="button"
                onClick={() => setConfirmExit(true)}
                className="min-h-[36px] px-3 rounded-full text-[12.5px] font-semibold"
                style={{ color: 'var(--text-secondary)' }}
              >
                Encerrar
              </button>
            </div>

            <h3 className="font-serif-editorial text-[21px] font-semibold leading-snug px-2">
              {missionLabel}
            </h3>

            {/* Countdown ring */}
            <div className="relative w-[204px] h-[204px] mx-auto flex items-center justify-center">
              <svg viewBox="0 0 200 200" className="w-full h-full -rotate-90" aria-hidden="true">
                <circle
                  cx="100"
                  cy="100"
                  r={ringR}
                  fill="none"
                  stroke="var(--ring-track)"
                  strokeWidth="12"
                />
                <circle
                  cx="100"
                  cy="100"
                  r={ringR}
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth="12"
                  strokeLinecap="round"
                  strokeDasharray={ringC}
                  strokeDashoffset={ringOffset}
                  className="transition-[stroke-dashoffset] duration-700 ease-linear"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-[42px] font-bold tabular-nums leading-none">
                  {mins}:{secs}
                </span>
                <span className="text-[12px] mt-1.5" style={{ color: 'var(--text-secondary)' }}>
                  {paused ? 'Pausado' : 'Mantenha o foco'}
                </span>
              </div>
            </div>

            {blockedDistractions.length > 0 && (
              <p className="text-[12.5px] px-3" style={{ color: 'var(--text-secondary)' }}>
                Longe de: {blockedDistractions.join(' · ')}
              </p>
            )}

            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={togglePause}
                className="min-h-[48px] px-6 rounded-full text-[14px] font-semibold flex items-center gap-2"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  border: '1px solid var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              >
                {paused ? <Play size={16} /> : <Pause size={16} />}
                {paused ? 'Retomar' : 'Pausar'}
              </button>

              <button
                type="button"
                onClick={handleManualComplete}
                className="min-h-[48px] px-6 rounded-full text-[14px] font-semibold flex items-center gap-2"
                style={{
                  backgroundColor: 'var(--accent)',
                  color: 'var(--accent-fg)',
                }}
              >
                <Check size={16} />
                Concluir
              </button>
            </div>

            <button
              type="button"
              onClick={() => setDistractionsBlocked((c) => c + 1)}
              className="w-full min-h-[40px] rounded-full text-[12.5px] font-medium"
              style={{
                backgroundColor: 'var(--bg-card-soft)',
                color: 'var(--text-secondary)',
              }}
            >
              Resisti a uma distração ({distractionsBlocked})
            </button>

            {confirmExit && (
              <div
                className="rounded-[18px] p-4 border text-left space-y-3"
                style={{
                  backgroundColor: 'var(--pastel-rose-bg)',
                  borderColor: 'var(--pastel-rose-fg)',
                }}
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle
                    size={18}
                    className="shrink-0 mt-0.5"
                    style={{ color: 'var(--pastel-rose-fg)' }}
                  />
                  <p className="text-[13px] font-medium" style={{ color: 'var(--pastel-rose-fg)' }}>
                    Sair agora encerra o bloco sem bônus. Quer interromper?
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmExit(false)}
                    className="flex-1 min-h-[38px] rounded-full text-[12.5px] font-semibold"
                    style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
                  >
                    Continuar
                  </button>
                  <button
                    type="button"
                    onClick={handleAbortClose}
                    className="flex-1 min-h-[38px] rounded-full text-[12.5px] font-semibold"
                    style={{
                      backgroundColor: '#DC2626',
                      color: '#FFFFFF',
                    }}
                  >
                    Sim, sair
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {phase === 'done' && (
          <div className="text-center space-y-5 py-3">
            <div
              className="w-16 h-16 rounded-full mx-auto flex items-center justify-center"
              style={{ backgroundColor: 'var(--bg-hero)', color: 'var(--accent)' }}
            >
              <ShieldCheck size={32} strokeWidth={2} />
            </div>
            <div>
              <h3 className="font-serif-editorial text-[24px] font-semibold">
                Foco concluído.
              </h3>
              <p className="text-[14px] mt-1 tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                {durationMin} min · +{FOCUS_BONUS_REWARD.xp} XP e +{FOCUS_BONUS_REWARD.coins} moedas
              </p>
            </div>

            {selectedMission && !selectedMission.completed && (
              <button
                type="button"
                onClick={() => setMarkMissionCompleted((v) => !v)}
                aria-pressed={markMissionCompleted}
                className="w-full min-h-[46px] rounded-[16px] px-4 border flex items-center justify-between text-[13.5px] font-medium"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: markMissionCompleted ? 'var(--accent)' : 'var(--border-subtle)',
                }}
              >
                <span className="truncate pr-2">
                  Marcar &ldquo;{selectedMission.title}&rdquo; como feita
                </span>
                <span
                  className="w-6 h-6 rounded-full flex items-center justify-center shrink-0"
                  style={{
                    backgroundColor: markMissionCompleted ? 'var(--accent)' : 'var(--bg-card-soft)',
                    color: 'var(--accent-fg)',
                  }}
                >
                  {markMissionCompleted && <Check size={14} strokeWidth={2.5} />}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={finishAndClaim}
              className="w-full min-h-[50px] rounded-full text-[15px] font-semibold"
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-fg)',
              }}
            >
              Resgatar bônus
            </button>
          </div>
        )}
      </div>
    </BottomSheetModal>
  );
};
