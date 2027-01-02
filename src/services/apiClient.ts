export const STORAGE_KEY = 'meta_server_connection_v1';
export const SERVER_CONNECTION_STORAGE_KEY = STORAGE_KEY;

export type OtaChannel = 'production' | 'preview';

export interface ServerConnectionConfig {
  backendUrl: string;
  apiKey: string;
  otaChannel?: OtaChannel;
  otaManifestUrl?: string;
}

export interface ServerHealthPayload {
  ok: boolean;
  aiConfigured?: boolean;
  authRequired?: boolean;
  ownerSessionActive?: boolean;
  googleOAuthConfigured?: boolean;
  version?: string;
}

export interface ServerConnectionTestResult {
  ok: boolean;
  reachable: boolean;
  authenticated: boolean;
  authRequired: boolean;
  aiConfigured: boolean;
  googleOAuthConfigured: boolean;
  version?: string;
  status?: number;
  endpoint: string;
  error?: string;
}

const CONTROL_OR_SPACE_REGEX = /[\s\u0000-\u001F\u007F]/;

function getSafeStorage(): Storage | null {
  try {
    const winStorage =
      typeof window !== 'undefined' && window ? (window as { localStorage?: Storage }).localStorage : undefined;
    const candidate = winStorage ?? (globalThis as { localStorage?: Storage }).localStorage;
    if (
      candidate &&
      typeof candidate.getItem === 'function' &&
      typeof candidate.setItem === 'function' &&
      typeof candidate.removeItem === 'function'
    ) {
      return candidate;
    }
  } catch {
    // Ignore storage access errors in restricted/private environments
  }
  return null;
}

function normalizeHttpUrl(raw: string | null | undefined, stripSearchAndHash = false): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('//') || CONTROL_OR_SPACE_REGEX.test(trimmed)) {
    return '';
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    if (!parsed.hostname) {
      return '';
    }
    if (stripSearchAndHash) {
      const cleanPath = parsed.pathname.replace(/\/+$/, '');
      return `${parsed.origin}${cleanPath}`;
    }
    return `${parsed.origin}${parsed.pathname}${parsed.search}`;
  } catch {
    return '';
  }
}

export function normalizeBackendUrl(raw: string | null | undefined): string {
  return normalizeHttpUrl(raw, true);
}

/**
 * Returns true when the URL uses plaintext HTTP against a non-loopback host.
 */
export function isInsecureRemoteBackendUrl(raw: string | null | undefined): boolean {
  const normalized = normalizeBackendUrl(raw);
  if (!normalized) return false;
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    return host !== 'localhost' && host !== '127.0.0.1' && host !== '::1' && host !== '[::1]';
  } catch {
    return false;
  }
}

/**
 * Convenience helper for user-entered URLs in Settings: automatically prepends
 * `https://` only when the input looks like a bare hostname (e.g. `app.onrender.com`),
 * then runs strict `normalizeBackendUrl` validation.
 */
export function coerceBackendUrlInput(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('//') || CONTROL_OR_SPACE_REGEX.test(trimmed)) {
    return '';
  }
  const hasExplicitScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
  if (!hasExplicitScheme && trimmed.includes('.')) {
    return normalizeBackendUrl(`https://${trimmed}`);
  }
  return normalizeBackendUrl(trimmed);
}

function getEnvFallbackBackendUrl(): string {
  try {
    const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> })?.env;
    const fromVite = metaEnv?.VITE_API_BASE_URL;
    if (typeof fromVite === 'string' && fromVite.trim()) {
      const normalized = normalizeBackendUrl(fromVite);
      if (normalized) return normalized;
    }
  } catch {
    // Ignore import.meta access errors
  }

  try {
    const procEnv = (
      globalThis as unknown as { process?: { env?: Record<string, string | undefined> } }
    ).process?.env;
    const fromProcess = procEnv?.VITE_API_BASE_URL;
    if (typeof fromProcess === 'string' && fromProcess.trim()) {
      const normalized = normalizeBackendUrl(fromProcess);
      if (normalized) return normalized;
    }
  } catch {
    // Ignore process.env access errors
  }

  return '';
}

function readRawStoredConfig(): Partial<ServerConnectionConfig> | null {
  const storage = getSafeStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Partial<ServerConnectionConfig>;
  } catch {
    return null;
  }
}

export function getServerConnectionConfig(): ServerConnectionConfig {
  const raw = readRawStoredConfig();
  const storedBackendUrl = normalizeBackendUrl(raw?.backendUrl);
  const backendUrl = storedBackendUrl || getEnvFallbackBackendUrl();
  const apiKey = typeof raw?.apiKey === 'string' ? raw.apiKey.trim() : '';
  const otaChannel: OtaChannel = raw?.otaChannel === 'preview' ? 'preview' : 'production';
  const otaManifestUrl = normalizeHttpUrl(raw?.otaManifestUrl, false);

  return {
    backendUrl,
    apiKey,
    otaChannel,
    otaManifestUrl,
  };
}

export function saveServerConnectionConfig(
  cfg: Partial<ServerConnectionConfig>,
): ServerConnectionConfig {
  const existing = readRawStoredConfig() ?? {};
  const mergedBackendRaw =
    cfg.backendUrl !== undefined ? cfg.backendUrl : (existing.backendUrl ?? '');
  const mergedApiKeyRaw = cfg.apiKey !== undefined ? cfg.apiKey : (existing.apiKey ?? '');
  const mergedChannelRaw =
    cfg.otaChannel !== undefined ? cfg.otaChannel : (existing.otaChannel ?? 'production');
  const mergedManifestRaw =
    cfg.otaManifestUrl !== undefined ? cfg.otaManifestUrl : (existing.otaManifestUrl ?? '');

  const normalized: ServerConnectionConfig = {
    backendUrl: normalizeBackendUrl(mergedBackendRaw),
    apiKey: typeof mergedApiKeyRaw === 'string' ? mergedApiKeyRaw.trim() : '',
    otaChannel: mergedChannelRaw === 'preview' ? 'preview' : 'production',
    otaManifestUrl: normalizeHttpUrl(mergedManifestRaw, false),
  };

  const storage = getSafeStorage();
  if (storage) {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore quota / storage errors
    }
  }

  resetProtectedBackendAuthCache();
  return normalized;
}

