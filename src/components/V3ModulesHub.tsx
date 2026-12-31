import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Briefcase,
  Code2,
  Download,
  Droplets,
  Dumbbell,
  GraduationCap,
  HeartPulse,
  Moon,
  Plug,
  Plus,
  RefreshCw,
  Target,
  Wallet,
  X,
} from 'lucide-react';
import {
  META_EASE,
  ORION_SHEET_TRANSITION,
  SPRING_SNAPPY,
} from './MotionPrimitives';
import { buildApiHeaders, resolveApiUrl } from '../services/apiClient';

export type V3ModuleTab =
  | 'finance'
  | 'study'
  | 'dev'
  | 'business'
  | 'health'
  | 'objectives'
  | 'integrations';

interface V3ModulesHubProps {
  open: boolean;
  initialTab?: V3ModuleTab;
  onClose: () => void;
}

interface FinanceTxItem {
  id: string;
  kind: 'income' | 'expense' | 'transfer';
  amountCents: number;
  description: string;
  category: string;
  date: string;
}

interface StudySubjectItem {
  id: string;
  name: string;
  passingGrade: number;
}

interface StudyCardItem {
  id: string;
  front: string;
  back: string;
  repetitions: number;
  intervalDays: number;
  easeFactor: number;
  lastQuality?: number;
}

interface DevProjectItem {
  id: string;
  name: string;
  stack: string[];
  status: string;
}

interface BusinessSubItem {
  id: string;
  clientId: string;
  monthlyCents: number;
  setupFeeCents: number;
  currency: 'BRL' | 'USD';
  status: string;
}

interface HealthWorkoutItem {
  id: string;
  title: string;
  durationMinutes: number;
  date: string;
}

interface ObjectiveItem {
  id: string;
  title: string;
  horizon: 'annual' | 'quarterly' | 'monthly' | 'long_term';
  linkedModule: string;
  currentValue: number;
  targetValue: number;
}

interface IntegrationItem {
  id: string;
  name: string;
  status: string;
  configured: boolean;
  platformNote: string;
}

const STORAGE_KEY = 'meta_v3_hub_local_v2';

