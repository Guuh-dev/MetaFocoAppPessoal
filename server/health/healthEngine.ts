/**
 * P16 — META Health Engine (wellness & fitness tracking — NOT medical diagnosis).
 * All health records are treated as private sensitive data and isolated by accountId.
 * Zero invented physiological metrics; returns null when insufficient records exist.
 * Native Android Health Connect integration remains scoped to P26 (android/ untouched).
 */

import express from 'express';
import { resolveAuthenticatedAccountId } from '../auth/requestAccount';
import {
  createDomainStateAccessor,
  mapDomainRouteError,
  normalizeDomainRouterOptions,
  type DomainRouterInput,
} from '../persistence/v3UnifiedApiBridge';

export interface SleepLog {
  id: string;
  accountId: string;
  date: string; // YYYY-MM-DD
  durationMinutes: number;
  quality?: 1 | 2 | 3 | 4 | 5;
}

export interface HydrationLog {
  id: string;
  accountId: string;
  date: string; // YYYY-MM-DD
  amountMl: number;
}

export interface WorkoutExercise {
  name: string;
  sets: number;
  reps: number;
  loadKg?: number;
}

export interface WorkoutSession {
  id: string;
  accountId: string;
  date: string; // YYYY-MM-DD
  title: string;
  durationMinutes: number;
  exercises: WorkoutExercise[];
  recoveryRating?: 1 | 2 | 3 | 4 | 5;
}

export interface HealthGoals {
  dailySleepMinutes: number;
  dailyHydrationMl: number;
  weeklyWorkouts: number;
}

export interface HealthStoreState {
  sleepLogs: SleepLog[];
  hydrationLogs: HydrationLog[];
  workouts: WorkoutSession[];
  goalsByAccount: Record<string, HealthGoals>;
}

const DEFAULT_GOALS: HealthGoals = {
  dailySleepMinutes: 480, // 8h
  dailyHydrationMl: 2000,
  weeklyWorkouts: 3,
};

/** Deterministic, honest analytics — returns null averages when no data exists. */
export function computeHealthAnalytics(state: HealthStoreState, accountId: string, todayDate?: string) {
  const sleep = state.sleepLogs.filter((s) => s.accountId === accountId);
  const hydration = state.hydrationLogs.filter((h) => h.accountId === accountId);
  const workouts = state.workouts.filter((w) => w.accountId === accountId);
  const goals = state.goalsByAccount[accountId] ?? DEFAULT_GOALS;
  const dateRef = todayDate || new Date().toISOString().slice(0, 10);

  const avgSleepMinutes = sleep.length > 0
    ? Math.round(sleep.reduce((acc, s) => acc + s.durationMinutes, 0) / sleep.length)
    : null;

  const todayHydrationMl = hydration
    .filter((h) => h.date === dateRef)
    .reduce((acc, h) => acc + h.amountMl, 0);

  const totalVolumeKg = workouts.reduce(
    (acc, w) =>
      acc +
      w.exercises.reduce((ea, ex) => ea + ex.sets * ex.reps * Math.max(0, ex.loadKg ?? 0), 0),
    0,
  );

  const avgRecovery = workouts.some((w) => w.recoveryRating !== undefined)
    ? Number(
        (
          workouts
            .filter((w) => w.recoveryRating !== undefined)
            .reduce((acc, w) => acc + (w.recoveryRating ?? 0), 0) /
          workouts.filter((w) => w.recoveryRating !== undefined).length
        ).toFixed(2),
      )
    : null;

  return {
    accountId,
    goals,
    sleepEntries: sleep.length,
    avgSleepMinutes, // null when empty
    todayHydrationMl,
    workoutCount: workouts.length,
    totalVolumeKg: Math.round(totalVolumeKg),
    avgRecovery, // null when empty
    healthConnectStatus: 'unavailable' as const,
    healthConnectNote: 'Integração nativa Android reservada para P26; nenhum dado simulado.',
  };
}

