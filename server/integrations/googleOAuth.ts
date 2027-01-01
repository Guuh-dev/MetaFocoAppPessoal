import crypto from 'node:crypto';
import type { IntegrationConnection, IntegrationCredentials, IntegrationProvider } from './engineTypes.ts';

export class IntegrationOAuthError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(message: string, code: string, status = 502) {
    super(message);
    this.name = 'IntegrationOAuthError';
    this.code = code;
    this.status = status;
  }
}

export interface GoogleOAuthRuntimeConfig {
  clientId: string;
  clientSecret: string;
  appUrl: string;
  configured: boolean;
}

export function cleanEnv(value: string | undefined): string {
  const trimmed = (value || '').trim();
  if (!trimmed || /^<.*>$/.test(trimmed) || /^MY_/.test(trimmed)) return '';
  return trimmed;
}

const LOCAL_OAUTH_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Canonical redirect origin for integration OAuth. Only configured environment values are trusted;
 * request headers (Origin/Host) are never used. Staging/production require HTTPS, and a configured
 * but invalid value fails closed instead of falling through to a lower-priority setting.
 */
export function resolveTrustedOAuthRedirectOrigin(env: NodeJS.ProcessEnv): string | null {
  const nodeEnv = (env.NODE_ENV || '').trim().toLowerCase();
  const metaEnv = (env.META_ENV || '').trim().toLowerCase();
  const strict = nodeEnv === 'production' || metaEnv === 'staging' || metaEnv === 'production';
  const raw = cleanEnv(env.APP_URL) || cleanEnv(env.META_BACKEND_URL) || cleanEnv(env.META_OWNER_ORIGIN);
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.username || parsed.password) return null;
    if (parsed.protocol === 'https:') return parsed.origin;
    if (parsed.protocol === 'http:' && !strict && LOCAL_OAUTH_HOSTS.has(parsed.hostname)) return parsed.origin;
    return null;
  } catch {
    return null;
  }
}

export function getIntegrationGoogleConfig(env: NodeJS.ProcessEnv): GoogleOAuthRuntimeConfig {
  const clientId = cleanEnv(env.GOOGLE_OAUTH_CLIENT_ID) || cleanEnv(env.GOOGLE_CLIENT_ID);
  const clientSecret = cleanEnv(env.GOOGLE_OAUTH_CLIENT_SECRET);
  const appUrl = resolveTrustedOAuthRedirectOrigin(env) || '';
  return { clientId, clientSecret, appUrl, configured: Boolean(clientId && clientSecret && appUrl) };
}

export function resolveIntegrationOAuthRedirectUri(env: NodeJS.ProcessEnv): string | null {
  const origin = resolveTrustedOAuthRedirectOrigin(env);
  if (!origin) return null;
  // Reuse the callback URI already registered for the staging OAuth client.
  return `${origin}/api/auth/google/callback`;
}

export function createGooglePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(48).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

export function buildGoogleOAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  scopes: string[];
  state: string;
  codeChallenge: string;
  includeGrantedScopes?: boolean;
}): string {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  // openid/email are not required for API access; request only the integration scopes.
  url.searchParams.set('scope', Array.from(new Set(params.scopes)).join(' '));
  url.searchParams.set('state', params.state);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('include_granted_scopes', params.includeGrantedScopes ? 'true' : 'false');
  return url.toString();
}

export interface GoogleTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  token_type?: string;
  id_token?: string;
  error?: string;
  error_description?: string;
}