export function clearServerConnectionConfig(): void {
  const storage = getSafeStorage();
  if (storage) {
    try {
      storage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage removal errors
    }
  }
  resetProtectedBackendAuthCache();
}

export function resolveApiUrl(
  path: string,
  overrideConfig?: Partial<ServerConnectionConfig>,
): string {
  const trimmed = path.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }

  const cleanPath = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  const base =
    overrideConfig && overrideConfig.backendUrl !== undefined
      ? normalizeBackendUrl(overrideConfig.backendUrl)
      : normalizeBackendUrl(getServerConnectionConfig().backendUrl);

  return base ? `${base}${cleanPath}` : cleanPath;
}

export function buildApiHeaders(
  extra?: HeadersInit,
  overrideConfig?: Partial<ServerConnectionConfig>,
): Record<string, string> {
  const result: Record<string, string> = {};
  const lowerKeyMap = new Map<string, string>();

  const setCaseInsensitive = (key: string, value: string) => {
    const lower = key.toLowerCase();
    const existingKey = lowerKeyMap.get(lower);
    if (existingKey && existingKey !== key) {
      delete result[existingKey];
    }
    lowerKeyMap.set(lower, key);
    result[key] = value;
  };

  if (extra) {
    if (typeof Headers !== 'undefined' && extra instanceof Headers) {
      extra.forEach((value, key) => {
        setCaseInsensitive(key, value);
      });
    } else if (Array.isArray(extra)) {
      for (const pair of extra) {
        if (Array.isArray(pair) && pair.length >= 2) {
          setCaseInsensitive(String(pair[0]), String(pair[1]));
        }
      }
    } else if (typeof extra === 'object') {
      for (const [key, value] of Object.entries(extra)) {
        if (value !== undefined) {
          setCaseInsensitive(key, String(value));
        }
      }
    }
  }

  if (shouldAttachStaticApiKeyHeader(overrideConfig)) {
    const rawApiKey =
      overrideConfig && overrideConfig.apiKey !== undefined
        ? overrideConfig.apiKey
        : getServerConnectionConfig().apiKey;
    const apiKey = typeof rawApiKey === 'string' ? rawApiKey.trim() : '';

    if (apiKey) {
      if (!lowerKeyMap.has('authorization')) {
        setCaseInsensitive('Authorization', `Bearer ${apiKey}`);
      }
      if (!lowerKeyMap.has('x-meta-api-key')) {
        setCaseInsensitive('X-META-API-Key', apiKey);
      }
    }
  }

  return result;
}

export async function apiFetch(
  path: string,
  init: RequestInit = {},
  overrideConfig?: Partial<ServerConnectionConfig>,
): Promise<Response> {
  const url = resolveApiUrl(path, overrideConfig);
  const headers = buildApiHeaders(init.headers, overrideConfig);
  const rawPath = path.trim();
  if (/^[\\/]{2}/.test(rawPath) || rawPath.includes('\\') || CONTROL_OR_SPACE_REGEX.test(rawPath)) {
    throw new Error('Destino da API inválido.');
  }
  if (/^https?:\/\//i.test(rawPath)) {
    const configuredBase = overrideConfig?.backendUrl !== undefined
      ? normalizeBackendUrl(overrideConfig.backendUrl)
      : normalizeBackendUrl(getServerConnectionConfig().backendUrl);
    const currentOrigin = typeof window !== 'undefined' ? window.location?.origin : undefined;
    const trustedBase = configuredBase || currentOrigin;
    try {
      const target = new URL(url);
      if (target.username || target.password || !trustedBase || target.origin !== new URL(trustedBase).origin) {
        throw new Error('Destino da API não autorizado.');
      }
    } catch {
      throw new Error('Destino da API não autorizado.');
    }
  }
  const hasAuth = Object.keys(headers).some((name) =>
    ['authorization', 'x-meta-api-key', 'x-api-key'].includes(name.toLowerCase()),
  );
  const securityUrl = url.startsWith('/') && typeof window !== 'undefined' && window.location?.href
    ? new URL(url, window.location.href).href
    : url;
  if (hasAuth && isInsecureRemoteBackendUrl(securityUrl)) {
    throw new Error('Por segurança, credenciais exigem HTTPS para servidores remotos.');
  }
  const hasHeaders = Object.keys(headers).length > 0;
  return fetch(url, {
    ...init,
    credentials: init.credentials ?? 'include',
    // Custom credential headers are not necessarily stripped on cross-origin redirects.
    redirect: 'error',
    ...(hasHeaders ? { headers } : {}),
  });
}

export function isCapacitorNativeRuntime(): boolean {
  try {
    const cap = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    return cap?.isNativePlatform?.() === true;
  } catch {
    return false;
  }
}

let ownerSessionActive = false;

export function isOwnerSessionActive(): boolean {
  return ownerSessionActive;
}

export function setOwnerSessionActive(active: boolean): void {
  const next = Boolean(active);
  if (ownerSessionActive !== next) {
    ownerSessionActive = next;
    resetProtectedBackendAuthCache();
  }
}

/**
 * Determines whether requests should attach `Authorization: Bearer <apiKey>` and
 * `X-META-API-Key`. In browser runtimes, an active HttpOnly `owner_session` takes
 * precedence over any stored key unless the caller explicitly provides `overrideConfig.apiKey`.
 * Native Capacitor runtimes and explicit overrides keep full API-key compatibility (M2M/tests).
 */
export function shouldAttachStaticApiKeyHeader(
  overrideConfig?: Partial<ServerConnectionConfig>,
): boolean {
  const hasExplicitOverride =
    overrideConfig !== undefined && overrideConfig.apiKey !== undefined;
  if (hasExplicitOverride) {
    return typeof overrideConfig.apiKey === 'string' && overrideConfig.apiKey.trim().length > 0;
  }
  if (!isCapacitorNativeRuntime() && ownerSessionActive) {
    return false;
  }
  const storedKey = getServerConnectionConfig().apiKey;
  return typeof storedKey === 'string' && storedKey.trim().length > 0;
}

const PROTECTED_AUTH_CACHE_OK_TTL_MS = 60_000;
const PROTECTED_AUTH_CACHE_FAIL_TTL_MS = 15_000;

