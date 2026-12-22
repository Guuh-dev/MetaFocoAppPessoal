/**
 * META 3.0 (P2 + P3) — Durable Proactive Automation Executor
 *
 * Upgrades `computeDueAutomations` into a real, Postgres-backed execution engine with:
 * - Persistent rules (`automation_rules`)
 * - Distributed leases (`automation_leases`) with local fallback
 * - Idempotent execution history (`automation_runs`) + retries with exponential backoff
 * - Persistent global Kill Switch (`automation_control`) enforced strictly on the backend
 * - Idempotent in-app notifications (`automation_notifications`)
 */

import crypto from 'node:crypto';
import type {
  PersistedAutomationNotification,
  V3PostgresRepository,
} from '../persistence/v3Schema';
import {
  type AutomationRule,
  type AutomationRunRecord,
  type DueAutomationCandidate,
  computeDueAutomations,
} from './scheduler';

export interface AutomationExecutionOutput {
  summary: string;
  deliveredChannel?: 'in_app' | 'push' | 'telegram' | 'none';
  details?: Record<string, unknown>;
}

export interface DurableAutomationRun extends AutomationRunRecord {
  ruleName: string;
  kind: AutomationRule['kind'];
  attempts: number;
  maxAttempts: number;
  durationMs: number;
  nextRetryAtIso?: string;
  output?: AutomationExecutionOutput;
}

export type AutomationNotification = PersistedAutomationNotification;

export type AutomationRuleHandler = (
  candidate: DueAutomationCandidate,
  context: { nowIso: string; attempt: number },
) => Promise<AutomationExecutionOutput> | AutomationExecutionOutput;

export interface AutomationRunPersistenceAdapter {
  loadRuns(): Promise<DurableAutomationRun[]>;
  saveRun(run: DurableAutomationRun): Promise<void>;
  loadRules?(): Promise<AutomationRule[]>;
  saveRule?(rule: AutomationRule): Promise<void>;
  deleteRule?(ruleId: string): Promise<boolean>;
  acquireLease?(idempotencyKey: string, ownerId: string, ttlMs: number, nowMs: number): Promise<boolean>;
  releaseLease?(idempotencyKey: string, ownerId: string): Promise<void>;
  loadKillSwitch?(): Promise<KillSwitchState>;
  saveKillSwitch?(state: KillSwitchState): Promise<void>;
  loadNotifications?(limit?: number): Promise<AutomationNotification[]>;
  saveNotification?(notification: AutomationNotification): Promise<boolean>;
  ackNotification?(id: string, readAtIso: string): Promise<boolean>;
}

export function createPostgresAutomationPersistenceAdapter(
  repo: Pick<
    V3PostgresRepository,
    | 'listAutomationRuns'
    | 'saveDurableAutomationRun'
    | 'listAutomationRules'
    | 'upsertAutomationRule'
    | 'deleteAutomationRule'
    | 'acquireAutomationLease'
    | 'releaseAutomationLease'
    | 'loadKillSwitch'
    | 'saveKillSwitch'
    | 'listAutomationNotifications'
    | 'saveAutomationNotification'
    | 'ackAutomationNotification'
  >,
): AutomationRunPersistenceAdapter {
  return {
    loadRuns: () => repo.listAutomationRuns(250),
    saveRun: (run) => repo.saveDurableAutomationRun(run),
    loadRules: () => repo.listAutomationRules(),
    saveRule: (rule) => repo.upsertAutomationRule(rule),
    deleteRule: (ruleId) => repo.deleteAutomationRule(ruleId),
    acquireLease: (key, ownerId, ttlMs, nowMs) =>
      repo.acquireAutomationLease(key, ownerId, ttlMs, nowMs),
    releaseLease: (key, ownerId) => repo.releaseAutomationLease(key, ownerId),
    loadKillSwitch: () => repo.loadKillSwitch(),
    saveKillSwitch: (state) => repo.saveKillSwitch(state),
    loadNotifications: (limit) => repo.listAutomationNotifications(limit),
    saveNotification: (notification) => repo.saveAutomationNotification(notification),
    ackNotification: (id, readAtIso) => repo.ackAutomationNotification(id, readAtIso),
  };
}

