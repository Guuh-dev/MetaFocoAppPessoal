import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatStructuredLog,
  redactLogString,
} from '../../server/observability/structuredLogger';

test('redactLogString strips secrets and emails', () => {
  const raw = 'User alice@example.com sent Bearer abcdefghijklmnop with meta_mcp_1234567890abcdef';
  const redacted = redactLogString(raw);
  assert.equal(redacted.includes('alice@example.com'), false);
  assert.equal(redacted.includes('abcdefghijklmnop'), false);
  assert.equal(redacted.includes('meta_mcp_1234567890abcdef'), false);
  assert.match(redacted, /\[REDACTED_EMAIL\]/);
  assert.match(redacted, /\[REDACTED_SECRET\]/);
});

test('formatStructuredLog emits valid JSON with sensitive keys redacted', () => {
  const line = formatStructuredLog(
    'info',
    'api.request',
    {
      path: '/api/health',
      apiKey: 'super-secret-value',
      nested: {
        email: 'bob@example.com',
        token: 'tok_xyz',
        status: 200,
      },
    },
    '2026-12-20T21:00:00.000Z',
  );
  const parsed = JSON.parse(line) as {
    ts: string;
    level: string;
    event: string;
    apiKey: string;
    nested: { email: string; token: string; status: number };
  };
  assert.equal(parsed.ts, '2026-12-20T21:00:00.000Z');
  assert.equal(parsed.apiKey, '[REDACTED]');
  assert.equal(parsed.nested.email, '[REDACTED]');
  assert.equal(parsed.nested.token, '[REDACTED]');
  assert.equal(parsed.nested.status, 200);
});
