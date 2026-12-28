/**
 * P17 — META Objectives Engine.
 * Supports annual, quarterly, monthly, and long-term goals with deterministic progress calculation
 * across multiple measurement types (quantity, percent, finance_cents, time_minutes, frequency,
 * checklist, milestones, manual) and cross-module references (finance, study, dev, business, health).
 * Explicitly separates observed progress from simulated projections.
 */

import express from 'express';
import { resolveAuthenticatedAccountId } from '../auth/requestAccount';
import {
  createDomainStateAccessor,
  mapDomainRouteError,
  normalizeDomainRouterOptions,
  type DomainRouterInput,
} from '../persistence/v3UnifiedApiBridge';

export type ObjectiveHorizon = 'annual' | 'quarterly' | 'monthly' | 'long_term';
export type ObjectiveMetricKind =
  | 'quantity'
  | 'percent'
  | 'finance_cents'
  | 'time_minutes'
  | 'frequency'
  | 'checklist'
  | 'milestones'
  | 'manual';

export type LinkedModuleRef = 'finance' | 'study' | 'dev' | 'business' | 'health' | 'calendar' | 'rpg' | 'none';

export interface ObjectiveMilestone {
  id: string;
  title: string;
  done: boolean;
}

export interface MetaObjective {
  id: string;
  accountId: string;
  title: string;
  category: string;
  horizon: ObjectiveHorizon;
  priority: 'high' | 'medium' | 'low';
  metricKind: ObjectiveMetricKind;
  targetValue: number;
  currentValue: number;
  targetDate?: string; // YYYY-MM-DD
  linkedModule: LinkedModuleRef;
  linkedRefId?: string;
  rewardLabel?: string;
  milestones: ObjectiveMilestone[];
  blockedReason?: string;
  updatedAt: string;
}

export interface ObjectivesStoreState {
  objectives: MetaObjective[];
}

/** Deterministic progress calculation — zero arbitrary AI scoring. */
export function computeObjectiveProgress(obj: MetaObjective): {
  percent: number;
  status: 'completed' | 'in_progress' | 'blocked' | 'not_started';
  nature: 'observed';
} {
  if (obj.blockedReason?.trim()) {
    return { percent: computeRawPercent(obj), status: 'blocked', nature: 'observed' };
  }
  const percent = computeRawPercent(obj);
  const status =
    percent >= 100
      ? 'completed'
      : percent > 0
        ? 'in_progress'
        : 'not_started';
  return { percent, status, nature: 'observed' };
}

function computeRawPercent(obj: MetaObjective): number {
  if (obj.metricKind === 'milestones' || obj.metricKind === 'checklist') {
    if (!obj.milestones.length) return 0;
    const done = obj.milestones.filter((m) => m.done).length;
    return Math.min(100, Math.round((done / obj.milestones.length) * 100));
  }
  if (obj.metricKind === 'percent') {
    // Safeguard for legacy records saved with default 'percent' when a non-100 target was provided (e.g. 8 / 10 -> 80%)
    if (Number.isFinite(obj.targetValue) && obj.targetValue > 0 && obj.targetValue !== 100) {
      return Math.max(0, Math.min(100, Math.round((obj.currentValue / obj.targetValue) * 100)));
    }
    return Math.max(0, Math.min(100, Math.round(obj.currentValue)));
  }
  if (!Number.isFinite(obj.targetValue) || obj.targetValue <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((obj.currentValue / obj.targetValue) * 100)));
}

const VALID_HORIZONS: ReadonlyArray<ObjectiveHorizon> = ['annual', 'quarterly', 'monthly', 'long_term'];
const VALID_METRIC_KINDS: ReadonlyArray<ObjectiveMetricKind> = [
  'quantity',
  'percent',
  'finance_cents',
  'time_minutes',
  'frequency',
  'checklist',
  'milestones',
  'manual',
];
const VALID_LINKED_MODULES: ReadonlyArray<LinkedModuleRef> = [
  'finance',
  'study',
  'dev',
  'business',
  'health',
  'calendar',
  'rpg',
  'none',
];

function sanitizeMilestones(raw: unknown): ObjectiveMilestone[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 20).map((m: Partial<ObjectiveMilestone>, i: number) => ({
    id: typeof m?.id === 'string' && m.id.trim() ? m.id.trim() : `ms_${i + 1}`,
    title: String(m?.title ?? 'Etapa').slice(0, 80),
    done: Boolean(m?.done),
  }));
}