export interface DurableExecutorOptions {
  nowFn?: () => number;
  ownerId?: string;
  leaseTtlMs?: number;
  maxAttempts?: number;
  baseBackoffMs?: number;
  taskTimeoutMs?: number;
  maxRunsPerTick?: number;
  maxRetainedRuns?: number;
  persistence?: AutomationRunPersistenceAdapter;
  handlers?: Partial<Record<AutomationRule['kind'], AutomationRuleHandler>>;
}

export interface KillSwitchState {
  active: boolean;
  reason?: string;
  updatedAtIso?: string;
}

export interface AutomationTickExecutionReport {
  evaluatedAt: string;
  killSwitchActive: boolean;
  killSwitchReason?: string;
  dueCount: number;
  skippedCount: number;
  candidates: DueAutomationCandidate[];
  executedRuns: DurableAutomationRun[];
}

function defaultNotificationTitle(kind: AutomationRule['kind'], ruleName: string): string {
  switch (kind) {
    case 'morning_briefing':
      return `Briefing Matinal · ${ruleName}`;
    case 'evening_briefing':
      return `Revisão Noturna · ${ruleName}`;
    case 'weekly_review':
      return `Revisão Semanal · ${ruleName}`;
    case 'monthly_close':
      return `Fechamento Mensal · ${ruleName}`;
    case 'deadline_alert':
      return `Alerta de Prazos · ${ruleName}`;
    default:
      return ruleName || 'Rotina Proativa Orion';
  }
}

function defaultHandlerForKind(candidate: DueAutomationCandidate): AutomationExecutionOutput {
  const label = candidate.rule.name || candidate.rule.kind;
  switch (candidate.rule.kind) {
    case 'morning_briefing':
      return {
        summary: `Briefing matinal preparado para ${candidate.localDateKey} (${label}).`,
        deliveredChannel: 'in_app',
        details: { slotKey: candidate.slotKey, kind: candidate.rule.kind },
      };
    case 'evening_briefing':
      return {
        summary: `Revisão noturna preparada para ${candidate.localDateKey} (${label}).`,
        deliveredChannel: 'in_app',
        details: { slotKey: candidate.slotKey, kind: candidate.rule.kind },
      };
    case 'weekly_review':
      return {
        summary: `Revisão semanal agendada e consolidada (${label}).`,
        deliveredChannel: 'in_app',
        details: { localDateKey: candidate.localDateKey },
      };
    case 'monthly_close':
      return {
        summary: `Fechamento mensal registrado para ${candidate.localDateKey} (${label}).`,
        deliveredChannel: 'in_app',
        details: { localDateKey: candidate.localDateKey },
      };
    case 'deadline_alert':
      return {
        summary: `Verificação de prazos e conflitos concluída (${label}).`,
        deliveredChannel: 'in_app',
        details: { localDateKey: candidate.localDateKey },
      };
    default:
      return {
        summary: `Rotina proativa executada: ${label}.`,
        deliveredChannel: 'in_app',
        details: { localDateKey: candidate.localDateKey, slotKey: candidate.slotKey },
      };
  }
}

