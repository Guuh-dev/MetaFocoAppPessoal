/**
 * P17 — META Objectives Engine.
 * Supports annual, quarterly, monthly, and long-term goals with deterministic progress calculation
 * across multiple measurement types (quantity, percent, finance_cents, time_minutes, frequency,
 * checklist, milestones, manual) and cross-module references (finance, study, dev, business, health).
 * Explicitly separates observed progress from simulated projections.
 */

import express from 'express';
import { AtomicJsonStore } from '../persistence/jsonFileStore';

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
    return Math.max(0, Math.min(100, Math.round(obj.currentValue)));
  }
  if (!Number.isFinite(obj.targetValue) || obj.targetValue <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((obj.currentValue / obj.targetValue) * 100)));
}

export function createObjectivesRouter(dataDir?: string): express.Router {
  const router = express.Router();
  const store = new AtomicJsonStore<ObjectivesStoreState>(
    'meta-objectives.json',
    () => ({ objectives: [] }),
    dataDir,
  );

  router.get('/', (req, res) => {
    const accountId = typeof req.query.accountId === 'string' ? req.query.accountId : 'owner';
    const items = store
      .read()
      .objectives.filter((o) => o.accountId === accountId)
      .map((o) => ({ ...o, progress: computeObjectiveProgress(o) }));
    res.json({ ok: true, objectives: items });
  });

  router.post('/', (req, res) => {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    if (!title) return res.status(400).json({ ok: false, error: 'title is required' });
    const obj: MetaObjective = {
      id: `obj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      accountId: typeof req.body?.accountId === 'string' ? req.body.accountId : 'owner',
      title: title.slice(0, 120),
      category: typeof req.body?.category === 'string' ? req.body.category.slice(0, 40) : 'Geral',
      horizon: (['annual', 'quarterly', 'monthly', 'long_term'].includes(req.body?.horizon)
        ? req.body.horizon
        : 'quarterly') as ObjectiveHorizon,
      priority: req.body?.priority === 'high' || req.body?.priority === 'low' ? req.body.priority : 'medium',
      metricKind: (['quantity', 'percent', 'finance_cents', 'time_minutes', 'frequency', 'checklist', 'milestones', 'manual'].includes(req.body?.metricKind)
        ? req.body.metricKind
        : 'percent') as ObjectiveMetricKind,
      targetValue: Math.max(0, Number(req.body?.targetValue ?? 100)),
      currentValue: Math.max(0, Number(req.body?.currentValue ?? 0)),
      targetDate: typeof req.body?.targetDate === 'string' ? req.body.targetDate : undefined,
      linkedModule: (['finance', 'study', 'dev', 'business', 'health', 'calendar', 'rpg', 'none'].includes(req.body?.linkedModule)
        ? req.body.linkedModule
        : 'none') as LinkedModuleRef,
      linkedRefId: typeof req.body?.linkedRefId === 'string' ? req.body.linkedRefId : undefined,
      rewardLabel: typeof req.body?.rewardLabel === 'string' ? req.body.rewardLabel.slice(0, 80) : undefined,
      milestones: Array.isArray(req.body?.milestones)
        ? req.body.milestones.slice(0, 20).map((m: Partial<ObjectiveMilestone>, i: number) => ({
            id: m.id || `ms_${i + 1}`,
            title: String(m.title ?? 'Etapa').slice(0, 80),
            done: Boolean(m.done),
          }))
        : [],
      updatedAt: new Date().toISOString(),
    };
    store.update((d) => { d.objectives.push(obj); });
    return res.status(201).json({ ok: true, objective: { ...obj, progress: computeObjectiveProgress(obj) } });
  });

  router.patch('/:id/progress', (req, res) => {
    const accountId = typeof req.body?.accountId === 'string' ? req.body.accountId : 'owner';
    let updated: MetaObjective | undefined;
    store.update((d) => {
      const target = d.objectives.find((o) => o.id === req.params.id && o.accountId === accountId);
      if (!target) return;
      if (typeof req.body?.currentValue === 'number' && Number.isFinite(req.body.currentValue)) {
        target.currentValue = Math.max(0, req.body.currentValue);
      }
      if (Array.isArray(req.body?.milestones)) {
        target.milestones = req.body.milestones;
      }
      target.updatedAt = new Date().toISOString();
      updated = target;
    });
    if (!updated) return res.status(404).json({ ok: false, error: 'objective_not_found' });
    return res.json({ ok: true, objective: { ...updated, progress: computeObjectiveProgress(updated) } });
  });

  return router;
}
