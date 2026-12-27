import React, { useEffect, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  Briefcase,
  ChevronRight,
  Code2,
  GraduationCap,
  HeartPulse,
  ListChecks,
  Search,
  Sparkles,
  Target,
  Wallet,
  X,
} from 'lucide-react';
import { META_EASE, SPRING_SNAPPY } from './MotionPrimitives';

interface CommandCenterViewProps {
  open: boolean;
  userName?: string;
  onClose: () => void;
  onOpenPalette: () => void;
  onNavigateHash: (hash: string) => void;
  onAskOrion: (prompt?: string) => void;
}

function getGreeting(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Bom dia';
  if (h < 18) return 'Boa tarde';
  return 'Boa noite';
}

interface RealCounts {
  priorities: number;
  objectives: number;
  projects: number;
  reviews: number;
  nextActions: Array<{ id: string; title: string; subtitle: string; hash: string; icon: React.ReactNode }>;
}

function readRealLocalCounts(): RealCounts {
  let objectives = 0;
  let projects = 0;
  let reviews = 0;
  let priorities = 0;
  let txCount = 0;

  try {
    const hubRaw = window.localStorage.getItem('meta_v3_hub_local_v2');
    if (hubRaw) {
      const h = JSON.parse(hubRaw);
      if (Array.isArray(h.objectives)) {
        objectives = h.objectives.length;
        priorities += h.objectives.filter((o: { currentValue?: number; targetValue?: number }) => (o.currentValue ?? 0) < (o.targetValue ?? 100)).length;
      }
      if (Array.isArray(h.projects)) projects = h.projects.length;
      if (Array.isArray(h.cards)) reviews = h.cards.length;
      if (Array.isArray(h.txs)) txCount = h.txs.length;
    }
  } catch {
    // ignore corrupt cache
  }

  return {
    priorities,
    objectives,
    projects,
    reviews,
    nextActions: [
      {
        id: 'na_dev',
        title: projects > 0 ? 'Continuar projetos ativos' : 'Criar primeiro projeto',
        subtitle: 'Dev · Espaço técnico',
        hash: '#v3-dev',
        icon: <Code2 size={15} />,
      },
      {
        id: 'na_fin',
        title: txCount > 0 ? 'Revisar planejamento mensal' : 'Registrar primeiro lançamento',
        subtitle: 'Finanças · Planejamento',
        hash: '#v3-finance',
        icon: <Wallet size={15} />,
      },
      {
        id: 'na_obj',
        title: 'Preparar rotina e metas',
        subtitle: 'Objetivos · Organização',
        hash: '#v3-objectives',
        icon: <Target size={15} />,
      },
    ],
  };
}

