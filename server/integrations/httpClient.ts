import type { IntegrationProvider } from './engineTypes.ts';
import type { IntegrationStore } from './engineStore.ts';

export class IntegrationHttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;
  readonly upstreamStatus?: number;

  constructor(params: {
    message: string;
    status: number;
    code: string;
    retryable?: boolean;
    retryAfterMs?: number;
    upstreamStatus?: number;
  }) {
    super(params.message);
    this.name = 'IntegrationHttpError';
    this.status = params.status;
    this.code = params.code;
    this.retryable = Boolean(params.retryable);
    this.retryAfterMs = params.retryAfterMs;
    this.upstreamStatus = params.upstreamStatus;
  }
}

export interface IntegrationHttpResponse<T = unknown> {
  status: number;
  headers: Headers;
  data: T;
  rateLimit?: {
    remaining?: number;
    limit?: number;
    resetAt?: string;
    retryAfterMs?: number;
  };
}

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

export function parseRetryAfterMs(headers: Headers, nowMs = Date.now()): number | undefined {
  const raw = headers.get('retry-after');
  if (!raw) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(60_000, Math.round(seconds * 1000));
  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) return Math.min(60_000, Math.max(0, dateMs - nowMs));
  return undefined;
}

function parseRateLimit(headers: Headers): IntegrationHttpResponse['rateLimit'] {
  const remainingRaw = headers.get('x-ratelimit-remaining');
  const limitRaw = headers.get('x-ratelimit-limit');
  const resetRaw = headers.get('x-ratelimit-reset');
  const retryAfterMs = parseRetryAfterMs(headers);
  const out: NonNullable<IntegrationHttpResponse['rateLimit']> = {};
  if (remainingRaw !== null && Number.isFinite(Number(remainingRaw))) out.remaining = Number(remainingRaw);
  if (limitRaw !== null && Number.isFinite(Number(limitRaw))) out.limit = Number(limitRaw);
  if (resetRaw !== null && Number.isFinite(Number(resetRaw))) {
    // GitHub uses epoch seconds; Google commonly uses delta seconds.
    const n = Number(resetRaw);
    out.resetAt = new Date(n > 1_000_000_000 ? n * 1000 : Date.now() + n * 1000).toISOString();
  }
  if (retryAfterMs !== undefined) out.retryAfterMs = retryAfterMs;
  return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizeUpstreamSnippet(text: string): string {
  return String(text || '')
    .replace(/(access_token|refresh_token|id_token|api_key|token|secret|password)=([^&\s"']+)/gi, '$1=[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

export interface HttpClientOptions {
  fetchImpl?: typeof fetch;
  nowFn?: () => number;
  sleepFn?: (ms: number) => Promise<void>;
  store?: IntegrationStore;
  maxAttempts?: number;
  timeoutMs?: number;
  circuitFailureThreshold?: number;
  circuitCooldownMs?: number;
}

interface CircuitState {
  failures: number;
  openUntil: number;
}

export class IntegrationHttpClient {
  private readonly fetchImpl: typeof fetch;
  private readonly nowFn: () => number;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly store?: IntegrationStore;
  private readonly maxAttempts: number;
  private readonly timeoutMs: number;
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private readonly circuits = new Map<string, CircuitState>();

  constructor(options: HttpClientOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.sleepFn = options.sleepFn ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.store = options.store;
    this.maxAttempts = Math.max(1, Math.min(4, options.maxAttempts ?? 3));
    this.timeoutMs = Math.max(1_000, options.timeoutMs ?? 15_000);
    this.failureThreshold = Math.max(2, options.circuitFailureThreshold ?? 5);
    this.cooldownMs = Math.max(1_000, options.circuitCooldownMs ?? 60_000);
  }

  isCircuitOpen(accountId: string, provider: IntegrationProvider): boolean {
    const state = this.circuits.get(`${accountId}:${provider}`);
    return Boolean(state && state.openUntil > this.nowFn());
  }

  resetCircuit(accountId: string, provider: IntegrationProvider): void {
    this.circuits.delete(`${accountId}:${provider}`);
  }

  async request<T = unknown>(params: {
    accountId: string;
    provider: IntegrationProvider;
    url: string;
    init?: RequestInit;
    /** Fixed host suffixes allowed for this provider client (defense in depth). */
    allowedHosts: string[];
    timeoutMs?: number;
    maxAttempts?: number;
    /** Meters a successful call; defaults to 1 call. */
    usage?: { calls?: number; units?: number; costUsd?: number };
    recordUsage?: boolean;
    /** Non-2xx statuses that are valid protocol responses (e.g. 304 Not Modified, 410 Gone). */
    acceptedStatuses?: number[];
  }): Promise<IntegrationHttpResponse<T>> {
    let url: URL;
    try {
      url = new URL(params.url);
    } catch {
      throw new IntegrationHttpError({ message: 'URL externa inválida.', status: 400, code: 'INVALID_URL' });
    }
    if (url.protocol !== 'https:') {
      throw new IntegrationHttpError({ message: 'Apenas HTTPS é permitido nas integrações.', status: 400, code: 'HTTPS_REQUIRED' });
    }
    if (!params.allowedHosts.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`))) {
      throw new IntegrationHttpError({ message: 'Host externo não permitido para esta integração.', status: 400, code: 'HOST_NOT_ALLOWED' });
    }

    const circuitKey = `${params.accountId}:${params.provider}`;
    const circuit = this.circuits.get(circuitKey);
    if (circuit && circuit.openUntil > this.nowFn()) {
      throw new IntegrationHttpError({
        message: 'Circuito temporariamente aberto após falhas consecutivas do provedor. Tente novamente em instantes.',
        status: 503,
        code: 'CIRCUIT_OPEN',
        retryable: true,
        retryAfterMs: circuit.openUntil - this.nowFn(),
      });
    }

    const attempts = Math.max(1, Math.min(3, params.maxAttempts ?? this.maxAttempts));
    let lastError: IntegrationHttpError | null = null;
    const headers = new Headers(params.init?.headers);
    if (!headers.has('User-Agent')) headers.set('User-Agent', 'META-3.0-Integrations/1.0');
    if (!headers.has('Accept')) headers.set('Accept', 'application/json');
    const method = (params.init?.method || 'GET').toUpperCase();

    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const timeout = params.timeoutMs ?? this.timeoutMs;
      const timeoutSignal = AbortSignal.timeout(timeout);
      const signal = params.init?.signal
        ? AbortSignal.any([params.init.signal, timeoutSignal])
        : timeoutSignal;
      try {
        const response = await this.fetchImpl(params.url, {
          ...params.init,
          method,
          headers,
          signal,
        });
        const rateLimit = parseRateLimit(response.headers);
        if (response.ok || (params.acceptedStatuses || []).includes(response.status)) {
          this.circuits.delete(circuitKey);
          const text = await response.text();
          let data: unknown = undefined;
          if (text) {
            const contentType = response.headers.get('content-type') || '';
            if (contentType.includes('json') || text.trim().startsWith('{') || text.trim().startsWith('[')) {
              try { data = JSON.parse(text); } catch { data = text; }
            } else {
              data = text;
            }
          }
          if (this.store && params.recordUsage !== false) {
            const now = this.nowFn();
            await this.store.recordUsage({
              accountId: params.accountId,
              provider: params.provider,
              dateKey: new Date(now).toISOString().slice(0, 10),
              calls: params.usage?.calls ?? 1,
              units: params.usage?.units ?? 0,
              costUsd: params.usage?.costUsd ?? 0,
            }).catch(() => {});
          }
          return { status: response.status, headers: response.headers, data: data as T, rateLimit };
        }

        const errorText = await response.text().catch(() => '');
        const retryAfterMs = rateLimit?.retryAfterMs;
        const retryable = RETRYABLE_STATUS.has(response.status);
        const error = new IntegrationHttpError({
          message: `Provedor ${params.provider} respondeu HTTP ${response.status}${errorText ? `: ${sanitizeUpstreamSnippet(errorText)}` : ''}`,
          status: response.status === 429 ? 429 : response.status >= 500 ? 502 : response.status === 401 || response.status === 403 ? 401 : 502,
          code: response.status === 429 ? 'RATE_LIMITED' : response.status === 401 ? 'UPSTREAM_AUTH' : response.status === 403 ? 'UPSTREAM_FORBIDDEN' : `UPSTREAM_${response.status}`,
          retryable,
          retryAfterMs,
          upstreamStatus: response.status,
        });
        lastError = error;
        if (!retryable || attempt >= attempts) {
          if (retryable) this.noteFailure(circuitKey);
          throw error;
        }
        // Do not wait longer than a bounded backoff in a request path.
        const delay = Math.min(5_000, retryAfterMs ?? 250 * 2 ** (attempt - 1));
        await this.sleepFn(delay);
      } catch (err) {
        if (err instanceof IntegrationHttpError) {
          if (!err.retryable || attempt >= attempts) throw err;
          lastError = err;
          continue;
        }
        const isAbort = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
        const error = new IntegrationHttpError({
          message: isAbort ? 'Tempo esgotado ao consultar o provedor.' : 'Falha de rede ao consultar o provedor.',
          status: isAbort ? 504 : 502,
          code: isAbort ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_NETWORK',
          retryable: true,
        });
        lastError = error;
        if (attempt >= attempts) {
          this.noteFailure(circuitKey);
          throw error;
        }
        await this.sleepFn(Math.min(2_000, 200 * 2 ** (attempt - 1)));
      }
    }
    throw lastError ?? new IntegrationHttpError({ message: 'Falha ao consultar provedor.', status: 502, code: 'UPSTREAM_ERROR' });
  }

  private noteFailure(circuitKey: string): void {
    const prev = this.circuits.get(circuitKey) ?? { failures: 0, openUntil: 0 };
    prev.failures += 1;
    if (prev.failures >= this.failureThreshold) {
      prev.openUntil = this.nowFn() + this.cooldownMs;
      prev.failures = 0;
    }
    this.circuits.set(circuitKey, prev);
  }
}
