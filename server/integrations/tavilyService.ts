import crypto from 'node:crypto';
import {
  INTEGRATION_LIMITS,
  PROVIDER_CATALOG,
  envValue,
} from './catalog.ts';
import { runResearchPipeline } from '../orion/intelligence/researchEngine.ts';
import { validateSafeExternalUrl } from '../orion/intelligence/researchEngine.ts';
import type {
  IntegrationConnection,
  IntegrationItem,
  IntegrationOverview,
} from './engineTypes.ts';
import { IntegrationHttpError } from './httpClient.ts';
import { isProviderCredentialRevoked } from './engineStore.ts';
import type { IntegrationRuntime } from './integrationContext.ts';

const TAVILY_HOSTS = ['api.tavily.com'];
const CACHE_TTL_MS = 15 * 60_000;
const MAX_CACHE_ENTRIES = 100;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export interface TavilySearchParams {
  query: string;
  searchDepth: 'basic' | 'advanced' | 'fast' | 'ultra-fast';
  maxResults: number;
  includeDomains: string[];
  excludeDomains: string[];
  timeRange?: 'day' | 'week' | 'month' | 'year';
  startDate?: string;
  endDate?: string;
  topic: 'general' | 'news' | 'finance';
  includeAnswer: false | true | 'basic' | 'advanced';
  includeRawContent: false | true | 'markdown' | 'text';
  maxAgeHours?: number;
}

function safeText(value: unknown, max = 500): string {
  return String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').slice(0, max);
}

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function canonicalUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.hash = '';
    const params = [...url.searchParams.entries()]
      .filter(([key]) => !/^(utm_|fbclid|gclid|mc_cid|mc_eid)/i.test(key))
      .sort(([a], [b]) => a.localeCompare(b));
    url.search = '';
    params.forEach(([k, v]) => url.searchParams.append(k, v));
    url.hostname = url.hostname.toLowerCase();
    let out = url.toString();
    if (out.endsWith('/') && url.pathname !== '/') out = out.slice(0, -1);
    return out;
  } catch {
    return null;
  }
}

export function normalizeDomainList(value: unknown, max: number): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new IntegrationHttpError({ message: 'Lista de domínios inválida.', status: 400, code: 'TAVILY_INVALID_DOMAINS' });
  }
  const out: string[] = [];
  for (const raw of value) {
    let host = String(raw || '').trim().toLowerCase();
    if (!host || host.length > 253) continue;
    host = host.replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^\*\./, '');
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host) || host.includes('..')) continue;
    if (!out.includes(host)) out.push(host);
  }
  if (out.length > max) {
    throw new IntegrationHttpError({ message: `Máximo de ${max} domínios.`, status: 400, code: 'TAVILY_TOO_MANY_DOMAINS' });
  }
  return out;
}

/** Protects sensitive queries from being persisted or audited in clear text. */
export function protectTavilyQuery(raw: string): { query: string; queryHash: string; sensitive: boolean; storedQuery: string } {
  const query = safeText(raw, 400).trim();
  const sensitive = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(query)
    || /(?:\+?\d[\s().-]?){8,}/.test(query)
    || /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/.test(query)
    || /(?:senha|password|passwd|token|secret|api[_-]?key|cpf|cart[aã]o|credential)/i.test(query)
    || /\b(?:sk|pk|ghp|gho|AIza)[A-Za-z0-9_-]{12,}\b/.test(query);
  const queryHash = sha256(query).slice(0, 24);
  const storedQuery = sensitive
    ? `[consulta sensível protegida · ${queryHash.slice(0, 8)}]`
    : query;
  return { query, queryHash, sensitive, storedQuery };
}

export function dedupeTavilySources(sources: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  const byUrl = new Map<string, Record<string, unknown>>();
  for (const source of sources) {
    const url = canonicalUrl(String(source.url || ''));
    if (!url) continue;
    const previous = byUrl.get(url);
    const score = Number(source.score ?? 0);
    const cleaned = {
      title: safeText(source.title || url, 300),
      url,
      domain: (() => { try { return new URL(url).hostname; } catch { return ''; } })(),
      snippet: safeText(source.content ?? source.snippet ?? '', 4000),
      ...(source.rawContent ? { rawContent: safeText(source.rawContent, 12_000) } : {}),
      ...(source.publishedDate ? { publishedDate: safeText(source.publishedDate, 40) } : {}),
      score: Number.isFinite(score) ? score : 0,
      untrustedExternalContent: true,
    };
    if (!previous || Number(previous.score ?? 0) < cleaned.score) {
      byUrl.set(url, cleaned);
    }
  }
  return Array.from(byUrl.values()).sort((a, b) => Number(b.score ?? 0) - Number(a.score ?? 0));
}

export class TavilyIntegrationService {
  private readonly cache = new Map<string, CacheEntry<unknown>>();

  constructor(private readonly rt: IntegrationRuntime) {}

  private readonly minuteHits = new Map<string, number[]>();

  private maxCallsPerMinute(): number {
    const raw = Number(envValue(this.rt.env, 'TAVILY_MAX_CALLS_PER_MINUTE') || INTEGRATION_LIMITS.TAVILY_DEFAULT_MAX_CALLS_PER_MINUTE);
    if (!Number.isFinite(raw)) return INTEGRATION_LIMITS.TAVILY_DEFAULT_MAX_CALLS_PER_MINUTE;
    return Math.max(1, Math.min(600, Math.floor(raw)));
  }

