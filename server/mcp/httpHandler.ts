import crypto from 'node:crypto';
import express from 'express';
import { META_WEB_VERSION } from '../../src/constants/release';
import type { McpApprovalQueue } from './approvalQueue';
import { AgentActionDeduplicator } from './dedup';
import type { McpToolExecutor } from './executors';
import type { McpPolicyEngine } from './policyEngine';
import { buildHitlDiffPreview } from './previewBuilder';
import {
  getMcpResourceDescriptor,
  listMcpResourcesForProtocol,
  readMcpResource,
} from './resources';
import { McpPersistenceError, type McpStore } from './store';
import { getMcpToolMeta, listMcpToolsForProtocol } from './toolCatalog';
import {
  extractBearerTokenFromHeader,
  type McpTokenService,
  type VerifiedMcpToken,
} from './tokenService';

export const MCP_PROTOCOL_VERSION = '2025-03-26';
const MAX_REQUESTS_PER_MINUTE = 120;

interface JsonRpcRequest {
  jsonrpc?: unknown;
  id?: string | number | null;
  method?: unknown;
  params?: unknown;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

function makeJsonRpcResult(id: string | number | null, result: unknown): JsonRpcResponse {
  return { jsonrpc: '2.0', id, result };
}

function makeJsonRpcError(
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcResponse {
  return {
    jsonrpc: '2.0',
    id,
    error: {
      code,
      message,
      ...(data !== undefined ? { data } : {}),
    },
  };
}

function parseAllowedMcpOrigins(env: NodeJS.ProcessEnv): Set<string> {
  const origins = new Set<string>();
  const rawList = [env.APP_URL, env.CORS_ALLOWED_ORIGINS, env.MCP_ALLOWED_ORIGINS]
    .filter(Boolean)
    .join(',');
  for (const part of rawList.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        origins.add(parsed.origin);
      }
    } catch {
      // Ignore malformed origin entries
    }
  }
  return origins;
}

export interface McpHttpHandlerDeps {
  store: McpStore;
  tokenService: McpTokenService;
  policyEngine: McpPolicyEngine;
  approvalQueue: McpApprovalQueue;
  executor: McpToolExecutor;
  deduplicator?: AgentActionDeduplicator;
  env?: NodeJS.ProcessEnv;
}

