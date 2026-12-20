import React, { useEffect, useRef, useState } from 'react';
import {
  Briefcase,
  CalendarPlus,
  Check,
  Compass,
  Download,
  Loader2,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  AIPlanResponse,
  AppState,
  GoogleCalendarEvent,
  SuggestedMission,
} from '../types/meta';
import { type PlannerMode, requestAIPlan } from '../services/aiService';
import { detectCalendarIntentInPrompt } from '../utils/calendarHelpers';
import { BottomSheetModal } from './MotionPrimitives';

interface AIPlannerModalProps {
  open: boolean;
  initialMode: PlannerMode;
  state: AppState;
  todayStr: string;
  googleConnected: boolean;
  googleEvents: GoogleCalendarEvent[];
  onClose: () => void;
  onApplyMissions: (selected: SuggestedMission[], options?: { syncToGoogleCalendar?: boolean }) => void;
  onExportSuggestedICS: (selected: SuggestedMission[]) => void;
}

const MODE_CARDS: {
  id: PlannerMode;
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
}[] = [
  {
    id: 'goal',
    title: 'Montar semana por objetivo',
    subtitle: 'Quebra uma meta grande em blocos de 15–60 min nas suas janelas livres.',
    icon: Compass,
  },
  {
    id: 'replan',
    title: 'A semana desandou / Ajuste agora',
    subtitle: 'Reorganiza atrasadas sem culpa e cria versão mínima útil se você estiver cansado.',
    icon: RefreshCw,
  },
  {
    id: 'business',
    title: 'Semana Mínima de Negócio',
    subtitle: 'Conversa estilo The Mom Test, 1 entrega real no mundo e revisão dos 2 Baldes.',
    icon: Briefcase,
  },
];

