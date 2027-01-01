import assert from 'node:assert/strict';
import test from 'node:test';
import { IntegrationsEngine } from '../../server/integrations/engine.ts';
import {
  InMemoryIntegrationStore,
  PostgresIntegrationStore,
  IntegrationVaultError,
  decryptIntegrationCredentials,
} from '../../server/integrations/engineStore.ts';
import type { DomainStateAccessor } from '../../server/persistence/v3UnifiedApiBridge.ts';
import type { DevStoreState } from '../../server/dev/devEngine.ts';
import type { BusinessStoreState } from '../../server/business/businessEngine.ts';
import type { PgPoolLike } from '../../server/mcp/pgBackend.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function memoryAccessor<T>(initial: T): DomainStateAccessor<T> {
  let state = structuredClone(initial);
  return {
    mode: 'file',
    async load() { return structuredClone(state); },
    async mutate(_accountId, fn) {
      const draft = structuredClone(state);
      const result = fn(draft);
      state = draft;
      return { state: structuredClone(state), result };
    },
  };
}

/**
 * Minimal PostgreSQL-shaped fake for the integration vault tables. It mirrors the real
 * ON CONFLICT semantics, including COALESCE(EXCLUDED.credentials_encrypted, existing).
 */
function createVaultPgPool() {
  const connections = new Map<string, Record<string, unknown>>();
  const audits: Array<Record<string, unknown>> = [];
  const usage = new Map<string, Record<string, unknown>>();
  let rotates = 0;
  const pool = {
    async query(text: string, values: unknown[] = []) {
      const sql = text.replace(/\s+/g, ' ').trim();
      if (/^(CREATE|ALTER)/i.test(sql)) return { rows: [], rowCount: 0 };
      if (sql.startsWith('SELECT version, name, checksum FROM v3_schema_migrations')) return { rows: [], rowCount: 0 };
      if (sql.startsWith('INSERT INTO v3_schema_migrations')) return { rows: [], rowCount: 1 };
      if (sql.startsWith('SELECT account_id, provider, credentials_encrypted FROM integration_connections')) {
        const rows = [...connections.values()]
          .filter((r) => r.credentials_encrypted)
          .map((r) => ({ account_id: r.account_id, provider: r.provider, credentials_encrypted: r.credentials_encrypted }));
        return { rows, rowCount: rows.length };
      }
      if (sql.startsWith('UPDATE integration_connections SET credentials_encrypted')) {
        const [next, accountId, provider, previous] = values as [string, string, string, string];
        const row = connections.get(`${accountId}::${provider}`);
        if (!row || row.credentials_encrypted !== previous) return { rows: [], rowCount: 0 };
        row.credentials_encrypted = next;
        rotates += 1;
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('INSERT INTO integration_connections')) {
        const [accountId, provider, status, authKind, externalAccountId, externalAccountLabel, scopesJson, encrypted, tokenExpiresAt, settingsJson, lastSyncAt, lastError, lastErrorCode, createdAt, updatedAt] = values;
        const key = `${String(accountId)}::${String(provider)}`;
        const prev = connections.get(key);
        connections.set(key, {
          account_id: accountId,
          provider,
          status,
          auth_kind: authKind,
          external_account_id: externalAccountId,
          external_account_label: externalAccountLabel,
          scopes_json: scopesJson,
          // Same semantics as the real SQL: omitting credentials keeps the sealed envelope.
          credentials_encrypted: encrypted ?? prev?.credentials_encrypted ?? null,
          token_expires_at: tokenExpiresAt,
          settings_json: settingsJson,
          last_sync_at: lastSyncAt,
          last_error: lastError,
          last_error_code: lastErrorCode,
          created_at: createdAt,
          updated_at: updatedAt,
        });
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('SELECT * FROM integration_connections WHERE account_id = $1 AND provider = $2')) {
        const [accountId, provider] = values as [string, string];
        const row = connections.get(`${accountId}::${provider}`);
        return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
      }
      if (sql.startsWith('DELETE FROM integration_oauth_states')) return { rows: [], rowCount: 0 };
      if (sql.startsWith('DELETE FROM integration_connections WHERE account_id = $1 AND provider = $2')) {
        const [accountId, provider] = values as [string, string];
        const existed = connections.delete(`${accountId}::${provider}`);
        return { rows: [], rowCount: existed ? 1 : 0 };
      }
      if (sql.startsWith('INSERT INTO integration_audit')) {
        const [id, accountId, provider, action, status, detail, createdAt] = values;
        audits.push({ id, account_id: accountId, provider, action, status, detail, created_at: createdAt });
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('SELECT * FROM integration_audit WHERE account_id = $1')) {
        const [accountId, limit] = values as [string, number];
        const rows = audits.filter((a) => a.account_id === accountId).slice(0, Number(limit)).map((a) => ({ ...a }));
        return { rows, rowCount: rows.length };
      }
      if (sql.startsWith('INSERT INTO integration_usage')) {
        const [accountId, provider, dateKey, calls, units, costUsd] = values;
        const key = `${String(accountId)}::${String(provider)}::${String(dateKey)}`;
        const prev = usage.get(key) ?? { account_id: accountId, provider, date_key: dateKey, calls: 0, units: 0, cost_usd: 0 };
        usage.set(key, {
          ...prev,
          calls: Number(prev.calls) + Number(calls),
          units: Number(prev.units) + Number(units),
          cost_usd: Number(prev.cost_usd) + Number(costUsd),
        });
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('SELECT * FROM integration_usage WHERE')) {
        const [accountId, provider, third] = values;
        let rows = [...usage.values()].filter((r) => r.account_id === accountId && r.provider === provider);
        if (values.length >= 3) {
          const param = String(third);
          rows = sql.includes('date_key LIKE')
            ? rows.filter((r) => String(r.date_key).startsWith(param.replace(/%$/, '')))
            : rows.filter((r) => r.date_key === param);
        }
        return { rows: rows.map((r) => ({ ...r })), rowCount: rows.length };
      }
      return { rows: [], rowCount: 0 };
    },
    async connect() { return { query: pool.query, release() {} }; },
    async end() {},
  };
  return {
    pool: pool as unknown as PgPoolLike,
    connections,
    audits,
    usage,
    get rotates() { return rotates; },
  };
}