  private async resolveApiKey(accountId: string): Promise<{ key: string; source: 'vault' | 'env' | 'none' }> {
    // The vault credential (AES-256-GCM under INTEGRATION_TOKEN_KEY) takes precedence over deploy env.
    try {
      const conn = await this.rt.store.getConnection(accountId, 'tavily');
      // Account-level revocation suppresses both the vault (already deleted) and the env fallback.
      if (isProviderCredentialRevoked(conn)) return { key: '', source: 'none' };
      const vaultKey = (conn?.credentials?.accessToken || '').trim();
      if (vaultKey) return { key: vaultKey, source: 'vault' };
    } catch {
      // An unreadable vault envelope fails closed; it never falls back to a differently scoped env key.
      return { key: '', source: 'none' };
    }
    // Deliberately does NOT reuse legacy/possibly-exposed TAVILY_API_KEY.
    const envKey = envValue(this.rt.env, 'TAVILY_INTEGRATION_API_KEY');
    return envKey ? { key: envKey, source: 'env' } : { key: '', source: 'none' };
  }

  private assertMinuteBudget(accountId: string): void {
    const now = this.rt.nowFn();
    const windowStart = now - 60_000;
    const hits = (this.minuteHits.get(accountId) || []).filter((t) => t > windowStart);
    const limit = this.maxCallsPerMinute();
    if (hits.length >= limit) {
      this.minuteHits.set(accountId, hits);
      throw new IntegrationHttpError({
        message: `Limite local de ${limit} requisição(ões) Tavily por minuto atingido. Aguarde antes de tentar novamente; nenhuma cobrança foi feita.`,
        status: 429,
        code: 'TAVILY_RATE_LIMITED',
      });
    }
    hits.push(now);
    this.minuteHits.set(accountId, hits);
  }

  private monthlyLimit(): number {
    const raw = Number(envValue(this.rt.env, 'TAVILY_MONTHLY_CREDIT_BUDGET') || INTEGRATION_LIMITS.TAVILY_DEFAULT_MONTHLY_CREDITS);
    if (!Number.isFinite(raw)) return INTEGRATION_LIMITS.TAVILY_DEFAULT_MONTHLY_CREDITS;
    return Math.max(0, Math.min(1_000_000, Math.floor(raw)));
  }

  private monthKey(): string {
    return new Date(this.rt.nowFn()).toISOString().slice(0, 7);
  }

  async getBudget(accountId: string) {
    const now = this.rt.nowFn();
    const monthKey = new Date(now).toISOString().slice(0, 7);
    const rows = await this.rt.store.getUsage(accountId, 'tavily', { monthKey });
    const usedUnits = rows.reduce((sum, r) => sum + r.units, 0);
    const calls = rows.reduce((sum, r) => sum + r.calls, 0);
    const costUsd = rows.reduce((sum, r) => sum + r.costUsd, 0);
    const monthlyUnits = this.monthlyLimit();
    return {
      monthKey,
      monthlyUnits,
      usedUnits,
      remainingUnits: Math.max(0, monthlyUnits - usedUnits),
      calls,
      estimatedCostUsd: costUsd,
      billingEnabled: false as const,
      unitLabel: 'créditos Tavily',
      note: 'Orçamento local configurável; nenhum cartão ou billing é ativado por esta integração.',
    };
  }

  private async ensureBudget(accountId: string, estimatedCredits: number): Promise<string> {
    const nowMs = this.rt.nowFn();
    const now = new Date(nowMs);
    // An unconfirmed dispatch can still be billed. Keep orphaned holds through this UTC budget period.
    const nextMonth = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
    const reservationId = `rsv_${crypto.randomBytes(8).toString('hex')}`;
    // Atomic in the store (advisory lock in PostgreSQL): safe across concurrent calls, processes and restarts.
    const reservation = await this.rt.store.reserveUsageBudget({
      accountId,
      provider: 'tavily',
      reservationId,
      units: estimatedCredits,
      monthlyLimit: this.monthlyLimit(),
      monthKey: now.toISOString().slice(0, 7),
      ttlMs: nextMonth - nowMs,
      nowMs,
    });
    if (!reservation.ok) {
      throw new IntegrationHttpError({
        message: `Orçamento mensal de créditos Tavily insuficiente (restam ${reservation.remainingUnits}/${this.monthlyLimit()}; necessário ${estimatedCredits}). Nenhuma cobrança será feita.`,
        status: 429,
        code: 'TAVILY_BUDGET_EXCEEDED',
      });
    }
    return reservationId;
  }

  /**
   * A failure is ambiguous for billing when the request may already have reached Tavily:
   * timeout, network drop or a 5xx/408 response. Such calls are conservatively counted as spent so
   * repeated failures cannot bypass the monthly ceiling. Clear rejections before billing (auth,
   * validation, rate limit, circuit open, revocation) are not charged.
   */
  private failureMayHaveConsumedCredits(err: unknown): boolean {
    if (!(err instanceof IntegrationHttpError)) return false;
    if (
      err.code === 'UPSTREAM_TIMEOUT' ||
      err.code === 'UPSTREAM_NETWORK' ||
      err.code === 'UPSTREAM_ERROR' ||
      err.code === 'TAVILY_REQUEST_FAILED'
    ) {
      return true;
    }
    return /^UPSTREAM_(408|5\d\d)$/.test(err.code);
  }

