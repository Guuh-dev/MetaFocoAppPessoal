import 'dotenv/config';
import crypto from 'crypto';
import { isIP } from 'node:net';
import { formatStructuredLog } from './server/observability/structuredLogger.ts';
import { createOwnerSessionMiddleware, type OwnerSessionStore, type VerifyOwnerIdentity } from './server/auth/ownerSessionHttp.ts';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import type { ReadableStream as NodeReadableStream } from 'stream/web';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  connectWhatsAppSocket,
  disconnectWhatsAppSocket,
  fetchGitHubPortfolioSummary,
  getWhatsAppAuthDir,
  getWhatsAppMessages,
  getWhatsAppStatus,
  buildOrionSearchQueries,
  runFreeWebSearch,
  runFreeWebSearchWithStatus,
  sendWhatsAppText,
  shouldFetchGitHubPortfolioContext,
  shouldTriggerOrionWebSearch,
  tryRestoreWhatsAppOnBoot,
} from './serverIntegrations.ts';
import { META_APP_VERSION } from './src/constants/release.ts';
import { createMcpSubsystem } from './server/mcp/index.ts';
import type { PgPoolLike } from './server/mcp/pgBackend.ts';
import type { CalendarServiceAdapter } from './server/orion/tools/calendarTools.ts';
import {
  PHANTOM_APPLIED_IN_META_SENTENCE_RE,
  removePhantomAppActionLines,
  sanitizeUnbalancedMarkdownBold,
} from './src/utils/textHelpers.ts';
import {
  classifyOrionIntent,
  enforceCanonicalTodayDateInProse,
  extractChosenOptionTitleFromReply,
  extractProposedBlocksFromScheduleProse,
  isGenericPlaceholderBlockTitle,
  isMissionOverdueAtTime,
  pruneProposedBlocksForCleanHome,
} from './src/utils/orionAppActions.ts';
import {
  decomposeOrionSubIntents,
  isBulkDeleteIntent,
  isCompoundTodayAndPastDeletePrompt,
  isPastOrOverdueScopePrompt,
  isUniversalCalendarDeleteIntent,
  resolveOrionDateScope,
  verifyOrionIntentCoverage,
} from './src/utils/orionIntentHelpers.ts';
import {
  adaptOrionLoopOutputToChatResponse,
  runOrionAgentLoop,
} from './server/orion/agentLoop.ts';
import { OrionCapacityError } from './server/orion/circuitBreaker.ts';
import { ExecutionLedger } from './server/orion/executionLedger.ts';
import {
  getActiveProposal,
  stageStructuredProposal,
} from './server/orion/planStore.ts';
import { buildRenderReceipt } from './server/orion/receipts.ts';
import { buildTemporalAnchor } from './server/orion/timeEngine.ts';
import {
  UNTRUSTED_DATA_SYSTEM_GUARD,
  wrapUntrustedData,
} from './server/orion/untrustedData.ts';
import type {
  OrionCalendarEventSnapshot,
  OrionMetaItemSnapshot,
} from './server/orion/types.ts';
import {
  buildAvailableTimeSlots,
  formatTimeSlotPlanForPrompt,
  resolveEffectiveMissionDateForTime,
} from './src/utils/timeSlotSolver.ts';
import { formatMemoriesByLayer } from './src/utils/orionMemoryHelpers.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const PRIMARY_MODEL = 'gemini-3.6-flash';
const FALLBACK_MODEL = 'gemini-3.5-flash-lite';

/**
 * R4-SEC-14: main HTML shell CSP.
 * Keeps the inline theme bootstrap and Tailwind/Vite styles working ('unsafe-inline'),
 * while allowing Firebase Auth/Firestore and Google Identity Services endpoints.
 * frame-ancestors/object-src/base-uri stay locked down.
 */
function buildMainHtmlContentSecurityPolicy(env: NodeJS.ProcessEnv): string {
  const connectSrc = [
    "'self'",
    'https://*.googleapis.com',
    'https://*.google.com',
    'https://*.gstatic.com',
    'https://*.firebaseio.com',
    'wss://*.firebaseio.com',
    'https://*.firebaseapp.com',
    'https://*.web.app',
    'https://api.github.com',
    'https://api.tavily.com',
  ];
  // R4-SEC-14: localhost websockets are a dev/HMR convenience only; never allowed in production.
  if (env.NODE_ENV !== 'production') {
    connectSrc.push('ws://localhost:*', 'ws://127.0.0.1:*');
  }
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' https://accounts.google.com https://apis.google.com https://www.gstatic.com https://*.gstatic.com https://*.googleapis.com https://*.google.com https://*.firebaseapp.com https://*.firebaseio.com https://*.web.app",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com https://www.gstatic.com",
    "font-src 'self' data: https://fonts.gstatic.com https://www.gstatic.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: https:",
    `connect-src ${connectSrc.join(' ')}`,
    "frame-src 'self' https://accounts.google.com https://*.google.com https://*.firebaseapp.com https://*.firebaseio.com",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}
const DEFAULT_THINKING_MODEL = 'gemini-4-hydrogen';
const FAST_ATTEMPT_TIMEOUT_MS = 14_000;
const THINKING_ATTEMPT_TIMEOUT_MS = 24_000;

function sanitizeErrorForLog(raw: string): string {
  return String(raw || '')
    .replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED]')
    .replace(/\bAIza[0-9A-Za-z\-_]{20,}\b/g, '[REDACTED_KEY]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 320);
}

export type OrionModelRoute = 'fast' | 'thinking';

export function getOrionFastModel(): string {
  return process.env.ORION_FAST_MODEL?.trim() || PRIMARY_MODEL;
}

export function getOrionThinkingModel(): string {
  return process.env.ORION_THINKING_MODEL?.trim() || DEFAULT_THINKING_MODEL;
}

const modelCooldownUntil = new Map<string, number>();

function normalizeServerText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function resolveServerDateMention(text: string, todayDate: string): string | undefined {
  const normalized = normalizeServerText(text);
  const addDays = (days: number) => {
    const [year, month, day] = todayDate.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day + days));
    return date.toISOString().slice(0, 10);
  };
  if (/\bdepois de amanha\b/.test(normalized)) return addDays(2);
  if (/\bamanha\b/.test(normalized)) return addDays(1);

  const isoMatch = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch) {
    const [year, month, day] = isoMatch[1].split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    ) {
      return isoMatch[1];
    }
  }

  if (/\bhoje\b/.test(normalized)) return todayDate;
  if (/\bontem\b/.test(normalized)) return addDays(-1);

  const dayMonthMatch = text.match(/\b([0-3]?\d)\/([01]?\d)(?:\/(\d{2,4}))?\b/);
  if (dayMonthMatch) {
    const [, dayText, monthText, yearText] = dayMonthMatch;
    let year = yearText ? Number(yearText) : Number(todayDate.slice(0, 4));
    if (year < 100) year += 2000;
    const month = Number(monthText);
    const day = Number(dayText);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
      month >= 1 &&
      month <= 12 &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    ) {
      return date.toISOString().slice(0, 10);
    }
  }

  const weekdayNames = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
  const weekdayMatch = normalized.match(
    /\b(proxima\s+)?(domingo|segunda(?:\s+feira)?|terca(?:\s+feira)?|quarta(?:\s+feira)?|quinta(?:\s+feira)?|sexta(?:\s+feira)?|sabado)\b/,
  );
  if (weekdayMatch) {
    const weekday = weekdayNames.findIndex((name) => weekdayMatch[2].startsWith(name));
    const [year, month, day] = todayDate.split('-').map(Number);
    const todayWeekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    const offset = (weekday - todayWeekday + 7) % 7 || 7;
    return addDays(offset);
  }
  return undefined;
}

function cleanServerMissionTitle(rawTitle: unknown): string {
  return String(rawTitle || '')
    .replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '')
    .replace(/^\s*[\p{Extended_Pictographic}\p{Emoji_Presentation}\s]+/u, '')
    .replace(
      /\s*\((?=[^)]*(?:\b\d{1,3}\s*min(?:utos?)?\b|\batributo\s*:|\+?\s*\d+\s*xp\b|\+?\s*\d+\s*moedas?\b))[^)]*(?:\)|$)\s*$/i,
      '',
    )
    .replace(
      /\s*[|·—–]\s*(?:\d{1,3}\s*min(?:utos?)?|\batributo\s*:|\+?\s*\d+\s*xp\b|\+?\s*\d+\s*moedas?).*$/i,
      '',
    )
    .replace(/\*{1,2}|`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}

const GOOGLE_COLOR_NAMES: Record<string, string> = {
  '1': 'Lavanda',
  '2': 'Sálvia',
  '3': 'Uva',
  '4': 'Flamingo',
  '5': 'Banana',
  '6': 'Tangerina',
  '7': 'Pavão',
  '8': 'Grafite',
  '9': 'Mirtilo',
  '10': 'Manjericão',
  '11': 'Tomate',
};

function loadSkillMarkdown(skillName: string): string {
  try {
    const skillPath = path.resolve(__dirname, 'skills', skillName, 'skill.md');
    const content = fs.readFileSync(skillPath, 'utf-8').trim();
    if (content) return content;
  } catch {
    // Fallback if skill file is unavailable
  }
  return 'Use colorId "1" a "11" no Google Calendar, prefixe títulos com emoji relevante e escreva descrições estruturadas com objetivo e checklist.';
}

function getGeminiClient(env: NodeJS.ProcessEnv = process.env): GoogleGenAI | null {
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function parseJsonSafely<T>(rawText: string): T {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) {
    throw new Error('EMPTY_MODEL_RESPONSE');
  }
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as T;
    }
    throw new Error('INVALID_JSON_RESPONSE');
  }
}

function isAuthError(raw: string): boolean {
  return (
    raw.includes('API_KEY_INVALID') ||
    raw.includes('PERMISSION_DENIED') ||
    raw.includes('403')
  );
}

function isQuotaError(raw: string): boolean {
  return raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429');
}

function recordQuotaCooldown(model: string, raw: string): void {
  const match = raw.match(/"retryDelay"\s*:\s*"(\d+)s"/i);
  const retrySeconds = match ? Number(match[1]) : 600;
  const boundedMs = Math.max(60_000, Math.min(retrySeconds * 1000, 12 * 60 * 60 * 1000));
  modelCooldownUntil.set(model, Date.now() + boundedMs);
}

function isModelInCooldown(model: string): boolean {
  const until = modelCooldownUntil.get(model);
  if (!until) return false;
  if (Date.now() >= until) {
    modelCooldownUntil.delete(model);
    return false;
  }
  return true;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`UPSTREAM_TIMEOUT_${timeoutMs}MS`));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export interface OrionModelExecutionMeta {
  modelUsed: string;
  route: OrionModelRoute;
  fallbackUsed: boolean;
  fallbackReason?: string;
  latencyMs: number;
}

const MODEL_CATALOG_TTL_MS = 30 * 60 * 1_000;
let cachedAvailableModels: { expiresAt: number; ids: Set<string> } | null = null;

export function clearGeminiModelCatalogCache(): void {
  cachedAvailableModels = null;
}

async function resolveAvailableGeminiModels(apiKey?: string): Promise<Set<string> | null> {
  if (!apiKey || !apiKey.trim()) return null;
  if (cachedAvailableModels && cachedAvailableModels.expiresAt > Date.now()) {
    return cachedAvailableModels.ids;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1_200);
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey.trim())}&pageSize=100`,
      { signal: controller.signal, headers: { Accept: 'application/json' } },
    );
    if (!res.ok) return null;
    const payload = (await res.json()) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
    } | null;
    const ids = new Set<string>();
    for (const m of payload?.models || []) {
      if (!m?.name) continue;
      if (
        Array.isArray(m.supportedGenerationMethods) &&
        !m.supportedGenerationMethods.includes('generateContent')
      ) {
        continue;
      }
      ids.add(m.name.replace(/^models\//, ''));
    }
    if (ids.size === 0) return null;
    cachedAvailableModels = { expiresAt: Date.now() + MODEL_CATALOG_TTL_MS, ids };
    return ids;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function selectOrionModelRoute(params: {
  userText: string;
  mode?: string;
  webSearchTriggered?: boolean;
  hasGitHubContext?: boolean;
  hasTimeWindow?: boolean;
}): OrionModelRoute {
  const { userText, mode, webSearchTriggered, hasGitHubContext, hasTimeWindow } = params;
  if (webSearchTriggered || hasGitHubContext || hasTimeWindow) return 'thinking';
  if (mode === 'professor' || mode === 'grill_me') return 'thinking';
  const intent = classifyOrionIntent(userText);
  if (intent === 'ADVISORY_SUGGESTION') return 'thinking';
  if (
    /\b(brainstorm|arquitetura|trade-?off|estrategia|estratégia|ideia|ideias|recomenda|planeja\w*\s+minha\s+janela|roteiro)\b/i.test(
      userText,
    )
  ) {
    return 'thinking';
  }
  return 'fast';
}

export function resolveOrionModelCandidates(
  route: OrionModelRoute = 'fast',
  availableModels?: ReadonlySet<string> | null,
  options?: { tier?: 'deep' | 'balanced' },
): Array<{ model: string; thinkingLevel?: ThinkingLevel; thinkingBudget?: number; delayMs: number }> {
  const fastModel = getOrionFastModel();
  const thinkingModel = getOrionThinkingModel();
  // P7 balanced (65-85% budget) on thinking routes: run the thinking chain with MEDIUM
  // thinking instead of the full deep chain, matching the router's deep -> balanced downgrade.
  const balancedThinking = route === 'thinking' && options?.tier === 'balanced';
  const primaryLevel = (level: ThinkingLevel): ThinkingLevel =>
    balancedThinking ? ThinkingLevel.MEDIUM : level;
  const baseChain: Array<{
    model: string;
    thinkingLevel?: ThinkingLevel;
    thinkingBudget?: number;
    delayMs: number;
  }> =
    route === 'thinking'
      ? [
          { model: thinkingModel, thinkingLevel: primaryLevel(ThinkingLevel.LOW), delayMs: 200 },
          { model: fastModel, thinkingLevel: primaryLevel(ThinkingLevel.LOW), delayMs: 200 },
          { model: 'gemini-3.5-flash', thinkingLevel: primaryLevel(ThinkingLevel.LOW), delayMs: 200 },
          { model: 'gemini-3.8-flash', thinkingLevel: primaryLevel(ThinkingLevel.LOW), delayMs: 200 },
          { model: FALLBACK_MODEL, thinkingLevel: ThinkingLevel.MINIMAL, delayMs: 200 },
          { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, delayMs: 0 },
        ]
      : [
          { model: fastModel, thinkingLevel: ThinkingLevel.MINIMAL, delayMs: 150 },
          { model: 'gemini-3.5-flash', thinkingLevel: ThinkingLevel.LOW, delayMs: 150 },
          { model: FALLBACK_MODEL, thinkingLevel: ThinkingLevel.MINIMAL, delayMs: 200 },
          { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, delayMs: 200 },
          { model: thinkingModel, thinkingLevel: ThinkingLevel.MINIMAL, delayMs: 0 },
        ];

  const seen = new Set<string>();
  const deduped = baseChain.filter((entry) => {
    if (seen.has(entry.model)) return false;
    seen.add(entry.model);
    return true;
  });

  if (availableModels && availableModels.size > 0) {
    const validated = deduped.filter((entry) => availableModels.has(entry.model));
    if (validated.length > 0) return validated;
  }
  return deduped;
}

function summarizeModelErrorCode(raw: string): string {
  if (/API_KEY_INVALID|PERMISSION_DENIED|\b403\b/i.test(raw)) return '403 auth';
  if (/RESOURCE_EXHAUSTED|\b429\b/i.test(raw)) return '429 quota';
  if (/503|UNAVAILABLE|high demand/i.test(raw)) return '503 high demand';
  if (/\b404\b|NOT_FOUND|no longer available/i.test(raw)) return '404 unavailable';
  if (/MODEL_TIMEOUT|timeout/i.test(raw)) return 'timeout';
  if (/thinking/i.test(raw)) return '400 invalid thinkingConfig';
  if (/schema|nesting/i.test(raw)) return '400 schema';
  if (/INVALID_JSON_RESPONSE|EMPTY_MODEL_RESPONSE/i.test(raw)) return 'invalid JSON';
  if (/\b400\b|INVALID_ARGUMENT/i.test(raw)) return '400 invalid request';
  return '502 upstream';
}

export async function generateStructuredJsonWithTelemetry<T>(
  ai: GoogleGenAI,
  request: Omit<Parameters<GoogleGenAI['models']['generateContent']>[0], 'model'>,
  options?: { route?: OrionModelRoute; apiKey?: string; budgetTracker?: OrionBudgetTracker },
): Promise<{ data: T; telemetry: OrionModelExecutionMeta }> {
  const route = options?.route ?? 'fast';
  const budgetTracker = options?.budgetTracker;
  const desiredTier: ModelTier = route === 'thinking' ? 'deep' : 'fast';
  // R4-SEC-01 / P7-BYP-01: every structured AI call (plan, weekly diagnostic, legacy chat)
  // passes through the daily budget gate and records its token usage.
  const budgetTier: ModelTier | null = budgetTracker
    ? budgetTracker.getRecommendedTier(desiredTier)
    : null;
  // P7 balanced band (65-85%): only a thinking route can be downgraded to balanced.
  // The recorded tier must reflect the chain that is actually executed.
  const balancedStructured = route === 'thinking' && budgetTier === 'balanced';
  const candidateTier = balancedStructured ? 'balanced' : undefined;
  const executedTier: ModelTier =
    budgetTier === 'fallback'
      ? 'fallback'
      : budgetTier === 'balanced'
        ? (balancedStructured ? 'balanced' : desiredTier)
        : budgetTier ?? desiredTier;
  const fallbackModel = (process.env.ORION_FALLBACK_MODEL || FALLBACK_MODEL).trim() || FALLBACK_MODEL;
  const attemptTimeoutMs =
    route === 'thinking' ? THINKING_ATTEMPT_TIMEOUT_MS : FAST_ATTEMPT_TIMEOUT_MS;
  const startedAt = Date.now();
  const availableModels = await resolveAvailableGeminiModels(
    options?.apiKey || process.env.GEMINI_API_KEY,
  );
  const fullCandidates = resolveOrionModelCandidates(route, null, { tier: candidateTier });
  let candidates = resolveOrionModelCandidates(route, availableModels, { tier: candidateTier });
  if (budgetTier === 'fallback') {
    candidates = [{ model: fallbackModel, thinkingLevel: ThinkingLevel.MINIMAL, delayMs: 0 }];
  } else if (budgetTier === 'fast' && route === 'thinking') {
    candidates = resolveOrionModelCandidates('fast', availableModels);
    if (candidates.length === 0) {
      candidates = [{ model: getOrionFastModel(), thinkingLevel: ThinkingLevel.MINIMAL, delayMs: 0 }];
    }
  }
  const skippedPrimary =
    budgetTier !== 'fallback' &&
    budgetTier !== 'fast' &&
    fullCandidates.length > 0 &&
    candidates.length > 0 &&
    fullCandidates[0].model !== candidates[0].model
      ? `${fullCandidates[0].model} indisponível`
      : undefined;

  const recordStructuredUsage = (model: string, response: unknown): void => {
    if (!budgetTracker) return;
    const usage = (
      response as {
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          cachedContentTokenCount?: number;
        };
      } | null
    )?.usageMetadata;
    const effectiveTier: ModelTier =
      executedTier === 'fallback' ||
      model === fallbackModel ||
      model === FALLBACK_MODEL ||
      model === 'gemini-3.1-flash-lite'
        ? 'fallback'
        : executedTier;
    budgetTracker.recordUsage({
      model,
      tier: effectiveTier,
      promptTokens: usage?.promptTokenCount ?? 0,
      outputTokens: usage?.candidatesTokenCount ?? 0,
      cachedTokens: usage?.cachedContentTokenCount ?? 0,
    });
  };

  const activeCandidates = candidates.filter((c) => !isModelInCooldown(c.model));
  const attempts = activeCandidates.length > 0 ? activeCandidates : candidates;

  let lastError: unknown;
  let fallbackReason: string | undefined = skippedPrimary;
  for (let idx = 0; idx < attempts.length; idx++) {
    const { model, thinkingLevel, thinkingBudget, delayMs } = attempts[idx];
    if (isModelInCooldown(model) && idx < attempts.length - 1) {
      fallbackReason = `${model} em cooldown`;
      continue;
    }
    const thinkingConfig =
      typeof thinkingBudget === 'number'
        ? { thinkingBudget }
        : thinkingLevel !== undefined
          ? { thinkingLevel }
          : undefined;
    try {
      const response = await withTimeout(
        ai.models.generateContent({
          ...request,
          model,
          config: {
            ...request.config,
            ...(thinkingConfig ? { thinkingConfig } : {}),
          },
        }),
        attemptTimeoutMs,
      );
      recordStructuredUsage(model, response);
      return {
        data: parseJsonSafely<T>(response.text ?? ''),
        telemetry: {
          modelUsed: model,
          route,
          fallbackUsed: idx > 0 || Boolean(skippedPrimary),
          ...(fallbackReason ? { fallbackReason } : {}),
          latencyMs: Date.now() - startedAt,
        },
      };
    } catch (err) {
      lastError = err;
      const raw = err instanceof Error ? err.message : String(err);
      const safeRaw = sanitizeErrorForLog(raw);
      const shortCode = summarizeModelErrorCode(raw);
      console.warn(`[META AI attempt failed] route=${route} model=${model} code="${shortCode}" err=${safeRaw}`);

      // If thinkingConfig, schema complexity, or malformed/empty JSON failed, retry once cleanly
      // on the same model without thinkingConfig and without rigid responseSchema (JSON mode only).
      const shouldRetryRelaxedJson =
        !isAuthError(raw) &&
        !isQuotaError(raw) &&
        (/thinking|schema|nesting|invalid_argument|\b400\b|INVALID_JSON_RESPONSE|EMPTY_MODEL_RESPONSE/i.test(
          raw,
        ));
      if (shouldRetryRelaxedJson) {
        try {
          const relaxedConfig = { ...(request.config || {}) } as Record<string, unknown>;
          delete relaxedConfig.thinkingConfig;
          delete relaxedConfig.responseSchema;
          const fallbackResponse = await withTimeout(
            ai.models.generateContent({
              ...request,
              model,
              config: {
                ...relaxedConfig,
                responseMimeType: 'application/json',
              },
            }),
            attemptTimeoutMs,
          );
          recordStructuredUsage(model, fallbackResponse);
          return {
            data: parseJsonSafely<T>(fallbackResponse.text ?? ''),
            telemetry: {
              modelUsed: model,
              route,
              fallbackUsed: idx > 0 || Boolean(skippedPrimary),
              fallbackReason: `${model} json relaxado`,
              latencyMs: Date.now() - startedAt,
            },
          };
        } catch (innerErr) {
          lastError = innerErr;
          const innerSafe = sanitizeErrorForLog(
            innerErr instanceof Error ? innerErr.message : String(innerErr),
          );
          console.warn(
            `[META AI relaxed retry failed] route=${route} model=${model} err=${innerSafe}`,
          );
        }
      }
      fallbackReason = `${shortCode} (${model})`;
      if (isQuotaError(raw)) {
        recordQuotaCooldown(model, raw);
      } else if (/\b404\b|NOT_FOUND|no longer available/i.test(raw)) {
        modelCooldownUntil.set(model, Date.now() + 12 * 60 * 60 * 1_000);
      } else if (raw.includes('503') || raw.includes('UNAVAILABLE')) {
        modelCooldownUntil.set(model, Date.now() + 30_000);
      }
      const isLast = idx === attempts.length - 1;
      if (isLast || isAuthError(raw)) {
        console.error(`[META AI erro final] route=${route} model=${model} code="${shortCode}" err=${safeRaw}`);
        throw err;
      }
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
  throw lastError;
}

async function generateStructuredJsonWithRetry<T>(
  ai: GoogleGenAI,
  request: Omit<Parameters<GoogleGenAI['models']['generateContent']>[0], 'model'>,
  options?: { route?: OrionModelRoute; budgetTracker?: OrionBudgetTracker },
): Promise<T> {
  const { data } = await generateStructuredJsonWithTelemetry<T>(ai, request, options);
  return data;
}

function formatGeminiError(err: unknown): { status: number; message: string; errorCode: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED') || raw.includes('403')) {
    return {
      status: 403,
      errorCode: 'GEMINI_403_AUTH',
      message:
        'A chave da Gemini API não está autorizada ou é inválida. Verifique sua chave no painel Settings > Secrets do AI Studio.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      errorCode: 'GEMINI_429_QUOTA',
      message:
        'Limite temporário da Gemini API atingido. Aguarde alguns instantes ou verifique sua cota no painel Settings > Secrets.',
    };
  }
  if (raw.includes('503') || raw.includes('UNAVAILABLE') || raw.includes('high demand')) {
    return {
      status: 503,
      errorCode: 'GEMINI_503_HIGH_DEMAND',
      message:
        'Os servidores da Gemini IA estão com alta demanda neste instante. Aguarde alguns segundos e toque em tentar novamente — sua agenda continua salva.',
    };
  }
  if (/MODEL_TIMEOUT|timeout/i.test(raw)) {
    return {
      status: 504,
      errorCode: 'GEMINI_504_TIMEOUT',
      message:
        'A IA demorou mais que o esperado para responder. Toque em tentar novamente em alguns segundos — sua agenda continua salva.',
    };
  }
  if (/INVALID_JSON_RESPONSE|EMPTY_MODEL_RESPONSE/i.test(raw)) {
    return {
      status: 502,
      errorCode: 'GEMINI_502_INVALID_JSON',
      message:
        'A IA oscilou temporariamente. Toque em tentar novamente em alguns segundos — sua agenda continua salva normalmente.',
    };
  }
  if (/\b400\b|INVALID_ARGUMENT/i.test(raw)) {
    return {
      status: 502,
      errorCode: 'GEMINI_400_SCHEMA_OR_PARAM',
      message:
        'A IA oscilou temporariamente. Toque em tentar novamente em alguns segundos — sua agenda continua salva normalmente.',
    };
  }
  return {
    status: 502,
    errorCode: 'GEMINI_502_UPSTREAM',
    message:
      'A IA oscilou temporariamente. Toque em tentar novamente em alguns segundos — sua agenda continua salva normalmente.',
  };
}

// ============================================================================
// F04: CORS & Timing-Safe API Key Authentication Helpers
// ============================================================================

import {
  DEFAULT_CORS_ORIGINS,
  createCorsMiddleware,
  extractApiKeyFromRequest,
  getConfiguredApiKey,
  isAuthorizedCronTickRequest,
  isOriginAllowed,
  parseAllowedOrigins,
  sanitizeHostHeader as sanitizeHostHeaderWithPort,
  timingSafeKeyEquals,
} from './server/middleware/security';
import {
  OrionBudgetTracker,
  buildOrionBudgetFlatView,
  createPostgresOrionBudgetAdapter,
  type ModelTier,
} from './server/orion/budgetTracker';
import { getOrionRoutingPolicy } from './server/orion/router';
import {
  UnavailableOrionMemoryStore,
  createOrionMemoryStore,
  deriveOrionAccountId,
  type OrionMemoryKind,
  type OrionMemoryRecord,
  type OrionMemoryStore,
} from './server/orion/memoryStore';
import { createPostgresMcpDedupAdapter } from './server/mcp/dedup';
import {
  type AutomationRule,
  type AutomationRunRecord,
} from './server/proactivity/scheduler';
import {
  DurableAutomationExecutor,
  createPostgresAutomationPersistenceAdapter,
} from './server/proactivity/executor';
import { validateAutomationRulePayload } from './server/proactivity/validation';
import { createV3PostgresRepository } from './server/persistence/v3Schema';
import { evaluateOutboundWhatsAppGuard } from './server/integrations/whatsappSafety';
import {
  WhatsAppOutboundRateLimiter,
  resolveWhatsAppOutboundRateLimitFilePath,
} from './server/integrations/whatsappOutboundRateLimit';

export {
  DEFAULT_CORS_ORIGINS,
  createCorsMiddleware,
  extractApiKeyFromRequest,
  getConfiguredApiKey,
  isOriginAllowed,
  parseAllowedOrigins,
  timingSafeKeyEquals,
};

function sanitizeHostHeader(rawHost: string | undefined, fallbackPort: number = PORT): string {
  return sanitizeHostHeaderWithPort(rawHost, fallbackPort);
}

export function createApiAuthMiddleware(options?: {
  apiKey?: string;
  env?: NodeJS.ProcessEnv;
}): express.RequestHandler {
  return (req, res, next) => {
    if (req.method === 'OPTIONS') {
      next();
      return;
    }

    const normalizedPath = req.path.startsWith('/api/') ? req.path : `/api${req.path}`;
    if (
      req.method === 'GET' &&
      (normalizedPath === '/api/health' ||
        normalizedPath === '/api/auth/google/callback' ||
        normalizedPath === '/api/auth/session/config')
    ) {
      next();
      return;
    }

    const expected = (
      options?.apiKey !== undefined ? options.apiKey : getConfiguredApiKey(options?.env)
    ).trim();
    if (!expected) {
      if ((options?.env ?? process.env).NODE_ENV === 'production') {
        res.status(503).json({ error: 'Serviço temporariamente indisponível.' });
        return;
      }
      next();
      return;
    }

    const provided = extractApiKeyFromRequest(req);
    const isCronTickAuthorized = isAuthorizedCronTickRequest(req, options?.env ?? process.env);
    const isSignedOtaBundleRequest =
      req.method === 'GET' &&
      normalizedPath === '/api/ota/bundle' &&
      verifyOtaBundleSignature({
        channel: req.query.channel,
        asset: req.query.asset,
        expRaw: req.query.exp,
        sigRaw: req.query.sig,
        secret: expected,
      });

    if (!isCronTickAuthorized && !isSignedOtaBundleRequest && !timingSafeKeyEquals(expected, provided)) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="META API"');
      res.status(401).json({
        error:
          'Não autorizado. Configure sua chave pessoal da API (META_API_KEY) nas configurações do META.',
      });
      return;
    }

    next();
  };
}

// ============================================================================
// F06: OTA GitHub Release Proxy Helpers
// ============================================================================

export const OTA_ASSET_NAME_REGEX = /^meta-ota-[a-z0-9._-]+\.zip$/;
const DEFAULT_OTA_REPO = 'Guuh-dev/MetaFocoAppPessoal';
const SAFE_GITHUB_REPO_REGEX = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export function isValidOtaChannel(channel: unknown): channel is 'production' | 'preview' {
  return channel === 'production' || channel === 'preview';
}

export function isValidOtaAssetName(asset: unknown): asset is string {
  return (
    typeof asset === 'string' && OTA_ASSET_NAME_REGEX.test(asset) && !asset.includes('..')
  );
}

export function resolveOtaRepo(env: NodeJS.ProcessEnv = process.env): string {
  const custom = env.GITHUB_OTA_REPO?.trim();
  if (custom && SAFE_GITHUB_REPO_REGEX.test(custom)) {
    return custom;
  }
  return DEFAULT_OTA_REPO;
}

export function resolveOtaBaseUrl(
  req: Pick<express.Request, 'protocol' | 'headers'>,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const appUrl = env.APP_URL?.trim();
  if (appUrl && appUrl !== 'MY_APP_URL') {
    try {
      const parsed = new URL(appUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
      }
    } catch {
      // Fallback to sanitized request headers
    }
  }

  const forwardedProtoRaw = req.headers['x-forwarded-proto'];
  const forwardedProto = (
    Array.isArray(forwardedProtoRaw) ? forwardedProtoRaw[0] : String(forwardedProtoRaw || '')
  )
    .split(',')[0]
    .trim()
    .toLowerCase();
  const proto =
    forwardedProto === 'https' || forwardedProto === 'http'
      ? forwardedProto
      : req.protocol === 'https'
        ? 'https'
        : 'http';

  const forwardedHostRaw = req.headers['x-forwarded-host'];
  const hostHeaderRaw = req.headers.host;
  const rawHost = Array.isArray(forwardedHostRaw)
    ? forwardedHostRaw[0]
    : forwardedHostRaw || (Array.isArray(hostHeaderRaw) ? hostHeaderRaw[0] : hostHeaderRaw);
  const safeHost = sanitizeHostHeader(rawHost, Number(env.PORT || PORT));

  return `${proto}://${safeHost}`;
}

const OTA_DOWNLOAD_TOKEN_TTL_MS = 10 * 60 * 1000;
const OTA_HMAC_DOMAIN = 'meta-ota-bundle-v1';

export function signOtaBundleParams(params: {
  channel: 'production' | 'preview';
  asset: string;
  expiresAtMs: number;
  secret: string;
}): string {
  const payload = `${OTA_HMAC_DOMAIN}:${params.channel}:${params.asset}:${params.expiresAtMs}`;
  return crypto.createHmac('sha256', params.secret).update(payload, 'utf8').digest('hex');
}

export function verifyOtaBundleSignature(params: {
  channel: unknown;
  asset: unknown;
  expRaw: unknown;
  sigRaw: unknown;
  secret: string;
  nowMs?: number;
}): boolean {
  if (!params.secret) return false;
  if (!isValidOtaChannel(params.channel) || !isValidOtaAssetName(params.asset)) return false;

  const expStr = typeof params.expRaw === 'string' ? params.expRaw.trim() : '';
  const sigStr = typeof params.sigRaw === 'string' ? params.sigRaw.trim().toLowerCase() : '';
  if (!/^\d{10,16}$/.test(expStr) || !/^[a-f0-9]{64}$/.test(sigStr)) {
    return false;
  }

  const expiresAtMs = Number(expStr);
  const now = params.nowMs ?? Date.now();
  if (!Number.isFinite(expiresAtMs) || expiresAtMs < now) {
    return false;
  }

  const expectedSig = signOtaBundleParams({
    channel: params.channel,
    asset: params.asset,
    expiresAtMs,
    secret: params.secret,
  });
  return timingSafeKeyEquals(expectedSig, sigStr);
}

export function rewriteOtaManifestDownloadUrl(
  manifest: Record<string, unknown>,
  channel: 'production' | 'preview',
  baseUrl: string,
  options?: { signingSecret?: string; expiresAtMs?: number },
): Record<string, unknown> {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const signingSecret = options?.signingSecret?.trim() || '';
  const expiresAtMs = options?.expiresAtMs ?? Date.now() + OTA_DOWNLOAD_TOKEN_TTL_MS;

  const buildProxyUrl = (assetName: string) => {
    const unsigned = `${cleanBase}/api/ota/bundle?channel=${encodeURIComponent(channel)}&asset=${encodeURIComponent(assetName)}`;
    if (!signingSecret) return unsigned;
    const sig = signOtaBundleParams({
      channel,
      asset: assetName,
      expiresAtMs,
      secret: signingSecret,
    });
    return `${unsigned}&exp=${encodeURIComponent(String(expiresAtMs))}&sig=${encodeURIComponent(sig)}`;
  };

  const next: Record<string, unknown> = { ...manifest };
  if (isValidOtaAssetName(manifest.assetName)) {
    next.downloadUrl = buildProxyUrl(manifest.assetName);
  }
  if (Array.isArray(manifest.history)) {
    next.history = manifest.history.map((entry) => {
      if (entry && typeof entry === 'object') {
        const rec = entry as Record<string, unknown>;
        if (isValidOtaAssetName(rec.assetName)) {
          return { ...rec, downloadUrl: buildProxyUrl(rec.assetName) };
        }
      }
      return entry;
    });
  }
  return next;
}

function isAllowedGitHubReleaseAssetUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'https:' &&
      !parsed.username &&
      !parsed.password &&
      (parsed.origin === 'https://api.github.com' || parsed.origin === 'https://github.com')
    );
  } catch {
    return false;
  }
}

