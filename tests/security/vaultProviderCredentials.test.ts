import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IntegrationsEngine } from '../../server/integrations/engine.ts';
import {
  InMemoryIntegrationStore,
  decryptIntegrationCredentials,
  encryptIntegrationCredentials,
} from '../../server/integrations/engineStore.ts';
import type { DomainStateAccessor } from '../../server/persistence/v3UnifiedApiBridge.ts';
import type { DevStoreState } from '../../server/dev/devEngine.ts';
import type { BusinessStoreState } from '../../server/business/businessEngine.ts';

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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const VAULT_KEY = 'vault-provider-credentials-test-key-0123456789';
const ACCOUNT = 'owner-sub';

async function harness(options: { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch } = {}) {
  let now = Date.parse('2026-12-31T12:00:00.000Z');
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: 'test',
    META_OWNER_GOOGLE_SUB: ACCOUNT,
    APP_URL: 'https://staging.example.test',
    ...(options.env ?? {}),
  };
  const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    fetchCalls.push({ url: String(input), init });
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
  return {
    engine,
    store,
    env,
    fetchCalls,
    advance(ms: number) { now += ms; },
  };
}

test('token providers store write-only credentials in the encrypted vault and preserve them across metadata updates', async () => {
  const h = await harness();
  const secret = 'tvly-vault-only-secret-0123456789';

  const saved = await h.engine.saveProviderCredential(ACCOUNT, 'tavily', { credential: secret, label: 'Tavily staging' });
  assert.equal(saved.saved, true);
  assert.equal(saved.storage, 'vault');
  assert.equal(JSON.stringify(saved).includes(secret), false, 'response never echoes the secret');

  // Sealed at rest with AES-256-GCM bound to accountId:provider.
  const rawEnvelope = (h.store as unknown as { connections: Map<string, { credentialsEncrypted?: string }> })
    .connections.get(`${ACCOUNT}::tavily`)?.credentialsEncrypted;
  assert.ok(rawEnvelope, 'vault envelope exists');
  assert.equal(rawEnvelope!.includes(secret), false, 'plaintext secret never hits storage');
  assert.equal(
    decryptIntegrationCredentials(Buffer.alloc(32, 7), ACCOUNT, 'tavily', rawEnvelope!)?.accessToken,
    secret,
  );
  assert.equal(
    decryptIntegrationCredentials(Buffer.alloc(32, 7), ACCOUNT, 'gmail', rawEnvelope!),
    undefined,
    'AAD binds the envelope to its provider',
  );

  // Audit never contains the secret.
  const audit = await h.store.listAudit(ACCOUNT, 20);
  assert.equal(audit.some((a) => a.action === 'credential_saved' && a.provider === 'tavily'), true);
  assert.equal(JSON.stringify(audit).includes(secret), false);

  // Overview reports configured via vault without exposing the key.
  const overview = await h.engine.getOverview(ACCOUNT);
  const tavily = overview.integrations.find((i) => i.id === 'tavily')!;
  assert.equal(tavily.configured, true);
  assert.equal(tavily.status, 'configured');
  assert.equal(tavily.missingConfig.length, 0);
  assert.equal(tavily.settingsSummary.credentialSource, 'vault');
  assert.equal(JSON.stringify(overview).includes(secret), false);

  // A status/metadata save that omits credentials must not wipe the sealed envelope.
  const existing = await h.store.getConnection(ACCOUNT, 'tavily');
  assert.ok(existing);
  await h.store.saveConnection({
    ...existing!,
    credentials: undefined,
    status: 'connected',
    updatedAt: new Date().toISOString(),
  });
  const after = await h.store.getConnection(ACCOUNT, 'tavily');
  assert.equal(after?.credentials?.accessToken, secret, 'credentials preserved after status-only update');
  assert.equal(after?.status, 'connected');

  // Disconnect wipes the envelope and leaves a secret-free revocation tombstone.
  await h.engine.disconnect(ACCOUNT, 'tavily');
  const tombstone = await h.store.getConnection(ACCOUNT, 'tavily');
  assert.equal(tombstone?.status, 'revoked');
  assert.equal(tombstone?.credentials, undefined);
  assert.equal(tombstone?.settings?.credentialRevoked, true);
  const rawAfterDisconnect = (h.store as unknown as { connections: Map<string, { credentialsEncrypted?: string }> })
    .connections.get(`${ACCOUNT}::tavily`);
  assert.equal(rawAfterDisconnect?.credentialsEncrypted, undefined, 'sealed envelope is removed on disconnect');
  assert.equal(JSON.stringify(tombstone).includes(secret), false);
});

test('credential validation rejects empty, whitespace and OAuth-only providers', async () => {
  const h = await harness();
  for (const bad of ['', 'short', 'has space inside', 'line\nbreak-token', 'x'.repeat(5000)]) {
    await assert.rejects(
      () => h.engine.saveProviderCredential(ACCOUNT, 'tavily', { credential: bad }),
      (err: unknown) => (err as { code?: string }).code === 'INVALID_CREDENTIAL',
    );
  }
  await assert.rejects(
    () => h.engine.saveProviderCredential(ACCOUNT, 'gmail', { credential: 'not-used-for-oauth' }),
    (err: unknown) => (err as { code?: string }).code === 'PROVIDER_NOT_TOKEN_BASED',
  );
  assert.equal(await h.store.getConnection(ACCOUNT, 'tavily'), null);
});

