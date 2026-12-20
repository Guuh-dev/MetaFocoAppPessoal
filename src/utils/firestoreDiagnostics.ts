export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

// Only recognized, non-sensitive status codes may leave the error handler.
const SAFE_ERROR_CODES = new Set([
  'cancelled', 'unknown', 'invalid-argument', 'deadline-exceeded', 'not-found',
  'already-exists', 'permission-denied', 'resource-exhausted', 'failed-precondition',
  'aborted', 'out-of-range', 'unimplemented', 'internal', 'unavailable',
  'data-loss', 'unauthenticated',
]);

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  _path: string | null,
): never {
  const rawCode = error && typeof error === 'object' && 'code' in error
    ? (error as { code?: unknown }).code
    : undefined;
  const code = typeof rawCode === 'string' && SAFE_ERROR_CODES.has(rawCode)
    ? rawCode
    : 'unknown';
  const diagnostic = JSON.stringify({ code, operationType });
  console.error('Firestore Error:', diagnostic);
  throw new Error(diagnostic);
}