export function createHealthRouter(options?: DomainRouterInput): express.Router {
  const router = express.Router();
  const opts = normalizeDomainRouterOptions(options);
  const accessor = createDomainStateAccessor<HealthStoreState>(
    'health',
    'meta-health.json',
    () => ({ sleepLogs: [], hydrationLogs: [], workouts: [], goalsByAccount: {} }),
    opts,
  );

  router.get('/dashboard', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    try {
      const state = await accessor.load(accountId);
      return res.json({
        ok: true,
        analytics: computeHealthAnalytics(state, accountId),
        sleepLogs: state.sleepLogs.filter((s) => s.accountId === accountId),
        hydrationLogs: state.hydrationLogs.filter((h) => h.accountId === accountId),
        workouts: state.workouts.filter((w) => w.accountId === accountId),
      });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.post('/sleep', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    const durationMinutes = Math.round(Number(req.body?.durationMinutes));
    if (!Number.isFinite(durationMinutes) || durationMinutes <= 0 || durationMinutes > 1440) {
      return res.status(400).json({ ok: false, error: 'durationMinutes deve estar entre 1 e 1440.' });
    }
    const log: SleepLog = {
      id: `slp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      accountId,
      date: typeof req.body?.date === 'string' && req.body.date.trim() ? req.body.date.trim() : new Date().toISOString().slice(0, 10),
      durationMinutes,
      quality: [1, 2, 3, 4, 5].includes(req.body?.quality) ? req.body.quality : undefined,
    };
    try {
      await accessor.mutate(accountId, (d) => {
        d.sleepLogs.push(log);
      });
      return res.status(201).json({ ok: true, log });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.post('/hydration', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    const amountMl = Math.round(Number(req.body?.amountMl));
    if (!Number.isFinite(amountMl) || amountMl <= 0 || amountMl > 10000) {
      return res.status(400).json({ ok: false, error: 'amountMl deve estar entre 1 e 10000.' });
    }
    const log: HydrationLog = {
      id: `hyd_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      accountId,
      date: typeof req.body?.date === 'string' && req.body.date.trim() ? req.body.date.trim() : new Date().toISOString().slice(0, 10),
      amountMl,
    };
    try {
      await accessor.mutate(accountId, (d) => {
        d.hydrationLogs.push(log);
      });
      return res.status(201).json({ ok: true, log });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.post('/workouts', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const durationMinutes = Math.round(Number(req.body?.durationMinutes ?? 45));
    if (!title || !Number.isFinite(durationMinutes) || durationMinutes <= 0 || durationMinutes > 720) {
      return res.status(400).json({ ok: false, error: 'title e durationMinutes válidos são obrigatórios.' });
    }
    const exercises: WorkoutExercise[] = Array.isArray(req.body?.exercises)
      ? req.body.exercises.slice(0, 30).map((ex: Partial<WorkoutExercise>) => ({
          name: String(ex.name ?? 'Exercício').slice(0, 80),
          sets: Math.max(1, Math.trunc(Number(ex.sets ?? 1))),
          reps: Math.max(1, Math.trunc(Number(ex.reps ?? 1))),
          loadKg: ex.loadKg !== undefined ? Math.max(0, Number(ex.loadKg)) : undefined,
        }))
      : [];
    const session: WorkoutSession = {
      id: `wrk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      accountId,
      date: typeof req.body?.date === 'string' && req.body.date.trim() ? req.body.date.trim() : new Date().toISOString().slice(0, 10),
      title: title.slice(0, 100),
      durationMinutes,
      exercises,
      recoveryRating: [1, 2, 3, 4, 5].includes(req.body?.recoveryRating) ? req.body.recoveryRating : undefined,
    };
    try {
      await accessor.mutate(accountId, (d) => {
        d.workouts.push(session);
      });
      return res.status(201).json({ ok: true, workout: session });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.delete('/workouts/:id', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    try {
      const { result: deleted } = await accessor.mutate(accountId, (d) => {
        const before = d.workouts.length;
        d.workouts = d.workouts.filter((w) => !(w.id === req.params.id && w.accountId === accountId));
        return d.workouts.length < before;
      });
      if (!deleted) return res.status(404).json({ ok: false, error: 'workout_not_found' });
      return res.json({ ok: true, deletedId: req.params.id });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.put('/goals', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    const dailySleepRaw = req.body?.dailySleepMinutes;
    const dailyHydrationRaw = req.body?.dailyHydrationMl;
    const weeklyWorkoutsRaw = req.body?.weeklyWorkouts;

    if (dailySleepRaw !== undefined) {
      const n = Math.round(Number(dailySleepRaw));
      if (!Number.isFinite(n) || n < 60 || n > 1440) {
        return res.status(400).json({ ok: false, error: 'dailySleepMinutes deve estar entre 60 e 1440.' });
      }
    }
    if (dailyHydrationRaw !== undefined) {
      const n = Math.round(Number(dailyHydrationRaw));
      if (!Number.isFinite(n) || n < 250 || n > 10000) {
        return res.status(400).json({ ok: false, error: 'dailyHydrationMl deve estar entre 250 e 10000.' });
      }
    }
    if (weeklyWorkoutsRaw !== undefined) {
      const n = Math.round(Number(weeklyWorkoutsRaw));
      if (!Number.isFinite(n) || n < 0 || n > 21) {
        return res.status(400).json({ ok: false, error: 'weeklyWorkouts deve estar entre 0 e 21.' });
      }
    }

    try {
      const { result: goals } = await accessor.mutate(accountId, (d) => {
        const current = d.goalsByAccount[accountId] ?? { ...DEFAULT_GOALS };
        const updated: HealthGoals = {
          dailySleepMinutes:
            dailySleepRaw !== undefined ? Math.round(Number(dailySleepRaw)) : current.dailySleepMinutes,
          dailyHydrationMl:
            dailyHydrationRaw !== undefined ? Math.round(Number(dailyHydrationRaw)) : current.dailyHydrationMl,
          weeklyWorkouts:
            weeklyWorkoutsRaw !== undefined ? Math.round(Number(weeklyWorkoutsRaw)) : current.weeklyWorkouts,
        };
        d.goalsByAccount[accountId] = updated;
        return updated;
      });
      return res.json({ ok: true, goals });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  return router;
}