function pluralize(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export const CommandCenterView: React.FC<CommandCenterViewProps> = ({
  open,
  userName = 'Você',
  onClose,
  onOpenPalette,
  onNavigateHash,
  onAskOrion,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [orionInput, setOrionInput] = useState('');
  const [counts, setCounts] = useState<RealCounts>(() => ({
    priorities: 0,
    objectives: 0,
    projects: 0,
    reviews: 0,
    nextActions: [],
  }));

  useEffect(() => {
    if (open) setCounts(readRealLocalCounts());
  }, [open]);

  const briefingText = useMemo(() => {
    if (counts.projects === 0 && counts.objectives === 0) {
      return 'Seu Command Center está pronto. Cadastre seus primeiros objetivos ou projetos para acompanhar seu briefing em tempo real.';
    }
    const projText = pluralize(counts.projects, 'projeto cadastrado', 'projetos cadastrados');
    const objText = pluralize(counts.objectives, 'objetivo ativo', 'objetivos ativos');
    const revText = pluralize(counts.reviews, 'revisão disponível', 'revisões disponíveis');
    return `Você possui ${projText}, ${objText} e ${revText} nos seus espaços.`;
  }, [counts]);

  if (!open) return null;

  const surface: React.CSSProperties = {
    backgroundColor: 'var(--bg-card)',
    border: '1px solid var(--border-subtle)',
    borderRadius: '20px',
  };

  const kpis = [
    { id: 'kpi_prio', label: 'Prioridades', value: counts.priorities, icon: <ListChecks size={15} />, hash: '#v3-objectives', tint: 'var(--pastel-lavender-fg)' },
    { id: 'kpi_obj', label: 'Objetivos ativos', value: counts.objectives, icon: <Target size={15} />, hash: '#v3-objectives', tint: 'var(--accent)' },
    { id: 'kpi_proj', label: 'Projetos', value: counts.projects, icon: <Code2 size={15} />, hash: '#v3-dev', tint: 'var(--pastel-slate-fg)' },
    { id: 'kpi_rev', label: 'Revisões', value: counts.reviews, icon: <GraduationCap size={15} />, hash: '#v3-study', tint: 'var(--pastel-amber-fg)' },
  ];

  const quickSpaces = [
    { id: 'qs_fin', label: 'Finanças', hash: '#v3-finance', icon: <Wallet size={13} /> },
    { id: 'qs_stu', label: 'Estudos', hash: '#v3-study', icon: <GraduationCap size={13} /> },
    { id: 'qs_dev', label: 'Dev', hash: '#v3-dev', icon: <Code2 size={13} /> },
    { id: 'qs_biz', label: 'Negócios', hash: '#v3-business', icon: <Briefcase size={13} /> },
    { id: 'qs_hea', label: 'Saúde', hash: '#v3-health', icon: <HeartPulse size={13} /> },
    { id: 'qs_obj', label: 'Objetivos', hash: '#v3-objectives', icon: <Target size={13} /> },
  ];

  const handleAskSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = orionInput.trim();
    setOrionInput('');
    onAskOrion(prompt || undefined);
  };

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label="Command Center"
      data-testid="command-center-view"
      initial={prefersReducedMotion ? undefined : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: prefersReducedMotion ? 0.08 : 0.2, ease: META_EASE }}
      className="fixed inset-0 z-[80] overflow-y-auto"
      style={{
        backgroundColor: 'var(--bg-outer)',
        backgroundImage: 'radial-gradient(ellipse 80% 45% at 50% -10%, var(--accent-soft), transparent 70%)',
        color: 'var(--text-primary)',
        fontFamily: 'var(--font-interface)',
      }}
    >
      <div className="mx-auto max-w-4xl px-4 py-6 sm:px-8 sm:py-10 space-y-6">
        {/* Header */}
        <header className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-[0.14em]" style={{ color: 'var(--text-muted)' }}>
              Command Center
            </p>
            <h1
              className="text-3xl sm:text-4xl font-normal tracking-tight mt-1"
              style={{ fontFamily: 'var(--font-editorial)' }}
            >
              {getGreeting()}, {userName}.
            </h1>
            <p className="text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
              Seu universo, em uma única visão.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0 pt-1">
            <button
              type="button"
              data-testid="open-command-palette-btn"
              onClick={onOpenPalette}
              aria-label="Abrir Command Palette (Ctrl+K)"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full text-xs font-medium"
              style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)', border: '1px solid var(--border-subtle)' }}
            >
              <Search size={14} />
              <span className="hidden sm:inline">Ctrl+K</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar Command Center"
              className="p-2 rounded-full"
              style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-primary)' }}
            >
              <X size={16} />
            </button>
          </div>
        </header>

        {/* Briefing Orion Card */}
        <motion.section
          aria-label="Briefing Orion"
          initial={prefersReducedMotion ? undefined : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={prefersReducedMotion ? { duration: 0.08 } : SPRING_SNAPPY}
          className="p-5 space-y-2"
          style={{
            ...surface,
            backgroundColor: 'var(--bg-hero)',
            borderColor: 'var(--border-strong)',
          }}
        >
          <div className="flex items-center gap-2 text-xs font-semibold" style={{ color: 'var(--accent)' }}>
            <Sparkles size={14} />
            <span>Briefing Orion</span>
          </div>
          <p className="text-sm leading-relaxed" style={{ color: 'var(--text-primary)' }}>
            {briefingText}
          </p>
          <button
            type="button"
            onClick={() => onNavigateHash('#v3-discovery')}
            className="text-xs font-medium pt-1 underline-offset-2 hover:underline"
            style={{ color: 'var(--accent)' }}
          >
            Gerenciar Meu Universo
          </button>
        </motion.section>

        {/* Responsive KPI Grid (2x2 mobile, 4 columns desktop) */}
        <section aria-label="Resumo dos espaços" className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          {kpis.map((k) => (
            <button
              key={k.id}
              type="button"
              onClick={() => onNavigateHash(k.hash)}
              className="p-5 text-left transition-transform active:scale-[0.98]"
              style={surface}
            >
              <span className="inline-flex" style={{ color: k.tint }}>{k.icon}</span>
              <p
                className="text-3xl sm:text-4xl font-normal mt-2 tracking-tight"
                style={{ fontFamily: 'var(--font-editorial)' }}
              >
                {k.value}
              </p>
              <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
                {k.label}
              </p>
            </button>
          ))}
        </section>

        {/* Workspace Quick Pills */}
        <nav aria-label="Espaços" className="flex flex-wrap gap-2">
          {quickSpaces.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => onNavigateHash(s.hash)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-opacity hover:opacity-85"
              style={{
                backgroundColor: 'var(--bg-card)',
                color: 'var(--text-secondary)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              {s.icon}
              <span>{s.label}</span>
            </button>
          ))}
        </nav>

        {/* Próximas ações */}
        <section aria-label="Próximas ações" className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-sm font-semibold">Próximas ações</h2>
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>Hoje</span>
          </div>
          <div className="space-y-2">
            {counts.nextActions.map((act) => (
              <button
                key={act.id}
                type="button"
                onClick={() => onNavigateHash(act.hash)}
                className="w-full p-4 flex items-center justify-between gap-3 text-left transition-transform active:scale-[0.99]"
                style={surface}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className="p-2 rounded-xl shrink-0"
                    style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--accent)' }}
                  >
                    {act.icon}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">{act.title}</p>
                    <p className="text-xs mt-0.5 truncate" style={{ color: 'var(--text-muted)' }}>
                      {act.subtitle}
                    </p>
                  </div>
                </div>
                <ChevronRight size={16} style={{ color: 'var(--text-muted)' }} className="shrink-0" />
              </button>
            ))}
          </div>
        </section>

        {/* Pergunte ao Orion composer */}
        <form onSubmit={handleAskSubmit} className="pt-1">
          <div
            className="flex items-center gap-2.5 px-4 py-3 rounded-2xl"
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-strong)',
            }}
          >
            <Sparkles size={15} style={{ color: 'var(--accent)' }} className="shrink-0" />
            <input
              aria-label="Pergunte qualquer coisa ao Orion"
              placeholder="Pergunte qualquer coisa ao Orion..."
              value={orionInput}
              onChange={(e) => setOrionInput(e.target.value)}
              className="flex-1 bg-transparent outline-none text-sm"
              style={{ color: 'var(--text-primary)' }}
            />
          </div>
        </form>
      </div>
    </motion.div>
  );
};
