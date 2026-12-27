/**
 * Runtime bridge connecting P6 (memoryEngine), P7 (modelGovernor),
 * P8 (agentEngine), and P9 (researchEngine) to authenticated Express routes.
 */

import express from 'express';
import { resolveAuthenticatedAccountId } from '../../auth/requestAccount';
import type { OrionMemoryEntry } from './agentContracts';
import { buildEngineeredContext, classifyOrionIntent } from './memoryEngine';
import {
  CostGovernor,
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

  // POST /api/orion/intelligence/classify — intent + privacy + safe context preview
  router.post('/classify', (req, res) => {
    const account = resolveAuthenticatedAccountId(req);
    if (!account.ok) return res.status(403).json({ ok: false, error: account.error });
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt : '';
    const accountId = account.accountId;
    const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId : undefined;
    const memories = Array.isArray(req.body?.memories) ? (req.body.memories as OrionMemoryEntry[]) : [];
    const billingTier = req.body?.billingTier === 'paid' ? 'paid' : 'free';

    if (!prompt.trim()) {
      return res.status(400).json({ ok: false, error: 'prompt is required' });
    }
    if (containsPromptInjection(prompt)) {
      return res.status(400).json({ ok: false, blocked: true, error: 'prompt_injection_detected' });
    }

    const intent = classifyOrionIntent(prompt);
    const context = buildEngineeredContext({
      prompt,
      accountId,
      projectId,
      memories,
      billingTier,
    });
    const plan = buildOrionAgentPlan({
      executionId: `plan_${Date.now()}`,
      accountId,
      projectId,
      objective: prompt,
    });

    return res.json({
      ok: true,
      intent,
      context: {
        privacyLevel: context.privacyLevel,
        memoryCount: context.memories.length,
        blockedPrivateMemories: context.blockedPrivateMemories,
        contradictions: context.contradictions,
        estimatedTokens: context.estimatedTokens,
      },
      plan,
      governor: governor.snapshot,
    });
  });

  // POST /api/orion/intelligence/research — honest Research / Deep Research pipeline
  router.post('/research', async (req, res) => {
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

    const report = await runResearchPipeline({
      query,
      mode,
      provider: options.searchProvider ?? null,
    });
    return res.status(report.status === 'unavailable' ? 503 : 200).json({ ok: report.status === 'completed', report });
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
    });
  });

  return router;
}
