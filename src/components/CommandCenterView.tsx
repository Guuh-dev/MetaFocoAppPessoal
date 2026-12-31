import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  BookOpen,
  Briefcase,
  CalendarDays,
  ChevronRight,
  Code2,
  Compass,
  Github,
  GraduationCap,
  HeartPulse,
  LayoutGrid,
  ListChecks,
  Loader2,
  Mail,
  Plug,
  RefreshCw,
  Search,
  Sparkles,
  Target,
  Wallet,
  X,
} from 'lucide-react';
import { META_EASE, SPRING_SNAPPY } from './MotionPrimitives';
import {
  formatApiError,
  getCommandCenterBriefing,
  pluralizePt,
  type CommandCenterBriefing,
} from '../services/v3ApiClient';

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

function resolveDisplayName(raw?: string): string {
  const cleaned = (raw ?? '').trim();
  if (!cleaned) return '';
  if (cleaned.toLowerCase() === 'você' || cleaned.toLowerCase() === 'voce') return '';
  return cleaned;
}

function getActionIcon(hashTarget: string): React.ReactNode {
  switch (hashTarget) {
    case '#v3-dev':
      return <Code2 size={15} />;
    case '#v3-finance':
      return <Wallet size={15} />;
    case '#v3-study':
      return <GraduationCap size={15} />;
    case '#v3-business':
      return <Briefcase size={15} />;
    case '#v3-health':
      return <HeartPulse size={15} />;
    case '#v3-discovery':
      return <Compass size={15} />;
    case '#v3-library':
      return <BookOpen size={15} />;
    case '#v3-integrations':
      return <Plug size={15} />;
    case '#v3-objectives':
    default:
      return <Target size={15} />;
  }
}

