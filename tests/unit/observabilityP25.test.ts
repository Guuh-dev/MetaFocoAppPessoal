import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildSanitizedDiagnosticReport,
  computeErrorFingerprint,
  createObservabilityEngine,
  redactObservabilityString,
  redactObservabilityValue,
} from '../../server/observability/observabilityEngine.ts';

describe('P25 — Observability Engine', () => {
  it('redacts tokens, passwords, connection strings, emails, and private financial/health/chat fields', () => {
    const rawString =
      'Failed connecting to postgres://admin:superpass@db.internal:5432/metafoco with Bearer eyJhbGciOiJIUzI1NiJ9.abcdefghijklmno.pqrstuvwxyz and github_pat_1234567890_secret and AIzaSyD12345678901234567890 and password=mysecretpw for user@example.com';

    const redactedStr = redactObservabilityString(rawString);
    assert.ok(!redactedStr.includes('superpass'));
    assert.ok(!redactedStr.includes('postgres://'));
    assert.ok(!redactedStr.includes('eyJhbGciOi'));
    assert.ok(!redactedStr.includes('github_pat_'));
    assert.ok(!redactedStr.includes('AIzaSyD'));
    assert.ok(!redactedStr.includes('mysecretpw'));
    assert.ok(!redactedStr.includes('user@example.com'));
    assert.match(redactedStr, /\[REDACTED_CONNECTION_STRING\]/);
    assert.match(redactedStr, /\[REDACTED_SECRET\]/);
    assert.match(redactedStr, /\[REDACTED_EMAIL\]/);

    const redactedObj = redactObservabilityValue({
      module: 'finance',
      authorization: 'Bearer secret_token_123456789',
      databaseUrl: 'postgresql://user:pass@host/db',
      balance: 950000,
      pixKey: '123.456.789-00',
      diagnosis: 'insonia cronica',
      sleepLogs: [{ hours: 4 }],
      whatsappMessage: 'oi tudo bem',
      prompt: 'resuma minhas financas',
      nested: {
        token: 'meta_mcp_abcdefghijklm',
        safeField: 'ok',
        amountCents: 4200,
      },
    }) as Record<string, unknown>;

    assert.equal(redactedObj.module, 'finance');
    assert.equal(redactedObj.authorization, '[REDACTED]');
    assert.equal(redactedObj.databaseUrl, '[REDACTED]');
    assert.equal(redactedObj.balance, '[REDACTED]');
    assert.equal(redactedObj.pixKey, '[REDACTED]');
    assert.equal(redactedObj.diagnosis, '[REDACTED]');
    assert.equal(redactedObj.sleepLogs, '[REDACTED]');
    assert.equal(redactedObj.whatsappMessage, '[REDACTED]');
    assert.equal(redactedObj.prompt, '[REDACTED]');

    const nested = redactedObj.nested as Record<string, unknown>;
    assert.equal(nested.token, '[REDACTED]');
    assert.equal(nested.safeField, 'ok');
    assert.equal(nested.amountCents, '[REDACTED]');
  });

  it('emits structured sanitized logs with all required P25 fields', () => {
    const emitted: string[] = [];
    const engine = createObservabilityEngine({
      env: 'test',
      now: () => '2026-12-27T02:00:00.000Z',
      sink: (json) => emitted.push(json),
    });

    const entry = engine.log({
      severity: 'info',
      requestId: 'req_1',
      traceId: 'tr_1',
      module: 'api',
      operation: 'GET /healthz',
      durationMs: 12.5,
      outcome: 'success',
      errorCode: null,
      message: 'Checked DB postgres://u:p@h/db',
      meta: { password: 'hidden', status: 'ok' },
    });

    assert.equal(emitted.length, 1);
    const parsed = JSON.parse(emitted[0]) as Record<string, unknown>;
    assert.equal(parsed.timestamp, '2026-12-27T02:00:00.000Z');
    assert.equal(parsed.severity, 'info');
    assert.equal(parsed.env, 'test');
    assert.equal(parsed.requestId, 'req_1');
    assert.equal(parsed.traceId, 'tr_1');
    assert.equal(parsed.module, 'api');
    assert.equal(parsed.operation, 'GET /healthz');
    assert.equal(parsed.durationMs, 12.5);
    assert.equal(parsed.outcome, 'success');
    assert.equal(parsed.errorCode, null);
    assert.ok(!String(parsed.message).includes('postgres://'));
    assert.equal((parsed.meta as Record<string, unknown>).password, '[REDACTED]');
    assert.equal((parsed.meta as Record<string, unknown>).status, 'ok');
    assert.deepEqual(entry, parsed);
  });

  it('records real in-memory observed metrics with null averages when empty', () => {
    let tick = 0;
    const engine = createObservabilityEngine({
      env: 'staging',
      now: () => `2026-12-27T02:00:0${tick++}.000Z`,
    });

    const initial = engine.getMetricsSnapshot();
    assert.equal(initial.nature, 'observed');
    assert.equal(initial.http.requestsTotal, 0);
    assert.equal(initial.http.latencyAvgMs, null);
    assert.equal(initial.db.latencyAvgMs, null);
    assert.equal(initial.orion.latencyAvgMs, null);
    assert.equal(initial.lastUpdatedAt, null);

    engine.recordHttpRequest({ statusCode: 200, durationMs: 20 });
    engine.recordHttpRequest({ statusCode: 404, durationMs: 10 });
    engine.recordHttpRequest({ statusCode: 503, durationMs: 30 });
    engine.recordDbOperation({ ok: true, durationMs: 4 });
    engine.recordDbOperation({ ok: false, durationMs: 6 });
    engine.recordOrionOperation({ ok: true, durationMs: 100, toolCalls: 3 });
    engine.recordOrionOperation({ ok: false, durationMs: 50, toolCalls: 1 });
    engine.recordBackupResult({ ok: true });
    engine.recordBackupResult({ ok: false });

    const snap = engine.getMetricsSnapshot();
    assert.equal(snap.nature, 'observed');
    assert.equal(snap.http.requestsTotal, 3);
    assert.equal(snap.http.errorsTotal, 1);
    assert.equal(snap.http.latencySumMs, 60);
    assert.equal(snap.http.latencyCount, 3);
    assert.equal(snap.http.latencyAvgMs, 20);
    assert.equal(snap.http.byStatusClass['2xx'], 1);
    assert.equal(snap.http.byStatusClass['4xx'], 1);
    assert.equal(snap.http.byStatusClass['5xx'], 1);
    assert.equal(snap.db.count, 2);
    assert.equal(snap.db.errors, 1);
    assert.equal(snap.db.latencyAvgMs, 5);
    assert.equal(snap.orion.count, 2);
    assert.equal(snap.orion.errors, 1);
    assert.equal(snap.orion.toolCallsTotal, 4);
    assert.equal(snap.orion.latencyAvgMs, 75);
    assert.equal(snap.backup.attemptsTotal, 2);
    assert.equal(snap.backup.successesTotal, 1);
    assert.equal(snap.backup.failuresTotal, 1);
    // 1 HTTP 5xx + 1 DB error + 1 Orion error + 1 Backup failure
    assert.equal(snap.errorsTotal, 4);
    assert.ok(snap.lastUpdatedAt !== null);
  });

  it('captures errors with deterministic SHA-256 fingerprinting and deduplicates volatile ids', () => {
    const engine = createObservabilityEngine({ env: 'production' });

    const first = engine.captureError({
      error: new Error('Timeout fetching item 12345 for request 11111111-2222-3333-4444-555555555555'),
      module: 'orion',
      operation: 'fetchPlan',
      errorCode: 'ETIMEDOUT',
      requestId: 'req_a',
      traceId: 'tr_a',
      timestamp: '2026-12-27T02:01:00.000Z',
    });

    const second = engine.captureError({
      error: new Error('Timeout fetching item 98765 for request aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'),
      module: 'orion',
      operation: 'fetchPlan',
      errorCode: 'ETIMEDOUT',
      requestId: 'req_b',
      traceId: 'tr_b',
      timestamp: '2026-12-27T02:02:00.000Z',
    });

    const different = engine.captureError({
      error: new Error('Permission denied'),
      module: 'finance',
      operation: 'readLedger',
      errorCode: 'EACCES',
      timestamp: '2026-12-27T02:03:00.000Z',
    });

    assert.match(first.fingerprint, /^[0-9a-f]{64}$/);
    assert.equal(first.fingerprint, second.fingerprint);
    assert.notEqual(first.fingerprint, different.fingerprint);
    assert.equal(second.occurrences, 2);
    assert.equal(second.firstSeenAt, '2026-12-27T02:01:00.000Z');
    assert.equal(second.lastSeenAt, '2026-12-27T02:02:00.000Z');
    assert.equal(second.lastRequestId, 'req_b');

    const fpDirect = computeErrorFingerprint({
      module: 'orion',
      operation: 'fetchPlan',
      errorName: 'Error',
      errorCode: 'ETIMEDOUT',
      message: 'Timeout fetching item 555 for request 00000000-0000-0000-0000-000000000000',
    });
    assert.equal(fpDirect, first.fingerprint);

    const captured = engine.getCapturedErrors();
    assert.equal(captured.length, 2);
    assert.equal(engine.getMetricsSnapshot().errorsTotal, 3);
  });

  it('builds a strictly sanitized diagnostic report suitable for export', () => {
    const engine = createObservabilityEngine({
      env: 'production',
      now: () => '2026-12-27T02:10:00.000Z',
    });

    engine.recordHttpRequest({ statusCode: 200, durationMs: 15 });
    engine.captureError({
      error: new Error('DB fail postgres://root:topsecret@localhost:5432/app'),
      module: 'db',
      operation: 'query',
      errorCode: 'ECONNREFUSED',
    });

    const viaEngine = engine.buildDiagnosticReport({
      apiKey: 'AIzaSyD12345678901234567890',
      balance: 12345,
      region: 'sa-east-1',
    });

    const standalone = buildSanitizedDiagnosticReport({
      env: 'production',
      generatedAt: '2026-12-27T02:10:00.000Z',
      metrics: engine.getMetricsSnapshot(),
      errors: engine.getCapturedErrors(),
      recentLogs: engine.getRecentLogs(10),
      context: {
        token: 'ghp_1234567890abcdef',
        medication: 'ibuprofeno',
        version: '2.0.0',
      },
    });

    assert.equal(viaEngine.schemaVersion, '1.0.0');
    assert.equal(viaEngine.nature, 'observed');
    assert.equal(viaEngine.redactionApplied, true);
    assert.equal(viaEngine.errors.uniqueCount, 1);
    assert.equal(viaEngine.errors.totalOccurrences, 1);
    assert.equal(viaEngine.context?.apiKey, '[REDACTED]');
    assert.equal(viaEngine.context?.balance, '[REDACTED]');
    assert.equal(viaEngine.context?.region, 'sa-east-1');

    const serialized = JSON.stringify(viaEngine);
    assert.ok(!serialized.includes('topsecret'));
    assert.ok(!serialized.includes('postgres://'));
    assert.ok(!serialized.includes('AIzaSyD'));

    assert.equal(standalone.context?.token, '[REDACTED]');
    assert.equal(standalone.context?.medication, '[REDACTED]');
    assert.equal(standalone.context?.version, '2.0.0');
  });
});