const KEY_A = Buffer.alloc(32, 11);
const KEY_B = Buffer.alloc(32, 22);

test('vault credentials survive a PostgreSQL store restart and wrong keys fail closed without touching ciphertext', async () => {
  const pg = createVaultPgPool();
  const now = '2026-12-31T12:00:00.000Z';

  // Process 1: save a vault-backed provider credential and a Google OAuth connection.
  const first = new PostgresIntegrationStore({ pool: pg.pool, vaultKey: KEY_A });
  await first.init();
  await first.saveConnection({
    accountId: 'owner-a',
    provider: 'tavily',
    status: 'connected',
    authKind: 'token',
    externalAccountLabel: 'Tavily API',
    scopes: ['api_key'],
    credentials: { accessToken: 'tvly-persisted-secret-0123456789', tokenType: 'api_key' },
    settings: {},
    createdAt: now,
    updatedAt: now,
  });
  await first.saveConnection({
    accountId: 'owner-a',
    provider: 'gmail',
    status: 'connected',
    authKind: 'oauth2',
    externalAccountLabel: 'owner@example.test',
    scopes: ['https://www.googleapis.com/auth/gmail.readonly'],
    credentials: { accessToken: 'google-access', refreshToken: 'google-refresh' },
    settings: {},
    createdAt: now,
    updatedAt: now,
  });
  assert.equal(pg.connections.size, 2);
  assert.equal(pg.connections.get('owner-a::tavily')?.credentials_encrypted?.toString().includes('tvly-persisted-secret'), false);

  // Process 2 (simulated restart): a brand-new store over the same database decrypts both envelopes.
  const second = new PostgresIntegrationStore({ pool: pg.pool, vaultKey: KEY_A });
  await second.init();
  const tavily = await second.getConnection('owner-a', 'tavily');
  assert.equal(tavily?.credentials?.accessToken, 'tvly-persisted-secret-0123456789');
  assert.equal(tavily?.status, 'connected');
  const gmail = await second.getConnection('owner-a', 'gmail');
  assert.equal(gmail?.credentials?.refreshToken, 'google-refresh');

  // A status-only update after restart keeps the envelope in PostgreSQL (COALESCE path).
  const beforeEnvelope = pg.connections.get('owner-a::tavily')?.credentials_encrypted;
  await second.saveConnection({ ...tavily!, credentials: undefined, status: 'configured', updatedAt: '2026-12-31T12:05:00.000Z' });
  assert.equal(pg.connections.get('owner-a::tavily')?.credentials_encrypted, beforeEnvelope);
  const third = new PostgresIntegrationStore({ pool: pg.pool, vaultKey: KEY_A });
  await third.init();
  const afterStatusUpdate = await third.getConnection('owner-a', 'tavily');
  assert.equal(afterStatusUpdate?.credentials?.accessToken, 'tvly-persisted-secret-0123456789');
  assert.equal(afterStatusUpdate?.status, 'configured');

  // Restarting with the wrong key must fail closed and leave every ciphertext untouched.
  const wrongKey = new PostgresIntegrationStore({ pool: pg.pool, vaultKey: KEY_B });
  await assert.rejects(
    () => wrongKey.init(),
    (err: unknown) => err instanceof IntegrationVaultError && (err as { code?: string }).code === 'INTEGRATION_VAULT_KEY_MISMATCH',
  );
  assert.equal(pg.rotates, 0);
  assert.equal(pg.connections.get('owner-a::tavily')?.credentials_encrypted, beforeEnvelope);

  // AAD binding: the persisted Tavily envelope cannot be opened for another account or provider.
  assert.equal(decryptIntegrationCredentials(KEY_A, 'owner-b', 'tavily', String(beforeEnvelope)), undefined);
  assert.equal(decryptIntegrationCredentials(KEY_A, 'owner-a', 'gmail', String(beforeEnvelope)), undefined);

  // Explicit disconnect removes the row and the envelope.
  await third.deleteConnection('owner-a', 'tavily');
  assert.equal(pg.connections.has('owner-a::tavily'), false);
  assert.equal(await third.getConnection('owner-a', 'tavily'), null);
});

