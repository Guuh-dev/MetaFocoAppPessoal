import test from 'node:test';
import assert from 'node:assert/strict';
import { reportCloudSyncFailures } from './cloudSyncStatus';

test('a rejected operation in a batch reports a failure after all operations settle', async () => {
  let settled = false;
  let reports = 0;
  await reportCloudSyncFailures([
    Promise.reject(new Error('unavailable')),
    Promise.resolve().then(() => { settled = true; }),
  ], () => {
    assert.equal(settled, true);
    reports++;
  });
  assert.equal(reports, 1);
});

test('successful batches do not report a failure', async () => {
  let reports = 0;
  await reportCloudSyncFailures([Promise.resolve(), Promise.resolve()], () => { reports++; });
  assert.equal(reports, 0);
});
