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
      const res = await fetch(endpoint, { method: 'GET', cache: 'no-store' });
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!res.ok || contentType.includes('text/html')) {
        protectedAuthCache.set(endpoint, {
          canAutoAccess: false,
          expiresAt: Date.now() + PROTECTED_AUTH_CACHE_FAIL_TTL_MS,
        });
        return false;
      }

      const payload = (await res.json().catch(() => null)) as ServerHealthPayload | null;
      const canAccess = Boolean(payload && payload.ok === true && payload.authRequired === false);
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
