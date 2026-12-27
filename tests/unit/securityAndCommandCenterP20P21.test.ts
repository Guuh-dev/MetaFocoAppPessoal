import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type express from 'express';
import { resolveAuthenticatedAccountId } from '../../server/auth/requestAccount';

describe('P20 Security — Authenticated Account Resolution (IDOR protection)', () => {
  it('blocks cross-account spoofing when an owner session is active', () => {
    const reqSpoofQuery = {
      ownerSession: { sub: 'owner_abc' },
      query: { accountId: 'victim_xyz' },
      body: {},
    } as unknown as express.Request;
    assert.equal(resolveAuthenticatedAccountId(reqSpoofQuery).ok, false);

    const reqSpoofBody = {
      ownerSession: { sub: 'owner_abc' },
      query: {},
      body: { accountId: 'victim_xyz' },
    } as unknown as express.Request;
    assert.equal(resolveAuthenticatedAccountId(reqSpoofBody).ok, false);

    const reqSameOwner = {
      ownerSession: { sub: 'owner_abc' },
      query: { accountId: 'owner_abc' },
      body: {},
    } as unknown as express.Request;
    assert.deepEqual(resolveAuthenticatedAccountId(reqSameOwner), { ok: true, accountId: 'owner_abc' });

    const reqNoOverride = {
      ownerSession: { sub: 'owner_abc' },
      query: {},
      body: {},
    } as unknown as express.Request;
    assert.deepEqual(resolveAuthenticatedAccountId(reqNoOverride), { ok: true, accountId: 'owner_abc' });
  });
});
