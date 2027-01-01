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
import {
  V3PostgresRepository,
  V3_VERSIONED_MIGRATIONS,
  computeV3MigrationChecksum,
} from '../../server/persistence/v3Schema.ts';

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
  const reservations = new Map<string, { account_id: string; provider: string; reservation_id: string; units: number; expires_at: number }>();
  let txTail: Promise<void> = Promise.resolve();
  const exec = async (text: string, values: unknown[] = []) => {
    {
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
      if (sql.startsWith('INSERT INTO integration_usage (')) {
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
      if (sql.startsWith('DELETE FROM integration_usage_reservations WHERE account_id = $1 AND provider = $2 AND expires_at <= $3')) {
        const [accountId, provider, cutoffIso] = values as [string, string, string];
        const cutoff = Date.parse(cutoffIso);
        let deleted = 0;
        for (const [key, r] of [...reservations.entries()]) {
          if (r.account_id === accountId && r.provider === provider && r.expires_at <= cutoff) { reservations.delete(key); deleted += 1; }
        }
        return { rows: [], rowCount: deleted };
      }
      if (sql.startsWith('SELECT COALESCE(SUM(units), 0)::text AS units FROM integration_usage WHERE')) {
        const [accountId, provider, prefix] = values as [string, string, string];
        const total = [...usage.values()]
          .filter((r) => r.account_id === accountId && r.provider === provider && String(r.date_key).startsWith(prefix.replace(/%$/, '')))
          .reduce((sum, r) => sum + Number(r.units || 0), 0);
        return { rows: [{ units: String(total) }], rowCount: 1 };
      }
      if (sql.startsWith('SELECT COALESCE(SUM(units), 0)::text AS units FROM integration_usage_reservations WHERE')) {
        const [accountId, provider, nowIso] = values as [string, string, string];
        const nowMs = Date.parse(nowIso);
        const total = [...reservations.values()]
          .filter((r) => r.account_id === accountId && r.provider === provider && r.expires_at > nowMs)
          .reduce((sum, r) => sum + r.units, 0);
        return { rows: [{ units: String(total) }], rowCount: 1 };
      }
      if (sql.startsWith('INSERT INTO integration_usage_reservations')) {
        const [accountId, provider, reservationId, units, expiresAtIso] = values as [string, string, string, number, string];
        reservations.set(`${accountId}::${provider}::${reservationId}`, {
          account_id: accountId, provider, reservation_id: reservationId, units: Number(units), expires_at: Date.parse(expiresAtIso),
        });
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('DELETE FROM integration_usage_reservations WHERE account_id = $1 AND provider = $2 AND reservation_id = $3')) {
        const [accountId, provider, reservationId] = values as [string, string, string];
        const existed = reservations.delete(`${accountId}::${provider}::${reservationId}`);
        return { rows: [], rowCount: existed ? 1 : 0 };
      }
      if (sql.startsWith('DELETE FROM integration_usage_reservations WHERE account_id = $1 AND provider = $2')) {
        const [accountId, provider] = values as [string, string];
        for (const [key, r] of [...reservations.entries()]) {
          if (r.account_id === accountId && r.provider === provider) reservations.delete(key);
        }
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }
  };
  const pool = {
    async query(text: string, values: unknown[] = []) {
      return exec(text, values);
    },
    async connect() {
      let releaseLock: (() => void) | null = null;
      let inTx = false;
      const client = {
        async query(text: string, values: unknown[] = []) {
          const sql = text.replace(/\s+/g, ' ').trim();
          if (sql === 'BEGIN') {
            // Emulates pg_advisory_xact_lock serialisation: one transaction at a time.
            const previous = txTail;
            txTail = new Promise<void>((resolve) => { releaseLock = resolve; });
            await previous;
            inTx = true;
            return { rows: [], rowCount: 0 };
          }
          if (sql === 'COMMIT' || sql === 'ROLLBACK') {
            if (inTx) { inTx = false; const release = releaseLock; releaseLock = null; release?.(); }
            return { rows: [], rowCount: 0 };
          }
          return exec(text, values);
        },
        release() {
          if (inTx) { inTx = false; const release = releaseLock; releaseLock = null; release?.(); }
        },
      };
      return client;
    },
    async end() {},
  };
  return {
    pool: pool as unknown as PgPoolLike,
    connections,
    audits,
    usage,
    reservations,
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
  assert.equal(afterDisconnectA.integrations.find((i) => i.id === 'tavily')?.status, 'revoked');
  const tombstoneA = await h.store.getConnection('owner-a', 'tavily');
  assert.equal(tombstoneA?.status, 'revoked');
  assert.equal(tombstoneA?.credentials, undefined);
  assert.equal((await h.store.listItems('owner-a', 'tavily', { limit: 50 })).length, 0);
  const stillB = await h.engine.getOverview('owner-b');
  assert.equal(stillB.integrations.find((i) => i.id === 'tavily')?.configured, true);
  await h.engine.tavily.search('owner-b', { query: 'depois da desconexao de a' });
  assert.equal(h.fetchCalls[h.fetchCalls.length - 1].authorization, 'Bearer tvly-account-b-key-0123456789');
});

test('Tavily concurrent searches cannot overspend the monthly credit budget and ambiguous failures are charged once', async () => {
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

  // A new month with a failed upstream call: a 503 after dispatch may have consumed a credit at the
  // provider, so it is charged conservatively and billed POSTs are never retried automatically.
  h.advance(32 * 24 * 3600_000);
  const nextMonth = await engineHarness({
    env: { TAVILY_MAX_CALLS_PER_MINUTE: '50', TAVILY_MONTHLY_CREDIT_BUDGET: '1' },
    fetchImpl: async (_input, init) => {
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
  const failed = await Promise.allSettled([nextMonth.engine.tavily.search('owner-a', { query: 'fails' })]);
  assert.equal(failed[0].status, 'rejected');
  assert.equal(((failed[0] as PromiseRejectedResult).reason as { code?: string }).code, 'UPSTREAM_503');
  assert.equal(nextMonth.fetchCalls.length, 1, 'billed POST is dispatched at most once (no automatic retry)');
  assert.equal((await nextMonth.engine.tavily.getBudget('owner-a')).usedUnits, 1);
  assert.equal((await nextMonth.engine.tavily.getBudget('owner-a')).remainingUnits, 0);
  await assert.rejects(
    () => nextMonth.engine.tavily.search('owner-a', { query: 'succeeds' }),
    (err: unknown) => (err as { code?: string }).code === 'TAVILY_BUDGET_EXCEEDED',
  );
  assert.equal(nextMonth.fetchCalls.length, 1, 'budget block happens before any provider dispatch');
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

function pgEngine(pg: ReturnType<typeof createVaultPgPool>, env: NodeJS.ProcessEnv, fetchImpl: typeof fetch, now: number | (() => number)) {
  const nowFn = typeof now === 'function' ? now : () => now;
  const store = new PostgresIntegrationStore({ pool: pg.pool, vaultKey: KEY_A });
  const engine = new IntegrationsEngine({
    env,
    store,
    fetchImpl,
    nowFn,
    sleepFn: async () => {},
    devAccessor: memoryAccessor<DevStoreState>({ projects: [], tasks: [], aiSessions: [] }),
    businessAccessor: memoryAccessor<BusinessStoreState>({ leads: [], offers: [], subscriptions: [], syncedFinanceKeys: [] }),
  });
  return { store, engine };
}

test('disconnect is effective and persistent per account: env fallback is suppressed after revocation, across restarts, without affecting other accounts', async () => {
  const pg = createVaultPgPool();
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: 'test',
    APP_URL: 'https://staging.example.test',
    TAVILY_INTEGRATION_API_KEY: 'tvly-env-fallback-key-0123456789',
    TAVILY_MAX_CALLS_PER_MINUTE: '50',
    TAVILY_MONTHLY_CREDIT_BUDGET: '50',
    WHATSAPP_PHONE_NUMBER_ID: '1234567890',
    WHATSAPP_BUSINESS_ACCOUNT_ID: '999000111',
    WHATSAPP_APP_SECRET: 'app-secret-test',
    WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'verify-token-test',
    WHATSAPP_CLOUD_ACCESS_TOKEN: 'EAAG-env-whatsapp-token-0123456789',
  };
  const nowMs = Date.parse('2026-12-10T12:00:00.000Z');
  const authHeaders: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    authHeaders.push(new Headers(init?.headers).get('authorization') || '');
    if (url.endsWith('/search')) {
      const body = JSON.parse(String(init?.body)) as { query: string };
      return jsonResponse({ query: body.query, results: [{ title: 'Doc', url: 'https://docs.example.com/a', content: 'ok', score: 0.9 }], usage: { credits: 1 } });
    }
    if (url.includes('graph.facebook.com')) {
      return jsonResponse({ verified_name: 'WA', display_phone_number: '+55 11 90000-0000' });
    }
    return jsonResponse({ error: 'unexpected', url }, 599);
  }) as typeof fetch;
  const boot = async () => {
    const { store, engine } = pgEngine(pg, env, fetchImpl, nowMs);
    await store.init();
    await engine.init();
    return { store, engine };
  };

  // Baseline: the deploy env credentials authenticate before any revocation.
  const processA = await boot();
  await processA.engine.tavily.search('owner-a', { query: 'antes da revogacao a' });
  await processA.engine.tavily.search('owner-b', { query: 'antes da revogacao b' });
  assert.deepEqual(authHeaders, ['Bearer tvly-env-fallback-key-0123456789', 'Bearer tvly-env-fallback-key-0123456789']);

  // Revoke Tavily and WhatsApp for owner-a only.
  await processA.engine.disconnect('owner-a', 'tavily');
  await processA.engine.disconnect('owner-a', 'whatsapp');
  assert.equal(authHeaders.length, 2, 'disconnect never calls the provider');

  // Same process: env fallback is suppressed for owner-a and no authenticated request leaves the server.
  await assert.rejects(
    () => processA.engine.tavily.search('owner-a', { query: 'depois da revogacao' }),
    (err: unknown) => (err as { code?: string }).code === 'TAVILY_NOT_CONFIGURED',
  );
  await assert.rejects(
    () => processA.engine.whatsapp.refreshAccount('owner-a'),
    (err: unknown) => (err as { code?: string }).code === 'WHATSAPP_NOT_CONFIGURED',
  );
  assert.equal(authHeaders.length, 2, 'no authenticated provider call after revocation');

  // Simulated restart: a brand-new process/store over the same database still honours the revocation.
  const processB = await boot();
  await assert.rejects(
    () => processB.engine.tavily.search('owner-a', { query: 'apos reinicio' }),
    (err: unknown) => (err as { code?: string }).code === 'TAVILY_NOT_CONFIGURED',
  );
  await assert.rejects(
    () => processB.engine.whatsapp.refreshAccount('owner-a'),
    (err: unknown) => (err as { code?: string }).code === 'WHATSAPP_NOT_CONFIGURED',
  );
  assert.equal(authHeaders.length, 2);
  const overviewA = await processB.engine.getOverview('owner-a');
  const tavilyA = overviewA.integrations.find((i) => i.id === 'tavily')!;
  const whatsappA = overviewA.integrations.find((i) => i.id === 'whatsapp')!;
  assert.equal(tavilyA.status, 'revoked');
  assert.equal(tavilyA.configured, false);
  assert.equal(tavilyA.connected, false);
  assert.equal(whatsappA.status, 'revoked');
  assert.equal(whatsappA.configured, false);
  assert.equal(whatsappA.connected, false);

  // Another account is unaffected by owner-a's revocation and keeps using the env credential.
  await processB.engine.tavily.search('owner-b', { query: 'outra conta segue' });
  await processB.engine.whatsapp.refreshAccount('owner-b');
  assert.equal(authHeaders[2], 'Bearer tvly-env-fallback-key-0123456789');
  assert.equal(authHeaders[3], 'Bearer EAAG-env-whatsapp-token-0123456789');

  // The tombstone holds no secret and the sealed envelope is gone.
  const tombstoneRow = pg.connections.get('owner-a::tavily');
  assert.equal(tombstoneRow?.status, 'revoked');
  assert.equal(tombstoneRow?.credentials_encrypted, null);
  assert.equal(String(tombstoneRow?.settings_json).includes('tvly-'), false);

  // Saving a new vault credential lifts the revocation and takes precedence over the env key.
  await processB.engine.saveProviderCredential('owner-a', 'tavily', { credential: 'tvly-new-vault-key-0123456789' });
  const afterSave = await processB.engine.getOverview('owner-a');
  assert.equal(afterSave.integrations.find((i) => i.id === 'tavily')?.status, 'configured');
  await processB.engine.tavily.search('owner-a', { query: 'reconectado' });
  assert.equal(authHeaders[authHeaders.length - 1], 'Bearer tvly-new-vault-key-0123456789');
});

test('Tavily budget is enforced across processes and restarts via persisted atomic reservations, and stale reservations expire', async () => {
  const pg = createVaultPgPool();
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: 'test',
    APP_URL: 'https://staging.example.test',
    TAVILY_MAX_CALLS_PER_MINUTE: '50',
    TAVILY_MONTHLY_CREDIT_BUDGET: '3',
  };
  const nowMs = Date.parse('2026-12-10T12:00:00.000Z');
  let providerCalls = 0;
  const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    providerCalls += 1;
    const body = JSON.parse(String(init?.body)) as { query: string };
    return jsonResponse({
      query: body.query,
      results: [{ title: 'Doc', url: `https://docs.example.com/${encodeURIComponent(body.query)}`, content: 'ok', score: 0.9 }],
      usage: { credits: 1 },
    });
  }) as typeof fetch;
  const boot = async () => {
    const { store, engine } = pgEngine(pg, env, fetchImpl, nowMs);
    await store.init();
    await engine.init();
    return { store, engine };
  };
  const a = await boot();
  const b = await boot();

  // Credential written by process A is decrypted and used by process B from the shared PostgreSQL.
  await a.engine.saveProviderCredential('owner-a', 'tavily', { credential: 'tvly-shared-across-processes-01234567' });
  assert.equal((await b.engine.getOverview('owner-a')).integrations.find((i) => i.id === 'tavily')?.configured, true);

  // 8 simultaneous searches split across two processes share one monthly ceiling of 3 credits.
  const results = await Promise.allSettled([
    ...Array.from({ length: 4 }, (_, i) => a.engine.tavily.search('owner-a', { query: `proc a ${i}` })),
    ...Array.from({ length: 4 }, (_, i) => b.engine.tavily.search('owner-a', { query: `proc b ${i}` })),
  ]);
  const fulfilled = results.filter((r) => r.status === 'fulfilled').length;
  const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  assert.equal(fulfilled, 3, 'both processes share the same monthly ceiling');
  assert.equal(rejected.length, 5);
  assert.equal(rejected.every((r) => (r.reason as { code?: string }).code === 'TAVILY_BUDGET_EXCEEDED'), true);
  assert.equal(providerCalls, 3);
  assert.equal(pg.reservations.size, 0, 'completed calls release their reservations');
  assert.equal((await a.engine.tavily.getBudget('owner-a')).usedUnits, 3);
  assert.equal((await b.engine.tavily.getBudget('owner-a')).usedUnits, 3);

  // Restart: a third process sees the persisted usage and cannot spend more this month.
  const c = await boot();
  await assert.rejects(
    () => c.engine.tavily.search('owner-a', { query: 'apos reinicio' }),
    (err: unknown) => (err as { code?: string }).code === 'TAVILY_BUDGET_EXCEEDED',
  );
  assert.equal(providerCalls, 3);

  // A reservation left behind by a crashed process blocks spend until its TTL, then expires.
  const stale = await boot();
  const reserved = await stale.store.reserveUsageBudget({
    accountId: 'owner-b', provider: 'tavily', reservationId: 'crashed-process', units: 3,
    monthlyLimit: 3, monthKey: '2026-12', ttlMs: 180_000, nowMs,
  });
  assert.equal(reserved.ok, true);
  assert.equal(reserved.reservedUnits, 3);
  assert.equal(reserved.remainingUnits, 0);
  const blocked = await stale.store.reserveUsageBudget({
    accountId: 'owner-b', provider: 'tavily', reservationId: 'attempt-while-held', units: 1,
    monthlyLimit: 3, monthKey: '2026-12', ttlMs: 180_000, nowMs: nowMs + 1_000,
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reservedUnits, 3);
  const afterTtl = await stale.store.reserveUsageBudget({
    accountId: 'owner-b', provider: 'tavily', reservationId: 'attempt-after-ttl', units: 1,
    monthlyLimit: 3, monthKey: '2026-12', ttlMs: 180_000, nowMs: nowMs + 181_000,
  });
  assert.equal(afterTtl.ok, true);
  assert.equal(afterTtl.reservedUnits, 1);
  await stale.store.releaseUsageBudget({ accountId: 'owner-b', provider: 'tavily', reservationId: 'attempt-after-ttl' });
  const freed = await stale.store.reserveUsageBudget({
    accountId: 'owner-b', provider: 'tavily', reservationId: 'attempt-freed', units: 3,
    monthlyLimit: 3, monthKey: '2026-12', ttlMs: 180_000, nowMs: nowMs + 182_000,
  });
  assert.equal(freed.ok, true);
});

function timeoutError(): Error {
  const err = new Error('The operation was aborted due to timeout');
  err.name = 'TimeoutError';
  return err;
}

interface MigrationRow { version: number; name: string; checksum: string }

/** PostgreSQL-shaped fake that really tracks tables/indexes, so non-idempotent DDL would throw. */
function createMigrationSchemaPool(seed: { applied?: MigrationRow[]; tables?: string[]; indexes?: string[] } = {}) {
  const applied = new Map<number, MigrationRow>((seed.applied ?? []).map((row) => [row.version, { ...row }]));
  const tables = new Set(seed.tables ?? []);
  const indexes = new Set(seed.indexes ?? []);
  const ddl: string[] = [];
  const pool = {
    async query(text: string, values: unknown[] = []) {
      const sql = text.replace(/\s+/g, ' ').trim();
      if (sql.startsWith('SELECT version, name, checksum FROM v3_schema_migrations')) {
        const rows = [...applied.values()].sort((a, b) => a.version - b.version).map((row) => ({ ...row }));
        return { rows, rowCount: rows.length };
      }
      if (sql.startsWith('INSERT INTO v3_schema_migrations')) {
        const version = Number(values[0]);
        applied.set(version, { version, name: String(values[1]), checksum: String(values[2]) });
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('UPDATE v3_schema_migrations')) {
        const version = Number(values[0]);
        const row = applied.get(version);
        if (row) applied.set(version, { ...row, name: String(values[1]), checksum: String(values[2]) });
        return { rows: [], rowCount: row ? 1 : 0 };
      }
      ddl.push(sql);
      const createTable = /^CREATE TABLE (IF NOT EXISTS )?([a-z0-9_]+)/i.exec(sql);
      if (createTable) {
        const name = createTable[2];
        if (!createTable[1] && tables.has(name)) throw new Error(`relation "${name}" already exists`);
        tables.add(name);
      }
      const createIndex = /^CREATE INDEX (IF NOT EXISTS )?([a-z0-9_]+)/i.exec(sql);
      if (createIndex) {
        const name = createIndex[2];
        if (!createIndex[1] && indexes.has(name)) throw new Error(`relation "${name}" already exists`);
        indexes.add(name);
      }
      return { rows: [], rowCount: 0 };
    },
    async connect() {
      return { query: pool.query, release() {} };
    },
    async end() {},
  };
  return { pool: pool as unknown as PgPoolLike, applied, tables, indexes, ddl };
}

test('versioned migration 6 adopts integration_usage_reservations on existing and fresh databases without changing prior checksums', async () => {
  // Checksums frozen at bb17617: migrations 1..5 must remain byte-identical.
  const frozenBefore6: Array<[number, string]> = [
    [1, '065182152cc9c605'],
    [2, 'fe63dd564aea1fc1'],
    [3, 'ba464f8a8d2822fc'],
    [4, '15d32c00ab7dd083'],
    [5, '9e024ef7740a93aa'],
  ];
  assert.deepEqual(
    V3_VERSIONED_MIGRATIONS.filter((migration) => migration.version <= 5)
      .map((migration) => [migration.version, computeV3MigrationChecksum(migration)]),
    frozenBefore6,
  );
  assert.deepEqual(V3_VERSIONED_MIGRATIONS.map((migration) => migration.version), [1, 2, 3, 4, 5, 6]);
  const migration6 = V3_VERSIONED_MIGRATIONS.find((migration) => migration.version === 6)!;
  assert.equal(migration6.name, 'v3_integration_usage_reservations');
  assert.equal(migration6.statements.length, 2);
  assert.ok(migration6.statements.every((sql) => /IF NOT EXISTS/i.test(sql)), 'DDL must tolerate the table already existing');
  assert.equal(migration6.legacyChecksums, undefined);

  // Existing database from bb17617: rows 1..5 recorded and the table already created by the old store boot DDL.
  const existing = createMigrationSchemaPool({
    applied: frozenBefore6.map(([version, checksum]) => {
      const migration = V3_VERSIONED_MIGRATIONS.find((m) => m.version === version)!;
      return { version, name: migration.name, checksum };
    }),
    tables: ['integration_connections', 'integration_usage', 'integration_usage_reservations'],
    indexes: ['idx_integration_usage_reservations_expiry'],
  });
  const upgraded = await new V3PostgresRepository(existing.pool).migrateVersioned();
  assert.deepEqual(upgraded.appliedVersions, [6], 'only the new migration is applied on an existing database');
  assert.deepEqual(upgraded.normalizedVersions, []);
  assert.equal(upgraded.currentVersion, 6);
  assert.equal(existing.applied.get(6)?.checksum, computeV3MigrationChecksum(migration6));
  assert.equal(existing.applied.get(4)?.checksum, '15d32c00ab7dd083', 'prior tracking rows stay untouched');
  assert.equal(existing.ddl.length, 2, 'only migration 6 statements ran on the existing database');
  assert.equal(existing.tables.has('integration_usage_reservations'), true);

  // Fresh database: all migrations apply and both the table and the expiry index are created.
  const fresh = createMigrationSchemaPool();
  const firstRun = await new V3PostgresRepository(fresh.pool).migrateVersioned();
  assert.deepEqual(firstRun.appliedVersions, [1, 2, 3, 4, 5, 6]);
  assert.equal(firstRun.currentVersion, 6);
  assert.equal(fresh.tables.has('integration_usage_reservations'), true);
  assert.equal(fresh.indexes.has('idx_integration_usage_reservations_expiry'), true);
  assert.deepEqual((await new V3PostgresRepository(fresh.pool).migrateVersioned()).appliedVersions, []);
  assert.deepEqual((await new V3PostgresRepository(existing.pool).migrateVersioned()).appliedVersions, []);
});

test('Tavily ambiguous failures after dispatch are charged once and survive restarts; clear pre-billing rejections release the hold', async () => {
  const pg = createVaultPgPool();
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: 'test',
    APP_URL: 'https://staging.example.test',
    TAVILY_MAX_CALLS_PER_MINUTE: '50',
    TAVILY_MONTHLY_CREDIT_BUDGET: '2',
  };
  const nowMs = Date.parse('2026-12-10T12:00:00.000Z');
  const dispatched: string[] = [];
  const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { query: string };
    dispatched.push(body.query);
    if (body.query.startsWith('timeout')) throw timeoutError();
    if (body.query.startsWith('auth')) return jsonResponse({ detail: { error: 'Unauthorized' } }, 401);
    return jsonResponse({
      query: body.query,
      results: [{ title: 'Doc', url: `https://docs.example.com/${encodeURIComponent(body.query)}`, content: 'ok', score: 0.9 }],
      usage: { credits: 1 },
    });
  }) as typeof fetch;
  const boot = async () => {
    const { store, engine } = pgEngine(pg, env, fetchImpl, nowMs);
    await store.init();
    await engine.init();
    return { store, engine };
  };
  const a = await boot();
  await a.engine.saveProviderCredential('owner-a', 'tavily', { credential: 'tvly-failure-budget-key-0123456' });

  // Timeout after dispatch: single attempt (no automatic retry) and a conservative 1-credit charge.
  await assert.rejects(
    () => a.engine.tavily.search('owner-a', { query: 'timeout 1' }),
    (err: unknown) => (err as { code?: string }).code === 'UPSTREAM_TIMEOUT',
  );
  assert.deepEqual(dispatched, ['timeout 1'], 'billed POST is never retried after an ambiguous failure');
  assert.equal(pg.reservations.size, 0, 'charged hold is released after recording usage');
  let budget = await a.engine.tavily.getBudget('owner-a');
  assert.equal(budget.usedUnits, 1);
  assert.equal(budget.remainingUnits, 1);

  // Clear upstream rejection (401) is not a billed success: hold released, budget unchanged.
  await assert.rejects(
    () => a.engine.tavily.search('owner-a', { query: 'auth rejected' }),
    (err: unknown) => (err as { code?: string }).code === 'TAVILY_AUTH_FAILED',
  );
  assert.equal(pg.reservations.size, 0);
  assert.equal((await a.engine.tavily.getBudget('owner-a')).usedUnits, 1);

  // Second ambiguous failure consumes the last credit.
  await assert.rejects(
    () => a.engine.tavily.search('owner-a', { query: 'timeout 2' }),
    (err: unknown) => (err as { code?: string }).code === 'UPSTREAM_TIMEOUT',
  );
  budget = await a.engine.tavily.getBudget('owner-a');
  assert.equal(budget.usedUnits, 2);
  assert.equal(budget.remainingUnits, 0);

  // A brand-new process over the same database refuses before dispatching anything.
  const restarted = await boot();
  await assert.rejects(
    () => restarted.engine.tavily.search('owner-a', { query: 'would exceed' }),
    (err: unknown) => (err as { code?: string }).code === 'TAVILY_BUDGET_EXCEEDED',
  );
  assert.deepEqual(dispatched, ['timeout 1', 'auth rejected', 'timeout 2']);
  assert.equal(pg.reservations.size, 0);
});

