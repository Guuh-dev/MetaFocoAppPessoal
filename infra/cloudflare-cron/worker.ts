/**
 * Cloudflare Worker Cron Trigger for META 3.0 Proactivity ($0 free tier).
 * Uses a dedicated, least-privilege META_CRON_SECRET strictly scoped on the backend
 * to POST /api/automations/tick (works in both owner_session and api_key modes),
 * and emits a logical execution idempotency key per cron schedule slot.
 *
 * Staging safety: when `META_ENV === 'staging'`, production hosts are strictly rejected.
 */
export interface Env {
  META_BACKEND_URL: string;
  /** Dedicated secret scoped exclusively to POST /api/automations/tick (>= 16 chars) */
  META_CRON_SECRET: string;
  /** Environment label ('staging' enables fail-closed prod host guard) */
  META_ENV?: string;
  /** Fine-grained/classic GitHub token allowed to dispatch the staging-ops workflow only. */
  GITHUB_DISPATCH_TOKEN?: string;
  GITHUB_BACKUP_REPO?: string;
  GITHUB_BACKUP_REF?: string;
}

/** Second cron trigger: twice-daily offsite backup + smoke dispatch (06:00 and 18:00 UTC). */
export const OPS_DISPATCH_CRON = '0 6,18 * * *';
const DEFAULT_GITHUB_REPO = 'Guuh-dev/MetaFocoAppPessoal';
const DEFAULT_GITHUB_REF = 'recovery/v3-termux-qa';

export interface CronTickOptions {
  timeoutMs?: number;
  maxRetries?: number;
  retryDelayMs?: number;
  fetchImpl?: typeof fetch;
  logger?: Pick<Console, 'log' | 'warn' | 'error'>;
}

const PRODUCTION_HOST = 'metafocoapppessoal.onrender.com';
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_RETRY_DELAY_MS = 250;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sanitizeErrorMessage(err: unknown, secret: string): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (!secret) return raw;
  return raw.split(secret).join('[REDACTED]');
}

export function validateCronEnv(env: Env): { baseUrl: string; cronSecret: string } {
  const baseUrl = (env.META_BACKEND_URL || '').trim().replace(/\/+$/, '');
  if (!baseUrl.startsWith('https://')) {
    throw new Error('META_BACKEND_URL must be an HTTPS URL.');
  }

  let parsedHost = '';
  try {
    parsedHost = new URL(baseUrl).hostname.toLowerCase();
  } catch {
    throw new Error('META_BACKEND_URL must be a valid HTTPS URL.');
  }

  const metaEnv = (env.META_ENV || '').trim().toLowerCase();
  if (metaEnv === 'staging' && parsedHost === PRODUCTION_HOST) {
    throw new Error(
      `Staging cron worker refuses to target production host (${PRODUCTION_HOST}).`,
    );
  }

  const cronSecret = (env.META_CRON_SECRET || '').trim();
  if (!cronSecret || cronSecret.length < 16) {
    throw new Error('META_CRON_SECRET must be configured with at least 16 characters.');
  }

  return { baseUrl, cronSecret };
}

