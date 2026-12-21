import test from 'node:test';
import assert from 'node:assert/strict';
import { CLOUD_MEMORY_CONTENT_LIMIT, CLOUD_MESSAGE_CONTENT_LIMIT, cloudContentOrThrow } from './orionCloudContent';

test('cloud payload preserves whitespace and full content within rule limits', () => {
  for (const limit of [CLOUD_MEMORY_CONTENT_LIMIT, CLOUD_MESSAGE_CONTENT_LIMIT]) {
    const content = ` ${'x'.repeat(limit - 2)} `;
    assert.equal(cloudContentOrThrow(content, limit), content);
    assert.throws(() => cloudContentOrThrow(content + 'x', limit), /exceeds/);
  }
});

test('empty messages are ignored without creating a cloud document', () => {
  assert.equal(cloudContentOrThrow(' \n ', CLOUD_MESSAGE_CONTENT_LIMIT), null);
});
