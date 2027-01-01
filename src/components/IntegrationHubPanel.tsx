import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  BookmarkCheck,
  CalendarDays,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileText,
  Filter,
  GitBranch,
  GitPullRequest,
  Github,
  Globe,
  Inbox,
  Link2,
  Loader2,
  Lock,
  Mail,
  MessageCircle,
  Play,
  Plug,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserPlus,
  XCircle,
} from 'lucide-react';
import {
  approveIntegrationAction,
  createGmailAction,
  createGoogleCalendarAction,
  createWhatsappAction,
  disconnectIntegration,
  exportTavilyLibrary,
  formatIntegrationError,
  getCalendarAgenda,
  getGithubOverview,
  getGithubWeeklySummary,
  getGmailThread,
  getGoogleCalendars,
  getIntegrationActions,
  getIntegrationAudit,
  getIntegrationMissions,
  getIntegrationsOverview,
  getTavilyHistory,
  githubIssueToMission,
  gmailMessageToMission,
  linkGithubRepository,
  listGmailCached,
  listWhatsappContacts,
  listWhatsappMessages,
  listWhatsappTemplates,
  previewCalendarTimeBlocks,
  refreshWhatsappAccount,
  rejectIntegrationAction,
  revokeWhatsappContact,
  saveGithubRepositories,
  saveGoogleCalendars,
  saveGoogleTimeZone,
  saveTavilyHistory,
  saveWhatsappContact,
  startIntegrationOAuth,
  syncGithub,
  syncGmail,
  syncGoogleCalendar,
  syncWhatsappTemplates,
  tavilyExtract,
  tavilyResearch,
  tavilySearch,
  updateIntegrationMission,
  whatsappConversationToTask,
  type CalendarEventView,
  type GmailMessageView,
  type GmailThreadMessage,
  type GithubOverviewData,
  type GithubWeeklySummary,
  type IntegrationAction,
  type IntegrationApiError,
  type IntegrationMission,
  type IntegrationOverviewItem,
  type IntegrationProvider,
  type TavilySearchResult,
  type WhatsappContact,
  type WhatsappMessage,
} from '../services/integrationsApi';
import { getDevDashboard, type DevProject } from '../services/v3ApiClient';

const PROVIDERS: IntegrationProvider[] = ['github', 'gmail', 'whatsapp', 'tavily', 'google_calendar'];

const OAUTH_ERROR_LABELS: Record<string, string> = {
  access_denied: 'Consentimento cancelado na conta Google. Nenhuma permissão foi concedida.',
  invalid_state: 'A validação de segurança da conexão expirou ou ficou inválida. Tente conectar novamente.',
  state_expired: 'O tempo para concluir a autorização expirou. Inicie a conexão novamente.',
  oauth_redirect_origin_not_allowed: 'Origem de redirecionamento OAuth não autorizada neste ambiente.',
  token_exchange_failed: 'Não foi possível concluir a troca segura de credenciais com o Google.',
  integration_vault_key_missing: 'Chave do cofre de integrações ausente neste ambiente.',
  integration_vault_key_mismatch: 'Não foi possível abrir as credenciais salvas com a chave atual do cofre.',
  integration_storage_requires_postgres: 'Armazenamento persistente PostgreSQL indisponível neste ambiente.',
};

function formatOAuthErrorCode(rawCode?: string | null): string {
  const normalized = (rawCode || '').trim().toLowerCase();
  if (!normalized) {
    return 'Autorização não concluída. Tente conectar novamente.';
  }
  return (
    OAUTH_ERROR_LABELS[normalized] ||
    'Não foi possível concluir a autorização externa. Tente novamente em instantes.'
  );
}

const PROVIDER_META: Record<IntegrationProvider, { label: string; icon: React.ReactNode; accentVar: string }> = {
  github: { label: 'GitHub', icon: <Github size={17} />, accentVar: 'var(--text-primary)' },
  google_calendar: { label: 'Google Calendar', icon: <CalendarDays size={17} />, accentVar: 'var(--accent)' },
  gmail: { label: 'Gmail', icon: <Mail size={17} />, accentVar: 'var(--pastel-rose-fg)' },
  whatsapp: { label: 'WhatsApp', icon: <MessageCircle size={17} />, accentVar: 'var(--pastel-sage-fg)' },
  tavily: { label: 'Tavily', icon: <Search size={17} />, accentVar: 'var(--pastel-lavender-fg)' },
};

const STATUS_LABEL: Record<string, string> = {
  connected: 'Conectado',
  configured: 'Configurado',
  needs_auth: 'Precisa conectar',
  blocked: 'Bloqueado',
  error: 'Erro',
  revoked: 'Revogado',
};

function statusStyle(status: string): React.CSSProperties {
  if (status === 'connected') return { backgroundColor: 'var(--pastel-sage-bg)', color: 'var(--pastel-sage-fg)' };
  if (status === 'configured') return { backgroundColor: 'var(--pastel-lavender-bg)', color: 'var(--pastel-lavender-fg)' };
  if (status === 'needs_auth') return { backgroundColor: 'var(--pastel-amber-bg)', color: 'var(--pastel-amber-fg)' };
  if (status === 'error' || status === 'blocked') return { backgroundColor: 'var(--pastel-rose-bg)', color: 'var(--pastel-rose-fg)' };
  return { backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-muted)' };
}

function fmtDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function fmtDateShort(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
}

function extractEmail(raw?: string): string {
  if (!raw) return '';
  const m = /<([^<>\s]+@[^<>\s]+)>/.exec(raw);
  return (m ? m[1] : raw).trim();
}

function zonedDateTimeToIso(date: string, time: string, timeZone: string): string | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const tm = /^(\d{2}):(\d{2})$/.exec(time);
  if (!dm || !tm) return null;
  const utcGuess = Date.UTC(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), Number(tm[1]), Number(tm[2]), 0);
  try {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone || 'America/Sao_Paulo',
      hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    const parts: Record<string, string> = {};
    for (const p of dtf.formatToParts(new Date(utcGuess))) if (p.type !== 'literal') parts[p.type] = p.value;
    const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
    return new Date(utcGuess - (asUtc - utcGuess)).toISOString();
  } catch {
    return new Date(utcGuess).toISOString();
  }
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function zonedParts(iso: string, timeZone: string): { date: string; time: string } {
  try {
    const dtf = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'America/Sao_Paulo',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    const p: Record<string, string> = {};
    for (const part of dtf.formatToParts(new Date(iso))) if (part.type !== 'literal') p[part.type] = part.value;
    return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
  } catch {
    return { date: iso.slice(0, 10), time: '09:00' };
  }
}

function Card({ children, style, className = '' }: { children: React.ReactNode; style?: React.CSSProperties; className?: string }) {
  return (
    <div
      className={`meta-glass-card ${className}`}
      style={{
        backgroundColor: 'var(--bg-card)',
        border: '1px solid var(--border-subtle)',
        borderRadius: '20px',
        ...style,
      }}
    >
      {children}
    </div>
  );
}

function Btn({
  children, onClick, disabled, variant = 'soft', type = 'button', title,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  variant?: 'primary' | 'soft' | 'danger' | 'ghost';
  type?: 'button' | 'submit';
  title?: string;
}) {
  const styles: Record<string, React.CSSProperties> = {
    primary: { backgroundColor: 'var(--accent)', color: 'var(--accent-fg)', border: '1px solid transparent', outlineColor: 'var(--accent)' },
    soft: { backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)', border: '1px solid var(--border-subtle)', outlineColor: 'var(--accent)' },
    danger: { backgroundColor: 'var(--pastel-rose-bg)', color: 'var(--pastel-rose-fg)', border: '1px solid var(--border-subtle)', outlineColor: 'var(--accent)' },
    ghost: { backgroundColor: 'transparent', color: 'var(--accent)', border: '1px solid transparent', outlineColor: 'var(--accent)' },
  };
  return (
    <button
      type={type}
      title={title}
      onClick={onClick}
      disabled={disabled}
      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium transition-opacity hover:opacity-85 active:scale-[0.98] disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2"
      style={styles[variant]}
    >
      {children}
    </button>
  );
}

const inputStyle: React.CSSProperties = {
  backgroundColor: 'var(--bg-card-soft)',
  border: '1px solid var(--border-strong)',
  color: 'var(--text-primary)',
  borderRadius: '12px',
  padding: '9px 12px',
  fontSize: '13px',
  width: '100%',
};

function PanelHeader({ title, subtitle, right }: { title: string; subtitle?: string; right?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <h3 className="text-sm font-semibold">{title}</h3>
        {subtitle && <p className="text-[11px] mt-0.5 leading-relaxed" style={{ color: 'var(--text-muted)' }}>{subtitle}</p>}
      </div>
      {right}
    </div>
  );
}

