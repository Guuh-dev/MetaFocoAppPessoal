import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runPreflight } from '../../scripts/p29-preflight.mjs';

const VALID_STATES = new Set(['ausente', 'configurado', 'inválido', 'validado', 'indisponível']);

test('runPreflight reports ausente for empty staging env and only allowed states', () => {
  const report = runPreflight({
    envName: 'staging',
    env: {},
    prodFirebaseProjectId: 'prod-project-xyz',
    checkLocalDeps: false,
  });

  assert.equal(report.targetEnv, 'staging');
  assert.equal(report.summary.hasFailures, true);
  assert.ok(report.summary.missingRequired > 0);
  for (const check of report.checks) {
    assert.ok(VALID_STATES.has(check.state), `unexpected state: ${check.state}`);
  }
  assert.ok(VALID_STATES.has(report.targetSafety.state));
});

test('runPreflight refuses production Render host in staging mode', () => {
  const report = runPreflight({
    envName: 'staging',
    env: {
      APP_URL: 'https://metafocoapppessoal.onrender.com',
      META_BACKEND_URL: 'https://metafocoapppessoal.onrender.com',
      VITE_API_BASE_URL: 'https://meta-staging.onrender.com',
    },
    prodFirebaseProjectId: 'prod-project-xyz',
    checkLocalDeps: false,
  });

  assert.equal(report.targetSafety.ok, false);
  assert.equal(report.targetSafety.state, 'inválido');
  assert.match(report.targetSafety.message, /metafocoapppessoal\.onrender\.com/);
  assert.equal(report.summary.hasFailures, true);
});

test('runPreflight validates format errors and never leaks secret values in output', () => {
  const secretDatabasePass = 'SUPER_SECRET_DB_PASS_998877';
  const secretCron = 'short-secret-12';
  const secretApiKey = 'SECRET_API_KEY_VALUE_ABCDEF';
  const secretR2 = 'SECRET_R2_CREDENTIAL_ZYXWVU';
  const badHash = 'NOT_A_SHA256_TOKEN_VALUE_LEAK_CHECK';

  const report = runPreflight({
    envName: 'staging',
    env: {
      DATABASE_URL: `postgresql://user:${secretDatabasePass}@db.staging.neon.tech/meta?sslmode=disable`,
      DATABASE_SSL_REJECT_UNAUTHORIZED: 'false',
      APP_URL: 'https://meta-staging.onrender.com',
      CORS_ALLOWED_ORIGINS: 'https://meta-staging.onrender.com',
      META_API_KEY: secretApiKey,
      GOOGLE_OAUTH_CLIENT_ID: '123.apps.googleusercontent.com',
      GOOGLE_OAUTH_CLIENT_SECRET: 'oauth-secret-value',
      GOOGLE_OAUTH_SESSION_SECRET: 'session-secret-value-12345',
      META_CRON_SECRET: secretCron,
      META_BACKEND_URL: 'https://meta-staging.onrender.com',
      GEMINI_API_KEY: 'gemini-fake-key-value',
      MCP_STATIC_TOKEN_HASH: badHash,
      CLOUDFLARE_R2_ACCESS_KEY_ID: 'only-key-id-no-secret',
      CLOUDFLARE_R2_API_TOKEN: secretR2,
      VITE_FIREBASE_ENV: 'staging',
      VITE_FIREBASE_PROJECT_ID: 'prod-project-xyz',
      VITE_FIREBASE_API_KEY: 'fb-staging-key',
      VITE_FIREBASE_AUTH_DOMAIN: 'fb-staging.firebaseapp.com',
      VITE_FIREBASE_APP_ID: '1:1:web:1',
      VITE_API_BASE_URL: 'https://meta-staging.onrender.com',
    },
    prodFirebaseProjectId: 'prod-project-xyz',
    checkLocalDeps: false,
  });

  const byName = new Map(report.checks.map((c) => [c.name, c]));
  assert.equal(byName.get('DATABASE_URL')?.state, 'inválido');
  assert.equal(byName.get('META_CRON_SECRET')?.state, 'inválido');
  assert.equal(byName.get('MCP_STATIC_TOKEN_HASH')?.state, 'inválido');
  assert.equal(byName.get('CLOUDFLARE_R2_ACCESS_KEY_ID/SECRET')?.state, 'inválido');
  assert.equal(byName.get('CLOUDFLARE_R2_API_TOKEN')?.state, 'inválido');
  assert.equal(byName.get('VITE_FIREBASE_PROJECT_ID')?.state, 'inválido');

  const serialized = JSON.stringify(report);
  for (const secret of [secretDatabasePass, secretCron, secretApiKey, secretR2, badHash, 'oauth-secret-value', 'gemini-fake-key-value']) {
    assert.equal(serialized.includes(secret), false, `report leaked sensitive value: ${secret}`);
  }
});

