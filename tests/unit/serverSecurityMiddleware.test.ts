import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CORS_ORIGINS,
  extractApiKeyFromRequest,
  getConfiguredApiKey,
  isOriginAllowed,
  parseAllowedOrigins,
  sanitizeHostHeader,
  timingSafeKeyEquals,
} from '../../server/middleware/security';

test('sanitizeHostHeader keeps valid hostnames and falls back on unsafe input', () => {
  assert.equal(sanitizeHostHeader('example.com:8080'), 'example.com:8080');
  assert.equal(sanitizeHostHeader('a.example.com, proxy.local'), 'a.example.com');
  assert.equal(sanitizeHostHeader('evil.com/path', 4000), 'localhost:4000');
  assert.equal(sanitizeHostHeader(undefined, 3001), 'localhost:3001');
});

test('timingSafeKeyEquals compares secrets safely and rejects empty values', () => {
  assert.equal(timingSafeKeyEquals('secret-a', 'secret-a'), true);
  assert.equal(timingSafeKeyEquals('secret-a', 'secret-b'), false);
  assert.equal(timingSafeKeyEquals('', ''), false);
  assert.equal(timingSafeKeyEquals('secret-a', ''), false);
});

test('extractApiKeyFromRequest honors Authorization Bearer, X-META-API-Key, and X-API-Key', () => {
  assert.equal(extractApiKeyFromRequest({ headers: { authorization: 'Bearer tok_1' } }), 'tok_1');
  assert.equal(extractApiKeyFromRequest({ headers: { 'x-meta-api-key': 'tok_2' } }), 'tok_2');
  assert.equal(extractApiKeyFromRequest({ headers: { 'x-api-key': 'tok_3' } }), 'tok_3');
  assert.equal(extractApiKeyFromRequest({ headers: {} }), '');
});

test('parseAllowedOrigins and isOriginAllowed enforce allowlist and same-host rules', () => {
  const allowed = parseAllowedOrigins({
    APP_URL: 'https://meta.example.com/app',
    CORS_ALLOWED_ORIGINS: 'https://extra.example.com, javascript:alert(1), MY_APP_URL',
  });
  for (const d of DEFAULT_CORS_ORIGINS) {
    assert.equal(allowed.has(d), true);
  }
  assert.equal(allowed.has('https://meta.example.com'), true);
  assert.equal(allowed.has('https://extra.example.com'), true);
  assert.equal(isOriginAllowed('https://evil.example.com', 'meta.example.com', allowed), false);
  assert.equal(isOriginAllowed('https://meta.example.com', 'meta.example.com', allowed), true);
});

test('getConfiguredApiKey prefers META_API_KEY and falls back to API_SECRET_KEY', () => {
  assert.equal(getConfiguredApiKey({ META_API_KEY: ' k1 ', API_SECRET_KEY: 'k2' }), 'k1');
  assert.equal(getConfiguredApiKey({ API_SECRET_KEY: ' k2 ' }), 'k2');
  assert.equal(getConfiguredApiKey({}), '');
});
