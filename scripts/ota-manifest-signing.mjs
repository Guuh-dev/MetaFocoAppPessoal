import crypto from 'node:crypto';

export const OTA_SIGNING_KEY_ID = 'meta-ota-p256-v1';

export function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function signOtaPayload(payload, privateKeyPem, keyId = OTA_SIGNING_KEY_ID) {
  const encodedPayload = Buffer.from(stableJson(payload), 'utf8').toString('base64url');
  const signature = crypto.sign('sha256', Buffer.from(encodedPayload, 'utf8'), {
    key: privateKeyPem,
    dsaEncoding: 'der',
  }).toString('base64url');
  return { algorithm: 'ES256', keyId, payload: encodedPayload, signature };
}

export function verifyOtaEnvelope(envelope, publicKeyPem, expectedKeyId = OTA_SIGNING_KEY_ID) {
  if (!envelope || envelope.algorithm !== 'ES256' || envelope.keyId !== expectedKeyId) return null;
  if (typeof envelope.payload !== 'string' || typeof envelope.signature !== 'string') return null;
  try {
    const bytes = Buffer.from(envelope.payload, 'base64url');
    const signature = Buffer.from(envelope.signature, 'base64url');
    if (!crypto.verify('sha256', Buffer.from(envelope.payload, 'utf8'), { key: publicKeyPem, dsaEncoding: 'der' }, signature)) return null;
    const payload = JSON.parse(bytes.toString('utf8'));
    return stableJson(payload) === bytes.toString('utf8') ? payload : null;
  } catch {
    return null;
  }
}
