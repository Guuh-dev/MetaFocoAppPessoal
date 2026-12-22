/**
 * Cloudflare Worker Cron Trigger for META 3.0 Proactivity ($0 free tier).
 * Uses a dedicated, least-privilege META_CRON_SECRET strictly scoped on the backend
 * to POST /api/automations/tick (works in both owner_session and api_key modes),
 * and emits a logical execution idempotency key per cron schedule slot.
 */
export interface Env {
  META_BACKEND_URL: string;
  /** Dedicated secret scoped exclusively to POST /api/automations/tick (>= 16 chars) */
  META_CRON_SECRET: string;
}

export default {
  async scheduled(
    controller: { scheduledTime?: number; cron?: string } | unknown,
    env: Env,
  ): Promise<void> {
    const baseUrl = (env.META_BACKEND_URL || '').replace(/\/+$/, '');
    if (!baseUrl.startsWith('https://')) {
      throw new Error('META_BACKEND_URL must be an HTTPS URL.');
    }
    const cronSecret = (env.META_CRON_SECRET || '').trim();
    if (!cronSecret || cronSecret.length < 16) {
      throw new Error('META_CRON_SECRET must be configured with at least 16 characters.');
    }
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

    const res = await fetch(`${baseUrl}/api/automations/tick`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Meta-Cron-Secret': cronSecret,
        'Idempotency-Key': logicalTriggerId,
      },
      body: JSON.stringify({
        nowIso,
        logicalTriggerId,
        useStoredRules: true,
        execute: true,
      }),
    });
    if (!res.ok) {
      throw new Error(`META automations tick failed: HTTP ${res.status}`);
    }
  },
};
