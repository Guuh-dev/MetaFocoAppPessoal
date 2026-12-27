/**
 * Runtime bridge connecting P6 (memoryEngine), P7 (modelGovernor),
 * P8 (agentEngine), and P9 (researchEngine) to authenticated Express routes.
 */

import express from 'express';
import { z } from 'zod';
import { resolveAuthenticatedAccountId } from '../../auth/requestAccount';
import type { ObservabilityEngine } from '../../observability/observabilityEngine';
import type { OrionMemoryEntry } from './agentContracts';
import { buildEngineeredContext, classifyOrionIntent } from './memoryEngine';
import { ToolExecutionEngine, ToolRegistry } from './agentEngine';
import {
  CostGovernor,
  executeOrionIntelligencePipeline,
  IsolatedResponseCache,
  SlidingWindowRateLimiter,
} from './modelGovernor';
import { buildOrionAgentPlan, containsPromptInjection } from './agentEngine';
import {
  runResearchPipeline,
  validateAttachment,
  validateSafeExternalUrl,
  type SearchProviderAdapter,
} from './researchEngine';

export interface OrionIntelligenceRouterOptions {
  searchProvider?: SearchProviderAdapter | null;
  maxDailyTokens?: number;
  maxDailyCostUSD?: number;
  observability?: ObservabilityEngine;
  invokeProvider?: Parameters<typeof executeOrionIntelligencePipeline>[0]['invokeProvider'];
}

