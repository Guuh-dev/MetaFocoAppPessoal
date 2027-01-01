import type { Request, RequestHandler, Response } from 'express';
import { OAuth2Client, type TokenPayload } from 'google-auth-library';
import { Pool } from 'pg';
import { isAuthorizedCronTickRequest } from '../middleware/security';
import { buildSafePgPoolConfig } from '../mcp/pgBackend';
import { OwnerSessionRepository, type OwnerSession, type SessionQuery } from './ownerSessionRepository';

const COOKIE_NAME = '__Host-meta_session';
const TTL_SECONDS = 12 * 60 * 60;
const VALID_GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

export interface OwnerSessionStore {
  issue(subject: string, ttlSeconds: number): Promise<{ token: string; session: OwnerSession }>;
  authenticate(token: string): Promise<OwnerSession | null>;
  revoke(subject: string, id: string): Promise<boolean>;
}
export type VerifyOwnerIdentity = (idToken: string, audience: string) => Promise<string | null>;
export interface OwnerSessionMiddleware extends RequestHandler {
  dispose?: () => Promise<void>;
}
export type OwnerSessionLoginFailureReason =
  | 'google_verification_failed'
  | 'google_claims_rejected'
  | 'owner_subject_mismatch';

type OwnerIdentityVerification =
  | { ok: true; subject: string }
  | { ok: false; reason: Extract<OwnerSessionLoginFailureReason, 'google_verification_failed' | 'google_claims_rejected'> };

/**
 * Emits a fixed, non-sensitive diagnostic label for a rejected owner login.
 * Never include error objects, tokens, claims, e-mail addresses, subjects or client IDs.
 */
function logOwnerSessionLoginFailure(reason: OwnerSessionLoginFailureReason): void {
  console.warn(JSON.stringify({ event: 'owner_session_login_failed', reason }));
}

/**
 * Strictly validates Google OIDC ID token claims beyond signature verification:
 * issuer, exact audience, expiration, email_verified (when email present), and subject.
 */
export function validateGoogleIdTokenPayload(
  payload: Partial<TokenPayload> | null | undefined,
  expectedAudience: string,
  nowMs = Date.now(),
): string | null {
  if (!payload || typeof payload !== 'object') return null;
  if (typeof payload.iss !== 'string' || !VALID_GOOGLE_ISSUERS.has(payload.iss)) return null;
  if (typeof payload.aud !== 'string' || payload.aud !== expectedAudience) return null;
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp * 1000 <= nowMs) {
    return null;
  }
  if (typeof payload.iat === 'number' && payload.iat * 1000 > nowMs + 300_000) {
    return null;
  }
  if (typeof payload.email === 'string' && payload.email.length > 0 && payload.email_verified !== true) {
    return null;
  }
  const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  return sub || null;
}

export async function verifyGoogleOwnerIdentity(idToken: string, audience: string): Promise<string | null> {
  const ticket = await new OAuth2Client().verifyIdToken({ idToken, audience });
  return validateGoogleIdTokenPayload(ticket.getPayload(), audience);
}

async function verifyGoogleOwnerIdentityForLogin(idToken: string, audience: string): Promise<OwnerIdentityVerification> {
  let payload: Partial<TokenPayload> | null | undefined;
  try {
    const ticket = await new OAuth2Client().verifyIdToken({ idToken, audience });
    payload = ticket.getPayload();
  } catch {
    // The library error message may embed the raw token, claims or audience; discard it entirely.
    return { ok: false, reason: 'google_verification_failed' };
  }
  const subject = validateGoogleIdTokenPayload(payload, audience);
  return subject ? { ok: true, subject } : { ok: false, reason: 'google_claims_rejected' };
}

export function validOwnerSessionOrigin(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && parsed.origin === value && !parsed.username && !parsed.password;
  } catch { return false; }
}

function readCookie(req: Request): string | null {
  const parts = (req.headers.cookie || '').split(';').map((p) => p.trim());
  const matches = parts.filter((part) => part.startsWith(`${COOKIE_NAME}=`));
  if (matches.length !== 1) return null;
  return matches[0].slice(COOKIE_NAME.length + 1);
}

function resolveCookieSameSite(env: NodeJS.ProcessEnv): 'Strict' | 'None' {
  const raw = (env.META_OWNER_COOKIE_SAMESITE || '').trim().toLowerCase();
  return raw === 'none' ? 'None' : 'Strict';
}

