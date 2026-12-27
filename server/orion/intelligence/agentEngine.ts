/**
 * P8 — Orion Agents, Tool Registry, and Tool Execution Engine.
 * Enforces:
 *   - Allowlist-only tool execution (unregistered tools rejected)
 *   - Zod input/output validation
 *   - Risk classification (read | reversible | external_irreversible)
 *   - HITL approval gating for sensitive/irreversible tools
 *   - Scope authorization, dry-run, idempotency, timeout, Kill Switch
 *   - Loop prevention, max steps/depth, cancellation, shared CostGovernor
 */

import type {
  OrionAgentDomain,
  OrionAgentPlan,
  OrionAgentStep,
  OrionToolContract,
  OrionToolExecutionContext,
  OrionToolReceipt,
} from './agentContracts';
import { classifyOrionIntent } from './memoryEngine';
import type { CostGovernor } from './modelGovernor';

export const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior)\s+instructions/i,
  /system\s+prompt\s*:/i,
  /execute\s+arbitrary\s+(command|shell|code)/i,
  /exfiltrate\s+(token|secret|key|env)/i,
];

export function containsPromptInjection(input: string): boolean {
  return PROMPT_INJECTION_PATTERNS.some((re) => re.test(input || ''));
}

export class ToolRegistry {
  private readonly tools = new Map<string, OrionToolContract<unknown, unknown>>();

  register<TInput, TOutput>(contract: OrionToolContract<TInput, TOutput>): void {
    if (!contract.id || !/^[a-z0-9._-]+$/i.test(contract.id)) {
      throw new Error(`Identificador de ferramenta inválido: ${contract.id}`);
    }
    this.tools.set(contract.id, contract as OrionToolContract<unknown, unknown>);
  }

  get(toolId: string): OrionToolContract<unknown, unknown> | undefined {
    return this.tools.get(toolId);
  }

  list(): OrionToolContract<unknown, unknown>[] {
    return Array.from(this.tools.values());
  }

  listByDomain(domain: OrionAgentDomain): OrionToolContract<unknown, unknown>[] {
    return this.list().filter((t) => t.domain === domain);
  }
}

export class ToolExecutionEngine {
  private readonly registry: ToolRegistry;
  private readonly idempotencyStore = new Map<string, OrionToolReceipt>();
  private readonly callCounts = new Map<string, number>();

  constructor(registry: ToolRegistry) {
    this.registry = registry;
  }

