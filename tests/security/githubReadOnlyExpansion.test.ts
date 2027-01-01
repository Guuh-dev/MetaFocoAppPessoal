import assert from 'node:assert/strict';
import test from 'node:test';
import { IntegrationsEngine } from '../../server/integrations/engine.ts';
import { InMemoryIntegrationStore } from '../../server/integrations/engineStore.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function createHarness(env: NodeJS.ProcessEnv, fetchImpl: typeof fetch) {
  return new IntegrationsEngine({
    env,
    store: new InMemoryIntegrationStore(),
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