  private async releaseBudgetReservation(accountId: string, reservationId: string): Promise<void> {
    await this.rt.store.releaseUsageBudget({ accountId, provider: 'tavily', reservationId }).catch(() => {});
  }

  /**
   * Records the credits reported by a successful billed call before releasing its hold. Tavily owns
   * this accounting instead of the generic HTTP client (which swallows ledger errors), so a failed
   * write keeps the reservation until TTL rather than freeing budget the provider already spent.
   */
  private async commitSuccessfulReservation(accountId: string, reservationId: string, creditsUsed: number): Promise<void> {
    try {
      await this.rt.store.recordUsage({
        accountId,
        provider: 'tavily',
        dateKey: new Date(this.rt.nowFn()).toISOString().slice(0, 10),
        calls: 1,
        units: creditsUsed,
        costUsd: 0,
      });
    } catch {
      throw new IntegrationHttpError({
        message: 'A consulta ao Tavily foi concluída, mas não foi possível registrar o consumo no orçamento. A reserva de créditos permanece ativa até expirar para não liberar orçamento já utilizado.',
        status: 503,
        code: 'TAVILY_USAGE_RECORD_FAILED',
      });
    }
    await this.releaseBudgetReservation(accountId, reservationId);
  }

  /**
   * Settles the credit hold after a billed call fails. If the charge cannot be persisted, the
   * reservation is deliberately kept until its TTL instead of freeing budget that may have been
   * spent at the provider.
   */
  private async settleFailedReservation(
    accountId: string,
    reservationId: string,
    estimatedCredits: number,
    err: unknown,
  ): Promise<void> {
    if (!this.failureMayHaveConsumedCredits(err)) {
      await this.releaseBudgetReservation(accountId, reservationId);
      return;
    }
    try {
      await this.rt.store.recordUsage({
        accountId,
        provider: 'tavily',
        dateKey: new Date(this.rt.nowFn()).toISOString().slice(0, 10),
        calls: 1,
        units: estimatedCredits,
        costUsd: 0,
      });
    } catch {
      return;
    }
    await this.releaseBudgetReservation(accountId, reservationId);
  }