export const CommandCenterView: React.FC<CommandCenterViewProps> = ({
  open,
  userName = '',
  onClose,
  onOpenPalette,
  onNavigateHash,
  onAskOrion,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [orionInput, setOrionInput] = useState('');
  const [briefing, setBriefing] = useState<CommandCenterBriefing | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadBriefing = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const data = await getCommandCenterBriefing();
      setBriefing(data);
    } catch (err) {
      setErrorMessage(formatApiError(err, 'Não foi possível carregar o Command Center agora.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadBriefing();
    }
  }, [open, loadBriefing]);

  const displayName = resolveDisplayName(userName);
  const greetingLine = displayName ? `${getGreeting()}, ${displayName}.` : `${getGreeting()}.`;

  const counts = useMemo(() => {
    const facts = briefing?.recordedFacts;
    return {
      priorities: facts?.prioritiesCount ?? 0,
      objectives: facts?.activeObjectivesCount ?? 0,
      projects: facts?.activeProjectsCount ?? 0,
      reviews: facts?.pendingReviewsCount ?? 0,
    };
  }, [briefing]);

  const briefingText = useMemo(() => {
    if (loading && !briefing) {
      return 'Sincronizando seus espaços com o banco de dados...';
    }
    if (errorMessage && !briefing) {
      return 'Conecte sua sessão autenticada para consultar seus espaços e prioridades em tempo real.';
    }
    if (
      counts.projects === 0 &&
      counts.objectives === 0 &&
      counts.reviews === 0 &&
      counts.priorities === 0
    ) {
      return 'Seu Command Center está conectado. Cadastre seus primeiros objetivos, lançamentos ou projetos nos espaços para acompanhar seu briefing em tempo real.';
    }
    const projText = pluralizePt(counts.projects, 'projeto ativo', 'projetos ativos');
    const objText = pluralizePt(counts.objectives, 'objetivo ativo', 'objetivos ativos');
    const revText = pluralizePt(counts.reviews, 'revisão pendente', 'revisões pendentes');
    return `Você possui ${projText}, ${objText} e ${revText} registrados nos seus espaços.`;
  }, [loading, briefing, errorMessage, counts]);

  const nextActions = useMemo(() => {
    if (briefing?.nextActions && briefing.nextActions.length > 0) {
      return briefing.nextActions.map((act) => ({
        id: act.id,
        title: act.title,
        subtitle: act.subtitle,
        hash: act.hashTarget,
        icon: getActionIcon(act.hashTarget),
      }));
    }
    return [
      {
        id: 'na_spaces',
        title: 'Explorar seus espaços',
        subtitle: 'Finanças, Estudos, Dev, Negócios, Saúde e Objetivos',
        hash: '#v3-spaces',
        icon: <LayoutGrid size={15} />,
      },
      {
        id: 'na_fin',
        title: 'Revisar planejamento mensal',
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
    ];
  }, [briefing]);

  if (!open) return null;

  const kpis = [
    { id: 'kpi_prio', label: 'Prioridades', value: counts.priorities, icon: <ListChecks size={15} />, hash: '#v3-objectives', tint: 'var(--pastel-lavender-fg)' },
    { id: 'kpi_obj', label: 'Objetivos ativos', value: counts.objectives, icon: <Target size={15} />, hash: '#v3-objectives', tint: 'var(--accent)' },
    { id: 'kpi_proj', label: 'Projetos', value: counts.projects, icon: <Code2 size={15} />, hash: '#v3-dev', tint: 'var(--pastel-slate-fg)' },
    { id: 'kpi_rev', label: 'Revisões', value: counts.reviews, icon: <GraduationCap size={15} />, hash: '#v3-study', tint: 'var(--pastel-amber-fg)' },
  ];

  const quickSpaces = [
    { id: 'qs_all', label: 'Todos os espaços', hash: '#v3-spaces', icon: <LayoutGrid size={13} /> },
    { id: 'qs_fin', label: 'Finanças', hash: '#v3-finance', icon: <Wallet size={13} /> },
    { id: 'qs_stu', label: 'Estudos', hash: '#v3-study', icon: <GraduationCap size={13} /> },
    { id: 'qs_dev', label: 'Dev', hash: '#v3-dev', icon: <Code2 size={13} /> },
    { id: 'qs_biz', label: 'Negócios', hash: '#v3-business', icon: <Briefcase size={13} /> },
    { id: 'qs_hea', label: 'Saúde', hash: '#v3-health', icon: <HeartPulse size={13} /> },
    { id: 'qs_obj', label: 'Objetivos', hash: '#v3-objectives', icon: <Target size={13} /> },
    { id: 'qs_disc', label: 'Orion Discovery', hash: '#v3-discovery', icon: <Compass size={13} /> },
    { id: 'qs_lib', label: 'Biblioteca', hash: '#v3-library', icon: <BookOpen size={13} /> },
    { id: 'qs_int', label: 'Integrações', hash: '#v3-integrations', icon: <Plug size={13} /> },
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
      className="meta-space-canvas fixed inset-0 z-[80] overflow-y-auto"
      style={{
        color: 'var(--text-primary)',
        fontFamily: 'var(--font-interface)',
        paddingTop: 'var(--sat)',
        paddingLeft: 'var(--sal)',
        paddingRight: 'var(--sar)',
      }}
    >
      <div className="mx-auto max-w-5xl px-4 pt-4 pb-[calc(var(--sab)+7rem)] sm:px-8 sm:pt-6 space-y-6">
        {/* Header */}
        <header className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em]" style={{ color: 'var(--text-muted)' }}>
              Command Center
            </p>
            <h1
              className="text-2xl sm:text-4xl font-normal tracking-tight mt-1 leading-tight"
              style={{ fontFamily: 'var(--font-editorial)' }}
            >
              {greetingLine}
            </h1>
            <p className="text-xs sm:text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
              Seu universo, em uma única visão.
            </p>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 pt-1">
            <button
              type="button"
              onClick={() => void loadBriefing()}
              disabled={loading}
              aria-label="Atualizar briefing"
              className="meta-glass-pill w-11 h-11 inline-flex items-center justify-center transition-opacity hover:opacity-85 disabled:opacity-50"
              style={{ color: 'var(--text-secondary)' }}
            >
              {loading ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
            </button>
            <button
              type="button"
              data-testid="open-command-palette-btn"
              onClick={onOpenPalette}
              title="Abrir Command Palette (Ctrl+K)"
              className="meta-glass-pill inline-flex items-center justify-center gap-1.5 h-11 px-3 sm:px-3.5 text-xs font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              <Search size={14} aria-hidden="true" />
              <span className="hidden sm:inline tabular-nums">Ctrl+K</span>
              <span className="sr-only">Abrir Command Palette</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar Command Center"
              className="meta-glass-pill w-11 h-11 inline-flex items-center justify-center"
              style={{ color: 'var(--text-primary)' }}
            >
              <X size={16} />
            </button>
          </div>
        </header>

        {errorMessage && (
          <div
            role="alert"
            className="flex items-start gap-2.5 px-4 py-3 rounded-2xl text-xs"
            style={{
              backgroundColor: 'var(--pastel-rose-bg)',
              color: 'var(--pastel-rose-fg)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <AlertCircle size={15} className="shrink-0 mt-0.5" />
            <span className="flex-1 leading-relaxed">{errorMessage}</span>
          </div>
        )}

        {/* Briefing Orion Card */}
        <motion.section
          aria-label="Briefing Orion"
          initial={prefersReducedMotion ? undefined : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={prefersReducedMotion ? { duration: 0.08 } : SPRING_SNAPPY}
          className="meta-glass-card-hero p-5 sm:p-6 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold" style={{ color: 'var(--accent)' }}>
              <Sparkles size={14} />
              <span>Briefing Orion</span>
            </div>
            {briefing?.source && (
              <span
                className="text-[10px] px-2.5 py-0.5 rounded-full font-medium"
                style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-muted)' }}
              >
                {briefing.source === 'postgresql_v3_bridge' ? 'Sincronizado' : 'Persistência local'}
              </span>
            )}
          </div>
          <p className="text-sm leading-relaxed" style={{ color: 'var(--text-primary)' }}>
            {briefingText}
          </p>
          <div className="flex flex-wrap items-center gap-4 pt-1">
            <button
              type="button"
              onClick={() => onNavigateHash('#v3-spaces')}
              className="text-xs font-medium underline-offset-2 hover:underline"
              style={{ color: 'var(--accent)' }}
            >
              Abrir Espaços
            </button>
            <button
              type="button"
              onClick={() => onNavigateHash('#v3-discovery')}
              className="text-xs font-medium underline-offset-2 hover:underline"
              style={{ color: 'var(--text-secondary)' }}
            >
              Gerenciar Meu Universo
            </button>
          </div>
        </motion.section>

        {/* Integrações reais — briefing diário alimentado pelo Integration Engine */}
        {briefing?.integrationBriefing && (
          <motion.section
            aria-label="Integrações conectadas"
            data-testid="command-center-integrations"
            initial={prefersReducedMotion ? undefined : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: prefersReducedMotion ? 0.08 : 0.22, ease: META_EASE }}
            className="meta-glass-card p-4 sm:p-5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold" style={{ color: 'var(--accent)' }}>
                <Plug size={14} />
                <span>Integrações reais</span>
                <span className="text-[10px] px-2 py-0.5 rounded-full font-medium" style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}>
                  {briefing.integrationBriefing.connectedCount}/5 conectadas
                </span>
              </div>
              <button
                type="button"
                onClick={() => onNavigateHash('#v3-integrations')}
                className="text-xs font-medium underline-offset-2 hover:underline"
                style={{ color: 'var(--accent)' }}
              >
                Abrir Integration Hub
              </button>
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div className="rounded-2xl p-3" style={{ backgroundColor: 'var(--bg-card-soft)' }}>
                <div className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                  <CalendarDays size={13} /> Calendar
                </div>
                <p className="text-xs mt-1 leading-snug">
                  {briefing.integrationBriefing.upcomingEvents[0]
                    ? `Próximo: ${briefing.integrationBriefing.upcomingEvents[0].summary}`
                    : briefing.integrationBriefing.connectedProviders.includes('google_calendar')
                      ? 'Agenda sincronizada sem próximos eventos'
                      : 'Não conectado'}
                </p>
              </div>
              <div className="rounded-2xl p-3" style={{ backgroundColor: 'var(--bg-card-soft)' }}>
                <div className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                  <Mail size={13} /> Gmail
                </div>
                <p className="text-xs mt-1 leading-snug">
                  {briefing.integrationBriefing.gmail.connected
                    ? `${briefing.integrationBriefing.gmail.cachedUnread} não lido(s) em cache`
                    : 'Não conectado'}
                </p>
              </div>
              <div className="rounded-2xl p-3" style={{ backgroundColor: 'var(--bg-card-soft)' }}>
                <div className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                  <Github size={13} /> GitHub
                </div>
                <p className="text-xs mt-1 leading-snug">
                  {briefing.integrationBriefing.github.connected
                    ? `${briefing.integrationBriefing.github.openIssues} issue(s) aberta(s) · ${briefing.integrationBriefing.github.failedRuns} build(s) com falha`
                    : 'Não conectado'}
                </p>
              </div>
              <div className="rounded-2xl p-3" style={{ backgroundColor: 'var(--bg-card-soft)' }}>
                <div className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                  <Sparkles size={13} /> Tavily / HITL
                </div>
                <p className="text-xs mt-1 leading-snug">
                  {briefing.integrationBriefing.pendingActionsCount} aprovação(ões) · {briefing.integrationBriefing.openMissionsCount} missão(ões) aberta(s)
                </p>
              </div>
            </div>
            {briefing.integrationBriefing.gmail.unreadPreview && briefing.integrationBriefing.gmail.unreadPreview.length > 0 && (
              <div className="text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                <strong>E-mails não lidos (dado externo):</strong>{' '}
                {briefing.integrationBriefing.gmail.unreadPreview.slice(0, 2).map((m) => `${m.from} — ${m.subject}`).join(' · ')}
              </div>
            )}
          </motion.section>
        )}

        {/* Responsive KPI Grid (2x2 mobile, 4 columns desktop) */}
        <section aria-label="Resumo dos espaços" className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          {kpis.map((k) => (
            <button
              key={k.id}
              type="button"
              data-testid={k.id}
              onClick={() => onNavigateHash(k.hash)}
              className="meta-glass-card p-4 sm:p-5 text-left active:scale-[0.98]"
            >
              <span className="inline-flex" style={{ color: k.tint }}>{k.icon}</span>
              <p
                className="text-3xl sm:text-4xl font-normal mt-2 tracking-tight tabular-nums"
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
              className="meta-glass-pill inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium transition-opacity hover:opacity-85 active:scale-[0.98]"
              style={{
                backgroundColor: s.id === 'qs_all' ? 'var(--accent-soft)' : 'var(--bg-card)',
                color: s.id === 'qs_all' ? 'var(--accent)' : 'var(--text-secondary)',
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
          <div className="meta-glass-card overflow-hidden">
            {nextActions.map((act, idx) => (
              <button
                key={act.id}
                type="button"
                onClick={() => onNavigateHash(act.hash)}
                className="w-full p-4 flex items-center justify-between gap-3 text-left transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.03] active:scale-[0.995]"
                style={idx > 0 ? { borderTop: '1px solid var(--border-subtle)' } : undefined}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className="p-2 rounded-xl shrink-0"
                    style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--accent)' }}
                  >
                    {act.icon}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-medium leading-snug">{act.title}</p>
                    <p className="text-xs mt-0.5 leading-snug" style={{ color: 'var(--text-muted)' }}>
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
            className="meta-glass-card flex items-center gap-2.5 px-4 py-3.5"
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
