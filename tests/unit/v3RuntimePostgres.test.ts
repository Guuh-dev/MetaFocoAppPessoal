import test from 'node:test';
import assert from 'node:assert/strict';
import {
  V3PostgresRepository,
  type PersistedAutomationNotification,
  type PersistedAutomationRunRecord,
  type PersistedKillSwitchState,
} from '../../server/persistence/v3Schema';
import {
  OrionBudgetTracker,
  createPostgresOrionBudgetAdapter,
} from '../../server/orion/budgetTracker';
import {
  AgentActionDeduplicator,
  createPostgresMcpDedupAdapter,
} from '../../server/mcp/dedup';
import {
  DurableAutomationExecutor,
  createPostgresAutomationPersistenceAdapter,
} from '../../server/proactivity/executor';
import type { AutomationRule } from '../../server/proactivity/scheduler';
import type { PgPoolLike } from '../../server/mcp/pgBackend';

/**
 * Stateful in-memory PostgreSQL emulator matching the exact parameterized SQL contracts
 * of `V3PostgresRepository`, enabling deterministic multi-instance restart & lease tests.
 */
export function createStatefulV3FakePool(): { pool: PgPoolLike; queryCount: () => number } {
  let queries = 0;
  const tokenUsage = new Map<
    string,
    { dateKey: string; model: string; prompt: number; output: number; cached: number; count: number }
  >();
  const mcpIdem = new Map<
    string,
    { key: string; agentId: string; toolName: string; resultJson: string; createdAt: string; expiresAt: string }
  >();
  const rules = new Map<
    string,
    { id: string; name: string; kind: string; enabled: boolean; paused: boolean; configJson: string; updatedAt: number }
  >();
  const runs = new Map<string, PersistedAutomationRunRecord>();
  const leases = new Map<string, { ownerId: string; expiresAtMs: number }>();
  const control = new Map<string, { valueJson: string; updatedAt: string }>();
  const notifications = new Map<string, PersistedAutomationNotification>();

  const pool: PgPoolLike = {
    async query<Row = Record<string, unknown>>(text: string, values: unknown[] = []) {
      queries += 1;
      const sql = text.replace(/\s+/g, ' ').trim();

      if (/^(CREATE|ALTER)/i.test(sql)) {
        return { rows: [] as Row[], rowCount: 0 };
      }

      // 1. orion_token_usage_daily
      if (sql.startsWith('INSERT INTO orion_token_usage_daily')) {
        const [dateKey, model, prompt, output, cached] = values as [string, string, number, number, number];
        const k = `${dateKey}::${model}`;
        const prev = tokenUsage.get(k);
        tokenUsage.set(k, {
          dateKey,
          model,
          prompt: (prev?.prompt ?? 0) + prompt,
          output: (prev?.output ?? 0) + output,
          cached: (prev?.cached ?? 0) + cached,
          count: (prev?.count ?? 0) + 1,
        });
        return { rows: [] as Row[], rowCount: 1 };
      }
      if (sql.includes('FROM orion_token_usage_daily')) {
        const [dateKey] = values as [string];
        const rows = Array.from(tokenUsage.values())
          .filter((r) => r.dateKey === dateKey)
          .map((r) => ({
            model: r.model,
            prompt_tokens: r.prompt,
            output_tokens: r.output,
            cached_tokens: r.cached,
            request_count: r.count,
          }));
        return { rows: rows as Row[], rowCount: rows.length };
      }

      // 2. mcp_idempotency_keys
      if (sql.startsWith('INSERT INTO mcp_idempotency_keys')) {
        const [key, agentId, toolName, resultJson, createdAt, expiresAt] = values as string[];
        mcpIdem.set(key, { key, agentId, toolName, resultJson, createdAt, expiresAt });
        return { rows: [] as Row[], rowCount: 1 };
      }
      if (sql.includes('FROM mcp_idempotency_keys')) {
        const [key, nowIso] = values as [string, string];
        const row = mcpIdem.get(key);
        if (!row || Date.parse(row.expiresAt) <= Date.parse(nowIso)) {
          return { rows: [] as Row[], rowCount: 0 };
        }
        return {
          rows: [
            {
              idempotency_key: row.key,
              agent_id: row.agentId,
              tool_name: row.toolName,
              result_json: row.resultJson,
              created_at: row.createdAt,
              expires_at: row.expiresAt,
            } as unknown as Row,
          ],
          rowCount: 1,
        };
      }
      if (sql.startsWith('DELETE FROM mcp_idempotency_keys')) {
        const [nowIso] = values as [string];
        const cutoff = Date.parse(nowIso);
        let removed = 0;
        for (const [k, v] of mcpIdem.entries()) {
          if (Date.parse(v.expiresAt) <= cutoff) {
            mcpIdem.delete(k);
            removed += 1;
          }
        }
        return { rows: [] as Row[], rowCount: removed };
      }

      // 3. automation_rules
      if (sql.startsWith('INSERT INTO automation_rules')) {
        const [id, name, kind, enabled, paused, configJson] = values as [
          string,
          string,
          string,
          boolean,
          boolean,
          string,
        ];
        rules.set(id, { id, name, kind, enabled, paused, configJson, updatedAt: Date.now() });
        return { rows: [] as Row[], rowCount: 1 };
      }
      if (sql.includes('FROM automation_rules')) {
        const rows = Array.from(rules.values())
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .map((r) => ({
            id: r.id,
            name: r.name,
            kind: r.kind,
            enabled: r.enabled,
            paused: r.paused,
            config_json: r.configJson,
          }));
        return { rows: rows as Row[], rowCount: rows.length };
      }
      if (sql.startsWith('DELETE FROM automation_rules')) {
        const [id] = values as [string];
        const existed = rules.delete(id);
        return { rows: [] as Row[], rowCount: existed ? 1 : 0 };
      }

      // 4. automation_runs
      if (sql.startsWith('INSERT INTO automation_runs')) {
        if (values.length === 12) {
          const [
            idempotencyKey,
            ruleId,
            ruleName,
            kind,
            status,
            executedAtIso,
            attempts,
            maxAttempts,
            durationMs,
            nextRetryAtIso,
            outputJson,
            error,
          ] = values as [
            string,
            string,
            string,
            AutomationRule['kind'],
            PersistedAutomationRunRecord['status'],
            string,
            number,
            number,
            number,
            string | null,
            string | null,
            string | null,
          ];
          runs.set(idempotencyKey, {
            idempotencyKey,
            ruleId,
            ruleName,
            kind,
            status,
            executedAtIso,
            attempts,
            maxAttempts,
            durationMs,
            ...(nextRetryAtIso ? { nextRetryAtIso } : {}),
            ...(outputJson ? { output: JSON.parse(outputJson) } : {}),
            ...(error ? { error } : {}),
          });
          return { rows: [] as Row[], rowCount: 1 };
        }
        const [idempotencyKey, ruleId, status, executedAtIso, error] = values as [
          string,
          string,
          PersistedAutomationRunRecord['status'],
          string,
          string | null,
        ];
        if (runs.has(idempotencyKey)) return { rows: [] as Row[], rowCount: 0 };
        runs.set(idempotencyKey, {
          idempotencyKey,
          ruleId,
          ruleName: ruleId,
          kind: 'custom_routine',
          status,
          executedAtIso,
          attempts: 1,
          maxAttempts: 3,
          durationMs: 0,
          ...(error ? { error } : {}),
        });
        return { rows: [] as Row[], rowCount: 1 };
      }
      if (sql.includes('FROM automation_runs')) {
        const [limit] = values as [number];
        const rows = Array.from(runs.values())
          .sort((a, b) => b.executedAtIso.localeCompare(a.executedAtIso))
          .slice(0, limit)
          .map((r) => ({
            idempotency_key: r.idempotencyKey,
            rule_id: r.ruleId,
            rule_name: r.ruleName,
            kind: r.kind,
            status: r.status,
            executed_at: r.executedAtIso,
            attempts: r.attempts,
            max_attempts: r.maxAttempts,
            duration_ms: r.durationMs,
            next_retry_at: r.nextRetryAtIso ?? null,
            output_json: r.output ? JSON.stringify(r.output) : null,
            error: r.error ?? null,
          }));
        return { rows: rows as Row[], rowCount: rows.length };
      }

      // 5. automation_leases
      if (sql.startsWith('INSERT INTO automation_leases')) {
        const [key, ownerId, expiresIso, nowIso] = values as [string, string, string, string];
        const nowMs = Date.parse(nowIso);
        const existing = leases.get(key);
        if (existing && existing.expiresAtMs > nowMs && existing.ownerId !== ownerId) {
          return { rows: [] as Row[], rowCount: 0 };
        }
        leases.set(key, { ownerId, expiresAtMs: Date.parse(expiresIso) });
        return { rows: [] as Row[], rowCount: 1 };
      }
      if (sql.startsWith('DELETE FROM automation_leases')) {
        const [key, ownerId] = values as [string, string];
        const existing = leases.get(key);
        if (existing && existing.ownerId === ownerId) {
          leases.delete(key);
          return { rows: [] as Row[], rowCount: 1 };
        }
        return { rows: [] as Row[], rowCount: 0 };
      }

      // 6. automation_control
      if (sql.startsWith('INSERT INTO automation_control')) {
        const [key, valueJson] = values as [string, string];
        control.set(key, { valueJson, updatedAt: new Date().toISOString() });
        return { rows: [] as Row[], rowCount: 1 };
      }
      if (sql.includes('FROM automation_control')) {
        const [key] = values as [string];
        const found = control.get(key);
        if (!found) return { rows: [] as Row[], rowCount: 0 };
        return {
          rows: [{ value_json: found.valueJson, updated_at: found.updatedAt } as unknown as Row],
          rowCount: 1,
        };
      }

      // 7. automation_notifications
      if (sql.startsWith('INSERT INTO automation_notifications')) {
        const [id, ruleId, idempotencyKey, kind, title, body, channel, createdAtIso, readAtIso] =
          values as [
            string,
            string,
            string,
            AutomationRule['kind'],
            string,
            string,
            'in_app' | 'push' | 'telegram',
            string,
            string | null,
          ];
        const dup = Array.from(notifications.values()).some(
          (n) => n.idempotencyKey === idempotencyKey,
        );
        if (dup) return { rows: [] as Row[], rowCount: 0 };
        notifications.set(id, {
          id,
          ruleId,
          idempotencyKey,
          kind,
          title,
          body,
          channel,
          createdAtIso,
          ...(readAtIso ? { readAtIso } : {}),
        });
        return { rows: [] as Row[], rowCount: 1 };
      }
      if (sql.includes('FROM automation_notifications')) {
        const [limit] = values as [number];
        const rows = Array.from(notifications.values())
          .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso))
          .slice(0, limit)
          .map((n) => ({
            id: n.id,
            rule_id: n.ruleId,
            idempotency_key: n.idempotencyKey,
            kind: n.kind,
            title: n.title,
            body: n.body,
            channel: n.channel,
            created_at: n.createdAtIso,
            read_at: n.readAtIso ?? null,
          }));
        return { rows: rows as Row[], rowCount: rows.length };
      }
      if (sql.startsWith('UPDATE automation_notifications')) {
        const [id, readAtIso] = values as [string, string];
        const item = notifications.get(id);
        if (!item) return { rows: [] as Row[], rowCount: 0 };
        item.readAtIso = readAtIso;
        return { rows: [] as Row[], rowCount: 1 };
      }

      return { rows: [] as Row[], rowCount: 0 };
    },
    async connect() {
      return {
        query: pool.query,
        release() {},
      };
    },
    async end() {},
  };

  return { pool, queryCount: () => queries };
}