async function engineHarness(options: { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch } = {}) {
  let now = Date.parse('2026-12-31T12:00:00.000Z');
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: 'test',
    META_OWNER_GOOGLE_SUB: 'owner-a',
    APP_URL: 'https://staging.example.test',
    ...(options.env ?? {}),
  };
  const fetchCalls: Array<{ url: string; authorization: string | null; body: Record<string, unknown> | null }> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    fetchCalls.push({
      url: String(input),
      authorization: new Headers(init?.headers).get('authorization'),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : null,
    });
    if (options.fetchImpl) return options.fetchImpl(input, init);
    return jsonResponse({ error: 'unexpected_fetch', url: String(input) }, 599);
  }) as typeof fetch;
  const store = new InMemoryIntegrationStore(Buffer.alloc(32, 7));
  const engine = new IntegrationsEngine({
    env,
    store,
    fetchImpl,
    nowFn: () => now,
    sleepFn: async () => {},
    devAccessor: memoryAccessor<DevStoreState>({ projects: [], tasks: [], aiSessions: [] }),
    businessAccessor: memoryAccessor<BusinessStoreState>({ leads: [], offers: [], subscriptions: [], syncedFinanceKeys: [] }),
  });
  await engine.init();
  return { engine, store, env, fetchCalls, advance(ms: number) { now += ms; } };
}