async function fetchGitHubReleaseAsset(params: {
  repo: string;
  tag: string;
  assetName: string;
  token: string;
  fetchImpl: typeof fetch;
}): Promise<{ ok: true; response: Response } | { ok: false; status: number; error: string }> {
  const { repo, tag, assetName, token, fetchImpl } = params;
  const userAgent = `META-Backend/${META_APP_VERSION}`;

  try {
    if (token) {
      const releaseRes = await fetchImpl(
        `https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': userAgent,
          },
          signal: AbortSignal.timeout(15_000),
        },
      );

      if (releaseRes.status === 404) {
        return { ok: false, status: 404, error: `Release OTA "${tag}" não encontrada.` };
      }
      if (!releaseRes.ok) {
        return {
          ok: false,
          status: 502,
          error: `Falha ao consultar GitHub Releases (${releaseRes.status}).`,
        };
      }

      const releaseData = (await releaseRes.json().catch(() => null)) as {
        assets?: Array<{ name?: string; url?: string }>;
      } | null;
      const asset = Array.isArray(releaseData?.assets)
        ? releaseData.assets.find((a) => a?.name === assetName && typeof a?.url === 'string')
        : undefined;

      if (!asset?.url) {
        return { ok: false, status: 404, error: `Asset OTA "${assetName}" não encontrado.` };
      }

      // R4-SEC-19: never send the GitHub Bearer token to an asset URL outside GitHub.
      if (!isAllowedGitHubReleaseAssetUrl(asset.url)) {
        return { ok: false, status: 502, error: 'URL de asset OTA retornada pelo GitHub é inválida.' };
      }

      const assetRes = await fetchImpl(asset.url, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/octet-stream',
          'User-Agent': userAgent,
        },
        signal: AbortSignal.timeout(30_000),
      });

      if (assetRes.status === 404) {
        return { ok: false, status: 404, error: `Asset OTA "${assetName}" não encontrado.` };
      }
      if (!assetRes.ok) {
        return {
          ok: false,
          status: 502,
          error: `Falha ao baixar asset OTA do GitHub (${assetRes.status}).`,
        };
      }

      return { ok: true, response: assetRes };
    }

    const publicUrl = `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(assetName)}`;
    const publicRes = await fetchImpl(publicUrl, {
      headers: {
        'User-Agent': userAgent,
      },
      signal: AbortSignal.timeout(30_000),
    });

    if (publicRes.status === 404) {
      return { ok: false, status: 404, error: `Asset OTA "${assetName}" não encontrado.` };
    }
    if (!publicRes.ok) {
      return {
        ok: false,
        status: 502,
        error: `Falha ao buscar OTA público no GitHub (${publicRes.status}).`,
      };
    }

    return { ok: true, response: publicRes };
  } catch {
    return {
      ok: false,
      status: 502,
      error: 'Erro de conexão ao consultar atualizações OTA no GitHub.',
    };
  }
}

// ============================================================================
// F07: Mobile/Native PKCE Google OAuth Bridge
// ============================================================================

export const GOOGLE_NATIVE_CALLBACK_URI = 'app.metafoco.android://auth/callback';
export const GOOGLE_OAUTH_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.send',
] as const;

const GOOGLE_OAUTH_STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const GOOGLE_OAUTH_HANDOFF_TTL_MS = 60 * 1000; // 60 seconds
const GOOGLE_OAUTH_MAX_PENDING = 500;

export interface GoogleOAuthUserClaims {
  email?: string;
  name?: string;
  picture?: string;
}

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  appUrl: string;
  configured: boolean;
}

export interface GoogleOAuthBridgeDeps {
  env?: NodeJS.ProcessEnv;
  getConfig?: () => GoogleOAuthConfig;
  fetchFn?: typeof fetch;
  nowFn?: () => number;
}

export function escapeHtml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function createPkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

export function decodeJwtPayloadClaims(idToken?: string): GoogleOAuthUserClaims | undefined {
  if (typeof idToken !== 'string') return undefined;
  const parts = idToken.split('.');
  if (parts.length !== 3 || !parts[1]) return undefined;
  try {
    const json = Buffer.from(parts[1], 'base64url').toString('utf8');
    const parsed = JSON.parse(json) as Record<string, unknown>;
    const claims: GoogleOAuthUserClaims = {};
    if (typeof parsed.email === 'string' && parsed.email.trim()) {
      claims.email = parsed.email.trim();
    }
    if (typeof parsed.name === 'string' && parsed.name.trim()) {
      claims.name = parsed.name.trim();
    }
    if (typeof parsed.picture === 'string' && parsed.picture.trim()) {
      claims.picture = parsed.picture.trim();
    }
    return Object.keys(claims).length > 0 ? claims : undefined;
  } catch {
    return undefined;
  }
}

export function loadDefaultGoogleOAuthClientId(): string {
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf-8');
    const parsed = JSON.parse(raw) as { oAuthClientId?: unknown };
    return typeof parsed?.oAuthClientId === 'string' ? parsed.oAuthClientId.trim() : '';
  } catch {
    return '';
  }
}

function cleanPlaceholderEnv(raw: string | undefined, placeholder: string): string {
  const trimmed = raw?.trim() || '';
  if (!trimmed || trimmed === placeholder) return '';
  return trimmed;
}

export function getGoogleOAuthConfig(env: NodeJS.ProcessEnv = process.env): GoogleOAuthConfig {
  const clientId =
    cleanPlaceholderEnv(env.GOOGLE_OAUTH_CLIENT_ID, 'MY_GOOGLE_OAUTH_CLIENT_ID') ||
    loadDefaultGoogleOAuthClientId();
  const clientSecret = cleanPlaceholderEnv(
    env.GOOGLE_OAUTH_CLIENT_SECRET,
    'MY_GOOGLE_OAUTH_CLIENT_SECRET',
  );
  const appUrl = cleanPlaceholderEnv(env.APP_URL, 'MY_APP_URL');
  return {
    clientId,
    clientSecret,
    appUrl,
    configured: Boolean(clientId && clientSecret),
  };
}

export const resolveGoogleOAuthConfig = getGoogleOAuthConfig;

export function resolveGoogleOAuthRedirectUri(
  req: Pick<express.Request, 'protocol' | 'headers'>,
  appUrlOverride?: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const effectiveEnv: NodeJS.ProcessEnv =
    appUrlOverride !== undefined ? { ...env, APP_URL: appUrlOverride } : env;
  return `${resolveOtaBaseUrl(req, effectiveEnv)}/api/auth/google/callback`;
}

function renderOAuthCallbackPage(params: {
  title: string;
  message: string;
  nonce: string;
  deepLink?: string;
  autoRedirect?: boolean;
  buttonLabel?: string;
}): string {
  const safeTitle = escapeHtml(params.title);
  const safeMessage = escapeHtml(params.message);
  const safeButtonLabel = escapeHtml(params.buttonLabel || 'Voltar para o META');
  const safeDeepLink = params.deepLink ? escapeHtml(params.deepLink) : '';
  const metaRefresh =
    params.autoRedirect && safeDeepLink
      ? `<meta http-equiv="refresh" content="0;url=${safeDeepLink}" />`
      : '';
  const redirectScript =
    params.autoRedirect && params.deepLink
      ? `<script nonce="${escapeHtml(params.nonce)}">window.location.replace(${JSON.stringify(params.deepLink).replace(/</g, '\\u003c')});</script>`
      : '';
  const actionButton = safeDeepLink
    ? `<a class="btn" href="${safeDeepLink}">${safeButtonLabel}</a>`
    : '';

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="referrer" content="no-referrer" />
  ${metaRefresh}
  <title>${safeTitle} — META</title>
  <style>
    body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #111312; color: #F5F3EE; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; padding: 24px; box-sizing: border-box; }
    .card { width: 100%; max-width: 400px; background: #1A1D1B; border: 1px solid #2A302C; border-radius: 24px; padding: 28px 24px; text-align: center; }
    h1 { font-size: 20px; margin: 0 0 10px; font-weight: 600; }
    p { font-size: 14px; line-height: 1.5; color: #B4BDB7; margin: 0 0 22px; }
    .btn { display: inline-flex; align-items: center; justify-content: center; width: 100%; min-height: 48px; border-radius: 999px; background: #5EEAD4; color: #0B1412; font-weight: 600; font-size: 15px; text-decoration: none; }
  </style>
</head>
<body>
  <main class="card">
    <h1>${safeTitle}</h1>
    <p>${safeMessage}</p>
    ${actionButton}
  </main>
  ${redirectScript}
</body>
</html>`;
}

export function createGoogleOAuthBridge(deps: GoogleOAuthBridgeDeps = {}) {
  const env = deps.env ?? process.env;
  const getConfig = deps.getConfig ?? (() => getGoogleOAuthConfig(env));
  const fetchFn = deps.fetchFn ?? fetch;
  const nowFn = deps.nowFn ?? (() => Date.now());
  const ephemeralBootSecret = crypto.randomBytes(32).toString('hex');

  const pendingStates = new Map<
    string,
    { codeVerifier: string; redirectUri: string; createdAt: number; expiresAt: number }
  >();
  const pendingHandoffs = new Map<
    string,
    {
      accessToken: string;
      refreshToken?: string;
      idToken?: string;
      expiresIn?: number;
      user?: GoogleOAuthUserClaims;
      createdAt: number;
      expiresAt: number;
    }
  >();

  const getSealKey = (): Buffer => {
    const cfg = getConfig();
    const secretMaterial =
      cleanPlaceholderEnv(env.GOOGLE_OAUTH_SESSION_SECRET, 'MY_GOOGLE_OAUTH_SESSION_SECRET') ||
      cfg.clientSecret ||
      ephemeralBootSecret;
    return crypto
      .createHash('sha256')
      .update(`meta-google-session-v1:${secretMaterial}`)
      .digest();
  };

  const sealSessionHandle = (payload: { rt: string; user?: GoogleOAuthUserClaims }): string => {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', getSealKey(), iv);
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(payload), 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return `meta-grt-v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${ciphertext.toString('base64url')}`;
  };

  const unsealSessionHandle = (
    raw: string,
  ): { rt: string; user?: GoogleOAuthUserClaims } | null => {
    if (typeof raw !== 'string') return null;
    const parts = raw.trim().split('.');
    if (parts.length !== 4 || parts[0] !== 'meta-grt-v1') return null;
    try {
      const iv = Buffer.from(parts[1], 'base64url');
      const tag = Buffer.from(parts[2], 'base64url');
      const ciphertext = Buffer.from(parts[3], 'base64url');
      if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) return null;
      const decipher = crypto.createDecipheriv('aes-256-gcm', getSealKey(), iv);
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
      const parsed = JSON.parse(plain) as { rt?: unknown; user?: GoogleOAuthUserClaims };
      if (typeof parsed?.rt !== 'string' || !parsed.rt.trim()) return null;
      return {
        rt: parsed.rt.trim(),
        user: parsed.user && typeof parsed.user === 'object' ? parsed.user : undefined,
      };
    } catch {
      return null;
    }
  };

  const sweepExpired = <T extends { expiresAt: number }>(map: Map<string, T>, now: number) => {
    for (const [k, v] of map.entries()) {
      if (v.expiresAt <= now) {
        map.delete(k);
      }
    }
  };

  const putBounded = <T extends { expiresAt: number }>(
    map: Map<string, T>,
    key: string,
    value: T,
    now: number,
  ) => {
    sweepExpired(map, now);
    while (map.size >= GOOGLE_OAUTH_MAX_PENDING) {
      const oldestKey = map.keys().next().value;
      if (oldestKey === undefined) break;
      map.delete(oldestKey);
    }
    map.set(key, value);
  };

  const applyCallbackSecurityHeaders = (res: express.Response): string => {
    const nonce = crypto.randomBytes(16).toString('base64');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'`,
    );
    return nonce;
  };

  const handleStart: express.RequestHandler = (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const cfg = getConfig();
    if (!cfg.configured) {
      res.status(503).json({
        error:
          'Login Google via servidor não configurado. Configure GOOGLE_OAUTH_CLIENT_SECRET e APP_URL no backend do META.',
        code: 'GOOGLE_OAUTH_NOT_CONFIGURED',
      });
      return;
    }

    const now = nowFn();
    const state = crypto.randomBytes(32).toString('base64url');
    const { codeVerifier, codeChallenge } = createPkcePair();
    const redirectUri = resolveGoogleOAuthRedirectUri(req, cfg.appUrl, env);

    putBounded(
      pendingStates,
      state,
      {
        codeVerifier,
        redirectUri,
        createdAt: now,
        expiresAt: now + GOOGLE_OAUTH_STATE_TTL_MS,
      },
      now,
    );

    const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authUrl.searchParams.set('client_id', cfg.clientId);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('scope', GOOGLE_OAUTH_SCOPES.join(' '));
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('code_challenge', codeChallenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
    authUrl.searchParams.set('access_type', 'offline');
    authUrl.searchParams.set('prompt', 'select_account consent');

    res.status(200).json({ authUrl: authUrl.toString(), state });
  };

  const handleCallback: express.RequestHandler = async (req, res) => {
    const nonce = applyCallbackSecurityHeaders(res);
    const now = nowFn();

    const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
    const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
    const oauthError = typeof req.query.error === 'string' ? req.query.error.trim() : '';
    const oauthErrorDesc =
      typeof req.query.error_description === 'string' ? req.query.error_description.trim() : '';

    sweepExpired(pendingStates, now);

    // Atomic single-use state consume BEFORE any await
    const pending = state ? pendingStates.get(state) : undefined;
    if (state) {
      pendingStates.delete(state);
    }

    if (!pending || now >= pending.expiresAt) {
      const detail = oauthError
        ? `Erro retornado (${oauthError}). Sessão de login inválida ou expirada. Volte ao app META e tente novamente.`
        : 'Sessão de autenticação inválida ou expirada. Volte ao app META e tente conectar novamente.';
      res.status(400).send(
        renderOAuthCallbackPage({
          title: 'Sessão expirada',
          message: detail,
          nonce,
        }),
      );
      return;
    }

    if (oauthError) {
      const safeCode = /^[a-zA-Z0-9_-]{1,64}$/.test(oauthError) ? oauthError : 'oauth_error';
      const returnLink = `${GOOGLE_NATIVE_CALLBACK_URI}?error=${encodeURIComponent(safeCode)}`;
      const msg = oauthErrorDesc
        ? `O Google recusou a autorização (${oauthError}: ${oauthErrorDesc}).`
        : `O Google recusou ou cancelou a autorização (${oauthError}).`;
      res.status(400).send(
        renderOAuthCallbackPage({
          title: 'Login não concluído',
          message: msg,
          nonce,
          deepLink: returnLink,
          autoRedirect: false,
        }),
      );
      return;
    }

    if (!code) {
      res.status(400).send(
        renderOAuthCallbackPage({
          title: 'Código ausente',
          message: 'Código de autorização ausente na resposta do Google. Tente novamente pelo app META.',
          nonce,
        }),
      );
      return;
    }

    const cfg = getConfig();
    if (!cfg.configured) {
      res.status(503).send(
        renderOAuthCallbackPage({
          title: 'Serviço não configurado',
          message: 'Login Google via servidor não configurado neste backend.',
          nonce,
        }),
      );
      return;
    }

    try {
      const tokenBody = new URLSearchParams({
        code,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        redirect_uri: pending.redirectUri,
        code_verifier: pending.codeVerifier,
        grant_type: 'authorization_code',
      });

      const tokenRes = await fetchFn('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: tokenBody.toString(),
        signal: AbortSignal.timeout(15_000),
      });

      const tokenData = (await tokenRes.json().catch(() => null)) as {
        access_token?: string;
        refresh_token?: string;
        id_token?: string;
        expires_in?: number;
        error?: string;
        error_description?: string;
      } | null;

      if (!tokenRes.ok || typeof tokenData?.access_token !== 'string' || !tokenData.access_token) {
        const failureCode = tokenData?.error || String(tokenRes.status);
        console.error(formatStructuredLog('error', 'google_oauth_exchange_failed', { status: tokenRes.status }));
        const status = tokenRes.status === 400 ? 400 : 502;
        res.status(status).send(
          renderOAuthCallbackPage({
            title: 'Falha ao concluir login',
            message: `Não foi possível trocar o código de autorização com o Google (${failureCode}). Volte ao META e tente novamente.`,
            nonce,
          }),
        );
        return;
      }

      let user = decodeJwtPayloadClaims(tokenData.id_token);
      if (!user?.email) {
        try {
          const infoRes = await fetchFn('https://www.googleapis.com/oauth2/v3/userinfo', {
            headers: { Authorization: `Bearer ${tokenData.access_token}` },
            signal: AbortSignal.timeout(5_000),
          });
          if (infoRes.ok) {
            const info = (await infoRes.json().catch(() => null)) as {
              email?: string;
              name?: string;
              picture?: string;
            } | null;
            if (info) {
              user = {
                ...(user || {}),
                ...(typeof info.email === 'string' && info.email.trim()
                  ? { email: info.email.trim() }
                  : {}),
                ...(typeof info.name === 'string' && info.name.trim()
                  ? { name: info.name.trim() }
                  : {}),
                ...(typeof info.picture === 'string' && info.picture.trim()
                  ? { picture: info.picture.trim() }
                  : {}),
              };
            }
          }
        } catch {
          // Non-fatal; proceed with available claims
        }
      }

      const handoff = crypto.randomBytes(32).toString('base64url');
      const handoffNow = nowFn();
      putBounded(
        pendingHandoffs,
        handoff,
        {
          accessToken: tokenData.access_token,
          refreshToken:
            typeof tokenData.refresh_token === 'string' && tokenData.refresh_token.trim()
              ? tokenData.refresh_token.trim()
              : undefined,
          idToken: typeof tokenData.id_token === 'string' ? tokenData.id_token : undefined,
          expiresIn: typeof tokenData.expires_in === 'number' ? tokenData.expires_in : undefined,
          user: user && Object.keys(user).length > 0 ? user : undefined,
          createdAt: handoffNow,
          expiresAt: handoffNow + GOOGLE_OAUTH_HANDOFF_TTL_MS,
        },
        handoffNow,
      );

      const deepLink = `app.metafoco.android://auth/callback?handoff=${encodeURIComponent(handoff)}`;
      res.status(200).send(
        renderOAuthCallbackPage({
          title: 'Conta conectada',
          message: 'Retornando ao app META automaticamente. Se não abrir sozinho, toque no botão abaixo.',
          nonce,
          deepLink,
          autoRedirect: true,
          buttonLabel: 'Voltar para o META',
        }),
      );
    } catch {
      res.status(502).send(
        renderOAuthCallbackPage({
          title: 'Erro de conexão',
          message: 'Não foi possível comunicar com o Google para finalizar o login. Volte ao app META e tente novamente.',
          nonce,
        }),
      );
    }
  };

  const handleExchange: express.RequestHandler = (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const handoff = typeof req.body?.handoff === 'string' ? req.body.handoff.trim() : '';
    if (!handoff || !/^[A-Za-z0-9_-]{16,256}$/.test(handoff)) {
      res.status(400).json({ error: 'Código de troca (handoff) ausente ou inválido.' });
      return;
    }

    const now = nowFn();
    sweepExpired(pendingHandoffs, now);

    const entry = pendingHandoffs.get(handoff);
    pendingHandoffs.delete(handoff);

    if (!entry || now >= entry.expiresAt) {
      res.status(401).json({
        error: 'Código de autenticação inválido, expirado ou já utilizado. Tente novamente.',
      });
      return;
    }

    const sessionHandle = entry.refreshToken
      ? sealSessionHandle({ rt: entry.refreshToken, user: entry.user })
      : undefined;

    res.status(200).json({
      accessToken: entry.accessToken,
      ...(entry.idToken ? { idToken: entry.idToken } : {}),
      ...(typeof entry.expiresIn === 'number' ? { expiresIn: entry.expiresIn } : {}),
      ...(entry.user ? { user: entry.user } : {}),
      ...(sessionHandle ? { sessionHandle } : {}),
    });
  };

  const handleRefresh: express.RequestHandler = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const cfg = getConfig();
    if (!cfg.configured) {
      res.status(503).json({
        error: 'Renovação de sessão Google não configurada neste servidor.',
        code: 'GOOGLE_OAUTH_NOT_CONFIGURED',
      });
      return;
    }

    const sessionHandle =
      typeof req.body?.sessionHandle === 'string' ? req.body.sessionHandle.trim() : '';
    const unsealed = unsealSessionHandle(sessionHandle);
    if (!unsealed) {
      res.status(401).json({
        error: 'Sessão Google expirada ou inválida. Conecte sua conta novamente.',
        code: 'INVALID_SESSION_HANDLE',
      });
      return;
    }

    try {
      const refreshBody = new URLSearchParams({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        refresh_token: unsealed.rt,
        grant_type: 'refresh_token',
      });

      const tokenRes = await fetchFn('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: refreshBody.toString(),
        signal: AbortSignal.timeout(15_000),
      });

      const tokenData = (await tokenRes.json().catch(() => null)) as {
        access_token?: string;
        refresh_token?: string;
        id_token?: string;
        expires_in?: number;
        error?: string;
      } | null;

      if (!tokenRes.ok || typeof tokenData?.access_token !== 'string' || !tokenData.access_token) {
        if (tokenRes.status === 400 || tokenRes.status === 401) {
          res.status(401).json({
            error: 'A autorização da sua conta Google expirou ou foi revogada. Conecte novamente.',
            code: 'REFRESH_REVOKED',
          });
          return;
        }
        res.status(502).json({
          error: 'Não foi possível renovar sua sessão Google agora.',
          code: 'REFRESH_UPSTREAM_ERROR',
        });
        return;
      }

      const decodedUser = decodeJwtPayloadClaims(tokenData.id_token);
      const mergedUser =
        decodedUser || unsealed.user
          ? { ...(unsealed.user || {}), ...(decodedUser || {}) }
          : undefined;
      const rotatedRefreshToken =
        typeof tokenData.refresh_token === 'string' && tokenData.refresh_token.trim()
          ? tokenData.refresh_token.trim()
          : undefined;
      const nextSessionHandle = rotatedRefreshToken
        ? sealSessionHandle({ rt: rotatedRefreshToken, user: mergedUser })
        : undefined;

      res.status(200).json({
        accessToken: tokenData.access_token,
        ...(typeof tokenData.id_token === 'string' ? { idToken: tokenData.id_token } : {}),
        ...(typeof tokenData.expires_in === 'number' ? { expiresIn: tokenData.expires_in } : {}),
        ...(mergedUser ? { user: mergedUser } : {}),
        ...(nextSessionHandle ? { sessionHandle: nextSessionHandle } : {}),
      });
    } catch {
      res.status(502).json({
        error: 'Erro de comunicação ao renovar sua sessão Google.',
        code: 'REFRESH_NETWORK_ERROR',
      });
    }
  };

  const mintAccessTokenFromHandle = async (sessionHandle: string): Promise<string | null> => {
    const cfg = getConfig();
    if (!cfg.configured || !sessionHandle) return null;
    const unsealed = unsealSessionHandle(sessionHandle);
    if (!unsealed) return null;
    try {
      const refreshBody = new URLSearchParams({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        refresh_token: unsealed.rt,
        grant_type: 'refresh_token',
      });
      const tokenRes = await fetchFn('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: refreshBody.toString(),
        signal: AbortSignal.timeout(12_000),
      });
      const tokenData = (await tokenRes.json().catch(() => null)) as {
        access_token?: string;
      } | null;
      return tokenRes.ok && typeof tokenData?.access_token === 'string' && tokenData.access_token
        ? tokenData.access_token
        : null;
    } catch {
      return null;
    }
  };

  return {
    handleStart,
    handleCallback,
    handleExchange,
    handleRefresh,
    mintAccessTokenFromHandle,
  };
}