test('when the credit cannot be recorded, the hold stays until TTL instead of freeing possibly spent budget', async () => {
  const pg = createVaultPgPool();
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: 'test',
    APP_URL: 'https://staging.example.test',
    TAVILY_MAX_CALLS_PER_MINUTE: '50',
    TAVILY_MONTHLY_CREDIT_BUDGET: '1',
  };
  let now = Date.parse('2026-12-10T12:00:00.000Z');
  const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { query: string };
    if (body.query.startsWith('timeout')) throw timeoutError();
    return jsonResponse({
      query: body.query,
      results: [{ title: 'Doc', url: 'https://docs.example.com/ok', content: 'ok', score: 0.9 }],
      usage: { credits: 1 },
    });
  }) as typeof fetch;
  const { store, engine } = pgEngine(pg, env, fetchImpl, () => now);
  await store.init();
  await engine.init();
  await engine.saveProviderCredential('owner-a', 'tavily', { credential: 'tvly-charge-failure-key-012345' });
  await engine.saveProviderCredential('owner-b', 'tavily', { credential: 'tvly-charge-failure-key-098765' });

  const originalRecordUsage = store.recordUsage.bind(store);
  let failUsageWrites = true;
  store.recordUsage = async (input) => {
    if (failUsageWrites) throw new Error('usage ledger temporarily unavailable');
    return originalRecordUsage(input);
  };

  // Account A: ambiguous timeout whose conservative charge cannot be persisted -> hold kept.
  await assert.rejects(
    () => engine.tavily.search('owner-a', { query: 'timeout charge fail' }),
    (err: unknown) => (err as { code?: string }).code === 'UPSTREAM_TIMEOUT',
  );
  assert.equal((await engine.tavily.getBudget('owner-a')).usedUnits, 0);
  // Account B: provider answered, but the usage write fails -> request fails closed, hold kept.
  await assert.rejects(
    () => engine.tavily.search('owner-b', { query: 'success but ledger down' }),
    (err: unknown) => (err as { code?: string }).code === 'TAVILY_USAGE_RECORD_FAILED',
  );
  assert.equal((await engine.tavily.getBudget('owner-b')).usedUnits, 0);
  assert.equal(pg.reservations.size, 2, 'both credits stay reserved because neither could be recorded as used');

  // While the holds are active the last credit of each account cannot be spent again.
  failUsageWrites = false;
  const reservationsBefore = pg.reservations.size;
  await assert.rejects(
    () => engine.tavily.search('owner-a', { query: 'blocked by hold a' }),
    (err: unknown) => (err as { code?: string }).code === 'TAVILY_BUDGET_EXCEEDED',
  );
  await assert.rejects(
    () => engine.tavily.search('owner-b', { query: 'blocked by hold b' }),
    (err: unknown) => (err as { code?: string }).code === 'TAVILY_BUDGET_EXCEEDED',
  );
  assert.equal(pg.reservations.size, reservationsBefore);

  // An ambiguous dispatch must not restore credits after the old three-minute timeout.
  now += 180_001;
  for (const account of ['owner-a', 'owner-b']) {
    await assert.rejects(
      () => engine.tavily.search(account, { query: 'blocked after timeout' }),
      (err: unknown) => (err as { code?: string }).code === 'TAVILY_BUDGET_EXCEEDED',
    );
  }
  now = Date.parse('2027-01-01T00:00:00.000Z');
  const afterTtlA = await engine.tavily.search('owner-a', { query: 'after ttl a' });
  const afterTtlB = await engine.tavily.search('owner-b', { query: 'after ttl a' });
  assert.equal(afterTtlA.creditsUsed, 1);
  assert.equal(afterTtlB.creditsUsed, 1);
  assert.equal((await engine.tavily.getBudget('owner-a')).usedUnits, 1);
  assert.equal((await engine.tavily.getBudget('owner-b')).usedUnits, 1);
  assert.equal(pg.reservations.size, 0);
});

