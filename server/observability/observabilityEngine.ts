import { createHash } from 'node:crypto';
import { redactLogString } from './structuredLogger.ts';

export type ObservabilitySeverity = 'debug' | 'info' | 'warn' | 'error' | 'fatal';
export type ObservabilityOutcome = 'success' | 'error' | 'timeout' | 'denied' | 'degraded';
export type ObservabilityNature = 'observed';

export interface StructuredObservabilityLog {
  timestamp: string;
  severity: ObservabilitySeverity;
  env: string;
  requestId: string;
  traceId: string;
  module: string;
  operation: string;
  durationMs: number | null;
  outcome: ObservabilityOutcome;
  errorCode: string | null;
  message?: string;
  meta?: Record<string, unknown>;
}

export interface LogInput {
  timestamp?: string;
  severity: ObservabilitySeverity;
  env?: string;
  requestId?: string;
  traceId?: string;
  module: string;
  operation: string;
  durationMs?: number | null;
  outcome: ObservabilityOutcome;
  errorCode?: string | null;
  message?: string;
  meta?: Record<string, unknown>;
}

export interface CounterBucket {
  count: number;
  errors: number;
  latencySumMs: number;
  latencyCount: number;
}

export interface ObservedMetricsSnapshot {
  nature: ObservabilityNature;
  startedAt: string;
  lastUpdatedAt: string | null;
  http: {
    requestsTotal: number;
    errorsTotal: number;
    latencySumMs: number;
    latencyCount: number;
    latencyAvgMs: number | null;
    byStatusClass: Record<'2xx' | '3xx' | '4xx' | '5xx' | 'other', number>;
  };
  errorsTotal: number;
  db: CounterBucket & { latencyAvgMs: number | null };
  orion: CounterBucket & { toolCallsTotal: number; latencyAvgMs: number | null };
  backup: {
    attemptsTotal: number;
    successesTotal: number;
    failuresTotal: number;
  };
}

export interface CapturedErrorRecord {
  fingerprint: string;
  module: string;
  operation: string;
  errorName: string;
  errorCode: string | null;
  message: string;
  severity: Extract<ObservabilitySeverity, 'warn' | 'error' | 'fatal'>;
  occurrences: number;
  firstSeenAt: string;
  lastSeenAt: string;
  lastRequestId: string;
  lastTraceId: string;
  stackPreview?: string;
}

export interface ErrorCaptureInput {
  error: unknown;
  module: string;
  operation: string;
  errorCode?: string | null;
  requestId?: string;
  traceId?: string;
  severity?: Extract<ObservabilitySeverity, 'warn' | 'error' | 'fatal'>;
  env?: string;
  timestamp?: string;
  meta?: Record<string, unknown>;
}

export interface SanitizedDiagnosticReport {
  schemaVersion: '1.0.0';
  nature: ObservabilityNature;
  generatedAt: string;
  env: string;
  redactionApplied: true;
  metrics: ObservedMetricsSnapshot;
  errors: {
    uniqueCount: number;
    totalOccurrences: number;
    items: CapturedErrorRecord[];
  };
  recentLogs: StructuredObservabilityLog[];
  context?: Record<string, unknown>;
}

export interface ObservabilityEngineOptions {
  env?: string;
  maxLogs?: number;
  maxErrors?: number;
  now?: () => string;
  sink?: (serializedJson: string, entry: StructuredObservabilityLog) => void;
}

const DEFAULT_MAX_LOGS = 200;
const DEFAULT_MAX_ERRORS = 500;

/**
 * Keys whose values MUST always be redacted before emitting logs, errors, or reports.
 * Covers credentials/tokens, connection strings, PII, and private financial, health, and chat data.
 */
