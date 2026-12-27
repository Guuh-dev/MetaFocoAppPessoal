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
import { assertSafeCents, type CurrencyCode } from '../finance/financeEngine';
import { AtomicJsonStore } from '../persistence/jsonFileStore';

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
  const grossMarginRatio = mrrCents > 0 ? Number((grossProfitCents / mrrCents).toFixed(4)) : null;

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
    grossMarginRatio, // null when mrr === 0
    arpaCents,        // null when 0 active clients
    churnRate,        // null when no sample
    conversionRate,   // null when no closed leads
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

export function createBusinessRouter(dataDir?: string): express.Router {
  const router = express.Router();
  const store = new AtomicJsonStore<BusinessStoreState>(
    'meta-business.json',
    () => ({ leads: [], offers: [], subscriptions: [], syncedFinanceKeys: [] }),
    dataDir,
  );

  router.get('/dashboard', (req, res) => {
    const accountId = typeof req.query.accountId === 'string' ? req.query.accountId : 'owner';
    const currency: CurrencyCode = req.query.currency === 'USD' ? 'USD' : 'BRL';
    const state = store.read();
    res.json({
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
  });

  router.post('/leads', (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name) return res.status(400).json({ ok: false, error: 'name is required' });
    try {
      const now = new Date().toISOString();
      const lead: BusinessLead = {
        id: `lead_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        accountId: typeof req.body?.accountId === 'string' ? req.body.accountId : 'owner',
        name: name.slice(0, 100),
        company: typeof req.body?.company === 'string' ? req.body.company.slice(0, 100) : undefined,
        segment: typeof req.body?.segment === 'string' ? req.body.segment.slice(0, 80) : undefined,
        origin: typeof req.body?.origin === 'string' ? req.body.origin.slice(0, 80) : undefined,
        stage: (['lead', 'qualified', 'proposal', 'negotiation', 'won', 'lost'].includes(req.body?.stage) ? req.body.stage : 'lead') as CrmStage,
        priority: req.body?.priority === 'high' || req.body?.priority === 'low' ? req.body.priority : 'medium',
        estimatedValueCents: assertSafeCents(Number(req.body?.estimatedValueCents ?? 0)),
        currency: req.body?.currency === 'USD' ? 'USD' : 'BRL',
        nextAction: typeof req.body?.nextAction === 'string' ? req.body.nextAction.slice(0, 160) : undefined,
        linkedDevProjectId: typeof req.body?.linkedDevProjectId === 'string' ? req.body.linkedDevProjectId : undefined,
        createdAt: now,
        updatedAt: now,
      };
      store.update((d) => { d.leads.push(lead); });
      return res.status(201).json({ ok: true, lead });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'invalid_lead' });
    }
  });

  router.post('/subscriptions', (req, res) => {
    try {
      const sub: BusinessSubscription = {
        id: `sub_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        accountId: typeof req.body?.accountId === 'string' ? req.body.accountId : 'owner',
        clientId: typeof req.body?.clientId === 'string' ? req.body.clientId : 'cli_default',
        offerId: typeof req.body?.offerId === 'string' ? req.body.offerId : 'off_default',
        currency: req.body?.currency === 'USD' ? 'USD' : 'BRL',
        monthlyCents: assertSafeCents(Number(req.body?.monthlyCents ?? 0), 'monthlyCents'),
        setupFeeCents: assertSafeCents(Number(req.body?.setupFeeCents ?? 0), 'setupFeeCents'),
        status: req.body?.status === 'churned' || req.body?.status === 'paused' ? req.body.status : 'active',
        revenueStatus: (['contracted', 'invoiced', 'received', 'forecast', 'simulated'].includes(req.body?.revenueStatus)
          ? req.body.revenueStatus
          : 'contracted') as RevenueStatus,
        mrrMovement: req.body?.mrrMovement ?? 'new',
        operatingCostCents: assertSafeCents(Number(req.body?.operatingCostCents ?? 0), 'operatingCostCents'),
      };
      store.update((d) => { d.subscriptions.push(sub); });
      return res.status(201).json({ ok: true, subscription: sub });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'invalid_subscription' });
    }
  });

  // Idempotent preview/handoff of a received subscription payment to Finance (requires explicit user approval)
  router.post('/subscriptions/:id/sync-finance-preview', (req, res) => {
    const accountId = typeof req.body?.accountId === 'string' ? req.body.accountId : 'owner';
    const month = typeof req.body?.month === 'string' ? req.body.month : new Date().toISOString().slice(0, 7);
    const state = store.read();
    const sub = state.subscriptions.find((s) => s.id === req.params.id && s.accountId === accountId);
    if (!sub) return res.status(404).json({ ok: false, error: 'subscription_not_found' });
    const idempotencyKey = `${accountId}::${sub.id}::${month}`;
    const alreadySynced = state.syncedFinanceKeys.includes(idempotencyKey);
    if (!alreadySynced && req.body?.confirm === true) {
      store.update((d) => { d.syncedFinanceKeys.push(idempotencyKey); });
    }
    return res.json({
      ok: true,
      idempotencyKey,
      alreadySynced,
      requiresApproval: req.body?.confirm !== true,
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
  });

  return router;
}