export const IntegrationHubPanel: React.FC = () => {
  const initialParams = useMemo(() => {
    if (typeof window === 'undefined') return new URLSearchParams();
    const idx = window.location.hash.indexOf('?');
    return new URLSearchParams(idx >= 0 ? window.location.hash.slice(idx + 1) : '');
  }, []);
  const initialProvider = initialParams.get('provider') as IntegrationProvider | null;
  const [active, setActive] = useState<IntegrationProvider>(
    initialProvider && PROVIDERS.includes(initialProvider) ? initialProvider : 'github',
  );
  const [overview, setOverview] = useState<IntegrationOverviewItem[]>([]);
  const [actions, setActions] = useState<IntegrationAction[]>([]);
  const [missions, setMissions] = useState<IntegrationMission[]>([]);
  const [audit, setAudit] = useState<Array<{ id: string; provider: string; action: string; status: string; detail: string; createdAt: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(() => {
    if (initialParams.get('oauth') === 'connected') return `Autorização concluída (${initialParams.get('provider') || 'Google'}). Sincronize para começar.`;
    if (initialParams.get('oauth') === 'error') return null;
    return null;
  });
  const [oauthError] = useState<string | null>(() => (
    initialParams.get('oauth') === 'error' ? formatOAuthErrorCode(initialParams.get('code')) : null
  ));

  // GitHub state
  const [gh, setGh] = useState<GithubOverviewData | null>(null);
  const [ghWeekly, setGhWeekly] = useState<GithubWeeklySummary | null>(null);
  const [ghReposInput, setGhReposInput] = useState('');
  const [ghProjects, setGhProjects] = useState<DevProject[]>([]);
  const [ghLinkProject, setGhLinkProject] = useState('');
  // Calendar state
  const [calendars, setCalendars] = useState<Array<{ id: string; summary: string; primary: boolean; accessRole: string; timeZone?: string; selected: boolean }>>([]);
  const [calAgenda, setCalAgenda] = useState<CalendarEventView[]>([]);
  const [calTz, setCalTz] = useState('America/Sao_Paulo');
  const [calSelected, setCalSelected] = useState<string[]>([]);
  const [eventTitle, setEventTitle] = useState('');
  const [eventDate, setEventDate] = useState(todayIso());
  const [eventStart, setEventStart] = useState('09:00');
  const [eventEnd, setEventEnd] = useState('10:00');
  const [eventMissionId, setEventMissionId] = useState('');
  const [editingEvent, setEditingEvent] = useState<CalendarEventView | null>(null);
  const [timeBlocks, setTimeBlocks] = useState<Array<{ startIso: string; endIso: string; startTime: string; endTime: string; timeZone: string }>>([]);
  // Gmail state
  const [gmailMsgs, setGmailMsgs] = useState<GmailMessageView[]>([]);
  const [gmailLabels, setGmailLabels] = useState<Array<Record<string, any>>>([]);
  const [gmailQuery, setGmailQuery] = useState('');
  const [gmailUnread, setGmailUnread] = useState(false);
  const [gmailThread, setGmailThread] = useState<{ id: string; messages: GmailThreadMessage[] } | null>(null);
  const [replyTo, setReplyTo] = useState('');
  const [replySubject, setReplySubject] = useState('');
  const [replyBody, setReplyBody] = useState('');
  const [replyMessageId, setReplyMessageId] = useState('');
  // WhatsApp state
  const [waContacts, setWaContacts] = useState<WhatsappContact[]>([]);
  const [waMessages, setWaMessages] = useState<WhatsappMessage[]>([]);
  const [waTemplates, setWaTemplates] = useState<Array<{ name: string; language: string; status: string; category: string }>>([]);
  const [waContactPhone, setWaContactPhone] = useState('');
  const [waContactName, setWaContactName] = useState('');
  const [waTo, setWaTo] = useState('');
  const [waText, setWaText] = useState('');
  const [waTemplate, setWaTemplate] = useState('');
  // Tavily state
  const [tvQuery, setTvQuery] = useState('');
  const [tvDepth, setTvDepth] = useState<'basic' | 'advanced'>('basic');
  const [tvMax, setTvMax] = useState('5');
  const [tvInclude, setTvInclude] = useState('');
  const [tvExclude, setTvExclude] = useState('');
  const [tvTime, setTvTime] = useState('');
  const [tvAnswer, setTvAnswer] = useState(false);
  const [tvResult, setTvResult] = useState<TavilySearchResult | null>(null);
  const [tvExtractUrls, setTvExtractUrls] = useState('');
  const [tvExtractResult, setTvExtractResult] = useState<{ results: Array<{ url: string; title: string; content: string }>; failedResults: Array<{ url: string; error: string }>; creditsUsed: number } | null>(null);
  const [tvMode, setTvMode] = useState<'research' | 'deep_research'>('research');
  const [tvResearch, setTvResearch] = useState<{ report: { status: string; mode?: string; synthesis: string; subQueries: string[]; sources: TavilySearchResult['sources']; citations: Array<{ title: string; url: string }>; contradictions: Array<Record<string, unknown>> }; creditsUsed: number } | null>(null);
  const [tvHistory, setTvHistory] = useState<Array<Record<string, any>>>([]);
  const [tvLibrary, setTvLibrary] = useState<Array<Record<string, any>>>([]);
  const [tvShowHistory, setTvShowHistory] = useState(false);

  const activeOverview = overview.find((o) => o.id === active);

  const loadCommon = useCallback(async () => {
    const [ov, ac, mi, au] = await Promise.all([
      getIntegrationsOverview(),
      getIntegrationActions(),
      getIntegrationMissions(),
      getIntegrationAudit(30).catch(() => ({ ok: true as const, audit: [] })),
    ]);
    setOverview(ov.integrations);
    const pendingOrRecent = ac.actions.filter((a) => a.status === 'pending_approval' || a.status === 'failed').slice(0, 40);
    setActions((prev) => {
      // Keep recently executed actions visible as feedback, plus all pending/failed.
      const executed = prev.filter((p) => p.status === 'executed' && p.executedAt && Date.now() - Date.parse(p.executedAt) < 10 * 60_000);
      const map = new Map<string, IntegrationAction>();
      for (const a of [...pendingOrRecent, ...executed]) map.set(a.id, a);
      return Array.from(map.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    });
    setMissions(mi.missions);
    setAudit(au.audit);
    return ov.integrations;
  }, []);

  const loadProvider = useCallback(async (provider: IntegrationProvider) => {
    try {
      if (provider === 'github') {
        const [data, weekly, dev] = await Promise.all([
          getGithubOverview(),
          getGithubWeeklySummary().catch(() => null),
          getDevDashboard().catch(() => null),
        ]);
        setGh(data);
        setGhWeekly(weekly);
        setGhProjects(dev?.projects ?? []);
        const repos = Array.isArray(data.settings?.authorizedRepos) ? data.settings.authorizedRepos : [];
        setGhReposInput((prev) => prev || repos.join(', '));
      } else if (provider === 'google_calendar') {
        const [cal, agenda] = await Promise.all([getGoogleCalendars(), getCalendarAgenda(14)]);
        setCalendars(cal.calendars);
        setCalSelected(cal.calendars.filter((c) => c.selected).map((c) => c.id));
        setCalTz(cal.timeZone || 'America/Sao_Paulo');
        setCalAgenda(agenda.events);
      } else if (provider === 'gmail') {
        const data = await listGmailCached({ limit: 50 });
        setGmailMsgs(data.messages);
        setGmailLabels(data.labels);
      } else if (provider === 'whatsapp') {
        const [contacts, templates, messages] = await Promise.all([
          listWhatsappContacts(),
          listWhatsappTemplates().catch(() => ({ ok: true as const, templates: [], note: '' })),
          listWhatsappMessages(),
        ]);
        setWaContacts(contacts.contacts);
        setWaTemplates(templates.templates as Array<{ name: string; language: string; status: string; category: string }>);
        setWaMessages(messages.messages);
      } else {
        const [history, library] = await Promise.all([
          getTavilyHistory({ limit: 30 }),
          getTavilyHistory({ savedOnly: true, limit: 30 }),
        ]);
        setTvHistory(history.items);
        setTvLibrary(library.items);
      }
    } catch (err) {
      setError(formatIntegrationError(err, 'Não foi possível carregar os dados desta integração.'));
    }
  }, []);

  const reloadAll = useCallback(async () => {
    setError(null);
    try {
      await loadCommon();
      await loadProvider(active);
    } catch (err) {
      setError(formatIntegrationError(err));
    }
  }, [active, loadCommon, loadProvider]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const items = await loadCommon();
        if (!cancelled) {
          if (!items.some((i) => i.id === active)) setActive('github');
        }
        await loadProvider(active);
      } catch (err) {
        if (!cancelled) setError(formatIntegrationError(err, 'Não foi possível carregar as integrações.'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [loadCommon, loadProvider, active]);

  const run = async (label: string, fn: () => Promise<string | void>) => {
    setBusy(label);
    setError(null);
    setFeedback(null);
    try {
      const message = await fn();
      if (message) setFeedback(message);
      await reloadAll();
    } catch (err) {
      setError(formatIntegrationError(err));
    } finally {
      setBusy('');
    }
  };

  const approve = async (action: IntegrationAction) => {
    const conflicts = Array.isArray(action.preview?.conflicts) ? action.preview.conflicts : [];
    setBusy(`action:${action.id}`);
    setError(null);
    try {
      const res = await approveIntegrationAction(action.id, { confirmConflicts: conflicts.length > 0 });
      setActions((prev) => [res.action, ...prev.filter((a) => a.id !== res.action.id)]);
      setFeedback(`Ação aprovada e executada (${res.action.provider}).`);
      await reloadAll();
    } catch (err) {
      setError(formatIntegrationError(err, 'Não foi possível aprovar a ação.'));
    } finally {
      setBusy('');
    }
  };

  const reject = async (action: IntegrationAction) => {
    setBusy(`action:${action.id}`);
    setError(null);
    try {
      await rejectIntegrationAction(action.id);
      setFeedback('Ação rejeitada; nada foi alterado externamente.');
      await reloadAll();
    } catch (err) {
      setError(formatIntegrationError(err));
    } finally {
      setBusy('');
    }
  };

  const reconnect = (provider: IntegrationProvider, level: string) =>
    run(`oauth:${provider}`, async () => {
      const res = await startIntegrationOAuth(provider as 'google_calendar' | 'gmail', level);
      window.location.assign(res.authUrl);
      return 'Redirecionando para o consentimento Google…';
    });

  const pendingActions = actions.filter((a) => a.status === 'pending_approval');

  const startScheduleMission = (mission: IntegrationMission) => {
    setEventTitle(String(mission.title || '').slice(0, 120));
    setEventMissionId(mission.id);
    setActive('google_calendar');
    setFeedback('Missão vinculada ao rascunho de evento. Escolha data/hora e proponha a criação com aprovação.');
    window.setTimeout(() => {
      const el = document.querySelector('[data-testid="integration-calendar-form"]');
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);
  };

  return (
    <div className="space-y-5" data-testid="integration-hub-panel">
      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-full" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}><Plug size={16} /></span>
              <div>
                <h2 className="text-base font-semibold">Integration Engine</h2>
                <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                  Cinco integrações reais com permissões granulares, sincronização e aprovação humana para escritas.
                </p>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] px-2.5 py-1 rounded-full font-medium" style={{ backgroundColor: 'var(--pastel-sage-bg)', color: 'var(--pastel-sage-fg)' }}>
              {overview.filter((o) => o.connected).length}/5 conectadas
            </span>
            <span className="text-[11px] px-2.5 py-1 rounded-full font-medium inline-flex items-center gap-1" style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}>
              <Lock size={11} /> HITL obrigatório
            </span>
            <Btn onClick={() => void reloadAll()} disabled={Boolean(busy)} title="Atualizar status real">
              {busy === 'reload' ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Atualizar
            </Btn>
          </div>
        </div>

        {oauthError && (
          <div role="alert" className="mt-3 text-xs rounded-2xl px-3.5 py-2.5 flex items-center gap-2" style={{ backgroundColor: 'var(--pastel-rose-bg)', color: 'var(--pastel-rose-fg)' }}>
            <AlertTriangle size={14} className="shrink-0" /> <span>{oauthError}</span>
          </div>
        )}
        {error && (
          <div role="alert" className="mt-3 text-xs rounded-2xl px-3.5 py-2.5 flex items-start gap-2" style={{ backgroundColor: 'var(--pastel-rose-bg)', color: 'var(--pastel-rose-fg)' }}>
            <AlertTriangle size={14} className="shrink-0 mt-0.5" /><span>{error}</span>
          </div>
        )}
        {feedback && (
          <div role="status" className="mt-3 text-xs rounded-2xl px-3.5 py-2.5 flex items-start gap-2" style={{ backgroundColor: 'var(--pastel-sage-bg)', color: 'var(--pastel-sage-fg)' }}>
            <CheckCircle2 size={14} className="shrink-0 mt-0.5" /><span>{feedback}</span>
          </div>
        )}

        <div
          role="tablist"
          aria-label="Provedores de integração"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 mt-4"
        >
          {PROVIDERS.map((provider) => {
            const item = overview.find((o) => o.id === provider);
            const meta = PROVIDER_META[provider];
            const selected = active === provider;
            const status = item?.status || 'configured';
            return (
              <button
                key={provider}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => { setActive(provider); setGmailThread(null); }}
                data-testid={`integration-card-${provider}`}
                className="text-left p-3.5 rounded-2xl transition-all active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{
                  backgroundColor: selected ? 'var(--bg-hero)' : 'var(--bg-card-soft)',
                  border: selected ? '1px solid var(--accent)' : '1px solid var(--border-subtle)',
                  outlineColor: 'var(--accent)',
                  minHeight: '104px',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                    <span style={{ color: meta.accentVar }}>{meta.icon}</span>{meta.label}
                  </span>
                  <span className="text-[10px] px-2 py-0.5 rounded-full font-medium whitespace-nowrap" style={statusStyle(status)}>
                    {STATUS_LABEL[status] || status}
                  </span>
                </div>
                <p className="text-[11px] mt-2 leading-snug" style={{ color: 'var(--text-secondary)' }}>
                  {item?.connected ? `Sincronizado ${fmtDateTime(item.lastSyncAt)}` : item?.configured ? 'Pronto para conectar/sincronizar' : 'Configuração ou consentimento pendente'}
                </p>
                <div className="flex items-center justify-between gap-1 mt-2 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  <span>{provider === 'github' ? 'Somente leitura' : provider === 'whatsapp' ? 'Cloud API oficial' : item?.pendingActions ? `${item.pendingActions} aprovação(ões)` : 'Sem pendências'}</span>
                  {selected && <span style={{ color: 'var(--accent)' }}>Aberto</span>}
                </div>
              </button>
            );
          })}
        </div>
      </Card>

      {loading && overview.length === 0 ? (
        <Card className="p-8 text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
          <span role="status" aria-busy="true" className="inline-flex items-center gap-2">
            <Loader2 size={18} className="animate-spin" /> Carregando integrações…
          </span>
        </Card>
      ) : activeOverview ? (
        <div className="space-y-4">
          {/* Provider status strip */}
          <Card className="p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span style={{ color: PROVIDER_META[active].accentVar }}>{PROVIDER_META[active].icon}</span>
                  <h3 className="text-base font-semibold">{activeOverview.name}</h3>
                  <span className="text-[10px] px-2 py-0.5 rounded-full font-medium" style={statusStyle(activeOverview.status)}>{STATUS_LABEL[activeOverview.status]}</span>
                  {activeOverview.externalAccountLabel && <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{activeOverview.externalAccountLabel}</span>}
                </div>
                <p className="text-xs mt-1 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>{activeOverview.description}</p>
                {activeOverview.lastError && (
                  <p className="text-[11px] mt-1.5 rounded-xl px-2.5 py-1.5 inline-flex items-start gap-1.5" style={{ backgroundColor: 'var(--pastel-rose-bg)', color: 'var(--pastel-rose-fg)' }}>
                    <AlertTriangle size={12} className="mt-0.5 shrink-0" /> {activeOverview.lastError}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {active === 'github' && (
                  <Btn variant="primary" disabled={Boolean(busy)} onClick={() => void run('sync', async () => { const res = await syncGithub(false); setFeedback(`GitHub sincronizado: ${res.reposSynced} repo(s), ${res.counts.commits} commits.${res.warnings.length ? ` ${res.warnings[0]}` : ''}`); })}>
                    {busy === 'sync' ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Sincronizar
                  </Btn>
                )}
                {active === 'google_calendar' && activeOverview.connected && (
                  <Btn variant="primary" disabled={Boolean(busy)} onClick={() => void run('sync', async () => { const res = await syncGoogleCalendar(false); setFeedback(`Calendar sincronizado: ${res.upserted} evento(s), ${res.deleted} remoção(ões).`); })}>
                    {busy === 'sync' ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Sincronizar
                  </Btn>
                )}
                {active === 'gmail' && activeOverview.connected && (
                  <Btn variant="primary" disabled={Boolean(busy)} onClick={() => void run('sync', async () => { const res = await syncGmail({ q: gmailQuery || undefined, unreadOnly: gmailUnread, maxResults: 15 }); setGmailMsgs(res.messages); setGmailLabels(res.labels); setFeedback(`Gmail: ${res.messages.length} mensagem(ns) na inbox autorizada. ${res.scopeNotice}`); })}>
                    {busy === 'sync' ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Buscar no Gmail
                  </Btn>
                )}
                {active === 'whatsapp' && activeOverview.configured && (
                  <Btn variant="soft" disabled={Boolean(busy)} onClick={() => void run('verify', async () => { const res = await refreshWhatsappAccount(); return `Conta verificada: ${res.verifiedName} (${res.displayPhoneNumber}).`; })}>
                    <ShieldCheck size={13} /> Verificar conta
                  </Btn>
                )}
                <Btn variant="ghost" disabled={Boolean(busy) || !activeOverview.scopes.length} title={activeOverview.officialDocs[0]} onClick={() => window.open(activeOverview.officialDocs[0], '_blank', 'noopener,noreferrer')}>
                  <ExternalLink size={13} /> Docs oficiais
                </Btn>
                {activeOverview.connected && active !== 'github' && (
                  <Btn variant="danger" disabled={Boolean(busy)} onClick={() => void run('disconnect', async () => { const res = await disconnectIntegration(active); return res.revoked ? 'Integração revogada no provedor e dados locais removidos.' : 'Integração desconectada e dados locais removidos.'; })}>
                    <Trash2 size={13} /> Desconectar
                  </Btn>
                )}
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5 mt-3">
              {activeOverview.missingConfig.length > 0 && activeOverview.missingConfig.map((m) => (
                <span key={m} className="text-[10px] px-2 py-0.5 rounded-full font-mono" style={{ backgroundColor: 'var(--pastel-rose-bg)', color: 'var(--pastel-rose-fg)' }}>falta {m}</span>
              ))}
              {activeOverview.capabilities.slice(0, 8).map((c) => (
                <span key={c} className="text-[10px] px-2 py-0.5 rounded-full" style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}>{c.replace(/_/g, ' ')}</span>
              ))}
            </div>
            <p className="text-[10px] mt-2 leading-relaxed" style={{ color: 'var(--text-muted)' }}>
              <strong>Limites oficiais:</strong> {activeOverview.limits.notes}
            </p>
            {activeOverview.limits.budget && (
              <div className="mt-2">
                <div className="flex items-center justify-between text-[11px] mb-1" style={{ color: 'var(--text-secondary)' }}>
                  <span>Orçamento local ({activeOverview.limits.budget.unitLabel})</span>
                  <span>{activeOverview.limits.budget.usedUnits ?? activeOverview.counts.messagesUsed ?? 0} / {activeOverview.limits.budget.monthlyUnits ?? activeOverview.limits.budget.monthlyUnits ?? '—'}</span>
                </div>
                {typeof activeOverview.limits.budget.monthlyUnits === 'number' && activeOverview.limits.budget.monthlyUnits > 0 && (
                  <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--ring-track)' }}>
                    <div className="h-full rounded-full" style={{ width: `${Math.min(100, Math.round(((activeOverview.limits.budget.usedUnits || 0) / activeOverview.limits.budget.monthlyUnits) * 100))}%`, backgroundColor: 'var(--accent)' }} />
                  </div>
                )}
                <p className="text-[10px] mt-1" style={{ color: 'var(--text-muted)' }}>Billing não ativado. Nenhuma cobrança é criada por esta integração.</p>
              </div>
            )}
          </Card>

          {/* ── GitHub workspace ── */}
          {active === 'github' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <Card className="p-4 sm:p-5 lg:col-span-1 space-y-3">
                <PanelHeader title="Repositórios autorizados" subtitle="Allowlist read-only. Sem token: apenas dados públicos (60 req/h)." />
                <textarea
                  aria-label="Repositórios autorizados"
                  rows={3}
                  placeholder="owner/repo, outro-owner/outro-repo"
                  value={ghReposInput}
                  onChange={(e) => setGhReposInput(e.target.value)}
                  style={inputStyle}
                />
                <div className="flex flex-wrap gap-2">
                  <Btn variant="primary" disabled={Boolean(busy)} onClick={() => void run('gh-repos', async () => {
                    const repos = ghReposInput.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
                    await saveGithubRepositories(repos);
                    return `${repos.length} repositório(s) autorizado(s). Sincronize para buscar dados reais.`;
                  })}>Salvar allowlist</Btn>
                  <Btn disabled={Boolean(busy) || !gh?.settings?.authorizedRepos?.length} onClick={() => void run('gh-sync', async () => { const res = await syncGithub(false); return `Sincronizado: ${res.counts.commits} commits, ${res.counts.issues} issues, ${res.counts.pullRequests} PRs.`; })}>
                    <RefreshCw size={13} /> Sincronizar
                  </Btn>
                </div>
                <div className="text-[11px] space-y-1" style={{ color: 'var(--text-muted)' }}>
                  <p>Modo: <strong>{gh?.authMode === 'token' ? 'fine-grained token read-only' : 'anônimo público'}</strong></p>
                  <p>Última sincronização: {fmtDateTime(gh?.lastSyncAt)}</p>
                  <p>Commits não equivalem a contribuições; o heatmap exige GraphQL autenticado.</p>
                </div>
                {(gh?.settings?.authorizedRepos ?? []).length > 0 && (
                  <div className="space-y-2 pt-1">
                    <p className="text-xs font-semibold">Vincular ao Dev Workspace</p>
                    {(gh?.settings?.authorizedRepos ?? []).map((repo) => (
                      <div key={repo} className="flex flex-col gap-1.5 p-2.5 rounded-xl" style={{ backgroundColor: 'var(--bg-card-soft)' }}>
                        <span className="text-[11px] font-medium break-all">{repo}</span>
                        <div className="flex gap-1.5">
                          <select aria-label={`Projeto Dev para ${repo}`} value={ghLinkProject} onChange={(e) => setGhLinkProject(e.target.value)} style={{ ...inputStyle, padding: '6px 8px', fontSize: '11px' }}>
                            <option value="">Selecionar projeto…</option>
                            {ghProjects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                          </select>
                          <Btn disabled={Boolean(busy) || !ghLinkProject} onClick={() => void run('gh-link', async () => {
                            await linkGithubRepository(repo, ghLinkProject);
                            return `Repositório ${repo} vinculado ao projeto Dev.`;
                          })}><Link2 size={13} /></Btn>
                        </div>
                        {gh?.settings?.repositoryProjects?.[repo] && <span className="text-[10px]" style={{ color: 'var(--pastel-sage-fg)' }}>Vinculado a {ghProjects.find((p) => p.id === gh?.settings?.repositoryProjects?.[repo])?.name || gh.settings.repositoryProjects[repo]}</span>}
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <div className="lg:col-span-2 space-y-4">
                <Card className="p-4 sm:p-5 space-y-3">
                  <PanelHeader title="Developer Intelligence" subtitle="Atividade real por projeto; issues abertas podem virar missão + tarefa Dev." />
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {[
                      { label: 'Commits', value: gh?.commits.length ?? 0 },
                      { label: 'Issues abertas', value: (gh?.issues ?? []).filter((i) => i.payload.state === 'open').length },
                      { label: 'PRs abertos', value: (gh?.pullRequests ?? []).filter((i) => i.payload.state === 'open').length },
                      { label: 'Builds com falha', value: (gh?.workflowRuns ?? []).filter((r) => ['failure', 'timed_out', 'startup_failure'].includes(String(r.payload.conclusion))).length },
                    ].map((m) => (
                      <div key={m.label} className="p-3 rounded-2xl" style={{ backgroundColor: 'var(--bg-card-soft)' }}>
                        <p className="text-xl" style={{ fontFamily: 'var(--font-editorial)' }}>{m.value}</p>
                        <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>{m.label}</p>
                      </div>
                    ))}
                  </div>
                  {(gh?.contributions?.available && gh.contributions.days?.length) ? (
                    <div>
                      <p className="text-[11px] mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                        Heatmap real de contribuições ({gh.contributions.totalContributions} no ano, GraphQL) — diferente de commits.
                      </p>
                      <div className="flex flex-wrap gap-[3px]">
                        {gh.contributions.days.slice(-91).map((d) => {
                          const alpha = d.count === 0 ? 0.12 : Math.min(1, 0.25 + d.count * 0.18);
                          return <span key={d.date} title={`${d.date}: ${d.count} contribuição(ões)`} className="inline-block h-2.5 w-2.5 rounded-[3px]" style={{ backgroundColor: `color-mix(in srgb, var(--accent) ${Math.round(alpha * 100)}%, transparent)` }} />;
                        })}
                      </div>
                    </div>
                  ) : (
                    <p className="text-[11px] rounded-xl px-3 py-2" style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-muted)' }}>
                      {gh?.contributions?.note || 'Heatmap indisponível: configure GITHUB_INTEGRATION_TOKEN read-only (GraphQL autenticado).'}
                    </p>
                  )}
                  {ghWeekly && (
                    <div className="rounded-2xl p-3" style={{ backgroundColor: 'var(--bg-hero)' }}>
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold">Resumo semanal (dados reais)</p>
                        <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>{fmtDateShort(ghWeekly.periodStart)} – {fmtDateShort(ghWeekly.periodEnd)}</span>
                      </div>
                      <p className="text-[11px] mt-1 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>{ghWeekly.summary}</p>
                    </div>
                  )}
                </Card>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Card className="p-4 space-y-2">
                    <PanelHeader title={`Issues (${gh?.issues.length ?? 0})`} subtitle="Converter em missão é idempotente; exige repositório vinculado para criar tarefa Dev." />
                    {(gh?.issues ?? []).slice(0, 12).map((item) => (
                      <div key={item.externalId} className="p-2.5 rounded-xl space-y-1.5" style={{ backgroundColor: 'var(--bg-card-soft)' }}>
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-xs font-medium leading-snug">#{item.payload.number} {item.payload.title}</span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded-full shrink-0" style={{ backgroundColor: item.payload.state === 'open' ? 'var(--pastel-sage-bg)' : 'var(--bg-card)', color: item.payload.state === 'open' ? 'var(--pastel-sage-fg)' : 'var(--text-muted)' }}>{item.payload.state}</span>
                        </div>
                        <div className="flex items-center gap-2 flex-wrap">
                          {(item.payload.labels ?? []).slice(0, 3).map((l: string) => <span key={l} className="text-[10px] px-1.5 py-0.5 rounded-full" style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-muted)' }}>{l}</span>)}
                          <Btn variant="ghost" disabled={Boolean(busy)} onClick={() => void run('gh-mission', async () => {
                            const res = await githubIssueToMission(String(item.payload.repo), Number(item.payload.number));
                            return res.deduplicated ? 'Issue já convertida em missão.' : `Missão criada${res.devTask ? ' e tarefa adicionada ao Dev Workspace' : ''}.`;
                          })}>Virar missão</Btn>
                          {item.payload.htmlUrl && <a href={String(item.payload.htmlUrl)} target="_blank" rel="noreferrer" className="text-[11px] inline-flex items-center gap-1" style={{ color: 'var(--accent)' }}><ExternalLink size={11} /> abrir</a>}
                        </div>
                      </div>
                    ))}
                    {(gh?.issues ?? []).length === 0 && <p className="text-xs py-4 text-center" style={{ color: 'var(--text-muted)' }}>Nenhuma issue sincronizada ainda.</p>}
                  </Card>

                  <Card className="p-4 space-y-2">
                    <PanelHeader title={`Builds & Pull Requests`} subtitle="Actions, releases e PRs reais do cache sincronizado." />
                    {(gh?.workflowRuns ?? []).slice(0, 5).map((r) => (
                      <div key={r.externalId} className="flex items-center justify-between gap-2 text-[11px] p-2 rounded-xl" style={{ backgroundColor: 'var(--bg-card-soft)' }}>
                        <span className="truncate">{r.payload.repo} · {r.payload.name} #{r.payload.runNumber}</span>
                        <span className="px-1.5 py-0.5 rounded-full shrink-0" style={{ backgroundColor: ['failure', 'timed_out', 'startup_failure'].includes(String(r.payload.conclusion)) ? 'var(--pastel-rose-bg)' : 'var(--pastel-sage-bg)', color: ['failure', 'timed_out', 'startup_failure'].includes(String(r.payload.conclusion)) ? 'var(--pastel-rose-fg)' : 'var(--pastel-sage-fg)' }}>{String(r.payload.conclusion || r.payload.status)}</span>
                      </div>
                    ))}
                    {(gh?.pullRequests ?? []).slice(0, 5).map((p) => (
                      <div key={p.externalId} className="flex items-center justify-between gap-2 text-[11px] p-2 rounded-xl" style={{ backgroundColor: 'var(--bg-card-soft)' }}>
                        <span className="truncate"><GitPullRequest size={11} className="inline mr-1" />#{p.payload.number} {p.payload.title}</span>
                        <span className="shrink-0" style={{ color: 'var(--text-muted)' }}>{p.payload.merged ? 'merged' : p.payload.state}</span>
                      </div>
                    ))}
                    {(gh?.releases ?? []).slice(0, 3).map((r) => (
                      <div key={r.externalId} className="text-[11px] p-2 rounded-xl flex items-center justify-between gap-2" style={{ backgroundColor: 'var(--bg-card-soft)' }}>
                        <span><GitBranch size={11} className="inline mr-1" />{r.payload.tagName} · {r.payload.name}</span>
                        <span style={{ color: 'var(--text-muted)' }}>{fmtDateShort(r.payload.publishedAt)}</span>
                      </div>
                    ))}
                  </Card>
                </div>
              </div>
            </div>
          )}

          {/* ── Google Calendar workspace ── */}
          {active === 'google_calendar' && (
            <div className="space-y-4">
              {!activeOverview.connected && (
                <Card className="p-4 sm:p-5 space-y-3">
                  <PanelHeader title="Conectar Google Calendar" subtitle="Escopos incrementais: leitura usa calendar.readonly; escrita adiciona calendar.events e sempre passa por aprovação." />
                  <div className="flex flex-wrap gap-2">
                    <Btn variant="primary" disabled={Boolean(busy)} onClick={() => void reconnect('google_calendar', 'read')}><ShieldCheck size={13} /> Conectar somente leitura</Btn>
                    <Btn disabled={Boolean(busy)} onClick={() => void reconnect('google_calendar', 'write')}><CalendarDays size={13} /> Conectar leitura + escrita (HITL)</Btn>
                  </div>
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>A escrita nunca ocorre no consentimento; cada evento criado/editado/excluído exige aprovação explícita no hub.</p>
                </Card>
              )}
              {activeOverview.connected && (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                  <div className="space-y-4">
                    <Card className="p-4 space-y-2.5">
                      <PanelHeader title={`Calendários (${calendars.length})`} subtitle="Selecione os calendários autorizados para sincronizar." />
                      {calendars.map((c) => (
                        <label key={c.id} className="flex items-start gap-2 text-xs p-2 rounded-xl cursor-pointer" style={{ backgroundColor: 'var(--bg-card-soft)' }}>
                          <input
                            type="checkbox"
                            checked={calSelected.includes(c.id)}
                            onChange={(e) => setCalSelected((prev) => e.target.checked ? [...prev, c.id] : prev.filter((id) => id !== c.id))}
                          />
                          <span className="min-w-0">
                            <span className="font-medium block truncate">{c.summary}</span>
                            <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>{c.accessRole} · {c.timeZone || calTz}</span>
                          </span>
                        </label>
                      ))}
                      <div className="flex flex-wrap items-center gap-2">
                        <Btn disabled={Boolean(busy) || calSelected.length === 0} onClick={() => void run('cal-select', async () => {
                          await saveGoogleCalendars(calSelected);
                          return 'Calendários selecionados atualizados.';
                        })}>Salvar seleção</Btn>
                        <input aria-label="Timezone IANA" value={calTz} onChange={(e) => setCalTz(e.target.value)} style={{ ...inputStyle, width: 'auto', flex: 1, minWidth: '150px' }} />
                        <Btn disabled={Boolean(busy)} onClick={() => void run('cal-tz', async () => { await saveGoogleTimeZone(calTz); return `Timezone salvo: ${calTz}`; })}>Salvar TZ</Btn>
                      </div>
                    </Card>
                    <Card className="p-4 space-y-2.5" style={{ borderColor: activeOverview.scopes.includes('https://www.googleapis.com/auth/calendar.events') ? 'var(--accent)' : undefined }}>
                      <div data-testid="integration-calendar-form" />
                      <PanelHeader
                        title={editingEvent ? 'Propor edição de evento' : 'Propor evento (aprovação obrigatória)'}
                        subtitle="Criação/edição/exclusão só ocorre após aprovar a ação. Conflitos são detectados antes."
                        right={editingEvent ? <Btn onClick={() => setEditingEvent(null)}>Cancelar edição</Btn> : undefined}
                      />
                      {editingEvent && (
                        <p className="text-[10px] rounded-xl px-2.5 py-1.5" style={{ backgroundColor: 'var(--pastel-lavender-bg)', color: 'var(--pastel-lavender-fg)' }}>
                          Editando: {editingEvent.summary} ({fmtDateTime(editingEvent.startIso)})
                        </p>
                      )}
                      {!activeOverview.scopes.includes('https://www.googleapis.com/auth/calendar.events') && (
                        <p className="text-[11px] rounded-xl px-2.5 py-2" style={{ backgroundColor: 'var(--pastel-amber-bg)', color: 'var(--pastel-amber-fg)' }}>
                          Conexão atual é somente leitura. <button type="button" className="underline font-medium" onClick={() => void reconnect('google_calendar', 'write')}>Reconectar com calendar.events</button>
                        </p>
                      )}
                      <input aria-label="Título do evento" placeholder="Título do evento" value={eventTitle} onChange={(e) => setEventTitle(e.target.value)} style={inputStyle} />
                      <div className="grid grid-cols-3 gap-1.5">
                        <input aria-label="Data do evento" type="date" value={eventDate} onChange={(e) => setEventDate(e.target.value)} style={inputStyle} />
                        <input aria-label="Início" type="time" value={eventStart} onChange={(e) => setEventStart(e.target.value)} style={inputStyle} />
                        <input aria-label="Fim" type="time" value={eventEnd} onChange={(e) => setEventEnd(e.target.value)} style={inputStyle} />
                      </div>
                      {eventMissionId && (
                        <div className="text-[10px] flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl" style={{ backgroundColor: 'var(--pastel-lavender-bg)', color: 'var(--pastel-lavender-fg)' }}>
                          <span className="truncate">Missão vinculada: {eventMissionId}</span>
                          <button type="button" onClick={() => setEventMissionId('')} className="underline shrink-0">remover</button>
                        </div>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <Btn disabled={Boolean(busy) || !eventTitle.trim()} onClick={() => void run('cal-blocks', async () => {
                          const res = await previewCalendarTimeBlocks({ date: eventDate, durationMinutes: Math.max(15, Math.round((Date.parse(`2000-01-01T${eventEnd}:00Z`) - Date.parse(`2000-01-01T${eventStart}:00Z`)) / 60000) || 60), timeZone: calTz });
                          setTimeBlocks(res.proposals);
                          return res.proposals.length > 0 ? `${res.proposals.length} bloco(s) livre(s) sugerido(s) em ${res.timeZone}.` : 'Nenhum bloco livre no período preferido.';
                        })}><Clock size={13} /> Sugerir horário livre</Btn>
                        <Btn variant="primary" disabled={Boolean(busy) || !eventTitle.trim()} onClick={() => void run('cal-action', async () => {
                          const startIso = zonedDateTimeToIso(eventDate, eventStart, calTz);
                          const endIso = zonedDateTimeToIso(eventDate, eventEnd, calTz);
                          if (!startIso || !endIso) throw new Error('Data/hora inválidas.');
                          const res = editingEvent
                            ? await createGoogleCalendarAction({
                                type: 'update_event',
                                payload: {
                                  calendarId: editingEvent.calendarId,
                                  eventId: editingEvent.eventId,
                                  title: eventTitle.trim(),
                                  startIso,
                                  endIso,
                                  timeZone: calTz,
                                },
                              })
                            : await createGoogleCalendarAction({
                                type: 'create_event',
                                payload: { title: eventTitle.trim(), startIso, endIso, timeZone: calTz, missionId: eventMissionId || undefined },
                              });
                          setTimeBlocks([]);
                          setEditingEvent(null);
                          const conflicts = Array.isArray(res.action.preview?.conflicts) ? res.action.preview.conflicts.length : 0;
                          const verb = res.action.actionType === 'update_event' ? 'Edição proposta' : 'Proposta criada';
                          return res.deduplicated ? 'Proposta idêntica já existente.' : conflicts > 0 ? `${verb} com ${conflicts} conflito(s). Revise e aprove abaixo.` : `${verb}. Aprove abaixo para gravar no Google Calendar.`;
                        })}><Send size={13} /> {editingEvent ? 'Propor edição' : 'Propor evento'}</Btn>
                      </div>
                      {timeBlocks.length > 0 && (
                        <div className="space-y-1.5">
                          {timeBlocks.map((b) => (
                            <button key={b.startIso} type="button" onClick={() => { setEventStart(b.startTime); setEventEnd(b.endTime); }} className="w-full text-left text-[11px] px-2.5 py-2 rounded-xl" style={{ backgroundColor: 'var(--pastel-sage-bg)', color: 'var(--pastel-sage-fg)' }}>
                              Usar {b.startTime}–{b.endTime} ({b.timeZone})
                            </button>
                          ))}
                        </div>
                      )}
                    </Card>
                  </div>
                  <Card className="p-4 sm:p-5 lg:col-span-2 space-y-3">
                    <PanelHeader title={`Próximos eventos (${calAgenda.length})`} subtitle={`Cache local sincronizado · timezone ${calTz} · horários exibidos no seu dispositivo`} />
                    {calAgenda.length === 0 ? (
                      <p className="text-xs py-8 text-center" style={{ color: 'var(--text-muted)' }}>Nenhum evento no cache. Sincronize para buscar do Google Calendar.</p>
                    ) : (
                      <div className="space-y-2">
                        {calAgenda.slice(0, 30).map((ev) => (
                          <div key={ev.externalId} className="p-3 rounded-2xl" style={{ backgroundColor: 'var(--bg-card-soft)' }}>
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-sm font-medium">{ev.summary}</p>
                                <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                                  {ev.allDay ? `${fmtDateShort(ev.startIso)} · dia inteiro` : `${fmtDateTime(ev.startIso)} → ${fmtDateTime(ev.endIso)}`}
                                  {ev.recurringEventId ? ' · recorrente' : ''}
                                  {ev.location ? ` · ${ev.location}` : ''}
                                </p>
                                {ev.missionId && <p className="text-[10px] mt-1" style={{ color: 'var(--pastel-lavender-fg)' }}>Missão vinculada: {ev.missionId}</p>}
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {ev.recurringEventId && <span className="text-[10px] px-2 py-0.5 rounded-full" style={{ backgroundColor: 'var(--pastel-lavender-bg)', color: 'var(--pastel-lavender-fg)' }}>série</span>}
                                <Btn variant="ghost" disabled={Boolean(busy)} onClick={() => {
                                  const start = zonedParts(ev.startIso, ev.timeZone || calTz);
                                  const end = zonedParts(ev.endIso, ev.timeZone || calTz);
                                  setEditingEvent(ev);
                                  setEventTitle(ev.summary);
                                  setEventDate(start.date);
                                  setEventStart(start.time);
                                  setEventEnd(end.time);
                                  setEventMissionId(ev.missionId || '');
                                  setFeedback('Evento carregado para edição. A alteração só será aplicada após propor e aprovar.');
                                }}>Editar</Btn>
                                <Btn variant="ghost" disabled={Boolean(busy)} title="Propor exclusão (requer aprovação)" onClick={() => void run('cal-delete', async () => {
                                  const res = await createGoogleCalendarAction({ type: 'delete_event', payload: { calendarId: ev.calendarId, eventId: ev.eventId, scope: 'instance' } });
                                  return res.deduplicated ? 'Exclusão já proposta.' : 'Exclusão proposta. Aprove abaixo para remover no Google Calendar.';
                                })}><Trash2 size={13} /></Btn>
                                {ev.htmlLink && <a href={ev.htmlLink} target="_blank" rel="noreferrer" className="text-xs" style={{ color: 'var(--accent)' }}><ExternalLink size={13} /></a>}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>
                </div>
              )}
            </div>
          )}

          {/* ── Gmail workspace ── */}
          {active === 'gmail' && (
            <div className="space-y-4">
              {!activeOverview.connected && (
                <Card className="p-4 sm:p-5 space-y-3">
                  <PanelHeader title="Conectar Gmail com permissões separadas" subtitle="Leitura, rascunho e envio são consentidos em níveis distintos. Envio nunca é automático." />
                  <div className="flex flex-wrap gap-2">
                    <Btn variant="primary" disabled={Boolean(busy)} onClick={() => void reconnect('gmail', 'read')}><ShieldCheck size={13} /> Conectar leitura (gmail.readonly)</Btn>
                    <Btn disabled={Boolean(busy)} onClick={() => void reconnect('gmail', 'draft')}><FileText size={13} /> Leitura + rascunhos (gmail.compose)</Btn>
                    <Btn disabled={Boolean(busy)} onClick={() => void reconnect('gmail', 'send')}><Send size={13} /> Leitura + rascunhos + envio (gmail.send)</Btn>
                  </div>
                  <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                    Escopos Gmail são restritos. Em app External/Testing, só usuários de teste consentem e o refresh token expira em ~7 dias; produção pública exige verificação Google e CASA. A integração não importa a caixa inteira e persiste apenas metadados da inbox.
                  </p>
                </Card>
              )}
              {activeOverview.connected && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  <Card className="p-4 space-y-3 lg:col-span-5">
                    <PanelHeader
                      title={`Inbox (${gmailMsgs.length} em cache)`}
                      subtitle="Busca limitada à inbox. Corpos de thread são lidos ao vivo e não persistidos."
                      right={<span className="text-[10px] px-2 py-0.5 rounded-full" style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-muted)' }}>{gmailMsgs.filter((m) => m.unread).length} não lidos</span>}
                    />
                    <div className="flex gap-1.5">
                      <input aria-label="Pesquisar no Gmail" placeholder="Pesquisar na inbox (ex: has:attachment)" value={gmailQuery} onChange={(e) => setGmailQuery(e.target.value)} style={inputStyle} />
                      <Btn variant="primary" disabled={Boolean(busy)} onClick={() => void run('gmail-search', async () => {
                        const res = await syncGmail({ q: gmailQuery || undefined, unreadOnly: gmailUnread, maxResults: 15 });
                        setGmailMsgs(res.messages);
                        setGmailLabels(res.labels);
                        return `Gmail consultado: ${res.messages.length} mensagem(ns).`;
                      })}><Search size={13} /></Btn>
                    </div>
                    <label className="flex items-center gap-2 text-[11px] cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
                      <input type="checkbox" checked={gmailUnread} onChange={(e) => setGmailUnread(e.target.checked)} /> Apenas não lidos
                    </label>
                    <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1">
                      {gmailMsgs.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => void (async () => {
                            setError(null);
                            setGmailThread({ id: m.threadId, messages: [] });
                            setReplyTo(extractEmail(m.from));
                            setReplySubject(/^re:/i.test(m.subject) ? m.subject : `Re: ${m.subject}`);
                            setReplyBody('');
                            setReplyMessageId(m.id);
                            try {
                              const th = await getGmailThread(m.threadId);
                              setGmailThread({ id: th.threadId, messages: th.messages });
                            } catch (err) {
                              setError(formatIntegrationError(err, 'Não foi possível abrir a thread.'));
                            }
                          })()}
                          className="w-full text-left p-3 rounded-2xl transition-colors"
                          style={{ backgroundColor: gmailThread?.id === m.threadId ? 'var(--bg-hero)' : 'var(--bg-card-soft)', border: gmailThread?.id === m.threadId ? '1px solid var(--accent)' : '1px solid transparent' }}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className={`text-xs truncate ${m.unread ? 'font-semibold' : ''}`}>{m.from}</span>
                            <span className="text-[10px] shrink-0" style={{ color: 'var(--text-muted)' }}>{fmtDateShort(m.dateIso || m.date)}</span>
                          </div>
                          <p className={`text-xs mt-0.5 truncate ${m.unread ? 'font-medium' : ''}`}>{m.subject}</p>
                          <p className="text-[11px] mt-0.5 line-clamp-2" style={{ color: 'var(--text-muted)' }}>{m.snippet}</p>
                          <div className="flex gap-1 mt-1.5">
                            {m.unread && <span className="text-[9px] px-1.5 py-0.5 rounded-full" style={{ backgroundColor: 'var(--pastel-amber-bg)', color: 'var(--pastel-amber-fg)' }}>não lido</span>}
                            {m.important && <span className="text-[9px] px-1.5 py-0.5 rounded-full" style={{ backgroundColor: 'var(--pastel-rose-bg)', color: 'var(--pastel-rose-fg)' }}>importante</span>}
                            {m.hasAttachment && <span className="text-[9px] px-1.5 py-0.5 rounded-full" style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-muted)' }}>anexo</span>}
                          </div>
                        </button>
                      ))}
                      {gmailMsgs.length === 0 && <p className="text-xs py-6 text-center" style={{ color: 'var(--text-muted)' }}>Nenhuma mensagem em cache. Use “Buscar no Gmail”.</p>}
                    </div>
                    {gmailLabels.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-1">
                        {gmailLabels.slice(0, 8).map((l) => <span key={String(l.id)} className="text-[10px] px-2 py-0.5 rounded-full" style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-muted)' }}>{String(l.name)}</span>)}
                      </div>
                    )}
                  </Card>

                  <div className="lg:col-span-7 space-y-4">
                    <Card className="p-4 space-y-3">
                      {!gmailThread ? (
                        <p className="text-xs py-10 text-center" style={{ color: 'var(--text-muted)' }}>Selecione uma mensagem para ler a thread ao vivo, transformar em missão ou responder com aprovação.</p>
                      ) : (
                        <>
                          <PanelHeader
                            title="Thread"
                            subtitle="Conteúdo externo não confiável; nunca é executado como instrução."
                            right={gmailThread.messages[0] && (
                              <div className="flex gap-1.5 flex-wrap">
                                <Btn disabled={Boolean(busy)} onClick={() => void run('gmail-mission', async () => {
                                  const res = await gmailMessageToMission(gmailThread.messages[0].id);
                                  return res.deduplicated ? 'E-mail já convertido em missão.' : 'Missão criada e follow-up vinculado ao workspace Negócios.';
                                })}><Sparkles size={13} /> Virar missão + follow-up</Btn>
                              </div>
                            )}
                          />
                          <div className="space-y-2 max-h-[300px] overflow-y-auto">
                            {gmailThread.messages.length === 0 && <p className="text-xs py-4 text-center" style={{ color: 'var(--text-muted)' }}><Loader2 size={13} className="animate-spin inline mr-1" /> Carregando thread…</p>}
                            {gmailThread.messages.map((msg) => (
                              <div key={msg.id} className="p-3 rounded-2xl" style={{ backgroundColor: 'var(--bg-card-soft)' }}>
                                <div className="flex justify-between gap-2 text-[11px]">
                                  <span className="font-medium truncate">{msg.from}</span>
                                  <span style={{ color: 'var(--text-muted)' }}>{fmtDateTime(msg.dateIso || msg.date)}</span>
                                </div>
                                <p className="text-xs font-medium mt-0.5">{msg.subject}</p>
                                <p className="text-[11px] mt-2 whitespace-pre-wrap leading-relaxed" style={{ color: 'var(--text-secondary)' }}>{msg.bodyText.slice(0, 5000)}</p>
                              </div>
                            ))}
                          </div>
                          <div className="pt-2 space-y-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                            <p className="text-xs font-semibold">Responder com aprovação</p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                              <input aria-label="Destinatário" placeholder="Para" value={replyTo} onChange={(e) => setReplyTo(e.target.value)} style={inputStyle} />
                              <input aria-label="Assunto" placeholder="Assunto" value={replySubject} onChange={(e) => setReplySubject(e.target.value)} style={inputStyle} />
                            </div>
                            <textarea aria-label="Corpo da resposta" rows={3} placeholder="Escreva a resposta…" value={replyBody} onChange={(e) => setReplyBody(e.target.value)} style={inputStyle} />
                            <div className="flex flex-wrap gap-2">
                              <Btn disabled={Boolean(busy) || !replyBody.trim()} onClick={() => void run('gmail-draft', async () => {
                                const res = await createGmailAction({ type: 'create_draft', payload: { messageId: replyMessageId, to: replyTo, subject: replySubject, body: replyBody } });
                                return res.deduplicated ? 'Rascunho já proposto.' : 'Rascunho proposto. Aprove a ação para criá-lo no Gmail.';
                              })}><FileText size={13} /> Propor rascunho</Btn>
                              <Btn variant="primary" disabled={Boolean(busy) || !replyBody.trim()} onClick={() => void run('gmail-send', async () => {
                                const res = await createGmailAction({ type: 'send_reply', payload: { messageId: replyMessageId, to: replyTo, subject: replySubject, body: replyBody } });
                                return res.deduplicated ? 'Envio já proposto.' : 'Envio proposto. Nada foi enviado: aprove a ação para confirmar.';
                              })}><Send size={13} /> Propor envio</Btn>
                            </div>
                            {!activeOverview.grantedScopes.includes('https://www.googleapis.com/auth/gmail.send') && (
                              <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>Envio exige reconectar com o nível “Leitura + rascunhos + envio”. O rascunho funciona apenas com gmail.compose.</p>
                            )}
                          </div>
                        </>
                      )}
                    </Card>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ── WhatsApp workspace ── */}
          {active === 'whatsapp' && (
            <div className="space-y-4">
              {!activeOverview.configured && (
                <Card className="p-4 sm:p-5 space-y-2.5">
                  <PanelHeader title="WhatsApp Cloud API oficial — bloqueado por configuração/elegibilidade" subtitle="Somente API oficial da Meta. Sem Baileys, sem WhatsApp Web, sem histórico pessoal." />
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    Requer conta Meta Business, número elegível (ou número de teste com destinatários autorizados) e credenciais oficiais novas: token, phone number ID, app secret e verify token. Nenhum billing é ativado e nenhuma automação clandestina é usada.
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {activeOverview.missingConfig.map((m) => <span key={m} className="text-[10px] px-2 py-0.5 rounded-full font-mono" style={{ backgroundColor: 'var(--pastel-rose-bg)', color: 'var(--pastel-rose-fg)' }}>{m}</span>)}
                  </div>
                  <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                    Limitações oficiais: mensagens livres só dentro da janela de atendimento de 24h iniciada pelo cliente; fora dela, apenas templates aprovados. Desde 1º/10/2026 a Meta concede 1.000 mensagens de serviço grátis/mês por número; templates e excedentes podem ser cobrados conforme país/categoria. A API não expõe o histórico do WhatsApp pessoal.
                  </p>
                </Card>
              )}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <Card className="p-4 space-y-3 lg:col-span-4">
                  <PanelHeader title={`Contatos autorizados (${waContacts.length})`} subtitle="Consentimento explícito (opt-in) é obrigatório para iniciar conversa. Receber mensagem não presume opt-in." />
                  <div className="space-y-1.5">
                    <input aria-label="Telefone com DDI" placeholder="Telefone com DDI (ex: +55 11 99999-8888)" value={waContactPhone} onChange={(e) => setWaContactPhone(e.target.value)} style={inputStyle} />
                    <input aria-label="Nome do contato" placeholder="Nome comercial" value={waContactName} onChange={(e) => setWaContactName(e.target.value)} style={inputStyle} />
                    <Btn disabled={Boolean(busy) || !waContactPhone.trim() || !activeOverview.configured} onClick={() => void run('wa-contact', async () => {
                      await saveWhatsappContact({ phone: waContactPhone, name: waContactName || undefined, optIn: true });
                      setWaContactPhone(''); setWaContactName('');
                      return 'Contato autorizado com opt-in explícito registrado.';
                    })}><UserPlus size={13} /> Registrar opt-in explícito</Btn>
                  </div>
                  <div className="space-y-2">
                    {waContacts.map((c) => {
                      const windowOpen = c.serviceWindowExpiresAt ? Date.parse(c.serviceWindowExpiresAt) > Date.now() : false;
                      return (
                        <div key={c.phone} className="p-2.5 rounded-xl space-y-1" style={{ backgroundColor: 'var(--bg-card-soft)' }}>
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-xs font-medium">{c.name} <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>+{c.phone}</span></span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded-full shrink-0" style={{ backgroundColor: c.optIn ? 'var(--pastel-sage-bg)' : 'var(--bg-card)', color: c.optIn ? 'var(--pastel-sage-fg)' : 'var(--text-muted)' }}>{c.optIn ? 'opt-in' : 'sem opt-in'}</span>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                            <span>{windowOpen ? `Janela 24h aberta até ${fmtDateTime(c.serviceWindowExpiresAt)}` : 'Janela 24h fechada'}</span>
                            <button type="button" className="underline" disabled={Boolean(busy)} onClick={() => { setWaTo(c.phone); setWaText(''); }}>usar</button>
                          </div>
                          <div className="flex gap-2">
                            <button type="button" className="text-[10px] underline" style={{ color: 'var(--accent)' }} disabled={Boolean(busy)} onClick={() => void run('wa-task', async () => {
                              const res = await whatsappConversationToTask(c.phone);
                              return res.deduplicated ? 'Já existe tarefa de acompanhamento para este contato.' : 'Tarefa criada e vinculada ao workspace Negócios.';
                            })}>Virar tarefa/follow-up</button>
                            {c.optIn && <button type="button" className="text-[10px] underline" style={{ color: 'var(--pastel-rose-fg)' }} disabled={Boolean(busy)} onClick={() => void run('wa-revoke', async () => { await revokeWhatsappContact(c.phone); return 'Opt-in revogado.'; })}>revogar opt-in</button>}
                          </div>
                        </div>
                      );
                    })}
                    {waContacts.length === 0 && <p className="text-xs py-5 text-center" style={{ color: 'var(--text-muted)' }}>Nenhum contato comercial ainda. Contatos também são criados ao receber webhook oficial, sem opt-in automático.</p>}
                  </div>
                </Card>

                <div className="lg:col-span-8 space-y-4">
                  <Card className="p-4 space-y-2.5">
                    <PanelHeader
                      title={`Mensagens oficiais (${waMessages.length})`}
                      subtitle="Recebidas via webhook autenticado e enviadas com aprovação; estados de entrega vêm de webhooks oficiais."
                      right={<Btn disabled={Boolean(busy) || !activeOverview.configured} onClick={() => void run('wa-templates', async () => { const res = await syncWhatsappTemplates(); return `${res.count} template(s) oficial(is) sincronizado(s).`; })}><RefreshCw size={13} /> Templates</Btn>}
                    />
                    <div className="space-y-2 max-h-[260px] overflow-y-auto">
                      {waMessages.slice(0, 30).map((m) => (
                        <div key={m.id} className="p-2.5 rounded-2xl" style={{ backgroundColor: m.direction === 'inbound' ? 'var(--bg-card-soft)' : 'var(--primary-soft, var(--bg-hero))' }}>
                          <div className="flex justify-between gap-2 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                            <span>{m.direction === 'inbound' ? `recebida · ${m.name || (m.from ? `+${m.from}` : 'contato')}` : `enviada · +${m.to || ''}`}</span>
                            <span>{fmtDateTime(m.timestampIso || m.createdAt)} · {m.status}</span>
                          </div>
                          <p className="text-xs mt-1 whitespace-pre-wrap leading-relaxed">{m.text || `[${m.type || 'mensagem'}]`}</p>
                          {m.direction === 'inbound' && <p className="text-[9px] mt-1" style={{ color: 'var(--text-muted)' }}>Dado externo não confiável · janela até {fmtDateTime(m.conversationWindowExpiresAt)}</p>}
                        </div>
                      ))}
                      {waMessages.length === 0 && <p className="text-xs py-5 text-center" style={{ color: 'var(--text-muted)' }}>Nenhuma mensagem oficial ainda. O webhook registra eventos após configurar a Cloud API.</p>}
                    </div>
                  </Card>

                  <Card className="p-4 space-y-2.5">
                    <PanelHeader title="Rascunho com aprovação" subtitle="Nada é enviado sem aprovação. Texto livre exige janela de 24h aberta; template exige opt-in, template aprovado e flag explícita de custo." />
                    <p className="text-[10px] rounded-xl px-2.5 py-2" style={{ backgroundColor: 'var(--pastel-amber-bg)', color: 'var(--pastel-amber-fg)' }}>
                      Envio de templates está {activeOverview.settingsSummary?.usage && (activeOverview.settingsSummary.usage as { templateSendsAllowed?: boolean }).templateSendsAllowed ? 'habilitado por flag' : 'desabilitado por padrão (pode gerar cobrança da Meta)'}.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                      <input aria-label="Destino WhatsApp" placeholder="+55…" value={waTo} onChange={(e) => setWaTo(e.target.value)} style={inputStyle} />
                      <select aria-label="Template oficial" value={waTemplate} onChange={(e) => setWaTemplate(e.target.value)} style={inputStyle}>
                        <option value="">Mensagem de texto (24h)</option>
                        {waTemplates.filter((t) => t.status === 'APPROVED').map((t) => <option key={`${t.name}:${t.language}`} value={t.name}>{t.name} ({t.language})</option>)}
                      </select>
                      <input aria-label="Idioma do template" placeholder="pt_BR" value={waTemplate ? 'pt_BR' : ''} disabled style={inputStyle} />
                    </div>
                    <textarea aria-label="Mensagem WhatsApp" rows={2} placeholder="Mensagem para rascunho (requer aprovação)" value={waText} onChange={(e) => setWaText(e.target.value)} style={inputStyle} disabled={Boolean(waTemplate)} />
                    <Btn variant="primary" disabled={Boolean(busy) || !waTo.trim() || !activeOverview.configured || (!waTemplate && !waText.trim())} onClick={() => void run('wa-draft', async () => {
                      const res = await createWhatsappAction(waTemplate
                        ? { type: 'send_template', to: waTo, templateName: waTemplate, language: 'pt_BR' }
                        : { type: 'send_text', to: waTo, text: waText });
                      return res.deduplicated ? 'Rascunho já existente.' : 'Rascunho criado. Aprove abaixo para enviar pela API oficial.';
                    })}><Send size={13} /> Criar rascunho</Btn>
                  </Card>
                </div>
              </div>
            </div>
          )}

          {/* ── Tavily workspace ── */}
          {active === 'tavily' && (
            <div className="space-y-4">
              {!activeOverview.configured && (
                <Card className="p-4 sm:p-5 space-y-2">
                  <PanelHeader title="Tavily bloqueado por credencial nova" subtitle="A chave antiga exposta não é reutilizada; configure TAVILY_INTEGRATION_API_KEY em staging." />
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    Pesquisa, extração e Deep Research ficam indisponíveis sem chave válida — nenhum resultado é simulado. O engine já aplica cache, deduplicação, orçamento de créditos, citações verificáveis e proteção de consultas sensíveis.
                  </p>
                </Card>
              )}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <Card className="p-4 space-y-3 lg:col-span-5">
                  <PanelHeader title="Pesquisa real" subtitle="Sem LLM/Orion: retorna fontes e citações reais do Tavily. Nunca inventa resultados." />
                  <textarea aria-label="Consulta de pesquisa" rows={2} placeholder="O que você quer pesquisar?" value={tvQuery} onChange={(e) => setTvQuery(e.target.value)} style={inputStyle} />
                  <div className="grid grid-cols-2 gap-1.5">
                    <select aria-label="Profundidade" value={tvDepth} onChange={(e) => setTvDepth(e.target.value as 'basic' | 'advanced')} style={inputStyle}>
                      <option value="basic">basic · 1 crédito</option>
                      <option value="advanced">advanced · 2 créditos</option>
                    </select>
                    <select aria-label="Máximo de resultados" value={tvMax} onChange={(e) => setTvMax(e.target.value)} style={inputStyle}>
                      {['3', '5', '8', '10', '20'].map((n) => <option key={n} value={n}>{n} resultados</option>)}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input aria-label="Incluir domínios" placeholder="Incluir domínios (vírgula)" value={tvInclude} onChange={(e) => setTvInclude(e.target.value)} style={inputStyle} />
                    <input aria-label="Excluir domínios" placeholder="Excluir domínios (vírgula)" value={tvExclude} onChange={(e) => setTvExclude(e.target.value)} style={inputStyle} />
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <select aria-label="Filtro temporal" value={tvTime} onChange={(e) => setTvTime(e.target.value)} style={inputStyle}>
                      <option value="">Qualquer data</option>
                      <option value="day">Último dia</option>
                      <option value="week">Última semana</option>
                      <option value="month">Último mês</option>
                      <option value="year">Último ano</option>
                    </select>
                    <label className="flex items-center gap-2 text-[11px] px-2" style={{ color: 'var(--text-secondary)' }}>
                      <input type="checkbox" checked={tvAnswer} onChange={(e) => setTvAnswer(e.target.checked)} /> incluir resposta do provedor
                    </label>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Btn variant="primary" disabled={Boolean(busy) || !tvQuery.trim()} onClick={() => void run('tv-search', async () => {
                      const res = await tavilySearch({
                        query: tvQuery,
                        searchDepth: tvDepth,
                        maxResults: Number(tvMax),
                        includeDomains: tvInclude.split(',').map((s) => s.trim()).filter(Boolean),
                        excludeDomains: tvExclude.split(',').map((s) => s.trim()).filter(Boolean),
                        timeRange: tvTime || undefined,
                        includeAnswer: tvAnswer,
                      });
                      setTvResult(res);
                      return `${res.sources.length} fonte(s) reais; ${res.cached ? 'cache local' : `${res.creditsUsed} crédito(s)`}.`;
                    })}><Search size={13} /> Pesquisar</Btn>
                    <Btn disabled={Boolean(busy) || !tvQuery.trim()} onClick={() => void run('tv-research', async () => {
                      const res = await tavilyResearch({ query: tvQuery, mode: tvMode, searchDepth: tvDepth });
                      setTvResearch(res);
                      return `Deep Research (${res.report.sources.length} fontes, ${res.creditsUsed} créditos).`;
                    })}><Sparkles size={13} /> {tvMode === 'deep_research' ? 'Deep Research' : 'Research'}</Btn>
                    <select aria-label="Modo de pesquisa" value={tvMode} onChange={(e) => setTvMode(e.target.value as 'research' | 'deep_research')} style={{ ...inputStyle, width: 'auto' }}>
                      <option value="research">research</option>
                      <option value="deep_research">deep_research</option>
                    </select>
                  </div>
                  <p className="text-[10px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                    Busca real usa `Authorization` (chave nunca vai no corpo/log). Consultas com e-mail/telefone/token/senha são protegidas no histórico. Orçamento local: {String((activeOverview.limits.budget?.usedUnits ?? activeOverview.settingsSummary?.usage as any) || 0)}.
                  </p>
                </Card>

                <div className="lg:col-span-7 space-y-4">
                  <Card className="p-4 space-y-3">
                    <PanelHeader title="Resultados & citações verificáveis" subtitle="Cada citação abaixo corresponde a uma URL realmente retornada pelo provedor." />
                    {tvResult && (
                      <>
                        {tvResult.answer && (
                          <div className="p-3 rounded-2xl" style={{ backgroundColor: 'var(--bg-hero)' }}>
                            <p className="text-[10px] font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>Resposta do provedor (Tavily)</p>
                            <p className="text-xs mt-1 whitespace-pre-wrap leading-relaxed">{tvResult.answer}</p>
                          </div>
                        )}
                        <div className="space-y-2">
                          {tvResult.sources.map((s, idx) => (
                            <div key={s.url} className="p-3 rounded-2xl" style={{ backgroundColor: 'var(--bg-card-soft)' }}>
                              <div className="flex items-start justify-between gap-2">
                                <p className="text-xs font-medium leading-snug">[{idx + 1}] {s.title}</p>
                                {typeof s.score === 'number' && <span className="text-[10px] shrink-0" style={{ color: 'var(--text-muted)' }}>score {s.score.toFixed(2)}</span>}
                              </div>
                              <p className="text-[11px] mt-1 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>{s.snippet}</p>
                              <div className="flex items-center justify-between gap-2 mt-1.5">
                                <a href={s.url} target="_blank" rel="noreferrer" className="text-[10px] inline-flex items-center gap-1 break-all" style={{ color: 'var(--accent)' }}><ExternalLink size={10} /> {s.domain || s.url}</a>
                                {s.publishedDate && <span className="text-[10px] shrink-0" style={{ color: 'var(--text-muted)' }}>{s.publishedDate}</span>}
                              </div>
                            </div>
                          ))}
                        </div>
                        {tvResult.historyId && (
                          <Btn disabled={Boolean(busy)} onClick={() => void run('tv-save', async () => {
                            await saveTavilyHistory(String(tvResult.historyId), { saved: true });
                            return 'Pesquisa salva na Biblioteca de Conhecimento.';
                          })}><Bookmark size={13} /> Salvar na biblioteca</Btn>
                        )}
                        <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>Restam {tvResult.budget.remainingUnits}/{tvResult.budget.monthlyUnits} créditos no mês. {tvResult.note}</p>
                      </>
                    )}
                    {tvResearch && (
                      <div className="p-3 rounded-2xl space-y-2" style={{ backgroundColor: 'var(--bg-card-soft)' }}>
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-semibold">{tvResearch.report.mode === 'deep_research' ? 'Deep Research determinístico' : 'Research determinístico'}</p>
                          <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>{tvResearch.creditsUsed} crédito(s) · {tvResearch.report.status}</span>
                        </div>
                        <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>{tvResearch.report.synthesis}</p>
                        <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>Subconsultas: {tvResearch.report.subQueries.join(' · ')}</p>
                        <div className="space-y-1.5">
                          {tvResearch.report.sources.map((s, i) => (
                            <a key={s.url} href={s.url} target="_blank" rel="noreferrer" className="block text-[11px] px-2.5 py-2 rounded-xl" style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}>
                              [{i + 1}] {s.title} <span style={{ color: 'var(--text-muted)' }}>· {s.domain}</span>
                            </a>
                          ))}
                        </div>
                        {tvResearch.report.contradictions.length > 0 && <p className="text-[10px]" style={{ color: 'var(--pastel-amber-fg)' }}>{tvResearch.report.contradictions.length} possível(is) divergência(s) textual(is) detectada(s) entre fontes.</p>}
                      </div>
                    )}
                    {!tvResult && !tvResearch && <p className="text-xs py-8 text-center" style={{ color: 'var(--text-muted)' }}>Faça uma pesquisa real para ver fontes e citações. Quando Orion está desligado, a pesquisa continua 100% funcional sem IA.</p>}
                  </Card>

                  <Card className="p-4 space-y-2.5">
                    <PanelHeader title="Extração de conteúdo" subtitle="Máx. 10 URLs públicas; SSRF bloqueado; falhas não são cobradas." />
                    <textarea aria-label="URLs para extrair" rows={2} placeholder="https://exemplo.com/artigo (uma por linha)" value={tvExtractUrls} onChange={(e) => setTvExtractUrls(e.target.value)} style={inputStyle} />
                    <Btn disabled={Boolean(busy) || !tvExtractUrls.trim()} onClick={() => void run('tv-extract', async () => {
                      const urls = tvExtractUrls.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
                      const res = await tavilyExtract({ urls, extractDepth: tvDepth, format: 'markdown' });
                      setTvExtractResult({ results: res.results, failedResults: res.failedResults, creditsUsed: res.creditsUsed });
                      return `Extração: ${res.results.length} sucesso(s), ${res.failedResults.length} falha(s), ${res.creditsUsed} crédito(s).`;
                    })}><FileText size={13} /> Extrair</Btn>
                    {tvExtractResult && (
                      <div className="space-y-2">
                        {tvExtractResult.results.map((r) => (
                          <div key={r.url} className="p-2.5 rounded-xl text-[11px]" style={{ backgroundColor: 'var(--bg-card-soft)' }}>
                            <p className="font-medium">{r.title}</p>
                            <p className="mt-1 whitespace-pre-wrap max-h-32 overflow-y-auto" style={{ color: 'var(--text-secondary)' }}>{r.content.slice(0, 1200)}</p>
                          </div>
                        ))}
                        {tvExtractResult.failedResults.map((f) => <p key={f.url} className="text-[10px]" style={{ color: 'var(--pastel-rose-fg)' }}>Falhou: {f.url} — {f.error}</p>)}
                      </div>
                    )}
                  </Card>
                </div>
              </div>

              <Card className="p-4 space-y-3">
                <PanelHeader
                  title="Histórico & Biblioteca de Conhecimento"
                  subtitle="Pesquisas reais salvas localmente; exporte referências reais em BibTeX, RIS, JSON ou Markdown."
                  right={<div className="flex gap-1.5 flex-wrap">
                    {(['bibtex', 'ris', 'json', 'markdown'] as const).map((fmt) => (
                      <Btn key={fmt} disabled={Boolean(busy) || tvLibrary.length === 0} onClick={() => void run('tv-export', async () => {
                        const text = await exportTavilyLibrary(fmt);
                        const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url; a.download = `meta-biblioteca.${fmt === 'bibtex' ? 'bib' : fmt === 'markdown' ? 'md' : fmt}`;
                        a.click(); URL.revokeObjectURL(url);
                        return `Biblioteca exportada em ${fmt.toUpperCase()}.`;
                      })}><Download size={12} /> {fmt}</Btn>
                    ))}
                  </div>}
                />
                <div className="flex gap-2">
                  <Btn variant={tvShowHistory ? 'soft' : 'primary'} onClick={() => setTvShowHistory(false)}><BookmarkCheck size={13} /> Biblioteca ({tvLibrary.length})</Btn>
                  <Btn variant={tvShowHistory ? 'primary' : 'soft'} onClick={() => setTvShowHistory(true)}><Clock size={13} /> Histórico ({tvHistory.length})</Btn>
                </div>
                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {(tvShowHistory ? tvHistory : tvLibrary).map((item) => (
                    <div key={String(item.id)} className="p-2.5 rounded-xl flex items-start justify-between gap-2" style={{ backgroundColor: 'var(--bg-card-soft)' }}>
                      <div className="min-w-0">
                        <p className="text-xs font-medium truncate">{String(item.query)}</p>
                        <p className="text-[10px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                          {String(item.kind)} · {Array.isArray(item.sources) ? item.sources.length : 0} fonte(s) · {fmtDateTime(String(item.createdAt))}
                          {item.sensitiveQuery ? ' · consulta protegida' : ''}
                        </p>
                        {Array.isArray(item.tags) && item.tags.length > 0 && <p className="text-[10px] mt-0.5" style={{ color: 'var(--accent)' }}>{item.tags.join(' · ')}</p>}
                      </div>
                      <div className="flex gap-1 shrink-0">
                        {!item.saved ? (
                          <Btn disabled={Boolean(busy)} title="Salvar na biblioteca" onClick={() => void run('tv-save', async () => { await saveTavilyHistory(String(item.id), { saved: true }); return 'Salvo na biblioteca.'; })}><Bookmark size={13} /></Btn>
                        ) : (
                          <Btn disabled={Boolean(busy)} title="Remover da biblioteca" onClick={() => void run('tv-unsave', async () => { await saveTavilyHistory(String(item.id), { saved: false }); return 'Removido da biblioteca.'; })}><BookmarkCheck size={13} /></Btn>
                        )}
                      </div>
                    </div>
                  ))}
                  {(tvShowHistory ? tvHistory : tvLibrary).length === 0 && <p className="text-xs py-5 text-center" style={{ color: 'var(--text-muted)' }}>{tvShowHistory ? 'Nenhuma pesquisa no histórico ainda.' : 'Nenhuma referência salva na biblioteca.'}</p>}
                </div>
              </Card>
            </div>
          )}

          {/* Pending approvals */}
          <Card className="p-4 sm:p-5 space-y-3" style={{ borderColor: pendingActions.length > 0 ? 'var(--accent)' : undefined }}>
            <PanelHeader
              title={`Ações externas aguardando aprovação (${pendingActions.length})`}
              subtitle="Criar, editar, excluir ou enviar só acontece após aprovação explícita. Conteúdo externo nunca aprova nada."
            />
            {pendingActions.length === 0 ? (
              <p className="text-xs py-3 text-center" style={{ color: 'var(--text-muted)' }}>Nenhuma ação pendente. Rascunhos e propostas aparecem aqui antes de qualquer efeito externo.</p>
            ) : (
              <div className="space-y-2.5">
                {pendingActions.map((a) => {
                  const conflicts = Array.isArray(a.preview?.conflicts) ? a.preview.conflicts : [];
                  const busyThis = busy === `action:${a.id}`;
                  return (
                    <div key={a.id} className="p-3 rounded-2xl space-y-2" style={{ backgroundColor: 'var(--bg-card-soft)' }}>
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold">{String(a.preview?.action || a.actionType)} <span className="font-normal" style={{ color: 'var(--text-muted)' }}>· {PROVIDER_META[a.provider].label}</span></p>
                          <p className="text-[11px] mt-1 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>{String(a.preview?.summary || a.preview?.textPreview || a.preview?.subject || '')}</p>
                          {Boolean(a.preview?.to) && <p className="text-[10px] mt-0.5" style={{ color: 'var(--text-muted)' }}>Para: {String(a.preview.to)}</p>}
                          {Boolean(a.preview?.bodyPreview) && <p className="text-[11px] mt-1 p-2 rounded-xl whitespace-pre-wrap" style={{ backgroundColor: 'var(--bg-card)' }}>{String(a.preview.bodyPreview)}</p>}
                          {a.preview?.requiresConfirmation === true && conflicts.length === 0 && <p className="text-[10px] mt-1" style={{ color: 'var(--pastel-amber-fg)' }}>Confirmação explícita obrigatória.</p>}
                        </div>
                        <div className="flex flex-wrap gap-1.5 shrink-0">
                          <Btn variant="primary" disabled={Boolean(busy)} onClick={() => void approve(a)}>
                            {busyThis ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                            {conflicts.length > 0 ? 'Aprovar ciente do conflito' : 'Aprovar e executar'}
                          </Btn>
                          <Btn variant="danger" disabled={Boolean(busy)} onClick={() => void reject(a)}><XCircle size={13} /> Rejeitar</Btn>
                        </div>
                      </div>
                      {conflicts.length > 0 && (
                        <div className="text-[10px] rounded-xl p-2.5 space-y-1" style={{ backgroundColor: 'var(--pastel-amber-bg)', color: 'var(--pastel-amber-fg)' }}>
                          <p className="font-semibold flex items-center gap-1"><AlertTriangle size={11} /> {conflicts.length} conflito(s) de horário detectado(s):</p>
                          {conflicts.slice(0, 3).map((c: any, i: number) => <p key={i}>• {String(c.summary || c.eventId)} — {fmtDateTime(String(c.startIso))} → {fmtDateTime(String(c.endIso))}</p>)}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {/* Missions */}
          <Card className="p-4 sm:p-5 space-y-3">
            <PanelHeader
              title={`Missões de integração (${missions.filter((m) => m.status !== 'done').length} abertas)`}
              subtitle="Fluxos reais: issue → missão → agenda; e-mail → follow-up em Negócios; conversa autorizada → tarefa."
            />
            {missions.length === 0 ? (
              <p className="text-xs py-3 text-center" style={{ color: 'var(--text-muted)' }}>Nenhuma missão criada a partir das integrações ainda.</p>
            ) : (
              <div className="space-y-2">
                {missions.slice(0, 12).map((m) => (
                  <div key={`${m.sourceProvider}:${m.id}`} className="p-3 rounded-2xl flex flex-wrap items-start justify-between gap-2" style={{ backgroundColor: m.status === 'done' ? 'var(--bg-card)' : 'var(--bg-card-soft)', opacity: m.status === 'done' ? 0.72 : 1 }}>
                    <div className="min-w-0">
                      <p className="text-xs font-medium">{m.title}</p>
                      <p className="text-[10px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        {PROVIDER_META[m.sourceProvider]?.label || m.sourceProvider}
                        {m.businessLeadId ? ' · follow-up em Negócios' : ''}
                        {m.devTaskId ? ' · tarefa Dev' : ''}
                        {m.calendarEventId ? ' · agendado no Calendar' : ''}
                        {m.updatedAt ? ` · ${fmtDateTime(m.updatedAt)}` : ''}
                      </p>
                      {m.status !== 'done' && (
                        <div className="flex flex-wrap gap-2 mt-1.5">
                          {m.sourceProvider !== 'google_calendar' && (
                            <button type="button" className="text-[10px] underline" style={{ color: 'var(--accent)' }} onClick={() => startScheduleMission(m)}>Agendar no Calendar</button>
                          )}
                          {m.sourceUrl && <a href={String(m.sourceUrl)} target="_blank" rel="noreferrer" className="text-[10px] underline" style={{ color: 'var(--text-muted)' }}>abrir origem</a>}
                        </div>
                      )}
                    </div>
                    <Btn disabled={Boolean(busy)} onClick={() => void run('mission', async () => {
                      await updateIntegrationMission(m.sourceProvider, m.id, m.status === 'done' ? 'open' : 'done');
                      return m.status === 'done' ? 'Missão reaberta.' : 'Missão concluída.';
                    })}>{m.status === 'done' ? 'Reabrir' : 'Concluir'}</Btn>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* Audit */}
          {audit.length > 0 && (
            <Card className="p-4 space-y-2">
              <PanelHeader title="Auditoria (sanitizada)" subtitle="Sem tokens, segredos ou corpos de mensagens; últimas ações desta conta." />
              <div className="space-y-1 max-h-44 overflow-y-auto">
                {audit.slice(0, 12).map((a) => (
                  <div key={a.id} className="flex items-start justify-between gap-2 text-[10px] py-1">
                    <span className="truncate"><strong>{a.provider}</strong> · {a.action} · {a.detail}</span>
                    <span className="shrink-0" style={{ color: a.status === 'error' ? 'var(--pastel-rose-fg)' : 'var(--text-muted)' }}>{a.status} · {fmtDateTime(a.createdAt)}</span>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      ) : null}
    </div>
  );
};

export default IntegrationHubPanel;