export function createObjectivesRouter(options?: DomainRouterInput): express.Router {
  const router = express.Router();
  const opts = normalizeDomainRouterOptions(options);
  const accessor = createDomainStateAccessor<ObjectivesStoreState>(
    'objectives',
    'meta-objectives.json',
    () => ({ objectives: [] }),
    opts,
  );

  router.get('/', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    try {
      const state = await accessor.load(accountId);
      const items = state.objectives
        .filter((o) => o.accountId === accountId)
        .map((o) => ({ ...o, progress: computeObjectiveProgress(o) }));
      return res.json({ ok: true, objectives: items });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.post('/', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    if (!title) return res.status(400).json({ ok: false, error: 'title is required' });
    const parsedTarget = Number(req.body?.targetValue ?? 100);
    const targetValue = Number.isFinite(parsedTarget) ? Math.max(0, parsedTarget) : 100;
    const parsedCurrent = Number(req.body?.currentValue ?? 0);
    const currentValue = Number.isFinite(parsedCurrent) ? Math.max(0, parsedCurrent) : 0;
    const hasExplicitMetricKind = VALID_METRIC_KINDS.includes(req.body?.metricKind);
    const inferredMetricKind: ObjectiveMetricKind = hasExplicitMetricKind
      ? req.body.metricKind
      : targetValue > 0 && targetValue !== 100
        ? 'quantity'
        : 'percent';

    const obj: MetaObjective = {
      id: `obj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      accountId,
      title: title.slice(0, 120),
      category: typeof req.body?.category === 'string' ? req.body.category.slice(0, 40) : 'Geral',
      horizon: VALID_HORIZONS.includes(req.body?.horizon) ? req.body.horizon : 'quarterly',
      priority: req.body?.priority === 'high' || req.body?.priority === 'low' ? req.body.priority : 'medium',
      metricKind: inferredMetricKind,
      targetValue,
      currentValue,
      targetDate: typeof req.body?.targetDate === 'string' ? req.body.targetDate : undefined,
      linkedModule: VALID_LINKED_MODULES.includes(req.body?.linkedModule) ? req.body.linkedModule : 'none',
      linkedRefId: typeof req.body?.linkedRefId === 'string' ? req.body.linkedRefId : undefined,
      rewardLabel: typeof req.body?.rewardLabel === 'string' ? req.body.rewardLabel.slice(0, 80) : undefined,
      milestones: sanitizeMilestones(req.body?.milestones),
      blockedReason: typeof req.body?.blockedReason === 'string' && req.body.blockedReason.trim()
        ? req.body.blockedReason.trim().slice(0, 160)
        : undefined,
      updatedAt: new Date().toISOString(),
    };
    try {
      await accessor.mutate(accountId, (d) => {
        d.objectives.push(obj);
      });
      return res.status(201).json({ ok: true, objective: { ...obj, progress: computeObjectiveProgress(obj) } });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.patch('/:id', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    try {
      const { result: updated } = await accessor.mutate(accountId, (d) => {
        const target = d.objectives.find((o) => o.id === req.params.id && o.accountId === accountId);
        if (!target) return null;
        if (typeof req.body?.title === 'string' && req.body.title.trim()) target.title = req.body.title.trim().slice(0, 120);
        if (typeof req.body?.category === 'string') target.category = req.body.category.slice(0, 40);
        if (VALID_HORIZONS.includes(req.body?.horizon)) target.horizon = req.body.horizon;
        if (req.body?.priority === 'high' || req.body?.priority === 'medium' || req.body?.priority === 'low') {
          target.priority = req.body.priority;
        }
        if (VALID_METRIC_KINDS.includes(req.body?.metricKind)) target.metricKind = req.body.metricKind;
        if (typeof req.body?.targetValue === 'number' && Number.isFinite(req.body.targetValue)) {
          target.targetValue = Math.max(0, req.body.targetValue);
        }
        if (typeof req.body?.currentValue === 'number' && Number.isFinite(req.body.currentValue)) {
          target.currentValue = Math.max(0, req.body.currentValue);
        }
        if (typeof req.body?.targetDate === 'string') target.targetDate = req.body.targetDate;
        if (VALID_LINKED_MODULES.includes(req.body?.linkedModule)) target.linkedModule = req.body.linkedModule;
        if (typeof req.body?.linkedRefId === 'string') target.linkedRefId = req.body.linkedRefId;
        if (typeof req.body?.rewardLabel === 'string') target.rewardLabel = req.body.rewardLabel.slice(0, 80);
        if (Array.isArray(req.body?.milestones)) target.milestones = sanitizeMilestones(req.body.milestones);
        if (req.body?.blockedReason !== undefined) {
          target.blockedReason =
            typeof req.body.blockedReason === 'string' && req.body.blockedReason.trim()
              ? req.body.blockedReason.trim().slice(0, 160)
              : undefined;
        }
        target.updatedAt = new Date().toISOString();
        return { ...target };
      });
      if (!updated) return res.status(404).json({ ok: false, error: 'objective_not_found' });
      return res.json({ ok: true, objective: { ...updated, progress: computeObjectiveProgress(updated) } });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.patch('/:id/progress', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    try {
      const { result: updated } = await accessor.mutate(accountId, (d) => {
        const target = d.objectives.find((o) => o.id === req.params.id && o.accountId === accountId);
        if (!target) return null;
        if (typeof req.body?.currentValue === 'number' && Number.isFinite(req.body.currentValue)) {
          target.currentValue = Math.max(0, req.body.currentValue);
        }
        if (Array.isArray(req.body?.milestones)) {
          target.milestones = sanitizeMilestones(req.body.milestones);
        }
        if (req.body?.blockedReason !== undefined) {
          target.blockedReason =
            typeof req.body.blockedReason === 'string' && req.body.blockedReason.trim()
              ? req.body.blockedReason.trim().slice(0, 160)
              : undefined;
        }
        target.updatedAt = new Date().toISOString();
        return { ...target };
      });
      if (!updated) return res.status(404).json({ ok: false, error: 'objective_not_found' });
      return res.json({ ok: true, objective: { ...updated, progress: computeObjectiveProgress(updated) } });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.delete('/:id', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    try {
      const { result: deleted } = await accessor.mutate(accountId, (d) => {
        const before = d.objectives.length;
        d.objectives = d.objectives.filter((o) => !(o.id === req.params.id && o.accountId === accountId));
        return d.objectives.length < before;
      });
      if (!deleted) return res.status(404).json({ ok: false, error: 'objective_not_found' });
      return res.json({ ok: true, deletedId: req.params.id });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  return router;
}
