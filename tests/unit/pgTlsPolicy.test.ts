import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createOwnerSessionMiddleware } from '../../server/auth/ownerSessionHttp';
import { buildSafePgPoolConfig, resolvePgSslConfig } from '../../server/mcp/pgBackend';

test('defaults rejectUnauthorized to true on hosted/Neon Postgres with and without sslmode=require', () => {
  assert.deepEqual(
    resolvePgSslConfig('postgresql://user:pass@ep-cool-pooler.neon.tech/meta', {
      NODE_ENV: 'production',
    }),
    { rejectUnauthorized: true },
  );

  assert.deepEqual(
    resolvePgSslConfig('postgresql://user:pass@ep-cool-pooler.neon.tech/meta?sslmode=require', {
      NODE_ENV: 'production',
    }),
    { rejectUnauthorized: true },
  );

  assert.deepEqual(
    resolvePgSslConfig('postgresql://user:pass@db.render.com/meta?sslmode=require', {
      NODE_ENV: 'development',
    }),
    { rejectUnauthorized: true },
  );
});

test('allows rejectUnauthorized=false only outside production when explicitly set', () => {
  assert.deepEqual(
    resolvePgSslConfig('postgresql://user:pass@ep-dev.neon.tech/meta?sslmode=require', {
      NODE_ENV: 'development',
      DATABASE_SSL_REJECT_UNAUTHORIZED: 'false',
    }),
    { rejectUnauthorized: false },
  );
});

test('throws in production on silent TLS downgrade for non-localhost hosts', () => {
  const hostedUrl = 'postgresql://user:pass@ep-prod.neon.tech/meta';

  assert.throws(
    () =>
      resolvePgSslConfig(`${hostedUrl}?sslmode=disable`, {
        NODE_ENV: 'production',
      }),
    /sslmode=disable/i,
  );

  assert.throws(
    () =>
      resolvePgSslConfig(hostedUrl, {
        NODE_ENV: 'production',
        PGSSLMODE: 'disable',
      }),
    /PGSSLMODE=disable/i,
  );

  assert.throws(
    () =>
      resolvePgSslConfig(hostedUrl, {
        NODE_ENV: 'production',
        DATABASE_SSL_REJECT_UNAUTHORIZED: 'false',
      }),
    /DATABASE_SSL_REJECT_UNAUTHORIZED=false/i,
  );
});

test('allows localhost connections without TLS in dev/test', () => {
  assert.equal(resolvePgSslConfig('postgresql://postgres:pw@localhost:5432/meta', {}), false);
  assert.equal(resolvePgSslConfig('postgresql://postgres:pw@127.0.0.1:5432/meta', {}), false);
  assert.equal(resolvePgSslConfig('postgresql://postgres:pw@[::1]:5432/meta', {}), false);
  assert.equal(
    resolvePgSslConfig('postgresql://postgres:pw@localhost:5432/meta?sslmode=disable', {
      NODE_ENV: 'test',
    }),
    false,
  );
});

test('ownerSessionHttp reuses buildSafePgPoolConfig and strips sslmode query overrides', () => {
  const source = fs.readFileSync(
    path.resolve('server/auth/ownerSessionHttp.ts'),
    'utf8',
  );
  assert.match(source, /buildSafePgPoolConfig\(connectionString,\s*env\)/);

  const safeCfg = buildSafePgPoolConfig(
    'postgresql://user:pass@ep-prod.neon.tech/meta?sslmode=require&sslrootcert=/tmp/fake.pem&application_name=meta',
    { NODE_ENV: 'production' },
  );
  assert.deepEqual(safeCfg.ssl, { rejectUnauthorized: true });
  assert.equal(safeCfg.connectionString.includes('sslmode='), false);
  assert.equal(safeCfg.connectionString.includes('sslrootcert='), false);
  assert.equal(safeCfg.connectionString.includes('application_name=meta'), true);

  for (const mode of ['disable', 'no-verify', 'allow', 'prefer']) {
    assert.throws(
      () =>
        buildSafePgPoolConfig(`postgresql://user:pass@ep-prod.neon.tech/meta?sslmode=${mode}`, {
          NODE_ENV: 'production',
        }),
      /TLS/i,
    );
  }

  // Behavioral check: production hosted URL with TLS downgrade throws during middleware creation.
  assert.throws(
    () =>
      createOwnerSessionMiddleware({
        env: {
          NODE_ENV: 'production',
          META_OWNER_GOOGLE_CLIENT_ID: 'client-id',
          META_OWNER_GOOGLE_SUB: 'owner-sub',
          META_OWNER_ORIGIN: 'https://staging.example.com',
          META_OWNER_DATABASE_URL: 'postgresql://user:pass@ep-prod.neon.tech/meta?sslmode=disable',
        },
      }),
    /sslmode=disable/i,
  );
});