export const AIPlannerModal: React.FC<AIPlannerModalProps> = ({
  open,
  initialMode,
  state,
  todayStr,
  googleConnected,
  googleEvents,
  onClose,
  onApplyMissions,
  onExportSuggestedICS,
}) => {
  const [mode, setMode] = useState<PlannerMode>(initialMode);
  const [objective, setObjective] = useState('');
  const [tiredToday, setTiredToday] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<AIPlanResponse | null>(null);
  const [checkedIndices, setCheckedIndices] = useState<Set<number>>(new Set());
  const [syncToGoogle, setSyncToGoogle] = useState(false);
  const resultsRef = useRef<HTMLDivElement | null>(null);
  const requestIdRef = useRef(0);

  useEffect(() => {
    if (plan) {
      window.setTimeout(() => {
        resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    }
  }, [plan]);

  useEffect(() => {
    requestIdRef.current += 1;
    setLoading(false);
    if (open) {
      setMode(initialMode === 'deviation' ? 'replan' : initialMode);
      setTiredToday(false);
      setError(null);
      setPlan(null);
      setCheckedIndices(new Set());
      setSyncToGoogle(false);
      if (initialMode === 'deviation') {
        setObjective('Ocorreu um desvio hoje — quero manter o foco sem sobrecarregar o restante do dia.');
      } else {
        setObjective('');
      }
    }
  }, [open, initialMode]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'goal' && !objective.trim()) {
      setError('Digite o objetivo principal que você quer encaixar na semana.');
      return;
    }

    const currentRequestId = ++requestIdRef.current;
    setLoading(true);
    setError(null);
    setPlan(null);

    try {
      const result = await requestAIPlan({
        mode: initialMode === 'deviation' && mode === 'replan' ? 'deviation' : mode,
        objective: objective.trim(),
        tiredToday: mode === 'replan' ? tiredToday : false,
        state,
        todayStr,
        calendarEvents: googleEvents,
      });
      if (currentRequestId !== requestIdRef.current) return;
      const safeMissoes = Array.isArray(result?.missoes) ? result.missoes : [];
      if (safeMissoes.length === 0) {
        throw new Error('A IA não retornou missões desta vez. Tente detalhar um pouco mais seu objetivo.');
      }
      const wantsCalendar =
        Boolean(result.adicionarAoCalendario) || detectCalendarIntentInPrompt(objective);
      setPlan({
        resumo: result.resumo || 'Plano sugerido pronto para revisão.',
        missoes: safeMissoes,
        adicionarAoCalendario: wantsCalendar,
        motivoCalendario: result.motivoCalendario,
      });
      setSyncToGoogle(wantsCalendar);
      setCheckedIndices(new Set(safeMissoes.map((_, i) => i)));
    } catch (err) {
      if (currentRequestId !== requestIdRef.current) return;
      setError(
        err instanceof Error
          ? err.message
          : 'Não foi possível conectar com a IA agora. Sua agenda continua intacta.',
      );
    } finally {
      if (currentRequestId === requestIdRef.current) {
        setLoading(false);
      }
    }
  };

  const toggleIndex = (idx: number) => {
    setCheckedIndices((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const handleApply = () => {
    if (!plan) return;
    const chosen = plan.missoes.filter((_, i) => checkedIndices.has(i));
    if (chosen.length === 0) return;
    onApplyMissions(chosen, { syncToGoogleCalendar: syncToGoogle });
    onClose();
  };

  return (
    <BottomSheetModal
      open={open}
      ariaLabel="Planejador IA"
      onBackdropClick={onClose}
      sheetClassName="w-full md:max-w-[430px] max-h-[92dvh] overflow-y-auto rounded-t-[28px] md:rounded-[28px] p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-4"
    >
        <div
          className="w-10 h-1 rounded-full mx-auto mb-1 sm:hidden"
          style={{ backgroundColor: 'var(--border-strong)' }}
          aria-hidden="true"
        />

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className="w-9 h-9 rounded-[12px] flex items-center justify-center"
              style={{ backgroundColor: 'var(--bg-hero)', color: 'var(--accent)' }}
              aria-hidden="true"
            >
              <Sparkles size={18} strokeWidth={2} />
            </span>
            <h2 className="font-serif-editorial text-[22px] font-semibold">Planejador IA</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar Planejador IA"
            className="w-10 h-10 rounded-full flex items-center justify-center"
            style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}
          >
            <X size={18} />
          </button>
        </div>

        {/* 3 Modes */}
        <div className="space-y-2">
          {MODE_CARDS.map((card) => {
            const Icon = card.icon;
            const active = mode === card.id;
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => {
                  setMode(card.id);
                  setError(null);
                  setPlan(null);
                  setCheckedIndices(new Set());
                }}
                className="w-full rounded-[18px] p-3.5 border flex items-start gap-3 text-left transition-colors"
                style={{
                  backgroundColor: active ? 'var(--bg-hero)' : 'var(--bg-card)',
                  borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                }}
              >
                <span
                  className="w-9 h-9 rounded-[12px] flex items-center justify-center shrink-0 mt-0.5"
                  style={{
                    backgroundColor: active ? 'var(--accent)' : 'var(--bg-card-soft)',
                    color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                  }}
                  aria-hidden="true"
                >
                  <Icon size={17} strokeWidth={2} />
                </span>
                <div className="min-w-0">
                  <p className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {card.title}
                  </p>
                  <p className="text-[12px] mt-0.5 leading-snug" style={{ color: 'var(--text-secondary)' }}>
                    {card.subtitle}
                  </p>
                </div>
              </button>
            );
          })}
        </div>

        {/* Form inputs */}
        <form onSubmit={handleGenerate} className="space-y-3">
          <label className="block space-y-1.5">
            <span className="text-[12.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
              {mode === 'goal'
                ? 'Qual é o seu objetivo para a semana?'
                : mode === 'business'
                  ? 'Qual serviço ou produto você está construindo? (opcional)'
                  : 'O que aconteceu no seu dia? (opcional)'}
            </span>
            <textarea
              rows={2}
              value={objective}
              onChange={(e) => {
                setObjective(e.target.value);
                if (error) setError(null);
              }}
              placeholder={
                mode === 'goal'
                  ? 'Ex.: Criar rotina de inglês e treino e adicionar no Google Calendar'
                  : mode === 'business'
                    ? 'Ex.: Consultoria de automação para comércios — agendar na minha agenda'
                    : 'Ex.: Tive imprevisto hoje, reorganizar e vincular no calendário'
              }
              className="w-full rounded-[16px] p-3.5 text-[13.5px] border outline-none resize-none"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
          </label>

          {mode === 'goal' && !objective.trim() && (
            <div className="flex flex-wrap gap-1.5" aria-label="Sugestões rápidas de objetivo">
              {[
                'Criar disciplina nos estudos e treino no Google Calendar',
                'Avançar no meu projeto paralelo',
                'Organizar rotina noturna e colocar na agenda',
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setObjective(preset);
                    if (error) setError(null);
                  }}
                  className="text-[11.5px] font-medium px-3 py-1.5 rounded-full border transition-colors"
                  style={{
                    backgroundColor: 'var(--bg-card-soft)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  {preset}
                </button>
              ))}
            </div>
          )}

          {mode === 'replan' && (
            <button
              type="button"
              onClick={() => setTiredToday((v) => !v)}
              aria-pressed={tiredToday}
              className="w-full min-h-[44px] rounded-[16px] px-3.5 border flex items-center justify-between text-[13px] font-medium"
              style={{
                backgroundColor: tiredToday ? 'var(--pastel-amber-bg)' : 'var(--bg-card)',
                borderColor: tiredToday ? 'var(--pastel-amber-fg)' : 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <span>Estou cansado ou com pouco tempo hoje (versão mínima útil)</span>
              <span
                className="w-5 h-5 rounded-full flex items-center justify-center shrink-0 ml-2"
                style={{
                  backgroundColor: tiredToday ? 'var(--pastel-amber-fg)' : 'var(--bg-card-soft)',
                  color: 'var(--accent-fg)',
                }}
              >
                {tiredToday && <Check size={12} strokeWidth={3} />}
              </span>
            </button>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-[48px] rounded-full text-[14.5px] font-semibold flex items-center justify-center gap-2 transition-opacity disabled:opacity-60"
            style={{
              backgroundColor: 'var(--accent)',
              color: 'var(--accent-fg)',
            }}
          >
            {loading ? (
              <>
                <Loader2 size={17} className="animate-spin" />
                Montando plano inteligente...
              </>
            ) : (
              <>
                <Sparkles size={17} />
                Gerar sugestões com IA
              </>
            )}
          </button>
        </form>

        {/* Friendly error */}
        {error && (
          <div
            role="alert"
            className="rounded-[18px] p-4 text-[13px] leading-relaxed space-y-2.5"
            style={{
              backgroundColor: 'var(--pastel-rose-bg)',
              color: 'var(--pastel-rose-fg)',
            }}
          >
            <p>{error}</p>
            <button
              type="button"
              disabled={loading}
              onClick={(e) => void handleGenerate(e)}
              className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold px-3.5 py-2 rounded-full border disabled:opacity-50"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--pastel-rose-fg)',
                color: 'var(--pastel-rose-fg)',
              }}
            >
              <RefreshCw size={13} />
              Tentar novamente
            </button>
          </div>
        )}

        {/* Review before applying */}
        {plan && (
          <div
            ref={resultsRef}
            className="space-y-3 pt-2 border-t"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div
              className="rounded-[18px] p-3.5 text-[13px] leading-relaxed"
              style={{
                backgroundColor: 'var(--bg-hero)',
                color: 'var(--text-primary)',
              }}
            >
              {plan.resumo}
            </div>

            <div className="space-y-2">
              {plan.missoes.map((item, idx) => {
                const checked = checkedIndices.has(idx);
                return (
                  <button
                    key={`${item.titulo}-${idx}`}
                    type="button"
                    onClick={() => toggleIndex(idx)}
                    aria-pressed={checked}
                    className="w-full rounded-[18px] p-3.5 border flex items-start gap-3 text-left transition-opacity"
                    style={{
                      backgroundColor: 'var(--bg-card)',
                      borderColor: checked ? 'var(--accent)' : 'var(--border-subtle)',
                      opacity: checked ? 1 : 0.55,
                    }}
                  >
                    <span
                      className="w-6 h-6 rounded-full flex items-center justify-center shrink-0 mt-0.5 border"
                      style={{
                        backgroundColor: checked ? 'var(--accent)' : 'transparent',
                        borderColor: checked ? 'var(--accent)' : 'var(--border-strong)',
                        color: 'var(--accent-fg)',
                      }}
                    >
                      {checked && <Check size={13} strokeWidth={3} />}
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="text-[14px] font-semibold leading-snug" style={{ color: 'var(--text-primary)' }}>
                        {item.titulo}
                      </p>
                      <p
                        className="text-[12px] mt-1 tabular-nums"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {item.atributo} · {item.data} às {item.horario} · {item.duracaoMin} min · +
                        {item.xp} XP
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Calendar integration option */}
            <button
              type="button"
              onClick={() => setSyncToGoogle((v) => !v)}
              aria-pressed={syncToGoogle}
              className="w-full min-h-[46px] rounded-[16px] px-3.5 py-2.5 border flex items-center justify-between gap-2 text-left transition-colors"
              style={{
                backgroundColor: syncToGoogle ? 'var(--bg-hero)' : 'var(--bg-card)',
                borderColor: syncToGoogle ? 'var(--accent)' : 'var(--border-subtle)',
              }}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <CalendarPlus
                  size={16}
                  className="shrink-0"
                  style={{ color: syncToGoogle ? 'var(--accent)' : 'var(--text-secondary)' }}
                />
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                    Vincular também ao Google Calendar
                  </p>
                  <p className="text-[11.5px] leading-snug" style={{ color: 'var(--text-secondary)' }}>
                    {plan.adicionarAoCalendario
                      ? 'Detectado no seu pedido · pedirá confirmação antes de enviar'
                      : googleConnected
                        ? 'Envia os itens marcados para sua agenda Google após confirmar'
                        : 'Conecta sua conta Google e confirma antes de adicionar'}
                  </p>
                </div>
              </div>
              <span
                className="w-5 h-5 rounded-full flex items-center justify-center shrink-0 border"
                style={{
                  backgroundColor: syncToGoogle ? 'var(--accent)' : 'transparent',
                  borderColor: syncToGoogle ? 'var(--accent)' : 'var(--border-strong)',
                  color: 'var(--accent-fg)',
                }}
              >
                {syncToGoogle && <Check size={12} strokeWidth={3} />}
              </span>
            </button>

            <button
              type="button"
              onClick={handleApply}
              disabled={checkedIndices.size === 0}
              className="w-full min-h-[48px] rounded-full text-[14.5px] font-semibold disabled:opacity-50"
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-fg)',
              }}
            >
              {syncToGoogle
                ? `Aplicar e enviar ao Google Calendar (${checkedIndices.size})`
                : `Aplicar na semana (${checkedIndices.size} ${checkedIndices.size === 1 ? 'missão' : 'missões'})`}
            </button>

            <button
              type="button"
              disabled={checkedIndices.size === 0}
              onClick={() => {
                const chosen = plan.missoes.filter((_, i) => checkedIndices.has(i));
                if (chosen.length > 0) onExportSuggestedICS(chosen);
              }}
              className="w-full min-h-[42px] rounded-full text-[13px] font-semibold border flex items-center justify-center gap-1.5 disabled:opacity-50"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              <Download size={14} />
              Baixar para calendário do celular (.ics)
            </button>
          </div>
        )}
    </BottomSheetModal>
  );
};
