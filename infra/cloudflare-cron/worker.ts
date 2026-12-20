/**
 * Cloudflare Worker Cron Trigger for META 3.0 Proactivity ($0 free tier).
 * Calls the idempotent backend endpoint POST /api/automations/tick with META_API_KEY
 * stored as a Cloudflare Worker secret (never committed).
 */
export interface Env {
  META_BACKEND_URL: string;
  META_API_KEY: string;
}

export default {
  async scheduled(_controller: unknown, env: Env): Promise<void> {
    const baseUrl = (env.META_BACKEND_URL || '').replace(/\/+$/, '');
    if (!baseUrl.startsWith('https://')) {
      throw new Error('META_BACKEND_URL must be an HTTPS URL.');
    }
    const res = await fetch(`${baseUrl}/api/automations/tick`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.META_API_KEY}`,
      },
      body: JSON.stringify({
        nowIso: new Date().toISOString(),
        rules: [],
        existingRuns: [],
      }),
    });
    if (!res.ok) {
      throw new Error(`META automations tick failed: HTTP ${res.status}`);
    }
  },
};