test('runPreflight accepts explicit ORION_ENABLED=false without any AI key or fictitious placeholder', () => {
  const validSha256 = 'a'.repeat(64);
  const report = runPreflight({
    envName: 'staging',
    env: {
      ORION_ENABLED: 'false',
      DATABASE_URL: 'postgresql://user:pass@ep-staging.neon.tech/meta?sslmode=require',
      DATABASE_SSL_REJECT_UNAUTHORIZED: 'true',
      APP_URL: 'https://meta-staging.onrender.com',
      CORS_ALLOWED_ORIGINS: 'https://meta-staging.onrender.com',
      META_API_KEY: 'x'.repeat(32),
      GOOGLE_OAUTH_CLIENT_ID: '123.apps.googleusercontent.com',
      GOOGLE_OAUTH_CLIENT_SECRET: 'y'.repeat(24),
      GOOGLE_OAUTH_SESSION_SECRET: 'z'.repeat(32),
      INTEGRATION_TOKEN_KEY: 'v'.repeat(32),
      META_CRON_SECRET: 'c'.repeat(24),
      META_BACKEND_URL: 'https://meta-staging.onrender.com',
      MCP_STATIC_TOKEN_HASH: validSha256,
      VITE_FIREBASE_ENV: 'staging',
      VITE_FIREBASE_PROJECT_ID: 'meta-staging-isolated',
      VITE_FIREBASE_API_KEY: 'fb-staging-key',
      VITE_FIREBASE_AUTH_DOMAIN: 'meta-staging-isolated.firebaseapp.com',
      VITE_FIREBASE_APP_ID: '1:2:web:abc',
      VITE_API_BASE_URL: 'https://meta-staging.onrender.com',
    },
    prodFirebaseProjectId: 'prod-project-xyz',
    checkLocalDeps: false,
  });
  const byName = new Map(report.checks.map((c) => [c.name, c]));
  assert.equal(byName.get('ORION_ENABLED')?.state, 'configurado');
  assert.equal(byName.get('GEMINI_API_KEY')?.required, false);
  assert.equal(byName.get('GEMINI_API_KEY')?.state, 'ausente');
  assert.equal(report.summary.missingRequired, 0);
  assert.equal(report.summary.inválido, 0);
  assert.equal(report.summary.hasFailures, false);
});

test('runPreflight rejects invalid ORION_ENABLED instead of weakening validation', () => {
  const report = runPreflight({
    envName: 'staging',
    env: { ORION_ENABLED: 'maybe', GEMINI_API_KEY: 'g'.repeat(24) },
    prodFirebaseProjectId: 'prod-project-xyz',
    checkLocalDeps: false,
  });
  const flag = report.checks.find((c) => c.name === 'ORION_ENABLED');
  assert.equal(flag?.state, 'inválido');
  assert.equal(report.summary.hasFailures, true);
});

