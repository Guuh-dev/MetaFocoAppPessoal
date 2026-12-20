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

export interface EncryptedBackupEnvelope {
  encrypted: true;
  algorithm: 'AES-256-GCM';
  kdf: 'PBKDF2-SHA-256';
  iterations: number;
  saltBase64: string;
  ivBase64: string;
  ciphertextBase64: string;
}

const PBKDF2_ITERATIONS = 100_000;

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return globalThis.btoa(binary);
}

function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const binary = globalThis.atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function deriveAesKey(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
  usage: KeyUsage[],
): Promise<CryptoKey> {
  const subtle = globalThis.crypto.subtle;
  const keyMaterial = await subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    usage,
  );
}

export async function encryptBackupPayload<T>(
  payload: T,
  passphrase: string,
): Promise<EncryptedBackupEnvelope> {
  if (!passphrase || passphrase.length < 8) {
    throw new Error('Passphrase must be at least 8 characters long.');
  }
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
  const key = await deriveAesKey(passphrase, salt, PBKDF2_ITERATIONS, ['encrypt']);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const cipherBuf = await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  return {
    encrypted: true,
    algorithm: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA-256',
    iterations: PBKDF2_ITERATIONS,
    saltBase64: toBase64(salt),
    ivBase64: toBase64(iv),
    ciphertextBase64: toBase64(new Uint8Array(cipherBuf)),
  };
}

export async function decryptBackupPayload<T = unknown>(
  envelope: EncryptedBackupEnvelope,
  passphrase: string,
): Promise<T> {
  if (!envelope?.encrypted || envelope.algorithm !== 'AES-256-GCM') {
    throw new Error('Invalid encrypted backup envelope.');
  }
  const salt = fromBase64(envelope.saltBase64);
  const iv = fromBase64(envelope.ivBase64);
  const ciphertext = fromBase64(envelope.ciphertextBase64);
  const key = await deriveAesKey(passphrase, salt, envelope.iterations, ['decrypt']);
  const plainBuf = await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  return JSON.parse(new TextDecoder().decode(plainBuf)) as T;
}

export function restoreSelectedBackupDomains<T extends Record<string, unknown>>(
  currentState: T,
  backupState: Partial<T>,
  domains: readonly (keyof T)[],
): T {
  const next: T = { ...currentState };
  for (const domain of domains) {
    if (Object.prototype.hasOwnProperty.call(backupState, domain) && backupState[domain] !== undefined) {
      next[domain] = backupState[domain] as T[keyof T];
    }
  }
  return next;
}