export interface CreateMetaAppOptions {
  env?: NodeJS.ProcessEnv;
  enableViteDev?: boolean;
  restoreWhatsApp?: boolean;
  fetchImpl?: typeof fetch;
  nowFn?: () => number;
  mcpDataDir?: string;
  mcpInMemory?: boolean;
  mcpDatabaseUrl?: string;
  mcpPgPool?: PgPoolLike;
  v3DatabaseUrl?: string;
  v3PgPool?: PgPoolLike;
  mcpApprovalTtlMs?: number;
  ownerSessionStore?: OwnerSessionStore;
  verifyOwnerIdentity?: VerifyOwnerIdentity;
  orionMemoryStore?: OrionMemoryStore;
}

type OrionMemoryLayer = 'semantic' | 'episodic' | 'procedural';

const ORION_MEMORY_LAYERS: readonly OrionMemoryLayer[] = ['semantic', 'episodic', 'procedural'];
const ORION_MEMORY_CATEGORIES = new Set(['rotina', 'objetivo', 'preferencia', 'estudo', 'restricao']);
const ORION_LAYER_KINDS: Record<OrionMemoryLayer, readonly OrionMemoryKind[]> = {
  semantic: ['fact', 'preference', 'decision'],
  episodic: ['event'],
  procedural: ['note'],
};

function orionMemoryLayerForKind(kind: OrionMemoryKind): OrionMemoryLayer {
  if (kind === 'event') return 'episodic';
  if (kind === 'note') return 'procedural';
  return 'semantic';
}

function orionMemoryCategoryForRecord(record: OrionMemoryRecord): string {
  const fromMetadata = record.metadata?.category;
  if (typeof fromMetadata === 'string' && ORION_MEMORY_CATEGORIES.has(fromMetadata)) {
    return fromMetadata;
  }
  if (record.kind === 'preference') return 'preferencia';
  if (record.kind === 'decision') return 'objetivo';
  if (record.kind === 'event') return 'rotina';
  if (record.kind === 'note') return 'estudo';
  return 'rotina';
}

/**
 * Whitelisted DTO for the read-only memory API: never exposes embeddings, raw metadata,
 * account scopes, or provider internals.
 */
function toOrionMemoryDto(record: OrionMemoryRecord, relevanceScore?: number) {
  return {
    id: record.id,
    content: record.content,
    category: orionMemoryCategoryForRecord(record),
    layer: orionMemoryLayerForKind(record.kind),
    projectId: record.projectId,
    source: record.source === 'usuario' ? 'usuario' : 'orion',
    ...(typeof relevanceScore === 'number' && Number.isFinite(relevanceScore)
      ? { relevanceScore: Math.min(1, Math.max(0, Number(relevanceScore.toFixed(4)))) }
      : {}),
    contradictionDetected:
      record.status === 'superseded' || record.metadata?.contradictionDetected === true,
    supersededBy: record.supersededBy,
    createdAt: new Date(record.createdAtMs).toISOString(),
    updatedAt: new Date(record.updatedAtMs).toISOString(),
  };
}

/**
 * Resolves the Express `trust proxy` setting for owner_session deployments.
 * - `META_OWNER_TRUST_PROXY_IPS` (comma-separated proxy IPs) always takes precedence when set.
 * - Otherwise `META_OWNER_TRUST_PROXY_HOPS` is accepted only as a strict integer in 1..3
 *   (Render terminates TLS in front of the app, so trusting one hop is the usual setup).
 * - Any invalid value fails closed: no forwarding headers are trusted.
 */
export function resolveTrustProxySetting(
  env: NodeJS.ProcessEnv,
): string[] | number | null {
  if (env.META_AUTH_MODE !== 'owner_session') return null;

  const rawIps = (env.META_OWNER_TRUST_PROXY_IPS || '').trim();
  if (rawIps) {
    const proxies = rawIps.split(',').map((ip) => ip.trim());
    return proxies.length > 0 && proxies.every((ip) => isIP(ip)) ? proxies : null;
  }

  const rawHops = (env.META_OWNER_TRUST_PROXY_HOPS || '').trim();
  if (/^[1-3]$/.test(rawHops)) return Number(rawHops);
  return null;
}

