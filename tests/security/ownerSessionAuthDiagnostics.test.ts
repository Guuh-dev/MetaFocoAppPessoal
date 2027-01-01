import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { OAuth2Client } from 'google-auth-library';
import { createMetaApp } from '../../server';
import type { OwnerSessionStore, VerifyOwnerIdentity } from '../../server/auth/ownerSessionHttp';
import type { OwnerSession } from '../../server/auth/ownerSessionRepository';

const origin = 'https://meta.example';
const forwarded = { 'X-Forwarded-Proto': 'https' };
const ownerSub = '111122223333444455556';
const otherSub = '999988887777666655554';
const clientId = '740123721152-kso2buemmrmk2m2dlnmdhmkgcsl52vnd.apps.googleusercontent.com';
const ownerEmail = 'owner-private@example.test';
const sessionToken = `meta_session_${'A'.repeat(43)}`;
const baseEnv: NodeJS.ProcessEnv = {
  NODE_ENV: 'production',
  META_AUTH_MODE: 'owner_session',
  META_OWNER_ORIGIN: origin,
  META_OWNER_GOOGLE_CLIENT_ID: clientId,
  META_OWNER_GOOGLE_SUB: ownerSub,
  META_OWNER_TRUST_PROXY_IPS: '127.0.0.1',
};

const LOGIN_FAILURE_EVENT = 'owner_session_login_failed';

function serializeConsoleArg(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return `${value.name}: ${value.message}\n${value.stack ?? ''}`;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

async function withOwnerLoginServer(
  verify: VerifyOwnerIdentity | undefined,
  run: (url: string, issued: string[], logs: string[]) => Promise<void>,
): Promise<void> {
  const logs: string[] = [];
  const original = { warn: console.warn, error: console.error, log: console.log };
  const record = (...args: unknown[]) => {
    logs.push(args.map(serializeConsoleArg).join(' '));
  };
  console.warn = record;
  console.error = record;
  console.log = record;

  let server: http.Server | null = null;
  let app: Awaited<ReturnType<typeof createMetaApp>> | null = null;
  try {
    const issued: string[] = [];
    const session: OwnerSession = {
      id: '00000000-0000-4000-8000-000000000001',
      ownerSubject: ownerSub,
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 3_600_000),
      revokedAt: null,
    };
    const store: OwnerSessionStore = {
      async issue(subject) {
        issued.push(subject);
        return { token: sessionToken, session };
      },
      async authenticate(received) {
        return received === sessionToken ? session : null;
      },
      async revoke() {
        return true;
      },
    };
    app = await createMetaApp({
      env: baseEnv,
      enableViteDev: false,
      restoreWhatsApp: false,
      mcpInMemory: true,
      ownerSessionStore: store,
      ...(verify ? { verifyOwnerIdentity: verify } : {}),
    });
    server = http.createServer(app);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No address');
    await run(`http://127.0.0.1:${address.port}`, issued, logs);
  } finally {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    const disposeOwner = app?.locals?.disposeOwnerSession;
    const disposeMcp = app?.locals?.disposeMcp;
    if (typeof disposeOwner === 'function') await disposeOwner();
    if (typeof disposeMcp === 'function') await disposeMcp();
    console.warn = original.warn;
    console.error = original.error;
    console.log = original.log;
  }
}

function postLogin(url: string, idToken: string): Promise<Response> {
  return fetch(`${url}/api/auth/session`, {
    method: 'POST',
    headers: { ...forwarded, Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken }),
  });
}

function loginFailureLabels(logs: string[]): string[] {
  return logs
    .filter((line) => line.includes(LOGIN_FAILURE_EVENT))
    .map((line) => {
      const parsed = JSON.parse(line) as Record<string, unknown>;
      assert.deepEqual(Object.keys(parsed).sort(), ['event', 'reason'], 'diagnostic log must only contain event and reason');
      assert.equal(parsed.event, LOGIN_FAILURE_EVENT);
      assert.equal(typeof parsed.reason, 'string');
      return parsed.reason as string;
    });
}

function assertNoSentinels(logs: string[], sentinels: string[], context: string): void {
  const joined = logs.join('\n');
  for (const sentinel of sentinels) {
    assert.equal(joined.includes(sentinel), false, `${context} leaked a sensitive value into logs`);
  }
}