test('vault credentials are isolated per account: no cross-account read, audit or use, and disconnect only affects its owner', async () => {
  const h = await engineHarness({
    env: { TAVILY_MAX_CALLS_PER_MINUTE: '50', TAVILY_MONTHLY_CREDIT_BUDGET: '100' },
    fetchImpl: async (input, init) => {
      const body = JSON.parse(String(init?.body)) as { query: string };
      return jsonResponse({
        query: body.query,
        results: [{ title: 'Doc', url: `https://docs.example.com/${encodeURIComponent(body.query)}`, content: 'ok', score: 0.9 }],
        usage: { credits: 1 },
      });
    },
  });

  // Account A saves a key. Account B has nothing and must stay blocked.
  await h.engine.saveProviderCredential('owner-a', 'tavily', { credential: 'tvly-account-a-key-0123456789', label: 'Conta A' });
  const overviewB = await h.engine.getOverview('owner-b');
  const tavilyB = overviewB.integrations.find((i) => i.id === 'tavily')!;
  assert.equal(tavilyB.configured, false);
  assert.equal(tavilyB.status, 'blocked');
  await assert.rejects(
    () => h.engine.tavily.search('owner-b', { query: 'tenta usar chave da conta A' }),
    (err: unknown) => (err as { code?: string }).code === 'TAVILY_NOT_CONFIGURED',
  );
  assert.equal(h.fetchCalls.length, 0, 'account B never reaches Tavily with account A credentials');

  // Account B saves its own key; each account uses only its own key.
  await h.engine.saveProviderCredential('owner-b', 'tavily', { credential: 'tvly-account-b-key-0123456789', label: 'Conta B' });
  await h.engine.tavily.search('owner-a', { query: 'consulta da conta a' });
  await h.engine.tavily.search('owner-b', { query: 'consulta da conta b' });
  assert.deepEqual(
    h.fetchCalls.map((c) => c.authorization),
    ['Bearer tvly-account-a-key-0123456789', 'Bearer tvly-account-b-key-0123456789'],
  );

  // Envelopes are account-bound; A's stored envelope cannot be decrypted as B.
  const storedA = (h.store as unknown as { connections: Map<string, { credentialsEncrypted?: string }> })
    .connections.get('owner-a::tavily')?.credentialsEncrypted;
  const storedB = (h.store as unknown as { connections: Map<string, { credentialsEncrypted?: string }> })
    .connections.get('owner-b::tavily')?.credentialsEncrypted;
  assert.ok(storedA && storedB && storedA !== storedB);
  assert.equal(decryptIntegrationCredentials(Buffer.alloc(32, 7), 'owner-b', 'tavily', storedA!), undefined);
  assert.equal(decryptIntegrationCredentials(Buffer.alloc(32, 7), 'owner-b', 'tavily', storedB!)?.accessToken, 'tvly-account-b-key-0123456789');

  // Audit entries and usage are scoped to the account that caused them.
  const auditA = await h.store.listAudit('owner-a', 50);
  const auditB = await h.store.listAudit('owner-b', 50);
  assert.equal(auditA.every((a) => a.accountId === 'owner-a'), true);
  assert.equal(auditB.every((a) => a.accountId === 'owner-b'), true);
  assert.equal(auditB.some((a) => a.action === 'credential_saved'), true);
  assert.equal(JSON.stringify(auditB).includes('tvly-account-b-key'), false);
  assert.equal((await h.engine.tavily.getBudget('owner-a')).usedUnits, 1);
  assert.equal((await h.engine.tavily.getBudget('owner-b')).usedUnits, 1);

  // Disconnecting A purges A only; B keeps working with its own vault key.
  await h.engine.disconnect('owner-a', 'tavily');
  const afterDisconnectA = await h.engine.getOverview('owner-a');
  assert.equal(afterDisconnectA.integrations.find((i) => i.id === 'tavily')?.configured, false);
  assert.equal(await h.store.getConnection('owner-a', 'tavily'), null);
  assert.equal((await h.store.listItems('owner-a', 'tavily', { limit: 50 })).length, 0);
  const stillB = await h.engine.getOverview('owner-b');
  assert.equal(stillB.integrations.find((i) => i.id === 'tavily')?.configured, true);
  await h.engine.tavily.search('owner-b', { query: 'depois da desconexao de a' });
  assert.equal(h.fetchCalls[h.fetchCalls.length - 1].authorization, 'Bearer tvly-account-b-key-0123456789');
});

test('Tavily concurrent searches cannot overspend the monthly credit budget and release reservations after failures', async () => {
  let calls = 0;
  let failNext = false;
  const h = await engineHarness({
    env: { TAVILY_MAX_CALLS_PER_MINUTE: '50', TAVILY_MONTHLY_CREDIT_BUDGET: '5' },
    fetchImpl: async (input, init) => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      const body = JSON.parse(String(init?.body)) as { query: string };
      calls += 1;
      if (failNext) {
        failNext = false;
        return jsonResponse({ error: 'upstream unavailable' }, 503);
      }
      return jsonResponse({
        query: body.query,
        results: [{ title: 'Doc', url: `https://docs.example.com/${encodeURIComponent(body.query)}`, content: 'ok', score: 0.9 }],
        usage: { credits: 1 },
      });
    },
  });
  await h.engine.saveProviderCredential('owner-a', 'tavily', { credential: 'tvly-concurrency-key-0123456789' });

  // Budget of 5 credits, 12 simultaneous distinct searches: exactly 5 may reach the provider.
  const results = await Promise.allSettled(
    Array.from({ length: 12 }, (_, i) => h.engine.tavily.search('owner-a', { query: `concurrent budget query ${i}` })),
  );
  const fulfilled = results.filter((r) => r.status === 'fulfilled').length;
  const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  assert.equal(fulfilled, 5, 'only the credits available are spent');
  assert.equal(rejected.length, 7);
  assert.equal(rejected.every((r) => (r.reason as { code?: string }).code === 'TAVILY_BUDGET_EXCEEDED'), true);
  assert.equal(calls, 5, 'provider called at most budget times');
  const budget = await h.engine.tavily.getBudget('owner-a');
  assert.equal(budget.usedUnits, 5);
  assert.equal(budget.remainingUnits, 0);

  // No reservation leaks: a new month with a failed upstream call must free its reservation.
  h.advance(32 * 24 * 3600_000);
  const nextMonth = await engineHarness({
    env: { TAVILY_MAX_CALLS_PER_MINUTE: '50', TAVILY_MONTHLY_CREDIT_BUDGET: '1' },
    fetchImpl: async (input, init) => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      const body = JSON.parse(String(init?.body)) as { query: string };
      calls += 1;
      if (body.query === 'fails') return jsonResponse({ error: 'upstream unavailable' }, 503);
      return jsonResponse({
        query: body.query,
        results: [{ title: 'Doc', url: `https://docs.example.com/${encodeURIComponent(body.query)}`, content: 'ok', score: 0.9 }],
        usage: { credits: 1 },
      });
    },
  });
  await nextMonth.engine.saveProviderCredential('owner-a', 'tavily', { credential: 'tvly-concurrency-key-0123456789' });
  await assert.rejects(() => nextMonth.engine.tavily.search('owner-a', { query: 'fails' }));
  // Failed call consumed no credits and released its hold, so the single available credit is still usable.
  const afterFailure = await nextMonth.engine.tavily.search('owner-a', { query: 'succeeds' });
  assert.equal(afterFailure.creditsUsed, 1);
  assert.equal((await nextMonth.engine.tavily.getBudget('owner-a')).remainingUnits, 0);
});