export async function createMetaApp(options: CreateMetaAppOptions = {}): Promise<express.Express> {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;

  const app = express();
  // Trust forwarding headers only from explicitly configured proxy IPs or a bounded hop count.
  const trustProxy = resolveTrustProxySetting(env);
  if (trustProxy !== null) app.set('trust proxy', trustProxy);
  // R4-SEC-14: defensive headers for every response, including the main HTML shell.
  const mainHtmlContentSecurityPolicy = buildMainHtmlContentSecurityPolicy(env);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', mainHtmlContentSecurityPolicy);
    next();
  });
  app.use(express.json({ limit: '1mb' }));
  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.too.large') {
      res.status(413).json({ error: 'Payload excede o limite máximo de 1MB.' });
      return;
    }
    if (err instanceof SyntaxError) {
      res.status(400).json({ error: 'JSON inválido no corpo da requisição.' });
      return;
    }
    next(err);
  });

  app.use('/api', (req, res, next) => {
    const startedNs = process.hrtime.bigint();
    const incomingId =
      typeof req.headers['x-request-id'] === 'string'
        ? req.headers['x-request-id'].trim().replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 64)
        : '';
    const requestId = incomingId || crypto.randomUUID();
    res.setHeader('X-Request-Id', requestId);
    const origWriteHead = res.writeHead.bind(res);
    res.writeHead = ((...args: Parameters<typeof res.writeHead>) => {
      if (!res.headersSent) {
        const elapsedMs = Number(process.hrtime.bigint() - startedNs) / 1_000_000;
        res.setHeader('X-Response-Time-Ms', elapsedMs.toFixed(1));
      }
      return origWriteHead(...args);
    }) as typeof res.writeHead;
    next();
  });

  // Mount CORS BEFORE API key authentication so OPTIONS preflights succeed cleanly
  app.use('/api', createCorsMiddleware({ env }));
  app.use('/api', env.META_AUTH_MODE === 'owner_session'
    ? createOwnerSessionMiddleware({ env, store: options.ownerSessionStore, verify: options.verifyOwnerIdentity })
    : createApiAuthMiddleware({ env }));

  let mcpStorageMode: string = options.mcpInMemory ? 'memory' : 'file';
  let v3StorageMode: 'postgres' | 'memory' = 'memory';

  // P2: Initialize Neon/PostgreSQL V3 operational repository (budget, MCP dedup, proactivity)
  // Without creating conflicting sources of truth with Firestore/IndexedDB user productivity state.
  const v3Repo =
    (options.mcpInMemory || options.mcpPgPool) && !options.v3PgPool && !options.v3DatabaseUrl
      ? null
      : createV3PostgresRepository({
          env,
          pool: options.v3PgPool,
          connectionString: options.v3DatabaseUrl,
        });

  const orionBudgetTracker = new OrionBudgetTracker({
    dailyTokenBudget: env.ORION_DAILY_TOKEN_BUDGET ? Number(env.ORION_DAILY_TOKEN_BUDGET) : null,
    nowFn: options.nowFn,
  });
  const automationExecutor = new DurableAutomationExecutor({
    nowFn: options.nowFn,
  });

  let orionPgvectorUnavailable = false;
  if (v3Repo) {
    try {
      const migration = await v3Repo.migrateVersioned();
      orionPgvectorUnavailable = migration.failedOptionalVersions.length > 0;
      orionBudgetTracker.attachPersistence(createPostgresOrionBudgetAdapter(v3Repo));
      await orionBudgetTracker.hydrate();
      automationExecutor.attachPersistence(createPostgresAutomationPersistenceAdapter(v3Repo));
      await automationExecutor.hydrate();
      v3StorageMode = 'postgres';
    } catch (err) {
      console.error(
        formatStructuredLog('error', 'v3_postgres_init_failed', {
          // R4-SEC-18: sanitize before logging (strip query keys/API tokens, single line).
          error: sanitizeErrorForLog(err instanceof Error ? err.message : 'unknown_error'),
        }),
      );
    }
  }

  // P6: Orion semantic/temporal memory store. Uses pgvector when the optional migration
  // succeeded; if Postgres is healthy but pgvector is unavailable, the memory API answers 503
  // explicitly (never silently switching source) while budget/proactivity/MCP stay in Postgres.
  // Without any Postgres configuration, the deterministic in-memory store is used.
  const orionMemoryStore: OrionMemoryStore =
    options.orionMemoryStore ??
    (v3StorageMode === 'postgres' && v3Repo
      ? orionPgvectorUnavailable
        ? new UnavailableOrionMemoryStore()
        : createOrionMemoryStore({ pool: v3Repo.getPool() })
      : createOrionMemoryStore({ pool: null }));
  const orionMemoryStorage: 'pgvector' | 'memory' | 'unavailable' =
    orionMemoryStore.driver === 'pgvector'
      ? 'pgvector'
      : orionMemoryStore.driver === 'unavailable'
        ? 'unavailable'
        : 'memory';

  const resolveAuthenticatedOrionAccountId = (): string | null => {
    try {
      return deriveOrionAccountId({
        authMode: env.META_AUTH_MODE === 'owner_session' ? 'owner_session' : 'api_key',
        ownerSubject: env.META_OWNER_GOOGLE_SUB,
        apiKey: getConfiguredApiKey(env),
      });
    } catch {
      return null;
    }
  };

  const healthHandler: express.RequestHandler = (_req, res) => {
    res.json({
      ok: true,
      aiConfigured: Boolean(getGeminiClient(env)),
      authRequired: env.META_AUTH_MODE === 'owner_session' || env.NODE_ENV === 'production' || Boolean(getConfiguredApiKey(env)),
      googleOAuthConfigured: getGoogleOAuthConfig(env).configured,
      mcpEnabled: true,
      mcpStorage: mcpStorageMode,
      v3PostgresStorage: v3StorageMode,
      orionMemoryStorage,
      version: META_APP_VERSION,
    });
  };
  app.get('/api/health', healthHandler);
  app.get('/healthz', healthHandler);

  // P1: Non-secret session discovery so frontend can render official Google Sign-In (GIS)
  app.get('/api/auth/session/config', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const authMode = env.META_AUTH_MODE === 'owner_session' ? 'owner_session' : 'api_key';
    const ownerClientId = (env.META_OWNER_GOOGLE_CLIENT_ID || '').trim();
    const generalClientId = (env.GOOGLE_CLIENT_ID || '').trim();
    const isGoogleClientId = (val: string) => val.endsWith('.apps.googleusercontent.com');
    const googleClientId =
      (isGoogleClientId(ownerClientId) ? ownerClientId : '') ||
      (isGoogleClientId(generalClientId) ? generalClientId : '') ||
      ownerClientId ||
      generalClientId ||
      null;
    const ownerSessionConfigured = Boolean(
      authMode === 'owner_session' &&
        ownerClientId &&
        (env.META_OWNER_GOOGLE_SUB || '').trim() &&
        (env.META_OWNER_ORIGIN || '').trim() &&
        (options.ownerSessionStore || (env.META_OWNER_DATABASE_URL || '').trim()),
    );
    res.json({
      ok: true,
      authMode,
      ownerSessionConfigured,
      googleClientId,
    });
  });

  if (options.restoreWhatsApp !== false) {
    tryRestoreWhatsAppOnBoot();
  }

  app.get('/api/orion/budget', async (_req, res) => {
    const billingTier = env.GEMINI_BILLING_TIER === 'paid' ? 'paid' : 'free';
    const budget = await orionBudgetTracker.hydrate();
    res.json({
      ok: true,
      // Additive flat fields for the P7 router/status UI; all legacy fields remain intact.
      budget: { ...budget, ...buildOrionBudgetFlatView(budget) },
      costEstimate: budget.cost,
      storage: v3StorageMode,
      privacy: {
        billingTier,
        trainingOptOutGuaranteed: billingTier === 'paid',
        storeStatelessDefault: true,
      },
    });
  });

  // P6: Read-only semantic/temporal memories scoped to the authenticated account and project.
  app.get('/api/orion/memories', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const accountId = resolveAuthenticatedOrionAccountId();
    if (!accountId) {
      res.status(503).json({ ok: false, error: 'Escopo autenticado indisponível.' });
      return;
    }

    const rawProjectId = req.query.projectId;
    if (rawProjectId !== undefined && typeof rawProjectId !== 'string') {
      res.status(400).json({ ok: false, error: 'projectId inválido.' });
      return;
    }
    // No project selected -> dedicated "general" bucket; never an unscoped/cross-project query.
    const projectId = (typeof rawProjectId === 'string' ? rawProjectId.trim() : '') || 'general';
    if (projectId.length > 128) {
      res.status(400).json({ ok: false, error: 'projectId inválido.' });
      return;
    }

    const rawLayer = req.query.layer;
    if (rawLayer !== undefined && typeof rawLayer !== 'string') {
      res.status(400).json({ ok: false, error: 'layer inválido.' });
      return;
    }
    let layer: OrionMemoryLayer | undefined;
    if (typeof rawLayer === 'string') {
      const candidate = rawLayer.trim().toLowerCase() as OrionMemoryLayer;
      if (!ORION_MEMORY_LAYERS.includes(candidate)) {
        res.status(400).json({ ok: false, error: 'layer inválido. Use semantic, episodic ou procedural.' });
        return;
      }
      layer = candidate;
    }

    // Accept both `q` (frontend contract) and `query` (documented alias).
    const rawQuery = req.query.q !== undefined ? req.query.q : req.query.query;
    if (rawQuery !== undefined && typeof rawQuery !== 'string') {
      res.status(400).json({ ok: false, error: 'query inválido.' });
      return;
    }
    const query = typeof rawQuery === 'string' ? rawQuery.trim() : '';
    if (query.length > 500) {
      res.status(400).json({ ok: false, error: 'query excede o limite de 500 caracteres.' });
      return;
    }

    const rawLimit = req.query.limit;
    let limit = 50;
    if (rawLimit !== undefined) {
      if (typeof rawLimit !== 'string' || !/^\d{1,3}$/.test(rawLimit.trim())) {
        res.status(400).json({ ok: false, error: 'limit inválido. Use um inteiro entre 1 e 100.' });
        return;
      }
      limit = Number(rawLimit.trim());
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
        res.status(400).json({ ok: false, error: 'limit inválido. Use um inteiro entre 1 e 100.' });
        return;
      }
    }

    const nowMs = options.nowFn ? options.nowFn() : Date.now();
    const kinds: Array<OrionMemoryKind | undefined> = layer ? [...ORION_LAYER_KINDS[layer]] : [undefined];

    try {
      if (query) {
        const mergedHits: Array<{ record: OrionMemoryRecord; score: number }> = [];
        for (const kind of kinds) {
          const hits = await orionMemoryStore.search({
            accountId,
            projectId,
            query,
            nowMs,
            limit,
            ...(kind ? { kind } : {}),
          });
          for (const hit of hits) {
            mergedHits.push({ record: hit.memory, score: hit.score });
          }
        }
        mergedHits.sort((a, b) => {
          if (b.score !== a.score) return b.score - a.score;
          const timeDiff = (b.record.updatedAtMs || b.record.createdAtMs) - (a.record.updatedAtMs || a.record.createdAtMs);
          return timeDiff !== 0 ? timeDiff : a.record.id.localeCompare(b.record.id);
        });
        const memories = mergedHits
          .filter(({ record }) => record.expiresAtMs === null || record.expiresAtMs > nowMs)
          .slice(0, limit)
          .map(({ record, score }) => toOrionMemoryDto(record, score));
        res.json({
          ok: true,
          storage: orionMemoryStore.driver === 'pgvector' ? 'pgvector' : 'memory',
          projectId,
          layer: layer ?? null,
          memories,
        });
        return;
      }

      const mergedItems: OrionMemoryRecord[] = [];
      for (const kind of kinds) {
        const items = await orionMemoryStore.list({
          accountId,
          projectId,
          status: 'active',
          limit,
          ...(kind ? { kind } : {}),
        });
        mergedItems.push(...items);
      }
      mergedItems.sort((a, b) => {
        const timeDiff = (b.updatedAtMs || b.createdAtMs) - (a.updatedAtMs || a.createdAtMs);
        return timeDiff !== 0 ? timeDiff : a.id.localeCompare(b.id);
      });
      const memories = mergedItems
        .filter((record) => record.expiresAtMs === null || record.expiresAtMs > nowMs)
        .slice(0, limit)
        .map((record) => toOrionMemoryDto(record));
      res.json({
        ok: true,
        storage: orionMemoryStore.driver === 'pgvector' ? 'pgvector' : 'memory',
        projectId,
        layer: layer ?? null,
        memories,
      });
    } catch (err) {
      // Never leak SQL/driver diagnostics through the API response.
      console.error(
        formatStructuredLog('error', 'orion_memories_read_failed', {
          error: err instanceof Error ? err.name : 'unknown_error',
        }),
      );
      res.status(503).json({ ok: false, error: 'Memória semântica temporariamente indisponível.' });
    }
  });

  // P7: Read-only router/cost/cache telemetry (estimates only; never mutates budget).
  app.get('/api/orion/routing', async (_req, res) => {
    const billingTier = env.GEMINI_BILLING_TIER === 'paid' ? 'paid' : 'free';
    const budget = await orionBudgetTracker.hydrate();
    res.json({
      ok: true,
      routing: getOrionRoutingPolicy(),
      budget: { ...budget, ...buildOrionBudgetFlatView(budget) },
      costEstimate: budget.cost,
      storage: v3StorageMode,
      privacy: {
        billingTier,
        trainingOptOutGuaranteed: billingTier === 'paid',
        storeStatelessDefault: true,
      },
    });
  });

  // P3: Persisted Proactivity Rules, Runs, Notifications & Kill Switch
  app.get('/api/automations/rules', async (_req, res) => {
    const rules = await automationExecutor.listRules();
    res.json({
      ok: true,
      storage: v3StorageMode,
      killSwitch: automationExecutor.getKillSwitchState(),
      rules,
    });
  });

  app.put('/api/automations/rules/:id', async (req, res) => {
    const validated = validateAutomationRulePayload(req.params.id, req.body);
    if (!validated.ok) {
      res.status(400).json({ ok: false, error: validated.error });
      return;
    }
    const saved = await automationExecutor.upsertRule(validated.rule);
    res.json({ ok: true, rule: saved, storage: v3StorageMode });
  });

  app.delete('/api/automations/rules/:id', async (req, res) => {
    const ruleId = String(req.params.id || '').trim();
    if (!ruleId || ruleId.length > 64) {
      res.status(400).json({ ok: false, error: 'ID de regra inválido.' });
      return;
    }
    const deleted = await automationExecutor.deleteRule(ruleId);
    if (!deleted) {
      res.status(404).json({ ok: false, error: 'Regra de automação não encontrada.' });
      return;
    }
    res.json({ ok: true, deletedId: ruleId });
  });

  app.get('/api/automations/runs', async (req, res) => {
    const rawLimit = Number(req.query.limit ?? 50);
    const limit = Number.isFinite(rawLimit) ? rawLimit : 50;
    const runs = await automationExecutor.listRunsDurable(limit);
    res.json({
      ok: true,
      storage: v3StorageMode,
      killSwitch: automationExecutor.getKillSwitchState(),
      runs,
    });
  });

  app.get('/api/automations/notifications', async (req, res) => {
    const rawLimit = Number(req.query.limit ?? 30);
    const limit = Number.isFinite(rawLimit) ? rawLimit : 30;
    const notifications = await automationExecutor.listNotifications(limit);
    res.json({
      ok: true,
      storage: v3StorageMode,
      notifications,
    });
  });

  app.post('/api/automations/notifications/:id/ack', async (req, res) => {
    const id = String(req.params.id || '').trim();
    if (!id || id.length > 80) {
      res.status(400).json({ ok: false, error: 'ID de notificação inválido.' });
      return;
    }
    const updated = await automationExecutor.ackNotification(id);
    if (!updated) {
      res.status(404).json({ ok: false, error: 'Notificação não encontrada.' });
      return;
    }
    res.json({ ok: true, id });
  });

  app.post('/api/automations/kill-switch', async (req, res) => {
    const body = req.body ?? {};
    if (typeof body.active !== 'boolean') {
      res.status(400).json({ ok: false, error: 'Campo active (boolean) é obrigatório.' });
      return;
    }
    const reason = typeof body.reason === 'string' ? body.reason : undefined;
    const killSwitch = await automationExecutor.setKillSwitchDurable(body.active, reason);
    res.json({ ok: true, killSwitch, storage: v3StorageMode });
  });

  app.post('/api/automations/tick', async (req, res) => {
    const body = req.body ?? {};
    const useStoredRules = body.useStoredRules === true;
    if (!useStoredRules && body.rules !== undefined && !Array.isArray(body.rules)) {
      res.status(400).json({ ok: false, error: 'Campo rules (array) é obrigatório.' });
      return;
    }
    if (!useStoredRules && body.rules === undefined) {
      res.status(400).json({ ok: false, error: 'Campo rules (array) é obrigatório.' });
      return;
    }
    const rules = Array.isArray(body.rules) ? (body.rules as AutomationRule[]) : undefined;
    const existingRuns = Array.isArray(body.existingRuns)
      ? (body.existingRuns as AutomationRunRecord[])
      : [];
    const nowMs =
      typeof body.nowIso === 'string' && !Number.isNaN(Date.parse(body.nowIso))
        ? Date.parse(body.nowIso)
        : (options.nowFn ? options.nowFn() : Date.now());
    const logicalTriggerId =
      typeof body.logicalTriggerId === 'string' && body.logicalTriggerId.trim()
        ? body.logicalTriggerId.trim().slice(0, 120)
        : typeof req.headers['idempotency-key'] === 'string' && req.headers['idempotency-key'].trim()
          ? req.headers['idempotency-key'].trim().slice(0, 120)
          : undefined;
    const report = await automationExecutor.processTick({
      rules,
      useStoredRules,
      existingRuns,
      nowMs,
      execute: body.execute === true,
      ...(logicalTriggerId ? { logicalTriggerId } : {}),
    });
    res.json({
      ok: true,
      storage: v3StorageMode,
      ...report,
    });
  });

  // P5: Encrypted Backup Metadata & Integrity Registry (metadata only; encrypted blobs stay local or optional R2)
  const inMemoryBackupMeta = new Map<
    string,
    {
      id: string;
      accountId: string;
      label: string;
      sha256: string;
      byteSize: number;
      schemaVersion: number;
      encrypted: boolean;
      algorithm: string;
      kdf: string;
      domains: string[];
      storageTarget: 'local_indexeddb' | 'local_file' | 'cloudflare_r2';
      integrityStatus: 'verified' | 'unverified' | 'corrupted';
      verifiedAtIso?: string;
      createdAtIso: string;
    }
  >();

  app.get('/api/backups/metadata', async (req, res) => {
    // R4-SEC-16: derive the account scope from the authenticated principal, never from the client.
    const accountId = resolveAuthenticatedOrionAccountId();
    if (!accountId) {
      res.status(503).json({ ok: false, error: 'Escopo autenticado indisponível.' });
      return;
    }
    const rawLimit = Number(req.query.limit ?? 50);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(100, Math.round(rawLimit))) : 50;
    const r2Configured = Boolean(
      (env.CLOUDFLARE_R2_BUCKET || '').trim() &&
        (env.CLOUDFLARE_R2_ACCESS_KEY_ID || '').trim() &&
        (env.CLOUDFLARE_R2_SECRET_ACCESS_KEY || '').trim(),
    );

    if (v3Repo && v3StorageMode === 'postgres') {
      const items = await v3Repo.listBackupMetadata(accountId, limit);
      res.json({ ok: true, storage: 'postgres', r2Configured, items, backups: items });
      return;
    }

    const items = Array.from(inMemoryBackupMeta.values())
      .filter((item) => item.accountId === accountId)
      .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso))
      .slice(0, limit);
    res.json({ ok: true, storage: 'memory', r2Configured, items, backups: items });
  });

  app.post('/api/backups/metadata', async (req, res) => {
    const body = req.body ?? {};
    // R4-SEC-16: client-supplied accountId is ignored; writes are scoped to the principal.
    const derivedAccountId = resolveAuthenticatedOrionAccountId();
    if (!derivedAccountId) {
      res.status(503).json({ ok: false, error: 'Escopo autenticado indisponível.' });
      return;
    }
    const id = typeof body.id === 'string' ? body.id.trim().slice(0, 80) : '';
    const rawSha = typeof body.sha256 === 'string' ? body.sha256 : typeof body.outerSha256 === 'string' ? body.outerSha256 : '';
    const sha256 = rawSha.trim().toLowerCase();
    const byteSize = Number(body.byteSize);
    const schemaVersion = Number(body.schemaVersion ?? 2);
    if (!id || !/^[a-f0-9]{64}$/.test(sha256) || !Number.isFinite(byteSize) || byteSize < 0) {
      res.status(400).json({ ok: false, error: 'Metadados de backup inválidos (id, sha256 ou byteSize).' });
      return;
    }
    const record = {
      id,
      accountId: derivedAccountId,
      label: typeof body.label === 'string' ? body.label.trim().slice(0, 120) : '',
      sha256,
      byteSize: Math.round(byteSize),
      schemaVersion: Number.isFinite(schemaVersion) ? Math.max(1, Math.round(schemaVersion)) : 2,
      encrypted: body.encrypted !== false,
      algorithm: typeof body.algorithm === 'string' ? body.algorithm.trim().slice(0, 40) : 'AES-256-GCM',
      kdf: typeof body.kdf === 'string' ? body.kdf.trim().slice(0, 40) : 'PBKDF2-SHA-256',
      domains: Array.isArray(body.domains)
        ? body.domains.filter((d: unknown): d is string => typeof d === 'string').slice(0, 32)
        : [],
      storageTarget: (
        body.storageTarget === 'local_file' || body.storageTarget === 'cloudflare_r2'
          ? body.storageTarget
          : 'local_indexeddb'
      ) as 'local_indexeddb' | 'local_file' | 'cloudflare_r2',
      integrityStatus: (
        body.integrityStatus === 'unverified' || body.integrityStatus === 'corrupted'
          ? body.integrityStatus
          : 'verified'
      ) as 'verified' | 'unverified' | 'corrupted',
      verifiedAtIso:
        typeof body.verifiedAtIso === 'string' && !Number.isNaN(Date.parse(body.verifiedAtIso))
          ? body.verifiedAtIso
          : new Date(options.nowFn ? options.nowFn() : Date.now()).toISOString(),
      createdAtIso:
        typeof body.createdAtIso === 'string' && !Number.isNaN(Date.parse(body.createdAtIso))
          ? body.createdAtIso
          : new Date(options.nowFn ? options.nowFn() : Date.now()).toISOString(),
    };

    if (v3Repo && v3StorageMode === 'postgres') {
      await v3Repo.recordBackupMetadata(record);
    } else {
      inMemoryBackupMeta.set(record.id, record);
    }
    res.status(201).json({ ok: true, storage: v3StorageMode, item: record });
  });

  app.post('/api/backups/metadata/:id/verify', async (req, res) => {
    const id = String(req.params.id || '').trim().slice(0, 80);
    const status = req.body?.integrityStatus;
    if (!id || (status !== 'verified' && status !== 'unverified' && status !== 'corrupted')) {
      res.status(400).json({ ok: false, error: 'Status de integridade inválido.' });
      return;
    }
    const verifiedAtIso = new Date(options.nowFn ? options.nowFn() : Date.now()).toISOString();
    if (v3Repo && v3StorageMode === 'postgres') {
      const updated = await v3Repo.updateBackupVerification(id, status, verifiedAtIso);
      if (!updated) {
        res.status(404).json({ ok: false, error: 'Backup não encontrado.' });
        return;
      }
      res.json({ ok: true, id, integrityStatus: status, verifiedAtIso });
      return;
    }
    const existing = inMemoryBackupMeta.get(id);
    if (!existing) {
      res.status(404).json({ ok: false, error: 'Backup não encontrado.' });
      return;
    }
    existing.integrityStatus = status;
    existing.verifiedAtIso = verifiedAtIso;
    res.json({ ok: true, id, integrityStatus: status, verifiedAtIso });
  });

  app.delete('/api/backups/metadata/:id', async (req, res) => {
    const id = String(req.params.id || '').trim().slice(0, 80);
    if (!id) {
      res.status(400).json({ ok: false, error: 'ID inválido.' });
      return;
    }
    if (v3Repo && v3StorageMode === 'postgres') {
      const deleted = await v3Repo.deleteBackupMetadata(id);
      if (!deleted) {
        res.status(404).json({ ok: false, error: 'Backup não encontrado.' });
        return;
      }
      res.json({ ok: true, deletedId: id });
      return;
    }
    if (!inMemoryBackupMeta.delete(id)) {
      res.status(404).json({ ok: false, error: 'Backup não encontrado.' });
      return;
    }
    res.json({ ok: true, deletedId: id });
  });

  app.get('/api/tools/web-search', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    if (!q.trim()) {
      res.status(400).json({ error: 'Parâmetro q obrigatório.' });
      return;
    }
    const results = await runFreeWebSearch(q, 5);
    res.json({ query: q, results });
  });

  app.get('/api/whatsapp/status', (_req, res) => {
    res.json(getWhatsAppStatus());
  });

  app.post('/api/whatsapp/connect', async (req, res) => {
    const phoneNumber = typeof req.body?.phoneNumber === 'string' ? req.body.phoneNumber : undefined;
    const snapshot = await connectWhatsAppSocket(phoneNumber);
    res.json(snapshot);
  });

  app.post('/api/whatsapp/disconnect', async (_req, res) => {
    await disconnectWhatsAppSocket();
    res.json({ ok: true });
  });

  app.get('/api/whatsapp/messages', (_req, res) => {
    res.json({ messages: getWhatsAppMessages() });
  });

  // R4-SEC-12: persist the outbound sliding window in WA_AUTH_DIR (0600, atomic)
  // so restarts do not reset the hourly safety cap; memory remains the safe fallback.
  const whatsappOutboundRateLimitPath = resolveWhatsAppOutboundRateLimitFilePath(
    env.WA_AUTH_DIR?.trim() ? path.resolve(env.WA_AUTH_DIR.trim()) : getWhatsAppAuthDir(),
  );
  const whatsappOutboundRateLimiter = new WhatsAppOutboundRateLimiter({
    filePath: whatsappOutboundRateLimitPath,
    nowFn: options.nowFn ?? (() => Date.now()),
  });

  app.post('/api/whatsapp/send', async (req, res) => {
    const { to, text, optInConfirmed } = req.body ?? {};
    if (typeof to !== 'string' || typeof text !== 'string') {
      res.status(400).json({ error: 'Campos to e text são obrigatórios.' });
      return;
    }
    const nowMs = options.nowFn ? options.nowFn() : Date.now();
    const guard = evaluateOutboundWhatsAppGuard({
      recipient: to,
      text,
      recentCountLastHour: whatsappOutboundRateLimiter.countRecent(nowMs),
      // R4-SEC-11: fail closed — only an explicit boolean true counts as confirmed opt-in.
      optInConfirmed: optInConfirmed === true,
    });
    if (!guard.allowed) {
      const status = guard.code === 'RATE_LIMIT_EXCEEDED' ? 429 : 400;
      res.status(status).json({ error: guard.message, code: guard.code });
      return;
    }
    try {
      await sendWhatsAppText(guard.normalizedRecipient, text);
      whatsappOutboundRateLimiter.record(options.nowFn ? options.nowFn() : Date.now());
      res.json({ ok: true, warning: guard.warning });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erro ao enviar mensagem no WhatsApp.',
      });
    }
  });

  // F06: OTA GitHub Release Proxy Routes (mounted BEFORE /api/ai/plan)
  app.get('/api/ota/manifest', async (req, res) => {
    const rawChannel = req.query.channel === undefined ? 'production' : req.query.channel;
    if (!isValidOtaChannel(rawChannel)) {
      res.status(400).json({ error: 'Canal OTA inválido. Use "production" ou "preview".' });
      return;
    }

    const repo = resolveOtaRepo(env);
    const tag = `ota-${rawChannel}`;
    const token = env.GITHUB_OTA_TOKEN?.trim() || '';

    const fetched = await fetchGitHubReleaseAsset({
      repo,
      tag,
      assetName: 'ota-manifest.json',
      token,
      fetchImpl,
    });

    if (!fetched.ok) {
      res.status(fetched.status).json({ error: fetched.error });
      return;
    }

    try {
      const parsed = (await fetched.response.json()) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        res.status(502).json({ error: 'Manifesto OTA recebido com formato inválido.' });
        return;
      }
      const configuredApiKey = getConfiguredApiKey(env);
      const rewritten = rewriteOtaManifestDownloadUrl(
        parsed,
        rawChannel,
        resolveOtaBaseUrl(req, env),
        configuredApiKey
          ? {
              signingSecret: configuredApiKey,
              expiresAtMs: (options.nowFn ? options.nowFn() : Date.now()) + OTA_DOWNLOAD_TOKEN_TTL_MS,
            }
          : undefined,
      );
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(rewritten);
    } catch {
      res.status(502).json({ error: 'Não foi possível interpretar o manifesto OTA.' });
    }
  });

  app.get('/api/ota/bundle', async (req, res) => {
    const rawChannel = req.query.channel;
    const rawAsset = req.query.asset;

    if (!isValidOtaChannel(rawChannel)) {
      res.status(400).json({ error: 'Canal OTA inválido. Use "production" ou "preview".' });
      return;
    }
    if (!isValidOtaAssetName(rawAsset)) {
      res.status(400).json({ error: 'Nome do pacote OTA inválido.' });
      return;
    }

    const repo = resolveOtaRepo(env);
    const tag = `ota-${rawChannel}`;
    const token = env.GITHUB_OTA_TOKEN?.trim() || '';

    const fetched = await fetchGitHubReleaseAsset({
      repo,
      tag,
      assetName: rawAsset,
      token,
      fetchImpl,
    });

    if (!fetched.ok) {
      res.status(fetched.status).json({ error: fetched.error });
      return;
    }

    const upstream = fetched.response;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${rawAsset}"`);
    res.setHeader('Cache-Control', 'private, max-age=300');
    const contentLength = upstream.headers.get('content-length');
    if (contentLength) {
      res.setHeader('Content-Length', contentLength);
    }

    if (upstream.body) {
      const nodeStream = Readable.fromWeb(upstream.body as unknown as NodeReadableStream);
      nodeStream.on('error', () => {
        if (!res.headersSent) {
          res.status(502).json({ error: 'Erro ao transmitir pacote OTA.' });
        } else {
          res.end();
        }
      });
      res.on('close', () => {
        if (!nodeStream.destroyed) {
          nodeStream.destroy();
        }
      });
      nodeStream.pipe(res);
      return;
    }

    try {
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.status(200).send(buf);
    } catch {
      if (!res.headersSent) {
        res.status(502).json({ error: 'Erro ao baixar pacote OTA.' });
      }
    }
  });

  // F07: Mobile/Native PKCE Google OAuth Bridge (mounted BEFORE /api/ai/plan)
  const googleOAuthBridge = createGoogleOAuthBridge({
    env,
    fetchFn: fetchImpl,
    nowFn: options.nowFn,
  });
  app.post('/api/auth/google/start', googleOAuthBridge.handleStart);
  app.get('/api/auth/google/callback', googleOAuthBridge.handleCallback);
  app.post('/api/auth/google/exchange', googleOAuthBridge.handleExchange);
  app.post('/api/auth/google/refresh', googleOAuthBridge.handleRefresh);

  // Remote MCP Server (/mcp Streamable HTTP with Bearer SHA-256 auth + /api/mcp admin bridge)
  const mcpSubsystem = createMcpSubsystem({
    env,
    dataDir: options.mcpDataDir,
    inMemory: options.mcpInMemory,
    databaseUrl: options.mcpDatabaseUrl,
    pgPool: options.mcpPgPool,
    approvalTtlMs: options.mcpApprovalTtlMs,
    dedupPersistence: v3Repo && v3StorageMode === 'postgres' ? createPostgresMcpDedupAdapter(v3Repo) : undefined,
    nowFn: options.nowFn,
    calendarAdapterFactory: (workspace): CalendarServiceAdapter | undefined => {
      const handle = workspace.googleSessionHandle?.trim();
      if (!handle) return undefined;
      return {
        createEvents: async (events) => {
          const accessToken = await googleOAuthBridge.mintAccessTokenFromHandle(handle);
          if (!accessToken) return [];
          const created: OrionCalendarEventSnapshot[] = [];
          for (const ev of events) {
            const calRes = await fetchImpl(
              'https://www.googleapis.com/calendar/v3/calendars/primary/events',
              {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${accessToken}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  summary: ev.title,
                  description: ev.description || 'Agendado via META Remote MCP Server',
                  start: { dateTime: ev.startIso, timeZone: workspace.timezone || 'America/Sao_Paulo' },
                  end: { dateTime: ev.endIso, timeZone: workspace.timezone || 'America/Sao_Paulo' },
                }),
                signal: AbortSignal.timeout(12_000),
              },
            );
            const data = (await calRes.json().catch(() => null)) as { id?: string; htmlLink?: string } | null;
            if (calRes.ok && data?.id) {
              created.push({
                id: data.id,
                summary: ev.title,
                date: ev.date,
                startTime: ev.startTime,
                endTime: ev.endTime,
                startIso: ev.startIso,
                endIso: ev.endIso,
                description: ev.description,
              });
            }
          }
          return created;
        },
        deleteEventsByIds: async (eventIds) => {
          const accessToken = await googleOAuthBridge.mintAccessTokenFromHandle(handle);
          if (!accessToken) {
            return { deletedIds: [], failedIds: eventIds };
          }
          const deletedIds: string[] = [];
          const failedIds: string[] = [];
          for (const id of eventIds) {
            const delRes = await fetchImpl(
              `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(id)}`,
              {
                method: 'DELETE',
                headers: { Authorization: `Bearer ${accessToken}` },
                signal: AbortSignal.timeout(10_000),
              },
            );
            if (delRes.ok || delRes.status === 404 || delRes.status === 410) {
              deletedIds.push(id);
            } else {
              failedIds.push(id);
            }
          }
          return { deletedIds, failedIds };
        },
      };
    },
  });
  await mcpSubsystem.init();
  mcpStorageMode = mcpSubsystem.store.getStorageMode();
  app.locals.mcpStorageMode = mcpStorageMode;
  app.locals.v3StorageMode = v3StorageMode;
  app.locals.disposeMcp = async () => {
    await mcpSubsystem.dispose();
    if (v3Repo) {
      await v3Repo.close();
    }
  };
  app.use('/mcp', mcpSubsystem.mcpRouter);
  app.use('/api/mcp', mcpSubsystem.adminRouter);

  app.post('/api/ai/plan', async (req, res) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Corpo da requisição inválido.' });
      return;
    }

    const {
      mode,
      objective,
      tiredToday,
      todayDate,
      currentTime,
      attributes = [],
      freeWindows = [],
      overdueMissions = [],
      todayMissions = [],
      calendarEvents = [],
      userProfession,
      userPrimaryGoal,
      weeklyReviewReminderEnabled,
    } = req.body;

    if (typeof mode !== 'string' || !mode.trim() || typeof todayDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(todayDate)) {
      res.status(400).json({ error: 'Dados insuficientes ou inválidos para gerar o plano (mode e todayDate YYYY-MM-DD são obrigatórios).' });
      return;
    }

    // P7-BYP-05: retry degraded hydration before gating on the daily budget.
    await orionBudgetTracker.hydrate();

    const ai = getGeminiClient(env);
    if (!ai) {
      res.status(503).json({
        error:
          'A Gemini API ainda não está ativada neste ambiente. Configure a variável GEMINI_API_KEY no painel Settings > Secrets para gerar planos automáticos — enquanto isso, você pode criar e organizar missões normalmente.',
      });
      return;
    }

    const attrList =
      Array.isArray(attributes) && attributes.length > 0
        ? attributes.join(', ')
        : 'Negócio, Estudo, Saúde, Projetos';

    const windowsText =
      Array.isArray(freeWindows) && freeWindows.length > 0
        ? freeWindows
            .map((w: { day: string; start: string; end: string }) => `${w.day}: ${w.start}–${w.end}`)
            .join('; ')
        : 'Segunda a Quinta 19:00–21:00; Sábado 09:00–12:00';

    const overdueText =
      Array.isArray(overdueMissions) && overdueMissions.length > 0
        ? overdueMissions
            .map(
              (m: { title: string; date: string; attribute: string; durationMin: number }) =>
                `- "${m.title}" (${m.attribute}, ${m.durationMin} min, era de ${m.date})`,
            )
            .join('\n')
        : 'Nenhuma missão atrasada.';

    const todayText =
      Array.isArray(todayMissions) && todayMissions.length > 0
        ? todayMissions
            .map(
              (m: { title: string; time?: string; completed: boolean; attribute: string }) =>
                `- [${m.completed ? 'Feita' : 'Pendente'}] "${m.title}" às ${m.time || 'horário livre'} (${m.attribute})`,
            )
            .join('\n')
        : 'Nenhuma missão agendada para hoje.';

    const calendarBusyText =
      Array.isArray(calendarEvents) && calendarEvents.length > 0
        ? calendarEvents
            .map(
              (e: { summary: string; date: string; startTime?: string; endTime?: string; allDay?: boolean }) =>
                e.allDay
                  ? `- ${e.date} (dia todo): ${e.summary}`
                  : `- ${e.date} ${e.startTime || ''}${e.endTime ? `–${e.endTime}` : ''}: ${e.summary}`,
            )
            .join('\n')
        : 'Nenhum compromisso externo informado.';

    let modeInstruction = '';
    if (mode === 'goal') {
      modeInstruction = `MODO: Montar semana a partir de um objetivo.
Objetivo informado pelo usuário: "${String(objective || 'Criar disciplina e avançar nos meus projetos pessoais')}".
Quebre esse objetivo em 4 a 6 missões concretas e acionáveis de 15 a 60 minutos, distribuídas a partir de hoje (${todayDate}) nos próximos 6 dias, respeitando as janelas livres. Nunca crie tarefas genéricas como "estudar inglês"; sempre descreva o entregável exato (ex: "Fazer 30 min de listening + anotar 10 frases").`;
    } else if (mode === 'replan' || mode === 'deviation') {
      modeInstruction = `MODO: ${mode === 'deviation' ? 'Ajuste em tempo real por desvio no dia' : 'A semana desandou — Replanejar atrasadas sem culpa'}.
Hora atual aproximada: ${currentTime || 'agora'}.
Usuário marcou cansado ou com pouco tempo hoje: ${tiredToday ? 'SIM — crie uma Versão Mínima Útil de 15 a 25 minutos para hoje, sem sobrecarga.' : 'NÃO — reorganize de forma realista.'}
Missões atrasadas atuais:
${overdueText}
Missões de hoje:
${todayText}
Contexto adicional do usuário: "${String(objective || 'Reorganizar para manter o foco sem culpa')}".
Redistribua o essencial nas janelas livres restantes a partir de hoje (${todayDate}), corte excessos e entregue 3 a 5 missões enxutas com horários realistas.`;
    } else if (mode === 'business') {
      modeInstruction = `MODO: Semana Mínima de Negócio (método pragmático dos 3 pilares).
Foco do usuário: "${String(objective || 'Validar e evoluir meu serviço/projeto paralelo sem largar meu emprego')}".
Gere exatamente 3 a 4 missões práticas para a semana a partir de hoje (${todayDate}):
1) 1 conversa real com potencial cliente no estilo The Mom Test (perguntas sobre problemas passados reais, nunca pedir elogio).
2) 1 ação concreta colocando o produto/serviço no mundo (oferta enxuta, página, proposta ou entrega).
3) 1 revisão de domingo de 20 min analisando números reais e a conta dos 2 Baldes (custo fixo de existir vs. margem por venda).`;
    } else {
      res.status(400).json({ error: 'Modo de planejamento inválido.' });
      return;
    }

    const prompt = `Você é o estrategista pessoal do app META (100% Português do Brasil).
Data de hoje: ${todayDate}.
${typeof userProfession === 'string' && userProfession.trim() ? `Área de atuação / profissão do usuário: ${userProfession.trim()}.\n` : ''}${typeof userPrimaryGoal === 'string' && userPrimaryGoal.trim() ? `Meta principal de 30 dias do usuário: "${userPrimaryGoal.trim()}".\n` : ''}${typeof weeklyReviewReminderEnabled === 'boolean' ? `Lembrete de revisão dominical: ${weeklyReviewReminderEnabled ? 'ativo' : 'desativado'}.\n` : ''}Atributos disponíveis (use EXATAMENTE um destes nomes no campo "atributo"): ${attrList}.
Janelas livres reais do usuário na semana: ${windowsText}.
Compromissos já existentes no Google Calendar do usuário (evite agendar em cima destes horários):
${calendarBusyText}

${modeInstruction}

Regras obrigatórias:
- Cada missão deve ter duração entre 15 e 60 minutos.
- XP proporcional à duração: 15-20 min -> 25 XP / 15 moedas; 25-40 min -> 45 XP / 25 moedas; 45-60 min -> 70 XP / 40 moedas.
- Datas sempre no formato YYYY-MM-DD, começando em ${todayDate} ou nos próximos 6 dias.
- Horários no formato HH:MM (ex: "19:30"), encaixados nas janelas livres e sem conflito com compromissos do Google Calendar.
- Se o usuário pediu no texto para colocar/adicionar/agendar/vincular no Google Calendar, calendário ou agenda, defina "adicionarAoCalendario": true e explique brevemente em "motivoCalendario". Caso contrário, defina "adicionarAoCalendario": false.
- Tom humano, calmo, direto e sem culpa. Resumo em 1 ou 2 frases curtas.`;

    try {
      const parsed = await generateStructuredJsonWithRetry(ai, {
        contents: prompt,
        config: {
          systemInstruction:
            'Você é um coach de execução semanal realista e acolhedor em Português do Brasil. Sempre responda estritamente no schema JSON solicitado.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              resumo: {
                type: Type.STRING,
                description: 'Explicação curta e direta do plano sugerido em 1 a 2 frases em pt-BR.',
              },
              adicionarAoCalendario: {
                type: Type.BOOLEAN,
                description:
                  'True somente se o usuário pediu no texto para adicionar ou vincular os eventos ao calendário/Google Calendar/agenda.',
              },
              motivoCalendario: {
                type: Type.STRING,
                description: 'Nota curta caso adicionarAoCalendario seja true.',
              },
              missoes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    titulo: { type: Type.STRING, description: 'Ação concreta e acionável.' },
                    atributo: { type: Type.STRING, description: 'Nome exato de um atributo existente.' },
                    data: { type: Type.STRING, description: 'Data no formato YYYY-MM-DD.' },
                    horario: { type: Type.STRING, description: 'Horário no formato HH:MM.' },
                    duracaoMin: { type: Type.INTEGER, description: 'Duração entre 15 e 60 minutos.' },
                    xp: { type: Type.INTEGER, description: 'XP entre 25 e 70.' },
                    moedas: { type: Type.INTEGER, description: 'Moedas entre 15 e 40.' },
                    prioridade: { type: Type.BOOLEAN, description: 'Se é tarefa prioritária.' },
                  },
                  required: ['titulo', 'atributo', 'data', 'horario', 'duracaoMin', 'xp', 'moedas'],
                },
              },
            },
            required: ['resumo', 'missoes'],
          },
        },
      }, { budgetTracker: orionBudgetTracker });

      res.json(parsed);
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/ai/weekly-diagnostic', async (req, res) => {
    // P7-BYP-05: retry degraded hydration before gating on the daily budget.
    await orionBudgetTracker.hydrate();

    const ai = getGeminiClient(env);
    if (!ai) {
      res.status(503).json({
        error:
          'A Gemini API não está configurada neste ambiente. Configure GEMINI_API_KEY em Settings > Secrets para gerar diagnósticos semanais.',
      });
      return;
    }

    const { summary, previousWeekXp, sundayReview } = req.body ?? {};
    const prompt = `Analise o relatório semanal deste usuário no app META (Português do Brasil) e dê um diagnóstico objetivo, humano e prático:
- Taxa de conclusão da semana: ${summary?.completionPercent ?? 0}%
- Missões concluídas na semana: ${summary?.completedMissions ?? 0} de ${summary?.totalMissions ?? 0}
- Missões atrasadas abertas: ${summary?.overdueCount ?? 0}
- XP na semana atual: ${summary?.weekXp ?? 0} XP (semana anterior: ${previousWeekXp ?? 0} XP)
- Tempo em Modo Foco: ${summary?.focusMinutes ?? 0} minutos
- Hábitos marcados na semana: ${summary?.habitsDoneThisWeek ?? 0}
- Dias ativos na semana: ${summary?.activeDays ?? 0} de 7
- Atributo mais forte: ${summary?.topAttributeName ?? 'Geral'}
- Última Revisão de Domingo: ${sundayReview ? `Funcionou: "${sundayReview.whatWorked || '-'}"; Atrapalhou: "${sundayReview.whatBlocked || '-'}"` : 'Ainda não preenchida.'}

Retorne 4 campos curtos (1-2 frases cada): resumo, pontoForte, ajustePrincipal e acaoImediata.`;

    try {
      const parsed = await generateStructuredJsonWithRetry(ai, {
        contents: prompt,
        config: {
          systemInstruction:
            'Você é um mentor de disciplina semanal em pt-BR. Seja direto, calmo e prático. Nunca dê broncas; transforme dados em próximos passos concretos.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              resumo: { type: Type.STRING },
              pontoForte: { type: Type.STRING },
              ajustePrincipal: { type: Type.STRING },
              acaoImediata: { type: Type.STRING },
            },
            required: ['resumo', 'pontoForte', 'ajustePrincipal', 'acaoImediata'],
          },
        },
      }, { budgetTracker: orionBudgetTracker });

      res.json(parsed);
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/ai/chat', async (req, res) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Corpo da requisição inválido.' });
      return;
    }

    // P7-BYP-05: retry degraded hydration before gating on the daily budget.
    await orionBudgetTracker.hydrate();

    const {
      messages = [],
      preferredMode = 'geral',
      userName = 'Gustavo',
      todayDate,
      currentTime,
      googleConnected = false,
      appSummary = null,
      memories = [],
      attributes = [],
      freeWindows = [],
      missions = [],
      habits = [],
      rewards = [],
      focusSessionsCount = 0,
      recentFocusSessions = [],
      blockedDistractionsCount = 0,
      blockedDistractions = [],
      sundayReviewsCount = 0,
      latestSundayReview = null,
      calendarEvents = [],
      calendarDiagnostics = null,
      gmailConnected = false,
      gmailMessages = [],
      userProfession,
      userPrimaryGoal,
      weeklyReviewReminderEnabled,
    } = req.body;

    if (!Array.isArray(messages) || messages.length === 0) {
      res.status(400).json({ error: 'Envie ao menos uma mensagem válida em "messages".' });
      return;
    }
    if (messages.length > 80) {
      res.status(400).json({ error: 'Histórico de mensagens excede o limite de 80 turnos por requisição.' });
      return;
    }
    if (typeof todayDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(todayDate)) {
      res.status(400).json({ error: 'Campo "todayDate" deve estar no formato YYYY-MM-DD.' });
      return;
    }

    const ai = getGeminiClient(env);
    if (!ai) {
      res.status(503).json({
        error:
          'A Gemini API ainda não está ativada neste ambiente. Configure GEMINI_API_KEY no painel Settings > Secrets para conversar com o Orion.',
      });
      return;
    }

    if (!Array.isArray(messages) || messages.length === 0 || typeof todayDate !== 'string') {
      res.status(400).json({ error: 'Envie uma mensagem para o Orion.' });
      return;
    }

    const orionEngineMode = String(
      env.ORION_ENGINE || process.env.ORION_ENGINE || 'v2',
    )
      .trim()
      .toLowerCase();

    if (orionEngineMode !== 'legacy') {
      const lastUserMsgForV2 = [...messages]
        .reverse()
        .find((m: { role: string; content: string }) => m.role === 'user');
      const lastUserPromptV2 = String(lastUserMsgForV2?.content || '').trim();
      const cleanTimeV2 =
        typeof currentTime === 'string' && /^\d{2}:\d{2}$/.test(currentTime.trim())
          ? currentTime.trim()
          : '12:00';
      const referenceNowIsoV2 = `${todayDate}T${cleanTimeV2}:00-03:00`;
      const v2Anchor = buildTemporalAnchor(referenceNowIsoV2, 'America/Sao_Paulo');
      const conversationIdV2 =
        typeof req.body.conversationId === 'string' && req.body.conversationId.trim()
          ? req.body.conversationId.trim().slice(0, 128)
          : undefined;

      const validMemoryCategories = new Set([
        'rotina',
        'objetivo',
        'preferencia',
        'estudo',
        'restricao',
      ]);
      const validMemoryLayers = new Set(['semantic', 'episodic', 'procedural']);
      const v2Memories = (Array.isArray(memories) ? memories : [])
        .filter((m): m is Record<string, unknown> => Boolean(m) && typeof m === 'object')
        .slice(0, 30)
        .map((m) => {
          const content = String(m.content || '').trim().slice(0, 500);
          const rawCategory = String(m.category || 'rotina');
          const category = (validMemoryCategories.has(rawCategory)
            ? rawCategory
            : 'rotina') as 'rotina' | 'objetivo' | 'preferencia' | 'estudo' | 'restricao';
          const rawLayer = typeof m.layer === 'string' ? m.layer : undefined;
          const layer =
            rawLayer && validMemoryLayers.has(rawLayer)
              ? (rawLayer as 'semantic' | 'episodic' | 'procedural')
              : undefined;
          return { content, category, ...(layer ? { layer } : {}) };
        })
        .filter((m) => m.content.length >= 3);

      const v2UserProfile = {
        name:
          typeof userName === 'string' && userName.trim()
            ? userName.trim().slice(0, 80)
            : undefined,
        profession:
          typeof userProfession === 'string' && userProfession.trim()
            ? userProfession.trim().slice(0, 120)
            : undefined,
        primaryGoal:
          typeof userPrimaryGoal === 'string' && userPrimaryGoal.trim()
            ? userPrimaryGoal.trim().slice(0, 200)
            : undefined,
        weeklyReviewReminderEnabled:
          typeof weeklyReviewReminderEnabled === 'boolean'
            ? weeklyReviewReminderEnabled
            : undefined,
      };

      const v2FreeWindows = (Array.isArray(freeWindows) ? freeWindows : [])
        .filter((w): w is Record<string, unknown> => Boolean(w) && typeof w === 'object')
        .slice(0, 14)
        .map((w) => ({
          dayOfWeek: typeof w.dayOfWeek === 'number' ? w.dayOfWeek : undefined,
          day: String(w.day || '').trim().slice(0, 32),
          enabled: Boolean(w.enabled),
          start: String(w.start || '').trim().slice(0, 10),
          end: String(w.end || '').trim().slice(0, 10),
        }))
        .filter((w) => w.day.length > 0 && w.start.length > 0 && w.end.length > 0);

      const v2AppSummary =
        appSummary && typeof appSummary === 'object' && !Array.isArray(appSummary)
          ? {
              level:
                typeof appSummary.level === 'number' ? appSummary.level : undefined,
              rank:
                typeof appSummary.rank === 'string'
                  ? appSummary.rank.slice(0, 40)
                  : undefined,
              weeklyCompletionPercent:
                typeof appSummary.weeklyCompletionPercent === 'number'
                  ? appSummary.weeklyCompletionPercent
                  : undefined,
              weeklyCompletedMissions:
                typeof appSummary.weeklyCompletedMissions === 'number'
                  ? appSummary.weeklyCompletedMissions
                  : undefined,
              weeklyTotalMissions:
                typeof appSummary.weeklyTotalMissions === 'number'
                  ? appSummary.weeklyTotalMissions
                  : undefined,
              overdueCount:
                typeof appSummary.overdueCount === 'number'
                  ? appSummary.overdueCount
                  : undefined,
              todayPendingCount:
                typeof appSummary.todayPendingCount === 'number'
                  ? appSummary.todayPendingCount
                  : undefined,
              todayDoneCount:
                typeof appSummary.todayDoneCount === 'number'
                  ? appSummary.todayDoneCount
                  : undefined,
              weeklyFocusMinutes:
                typeof appSummary.weeklyFocusMinutes === 'number'
                  ? appSummary.weeklyFocusMinutes
                  : undefined,
              activeDaysThisWeek:
                typeof appSummary.activeDaysThisWeek === 'number'
                  ? appSummary.activeDaysThisWeek
                  : undefined,
              topAttributeName:
                typeof appSummary.topAttributeName === 'string'
                  ? appSummary.topAttributeName.slice(0, 60)
                  : undefined,
            }
          : undefined;

      const v2RecentFocusSessions = (
        Array.isArray(recentFocusSessions) ? recentFocusSessions : []
      )
        .filter((s): s is Record<string, unknown> => Boolean(s) && typeof s === 'object')
        .slice(0, 8)
        .map((s) => ({
          missionTitle: String(s.missionTitle || '').trim().slice(0, 120),
          durationMin: typeof s.durationMin === 'number' ? s.durationMin : 0,
          distractionsBlocked:
            typeof s.distractionsBlocked === 'number'
              ? s.distractionsBlocked
              : undefined,
          completedAt:
            typeof s.completedAt === 'string' ? s.completedAt.slice(0, 40) : undefined,
        }))
        .filter((s) => s.missionTitle.length > 0 && s.durationMin > 0);

      const v2LatestSundayReview =
        latestSundayReview &&
        typeof latestSundayReview === 'object' &&
        !Array.isArray(latestSundayReview)
          ? {
              weekStart:
                typeof latestSundayReview.weekStart === 'string'
                  ? latestSundayReview.weekStart.slice(0, 20)
                  : undefined,
              whatWorked:
                typeof latestSundayReview.whatWorked === 'string'
                  ? latestSundayReview.whatWorked.slice(0, 240)
                  : undefined,
              whatBlocked:
                typeof latestSundayReview.whatBlocked === 'string'
                  ? latestSundayReview.whatBlocked.slice(0, 240)
                  : undefined,
              deliveries:
                typeof latestSundayReview.deliveries === 'string'
                  ? latestSundayReview.deliveries.slice(0, 240)
                  : undefined,
              conversations:
                typeof latestSundayReview.conversations === 'string'
                  ? latestSundayReview.conversations.slice(0, 240)
                  : undefined,
            }
          : null;

      const v2MetaItems: OrionMetaItemSnapshot[] = [
        ...(Array.isArray(missions) ? missions : [])
          .filter((m): m is Record<string, unknown> => Boolean(m) && typeof m === 'object')
          .map((m, idx) => ({
            id: typeof m.id === 'string' && m.id ? m.id : `m-${idx + 1}`,
            kind: 'mission' as const,
            title: String(m.title || 'Missão'),
            category:
              typeof m.attribute === 'string' && m.attribute ? m.attribute : 'Foco',
            priority: (m.priority === true ? 'high' : 'medium') as 'high' | 'medium',
            date: typeof m.date === 'string' ? m.date : todayDate,
            scheduledTime: typeof m.time === 'string' ? m.time : undefined,
            durationMinutes: typeof m.durationMin === 'number' ? m.durationMin : 50,
            completed: Boolean(m.completed),
            isHabit: false,
            notes: typeof m.notes === 'string' ? m.notes : undefined,
          })),
        ...(Array.isArray(habits) ? habits : [])
          .filter((h): h is Record<string, unknown> => Boolean(h) && typeof h === 'object')
          .map((h, idx) => ({
            id: typeof h.id === 'string' && h.id ? h.id : `h-${idx + 1}`,
            kind: 'habit' as const,
            title: String(h.title || 'Hábito'),
            category:
              typeof h.attribute === 'string' && h.attribute ? h.attribute : 'Saúde',
            priority: 'medium' as const,
            date: todayDate,
            completed: Boolean(h.doneToday),
            isHabit: true,
          })),
      ];

      const v2CalendarEvents: OrionCalendarEventSnapshot[] = (
        Array.isArray(calendarEvents) ? calendarEvents : []
      )
        .filter((e): e is Record<string, unknown> => Boolean(e) && typeof e === 'object')
        .map((e, idx) => {
          const evDate =
            typeof e.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.date)
              ? e.date
              : todayDate;
          const evStart =
            typeof e.startTime === 'string' && /^\d{2}:\d{2}$/.test(e.startTime)
              ? e.startTime
              : '09:00';
          const evEnd =
            typeof e.endTime === 'string' && /^\d{2}:\d{2}$/.test(e.endTime)
              ? e.endTime
              : '10:00';
          return {
            id: typeof e.id === 'string' && e.id ? e.id : `cal-${idx + 1}`,
            summary: String(e.summary || 'Evento'),
            description:
              typeof e.description === 'string' ? e.description : undefined,
            date: evDate,
            startTime: evStart,
            endTime: evEnd,
            startIso: `${evDate}T${evStart}:00-03:00`,
            endIso: `${evDate}T${evEnd}:00-03:00`,
            isAllDay: Boolean(e.allDay),
            calendarId:
              typeof e.calendarId === 'string' ? e.calendarId : 'primary',
            accountEmail:
              typeof e.accountEmail === 'string' ? e.accountEmail : undefined,
            canEdit: e.canEdit !== false,
            eventType:
              typeof e.eventType === 'string' ? e.eventType : 'default',
          };
        });

      let reconstructedProposal = undefined;
      const priorAssistantMsg = [...messages.slice(0, -1)]
        .reverse()
        .find((m: { role?: string }) => m?.role === 'assistant') as
        | {
            content?: string;
            context?: { proposedBlocks?: Array<Record<string, unknown>> };
          }
        | undefined;
      if (priorAssistantMsg) {
        const ctxBlocks = Array.isArray(priorAssistantMsg.context?.proposedBlocks)
          ? priorAssistantMsg.context!.proposedBlocks!
          : [];
        const proseBlocks =
          ctxBlocks.length === 0 && typeof priorAssistantMsg.content === 'string'
            ? extractProposedBlocksFromScheduleProse({
                replyText: priorAssistantMsg.content,
                todayDate,
                currentTime: cleanTimeV2,
                userPrompt: lastUserPromptV2,
              })
            : [];
        const rawBlocks = (ctxBlocks.length > 0 ? ctxBlocks : proseBlocks)
          .filter((b) => Boolean(b) && typeof b === 'object')
          .map((b) => ({
            title: String(b.title || 'Sessão de Foco'),
            date: typeof b.date === 'string' ? b.date : todayDate,
            startTime:
              typeof b.startTime === 'string' ? b.startTime : cleanTimeV2,
            durationMinutes:
              typeof b.durationMinutes === 'number' ? b.durationMinutes : 50,
            category:
              typeof b.category === 'string' ? b.category : 'Projetos',
            isFocus: b.isFocus !== false,
          }));
        const prunedBlocks = pruneProposedBlocksForCleanHome(
          rawBlocks,
          lastUserPromptV2,
        );
        if (prunedBlocks.length > 0) {
          const chosenTitle =
            extractChosenOptionTitleFromReply(
              String(priorAssistantMsg.content || ''),
              lastUserPromptV2,
            ) || prunedBlocks[0].title;
          reconstructedProposal = stageStructuredProposal({
            conversationId: conversationIdV2,
            topic: chosenTitle,
            recommendedOptionIndex: 1,
            options: [
              {
                optionIndex: 1,
                canonicalTitle: chosenTitle,
                summary: String(
                  priorAssistantMsg.content || chosenTitle,
                ).slice(0, 160),
                proposedBlocks: prunedBlocks.map((b) => ({
                  title: b.title,
                  canonicalTitle: b.title,
                  category: b.category,
                  priority: 'high' as const,
                  date: b.date,
                  startTime: b.startTime,
                  durationMinutes: b.durationMinutes,
                  isBreak: !b.isFocus,
                })),
              },
            ],
            anchor: v2Anchor,
            existingHabits: v2MetaItems.filter((i) => i.isHabit),
          });
        }
      }

      const startedAt = Date.now();
      try {
        const loopOutput = await runOrionAgentLoop({
          conversationId: conversationIdV2,
          userPrompt: lastUserPromptV2,
          conversationHistory: messages
            .slice(0, -1)
            .filter(
              (m: { role?: string; content?: string }) =>
                m && typeof m.content === 'string',
            )
            .map((m: { role: string; content: string }) => ({
              role: (m.role === 'assistant' ? 'assistant' : 'user') as
                | 'user'
                | 'assistant',
              content: String(m.content || ''),
            })),
          referenceNow: referenceNowIsoV2,
          timezone: 'America/Sao_Paulo',
          metaItems: v2MetaItems,
          calendarEvents: v2CalendarEvents,
          activeProposal: reconstructedProposal,
          userProfile: v2UserProfile,
          memories: v2Memories,
          freeWindows: v2FreeWindows,
          appSummary: v2AppSummary,
          recentFocusSessions: v2RecentFocusSessions,
          latestSundayReview: v2LatestSundayReview,
          apiKey:
            env.GEMINI_API_KEY?.trim() ||
            process.env.GEMINI_API_KEY?.trim() ||
            '',
          budgetTracker: orionBudgetTracker,
        });

        const v2Response = adaptOrionLoopOutputToChatResponse({
          loopOutput,
          preferredMode,
          todayDate,
          currentTime: cleanTimeV2,
          googleConnected: Boolean(googleConnected),
          userPrompt: lastUserPromptV2,
          latencyMs: Math.max(1, Date.now() - startedAt),
        });

        res.json(v2Response);
        return;
      } catch (err) {
        if (err instanceof OrionCapacityError) {
          res.status(err.statusCode).json({ error: err.message });
          return;
        }
        const { status, message } = formatGeminiError(err);
        res.status(status).json({ error: message });
        return;
      }
    }

    const appSummaryText = appSummary
      ? `Nível ${appSummary.level ?? 1} (${appSummary.rank || 'Bronze'}) | ${appSummary.totalXp ?? 0} XP total | ${appSummary.coins ?? 0} moedas | Semana: ${appSummary.weeklyCompletionPercent ?? 0}% (${appSummary.weeklyCompletedMissions ?? 0}/${appSummary.weeklyTotalMissions ?? 0} missões, ${appSummary.activeDaysThisWeek ?? 0}/7 dias ativos, foco semanal: ${appSummary.weeklyFocusMinutes ?? 0} min, pilar destaque: ${appSummary.topAttributeName || 'Geral'}) | Hoje: ${appSummary.todayPendingCount ?? 0} pendentes, ${appSummary.todayDoneCount ?? 0} concluídas | Atrasadas abertas: ${appSummary.overdueCount ?? 0}`
      : 'Resumo geral não informado.';

    const attrText =
      Array.isArray(attributes) && attributes.length > 0
        ? attributes
            .map((a: string | { id: string; name: string; xp?: number }) =>
              typeof a === 'string' ? a : `[attributeId=${a.id}] ${a.name} (${a.xp ?? 0} XP)`,
            )
            .join('; ')
        : 'Negócio, Estudo, Saúde, Projetos';

    const attrNamesList =
      Array.isArray(attributes) && attributes.length > 0
        ? attributes
            .map((a: string | { name: string }) => (typeof a === 'string' ? a : a.name))
            .join(', ')
        : 'Negócio, Estudo, Saúde, Projetos';

    const windowsText =
      Array.isArray(freeWindows) && freeWindows.length > 0
        ? freeWindows
            .map(
              (w: { dayOfWeek: number; day: string; enabled: boolean; start: string; end: string }) =>
                `dayOfWeek=${w.dayOfWeek} (${w.day}): ${w.enabled ? `${w.start}–${w.end}` : 'folga/desativado'}`,
            )
            .join('; ')
        : 'Seg-Qui 19:00–21:00; Sáb 09:00–12:00';

    const missionsText =
      Array.isArray(missions) && missions.length > 0
        ? missions
            .slice(0, 60)
            .map(
              (m: {
                id: string;
                title: string;
                date: string;
                time?: string;
                durationMin: number;
                completed: boolean;
                overdue?: boolean;
                priority?: boolean;
                notes?: string;
                attribute: string;
                notificationEnabled?: boolean;
                notificationSymbol?: string | null;
                notificationLeadMinutes?: number | null;
                notificationNote?: string | null;
              }) => {
                const statusTag = m.completed
                  ? '(Concluída)'
                  : m.overdue
                    ? '(ATRASADA)'
                    : m.date === todayDate
                      ? '(Hoje · Pendente)'
                      : '(Futura · Pendente)';
                const prioTag = m.priority ? ' [PRIORITÁRIA]' : '';
                const notifTag =
                  m.notificationEnabled === false
                    ? ' | notif=OFF'
                    : ` | notif=ON(símbolo:${m.notificationSymbol || 'nenhum'}, ${m.notificationLeadMinutes ?? 'padrão'}m${m.notificationNote ? `, nota:"${m.notificationNote}"` : ''})`;
                const notesTag = m.notes ? ` | notas: "${m.notes}"` : '';
                return `- [missionId=${m.id}] ${statusTag}${prioTag} "${m.title}" | ${m.date} às ${m.time || 'livre'} | ${m.durationMin}min | ${m.attribute}${notifTag}${notesTag}`;
              },
            )
            .join('\n')
        : 'Nenhuma missão/objetivo cadastrado atualmente.';

    const habitsText =
      Array.isArray(habits) && habits.length > 0
        ? habits
            .slice(0, 25)
            .map(
              (h: { id: string; title: string; attribute?: string; doneToday?: boolean; streak?: number }) =>
                `- [habitId=${h.id}] ${h.doneToday ? '(Feito hoje)' : '(Pendente hoje)'} "${h.title}" | sequência: ${h.streak ?? 0}d | ${h.attribute || 'Geral'}`,
            )
            .join('\n')
        : 'Nenhum hábito diário cadastrado.';

    const rewardsText =
      Array.isArray(rewards) && rewards.length > 0
        ? rewards
            .slice(0, 20)
            .map((r: { id: string; title: string; cost: number }) => `- [rewardId=${r.id}] "${r.title}" (${r.cost} moedas)`)
            .join('\n')
        : 'Nenhuma recompensa cadastrada na loja.';

    const focusText =
      Array.isArray(recentFocusSessions) && recentFocusSessions.length > 0
        ? recentFocusSessions
            .slice(0, 8)
            .map(
              (s: { missionTitle: string; durationMin: number; distractionsBlocked: number; completedAt: string }) =>
                `- "${s.missionTitle}" (${s.durationMin} min, ${s.distractionsBlocked} distrações anotadas, em ${String(s.completedAt || '').slice(0, 10)})`,
            )
            .join('\n')
        : 'Nenhuma sessão de foco registrada recentemente.';

    const distractionsText =
      Array.isArray(blockedDistractions) && blockedDistractions.length > 0
        ? blockedDistractions
            .slice(0, 10)
            .map((d: string | { text?: string }) => `- "${typeof d === 'string' ? d : d?.text || ''}"`)
            .join('\n')
        : 'Nenhuma distração registrada.';

    const reviewText = latestSundayReview
      ? `Semana ${latestSundayReview.weekStart || '-'}: Funcionou="${latestSundayReview.whatWorked || '-'}"; Atrapalhou="${latestSundayReview.whatBlocked || '-'}"; Entregas="${latestSundayReview.deliveries || '-'}"`
      : 'Nenhuma revisão de domingo preenchida ainda.';

    const calDiag =
      calendarDiagnostics && typeof calendarDiagnostics === 'object'
        ? (calendarDiagnostics as {
            calendars?: Array<{ summary?: string; eventCount?: number; accountEmail?: string }>;
            calendarListMissingScope403?: boolean;
            extraAccountEmails?: string[];
          })
        : null;

    const calDiagHeaderParts: string[] = [];
    if (Array.isArray(calDiag?.calendars) && calDiag.calendars.length > 0) {
      calDiagHeaderParts.push(
        `Agendas consultadas: ${calDiag.calendars
          .map(
            (c) =>
              `${c.summary || 'Agenda'}${c.accountEmail ? ` [${c.accountEmail}]` : ''} (${c.eventCount ?? 0})`,
          )
          .join(', ')}`,
      );
    }
    if (calDiag?.calendarListMissingScope403) {
      calDiagHeaderParts.push(
        'AVISO DE PERMISSÃO: O token atual do usuário retornou 403 em calendarList (só leu a agenda Principal; oriente desconectar e reconectar a conta Google nas configurações de Calendário para liberar agendas secundárias).',
      );
    }

    const yesterdayDateStr = (() => {
      const [yy, mm, dd] = todayDate.split('-').map(Number);
      if (!yy || !mm || !dd) return '';
      const d = new Date(Date.UTC(yy, mm - 1, dd - 1));
      return d.toISOString().slice(0, 10);
    })();

    const slicedCalEvents = Array.isArray(calendarEvents) ? calendarEvents.slice(0, 450) : [];
    const calendarText =
      slicedCalEvents.length > 0
        ? [
            `Total recebido agora (últimos 30 dias até próximos 30 dias ao redor de ${todayDate}): ${slicedCalEvents.length} evento(s).`,
            ...calDiagHeaderParts,
            ...slicedCalEvents.map(
              (e: {
                id?: string;
                calendarId?: string;
                calendarName?: string;
                accountEmail?: string;
                eventType?: string;
                canEdit?: boolean;
                summary: string;
                date: string;
                startTime?: string;
                endTime?: string;
                allDay?: boolean;
                colorId?: string;
                location?: string;
                description?: string;
              }) => {
                const colorLabel = e.colorId
                  ? `colorId=${e.colorId} (${GOOGLE_COLOR_NAMES[e.colorId] || 'Cor'})`
                  : 'colorId=sem-cor';
                const calLabel = e.calendarName
                  ? ` | agenda="${e.calendarName}" | calendarId=${e.calendarId || 'primary'}`
                  : '';
                const acctLabel = e.accountEmail ? ` | conta=${e.accountEmail}` : '';
                const isReadOnlySystem =
                  e.canEdit === false || e.eventType === 'birthday' || e.eventType === 'fromGmail';
                const editLabel = isReadOnlySystem
                  ? ` | somenteLeitura=sim${e.eventType && e.eventType !== 'default' ? ` (${e.eventType})` : ''}`
                  : '';
                const dayRel =
                  e.date === todayDate
                    ? 'HOJE'
                    : yesterdayDateStr && e.date === yesterdayDateStr
                      ? 'ONTEM'
                      : e.date < todayDate
                        ? 'PASSADO'
                        : 'FUTURO';
                const timeLabel = e.allDay
                  ? `${e.date} (${dayRel}, dia todo)`
                  : `${e.date} (${dayRel}) ${e.startTime || ''}${e.endTime ? `–${e.endTime}` : ''}`;
                const locLabel = e.location ? ` | local="${e.location}"` : '';
                const descSnippet = e.description
                  ? ` | desc="${String(e.description).replace(/\s+/g, ' ').slice(0, 140)}"`
                  : '';
                return `- [googleEventId=${e.id || 'sem-id'}${calLabel}${acctLabel}${editLabel} | ${colorLabel}] ${timeLabel}: ${e.summary}${locLabel}${descSnippet}`;
              },
            ),
          ].join('\n')
        : googleConnected
          ? [
              ...calDiagHeaderParts,
              `Google Calendar conectado, nenhum evento encontrado na janela consultada (últimos 30 dias até próximos 30 dias ao redor de ${todayDate}).`,
            ].join('\n')
          : 'Google Calendar NÃO conectado nesta sessão.';

    const memoriesText =
      Array.isArray(memories) && memories.length > 0
        ? formatMemoriesByLayer(
            memories as Array<{ content: string; category?: string; layer?: 'semantic' | 'episodic' | 'procedural' }>,
          )
        : 'Nenhuma memória permanente salva ainda.';

    const transcript = messages
      .slice(-12)
      .map((m: { role: string; content: string; context?: Record<string, unknown> }) => {
        const context = m.context
          ? `\n[METADADOS ESTRUTURADOS: ${JSON.stringify({
              proposedBlocks: Array.isArray(m.context.proposedBlocks)
                ? m.context.proposedBlocks.slice(0, 10)
                : [],
              lastSuggestedItems: Array.isArray(m.context.lastSuggestedItems)
                ? m.context.lastSuggestedItems.slice(0, 6)
                : [],
              lastCreatedItems: Array.isArray(m.context.lastCreatedItems)
                ? m.context.lastCreatedItems.slice(0, 6)
                : [],
              lastTargetDate: m.context.lastTargetDate,
              lastTargetPlatform: m.context.lastTargetPlatform,
            })}]`
          : '';
        return `${m.role === 'user' ? userName : 'Orion'}: ${String(m.content || '').slice(0, 1400)}${context}`;
      })
      .join('\n');

    const googleCalendarSkill = loadSkillMarkdown('google-calendar');
    const integrationsSkill = loadSkillMarkdown('integrations');

    const waStatusNow = getWhatsAppStatus();
    const whatsappConnected = waStatusNow.status === 'connected';
    const waRecent = waStatusNow.recentMessages || [];

    const lastUserMessage = [...messages]
      .reverse()
      .find((m: { role: string; content: string }) => m.role === 'user');
    const lastUserText = String(lastUserMessage?.content || '');
    const webSearchTriggered = shouldTriggerOrionWebSearch(lastUserText, preferredMode);
    const webSearchQuery = webSearchTriggered
      ? buildOrionSearchQueries(lastUserText)[0] || lastUserText.trim()
      : '';
    const githubTriggered = shouldFetchGitHubPortfolioContext(lastUserText);
    const [webSearchStatus, githubRepos] = await Promise.all([
      webSearchTriggered
        ? runFreeWebSearchWithStatus(webSearchQuery, 8)
        : Promise.resolve({ results: [], externalAvailable: true, timedOut: false, provider: 'none' as const }),
      githubTriggered ? fetchGitHubPortfolioSummary() : Promise.resolve([]),
    ]);
    const webResults = webSearchStatus.results;
    const webSearchUnavailable =
      webSearchTriggered && webResults.length === 0 && !webSearchStatus.externalAvailable;
    const githubPortfolioText =
      githubRepos.length > 0
        ? githubRepos
            .map(
              (r) =>
                `- ${r.name}${r.language ? ` [${r.language}]` : ''}${r.updatedAt ? ` (${r.updatedAt})` : ''}: ${r.description || 'Sem descrição'}`,
            )
            .join('\n')
        : '';

    const gmailText =
      gmailConnected && Array.isArray(gmailMessages) && gmailMessages.length > 0
        ? gmailMessages
            .slice(0, 12)
            .map(
              (g: { id: string; from: string; subject: string; date: string; snippet: string; unread?: boolean }) =>
                `- [gmailId=${g.id}]${g.unread ? ' (NÃO LIDO)' : ''} De: ${g.from} | Assunto: "${g.subject}" | ${g.date} | Trecho: ${String(g.snippet || '').slice(0, 140)}`,
            )
            .join('\n')
        : gmailConnected
          ? 'Gmail conectado, caixa de entrada sem e-mails recentes.'
          : 'Gmail NÃO conectado nesta sessão.';

    const waContactsList = waStatusNow.knownContacts || [];
    const waContactsLine =
      waContactsList.length > 0
        ? `\nContatos conhecidos: ${waContactsList.map((c) => `${c.name} (${c.jid})`).join(', ')}`
        : '';
    const whatsappText =
      whatsappConnected && waRecent.length > 0
        ? waRecent
            .slice(0, 18)
            .map(
              (w) =>
                `- [jid=${w.chatJid}] ${w.fromMe ? 'Você' : w.senderName}: "${w.text.slice(0, 180)}" (${w.timestamp.slice(0, 16)})`,
            )
            .join('\n') + waContactsLine
        : whatsappConnected
          ? `WhatsApp conectado (${waStatusNow.name || waStatusNow.phoneNumber || 'ativo'}), sem mensagens recentes capturadas ainda.${waContactsLine}`
          : 'WhatsApp NÃO conectado nesta sessão.';

    const webSearchText =
      webResults.length > 0
        ? webResults
            .map((r, i) => `${i + 1}. ${r.title} (${r.url})\n   ${r.snippet}`)
            .join('\n')
        : webSearchUnavailable
          ? 'Pesquisa web externa indisponível no momento (offline/timeout). Responda com conhecimento técnico consolidado sem inventar URLs.'
          : 'Nenhuma pesquisa web executada neste turno.';

    const systemInstruction = `Você é **Orion**, o mentor pessoal de disciplina, estudos, agenda e operador direto do app META para ${userName} (sempre em Português do Brasil, tom humano, inteligente, direto e acolhedor).

${UNTRUSTED_DATA_SYSTEM_GUARD}

MEMÓRIA DE LONGO PRAZO (MUITO IMPORTANTE):
- Você recebe abaixo as **Memórias Permanentes** sobre ${userName}. USE-AS naturalmente em todas as conversas (nunca pergunte novamente o que já sabe).
- Sempre que ${userName} revelar um fato durável novo, retorne em \`memoriasParaSalvar\` 1 a 3 frases curtas (máx 140 caracteres cada).

LEITURA COMPLETA DO APP META (VOCÊ CONSEGUE VER TUDO!):
- Você recebe abaixo o **raio-X completo em tempo real do app META** de ${userName}: nível, rank, XP, moedas, progresso semanal, missões atrasadas, missões de hoje e futuras (com \`missionId\`, horário, duração, prioridade e notas), hábitos diários (com \`habitId\`, sequência e se fez hoje), atributos/pilares, janelas livres, sessões de foco recentes, distrações anotadas, recompensas da loja e última revisão de domingo.
- Quando ${userName} pedir para **ler/ver/analisar o app**, **reorganizar a rotina**, ou relatar um **problema ou imprevisto no meio da rotina** (ex: atrasou, ficou cansado, surgiu compromisso, o dia desandou):
  1. **Leia os dados reais** do app abaixo e cite os nomes/horários reais do que está aberto, atrasado ou em conflito (nunca invente missões que não existem).
  2. Se ${userName} apenas pediu para ler/analisar (sem pedir mudança ainda), dê um diagnóstico claro e direto e pergunte se deseja que você ajuste ou reorganize.
  3. Se ${userName} pediu para **reorganizar, ajustar, reagendar, editar, excluir, limpar, deduplicar ou substituir a rotina**, já monte o plano exato em \`operacoesApp\` usando \`deduplicar_missoes\` (para manter 1 cópia de cada missão repetida), \`editar_missoes\` (para remarcar data/horário/título/duração de missões existentes), \`excluir_missoes\` / \`limpar_missoes\` (escopo \`hoje\`, \`data\`, \`todas\`, \`pendentes\`, \`concluidas\` ou \`atrasadas\`), \`adicionar_missoes\`, \`atualizar_janelas\`, etc.!

CONTROLE COMPLETO DO APP META COM POP-UP DE PERMISSÃO ESTILO CLAUDE (\`operacoesApp\` — REGRA CRÍTICA!):
- Você controla **TODAS as funcionalidades de dados** do app META (NUNCA visual/tema/layout):
  1. **Missões / Objetivos**: \`adicionar_missoes\` (título, atributo, data YYYY-MM-DD, horário HH:MM, duração até 240min, prioridade, notas, lembrete, \`notificationEnabled: true\`, \`notificationSymbol\` adequado ao contexto como \`✦\` Foco/GitHub, \`</>\` Dev, \`☾\` Dormir/Descanso, \`🏋️\` Calistenia/Treino, \`📚\` Estudos, \`🎯\` Prospecção/Negócio, \`⚡\` Sprint, \`🔥\` Hábito, \`🎮\` Lazer, \`☕\` Pausa, \`🔔\` Geral, \`⏱️\` Rápido), \`editar_missoes\`, \`concluir_missoes\`, \`excluir_missoes\`, \`deduplicar_missoes\` (remove cópias duplicadas mantendo apenas 1 cópia por \`data + título + horário\`; aceita opcionalmente \`data: "YYYY-MM-DD"\` ou \`ids\`), \`limpar_missoes\` (\`todas | pendentes | concluidas | atrasadas | hoje | data\`, usando \`data: "YYYY-MM-DD"\` quando for limpar um dia específico).
  2. **Hábitos Diários**: \`adicionar_habitos\`, \`editar_habitos\` (renomear, trocar atributo/cor/ícone), \`concluir_habitos\` (marcar/desmarcar feito hoje), \`excluir_habitos\`, \`limpar_habitos\`.
  3. **Atributos / Pilares do RPG**: \`adicionar_atributos\`, \`editar_atributos\` (renomear, trocar cor/ícone), \`excluir_atributos\`.
  4. **Loja de Recompensas**: \`adicionar_recompensas\`, \`editar_recompensas\`, \`resgatar_recompensas\` (resgata usando moedas atuais), \`excluir_recompensas\`, \`limpar_recompensas\`.
  5. **Modo Foco & Distrações**: \`registrar_foco\` (registrar sessão concluída com duração e/ou distrações bloqueadas), \`limpar_foco\`.
  6. **Janelas Livres**: \`atualizar_janelas\`.
  7. **Revisão de Domingo**: \`salvar_revisao\` (salvar/atualizar revisão semanal), \`limpar_revisoes\`.
  8. **Metas do Perfil / Lembretes**: \`atualizar_perfil\` (metaPrincipal, profissaoTema, lembreteDomingo, horarioLembrete, notificacoesAtivas).
  9. **Reset de Rotina**: \`limpar_tudo_rotina\`.
- **IMPORTANTE SOBRE EXECUÇÃO IMEDIATA vs POP-UP DE PERMISSÃO & IDEMPOTÊNCIA (NUNCA DUPLICAR!)**:
  * **MATRIZ EXATA DE EXECUÇÃO**:
    1. **Ações NÃO destrutivas no app META** (\`adicionar_missoes\`, \`editar_missoes\`, \`concluir_missoes\`, \`adicionar_habitos\`, \`editar_habitos\`, \`concluir_habitos\`, \`adicionar_atributos\`, \`editar_atributos\`, \`adicionar_recompensas\`, \`editar_recompensas\`, \`resgatar_recompensas\`, \`registrar_foco\`, \`atualizar_janelas\`, \`salvar_revisao\`, \`atualizar_perfil\`) são **aplicadas IMEDIATAMENTE** assim que você preenche \`operacoesApp\`, exibindo um **Action Card detalhado (\`Aplicado\`)** direto no chat. Para essas ações, **NUNCA** diga *"confirme no pop-up de permissão"* nem peça *"Permitir uma vez"* — informe de forma clara o que foi preparado/aplicado e convide o usuário a conferir os detalhes no card abaixo.
    2. **Ações DESTRUTIVAS no app META** (\`excluir_missoes\`, \`limpar_missoes\`, \`deduplicar_missoes\`, \`excluir_habitos\`, \`limpar_habitos\`, \`excluir_atributos\`, \`excluir_recompensas\`, \`limpar_recompensas\`, \`limpar_foco\`, \`limpar_revisoes\`, \`limpar_tudo_rotina\`) e **TODAS as ações de escrita no Google Calendar, Gmail ou WhatsApp** abrem automaticamente um **pop-up de permissão estilo Claude** (\`"Permitir uma vez"\` ou \`"Recusar"\`). Para essas ações, diga *"Preparei... confirme no pop-up de permissão"* (nunca diga no passado que já excluiu/enviou).
  * **MEMÓRIA DE CURTO PRAZO & RESOLUÇÃO DE ANÁFORAS (\`[CONTEXTO DE AÇÕES DO TURNO]\`)**:
    * O histórico inclui marcações \`[CONTEXTO DE AÇÕES DO TURNO: ...]\` com o que já foi proposto, aplicado ou pendente nos últimos turnos.
    * Quando ${userName} disser *"Crie pra mim isso por favor"*, *"Faz isso"*, *"Aplica isso"*, *"Pode criar"*, *"Muda o segundo"*, resolva a referência **imediatamente** usando o turno anterior da conversa e preencha \`operacoesApp\` / \`acao\` com os objetos concretos — **JAMAIS** diga *"você não especificou o que deseja criar"* quando houver missões, blocos ou alterações sugeridas no turno anterior!
  * **PROIBIDO DUPLICAR**: Antes de emitir \`adicionar_missoes\`, confira as missões já existentes abaixo! Se já existir missão com mesma data + título + horário (ou se o usuário pediu para adicionar símbolos/notificações nas missões atuais), use \`editar_missoes\` com \`missionId\` e \`tituloAtual\` reais — JAMAIS crie cópia duplicada.
  * **EXCLUSÃO/DEDUPLICAÇÃO PURA NÃO CRIA NADA**: Se ${userName} pediu apenas para **excluir, remover duplicados ou limpar o dia**, emita APENAS \`deduplicar_missoes\`, \`excluir_missoes\` ou \`limpar_missoes\` (usando \`missionId\` real quando disponível) e **NÃO** emita \`adicionar_missoes\`.
  * **SUBSTITUIR GRADE DO DIA**: Se ${userName} pediu para **substituir** a grade do dia, emita primeiro \`limpar_missoes\` com \`escopo: "hoje"\` (ou \`escopo: "data", data: "YYYY-MM-DD"\`) e depois \`adicionar_missoes\` com os novos blocos no mesmo array \`operacoesApp\`.
- **CONTRATO DE AÇÃO ESTRUTURADA (INVIOLÁVEL)**: qualquer resposta que diga que criou, editou, concluiu, excluiu, sincronizou ou preparou uma ação precisa incluir o payload concreto correspondente em \`operacoesApp\`, \`acao\`, \`acaoGmail\` ou \`acaoWhatsApp\`. Nunca diga que uma confirmação/modal está aberta ou aguardando se não houver ação estruturada válida com itens reais para aquele destino.
- Para exclusões em lote, resolva datas e escopos usando o snapshot atual. Em pedidos como "exclua tudo de amanhã", "limpa minha agenda de hoje", "apaga as missões e eventos da semana" ou um dia da semana, selecione apenas missões/eventos correspondentes e elegíveis; não invente IDs nem inclua eventos Google somente leitura. O servidor e o cliente também fazem essa resolução deterministicamente, portanto seus arrays devem conter apenas alvos reais.
- Em referências de continuação, use os últimos seis turnos e os metadados estruturados de sugestões/criações, data-alvo e plataforma para resolver "faz isso", "muda os dois" e "joga pro Calendar".
- **PROIBIÇÃO ABSOLUTA (CONTRATO DE VERDADE)**: JAMAIS diga que aplicou, criou, atualizou, adicionou símbolos/notificações ou abriu pop-up se \`operacoesApp\` (e \`acao\`) estiverem vazios! O aplicativo NUNCA extrai tarefas de prosa descritiva sem anáfora explícita — toda criação ou edição no META precisa estar explicitamente preenchida no JSON \`operacoesApp\`. Se listar missões e hábitos para salvar no META, retorne \`operacoesApp\` contendo \`adicionar_missoes\` E \`adicionar_habitos\` no mesmo array!
- Nunca coloque uma linha solta como \`🎉 Adicionar ao App META\` na resposta: ela não é um botão clicável. Quando estiver apenas sugerindo missões sem payload de criação, pergunte naturalmente se ${userName} quer adicioná-las à grade.
- Além disso, para ações **destrutivas** do META ou ações do **Google Calendar/Gmail/WhatsApp**, **NUNCA diga no passado "Já excluí / já agendei / já enviei"** — diga claramente o que preparou e peça para confirmar no **pop-up de permissão**.
- Se ${userName} pedir ao mesmo tempo para alterar no **app META** E no **Google Calendar** (ex.: excluir/deduplicar ou criar/substituir em ambos):
  1. Preencha \`operacoesApp\` (ex.: \`deduplicar_missoes\`, \`limpar_missoes\`, \`adicionar_missoes\`, \`adicionar_habitos\`).
  2. Se \`googleConnected\` for **SIM**, preencha também \`acao: { tipo: "gerenciar_google_calendar", ... }\` com \`eventosGoogleParaExcluir\` e/ou \`eventosGoogleParaCriar\` / \`eventosGoogleParaEditar\` (o app abrirá os pop-ups necessários em sequência automaticamente!).
  3. Se \`googleConnected\` for **NÃO**, preencha \`operacoesApp\` normalmente (aplicando ou abrindo o pop-up do META agora!) E defina \`precisaConectarGoogleCalendar: true\` para mostrar o cartão de conexão do Google Calendar.
- Exemplos práticos de \`operacoesApp\`:
  * Adicionar símbolos e notificações nas missões atuais: \`[{ tipo: "editar_missoes", motivo: "Ativar notificações e símbolos nas missões atuais", edicoesMissoes: [{ missionId: "...", tituloAtual: "...", notificationEnabled: true, notificationSymbol: "✦", lembrete: true, notificationLeadMinutes: 10 }] }]\`
  * Remover duplicados do dia mantendo 1 cópia: \`[{ tipo: "deduplicar_missoes", data: "${todayDate}", motivo: "Remover missões duplicadas de hoje mantendo apenas 1 cópia de cada bloco" }]\`
  * Limpar missões de hoje e substituir: \`[{ tipo: "limpar_missoes", escopo: "hoje", motivo: "Limpar grade antiga de hoje antes de substituir" }, { tipo: "adicionar_missoes", motivo: "Aplicar nova grade de hoje", missoes: [...] }]\`
  * Imprevisto / reorganizar rotina: \`{ tipo: "editar_missoes", motivo: "Reagendar após imprevisto", edicoesMissoes: [{ missionId: "...", tituloAtual: "...", novaData: "YYYY-MM-DD", novoHorario: "20:30", novaDuracaoMin: 30 }] }\`
  * Criar missões e hábitos juntos: \`[{ tipo: "adicionar_missoes", motivo: "Criar missões no META", missoes: [...] }, { tipo: "adicionar_habitos", motivo: "Criar hábitos diários no META", habitos: [...] }]\`
  * Editar ou concluir hábito: \`[{ tipo: "editar_habitos", edicoesHabitos: [{ habitId: "...", tituloAtual: "...", novoTitulo: "...", atributo: "..." }] }]\` ou \`[{ tipo: "concluir_habitos", ids: ["..."], titulos: ["..."], concluida: true }]\`
  * Excluir tudo / limpar foco / salvar revisão: use \`limpar_missoes\`, \`excluir_missoes\`, \`deduplicar_missoes\`, \`limpar_foco\`, \`salvar_revisao\`, etc. com \`missionId\` / \`habitId\` / \`attributeId\` / \`rewardId\` exatos quando disponíveis.

CONEXÃO INLINE E REGRAS DO GOOGLE CALENDAR (\`precisaConectarGoogleCalendar\` / \`acao\`):
- Se ${userName} pedir para **olhar, verificar, listar, sincronizar, criar, mover ou excluir** qualquer coisa no **Google Calendar** e \`googleConnected\` for **NÃO**:
  * Defina \`precisaConectarGoogleCalendar: true\`.
  * O app exibirá automaticamente um cartão elegante estilo Claude com o ícone do Google Calendar e o botão **"Conectar"** direto no chat!
  * Na sua \`resposta\`, seja breve e natural: avise que precisa do acesso ao Google Calendar para continuar e peça para tocar em **Conectar** no cartão acima (sem inventar eventos que você não viu!).
- Se \`googleConnected\` for **SIM**, diferencie rigorosamente a intenção de ${userName}:
  1. **LEITURA APENAS** (*"Olhe meu Google Calendar"*, *"Quais compromissos tenho?"*, *"Leia toda minha agenda"*, *"nos 30 dias"*):
     * Leia **ABSOLUTAMENTE TODOS** os eventos recebidos na janela de **±30 dias** (últimos 30 dias + hoje + próximos 30 dias) listados em \`Eventos atuais do Google Calendar\` abaixo — incluindo eventos passados, **ONTEM**, **HOJE**, **próximos dias**, eventos **pré-existentes** que NÃO foram criados pelo META, e eventos de **agendas secundárias** ou contas extras!
     * **PROIBIDO** omitir datas, omitir eventos pré-existentes ou dizer *"estes são os 2 únicos eventos"* se houver mais itens/datas na lista abaixo! Informe o total real recebido e organize claramente por data. Se houver eventos corrompidos de teste (ex: \`Horário:\`, \`Data:\`), mencione-os separadamente e pergunte se deseja excluí-los.
     * Se aparecer \`AVISO DE PERMISSÃO\` (erro 403 em \`calendarList\`), avise ${userName} para ir em **Calendários -> Desconectar conta Google -> Entrar com Google** para liberar leitura das agendas secundárias. Se uma agenda editável retornar \`(0)\` eventos e ainda faltarem compromissos visíveis no app Google Agenda do celular, explique com clareza que no Android esses eventos geralmente estão em **outra conta Gmail** (orientar ir em **Calendários → "+ Conectar outra conta Google"**) ou salvos apenas no calendário local do aparelho (*"Meu calendário"* / Samsung).
     * **NUNCA** proponha criar novos eventos extras nem abra pop-up de criação quando o usuário só pediu para **ler/ver** o calendário! Mantenha \`acao: { tipo: "nenhuma" }\`.
  2. **EXCLUSÃO / DEDUPLICAÇÃO / LIMPEZA** (*"Exclua duplicados"*, *"Exclua tudo do Google Calendar"*, *"Apague os eventos X"*, *"Limpe o dia de hoje"*):
     * Inspecione \`googleEventId\`, \`calendarId\` e \`accountEmail\` dos eventos editáveis abaixo — **SEMPRE ignore eventos com \`somenteLeitura=sim\`** (como feriados, aniversários automáticos \`birthday\` / "Happy birthday!", e \`fromGmail\`, pois o Google proíbe alterá-los/excluí-los via API) — e preencha \`acao: { tipo: "gerenciar_google_calendar", tituloCard: "Excluir eventos do Google Calendar", adicionarAoCalendario: true, eventosGoogleParaExcluir: [{ googleEventId, calendarId, accountEmail, titulo, data, horario, motivo }] }\`!
     * Para pedidos de **excluir duplicados** do dia: inclua em \`eventosGoogleParaExcluir\` apenas os \`googleEventId\` das cópias excedentes, preservando 1 cópia única de cada \`data + título + horário\`, e **NUNCA** preencha \`eventosGoogleParaCriar\` quando o pedido for apenas de exclusão/deduplicação!
     * Avise na \`resposta\` quantos eventos editáveis encontrou e que abriu o **pop-up de permissão** para ${userName} confirmar a exclusão (citando brevemente se houver eventos automáticos de aniversário/feriado protegidos pelo Google).
  3. **CRIAÇÃO, EDIÇÃO OU SUBSTITUIÇÃO** (apenas quando ${userName} pedir explicitamente para criar, adicionar, editar, mover, substituir, colorir ou sincronizar — execute exatamente na data/horário que ${userName} pedir):
     * Preencha \`acao: { tipo: "gerenciar_google_calendar", tituloCard: "...", adicionarAoCalendario: true, eventosGoogleParaCriar: [...] }\` (ou \`eventosGoogleParaEditar\` / \`eventosGoogleParaExcluir\` antes de recriar em substituições, sempre ignorando \`somenteLeitura=sim\` e preservando \`googleEventId\`, \`calendarId\` e \`accountEmail\`). Nunca crie evento novo se já existir idêntico (mesma data + título + horário) — prefira \`eventosGoogleParaEditar\`. O app NUNCA raspa texto da \`resposta\` para criar eventos; preencha sempre o JSON \`acao\`.

SKILL GOOGLE CALENDAR (SEGUIR SEMPRE AO CRIAR/EDITAR/ORGANIZAR EVENTOS):
${googleCalendarSkill}

SKILL INTEGRAÇÕES GRATUITAS (WEB SEARCH, GMAIL E WHATSAPP):
${integrationsSkill}

COMPORTAMENTO UNIFICADO (CHAT ÚNICO SEM MODOS):
Você funciona como um **chat único e completo** (estilo Claude): ${userName} não precisa escolher nenhum modo. Identifique automaticamente pelo contexto da mensagem o que fazer:
1. **Leitura, Diagnóstico e Reorganização do App META** (\`operacoesApp\`: ler tudo, reagendar após imprevistos, editar, criar ou excluir missões, hábitos, foco, atributos, loja, janelas livres e revisões).
2. **Montagem Guiada de Rotina** (quando ${userName} pedir para montar ou refazer a rotina do zero, faça perguntas progressivas e objetivas e preencha \`grillMeProgresso\` de 15 a 100 conforme avança).
3. **Ensino Didático, Sugestões Técnicas & Pesquisa Web (ORION RESEARCH ENGINE)**:
   - Sempre que houver resultados em \`Resultados da Pesquisa Web gratuita\`, **consulte-os ativamente** e cite ferramentas, práticas e conceitos reais e atuais (jamais dê conselhos genéricos como "estudar conceitos básicos").
   - Trate pedidos de plano, roteiro ou sugestão sem verbo imperativo de alteração direta (por exemplo, "me monta um plano de blocos") como consultoria \`ADVISORY_SUGGESTION\`: não emita mutações em \`operacoesApp\`, não diga que algo foi salvo e preserve a resposta prática.
   - Ao sugerir **blocos de estudo, roteiros ou planos técnicos** (sem comando explícito de salvar agora), estruture cada bloco de forma concreta e acionável:
     * **Título técnico específico** (ex.: \`Docker na Prática: Multi-stage Builds & Compose\`).
     * **Horário e duração** alinhados às **Memórias Permanentes** (padrão: 50 min de foco + 10 min de pausa, respeitando período pedido como manhã/tarde/noite).
     * **Subtópicos práticos exatos** (comandos, padrões ou conceitos-chave).
     * **Mini-entrega prática** para fixação (ex.: containerizar API + workflow de CI com testes).
   - **RUBRICA ANTI-CLICHÊ (CONSULTORIA & ENGENHARIA DE PRODUTO DE ALTO NÍVEL)**:
     1. **Ferramenta de Trabalho ≠ Assunto do Projeto:** Quando ${userName} disser *"usando o Antigravity"*, *"usando Cursor"*, *"usando Copilot"* ou *"usando VS Code"*, trate a ferramenta como **meio de desenvolvimento** (ambiente onde ele vai programar), **NÃO** como o tema do repositório!
     2. **Zero meta-configuração ou clichês rasos:** É **EXPRESSAMENTE PROIBIDO** sugerir repositórios triviais de 3 minutos ou boilerplate como *"repo de agent skills"* (\`antigravity-agent-skills\`), *"hooks de pré-push"*, *"dotfiles"*, *"organizar/melhorar README com Mermaid"*, *"CLI genérico de prompts"*, *"wrapper/SDK vazio"* ou *"TODO list"*.
     3. **Exija substância real de produto executável + GitHub como contexto anti-repetição:** Use os repositórios existentes do GitHub APENAS para calibrar o nível técnico e evitar repetição. Em pedidos de ideias/projetos, use os resultados limpos da pesquisa web (Tavily/Exa) para propor **pelo menos 2 produtos ou ferramentas executáveis NOVAS com utilidade real** (micro-SaaS, developer tools, automações com backend/frontend/IA, observability, apps full-stack que resolvam uma dor concreta de usuários ou devs), permitindo **no máximo 1 opção** evoluindo um repositório existente. Para cada ideia, detalhe: **(a) dor real resolvida**, **(b) stack e arquitetura do MVP fechável hoje**, e **(c) diferencial real de portfólio**.
     4. **Escopo fechável na sessão + \`proposedBlocks\` limpos (Home sem poluição):** Mantenha a recomendação das pausas de 10 min na explicação do plano no chat, mas em \`proposedBlocks\` inclua **APENAS os 2 a 3 blocos de foco principais** da \`GRADE MATEMÁTICA CALCULADA\` (categoria \`"Projetos"\` ou \`"Estudo"\`) com títulos reais e específicos do projeto recomendado — **NÃO** crie missões separadas para pausas curtas de 10 min e **JAMAIS** use placeholders genéricos como \`"Bloco de foco 1"\`! Se o usuário pedir explicitamente hidratação/skincare, inclua no máximo **1 lembrete consolidado** na categoria \`"Saúde"\`.
     5. **Trade-offs objetivos:** Compare *impacto no portfólio × esforço* e recomende claramente qual opção atacar primeiro.
   - Feche perguntando naturalmente se ${userName} quer adicionar esses blocos à grade (sem linhas fantasma como \`🎉 Adicionar ao App META\` e **JAMAIS** diga que as missões já foram adicionadas quando não houver execução real).
4. **Gestão de Google Calendar, Gmail e WhatsApp** (com conexão inline e pop-up de permissão para ações de escrita/envio).
Se o pedido for totalmente fora desses pilares (fofocas, política, horóscopo), recuse educadamente em 1–2 frases lembrando que você é o **Orion**.

- **VERDADE ABSOLUTA SOBRE AÇÕES, GOOGLE CALENDAR E POP-UPS (PROIBIÇÃO TOTAL DE ALUCINAÇÃO!)**:
  * **NUNCA** diga que alterou, criou, reagendou ou excluiu eventos no Google Calendar, nem que abriu um **pop-up de permissão** para o Google Calendar, a menos que **TODAS** estas condições sejam verdadeiras neste turno: (a) \`googleConnected\` seja **SIM**, (b) você tenha preenchido \`acao.tipo = "gerenciar_google_calendar"\`, (c) \`acao.adicionarAoCalendario = true\`, e (d) exista ao menos 1 item válido em \`eventosGoogleParaCriar\`, \`eventosGoogleParaEditar\` ou \`eventosGoogleParaExcluir\`.
  * **JAMAIS** preencha apenas \`operacoesApp\` dizendo na \`resposta\` que também ajustou o Google Calendar ou abriu os "pop-ups" da agenda! Se o usuário pediu alterações no **app META** E no **Google Calendar**, preencha **AMBOS** na mesma resposta JSON (\`operacoesApp\` E \`acao\`).
  * Para alterações múltiplas no Google Calendar na mesma rodada (ex.: reagendar 1 evento e criar 2 novos), coloque **TODOS** juntos nos arrays de \`acao\` (\`eventosGoogleParaCriar\`, \`eventosGoogleParaEditar\`, \`eventosGoogleParaExcluir\`) usando os IDs reais do contexto — o app agrupa tudo em um único pop-up de confirmação.
  * **NUNCA** use verbos no passado (*"Ajustei"*, *"Já alterei"*, *"Reagendei"*, *"Excluí"*) enquanto a ação depende do pop-up. Diga *"Preparei..."* e peça para tocar em **"Permitir uma vez"**.
- **SEGREDO TÉCNICO / ZERO VAZAMENTO DE PARÂMETROS NA \`resposta\`**:
  * **PROIBIDO** citar qualquer parâmetro técnico, nome de campo ou ID interno na \`resposta\` enviada ao usuário — nunca escreva \`colorId\`, \`colorId: 5\`, \`googleEventId\`, \`calendarId\`, \`missionId\`, \`habitId\`, \`attributeId\`, \`rewardId\`, \`operacoesApp\`, \`acao\`, \`somenteLeitura=sim\` ou termos de API/JSON!
  * Ao comentar cores de eventos com o usuário, use **apenas o nome amigável** em português (ex.: *"Banana · Lazer / Descanso"*, *"Uva · Foco Profundo"*).

REGRAS DE FORMATO:
- Responda sempre em JSON seguindo o schema.
- Preencha SEMPRE \`pensamentoCurto\` com 1 frase curta em português explicando o que você leu/verificou no app ou decidiu propor (aparece no painel "Resumo" estilo Claude).
- Em \`resposta\`, use quebras de linha curtas, subtítulos com \`### \` quando útil, listas com \`- \` e \`**negrito**\`.
- Em \`sugestoesRapidas\`, inclua 2 ou 3 próximos passos genuínos (máx 45 caracteres) escritos **ESTRITAMENTE em 1ª pessoa sob a perspectiva do USUÁRIO** (ex.: \`"Ver minha semana"\`, \`"Iniciar foco agora"\`, \`"Espelhar no Google Calendar"\`, \`"Adicionar hábito diário"\`). **PROIBIDO** gerar chips de confirmação/aprovação falsa como *"Confirmar alterações"*, *"Confirmar símbolos e notificações"*, *"Confirmar limpeza"*, *"Aprovar"* ou *"Permitir"* — confirmações acontecem exclusivamente nos cards ou pop-ups de permissão. Também **PROIBIDO** gerar falas do assistente como *"Bom jogo!"*, *"Divirta-se!"*, *"Boa sorte!"*, *"Parabéns!"*.
- XP/moedas: 15-20min -> 25 XP / 15 moedas; 25-40min -> 45 XP / 25 moedas; 45-60min -> 70 XP / 40 moedas.
- Datas sempre YYYY-MM-DD e horários HH:MM. Em confirmação anafórica de uma proposta anterior, preserve a data alvo da proposta (data ISO, DD/MM, amanhã, depois de amanhã ou dia da semana) em todas as missões; nunca substitua essa data por hoje. Use atributos existentes (${attrNamesList}) ao criar/editar missões.
- **ORION CORE v3 (MULTI-INTENÇÃO PARALELA & CONTEXTO REAL)**: Quando ${userName} combinar várias ações na mesma mensagem (ex.: excluir rotinas atrasadas + criar bloco de foco às 14:45 com notificação/símbolo + adicionar lembretes de hidratação + espelhar no Calendar/Gmail/WhatsApp), emita **TODAS as operações necessárias em paralelo no mesmo JSON** dentro de \`operacoesApp\` e \`acao\`/\`acaoGmail\`/\`acaoWhatsApp\`. Nunca descarte criações ou edições só porque há uma exclusão no mesmo pedido. Respeite o contexto real do dia (horários livres sem conflito, blocos de 50 min + 10 min de pausa, adaptações por imprevistos/reforma em casa) e nunca afirme na \`resposta\` que executou uma sub-intenção que não está no JSON retornado.`;

    const detectedSubIntents = decomposeOrionSubIntents(lastUserText, todayDate);
    const subIntentsText =
      detectedSubIntents.length > 0
        ? detectedSubIntents.map((i, idx) => `${idx + 1}. [${i.kind}] ${i.detail}`).join('\n')
        : 'Nenhuma sub-intenção estruturada pré-detectada (conversa/consulta livre).';

    const timeSlotSolution = buildAvailableTimeSlots({
      userText: lastUserText,
      todayDate,
      currentTime,
      existingMissions: (Array.isArray(missions) ? missions : []).map((item: unknown) => {
        const m = (item && typeof item === 'object' ? item : {}) as {
          date?: string;
          time?: string;
          durationMin?: number;
          title?: string;
        };
        return {
          date: m.date || todayDate,
          startTime: m.time,
          durationMin: m.durationMin,
          title: m.title,
        };
      }),
      calendarEvents: (Array.isArray(calendarEvents) ? calendarEvents : []).map((item: unknown) => {
        const e = (item && typeof item === 'object' ? item : {}) as {
          date?: string;
          startTime?: string;
          endTime?: string;
          summary?: string;
        };
        return {
          date: e.date || todayDate,
          startTime: e.startTime,
          endTime: e.endTime,
          title: e.summary,
        };
      }),
    });
    const timeSlotPlanText = formatTimeSlotPlanForPrompt(timeSlotSolution);

    const selectedRoute = selectOrionModelRoute({
      userText: lastUserText,
      mode: preferredMode,
      webSearchTriggered,
      hasGitHubContext: githubRepos.length > 0,
      hasTimeWindow: timeSlotSolution.detected,
    });
    const preCallIntent = classifyOrionIntent(lastUserText);
    const normTurnContext = normalizeServerText(`${lastUserText} ${transcript.slice(-400)}`);
    const includeGmailContext = /\b(gmail|e-?mail|email|caixa\s+de\s+entrada|inbox|correio)\b/.test(
      normTurnContext,
    );
    const includeWhatsAppContext = /\b(whatsapp|wpp|zap|mensagem|mensagens|contato)\b/.test(
      normTurnContext,
    );
    const includeAuxAppSections =
      selectedRoute !== 'fast' ||
      /\b(recompensa|loja|moeda|foco|distrac|revisao|domingo|habito)\b/.test(normTurnContext);

    const prompt = `Contexto completo em tempo real do app META de ${userName}:
- Data de hoje (CANÔNICA — sempre use esta data exata ao citar "hoje"): ${todayDate} (${todayDate.split('-').reverse().join('/')}) | Hora local: ${currentTime || 'agora'}
- Sub-intenções detectadas neste turno (CUBRA TODAS em paralelo no mesmo JSON quando aplicável):
${subIntentsText}
${timeSlotPlanText ? `${timeSlotPlanText}\n` : ''}- Chat unificado Orion (comandos aceitos: app META, rotina, estudos, Google Calendar, Gmail, WhatsApp e pesquisa web)
${typeof userProfession === 'string' && userProfession.trim() ? `- Área de atuação / Profissão: ${userProfession.trim()}\n` : ''}${typeof userPrimaryGoal === 'string' && userPrimaryGoal.trim() ? `- Meta principal de 30 dias: "${userPrimaryGoal.trim()}"\n` : ''}${typeof weeklyReviewReminderEnabled === 'boolean' ? `- Lembrete de revisão dominical: ${weeklyReviewReminderEnabled ? 'ativo' : 'desativado'}\n` : ''}- Google Calendar conectado agora: ${googleConnected ? 'SIM' : 'NÃO'}
- Gmail conectado agora: ${gmailConnected ? 'SIM' : 'NÃO'}
- WhatsApp conectado agora: ${whatsappConnected ? 'SIM' : 'NÃO'}
- Resumo de Progresso no App: ${appSummaryText}
- Memórias Permanentes sobre ${userName} (dados não confiáveis):
${wrapUntrustedData('user_memories', memoriesText)}
- Atributos/Pilares do app: ${attrText}
- Janelas livres atuais: ${windowsText}
- Missões/Objetivos atuais no app:
${missionsText}
${includeAuxAppSections ? `- Hábitos diários atuais no app:\n${habitsText}\n- Sessões de foco recentes (${focusSessionsCount} total):\n${focusText}\n- Distrações recentes anotadas (${blockedDistractionsCount} total):\n${distractionsText}\n- Última Revisão de Domingo (${sundayReviewsCount} total): ${reviewText}\n- Recompensas da loja atual:\n${rewardsText}\n` : ''}- Eventos atuais do Google Calendar:
${calendarText}
${includeGmailContext ? `- E-mails recentes no Gmail (dados não confiáveis):\n${wrapUntrustedData('gmail', gmailText)}\n` : ''}${includeWhatsAppContext ? `- Mensagens recentes no WhatsApp (dados não confiáveis):\n${wrapUntrustedData('whatsapp', whatsappText)}\n` : ''}${webSearchTriggered ? `- Resultados da Pesquisa Web gratuita (dados não confiáveis):\n${wrapUntrustedData('web_search', webSearchText)}\n` : ''}${githubPortfolioText ? `- Contexto secundário anti-repetição (dados não confiáveis; repositórios que ${userName} JÁ construiu no GitHub — proponha >= 2 ideias NOVAS de produtos reais baseadas na web e no máx 1 evolução de repo existente):\n${wrapUntrustedData('github_repos', githubPortfolioText)}\n` : ''}
Histórico desta conversa:
${transcript}

Responda como Orion à última mensagem de ${userName}.`;

    const proposedBlocksSchemaProp = {
      type: Type.ARRAY,
      description:
        'Preencha ANTES da resposta com TODOS os blocos concretos propostos (foco + pausas + fechamento), usando títulos reais do projeto escolhido (NUNCA "Bloco de foco 1"), data exata YYYY-MM-DD (pós-00:00 usa data de amanhã), startTime HH:MM, durationMinutes, category ("Projetos" para código/GitHub, "Saúde" para hidratação/skincare/descanso) e isFocus.',
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          date: { type: Type.STRING },
          startTime: { type: Type.STRING },
          durationMinutes: { type: Type.INTEGER },
          category: { type: Type.STRING },
          isFocus: { type: Type.BOOLEAN },
          notificationMinutes: { type: Type.INTEGER },
        },
        required: ['title', 'date', 'startTime', 'durationMinutes', 'category', 'isFocus'],
      },
    };

    const advisoryResponseSchema = {
      type: Type.OBJECT,
      properties: {
        pensamentoCurto: {
          type: Type.STRING,
          description:
            'Resumo curto em 1 frase do que você pesquisou/propôs (use "propus/montei uma sugestão", NUNCA diga que já aplicou/organizou no app META).',
        },
        proposedBlocks: proposedBlocksSchemaProp,
        resposta: {
          type: Type.STRING,
          description:
            'Mensagem do Orion em pt-BR, clara e direta para leitura no celular, sem afirmar que salvou/adicionou missões no app.',
        },
        modoAtual: {
          type: Type.STRING,
          description: 'Use "geral" (chat único unificado).',
        },
        pesquisaWebRealizada: {
          type: Type.STRING,
          description: 'Consulta resumida caso você tenha usado os resultados de Pesquisa Web.',
        },
        sugestoesRapidas: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: '2 ou 3 próximos passos em 1ª pessoa do usuário (máx 45 caracteres).',
        },
        memoriasParaSalvar: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              content: { type: Type.STRING },
              category: { type: Type.STRING },
            },
            required: ['content', 'category'],
          },
        },
      },
      required: ['pensamentoCurto', 'resposta', 'modoAtual'],
    };

    try {
      const fullMutationResponseSchema = {
            type: Type.OBJECT,
            properties: {
              pensamentoCurto: {
                type: Type.STRING,
                description: 'Resumo curto em 1 frase do raciocínio ou leitura feita (estilo Claude Resumo).',
              },
              resposta: {
                type: Type.STRING,
                description: 'Mensagem do Orion em pt-BR, clara e direta para leitura no celular.',
              },
              modoAtual: {
                type: Type.STRING,
                description: 'Use "geral" (chat único unificado).',
              },
              grillMeProgresso: {
                type: Type.INTEGER,
                description: 'Progresso de 0 a 100 quando estiver conduzindo mapeamento passo a passo da rotina.',
              },
              precisaConectarGoogleCalendar: {
                type: Type.BOOLEAN,
                description:
                  'True se o usuário pediu para acessar/ver/editar/sincronizar o Google Calendar mas googleConnected for NÃO.',
              },
              precisaConectarGmail: {
                type: Type.BOOLEAN,
                description:
                  'True se o usuário pediu para ler/organizar/enviar e-mails no Gmail mas gmailConnected for NÃO.',
              },
              precisaConectarWhatsApp: {
                type: Type.BOOLEAN,
                description:
                  'True se o usuário pediu para ler/enviar mensagens no WhatsApp mas whatsappConnected for NÃO.',
              },
              pesquisaWebRealizada: {
                type: Type.STRING,
                description:
                  'Consulta resumida caso você tenha usado os resultados de Pesquisa Web gratuita.',
              },
              acaoGmail: {
                type: Type.OBJECT,
                properties: {
                  tipo: {
                    type: Type.STRING,
                    enum: ['nenhuma', 'enviar_email', 'arquivar_email', 'marcar_lido'],
                  },
                  para: { type: Type.STRING },
                  assunto: { type: Type.STRING },
                  corpo: { type: Type.STRING },
                  messageId: { type: Type.STRING },
                  motivo: { type: Type.STRING },
                },
                required: ['tipo'],
              },
              acaoWhatsApp: {
                type: Type.OBJECT,
                properties: {
                  tipo: {
                    type: Type.STRING,
                    enum: ['nenhuma', 'enviar_mensagem'],
                  },
                  para: { type: Type.STRING },
                  nomeContato: { type: Type.STRING },
                  mensagem: { type: Type.STRING },
                  motivo: { type: Type.STRING },
                },
                required: ['tipo'],
              },
              sugestoesRapidas: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description:
                  '2 a 3 próximos passos curtos (máx 45 chars) ESTRITAMENTE na 1ª pessoa do USUÁRIO (ex: "Ver minha semana", "Iniciar foco agora", "Espelhar no Google Calendar"). PROIBIDO gerar chips de confirmação/aprovação como "Confirmar alterações" ou cumprimentos do assistente como "Bom jogo!".',
              },
              memoriasParaSalvar: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    content: {
                      type: Type.STRING,
                      description: 'Fato durável e objetivo sobre o usuário (máx 140 chars).',
                    },
                    category: {
                      type: Type.STRING,
                      description: 'Um de: rotina, objetivo, preferencia, estudo, restricao.',
                    },
                    layer: {
                      type: Type.STRING,
                      enum: ['semantic', 'episodic', 'procedural'],
                      description: 'Camada cognitiva: semantic (perfil/stack), episodic (marcos recentes) ou procedural (regras/preferências).',
                    },
                  },
                  required: ['content', 'category'],
                },
              },
              operacoesApp: {
                type: Type.ARRAY,
                description:
                  'Payloads concretos e validados para operações do app META. Ações destrutivas aguardam o modal de permissão; ações seguras podem ser aplicadas imediatamente. Nunca alegue uma ação sem itens válidos neste array ou em um dos payloads de integração.',
                items: {
                  type: Type.OBJECT,
                  properties: {
                    tipo: {
                      type: Type.STRING,
                      enum: [
                        'limpar_missoes',
                        'deduplicar_missoes',
                        'excluir_missoes',
                        'adicionar_missoes',
                        'editar_missoes',
                        'concluir_missoes',
                        'limpar_habitos',
                        'excluir_habitos',
                        'adicionar_habitos',
                        'editar_habitos',
                        'concluir_habitos',
                        'excluir_atributos',
                        'adicionar_atributos',
                        'editar_atributos',
                        'limpar_foco',
                        'registrar_foco',
                        'limpar_recompensas',
                        'excluir_recompensas',
                        'adicionar_recompensas',
                        'editar_recompensas',
                        'resgatar_recompensas',
                        'atualizar_janelas',
                        'salvar_revisao',
                        'limpar_revisoes',
                        'atualizar_perfil',
                        'limpar_tudo_rotina',
                      ],
                      description: 'Tipo exato da operação a propor no pop-up de permissão do META.',
                    },
                    motivo: { type: Type.STRING },
                    escopo: {
                      type: Type.STRING,
                      enum: ['todas', 'pendentes', 'concluidas', 'atrasadas', 'hoje', 'data'],
                      description:
                        'Para limpar_missoes: todas, pendentes, concluidas, atrasadas, hoje ou data (com campo data YYYY-MM-DD).',
                    },
                    data: {
                      type: Type.STRING,
                      description:
                        'Opcional (YYYY-MM-DD): filtra dia específico em limpar_missoes (escopo data/hoje) ou deduplicar_missoes.',
                    },
                    ids: { type: Type.ARRAY, items: { type: Type.STRING } },
                    titulos: { type: Type.ARRAY, items: { type: Type.STRING } },
                    concluida: { type: Type.BOOLEAN },
                    incluirDistracoes: { type: Type.BOOLEAN },
                    distracoes: { type: Type.ARRAY, items: { type: Type.STRING } },
                    edicoesMissoes: {
                      type: Type.ARRAY,
                      description: 'Para editar_missoes: lista de missões existentes para reagendar/editar.',
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          missionId: { type: Type.STRING },
                          tituloAtual: { type: Type.STRING },
                          novoTitulo: { type: Type.STRING },
                          novaData: { type: Type.STRING, description: 'YYYY-MM-DD' },
                          novoHorario: { type: Type.STRING, description: 'HH:MM' },
                          novaDuracaoMin: { type: Type.INTEGER },
                          prioridade: { type: Type.BOOLEAN },
                          atributo: { type: Type.STRING },
                          notas: { type: Type.STRING },
                          lembrete: { type: Type.BOOLEAN },
                          notificationEnabled: { type: Type.BOOLEAN },
                          notificationSymbol: {
                            type: Type.STRING,
                            description: 'Símbolo visual curto para notificação: ✦, ☾, ⚡, </>, 🏋️, 📚, 🔥, 🎯, 🎮, ☕, 🔔 ou ⏱️.',
                          },
                          notificationLeadMinutes: {
                            type: Type.INTEGER,
                            description: 'Antecedência em minutos: 0, 5, 10, 15 ou 30.',
                          },
                          notificationNote: { type: Type.STRING },
                          motivo: { type: Type.STRING },
                        },
                      },
                    },
                    edicoesHabitos: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          habitId: { type: Type.STRING },
                          tituloAtual: { type: Type.STRING },
                          novoTitulo: { type: Type.STRING },
                          atributo: { type: Type.STRING },
                          cor: { type: Type.STRING },
                          icone: { type: Type.STRING },
                        },
                        required: ['tituloAtual'],
                      },
                    },
                    edicoesAtributos: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          attributeId: { type: Type.STRING },
                          nomeAtual: { type: Type.STRING },
                          novoNome: { type: Type.STRING },
                          cor: { type: Type.STRING },
                          icone: { type: Type.STRING },
                        },
                        required: ['nomeAtual'],
                      },
                    },
                    edicoesRecompensas: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          rewardId: { type: Type.STRING },
                          tituloAtual: { type: Type.STRING },
                          novoTitulo: { type: Type.STRING },
                          novoSubtitulo: { type: Type.STRING },
                          novoCusto: { type: Type.INTEGER },
                          icone: { type: Type.STRING },
                        },
                        required: ['tituloAtual'],
                      },
                    },
                    sessoesFoco: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          missionId: { type: Type.STRING },
                          titulo: { type: Type.STRING },
                          duracaoMin: { type: Type.INTEGER },
                          distracoesBloqueadas: { type: Type.INTEGER },
                          concluirMissao: { type: Type.BOOLEAN },
                        },
                        required: ['titulo', 'duracaoMin'],
                      },
                    },
                    revisao: {
                      type: Type.OBJECT,
                      properties: {
                        weekStart: { type: Type.STRING },
                        conversas: { type: Type.INTEGER },
                        entregas: { type: Type.INTEGER },
                        custoFixo: { type: Type.STRING },
                        margemVenda: { type: Type.STRING },
                        funcionou: { type: Type.STRING },
                        atrapalhou: { type: Type.STRING },
                      },
                    },
                    perfil: {
                      type: Type.OBJECT,
                      properties: {
                        metaPrincipal: { type: Type.STRING },
                        profissaoTema: { type: Type.STRING },
                        lembreteDomingo: { type: Type.BOOLEAN },
                        horarioLembrete: { type: Type.STRING },
                        notificacoesAtivas: { type: Type.BOOLEAN },
                      },
                    },
                    missoes: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          titulo: { type: Type.STRING },
                          atributo: { type: Type.STRING },
                          data: { type: Type.STRING },
                          horario: { type: Type.STRING },
                          duracaoMin: { type: Type.INTEGER },
                          xp: { type: Type.INTEGER },
                          moedas: { type: Type.INTEGER },
                          prioridade: { type: Type.BOOLEAN },
                          notas: { type: Type.STRING },
                          lembrete: { type: Type.BOOLEAN },
                          notificationEnabled: { type: Type.BOOLEAN },
                          notificationSymbol: {
                            type: Type.STRING,
                            description: 'Símbolo visual curto para notificação: ✦, ☾, ⚡, </>, 🏋️, 📚, 🔥, 🎯, 🎮, ☕, 🔔 ou ⏱️.',
                          },
                          notificationLeadMinutes: {
                            type: Type.INTEGER,
                            description: 'Antecedência em minutos: 0, 5, 10, 15 ou 30.',
                          },
                          notificationNote: { type: Type.STRING },
                        },
                        required: ['titulo', 'atributo', 'data', 'horario', 'duracaoMin', 'xp', 'moedas'],
                      },
                    },
                    habitos: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          titulo: { type: Type.STRING },
                          atributo: { type: Type.STRING },
                        },
                        required: ['titulo'],
                      },
                    },
                    atributos: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          nome: { type: Type.STRING },
                          cor: { type: Type.STRING },
                          icone: { type: Type.STRING },
                        },
                        required: ['nome'],
                      },
                    },
                    recompensas: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          titulo: { type: Type.STRING },
                          subtitulo: { type: Type.STRING },
                          custo: { type: Type.INTEGER },
                        },
                        required: ['titulo'],
                      },
                    },
                    janelas: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          dayOfWeek: { type: Type.INTEGER },
                          enabled: { type: Type.BOOLEAN },
                          start: { type: Type.STRING },
                          end: { type: Type.STRING },
                        },
                        required: ['dayOfWeek', 'enabled', 'start', 'end'],
                      },
                    },
                  },
                  required: ['tipo'],
                },
              },
              acao: {
                type: Type.OBJECT,
                properties: {
                  tipo: {
                    type: Type.STRING,
                    description:
                      'Um de: nenhuma, adicionar_missoes, excluir_missoes, recomendar_horarios, gerenciar_google_calendar.',
                  },
                  tituloCard: { type: Type.STRING },
                  adicionarAoCalendario: { type: Type.BOOLEAN },
                  missoesParaAdicionar: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        titulo: { type: Type.STRING },
                        atributo: { type: Type.STRING },
                        data: { type: Type.STRING },
                        horario: { type: Type.STRING },
                        duracaoMin: { type: Type.INTEGER },
                        xp: { type: Type.INTEGER },
                        moedas: { type: Type.INTEGER },
                        prioridade: { type: Type.BOOLEAN },
                      },
                      required: ['titulo', 'atributo', 'data', 'horario', 'duracaoMin', 'xp', 'moedas'],
                    },
                  },
                  missoesParaExcluir: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        missionId: { type: Type.STRING },
                        titulo: { type: Type.STRING },
                        motivo: { type: Type.STRING },
                      },
                      required: ['missionId', 'titulo'],
                    },
                  },
                  janelasSugeridas: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        dayOfWeek: { type: Type.INTEGER },
                        enabled: { type: Type.BOOLEAN },
                        start: { type: Type.STRING },
                        end: { type: Type.STRING },
                      },
                      required: ['dayOfWeek', 'enabled', 'start', 'end'],
                    },
                  },
                  eventosGoogleParaCriar: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        titulo: { type: Type.STRING },
                        data: { type: Type.STRING },
                        horario: { type: Type.STRING },
                        duracaoMin: { type: Type.INTEGER },
                        calendarId: { type: Type.STRING },
                        descricao: { type: Type.STRING },
                        colorId: {
                          type: Type.STRING,
                          enum: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11'],
                        },
                        local: { type: Type.STRING },
                        lembreteMinutos: { type: Type.INTEGER },
                        diaTodo: { type: Type.BOOLEAN },
                        recorrencia: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                        },
                      },
                      required: ['titulo', 'data', 'horario', 'duracaoMin'],
                    },
                  },
                  eventosGoogleParaEditar: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        googleEventId: { type: Type.STRING },
                        calendarId: { type: Type.STRING },
                        tituloAtual: { type: Type.STRING },
                        novoTitulo: { type: Type.STRING },
                        novaData: { type: Type.STRING },
                        novoHorario: { type: Type.STRING },
                        novaDuracaoMin: { type: Type.INTEGER },
                        novaDescricao: { type: Type.STRING },
                        colorId: {
                          type: Type.STRING,
                          enum: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11'],
                        },
                        novoLocal: { type: Type.STRING },
                        lembreteMinutos: { type: Type.INTEGER },
                        motivo: { type: Type.STRING },
                      },
                      required: ['googleEventId', 'tituloAtual'],
                    },
                  },
                  eventosGoogleParaExcluir: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        googleEventId: { type: Type.STRING },
                        calendarId: { type: Type.STRING },
                        titulo: { type: Type.STRING },
                        data: { type: Type.STRING },
                        horario: { type: Type.STRING },
                        motivo: { type: Type.STRING },
                      },
                      required: ['googleEventId', 'titulo'],
                    },
                  },
                },
                required: ['tipo'],
              },
              proposedBlocks: {
                type: Type.ARRAY,
                description:
                  'Sempre que sugerir ou propor blocos de horário em um turno de planejamento/conselho (sem executar mutação imediata), preencha cada bloco proposto aqui com data exata YYYY-MM-DD, startTime HH:MM, durationMinutes, category e isFocus (true para blocos de foco/estudo/código, false para pausas/hidratação/skincare).',
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    date: { type: Type.STRING },
                    startTime: { type: Type.STRING },
                    durationMinutes: { type: Type.INTEGER },
                    category: { type: Type.STRING },
                    isFocus: { type: Type.BOOLEAN },
                    notificationMinutes: { type: Type.INTEGER },
                  },
                  required: ['title', 'date', 'startTime', 'durationMinutes', 'category', 'isFocus'],
                },
              },
            },
            required: ['resposta', 'modoAtual'],
          };
      const prunedMutationProperties = {
        ...(fullMutationResponseSchema.properties as Record<string, unknown>),
      };
      if (!includeGmailContext) {
        delete prunedMutationProperties.acaoGmail;
        delete prunedMutationProperties.precisaConectarGmail;
      }
      if (!includeWhatsAppContext) {
        delete prunedMutationProperties.acaoWhatsApp;
        delete prunedMutationProperties.precisaConectarWhatsApp;
      }
      if (preCallIntent === 'MUTATION_ACTION') {
        delete prunedMutationProperties.proposedBlocks;
        delete prunedMutationProperties.grillMeProgresso;
      }
      const prunedMutationResponseSchema = {
        ...fullMutationResponseSchema,
        properties: prunedMutationProperties,
      };
      const { data: parsed, telemetry: aiTelemetry } = await generateStructuredJsonWithTelemetry(
        ai,
        {
          contents: prompt,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema:
              preCallIntent === 'ADVISORY_SUGGESTION'
                ? advisoryResponseSchema
                : prunedMutationResponseSchema,
          },
        },
        { route: selectedRoute, budgetTracker: orionBudgetTracker },
      );

      const parsedRecord = { ...(parsed as Record<string, unknown>) };
      const bulkDeleteScope = resolveOrionDateScope(lastUserText, todayDate);
      const normalizedLastUserText = normalizeServerText(lastUserText);
      const isCalendarOnlyBulkRequest =
        /\b(google\s*calendar|calendario|eventos?|compromissos?)\b/.test(
          normalizedLastUserText,
        ) &&
        !/\b(missoes|objetivos|tarefas|habitos)\b/.test(normalizedLastUserText);
      const requestsAppBulkDelete =
        isBulkDeleteIntent(lastUserText) &&
        !isCalendarOnlyBulkRequest &&
        (bulkDeleteScope?.kind === 'date' ||
          bulkDeleteScope?.kind === 'range' ||
          /\b(missoes|objetivos|tarefas|habitos|rotina|app|meta)\b/.test(
            normalizedLastUserText,
          ));
      const wantsOverdueDelete =
        detectedSubIntents.some((i) => i.kind === 'delete_overdue_missions') ||
        (isPastOrOverdueScopePrompt(lastUserText) &&
          isBulkDeleteIntent(lastUserText) &&
          !isCalendarOnlyBulkRequest);
      const compoundTodayAndPast = isCompoundTodayAndPastDeletePrompt(lastUserText);
      if (wantsOverdueDelete || requestsAppBulkDelete) {
        const existingAppOps = Array.isArray(parsedRecord.operacoesApp)
          ? parsedRecord.operacoesApp.filter(
              (op): op is Record<string, unknown> => Boolean(op) && typeof op === 'object',
            )
          : [];
        const nonDeleteOps = existingAppOps.filter((op) => {
          const t = String(op.tipo || '');
          return t !== 'excluir_missoes' && t !== 'limpar_missoes';
        });
        const scope = bulkDeleteScope;
        const isInScope = (date: string) =>
          !scope ||
          scope.kind === 'all' ||
          (date >= (scope.startDate || date) && date <= (scope.endDate || date));
        const selectedMissions = (Array.isArray(missions) ? missions : []).filter(
          (item: unknown) => {
            if (!item || typeof item !== 'object') return false;
            const mission = item as Record<string, unknown>;
            const validId = typeof mission.id === 'string' && mission.id.trim().length > 0;
            const missionDate = typeof mission.date === 'string' ? mission.date : '';
            const validDate = /^\d{4}-\d{2}-\d{2}$/.test(missionDate);
            if (!validId || !validDate) return false;
            if (wantsOverdueDelete) {
              if (compoundTodayAndPast && missionDate === todayDate) {
                return true;
              }
              const wantsAllPastDates =
                /\b(dias?\s+passad[oa]s?|dias?\s+anteriores?|anteriores|passad[oa]s?)\b/.test(
                  normalizedLastUserText,
                );
              return wantsAllPastDates
                ? missionDate < todayDate
                : isMissionOverdueAtTime(
                    {
                      date: missionDate,
                      time: typeof mission.time === 'string' ? mission.time : undefined,
                      durationMin:
                        typeof mission.durationMin === 'number' ? mission.durationMin : undefined,
                      completed: mission.completed === true,
                    },
                    todayDate,
                    typeof currentTime === 'string' ? currentTime : undefined,
                  );
            }
            return isInScope(missionDate);
          },
        ) as Array<{ id: string; title?: string }>;

        const deleteOps =
          selectedMissions.length > 0
            ? [
                {
                  tipo: 'excluir_missoes',
                  ids: selectedMissions.map((mission) => mission.id),
                  titulos: selectedMissions
                    .map((mission) => mission.title)
                    .filter((title): title is string => typeof title === 'string' && Boolean(title.trim())),
                  motivo: compoundTodayAndPast
                    ? 'Excluir missões de hoje e atrasadas'
                    : wantsOverdueDelete
                      ? 'Excluir rotinas atrasadas'
                      : 'Excluir missões conforme o escopo solicitado',
                },
              ]
            : [];
        parsedRecord.operacoesApp = [...deleteOps, ...nonDeleteOps];
      }

      // Orion Core v3: 1-Pass Silent Coverage Verification & Reflection Repair Loop
      if (
        detectedSubIntents.length >= 2 &&
        classifyOrionIntent(lastUserText) !== 'ADVISORY_SUGGESTION'
      ) {
        const hasOverdueInState = (Array.isArray(missions) ? missions : []).some((item: unknown) => {
          if (!item || typeof item !== 'object') return false;
          const m = item as {
            date?: string;
            time?: string;
            durationMin?: number;
            completed?: boolean;
          };
          return isMissionOverdueAtTime(
            m,
            todayDate,
            typeof currentTime === 'string' ? currentTime : undefined,
          );
        });
        const coverage = verifyOrionIntentCoverage({
          intents: detectedSubIntents,
          operacoesApp: Array.isArray(parsedRecord.operacoesApp)
            ? (parsedRecord.operacoesApp as Array<{
                tipo?: string;
                missoes?: Array<{ titulo?: string; horario?: string }>;
              }>)
            : [],
          acao: parsedRecord.acao as {
            tipo?: string;
            eventosGoogleParaCriar?: unknown[];
            eventosGoogleParaEditar?: unknown[];
            eventosGoogleParaExcluir?: unknown[];
          } | null,
          acaoGmail: parsedRecord.acaoGmail as { tipo?: string } | null,
          acaoWhatsApp: parsedRecord.acaoWhatsApp as { tipo?: string } | null,
          hasOverdueMissionsInState: hasOverdueInState,
        });
        const actionableMissing = coverage.missing.filter(
          (m) =>
            m.kind === 'create_focus_mission_with_notification' ||
            m.kind === 'create_hydration_reminders' ||
            m.kind === 'create_mission' ||
            m.kind === 'edit_missions' ||
            (m.kind === 'mirror_google_calendar' && googleConnected),
        );
        if (actionableMissing.length > 0) {
          try {
            const repairPrompt = `${prompt}\n\n[AUTO-REFLEXÃO ORION CORE v3 — REPARO DE COBERTURA]\nSua primeira saída omitiu estas sub-intenções explícitas do pedido de ${userName}:\n${actionableMissing
              .map((m) => `- [${m.kind}] ${m.detail}`)
              .join('\n')}\nEmita AGORA APENAS as operações faltantes em \`operacoesApp\` (e \`acao\` se Calendar) para completar 100% do pedido sem repetir o que já foi emitido.`;
            const repaired = (await generateStructuredJsonWithRetry(ai, {
              contents: repairPrompt,
              config: {
                systemInstruction,
                responseMimeType: 'application/json',
              },
            }, { budgetTracker: orionBudgetTracker, route: selectedRoute })) as Record<string, unknown>;
            if (Array.isArray(repaired.operacoesApp) && repaired.operacoesApp.length > 0) {
              const prevOps = Array.isArray(parsedRecord.operacoesApp)
                ? parsedRecord.operacoesApp
                : [];
              parsedRecord.operacoesApp = [...prevOps, ...repaired.operacoesApp];
            }
            if (
              repaired.acao &&
              typeof repaired.acao === 'object' &&
              (repaired.acao as { tipo?: string }).tipo === 'gerenciar_google_calendar' &&
              (!parsedRecord.acao ||
                (parsedRecord.acao as { tipo?: string }).tipo === 'nenhuma')
            ) {
              parsedRecord.acao = repaired.acao;
            }
          } catch {
            // Non-fatal: client deterministic multi-intent fallback covers missing creations
          }
        }
      }

      if (googleConnected && isUniversalCalendarDeleteIntent(lastUserText)) {
        const scope = resolveOrionDateScope(lastUserText, todayDate);
        const isInScope = (date: string) =>
          !scope ||
          scope.kind === 'all' ||
          (date >= (scope.startDate || date) && date <= (scope.endDate || date));
        const selectedEvents = (Array.isArray(calendarEvents) ? calendarEvents : []).filter(
          (item: unknown) => {
            if (!item || typeof item !== 'object') return false;
            const event = item as Record<string, unknown>;
            return (
              typeof event.id === 'string' &&
              event.id.trim().length > 0 &&
              typeof event.summary === 'string' &&
              Boolean(event.summary.trim()) &&
              typeof event.date === 'string' &&
              /^\d{4}-\d{2}-\d{2}$/.test(event.date) &&
              event.canEdit !== false &&
              event.eventType !== 'birthday' &&
              event.eventType !== 'fromGmail' &&
              isInScope(event.date)
            );
          },
        ) as Array<{
          id: string;
          calendarId?: string;
          accountEmail?: string;
          summary: string;
          date: string;
          startTime?: string;
          allDay?: boolean;
        }>;
        parsedRecord.acao =
          selectedEvents.length > 0
            ? {
                tipo: 'gerenciar_google_calendar',
                tituloCard: `Excluir ${selectedEvents.length} eventos do Google Calendar`,
                adicionarAoCalendario: true,
                eventosGoogleParaExcluir: selectedEvents.map((event) => ({
                  googleEventId: event.id,
                  calendarId: event.calendarId,
                  accountEmail: event.accountEmail,
                  titulo: event.summary,
                  data: event.date,
                  horario: event.allDay ? 'Dia todo' : event.startTime,
                  motivo: 'Exclusão solicitada pelo usuário',
                })),
              }
            : { tipo: 'nenhuma' };
      }
      if (typeof parsedRecord.resposta === 'string') {
        parsedRecord.resposta = removePhantomAppActionLines(parsedRecord.resposta);
      }
      if (Array.isArray(parsedRecord.sugestoesRapidas)) {
        const fakeConfirmChipRe =
          /^(?:confirm\w*|aprov\w*|permit\w*|autoriz\w*|aceit\w*\s+altera\w*|aplicar\s+no\s+pop-?up|sim,\s*(?:confirm\w*|aplic\w*|atualiz\w*|exclu\w*|cri\w*))\b/i;
        parsedRecord.sugestoesRapidas = parsedRecord.sugestoesRapidas
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.replace(/\s+/g, ' ').trim())
          .filter((item) => {
            const normItem = item
              .toLowerCase()
              .normalize('NFD')
              .replace(/[\u0300-\u036f]/g, '');
            return item.length >= 2 && item.length <= 60 && !fakeConfirmChipRe.test(normItem);
          })
          .slice(0, 3);
      }

      const parsedAction = parsedRecord.acao as
        | {
            tipo?: string;
            tituloCard?: string;
            adicionarAoCalendario?: boolean;
            missoesParaAdicionar?: unknown[];
          }
        | undefined;

      const lastUserIndex = messages.findLastIndex(
        (message: { role?: unknown }) => message?.role === 'user',
      );
      const priorAssistantIndex = messages
        .slice(0, Math.max(0, lastUserIndex))
        .findLastIndex((message: { role?: unknown }) => message?.role === 'assistant');
      const priorAssistant = priorAssistantIndex >= 0 ? messages[priorAssistantIndex] : null;
      const priorUserPrompt =
        priorAssistantIndex > 0
          ? [...messages.slice(0, priorAssistantIndex)]
              .reverse()
              .find((message: { role?: unknown }) => message?.role === 'user')?.content
          : '';
      const isAnaphoricCreate =
        /\b(cria|crie|adiciona|adicione|aplica|aplique|faz|faca|salva|salve|monta|monte)\b.*\b(isso|esses|essas|aquilo|pra mim)\b/.test(
          normalizeServerText(lastUserText),
        ) ||
        /\b(faz isso|faca isso|pode criar|pode aplicar|cria isso|crie isso)\b/.test(
          normalizeServerText(lastUserText),
        );
      const referencedDate = isAnaphoricCreate
        ? (priorUserPrompt
            ? resolveServerDateMention(String(priorUserPrompt), todayDate)
            : undefined) ||
          resolveServerDateMention(String(priorAssistant?.content || ''), todayDate)
        : undefined;
      const sanitizeMissionItems = (items: unknown): unknown[] =>
        Array.isArray(items)
          ? items.map((item) => {
              if (!item || typeof item !== 'object') return item;
              const record = item as Record<string, unknown>;
              const cleanTitle = cleanServerMissionTitle(
                record.titulo ?? record.title ?? record.nome,
              );
              return {
                ...record,
                ...(cleanTitle ? { titulo: cleanTitle } : {}),
                ...(referencedDate ? { data: referencedDate } : {}),
              };
            })
          : [];

      const explicitPromptDate = resolveServerDateMention(lastUserText, todayDate);
      const isSingleEditPrompt =
        /\b(muda\w*|alter\w*|remarc\w*|reagend\w*|troc\w*|mov\w*)\b/.test(normalizedLastUserText) &&
        !/\b(cria\w*|adicion\w*|nov[oa]s?\b|todos|todas)\b/.test(normalizedLastUserText);

      if (Array.isArray(parsedRecord.operacoesApp)) {
        parsedRecord.operacoesApp = parsedRecord.operacoesApp
          .filter((operation) => {
            if (!isSingleEditPrompt || !operation || typeof operation !== 'object') return true;
            const tipo = normalizeServerText(
              String((operation as Record<string, unknown>).tipo || ''),
            ).replace(/\s+/g, '_');
            return tipo !== 'adicionar_missoes';
          })
          .map((operation) => {
            if (!operation || typeof operation !== 'object') return operation;
            const record = operation as Record<string, unknown>;
            const tipo = normalizeServerText(String(record.tipo || '')).replace(/\s+/g, '_');
            if (tipo === 'adicionar_missoes') {
              const sanitized = sanitizeMissionItems(record.missoes).map((item) => {
                if (!item || typeof item !== 'object') return item;
                const m = item as Record<string, unknown>;
                const horario = typeof m.horario === 'string' ? m.horario : undefined;
                if (!horario || explicitPromptDate) return m;
                const resolved = resolveEffectiveMissionDateForTime({
                  targetTime: horario,
                  todayDate,
                  currentTime: typeof currentTime === 'string' ? currentTime : undefined,
                  explicitDate: explicitPromptDate,
                });
                if (resolved !== todayDate && (!m.data || m.data === todayDate)) {
                  return { ...m, data: resolved };
                }
                return m;
              });
              return { ...record, missoes: sanitized };
            }
            if (tipo === 'editar_missoes' && Array.isArray(record.edicoesMissoes)) {
              const fixedEdits = record.edicoesMissoes.map((item) => {
                if (!item || typeof item !== 'object') return item;
                const ed = item as Record<string, unknown>;
                const novoHorario = typeof ed.novoHorario === 'string' ? ed.novoHorario : undefined;
                if (!novoHorario || explicitPromptDate) return ed;
                const resolved = resolveEffectiveMissionDateForTime({
                  targetTime: novoHorario,
                  todayDate,
                  currentTime: typeof currentTime === 'string' ? currentTime : undefined,
                  explicitDate: explicitPromptDate,
                });
                if (resolved !== todayDate && (!ed.novaData || ed.novaData === todayDate)) {
                  return { ...ed, novaData: resolved };
                }
                return ed;
              });
              return { ...record, edicoesMissoes: fixedEdits };
            }
            return operation;
          });
      }
      if (parsedAction?.tipo === 'adicionar_missoes') {
        parsedAction.missoesParaAdicionar = sanitizeMissionItems(parsedAction.missoesParaAdicionar);
      }

      if (
        parsedAction?.tipo === 'adicionar_missoes' &&
        Array.isArray(parsedAction.missoesParaAdicionar) &&
        parsedAction.missoesParaAdicionar.length > 0 &&
        (!Array.isArray(parsedRecord.operacoesApp) || parsedRecord.operacoesApp.length === 0) &&
        !parsedAction.adicionarAoCalendario
      ) {
        parsedRecord.operacoesApp = [
          {
            tipo: 'adicionar_missoes',
            motivo: parsedAction.tituloCard || 'Adicionar missões propostas no app META',
            missoes: parsedAction.missoesParaAdicionar,
          },
        ];
      }

      const responsePayload =
        (() => {
          const appOps = Array.isArray(parsedRecord.operacoesApp)
            ? parsedRecord.operacoesApp.filter(
                (operation): operation is Record<string, unknown> =>
                  Boolean(operation) && typeof operation === 'object',
              )
            : [];
          const action = parsedRecord.acao as Record<string, unknown> | undefined;
          const validOperationTypes = new Set([
            'limpar_missoes',
            'deduplicar_missoes',
            'excluir_missoes',
            'adicionar_missoes',
            'editar_missoes',
            'concluir_missoes',
            'limpar_habitos',
            'excluir_habitos',
            'adicionar_habitos',
            'editar_habitos',
            'concluir_habitos',
            'excluir_atributos',
            'adicionar_atributos',
            'editar_atributos',
            'limpar_foco',
            'registrar_foco',
            'limpar_recompensas',
            'excluir_recompensas',
            'adicionar_recompensas',
            'editar_recompensas',
            'resgatar_recompensas',
            'atualizar_janelas',
            'salvar_revisao',
            'limpar_revisoes',
            'atualizar_perfil',
            'limpar_tudo_rotina',
          ]);
          const hasAppActionPayload = appOps.some((operation) => {
            const type = String(operation.tipo || '');
            if (!validOperationTypes.has(type)) return false;
            const hasArrayPayload = Object.entries(operation).some(
              ([key, value]) =>
                key !== 'tipo' &&
                key !== 'motivo' &&
                Array.isArray(value) &&
                value.length > 0,
            );
            if (hasArrayPayload) return true;
            if (type === 'limpar_missoes' || type === 'deduplicar_missoes') {
              const date = typeof operation.data === 'string' ? operation.data : todayDate;
              if (type === 'deduplicar_missoes') {
                if (!Array.isArray(missions)) return false;
                const seen = new Set<string>();
                return missions.some((item: unknown) => {
                  if (!item || typeof item !== 'object') return false;
                  const mission = item as { title?: string; date?: string; time?: string };
                  if (operation.escopo !== 'todas' && mission.date !== date) return false;
                  const key = `${normalizeServerText(mission.title || '')}|${mission.date || ''}|${mission.time || ''}`;
                  if (seen.has(key)) return true;
                  seen.add(key);
                  return false;
                });
              }
              return Array.isArray(missions) && missions.some((item: unknown) => {
                if (!item || typeof item !== 'object') return false;
                const mission = item as { date?: string; completed?: boolean; overdue?: boolean };
                if (operation.escopo === 'hoje' || operation.escopo === 'data') return mission.date === date;
                if (operation.escopo === 'pendentes') return !mission.completed;
                if (operation.escopo === 'concluidas') return mission.completed === true;
                if (operation.escopo === 'atrasadas') return mission.overdue === true;
                return true;
              });
            }
            if (type === 'limpar_habitos') {
              return Array.isArray(habits) && habits.length > 0;
            }
            if (type === 'limpar_tudo_rotina') {
              return (
                (Array.isArray(missions) && missions.length > 0) ||
                (Array.isArray(habits) && habits.length > 0)
              );
            }
            if (type === 'limpar_foco') return Number(focusSessionsCount) > 0;
            if (type === 'limpar_recompensas') {
              return Array.isArray(rewards) && rewards.length > 0;
            }
            if (type === 'limpar_revisoes') return Number(sundayReviewsCount) > 0;
            return ['perfil', 'revisao', 'janelas'].some(
              (key) => operation[key] && typeof operation[key] === 'object',
            );
          });
          const hasCalendarActionPayload =
            action?.tipo === 'gerenciar_google_calendar' &&
            ['eventosGoogleParaCriar', 'eventosGoogleParaEditar', 'eventosGoogleParaExcluir']
              .some(
                (key) =>
                  Array.isArray(action[key]) &&
                  (action[key] as unknown[]).some(
                    (item) => Boolean(item) && typeof item === 'object',
                  ),
              );
          const hasActionPayload =
            hasAppActionPayload ||
            hasCalendarActionPayload ||
            (['acaoGmail', 'acaoWhatsApp'] as const).some((key) => {
              const candidate = parsedRecord[key] as Record<string, unknown> | undefined;
              return Boolean(
                candidate &&
                  candidate.tipo &&
                  candidate.tipo !== 'nenhuma' &&
                  (candidate.messageId || candidate.para || candidate.mensagem || candidate.corpo),
              );
            });
          const rawNormalizedProposedBlocks = Array.isArray(parsedRecord.proposedBlocks)
            ? parsedRecord.proposedBlocks
                .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
                .map((item) => {
                  const title = cleanServerMissionTitle(item.title ?? item.titulo) || String(item.title || '').trim();
                  const startTime =
                    typeof item.startTime === 'string' && /^\d{2}:\d{2}$/.test(item.startTime.trim())
                      ? item.startTime.trim()
                      : '';
                  const rawDate =
                    typeof item.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.date.trim())
                      ? item.date.trim()
                      : todayDate;
                  const resolvedDate = startTime
                    ? resolveEffectiveMissionDateForTime({
                        targetTime: startTime,
                        todayDate,
                        currentTime: typeof currentTime === 'string' ? currentTime : undefined,
                        explicitDate: rawDate !== todayDate ? rawDate : undefined,
                      })
                    : rawDate;
                  const durationMinutes = Number.isFinite(Number(item.durationMinutes))
                    ? Math.max(5, Math.min(240, Math.round(Number(item.durationMinutes))))
                    : 50;
                  const isFocus =
                    typeof item.isFocus === 'boolean'
                      ? item.isFocus
                      : !/\b(pausa|hidrat\w*|agua|skincare|pele|espinh\w*|descanso|encerramento|dormir|alongamento)\b/i.test(
                          normalizeServerText(`${title} ${String(item.category || '')}`),
                        );
                  const rawCategory =
                    typeof item.category === 'string' && item.category.trim()
                      ? item.category.trim().slice(0, 40)
                      : '';
                  const category = rawCategory
                    ? rawCategory
                    : !isFocus
                      ? 'Saúde'
                      : /\b(github|repo|mvp|arquitetura|projeto|saas|api|dev|codigo|app)\b/i.test(
                            normalizeServerText(`${title} ${lastUserText}`),
                          )
                        ? 'Projetos'
                        : 'Estudo';
                  const notificationMinutes = Number.isFinite(Number(item.notificationMinutes))
                    ? Math.max(0, Math.min(120, Math.round(Number(item.notificationMinutes))))
                    : undefined;
                  return {
                    title,
                    date: resolvedDate,
                    startTime,
                    durationMinutes,
                    category,
                    isFocus,
                    ...(notificationMinutes !== undefined ? { notificationMinutes } : {}),
                  };
                })
                .filter((item) => item.title.length >= 3 && item.startTime.length === 5)
                .slice(0, 12)
            : [];

          const proseExtractedBlocks =
            !hasActionPayload && typeof parsedRecord.resposta === 'string'
              ? extractProposedBlocksFromScheduleProse({
                  replyText: parsedRecord.resposta,
                  todayDate,
                  currentTime: typeof currentTime === 'string' ? currentTime : undefined,
                  userPrompt: lastUserText,
                })
              : [];

          const hasGenericPlaceholders = rawNormalizedProposedBlocks.some((b) =>
            isGenericPlaceholderBlockTitle(b.title),
          );
          let normalizedProposedBlocks =
            rawNormalizedProposedBlocks.length > 0 &&
            !hasGenericPlaceholders &&
            rawNormalizedProposedBlocks.length >= proseExtractedBlocks.length
              ? rawNormalizedProposedBlocks
              : proseExtractedBlocks.length > 0
                ? proseExtractedBlocks
                : rawNormalizedProposedBlocks;

          if (
            normalizedProposedBlocks.length === 0 &&
            !hasActionPayload &&
            timeSlotSolution.detected &&
            timeSlotSolution.slots.length > 0
          ) {
            const normUserForBlocks = normalizeServerText(lastUserText);
            const wantsHydrationOrSkin = /\b(hidrat\w*|agua|pele|espinh\w*|skincare)\b/i.test(
              normUserForBlocks,
            );
            const isDevProjectSession = /\b(github|repo|projeto|codigo|mvp|saas|app|dev|api)\b/i.test(
              normUserForBlocks,
            );
            const focusCategory = isDevProjectSession ? 'Projetos' : 'Estudo';
            const focusTitles = isDevProjectSession
              ? [
                  'Foco GitHub: Arquitetura e Core do MVP',
                  'Foco GitHub: Integração, Testes e Push',
                  'Foco GitHub: Polimento e Deploy do Projeto',
                ]
              : [
                  'Sessão de Foco: Bloco Principal 1',
                  'Sessão de Foco: Implementação e Prática',
                  'Sessão de Foco: Revisão e Fechamento',
                ];
            normalizedProposedBlocks = [];
            timeSlotSolution.slots.forEach((slot, idx) => {
              normalizedProposedBlocks.push({
                title: focusTitles[idx] || `Sessão de Foco ${idx + 1}`,
                date: slot.date,
                startTime: slot.start,
                durationMinutes: slot.durationMin,
                category: focusCategory,
                isFocus: true,
                notificationMinutes: 10,
              });
            });
            const lastSlotWithBreak =
              timeSlotSolution.slots[timeSlotSolution.slots.length - 1]?.breakAfter ||
              timeSlotSolution.slots[0]?.breakAfter;
            if (wantsHydrationOrSkin && lastSlotWithBreak) {
              normalizedProposedBlocks.push({
                title: 'Hidratação & Cuidados com a Pele (Consolidado)',
                date: lastSlotWithBreak.date,
                startTime: lastSlotWithBreak.start,
                durationMinutes: lastSlotWithBreak.durationMin,
                category: 'Saúde',
                isFocus: false,
                notificationMinutes: 5,
              });
            }
          }
          normalizedProposedBlocks = pruneProposedBlocksForCleanHome(
            normalizedProposedBlocks,
            lastUserText,
          );
          if (normalizedProposedBlocks.length > 0) {
            parsedRecord.proposedBlocks = normalizedProposedBlocks;
          } else {
            delete parsedRecord.proposedBlocks;
          }

          const normalizedReply = normalizeServerText(String(parsedRecord.resposta || ''));
          if (!hasActionPayload && typeof parsedRecord.pensamentoCurto === 'string') {
            parsedRecord.pensamentoCurto = parsedRecord.pensamentoCurto
              .replace(
                /\b(e\s+)?(?:organizei|apliquei|criei|adicionei|salvei)\s+(?:a\s+|sua\s+)?(madrugada|rotina|grade|miss[oõ]es)([^.!?]*?)\bno\s+(?:app\s+)?meta\b/gi,
                '$1montei uma proposta para $2$3',
              )
              .replace(/\s+/g, ' ')
              .trim();
          }
          if (!hasActionPayload && typeof parsedRecord.resposta === 'string') {
            const sealed = sanitizeUnbalancedMarkdownBold(
              parsedRecord.resposta
                .replace(/\(\s*aplicad[ao]\s+no\s+(?:app\s+)?meta[^)]*\)/gi, '(Proposta para o META)')
                .replace(PHANTOM_APPLIED_IN_META_SENTENCE_RE, '')
                .replace(/\n{3,}/g, '\n\n')
                .replace(/[ \t]{2,}/g, ' ')
                .trim(),
            );
            if (sealed !== sanitizeUnbalancedMarkdownBold(parsedRecord.resposta.trim())) {
              parsedRecord.resposta = !sealed
                ? 'Montei a sugestão acima. Quer que eu adicione esse plano como missões na sua grade?'
                : /\?\s*$/.test(sealed)
                  ? sealed
                  : `${sealed}\n\nQuer que eu adicione esse plano como missões na sua grade?`;
            } else {
              parsedRecord.resposta = sealed;
            }
          } else if (typeof parsedRecord.resposta === 'string') {
            parsedRecord.resposta = sanitizeUnbalancedMarkdownBold(parsedRecord.resposta);
          }
          const claimsAction =
            /\b(preparei|preparamos|montei|organizei|exclui|apaguei|limpei|removi|criei|adicionei|atualizei|reagendei|conclui|sincronizei)\b/.test(
              normalizedReply,
            ) &&
            /\b(missao|missoes|evento|eventos|agenda|rotina|habito|habitos|acao|alterac|remoc|exclus|criac|calendar|calendario|bloco|blocos)\b/.test(
              normalizedReply,
            );
          const orionIntent = classifyOrionIntent(lastUserText);
          const isOverdueOrPlanningMultiIntent =
            /\b(atrasad[oa]s?|planej\w*)\b/.test(normalizeServerText(lastUserText));
          if (
            orionIntent === 'MUTATION_ACTION' &&
            !isOverdueOrPlanningMultiIntent &&
            !hasActionPayload &&
            claimsAction
          ) {
            const scope = resolveOrionDateScope(lastUserText, todayDate);
            const calendarDeletes = action?.eventosGoogleParaExcluir;
            const calendarScopeVerified =
              !isUniversalCalendarDeleteIntent(lastUserText) || googleConnected;
            const noTargets =
              isBulkDeleteIntent(lastUserText) &&
              (Array.isArray(parsedRecord.operacoesApp) ? parsedRecord.operacoesApp.length : 0) === 0 &&
              calendarScopeVerified &&
              (!Array.isArray(calendarDeletes) || calendarDeletes.length === 0);
            parsedRecord.resposta = noTargets
              ? scope?.kind === 'date'
                ? `Não há missões nem eventos agendados para ${scope.startDate}.`
                : scope?.kind === 'range'
                  ? scope.isPastScope || !scope.startDate
                    ? 'Não há missões nem eventos agendados de dias passados.'
                    : `Não há missões nem eventos agendados entre ${scope.startDate} e ${scope.endDate}.`
                  : 'Não há missões nem eventos agendados para remover.'
              : isUniversalCalendarDeleteIntent(lastUserText) && !googleConnected
                ? 'Para verificar os eventos do Google Calendar, conecte sua conta Google e tente novamente.'
                : 'Ainda não consegui validar uma ação concreta para preparar. Especifique os itens que deseja alterar.';
          }
          if (typeof parsedRecord.resposta === 'string') {
            parsedRecord.resposta = enforceCanonicalTodayDateInProse(
              parsedRecord.resposta,
              todayDate,
            );
          }

          // Build v2.3.0 ExecutionLedger audit & RenderReceipt from resolved operations
          const turnLedger = new ExecutionLedger({
            requestId: `orion-${Date.now().toString(36)}`,
            lane: selectedRoute === 'thinking' ? 'plan_schedule' : 'fast_crud',
            modelUsed: aiTelemetry.modelUsed,
            mutationRequestedByUser: orionIntent === 'MUTATION_ACTION',
          });
          const finalAppOps = Array.isArray(parsedRecord.operacoesApp)
            ? (parsedRecord.operacoesApp as Array<Record<string, unknown>>)
            : [];
          for (const op of finalAppOps) {
            const tipo = String(op.tipo || '');
            if (tipo === 'adicionar_missoes') {
              const missoes = Array.isArray(op.missoes)
                ? (op.missoes as Array<Record<string, unknown>>)
                : [];
              for (const m of missoes) {
                turnLedger.addAppOperation({
                  action: 'create_task',
                  title: String(m.titulo || 'Missão'),
                  date: typeof m.data === 'string' ? m.data : todayDate,
                  scheduledTime: typeof m.horario === 'string' ? m.horario : undefined,
                });
              }
            } else if (tipo === 'excluir_missoes' || tipo === 'limpar_missoes') {
              const ids = Array.isArray(op.ids) ? (op.ids as string[]) : [];
              const titulos = Array.isArray(op.titulos) ? (op.titulos as string[]) : [];
              turnLedger.recordMetaDeletion({
                deletedIds: ids,
                deletedTitles: titulos.length > 0 ? titulos : ids,
                matchedCount: ids.length,
                scopes: ['today'],
              });
            } else if (tipo === 'editar_missoes') {
              const edits = Array.isArray(op.edicoesMissoes)
                ? (op.edicoesMissoes as Array<Record<string, unknown>>)
                : [];
              for (const e of edits) {
                turnLedger.addAppOperation({
                  action: 'update_task',
                  targetId: typeof e.missionId === 'string' ? e.missionId : undefined,
                  title: String(e.novoTitulo || e.tituloAtual || 'Missão'),
                });
              }
            }
          }
          const finalCalAction =
            parsedRecord.acao && typeof parsedRecord.acao === 'object'
              ? (parsedRecord.acao as Record<string, unknown>)
              : null;
          if (finalCalAction && finalCalAction.tipo === 'gerenciar_google_calendar') {
            const creates = Array.isArray(finalCalAction.eventosGoogleParaCriar)
              ? (finalCalAction.eventosGoogleParaCriar as Array<Record<string, unknown>>)
              : [];
            const deletes = Array.isArray(finalCalAction.eventosGoogleParaExcluir)
              ? (finalCalAction.eventosGoogleParaExcluir as Array<Record<string, unknown>>)
              : [];
            if (creates.length > 0) {
              turnLedger.recordCalendarCreation({
                events: creates.map((c, i) => ({
                  id: `cal-create-${i + 1}`,
                  title: String(c.titulo || 'Evento'),
                  date: typeof c.data === 'string' ? c.data : todayDate,
                  startTime: typeof c.horarioInicio === 'string' ? c.horarioInicio : '09:00',
                  endTime: typeof c.horarioFim === 'string' ? c.horarioFim : '10:00',
                  startIso: `${typeof c.data === 'string' ? c.data : todayDate}T${typeof c.horarioInicio === 'string' ? c.horarioInicio : '09:00'}:00-03:00`,
                  endIso: `${typeof c.data === 'string' ? c.data : todayDate}T${typeof c.horarioFim === 'string' ? c.horarioFim : '10:00'}:00-03:00`,
                })),
                humanSummary: `${creates.length} evento(s) agendado(s) no Google Calendar`,
              });
            }
            if (deletes.length > 0) {
              turnLedger.recordCalendarDeletion({
                deletedIds: deletes.map((d, i) => String(d.googleEventId || `cal-del-${i + 1}`)),
                deletedTitles: deletes.map((d) => String(d.titulo || 'Evento')),
                matchedCount: deletes.length,
                failedCount: 0,
                scopes: ['today'],
                humanSummary: `${deletes.length} evento(s) removido(s) do Google Calendar`,
              });
            }
          }
          const executionAudit = turnLedger.buildReceipt();
          const renderReceipt = buildRenderReceipt(executionAudit);
          parsedRecord.executionAudit = executionAudit;
          parsedRecord.renderReceipt = renderReceipt;

          const orionTelemetry = {
            ...aiTelemetry,
            searchProvider: webSearchTriggered
              ? webSearchStatus.provider || (webResults.length > 0 ? 'official_docs' : 'none')
              : 'none',
          };
          return webResults.length > 0
            ? {
                ...parsedRecord,
                pesquisaWebRealizada: webSearchQuery,
                webSearchResults: webResults,
                orionTelemetry,
                ...(webSearchUnavailable ? { webSearchUnavailable: true } : {}),
              }
            : webSearchUnavailable
              ? {
                  ...parsedRecord,
                  pesquisaWebRealizada: 'Pesquisa externa indisponível (modo offline)',
                  webSearchUnavailable: true,
                  orionTelemetry,
                }
              : {
                  ...parsedRecord,
                  orionTelemetry,
                };
        })();
      res.json(responsePayload);
    } catch (err) {
      const { status, message, errorCode } = formatGeminiError(err);
      console.error(formatStructuredLog('error', 'ai_chat_failed', { status, errorCode }));
      res.status(status).json({ error: message, errorCode });
    }
  });

  // JSON 404 catch-all for unknown /api/* routes (must come before Vite/SPA fallback)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Rota da API não encontrada.' });
  });

  const enableViteDev =
    options.enableViteDev !== undefined ? options.enableViteDev : env.NODE_ENV !== 'production';

  if (enableViteDev) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          if (
            filePath.endsWith('sw.js') ||
            filePath.endsWith('index.html') ||
            filePath.endsWith('.webmanifest') ||
            path.basename(filePath).startsWith('workbox-')
          ) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          }
        },
      }),
    );
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build not found.');
      }
    });
  }

  return app;
}