interface ProtectedAuthCacheEntry {
  canAutoAccess: boolean;
  expiresAt: number;
}

const protectedAuthCache = new Map<string, ProtectedAuthCacheEntry>();
const protectedAuthInFlight = new Map<string, Promise<boolean>>();

export function resetProtectedBackendAuthCache(): void {
  protectedAuthCache.clear();
  protectedAuthInFlight.clear();
}

/**
 * Checks whether background / non-explicit API calls (e.g. boot MCP sync or passive
 * WhatsApp status checks) can access protected `/api/*` endpoints without triggering 401
 * errors in browser dev/prod when `META_API_KEY` is enforced and no local API key is set.
 */
export async function canAutoAccessProtectedBackend(
  overrideConfig?: Partial<ServerConnectionConfig>,
): Promise<boolean> {
  const endpoint = resolveApiUrl('/api/health', overrideConfig);

  if (isCapacitorNativeRuntime() && endpoint.startsWith('/')) {
    return false;
  }

  if (!isCapacitorNativeRuntime() && ownerSessionActive) {
    return true;
  }

  const rawApiKey =
    overrideConfig && overrideConfig.apiKey !== undefined
      ? overrideConfig.apiKey
      : getServerConnectionConfig().apiKey;
  if (typeof rawApiKey === 'string' && rawApiKey.trim().length > 0) {
    return true;
  }

  const cached = protectedAuthCache.get(endpoint);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.canAutoAccess;
  }

  const pending = protectedAuthInFlight.get(endpoint);
  if (pending) {
    return pending;
  }

  const probePromise = (async (): Promise<boolean> => {
    try {
      const res = await fetch(endpoint, {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store',
      });
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!res.ok || contentType.includes('text/html')) {
        protectedAuthCache.set(endpoint, {
          canAutoAccess: false,
          expiresAt: Date.now() + PROTECTED_AUTH_CACHE_FAIL_TTL_MS,
        });
        return false;
      }

      const payload = (await res.json().catch(() => null)) as ServerHealthPayload | null;
      const sessionFromHealth =
        !isCapacitorNativeRuntime() && Boolean(payload && payload.ownerSessionActive === true);
      if (sessionFromHealth) {
        ownerSessionActive = true;
      }
      const canAccess = Boolean(
        payload && payload.ok === true && (payload.authRequired === false || sessionFromHealth),
      );
      protectedAuthCache.set(endpoint, {
        canAutoAccess: canAccess,
        expiresAt: Date.now() + PROTECTED_AUTH_CACHE_OK_TTL_MS,
      });
      return canAccess;
    } catch {
      protectedAuthCache.set(endpoint, {
        canAutoAccess: false,
        expiresAt: Date.now() + PROTECTED_AUTH_CACHE_FAIL_TTL_MS,
      });
      return false;
    } finally {
      protectedAuthInFlight.delete(endpoint);
    }
  })();

  protectedAuthInFlight.set(endpoint, probePromise);
  return probePromise;
}

export async function testServerConnection(
  overrideConfig?: Partial<ServerConnectionConfig>,
): Promise<ServerConnectionTestResult> {
  resetProtectedBackendAuthCache();
  const endpoint = resolveApiUrl('/api/health', overrideConfig);

  if (isCapacitorNativeRuntime() && endpoint.startsWith('/')) {
    return {
      ok: false,
      reachable: false,
      authenticated: false,
      authRequired: false,
      aiConfigured: false,
      googleOAuthConfigured: false,
      endpoint,
      error: 'Configure a URL HTTPS do servidor META antes de testar no app nativo.',
    };
  }

  if (isCapacitorNativeRuntime() && isInsecureRemoteBackendUrl(endpoint)) {
    return {
      ok: false,
      reachable: false,
      authenticated: false,
      authRequired: false,
      aiConfigured: false,
      googleOAuthConfigured: false,
      endpoint,
      error: 'Por segurança, o app nativo exige HTTPS para servidores remotos.',
    };
  }

  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 45_000);

  try {
    const healthRes = await apiFetch(
      '/api/health',
      { method: 'GET', cache: 'no-store', signal: controller.signal },
      overrideConfig,
    );

    const healthContentType = (healthRes.headers.get('content-type') || '').toLowerCase();

    if (!healthRes.ok) {
      const errBody = (await healthRes.json().catch(() => ({}))) as { error?: string };
      return {
        ok: false,
        reachable: true,
        authenticated: false,
        authRequired: false,
        aiConfigured: false,
        googleOAuthConfigured: false,
        status: healthRes.status,
        endpoint,
        error: errBody.error || `Servidor respondeu com HTTP ${healthRes.status}.`,
      };
    }

    if (healthContentType.includes('text/html')) {
      return {
        ok: false,
        reachable: true,
        authenticated: false,
        authRequired: false,
        aiConfigured: false,
        googleOAuthConfigured: false,
        status: healthRes.status,
        endpoint,
        error:
          'Este endereço respondeu com HTML em vez da API JSON. No Render, use Web Service (Docker) e não Static Site.',
      };
    }

    const healthData = (await healthRes.json().catch(() => null)) as ServerHealthPayload | null;
    if (!healthData || healthData.ok !== true) {
      return {
        ok: false,
        reachable: true,
        authenticated: false,
        authRequired: false,
        aiConfigured: false,
        googleOAuthConfigured: false,
        status: healthRes.status,
        endpoint,
        error: 'Resposta inválida de /api/health. Verifique se o backend META (Docker) está ativo.',
      };
    }

    const authRequired = Boolean(healthData.authRequired);
    const aiConfigured = Boolean(healthData.aiConfigured);
    const googleOAuthConfigured = Boolean(healthData.googleOAuthConfigured);
    const version = typeof healthData.version === 'string' ? healthData.version : undefined;

    if (!authRequired) {
      return {
        ok: true,
        reachable: true,
        authenticated: true,
        authRequired: false,
        aiConfigured,
        googleOAuthConfigured,
        version,
        status: healthRes.status,
        endpoint,
      };
    }

    // /api/health is intentionally public; verify personal API key against a zero-side-effect protected route
    const authRes = await apiFetch(
      '/api/whatsapp/status',
      { method: 'GET', cache: 'no-store', signal: controller.signal },
      overrideConfig,
    );

    if (authRes.status === 401 || authRes.status === 403) {
      const errBody = (await authRes.json().catch(() => ({}))) as { error?: string };
      return {
        ok: false,
        reachable: true,
        authenticated: false,
        authRequired: true,
        aiConfigured,
        googleOAuthConfigured,
        version,
        status: authRes.status,
        endpoint,
        error: errBody.error || 'Chave pessoal da API inválida ou ausente (401).',
      };
    }

    if (!authRes.ok) {
      const errBody = (await authRes.json().catch(() => ({}))) as { error?: string };
      return {
        ok: false,
        reachable: true,
        authenticated: false,
        authRequired: true,
        aiConfigured,
        googleOAuthConfigured,
        version,
        status: authRes.status,
        endpoint,
        error: errBody.error || `Falha na verificação de autenticação (HTTP ${authRes.status}).`,
      };
    }

    return {
      ok: true,
      reachable: true,
      authenticated: true,
      authRequired: true,
      aiConfigured,
      googleOAuthConfigured,
      version,
      status: authRes.status,
      endpoint,
    };
  } catch (err) {
    const isAbort =
      (err instanceof DOMException || err instanceof Error) && err.name === 'AbortError';
    return {
      ok: false,
      reachable: false,
      authenticated: false,
      authRequired: false,
      aiConfigured: false,
      googleOAuthConfigured: false,
      endpoint,
      error: isAbort
        ? 'Tempo esgotado ao conectar ao servidor META.'
        : 'Não foi possível alcançar o servidor META. Verifique a URL e sua internet.',
    };
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export interface OwnerSessionStatusResult {
  ok: boolean;
  authenticated: boolean;
  expiresAt?: string;
  status?: number;
  error?: string;
}

function resolveSecureSessionEndpoint(
  overrideConfig?: Partial<ServerConnectionConfig>,
): string {
  const endpoint = resolveApiUrl('/api/auth/session', overrideConfig);
  const fullUrl =
    endpoint.startsWith('/') && typeof window !== 'undefined' && window.location?.href
      ? new URL(endpoint, window.location.href).href
      : endpoint;
  if (isInsecureRemoteBackendUrl(fullUrl)) {
    throw new Error('Sessão do proprietário exige HTTPS em servidores remotos.');
  }
  return endpoint;
}

/**
 * Exchanges a Google OIDC ID token for an HttpOnly `__Host-meta_session` cookie.
 * Never persists any session credential in `localStorage` or `sessionStorage`.
 */
export async function createOwnerSession(
  idToken: string,
  overrideConfig?: Partial<ServerConnectionConfig>,
): Promise<OwnerSessionStatusResult> {
  const trimmedToken = typeof idToken === 'string' ? idToken.trim() : '';
  if (!trimmedToken) {
    return { ok: false, authenticated: false, error: 'Token de identidade Google ausente.' };
  }
  const endpoint = resolveSecureSessionEndpoint(overrideConfig);
  const res = await fetch(endpoint, {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken: trimmedToken }),
  });
  const payload = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  if (!res.ok || payload.ok !== true) {
    return {
      ok: false,
      authenticated: false,
      status: res.status,
      error: payload.error || `Falha ao autenticar sessão (HTTP ${res.status}).`,
    };
  }
  setOwnerSessionActive(true);
  resetProtectedBackendAuthCache();
  return { ok: true, authenticated: true, status: res.status };
}

