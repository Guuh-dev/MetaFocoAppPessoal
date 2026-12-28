import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import { signOtaPayload, verifyOtaEnvelope } from '../../scripts/ota-manifest-signing.mjs';

test('OTA ES256 envelope verifies only the exact signed payload with the trusted key', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const payload = {
    schemaVersion: 1,
    channel: 'preview',
    bundleId: 'qa-2',
    sha256: 'a'.repeat(64),
    sequence: 2,
  };
  const envelope = signOtaPayload(payload, privateKey);
  assert.deepEqual(verifyOtaEnvelope(envelope, publicKey), payload);

  const altered = { ...envelope, payload: Buffer.from(JSON.stringify({ ...payload, sequence: 1 })).toString('base64url') };
  assert.equal(verifyOtaEnvelope(altered, publicKey), null, 'modified content is rejected');
  assert.equal(verifyOtaEnvelope(envelope, publicKey, 'another-root'), null, 'unknown root is rejected');
  assert.equal(verifyOtaEnvelope({ ...envelope, signature: Buffer.alloc(64).toString('base64url') }, publicKey), null, 'invalid signature is rejected');
  assert.equal(verifyOtaEnvelope({ ...envelope, algorithm: 'none' }, publicKey), null, 'unsigned algorithm is rejected');
});
