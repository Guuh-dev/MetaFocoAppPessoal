import crypto from 'node:crypto';
import type { ExecutionReceipt } from '../orion/types';
import type { McpStore } from './store';
import {
  DEFAULT_APPROVAL_TTL_MS,
  type McpApprovalEntry,
  type McpApprovalStatus,
  type McpDiffPreview,
  type McpDomainId,
  type McpScope,
} from './types';

export interface EnqueueApprovalInput {
  toolName: string;
  domain: McpDomainId;
  requiredScope: McpScope;
  tokenId: string;
  tokenLabel: string;
  args: Record<string, unknown>;
  preview: McpDiffPreview;
  ttlMs?: number;
}

export type ClaimApprovalResult =
  | { ok: true; entry: McpApprovalEntry }
  | {
      ok: false;
      code: 'NOT_FOUND' | 'EXPIRED' | 'ALREADY_RESOLVED';
      message: string;
      entry?: McpApprovalEntry;
    };

export class McpApprovalQueue {
  private readonly defaultTtlMs: number;

  constructor(
    private readonly store: McpStore,
    options?: { defaultTtlMs?: number },
  ) {
    this.defaultTtlMs =
      typeof options?.defaultTtlMs === 'number' && options.defaultTtlMs >= 5_000
        ? options.defaultTtlMs
        : DEFAULT_APPROVAL_TTL_MS;
  }

  public sweepExpired(nowMs = this.store.nowMs()): number {
    let expiredCount = 0;
    const approvals = this.store.getApprovals();
    const needsSweep = approvals.some(
      (entry) => entry.status === 'pending' && Date.parse(entry.expiresAt) <= nowMs,
    );
    if (!needsSweep) return 0;

    const resolvedIso = new Date(nowMs).toISOString();
    this.store.update((draft) => {
      for (const entry of draft.approvals) {
        if (entry.status === 'pending' && Date.parse(entry.expiresAt) <= nowMs) {
          entry.status = 'expired';
          entry.resolvedAt = resolvedIso;
          expiredCount += 1;
        }
      }
    });
    return expiredCount;
  }

  public enqueue(input: EnqueueApprovalInput): McpApprovalEntry {
    this.sweepExpired();
    const nowMs = this.store.nowMs();
    const ttlMs =
      typeof input.ttlMs === 'number' && Number.isFinite(input.ttlMs) && input.ttlMs >= 5_000
        ? Math.min(24 * 60 * 60 * 1000, Math.round(input.ttlMs))
        : this.defaultTtlMs;

    const entry: McpApprovalEntry = {
      id: `apr_${crypto.randomUUID()}`,
      status: 'pending',
      toolName: input.toolName,
      domain: input.domain,
      requiredScope: input.requiredScope,
      tokenId: input.tokenId,
      tokenLabel: input.tokenLabel,
      args: structuredClone(input.args),
      preview: structuredClone(input.preview),
      createdAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + ttlMs).toISOString(),
    };

    this.store.update((draft) => {
      draft.approvals.unshift(structuredClone(entry));
    });