/**
 * Checks active owner session status using the HttpOnly cookie without touching `localStorage`.
 */
export async function fetchOwnerSessionStatus(
  overrideConfig?: Partial<ServerConnectionConfig>,
): Promise<OwnerSessionStatusResult> {
  const endpoint = resolveSecureSessionEndpoint(overrideConfig);
  const res = await fetch(endpoint, {
    method: 'GET',
    credentials: 'include',
    cache: 'no-store',
    redirect: 'error',
  });
  const payload = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    expiresAt?: string;
    error?: string;
  };
  if (!res.ok || payload.ok !== true) {
    setOwnerSessionActive(false);
    return {
      ok: false,
      authenticated: false,
      status: res.status,
      error: payload.error || `Sessão inativa (HTTP ${res.status}).`,
    };
  }
  setOwnerSessionActive(true);
  return {
    ok: true,
    authenticated: true,
    expiresAt: typeof payload.expiresAt === 'string' ? payload.expiresAt : undefined,
    status: res.status,
  };
}

/**
 * Revokes the current HttpOnly owner session on the server and clears the browser cookie.
 */
export async function revokeOwnerSession(
  overrideConfig?: Partial<ServerConnectionConfig>,
): Promise<OwnerSessionStatusResult> {
  const endpoint = resolveSecureSessionEndpoint(overrideConfig);
  const res = await fetch(endpoint, {
    method: 'DELETE',
    credentials: 'include',
    cache: 'no-store',
    redirect: 'error',
  });
  const payload = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  setOwnerSessionActive(false);
  resetProtectedBackendAuthCache();
  if (!res.ok || payload.ok !== true) {
    return {
      ok: false,
      authenticated: false,
      status: res.status,
      error: payload.error || `Falha ao encerrar sessão (HTTP ${res.status}).`,
    };
  }
  return { ok: true, authenticated: false, status: res.status };
}

export type OrionRouterTier = 'fast' | 'balanced' | 'deep' | 'fallback';

export interface OrionTierBreakdownItem {
  requests: number;
  tokens: number;
  estimatedCostUsd?: number;
}

export interface OrionPrivacyBudgetStatus {
  ok: boolean;
  status?: number;
  budget?: {
    dateKey: string;
    totalTokens: number;
    dailyTokenBudget: number | null;
    utilizationRatio: number;
    requestsCount: number;
    activeTier?: OrionRouterTier;
    desiredTier?: OrionRouterTier;
    budgetDowngraded?: boolean;
    downgradeReason?: string;
    cacheHitRate?: number;
    cachedTokens?: number;
    estimatedCostUsd?: number;
    tierBreakdown?: Partial<Record<OrionRouterTier, OrionTierBreakdownItem>>;
  };
  privacy?: {
    billingTier: 'free' | 'paid';
    trainingOptOutGuaranteed: boolean;
    storeStatelessDefault: boolean;
  };
  error?: string;
}

function isValidOrionRouterTier(value: unknown): value is OrionRouterTier {
  return value === 'fast' || value === 'balanced' || value === 'deep' || value === 'fallback';
}