test('owner login diagnostics classify Google verification, rejected claims and owner mismatch without sensitive logs', async () => {
  const tokens = {
    verifyThrows: 'synthetic-secret-id-token-verification-throws-7f3a',
    claimsRejected: 'synthetic-secret-id-token-claims-rejected-8b4c',
    subjectMismatch: 'synthetic-secret-id-token-subject-mismatch-9d5e',
    ownerValid: 'synthetic-secret-id-token-owner-valid-0a6f',
  };
  const nowSec = Math.floor(Date.now() / 1000);
  const validClaims = {
    iss: 'https://accounts.google.com',
    aud: clientId,
    iat: nowSec - 60,
    exp: nowSec + 3600,
    email: ownerEmail,
    email_verified: true,
  };
  const tickets: Record<string, Record<string, unknown>> = {
    [tokens.claimsRejected]: { ...validClaims, sub: ownerSub, email_verified: false },
    [tokens.subjectMismatch]: { ...validClaims, sub: otherSub },
    [tokens.ownerValid]: { ...validClaims, sub: ownerSub },
  };

  const prototype = OAuth2Client.prototype as unknown as {
    verifyIdToken(options: { idToken: string; audience?: string }): Promise<{ getPayload(): Record<string, unknown> }>;
  };
  const originalVerifyIdToken = prototype.verifyIdToken;
  const seenAudiences: Array<string | undefined> = [];
  prototype.verifyIdToken = async (options) => {
    seenAudiences.push(options.audience);
    if (options.idToken === tokens.verifyThrows) {
      throw new Error(
        `verify boom idToken=${tokens.verifyThrows} email=${ownerEmail} sub=${otherSub} client=${clientId}`,
      );
    }
    const payload = tickets[options.idToken];
    if (!payload) throw new Error('unexpected synthetic token');
    return { getPayload: () => payload };
  };

  const sentinels = [
    tokens.verifyThrows,
    tokens.claimsRejected,
    tokens.subjectMismatch,
    tokens.ownerValid,
    ownerEmail,
    ownerSub,
    otherSub,
    clientId,
    sessionToken,
    'verify boom',
  ];

  try {
    await withOwnerLoginServer(undefined, async (url, issued, logs) => {
      const beforeFirstRequest = logs.length;

      const verificationFailure = await postLogin(url, tokens.verifyThrows);
      assert.equal(verificationFailure.status, 401);
      assert.equal(verificationFailure.headers.get('www-authenticate'), null);
      assert.equal(verificationFailure.headers.get('set-cookie'), null);
      assert.equal(await verificationFailure.text(), '{"error":"Não autorizado."}');
      assert.deepEqual(loginFailureLabels(logs.slice(beforeFirstRequest)), ['google_verification_failed']);
      assertNoSentinels(logs.slice(beforeFirstRequest), sentinels, 'google verification failure');

      const afterVerifyFailure = logs.length;
      const claimsRejected = await postLogin(url, tokens.claimsRejected);
      assert.equal(claimsRejected.status, 401);
      assert.equal(claimsRejected.headers.get('www-authenticate'), null);
      assert.equal(claimsRejected.headers.get('set-cookie'), null);
      assert.equal(await claimsRejected.text(), '{"error":"Não autorizado."}');
      assert.deepEqual(loginFailureLabels(logs.slice(afterVerifyFailure)), ['google_claims_rejected']);
      assertNoSentinels(logs.slice(afterVerifyFailure), sentinels, 'claims rejection');

      const afterClaimsRejected = logs.length;
      const subjectMismatch = await postLogin(url, tokens.subjectMismatch);
      assert.equal(subjectMismatch.status, 401);
      assert.equal(subjectMismatch.headers.get('www-authenticate'), null);
      assert.equal(subjectMismatch.headers.get('set-cookie'), null);
      assert.equal(await subjectMismatch.text(), '{"error":"Não autorizado."}');
      assert.deepEqual(loginFailureLabels(logs.slice(afterClaimsRejected)), ['owner_subject_mismatch']);
      assertNoSentinels(logs.slice(afterClaimsRejected), sentinels, 'owner subject mismatch');
      assert.deepEqual(issued, []);

      const afterMismatch = logs.length;
      const success = await postLogin(url, tokens.ownerValid);
      assert.equal(success.status, 200);
      assert.equal(await success.text(), '{"ok":true}');
      assert.match(success.headers.get('set-cookie') || '', /^__Host-meta_session=/);
      assert.deepEqual(issued, [ownerSub]);
      assert.deepEqual(loginFailureLabels(logs.slice(afterMismatch)), []);
      assertNoSentinels(logs.slice(afterMismatch), sentinels, 'successful owner login');

      // Cookie-less requests keep the generic 401 without emitting login-diagnostic noise.
      const afterSuccess = logs.length;
      const unauthenticated = await fetch(`${url}/api/orion/budget`, { headers: forwarded });
      assert.equal(unauthenticated.status, 401);
      assert.deepEqual(loginFailureLabels(logs.slice(afterSuccess)), []);
    });
    assert.deepEqual(seenAudiences, [clientId, clientId, clientId, clientId]);
  } finally {
    prototype.verifyIdToken = originalVerifyIdToken;
  }
});