const STRICT_SENSITIVE_KEY_RE = new RegExp(
  [
    // Auth, secrets & tokens
    'authorization',
    'proxy[-_]?authorization',
    'api[-_]?key',
    'meta[-_]?api[-_]?key',
    'token',
    'access[-_]?token',
    'refresh[-_]?token',
    'id[-_]?token',
    'session[-_]?token',
    'csrf[-_]?token',
    'bearer',
    'secret',
    'client[-_]?secret',
    'private[-_]?key',
    'password',
    'passwd',
    'pwd',
    'passphrase',
    'cookie',
    'set[-_]?cookie',
    'credential',
    'credentials',
    'connection[-_]?string',
    'database[-_]?url',
    'db[-_]?url',
    'pg[-_]?url',
    'mongo[-_]?url',
    'redis[-_]?url',
    'dsn',
    // PII
    'email',
    'phone',
    'telefone',
    'whatsapp',
    'cpf',
    'cnpj',
    'ssn',
    'address',
    'endereco',
    // Private financial fields
    'balance',
    'saldo',
    'income',
    'receita',
    'expense',
    'despesa',
    'salary',
    'salario',
    'net[-_]?worth',
    'amount',
    'amount[-_]?cents',
    'valor',
    'card[-_]?number',
    'cc[-_]?number',
    'cvv',
    'cvc',
    'iban',
    'pix[-_]?key',
    'chave[-_]?pix',
    'bank[-_]?account',
    'account[-_]?number',
    'transaction[-_]?note',
    'financial[-_]?note',
    // Private health fields
    'diagnosis',
    'diagnostico',
    'medication',
    'medicacao',
    'symptom',
    'symptoms',
    'sintoma',
    'sintomas',
    'blood[-_]?pressure',
    'heart[-_]?rate',
    'weight[-_]?kg',
    'sleep[-_]?logs?',
    'hydration[-_]?logs?',
    'medical[-_]?notes?',
    'health[-_]?notes?',
    'mood',
    'recovery[-_]?note',
    // Private chat / message content fields
    'chat',
    'chat[-_]?body',
    'message[-_]?body',
    'raw[-_]?message',
    'whatsapp[-_]?message',
    'conversation',
    'messages',
    'transcript',
    'audio[-_]?transcript',
    'prompt',
    'completion',
    'reply[-_]?text',
    'user[-_]?message',
    'assistant[-_]?message',
  ].join('|'),
  'i',
);

const CONNECTION_STRING_RE =
  /\b(?:postgres(?:ql)?|mongodb(?:\+srv)?|rediss?|mysql|mariadb|amqp(?:s)?):\/\/[^\s"'`]+/gi;

const EXTRA_SECRET_VALUE_RE =
  /(sk-[A-Za-z0-9_-]{16,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})/g;

const KEY_VALUE_SECRET_RE =
  /\b(password|passwd|pwd|secret|token|api[-_]?key|access[-_]?token|refresh[-_]?token|authorization)\s*[:=]\s*([^\s,;]+)/gi;

export function redactObservabilityString(input: string): string {
  return redactLogString(input)
    .replace(CONNECTION_STRING_RE, '[REDACTED_CONNECTION_STRING]')
    .replace(EXTRA_SECRET_VALUE_RE, '[REDACTED_SECRET]')
    .replace(KEY_VALUE_SECRET_RE, (_match, key: string) => `${key}=[REDACTED]`);
}

export function redactObservabilityValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactObservabilityString(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Error) {
    return {
      name: redactObservabilityString(value.name || 'Error'),
      message: redactObservabilityString(value.message || ''),
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => redactObservabilityValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (STRICT_SENSITIVE_KEY_RE.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactObservabilityValue(v, depth + 1);
      }
    }
    return out;
  }
  return redactObservabilityString(String(value));
}

function normalizeMessageForFingerprint(message: string): string {
  return redactObservabilityString(message)
    .trim()
    .toLowerCase()
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<uuid>')
    .replace(/\b\d+\b/g, '<n>')
    .replace(/\s+/g, ' ')
    .slice(0, 240);
}

function extractErrorDetails(error: unknown): {
  name: string;
  message: string;
  stackPreview?: string;
} {
  if (error instanceof Error) {
    const rawStack = typeof error.stack === 'string' ? error.stack : undefined;
    const stackPreview = rawStack
      ? redactObservabilityString(rawStack.split('\n').slice(0, 4).join('\n'))
      : undefined;
    return {
      name: redactObservabilityString(error.name || 'Error'),
      message: redactObservabilityString(error.message || 'Unknown error'),
      ...(stackPreview ? { stackPreview } : {}),
    };
  }
  if (typeof error === 'string') {
    return {
      name: 'Error',
      message: redactObservabilityString(error),
    };
  }
  if (error && typeof error === 'object') {
    const maybe = error as { name?: unknown; message?: unknown };
    return {
      name: typeof maybe.name === 'string' ? redactObservabilityString(maybe.name) : 'Error',
      message:
        typeof maybe.message === 'string'
          ? redactObservabilityString(maybe.message)
          : redactObservabilityString(safeStringify(redactObservabilityValue(error))),
    };
  }
  return {
    name: 'Error',
    message: redactObservabilityString(String(error)),
  };
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return '[UNSERIALIZABLE]';
  }
}

function computeAvg(sum: number, count: number): number | null {
  if (count <= 0) return null;
  return Number((sum / count).toFixed(3));
}