function normalizeTierBreakdown(
  raw: unknown,
): Partial<Record<OrionRouterTier, OrionTierBreakdownItem>> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Partial<Record<OrionRouterTier, OrionTierBreakdownItem>> = {};
  for (const tier of ['fast', 'balanced', 'deep', 'fallback'] as const) {
    const entry = (raw as Record<string, unknown>)[tier];
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const requests =
      typeof rec.requests === 'number' && Number.isFinite(rec.requests) ? rec.requests : 0;
    const tokens =
      typeof rec.tokens === 'number' && Number.isFinite(rec.tokens)
        ? rec.tokens
        : (typeof rec.promptTokens === 'number' && Number.isFinite(rec.promptTokens)
            ? rec.promptTokens
            : 0) +
          (typeof rec.outputTokens === 'number' && Number.isFinite(rec.outputTokens)
            ? rec.outputTokens
            : 0);
    const estimatedCostUsd =
      typeof rec.estimatedCostUsd === 'number' && Number.isFinite(rec.estimatedCostUsd)
        ? rec.estimatedCostUsd
        : undefined;
    out[tier] = {
      requests,
      tokens,
      ...(estimatedCostUsd !== undefined ? { estimatedCostUsd } : {}),
    };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Normalizes both flat legacy/Atlas budget fields (`requestsCount`, `activeTier`, `estimatedCostUsd`)
 * and Forge's `BudgetSnapshot` schema (`requestCount`, `recommendedTier`, `totalEstimatedCostUsd`,
 * `totalCachedTokens`, `byTier`, and top-level `costEstimate`) so the UI never crashes on schema drift.
 */
export function normalizeOrionBudgetPayload(
  rawBudget: unknown,
  rawCostEstimate?: unknown,
): OrionPrivacyBudgetStatus['budget'] | undefined {
  if (!rawBudget || typeof rawBudget !== 'object' || Array.isArray(rawBudget)) {
    return undefined;
  }
  const b = rawBudget as Record<string, unknown>;
  const c =
    rawCostEstimate && typeof rawCostEstimate === 'object' && !Array.isArray(rawCostEstimate)
      ? (rawCostEstimate as Record<string, unknown>)
      : undefined;

  const totalTokens =
    typeof b.totalTokens === 'number' && Number.isFinite(b.totalTokens) ? b.totalTokens : 0;
  const dailyTokenBudget =
    typeof b.dailyTokenBudget === 'number' && Number.isFinite(b.dailyTokenBudget)
      ? b.dailyTokenBudget
      : null;
  const utilizationRatio =
    typeof b.utilizationRatio === 'number' && Number.isFinite(b.utilizationRatio)
      ? b.utilizationRatio
      : 0;
  const requestsCount =
    typeof b.requestsCount === 'number' && Number.isFinite(b.requestsCount)
      ? b.requestsCount
      : typeof b.requestCount === 'number' && Number.isFinite(b.requestCount)
        ? b.requestCount
        : 0;

  const activeTier = isValidOrionRouterTier(b.activeTier)
    ? b.activeTier
    : isValidOrionRouterTier(b.recommendedTier)
      ? b.recommendedTier
      : undefined;
  const desiredTier = isValidOrionRouterTier(b.desiredTier) ? b.desiredTier : undefined;
  const budgetDowngraded =
    typeof b.budgetDowngraded === 'boolean' ? b.budgetDowngraded : undefined;
  const downgradeReason =
    typeof b.downgradeReason === 'string' && b.downgradeReason.trim()
      ? b.downgradeReason.trim()
      : undefined;

  const cacheObj =
    c?.cache && typeof c.cache === 'object' && !Array.isArray(c.cache)
      ? (c.cache as Record<string, unknown>)
      : undefined;
  const cacheHitRate =
    typeof b.cacheHitRate === 'number' && Number.isFinite(b.cacheHitRate)
      ? b.cacheHitRate
      : typeof cacheObj?.cacheHitRate === 'number' && Number.isFinite(cacheObj.cacheHitRate)
        ? cacheObj.cacheHitRate
        : undefined;
  const cachedTokens =
    typeof b.cachedTokens === 'number' && Number.isFinite(b.cachedTokens)
      ? b.cachedTokens
      : typeof b.totalCachedTokens === 'number' && Number.isFinite(b.totalCachedTokens)
        ? b.totalCachedTokens
        : typeof cacheObj?.cachedTokens === 'number' && Number.isFinite(cacheObj.cachedTokens)
          ? cacheObj.cachedTokens
          : undefined;

  const estimatedCostUsd =
    typeof b.estimatedCostUsd === 'number' && Number.isFinite(b.estimatedCostUsd)
      ? b.estimatedCostUsd
      : typeof b.totalEstimatedCostUsd === 'number' && Number.isFinite(b.totalEstimatedCostUsd)
        ? b.totalEstimatedCostUsd
        : typeof c?.totalEstimatedCostUsd === 'number' && Number.isFinite(c.totalEstimatedCostUsd)
          ? c.totalEstimatedCostUsd
          : undefined;

  const tierBreakdown = normalizeTierBreakdown(b.tierBreakdown ?? b.byTier ?? c?.byTier);

  return {
    dateKey: typeof b.dateKey === 'string' ? b.dateKey : new Date().toISOString().slice(0, 10),
    totalTokens,
    dailyTokenBudget,
    utilizationRatio,
    requestsCount,
    ...(activeTier ? { activeTier } : {}),
    ...(desiredTier ? { desiredTier } : {}),
    ...(budgetDowngraded !== undefined ? { budgetDowngraded } : {}),
    ...(downgradeReason ? { downgradeReason } : {}),
    ...(cacheHitRate !== undefined ? { cacheHitRate } : {}),
    ...(cachedTokens !== undefined ? { cachedTokens } : {}),
    ...(estimatedCostUsd !== undefined ? { estimatedCostUsd } : {}),
    ...(tierBreakdown ? { tierBreakdown } : {}),
  };
}

/**
 * Fetches Orion daily token budget and Gemini privacy tier metadata from `/api/orion/budget`.
 * Uses `credentials: 'include'` and existing API headers so it works in both `owner_session`
 * and legacy `META_API_KEY` modes without exposing or caching sensitive credentials.
 */
