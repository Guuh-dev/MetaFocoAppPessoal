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