export function computeErrorFingerprint(input: {
  module: string;
  operation: string;
  errorName: string;
  errorCode: string | null;
  message: string;
}): string {
  const canonical = [
    input.module.trim().toLowerCase(),
    input.operation.trim().toLowerCase(),
    input.errorName.trim().toLowerCase(),
    (input.errorCode ?? '').trim().toLowerCase(),
    normalizeMessageForFingerprint(input.message),
  ].join('|');

  return createHash('sha256').update(canonical).digest('hex');
}

function statusClassFor(statusCode: number): '2xx' | '3xx' | '4xx' | '5xx' | 'other' {
  if (statusCode >= 200 && statusCode < 300) return '2xx';
  if (statusCode >= 300 && statusCode < 400) return '3xx';
  if (statusCode >= 400 && statusCode < 500) return '4xx';
  if (statusCode >= 500 && statusCode < 600) return '5xx';
  return 'other';
}

export interface BuildDiagnosticReportInput {
  env?: string;
  generatedAt?: string;
  metrics: ObservedMetricsSnapshot;
  errors: CapturedErrorRecord[];
  recentLogs: StructuredObservabilityLog[];
  context?: Record<string, unknown>;
}

/**
 * Builds a strictly sanitized, JSON-serializable diagnostic report from observed state.
 */
export function buildSanitizedDiagnosticReport(
  input: BuildDiagnosticReportInput,
): SanitizedDiagnosticReport {
  const sanitizedLogs = input.recentLogs.map((entry) => ({
    timestamp: entry.timestamp,
    severity: entry.severity,
    env: redactObservabilityString(entry.env),
    requestId: redactObservabilityString(entry.requestId),
    traceId: redactObservabilityString(entry.traceId),
    module: redactObservabilityString(entry.module),
    operation: redactObservabilityString(entry.operation),
    durationMs: entry.durationMs,
    outcome: entry.outcome,
    errorCode: entry.errorCode ? redactObservabilityString(entry.errorCode) : null,
    ...(entry.message !== undefined ? { message: redactObservabilityString(entry.message) } : {}),
    ...(entry.meta !== undefined
      ? { meta: redactObservabilityValue(entry.meta) as Record<string, unknown> }
      : {}),
  }));

  const sanitizedErrors = [...input.errors]
    .sort((a, b) => b.occurrences - a.occurrences || b.lastSeenAt.localeCompare(a.lastSeenAt))
    .map((rec) => ({
      fingerprint: rec.fingerprint,
      module: redactObservabilityString(rec.module),
      operation: redactObservabilityString(rec.operation),
      errorName: redactObservabilityString(rec.errorName),
      errorCode: rec.errorCode ? redactObservabilityString(rec.errorCode) : null,
      message: redactObservabilityString(rec.message),
      severity: rec.severity,
      occurrences: rec.occurrences,
      firstSeenAt: rec.firstSeenAt,
      lastSeenAt: rec.lastSeenAt,
      lastRequestId: redactObservabilityString(rec.lastRequestId),
      lastTraceId: redactObservabilityString(rec.lastTraceId),
      ...(rec.stackPreview ? { stackPreview: redactObservabilityString(rec.stackPreview) } : {}),
    }));

  const totalOccurrences = sanitizedErrors.reduce((sum, rec) => sum + rec.occurrences, 0);

  return {
    schemaVersion: '1.0.0',
    nature: 'observed',
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    env: redactObservabilityString(input.env ?? process.env.NODE_ENV ?? 'development'),
    redactionApplied: true,
    metrics: {
      ...input.metrics,
      nature: 'observed',
      http: {
        ...input.metrics.http,
        byStatusClass: { ...input.metrics.http.byStatusClass },
      },
      db: { ...input.metrics.db },
      orion: { ...input.metrics.orion },
      backup: { ...input.metrics.backup },
    },
    errors: {
      uniqueCount: sanitizedErrors.length,
      totalOccurrences,
      items: sanitizedErrors,
    },
    recentLogs: sanitizedLogs,
    ...(input.context !== undefined
      ? { context: redactObservabilityValue(input.context) as Record<string, unknown> }
      : {}),
  };
}