export function createMcpHttpRouter(deps: McpHttpHandlerDeps): express.Router {
  const router = express.Router();
  const env = deps.env ?? process.env;
  const allowedOrigins = parseAllowedMcpOrigins(env);
  const deduplicator =
    deps.deduplicator ?? new AgentActionDeduplicator({ nowFn: () => deps.store.nowMs() });
  const activeSessions = new Map<string, { tokenId: string; createdAt: number }>();
  const rateWindows = new Map<string, { count: number; resetAt: number }>();

  function checkRateLimit(bucketKey: string, nowMs: number): boolean {
    const current = rateWindows.get(bucketKey);
    if (!current || nowMs >= current.resetAt) {
      rateWindows.set(bucketKey, { count: 1, resetAt: nowMs + 60_000 });
      return true;
    }
    if (current.count >= MAX_REQUESTS_PER_MINUTE) {
      return false;
    }
    current.count += 1;
    return true;
  }

  // CORS & Security headers strictly for /mcp
  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('MCP-Protocol-Version', MCP_PROTOCOL_VERSION);

    const originHeader = req.headers.origin;
    const origin = Array.isArray(originHeader) ? originHeader[0] : originHeader;
    if (origin) {
      res.vary('Origin');
      if (allowedOrigins.has(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Content-Type, Authorization, Accept, Mcp-Session-Id, MCP-Protocol-Version, Idempotency-Key',
        );
        res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id, MCP-Protocol-Version');
        res.setHeader('Access-Control-Max-Age', '600');
      }
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    next();
  });

  function authenticate(req: express.Request, res: express.Response): VerifiedMcpToken | null {
    const rawToken = extractBearerTokenFromHeader(req.headers.authorization);
    const verified = deps.tokenService.verifyToken(rawToken);
    if (!verified.ok) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="META MCP"');
      res.status(401).json({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32001,
          message: verified.message,
          data: { code: verified.code },
        },
      });
      return null;
    }

    const nowMs = deps.store.nowMs();
    if (!checkRateLimit(verified.tokenId, nowMs)) {
      res.status(429).json({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32029,
          message: 'Rate limit exceeded for this MCP token. Retry in 60 seconds.',
        },
      });
      return null;
    }

    return verified;
  }

  async function dispatchSingleRpc(
    rpc: JsonRpcRequest,
    token: VerifiedMcpToken,
    req: express.Request,
    res: express.Response,
  ): Promise<JsonRpcResponse | null> {
    if (!rpc || typeof rpc !== 'object' || rpc.jsonrpc !== '2.0' || typeof rpc.method !== 'string') {
      return makeJsonRpcError(null, -32600, 'Invalid JSON-RPC 2.0 request.');
    }

    const hasId = rpc.id !== undefined;
    const id = hasId ? (rpc.id as string | number | null) : null;
    const method = rpc.method;
    const params =
      rpc.params && typeof rpc.params === 'object' ? (rpc.params as Record<string, unknown>) : {};

    // Notifications have no id and require no JSON-RPC response body
    if (!hasId || method.startsWith('notifications/')) {
      return null;
    }

    switch (method) {
      case 'initialize': {
        const incomingSession =
          typeof req.headers['mcp-session-id'] === 'string'
            ? req.headers['mcp-session-id'].trim()
            : '';
        const sessionId =
          incomingSession && activeSessions.has(incomingSession)
            ? incomingSession
            : `mcp_sess_${crypto.randomUUID()}`;
        activeSessions.set(sessionId, {
          tokenId: token.tokenId,
          createdAt: deps.store.nowMs(),
        });
        res.setHeader('Mcp-Session-Id', sessionId);

        return makeJsonRpcResult(id, {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
          },
          serverInfo: {
            name: 'meta-mcp-server',
            title: 'META Personal Routine MCP Server',
            version: META_WEB_VERSION,
          },
          instructions:
            'Use META MCP tools to read and manage routines, missions, habits, RPG progress, Google Calendar, and Orion memories. Write operations default to HITL approval (returning status "pending_approval" with an approvalId; poll with meta_check_approval).',
        });
      }

      case 'ping':
        return makeJsonRpcResult(id, {});

      case 'tools/list':
        return makeJsonRpcResult(id, {
          tools: listMcpToolsForProtocol(),
        });

      case 'resources/list':
        return makeJsonRpcResult(id, {
          resources: listMcpResourcesForProtocol(),
        });

      case 'resources/read': {
        const uri = typeof params.uri === 'string' ? params.uri.trim() : '';
        const descriptor = getMcpResourceDescriptor(uri);
        if (!descriptor) {
          return makeJsonRpcError(id, -32602, `Unknown MCP resource URI: ${uri}`);
        }
        if (!token.scopes.includes(descriptor.requiredScope)) {
          return makeJsonRpcError(
            id,
            -32003,
            `Token "${token.label}" lacks required scope "${descriptor.requiredScope}" for resource "${uri}".`,
          );
        }
        const content = readMcpResource({
          uri,
          store: deps.store,
          approvalQueue: deps.approvalQueue,
        });
        if (!content) {
          return makeJsonRpcError(id, -32602, `Resource unavailable: ${uri}`);
        }
        return makeJsonRpcResult(id, { contents: [content] });
      }

      case 'tools/call': {
        const toolName = typeof params.name === 'string' ? params.name.trim() : '';
        const toolArgs =
          params.arguments && typeof params.arguments === 'object'
            ? (params.arguments as Record<string, unknown>)
            : {};

        const toolMeta = getMcpToolMeta(toolName);
        if (!toolMeta) {
          return makeJsonRpcError(id, -32602, `Unknown MCP tool: ${toolName}`);
        }

        const requestId = `mcp_${crypto.randomUUID()}`;

        // Enforce token scope
        if (!token.scopes.includes(toolMeta.requiredScope)) {
          const payload = {
            status: 'denied',
            code: 'INSUFFICIENT_SCOPE',
            toolName,
            requiredScope: toolMeta.requiredScope,
            message: `Token "${token.label}" não possui o escopo "${toolMeta.requiredScope}".`,
          };
          deps.executor.recordAuditResult({
            requestId,
            toolName,
            tokenId: token.tokenId,
            tokenLabel: token.label,
            status: 'denied',
            summary: `Bloqueado por escopo insuficiente (${toolMeta.requiredScope}).`,
          });
          return makeJsonRpcResult(id, {
            isError: true,
            content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
          });
        }

        const effectivePolicy = deps.policyEngine.resolveEffectiveMode(
          toolMeta.domain,
          toolMeta.name,
        );

        // Policy: DENY
        if (effectivePolicy === 'deny') {
          const payload = {
            status: 'denied',
            code: 'POLICY_DENIED',
            toolName,
            domain: toolMeta.domain,
            message: `A política do domínio "${toolMeta.domain}" bloqueia chamadas para "${toolName}".`,
          };
          deps.executor.recordAuditResult({
            requestId,
            toolName,
            tokenId: token.tokenId,
            tokenLabel: token.label,
            status: 'denied',
            summary: `Bloqueado pela política do domínio (${toolMeta.domain} = deny).`,
          });
          return makeJsonRpcResult(id, {
            isError: true,
            content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
          });
        }

        // Mutating tools support cross-agent and retry deduplication via Idempotency-Key or canonical payload hash
        const isMutatingTool = !toolMeta.annotations.readOnlyHint;
        const headerIdemRaw = req.headers['idempotency-key'];
        const headerIdem = Array.isArray(headerIdemRaw) ? headerIdemRaw[0] : headerIdemRaw;
        const argIdem =
          typeof toolArgs.idempotencyKey === 'string' ? toolArgs.idempotencyKey : undefined;
        const explicitIdempotencyKey =
          (typeof headerIdem === 'string' && headerIdem.trim()) ||
          (typeof argIdem === 'string' && argIdem.trim()) ||
          undefined;
        const cleanToolArgs: Record<string, unknown> =
          isMutatingTool && 'idempotencyKey' in toolArgs
            ? Object.fromEntries(
                Object.entries(toolArgs).filter(([key]) => key !== 'idempotencyKey'),
              )
            : toolArgs;

        if (isMutatingTool) {
          const dedupCheck = await deduplicator.checkDurable({
            toolName,
            args: cleanToolArgs,
            explicitIdempotencyKey,
          });
          if (dedupCheck.duplicate) {
            const payload = {
              status: 'deduplicated',
              deduplicated: true,
              dedupKey: dedupCheck.key,
              originalAgentId: dedupCheck.originalAgentId,
              recordedAt: dedupCheck.recordedAtIso,
              cachedResult: dedupCheck.cachedResult,
              message:
                'Ação mutável já registrada recentemente; execução duplicada evitada com segurança.',
            };
            return makeJsonRpcResult(id, {
              isError: false,
              content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
            });
          }
        }

        // Policy: ASK (HITL Approval Queue)
        if (effectivePolicy === 'ask') {
          const preview = buildHitlDiffPreview({
            toolName,
            args: cleanToolArgs,
            store: deps.store,
          });
          const approval = deps.approvalQueue.enqueue({
            toolName,
            domain: toolMeta.domain,
            requiredScope: toolMeta.requiredScope,
            tokenId: token.tokenId,
            tokenLabel: token.label,
            args: cleanToolArgs,
            preview,
          });
          deps.executor.recordAuditResult({
            requestId,
            toolName,
            tokenId: token.tokenId,
            tokenLabel: token.label,
            status: 'pending_approval',
            approvalId: approval.id,
            summary: `Aguardando aprovação HITL: ${preview.summary}`,
          });

          const payload = {
            status: 'pending_approval',
            approvalId: approval.id,
            expiresAt: approval.expiresAt,
            domain: toolMeta.domain,
            summary: preview.summary,
            preview,
            nextStep:
              'Ação enviada para aprovação na aba MCP do app META. Consulte o status usando meta_check_approval com este approvalId.',
          };

          if (isMutatingTool) {
            await deduplicator.recordDurable({
              agentId: token.label || token.tokenId,
              toolName,
              args: cleanToolArgs,
              explicitIdempotencyKey,
              result: payload,
            });
          }

          return makeJsonRpcResult(id, {
            isError: false,
            content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
          });
        }

        // Policy: ALLOW (execute immediately)
        const execResult = await deps.executor.executeTool({
          toolName,
          args: cleanToolArgs,
          requestId,
          tokenId: token.tokenId,
          tokenLabel: token.label,
        });

        const auditEntry = deps.executor.recordAuditResult({
          requestId,
          toolName,
          tokenId: token.tokenId,
          tokenLabel: token.label,
          status: execResult.ok ? 'allowed' : 'failed',
          summary: execResult.summary,
          receipt: execResult.receipt,
          undoPayload: execResult.undoPayload,
        });

        if (execResult.ok && execResult.pendingClientOp) {
          deps.store.enqueueClientOp({
            ...execResult.pendingClientOp,
            auditLogId: auditEntry.id,
          });
        }

        const responsePayload = {
          status: execResult.ok ? 'executed' : 'failed',
          auditLogId: auditEntry.id,
          summary: execResult.summary,
          reversible: Boolean(execResult.undoPayload),
          ...(execResult.error ? { error: execResult.error } : {}),
          data: execResult.data,
        };

        if (isMutatingTool && execResult.ok) {
          await deduplicator.recordDurable({
            agentId: token.label || token.tokenId,
            toolName,
            args: cleanToolArgs,
            explicitIdempotencyKey,
            result: responsePayload,
          });
        }

        return makeJsonRpcResult(id, {
          isError: !execResult.ok,
          content: [{ type: 'text', text: JSON.stringify(responsePayload, null, 2) }],
        });
      }

      default:
        return makeJsonRpcError(id, -32601, `Method not found: ${method}`);
    }
  }

  router.post('/', async (req, res) => {
    try {
      await deps.store.flush();
    } catch {
      res.status(503).json(makeJsonRpcError(null, -32603, 'MCP persistence is unconfirmed; verify previous actions before retrying.'));
      return;
    }
    const token = authenticate(req, res);
    if (!token) return;

    const body = req.body;
    if (!body || (typeof body !== 'object' && !Array.isArray(body))) {
      res.status(400).json(makeJsonRpcError(null, -32600, 'Expected JSON-RPC 2.0 object or batch array.'));
      return;
    }

    try {
      // Authentication can schedule a token last-used update.
      await deps.store.flush();
      if (Array.isArray(body)) {
        if (body.length === 0 || body.length > 20) {
          res.status(400).json(makeJsonRpcError(null, -32600, 'Batch size must be between 1 and 20.'));
          return;
        }
        const responses: JsonRpcResponse[] = [];
        for (const item of body) {
          // Stop a batch before another action if a preceding write failed.
          await deps.store.flush();
          const out = await dispatchSingleRpc(item as JsonRpcRequest, token, req, res);
          if (out) responses.push(out);
        }
        await deps.store.flush();
        if (responses.length === 0) {
          res.status(202).end();
          return;
        }
        res.status(200).json(responses);
        return;
      }

      const out = await dispatchSingleRpc(body as JsonRpcRequest, token, req, res);
      await deps.store.flush();
      if (!out) {
        res.status(202).end();
        return;
      }
      res.status(200).json(out);
    } catch (err) {
      if (err instanceof McpPersistenceError) {
        res.status(503).json(makeJsonRpcError(null, -32603,
          'Persistence is unconfirmed; an action may have completed. Verify before retrying.',
          { code: 'MCP_ACTION_UNCERTAIN' }));
        return;
      }
      res
        .status(500)
        .json(
          makeJsonRpcError(
            null,
            -32603,
            err instanceof Error ? err.message : 'Internal MCP server error.',
          ),
        );
    }
  });

  router.get('/', (req, res) => {
    const token = authenticate(req, res);
    if (!token) return;

    const accept = String(req.headers.accept || '');
    if (!accept.includes('text/event-stream')) {
      res.setHeader('Allow', 'POST, DELETE');
      res.status(405).json({
        error: 'Use POST /mcp for JSON-RPC Streamable HTTP requests or Accept: text/event-stream for SSE.',
      });
      return;
    }

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Connection', 'keep-alive');
    res.write(': META MCP Streamable HTTP SSE ready\n\n');

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': ping\n\n');
      }
    }, 25_000);

    req.on('close', () => {
      clearInterval(heartbeat);
    });
  });

  router.delete('/', (req, res) => {
    const token = authenticate(req, res);
    if (!token) return;

    const sessionId =
      typeof req.headers['mcp-session-id'] === 'string'
        ? req.headers['mcp-session-id'].trim()
        : '';
    if (sessionId) {
      activeSessions.delete(sessionId);
    }
    res.status(204).end();
  });

  return router;
}
