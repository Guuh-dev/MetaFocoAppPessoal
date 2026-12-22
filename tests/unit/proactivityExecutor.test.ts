import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createMetaApp } from '../../server';
import { DurableAutomationExecutor } from '../../server/proactivity/executor';
import type { AutomationRule } from '../../server/proactivity/scheduler';

const SAMPLE_RULE: AutomationRule = {
  id: 'morning-brief',
  name: 'Briefing Matinal',
  kind: 'morning_briefing',
  enabled: true,
  timezone: 'America/Sao_Paulo',
  hour: 8,
  minute: 0,
  catchUpMinutes: 120,
};

test('DurableAutomationExecutor: executes once per idempotency slot, supports retry with backoff, and respects global kill switch', async () => {
  let nowMs = Date.parse('2026-12-21T11:30:00.000Z'); // 08:30 BRT
  let handlerCalls = 0;

  const executor = new DurableAutomationExecutor({
    nowFn: () => nowMs,
    maxAttempts: 3,
    baseBackoffMs: 1_000,
    handlers: {
      morning_briefing: async (_candidate, ctx) => {
        handlerCalls += 1;
        if (ctx.attempt === 1) {
          throw new Error('transient_upstream_timeout');
        }
        return {
          summary: `Briefing entregue na tentativa ${ctx.attempt}`,
          deliveredChannel: 'in_app',
        };
      },
    },
  });

  // First tick fails transiently -> records failed run with retry window
  const tick1 = await executor.processTick({
    rules: [SAMPLE_RULE],
    nowMs,
    execute: true,
  });
  assert.equal(tick1.executedRuns.length, 1);
  assert.equal(tick1.executedRuns[0].status, 'failed');
  assert.equal(tick1.executedRuns[0].attempts, 1);
  assert.ok(tick1.executedRuns[0].nextRetryAtIso);

  // Tick before backoff elapses does not re-execute
  nowMs += 500;
  const tickTooEarly = await executor.processTick({
    rules: [SAMPLE_RULE],
    nowMs,
    execute: true,
  });
  assert.equal(tickTooEarly.executedRuns.length, 0);
  assert.equal(handlerCalls, 1);

  // Tick after backoff succeeds and persists succeeded status
  nowMs += 2_000;
  const tick2 = await executor.processTick({
    rules: [SAMPLE_RULE],
    nowMs,
    execute: true,
  });
  assert.equal(tick2.executedRuns.length, 1);
  assert.equal(tick2.executedRuns[0].status, 'succeeded');
  assert.equal(tick2.executedRuns[0].attempts, 2);
  assert.equal(handlerCalls, 2);

  // Repeat tick in same slot is completely idempotent (zero duplicate executions)
  nowMs += 60_000;
  const tickDuplicate = await executor.processTick({
    rules: [SAMPLE_RULE],
    nowMs,
    execute: true,
  });
  assert.equal(tickDuplicate.dueCount, 0);
  assert.equal(tickDuplicate.executedRuns.length, 0);
  assert.equal(handlerCalls, 2);

  // Kill switch suspends future executions WITHOUT deleting run history
  const ks = executor.setKillSwitch(true, 'Modo férias ativado pelo proprietário');
  assert.equal(ks.active, true);
  assert.equal(executor.listRuns().length, 1);

  const nextDayMs = Date.parse('2026-12-22T11:30:00.000Z');
  const blockedTick = await executor.processTick({
    rules: [SAMPLE_RULE],
    nowMs: nextDayMs,
    execute: true,
  });
  assert.equal(blockedTick.killSwitchActive, true);
  assert.equal(blockedTick.executedRuns.length, 0);
  assert.equal(handlerCalls, 2);
});

test('DurableAutomationExecutor: prevents overlapping concurrent executions via lease locking', async () => {
  const nowMs = Date.parse('2026-12-21T11:30:00.000Z');
  let concurrentExecutions = 0;
  let releaseHandler!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseHandler = resolve;
  });

  const executor = new DurableAutomationExecutor({
    nowFn: () => nowMs,
    handlers: {
      morning_briefing: async () => {
        concurrentExecutions += 1;
        await gate;
        return { summary: 'Done', deliveredChannel: 'in_app' };
      },
    },
  });

  const p1 = executor.processTick({ rules: [SAMPLE_RULE], nowMs, execute: true });
  // Yield microtask so p1 acquires lease
  await Promise.resolve();
  const p2 = executor.processTick({ rules: [SAMPLE_RULE], nowMs, execute: true });

  releaseHandler();
  const [r1, r2] = await Promise.all([p1, p2]);

  assert.equal(concurrentExecutions, 1);
  assert.equal(r1.executedRuns.length + r2.executedRuns.length, 1);
});

test('HTTP routes: /api/automations/tick (execute=true), /api/automations/runs, /api/automations/kill-switch, and /api/orion/budget privacy metadata', async () => {
  const apiKey = 'durable_auto_test_key_456';
  const app = await createMetaApp({
    enableViteDev: false,
    restoreWhatsApp: false,
    mcpInMemory: true,
    env: {
      NODE_ENV: 'production',
      META_API_KEY: apiKey,
      ORION_DAILY_TOKEN_BUDGET: '25000',
      GEMINI_BILLING_TIER: 'free',
    },
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // Budget route exposes privacy tier and stateless default
    const budgetRes = await fetch(`${baseUrl}/api/orion/budget`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    assert.equal(budgetRes.status, 200);
    const budgetBody = (await budgetRes.json()) as {
      ok: boolean;
      privacy: {
        billingTier: string;
        trainingOptOutGuaranteed: boolean;
        storeStatelessDefault: boolean;
      };
    };
    assert.equal(budgetBody.privacy.billingTier, 'free');
    assert.equal(budgetBody.privacy.trainingOptOutGuaranteed, false);
    assert.equal(budgetBody.privacy.storeStatelessDefault, true);

    // Execute a due rule via /api/automations/tick with execute: true
    const tickRes = await fetch(`${baseUrl}/api/automations/tick`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        nowIso: '2026-12-21T11:30:00.000Z',
        rules: [SAMPLE_RULE],
        execute: true,
      }),
    });
    assert.equal(tickRes.status, 200);
    const tickBody = (await tickRes.json()) as {
      ok: boolean;
      executedRuns: Array<{ status: string; ruleId: string }>;
    };
    assert.equal(tickBody.ok, true);
    assert.equal(tickBody.executedRuns.length, 1);
    assert.equal(tickBody.executedRuns[0].status, 'succeeded');

    // Toggle global kill switch via HTTP
    const ksRes = await fetch(`${baseUrl}/api/automations/kill-switch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ active: true, reason: 'Pausa temporária' }),
    });
    assert.equal(ksRes.status, 200);
    const ksBody = (await ksRes.json()) as { ok: boolean; killSwitch: { active: boolean } };
    assert.equal(ksBody.killSwitch.active, true);

    // Inspect persisted runs + kill switch state
    const runsRes = await fetch(`${baseUrl}/api/automations/runs`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    assert.equal(runsRes.status, 200);
    const runsBody = (await runsRes.json()) as {
      ok: boolean;
      killSwitch: { active: boolean; reason?: string };
      runs: Array<{ ruleId: string; status: string }>;
    };
    assert.equal(runsBody.killSwitch.active, true);
    assert.equal(runsBody.runs.length, 1);
    assert.equal(runsBody.runs[0].ruleId, 'morning-brief');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
