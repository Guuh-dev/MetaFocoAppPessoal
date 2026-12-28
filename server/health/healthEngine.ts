/**
 * P16 — META Health Engine (wellness & fitness tracking — NOT medical diagnosis).
 * All health records are treated as private sensitive data and isolated by accountId.
 * Zero invented physiological metrics; returns null when insufficient records exist.
 * Native Health Connect imports store only consented 7-day aggregates, scoped by account.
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

export interface HealthConnectImport {
  id: string;
  accountId: string;
  windowStart: string;
  windowEnd: string;
  importedAt: string;
  steps: number | null;
  exerciseSessions: number | null;
  exerciseMinutes: number | null;
  sleepSessions: number | null;
  sleepMinutes: number | null;
  sourcePackages: string[];
  source: 'health_connect';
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
  healthConnectImports?: HealthConnectImport[];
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
      const healthConnectImports = (state.healthConnectImports ?? []).filter((entry) => entry.accountId === accountId);
      return res.json({
        ok: true,
        analytics: computeHealthAnalytics(state, accountId),
        sleepLogs: state.sleepLogs.filter((s) => s.accountId === accountId),
        hydrationLogs: state.hydrationLogs.filter((h) => h.accountId === accountId),
        workouts: state.workouts.filter((w) => w.accountId === accountId),
        healthConnectImports,
      });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.post('/health-connect/import', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    if (req.body?.consent !== true) {
      return res.status(400).json({ ok: false, error: 'Consentimento explícito é obrigatório para importar os dados agregados.' });
    }

    const windowStart = typeof req.body?.windowStart === 'string' ? req.body.windowStart : '';
    const windowEnd = typeof req.body?.windowEnd === 'string' ? req.body.windowEnd : '';
    const startMs = Date.parse(windowStart);
    const endMs = Date.parse(windowEnd);
    const nowMs = Date.now();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs >= endMs ||
      endMs > nowMs + 5 * 60_000 || startMs < endMs - 8 * 24 * 60 * 60_000) {
      return res.status(400).json({ ok: false, error: 'Período de importação Health Connect inválido.' });
    }

    const countFields = ['steps', 'exerciseSessions', 'exerciseMinutes', 'sleepSessions', 'sleepMinutes'] as const;
    const values: Pick<HealthConnectImport, typeof countFields[number]> = {
      steps: null,
      exerciseSessions: null,
      exerciseMinutes: null,
      sleepSessions: null,
      sleepMinutes: null,
    };
    for (const field of countFields) {
      const value = req.body?.[field];
      if (value === null) continue;
      if (!Number.isSafeInteger(value) || value < 0 || value > 10_000_000) {
        return res.status(400).json({ ok: false, error: `Valor Health Connect inválido: ${field}.` });
      }
      values[field] = value;
    }
    if (countFields.every((field) => values[field] === null)) {
      return res.status(400).json({ ok: false, error: 'Nenhum agregado Health Connect autorizado para importar.' });
    }

    const rawSources = req.body?.sourcePackages;
    if (!Array.isArray(rawSources) || rawSources.length > 20 || rawSources.some((source: unknown) =>
      typeof source !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)+$/.test(source) || source.length > 255)) {
      return res.status(400).json({ ok: false, error: 'Origens Health Connect inválidas.' });
    }

    const accountId = acct.accountId;
    const normalizedWindowEnd = new Date(endMs).toISOString();
    const dayKey = normalizedWindowEnd.slice(0, 10);
    const id = `hc7d_${dayKey}`;
    const record: HealthConnectImport = {
      id,
      accountId,
      windowStart: new Date(startMs).toISOString(),
      windowEnd: normalizedWindowEnd,
      importedAt: new Date().toISOString(),
      ...values,
      sourcePackages: [...new Set(rawSources as string[])].sort(),
      source: 'health_connect',
    };

    try {
      const { result } = await accessor.mutate(accountId, (draft) => {
        draft.healthConnectImports ??= [];
        const index = draft.healthConnectImports.findIndex((entry) => entry.id === id && entry.accountId === accountId);
        if (index >= 0) {
          draft.healthConnectImports[index] = record;
          return true;
        }
        draft.healthConnectImports.push(record);
        return false;
      });
      return res.status(result ? 200 : 201).json({ ok: true, duplicate: result, record });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.delete('/health-connect/imports', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    try {
      const { result: deleted } = await accessor.mutate(accountId, (draft) => {
        const current = draft.healthConnectImports ?? [];
        const before = current.length;
        draft.healthConnectImports = current.filter((entry) => entry.accountId !== accountId);
        return before - draft.healthConnectImports.length;
      });
      return res.json({ ok: true, deleted });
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
