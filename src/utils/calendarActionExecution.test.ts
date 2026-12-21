import test from 'node:test';
import assert from 'node:assert/strict';
import { executeCalendarActionOnce } from './calendarActionExecution';

test('a partially executed Calendar batch is not replayed after an authentication failure', async () => {
  let attempts = 0;
  let externalCreates = 0;
  await assert.rejects(executeCalendarActionOnce(async () => {
    attempts++;
    externalCreates++;
    throw new Error('Sessão expirou');
  }), /Confira as alterações já realizadas/);
  assert.equal(attempts, 1);
  assert.equal(externalCreates, 1);
});

test('a completed Calendar batch returns its result', async () => {
  assert.equal(await executeCalendarActionOnce(async () => 'done'), 'done');
});