export function createOrionIntelligenceRouter(
  options: OrionIntelligenceRouterOptions = {},
): express.Router {
  const router = express.Router();
  const governor = new CostGovernor({
    maxTokens: options.maxDailyTokens ?? 500_000,
    maxCostUSD: options.maxDailyCostUSD ?? 5,
  });
  const cache = new IsolatedResponseCache({ maxEntries: 256, ttlMs: 5 * 60_000 });
  const rateLimiter = new SlidingWindowRateLimiter({ maxRequests: 60, windowMs: 60_000 });
  const toolRegistry = new ToolRegistry();
  toolRegistry.register({
    id: 'orion.context.build',
    description: 'Build an account-scoped, privacy-filtered Orion context preview.',
    domain: 'planning',
    riskLevel: 'read',
    requiredScopes: ['orion.context.read'],
    requiresApproval: false,
    idempotent: true,
    timeoutMs: 2_000,
    maxCallsPerExecution: 1,
    inputSchema: z.object({
      prompt: z.string().min(1).max(12_000),
      projectId: z.string().max(128).optional(),
      memories: z.array(z.unknown()).max(100),
      billingTier: z.enum(['free', 'paid']),
    }),
    outputSchema: z.object({
      privacyLevel: z.enum(['public', 'standard', 'private']),
      memoryCount: z.number().int().nonnegative(),
      blockedPrivateMemories: z.number().int().nonnegative(),
      contradictions: z.array(z.unknown()),
      estimatedTokens: z.number().int().nonnegative(),
    }),
    execute: async (input, ctx) => {
      const scopedMemories = input.memories.filter((item): item is OrionMemoryEntry => {
        if (!item || typeof item !== 'object') return false;
        return (item as { accountId?: unknown }).accountId === ctx.accountId;
      });
      const context = buildEngineeredContext({
        prompt: input.prompt,
        accountId: ctx.accountId,
        projectId: input.projectId,
        memories: scopedMemories,
        billingTier: input.billingTier,
      });
      return {
        privacyLevel: context.privacyLevel,
        memoryCount: context.memories.length,
        blockedPrivateMemories: context.blockedPrivateMemories,
        contradictions: context.contradictions,
        estimatedTokens: context.estimatedTokens,
      };
    },
  });
  const toolEngine = new ToolExecutionEngine(toolRegistry);

  // POST /api/orion/intelligence/classify — intent + privacy + safe context preview
  router.post('/classify', async (req, res) => {
    const startedAt = Date.now();
    const account = resolveAuthenticatedAccountId(req);
    if (!account.ok) return res.status(403).json({ ok: false, error: account.error });
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt : '';
    const accountId = account.accountId;
    const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId : undefined;
    const memories = Array.isArray(req.body?.memories) ? (req.body.memories as OrionMemoryEntry[]) : [];
    const billingTier = 'free' as const;

    if (!prompt.trim()) {
      return res.status(400).json({ ok: false, error: 'prompt is required' });
    }
    if (containsPromptInjection(prompt)) {
      return res.status(400).json({ ok: false, blocked: true, error: 'prompt_injection_detected' });
    }

    const intent = classifyOrionIntent(prompt);
    const executionId = `ctx_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const contextReceipt = await toolEngine.execute({
      toolId: 'orion.context.build',
      input: { prompt, projectId, memories, billingTier },
      ctx: {
        executionId,
        accountId,
        projectId,
        grantedScopes: new Set(['orion.context.read']),
        dryRun: false,
      },
      idempotencyKey: executionId,
    });
    if (contextReceipt.status !== 'completed' || !contextReceipt.output || typeof contextReceipt.output !== 'object') {
      options.observability?.recordOrionOperation({ ok: false, durationMs: Date.now() - startedAt, toolCalls: 1 });
      return res.status(422).json({ ok: false, error: 'orion_context_tool_failed' });
    }
    const context = contextReceipt.output as {
      privacyLevel: 'public' | 'standard' | 'private';
      memoryCount: number;
      blockedPrivateMemories: number;
      contradictions: unknown[];
      estimatedTokens: number;
    };
    const plan = buildOrionAgentPlan({
      executionId: `plan_${Date.now()}`,
      accountId,
      projectId,
      objective: prompt,
    });

    options.observability?.recordOrionOperation({ ok: true, durationMs: Date.now() - startedAt, toolCalls: 1 });

    return res.json({
      ok: true,
      intent,
      context: {
        privacyLevel: context.privacyLevel,
        memoryCount: context.memoryCount,
        blockedPrivateMemories: context.blockedPrivateMemories,
        contradictions: context.contradictions,
        estimatedTokens: context.estimatedTokens,
      },
      plan,
      governor: governor.snapshot,
    });
  });

  // POST /api/orion/intelligence/pipeline — existing P6/P7 pipeline, with explicit per-request consent.
  router.post('/pipeline', async (req, res) => {
    const startedAt = Date.now();
    const account = resolveAuthenticatedAccountId(req);
    if (!account.ok) return res.status(403).json({ ok: false, error: account.error });
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    if (!prompt || prompt.length > 12_000) return res.status(400).json({ ok: false, error: 'prompt_invalid' });
    if (req.body?.externalAiConsent !== true) return res.status(428).json({ ok: false, error: 'external_ai_consent_required' });
    if (!options.invokeProvider) {
      options.observability?.recordOrionOperation({ ok: false, durationMs: Date.now() - startedAt });
      return res.status(503).json({ ok: false, error: 'model_provider_not_configured' });
    }
    if (containsPromptInjection(prompt)) return res.status(400).json({ ok: false, error: 'prompt_injection_detected' });
    const accountId = account.accountId;
    const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId.slice(0, 128) : undefined;
    const memories = Array.isArray(req.body?.memories)
      ? req.body.memories.filter((memory: unknown): memory is OrionMemoryEntry => Boolean(memory) && typeof memory === 'object' && (memory as { accountId?: unknown }).accountId === accountId).slice(0, 100)
      : [];
    const context = buildEngineeredContext({ prompt, accountId, projectId, memories, billingTier: 'free' });
    if (context.privacyLevel === 'private') {
      return res.status(403).json({ ok: false, error: 'private_context_blocked_on_free_tier' });
    }
    try {
      rateLimiter.checkAndConsume(`pipeline::${accountId}`);
    } catch {
      return res.status(429).json({ ok: false, error: 'rate_limited' });
    }
    const abortController = new AbortController();
    req.once('aborted', () => abortController.abort());
    res.once('close', () => { if (!res.writableEnded) abortController.abort(); });
    try {
      const result = await executeOrionIntelligencePipeline({
        executionId: `orion_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        accountId,
        projectId,
        prompt,
        memories,
        billingTier: 'free',
        governor,
        cache,
        rateLimiter,
        signal: abortController.signal,
        invokeProvider: options.invokeProvider,
      });
      options.observability?.recordOrionOperation({ ok: true, durationMs: Date.now() - startedAt });
      return res.json({ ok: true, executionId: result.executionId, text: result.text, model: result.modelUsed, provider: result.providerUsed, tokensUsed: result.tokensUsed, costUSD: result.costUSD, cacheHit: result.cacheHit, context: { privacyLevel: result.context.privacyLevel, memoryCount: result.context.memories.length } });
    } catch (error) {
      options.observability?.recordOrionOperation({ ok: false, durationMs: Date.now() - startedAt });
      options.observability?.captureError({ error, module: 'orion', operation: 'pipeline', errorCode: 'ORION_PIPELINE_FAILED' });
      if (abortController.signal.aborted) return res.status(499).json({ ok: false, error: 'request_cancelled' });
      const status = error && typeof error === 'object' && 'code' in error && error.code === 'BUDGET_EXCEEDED' ? 429 : 503;
      return res.status(status).json({ ok: false, error: status === 429 ? 'cost_governor_limit' : 'model_provider_unavailable' });
    }
  });

  // POST /api/orion/intelligence/research — honest Research / Deep Research pipeline
  router.post('/research', async (req, res) => {
    const startedAt = Date.now();
    const account = resolveAuthenticatedAccountId(req);
    if (!account.ok) return res.status(403).json({ ok: false, error: account.error });
    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    const mode = req.body?.mode === 'deep_research' ? 'deep_research' : 'research';
    const scope = account.accountId;

    if (!query) {
      return res.status(400).json({ ok: false, error: 'query is required' });
    }
    try {
      rateLimiter.checkAndConsume(`research::${scope}`);
    } catch {
      return res.status(429).json({ ok: false, error: 'rate_limited' });
    }

    try {
      const report = await runResearchPipeline({
        query,
        mode,
        provider: options.searchProvider ?? null,
      });
      options.observability?.recordOrionOperation({ ok: report.status === 'completed', durationMs: Date.now() - startedAt });
      return res.status(report.status === 'unavailable' ? 503 : 200).json({ ok: report.status === 'completed', report });
    } catch (error) {
      options.observability?.recordOrionOperation({ ok: false, durationMs: Date.now() - startedAt });
      options.observability?.captureError({ error, module: 'orion', operation: 'research', errorCode: 'RESEARCH_PROVIDER_FAILED' });
      return res.status(502).json({ ok: false, error: 'research_provider_failed' });
    }
  });

  // POST /api/orion/intelligence/url-check — strict SSRF check
  router.post('/url-check', (req, res) => {
    const url = typeof req.body?.url === 'string' ? req.body.url : '';
    const result = validateSafeExternalUrl(url);
    return res.status(result.ok ? 200 : 400).json(result);
  });

  // POST /api/orion/intelligence/attachments/validate — MIME + size + magic bytes + wrapper
  router.post('/attachments/validate', (req, res) => {
    const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName : 'file';
    const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType : '';
    const sizeBytes = Number(req.body?.sizeBytes ?? 0);
    const isPrivate = Boolean(req.body?.isPrivate);
    const textContent = typeof req.body?.textContent === 'string' ? req.body.textContent : undefined;
    const headerHex = typeof req.body?.headerHex === 'string' ? req.body.headerHex : undefined;
    const headerBytes = headerHex && /^[0-9a-f]+$/i.test(headerHex)
      ? new Uint8Array(Buffer.from(headerHex, 'hex'))
      : undefined;

    const result = validateAttachment({
      fileName,
      mimeType,
      sizeBytes,
      headerBytes,
      textContent,
      isPrivate,
    });
    return res.status(result.ok ? 200 : 400).json(result);
  });

  // GET /api/orion/intelligence/status — budget snapshot (no secrets)
  router.get('/status', (_req, res) => {
    return res.json({
      ok: true,
      governor: governor.snapshot,
      cacheActive: Boolean(cache),
      searchConfigured: Boolean(options.searchProvider),
      modelConfigured: Boolean(options.invokeProvider),
    });
  });

  return router;
}