export function createObservabilityEngine(options: ObservabilityEngineOptions = {}) {
  const defaultEnv = options.env ?? process.env.NODE_ENV ?? 'development';
  const maxLogs = Math.max(1, options.maxLogs ?? DEFAULT_MAX_LOGS);
  const maxErrors = Math.max(1, options.maxErrors ?? DEFAULT_MAX_ERRORS);
  const now = options.now ?? (() => new Date().toISOString());
  const sink = options.sink;

  const startedAt = now();
  let lastUpdatedAt: string | null = null;

  const logs: StructuredObservabilityLog[] = [];
  const errorsByFingerprint = new Map<string, CapturedErrorRecord>();

  let httpRequestsTotal = 0;
  let httpErrorsTotal = 0;
  let httpLatencySumMs = 0;
  let httpLatencyCount = 0;
  const httpByStatusClass: Record<'2xx' | '3xx' | '4xx' | '5xx' | 'other', number> = {
    '2xx': 0,
    '3xx': 0,
    '4xx': 0,
    '5xx': 0,
    other: 0,
  };

  let errorsTotal = 0;

  const db: CounterBucket = { count: 0, errors: 0, latencySumMs: 0, latencyCount: 0 };
  const orion: CounterBucket & { toolCallsTotal: number } = {
    count: 0,
    errors: 0,
    latencySumMs: 0,
    latencyCount: 0,
    toolCallsTotal: 0,
  };
  const backup = {
    attemptsTotal: 0,
    successesTotal: 0,
    failuresTotal: 0,
  };

  function touch(ts: string) {
    lastUpdatedAt = ts;
  }

  function log(input: LogInput): StructuredObservabilityLog {
    const ts = input.timestamp ?? now();
    const durationMs =
      typeof input.durationMs === 'number' && Number.isFinite(input.durationMs) && input.durationMs >= 0
        ? input.durationMs
        : null;

    const entry: StructuredObservabilityLog = {
      timestamp: ts,
      severity: input.severity,
      env: redactObservabilityString(input.env ?? defaultEnv),
      requestId: redactObservabilityString(input.requestId ?? 'none'),
      traceId: redactObservabilityString(input.traceId ?? 'none'),
      module: redactObservabilityString(input.module),
      operation: redactObservabilityString(input.operation),
      durationMs,
      outcome: input.outcome,
      errorCode: input.errorCode ? redactObservabilityString(input.errorCode) : null,
      ...(input.message !== undefined ? { message: redactObservabilityString(input.message) } : {}),
      ...(input.meta !== undefined
        ? { meta: redactObservabilityValue(input.meta) as Record<string, unknown> }
        : {}),
    };

    logs.push(entry);
    if (logs.length > maxLogs) {
      logs.splice(0, logs.length - maxLogs);
    }

    touch(ts);
    if (sink) {
      sink(safeStringify(entry), entry);
    }
    return entry;
  }

  function recordHttpRequest(input: { statusCode: number; durationMs?: number; timestamp?: string }) {
    const ts = input.timestamp ?? now();
    httpRequestsTotal += 1;
    httpByStatusClass[statusClassFor(input.statusCode)] += 1;
    if (input.statusCode >= 500) {
      httpErrorsTotal += 1;
      errorsTotal += 1;
    }
    if (typeof input.durationMs === 'number' && Number.isFinite(input.durationMs) && input.durationMs >= 0) {
      httpLatencySumMs += input.durationMs;
      httpLatencyCount += 1;
    }
    touch(ts);
  }

  function recordDbOperation(input: { ok: boolean; durationMs?: number; timestamp?: string }) {
    const ts = input.timestamp ?? now();
    db.count += 1;
    if (!input.ok) {
      db.errors += 1;
      errorsTotal += 1;
    }
    if (typeof input.durationMs === 'number' && Number.isFinite(input.durationMs) && input.durationMs >= 0) {
      db.latencySumMs += input.durationMs;
      db.latencyCount += 1;
    }
    touch(ts);
  }

  function recordOrionOperation(input: {
    ok: boolean;
    durationMs?: number;
    toolCalls?: number;
    timestamp?: string;
  }) {
    const ts = input.timestamp ?? now();
    orion.count += 1;
    if (!input.ok) {
      orion.errors += 1;
      errorsTotal += 1;
    }
    if (typeof input.toolCalls === 'number' && Number.isFinite(input.toolCalls) && input.toolCalls > 0) {
      orion.toolCallsTotal += Math.floor(input.toolCalls);
    }
    if (typeof input.durationMs === 'number' && Number.isFinite(input.durationMs) && input.durationMs >= 0) {
      orion.latencySumMs += input.durationMs;
      orion.latencyCount += 1;
    }
    touch(ts);
  }

  function recordBackupResult(input: { ok: boolean; timestamp?: string }) {
    const ts = input.timestamp ?? now();
    backup.attemptsTotal += 1;
    if (input.ok) {
      backup.successesTotal += 1;
    } else {
      backup.failuresTotal += 1;
      errorsTotal += 1;
    }
    touch(ts);
  }

  function captureError(input: ErrorCaptureInput): CapturedErrorRecord {
    const ts = input.timestamp ?? now();
    const details = extractErrorDetails(input.error);
    const errorCode = input.errorCode ? redactObservabilityString(input.errorCode) : null;
    const severity = input.severity ?? 'error';
    const requestId = redactObservabilityString(input.requestId ?? 'none');
    const traceId = redactObservabilityString(input.traceId ?? 'none');

    const fingerprint = computeErrorFingerprint({
      module: input.module,
      operation: input.operation,
      errorName: details.name,
      errorCode,
      message: details.message,
    });

    const existing = errorsByFingerprint.get(fingerprint);
    let record: CapturedErrorRecord;

    if (existing) {
      record = {
        ...existing,
        occurrences: existing.occurrences + 1,
        lastSeenAt: ts,
        lastRequestId: requestId,
        lastTraceId: traceId,
        severity,
      };
      errorsByFingerprint.set(fingerprint, record);
    } else {
      if (errorsByFingerprint.size >= maxErrors) {
        let oldestKey: string | null = null;
        let oldestTime = '';
        for (const [k, v] of errorsByFingerprint.entries()) {
          if (oldestKey === null || v.lastSeenAt < oldestTime) {
            oldestKey = k;
            oldestTime = v.lastSeenAt;
          }
        }
        if (oldestKey !== null) {
          errorsByFingerprint.delete(oldestKey);
        }
      }
      record = {
        fingerprint,
        module: redactObservabilityString(input.module),
        operation: redactObservabilityString(input.operation),
        errorName: details.name,
        errorCode,
        message: details.message,
        severity,
        occurrences: 1,
        firstSeenAt: ts,
        lastSeenAt: ts,
        lastRequestId: requestId,
        lastTraceId: traceId,
        ...(details.stackPreview ? { stackPreview: details.stackPreview } : {}),
      };
      errorsByFingerprint.set(fingerprint, record);
    }

    errorsTotal += 1;
    log({
      timestamp: ts,
      severity,
      env: input.env ?? defaultEnv,
      requestId,
      traceId,
      module: input.module,
      operation: input.operation,
      durationMs: null,
      outcome: 'error',
      errorCode,
      message: details.message,
      meta: {
        fingerprint,
        occurrences: record.occurrences,
        ...(input.meta ?? {}),
      },
    });

    return { ...record };
  }

  function getMetricsSnapshot(): ObservedMetricsSnapshot {
    return {
      nature: 'observed',
      startedAt,
      lastUpdatedAt,
      http: {
        requestsTotal: httpRequestsTotal,
        errorsTotal: httpErrorsTotal,
        latencySumMs: httpLatencySumMs,
        latencyCount: httpLatencyCount,
        latencyAvgMs: computeAvg(httpLatencySumMs, httpLatencyCount),
        byStatusClass: { ...httpByStatusClass },
      },
      errorsTotal,
      db: {
        ...db,
        latencyAvgMs: computeAvg(db.latencySumMs, db.latencyCount),
      },
      orion: {
        ...orion,
        latencyAvgMs: computeAvg(orion.latencySumMs, orion.latencyCount),
      },
      backup: { ...backup },
    };
  }

  function getRecentLogs(limit = 50): StructuredObservabilityLog[] {
    const safeLimit = Math.max(0, Math.min(limit, logs.length));
    if (safeLimit === 0) return [];
    return logs.slice(logs.length - safeLimit).map((entry) => ({ ...entry }));
  }

  function getCapturedErrors(): CapturedErrorRecord[] {
    return Array.from(errorsByFingerprint.values()).map((rec) => ({ ...rec }));
  }

  function buildDiagnosticReport(
    context?: Record<string, unknown>,
    logLimit = 50,
  ): SanitizedDiagnosticReport {
    return buildSanitizedDiagnosticReport({
      env: defaultEnv,
      generatedAt: now(),
      metrics: getMetricsSnapshot(),
      errors: getCapturedErrors(),
      recentLogs: getRecentLogs(logLimit),
      ...(context !== undefined ? { context } : {}),
    });
  }

  return {
    log,
    recordHttpRequest,
    recordDbOperation,
    recordOrionOperation,
    recordBackupResult,
    captureError,
    getMetricsSnapshot,
    getRecentLogs,
    getCapturedErrors,
    buildDiagnosticReport,
  };
}

export type ObservabilityEngine = ReturnType<typeof createObservabilityEngine>;
