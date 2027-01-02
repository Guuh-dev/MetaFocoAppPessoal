import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveGitHubToken,
  resolveTavilyApiKey,
} from '../../serverIntegrations';

test('INT-04: Tavily key accepts TAVILY_API_KEY or vault-aligned TAVILY_INTEGRATION_API_KEY', () => {
  assert.equal(resolveTavilyApiKey({}), '');
  assert.equal(
    resolveTavilyApiKey({ TAVILY_INTEGRATION_API_KEY: 'synthetic-tavily-alias' }),
    'synthetic-tavily-alias',
  );
  assert.equal(
    resolveTavilyApiKey({ TAVILY_API_KEY: '  synthetic-tavily-primary  ' }),
    'synthetic-tavily-primary',
  );
  assert.equal(
    resolveTavilyApiKey({
      TAVILY_API_KEY: 'synthetic-primary',
      TAVILY_INTEGRATION_API_KEY: 'synthetic-alias',
    }),
    'synthetic-primary',
  );
  assert.equal(
    resolveTavilyApiKey({ TAVILY_API_KEY: '   ', TAVILY_INTEGRATION_API_KEY: 'synthetic-alias' }),
    'synthetic-alias',
  );
});

test('INT-05: GitHub token accepts GITHUB_TOKEN or vault-aligned GITHUB_INTEGRATION_TOKEN', () => {
  assert.equal(resolveGitHubToken({}), '');
  assert.equal(
    resolveGitHubToken({ GITHUB_INTEGRATION_TOKEN: 'synthetic-github-alias' }),
    'synthetic-github-alias',
  );
  assert.equal(
    resolveGitHubToken({ GITHUB_TOKEN: '  synthetic-github-primary  ' }),
    'synthetic-github-primary',
  );
  assert.equal(
    resolveGitHubToken({
      GITHUB_TOKEN: 'synthetic-primary',
      GITHUB_INTEGRATION_TOKEN: 'synthetic-alias',
    }),
    'synthetic-primary',
  );
  assert.equal(
    resolveGitHubToken({ GITHUB_TOKEN: '   ', GITHUB_INTEGRATION_TOKEN: 'synthetic-alias' }),
    'synthetic-alias',
  );
});

test('INT-04/05: Orion researchAgent uses the same vault-aligned credential aliases', async () => {
  const {
    clearGitHubPortfolioCache,
    executeCleanTavilySearch,
    fetchGitHubPortfolioWithCache,
  } = await import('../../server/orion/researchAgent');
  const keys = ['GITHUB_TOKEN', 'GITHUB_INTEGRATION_TOKEN', 'GITHUB_OTA_TOKEN', 'TAVILY_API_KEY', 'TAVILY_INTEGRATION_API_KEY'] as const;
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    for (const key of keys) delete process.env[key];
    clearGitHubPortfolioCache();

    process.env.GITHUB_INTEGRATION_TOKEN = 'synthetic-github-alias';
    let seenAuth = '';
    await fetchGitHubPortfolioWithCache({
      username: 'orion-alias-test',
      forceRefresh: true,
      fetchImpl: (async (_input: RequestInfo | URL, init?: RequestInit) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        seenAuth = headers.Authorization || '';
        return new Response('[]', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }) as typeof fetch,
    });
    assert.equal(seenAuth, 'Bearer synthetic-github-alias');

    process.env.TAVILY_INTEGRATION_API_KEY = 'synthetic-tavily-alias';
    let seenTavilyKey = '';
    await executeCleanTavilySearch({
      topic: 'teste de alias de credencial',
      fetchImpl: (async (_input: RequestInfo | URL, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { api_key?: string };
        seenTavilyKey = parsed.api_key || '';
        return new Response(JSON.stringify({ results: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }) as typeof fetch,
    });
    assert.equal(seenTavilyKey, 'synthetic-tavily-alias');
  } finally {
    clearGitHubPortfolioCache();
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});
