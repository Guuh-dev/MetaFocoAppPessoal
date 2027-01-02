import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeExternalHttpUrl } from '../../src/components/OrionActivityTrace';

test('sanitizeExternalHttpUrl allows only http and https URLs without credentials', () => {
  assert.equal(sanitizeExternalHttpUrl('https://example.com/docs?q=1'), 'https://example.com/docs?q=1');
  assert.equal(sanitizeExternalHttpUrl('http://localhost:3000/test'), 'http://localhost:3000/test');
  assert.equal(sanitizeExternalHttpUrl('  https://meta-foco.app/guia  '), 'https://meta-foco.app/guia');
});

test('sanitizeExternalHttpUrl blocks dangerous and custom schemes', () => {
  assert.equal(sanitizeExternalHttpUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeExternalHttpUrl('JAVASCRIPT:alert(1)'), null);
  assert.equal(sanitizeExternalHttpUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(sanitizeExternalHttpUrl('vbscript:msgbox(1)'), null);
  assert.equal(sanitizeExternalHttpUrl('file:///etc/passwd'), null);
  assert.equal(sanitizeExternalHttpUrl('intent://scan/#Intent;scheme=zxing;end'), null);
  assert.equal(sanitizeExternalHttpUrl('https://user:pass@example.com/'), null);
  assert.equal(sanitizeExternalHttpUrl(''), null);
  assert.equal(sanitizeExternalHttpUrl(null), null);
  assert.equal(sanitizeExternalHttpUrl('not a url'), null);
  assert.equal(sanitizeExternalHttpUrl('https://example.com/\nfoo'), null);
});
