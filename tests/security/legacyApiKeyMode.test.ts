import assert from 'node:assert/strict';
import test from 'node:test';
import type express from 'express';
import { resolveAuthenticatedAccountId } from '../../server/auth/requestAccount';

function fakeReq(input: {
  query?: Record<string, unknown>;
  body?: Record<string, unknown>;
  ownerSub?: string;
}): express.Request {
  const req = {
    query: input.query ?? {},
    body: input.body ?? {},
    ...(input.ownerSub ? { ownerSession: { sub: input.ownerSub } } : {}),
  };
  return req as unknown as express.Request;
}

test('legacy api_key mode documents its account-selection limitation without a server session', () => {
  // No owner_session: the caller selects the account, and defaults to `owner`.
  assert.deepEqual(resolveAuthenticatedAccountId(fakeReq({})), { ok: true, accountId: 'owner' });
  assert.deepEqual(
    resolveAuthenticatedAccountId(fakeReq({ query: { accountId: 'tenant-b' } })),
    { ok: true, accountId: 'tenant-b' },
  );
  assert.deepEqual(
    resolveAuthenticatedAccountId(fakeReq({ body: { accountId: 'tenant-c' } })),
    { ok: true, accountId: 'tenant-c' },
  );
});

test('owner_session binds the account to the session subject and rejects overrides', () => {
  assert.deepEqual(resolveAuthenticatedAccountId(fakeReq({ ownerSub: 'owner-sub' })), {
    ok: true,
    accountId: 'owner-sub',
  });
  assert.deepEqual(
    resolveAuthenticatedAccountId(fakeReq({ ownerSub: 'owner-sub', query: { accountId: 'owner-sub' } })),
    { ok: true, accountId: 'owner-sub' },
  );
  for (const req of [
    fakeReq({ ownerSub: 'owner-sub', query: { accountId: 'other-account' } }),
    fakeReq({ ownerSub: 'owner-sub', body: { accountId: 'other-account' } }),
    fakeReq({ ownerSub: 'owner-sub', query: { accountId: 'other-account' }, body: { accountId: 'owner-sub' } }),
  ]) {
    const result = resolveAuthenticatedAccountId(req);
    assert.equal(result.ok, false);
  }
});