async function runWithTimeout<T>(fn: () => Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      fn(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Automation timed out after ${timeoutMs}ms.`));
        }, timeoutMs);
        if (typeof timer.unref === 'function') {
          timer.unref();
        }
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export class DurableAutomationExecutor {
  private readonly nowFn: () => number;
  private readonly ownerId: string;
  private readonly leaseTtlMs: number;
  private readonly maxAttempts: number;
  private readonly baseBackoffMs: number;
  private readonly taskTimeoutMs: number;
  private readonly maxRunsPerTick: number;
  private readonly maxRetainedRuns: number;
  private persistence?: AutomationRunPersistenceAdapter;
  private readonly handlers: Partial<Record<AutomationRule['kind'], AutomationRuleHandler>>;

  private readonly leases = new Map<string, number>();
  private readonly rules = new Map<string, AutomationRule>();
  private readonly runs = new Map<string, DurableAutomationRun>();
  private readonly notifications = new Map<string, AutomationNotification>();
  private killSwitch: KillSwitchState = { active: false };
  private hydrated = false;

  constructor(options: DurableExecutorOptions = {}) {
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.ownerId = options.ownerId?.trim() || `meta_exec_${crypto.randomUUID().slice(0, 12)}`;
    this.leaseTtlMs = Math.max(1_000, options.leaseTtlMs ?? 60_000);
    this.maxAttempts = Math.max(1, options.maxAttempts ?? 3);
    this.baseBackoffMs = Math.max(500, options.baseBackoffMs ?? 15_000);
    this.taskTimeoutMs = Math.max(500, options.taskTimeoutMs ?? 15_000);
    this.maxRunsPerTick = Math.max(1, options.maxRunsPerTick ?? 10);
    this.maxRetainedRuns = Math.max(20, options.maxRetainedRuns ?? 250);
    this.persistence = options.persistence;
    this.handlers = options.handlers ?? {};
  }

  public attachPersistence(adapter: AutomationRunPersistenceAdapter): void {
    this.persistence = adapter;
    this.hydrated = false;
  }

  public isPersistent(): boolean {
    return Boolean(this.persistence);
  }

  public async hydrate(): Promise<void> {
    if (this.hydrated || !this.persistence) {
      this.hydrated = true;
      return;
    }

    const [storedRuns, storedRules, storedKillSwitch, storedNotifications] = await Promise.all([
      this.persistence.loadRuns(),
      this.persistence.loadRules ? this.persistence.loadRules() : Promise.resolve([]),
      this.persistence.loadKillSwitch ? this.persistence.loadKillSwitch() : Promise.resolve(null),
      this.persistence.loadNotifications ? this.persistence.loadNotifications(50) : Promise.resolve([]),
    ]);

    for (const run of storedRuns) {
      this.runs.set(run.idempotencyKey, structuredClone(run));
    }
    for (const rule of storedRules) {
      this.rules.set(rule.id, structuredClone(rule));
    }
    if (storedKillSwitch) {
      this.killSwitch = structuredClone(storedKillSwitch);
    }
    for (const notif of storedNotifications) {
      this.notifications.set(notif.id, structuredClone(notif));
    }

    this.hydrated = true;
  }

  public getKillSwitchState(): KillSwitchState {
    return { ...this.killSwitch };
  }

  public setKillSwitch(active: boolean, reason?: string): KillSwitchState {
    this.killSwitch = {
      active,
      ...(reason?.trim() ? { reason: reason.trim().slice(0, 200) } : {}),
      updatedAtIso: new Date(this.nowFn()).toISOString(),
    };
    if (this.persistence?.saveKillSwitch) {
      void this.persistence.saveKillSwitch(this.getKillSwitchState()).catch(() => {});
    }
    return this.getKillSwitchState();
  }

  public async setKillSwitchDurable(active: boolean, reason?: string): Promise<KillSwitchState> {
    await this.hydrate();
    this.killSwitch = {
      active,
      ...(reason?.trim() ? { reason: reason.trim().slice(0, 200) } : {}),
      updatedAtIso: new Date(this.nowFn()).toISOString(),
    };
    if (this.persistence?.saveKillSwitch) {
      await this.persistence.saveKillSwitch(this.getKillSwitchState());
    }
    return this.getKillSwitchState();
  }

  public async listRules(): Promise<AutomationRule[]> {
    await this.hydrate();
    return Array.from(this.rules.values()).map((r) => structuredClone(r));
  }

  public async upsertRule(rule: AutomationRule): Promise<AutomationRule> {
    await this.hydrate();
    const cloned = structuredClone(rule);
    if (this.persistence?.saveRule) {
      await this.persistence.saveRule(cloned);
    }
    this.rules.set(cloned.id, cloned);
    return structuredClone(cloned);
  }

  public async deleteRule(ruleId: string): Promise<boolean> {
    await this.hydrate();
    let deleted = this.rules.delete(ruleId);
    if (this.persistence?.deleteRule) {
      const remoteDeleted = await this.persistence.deleteRule(ruleId);
      deleted = deleted || remoteDeleted;
    }
    return deleted;
  }

  public listRuns(limit = 50): DurableAutomationRun[] {
    const safeLimit = Math.max(1, Math.min(this.maxRetainedRuns, Math.round(limit)));
    return Array.from(this.runs.values())
      .sort((a, b) => b.executedAtIso.localeCompare(a.executedAtIso))
      .slice(0, safeLimit)
      .map((item) => structuredClone(item));
  }

  public async listRunsDurable(limit = 50): Promise<DurableAutomationRun[]> {
    await this.hydrate();
    return this.listRuns(limit);
  }

  public async listNotifications(limit = 30): Promise<AutomationNotification[]> {
    await this.hydrate();
    const safeLimit = Math.max(1, Math.min(100, Math.round(limit)));
    return Array.from(this.notifications.values())
      .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso))
      .slice(0, safeLimit)
      .map((item) => structuredClone(item));
  }

  public async ackNotification(id: string): Promise<boolean> {
    await this.hydrate();
    const readAtIso = new Date(this.nowFn()).toISOString();
    const existing = this.notifications.get(id);
    if (existing) {
      existing.readAtIso = readAtIso;
    }
    if (this.persistence?.ackNotification) {
      const updated = await this.persistence.ackNotification(id, readAtIso);
      return updated || Boolean(existing);
    }
    return Boolean(existing);
  }

  private pruneExpiredLeases(nowMs: number): void {
    for (const [key, expiresAt] of this.leases.entries()) {
      if (expiresAt <= nowMs) {
        this.leases.delete(key);
      }
    }
  }

  private async tryAcquireLease(idempotencyKey: string, nowMs: number): Promise<boolean> {
    this.pruneExpiredLeases(nowMs);
    const activeUntil = this.leases.get(idempotencyKey);
    if (activeUntil && activeUntil > nowMs) {
      return false;
    }
    if (this.persistence?.acquireLease) {
      const granted = await this.persistence.acquireLease(
        idempotencyKey,
        this.ownerId,
        this.leaseTtlMs,
        nowMs,
      );
      if (!granted) {
        return false;
      }
    }
    this.leases.set(idempotencyKey, nowMs + this.leaseTtlMs);
    return true;
  }

  private async releaseLease(idempotencyKey: string): Promise<void> {
    this.leases.delete(idempotencyKey);
    if (this.persistence?.releaseLease) {
      try {
        await this.persistence.releaseLease(idempotencyKey, this.ownerId);
      } catch {
        // Lease TTL guarantees automatic recovery if release fails
      }
    }
  }

  private async persistRun(run: DurableAutomationRun): Promise<void> {
    this.runs.set(run.idempotencyKey, structuredClone(run));
    if (this.runs.size > this.maxRetainedRuns) {
      const oldestKeys = Array.from(this.runs.values())
        .sort((a, b) => a.executedAtIso.localeCompare(b.executedAtIso))
        .slice(0, this.runs.size - this.maxRetainedRuns)
        .map((r) => r.idempotencyKey);
      for (const key of oldestKeys) {
        this.runs.delete(key);
      }
    }
    if (this.persistence) {
      await this.persistence.saveRun(structuredClone(run));
    }
  }

  private async emitNotificationIfApplicable(
    candidate: DueAutomationCandidate,
    output: AutomationExecutionOutput,
    nowIso: string,
  ): Promise<void> {
    const channel = output.deliveredChannel ?? 'in_app';
    if (channel === 'none') return;

    const alreadyExists = Array.from(this.notifications.values()).some(
      (n) => n.idempotencyKey === candidate.idempotencyKey,
    );
    if (alreadyExists) return;

    const notif: AutomationNotification = {
      id: `notif_${crypto.randomUUID().slice(0, 12)}`,
      ruleId: candidate.rule.id,
      idempotencyKey: candidate.idempotencyKey,
      kind: candidate.rule.kind,
      title: defaultNotificationTitle(candidate.rule.kind, candidate.rule.name),
      body: output.summary,
      channel,
      createdAtIso: nowIso,
    };

    if (this.persistence?.saveNotification) {
      const inserted = await this.persistence.saveNotification(notif);
      if (!inserted) return;
    }

    this.notifications.set(notif.id, notif);
    if (this.notifications.size > 100) {
      const oldest = Array.from(this.notifications.values())
        .sort((a, b) => a.createdAtIso.localeCompare(b.createdAtIso))
        .slice(0, this.notifications.size - 100);
      for (const item of oldest) {
        this.notifications.delete(item.id);
      }
    }
  }

  private readonly recentLogicalTriggerIds = new Set<string>();

  private async isKillSwitchActiveFresh(): Promise<boolean> {
    if (this.persistence?.loadKillSwitch) {
      this.killSwitch = await this.persistence.loadKillSwitch();
    }
    return this.killSwitch.active;
  }

  /**
   * Recovers executions left in `running` state after a sudden process crash
   * once their lease has expired (or is no longer held locally/remotely).
   */
  public async recoverInterruptedRuns(nowMs = this.nowFn()): Promise<DurableAutomationRun[]> {
    await this.hydrate();
    this.pruneExpiredLeases(nowMs);
    const recovered: DurableAutomationRun[] = [];
    for (const run of this.runs.values()) {
      if (run.status !== 'running') continue;
      const localLeaseUntil = this.leases.get(run.idempotencyKey);
      if (localLeaseUntil && localLeaseUntil > nowMs) continue;
      const hasRetriesLeft = run.attempts < run.maxAttempts;
      const updated: DurableAutomationRun = {
        ...run,
        status: 'interrupted',
        error: 'Execução interrompida detectada; recuperada após expiração do lease.',
        ...(hasRetriesLeft ? { nextRetryAtIso: new Date(nowMs).toISOString() } : {}),
      };
      await this.persistRun(updated);
      recovered.push(updated);
    }
    return recovered;
  }

  public async processTick(params: {
    rules?: AutomationRule[];
    useStoredRules?: boolean;
    existingRuns?: AutomationRunRecord[];
    nowMs?: number;
    execute?: boolean;
    logicalTriggerId?: string;
  }): Promise<AutomationTickExecutionReport> {
    await this.hydrate();
    const nowMs = params.nowMs ?? this.nowFn();
    const nowIso = new Date(nowMs).toISOString();

    // Recover any interrupted `running` executions whose lease expired before computing candidates
    await this.recoverInterruptedRuns(nowMs);

    // Refresh kill switch from Postgres before evaluating/executing
    await this.isKillSwitchActiveFresh();

    const triggerId = params.logicalTriggerId?.trim();
    if (triggerId && params.execute && this.recentLogicalTriggerIds.has(triggerId)) {
      return {
        evaluatedAt: nowIso,
        killSwitchActive: this.killSwitch.active,
        ...(this.killSwitch.reason ? { killSwitchReason: this.killSwitch.reason } : {}),
        dueCount: 0,
        skippedCount: 0,
        candidates: [],
        executedRuns: [],
      };
    }

    const effectiveRules: AutomationRule[] =
      params.useStoredRules || !params.rules || params.rules.length === 0
        ? params.rules && params.rules.length > 0
          ? params.rules
          : Array.from(this.rules.values())
        : params.rules;

    const mergedExisting: AutomationRunRecord[] = [
      ...(params.existingRuns ?? []),
      ...Array.from(this.runs.values()),
    ];

    const candidates = computeDueAutomations(effectiveRules, mergedExisting, new Date(nowMs));
    const report: AutomationTickExecutionReport = {
      evaluatedAt: nowIso,
      killSwitchActive: this.killSwitch.active,
      ...(this.killSwitch.reason ? { killSwitchReason: this.killSwitch.reason } : {}),
      dueCount: candidates.filter((c) => !c.skippedReason).length,
      skippedCount: candidates.filter((c) => Boolean(c.skippedReason)).length,
      candidates,
      executedRuns: [],
    };

    if (!params.execute) {
      return report;
    }

    if (this.killSwitch.active) {
      return report;
    }

    if (triggerId) {
      this.recentLogicalTriggerIds.add(triggerId);
      if (this.recentLogicalTriggerIds.size > 500) {
        const first = this.recentLogicalTriggerIds.values().next().value;
        if (first) this.recentLogicalTriggerIds.delete(first);
      }
    }

    let executedThisTick = 0;

    for (const candidate of candidates) {
      if (executedThisTick >= this.maxRunsPerTick) break;

      // Re-check Kill Switch immediately before each rule starts
      if (await this.isKillSwitchActiveFresh()) {
        report.killSwitchActive = true;
        if (this.killSwitch.reason) report.killSwitchReason = this.killSwitch.reason;
        break;
      }

      if (candidate.skippedReason) {
        const skippedRun: DurableAutomationRun = {
          idempotencyKey: candidate.idempotencyKey,
          ruleId: candidate.rule.id,
          ruleName: candidate.rule.name,
          kind: candidate.rule.kind,
          status: candidate.skippedReason === 'quiet_hours' ? 'skipped_quiet_hours' : 'skipped_paused',
          executedAtIso: nowIso,
          attempts: 0,
          maxAttempts: this.maxAttempts,
          durationMs: 0,
        };
        report.executedRuns.push(skippedRun);
        continue;
      }

      const prevRun = this.runs.get(candidate.idempotencyKey);
      if (prevRun) {
        if (prevRun.status === 'succeeded' || prevRun.status === 'duplicate') {
          continue;
        }
        if (prevRun.attempts >= prevRun.maxAttempts) {
          continue;
        }
        if (prevRun.nextRetryAtIso && Date.parse(prevRun.nextRetryAtIso) > nowMs) {
          continue;
        }
      }

      if (!(await this.tryAcquireLease(candidate.idempotencyKey, nowMs))) {
        continue;
      }

      executedThisTick += 1;
      const attemptNumber = (prevRun?.attempts ?? 0) + 1;
      const startedAt = this.nowFn();

      try {
        // Persist durable `running` checkpoint before running external/side-effect logic
        await this.persistRun({
          idempotencyKey: candidate.idempotencyKey,
          ruleId: candidate.rule.id,
          ruleName: candidate.rule.name,
          kind: candidate.rule.kind,
          status: 'running',
          executedAtIso: nowIso,
          attempts: attemptNumber,
          maxAttempts: this.maxAttempts,
          durationMs: 0,
        });

        // Final Kill Switch gate immediately before invoking rule handler
        if (await this.isKillSwitchActiveFresh()) {
          report.killSwitchActive = true;
          if (this.killSwitch.reason) report.killSwitchReason = this.killSwitch.reason;
          const haltedRun: DurableAutomationRun = {
            idempotencyKey: candidate.idempotencyKey,
            ruleId: candidate.rule.id,
            ruleName: candidate.rule.name,
            kind: candidate.rule.kind,
            status: 'halted_kill_switch',
            executedAtIso: nowIso,
            attempts: attemptNumber,
            maxAttempts: this.maxAttempts,
            durationMs: Math.max(0, this.nowFn() - startedAt),
            error: this.killSwitch.reason || 'Kill Switch ativado antes da ação.',
          };
          await this.persistRun(haltedRun);
          report.executedRuns.push(haltedRun);
          break;
        }

        const handler = this.handlers[candidate.rule.kind] ?? defaultHandlerForKind;
        const output = await runWithTimeout(
          async () => handler(candidate, { nowIso, attempt: attemptNumber }),
          this.taskTimeoutMs,
        );
        const durationMs = Math.max(0, this.nowFn() - startedAt);

        // Re-check Kill Switch immediately before dispatching notification/external delivery
        if (await this.isKillSwitchActiveFresh()) {
          report.killSwitchActive = true;
          if (this.killSwitch.reason) report.killSwitchReason = this.killSwitch.reason;
          const haltedRun: DurableAutomationRun = {
            idempotencyKey: candidate.idempotencyKey,
            ruleId: candidate.rule.id,
            ruleName: candidate.rule.name,
            kind: candidate.rule.kind,
            status: 'halted_kill_switch',
            executedAtIso: nowIso,
            attempts: attemptNumber,
            maxAttempts: this.maxAttempts,
            durationMs,
            error: this.killSwitch.reason || 'Kill Switch ativado antes do envio da notificação.',
          };
          await this.persistRun(haltedRun);
          report.executedRuns.push(haltedRun);
          break;
        }

        const succeededRun: DurableAutomationRun = {
          idempotencyKey: candidate.idempotencyKey,
          ruleId: candidate.rule.id,
          ruleName: candidate.rule.name,
          kind: candidate.rule.kind,
          status: 'succeeded',
          executedAtIso: nowIso,
          attempts: attemptNumber,
          maxAttempts: this.maxAttempts,
          durationMs,
          output,
        };
        await this.persistRun(succeededRun);
        await this.emitNotificationIfApplicable(candidate, output, nowIso);
        report.executedRuns.push(succeededRun);
      } catch (err) {
        const durationMs = Math.max(0, this.nowFn() - startedAt);
        const backoffMs = this.baseBackoffMs * 2 ** Math.max(0, attemptNumber - 1);
        const hasRetriesLeft = attemptNumber < this.maxAttempts;
        const failedRun: DurableAutomationRun = {
          idempotencyKey: candidate.idempotencyKey,
          ruleId: candidate.rule.id,
          ruleName: candidate.rule.name,
          kind: candidate.rule.kind,
          status: 'failed',
          executedAtIso: nowIso,
          attempts: attemptNumber,
          maxAttempts: this.maxAttempts,
          durationMs,
          error: err instanceof Error ? err.message.slice(0, 240) : 'automation_execution_error',
          ...(hasRetriesLeft
            ? { nextRetryAtIso: new Date(this.nowFn() + backoffMs).toISOString() }
            : {}),
        };
        await this.persistRun(failedRun);
        report.executedRuns.push(failedRun);
      } finally {
        await this.releaseLease(candidate.idempotencyKey);
      }
    }

    return report;
  }
}