test('runPreflight requires a dedicated strong INTEGRATION_TOKEN_KEY and never leaks vault secrets', () => {
  const validKey = 'vault-dedicated-secret-value-0123456789abcdef';
  const legacyKey = 'legacy-vault-secret-value-0123456789abcdef';
  const reportFor = (key?: string) => runPreflight({
    envName: 'staging',
    env: {
      ...(key === undefined ? {} : { INTEGRATION_TOKEN_KEY: key }),
      INTEGRATION_TOKEN_LEGACY_KEYS: legacyKey,
      GITHUB_INTEGRATION_TOKEN: 'gh-integration-secret-value',
      TAVILY_INTEGRATION_API_KEY: 'tvly-integration-secret-value',
    },
    prodFirebaseProjectId: 'prod-project-xyz',
    checkLocalDeps: false,
  });

  const missing = reportFor();
  const missingKey = missing.checks.find((c) => c.name === 'INTEGRATION_TOKEN_KEY');
  assert.equal(missingKey?.required, true);
  assert.equal(missingKey?.state, 'ausente');

  const placeholder = reportFor('<SET_IN_RENDER_INTEGRATION_TOKEN_KEY>');
  assert.equal(placeholder.checks.find((c) => c.name === 'INTEGRATION_TOKEN_KEY')?.state, 'ausente');

  const short = reportFor('short-key');
  assert.equal(short.checks.find((c) => c.name === 'INTEGRATION_TOKEN_KEY')?.state, 'inválido');

  const valid = reportFor(validKey);
  const validKeyCheck = valid.checks.find((c) => c.name === 'INTEGRATION_TOKEN_KEY');
  assert.equal(validKeyCheck?.required, true);
  assert.equal(validKeyCheck?.state, 'configurado');

  const serialized = JSON.stringify(valid);
  for (const secret of [validKey, legacyKey, 'gh-integration-secret-value', 'tvly-integration-secret-value']) {
    assert.equal(serialized.includes(secret), false, 'preflight report must not leak secret values');
  }
  for (const name of ['GITHUB_INTEGRATION_TOKEN', 'TAVILY_INTEGRATION_API_KEY', 'WHATSAPP_APP_SECRET']) {
    assert.equal(valid.checks.some((c) => c.name === name), true, `preflight must report ${name}`);
  }
});

test('runPreflight reports configurado (never validado) for well-formed staging env vars', () => {
  const validSha256 = 'a'.repeat(64);
  const report = runPreflight({
    envName: 'staging',
    env: {
      DATABASE_URL: 'postgresql://user:pass@ep-staging.neon.tech/meta?sslmode=require',
      DATABASE_SSL_REJECT_UNAUTHORIZED: 'true',
      APP_URL: 'https://meta-staging.onrender.com',
      CORS_ALLOWED_ORIGINS: 'https://meta-staging.onrender.com',
      META_API_KEY: 'x'.repeat(32),
      GOOGLE_OAUTH_CLIENT_ID: '123.apps.googleusercontent.com',
      GOOGLE_OAUTH_CLIENT_SECRET: 'y'.repeat(24),
      GOOGLE_OAUTH_SESSION_SECRET: 'z'.repeat(32),
      INTEGRATION_TOKEN_KEY: 'v'.repeat(32),
      META_CRON_SECRET: 'c'.repeat(24),
      META_BACKEND_URL: 'https://meta-staging.onrender.com',
      GEMINI_API_KEY: 'g'.repeat(24),
      MCP_STATIC_TOKEN_HASH: validSha256,
      CLOUDFLARE_R2_ACCOUNT_ID: 'acct-123',
      CLOUDFLARE_R2_BUCKET: 'meta-backups-staging',
      CLOUDFLARE_R2_ACCESS_KEY_ID: 'r2-key-id',
      CLOUDFLARE_R2_SECRET_ACCESS_KEY: 'r2-secret-key',
      CLOUDFLARE_R2_ENDPOINT: 'https://acct-123.r2.cloudflarestorage.com',
      VITE_FIREBASE_ENV: 'staging',
      VITE_FIREBASE_PROJECT_ID: 'meta-staging-isolated',
      VITE_FIREBASE_API_KEY: 'fb-staging-key',
      VITE_FIREBASE_AUTH_DOMAIN: 'meta-staging-isolated.firebaseapp.com',
      VITE_FIREBASE_APP_ID: '1:2:web:abc',
      VITE_API_BASE_URL: 'https://meta-staging.onrender.com',
    },
    prodFirebaseProjectId: 'prod-project-xyz',
    checkLocalDeps: false,
  });

  assert.equal(report.targetSafety.ok, true);
  assert.equal(report.targetSafety.state, 'validado');
  assert.equal(report.summary.inválido, 0);
  assert.equal(report.summary.missingRequired, 0);
  assert.equal(report.summary.hasFailures, false);

  for (const check of report.checks) {
    assert.notEqual(check.state, 'validado', `env var ${check.name} must not claim live validado`);
  }
});
