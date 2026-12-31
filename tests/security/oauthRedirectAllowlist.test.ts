import assert from 'node:assert/strict';
import test from 'node:test';
import { IntegrationsEngine } from '../../server/integrations/engine';
import {
  getIntegrationGoogleConfig,
  resolveIntegrationOAuthRedirectUri,
  resolveTrustedOAuthRedirectOrigin,
} from '../../server/integrations/googleOAuth';
import { IntegrationHttpError } from '../../server/integrations/httpClient';

const GOOGLE_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'production',
  GOOGLE_OAUTH_CLIENT_ID: 'client-id.apps.googleusercontent.com',
  GOOGLE_OAUTH_CLIENT_SECRET: 'client-secret-for-test',
};

test('integration OAuth redirect origin comes only from configured canonical HTTPS origins', () => {
  assert.equal(
    resolveTrustedOAuthRedirectOrigin({ ...GOOGLE_ENV, APP_URL: 'https://meta.example/some/path' }),
    'https://meta.example',
  );
  assert.equal(
    resolveTrustedOAuthRedirectOrigin({ ...GOOGLE_ENV, APP_URL: '', META_OWNER_ORIGIN: 'https://meta.example/' }),
    'https://meta.example',
  );
  assert.equal(
    resolveIntegrationOAuthRedirectUri({ ...GOOGLE_ENV, APP_URL: 'https://meta.example' }),
    'https://meta.example/api/auth/google/callback',
  );
  // Request headers are never part of the signature or the result.
  assert.equal(resolveIntegrationOAuthRedirectUri.length, 1);
});

test('integration OAuth redirect origin fails closed for missing, insecure, placeholder or conflicting configuration', () => {
  const invalid: NodeJS.ProcessEnv[] = [
    { ...GOOGLE_ENV },
    { ...GOOGLE_ENV, APP_URL: '', META_BACKEND_URL: '', META_OWNER_ORIGIN: '' },
    { ...GOOGLE_ENV, APP_URL: 'http://meta.example' },
    { ...GOOGLE_ENV, APP_URL: 'https://user:pass@meta.example' },
    { ...GOOGLE_ENV, APP_URL: '<SET_IN_RENDER>' },
    { ...GOOGLE_ENV, APP_URL: 'not a url' },
    // First configured value is invalid: do not silently fall back to another origin.
    { ...GOOGLE_ENV, APP_URL: 'http://meta.example', META_OWNER_ORIGIN: 'https://meta.example' },
    // Production/staging never allow plain HTTP, even on localhost.
    { ...GOOGLE_ENV, APP_URL: 'http://localhost:3000' },
    { NODE_ENV: 'development', META_ENV: 'staging', APP_URL: 'http://localhost:3000' },
  ];
  for (const env of invalid) {
    assert.equal(resolveTrustedOAuthRedirectOrigin(env), null, JSON.stringify({ APP_URL: env.APP_URL, META_ENV: env.META_ENV }));
    assert.equal(getIntegrationGoogleConfig(env).configured, false);
    assert.equal(resolveIntegrationOAuthRedirectUri(env), null);
  }

  // Local development may use plain HTTP only on loopback.
  assert.equal(
    resolveTrustedOAuthRedirectOrigin({ NODE_ENV: 'development', APP_URL: 'http://localhost:3000' }),
    'http://localhost:3000',
  );
  assert.equal(
    resolveTrustedOAuthRedirectOrigin({ NODE_ENV: 'development', APP_URL: 'http://127.0.0.1:3001' }),
    'http://127.0.0.1:3001',
  );
});

test('integration OAuth start refuses an untrusted redirect origin and never emits an external redirect URI', async () => {
  const engine = new IntegrationsEngine({ env: { ...GOOGLE_ENV, APP_URL: 'http://meta.example', META_OWNER_ORIGIN: 'https://meta.example' } });
  await assert.rejects(
    () => engine.startGoogleOAuth('owner-sub', 'gmail', 'read'),
    (err: unknown) => err instanceof IntegrationHttpError && err.status === 503 && err.code === 'OAUTH_REDIRECT_ORIGIN_NOT_ALLOWED',
  );

  const local = new IntegrationsEngine({ env: { ...GOOGLE_ENV, NODE_ENV: 'test', APP_URL: 'http://localhost:3000' } });
  const started = await local.startGoogleOAuth('owner-sub', 'gmail', 'read');
  assert.equal(started.redirectUri, 'http://localhost:3000/api/auth/google/callback');
  assert.equal(new URL(started.authUrl).searchParams.get('redirect_uri'), started.redirectUri);
  assert.equal(new URL(started.authUrl).searchParams.get('scope'), 'https://www.googleapis.com/auth/gmail.readonly');
});