test('P2: OrionBudgetTracker hydrates and persists daily token usage across restarts in PostgreSQL', async () => {
  const { pool } = createStatefulV3FakePool();
  const repo = new V3PostgresRepository(pool);
  await repo.migrate();

  const fixedNow = Date.parse('2026-12-21T15:00:00.000Z');
  const tracker1 = new OrionBudgetTracker({
    dailyTokenBudget: 1_000,
    nowFn: () => fixedNow,
    persistence: createPostgresOrionBudgetAdapter(repo),
  });

  tracker1.recordUsage({
    model: 'gemini-3.6-flash',
    tier: 'balanced',
    promptTokens: 500,
    outputTokens: 200,
    cachedTokens: 100,
  });
  await tracker1.flushPendingPersistence();

  // Simulate process restart with brand new tracker instance
  const tracker2 = new OrionBudgetTracker({
    dailyTokenBudget: 1_000,
    nowFn: () => fixedNow,
    persistence: createPostgresOrionBudgetAdapter(repo),
  });
  const hydrated = await tracker2.hydrate();

  assert.equal(hydrated.storage, 'postgres');
  assert.equal(hydrated.totalPromptTokens, 500);
  assert.equal(hydrated.totalOutputTokens, 200);
  assert.equal(hydrated.totalTokens, 700);
  assert.equal(hydrated.requestCount, 1);
  // 70% utilization -> deep degrades to balanced
  assert.equal(tracker2.getRecommendedTier('deep'), 'balanced');
});

