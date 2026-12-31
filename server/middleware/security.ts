import crypto from 'node:crypto';
import type express from 'express';

export const DEFAULT_CORS_ORIGINS: readonly string[] = [
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
];

const SAFE_HOST_HEADER_REGEX = /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/;

export function sanitizeHostHeader(rawHost: string | undefined, fallbackPort = 3000): string {
  const firstSegment = String(rawHost || '').split(',')[0].trim();
  if (firstSegment && SAFE_HOST_HEADER_REGEX.test(firstSegment)) {
    return firstSegment;
  }
  return `localhost:${fallbackPort}`;
}

export function getConfiguredApiKey(env: NodeJS.ProcessEnv = process.env): string {
  return (env.META_API_KEY || env.API_SECRET_KEY || '').trim();
}

export function getConfiguredCronSecret(env: NodeJS.ProcessEnv = process.env): string {
  return (env.META_CRON_SECRET || '').trim();
}

export function timingSafeKeyEquals(expected: string, provided: string): boolean {
  if (!expected || !provided) return false;
  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest();
  const providedDigest = crypto.createHash('sha256').update(provided, 'utf8').digest();
  return crypto.timingSafeEqual(expectedDigest, providedDigest);
}

export function extractCronSecretFromRequest(req: Pick<express.Request, 'headers'>): string {
  const cronHeader = req.headers['x-meta-cron-secret'];
  const cronStr = Array.isArray(cronHeader) ? cronHeader[0] : cronHeader;
  if (typeof cronStr === 'string' && cronStr.trim()) {
    return cronStr.trim();
  }
  const authHeader = req.headers.authorization;
  const authStr = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (typeof authStr === 'string') {
    const bearerMatch = authStr.match(/^Bearer\s+(.+)$/i);
    if (bearerMatch?.[1]) {
      return bearerMatch[1].trim();
    }
  }
  return '';
}

/**
 * Verifies dedicated Cloudflare Cron Worker credentials strictly scoped ONLY to
 * POST /api/automations/tick (never grants access to any other API endpoint).
 */
export function isAuthorizedCronTickRequest(
  req: Pick<express.Request, 'method' | 'path' | 'headers'>,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (req.method !== 'POST') return false;
  const normalizedPath = req.path.startsWith('/api/') ? req.path : `/api${req.path}`;
  if (normalizedPath !== '/api/automations/tick') return false;
  const expected = getConfiguredCronSecret(env);
  if (!expected || expected.length < 16) return false;
  const provided = extractCronSecretFromRequest(req);
  return timingSafeKeyEquals(expected, provided);
}

export function extractApiKeyFromRequest(req: Pick<express.Request, 'headers'>): string {
  const authHeader = req.headers.authorization;
  const authStr = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (typeof authStr === 'string') {
    const bearerMatch = authStr.match(/^Bearer\s+(.+)$/i);
    if (bearerMatch?.[1]) {
      return bearerMatch[1].trim();
    }
  }

  const metaKeyHeader = req.headers['x-meta-api-key'];
  const metaKeyStr = Array.isArray(metaKeyHeader) ? metaKeyHeader[0] : metaKeyHeader;
  if (typeof metaKeyStr === 'string' && metaKeyStr.trim()) {
    return metaKeyStr.trim();
  }

  const legacyKeyHeader = req.headers['x-api-key'];
  const legacyKeyStr = Array.isArray(legacyKeyHeader) ? legacyKeyHeader[0] : legacyKeyHeader;
  if (typeof legacyKeyStr === 'string' && legacyKeyStr.trim()) {
    return legacyKeyStr.trim();
  }

  return '';
}

function parseSingleOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'MY_APP_URL') return null;
  if (trimmed === 'capacitor://localhost') return 'capacitor://localhost';
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'capacitor:'
    ) {
      if (parsed.origin && parsed.origin !== 'null') {
        return parsed.origin;
      }
      if (parsed.protocol === 'capacitor:' && parsed.host) {
        return `capacitor://${parsed.host}`;
      }
    }
  } catch {
    // Ignore invalid URL entries
  }
  return null;
}

export function parseAllowedOrigins(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const origins = new Set<string>(DEFAULT_CORS_ORIGINS);
  if (env.APP_URL) {
    const appOrigin = parseSingleOrigin(env.APP_URL);
    if (appOrigin) origins.add(appOrigin);
  }
  if (env.META_OWNER_ORIGIN) {
    const ownerOrigin = parseSingleOrigin(env.META_OWNER_ORIGIN);
    if (ownerOrigin) origins.add(ownerOrigin);
  }
  if (env.CORS_ALLOWED_ORIGINS) {
    for (const part of env.CORS_ALLOWED_ORIGINS.split(',')) {
      const origin = parseSingleOrigin(part);
      if (origin) origins.add(origin);
    }
  }
  return origins;
}

export function isOriginAllowed(
  origin: string | undefined,
  hostHeader: string | undefined,
  allowedOrigins: Set<string>,
): boolean {
  if (!origin) return false;
  if (allowedOrigins.has(origin)) return true;
  if (hostHeader && SAFE_HOST_HEADER_REGEX.test(hostHeader.trim())) {
    const cleanHost = hostHeader.trim();
    if (origin === `http://${cleanHost}` || origin === `https://${cleanHost}`) {
      return true;
    }
  }
  return false;
}

export function createCorsMiddleware(options?: { env?: NodeJS.ProcessEnv }): express.RequestHandler {
  const env = options?.env ?? process.env;
  const allowedOrigins = parseAllowedOrigins(env);

  return (req, res, next) => {
    const originHeader = req.headers.origin;
    const origin = Array.isArray(originHeader) ? originHeader[0] : originHeader;
    const hostHeader = Array.isArray(req.headers.host) ? req.headers.host[0] : req.headers.host;

    if (origin) {
      res.vary('Origin');
      if (isOriginAllowed(origin, hostHeader, allowedOrigins)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        // The browser client always sends `credentials: 'include'` (apiClient/v3ApiClient),
        // so credentialed CORS requires this header in every auth mode. It is emitted
        // strictly for allowlisted origins; untrusted origins receive nothing.
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Content-Type, Authorization, X-META-API-Key, X-API-Key, X-Meta-Cron-Secret, X-Requested-With, Idempotency-Key',
        );
        res.setHeader('Access-Control-Max-Age', '600');
      }
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    next();
  };
}