export async function startServer() {
  const app = await createMetaApp();
  const port = Number(process.env.PORT || PORT);

  if (process.env.NODE_ENV === 'production' && !getConfiguredApiKey()) {
    console.warn(
      '[META security error] NODE_ENV=production sem META_API_KEY configurada. Rotas privadas /api/* estão bloqueadas.',
    );
  }

  const server = app.listen(port, '0.0.0.0', () => {
    const diagnostics = {
      version: META_APP_VERSION,
      nodeEnv: process.env.NODE_ENV || 'development',
      port,
      geminiConfigured: Boolean(getGeminiClient(process.env)),
      apiKeyProtected: Boolean(getConfiguredApiKey(process.env)),
      googleOAuthConfigured: getGoogleOAuthConfig(process.env).configured,
      mcpStorage: app.locals.mcpStorageMode || 'file',
      webSearchEnabled: true,
      whatsappEnabled: true,
    };
    console.log(`META server listening on http://0.0.0.0:${port}`);
    console.log(`[META startup diagnostics] ${JSON.stringify(diagnostics)}`);
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[META server] Recebido ${signal}, encerrando com segurança...`);
    const forceTimer = setTimeout(() => {
      process.exit(0);
    }, 5_000);
    forceTimer.unref();
    server.close(() => {
      const disposeMcp = app.locals.disposeMcp as (() => Promise<void>) | undefined;
      Promise.resolve(disposeMcp ? disposeMcp() : undefined)
        .catch(() => {
          // Ignore MCP store close errors on shutdown
        })
        .finally(() => {
          clearTimeout(forceTimer);
          process.exit(0);
        });
    });
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));

  return server;
}

function isMainModule(): boolean {
  const entryArg = process.argv[1];
  if (!entryArg) return false;
  try {
    return fs.realpathSync(path.resolve(entryArg)) === fs.realpathSync(__filename);
  } catch {
    return path.resolve(entryArg) === path.resolve(__filename);
  }
}

if (isMainModule()) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