test('P2: AgentActionDeduplicator persists MCP idempotency keys in PostgreSQL across restarts', async () => {
  const { pool } = createStatefulV3FakePool();
  const repo = new V3PostgresRepository(pool);
  await repo.migrate();

  let clock = Date.parse('2026-12-21T15:00:00.000Z');
  const dedup1 = new AgentActionDeduplicator({
    ttlMs: 60_000,
    nowFn: () => clock,
    persistence: createPostgresMcpDedupAdapter(repo),
  });

  const before = await dedup1.checkDurable({
    toolName: 'meta_memory_save',
    args: { content: 'Prefiro blocos de 45 min', category: 'rotina' },
    explicitIdempotencyKey: 'idem-001',
  });
  assert.equal(before.duplicate, false);

  await dedup1.recordDurable({
    agentId: 'muse-agent',
    toolName: 'meta_memory_save',
    args: { content: 'Prefiro blocos de 45 min', category: 'rotina' },
    explicitIdempotencyKey: 'idem-001',
    result: { status: 'executed', memoryId: 'mem_1' },
  });

  // Fresh instance simulating restart
  const dedup2 = new AgentActionDeduplicator({
    ttlMs: 60_000,
    nowFn: () => clock,
    persistence: createPostgresMcpDedupAdapter(repo),
  });

  const afterRestart = await dedup2.checkDurable({
    toolName: 'meta_memory_save',
    args: { category: 'rotina', content: 'Prefiro blocos de 45 min' },
    explicitIdempotencyKey: 'idem-001',
  });
  assert.equal(afterRestart.duplicate, true);
  if (afterRestart.duplicate) {
    assert.equal(afterRestart.originalAgentId, 'muse-agent');
    assert.deepEqual(afterRestart.cachedResult, { status: 'executed', memoryId: 'mem_1' });
  }

  // Advance clock beyond TTL and prune
  clock += 120_000;
  await dedup2.pruneDurable();
  const afterExpiry = await dedup2.checkDurable({
    toolName: 'meta_memory_save',
    args: { content: 'Prefiro blocos de 45 min', category: 'rotina' },
    explicitIdempotencyKey: 'idem-001',
  });
  assert.equal(afterExpiry.duplicate, false);
});