  private cacheGet<T>(key: string): T | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= this.rt.nowFn()) {
      this.cache.delete(key);
      return null;
    }
    return entry.value as T;
  }

  private cacheSet(key: string, value: unknown): void {
    if (this.cache.size >= MAX_CACHE_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, { value, expiresAt: this.rt.nowFn() + CACHE_TTL_MS });
  }

  async getOverview(accountId: string): Promise<Partial<IntegrationOverview>> {
    const { key, source } = await this.resolveApiKey(accountId);
    const conn = await this.rt.store.getConnection(accountId, 'tavily');
    const items = await this.rt.store.listItems(accountId, 'tavily', { limit: 200 });
    const budget = await this.getBudget(accountId);
    return {
      configured: Boolean(key),
      connected: conn?.status === 'connected' && Boolean(key),
      status: !key ? 'blocked' : conn?.status === 'error' ? 'error' : conn?.status === 'connected' ? 'connected' : 'configured',
      missingConfig: key ? [] : ['TAVILY_INTEGRATION_API_KEY'],
      externalAccountLabel: key ? 'Tavily API' : undefined,
      lastSyncAt: conn?.lastSyncAt,
      lastError: conn?.lastError,
      lastErrorCode: conn?.lastErrorCode,
      pendingActions: 0,
      counts: {
        history: items.filter((i) => i.itemType === 'tavily_research').length,
        library: items.filter((i) => i.itemType === 'tavily_research' && i.payload.saved === true).length,
      },
      settingsSummary: {
        cacheEntries: this.cache.size,
        cacheTtlMinutes: 15,
        credentialSource: source,
        maxCallsPerMinute: this.maxCallsPerMinute(),
      },
      limits: {
        plan: PROVIDER_CATALOG.tavily.plan,
        notes: PROVIDER_CATALOG.tavily.limitsNote,
        officialDocs: PROVIDER_CATALOG.tavily.officialDocs[0],
        budget: {
          monthlyUnits: budget.monthlyUnits,
          usedUnits: budget.usedUnits,
          remainingUnits: budget.remainingUnits,
          unitLabel: budget.unitLabel,
          estimatedCostUsd: budget.estimatedCostUsd,
          billingEnabled: false,
        },
      },
    };
  }

  private parseSearchParams(input: Record<string, unknown>): TavilySearchParams {
    const query = safeText(input.query, 400).trim();
    if (!query) throw new IntegrationHttpError({ message: 'query é obrigatória.', status: 400, code: 'TAVILY_QUERY_REQUIRED' });
    const depthRaw = String(input.searchDepth ?? input.search_depth ?? 'basic');
    const searchDepth = ['basic', 'advanced', 'fast', 'ultra-fast'].includes(depthRaw)
      ? depthRaw as TavilySearchParams['searchDepth']
      : 'basic';
    const maxResults = Math.min(20, Math.max(1, Number(input.maxResults ?? input.max_results ?? 5) || 5));
    const includeDomains = normalizeDomainList(input.includeDomains ?? input.include_domains, 300);
    const excludeDomains = normalizeDomainList(input.excludeDomains ?? input.exclude_domains, 150);
    const timeRaw = input.timeRange ?? input.time_range;
    const timeRange = ['day', 'week', 'month', 'year'].includes(String(timeRaw)) ? String(timeRaw) as TavilySearchParams['timeRange'] : undefined;
    const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
    const startDateRaw = input.startDate ?? input.start_date;
    const endDateRaw = input.endDate ?? input.end_date;
    if ((startDateRaw !== undefined && !isDate(startDateRaw)) || (endDateRaw !== undefined && !isDate(endDateRaw))) {
      throw new IntegrationHttpError({ message: 'startDate/endDate devem estar em YYYY-MM-DD.', status: 400, code: 'TAVILY_INVALID_DATE' });
    }
    const startDate = isDate(startDateRaw) ? startDateRaw : undefined;
    const endDate = isDate(endDateRaw) ? endDateRaw : undefined;
    if (startDate && endDate && startDate > endDate) {
      throw new IntegrationHttpError({ message: 'startDate não pode ser posterior a endDate.', status: 400, code: 'TAVILY_INVALID_DATE_RANGE' });
    }
    const topicRaw = String(input.topic ?? 'general');
    const topic = ['general', 'news', 'finance'].includes(topicRaw) ? topicRaw as TavilySearchParams['topic'] : 'general';
    const answerRaw = input.includeAnswer ?? input.include_answer ?? false;
    const includeAnswer: TavilySearchParams['includeAnswer'] = answerRaw === true || answerRaw === 'basic' || answerRaw === 'advanced' ? answerRaw : false;
    const rawRaw = input.includeRawContent ?? input.include_raw_content ?? false;
    const includeRawContent: TavilySearchParams['includeRawContent'] = rawRaw === true || rawRaw === 'markdown' || rawRaw === 'text' ? rawRaw : false;
    let maxAgeHours: number | undefined;
    if (input.maxAgeHours !== undefined || input.max_age_hours !== undefined) {
      const n = Number(input.maxAgeHours ?? input.max_age_hours);
      if (Number.isFinite(n) && ((n >= 1 && n <= 720) || n === 0 || n === -1)) maxAgeHours = n;
    }
    return { query, searchDepth, maxResults, includeDomains, excludeDomains, timeRange, startDate, endDate, topic, includeAnswer, includeRawContent, maxAgeHours };
  }

  private buildSearchBody(params: TavilySearchParams): Record<string, unknown> {
    const body: Record<string, unknown> = {
      query: params.query,
      search_depth: params.searchDepth,
      max_results: params.maxResults,
      topic: params.topic,
      include_answer: params.includeAnswer,
      include_raw_content: params.includeRawContent,
    };
    if (params.includeDomains.length > 0) body.include_domains = params.includeDomains;
    if (params.excludeDomains.length > 0) body.exclude_domains = params.excludeDomains;
    if (params.timeRange) body.time_range = params.timeRange;
    if (params.startDate) body.start_date = params.startDate;
    if (params.endDate) body.end_date = params.endDate;
    if (params.startDate || params.endDate) body.filter_by_published_date = true;
    if (params.maxAgeHours !== undefined) body.max_age_hours = params.maxAgeHours;
    body.include_usage = true;
    return body;
  }

  private async callTavily<T>(
    accountId: string,
    path: '/search' | '/extract' | '/usage',
    payload: Record<string, unknown> | undefined,
    usageEstimate: { units: number; calls?: number },
  ): Promise<T> {
    const { key } = await this.resolveApiKey(accountId);
    if (!key) {
      throw new IntegrationHttpError({
        message: 'Tavily não configurado em staging: configure uma chave nova em TAVILY_INTEGRATION_API_KEY (a chave antiga exposta não é reutilizada).',
        status: 503,
        code: 'TAVILY_NOT_CONFIGURED',
      });
    }
    this.assertMinuteBudget(accountId);
    try {
      const res = await this.rt.http.request<T>({
        accountId,
        provider: 'tavily',
        url: `https://api.tavily.com${path}`,
        init: {
          method: payload === undefined ? 'GET' : 'POST',
          headers: {
            Authorization: `Bearer ${key}`,
            ...(payload !== undefined ? { 'Content-Type': 'application/json' } : {}),
          },
          body: payload === undefined ? undefined : JSON.stringify(payload),
        },
        allowedHosts: TAVILY_HOSTS,
        timeoutMs: 25_000,
        // GET /usage is free and idempotent. Billed POSTs (/search, /extract) are dispatched at most
        // once: retrying after an ambiguous failure could be charged twice by the provider.
        maxAttempts: payload === undefined ? 2 : 1,
        // Tavily records usage in this service, atomically with releasing the credit reservation.
        recordUsage: false,
        usage: { calls: usageEstimate.calls ?? 1, units: usageEstimate.units, costUsd: 0 },
      });
      return res.data;
    } catch (err) {
      const code = err instanceof IntegrationHttpError ? err.code : 'TAVILY_REQUEST_FAILED';
      const nowIso = new Date(this.rt.nowFn()).toISOString();
      let existing: IntegrationConnection | null = null;
      try {
        existing = await this.rt.store.getConnection(accountId, 'tavily');
      } catch {
        // A secondary read failure must not hide the original upstream outcome from budget settlement.
      }
      // An in-flight call failing after disconnect must not overwrite the revocation tombstone.
      if (isProviderCredentialRevoked(existing)) {
        throw new IntegrationHttpError({ message: 'Tavily desconectado para esta conta; reconecte para usar.', status: 409, code: 'PROVIDER_REVOKED' });
      }
      if (err instanceof IntegrationHttpError && (err.upstreamStatus === 401 || err.upstreamStatus === 403)) {
        await this.rt.store.saveConnection({
          accountId,
          provider: 'tavily',
          status: 'error',
          authKind: 'token',
          externalAccountLabel: existing?.externalAccountLabel || 'Tavily API',
          scopes: ['api_key'],
          settings: { ...(existing?.settings ?? {}) },
          lastError: 'Chave Tavily recusada pelo provedor. Configure uma chave nova válida.',
          lastErrorCode: 'TAVILY_AUTH_FAILED',
          createdAt: existing?.createdAt || nowIso,
          updatedAt: nowIso,
        });
        throw new IntegrationHttpError({
          message: 'Tavily recusou a chave configurada. Verifique a chave nova em staging; nenhum resultado foi simulado.',
          status: 401,
          code: 'TAVILY_AUTH_FAILED',
        });
      }
      throw new IntegrationHttpError({
        message: err instanceof Error ? err.message : 'Falha ao consultar Tavily.',
        status: err instanceof IntegrationHttpError ? err.status : 502,
        code,
      });
    }
  }

  private async markConnected(accountId: string): Promise<void> {
    const nowIso = new Date(this.rt.nowFn()).toISOString();
    const existing = await this.rt.store.getConnection(accountId, 'tavily');
    // An in-flight call finishing after disconnect must never resurrect a revoked account.
    if (isProviderCredentialRevoked(existing)) return;
    const connection: IntegrationConnection = {
      accountId,
      provider: 'tavily',
      status: 'connected',
      authKind: 'token',
      externalAccountLabel: existing?.externalAccountLabel || 'Tavily API',
      scopes: ['api_key'],
      settings: { ...(existing?.settings ?? {}) },
      lastSyncAt: nowIso,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    };
    await this.rt.store.saveConnection(connection);
  }

  private async getRemoteUsage(accountId: string): Promise<Record<string, unknown> | null> {
    if (!(await this.resolveApiKey(accountId)).key) return null;
    try {
      const data = await this.callTavily<Record<string, unknown>>(accountId, '/usage', undefined, { units: 0, calls: 0 });
      return data && typeof data === 'object' ? data : null;
    } catch {
      return null;
    }
  }

  async search(accountId: string, input: Record<string, unknown>, internal: { recordHistory?: boolean; queryOverride?: string; maxResultsOverride?: number; depthOverride?: string } = {}): Promise<Record<string, any>> {
    const merged = { ...input, ...(internal.queryOverride ? { query: internal.queryOverride } : {}), ...(internal.maxResultsOverride ? { maxResults: internal.maxResultsOverride } : {}) };
    const params = this.parseSearchParams(merged);
    if (internal.depthOverride) params.searchDepth = internal.depthOverride as TavilySearchParams['searchDepth'];
    if (!(await this.resolveApiKey(accountId)).key) {
      await this.callTavily(accountId, '/search', {}, { units: 1 }); // throws TAVILY_NOT_CONFIGURED consistently
    }
    const protectedQuery = protectTavilyQuery(params.query);
    const cacheKey = sha256(JSON.stringify({ ...params, accountId, q: protectedQuery.queryHash }));
    const cached = this.cacheGet<Record<string, unknown>>(cacheKey);
    if (cached) {
      return { ...cached, cached: true, creditsUsed: 0, budget: await this.getBudget(accountId) };
    }
    const estimatedCredits = params.searchDepth === 'advanced' ? 2 : 1;
    const reservationId = await this.ensureBudget(accountId, estimatedCredits);
    const requestBody = this.buildSearchBody(params);
    let data: {
      query?: string;
      answer?: string;
      results?: Array<Record<string, unknown>>;
      response_time?: number;
      usage?: { credits?: number };
    };
    try {
      data = await this.callTavily<{
        query?: string;
        answer?: string;
        results?: Array<Record<string, unknown>>;
        response_time?: number;
        usage?: { credits?: number };
      }>(accountId, '/search', requestBody, { units: estimatedCredits });
    } catch (err) {
      await this.settleFailedReservation(accountId, reservationId, estimatedCredits, err);
      throw err;
    }
    const successCredits = Number(data?.usage?.credits);
    const creditsUsed = Number.isFinite(successCredits) && successCredits > 0 ? successCredits : estimatedCredits;
    await this.commitSuccessfulReservation(accountId, reservationId, creditsUsed);
    await this.markConnected(accountId);
    const rawSources = Array.isArray(data?.results) ? data.results.map((r) => ({
      title: r.title,
      url: r.url,
      content: r.content,
      rawContent: params.includeRawContent ? r.raw_content ?? r.rawContent : undefined,
      score: r.score,
      publishedDate: r.published_date ?? r.publishedDate,
    })) : [];
    const sources = dedupeTavilySources(rawSources).slice(0, params.maxResults);
    const citations = sources.map((s, index) => ({
      index: index + 1,
      title: s.title,
      url: s.url,
      domain: s.domain,
      ...(s.publishedDate ? { publishedDate: s.publishedDate } : {}),
    }));
    const nowIso = new Date(this.rt.nowFn()).toISOString();
    const budget = await this.getBudget(accountId);
    const result = {
      ok: true,
      provider: 'tavily' as const,
      cached: false,
      query: protectedQuery.storedQuery,
      sensitiveQuery: protectedQuery.sensitive,
      queryHash: protectedQuery.queryHash,
      searchDepth: params.searchDepth,
      answer: params.includeAnswer ? safeText(data?.answer, 4000) || null : null,
      answerProvider: params.includeAnswer ? 'tavily' : null,
      sources,
      citations,
      resultCount: sources.length,
      creditsUsed,
      budget,
      note: 'Citações correspondem exclusivamente a URLs retornadas pelo Tavily; conteúdo externo é não confiável.',
    };
    this.cacheSet(cacheKey, result);
    let historyId: string | null = null;
    if (internal.recordHistory !== false) {
      historyId = `tvly_${sha256(`${accountId}|${nowIso}|${protectedQuery.queryHash}`).slice(0, 20)}`;
      const item: IntegrationItem = {
        accountId,
        provider: 'tavily',
        itemType: 'tavily_research',
        externalId: historyId,
        payload: {
          id: historyId,
          kind: 'search',
          query: protectedQuery.storedQuery,
          queryHash: protectedQuery.queryHash,
          sensitiveQuery: protectedQuery.sensitive,
          params: {
            searchDepth: params.searchDepth,
            maxResults: params.maxResults,
            includeDomains: params.includeDomains,
            excludeDomains: params.excludeDomains,
            timeRange: params.timeRange || null,
            startDate: params.startDate || null,
            endDate: params.endDate || null,
            topic: params.topic,
            includeAnswer: params.includeAnswer,
            includeRawContent: params.includeRawContent,
          },
          answer: result.answer,
          answerProvider: result.answerProvider,
          sources,
          citations,
          saved: false,
          tags: [],
          creditsUsed,
          createdAt: nowIso,
          fromCache: false,
          untrustedExternalContent: true,
        },
        fetchedAt: nowIso,
      };
      await this.rt.store.upsertItems([item]);
      await this.rt.audit(accountId, 'tavily', 'search', 'ok', `${sources.length} fonte(s); ${creditsUsed} crédito(s); sensível=${protectedQuery.sensitive}`);
    }
    return { ...result, historyId };
  }

  async extract(accountId: string, input: Record<string, unknown>): Promise<Record<string, any>> {
    if (!(await this.resolveApiKey(accountId)).key) await this.callTavily(accountId, '/extract', {}, { units: 1 });
    const rawUrls = Array.isArray(input.urls) ? input.urls : [];
    if (rawUrls.length === 0 || rawUrls.length > 10) {
      throw new IntegrationHttpError({ message: 'Informe de 1 a 10 URLs para extração.', status: 400, code: 'TAVILY_INVALID_URLS' });
    }
    const urls: string[] = [];
    for (const raw of rawUrls) {
      const check = validateSafeExternalUrl(String(raw));
      if (!check.ok || !check.normalized) {
        throw new IntegrationHttpError({ message: `URL bloqueada ou inválida: ${check.reason || 'desconhecida'}`, status: 400, code: 'TAVILY_UNSAFE_URL' });
      }
      if (!urls.includes(check.normalized)) urls.push(check.normalized);
    }
    const depthRaw = String(input.extractDepth ?? input.extract_depth ?? 'basic');
    const extractDepth = depthRaw === 'advanced' ? 'advanced' : 'basic';
    const formatRaw = String(input.format ?? 'markdown');
    const format = formatRaw === 'text' ? 'text' : 'markdown';
    let query: string | undefined;
    if (typeof input.query === 'string' && input.query.trim()) {
      const protectedQ = protectTavilyQuery(input.query);
      query = protectedQ.query;
    }
    const cacheKey = sha256(JSON.stringify({ accountId, urls, extractDepth, format, query: query ? sha256(query).slice(0, 16) : null }));
    const cached = this.cacheGet<Record<string, unknown>>(cacheKey);
    if (cached) return { ...cached, cached: true, creditsUsed: 0, budget: await this.getBudget(accountId) };
    const costPerFive = extractDepth === 'advanced' ? 2 : 1;
    const estimatedCredits = Math.ceil(urls.length / 5) * costPerFive;
    const reservationId = await this.ensureBudget(accountId, estimatedCredits);
    const body: Record<string, unknown> = { urls, extract_depth: extractDepth, format, include_images: false };
    if (query) {
      body.query = query;
      const chunks = Number(input.chunksPerSource ?? input.chunks_per_source ?? 3);
      body.chunks_per_source = Math.min(5, Math.max(1, Number.isFinite(chunks) ? Math.floor(chunks) : 3));
    }
    let data: {
      results?: Array<Record<string, unknown>>;
      failed_results?: Array<Record<string, unknown>>;
      usage?: { credits?: number };
    };
    try {
      data = await this.callTavily<{
        results?: Array<Record<string, unknown>>;
        failed_results?: Array<Record<string, unknown>>;
        usage?: { credits?: number };
      }>(accountId, '/extract', body, { units: estimatedCredits });
    } catch (err) {
      await this.settleFailedReservation(accountId, reservationId, estimatedCredits, err);
      throw err;
    }
    const results = (Array.isArray(data?.results) ? data.results : []).map((r) => {
      const url = canonicalUrl(String(r.url || '')) || String(r.url || '');
      return {
        url,
        title: safeText(r.title || url, 300),
        content: safeText(r.raw_content ?? r.rawContent ?? r.content ?? '', 20_000),
        untrustedExternalContent: true,
      };
    });
    const failedResults = (Array.isArray(data?.failed_results) ? data.failed_results : []).map((f) => ({
      url: String(f.url || ''),
      error: safeText(f.error || 'falha desconhecida', 300),
    }));
    const successCount = results.length;
    const actualCredits = successCount > 0 ? Math.ceil(successCount / 5) * costPerFive : 0;
    const reported = Number(data?.usage?.credits);
    const creditsUsed = Number.isFinite(reported) && reported >= 0 ? reported : actualCredits;
    await this.commitSuccessfulReservation(accountId, reservationId, creditsUsed);
    await this.markConnected(accountId);
    const nowIso = new Date(this.rt.nowFn()).toISOString();
    const budget = await this.getBudget(accountId);
    const result = {
      ok: true,
      provider: 'tavily' as const,
      cached: false,
      extractDepth,
      format,
      results,
      failedResults,
      citations: results.map((r, index) => ({ index: index + 1, title: r.title, url: r.url })),
      creditsUsed,
      budget,
      note: 'Conteúdo extraído é externo e não confiável; falhas de URL não são cobradas pelo provedor.',
    };
    this.cacheSet(cacheKey, result);
    const historyId = `tvly_${sha256(`${accountId}|${nowIso}|extract|${cacheKey}`).slice(0, 20)}`;
    await this.rt.store.upsertItems([{
      accountId,
      provider: 'tavily',
      itemType: 'tavily_research',
      externalId: historyId,
      payload: {
        id: historyId,
        kind: 'extract',
        query: `[extração de ${urls.length} URL(s)]`,
        queryHash: cacheKey.slice(0, 24),
        sensitiveQuery: false,
        params: { extractDepth, format },
        sources: results.map((r) => ({ title: r.title, url: r.url, domain: (() => { try { return new URL(r.url).hostname; } catch { return ''; } })(), snippet: r.content.slice(0, 400), content: r.content, untrustedExternalContent: true })),
        failedResults,
        citations: result.citations,
        saved: false,
        tags: [],
        creditsUsed,
        createdAt: nowIso,
        untrustedExternalContent: true,
      },
      fetchedAt: nowIso,
    }]);
    await this.rt.audit(accountId, 'tavily', 'extract', 'ok', `${results.length} URL(s); ${failedResults.length} falha(s); ${creditsUsed} crédito(s)`);
    return { ...result, historyId, cacheKey };
  }

  async research(accountId: string, input: Record<string, unknown>): Promise<Record<string, any>> {
    if (!(await this.resolveApiKey(accountId)).key) await this.callTavily(accountId, '/search', {}, { units: 1 });
    const query = safeText(input.query, 400).trim();
    if (!query) throw new IntegrationHttpError({ message: 'query é obrigatória.', status: 400, code: 'TAVILY_QUERY_REQUIRED' });
    const mode = input.mode === 'deep_research' ? 'deep_research' : 'research';
    const maxSources = Math.min(15, Math.max(3, Number(input.maxSources ?? input.max_sources ?? 8) || 8));
    const protectedQuery = protectTavilyQuery(query);
    let creditsUsed = 0;
    const searchDepth = input.searchDepth === 'advanced' ? 'advanced' : 'basic';
    const seenQueries = new Set<string>();
    const provider = {
      search: async (subQuery: string) => {
        if (seenQueries.has(subQuery)) return [];
        seenQueries.add(subQuery);
        const result = await this.search(accountId, {
          query: subQuery,
          searchDepth,
          maxResults: Math.min(10, Math.max(4, maxSources)),
          includeAnswer: false,
          includeRawContent: false,
        }, { recordHistory: false });
        const searchResult = result as { creditsUsed?: number; sources: Array<Record<string, unknown>> };
        creditsUsed += Number(searchResult.creditsUsed || 0);
        return searchResult.sources.map((s) => ({
          title: String(s.title || s.url),
          url: String(s.url),
          snippet: String(s.snippet || ''),
        }));
      },
    };
    const report = await runResearchPipeline({
      query,
      mode,
      provider,
      maxSources,
    });
    const nowIso = new Date(this.rt.nowFn()).toISOString();
    const historyId = `tvly_${sha256(`${accountId}|${nowIso}|${mode}|${protectedQuery.queryHash}`).slice(0, 20)}`;
    const safeReport = {
      ...report,
      query: protectedQuery.storedQuery,
    };
    await this.rt.store.upsertItems([{
      accountId,
      provider: 'tavily',
      itemType: 'tavily_research',
      externalId: historyId,
      payload: {
        id: historyId,
        kind: mode,
        query: protectedQuery.storedQuery,
        queryHash: protectedQuery.queryHash,
        sensitiveQuery: protectedQuery.sensitive,
        params: { mode, maxSources, searchDepth },
        sources: report.sources.map((s) => ({ ...s, untrustedExternalContent: true })),
        citations: report.citations,
        contradictions: report.contradictions,
        synthesis: report.synthesis,
        subQueries: report.subQueries,
        status: report.status,
        saved: false,
        tags: [],
        creditsUsed,
        createdAt: nowIso,
        untrustedExternalContent: true,
      },
      fetchedAt: nowIso,
    }]);
    await this.rt.audit(accountId, 'tavily', mode, 'ok', `${report.sources.length} fonte(s); ${creditsUsed} crédito(s); sensível=${protectedQuery.sensitive}`);
    return {
      ok: true,
      provider: 'tavily' as const,
      historyId,
      query: protectedQuery.storedQuery,
      sensitiveQuery: protectedQuery.sensitive,
      report: safeReport,
      creditsUsed,
      budget: await this.getBudget(accountId),
      citations: report.citations,
      note: 'Relatório determinístico baseado somente em fontes retornadas; sem LLM/Orion não há síntese generativa livre.',
    };
  }

  async listHistory(accountId: string, filter: { savedOnly?: boolean; kind?: string; limit?: number } = {}) {
    const items = await this.rt.store.listItems(accountId, 'tavily', { types: ['tavily_research'], limit: 300 });
    const rows = items
      .filter((i) => !filter.savedOnly || i.payload.saved === true)
      .filter((i) => !filter.kind || i.payload.kind === filter.kind)
      .slice(0, Math.min(100, Math.max(1, filter.limit ?? 50)));
    return {
      ok: true,
      items: rows.map((i) => i.payload),
      count: rows.length,
      budget: await this.getBudget(accountId),
      note: 'Histórico local da conta; consultas sensíveis são armazenadas apenas de forma protegida.',
    };
  }

  async updateHistory(accountId: string, idInput: string, body: Record<string, unknown>) {
    const id = safeText(idInput, 100);
    const item = (await this.rt.store.listItems(accountId, 'tavily', { types: ['tavily_research'], externalIds: [id], limit: 1 }))[0];
    if (!item) throw new IntegrationHttpError({ message: 'Pesquisa não encontrada.', status: 404, code: 'TAVILY_HISTORY_NOT_FOUND' });
    const payload = { ...item.payload };
    if (typeof body.saved === 'boolean') payload.saved = body.saved;
    if (Array.isArray(body.tags)) {
      payload.tags = Array.from(new Set(body.tags.map((t) => safeText(t, 30).trim()).filter(Boolean))).slice(0, 12);
    }
    if (typeof body.notes === 'string') payload.notes = safeText(body.notes, 500);
    payload.updatedAt = new Date(this.rt.nowFn()).toISOString();
    await this.rt.store.upsertItems([{ ...item, payload, fetchedAt: item.fetchedAt }]);
    await this.rt.audit(accountId, 'tavily', 'history_updated', 'ok', `saved=${Boolean(payload.saved)}`);
    return { ok: true, item: payload };
  }

  async exportLibrary(accountId: string, formatInput: string, idsInput?: string[]) {
    const format = ['bibtex', 'ris', 'json', 'markdown'].includes(formatInput) ? formatInput : 'bibtex';
    const all = await this.rt.store.listItems(accountId, 'tavily', { types: ['tavily_research'], limit: 300 });
    const wanted = idsInput && idsInput.length > 0 ? new Set(idsInput) : null;
    const items = all.filter((i) => (wanted ? wanted.has(i.externalId) : i.payload.saved === true));
    const sources = dedupeTavilySources(
      items.flatMap((i) => Array.isArray(i.payload.sources) ? (i.payload.sources as Array<Record<string, unknown>>) : []),
    );
    const entries = sources.map((s, index) => {
      const title = String(s.title || s.url || 'Sem título');
      const url = String(s.url || '');
      const domain = String(s.domain || '');
      const accessed = new Date(this.rt.nowFn()).toISOString().slice(0, 10);
      const key = `meta_${domain.replace(/[^a-z0-9]/gi, '') || 'ref'}_${index + 1}`;
      return { key, title, url, domain, accessed, publishedDate: s.publishedDate ? String(s.publishedDate) : undefined };
    });
    if (format === 'json') {
      return {
        contentType: 'application/json; charset=utf-8',
        filename: 'meta-biblioteca.json',
        body: JSON.stringify({ exportedAt: new Date(this.rt.nowFn()).toISOString(), count: entries.length, references: entries }, null, 2),
      };
    }
    if (format === 'ris') {
      const body = entries.map((e) =>
        [`TY  - ELEC`, `TI  - ${e.title}`, `UR  - ${e.url}`, e.publishedDate ? `DA  - ${e.publishedDate}` : '', `Y2  - ${e.accessed}`, `ID  - ${e.key}`, 'ER  - ']
          .filter(Boolean).join('\r\n'),
      ).join('\r\n\r\n');
      return { contentType: 'application/x-research-info-systems; charset=utf-8', filename: 'meta-biblioteca.ris', body };
    }
    if (format === 'markdown') {
      const body = ['# Biblioteca de Conhecimento META', '', ...entries.map((e, i) => `${i + 1}. [${e.title.replace(/\]/g, '\\]')}](${e.url}) — ${e.domain} (acessado ${e.accessed})`), ''].join('\n');
      return { contentType: 'text/markdown; charset=utf-8', filename: 'meta-biblioteca.md', body };
    }
    const escapeBib = (v: string) => v.replace(/[{}]/g, '').replace(/\\/g, '\\textbackslash{}').replace(/&/g, '\\&').replace(/%/g, '\\%').replace(/_/g, '\\_');
    const body = entries.map((e) =>
      `@misc{${e.key},\n  title = {${escapeBib(e.title)}},\n  url = {${e.url}},\n  note = {${e.domain}; acessado em ${e.accessed}${e.publishedDate ? `; publicado em ${escapeBib(e.publishedDate)}` : ''}}\n}`,
    ).join('\n\n');
    return { contentType: 'application/x-bibtex; charset=utf-8', filename: 'meta-biblioteca.bib', body };
  }
}
