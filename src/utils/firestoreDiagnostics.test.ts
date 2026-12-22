import test from 'node:test';
import assert from 'node:assert/strict';
import { handleFirestoreError, OperationType } from './firestoreDiagnostics';

test('Firestore error diagnostics do not expose user data, paths or raw provider messages', () => {
  const logs: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => { logs.push(args); };
  const privateValue = 'synthetic-person@example.invalid';
  const privatePath = `users/${privateValue}/threads/private-thread`;
  const providerError = Object.assign(new Error(`Access failed for ${privateValue} with secret synthetic-token`), {
    code: 'permission-denied',
  });
  try {
    let output = '';
    assert.throws(
      () => handleFirestoreError(providerError, OperationType.LIST, privatePath),
      (error: unknown) => {
        if (!(error instanceof Error)) return false;
        output = error.message;
        return true;
      },
    );
    const diagnostics = `${output} ${JSON.stringify(logs)}`;
    assert.doesNotMatch(diagnostics, /synthetic-person|private-thread|synthetic-token/);
    assert.match(diagnostics, /permission-denied/);
    assert.match(diagnostics, /list/);
  } finally {
    console.error = original;
  }
});

test('unrecognized provider error codes are not echoed in diagnostics', () => {
  const original = console.error;
  const logs: unknown[][] = [];
  console.error = (...args: unknown[]) => { logs.push(args); };
  try {
    assert.throws(
      () => handleFirestoreError({ code: 'private-credential' }, OperationType.GET, null),
      (error: unknown) => error instanceof Error && error.message.includes('unknown') && !error.message.includes('private-credential'),
    );
    assert.doesNotMatch(JSON.stringify(logs), /private-credential/);
  } finally {
    console.error = original;
  }
});

test('errors without a recognized code use a safe generic diagnostic', () => {
  const original = console.error;
  const logs: unknown[][] = [];
  console.error = (...args: unknown[]) => { logs.push(args); };
  try {
    assert.throws(
      () => handleFirestoreError(new Error('private error detail'), OperationType.WRITE, 'private/path'),
      (error: unknown) => error instanceof Error && error.message.includes('unknown') && !error.message.includes('private error detail'),
    );
    assert.doesNotMatch(JSON.stringify(logs), /private error detail|private\/path/);
  } finally {
    console.error = original;
  }
});