export async function executeCronTick(
  controller: { scheduledTime?: number; cron?: string } | unknown,
  env: Env,
  options: CronTickOptions = {},
): Promise<void> {
  const { baseUrl, cronSecret } = validateCronEnv(env);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetries = Math.max(0, Math.min(options.maxRetries ?? DEFAULT_MAX_RETRIES, 2));
  const retryDelayMs = Math.max(0, options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS);
  const fetchImpl = options.fetchImpl ?? fetch;
  const logger = options.logger ?? console;

  const scheduledTime =
    controller &&
    typeof controller === 'object' &&
    'scheduledTime' in controller &&
    typeof (controller as { scheduledTime?: unknown }).scheduledTime === 'number'
      ? (controller as { scheduledTime: number }).scheduledTime
      : Date.now();
  const cronExpr =
    controller &&
    typeof controller === 'object' &&
    'cron' in controller &&
    typeof (controller as { cron?: unknown }).cron === 'string' &&
    (controller as { cron: string }).cron.trim()
      ? (controller as { cron: string }).cron.trim().replace(/\s+/g, '_')
      : 'default';

  const nowIso = new Date(scheduledTime).toISOString();
  const logicalTriggerId = `cf-cron:${cronExpr}:${scheduledTime}`;
  const payload = JSON.stringify({
    nowIso,
    logicalTriggerId,
    useStoredRules: true,
    execute: true,
  });

  const totalAttempts = maxRetries + 1;
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
    const abortController = new AbortController();
    const timer = setTimeout(() => {
      abortController.abort(new Error(`Cron tick request timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    try {
      const res = await fetchImpl(`${baseUrl}/api/automations/tick`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Meta-Cron-Secret': cronSecret,
          'Idempotency-Key': logicalTriggerId,
        },
        body: payload,
        signal: abortController.signal,
      });

      if (res.ok) {
        logger.log(
          JSON.stringify({
            event: 'cf_cron_tick_ok',
            logicalTriggerId,
            attempt,
            status: res.status,
          }),
        );
        return;
      }

      // Fail immediately on 4xx client/auth errors (do not retry 401/403/400/etc.).
      if (res.status >= 400 && res.status < 500) {
        const msg = `META automations tick failed: HTTP ${res.status}`;
        logger.error(
          JSON.stringify({
            event: 'cf_cron_tick_client_error',
            logicalTriggerId,
            attempt,
            status: res.status,
          }),
        );
        throw new Error(msg);
      }

      lastError = new Error(`META automations tick failed: HTTP ${res.status}`);
      logger.warn(
        JSON.stringify({
          event: 'cf_cron_tick_retryable_status',
          logicalTriggerId,
          attempt,
          status: res.status,
        }),
      );
    } catch (err) {
      if (err instanceof Error && /^META automations tick failed: HTTP 4\d\d$/.test(err.message)) {
        throw err;
      }
      const safeMessage = sanitizeErrorMessage(err, cronSecret);
      lastError = new Error(`META automations tick error: ${safeMessage}`);
      logger.warn(
        JSON.stringify({
          event: 'cf_cron_tick_network_error',
          logicalTriggerId,
          attempt,
          error: safeMessage,
        }),
      );
    } finally {
      clearTimeout(timer);
    }

    if (attempt < totalAttempts && retryDelayMs > 0) {
      await sleep(retryDelayMs * attempt);
    }
  }

  throw lastError ?? new Error('META automations tick failed after retries.');
}

export interface OpsDispatchOptions {
  timeoutMs?: number;
  maxRetries?: number;
  retryDelayMs?: number;
  fetchImpl?: typeof fetch;
  logger?: Pick<Console, 'log' | 'warn' | 'error'>;
}

/**
 * Triggers the staging-ops workflow on the QA branch by creating an ephemeral
 * `ops-<job>-<timestamp>` tag pointing at the QA branch HEAD. This avoids relying
 * on workflow_dispatch (which only lists workflows present on the default branch)
 * and never creates commits or touches the default branch.
 * Only a token with repo contents write access can do this; the token is never logged.
 */
export async function dispatchGithubWorkflow(
  job: 'backup' | 'smoke',
  env: Env,
  options: OpsDispatchOptions = {},
): Promise<void> {
  const token = (env.GITHUB_DISPATCH_TOKEN || '').trim();
  if (!token) throw new Error('GITHUB_DISPATCH_TOKEN is not configured.');
  const repo = (env.GITHUB_BACKUP_REPO || DEFAULT_GITHUB_REPO).trim();
  const ref = (env.GITHUB_BACKUP_REF || DEFAULT_GITHUB_REF).trim();
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) throw new Error('Invalid GITHUB_BACKUP_REPO.');
  if (!/^[A-Za-z0-9._/-]+$/.test(ref)) throw new Error('Invalid GITHUB_BACKUP_REF.');
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxRetries = Math.max(0, Math.min(options.maxRetries ?? 2, 2));
  const retryDelayMs = Math.max(0, options.retryDelayMs ?? 300);
  const fetchImpl = options.fetchImpl ?? fetch;
  const logger = options.logger ?? console;
  const apiBase = `https://api.github.com/repos/${repo}`;

  const request = async (url: string, init: RequestInit, label: string): Promise<Response> => {
    let lastError: Error | null = null;
    for (let attempt = 1; attempt <= maxRetries + 1; attempt += 1) {
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(new Error(`${label} timeout after ${timeoutMs}ms`)), timeoutMs);
      try {
        const res = await fetchImpl(url, {
          ...init,
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'Content-Type': 'application/json',
            'User-Agent': 'meta-staging-cron',
            ...(init.headers || {}),
          },
          signal: abort.signal,
        });
        if (res.ok) return res;
        const msg = `${label} failed: HTTP ${res.status}`;
        if (res.status >= 400 && res.status < 500) {
          logger.error(JSON.stringify({ event: 'cf_ops_dispatch_client_error', job, step: label, attempt, status: res.status }));
          throw new Error(msg);
        }
        lastError = new Error(msg);
        logger.warn(JSON.stringify({ event: 'cf_ops_dispatch_retry', job, step: label, attempt, status: res.status }));
      } catch (error) {
        if (error instanceof Error && new RegExp(`^${label} failed: HTTP 4\\d\\d$`).test(error.message)) {
          throw error;
        }
        const raw = error instanceof Error ? error.message : String(error);
        lastError = new Error(`${label} error: ${raw.split(token).join('[REDACTED]')}`);
        logger.warn(JSON.stringify({ event: 'cf_ops_dispatch_network_error', job, step: label, attempt, error: lastError.message }));
      } finally {
        clearTimeout(timer);
      }
      if (attempt <= maxRetries && retryDelayMs > 0) await sleep(retryDelayMs * attempt);
    }
    throw lastError ?? new Error(`${label} failed after retries.`);
  };

  const refPath = ref.replace(/^\/+|\/+$/g, '').split('/').map(encodeURIComponent).join('/');
  const refRes = await request(`${apiBase}/git/ref/heads/${refPath}`, { method: 'GET' }, 'GitHub ref lookup');
  const refJson = (await refRes.json().catch(() => null)) as { object?: { sha?: string } } | null;
  const sha = typeof refJson?.object?.sha === 'string' ? refJson.object.sha.trim() : '';
  if (!/^[0-9a-f]{40}$/i.test(sha)) throw new Error('GitHub ref lookup returned no commit SHA.');

  const tag = `ops-${job}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const createRes = await request(
    `${apiBase}/git/refs`,
    { method: 'POST', body: JSON.stringify({ ref: `refs/tags/${tag}`, sha }) },
    'GitHub tag dispatch',
  );
  logger.log(JSON.stringify({ event: 'cf_ops_dispatch_ok', job, ref, tag, sha: sha.slice(0, 12), status: createRes.status }));
}

export default {
  async scheduled(
    controller: { scheduledTime?: number; cron?: string } | unknown,
    env: Env,
  ): Promise<void> {
    const cron =
      controller && typeof controller === 'object' && 'cron' in controller && typeof (controller as { cron?: unknown }).cron === 'string'
        ? (controller as { cron: string }).cron.trim()
        : '';
    if (cron === OPS_DISPATCH_CRON) {
      const results = await Promise.allSettled([
        dispatchGithubWorkflow('smoke', env),
        dispatchGithubWorkflow('backup', env),
      ]);
      const failures = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
      if (failures.length > 0) {
        throw failures[0].reason instanceof Error ? failures[0].reason : new Error('ops workflow dispatch failed');
      }
      return;
    }
    await executeCronTick(controller, env);
  },
};
