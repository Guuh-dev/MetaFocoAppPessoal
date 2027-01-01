import { buildApiHeaders, hydrateNativeServerCredential, resolveApiUrl } from './apiClient';

export type IntegrationProvider = 'github' | 'google_calendar' | 'gmail' | 'whatsapp' | 'tavily';

export interface IntegrationOverviewItem {
  id: IntegrationProvider;
  name: string;
  description: string;
  authKind: 'oauth2' | 'token' | 'webhook';
  status: 'connected' | 'configured' | 'needs_auth' | 'blocked' | 'error' | 'revoked';
  configured: boolean;
  connected: boolean;
  requiresHitlForWrites: boolean;
  scopes: string[];
  grantedScopes: string[];
  missingConfig: string[];
  externalAccountLabel?: string;
  credentialSource?: 'vault' | 'env' | 'anonymous' | 'none' | 'revoked';
  lastSyncAt?: string;
  lastError?: string;
  lastErrorCode?: string;
  capabilities: string[];
  pendingActions: number;
  counts: Record<string, number>;
  limits: {
    plan: string;
    notes: string;
    officialDocs: string;
    budget?: {
      monthlyUnits?: number;
      usedUnits?: number;
      remainingUnits?: number;
      unitLabel?: string;
      estimatedCostUsd?: number;
      billingEnabled: false;
    };
  };
  settingsSummary: Record<string, unknown>;
  officialDocs: string[];
}

export interface IntegrationAction {
  id: string;
  accountId: string;
  provider: IntegrationProvider;
  actionType: string;
  targetKey?: string;
  idempotencyKey: string;
  status: 'pending_approval' | 'approved' | 'rejected' | 'executed' | 'failed' | 'expired';
  request: Record<string, unknown>;
  preview: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: string;
  createdAt: string;
  decidedAt?: string;
  executedAt?: string;
  expiresAt?: string;
}

export interface IntegrationMission {
  id: string;
  title: string;
  notes?: string;
  sourceProvider: IntegrationProvider;
  sourceId: string;
  sourceUrl?: string | null;
  status: 'open' | 'done' | string;
  priority?: string;
  kind?: string;
  repo?: string;
  number?: number;
  businessLeadId?: string | null;
  calendarEventId?: string | null;
  calendarId?: string | null;
  devTaskId?: string | null;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

export class IntegrationApiError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(message: string, status = 0, code?: string) {
    super(message);
    this.name = 'IntegrationApiError';
    this.status = status;
    this.code = code;
  }
}

