import React, { useEffect, useMemo, useState } from 'react';
import {
  Briefcase,
  Code2,
  GraduationCap,
  Layers,
  Plug,
  Wallet,
  X,
  Download,
  Plus,
  RefreshCw,
} from 'lucide-react';

export type V3ModuleTab = 'finance' | 'study' | 'dev' | 'business' | 'integrations';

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
  gradePolicy: 'weighted_average' | 'arithmetic_average' | 'sum_points';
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

interface BusinessLeadItem {
  id: string;
  name: string;
  company?: string;
  stage: string;
  estimatedValueCents: number;
  currency: 'BRL' | 'USD';
}

interface BusinessSubItem {
  id: string;
  clientId: string;
  monthlyCents: number;
  setupFeeCents: number;
  currency: 'BRL' | 'USD';
  status: string;
}

interface IntegrationItem {
  id: string;
  name: string;
  status: string;
  configured: boolean;
  platformNote: string;
}

const STORAGE_KEY = 'meta_v3_hub_local_v1';

function formatBrl(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.round(cents));
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${sign}R$ ${String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${frac}`;
}

export const V3ModulesHub: React.FC<V3ModulesHubProps> = ({
  open,
  initialTab = 'finance',
  onClose,
}) => {
  const [tab, setTab] = useState<V3ModuleTab>(initialTab);
  const [syncNotice, setSyncNotice] = useState<string>('Modo local persistido (conectado ao backend quando autenticado).');

  // Finance state
  const [txs, setTxs] = useState<FinanceTxItem[]>([]);
  const [txDesc, setTxDesc] = useState('');
  const [txAmount, setTxAmount] = useState('');
  const [txKind, setTxKind] = useState<'income' | 'expense' | 'transfer'>('income');
  const [txCat, setTxCat] = useState('Projetos');
  const [txError, setTxError] = useState('');

  // Study state
  const [subjects, setSubjects] = useState<StudySubjectItem[]>([]);
  const [subjectName, setSubjectName] = useState('');
  const [cards, setCards] = useState<StudyCardItem[]>([
    {
      id: 'fc_seed_1',
      front: 'Qual a diferença entre MRR e Setup Fee?',
      back: 'MRR mede receita recorrente mensal; setup fee é cobrança única e não entra no MRR.',
      repetitions: 0,
      intervalDays: 0,
      easeFactor: 2.5,
    },
  ]);
  const [showCardBack, setShowCardBack] = useState(false);

  // Dev state
  const [projects, setProjects] = useState<DevProjectItem[]>([]);
  const [projName, setProjName] = useState('');
  const [projStack, setProjStack] = useState('React, TypeScript, PostgreSQL');

  // Business state
  const [leads, setLeads] = useState<BusinessLeadItem[]>([]);
  const [leadName, setLeadName] = useState('');
  const [leadCompany, setLeadCompany] = useState('');
  const [leadValue, setLeadValue] = useState('');
  const [subs, setSubs] = useState<BusinessSubItem[]>([]);
  const [subClient, setSubClient] = useState('');
  const [subMonthly, setSubMonthly] = useState('');
  const [subSetup, setSubSetup] = useState('');

  // Integrations state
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
  }, [initialTab]);

  // Hydrate persisted local state
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.txs)) setTxs(parsed.txs);
        if (Array.isArray(parsed.subjects)) setSubjects(parsed.subjects);
        if (Array.isArray(parsed.cards) && parsed.cards.length > 0) setCards(parsed.cards);
        if (Array.isArray(parsed.projects)) setProjects(parsed.projects);
        if (Array.isArray(parsed.leads)) setLeads(parsed.leads);
        if (Array.isArray(parsed.subs)) setSubs(parsed.subs);
      }
    } catch {
      // ignore corrupt local cache
    }
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ txs, subjects, cards, projects, leads, subs }),
      );
    } catch {
      // ignore storage quota errors
    }
  }, [txs, subjects, cards, projects, leads, subs]);

  // Try syncing live state from authenticated backend (fail-closed honest fallback)
  const syncFromBackend = async () => {
    try {
      const [finRes, intRes] = await Promise.all([
        fetch('/api/finance/summary', { credentials: 'include' }),
        fetch('/api/integrations', { credentials: 'include' }),
      ]);
      if (finRes.ok) {
        const finData = await finRes.json();
        if (Array.isArray(finData.transactions) && finData.transactions.length > 0) {
          setTxs(finData.transactions);
        }
        setSyncNotice('Conectado ao backend META 3.0 autenticado.');
      } else if (finRes.status === 401) {
        setSyncNotice('Backend protegido (401 sem sessão). Operando com persistência local isolada.');
      }
      if (intRes.ok) {
        const intData = await intRes.json();
        if (Array.isArray(intData.connectors)) setConnectors(intData.connectors);
      }
    } catch {
      setSyncNotice('Backend indisponível neste momento. Dados preservados localmente.');
    }
  };

  useEffect(() => {
    if (open) {
      void syncFromBackend();
    }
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

  const handleAddTx = async (e: React.FormEvent) => {
    e.preventDefault();
    setTxError('');
    const parsed = Number(txAmount.replace(',', '.'));
    if (!txDesc.trim() || !Number.isFinite(parsed) || parsed <= 0) {
      setTxError('Informe descrição e valor positivo.');
      return;
    }
    const amountCents = Math.round(parsed * 100);
    const localTx: FinanceTxItem = {
      id: `tx_${Date.now()}`,
      kind: txKind,
      amountCents,
      description: txDesc.trim(),
      category: txCat.trim() || 'Geral',
      date: new Date().toISOString().slice(0, 10),
    };
    setTxs((prev) => [localTx, ...prev]);
    setTxDesc('');
    setTxAmount('');
    try {
      await fetch('/api/finance/transactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(localTx),
      });
    } catch {
      // local state already persisted
    }
  };

  const handleExportCsv = () => {
    const header = 'id,date,kind,category,description,amountCents';
    const rows = txs.map((t) => `${t.id},${t.date},${t.kind},"${t.category}","${t.description}",${t.amountCents}`);
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'meta-finance-export.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleAddSubject = (e: React.FormEvent) => {
    e.preventDefault();
    if (!subjectName.trim()) return;
    setSubjects((prev) => [
      { id: `subj_${Date.now()}`, name: subjectName.trim(), gradePolicy: 'weighted_average', passingGrade: 6 },
      ...prev,
    ]);
    setSubjectName('');
  };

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

  const handleAddProject = (e: React.FormEvent) => {
    e.preventDefault();
    if (!projName.trim()) return;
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
  };

  const handleAddLead = (e: React.FormEvent) => {
    e.preventDefault();
    if (!leadName.trim()) return;
    const val = Math.max(0, Math.round((Number(leadValue.replace(',', '.')) || 0) * 100));
    setLeads((prev) => [
      {
        id: `lead_${Date.now()}`,
        name: leadName.trim(),
        company: leadCompany.trim() || undefined,
        stage: 'qualified',
        estimatedValueCents: val,
        currency: 'BRL',
      },
      ...prev,
    ]);
    setLeadName('');
    setLeadCompany('');
    setLeadValue('');
  };

  const handleAddSub = (e: React.FormEvent) => {
    e.preventDefault();
    if (!subClient.trim()) return;
    const monthlyCents = Math.max(0, Math.round((Number(subMonthly.replace(',', '.')) || 0) * 100));
    const setupFeeCents = Math.max(0, Math.round((Number(subSetup.replace(',', '.')) || 0) * 100));
    setSubs((prev) => [
      {
        id: `sub_${Date.now()}`,
        clientId: subClient.trim(),
        monthlyCents,
        setupFeeCents,
        currency: 'BRL',
        status: 'active',
      },
      ...prev,
    ]);
    setSubClient('');
    setSubMonthly('');
    setSubSetup('');
  };

  if (!open) return null;

  const tabs: Array<{ id: V3ModuleTab; label: string; icon: React.ReactNode }> = [
    { id: 'finance', label: 'Finance', icon: <Wallet size={15} /> },
    { id: 'study', label: 'Study', icon: <GraduationCap size={15} /> },
    { id: 'dev', label: 'Dev', icon: <Code2 size={15} /> },
    { id: 'business', label: 'Business', icon: <Briefcase size={15} /> },
    { id: 'integrations', label: 'Integrações', icon: <Plug size={15} /> },
  ];

  const cardStyle: React.CSSProperties = {
    backgroundColor: 'var(--bg-card)',
    border: '1px solid var(--border-subtle)',
    borderRadius: '14px',
  };

  const inputStyle: React.CSSProperties = {
    backgroundColor: 'var(--bg-app)',
    border: '1px solid var(--border-subtle)',
    color: 'var(--text-primary)',
    borderRadius: '10px',
    padding: '8px 12px',
    fontSize: '13px',
    width: '100%',
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Central META 3.0"
      data-testid="v3-modules-hub"
      className="fixed inset-0 z-50 flex flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--bg-app)', color: 'var(--text-primary)' }}
    >
      {/* Header */}
      <header
        className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6"
        style={{ borderBottom: '1px solid var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <Layers size={18} style={{ color: 'var(--accent)' }} />
          <div className="min-w-0">
            <h1 className="text-base font-semibold tracking-tight truncate">Central META 3.0</h1>
            <p className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
              {syncNotice}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void syncFromBackend()}
            aria-label="Sincronizar"
            className="p-2 rounded-lg transition-opacity hover:opacity-80"
            style={{ border: '1px solid var(--border-subtle)' }}
          >
            <RefreshCw size={15} />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar Central META 3.0"
            className="p-2 rounded-lg transition-opacity hover:opacity-80"
            style={{ border: '1px solid var(--border-subtle)' }}
          >
            <X size={16} />
          </button>
        </div>
      </header>

      {/* Navigation Tabs */}
      <nav
        aria-label="Módulos META 3.0"
        className="flex gap-1.5 overflow-x-auto px-4 py-2.5 sm:px-6"
        style={{ borderBottom: '1px solid var(--border-subtle)' }}
      >
        {tabs.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`v3-tab-${t.id}`}
              onClick={() => setTab(t.id)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors"
              style={{
                backgroundColor: active ? 'var(--accent)' : 'transparent',
                color: active ? '#ffffff' : 'var(--text-secondary)',
                border: active ? '1px solid transparent' : '1px solid var(--border-subtle)',
              }}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Content */}
      <main className="flex-1 overflow-y-auto px-4 py-5 sm:px-6">
        <div className="mx-auto max-w-5xl space-y-5">
          {tab === 'finance' && (
            <section aria-label="META Finance" className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-4" style={cardStyle}>
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Receitas (Real)</p>
                  <p className="text-xl font-semibold mt-1" data-testid="finance-income">{formatBrl(financeTotals.income)}</p>
                </div>
                <div className="p-4" style={cardStyle}>
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Despesas (Real)</p>
                  <p className="text-xl font-semibold mt-1" data-testid="finance-expense">{formatBrl(financeTotals.expense)}</p>
                </div>
                <div className="p-4" style={cardStyle}>
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Saldo Consolidado</p>
                  <p className="text-xl font-semibold mt-1" data-testid="finance-net">{formatBrl(financeTotals.net)}</p>
                </div>
              </div>

              <form onSubmit={handleAddTx} className="p-4 space-y-3" style={cardStyle}>
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold">Novo lançamento (centavos inteiros)</h2>
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-lg"
                    style={{ border: '1px solid var(--border-subtle)' }}
                  >
                    <Download size={13} /> Exportar CSV
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                  <select aria-label="Tipo" value={txKind} onChange={(e) => setTxKind(e.target.value as 'income' | 'expense' | 'transfer')} style={inputStyle}>
                    <option value="income">Receita</option>
                    <option value="expense">Despesa</option>
                    <option value="transfer">Transferência interna</option>
                  </select>
                  <input aria-label="Descrição" placeholder="Descrição" value={txDesc} onChange={(e) => setTxDesc(e.target.value)} style={inputStyle} />
                  <input aria-label="Valor em reais" placeholder="Valor (ex: 150,00)" value={txAmount} onChange={(e) => setTxAmount(e.target.value)} style={inputStyle} />
                  <input aria-label="Categoria" placeholder="Categoria" value={txCat} onChange={(e) => setTxCat(e.target.value)} style={inputStyle} />
                </div>
                {txError && <p className="text-xs text-red-400">{txError}</p>}
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium text-white"
                  style={{ backgroundColor: 'var(--accent)' }}
                >
                  <Plus size={14} /> Registrar lançamento
                </button>
              </form>

              <div className="p-4 space-y-2" style={cardStyle}>
                <h2 className="text-sm font-semibold">Histórico recente</h2>
                {txs.length === 0 ? (
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Nenhum lançamento registrado ainda.</p>
                ) : (
                  <ul className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                    {txs.map((t) => (
                      <li key={t.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <p className="font-medium truncate">{t.description}</p>
                          <p style={{ color: 'var(--text-muted)' }}>{t.category} · {t.kind} · {t.date}</p>
                        </div>
                        <span className="font-semibold shrink-0">{formatBrl(t.amountCents)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          )}

          {tab === 'study' && (
            <section aria-label="META Study" className="space-y-4">
              <form onSubmit={handleAddSubject} className="p-4 space-y-3" style={cardStyle}>
                <h2 className="text-sm font-semibold">Disciplinas (horários e médias configuráveis)</h2>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input aria-label="Nome da disciplina" placeholder="Ex: Inteligência Artificial / Estruturas de Dados" value={subjectName} onChange={(e) => setSubjectName(e.target.value)} style={inputStyle} />
                  <button type="submit" className="px-4 py-2 rounded-lg text-xs font-medium text-white shrink-0" style={{ backgroundColor: 'var(--accent)' }}>
                    Adicionar disciplina
                  </button>
                </div>
                {subjects.length === 0 ? (
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Nenhuma disciplina cadastrada ainda.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {subjects.map((s) => (
                      <span key={s.id} className="text-xs px-2.5 py-1 rounded-full" style={{ border: '1px solid var(--border-subtle)' }}>
                        {s.name} · média ≥ {s.passingGrade}
                      </span>
                    ))}
                  </div>
                )}
              </form>

              <div className="p-4 space-y-3" style={cardStyle}>
                <h2 className="text-sm font-semibold">Revisão Espaçada (SM-2 Determinístico)</h2>
                {cards[0] && (
                  <div className="space-y-3">
                    <p className="text-sm font-medium">{cards[0].front}</p>
                    {showCardBack ? (
                      <p className="text-xs p-3 rounded-lg" style={{ backgroundColor: 'var(--bg-app)', color: 'var(--text-secondary)' }}>
                        {cards[0].back}
                      </p>
                    ) : (
                      <button type="button" onClick={() => setShowCardBack(true)} className="text-xs underline">
                        Mostrar resposta
                      </button>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={() => handleReviewCard(cards[0].id, 1)} className="px-3 py-1.5 rounded-lg text-xs" style={{ border: '1px solid var(--border-subtle)' }}>Errei (1)</button>
                      <button type="button" onClick={() => handleReviewCard(cards[0].id, 4)} className="px-3 py-1.5 rounded-lg text-xs" style={{ border: '1px solid var(--border-subtle)' }}>Bom (4)</button>
                      <button type="button" onClick={() => handleReviewCard(cards[0].id, 5)} className="px-3 py-1.5 rounded-lg text-xs text-white" style={{ backgroundColor: 'var(--accent)' }}>Fácil (5)</button>
                    </div>
                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      Repetições: {cards[0].repetitions} · Próximo intervalo: {cards[0].intervalDays}d · Ease: {cards[0].easeFactor}
                    </p>
                  </div>
                )}
              </div>
            </section>
          )}

          {tab === 'dev' && (
            <section aria-label="META Dev" className="space-y-4">
              <div className="p-4 flex items-center justify-between gap-3" style={cardStyle}>
                <div>
                  <h2 className="text-sm font-semibold">Status GitHub</h2>
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    Indisponível (token não autenticado). Nenhuma atividade ou commit é simulado.
                  </p>
                </div>
                <span className="text-xs px-2.5 py-1 rounded-full" style={{ border: '1px solid var(--border-subtle)' }}>
                  Indisponível
                </span>
              </div>

              <form onSubmit={handleAddProject} className="p-4 space-y-3" style={cardStyle}>
                <h2 className="text-sm font-semibold">Projetos de Software & AI Workspace</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input aria-label="Nome do projeto" placeholder="Nome do projeto" value={projName} onChange={(e) => setProjName(e.target.value)} style={inputStyle} />
                  <input aria-label="Stack tecnológica" placeholder="Stack (separada por vírgula)" value={projStack} onChange={(e) => setProjStack(e.target.value)} style={inputStyle} />
                </div>
                <button type="submit" className="px-3.5 py-2 rounded-lg text-xs font-medium text-white" style={{ backgroundColor: 'var(--accent)' }}>
                  Criar projeto
                </button>
              </form>

              <div className="p-4 space-y-2" style={cardStyle}>
                <h2 className="text-sm font-semibold">Projetos cadastrados ({projects.length})</h2>
                {projects.length === 0 ? (
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Nenhum projeto cadastrado ainda.</p>
                ) : (
                  <ul className="space-y-2">
                    {projects.map((p) => (
                      <li key={p.id} className="p-3 rounded-lg flex items-center justify-between gap-2 text-xs" style={{ backgroundColor: 'var(--bg-app)' }}>
                        <div>
                          <p className="font-medium">{p.name}</p>
                          <p style={{ color: 'var(--text-muted)' }}>{p.stack.join(' · ')}</p>
                        </div>
                        <span className="uppercase text-[10px] px-2 py-0.5 rounded" style={{ border: '1px solid var(--border-subtle)' }}>{p.status}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          )}

          {tab === 'business' && (
            <section aria-label="META Business" className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-4" style={cardStyle}>
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>MRR (BRL · sem setup fee)</p>
                  <p className="text-xl font-semibold mt-1" data-testid="business-mrr">{formatBrl(businessMrr.mrr)}</p>
                </div>
                <div className="p-4" style={cardStyle}>
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>ARR (BRL)</p>
                  <p className="text-xl font-semibold mt-1">{formatBrl(businessMrr.arr)}</p>
                </div>
                <div className="p-4" style={cardStyle}>
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Setup Fees (não recorrente)</p>
                  <p className="text-xl font-semibold mt-1">{formatBrl(businessMrr.setup)}</p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <form onSubmit={handleAddLead} className="p-4 space-y-2.5" style={cardStyle}>
                  <h2 className="text-sm font-semibold">CRM Pessoal — Novo Lead</h2>
                  <input aria-label="Nome do lead" placeholder="Nome do contato" value={leadName} onChange={(e) => setLeadName(e.target.value)} style={inputStyle} />
                  <input aria-label="Empresa" placeholder="Empresa (opcional)" value={leadCompany} onChange={(e) => setLeadCompany(e.target.value)} style={inputStyle} />
                  <input aria-label="Valor estimado" placeholder="Valor estimado em R$" value={leadValue} onChange={(e) => setLeadValue(e.target.value)} style={inputStyle} />
                  <button type="submit" className="px-3.5 py-2 rounded-lg text-xs font-medium text-white" style={{ backgroundColor: 'var(--accent)' }}>
                    Adicionar lead
                  </button>
                  {leads.length > 0 && (
                    <ul className="pt-2 space-y-1.5 text-xs">
                      {leads.map((l) => (
                        <li key={l.id} className="flex justify-between">
                          <span>{l.name}{l.company ? ` (${l.company})` : ''}</span>
                          <span>{formatBrl(l.estimatedValueCents)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </form>

                <form onSubmit={handleAddSub} className="p-4 space-y-2.5" style={cardStyle}>
                  <h2 className="text-sm font-semibold">Receita Recorrente — Nova Assinatura</h2>
                  <input aria-label="Cliente" placeholder="Cliente" value={subClient} onChange={(e) => setSubClient(e.target.value)} style={inputStyle} />
                  <input aria-label="Mensalidade" placeholder="Mensalidade MRR (R$)" value={subMonthly} onChange={(e) => setSubMonthly(e.target.value)} style={inputStyle} />
                  <input aria-label="Setup fee" placeholder="Setup fee único (R$, opcional)" value={subSetup} onChange={(e) => setSubSetup(e.target.value)} style={inputStyle} />
                  <button type="submit" className="px-3.5 py-2 rounded-lg text-xs font-medium text-white" style={{ backgroundColor: 'var(--accent)' }}>
                    Adicionar assinatura
                  </button>
                </form>
              </div>
            </section>
          )}

          {tab === 'integrations' && (
            <section aria-label="Integration Hub e MCP 3.0" className="space-y-3">
              <div className="p-4" style={cardStyle}>
                <h2 className="text-sm font-semibold">Integration Hub (9 conectores)</h2>
                <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
                  Estados reais e honestos — nenhum conector sem credencial válida é exibido como conectado.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {connectors.map((c) => (
                  <div key={c.id} className="p-3.5 space-y-1.5" style={cardStyle}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium">{c.name}</span>
                      <span className="text-[11px] px-2 py-0.5 rounded-full" style={{ border: '1px solid var(--border-subtle)' }}>
                        {c.status}
                      </span>
                    </div>
                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{c.platformNote}</p>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </main>
    </div>
  );
};
