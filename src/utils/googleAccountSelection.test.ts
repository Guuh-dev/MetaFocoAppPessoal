import test from 'node:test';
import assert from 'node:assert/strict';
import { selectGoogleAccount } from './googleAccountSelection';

test('selected Google account never falls back to a different account', () => {
  const primary = { email: 'owner@example.com', accessToken: 'primary' };
  const extra = { email: 'work@example.com', accessToken: 'work' };
  assert.equal(selectGoogleAccount(undefined, primary.email, primary, [extra])?.accessToken, 'primary');
  assert.equal(selectGoogleAccount(' OWNER@example.com ', primary.email, primary, [extra])?.accessToken, 'primary');
  assert.equal(selectGoogleAccount('WORK@example.com', primary.email, primary, [extra])?.accessToken, 'work');
  assert.equal(selectGoogleAccount('removed@example.com', primary.email, primary, [extra]), null);
  assert.equal(selectGoogleAccount('work@example.com', primary.email, primary, []), null);
  assert.equal(selectGoogleAccount('owner@example.com', null, primary, [extra]), null);
  assert.equal(selectGoogleAccount(' ', primary.email, primary, [extra]), null);
});