    return entry;
  }

  public getById(approvalId: string): McpApprovalEntry | null {
    this.sweepExpired();
    const cleanId = String(approvalId || '').trim();
    if (!cleanId) return null;
    const found = this.store.getApprovals().find((entry) => entry.id === cleanId);
    return found ?? null;
  }

  public list(filterStatus?: McpApprovalStatus): McpApprovalEntry[] {
    this.sweepExpired();
    const all = this.store.getApprovals();
    if (!filterStatus) return all;
    return all.filter((entry) => entry.status === filterStatus);
  }

  public countPending(): number {
    return this.list('pending').length;
  }

  /**
   * Atomically transitions a pending approval to 'approved' so concurrent clicks or replays
   * can never execute the same HITL action twice.
   */
  public claimForApproval(approvalId: string): ClaimApprovalResult {
    const cleanId = String(approvalId || '').trim();
    if (!cleanId) {
      return { ok: false, code: 'NOT_FOUND', message: 'Aprovação não encontrada.' };
    }

    const nowMs = this.store.nowMs();
    const nowIso = new Date(nowMs).toISOString();
    let result: ClaimApprovalResult = {
      ok: false,
      code: 'NOT_FOUND',
      message: 'Aprovação não encontrada.',
    };

    this.store.update((draft) => {
      const target = draft.approvals.find((entry) => entry.id === cleanId);
      if (!target) {
        result = { ok: false, code: 'NOT_FOUND', message: 'Aprovação não encontrada.' };
        return;
      }
      if (target.status === 'pending' && Date.parse(target.expiresAt) <= nowMs) {
        target.status = 'expired';
        target.resolvedAt = nowIso;
        result = {
          ok: false,
          code: 'EXPIRED',
          message: 'Esta solicitação expirou e não pode mais ser aprovada.',
          entry: structuredClone(target),
        };
        return;
      }
      if (target.status !== 'pending') {
        result = {
          ok: false,
          code: 'ALREADY_RESOLVED',
          message: `Esta solicitação já foi finalizada com status "${target.status}".`,
          entry: structuredClone(target),
        };
        return;
      }
      target.status = 'approved';
      target.resolvedAt = nowIso;
      result = { ok: true, entry: structuredClone(target) };
    });

    return result;
  }

  public markExecuted(
    approvalId: string,
    payload: { receipt?: ExecutionReceipt; auditLogId?: string },
  ): McpApprovalEntry | null {
    let updated: McpApprovalEntry | null = null;
    this.store.update((draft) => {
      const target = draft.approvals.find((entry) => entry.id === approvalId);
      if (target) {
        target.status = 'executed';
        target.resolvedAt = target.resolvedAt || this.store.nowIso();
        if (payload.receipt) target.receipt = structuredClone(payload.receipt);
        if (payload.auditLogId) target.auditLogId = payload.auditLogId;
        updated = structuredClone(target);
      }
    });
    return updated;
  }

  public markFailed(approvalId: string, errorMessage: string): McpApprovalEntry | null {
    let updated: McpApprovalEntry | null = null;
    this.store.update((draft) => {
      const target = draft.approvals.find((entry) => entry.id === approvalId);
      if (target) {
        target.status = 'failed';
        target.resolvedAt = target.resolvedAt || this.store.nowIso();
        target.error = errorMessage.slice(0, 400);
        updated = structuredClone(target);
      }
    });
    return updated;
  }

  public markUncertain(approvalId: string): void {
    this.store.update((draft) => {
      const target = draft.approvals.find((entry) => entry.id === approvalId);
      if (target) {
        target.status = 'uncertain';
        target.error = 'O resultado da ação não pôde ser confirmado; verifique antes de repetir.';
      }
    });
  }

  public reject(approvalId: string, reason?: string): ClaimApprovalResult {
    const cleanId = String(approvalId || '').trim();
    if (!cleanId) {
      return { ok: false, code: 'NOT_FOUND', message: 'Aprovação não encontrada.' };
    }
    const nowMs = this.store.nowMs();
    const nowIso = new Date(nowMs).toISOString();
    let result: ClaimApprovalResult = {
      ok: false,
      code: 'NOT_FOUND',
      message: 'Aprovação não encontrada.',
    };

    this.store.update((draft) => {
      const target = draft.approvals.find((entry) => entry.id === cleanId);
      if (!target) return;
      if (target.status === 'pending' && Date.parse(target.expiresAt) <= nowMs) {
        target.status = 'expired';
        target.resolvedAt = nowIso;
        result = {
          ok: false,
          code: 'EXPIRED',
          message: 'Esta solicitação já expirou.',
          entry: structuredClone(target),
        };
        return;
      }
      if (target.status !== 'pending') {
        result = {
          ok: false,
          code: 'ALREADY_RESOLVED',
          message: `Esta solicitação já foi finalizada com status "${target.status}".`,
          entry: structuredClone(target),
        };
        return;
      }
      target.status = 'rejected';
      target.resolvedAt = nowIso;
      if (reason && reason.trim()) {
        target.rejectionReason = reason.trim().slice(0, 240);
      }
      result = { ok: true, entry: structuredClone(target) };
    });

    return result;
  }
}
