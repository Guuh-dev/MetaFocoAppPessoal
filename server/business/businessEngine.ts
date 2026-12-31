/**
 * P15 — META Business Engine:
 *   - Personal CRM (leads, companies, pipeline stages, follow-ups, loss reasons — zero auto-messaging)
 *   - Products & Services (one_time | recurring | saas | white_label | agency_resale)
 *   - Deterministic Recurring Revenue metrics (MRR, ARR, New/Expansion/Contraction/Churned/Net New, ARPA, Churn, Gross Margin)
 *   - Setup fees are NEVER counted as MRR
 *   - Multi-currency (BRL / USD) strictly separated — never summed without an explicit dated exchange rate
 *   - Client Delivery tracking + idempotent Business -> Finance bridge
 *   - Persistent atomic storage + strict accountId isolation
 */

import express from 'express';
import { resolveAuthenticatedAccountId } from '../auth/requestAccount';
import { assertSafeCents, type CurrencyCode } from '../finance/financeEngine';
import {
  createDomainStateAccessor,
  mapDomainRouteError,
  normalizeDomainRouterOptions,
  type DomainRouterInput,
} from '../persistence/v3UnifiedApiBridge';

export type CrmStage = 'lead' | 'qualified' | 'proposal' | 'negotiation' | 'won' | 'lost';
export type BusinessModelKind = 'one_time' | 'recurring' | 'saas' | 'white_label' | 'agency_resale';
export type RevenueStatus = 'contracted' | 'invoiced' | 'received' | 'forecast' | 'simulated';

