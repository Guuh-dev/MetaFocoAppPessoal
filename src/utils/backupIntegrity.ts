export const BACKUP_ENVELOPE_VERSION = 1 as const;

export interface BackupEnvelope<T = unknown> {
  schemaVersion: typeof BACKUP_ENVELOPE_VERSION;
  exportedAtIso: string;
  sha256: string;
  byteSize: number;
  payload: T;
}

export type VerifyBackupResult<T = unknown> =
  | { ok: true; payload: T; sha256: string; byteSize: number }
  | { ok: false; code: 'INVALID_FORMAT' | 'CHECKSUM_MISMATCH' | 'UNSUPPORTED_VERSION'; message: string };

function bytesToHex(bytes: ArrayBuffer): string {
  const arr = new Uint8Array(bytes);
  let hex = '';
  for (let i = 0; i < arr.length; i++) {
    hex += arr[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export async function sha256Utf8(text: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API (subtle.digest) is unavailable in this environment.');
  }
  const encoded = new TextEncoder().encode(text);
  const digest = await subtle.digest('SHA-256', encoded);
  return bytesToHex(digest);
}

export async function createBackupEnvelope<T>(
  payload: T,
  exportedAtIso: string = new Date().toISOString(),
): Promise<BackupEnvelope<T>> {
  const serialized = JSON.stringify(payload);
  const byteSize = new TextEncoder().encode(serialized).byteLength;
  const sha256 = await sha256Utf8(serialized);
  return {
    schemaVersion: BACKUP_ENVELOPE_VERSION,
    exportedAtIso,
    sha256,
    byteSize,
    payload,
  };
}

export async function verifyBackupEnvelope<T = unknown>(
  raw: unknown,
): Promise<VerifyBackupResult<T>> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, code: 'INVALID_FORMAT', message: 'Backup envelope must be a JSON object.' };
  }
  const env = raw as Partial<BackupEnvelope<T>>;
  if (env.schemaVersion !== BACKUP_ENVELOPE_VERSION) {
    return {
      ok: false,
      code: 'UNSUPPORTED_VERSION',
      message: `Unsupported backup schemaVersion: ${String(env.schemaVersion)}`,
    };
  }
  if (typeof env.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(env.sha256)) {
    return { ok: false, code: 'INVALID_FORMAT', message: 'Missing or invalid SHA-256 checksum.' };
  }
  if (!('payload' in env)) {
    return { ok: false, code: 'INVALID_FORMAT', message: 'Missing backup payload.' };
  }

  const serialized = JSON.stringify(env.payload);
  const byteSize = new TextEncoder().encode(serialized).byteLength;
  const actualSha = await sha256Utf8(serialized);
  if (actualSha.toLowerCase() !== env.sha256.toLowerCase()) {
    return {
      ok: false,
      code: 'CHECKSUM_MISMATCH',
      message: 'Backup integrity check failed: SHA-256 mismatch.',
    };
  }

  return {
    ok: true,
    payload: env.payload as T,
    sha256: actualSha,
    byteSize,
  };
}