export async function fetchOrionPrivacyBudgetStatus(
  overrideConfig?: Partial<ServerConnectionConfig>,
): Promise<OrionPrivacyBudgetStatus> {
  try {
    const res = await apiFetch(
      '/api/orion/budget',
      { method: 'GET', credentials: 'include', cache: 'no-store' },
      overrideConfig,
    );
    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      budget?: unknown;
      costEstimate?: unknown;
      privacy?: OrionPrivacyBudgetStatus['privacy'];
      error?: string;
    };
    if (!res.ok || payload.ok !== true) {
      return {
        ok: false,
        status: res.status,
        error: payload.error || `Servidor respondeu com HTTP ${res.status}.`,
      };
    }
    return {
      ok: true,
      status: res.status,
      budget: normalizeOrionBudgetPayload(payload.budget, payload.costEstimate),
      privacy: payload.privacy,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Não foi possível consultar privacidade e orçamento.',
    };
  }
}

export interface OrionRoutingStatusResult extends OrionPrivacyBudgetStatus {
  fallback: boolean;
  routing?: Record<string, unknown> | null;
  storage?: 'postgres' | 'memory';
}

/**
 * Read-only fetch for P7 routing policy and cost/cache telemetry from `/api/orion/routing`.
 * Falls back gracefully (`fallback: true`) when the endpoint is not yet deployed.
 */
export async function fetchOrionRoutingStatus(
  overrideConfig?: Partial<ServerConnectionConfig>,
): Promise<OrionRoutingStatusResult> {
  try {
    const res = await apiFetch(
      '/api/orion/routing',
      { method: 'GET', credentials: 'include', cache: 'no-store' },
      overrideConfig,
    );
    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      routing?: Record<string, unknown> | null;
      budget?: unknown;
      costEstimate?: unknown;
      storage?: 'postgres' | 'memory';
      privacy?: OrionPrivacyBudgetStatus['privacy'];
      error?: string;
    };
    if (!res.ok || payload.ok !== true) {
      return {
        ok: false,
        fallback: true,
        status: res.status,
        error:
          res.status === 404
            ? 'Endpoint de telemetria de roteamento ainda não está ativo neste servidor.'
            : payload.error || `Servidor respondeu com HTTP ${res.status}.`,
      };
    }
    return {
      ok: true,
      fallback: false,
      status: res.status,
      routing: payload.routing ?? null,
      storage: payload.storage,
      budget: normalizeOrionBudgetPayload(payload.budget, payload.costEstimate),
      privacy: payload.privacy,
    };
  } catch (err) {
    return {
      ok: false,
      fallback: true,
      error: err instanceof Error ? err.message : 'Não foi possível consultar o roteamento do Orion.',
    };
  }
}

export interface OwnerSessionConfigResult {
  ok: boolean;
  authMode?: 'owner_session' | 'api_key';
  ownerSessionConfigured?: boolean;
  googleClientId?: string | null;
  error?: string;
}

/**
 * Fetches non-secret session discovery metadata (`authMode`, public `googleClientId`)
 * so the frontend can render the official Sign In with Google (GIS) button.
 */
export async function fetchOwnerSessionConfig(
  overrideConfig?: Partial<ServerConnectionConfig>,
): Promise<OwnerSessionConfigResult> {
  try {
    const res = await apiFetch(
      '/api/auth/session/config',
      { method: 'GET', credentials: 'include', cache: 'no-store' },
      overrideConfig,
    );
    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      authMode?: 'owner_session' | 'api_key';
      ownerSessionConfigured?: boolean;
      googleClientId?: string | null;
      error?: string;
    };
    if (!res.ok || payload.ok !== true) {
      return {
        ok: false,
        error: payload.error || `Servidor respondeu com HTTP ${res.status}.`,
      };
    }
    return {
      ok: true,
      authMode: payload.authMode,
      ownerSessionConfigured: Boolean(payload.ownerSessionConfigured),
      googleClientId: typeof payload.googleClientId === 'string' && payload.googleClientId.trim()
        ? payload.googleClientId.trim()
        : null,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Não foi possível consultar a configuração de autenticação.',
    };
  }
}

// ── P3: Orion Proactivity API Client Helpers ─────────────────────────────────

export type ProactivityAutomationKind =
  | 'morning_briefing'
  | 'evening_briefing'
  | 'weekly_review'
  | 'monthly_close'
  | 'deadline_alert'
  | 'custom_routine';

export interface ProactivityRuleDto {
  id: string;
  name: string;
  kind: ProactivityAutomationKind;
  enabled: boolean;
  paused?: boolean;
  timezone: string;
  hour: number;
  minute: number;
  daysOfWeek?: number[];
  dayOfMonth?: number;
  catchUpMinutes?: number;
  quietHours?: {
    startHour: number;
    endHour: number;
  };
}

export interface ProactivityRunDto {
  idempotencyKey: string;
  ruleId: string;
  ruleName: string;
  kind: ProactivityAutomationKind;
  status:
    | 'running'
    | 'succeeded'
    | 'failed'
    | 'interrupted'
    | 'halted_kill_switch'
    | 'skipped_quiet_hours'
    | 'skipped_paused'
    | 'duplicate';
  executedAtIso: string;
  attempts: number;
  maxAttempts: number;
  durationMs: number;
  nextRetryAtIso?: string;
  error?: string;
  output?: {
    summary: string;
    deliveredChannel?: 'in_app' | 'push' | 'telegram' | 'none';
    details?: Record<string, unknown>;
  };
}

export interface ProactivityKillSwitchDto {
  active: boolean;
  reason?: string;
  updatedAtIso?: string;
}

export interface ProactivityNotificationDto {
  id: string;
  ruleId: string;
  idempotencyKey: string;
  kind: ProactivityAutomationKind;
  title: string;
  body: string;
  channel: 'in_app' | 'push' | 'telegram';
  createdAtIso: string;
  readAtIso?: string;
}

export interface ProactivityOverviewResult {
  ok: boolean;
  storage?: 'postgres' | 'memory';
  killSwitch?: ProactivityKillSwitchDto;
  rules?: ProactivityRuleDto[];
  runs?: ProactivityRunDto[];
  notifications?: ProactivityNotificationDto[];
  error?: string;
}

