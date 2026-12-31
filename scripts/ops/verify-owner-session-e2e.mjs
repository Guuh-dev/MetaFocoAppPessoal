#!/usr/bin/env node
/**
 * Local synthetic owner_session E2E with real PostgreSQL persistence.
 * Refuses non-loopback databases; creates/drops a disposable database.
 *
 * Run with: npx tsx scripts/ops/verify-owner-session-e2e.mjs
 * Env: PG_BACKUP_TEST_DATABASE_URL or DATABASE_URL (loopback synthetic admin DB).
 */
import crypto from 'node:crypto';
import http from 'node:http';
import pg from 'pg';
import { createMetaApp } from '../../server.ts';
import { OWNER_SESSION_SCHEMA } from '../../server/auth/ownerSessionRepository.ts';

const { Client } = pg;
const baseUrl = (process.env.PG_BACKUP_TEST_DATABASE_URL || process.env.DATABASE_URL || '').trim();
if (!baseUrl) {
  console.error('PG_BACKUP_TEST_DATABASE_URL or DATABASE_URL is required.');
  process.exit(2);
}
const parsedBase = new URL(baseUrl);
if (!['127.0.0.1', 'localhost', '::1'].includes(parsedBase.hostname) || parsedBase.protocol !== 'postgresql:') {
  console.error('Owner-session E2E only accepts a loopback synthetic PostgreSQL URL.');
  process.exit(2);
}
const dbName = `meta_owner_e2e_${crypto.randomBytes(4).toString('hex')}`;
const urlForDb = (name) => {
  const next = new URL(baseUrl);
  next.pathname = `/${name}`;
  return next.toString();
};
const origin = 'https://meta.example';
const forwarded = { 'X-Forwarded-Proto': 'https' };
const results = [];
const check = (name, detail) => {
  results.push({ name, status: 'PASS', detail });
  console.log(`[PASS] ${name}${detail ? ` — ${detail}` : ''}`);
};

async function startApp(databaseUrl) {
  const app = await createMetaApp({
    env: {
      NODE_ENV: 'production',
      META_AUTH_MODE: 'owner_session',
      META_OWNER_ORIGIN: origin,
      META_OWNER_GOOGLE_CLIENT_ID: 'synthetic-staging-client.apps.googleusercontent.com',
      META_OWNER_GOOGLE_SUB: 'synthetic-owner-sub',
      META_OWNER_DATABASE_URL: databaseUrl,
      META_OWNER_TRUST_PROXY_HOPS: '1',
      DATABASE_SSL_REJECT_UNAUTHORIZED: 'false',
    },
    enableViteDev: false,
    restoreWhatsApp: false,
    mcpInMemory: true,
    verifyOwnerIdentity: async (idToken, audience) => {
      if (audience !== 'synthetic-staging-client.apps.googleusercontent.com') return null;
      return idToken === 'synthetic-valid-owner-token' ? 'synthetic-owner-sub' : 'other-sub';
    },
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No address');
  return {
    url: `http://127.0.0.1:${address.port}`,
    async close() {
      const dispose = app.locals.disposeMcp;
      const disposeOwner = app.locals.disposeOwnerSession;
      if (dispose) await dispose();
      if (disposeOwner) await disposeOwner();
      await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    },
  };
}

const admin = new Client({ connectionString: urlForDb('postgres') });
let app = null;
try {
  await admin.connect();
  await admin.query(`CREATE DATABASE "${dbName}"`);
  const dbUrl = urlForDb(dbName);
  const schemaClient = new Client({ connectionString: dbUrl });
  await schemaClient.connect();
  await schemaClient.query(OWNER_SESSION_SCHEMA);
  await schemaClient.end();

  app = await startApp(dbUrl);
  const login = (idToken, requestOrigin = origin) => fetch(`${app.url}/api/auth/session`, {
    method: 'POST',
    headers: { ...forwarded, Origin: requestOrigin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken }),
  });

  const forbidden = await login('synthetic-valid-owner-token', 'https://evil.example');
  if (forbidden.status !== 403) throw new Error(`cross-origin login expected 403, got ${forbidden.status}`);
  check('Login com Origin não autorizado recusado', 'HTTP 403');

  const unauthorized = await login('synthetic-wrong-owner-token');
  if (unauthorized.status !== 401) throw new Error(`non-owner login expected 401, got ${unauthorized.status}`);
  check('Identidade Google fora do owner subject recusada', 'HTTP 401');

  const okLogin = await login('synthetic-valid-owner-token');
  if (okLogin.status !== 200) throw new Error(`owner login expected 200, got ${okLogin.status}`);
  const setCookie = okLogin.headers.get('set-cookie') || '';
  if (!/^__Host-meta_session=/.test(setCookie) || !/HttpOnly; Secure; SameSite=Strict/.test(setCookie)) {
    throw new Error('owner session cookie flags/name unexpected');
  }
  const cookie = setCookie.split(';')[0];
  if (!cookie || (await okLogin.text()).includes('meta_session_')) throw new Error('session token leaked in body');
  check('Login cria cookie __Host HttpOnly/Secure/SameSite=Strict', 'token persistido apenas como hash SHA-256 no PostgreSQL');

  const status1 = await fetch(`${app.url}/api/auth/session`, { headers: { ...forwarded, Cookie: cookie } });
  if (status1.status !== 200) throw new Error(`session status expected 200, got ${status1.status}`);
  const protected1 = await fetch(`${app.url}/api/orion/budget`, { headers: { ...forwarded, Cookie: cookie } });
  if (protected1.status !== 200) throw new Error(`protected route expected 200, got ${protected1.status}`);
  check('Sessão autentica rota protegida', '/api/orion/budget HTTP 200');

  await app.close();
  app = await startApp(dbUrl);
  const statusAfterRestart = await fetch(`${app.url}/api/auth/session`, { headers: { ...forwarded, Cookie: cookie } });
  if (statusAfterRestart.status !== 200) throw new Error(`persisted session after restart expected 200, got ${statusAfterRestart.status}`);
  check('Sessão persiste após restart do servidor', 'PostgreSQL manteve o hash da sessão');

  const revoke = await fetch(`${app.url}/api/auth/session`, { method: 'DELETE', headers: { ...forwarded, Cookie: cookie, Origin: origin } });
  if (revoke.status !== 200) throw new Error(`revoke expected 200, got ${revoke.status}`);
  const afterRevoke = await fetch(`${app.url}/api/auth/session`, { headers: { ...forwarded, Cookie: cookie } });
  if (afterRevoke.status !== 401) throw new Error(`revoked session expected 401, got ${afterRevoke.status}`);
  const protectedRevoked = await fetch(`${app.url}/api/orion/budget`, { headers: { ...forwarded, Cookie: cookie } });
  if (protectedRevoked.status !== 401) throw new Error(`revoked protected route expected 401, got ${protectedRevoked.status}`);
  check('Revogação invalida sessão no servidor', 'status e rota protegida retornam 401');

  console.log(`Owner-session E2E: ${results.length}/${results.length} PASS`);
} catch (error) {
  console.error(`Owner-session E2E failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  if (app) await app.close().catch(() => {});
  await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`).catch(() => {});
  await admin.end().catch(() => {});
}
