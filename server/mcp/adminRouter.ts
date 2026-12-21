import crypto from 'node:crypto';
import express from 'express';
import { MCP_PROTOCOL_VERSION } from './httpHandler';
import type { McpApprovalQueue } from './approvalQueue';
import type { McpToolExecutor } from './executors';
import { MCP_DOMAIN_METADATA, type McpPolicyEngine } from './policyEngine';
import { McpPersistenceError, type McpStore } from './store';
import { MCP_TOOL_CATALOG } from './toolCatalog';
import type { McpTokenService } from './tokenService';
import type { McpWorkspaceSnapshot } from './types';

export interface McpAdminRouterDeps {
  store: McpStore;
  tokenService: McpTokenService;
  policyEngine: McpPolicyEngine;
  approvalQueue: McpApprovalQueue;
  executor: McpToolExecutor;
  env?: NodeJS.ProcessEnv;
}

function resolvePublicMcpUrl(req: express.Request, env: NodeJS.ProcessEnv): string {
  const configured = (env.APP_URL || '').trim().replace(/\/+$/, '');
  if (configured && /^https?:\/\//i.test(configured)) {
    return `${configured}/mcp`;
  }
  const host = String(req.headers.host || 'localhost:3000').trim();
  const proto =
    req.headers['x-forwarded-proto'] === 'https' || req.secure ? 'https' : 'http';
  return `${proto}://${host}/mcp`;
}

// Express 4 does not forward rejected promises from async route handlers.
function asyncAdminRoute(
  handler: (req: express.Request, res: express.Response) => Promise<void>,
  actionMayHaveRun = false,
): express.RequestHandler {
  return (req, res, next) => {
    void handler(req, res).catch((err: unknown) => {
      if (res.headersSent) return next(err);
      if (err instanceof McpPersistenceError || actionMayHaveRun) {
        res.status(503).json({
          ok: false,
          code: actionMayHaveRun ? 'MCP_ACTION_UNCERTAIN' : 'MCP_PERSISTENCE_UNCONFIRMED',
          error: actionMayHaveRun
            ? 'Não foi possível confirmar o resultado; verifique antes de repetir a ação.'
            : 'Não foi possível confirmar a persistência.',
        });
        return;
      }
      res.status(500).json({ ok: false, error: 'Erro interno ao processar operação MCP.' });
    });
  };
}

