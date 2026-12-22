export type LogLevel = 'info' | 'warn' | 'error';

const SENSITIVE_KEY_RE =
  /^(authorization|api[-_]?key|meta[-_]?api[-_]?key|token|access[-_]?token|refresh[-_]?token|secret|password|passphrase|cookie|set-cookie|email|client[-_]?secret)$/i;

const SECRET_VALUE_RE =
  /(github_pat_[A-Za-z0-9_]+|ghp_[A-Za-z0-9]+|AIza[0-9A-Za-z_-]{20,}|meta_mcp_[A-Za-z0-9_-]{12,}|Bearer\s+[A-Za-z0-9._-]{12,})/g;

export function redactLogString(input: string): string {
  return input
    .replace(SECRET_VALUE_RE, '[REDACTED_SECRET]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]');
}

export function redactLogValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactLogString(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactLogString(value.message),
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => redactLogValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactLogValue(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

export function formatStructuredLog(
  level: LogLevel,
  event: string,
  meta?: Record<string, unknown>,
  nowIso: string = new Date().toISOString(),
): string {
  const entry = {
    ts: nowIso,
    level,
    event,
    ...(meta ? (redactLogValue(meta) as Record<string, unknown>) : {}),
  };
  return JSON.stringify(entry);
}