export async function fetchProactivityOverview(
  overrideConfig?: Partial<ServerConnectionConfig>,
): Promise<ProactivityOverviewResult> {
  try {
    const [rulesRes, runsRes, notifRes] = await Promise.all([
      apiFetch('/api/automations/rules', { method: 'GET', credentials: 'include', cache: 'no-store' }, overrideConfig),
      apiFetch('/api/automations/runs?limit=25', { method: 'GET', credentials: 'include', cache: 'no-store' }, overrideConfig),
      apiFetch('/api/automations/notifications?limit=20', { method: 'GET', credentials: 'include', cache: 'no-store' }, overrideConfig),
    ]);

    if (!rulesRes.ok) {
      const errPayload = (await rulesRes.json().catch(() => ({}))) as { error?: string };
      return { ok: false, error: errPayload.error || `Servidor respondeu com HTTP ${rulesRes.status}.` };
    }

    const rulesPayload = (await rulesRes.json().catch(() => ({}))) as {
      ok?: boolean;
      storage?: 'postgres' | 'memory';
      killSwitch?: ProactivityKillSwitchDto;
      rules?: ProactivityRuleDto[];
    };
    const runsPayload = (await runsRes.json().catch(() => ({}))) as {
      runs?: ProactivityRunDto[];
    };
    const notifPayload = (await notifRes.json().catch(() => ({}))) as {
      notifications?: ProactivityNotificationDto[];
    };

    return {
      ok: true,
      storage: rulesPayload.storage ?? 'memory',
      killSwitch: rulesPayload.killSwitch ?? { active: false },
      rules: Array.isArray(rulesPayload.rules) ? rulesPayload.rules : [],
      runs: Array.isArray(runsPayload.runs) ? runsPayload.runs : [],
      notifications: Array.isArray(notifPayload.notifications) ? notifPayload.notifications : [],
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Não foi possível carregar automações do servidor.',
    };
  }
}

export async function saveProactivityRule(
  rule: ProactivityRuleDto,
  overrideConfig?: Partial<ServerConnectionConfig>,
): Promise<{ ok: boolean; rule?: ProactivityRuleDto; error?: string }> {
  try {
    const res = await apiFetch(
      `/api/automations/rules/${encodeURIComponent(rule.id)}`,
      {
        method: 'PUT',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(rule),
      },
      overrideConfig,
    );
    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      rule?: ProactivityRuleDto;
      error?: string;
    };
    if (!res.ok || payload.ok !== true) {
      return { ok: false, error: payload.error || `Falha ao salvar regra (HTTP ${res.status}).` };
    }
    return { ok: true, rule: payload.rule };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao salvar regra.' };
  }
}

export async function deleteProactivityRule(
  ruleId: string,
  overrideConfig?: Partial<ServerConnectionConfig>,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await apiFetch(
      `/api/automations/rules/${encodeURIComponent(ruleId)}`,
      { method: 'DELETE', credentials: 'include', cache: 'no-store' },
      overrideConfig,
    );
    const payload = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || payload.ok !== true) {
      return { ok: false, error: payload.error || `Falha ao remover regra (HTTP ${res.status}).` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao remover regra.' };
  }
}

export async function toggleProactivityKillSwitch(
  active: boolean,
  reason?: string,
  overrideConfig?: Partial<ServerConnectionConfig>,
): Promise<{ ok: boolean; killSwitch?: ProactivityKillSwitchDto; error?: string }> {
  try {
    const res = await apiFetch(
      '/api/automations/kill-switch',
      {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active, ...(reason ? { reason } : {}) }),
      },
      overrideConfig,
    );
    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      killSwitch?: ProactivityKillSwitchDto;
      error?: string;
    };
    if (!res.ok || payload.ok !== true) {
      return { ok: false, error: payload.error || `Falha ao atualizar Kill Switch (HTTP ${res.status}).` };
    }
    return { ok: true, killSwitch: payload.killSwitch };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao atualizar Kill Switch.' };
  }
}

export async function triggerProactivityTick(
  params?: { execute?: boolean; nowIso?: string },
  overrideConfig?: Partial<ServerConnectionConfig>,
): Promise<{
  ok: boolean;
  dueCount?: number;
  executedCount?: number;
  killSwitchActive?: boolean;
  error?: string;
}> {
  try {
    const res = await apiFetch(
      '/api/automations/tick',
      {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          useStoredRules: true,
          execute: params?.execute !== false,
          ...(params?.nowIso ? { nowIso: params.nowIso } : {}),
        }),
      },
      overrideConfig,
    );
    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      dueCount?: number;
      executedRuns?: unknown[];
      killSwitchActive?: boolean;
      error?: string;
    };
    if (!res.ok || payload.ok !== true) {
      return { ok: false, error: payload.error || `Falha ao executar tick (HTTP ${res.status}).` };
    }
    return {
      ok: true,
      dueCount: payload.dueCount ?? 0,
      executedCount: Array.isArray(payload.executedRuns) ? payload.executedRuns.length : 0,
      killSwitchActive: Boolean(payload.killSwitchActive),
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao disparar tick.' };
  }
}

export async function ackProactivityNotification(
  notificationId: string,
  overrideConfig?: Partial<ServerConnectionConfig>,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await apiFetch(
      `/api/automations/notifications/${encodeURIComponent(notificationId)}/ack`,
      { method: 'POST', credentials: 'include', cache: 'no-store' },
      overrideConfig,
    );
    const payload = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || payload.ok !== true) {
      return { ok: false, error: payload.error || `Falha ao confirmar notificação (HTTP ${res.status}).` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao marcar notificação.' };
  }
}

// ── P5: Encrypted Backup Metadata Registry Client Helpers ────────────────────

export interface BackupMetadataDto {
  id: string;
  accountId: string;
  label: string;
  kind: 'manual' | 'auto' | 'pre_restore';
  schemaVersion: number;
  byteSize: number;
  outerSha256: string;
  domains: string[];
  hasRecoveryKeySlot: boolean;
  integrityStatus: 'verified' | 'unverified' | 'corrupted';
  storageTarget: 'local_indexeddb' | 'local_file' | 'cloudflare_r2';
  createdAtIso: string;
  verifiedAtIso?: string;
}

