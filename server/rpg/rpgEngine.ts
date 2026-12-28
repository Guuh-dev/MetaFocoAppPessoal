/**
 * P18 — META RPG Engine:
 *   - Idempotent XP award ledger (prevents double-granting XP for the same completed action)
 *   - Skill progression across Finance, Study, Dev, Business, Health, and Objectives
 *   - Zero penalty for rest, sleep, or recovery days
 *   - Gamification toggle (`gamificationEnabled`) so users can disable XP/quests anytime
 *   - Persistent atomic storage + strict accountId isolation
 */

import express from 'express';
import { resolveAuthenticatedAccountId } from '../auth/requestAccount';
import {
  createDomainStateAccessor,
  mapDomainRouteError,
  normalizeDomainRouterOptions,
  type DomainRouterInput,
} from '../persistence/v3UnifiedApiBridge';

export type RpgSkillCategory = 'finance' | 'study' | 'dev' | 'business' | 'health' | 'objectives';

export interface RpgXpEvent {
  idempotencyKey: string;
  accountId: string;
  category: RpgSkillCategory;
  xp: number;
  reason: string;
  awardedAt: string;
}

export interface RpgProfile {
  accountId: string;
  gamificationEnabled: boolean;
  totalXp: number;
  level: number;
  skillXp: Record<RpgSkillCategory, number>;
  events: RpgXpEvent[];
}

export interface RpgStoreState {
  profiles: Record<string, RpgProfile>;
}

export function computeLevelFromXp(xp: number): number {
  const safe = Math.max(0, Math.floor(xp));
  return Math.floor(safe / 250) + 1;
}

function getOrCreateProfile(state: RpgStoreState, accountId: string): RpgProfile {
  if (!state.profiles[accountId]) {
    state.profiles[accountId] = {
      accountId,
      gamificationEnabled: true,
      totalXp: 0,
      level: 1,
      skillXp: { finance: 0, study: 0, dev: 0, business: 0, health: 0, objectives: 0 },
      events: [],
    };
  }
  return state.profiles[accountId];
}

export function awardXpIdempotent(
  state: RpgStoreState,
  params: {
    accountId: string;
    category: RpgSkillCategory;
    xp: number;
    reason: string;
    idempotencyKey: string;
  },
): { profile: RpgProfile; awarded: boolean; deduplicated: boolean } {
  const profile = getOrCreateProfile(state, params.accountId);
  if (!profile.gamificationEnabled) {
    return { profile, awarded: false, deduplicated: false };
  }
  if (profile.events.some((e) => e.idempotencyKey === params.idempotencyKey)) {
    return { profile, awarded: false, deduplicated: true };
  }
  const safeXp = Math.max(1, Math.min(Math.trunc(params.xp), 500));
  profile.events.push({
    idempotencyKey: params.idempotencyKey,
    accountId: params.accountId,
    category: params.category,
    xp: safeXp,
    reason: params.reason.slice(0, 140),
    awardedAt: new Date().toISOString(),
  });
  profile.totalXp += safeXp;
  profile.skillXp[params.category] = (profile.skillXp[params.category] ?? 0) + safeXp;
  profile.level = computeLevelFromXp(profile.totalXp);
  return { profile, awarded: true, deduplicated: false };
}

export function createRpgRouter(options?: DomainRouterInput): express.Router {
  const router = express.Router();
  const opts = normalizeDomainRouterOptions(options);
  const accessor = createDomainStateAccessor<RpgStoreState>(
    'rpg',
    'meta-rpg.json',
    () => ({ profiles: {} }),
    opts,
  );

  router.get('/profile', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    try {
      const state = await accessor.load(accountId);
      return res.json({ ok: true, profile: getOrCreateProfile(state, accountId) });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.post('/xp', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    const key = typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey.trim() : '';
    const category: RpgSkillCategory = [
      'finance',
      'study',
      'dev',
      'business',
      'health',
      'objectives',
    ].includes(req.body?.category)
      ? req.body.category
      : 'objectives';
    if (!key) return res.status(400).json({ ok: false, error: 'idempotencyKey is required' });
    try {
      const { result: outcome } = await accessor.mutate(accountId, (d) =>
        awardXpIdempotent(d, {
          accountId,
          category,
          xp: Number(req.body?.xp ?? 25),
          reason: typeof req.body?.reason === 'string' ? req.body.reason : 'Ação verificada',
          idempotencyKey: key,
        }),
      );
      return res.json({ ok: true, ...outcome });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.patch('/settings', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    try {
      const { result: profile } = await accessor.mutate(accountId, (d) => {
        const p = getOrCreateProfile(d, accountId);
        if (typeof req.body?.gamificationEnabled === 'boolean') {
          p.gamificationEnabled = req.body.gamificationEnabled;
        }
        return { ...p };
      });
      return res.json({ ok: true, profile });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  return router;
}
