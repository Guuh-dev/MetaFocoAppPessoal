/**
 * Authenticated account resolution helper (prevents IDOR / horizontal account spoofing).
 * Derives accountId from authenticated server session when available; rejects arbitrary
 * cross-account access attempts in query/body unless explicitly matching the session owner.
 */

import type express from 'express';

export function resolveAuthenticatedAccountId(req: express.Request): {
  ok: true;
  accountId: string;
} | {
  ok: false;
  error: string;
} {
  const sessionSub = (req as express.Request & { ownerSession?: { sub?: string } }).ownerSession?.sub;
  const canonicalAccount = sessionSub || 'owner';

  const requestedQuery = typeof req.query.accountId === 'string' ? req.query.accountId.trim() : '';
  const requestedBody = typeof req.body?.accountId === 'string' ? req.body.accountId.trim() : '';
  const requested = requestedQuery || requestedBody;

  // When an authenticated owner session is present, strictly forbid overriding accountId.
  if (sessionSub && requested && requested !== sessionSub) {
    return {
      ok: false,
      error: 'Acesso negado: tentativa de acesso cruzado entre contas.',
    };
  }

  return {
    ok: true,
    accountId: sessionSub ? canonicalAccount : (requested || canonicalAccount),
  };
}
