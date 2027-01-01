import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { IntegrationsEngine } from '../../server/integrations/engine.ts';
import { InMemoryIntegrationStore } from '../../server/integrations/engineStore.ts';
import { GITHUB_CONTRIBUTIONS_GRAPHQL_QUERY } from '../../server/integrations/githubService.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function createHarness(env: NodeJS.ProcessEnv, fetchImpl: typeof fetch) {
  return new IntegrationsEngine({
    env,
    store: new InMemoryIntegrationStore(crypto.randomBytes(32)),
    fetchImpl,
  });
}

test('github listBranches enforces allowlist and uses GET only', async () => {
  const methods: string[] = [];
  const engine = createHarness(
    { GITHUB_INTEGRATION_REPOS: 'Guuh-dev/MetaFocoAppPessoal' },
    async (input, init) => {
      methods.push(String(init?.method || 'GET').toUpperCase());
      const url = String(input);
      assert.ok(url.includes('/repos/Guuh-dev/MetaFocoAppPessoal/branches'));
      return jsonResponse([
        { name: 'recovery/v3-termux-qa', protected: false, commit: { sha: 'abc123' } },
        { name: 'main', protected: true, commit: { sha: 'def456' } },
      ]);
    },
  );
  await engine.init();

  await assert.rejects(
    () => engine.github.listBranches('owner-1', 'evil/other-repo'),
    (err: { code?: string; status?: number }) => err.code === 'REPO_NOT_AUTHORIZED' && err.status === 403,
  );

  const result = await engine.github.listBranches('owner-1', 'Guuh-dev/MetaFocoAppPessoal', 10);
  assert.equal(result.ok, true);
  assert.equal(result.readOnly, true);
  assert.equal(result.count, 2);
  assert.equal(result.branches[0].name, 'recovery/v3-termux-qa');
  assert.equal(result.branches[1].protected, true);
  assert.deepEqual(methods, ['GET']);
});

test('github searchCodeAndDocs requires token honestly without fabricating results', async () => {
  let called = false;
  const engine = createHarness(
    { GITHUB_INTEGRATION_REPOS: 'Guuh-dev/MetaFocoAppPessoal' },
    async () => {
      called = true;
      return jsonResponse({ items: [] });
    },
  );
  await engine.init();

  await assert.rejects(
    () => engine.github.searchCodeAndDocs('owner-1', { repo: 'Guuh-dev/MetaFocoAppPessoal', query: 'IntegrationEngine' }),
    (err: { code?: string; status?: number }) => err.code === 'GITHUB_TOKEN_REQUIRED_FOR_CODE_SEARCH' && err.status === 503,
  );
  assert.equal(called, false);
});

test('github searchCodeAndDocs strips repo qualifiers, enforces allowlist, and marks untrusted content', async () => {
  let capturedUrl = '';
  const methods: string[] = [];
  const engine = createHarness(
    {
      GITHUB_INTEGRATION_REPOS: 'Guuh-dev/MetaFocoAppPessoal',
      GITHUB_INTEGRATION_TOKEN: 'ghp_test_read_only_placeholder',
    },
    async (input, init) => {
      methods.push(String(init?.method || 'GET').toUpperCase());
      capturedUrl = String(input);
      return jsonResponse({
        total_count: 1,
        incomplete_results: false,
        items: [{
          name: 'engine.ts',
          path: 'server/integrations/engine.ts',
          sha: '111222',
          repository: { full_name: 'Guuh-dev/MetaFocoAppPessoal' },
          html_url: 'https://github.com/Guuh-dev/MetaFocoAppPessoal/blob/main/server/integrations/engine.ts',
        }],
      });
    },
  );
  await engine.init();

  await assert.rejects(
    () => engine.github.searchCodeAndDocs('owner-1', { repo: 'other/private', query: 'secret' }),
    (err: { code?: string; status?: number }) => err.code === 'REPO_NOT_AUTHORIZED' && err.status === 403,
  );

  const result = await engine.github.searchCodeAndDocs('owner-1', {
    repo: 'Guuh-dev/MetaFocoAppPessoal',
    query: 'repo:other/private IntegrationsEngine',
    limit: 5,
  });
  assert.equal(result.ok, true);
  assert.equal(result.readOnly, true);
  assert.equal(result.untrustedExternalContent, true);
  assert.equal(result.items.length, 1);
  assert.ok(capturedUrl.includes(encodeURIComponent('IntegrationsEngine repo:Guuh-dev/MetaFocoAppPessoal')));
  assert.ok(!capturedUrl.includes('other%2Fprivate'));
  assert.deepEqual(methods, ['GET']);
});