function formatBrl(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.round(cents));
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${sign}R$ ${String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${frac}`;
}

const HORIZON_LABEL: Record<ObjectiveItem['horizon'], string> = {
  monthly: 'Mensal',
  quarterly: 'Trimestral',
  annual: 'Anual',
  long_term: 'Longo prazo',
};

const STATUS_LABEL: Record<string, string> = {
  active: 'Ativo',
  implemented: 'Implementado',
  configurable: 'Configurável',
  authenticated: 'Autenticado',
  validated: 'Validado',
  unavailable: 'Indisponível',
};

const TAB_META: Array<{ id: V3ModuleTab; label: string; subtitle: string; icon: React.ReactNode }> = [
  { id: 'finance', label: 'Finanças', subtitle: 'Patrimônio, fluxo de caixa e metas', icon: <Wallet size={14} /> },
  { id: 'study', label: 'Estudos', subtitle: 'Disciplinas, sessões e revisões programadas', icon: <GraduationCap size={14} /> },
  { id: 'dev', label: 'Dev', subtitle: 'Projetos, stack e continuidade com IA', icon: <Code2 size={14} /> },
  { id: 'business', label: 'Negócios', subtitle: 'Receita recorrente, clientes e pipeline', icon: <Briefcase size={14} /> },
  { id: 'health', label: 'Saúde', subtitle: 'Sono, hidratação e treinos registrados', icon: <HeartPulse size={14} /> },
  { id: 'objectives', label: 'Objetivos', subtitle: 'Planejamento de curto e longo prazo', icon: <Target size={14} /> },
  { id: 'integrations', label: 'Conectores', subtitle: 'Integrações e permissões', icon: <Plug size={14} /> },
];

export const V3ModulesHub: React.FC<V3ModulesHubProps> = ({
  open,
  initialTab = 'finance',
  onClose,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [tab, setTab] = useState<V3ModuleTab>(initialTab);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [syncBadge, setSyncBadge] = useState<'local' | 'synced'>('local');

  // Module states
  const [txs, setTxs] = useState<FinanceTxItem[]>([]);
  const [txDesc, setTxDesc] = useState('');
  const [txAmount, setTxAmount] = useState('');
  const [txKind, setTxKind] = useState<'income' | 'expense' | 'transfer'>('income');
  const [txCat, setTxCat] = useState('Projetos');
  const [formError, setFormError] = useState('');

  const [subjects, setSubjects] = useState<StudySubjectItem[]>([]);
  const [subjectName, setSubjectName] = useState('');
  const [cards, setCards] = useState<StudyCardItem[]>([]);
  const [showCardBack, setShowCardBack] = useState(false);

  const [projects, setProjects] = useState<DevProjectItem[]>([]);
  const [projName, setProjName] = useState('');
  const [projStack, setProjStack] = useState('React, TypeScript, PostgreSQL');

  const [subs, setSubs] = useState<BusinessSubItem[]>([]);
  const [subClient, setSubClient] = useState('');
  const [subMonthly, setSubMonthly] = useState('');
  const [subSetup, setSubSetup] = useState('');

  const [hydrationMl, setHydrationMl] = useState(0);
  const [sleepMinutes, setSleepMinutes] = useState<number | null>(null);
  const [sleepHoursInput, setSleepHoursInput] = useState('7.5');
  const [workouts, setWorkouts] = useState<HealthWorkoutItem[]>([]);
  const [workoutTitle, setWorkoutTitle] = useState('');

  const [objectives, setObjectives] = useState<ObjectiveItem[]>([]);
  const [objTitle, setObjTitle] = useState('');
  const [objTarget, setObjTarget] = useState('100');
  const [objCurrent, setObjCurrent] = useState('0');
  const [objHorizon, setObjHorizon] = useState<ObjectiveItem['horizon']>('quarterly');
  const [objModule, setObjModule] = useState('finance');

  const [connectors, setConnectors] = useState<IntegrationItem[]>([
    { id: 'google_calendar', name: 'Google Calendar', status: 'implemented', configured: false, platformNote: 'Preserva fluxo HITL. Aguarda OAuth HTTPS staging.' },
    { id: 'gmail', name: 'Gmail', status: 'unavailable', configured: false, platformNote: 'Envio real bloqueado sem OAuth staging.' },
    { id: 'google_drive', name: 'Google Drive', status: 'unavailable', configured: false, platformNote: 'Aguarda OAuth HTTPS staging.' },
    { id: 'google_tasks', name: 'Google Tasks', status: 'unavailable', configured: false, platformNote: 'Aguarda OAuth HTTPS staging.' },
    { id: 'github', name: 'GitHub', status: 'implemented', configured: false, platformNote: 'Leitura pronta; requer token válido para sincronizar.' },
    { id: 'telegram', name: 'Telegram', status: 'unavailable', configured: false, platformNote: 'Sem token configurado.' },
    { id: 'whatsapp', name: 'WhatsApp', status: 'implemented', configured: false, platformNote: 'Rota /api/whatsapp/send preservada.' },
    { id: 'health_connect', name: 'Health Connect', status: 'unavailable', configured: false, platformNote: 'Dependente da fase Android (P26).' },
    { id: 'home_assistant', name: 'Home Assistant', status: 'unavailable', configured: false, platformNote: 'Comandos exigem aprovação explícita.' },
  ]);

  useEffect(() => {
    setTab(initialTab);
    setSheetOpen(false);
    setFormError('');
  }, [initialTab]);

  useEffect(() => {
    if (!sheetOpen || typeof document === 'undefined') return;
    const root = document.documentElement;
    const current = Number(root.dataset.metaSheetCount || '0');
    root.dataset.metaSheetCount = String(current + 1);
    root.dataset.metaSheetOpen = 'true';
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setSheetOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      const next = Math.max(0, Number(root.dataset.metaSheetCount || '1') - 1);
      if (next <= 0) {
        delete root.dataset.metaSheetCount;
        delete root.dataset.metaSheetOpen;
      } else {
        root.dataset.metaSheetCount = String(next);
      }
    };
  }, [sheetOpen]);

  // Hydrate persisted local state
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const p = JSON.parse(raw);
      if (Array.isArray(p.txs)) setTxs(p.txs);
      if (Array.isArray(p.subjects)) setSubjects(p.subjects);
      if (Array.isArray(p.cards) && p.cards.length > 0) setCards(p.cards);
      if (Array.isArray(p.projects)) setProjects(p.projects);
      if (Array.isArray(p.subs)) setSubs(p.subs);
      if (typeof p.hydrationMl === 'number') setHydrationMl(p.hydrationMl);
      if (typeof p.sleepMinutes === 'number') setSleepMinutes(p.sleepMinutes);
      if (Array.isArray(p.workouts)) setWorkouts(p.workouts);
      if (Array.isArray(p.objectives)) setObjectives(p.objectives);
    } catch {
      // ignore corrupt cache
    }
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ txs, subjects, cards, projects, subs, hydrationMl, sleepMinutes, workouts, objectives }),
      );
    } catch {
      // ignore quota error
    }
  }, [txs, subjects, cards, projects, subs, hydrationMl, sleepMinutes, workouts, objectives]);

  const trySyncBackend = async () => {
    try {
      const res = await fetch(resolveApiUrl('/api/integrations'), {
        credentials: 'include',
        cache: 'no-store',
        headers: buildApiHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.connectors)) setConnectors(data.connectors);
        setSyncBadge('synced');
      } else {
        setSyncBadge('local');
      }
    } catch {
      setSyncBadge('local');
    }
  };

  useEffect(() => {
    if (open) void trySyncBackend();
  }, [open]);

  const financeTotals = useMemo(() => {
    let income = 0;
    let expense = 0;
    for (const t of txs) {
      if (t.kind === 'income') income += t.amountCents;
      else if (t.kind === 'expense') expense += t.amountCents;
    }
    return { income, expense, net: income - expense };
  }, [txs]);

  const businessMrr = useMemo(() => {
    const activeBrl = subs.filter((s) => s.status === 'active' && s.currency === 'BRL');
    const mrr = activeBrl.reduce((acc, s) => acc + s.monthlyCents, 0);
    const setup = activeBrl.reduce((acc, s) => acc + s.setupFeeCents, 0);
    return { mrr, arr: mrr * 12, setup };
  }, [subs]);

  const activeMeta = TAB_META.find((t) => t.id === tab) ?? TAB_META[0];

  const handleReviewCard = (cardId: string, quality: 1 | 4 | 5) => {
    setCards((prev) =>
      prev.map((c) => {
        if (c.id !== cardId) return c;
        const reps = quality < 3 ? 0 : c.repetitions + 1;
        const interval = quality < 3 ? 1 : reps === 1 ? 1 : reps === 2 ? 6 : Math.round(c.intervalDays * c.easeFactor);
        const ef = Math.max(1.3, Number((c.easeFactor + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02))).toFixed(2)));
        return { ...c, repetitions: reps, intervalDays: interval, easeFactor: ef, lastQuality: quality };
      }),
    );
    setShowCardBack(false);
  };

  const handleModalSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    if (tab === 'finance') {
      const val = Number(txAmount.replace(',', '.'));
      if (!txDesc.trim() || !Number.isFinite(val) || val <= 0) {
        setFormError('Informe descrição e valor positivo.');
        return;
      }
      setTxs((prev) => [
        {
          id: `tx_${Date.now()}`,
          kind: txKind,
          amountCents: Math.round(val * 100),
          description: txDesc.trim(),
          category: txCat.trim() || 'Geral',
          date: new Date().toISOString().slice(0, 10),
        },
        ...prev,
      ]);
      setTxDesc('');
      setTxAmount('');
    } else if (tab === 'study') {
      if (!subjectName.trim()) {
        setFormError('Informe o nome da disciplina.');
        return;
      }
      setSubjects((prev) => [{ id: `subj_${Date.now()}`, name: subjectName.trim(), passingGrade: 6 }, ...prev]);
      setSubjectName('');
    } else if (tab === 'dev') {
      if (!projName.trim()) {
        setFormError('Informe o nome do projeto.');
        return;
      }
      setProjects((prev) => [
        {
          id: `devp_${Date.now()}`,
          name: projName.trim(),
          stack: projStack.split(',').map((s) => s.trim()).filter(Boolean),
          status: 'active',
        },
        ...prev,
      ]);
      setProjName('');
    } else if (tab === 'business') {
      if (!subClient.trim()) {
        setFormError('Informe o nome do cliente.');
        return;
      }
      setSubs((prev) => [
        {
          id: `sub_${Date.now()}`,
          clientId: subClient.trim(),
          monthlyCents: Math.max(0, Math.round((Number(subMonthly.replace(',', '.')) || 0) * 100)),
          setupFeeCents: Math.max(0, Math.round((Number(subSetup.replace(',', '.')) || 0) * 100)),
          currency: 'BRL',
          status: 'active',
        },
        ...prev,
      ]);
      setSubClient('');
      setSubMonthly('');
      setSubSetup('');
    } else if (tab === 'health') {
      if (workoutTitle.trim()) {
        setWorkouts((prev) => [
          { id: `wrk_${Date.now()}`, title: workoutTitle.trim(), durationMinutes: 45, date: new Date().toISOString().slice(0, 10) },
          ...prev,
        ]);
        setWorkoutTitle('');
      }
      const hrs = Number(sleepHoursInput.replace(',', '.'));
      if (Number.isFinite(hrs) && hrs > 0 && hrs <= 24) {
        setSleepMinutes(Math.round(hrs * 60));
      }
    } else if (tab === 'objectives') {
      if (!objTitle.trim()) {
        setFormError('Informe o título do objetivo.');
        return;
      }
      setObjectives((prev) => [
        {
          id: `obj_${Date.now()}`,
          title: objTitle.trim(),
          horizon: objHorizon,
          linkedModule: objModule,
          currentValue: Math.max(0, Number(objCurrent) || 0),
          targetValue: Math.max(1, Number(objTarget) || 100),
        },
        ...prev,
      ]);
      setObjTitle('');
      setObjCurrent('0');
      setObjTarget('100');
    }

    setSheetOpen(false);
  };

  if (!open) return null;

  const surfaceStyle: React.CSSProperties = {
    backgroundColor: 'var(--bg-card)',
    border: '1px solid var(--border-subtle)',
    borderRadius: '20px',
    boxShadow: '0 2px 12px rgba(0, 0, 0, 0.04)',
  };

  const softInputStyle: React.CSSProperties = {
    backgroundColor: 'var(--bg-card-soft)',
    border: '1px solid var(--border-strong)',
    color: 'var(--text-primary)',
    borderRadius: '12px',
    padding: '10px 14px',
    fontSize: '14px',
    width: '100%',
  };

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label="Central META 3.0"
      data-testid="v3-modules-hub"
      initial={prefersReducedMotion ? undefined : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: prefersReducedMotion ? 0.08 : 0.2, ease: META_EASE }}
      className="fixed inset-0 z-[75] flex flex-col overflow-hidden"
      style={{
        backgroundColor: 'var(--bg-outer)',
        backgroundImage: 'radial-gradient(ellipse 80% 45% at 50% -10%, var(--accent-soft), transparent 70%)',
        color: 'var(--text-primary)',
        fontFamily: 'var(--font-interface)',
        paddingTop: 'var(--sat)',
        paddingLeft: 'var(--sal)',
        paddingRight: 'var(--sar)',
      }}
    >
      {/* Editorial Top Bar */}
      <header
        className="px-4 pt-4 pb-3 sm:px-8"
        style={{ borderBottom: '1px solid var(--border-subtle)' }}
      >
        <div className="mx-auto max-w-6xl flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                className="text-[11px] font-medium uppercase tracking-widest px-2.5 py-0.5 rounded-full"
                style={{
                  backgroundColor: syncBadge === 'synced' ? 'var(--pastel-sage-bg)' : 'var(--bg-card-soft)',
                  color: syncBadge === 'synced' ? 'var(--pastel-sage-fg)' : 'var(--text-muted)',
                }}
              >
                {syncBadge === 'synced' ? 'Sincronizado' : 'Local persistido'}
              </span>
            </div>
            <h1
              className="text-2xl sm:text-3xl font-normal tracking-tight mt-1 truncate"
              style={{ fontFamily: 'var(--font-editorial)' }}
            >
              {activeMeta.label}
            </h1>
            <p className="text-xs sm:text-sm mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              {activeMeta.subtitle}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0 pt-1">
            {tab !== 'integrations' && (
              <button
                type="button"
                data-testid="v3-open-sheet"
                aria-label="Novo registro"
                title="Novo registro"
                onClick={() => { setFormError(''); setSheetOpen(true); }}
                className="inline-flex min-h-[44px] items-center gap-1.5 px-4 rounded-full text-xs font-medium transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: 'var(--accent)',
                  color: 'var(--accent-fg)',
                }}
              >
                <Plus size={14} />
                <span className="hidden sm:inline">Novo</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void trySyncBackend()}
              aria-label="Sincronizar"
              className="inline-flex h-11 w-11 items-center justify-center rounded-full transition-opacity hover:opacity-80"
              style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}
            >
              <RefreshCw size={15} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar"
              className="inline-flex h-11 w-11 items-center justify-center rounded-full transition-opacity hover:opacity-80"
              style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-primary)' }}
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Native Animated Pill Strip */}
        <nav
          role="tablist"
          aria-label="Módulos META 3.0"
          className="mx-auto max-w-6xl mt-4 flex items-center gap-1 overflow-x-auto pb-0.5"
          style={{ scrollbarWidth: 'none' }}
        >
          {TAB_META.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`v3-tab-${t.id}`}
                onClick={() => { setTab(t.id); setSheetOpen(false); }}
                className="relative flex min-h-[44px] items-center gap-1.5 px-4 rounded-full text-xs font-medium whitespace-nowrap shrink-0"
                style={{
                  color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                }}
              >
                {active && (
                  <motion.span
                    layoutId="v3-active-pill"
                    transition={prefersReducedMotion ? { duration: 0.08 } : SPRING_SNAPPY}
                    className="absolute inset-0 rounded-full"
                    style={{ backgroundColor: 'var(--accent)' }}
                  />
                )}
                <span className="relative z-10 flex items-center gap-1.5">
                  {t.icon}
                  {t.label}
                </span>
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Content */}
      <main tabIndex={0} className="flex-1 overflow-y-auto px-4 pt-5 pb-[calc(var(--sab)+7rem)] sm:px-8">
        <div className="mx-auto max-w-6xl">
          <AnimatePresence mode="wait">
            <motion.div
              key={tab}
              initial={prefersReducedMotion ? undefined : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4 }}
              transition={{ duration: prefersReducedMotion ? 0.08 : 0.18, ease: META_EASE }}
              className="space-y-5"
            >
              {tab === 'finance' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                    <div className="p-5" style={surfaceStyle}>
                      <span className="text-xs font-medium" style={{ color: 'var(--pastel-sage-fg)' }}>Receitas (Real)</span>
                      <p className="text-2xl mt-2 tracking-tight" style={{ fontFamily: 'var(--font-editorial)' }} data-testid="finance-income">
                        {formatBrl(financeTotals.income)}
                      </p>
                    </div>
                    <div className="p-5" style={surfaceStyle}>
                      <span className="text-xs font-medium" style={{ color: 'var(--pastel-rose-fg)' }}>Despesas (Real)</span>
                      <p className="text-2xl mt-2 tracking-tight" style={{ fontFamily: 'var(--font-editorial)' }} data-testid="finance-expense">
                        {formatBrl(financeTotals.expense)}
                      </p>
                    </div>
                    <div className="p-5" style={{ ...surfaceStyle, backgroundColor: 'var(--bg-hero)' }}>
                      <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>Saldo Consolidado</span>
                      <p className="text-2xl mt-2 tracking-tight" style={{ fontFamily: 'var(--font-editorial)' }} data-testid="finance-net">
                        {formatBrl(financeTotals.net)}
                      </p>
                    </div>
                  </div>

                  <div className="p-5 space-y-3" style={surfaceStyle}>
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-sm font-semibold">Lançamentos recentes</h2>
                      {txs.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const csv = [
                              'id,date,kind,category,description,amountCents',
                              ...txs.map((t) => `${t.id},${t.date},${t.kind},"${t.category}","${t.description}",${t.amountCents}`),
                            ].join('\n');
                            const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
                            const url = URL.createObjectURL(blob);
                            const a = document.createElement('a');
                            a.href = url;
                            a.download = 'meta-finance.csv';
                            a.click();
                            URL.revokeObjectURL(url);
                          }}
                          className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-full"
                          style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}
                        >
                          <Download size={12} /> CSV
                        </button>
                      )}
                    </div>
                    {txs.length === 0 ? (
                      <div className="py-8 text-center">
                        <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>Nenhum lançamento registrado ainda.</p>
                        <button
                          type="button"
                          onClick={() => setSheetOpen(true)}
                          className="mt-3 text-xs font-medium px-4 py-2 rounded-full"
                          style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                        >
                          Registrar primeiro lançamento
                        </button>
                      </div>
                    ) : (
                      <ul className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                        {txs.map((t) => (
                          <li key={t.id} className="py-3 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-sm font-medium truncate">{t.description}</p>
                              <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                                {t.category} · {t.kind === 'transfer' ? 'Transferência interna' : t.kind === 'income' ? 'Receita' : 'Despesa'} · {t.date}
                              </p>
                            </div>
                            <span
                              className="text-sm font-semibold shrink-0"
                              style={{
                                color: t.kind === 'income'
                                  ? 'var(--pastel-sage-fg)'
                                  : t.kind === 'expense'
                                    ? 'var(--pastel-rose-fg)'
                                    : 'var(--text-secondary)',
                              }}
                            >
                              {formatBrl(t.amountCents)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </>
              )}

              {tab === 'study' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="p-5 space-y-3" style={surfaceStyle}>
                    <h2 className="text-sm font-semibold">Disciplinas ativas ({subjects.length})</h2>
                    {subjects.length === 0 ? (
                      <p className="text-xs py-6 text-center" style={{ color: 'var(--text-muted)' }}>
                        Toque em &ldquo;+ Novo&rdquo; para adicionar sua primeira disciplina.
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {subjects.map((s) => (
                          <span
                            key={s.id}
                            className="text-xs px-3 py-1.5 rounded-full font-medium"
                            style={{ backgroundColor: 'var(--pastel-lavender-bg)', color: 'var(--pastel-lavender-fg)' }}
                          >
                            {s.name} · média ≥ {s.passingGrade}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="p-5 space-y-3" style={surfaceStyle}>
                    <div className="flex items-center justify-between">
                      <h2 className="text-sm font-semibold">Revisões programadas</h2>
                      <span className="text-[11px] px-2.5 py-0.5 rounded-full" style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-muted)' }}>
                        {cards.length === 0 ? 'Nenhum card' : `${cards.length} disponível`}
                      </span>
                    </div>
                    {cards.length === 0 ? (
                      <p className="text-xs py-6 text-center" style={{ color: 'var(--text-muted)' }}>
                        Sua fila de revisões está vazia. Adicione disciplinas e cartões para começar.
                      </p>
                    ) : cards[0] && (
                      <div className="space-y-3">
                        <p className="text-base leading-relaxed" style={{ fontFamily: 'var(--font-editorial)' }}>
                          {cards[0].front}
                        </p>
                        {showCardBack ? (
                          <p className="text-xs p-3.5 rounded-xl leading-relaxed" style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}>
                            {cards[0].back}
                          </p>
                        ) : (
                          <button type="button" onClick={() => setShowCardBack(true)} className="text-xs font-medium underline" style={{ color: 'var(--accent)' }}>
                            Mostrar resposta
                          </button>
                        )}
                        <div className="flex flex-wrap gap-2 pt-1">
                          <button type="button" onClick={() => handleReviewCard(cards[0].id, 1)} className="px-3.5 py-1.5 rounded-full text-xs font-medium" style={{ backgroundColor: 'var(--pastel-rose-bg)', color: 'var(--pastel-rose-fg)' }}>Errei</button>
                          <button type="button" onClick={() => handleReviewCard(cards[0].id, 4)} className="px-3.5 py-1.5 rounded-full text-xs font-medium" style={{ backgroundColor: 'var(--pastel-slate-bg)', color: 'var(--pastel-slate-fg)' }}>Bom</button>
                          <button type="button" onClick={() => handleReviewCard(cards[0].id, 5)} className="px-3.5 py-1.5 rounded-full text-xs font-medium" style={{ backgroundColor: 'var(--pastel-sage-bg)', color: 'var(--pastel-sage-fg)' }}>Fácil (5)</button>
                        </div>
                        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          Repetições: {cards[0].repetitions} · Próximo intervalo: {cards[0].intervalDays}d · Ease: {cards[0].easeFactor}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {tab === 'dev' && (
                <>
                  <div className="p-5 flex items-center justify-between gap-3" style={surfaceStyle}>
                    <div>
                      <h2 className="text-sm font-semibold">Sincronização GitHub</h2>
                      <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                        Token não autenticado neste ambiente. Nenhuma atividade ou commit é simulado.
                      </p>
                    </div>
                    <span className="text-xs px-3 py-1 rounded-full shrink-0 font-medium" style={{ backgroundColor: 'var(--pastel-amber-bg)', color: 'var(--pastel-amber-fg)' }}>
                      Indisponível
                    </span>
                  </div>

                  <div className="p-5 space-y-3" style={surfaceStyle}>
                    <h2 className="text-sm font-semibold">Projetos cadastrados ({projects.length})</h2>
                    {projects.length === 0 ? (
                      <p className="text-xs py-6 text-center" style={{ color: 'var(--text-muted)' }}>
                        Nenhum projeto cadastrado ainda. Use &ldquo;+ Novo&rdquo; para criar.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {projects.map((p) => (
                          <div key={p.id} className="p-4 rounded-2xl" style={{ backgroundColor: 'var(--bg-card-soft)' }}>
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-sm font-semibold truncate">{p.name}</p>
                              <span className="text-[10px] px-2 py-0.5 rounded-full font-medium" style={{ backgroundColor: 'var(--pastel-sage-bg)', color: 'var(--pastel-sage-fg)' }}>{STATUS_LABEL[p.status] ?? p.status}</span>
                            </div>
                            <p className="text-xs mt-1.5" style={{ color: 'var(--text-secondary)' }}>{p.stack.join(' · ')}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}

              {tab === 'business' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                    <div className="p-5" style={{ ...surfaceStyle, backgroundColor: 'var(--bg-hero)' }}>
                      <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>MRR (BRL · sem setup fee)</span>
                      <p className="text-2xl mt-2 tracking-tight" style={{ fontFamily: 'var(--font-editorial)' }} data-testid="business-mrr">
                        {formatBrl(businessMrr.mrr)}
                      </p>
                    </div>
                    <div className="p-5" style={surfaceStyle}>
                      <span className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>ARR (BRL)</span>
                      <p className="text-2xl mt-2 tracking-tight" style={{ fontFamily: 'var(--font-editorial)' }}>
                        {formatBrl(businessMrr.arr)}
                      </p>
                    </div>
                    <div className="p-5" style={surfaceStyle}>
                      <span className="text-xs font-medium" style={{ color: 'var(--pastel-amber-fg)' }}>Setup Fees (único)</span>
                      <p className="text-2xl mt-2 tracking-tight" style={{ fontFamily: 'var(--font-editorial)' }}>
                        {formatBrl(businessMrr.setup)}
                      </p>
                    </div>
                  </div>

                  <div className="p-5 space-y-3" style={surfaceStyle}>
                    <h2 className="text-sm font-semibold">Assinaturas recorrentes ({subs.length})</h2>
                    {subs.length === 0 ? (
                      <p className="text-xs py-6 text-center" style={{ color: 'var(--text-muted)' }}>
                        Nenhuma assinatura registrada ainda. Toque em &ldquo;+ Novo&rdquo;.
                      </p>
                    ) : (
                      <ul className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                        {subs.map((s) => (
                          <li key={s.id} className="py-3 flex items-center justify-between gap-3 text-sm">
                            <span className="font-medium">{s.clientId}</span>
                            <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                              MRR {formatBrl(s.monthlyCents)} · Setup {formatBrl(s.setupFeeCents)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </>
              )}

              {tab === 'health' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                    <div className="p-5" style={surfaceStyle}>
                      <div className="flex items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--pastel-slate-fg)' }}>
                        <Droplets size={14} /> Hidratação hoje
                      </div>
                      <p className="text-2xl mt-2 tracking-tight" style={{ fontFamily: 'var(--font-editorial)' }} data-testid="health-hydration">
                        {hydrationMl} ml
                      </p>
                      <button
                        type="button"
                        onClick={() => setHydrationMl((v) => v + 250)}
                        className="mt-3 text-xs font-medium px-3 py-1.5 rounded-full"
                        style={{ backgroundColor: 'var(--pastel-slate-bg)', color: 'var(--pastel-slate-fg)' }}
                      >
                        + 250 ml
                      </button>
                    </div>
                    <div className="p-5" style={surfaceStyle}>
                      <div className="flex items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--pastel-lavender-fg)' }}>
                        <Moon size={14} /> Sono registrado
                      </div>
                      <p className="text-2xl mt-2 tracking-tight" style={{ fontFamily: 'var(--font-editorial)' }}>
                        {sleepMinutes !== null ? `${(sleepMinutes / 60).toFixed(1)} h` : '—'}
                      </p>
                    </div>
                    <div className="p-5" style={surfaceStyle}>
                      <div className="flex items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--pastel-sage-fg)' }}>
                        <Dumbbell size={14} /> Treinos registrados
                      </div>
                      <p className="text-2xl mt-2 tracking-tight" style={{ fontFamily: 'var(--font-editorial)' }}>
                        {workouts.length}
                      </p>
                    </div>
                  </div>
                  <div className="p-5" style={surfaceStyle}>
                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      Bem-estar pessoal (não é diagnóstico médico). Health Connect nativo permanece reservado para P26.
                    </p>
                    {workouts.length > 0 && (
                      <ul className="mt-3 space-y-2 text-sm">
                        {workouts.map((w) => (
                          <li key={w.id} className="flex justify-between">
                            <span>{w.title}</span>
                            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{w.durationMinutes} min · {w.date}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </>
              )}

              {tab === 'objectives' && (
                <div className="p-5 space-y-4" style={surfaceStyle}>
                  <h2 className="text-sm font-semibold">Objetivos ativos ({objectives.length})</h2>
                  {objectives.length === 0 ? (
                    <div className="py-8 text-center">
                      <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>Nenhum objetivo cadastrado ainda.</p>
                      <button
                        type="button"
                        onClick={() => setSheetOpen(true)}
                        className="mt-3 text-xs font-medium px-4 py-2 rounded-full"
                        style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                      >
                        Criar primeiro objetivo
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {objectives.map((o) => {
                        const pct = Math.max(0, Math.min(100, Math.round((o.currentValue / o.targetValue) * 100)));
                        return (
                          <div key={o.id} className="p-4 rounded-2xl space-y-2" style={{ backgroundColor: 'var(--bg-card-soft)' }}>
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-semibold">{o.title}</span>
                              <span className="text-xs font-medium" style={{ color: 'var(--accent)' }}>{pct}%</span>
                            </div>
                            <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--ring-track)' }}>
                              <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, backgroundColor: 'var(--accent)' }} />
                            </div>
                            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                              Horizonte: {HORIZON_LABEL[o.horizon]} · Vínculo: {o.linkedModule} · Observado ({o.currentValue}/{o.targetValue})
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {tab === 'integrations' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  {connectors.map((c) => {
                    const isReady = c.status === 'implemented' || c.status === 'configurable';
                    return (
                      <div key={c.id} className="p-4 space-y-2" style={surfaceStyle}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold">{c.name}</span>
                          <span
                            className="text-[11px] px-2.5 py-0.5 rounded-full font-medium"
                            style={{
                              backgroundColor: isReady ? 'var(--pastel-sage-bg)' : 'var(--bg-card-soft)',
                              color: isReady ? 'var(--pastel-sage-fg)' : 'var(--text-muted)',
                            }}
                          >
                            {STATUS_LABEL[c.status] ?? c.status}
                          </span>
                        </div>
                        <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                          {c.platformNote}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </main>

      {/* Contextual Bottom Sheet / Modal for Creation (keeps dashboard clean!) */}
      <AnimatePresence>
        {sheetOpen && (
          <motion.div
            initial={prefersReducedMotion ? undefined : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-0 pb-[var(--sab)] sm:p-4"
            style={{ backgroundColor: 'rgba(0, 0, 0, 0.45)' }}
            onClick={() => setSheetOpen(false)}
          >
            <motion.form
              onSubmit={handleModalSubmit}
              onClick={(e) => e.stopPropagation()}
              initial={prefersReducedMotion ? undefined : { opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReducedMotion ? undefined : { opacity: 0, y: 20 }}
              transition={prefersReducedMotion ? { duration: 0.08 } : ORION_SHEET_TRANSITION}
              className="w-full sm:max-w-md max-h-[88dvh] overflow-y-auto p-6 rounded-t-3xl sm:rounded-3xl space-y-4"
              style={{
                backgroundColor: 'var(--bg-card)',
                border: '1px solid var(--border-strong)',
              }}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-lg" style={{ fontFamily: 'var(--font-editorial)' }}>
                  Novo registro — {activeMeta.label}
                </h3>
                <button type="button" onClick={() => setSheetOpen(false)} aria-label="Fechar formulário">
                  <X size={18} />
                </button>
              </div>

              {tab === 'finance' && (
                <div className="space-y-3">
                  <select aria-label="Tipo" value={txKind} onChange={(e) => setTxKind(e.target.value as 'income' | 'expense' | 'transfer')} style={softInputStyle}>
                    <option value="income">Receita</option>
                    <option value="expense">Despesa</option>
                    <option value="transfer">Transferência interna</option>
                  </select>
                  <input aria-label="Descrição" placeholder="Descrição" value={txDesc} onChange={(e) => setTxDesc(e.target.value)} style={softInputStyle} />
                  <input aria-label="Valor em reais" placeholder="Valor (ex: 1500,00)" value={txAmount} onChange={(e) => setTxAmount(e.target.value)} style={softInputStyle} />
                  <input aria-label="Categoria" placeholder="Categoria" value={txCat} onChange={(e) => setTxCat(e.target.value)} style={softInputStyle} />
                </div>
              )}

              {tab === 'study' && (
                <input aria-label="Nome da disciplina" placeholder="Ex: Inteligência Artificial" value={subjectName} onChange={(e) => setSubjectName(e.target.value)} style={softInputStyle} />
              )}

              {tab === 'dev' && (
                <div className="space-y-3">
                  <input aria-label="Nome do projeto" placeholder="Nome do projeto" value={projName} onChange={(e) => setProjName(e.target.value)} style={softInputStyle} />
                  <input aria-label="Stack tecnológica" placeholder="Stack (vírgula)" value={projStack} onChange={(e) => setProjStack(e.target.value)} style={softInputStyle} />
                </div>
              )}

              {tab === 'business' && (
                <div className="space-y-3">
                  <input aria-label="Cliente" placeholder="Nome do cliente" value={subClient} onChange={(e) => setSubClient(e.target.value)} style={softInputStyle} />
                  <input aria-label="Mensalidade" placeholder="Mensalidade MRR (R$)" value={subMonthly} onChange={(e) => setSubMonthly(e.target.value)} style={softInputStyle} />
                  <input aria-label="Setup fee" placeholder="Setup fee único (R$)" value={subSetup} onChange={(e) => setSubSetup(e.target.value)} style={softInputStyle} />
                </div>
              )}

              {tab === 'health' && (
                <div className="space-y-3">
                  <input aria-label="Treino" placeholder="Título do treino (opcional)" value={workoutTitle} onChange={(e) => setWorkoutTitle(e.target.value)} style={softInputStyle} />
                  <input aria-label="Horas de sono" placeholder="Horas de sono (ex: 7.5)" value={sleepHoursInput} onChange={(e) => setSleepHoursInput(e.target.value)} style={softInputStyle} />
                </div>
              )}

              {tab === 'objectives' && (
                <div className="space-y-3">
                  <input aria-label="Título do objetivo" placeholder="Título do objetivo" value={objTitle} onChange={(e) => setObjTitle(e.target.value)} style={softInputStyle} />
                  <div className="grid grid-cols-2 gap-2.5">
                    <select aria-label="Horizonte" value={objHorizon} onChange={(e) => setObjHorizon(e.target.value as ObjectiveItem['horizon'])} style={softInputStyle}>
                      <option value="monthly">Mensal</option>
                      <option value="quarterly">Trimestral</option>
                      <option value="annual">Anual</option>
                      <option value="long_term">Longo prazo</option>
                    </select>
                    <select aria-label="Módulo" value={objModule} onChange={(e) => setObjModule(e.target.value)} style={softInputStyle}>
                      <option value="finance">Finance</option>
                      <option value="study">Study</option>
                      <option value="dev">Dev</option>
                      <option value="business">Business</option>
                      <option value="health">Health</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <input aria-label="Progresso atual" placeholder="Atual" value={objCurrent} onChange={(e) => setObjCurrent(e.target.value)} style={softInputStyle} />
                    <input aria-label="Meta" placeholder="Meta" value={objTarget} onChange={(e) => setObjTarget(e.target.value)} style={softInputStyle} />
                  </div>
                </div>
              )}

              {formError && (
                <p className="text-xs" style={{ color: 'var(--pastel-rose-fg)' }}>{formError}</p>
              )}

              <button
                type="submit"
                data-testid="v3-sheet-submit"
                className="w-full py-2.5 rounded-full text-sm font-medium transition-opacity hover:opacity-90"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                Salvar registro
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
};
