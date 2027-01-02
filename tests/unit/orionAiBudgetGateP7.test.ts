import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createMetaApp } from '../../server';
import type { PgPoolLike } from '../../server/mcp/pgBackend';

const NOW_MS = Date.parse('2026-12-21T12:00:00.000Z');
const API_KEY = 'r4_sec_01_ai_budget_gate_key_1234567890';

function createExhaustedBudgetPool() {
  const applied: number[] = [];
  const queryImpl = async (text: string, values: unknown[] = []) => {
    if (text.includes('SELECT version FROM v3_schema_migrations')) {
      return { rows: applied.map((version) => ({ version })), rowCount: applied.length };
    }
    if (text.includes('INSERT INTO v3_schema_migrations')) {
      applied.push(Number(values[0]));
      return { rows: [], rowCount: 1 };
    }
    if (text.includes('FROM orion_token_usage_daily') && !text.includes('orion_token_usage_daily_tier')) {
      return {
        rows: [
          {
            model: 'gemini-4-hydrogen',
            prompt_tokens: '100000',
            output_tokens: '0',
            cached_tokens: '0',
            request_count: '1',
          },
        ],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  };
  const pool: PgPoolLike = {
    query: queryImpl as unknown as PgPoolLike['query'],
    async connect() {
      return { query: queryImpl as unknown as PgPoolLike['query'], release() {} };
    },
    async end() {},
  };
  return { pool, applied };
}

test('R4-SEC-01: plan, weekly diagnostic and legacy chat respect exhausted budget and record usage', async () => {
  const { pool } = createExhaustedBudgetPool();
  const app = await createMetaApp({
    enableViteDev: false,
    restoreWhatsApp: false,
    mcpInMemory: true,
    mcpPgPool: pool,
    v3PgPool: pool,
    env: {
      NODE_ENV: 'production',
      META_API_KEY: API_KEY,
      GEMINI_API_KEY: 'synthetic-ai-gate-key-not-real',
      GEMINI_BILLING_TIER: 'free',
      ORION_DAILY_TOKEN_BUDGET: '100000',
      ORION_ENGINE: 'legacy',
    },
    nowFn: () => NOW_MS,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const headers = {
    Authorization: `Bearer ${API_KEY}`,
    'Content-Type': 'application/json',
  };

  const originalFetch = globalThis.fetch;
  const modelCalls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('generativelanguage.googleapis.com')) {
      if (!url.includes(':generateContent')) {
        return new Response(JSON.stringify({ models: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      const match = url.match(/\/models\/([^:]+):generateContent/);
      modelCalls.push(match ? decodeURIComponent(match[1]) : '');
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      resumo: 'ok',
                      pontoForte: 'ok',
                      ajustePrincipal: 'ok',
                      acaoImediata: 'ok',
                      modeAtual: 'geral',
                      missoes: [],
                    }),
                  },
                ],
              },
              finishReason: 'STOP',
            },
          ],
          usageMetadata: {
            promptTokenCount: 11,
            candidatesTokenCount: 7,
            cachedContentTokenCount: 0,
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  try {
    // Budget is already at 100% (hydrated from Postgres with 100000/100000 tokens).
    const planRes = await fetch(`${baseUrl}/api/ai/plan`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        mode: 'goal',
        objective: 'Estudar 30 minutos por dia',
        todayDate: '2026-12-21',
        attributes: ['Estudo'],
      }),
    });
    assert.equal(planRes.status, 200, await planRes.clone().text());

    const diagRes = await fetch(`${baseUrl}/api/ai/weekly-diagnostic`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ summary: { completionPercent: 50 } }),
    });
    assert.equal(diagRes.status, 200, await diagRes.clone().text());

    const chatRes = await fetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        messages: [{ role: 'user', content: 'Oi, tudo bem?' }],
        todayDate: '2026-12-21',
        currentTime: '12:00',
        preferredMode: 'geral',
      }),
    });
    assert.equal(chatRes.status, 200, await chatRes.clone().text());

    // Every route must have used only the fallback model.
    assert.equal(modelCalls.length, 3);
    for (const model of modelCalls) {
      assert.equal(model, 'gemini-3.5-flash-lite');
    }

    const budgetRes = await fetch(`${baseUrl}/api/orion/budget`, { headers });
    assert.equal(budgetRes.status, 200);
    const payload = (await budgetRes.json()) as {
      budget: {
        totalTokens: number;
        requestCount: number;
        byTier: Record<string, { requests: number }>;
      };
    };
    // 100000 hydrated + 3 * (11 prompt + 7 output) = 100054 tokens, 1 + 3 requests.
    assert.equal(payload.budget.totalTokens, 100_054);
    assert.equal(payload.budget.requestCount, 4);
    assert.equal(payload.budget.byTier.fallback.requests, 3);
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