test('Tavily concurrent requests respect the per-minute cap and mixed search/extract share the same budget', async () => {
  let calls = 0;
  const h = await engineHarness({
    env: { TAVILY_MAX_CALLS_PER_MINUTE: '3', TAVILY_MONTHLY_CREDIT_BUDGET: '100' },
    fetchImpl: async (input, init) => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      calls += 1;
      const body = JSON.parse(String(init?.body)) as { query?: string };
      return jsonResponse({
        query: body.query,
        results: [{ title: 'Doc', url: 'https://docs.example.com/a', content: 'ok', score: 0.9 }],
        usage: { credits: 1 },
      });
    },
  });
  await h.engine.saveProviderCredential('owner-a', 'tavily', { credential: 'tvly-minute-cap-key-0123456789' });

  const results = await Promise.allSettled(
    Array.from({ length: 10 }, (_, i) => h.engine.tavily.search('owner-a', { query: `minute cap query ${i}` })),
  );
  const fulfilled = results.filter((r) => r.status === 'fulfilled').length;
  const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  assert.equal(fulfilled, 3);
  assert.equal(rejected.length, 7);
  assert.equal(rejected.every((r) => (r.reason as { code?: string }).code === 'TAVILY_RATE_LIMITED'), true);
  assert.equal(calls, 3, 'rate-limited requests never reach the provider');

  // A new minute resets the cap; now search and extract run concurrently against a shared budget of 3.
  h.advance(61_000);
  const mixed = await engineHarness({
    env: { TAVILY_MAX_CALLS_PER_MINUTE: '50', TAVILY_MONTHLY_CREDIT_BUDGET: '3' },
    fetchImpl: async (input, init) => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      const url = String(input);
      const body = JSON.parse(String(init?.body)) as { query?: string; urls?: string[] };
      if (url.endsWith('/extract')) {
        return jsonResponse({
          results: (body.urls ?? []).map((u) => ({ url: u, title: 'Extraído', raw_content: 'conteúdo' })),
          usage: { credits: 1 },
        });
      }
      return jsonResponse({ query: body.query, results: [{ title: 'Doc', url: 'https://docs.example.com/mixed', content: 'ok', score: 0.9 }], usage: { credits: 1 } });
    },
  });
  await mixed.engine.saveProviderCredential('owner-a', 'tavily', { credential: 'tvly-mixed-key-0123456789' });
  const ops = [
    mixed.engine.tavily.search('owner-a', { query: 'mixed search 1' }),
    mixed.engine.tavily.extract('owner-a', { urls: ['https://docs.example.com/1', 'https://docs.example.com/2'] }),
    mixed.engine.tavily.search('owner-a', { query: 'mixed search 2' }),
    mixed.engine.tavily.extract('owner-a', { urls: ['https://docs.example.com/3'] }),
  ];
  const mixedResults = await Promise.allSettled(ops);
  assert.equal(mixedResults.filter((r) => r.status === 'fulfilled').length, 3);
  const mixedRejected = mixedResults.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  assert.equal(mixedRejected.length, 1);
  assert.equal((mixedRejected[0].reason as { code?: string }).code, 'TAVILY_BUDGET_EXCEEDED');
  assert.equal((await mixed.engine.tavily.getBudget('owner-a')).usedUnits, 3);
});