export function createMcpAdminRouter(deps: McpAdminRouterDeps): express.Router {
  const router = express.Router();
  const env = deps.env ?? process.env;

  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Do not start another mutation while an earlier write is unconfirmed.
  router.use((req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    void deps.store.flush().then(() => next()).catch(() => {
      res.status(503).json({ ok: false, code: 'MCP_PERSISTENCE_UNCONFIRMED' });
    });
  });

  router.get('/bootstrap', (req, res) => {
    const approvals = deps.approvalQueue.list();
    const pendingCount = approvals.filter((a) => a.status === 'pending').length;
    const { policies, toolOverrides } = deps.policyEngine.getPolicies();
    const ws = deps.store.getWorkspace();

    res.status(200).json({
      ok: true,
      endpointUrl: resolvePublicMcpUrl(req, env),
      protocolVersion: MCP_PROTOCOL_VERSION,
      storageMode: deps.store.getStorageMode(),
      staticTokenConfigured: Boolean((env.MCP_STATIC_TOKEN_HASH || '').trim()),
      tokens: deps.tokenService.listTokens(),
      policies,
      toolOverrides,
      domains: MCP_DOMAIN_METADATA,
      toolsCount: MCP_TOOL_CATALOG.length,
      approvals: approvals.slice(0, 40),
      pendingApprovalsCount: pendingCount,
      logs: deps.store.getAuditLogs(50).map((entry) => ({
        id: entry.id,
        requestId: entry.requestId,
        toolName: entry.toolName,
        domain: entry.domain,
        status: entry.status,
        tokenId: entry.tokenId,
        tokenLabel: entry.tokenLabel,
        summary: entry.summary,
        approvalId: entry.approvalId,
        reversible: Boolean(entry.undoPayload && !entry.undoneAt && entry.status !== 'undone'),
        undoDescription: entry.undoPayload?.description,
        undoneAt: entry.undoneAt,
        createdAt: entry.createdAt,
        receipt: entry.receipt,
      })),
      workspaceMeta: {
        revision: ws.revision,
        syncedAt: ws.syncedAt,
        missionsCount: ws.missions.length,
        habitsCount: ws.habits.length,
        memoriesCount: ws.orionMemories.length,
        calendarEventsCount: ws.calendarEvents.length,
        googleConnected: Boolean(ws.googleConnected),
      },
      pendingClientOps: deps.store.getPendingClientOps(),
    });
  });

  router.post('/tokens', asyncAdminRoute(async (req, res) => {
    try {
      const label = typeof req.body?.label === 'string' ? req.body.label : '';
      const scopes: unknown = req.body?.scopes;
      const expiresInDays =
        typeof req.body?.expiresInDays === 'number' ? req.body.expiresInDays : null;

      const created = deps.tokenService.createToken({ label, scopes, expiresInDays });
      await deps.store.flush();
      res.status(201).json({
        ok: true,
        token: created.token,
        record: created.record,
      });
    } catch (err) {
      if (err instanceof McpPersistenceError) {
        res.status(503).json({ ok: false, code: 'MCP_PERSISTENCE_UNCONFIRMED' });
        return;
      }
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao criar token MCP.',
      });
    }
  }));

  router.delete('/tokens/:id', asyncAdminRoute(async (req, res) => {
    const revoked = deps.tokenService.revokeToken(req.params.id);
    if (!revoked) {
      res.status(404).json({ ok: false, error: 'Token MCP não encontrado.' });
      return;
    }
    await deps.store.flush();
    res.status(200).json({ ok: true, record: revoked });
  }));

  router.put('/policies', asyncAdminRoute(async (req, res) => {
    const updated = deps.policyEngine.updatePolicies({
      policies: req.body?.policies,
      toolOverrides: req.body?.toolOverrides,
    });
    await deps.store.flush();
    res.status(200).json({
      ok: true,
      policies: updated.policies,
      toolOverrides: updated.toolOverrides,
    });
  }));

  router.get('/approvals', (req, res) => {
    const statusParam = typeof req.query.status === 'string' ? req.query.status : undefined;
    const approvals = deps.approvalQueue.list(
      statusParam as
        | 'pending'
        | 'approved'
        | 'rejected'
        | 'expired'
        | 'executed'
        | 'failed'
        | undefined,
    );
    res.status(200).json({
      ok: true,
      pendingCount: deps.approvalQueue.countPending(),
      approvals,
    });
  });

  router.post('/approvals/:id/approve', asyncAdminRoute(async (req, res) => {
    const claimed = deps.approvalQueue.claimForApproval(req.params.id);
    if (!claimed.ok) {
      const statusCode =
        claimed.code === 'NOT_FOUND' ? 404 : claimed.code === 'EXPIRED' ? 410 : 409;
      res.status(statusCode).json({
        ok: false,
        code: claimed.code,
        error: claimed.message,
        approval: claimed.entry,
      });
      return;
    }

    const entry = claimed.entry;
    const requestId = `mcp_hitl_${crypto.randomUUID()}`;
    let executionStarted = false;

    try {
      // A claimed approval must be durable before triggering an external action.
      await deps.store.flush();
      executionStarted = true;
      const execResult = await deps.executor.executeTool({
        toolName: entry.toolName,
        args: entry.args,
        requestId,
        tokenId: entry.tokenId,
        tokenLabel: entry.tokenLabel,
        approvalId: entry.id,
      });

      const auditEntry = deps.executor.recordAuditResult({
        requestId,
        toolName: entry.toolName,
        tokenId: entry.tokenId,
        tokenLabel: entry.tokenLabel,
        status: execResult.ok ? 'approved_executed' : 'failed',
        approvalId: entry.id,
        summary: execResult.summary,
        receipt: execResult.receipt,
        undoPayload: execResult.undoPayload,
      });

      if (!execResult.ok) {
        const failedApproval = deps.approvalQueue.markFailed(
          entry.id,
          execResult.error || execResult.summary,
        );
        await deps.store.flush();
        res.status(422).json({
          ok: false,
          error: execResult.error || execResult.summary,
          approval: failedApproval,
          auditLogId: auditEntry.id,
        });
        return;
      }

      if (execResult.pendingClientOp) {
        deps.store.enqueueClientOp({
          ...execResult.pendingClientOp,
          auditLogId: auditEntry.id,
        });
      }

      const executedApproval = deps.approvalQueue.markExecuted(entry.id, {
        receipt: execResult.receipt,
        auditLogId: auditEntry.id,
      });
      await deps.store.flush();

      res.status(200).json({
        ok: true,
        summary: execResult.summary,
        approval: executedApproval,
        auditLogId: auditEntry.id,
        receipt: execResult.receipt,
        pendingClientOps: deps.store.getPendingClientOps(),
      });
    } catch (err) {
      if (executionStarted) {
        // An exception may occur after the external service performed the action.
        // Keep the claim non-retryable and persist uncertainty when possible.
        try {
          deps.approvalQueue.markUncertain(entry.id);
          await deps.store.flush();
        } catch {
          // The durable claim remains approved if this write cannot be confirmed.
        }
      }
      res.status(503).json({
        ok: false,
        code: executionStarted ? 'MCP_ACTION_UNCERTAIN' : 'MCP_PERSISTENCE_UNCONFIRMED',
        error: executionStarted
          ? 'Não foi possível confirmar o resultado; verifique antes de repetir a ação.'
          : 'Não foi possível confirmar a persistência; a ação não foi iniciada.',
      });
    }
  }));

  router.post('/approvals/:id/reject', asyncAdminRoute(async (req, res) => {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
    const rejected = deps.approvalQueue.reject(req.params.id, reason);
    if (!rejected.ok) {
      const statusCode =
        rejected.code === 'NOT_FOUND' ? 404 : rejected.code === 'EXPIRED' ? 410 : 409;
      res.status(statusCode).json({
        ok: false,
        code: rejected.code,
        error: rejected.message,
        approval: rejected.entry,
      });
      return;
    }

    deps.executor.recordAuditResult({
      requestId: `mcp_rej_${crypto.randomUUID()}`,
      toolName: rejected.entry.toolName,
      tokenId: rejected.entry.tokenId,
      tokenLabel: rejected.entry.tokenLabel,
      status: 'rejected',
      approvalId: rejected.entry.id,
      summary: `Recusado pelo usuário: ${rejected.entry.preview.summary}`,
    });
    await deps.store.flush();

    res.status(200).json({ ok: true, approval: rejected.entry });
  }));

  router.get('/logs', (req, res) => {
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 50;
    const logs = deps.store.getAuditLogs(Number.isFinite(limit) ? limit : 50).map((entry) => ({
      id: entry.id,
      requestId: entry.requestId,
      toolName: entry.toolName,
      domain: entry.domain,
      status: entry.status,
      tokenId: entry.tokenId,
      tokenLabel: entry.tokenLabel,
      summary: entry.summary,
      approvalId: entry.approvalId,
      reversible: Boolean(entry.undoPayload && !entry.undoneAt && entry.status !== 'undone'),
      undoDescription: entry.undoPayload?.description,
      undoneAt: entry.undoneAt,
      createdAt: entry.createdAt,
      receipt: entry.receipt,
    }));
    res.status(200).json({ ok: true, logs });
  });

  router.post('/logs/:id/undo', asyncAdminRoute(async (req, res) => {
    const result = await deps.executor.undoAuditLog(req.params.id);
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error || result.summary });
      return;
    }
    await deps.store.flush();
    res.status(200).json({
      ok: true,
      summary: result.summary,
      pendingClientOps: deps.store.getPendingClientOps(),
    });
  }, true));

  router.post('/sync', asyncAdminRoute(async (req, res) => {
    const workspacePatch =
      req.body?.workspace && typeof req.body.workspace === 'object'
        ? (req.body.workspace as Partial<McpWorkspaceSnapshot>)
        : {};
    const ackOpIds = Array.isArray(req.body?.ackOpIds)
      ? req.body.ackOpIds.map((v: unknown) => String(v || ''))
      : [];

    const synced = deps.store.syncWorkspaceFromClient(workspacePatch, ackOpIds);
    const pendingApprovalsCount = deps.approvalQueue.countPending();
    await deps.store.flush();

    res.status(200).json({
      ok: true,
      revision: synced.workspace.revision,
      syncedAt: synced.workspace.syncedAt,
      ackedCount: synced.ackedCount,
      pendingClientOps: synced.pendingClientOps,
      pendingApprovalsCount,
    });
  }));

  return router;
}