test('injected verifier diagnostics keep generic 401 responses and never log verifier errors or identifiers', async () => {
  const rawTokens = {
    throws: 'synthetic-injected-token-throws-1c7d',
    returnsNull: 'synthetic-injected-token-null-2e8f',
    mismatch: 'synthetic-injected-token-mismatch-3a90',
    valid: 'synthetic-injected-token-valid-4b01',
  };
  let mode: keyof typeof rawTokens = 'throws';
  const verify: VerifyOwnerIdentity = async (idToken) => {
    assert.equal(idToken, rawTokens[mode]);
    if (mode === 'throws') {
      throw new Error(
        `injected verify failure idToken=${idToken} email=${ownerEmail} sub=${otherSub} client=${clientId}`,
      );
    }
    if (mode === 'returnsNull') return null;
    if (mode === 'mismatch') return otherSub;
    return ownerSub;
  };
  const sentinels = [
    rawTokens.throws,
    rawTokens.returnsNull,
    rawTokens.mismatch,
    rawTokens.valid,
    ownerEmail,
    ownerSub,
    otherSub,
    clientId,
    sessionToken,
    'injected verify failure',
  ];

  await withOwnerLoginServer(verify, async (url, issued, logs) => {
    const beforeFirstRequest = logs.length;

    mode = 'throws';
    const throws = await postLogin(url, rawTokens.throws);
    assert.equal(throws.status, 401);
    assert.equal(throws.headers.get('www-authenticate'), null);
    assert.equal(throws.headers.get('set-cookie'), null);
    assert.equal(await throws.text(), '{"error":"Não autorizado."}');
    assert.deepEqual(loginFailureLabels(logs.slice(beforeFirstRequest)), ['google_verification_failed']);

    const afterThrows = logs.length;
    mode = 'returnsNull';
    const returnsNull = await postLogin(url, rawTokens.returnsNull);
    assert.equal(returnsNull.status, 401);
    assert.equal(returnsNull.headers.get('www-authenticate'), null);
    assert.equal(returnsNull.headers.get('set-cookie'), null);
    assert.equal(await returnsNull.text(), '{"error":"Não autorizado."}');
    assert.deepEqual(loginFailureLabels(logs.slice(afterThrows)), ['google_claims_rejected']);

    const afterNull = logs.length;
    mode = 'mismatch';
    const mismatch = await postLogin(url, rawTokens.mismatch);
    assert.equal(mismatch.status, 401);
    assert.equal(mismatch.headers.get('www-authenticate'), null);
    assert.equal(mismatch.headers.get('set-cookie'), null);
    assert.equal(await mismatch.text(), '{"error":"Não autorizado."}');
    assert.deepEqual(loginFailureLabels(logs.slice(afterNull)), ['owner_subject_mismatch']);
    assert.deepEqual(issued, []);

    const afterMismatch = logs.length;
    mode = 'valid';
    const success = await postLogin(url, rawTokens.valid);
    assert.equal(success.status, 200);
    assert.equal(await success.text(), '{"ok":true}');
    assert.deepEqual(issued, [ownerSub]);
    assert.deepEqual(loginFailureLabels(logs.slice(afterMismatch)), []);
    assertNoSentinels(logs.slice(beforeFirstRequest), sentinels, 'injected verifier');
  });
});