test('github resolves vault token before env, reports credentialSource, and never leaks token', async () => {
  const vaultSecret = 'github_pat_vault_only_secret_123456';
  const envSecret = 'github_pat_env_fallback_secret_789012';
  let capturedAuth = '';
  const engine = createHarness(
    {
      GITHUB_INTEGRATION_REPOS: 'Guuh-dev/MetaFocoAppPessoal',
      GITHUB_INTEGRATION_TOKEN: envSecret,
    },
    async (_input, init) => {
      const headers = new Headers(init?.headers);
      capturedAuth = headers.get('authorization') || '';
      return jsonResponse([
        { name: 'recovery/v3-termux-qa', protected: false, commit: { sha: 'abc123' } },
      ]);
    },
  );
  await engine.init();

  const envOverview = await engine.github.getOverview('owner-1');
  assert.equal((envOverview.settingsSummary as Record<string, unknown>).credentialSource, 'env');
  assert.ok(!JSON.stringify(envOverview).includes(envSecret));

  const anonEngine = createHarness({ GITHUB_INTEGRATION_REPOS: 'Guuh-dev/MetaFocoAppPessoal' }, async () => jsonResponse([]));
  await anonEngine.init();
  const anonOverview = await anonEngine.github.getOverview('owner-1');
  assert.equal((anonOverview.settingsSummary as Record<string, unknown>).credentialSource, 'anonymous');

  await engine.store.saveConnection({
    accountId: 'owner-1',
    provider: 'github',
    status: 'configured',
    authKind: 'token',
    scopes: ['metadata:read', 'contents:read'],
    credentials: { accessToken: vaultSecret },
    settings: { authorizedRepos: ['Guuh-dev/MetaFocoAppPessoal'] },
    createdAt: '2026-12-31T00:00:00.000Z',
    updatedAt: '2026-12-31T00:00:00.000Z',
  });

  const vaultOverview = await engine.github.getOverview('owner-1');
  assert.equal((vaultOverview.settingsSummary as Record<string, unknown>).credentialSource, 'vault');
  assert.ok(!JSON.stringify(vaultOverview).includes(vaultSecret));

  await engine.github.listBranches('owner-1', 'Guuh-dev/MetaFocoAppPessoal', 5);
  assert.equal(capturedAuth, `Bearer ${vaultSecret}`);

  const audit = await engine.store.listAudit('owner-1', 20);
  assert.ok(!JSON.stringify(audit).includes(vaultSecret));
  assert.ok(!JSON.stringify(audit).includes(envSecret));
});

test('github getOverviewData exposes authorizedRepos and readOnly contract without duplicating token lookup', async () => {
  const engine = createHarness(
    { GITHUB_INTEGRATION_REPOS: 'Guuh-dev/MetaFocoAppPessoal' },
    async () => jsonResponse([]),
  );
  await engine.init();

  const data = await engine.github.getOverviewData('owner-1');
  assert.equal(data.ok, true);
  assert.equal(data.readOnly, true);
  assert.deepEqual(data.authorizedRepos, ['Guuh-dev/MetaFocoAppPessoal']);
  assert.equal(data.authMode, 'anonymous');
  assert.equal(data.credentialSource, 'anonymous');
});

test('github rejects qualifier-only search and non-GET REST writes', async () => {
  let called = false;
  const engine = createHarness(
    {
      GITHUB_INTEGRATION_REPOS: 'Guuh-dev/MetaFocoAppPessoal',
      GITHUB_INTEGRATION_TOKEN: 'ghp_test_read_only_placeholder',
    },
    async () => {
      called = true;
      return jsonResponse({});
    },
  );
  await engine.init();

  await assert.rejects(
    () => engine.github.searchCodeAndDocs('owner-1', {
      repo: 'Guuh-dev/MetaFocoAppPessoal',
      query: 'repo:other/private org:evil',
    }),
    (err: { code?: string; status?: number }) => err.code === 'INVALID_SEARCH_QUERY' && err.status === 400,
  );

  const rawRequest = (engine.github as unknown as {
    request: (accountId: string, path: string, opts?: { method?: string }) => Promise<unknown>;
  }).request.bind(engine.github);

  await assert.rejects(
    () => rawRequest('owner-1', '/repos/Guuh-dev/MetaFocoAppPessoal/issues', { method: 'POST' }),
    (err: { code?: string; status?: number }) => err.code === 'GITHUB_READ_ONLY_VIOLATION' && err.status === 405,
  );
  assert.equal(called, false);
});

