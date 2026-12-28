import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  computeDevAnalytics,
  exportProjectHandoff,
  type DevStoreState,
} from '../../server/dev/devEngine';
import {
  computeBusinessMetrics,
  convertCentsWithRate,
  type BusinessLead,
  type BusinessSubscription,
} from '../../server/business/businessEngine';
import { AtomicJsonStore } from '../../server/persistence/jsonFileStore';

describe('P14 — META Dev Engine & Persistence', () => {
  it('computes honest analytics, activity heatmap, account isolation, and structured handoff export', () => {
    const state: DevStoreState = {
      projects: [
        {
          id: 'p1', accountId: 'acc_1', name: 'App Pessoal', description: 'Core',
          stack: ['React', 'TypeScript'], environments: ['local'], status: 'active',
          createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-20T00:00:00Z',
        },
        {
          id: 'p_other', accountId: 'acc_2', name: 'Outro', description: '',
          stack: [], environments: ['local'], status: 'active',
          createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-20T00:00:00Z',
        },
      ],
      tasks: [
        { id: 't1', accountId: 'acc_1', projectId: 'p1', title: 'Fix bug', kind: 'bug', status: 'done', priority: 'high', createdAt: '2026-12-10T00:00:00Z' },
        { id: 't2', accountId: 'acc_1', projectId: 'p1', title: 'Refactor', kind: 'tech_debt', status: 'backlog', priority: 'medium', createdAt: '2026-12-11T00:00:00Z' },
        { id: 't3', accountId: 'acc_1', projectId: 'p1', title: 'Blocked API', kind: 'feature', status: 'blocked', priority: 'high', createdAt: '2026-12-12T00:00:00Z' },
      ],
      aiSessions: [
        {
          id: 's1', accountId: 'acc_1', projectId: 'p1', tool: 'antigravity',
          objective: 'Implementar P14', handoffSummary: 'Backend pronto', nextAction: 'Rodar QA',
          durationMinutes: 45, date: '2026-12-26', createdAt: '2026-12-26T10:00:00Z',
        },
      ],
    };

    const analytics = computeDevAnalytics(state, 'acc_1');
    assert.equal(analytics.totalProjects, 1);
    assert.equal(analytics.resolvedBugs, 1);
    assert.equal(analytics.openTechDebt, 1);
    assert.equal(analytics.blockedTasks, 1);
    assert.equal(analytics.totalDevMinutes, 45);
    assert.equal(analytics.activityHeatmap['2026-12-26'], 1);
    assert.equal(analytics.githubSyncStatus, 'unavailable');

    const handoff = exportProjectHandoff(state, 'acc_1', 'p1');
    assert.ok(handoff?.includes('App Pessoal'));
    assert.ok(handoff?.includes('Rodar QA'));
    assert.equal(exportProjectHandoff(state, 'acc_2', 'p1'), null);
  });

  it('persists records atomically across store reloads', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meta-v3-persist-'));
    try {
      const storeA = new AtomicJsonStore<{ items: string[] }>('test.json', () => ({ items: [] }), tmpDir);
      storeA.update((d) => { d.items.push('persisted_item'); });

      const storeB = new AtomicJsonStore<{ items: string[] }>('test.json', () => ({ items: [] }), tmpDir);
      assert.deepEqual(storeB.read().items, ['persisted_item']);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('P15 — META Business Engine', () => {
  it('calculates MRR/ARR excluding setup fees, isolates currencies, and returns null when sample is empty', () => {
    const empty = computeBusinessMetrics({ accountId: 'acc_1', leads: [], subscriptions: [], currency: 'BRL' });
    assert.equal(empty.mrrCents, 0);
    assert.equal(empty.arpaCents, null);
    assert.equal(empty.churnRate, null);
    assert.equal(empty.conversionRate, null);
    assert.equal(empty.grossMarginRatio, null);

    const leads: BusinessLead[] = [
      { id: 'l1', accountId: 'acc_1', name: 'Ana', stage: 'won', priority: 'high', estimatedValueCents: 200000, currency: 'BRL', createdAt: '', updatedAt: '' },
      { id: 'l2', accountId: 'acc_1', name: 'Bruno', stage: 'lost', priority: 'low', estimatedValueCents: 100000, currency: 'BRL', createdAt: '', updatedAt: '' },
    ];
    const subs: BusinessSubscription[] = [
      {
        id: 's1', accountId: 'acc_1', clientId: 'c1', offerId: 'o1', currency: 'BRL',
        monthlyCents: 150000, setupFeeCents: 300000, status: 'active', revenueStatus: 'received',
        mrrMovement: 'new', operatingCostCents: 30000,
      },
      {
        id: 's_usd', accountId: 'acc_1', clientId: 'c2', offerId: 'o2', currency: 'USD',
        monthlyCents: 50000, setupFeeCents: 0, status: 'active', revenueStatus: 'received',
        mrrMovement: 'new', operatingCostCents: 5000,
      },
      {
        id: 's_churn', accountId: 'acc_1', clientId: 'c3', offerId: 'o1', currency: 'BRL',
        monthlyCents: 50000, setupFeeCents: 0, status: 'churned', revenueStatus: 'contracted',
        mrrMovement: 'churned', operatingCostCents: 0,
      },
    ];

    const brl = computeBusinessMetrics({ accountId: 'acc_1', leads, subscriptions: subs, currency: 'BRL' });
    // Setup fee (300000) MUST NOT be counted in MRR; USD sub MUST NOT be mixed into BRL!
    assert.equal(brl.mrrCents, 150000);
    assert.equal(brl.arrCents, 1800000);
    assert.equal(brl.nonRecurringSetupCents, 300000);
    assert.equal(brl.netNewMrrCents, 100000); // 150k new - 50k churn
    assert.equal(brl.grossMarginRatio, 0.8);
    assert.equal(brl.conversionRate, 0.5);
    assert.equal(brl.churnRate, 0.5);

    // Explicit dated conversion works; invalid rate throws
    assert.equal(
      convertCentsWithRate(10000, { from: 'USD', to: 'BRL', rate: 5.5, asOfDate: '2026-12-26', source: 'BCB' }),
      55000,
    );
    assert.throws(() =>
      convertCentsWithRate(10000, { from: 'USD', to: 'BRL', rate: 0, asOfDate: '2026-12-26', source: 'BCB' }),
    );
  });
});
