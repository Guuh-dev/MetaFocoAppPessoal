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
}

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

export default {
  async scheduled(
    controller: { scheduledTime?: number; cron?: string } | unknown,
    env: Env,
  ): Promise<void> {
    await executeCronTick(controller, env);
  },
};