test('P3: Distributed leases, persistent rules, idempotent notifications, and Kill Switch survive restarts', async () => {
  const { pool } = createStatefulV3FakePool();
  const repo = new V3PostgresRepository(pool);
  await repo.migrate();

  let clock = Date.parse('2026-12-21T11:15:00.000Z'); // 08:15 America/Sao_Paulo

  // Verify distributed lease contention between two owners
  const acquiredA = await repo.acquireAutomationLease('slot-1', 'worker-A', 60_000, clock);
  const acquiredB = await repo.acquireAutomationLease('slot-1', 'worker-B', 60_000, clock);
  assert.equal(acquiredA, true);
  assert.equal(acquiredB, false);

  // Lease expires -> worker B can recover
  const acquiredBAfterExpiry = await repo.acquireAutomationLease(
    'slot-1',
    'worker-B',
    60_000,
    clock + 61_000,
  );
  assert.equal(acquiredBAfterExpiry, true);
  await repo.releaseAutomationLease('slot-1', 'worker-B');

  const rule: AutomationRule = {
    id: 'briefing-matinal',
    name: 'Briefing Matinal',
    kind: 'morning_briefing',
    enabled: true,
    timezone: 'America/Sao_Paulo',
    hour: 8,
    minute: 0,
    catchUpMinutes: 120,
    quietHours: { startHour: 22, endHour: 7 },
  };

  const exec1 = new DurableAutomationExecutor({
    nowFn: () => clock,
    ownerId: 'worker-1',
    persistence: createPostgresAutomationPersistenceAdapter(repo),
  });
  await exec1.upsertRule(rule);

  const report1 = await exec1.processTick({
    useStoredRules: true,
    execute: true,
    nowMs: clock,
  });
  assert.equal(report1.executedRuns.length, 1);
  assert.equal(report1.executedRuns[0].status, 'succeeded');

  // Fresh instance simulates server restart: sees stored rule, run, and notification
  const exec2 = new DurableAutomationExecutor({
    nowFn: () => clock,
    ownerId: 'worker-2',
    persistence: createPostgresAutomationPersistenceAdapter(repo),
  });
  const storedRules = await exec2.listRules();
  assert.equal(storedRules.length, 1);
  assert.equal(storedRules[0].id, 'briefing-matinal');

  const notifs = await exec2.listNotifications();
  assert.equal(notifs.length, 1);
  assert.equal(notifs[0].ruleId, 'briefing-matinal');
  assert.equal(notifs[0].readAtIso, undefined);

  // Duplicate tick after restart does NOT re-execute or duplicate notification
  const reportDup = await exec2.processTick({
    useStoredRules: true,
    execute: true,
    nowMs: clock + 60_000,
  });
  assert.equal(reportDup.executedRuns.length, 0);
  assert.equal((await exec2.listNotifications()).length, 1);

  // Persistent Kill Switch set by exec1 blocks exec2 even on next day
  const ks: PersistedKillSwitchState = await exec1.setKillSwitchDurable(true, 'Manutenção');
  assert.equal(ks.active, true);

  const nextDayClock = Date.parse('2026-12-22T11:15:00.000Z');
  const blockedReport = await exec2.processTick({
    useStoredRules: true,
    execute: true,
    nowMs: nextDayClock,
  });
  assert.equal(blockedReport.killSwitchActive, true);
  assert.equal(blockedReport.executedRuns.length, 0);
});