test('mixed successes and post-dispatch failures across two processes never exceed the shared ceiling', async () => {
  const pg = createVaultPgPool();
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: 'test',
    APP_URL: 'https://staging.example.test',
    TAVILY_MAX_CALLS_PER_MINUTE: '50',
    TAVILY_MONTHLY_CREDIT_BUDGET: '4',
  };
  const nowMs = Date.parse('2026-12-10T12:00:00.000Z');
  const dispatched: string[] = [];
  const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    const body = JSON.parse(String(init?.body)) as { query: string };
    dispatched.push(body.query);
    if (body.query.includes('timeout')) throw timeoutError();
    return jsonResponse({
      query: body.query,
      results: [{ title: 'Doc', url: `https://docs.example.com/${encodeURIComponent(body.query)}`, content: 'ok', score: 0.9 }],
      usage: { credits: 1 },
    });
  }) as typeof fetch;
  const boot = async () => {
    const { store, engine } = pgEngine(pg, env, fetchImpl, nowMs);
    await store.init();
    await engine.init();
    return { store, engine };
  };
  const a = await boot();
  const b = await boot();
  await a.engine.saveProviderCredential('owner-a', 'tavily', { credential: 'tvly-mixed-failure-key-0123456' });

  const queries = Array.from({ length: 12 }, (_, i) => `${i % 2 === 0 ? 'timeout' : 'success'} query ${i}`);
  const results = await Promise.allSettled([
    ...queries.slice(0, 6).map((query) => a.engine.tavily.search('owner-a', { query })),
    ...queries.slice(6).map((query) => b.engine.tavily.search('owner-a', { query })),
  ]);
  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  const codes = rejected.map((r) => (r.reason as { code?: string }).code);
  const succeeded = dispatched.filter((query) => !query.includes('timeout')).length;

  assert.equal(dispatched.length, 4, 'exactly the 4 available credits reach the provider across both processes');
  assert.equal(fulfilled.length, succeeded, 'every dispatched success is fulfilled');
  assert.equal(codes.filter((code) => code === 'UPSTREAM_TIMEOUT').length, dispatched.length - succeeded);
  assert.equal(codes.filter((code) => code === 'TAVILY_BUDGET_EXCEEDED').length, 12 - dispatched.length);
  assert.equal(codes.every((code) => code === 'TAVILY_BUDGET_EXCEEDED' || code === 'UPSTREAM_TIMEOUT'), true);
  assert.equal(pg.reservations.size, 0, 'no hold leaks after successes or ambiguous failures');
  assert.equal((await a.engine.tavily.getBudget('owner-a')).usedUnits, 4);
  assert.equal((await b.engine.tavily.getBudget('owner-a')).usedUnits, 4);
  assert.equal((await a.engine.tavily.getBudget('owner-a')).remainingUnits, 0);

  const after = await boot();
  await assert.rejects(
    () => after.engine.tavily.search('owner-a', { query: 'after restart' }),
    (err: unknown) => (err as { code?: string }).code === 'TAVILY_BUDGET_EXCEEDED',
  );
  assert.equal(dispatched.length, 4);
});