test('Tavily prefers the vault key over env, enforces a per-minute cap and keeps the credential after search', async () => {
  const vaultSecret = 'tvly-vault-key-0123456789';
  let calls = 0;
  const h = await harness({
    env: { TAVILY_INTEGRATION_API_KEY: 'tvly-env-fallback-key', TAVILY_MAX_CALLS_PER_MINUTE: '2', TAVILY_MONTHLY_CREDIT_BUDGET: '50' },
    fetchImpl: async (input, init) => {
      calls += 1;
      assert.equal(String(input), 'https://api.tavily.com/search');
      assert.equal(new Headers(init?.headers).get('authorization'), `Bearer ${vaultSecret}`);
      const body = JSON.parse(String(init?.body)) as { query: string };
      return jsonResponse({ query: body.query, results: [{ title: 'Doc', url: 'https://docs.example.com/a', content: 'ok', score: 0.9 }], usage: { credits: 1 } });
    },
  });
  await h.engine.saveProviderCredential(ACCOUNT, 'tavily', { credential: vaultSecret });

  const first = await h.engine.tavily.search(ACCOUNT, { query: 'first query' });
  assert.equal(first.creditsUsed, 1);
  assert.equal(calls, 1);

  // The provider call marked the connection as connected; the vault key must survive that update.
  const conn = await h.store.getConnection(ACCOUNT, 'tavily');
  assert.equal(conn?.status, 'connected');
  assert.equal(conn?.credentials?.accessToken, vaultSecret);

  await h.engine.tavily.search(ACCOUNT, { query: 'second query' });
  assert.equal(calls, 2);
  await assert.rejects(
    () => h.engine.tavily.search(ACCOUNT, { query: 'third query' }),
    (err: unknown) => (err as { code?: string }).code === 'TAVILY_RATE_LIMITED' && (err as { status?: number }).status === 429,
  );
  assert.equal(calls, 2, 'rate-limited request never reaches Tavily');

  // After the one-minute window the cap resets.
  h.advance(61_000);
  await h.engine.tavily.search(ACCOUNT, { query: 'fourth query' });
  assert.equal(calls, 3);

  // Budget still reflected in usage and no billing flag is enabled.
  const budget = await h.engine.tavily.getBudget(ACCOUNT);
  assert.equal(budget.billingEnabled, false);
  assert.equal(budget.usedUnits, 3);
});

test('WhatsApp Cloud API resolves the official token from the vault when env has none', async () => {
  const vaultToken = 'EAAG-vault-whatsapp-token-0123456789';
  const h = await harness({
    env: {
      WHATSAPP_PHONE_NUMBER_ID: '1234567890',
      WHATSAPP_BUSINESS_ACCOUNT_ID: '999000111',
      WHATSAPP_APP_SECRET: 'app-secret-test',
      WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'verify-token-test',
    },
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.startsWith('https://graph.facebook.com/v23.0/1234567890?fields=')) {
        assert.equal(init?.method, 'GET');
        assert.equal(new Headers(init?.headers).get('authorization'), `Bearer ${vaultToken}`);
        return jsonResponse({ verified_name: 'META Staging', display_phone_number: '+55 11 90000-0000', quality_rating: 'GREEN', platform_type: 'CLOUD_API' });
      }
      return jsonResponse({ error: 'unexpected', url }, 599);
    },
  });

  // Without env token and without vault credential the provider is honestly blocked.
  const blocked = await h.engine.getOverview(ACCOUNT);
  const waBefore = blocked.integrations.find((i) => i.id === 'whatsapp')!;
  assert.equal(waBefore.configured, false);
  assert.equal(waBefore.status, 'blocked');
  assert.equal(waBefore.missingConfig.includes('WHATSAPP_CLOUD_ACCESS_TOKEN'), true);

  await h.engine.saveProviderCredential(ACCOUNT, 'whatsapp', { credential: vaultToken });
  const verified = await h.engine.whatsapp.refreshAccount(ACCOUNT);
  assert.equal(verified.ok, true);
  assert.equal(verified.verifiedName, 'META Staging');

  const after = await h.store.getConnection(ACCOUNT, 'whatsapp');
  assert.equal(after?.status, 'connected');
  assert.equal(after?.credentials?.accessToken, vaultToken, 'verification status update keeps the vault token');

  const overview = await h.engine.getOverview(ACCOUNT);
  const wa = overview.integrations.find((i) => i.id === 'whatsapp')!;
  assert.equal(wa.configured, true);
  assert.equal(wa.connected, true);
  assert.equal(wa.settingsSummary.credentialSource, 'vault');
  assert.equal(JSON.stringify(overview).includes(vaultToken), false, 'overview never leaks the token');
});

test('PostgreSQL store keeps existing vault envelope on status-only connection updates and exposes credential route', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const storeSource = fs.readFileSync(path.resolve(here, '../../server/integrations/engineStore.ts'), 'utf8');
  assert.match(
    storeSource,
    /credentials_encrypted = COALESCE\(EXCLUDED\.credentials_encrypted, integration_connections\.credentials_encrypted\)/,
  );
  const routerSource = fs.readFileSync(path.resolve(here, '../../server/integrations/router.ts'), 'utf8');
  assert.match(routerSource, /router\.put\('\/:provider\/credentials'/);
  // Encryption roundtrip sanity for the vault-backed provider envelope shape.
  const envelope = encryptIntegrationCredentials(Buffer.alloc(32, 7), ACCOUNT, 'whatsapp', { accessToken: 'x'.repeat(40), tokenType: 'bearer' });
  assert.equal(decryptIntegrationCredentials(Buffer.alloc(32, 7), ACCOUNT, 'whatsapp', envelope)?.accessToken, 'x'.repeat(40));
  assert.ok(VAULT_KEY.length >= 32);
});