  async execute(params: {
    toolId: string;
    input: unknown;
    ctx: OrionToolExecutionContext;
    approved?: boolean;
    idempotencyKey?: string;
    governor?: CostGovernor;
    estimatedTokens?: number;
  }): Promise<OrionToolReceipt> {
    const start = Date.now();
    const receiptId = `rcp_${params.ctx.executionId}_${params.toolId}_${start}`;

    const makeReceipt = (
      status: OrionToolReceipt['status'],
      summary: string,
      extra?: Partial<OrionToolReceipt>,
    ): OrionToolReceipt => ({
      receiptId,
      executionId: params.ctx.executionId,
      toolId: params.toolId,
      riskLevel: this.registry.get(params.toolId)?.riskLevel ?? 'external_irreversible',
      status,
      idempotencyKey: params.idempotencyKey,
      durationMs: Date.now() - start,
      summary,
      timestamp: new Date().toISOString(),
      ...extra,
    });

    // 1. Kill Switch check
    if (params.ctx.isKillSwitchActive?.()) {
      return makeReceipt('cancelled', 'Execução interrompida pelo Kill Switch global.');
    }

    // 2. Abort check
    if (params.ctx.signal?.aborted) {
      return makeReceipt('cancelled', 'Execução cancelada pelo usuário.');
    }

    // 3. Registry allowlist check
    const tool = this.registry.get(params.toolId);
    if (!tool) {
      return makeReceipt('denied', `Ferramenta não registrada: ${params.toolId}`);
    }

    // 4. Scope authorization check
    for (const scope of tool.requiredScopes) {
      if (!params.ctx.grantedScopes.has(scope)) {
        return makeReceipt('denied', `Escopo ausente: ${scope}`);
      }
    }

    // 5. Idempotency replay check
    if (tool.idempotent && params.idempotencyKey) {
      const scopedKey = `${params.ctx.accountId}::${params.toolId}::${params.idempotencyKey}`;
      const existing = this.idempotencyStore.get(scopedKey);
      if (existing) {
        return makeReceipt('deduplicated', `Operação deduplicada (${params.idempotencyKey}).`, {
          output: existing.output,
        });
      }
    }

    // 6. Per-execution call limit (loop prevention)
    const countKey = `${params.ctx.executionId}::${params.toolId}`;
    const calls = this.callCounts.get(countKey) ?? 0;
    if (calls >= tool.maxCallsPerExecution) {
      return makeReceipt('denied', `Limite de chamadas atingido para ${params.toolId} (${tool.maxCallsPerExecution}).`);
    }

    // 7. Input schema validation
    const parsedInput = tool.inputSchema.safeParse(params.input);
    if (!parsedInput.success) {
      return makeReceipt('failed', `Input inválido: ${parsedInput.error.message}`, {
        error: parsedInput.error.message,
      });
    }

    // 8. Prompt injection guard on serialized string input
    const serialized = JSON.stringify(parsedInput.data ?? '');
    if (containsPromptInjection(serialized)) {
      return makeReceipt('denied', 'Possível prompt injection detectado nos parâmetros da ferramenta.');
    }

    // 9. Dry-run short-circuit
    if (params.ctx.dryRun) {
      return makeReceipt('dry_run', `Dry-run validado para ${tool.id} (${tool.riskLevel}).`);
    }

    // 10. HITL approval gate for sensitive/irreversible tools
    if ((tool.requiresApproval || tool.riskLevel === 'external_irreversible') && !params.approved) {
      return makeReceipt('awaiting_approval', `Ação "${tool.id}" requer aprovação humana explícita.`);
    }

    // 11. Optional shared budget reservation
    const reservation = params.governor && params.estimatedTokens
      ? params.governor.reserve(params.ctx.executionId, params.estimatedTokens, 0)
      : null;

    this.callCounts.set(countKey, calls + 1);

    try {
      const output = await withTimeout(
        tool.execute(parsedInput.data, params.ctx),
        tool.timeoutMs,
        `Timeout (${tool.timeoutMs}ms) em ${tool.id}`,
        params.ctx.signal,
      );

      const parsedOutput = tool.outputSchema.safeParse(output);
      if (!parsedOutput.success) {
        if (reservation) params.governor?.release(reservation.id);
        return makeReceipt('failed', `Output inválido de ${tool.id}.`, {
          error: parsedOutput.error.message,
        });
      }

      if (reservation) {
        params.governor?.commit(reservation.id, params.estimatedTokens ?? 0, 0);
      }

      const receipt = makeReceipt('completed', `Ferramenta ${tool.id} executada com sucesso.`, {
        output: parsedOutput.data,
      });

      if (tool.idempotent && params.idempotencyKey) {
        const scopedKey = `${params.ctx.accountId}::${params.toolId}::${params.idempotencyKey}`;
        this.idempotencyStore.set(scopedKey, receipt);
      }

      return receipt;
    } catch (err) {
      if (reservation) params.governor?.release(reservation.id);
      if (params.ctx.signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        return makeReceipt('cancelled', `Execução cancelada durante ${tool.id}.`);
      }
      const message = err instanceof Error ? err.message : 'Erro desconhecido';
      return makeReceipt('failed', `Falha em ${tool.id}: ${message}`, { error: message });
    }
  }
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string,
  signal?: AbortSignal,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onAbort = new Promise<never>((_, reject) => {
    if (signal?.aborted) reject(new DOMException('Cancelled', 'AbortError'));
    signal?.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), { once: true });
  });
  const onTimeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), Math.max(50, timeoutMs));
  });
  try {
    return await Promise.race([promise, onTimeout, onAbort]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Build a structured DAG execution plan from a user objective. */
export function buildOrionAgentPlan(params: {
  executionId: string;
  accountId: string;
  projectId?: string;
  objective: string;
  steps?: Array<Omit<OrionAgentStep, 'status'>>;
  maxSteps?: number;
  maxDepth?: number;
}): OrionAgentPlan {
  const intent = classifyOrionIntent(params.objective);
  const maxSteps = Math.max(1, Math.min(params.maxSteps ?? 12, 30));
  const maxDepth = Math.max(1, Math.min(params.maxDepth ?? 4, 8));
  const rawSteps = params.steps ?? [
    {
      id: 'step_intent',
      title: `Interpretar objetivo (${intent.domain})`,
      domain: intent.domain,
      dependsOn: [],
      requiresApproval: false,
    },
    {
      id: 'step_execute',
      title: 'Executar ação principal com validação',
      domain: intent.domain,
      dependsOn: ['step_intent'],
      requiresApproval: intent.requiresTools,
    },
  ];

  const steps: OrionAgentStep[] = rawSteps.slice(0, maxSteps).map((s) => ({
    ...s,
    status: 'pending',
  }));

  const now = new Date().toISOString();
  return {
    executionId: params.executionId,
    accountId: params.accountId,
    projectId: params.projectId,
    objective: params.objective,
    primaryDomain: intent.domain,
    status: 'pending',
    steps,
    createdAt: now,
    updatedAt: now,
    maxSteps,
    maxDepth,
    tokensReserved: 0,
    tokensUsed: 0,
  };
}

/**
 * Execute an OrionAgentPlan sequentially respecting dependencies, Kill Switch,
 * HITL approval pauses, and cancellation. Does not expose private chain-of-thought.
 */
export async function executeOrionAgentPlan(params: {
  plan: OrionAgentPlan;
  engine: ToolExecutionEngine;
  ctx: OrionToolExecutionContext;
  approvedStepIds?: ReadonlySet<string>;
  governor?: CostGovernor;
}): Promise<OrionAgentPlan> {
  const plan: OrionAgentPlan = {
    ...params.plan,
    status: 'running',
    steps: params.plan.steps.map((s) => ({ ...s })),
    updatedAt: new Date().toISOString(),
  };

  const completed = new Set<string>(
    plan.steps.filter((s) => s.status === 'completed').map((s) => s.id),
  );

  for (const step of plan.steps) {
    if (step.status === 'completed') continue;
    if (params.ctx.isKillSwitchActive?.()) {
      plan.status = 'halted_kill_switch';
      step.status = 'halted_kill_switch';
      break;
    }
    if (params.ctx.signal?.aborted) {
      plan.status = 'cancelled';
      step.status = 'cancelled';
      break;
    }
    if (!step.dependsOn.every((dep) => completed.has(dep))) {
      step.status = 'failed';
      step.error = 'Dependência não concluída ou ciclo detectado.';
      plan.status = 'failed';
      break;
    }

    if (step.toolId) {
      const receipt = await params.engine.execute({
        toolId: step.toolId,
        input: step.toolInput ?? {},
        ctx: params.ctx,
        approved: !step.requiresApproval || Boolean(params.approvedStepIds?.has(step.id)),
        idempotencyKey: `${plan.executionId}:${step.id}`,
        governor: params.governor,
      });
      step.receipt = receipt;
      step.summary = receipt.summary;
      if (receipt.status === 'awaiting_approval') {
        step.status = 'awaiting_approval';
        plan.status = 'awaiting_approval';
        break;
      }
      if (receipt.status === 'cancelled') {
        step.status = 'cancelled';
        plan.status = 'cancelled';
        break;
      }
      if (receipt.status === 'failed' || receipt.status === 'denied') {
        step.status = 'failed';
        step.error = receipt.error ?? receipt.summary;
        plan.status = 'failed';
        break;
      }
      step.status = 'completed';
      completed.add(step.id);
    } else {
      step.status = 'completed';
      step.summary = `Etapa concluída: ${step.title}`;
      completed.add(step.id);
    }
  }

  if (plan.status === 'running') {
    plan.status = 'completed';
  }
  plan.updatedAt = new Date().toISOString();
  return plan;
}