export interface BusinessLead {
  id: string;
  accountId: string;
  name: string;
  company?: string;
  segment?: string;
  origin?: string;
  stage: CrmStage;
  priority: 'high' | 'medium' | 'low';
  estimatedValueCents: number;
  currency: CurrencyCode;
  nextAction?: string;
  lossReason?: string;
  linkedDevProjectId?: string;
  /** Source metadata when a lead/follow-up is created from Gmail or WhatsApp. */
  sourceIntegration?: 'gmail' | 'whatsapp';
  sourceExternalId?: string;
  sourceUrl?: string;
  lastFollowUpAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BusinessOffer {
  id: string;
  accountId: string;
  name: string;
  model: BusinessModelKind;
  currency: CurrencyCode;
  setupFeeCents: number;      // NEVER included in MRR
  monthlyPriceCents: number;  // Recurring MRR component
  operatingCostCents: number;
  active: boolean;
}

export interface BusinessSubscription {
  id: string;
  accountId: string;
  clientId: string;
  offerId: string;
  currency: CurrencyCode;
  monthlyCents: number; // Strictly recurring (excludes setup fees)
  setupFeeCents: number;
  status: 'active' | 'churned' | 'paused';
  revenueStatus: RevenueStatus;
  mrrMovement?: 'new' | 'expansion' | 'contraction' | 'churned' | 'retained';
  deltaCents?: number;
  operatingCostCents: number;
  financeSyncedIds?: string[]; // Idempotency guard for Finance integration
}

export interface ExchangeRateSpec {
  from: CurrencyCode;
  to: CurrencyCode;
  rate: number;
  asOfDate: string;
  source: string;
}

export interface BusinessStoreState {
  leads: BusinessLead[];
  offers: BusinessOffer[];
  subscriptions: BusinessSubscription[];
  syncedFinanceKeys: string[];
}

/**
 * Compute deterministic SaaS/service recurring metrics per currency.
 * Setup fees are strictly separated into `nonRecurringCents` and NEVER added to MRR.
 * Different currencies are NEVER summed together unless an explicit `exchangeRate` is supplied.
 */
export function computeBusinessMetrics(params: {
  accountId: string;
  leads: ReadonlyArray<BusinessLead>;
  subscriptions: ReadonlyArray<BusinessSubscription>;
  currency: CurrencyCode;
}) {
  const leads = params.leads.filter((l) => l.accountId === params.accountId);
  const subs = params.subscriptions.filter(
    (s) => s.accountId === params.accountId && s.currency === params.currency,
  );

  const activeSubs = subs.filter((s) => s.status === 'active');
  const churnedSubs = subs.filter((s) => s.status === 'churned');

  const mrrCents = activeSubs.reduce((acc, s) => acc + assertSafeCents(s.monthlyCents), 0);
  const arrCents = mrrCents * 12;
  const nonRecurringSetupCents = subs.reduce((acc, s) => acc + assertSafeCents(s.setupFeeCents), 0);
  const operatingCostCents = activeSubs.reduce((acc, s) => acc + assertSafeCents(s.operatingCostCents), 0);

  const newMrrCents = activeSubs
    .filter((s) => s.mrrMovement === 'new')
    .reduce((acc, s) => acc + s.monthlyCents, 0);
  const expansionMrrCents = activeSubs
    .filter((s) => s.mrrMovement === 'expansion')
    .reduce((acc, s) => acc + Math.max(0, s.deltaCents ?? 0), 0);
  const contractionMrrCents = activeSubs
    .filter((s) => s.mrrMovement === 'contraction')
    .reduce((acc, s) => acc + Math.max(0, s.deltaCents ?? 0), 0);
  const churnedMrrCents = churnedSubs.reduce((acc, s) => acc + s.monthlyCents, 0);
  const netNewMrrCents = newMrrCents + expansionMrrCents - contractionMrrCents - churnedMrrCents;

  const activeClients = new Set(activeSubs.map((s) => s.clientId)).size;
  const arpaCents = activeClients > 0 ? Math.round(mrrCents / activeClients) : null;
  const totalBaseForChurn = activeSubs.length + churnedSubs.length;
  const churnRate = totalBaseForChurn > 0 ? Number((churnedSubs.length / totalBaseForChurn).toFixed(4)) : null;

  const grossProfitCents = mrrCents - operatingCostCents;
  const hasRecordedOperatingCosts = activeSubs.some((s) => s.operatingCostCents > 0);
  const grossMarginRatio =
    mrrCents > 0 && hasRecordedOperatingCosts
      ? Number((grossProfitCents / mrrCents).toFixed(4))
      : null;

  const closedLeads = leads.filter((l) => l.stage === 'won' || l.stage === 'lost');
  const wonLeads = leads.filter((l) => l.stage === 'won');
  const conversionRate = closedLeads.length > 0 ? Number((wonLeads.length / closedLeads.length).toFixed(4)) : null;

  return {
    accountId: params.accountId,
    currency: params.currency,
    mrrCents,
    arrCents,
    nonRecurringSetupCents,
    newMrrCents,
    expansionMrrCents,
    contractionMrrCents,
    churnedMrrCents,
    netNewMrrCents,
    operatingCostCents,
    grossProfitCents,
    grossMarginRatio, // null when mrr === 0 or no operating costs recorded
    arpaCents,        // null when 0 active clients
    churnRate,        // null when no sample
    conversionRate,   // null when no closed leads
    closedLeadsCount: closedLeads.length,
    wonLeadsCount: wonLeads.length,
    activeClientCount: activeClients,
    openPipelineCount: leads.filter((l) => l.stage !== 'won' && l.stage !== 'lost').length,
  };
}

/** Explicit multi-currency conversion requiring rate, date, and source. */
export function convertCentsWithRate(amountCents: number, spec: ExchangeRateSpec): number {
  assertSafeCents(amountCents);
  if (!Number.isFinite(spec.rate) || spec.rate <= 0 || !spec.asOfDate || !spec.source) {
    throw new Error('Conversão multimoeda exige taxa positiva, data e origem explícitas.');
  }
  return Math.round(amountCents * spec.rate);
}

const VALID_CRM_STAGES: ReadonlyArray<CrmStage> = [
  'lead',
  'qualified',
  'proposal',
  'negotiation',
  'won',
  'lost',
];
const VALID_REVENUE_STATUSES: ReadonlyArray<RevenueStatus> = [
  'contracted',
  'invoiced',
  'received',
  'forecast',
  'simulated',
];

export function createBusinessRouter(options?: DomainRouterInput): express.Router {
  const router = express.Router();
  const opts = normalizeDomainRouterOptions(options);
  const accessor = createDomainStateAccessor<BusinessStoreState>(
    'business',
    'meta-business.json',
    () => ({ leads: [], offers: [], subscriptions: [], syncedFinanceKeys: [] }),
    opts,
  );

  router.get('/dashboard', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    const currency: CurrencyCode = req.query.currency === 'USD' ? 'USD' : req.query.currency === 'EUR' ? 'EUR' : 'BRL';
    try {
      const state = await accessor.load(accountId);
      return res.json({
        ok: true,
        metrics: computeBusinessMetrics({
          accountId,
          leads: state.leads,
          subscriptions: state.subscriptions,
          currency,
        }),
        leads: state.leads.filter((l) => l.accountId === accountId),
        offers: state.offers.filter((o) => o.accountId === accountId),
        subscriptions: state.subscriptions.filter((s) => s.accountId === accountId),
      });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.post('/leads', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name) return res.status(400).json({ ok: false, error: 'name is required' });
    let estimatedValueCents: number;
    try {
      estimatedValueCents = assertSafeCents(Number(req.body?.estimatedValueCents ?? 0), 'estimatedValueCents');
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'invalid_lead' });
    }
    const now = new Date().toISOString();
    const lead: BusinessLead = {
      id: `lead_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      accountId,
      name: name.slice(0, 100),
      company: typeof req.body?.company === 'string' ? req.body.company.slice(0, 100) : undefined,
      segment: typeof req.body?.segment === 'string' ? req.body.segment.slice(0, 80) : undefined,
      origin: typeof req.body?.origin === 'string' ? req.body.origin.slice(0, 80) : undefined,
      stage: VALID_CRM_STAGES.includes(req.body?.stage) ? req.body.stage : 'lead',
      priority: req.body?.priority === 'high' || req.body?.priority === 'low' ? req.body.priority : 'medium',
      estimatedValueCents,
      currency: req.body?.currency === 'USD' ? 'USD' : req.body?.currency === 'EUR' ? 'EUR' : 'BRL',
      nextAction: typeof req.body?.nextAction === 'string' ? req.body.nextAction.slice(0, 160) : undefined,
      lossReason: typeof req.body?.lossReason === 'string' ? req.body.lossReason.slice(0, 160) : undefined,
      linkedDevProjectId: typeof req.body?.linkedDevProjectId === 'string' ? req.body.linkedDevProjectId : undefined,
      createdAt: now,
      updatedAt: now,
    };
    try {
      await accessor.mutate(accountId, (d) => {
        d.leads.push(lead);
      });
      return res.status(201).json({ ok: true, lead });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.patch('/leads/:id', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    let validatedValue: number | undefined;
    if (req.body?.estimatedValueCents !== undefined) {
      try {
        validatedValue = assertSafeCents(Number(req.body.estimatedValueCents), 'estimatedValueCents');
      } catch (err) {
        return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'invalid_lead' });
      }
    }
    try {
      const { result: updated } = await accessor.mutate(accountId, (d) => {
        const target = d.leads.find((l) => l.id === req.params.id && l.accountId === accountId);
        if (!target) return null;
        if (typeof req.body?.name === 'string' && req.body.name.trim()) target.name = req.body.name.trim().slice(0, 100);
        if (typeof req.body?.company === 'string') target.company = req.body.company.slice(0, 100);
        if (typeof req.body?.segment === 'string') target.segment = req.body.segment.slice(0, 80);
        if (typeof req.body?.origin === 'string') target.origin = req.body.origin.slice(0, 80);
        if (VALID_CRM_STAGES.includes(req.body?.stage)) target.stage = req.body.stage;
        if (req.body?.priority === 'high' || req.body?.priority === 'medium' || req.body?.priority === 'low') {
          target.priority = req.body.priority;
        }
        if (validatedValue !== undefined) target.estimatedValueCents = validatedValue;
        if (req.body?.currency === 'BRL' || req.body?.currency === 'USD' || req.body?.currency === 'EUR') {
          target.currency = req.body.currency;
        }
        if (typeof req.body?.nextAction === 'string') target.nextAction = req.body.nextAction.slice(0, 160);
        if (typeof req.body?.lossReason === 'string') target.lossReason = req.body.lossReason.slice(0, 160);
        if (typeof req.body?.linkedDevProjectId === 'string') target.linkedDevProjectId = req.body.linkedDevProjectId;
        target.updatedAt = new Date().toISOString();
        return { ...target };
      });
      if (!updated) return res.status(404).json({ ok: false, error: 'lead_not_found' });
      return res.json({ ok: true, lead: updated });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.delete('/leads/:id', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    try {
      const { result: deleted } = await accessor.mutate(accountId, (d) => {
        const before = d.leads.length;
        d.leads = d.leads.filter((l) => !(l.id === req.params.id && l.accountId === accountId));
        return d.leads.length < before;
      });
      if (!deleted) return res.status(404).json({ ok: false, error: 'lead_not_found' });
      return res.json({ ok: true, deletedId: req.params.id });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.post('/subscriptions', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    let monthlyCents: number;
    let setupFeeCents: number;
    let operatingCostCents: number;
    try {
      monthlyCents = assertSafeCents(Number(req.body?.monthlyCents ?? 0), 'monthlyCents');
      setupFeeCents = assertSafeCents(Number(req.body?.setupFeeCents ?? 0), 'setupFeeCents');
      operatingCostCents = assertSafeCents(Number(req.body?.operatingCostCents ?? 0), 'operatingCostCents');
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'invalid_subscription' });
    }
    const sub: BusinessSubscription = {
      id: `sub_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      accountId,
      clientId: typeof req.body?.clientId === 'string' && req.body.clientId.trim() ? req.body.clientId.trim() : 'cli_default',
      offerId: typeof req.body?.offerId === 'string' && req.body.offerId.trim() ? req.body.offerId.trim() : 'off_default',
      currency: req.body?.currency === 'USD' ? 'USD' : req.body?.currency === 'EUR' ? 'EUR' : 'BRL',
      monthlyCents,
      setupFeeCents,
      status: req.body?.status === 'churned' || req.body?.status === 'paused' ? req.body.status : 'active',
      revenueStatus: VALID_REVENUE_STATUSES.includes(req.body?.revenueStatus)
        ? req.body.revenueStatus
        : 'contracted',
      mrrMovement: req.body?.mrrMovement ?? 'new',
      operatingCostCents,
    };
    try {
      await accessor.mutate(accountId, (d) => {
        d.subscriptions.push(sub);
      });
      return res.status(201).json({ ok: true, subscription: sub });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.patch('/subscriptions/:id', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    let monthlyCents: number | undefined;
    let setupFeeCents: number | undefined;
    let operatingCostCents: number | undefined;
    let deltaCents: number | undefined;
    try {
      if (req.body?.monthlyCents !== undefined) monthlyCents = assertSafeCents(Number(req.body.monthlyCents), 'monthlyCents');
      if (req.body?.setupFeeCents !== undefined) setupFeeCents = assertSafeCents(Number(req.body.setupFeeCents), 'setupFeeCents');
      if (req.body?.operatingCostCents !== undefined) operatingCostCents = assertSafeCents(Number(req.body.operatingCostCents), 'operatingCostCents');
      if (req.body?.deltaCents !== undefined) deltaCents = assertSafeCents(Number(req.body.deltaCents), 'deltaCents');
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'invalid_subscription' });
    }
    try {
      const { result: updated } = await accessor.mutate(accountId, (d) => {
        const target = d.subscriptions.find((s) => s.id === req.params.id && s.accountId === accountId);
        if (!target) return null;
        if (typeof req.body?.clientId === 'string' && req.body.clientId.trim()) target.clientId = req.body.clientId.trim();
        if (typeof req.body?.offerId === 'string' && req.body.offerId.trim()) target.offerId = req.body.offerId.trim();
        if (req.body?.currency === 'BRL' || req.body?.currency === 'USD' || req.body?.currency === 'EUR') {
          target.currency = req.body.currency;
        }
        if (monthlyCents !== undefined) target.monthlyCents = monthlyCents;
        if (setupFeeCents !== undefined) target.setupFeeCents = setupFeeCents;
        if (operatingCostCents !== undefined) target.operatingCostCents = operatingCostCents;
        if (deltaCents !== undefined) target.deltaCents = deltaCents;
        if (req.body?.status === 'active' || req.body?.status === 'churned' || req.body?.status === 'paused') {
          target.status = req.body.status;
        }
        if (VALID_REVENUE_STATUSES.includes(req.body?.revenueStatus)) {
          target.revenueStatus = req.body.revenueStatus;
        }
        if (['new', 'expansion', 'contraction', 'churned', 'retained'].includes(req.body?.mrrMovement)) {
          target.mrrMovement = req.body.mrrMovement;
        }
        return { ...target };
      });
      if (!updated) return res.status(404).json({ ok: false, error: 'subscription_not_found' });
      return res.json({ ok: true, subscription: updated });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.delete('/subscriptions/:id', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    try {
      const { result: deleted } = await accessor.mutate(accountId, (d) => {
        const before = d.subscriptions.length;
        d.subscriptions = d.subscriptions.filter((s) => !(s.id === req.params.id && s.accountId === accountId));
        return d.subscriptions.length < before;
      });
      if (!deleted) return res.status(404).json({ ok: false, error: 'subscription_not_found' });
      return res.json({ ok: true, deletedId: req.params.id });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  // Idempotent preview/handoff of a received subscription payment to Finance (requires explicit user approval)
  router.post('/subscriptions/:id/sync-finance-preview', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    const month = typeof req.body?.month === 'string' ? req.body.month : new Date().toISOString().slice(0, 7);
    const confirm = req.body?.confirm === true;
    try {
      const outcome = confirm
        ? (
            await accessor.mutate(accountId, (d) => {
              const sub = d.subscriptions.find((s) => s.id === req.params.id && s.accountId === accountId);
              if (!sub) return null;
              const idempotencyKey = `${accountId}::${sub.id}::${month}`;
              const alreadySynced = d.syncedFinanceKeys.includes(idempotencyKey);
              if (!alreadySynced) {
                d.syncedFinanceKeys.push(idempotencyKey);
              }
              return { sub: { ...sub }, idempotencyKey, alreadySynced };
            })
          ).result
        : (() => null)();

      if (confirm) {
        if (!outcome) return res.status(404).json({ ok: false, error: 'subscription_not_found' });
        return res.json({
          ok: true,
          idempotencyKey: outcome.idempotencyKey,
          alreadySynced: outcome.alreadySynced,
          requiresApproval: false,
          proposedFinanceEntry: {
            accountId,
            kind: 'income',
            nature: outcome.sub.revenueStatus === 'received' ? 'real' : 'forecast',
            amountCents: outcome.sub.monthlyCents,
            currency: outcome.sub.currency,
            sourceTag: 'recurring_revenue',
            description: `MRR ${outcome.sub.clientId} (${month})`,
          },
        });
      }

      const state = await accessor.load(accountId);
      const sub = state.subscriptions.find((s) => s.id === req.params.id && s.accountId === accountId);
      if (!sub) return res.status(404).json({ ok: false, error: 'subscription_not_found' });
      const idempotencyKey = `${accountId}::${sub.id}::${month}`;
      const alreadySynced = state.syncedFinanceKeys.includes(idempotencyKey);
      return res.json({
        ok: true,
        idempotencyKey,
        alreadySynced,
        requiresApproval: true,
        proposedFinanceEntry: {
          accountId,
          kind: 'income',
          nature: sub.revenueStatus === 'received' ? 'real' : 'forecast',
          amountCents: sub.monthlyCents,
          currency: sub.currency,
          sourceTag: 'recurring_revenue',
          description: `MRR ${sub.clientId} (${month})`,
        },
      });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  return router;
}