test('github POST /graphql allows only the fixed contributions query with strict variables', async () => {
  const calls: string[] = [];
  const engine = createHarness(
    {
      GITHUB_INTEGRATION_REPOS: 'Guuh-dev/MetaFocoAppPessoal',
      GITHUB_INTEGRATION_TOKEN: 'ghp_test_read_only_placeholder',
    },
    async (input) => {
      calls.push(String(input));
      return jsonResponse({ data: { user: { contributionsCollection: null } } });
    },
  );
  await engine.init();

  const rawRequest = (engine.github as unknown as {
    request: (accountId: string, path: string, opts?: { method?: string; body?: unknown }) => Promise<unknown>;
  }).request.bind(engine.github);

  const validVars = {
    login: 'Guuh-dev',
    from: '2026-01-01T00:00:00.000Z',
    to: '2026-12-31T00:00:00.000Z',
  };

  const blockedBodies: unknown[] = [
    { query: 'mutation { createIssue(input:{}) { id } }' },
    { query: 'query { viewer { login } } mutation { closeIssue { id } }' },
    { query: 'query { viewer { login } },mutation { closeIssue { id } }' },
    { query: 'query { viewer { login } }; mutation { closeIssue { id } }' },
    { query: 'query { viewer { login } } # comment\nmutation { closeIssue { id } }' },
    { query: `${GITHUB_CONTRIBUTIONS_GRAPHQL_QUERY},mutation{x}`, variables: validVars },
    { query: 'subscription { repoUpdated { id } }' },
    { query: '{ viewer { login } }' },
    { query: GITHUB_CONTRIBUTIONS_GRAPHQL_QUERY, variables: { ...validVars, extra: '1' } },
    { query: GITHUB_CONTRIBUTIONS_GRAPHQL_QUERY, variables: { ...validVars, login: 'bad login!' } },
    { query: GITHUB_CONTRIBUTIONS_GRAPHQL_QUERY, variables: { ...validVars, from: 'not-a-date' } },
    { query: GITHUB_CONTRIBUTIONS_GRAPHQL_QUERY, variables: validVars, operationName: 'Other' },
    {},
  ];

  for (const body of blockedBodies) {
    await assert.rejects(
      () => rawRequest('owner-1', '/graphql', { method: 'POST', body }),
      (err: { code?: string; status?: number }) => err.code === 'GITHUB_READ_ONLY_VIOLATION' && err.status === 405,
    );
  }
  assert.equal(calls.length, 0);

  await rawRequest('owner-1', '/graphql', {
    method: 'POST',
    body: { query: GITHUB_CONTRIBUTIONS_GRAPHQL_QUERY, variables: validVars },
  });
  assert.equal(calls.length, 1);
});

test('github disconnect blocks env token fallback until a new vault credential is saved', async () => {
  const envSecret = 'github_pat_env_should_not_be_used_after_revoke';
  const newVaultSecret = 'github_pat_reconnected_vault_secret_987654';
  const seenAuth: string[] = [];
  const engine = createHarness(
    {
      GITHUB_INTEGRATION_REPOS: 'Guuh-dev/MetaFocoAppPessoal',
      GITHUB_INTEGRATION_TOKEN: envSecret,
    },
    async (_input, init) => {
      const headers = new Headers(init?.headers);
      seenAuth.push(headers.get('authorization') || '');
      return jsonResponse([
        { name: 'recovery/v3-termux-qa', protected: false, commit: { sha: 'abc123' } },
      ]);
    },
  );
  await engine.init();

  const beforeOverview = await engine.github.getOverview('owner-1');
  assert.equal((beforeOverview.settingsSummary as Record<string, unknown>).credentialSource, 'env');

  await engine.disconnect('owner-1', 'github');

  const revokedOverview = await engine.github.getOverview('owner-1');
  assert.equal((revokedOverview.settingsSummary as Record<string, unknown>).credentialSource, 'anonymous');

  const engineOverview = await engine.getOverview('owner-1');
  const ghOverview = engineOverview.integrations.find((p) => p.id === 'github');
  assert.equal(ghOverview?.status, 'revoked');
  assert.equal(ghOverview?.configured, false);
  assert.equal(ghOverview?.connected, false);

  // Public read still works anonymously without sending the env token.
  await engine.github.listBranches('owner-1', 'Guuh-dev/MetaFocoAppPessoal', 5);
  assert.equal(seenAuth[0], '');

  // Saving a new vault credential clears the tombstone and restores token auth.
  await engine.saveProviderCredential('owner-1', 'github', { credential: newVaultSecret });
  const restoredOverview = await engine.github.getOverview('owner-1');
  assert.equal((restoredOverview.settingsSummary as Record<string, unknown>).credentialSource, 'vault');

  await engine.github.listBranches('owner-1', 'Guuh-dev/MetaFocoAppPessoal', 5);
  assert.equal(seenAuth[1], `Bearer ${newVaultSecret}`);
});