function setSessionCookie(res: Response, token: string, maxAge: number, sameSite: 'Strict' | 'None'): void {
  const sameSitePart = sameSite === 'None' ? 'SameSite=None; Partitioned' : 'SameSite=Strict';
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=${token}; Path=/; HttpOnly; Secure; ${sameSitePart}; Max-Age=${maxAge}`);
}

export function createOwnerSessionMiddleware(options: {
  env: NodeJS.ProcessEnv;
  store?: OwnerSessionStore;
  verify?: VerifyOwnerIdentity;
}): OwnerSessionMiddleware {
  const { env } = options;
  const clientId = (env.META_OWNER_GOOGLE_CLIENT_ID || '').trim();
  const ownerSubject = (env.META_OWNER_GOOGLE_SUB || '').trim();
  const origin = (env.META_OWNER_ORIGIN || '').trim();
  const sameSite = resolveCookieSameSite(env);
  const connectionString = (env.META_OWNER_DATABASE_URL || '').trim();
  const configured = Boolean(clientId && ownerSubject && validOwnerSessionOrigin(origin) && (options.store || connectionString));
  let ownedPool: Pool | null = null;
  if (!options.store && connectionString) {
    ownedPool = new Pool(buildSafePgPoolConfig(connectionString, env));
    // Idle database errors must not become unhandled 'error' events that crash the process.
    ownedPool.on('error', () => {
      console.error(JSON.stringify({ event: 'owner_session_pool_error', message: 'PostgreSQL owner-session pool error' }));
    });
  }
  const store = options.store || (ownedPool
    ? new OwnerSessionRepository(ownedPool as unknown as SessionQuery)
    : null);
  const customVerify = options.verify;
  async function verifyOwnerLogin(idToken: string): Promise<OwnerIdentityVerification> {
    if (!customVerify) return verifyGoogleOwnerIdentityForLogin(idToken, clientId);
    try {
      const subject = await customVerify(idToken, clientId);
      return subject ? { ok: true, subject } : { ok: false, reason: 'google_claims_rejected' };
    } catch {
      return { ok: false, reason: 'google_verification_failed' };
    }
  }
  // Local per-process throttle, not a substitute for a distributed edge limit.
  const attempts = new Map<string, { count: number; until: number }>();
  function loginAllowed(ip: string): boolean {
    const now = Date.now();
    for (const [key, entry] of attempts) if (entry.until <= now) attempts.delete(key);
    const entry = attempts.get(ip);
    if (entry) { entry.count += 1; return entry.count <= 5; }
    if (attempts.size >= 2048) return false;
    attempts.set(ip, { count: 1, until: now + 60_000 });
    return true;
  }

  const middleware: OwnerSessionMiddleware = (req, res, next) => {
    const path = req.path;
    if (path === '/auth/session' || path === '/auth/session/config') res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') return next();
    if (req.method === 'GET' && (path === '/health' || path === '/auth/google/callback' || path === '/auth/session/config')) return next();
    // WhatsApp Cloud API webhook is unauthenticated at the session layer on purpose:
    // GET verifies hub.verify_token and POST verifies X-Hub-Signature-256 inside the route.
    if (path === '/integrations/whatsapp/webhook' && (req.method === 'GET' || req.method === 'POST')) return next();
    if (!req.secure) {
      res.status(403).json({ error: 'HTTPS obrigatório.' });
      return;
    }

    // Least-privilege machine-to-machine auth strictly scoped to POST /api/automations/tick
    if (isAuthorizedCronTickRequest(req, env)) {
      return next();
    }

    if (!configured || !store) {
      res.status(503).json({ error: 'Serviço temporariamente indisponível.' });
      return;
    }
    const reqOrigin = req.get('origin');
    const originMatches = reqOrigin === origin;
    const secFetchSite = (req.get('sec-fetch-site') || '').trim().toLowerCase();
    const crossSiteBlocked = sameSite === 'Strict' && secFetchSite === 'cross-site';
    if (!['GET', 'HEAD'].includes(req.method) && (!originMatches || crossSiteBlocked)) {
      res.status(403).json({ error: 'Origem não autorizada.' });
      return;
    }
    void (async () => {
      if (path === '/auth/session' && req.method === 'POST') {
        if (!loginAllowed(req.ip || 'unknown')) {
          res.status(429).json({ error: 'Muitas tentativas. Tente novamente mais tarde.' });
          return;
        }
        if (!req.is('application/json') || typeof req.body?.idToken !== 'string' || req.body.idToken.length > 16384) {
          res.status(400).json({ error: 'Solicitação inválida.' });
          return;
        }
        const verification = await verifyOwnerLogin(req.body.idToken);
        if (!verification.ok) {
          logOwnerSessionLoginFailure(verification.reason);
          res.status(401).json({ error: 'Não autorizado.' });
          return;
        }
        if (verification.subject !== ownerSubject) {
          logOwnerSessionLoginFailure('owner_subject_mismatch');
          res.status(401).json({ error: 'Não autorizado.' });
          return;
        }
        const created = await store.issue(verification.subject, TTL_SECONDS);
        setSessionCookie(res, created.token, TTL_SECONDS, sameSite);
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({ ok: true });
        return;
      }
      const token = readCookie(req);
      const session = token ? await store.authenticate(token) : null;
      if (!session || session.ownerSubject !== ownerSubject) {
        res.status(401).json({ error: 'Não autorizado.' });
        return;
      }
      if (path === '/auth/session' && req.method === 'GET') {
        res.status(200).json({ ok: true, expiresAt: session.expiresAt.toISOString() });
        return;
      }
      if (path === '/auth/session' && req.method === 'DELETE') {
        await store.revoke(ownerSubject, session.id);
        setSessionCookie(res, '', 0, sameSite);
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({ ok: true });
        return;
      }
      (req as Request & { ownerSession?: { sub?: string } }).ownerSession = {
        sub: session.ownerSubject,
      };
      next();
    })().catch(() => {
      if (!res.headersSent) res.status(503).json({ error: 'Serviço temporariamente indisponível.' });
    });
  };
  if (ownedPool) {
    const poolToClose = ownedPool;
    middleware.dispose = async () => {
      await poolToClose.end().catch(() => {});
    };
  }
  return middleware;
}