export async function fetchBackupMetadataList(
  accountId: string,
  overrideConfig?: Partial<ServerConnectionConfig>,
): Promise<{
  ok: boolean;
  storage?: 'postgres' | 'memory';
  r2Configured?: boolean;
  backups?: BackupMetadataDto[];
  error?: string;
}> {
  try {
    const res = await apiFetch(
      `/api/backups/metadata?accountId=${encodeURIComponent(accountId)}`,
      { method: 'GET', credentials: 'include', cache: 'no-store' },
      overrideConfig,
    );
    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      storage?: 'postgres' | 'memory';
      r2Configured?: boolean;
      backups?: BackupMetadataDto[];
      error?: string;
    };
    if (!res.ok || payload.ok !== true) {
      return { ok: false, error: payload.error || `HTTP ${res.status}` };
    }
    return {
      ok: true,
      storage: payload.storage ?? 'memory',
      r2Configured: Boolean(payload.r2Configured),
      backups: Array.isArray(payload.backups) ? payload.backups : [],
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Offline' };
  }
}

export async function syncBackupMetadataRecord(
  record: BackupMetadataDto,
  overrideConfig?: Partial<ServerConnectionConfig>,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await apiFetch(
      '/api/backups/metadata',
      {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...record, sha256: record.outerSha256 }),
      },
      overrideConfig,
    );
    const payload = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    return res.ok && payload.ok === true
      ? { ok: true }
      : { ok: false, error: payload.error || `HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Offline' };
  }
}

export async function markBackupMetadataVerified(
  backupId: string,
  params: { accountId: string; integrityStatus: 'verified' | 'corrupted'; verifiedAtIso?: string },
  overrideConfig?: Partial<ServerConnectionConfig>,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await apiFetch(
      `/api/backups/metadata/${encodeURIComponent(backupId)}/verify`,
      {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      },
      overrideConfig,
    );
    const payload = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    return res.ok && payload.ok === true
      ? { ok: true }
      : { ok: false, error: payload.error || `HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Offline' };
  }
}

export async function deleteBackupMetadataRecord(
  backupId: string,
  accountId: string,
  overrideConfig?: Partial<ServerConnectionConfig>,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await apiFetch(
      `/api/backups/metadata/${encodeURIComponent(backupId)}?accountId=${encodeURIComponent(accountId)}`,
      { method: 'DELETE', credentials: 'include', cache: 'no-store' },
      overrideConfig,
    );
    const payload = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    return res.ok && payload.ok === true
      ? { ok: true }
      : { ok: false, error: payload.error || `HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Offline' };
  }
}

export interface OrionMemoryRecordDto {
  id: string;
  content: string;
  category?: string;
  layer?: 'semantic' | 'episodic' | 'procedural';
  projectId?: string | null;
  source?: 'orion' | 'usuario';
  relevanceScore?: number;
  contradictionDetected?: boolean;
  supersededBy?: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface OrionMemoriesFetchResult {
  ok: boolean;
  fallback: boolean;
  storage?: 'pgvector' | 'postgres' | 'memory' | 'local';
  status?: number;
  memories: OrionMemoryRecordDto[];
  error?: string;
}

/**
 * Read-only fetch for P6 semantic/temporal Orion memories with explicit project scoping.
 * Gracefully signals `fallback: true` when the endpoint is unavailable so UI can render
 * local memories without errors or silent cross-project leakage.
 */
export async function fetchOrionMemories(
  params?: {
    projectId?: string;
    query?: string;
    layer?: 'semantic' | 'episodic' | 'procedural';
    limit?: number;
  },
  overrideConfig?: Partial<ServerConnectionConfig>,
): Promise<OrionMemoriesFetchResult> {
  const search = new URLSearchParams();
  if (params?.projectId && params.projectId.trim()) {
    search.set('projectId', params.projectId.trim());
  }
  if (params?.query && params.query.trim()) {
    search.set('q', params.query.trim());
  }
  if (params?.layer) {
    search.set('layer', params.layer);
  }
  if (typeof params?.limit === 'number' && Number.isFinite(params.limit) && params.limit > 0) {
    search.set('limit', String(Math.min(100, Math.floor(params.limit))));
  }
  const qs = search.toString();
  const path = qs ? `/api/orion/memories?${qs}` : '/api/orion/memories';

  try {
    const res = await apiFetch(
      path,
      { method: 'GET', credentials: 'include', cache: 'no-store' },
      overrideConfig,
    );
    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      storage?: OrionMemoriesFetchResult['storage'];
      memories?: unknown;
      error?: string;
    };
    if (!res.ok || payload.ok !== true || !Array.isArray(payload.memories)) {
      return {
        ok: false,
        fallback: true,
        status: res.status,
        memories: [],
        error:
          res.status === 404
            ? 'Endpoint de memória semântica ainda não está ativo neste servidor.'
            : payload.error || `Servidor respondeu com HTTP ${res.status}.`,
      };
    }
    const memories: OrionMemoryRecordDto[] = payload.memories
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item, idx): OrionMemoryRecordDto => ({
        id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `remote-${idx}`,
        content: typeof item.content === 'string' ? item.content : '',
        category: typeof item.category === 'string' ? item.category : undefined,
        layer:
          item.layer === 'semantic' || item.layer === 'episodic' || item.layer === 'procedural'
            ? item.layer
            : undefined,
        projectId: typeof item.projectId === 'string' && item.projectId.trim() ? item.projectId.trim() : null,
        source: item.source === 'orion' || item.source === 'usuario' ? item.source : undefined,
        relevanceScore:
          typeof item.relevanceScore === 'number' && Number.isFinite(item.relevanceScore)
            ? Math.max(0, Math.min(1, item.relevanceScore))
            : undefined,
        contradictionDetected: Boolean(item.contradictionDetected),
        supersededBy:
          typeof item.supersededBy === 'string' && item.supersededBy.trim() ? item.supersededBy.trim() : null,
        createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
        updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : undefined,
      }))
      .filter((m) => m.content.trim().length > 0);

    return {
      ok: true,
      fallback: false,
      storage: payload.storage,
      status: res.status,
      memories,
    };
  } catch (err) {
    return {
      ok: false,
      fallback: true,
      memories: [],
      error: err instanceof Error ? err.message : 'Servidor indisponível para leitura de memórias.',
    };
  }
}