async function request<T>(
  path: string,
  options: { method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; body?: unknown } = {},
): Promise<T> {
  await hydrateNativeServerCredential().catch(() => undefined);
  const hasBody = options.body !== undefined;
  const headers = buildApiHeaders(hasBody ? { 'Content-Type': 'application/json' } : undefined);
  let res: Response;
  try {
    res = await fetch(resolveApiUrl(path), {
      method: options.method ?? 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: Object.keys(headers).length > 0 ? headers : undefined,
      body: hasBody ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new IntegrationApiError('Servidor indisponível ou sem conexão de rede.', 0, 'OFFLINE');
  }
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const data = contentType.includes('json')
    ? ((await res.json().catch(() => ({}))) as Record<string, unknown>)
    : { ok: res.ok, text: await res.text().catch(() => '') };
  if (!res.ok || data.ok === false) {
    const message = typeof data.error === 'string' && data.error
      ? data.error
      : `Falha na integração (HTTP ${res.status}).`;
    throw new IntegrationApiError(message, res.status, typeof data.code === 'string' ? data.code : undefined);
  }
  return data as unknown as T;
}

export function formatIntegrationError(err: unknown, fallback = 'Não foi possível concluir a operação.'): string {
  if (err instanceof IntegrationApiError) return err.message || fallback;
  if (err instanceof Error && err.message.trim()) return err.message;
  return fallback;
}

// ── Common ────────────────────────────────────────────────────────────────
export const getIntegrationsOverview = () =>
  request<{ ok: true; integrations: IntegrationOverviewItem[] }>('/api/integrations/overview');
export const getIntegrationActions = (provider?: IntegrationProvider) =>
  request<{ ok: true; actions: IntegrationAction[] }>(`/api/integrations/actions${provider ? `?provider=${encodeURIComponent(provider)}` : ''}`);
export const approveIntegrationAction = (id: string, options: { confirmConflicts?: boolean } = {}) =>
  request<{ ok: true; action: IntegrationAction }>(`/api/integrations/actions/${encodeURIComponent(id)}/approve`, { method: 'POST', body: { confirm: true, confirmConflicts: options.confirmConflicts === true } });
export const rejectIntegrationAction = (id: string, reason?: string) =>
  request<{ ok: true; action: IntegrationAction }>(`/api/integrations/actions/${encodeURIComponent(id)}/reject`, { method: 'POST', body: { reason } });
export const disconnectIntegration = (provider: IntegrationProvider) =>
  request<{ ok: true; provider: IntegrationProvider; revoked: boolean }>(`/api/integrations/${provider}/disconnect`, { method: 'POST', body: {} });
export const saveIntegrationCredential = (
  provider: Extract<IntegrationProvider, 'tavily' | 'whatsapp' | 'github'>,
  body: { credential: string; label?: string },
) =>
  request<{ ok: true; provider: IntegrationProvider; credentialSource: 'vault'; savedAt?: string }>(
    `/api/integrations/${provider}/credentials`,
    { method: 'PUT', body },
  );
export const startIntegrationOAuth = (provider: 'google_calendar' | 'gmail', level: string) =>
  request<{ ok: true; provider: string; level: string; scopes: string[]; authUrl: string; redirectUri: string; expiresAt: string; note: string }>(
    `/api/integrations/${provider}/oauth/start`,
    { method: 'POST', body: { level } },
  );
export const getIntegrationAudit = (limit = 40) =>
  request<{ ok: true; audit: Array<{ id: string; provider: string; action: string; status: string; detail: string; createdAt: string }> }>(`/api/integrations/audit?limit=${limit}`);
export const getIntegrationMissions = () =>
  request<{ ok: true; missions: IntegrationMission[]; count: number }>('/api/integrations/missions');
export const updateIntegrationMission = (provider: IntegrationProvider, id: string, status: 'open' | 'done') =>
  request<{ ok: true; mission: IntegrationMission }>('/api/integrations/missions', { method: 'PATCH', body: { provider, id, status } });

// ── GitHub ────────────────────────────────────────────────────────────────
export interface GithubOverviewData {
  ok: true;
  connected: boolean;
  lastSyncAt?: string;
  lastError?: string;
  authMode: 'token' | 'anonymous';
  repos: Array<{ externalId: string; payload: Record<string, any> }>;
  commits: Array<{ externalId: string; payload: Record<string, any> }>;
  issues: Array<{ externalId: string; payload: Record<string, any> }>;
  pullRequests: Array<{ externalId: string; payload: Record<string, any> }>;
  workflowRuns: Array<{ externalId: string; payload: Record<string, any> }>;
  releases: Array<{ externalId: string; payload: Record<string, any> }>;
  contributions: { available: boolean; login?: string; totalContributions?: number; days?: Array<{ date: string; count: number; level: string }>; source?: string; reason?: string; note?: string };
  settings: { authorizedRepos?: string[]; repositoryProjects?: Record<string, string>; [key: string]: unknown };
  weeklySummary?: GithubWeeklySummary;
}
export interface GithubWeeklySummary {
  ok: true;
  summary: string;
  periodStart: string;
  periodEnd: string;
  counts: { commits: number; issuesOpened: number; issuesClosed: number; pullRequestsOpened: number; pullRequestsMerged: number; workflowRuns: number; failedRuns: number; releases: number };
  failedRuns: Array<{ repo: string; id: number; name: string; conclusion: string; htmlUrl: string; updatedAt: string }>;
  activityByRepo: Record<string, number>;
  note: string;
}
export const getGithubOverview = () => request<GithubOverviewData>('/api/integrations/github/overview');
export const saveGithubRepositories = (repos: string[]) =>
  request<{ ok: true; repos: string[] }>('/api/integrations/github/repositories', { method: 'PUT', body: { repos } });
export const syncGithub = (forceFull = false) =>
  request<{ ok: true; mode: string; reposSynced: number; counts: Record<string, number>; warnings: string[]; syncedAt: string }>('/api/integrations/github/sync', { method: 'POST', body: { forceFull } });
export const getGithubWeeklySummary = () => request<GithubWeeklySummary>('/api/integrations/github/weekly-summary');
export const linkGithubRepository = (repo: string, devProjectId: string) =>
  request<{ ok: true; repo: string; devProjectId: string; project: Record<string, unknown> }>('/api/integrations/github/links', { method: 'POST', body: { repo, devProjectId } });
export const githubIssueToMission = (repo: string, number: number) =>
  request<{ ok: true; deduplicated: boolean; mission: any; devTask: Record<string, unknown> | null; note: string }>('/api/integrations/github/issues/to-mission', { method: 'POST', body: { repo, number } });
export interface GithubBranchItem {
  name: string;
  sha: string;
  protected: boolean;
}
export interface GithubCodeSearchItem {
  name: string;
  path: string;
  sha: string;
  repo: string;
  htmlUrl: string;
}
export const listGithubBranches = (repo: string, limit = 30) =>
  request<{ ok: true; repo: string; count: number; branches: GithubBranchItem[]; rateLimit?: Record<string, unknown>; readOnly: true }>(
    `/api/integrations/github/branches?repo=${encodeURIComponent(repo)}&limit=${encodeURIComponent(String(limit))}`,
  );
export const searchGithubCode = (params: { repo: string; query: string; limit?: number }) => {
  const sp = new URLSearchParams({ repo: params.repo, q: params.query });
  if (params.limit) sp.set('limit', String(params.limit));
  return request<{
    ok: true;
    repo: string;
    totalCount: number;
    incompleteResults: boolean;
    items: GithubCodeSearchItem[];
    rateLimit?: Record<string, unknown>;
    readOnly: true;
    untrustedExternalContent: true;
  }>(`/api/integrations/github/search?${sp.toString()}`);
};

// ── Google Calendar ───────────────────────────────────────────────────────
export interface CalendarEventView {
  externalId: string;
  calendarId: string;
  eventId: string;
  summary: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  allDay: boolean;
  startIso: string;
  endIso: string;
  timeZone?: string;
  recurringEventId?: string;
  missionId?: string;
  status?: string;
  untrustedExternalContent?: boolean;
}
export const syncGoogleCalendar = (forceFull = false) =>
  request<{ ok: true; syncedAt: string; upserted: number; deleted: number; calendars: Array<{ calendarId: string; full: boolean; incremental: boolean; upserted: number; deleted: number }> }>('/api/integrations/google_calendar/sync', { method: 'POST', body: { forceFull } });
export const getGoogleCalendars = () =>
  request<{ ok: true; calendars: Array<{ id: string; summary: string; primary: boolean; accessRole: string; timeZone?: string; selected: boolean }>; timeZone: string }>('/api/integrations/google_calendar/calendars');
export const saveGoogleCalendars = (calendarIds: string[]) =>
  request<{ ok: true; selectedCalendarIds: string[] }>('/api/integrations/google_calendar/calendars', { method: 'PUT', body: { calendarIds } });
export const saveGoogleTimeZone = (timeZone: string) =>
  request<{ ok: true; timeZone: string }>('/api/integrations/google_calendar/timezone', { method: 'PUT', body: { timeZone } });
export const getCalendarAgenda = (days = 14) =>
  request<{ ok: true; connected: boolean; lastSyncAt?: string; timeZone: string; events: CalendarEventView[] }>(`/api/integrations/google_calendar/agenda?days=${days}`);
export const previewCalendarTimeBlocks = (params: { date: string; durationMinutes: number; preferredStart?: string; preferredEnd?: string; timeZone?: string }) =>
  request<{ ok: true; timeZone: string; proposals: Array<{ startIso: string; endIso: string; startTime: string; endTime: string; timeZone: string }>; busy: Array<{ startIso: string; endIso: string; summary: string }>; note: string }>('/api/integrations/google_calendar/time-blocks/preview', { method: 'POST', body: params });
export const createGoogleCalendarAction = (body: { type: 'create_event' | 'update_event' | 'delete_event'; idempotencyKey?: string; payload: Record<string, unknown> }) =>
  request<{ ok: true; action: IntegrationAction; deduplicated: boolean }>('/api/integrations/google_calendar/actions', { method: 'POST', body });

// ── Gmail ─────────────────────────────────────────────────────────────────
export interface GmailMessageView {
  id: string;
  threadId: string;
  from: string;
  to?: string;
  subject: string;
  date?: string;
  dateIso?: string;
  snippet: string;
  unread: boolean;
  important: boolean;
  starred: boolean;
  labelIds?: string[];
  hasAttachment?: boolean;
  sent?: boolean;
  fetchedAt?: string;
}
export interface GmailThreadMessage {
  id: string;
  threadId: string;
  from: string;
  to: string;
  cc?: string;
  subject: string;
  date: string;
  dateIso?: string;
  snippet: string;
  bodyText: string;
  unread: boolean;
}
export const syncGmail = (body: { q?: string; unreadOnly?: boolean; maxResults?: number } = {}) =>
  request<{ ok: true; query: string; syncedAt: string; messages: GmailMessageView[]; labels: Array<Record<string, unknown>>; warnings: string[]; scopeNotice: string }>('/api/integrations/gmail/sync', { method: 'POST', body });
export const listGmailCached = (params: { q?: string; unreadOnly?: boolean; limit?: number } = {}) => {
  const qs = new URLSearchParams();
  if (params.q) qs.set('q', params.q);
  if (params.unreadOnly) qs.set('unread', '1');
  if (params.limit) qs.set('limit', String(params.limit));
  return request<{ ok: true; connected: boolean; lastSyncAt?: string; messages: GmailMessageView[]; labels: Array<Record<string, unknown>>; note: string }>(`/api/integrations/gmail/messages?${qs.toString()}`);
};
export const getGmailThread = (threadId: string) =>
  request<{ ok: true; threadId: string; messages: GmailThreadMessage[]; persisted: false; note: string }>(`/api/integrations/gmail/threads/${encodeURIComponent(threadId)}`);
export const createGmailAction = (body: { type: 'create_draft' | 'send_reply' | 'send_message' | 'modify_message'; idempotencyKey?: string; payload: Record<string, unknown> }) =>
  request<{ ok: true; action: IntegrationAction; deduplicated: boolean }>('/api/integrations/gmail/actions', { method: 'POST', body });
export const gmailMessageToMission = (messageId: string, body: { createLead?: boolean; priority?: string } = {}) =>
  request<{ ok: true; deduplicated: boolean; mission: any; lead: any; note: string }>(`/api/integrations/gmail/messages/${encodeURIComponent(messageId)}/to-mission`, { method: 'POST', body });

// ── WhatsApp ──────────────────────────────────────────────────────────────
export interface WhatsappContact {
  phone: string;
  name: string;
  optIn: boolean;
  optInAt?: string | null;
  lastInboundAt?: string | null;
  serviceWindowExpiresAt?: string | null;
  leadId?: string | null;
  updatedAt?: string;
}
export interface WhatsappMessage {
  id: string;
  direction: 'inbound' | 'outbound';
  from?: string;
  to?: string;
  name?: string;
  text?: string;
  type?: string;
  status?: string;
  timestampIso?: string;
  createdAt?: string;
  conversationWindowExpiresAt?: string;
  templateName?: string;
  category?: string;
}
export const refreshWhatsappAccount = () =>
  request<{ ok: true; verifiedName: string; displayPhoneNumber: string; qualityRating?: string | null }>('/api/integrations/whatsapp/refresh', { method: 'POST', body: {} });
export const listWhatsappContacts = () => request<{ ok: true; contacts: WhatsappContact[] }>('/api/integrations/whatsapp/contacts');
export const saveWhatsappContact = (body: { phone: string; name?: string; optIn: true; leadId?: string }) =>
  request<{ ok: true; contact: WhatsappContact }>('/api/integrations/whatsapp/contacts', { method: 'POST', body });
export const revokeWhatsappContact = (phone: string) =>
  request<{ ok: true; contact: WhatsappContact }>(`/api/integrations/whatsapp/contacts/${encodeURIComponent(phone)}/revoke`, { method: 'POST', body: {} });
export const syncWhatsappTemplates = () =>
  request<{ ok: true; templates: Array<Record<string, unknown>>; count: number; note: string }>('/api/integrations/whatsapp/templates/sync', { method: 'POST', body: {} });
export const listWhatsappTemplates = () =>
  request<{ ok: true; templates: Array<{ name: string; language: string; status: string; category: string }>; note: string }>('/api/integrations/whatsapp/templates');
export const listWhatsappMessages = (contact?: string) =>
  request<{ ok: true; messages: WhatsappMessage[]; note: string }>(`/api/integrations/whatsapp/messages${contact ? `?contact=${encodeURIComponent(contact)}` : ''}`);
export const createWhatsappAction = (body: { type: 'send_text' | 'send_template'; to: string; text?: string; templateName?: string; language?: string; idempotencyKey?: string }) =>
  request<{ ok: true; action: IntegrationAction; deduplicated: boolean }>('/api/integrations/whatsapp/actions', { method: 'POST', body });
export const whatsappConversationToTask = (phone: string) =>
  request<{ ok: true; deduplicated: boolean; mission: any; lead: any; note: string }>(`/api/integrations/whatsapp/conversations/${encodeURIComponent(phone)}/to-task`, { method: 'POST', body: {} });

// ── Tavily ────────────────────────────────────────────────────────────────
export interface TavilySource {
  title: string;
  url: string;
  domain?: string;
  snippet?: string;
  rawContent?: string;
  publishedDate?: string;
  score?: number;
  untrustedExternalContent?: boolean;
}
export interface TavilySearchResult {
  ok: true;
  provider: 'tavily';
  cached: boolean;
  query: string;
  sensitiveQuery: boolean;
  searchDepth: string;
  answer: string | null;
  sources: TavilySource[];
  citations: Array<{ index: number; title: string; url: string; domain?: string }>;
  creditsUsed: number;
  budget: { monthlyUnits: number; usedUnits: number; remainingUnits: number; monthKey: string; billingEnabled: false; unitLabel: string };
  historyId?: string | null;
  note: string;
}
export const tavilySearch = (body: Record<string, unknown>) => request<TavilySearchResult>('/api/integrations/tavily/search', { method: 'POST', body });
export const tavilyExtract = (body: { urls: string[]; extractDepth?: 'basic' | 'advanced'; format?: 'markdown' | 'text'; query?: string }) =>
  request<{ ok: true; results: Array<{ url: string; title: string; content: string }>; failedResults: Array<{ url: string; error: string }>; citations: Array<{ index: number; title: string; url: string }>; creditsUsed: number; budget: TavilySearchResult['budget']; historyId?: string; note: string }>('/api/integrations/tavily/extract', { method: 'POST', body });
export const tavilyResearch = (body: { query: string; mode?: 'research' | 'deep_research'; maxSources?: number; searchDepth?: 'basic' | 'advanced' }) =>
  request<{ ok: true; historyId: string; query: string; sensitiveQuery: boolean; report: { status: string; mode?: string; query: string; subQueries: string[]; sources: TavilySource[]; citations: Array<{ sourceId: string; title: string; url: string }>; contradictions: Array<Record<string, unknown>>; synthesis: string }; creditsUsed: number; budget: TavilySearchResult['budget']; note: string }>('/api/integrations/tavily/research', { method: 'POST', body });
export const getTavilyHistory = (params: { savedOnly?: boolean; kind?: string; limit?: number } = {}) => {
  const qs = new URLSearchParams();
  if (params.savedOnly) qs.set('saved', '1');
  if (params.kind) qs.set('kind', params.kind);
  if (params.limit) qs.set('limit', String(params.limit));
  return request<{ ok: true; items: Array<Record<string, any>>; count: number; budget: TavilySearchResult['budget']; note: string }>(`/api/integrations/tavily/history?${qs.toString()}`);
};
export const updateTavilyHistory = (id: string, body: { saved?: boolean; tags?: string[]; notes?: string }) =>
  request<{ ok: true; item: Record<string, any> }>(`/api/integrations/tavily/history/${encodeURIComponent(id)}`, { method: 'PATCH', body });
export const saveTavilyHistory = updateTavilyHistory;
export async function exportTavilyLibrary(format: 'bibtex' | 'ris' | 'json' | 'markdown', ids?: string[]): Promise<string> {
  await hydrateNativeServerCredential().catch(() => undefined);
  const qs = new URLSearchParams({ format });
  if (ids && ids.length > 0) qs.set('ids', ids.join(','));
  const res = await fetch(resolveApiUrl(`/api/integrations/tavily/library/export?${qs.toString()}`), {
    credentials: 'include',
    cache: 'no-store',
    headers: buildApiHeaders(),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new IntegrationApiError(err.error || `Falha ao exportar biblioteca (${res.status}).`, res.status);
  }
  return res.text();
}