function sanitizeOAuthErrorDescription(text: string): string {
  return String(text || '')
    .replace(/(access_token|refresh_token|id_token|client_secret)=([^&\s"']+)/gi, '$1=[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

async function parseTokenResponse(response: Response): Promise<GoogleTokenResponse> {
  const data = (await response.json().catch(() => ({}))) as GoogleTokenResponse;
  return data && typeof data === 'object' ? data : {};
}

export async function exchangeGoogleAuthorizationCode(params: {
  fetchImpl?: typeof fetch;
  clientId: string;
  clientSecret: string;
  code: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<Required<Pick<GoogleTokenResponse, 'access_token'>> & GoogleTokenResponse> {
  const fetchFn = params.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    code: params.code,
    client_id: params.clientId,
    client_secret: params.clientSecret,
    redirect_uri: params.redirectUri,
    code_verifier: params.codeVerifier,
    grant_type: 'authorization_code',
  });
  let response: Response;
  try {
    response = await fetchFn('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new IntegrationOAuthError('Falha de rede ao trocar o código OAuth com o Google.', 'OAUTH_NETWORK', 502);
  }
  const data = await parseTokenResponse(response);
  if (!response.ok || typeof data.access_token !== 'string' || !data.access_token) {
    throw new IntegrationOAuthError(
      `Google recusou a troca do código OAuth (${sanitizeOAuthErrorDescription(data.error || String(response.status))}).`,
      data.error === 'invalid_grant' ? 'OAUTH_INVALID_GRANT' : 'OAUTH_EXCHANGE_FAILED',
      response.status === 400 ? 400 : 502,
    );
  }
  return data as Required<Pick<GoogleTokenResponse, 'access_token'>> & GoogleTokenResponse;
}

export async function refreshGoogleAccessToken(params: {
  fetchImpl?: typeof fetch;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}): Promise<GoogleTokenResponse> {
  const fetchFn = params.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    client_id: params.clientId,
    client_secret: params.clientSecret,
    refresh_token: params.refreshToken,
    grant_type: 'refresh_token',
  });
  let response: Response;
  try {
    response = await fetchFn('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new IntegrationOAuthError('Falha de rede ao renovar o token Google.', 'OAUTH_REFRESH_NETWORK', 502);
  }
  const data = await parseTokenResponse(response);
  if (!response.ok || typeof data.access_token !== 'string' || !data.access_token) {
    const revoked = data.error === 'invalid_grant';
    throw new IntegrationOAuthError(
      revoked
        ? 'A autorização Google expirou ou foi revogada. Reconecte a integração.'
        : `Google recusou a renovação do token (${sanitizeOAuthErrorDescription(data.error || String(response.status))}).`,
      revoked ? 'OAUTH_REVOKED' : 'OAUTH_REFRESH_FAILED',
      revoked ? 401 : 502,
    );
  }
  return data;
}

export async function revokeGoogleToken(params: {
  fetchImpl?: typeof fetch;
  token: string;
}): Promise<boolean> {
  const fetchFn = params.fetchImpl ?? fetch;
  try {
    const response = await fetchFn(
      `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(params.token)}`,
      { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(10_000) },
    );
    return response.ok;
  } catch {
    return false;
  }
}

export async function fetchGoogleUserInfo(params: {
  fetchImpl?: typeof fetch;
  accessToken: string;
}): Promise<{ sub?: string; email?: string; name?: string } | null> {
  const fetchFn = params.fetchImpl ?? fetch;
  try {
    const response = await fetchFn('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${params.accessToken}` },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return null;
    const data = (await response.json().catch(() => null)) as { sub?: string; email?: string; name?: string } | null;
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

export function parseGrantedScopes(raw: string | undefined, fallback: string[]): string[] {
  const parsed = String(raw || '').split(/\s+/).map((s) => s.trim()).filter(Boolean);
  return parsed.length > 0 ? parsed : [...fallback];
}

export function parseExplicitScopes(raw: string | undefined): string[] {
  return Array.from(new Set(String(raw || '').split(/\s+/).map((s) => s.trim()).filter(Boolean)));
}

/**
 * Validates that a set of scopes matches the strict read-only contract without
 * unknown, missing, or broader permissions. Never includes token values in errors.
 */
export function validateStrictScopes(
  grantedScopes: string[],
  allowedScopes: string[],
): { ok: true; scopes: string[] } | { ok: false; reason: 'missing_required' | 'excessive_or_unknown'; unexpected: string[]; missing: string[] } {
  const uniqueGranted = Array.from(new Set(grantedScopes.map((s) => s.trim()).filter(Boolean)));
  const allowedSet = new Set(allowedScopes);
  const unexpected = uniqueGranted.filter((s) => !allowedSet.has(s));
  if (unexpected.length > 0) {
    return { ok: false, reason: 'excessive_or_unknown', unexpected, missing: [] };
  }
  const missing = allowedScopes.filter((s) => !uniqueGranted.includes(s));
  if (missing.length > 0) {
    return { ok: false, reason: 'missing_required', unexpected: [], missing };
  }
  return { ok: true, scopes: uniqueGranted };
}

export function applyGoogleTokenToConnection(params: {
  existing?: IntegrationConnection | null;
  accountId: string;
  provider: IntegrationProvider;
  token: GoogleTokenResponse;
  requestedScopes: string[];
  user?: { sub?: string; email?: string; name?: string } | null;
  nowMs?: number;
  replaceScopes?: boolean;
}): IntegrationConnection {
  const now = params.nowMs ?? Date.now();
  const existing = params.existing;
  const previous: IntegrationCredentials = existing?.credentials ?? {};
  const refreshToken = params.token.refresh_token?.trim() || (params.replaceScopes ? undefined : previous.refreshToken);
  const grantedScopesRaw = params.token.scope
    ? parseGrantedScopes(params.token.scope, params.requestedScopes)
    : params.replaceScopes
      ? []
      : existing?.scopes?.length
        ? existing.scopes
        : params.requestedScopes;
  const nextScopes = params.replaceScopes
    ? Array.from(new Set(grantedScopesRaw))
    : Array.from(new Set([...(existing?.scopes ?? []), ...grantedScopesRaw]));
  const credentials: IntegrationCredentials = {
    accessToken: params.token.access_token,
    ...(refreshToken ? { refreshToken } : {}),
    tokenType: params.token.token_type || previous.tokenType || 'Bearer',
    grantedScopes: grantedScopesRaw.join(' '),
  };
  const expiresIn = typeof params.token.expires_in === 'number' ? params.token.expires_in : 3600;
  return {
    accountId: params.accountId,
    provider: params.provider,
    status: 'connected',
    authKind: 'oauth2',
    externalAccountId: params.user?.sub || existing?.externalAccountId,
    externalAccountLabel: params.user?.email || existing?.externalAccountLabel,
    scopes: nextScopes,
    credentials,
    tokenExpiresAt: new Date(now + Math.max(30, expiresIn - 30) * 1000).toISOString(),
    settings: existing?.settings ?? {},
    lastSyncAt: existing?.lastSyncAt,
    createdAt: existing?.createdAt ?? new Date(now).toISOString(),
    updatedAt: new Date(now).toISOString(),
  };
}
