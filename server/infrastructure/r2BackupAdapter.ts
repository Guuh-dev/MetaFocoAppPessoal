/**
 * META 3.0 (P24) — Cloudflare R2 Encrypted Backup Adapter Contract.
 *
 * Guarantees:
 * - Zero third-party runtime dependencies (uses Node.js built-in `node:crypto`).
 * - Accepts ONLY already-encrypted AES-256-GCM envelopes (`META_ENCRYPTED_BACKUP_V2`).
 *   Never sends plaintext backups and never performs decryption on the storage adapter.
 * - Verifies SHA-256 checksums on upload, download, and explicit integrity checks
 *   using constant-time comparison.
 * - Tracks idempotency keys, retry metadata, and per-account manifest entries.
 * - Provides deterministic retention pruning (preserving recent `pre_restore` snapshots).
 * - Reports an honest `unavailable` state when R2 credentials are absent.
 *   Never enables billing, never creates buckets, and never logs credentials.
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import {
  createS3R2Backend,
  R2_GENERIC_TOKEN_REJECTED_REASON,
} from './r2S3Transport';

export const R2_BACKUP_FORMAT = 'META_ENCRYPTED_BACKUP_V2' as const;
export const R2_REQUIRED_ALGORITHM = 'AES-256-GCM' as const;
export const R2_MANIFEST_SCHEMA_VERSION = 1 as const;

export type R2AdapterStatusState = 'ready' | 'unavailable';

export type R2BackupKind = 'manual' | 'auto' | 'pre_restore';

export interface R2EncryptedEnvelopeContract {
  format: typeof R2_BACKUP_FORMAT;
  schemaVersion: number;
  backupId: string;
  accountId: string;
  label?: string;
  kind?: R2BackupKind;
  createdAtIso: string;
  appVersion?: string;
  domains?: string[];
  algorithm: typeof R2_REQUIRED_ALGORITHM;
  ivBase64: string;
  ciphertextBase64: string;
  outerSha256: string;
  plaintextByteSize?: number;
  [key: string]: unknown;
}

export interface R2CredentialsConfig {
  accountId: string;
  bucket: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  apiToken?: string;
  endpoint?: string;
}

export interface R2AdapterStatus {
  state: R2AdapterStatusState;
  provider: 'cloudflare_r2';
  bucket: string | null;
  transport: 's3' | 'memory' | 'none';
  hasRemoteS3Transport: boolean;
  reason?: string;
  billingAutoEnable: false;
  plaintextAllowed: false;
}

export interface R2StoredObject {
  key: string;
  body: string;
  metadata: Record<string, string>;
  updatedAtIso: string;
}

export interface R2ObjectSummary {
  key: string;
  byteSize: number;
  updatedAtIso: string;
}

/**
 * Pluggable S3/R2-compatible object storage backend contract.
 * In production, wire an S3/R2 HTTP signer once owner explicitly provisions R2.
 * In tests and local verification, use `createInMemoryR2Backend()`.
 */
export interface R2ObjectStorageBackend {
  readonly transport?: 's3' | 'memory';
  putObject(
    key: string,
    body: string,
    metadata: Record<string, string>,
  ): Promise<void>;
  getObject(key: string): Promise<R2StoredObject | null>;
  deleteObject(key: string): Promise<boolean>;
  listObjects(prefix: string): Promise<R2ObjectSummary[]>;
}

export interface R2ManifestEntry {
  backupId: string;
  accountId: string;
  objectKey: string;
  kind: R2BackupKind;
  label: string;
  createdAtIso: string;
  uploadedAtIso: string;
  byteSize: number;
  objectSha256: string;
  outerSha256: string;
  algorithm: typeof R2_REQUIRED_ALGORITHM;
  format: typeof R2_BACKUP_FORMAT;
  idempotencyKey: string;
  retryAttempts: number;
}

export interface R2BackupManifest {
  schemaVersion: typeof R2_MANIFEST_SCHEMA_VERSION;
  accountId: string;
  updatedAtIso: string;
  entries: R2ManifestEntry[];
}

export interface R2RetryPolicy {
  maxAttempts?: number;
  baseDelayMs?: number;
}

export interface R2UploadOptions {
  idempotencyKey?: string;
  nowIso?: string;
  retryPolicy?: R2RetryPolicy;
}

export type R2ErrorCode =
  | 'UNAVAILABLE'
  | 'INVALID_ENVELOPE'
  | 'PLAINTEXT_REJECTED'
  | 'CHECKSUM_MISMATCH'
  | 'ACCOUNT_MISMATCH'
  | 'NOT_FOUND'
  | 'STORAGE_ERROR';

export interface R2UploadResult {
  ok: boolean;
  status: 'uploaded' | 'idempotent_replay' | 'unavailable' | 'rejected' | 'error';
  code?: R2ErrorCode;
  reason?: string;
  objectKey?: string;
  objectSha256?: string;
  idempotencyKey?: string;
  attempts: number;
  retryable: boolean;
  manifestEntry?: R2ManifestEntry;
}

export interface R2DownloadResult {
  ok: boolean;
  status: 'verified' | 'unavailable' | 'not_found' | 'tampered' | 'error';
  code?: R2ErrorCode;
  reason?: string;
  envelope?: R2EncryptedEnvelopeContract;
  objectKey?: string;
  expectedSha256?: string;
  actualSha256?: string;
}

export interface R2IntegrityResult {
  ok: boolean;
  status: 'verified' | 'unavailable' | 'not_found' | 'tampered' | 'error';
  code?: R2ErrorCode;
  reason?: string;
  expectedSha256?: string;
  actualSha256?: string;
}

export interface R2ManifestResult {
  ok: boolean;
  status: 'ready' | 'unavailable' | 'error';
  code?: R2ErrorCode;
  reason?: string;
  manifest?: R2BackupManifest;
}

export interface R2RetentionPolicy {
  maxSnapshots?: number;
  maxAgeDays?: number;
  minKeepPreRestore?: number;
  nowIso?: string;
}

export interface R2RetentionPlan {
  keep: R2ManifestEntry[];
  prune: R2ManifestEntry[];
}

export interface R2PruneResult {
  ok: boolean;
  status: 'pruned' | 'unavailable' | 'error';
  code?: R2ErrorCode;
  reason?: string;
  keptCount: number;
  prunedCount: number;
  prunedIds: string[];
}

const SAFE_SEGMENT_RE = /^[A-Za-z0-9._-]{1,128}$/;

function assertSafeSegment(value: string, fieldName: string): string {
  const trimmed = value.trim();
  if (!trimmed || !SAFE_SEGMENT_RE.test(trimmed) || trimmed.includes('..')) {
    throw new Error(`Invalid ${fieldName} for R2 object key`);
  }
  return trimmed;
}

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

export function constantTimeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a.toLowerCase(), 'utf8');
  const bufB = Buffer.from(b.toLowerCase(), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function buildR2BackupObjectKey(accountId: string, backupId: string): string {
  const safeAccount = assertSafeSegment(accountId, 'accountId');
  const safeBackup = assertSafeSegment(backupId, 'backupId');
  return `accounts/${safeAccount}/backups/${safeBackup}.metabackup.json`;
}

export function buildR2ManifestObjectKey(accountId: string): string {
  const safeAccount = assertSafeSegment(accountId, 'accountId');
  return `accounts/${safeAccount}/manifest.json`;
}

/**
 * Resolves Cloudflare R2 configuration strictly from environment variables.
 * Returns `null` when required credentials are missing so the adapter reports
 * an honest `unavailable` state without enabling billing or throwing at boot.
 */
export function resolveR2ConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): { config: R2CredentialsConfig | null; missing: string[] } {
  const accountId = env.CLOUDFLARE_R2_ACCOUNT_ID?.trim() || '';
  const bucket = env.CLOUDFLARE_R2_BUCKET?.trim() || '';
  const accessKeyId = env.CLOUDFLARE_R2_ACCESS_KEY_ID?.trim() || '';
  const secretAccessKey = env.CLOUDFLARE_R2_SECRET_ACCESS_KEY?.trim() || '';
  const apiToken = env.CLOUDFLARE_R2_API_TOKEN?.trim() || '';
  const endpoint = env.CLOUDFLARE_R2_ENDPOINT?.trim() || undefined;

  const missing: string[] = [];
  if (!accountId) missing.push('CLOUDFLARE_R2_ACCOUNT_ID');
  if (!bucket) missing.push('CLOUDFLARE_R2_BUCKET');
  const hasS3Pair = Boolean(accessKeyId && secretAccessKey);
  const hasToken = Boolean(apiToken);
  if (!hasS3Pair && !hasToken) {
    missing.push('CLOUDFLARE_R2_API_TOKEN|CLOUDFLARE_R2_ACCESS_KEY_ID+CLOUDFLARE_R2_SECRET_ACCESS_KEY');
  }

  if (missing.length > 0) {
    return { config: null, missing };
  }

  return {
    config: {
      accountId,
      bucket,
      ...(accessKeyId ? { accessKeyId } : {}),
      ...(secretAccessKey ? { secretAccessKey } : {}),
      ...(apiToken ? { apiToken } : {}),
      ...(endpoint ? { endpoint } : {}),
    },
    missing: [],
  };
}

/**
 * Strictly validates that an input object is an already-encrypted AES-256-GCM
 * `META_ENCRYPTED_BACKUP_V2` envelope. Rejects plaintext snapshots.
 */
export function validateEncryptedEnvelopeContract(
  input: unknown,
):
  | { ok: true; envelope: R2EncryptedEnvelopeContract }
  | { ok: false; code: 'PLAINTEXT_REJECTED' | 'INVALID_ENVELOPE'; reason: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {
      ok: false,
      code: 'INVALID_ENVELOPE',
      reason: 'Backup payload must be a JSON object',
    };
  }

  const obj = input as Record<string, unknown>;

  if ('appState' in obj || 'orionMemories' in obj || 'automationRules' in obj) {
    return {
      ok: false,
      code: 'PLAINTEXT_REJECTED',
      reason: 'Plaintext backup payloads are strictly forbidden on R2 storage',
    };
  }

  if (obj.format !== R2_BACKUP_FORMAT) {
    return {
      ok: false,
      code: 'PLAINTEXT_REJECTED',
      reason: `Expected encrypted format ${R2_BACKUP_FORMAT}`,
    };
  }

  if (obj.algorithm !== R2_REQUIRED_ALGORITHM) {
    return {
      ok: false,
      code: 'PLAINTEXT_REJECTED',
      reason: `Expected encryption algorithm ${R2_REQUIRED_ALGORITHM}`,
    };
  }

  const requiredStrings = [
    'backupId',
    'accountId',
    'createdAtIso',
    'ivBase64',
    'ciphertextBase64',
    'outerSha256',
  ] as const;

  for (const field of requiredStrings) {
    const val = obj[field];
    if (typeof val !== 'string' || val.trim().length === 0) {
      return {
        ok: false,
        code: 'INVALID_ENVELOPE',
        reason: `Missing required encrypted envelope field: ${field}`,
      };
    }
  }

  try {
    assertSafeSegment(obj.accountId as string, 'accountId');
    assertSafeSegment(obj.backupId as string, 'backupId');
  } catch (err) {
    return {
      ok: false,
      code: 'INVALID_ENVELOPE',
      reason: err instanceof Error ? err.message : 'Invalid envelope identifier',
    };
  }

  return {
    ok: true,
    envelope: obj as unknown as R2EncryptedEnvelopeContract,
  };
}

/**
 * Pure retention policy planner for encrypted backup manifests.
 * - Drops snapshots older than `maxAgeDays` (except protected `pre_restore` snapshots).
 * - Always preserves up to `minKeepPreRestore` newest `pre_restore` snapshots.
 * - Caps total retained snapshots at `maxSnapshots`.
 */
export function applyRetentionPolicy(
  entries: readonly R2ManifestEntry[],
  policy: R2RetentionPolicy = {},
): R2RetentionPlan {
  const maxSnapshots = Math.max(1, policy.maxSnapshots ?? 10);
  const maxAgeDays = Math.max(1, policy.maxAgeDays ?? 90);
  const minKeepPreRestore = Math.max(0, policy.minKeepPreRestore ?? 2);
  const nowMs = Date.parse(policy.nowIso ?? new Date().toISOString());
  const maxAgeMs = maxAgeDays * 24 * 60 * 60 * 1000;

  const sorted = [...entries].sort((a, b) => {
    const tA = Date.parse(a.createdAtIso) || 0;
    const tB = Date.parse(b.createdAtIso) || 0;
    if (tB !== tA) return tB - tA;
    return b.backupId.localeCompare(a.backupId);
  });

  const protectedIds = new Set<string>();
  let preRestoreKept = 0;
  for (const entry of sorted) {
    if (entry.kind === 'pre_restore' && preRestoreKept < minKeepPreRestore) {
      protectedIds.add(entry.backupId);
      preRestoreKept += 1;
    }
  }

  const keep: R2ManifestEntry[] = [];
  const prune: R2ManifestEntry[] = [];

  for (const entry of sorted) {
    if (protectedIds.has(entry.backupId)) {
      keep.push(entry);
    }
  }

  for (const entry of sorted) {
    if (protectedIds.has(entry.backupId)) continue;
    const createdMs = Date.parse(entry.createdAtIso);
    const isExpired =
      Number.isFinite(nowMs) &&
      Number.isFinite(createdMs) &&
      nowMs - createdMs > maxAgeMs;

    if (isExpired || keep.length >= maxSnapshots) {
      prune.push(entry);
    } else {
      keep.push(entry);
    }
  }

  keep.sort((a, b) => {
    const tA = Date.parse(a.createdAtIso) || 0;
    const tB = Date.parse(b.createdAtIso) || 0;
    if (tB !== tA) return tB - tA;
    return b.backupId.localeCompare(a.backupId);
  });

  return { keep, prune };
}

/**
 * Deterministic in-memory R2 object storage backend for unit tests and local
 * contract verification without network calls or paid cloud provisioning.
 */
export function createInMemoryR2Backend(options?: {
  nowIso?: () => string;
}): R2ObjectStorageBackend & {
  /** Direct mutation helper for tamper tests */
  _rawOverwriteForTest(key: string, body: string): void;
  _count(): number;
} {
  const store = new Map<string, R2StoredObject>();
  const nowIso = options?.nowIso ?? (() => new Date().toISOString());

  return {
    transport: 'memory',
    async putObject(key, body, metadata) {
      store.set(key, {
        key,
        body,
        metadata: { ...metadata },
        updatedAtIso: nowIso(),
      });
    },
    async getObject(key) {
      const item = store.get(key);
      if (!item) return null;
      return {
        ...item,
        metadata: { ...item.metadata },
      };
    },
    async deleteObject(key) {
      return store.delete(key);
    },
    async listObjects(prefix) {
      const out: R2ObjectSummary[] = [];
      for (const [key, item] of store.entries()) {
        if (key.startsWith(prefix)) {
          out.push({
            key,
            byteSize: Buffer.byteLength(item.body, 'utf8'),
            updatedAtIso: item.updatedAtIso,
          });
        }
      }
      return out.sort((a, b) => a.key.localeCompare(b.key));
    },
    _rawOverwriteForTest(key, body) {
      const existing = store.get(key);
      store.set(key, {
        key,
        body,
        metadata: existing ? { ...existing.metadata } : {},
        updatedAtIso: nowIso(),
      });
    },
    _count() {
      return store.size;
    },
  };
}

export interface R2BackupAdapterOptions {
  config: R2CredentialsConfig | null;
  backend: R2ObjectStorageBackend | null;
  unavailableReason?: string;
}

export class R2BackupAdapter {
  private readonly config: R2CredentialsConfig | null;
  private readonly backend: R2ObjectStorageBackend | null;
  private readonly unavailableReason?: string;

  constructor(options: R2BackupAdapterOptions) {
    this.config = options.config;
    this.backend = options.backend;
    this.unavailableReason = options.unavailableReason;
  }

  public getStatus(): R2AdapterStatus {
    if (!this.config || !this.backend) {
      return {
        state: 'unavailable',
        provider: 'cloudflare_r2',
        bucket: null,
        transport: 'none',
        hasRemoteS3Transport: false,
        reason:
          this.unavailableReason ??
          'Cloudflare R2 credentials not configured; billing is disabled and remote backup upload is unavailable',
        billingAutoEnable: false,
        plaintextAllowed: false,
      };
    }

    const transport: 's3' | 'memory' = this.backend.transport === 's3' ? 's3' : 'memory';
    return {
      state: 'ready',
      provider: 'cloudflare_r2',
      bucket: this.config.bucket,
      transport,
      hasRemoteS3Transport: transport === 's3',
      billingAutoEnable: false,
      plaintextAllowed: false,
    };
  }

  private isAvailable(): boolean {
    return Boolean(this.config && this.backend);
  }

  private async readManifestInternal(accountId: string): Promise<R2BackupManifest> {
    const manifestKey = buildR2ManifestObjectKey(accountId);
    const stored = await this.backend!.getObject(manifestKey);
    if (!stored) {
      return {
        schemaVersion: R2_MANIFEST_SCHEMA_VERSION,
        accountId,
        updatedAtIso: new Date().toISOString(),
        entries: [],
      };
    }
    const parsed = JSON.parse(stored.body) as R2BackupManifest;
    return {
      schemaVersion: R2_MANIFEST_SCHEMA_VERSION,
      accountId,
      updatedAtIso: parsed.updatedAtIso || stored.updatedAtIso,
      entries: Array.isArray(parsed.entries) ? parsed.entries : [],
    };
  }

  private async writeManifestInternal(manifest: R2BackupManifest): Promise<void> {
    const manifestKey = buildR2ManifestObjectKey(manifest.accountId);
    const body = JSON.stringify(manifest, null, 2);
    await this.backend!.putObject(manifestKey, body, {
      'x-meta-manifest-version': String(R2_MANIFEST_SCHEMA_VERSION),
      'x-meta-sha256': sha256Hex(body),
    });
  }

  public async uploadEncryptedBackup(
    envelopeInput: unknown,
    options: R2UploadOptions = {},
  ): Promise<R2UploadResult> {
    if (!this.isAvailable()) {
      return {
        ok: false,
        status: 'unavailable',
        code: 'UNAVAILABLE',
        reason: this.getStatus().reason,
        attempts: 0,
        retryable: false,
      };
    }

    const validation = validateEncryptedEnvelopeContract(envelopeInput);
    if (!validation.ok) {
      return {
        ok: false,
        status: 'rejected',
        code: validation.code,
        reason: validation.reason,
        attempts: 0,
        retryable: false,
      };
    }

    const envelope = validation.envelope;
    const serialized = JSON.stringify(envelope);
    const objectSha256 = sha256Hex(serialized);
    const byteSize = Buffer.byteLength(serialized, 'utf8');
    const objectKey = buildR2BackupObjectKey(envelope.accountId, envelope.backupId);
    const idempotencyKey =
      options.idempotencyKey?.trim() ||
      `${envelope.accountId}:${envelope.backupId}:${objectSha256}`;
    const uploadedAtIso = options.nowIso ?? new Date().toISOString();

    const maxAttempts = Math.max(1, options.retryPolicy?.maxAttempts ?? 3);

    try {
      const manifest = await this.readManifestInternal(envelope.accountId);
      const existingByIdempotency = manifest.entries.find(
        (entry) =>
          entry.idempotencyKey === idempotencyKey &&
          constantTimeHexEqual(entry.objectSha256, objectSha256),
      );
      if (existingByIdempotency) {
        return {
          ok: true,
          status: 'idempotent_replay',
          objectKey: existingByIdempotency.objectKey,
          objectSha256: existingByIdempotency.objectSha256,
          idempotencyKey,
          attempts: 0,
          retryable: false,
          manifestEntry: existingByIdempotency,
        };
      }

      let lastErr: unknown = null;
      let attempts = 0;
      for (let i = 1; i <= maxAttempts; i += 1) {
        attempts = i;
        try {
          await this.backend!.putObject(objectKey, serialized, {
            'x-meta-format': R2_BACKUP_FORMAT,
            'x-meta-algorithm': R2_REQUIRED_ALGORITHM,
            'x-meta-sha256': objectSha256,
            'x-meta-outer-sha256': envelope.outerSha256,
            'x-meta-idempotency-key': idempotencyKey,
          });
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
        }
      }

      if (lastErr) {
        return {
          ok: false,
          status: 'error',
          code: 'STORAGE_ERROR',
          reason: lastErr instanceof Error ? lastErr.message : 'R2 upload failed',
          objectKey,
          idempotencyKey,
          attempts,
          retryable: true,
        };
      }

      const entry: R2ManifestEntry = {
        backupId: envelope.backupId,
        accountId: envelope.accountId,
        objectKey,
        kind: envelope.kind ?? 'manual',
        label: envelope.label ?? '',
        createdAtIso: envelope.createdAtIso,
        uploadedAtIso,
        byteSize,
        objectSha256,
        outerSha256: envelope.outerSha256,
        algorithm: R2_REQUIRED_ALGORITHM,
        format: R2_BACKUP_FORMAT,
        idempotencyKey,
        retryAttempts: attempts,
      };

      const filtered = manifest.entries.filter((e) => e.backupId !== envelope.backupId);
      const updatedManifest: R2BackupManifest = {
        schemaVersion: R2_MANIFEST_SCHEMA_VERSION,
        accountId: envelope.accountId,
        updatedAtIso: uploadedAtIso,
        entries: [entry, ...filtered].sort(
          (a, b) => (Date.parse(b.createdAtIso) || 0) - (Date.parse(a.createdAtIso) || 0),
        ),
      };
      await this.writeManifestInternal(updatedManifest);

      return {
        ok: true,
        status: 'uploaded',
        objectKey,
        objectSha256,
        idempotencyKey,
        attempts,
        retryable: false,
        manifestEntry: entry,
      };
    } catch (err) {
      return {
        ok: false,
        status: 'error',
        code: 'STORAGE_ERROR',
        reason: err instanceof Error ? err.message : 'R2 manifest update failed',
        objectKey,
        idempotencyKey,
        attempts: 1,
        retryable: true,
      };
    }
  }

  public async getManifest(accountId: string): Promise<R2ManifestResult> {
    if (!this.isAvailable()) {
      return {
        ok: false,
        status: 'unavailable',
        code: 'UNAVAILABLE',
        reason: this.getStatus().reason,
      };
    }
    try {
      const manifest = await this.readManifestInternal(accountId);
      return {
        ok: true,
        status: 'ready',
        manifest,
      };
    } catch (err) {
      return {
        ok: false,
        status: 'error',
        code: 'STORAGE_ERROR',
        reason: err instanceof Error ? err.message : 'Failed to read R2 manifest',
      };
    }
  }

  public async downloadEncryptedBackup(
    accountId: string,
    backupId: string,
  ): Promise<R2DownloadResult> {
    if (!this.isAvailable()) {
      return {
        ok: false,
        status: 'unavailable',
        code: 'UNAVAILABLE',
        reason: this.getStatus().reason,
      };
    }

    try {
      const objectKey = buildR2BackupObjectKey(accountId, backupId);
      const manifest = await this.readManifestInternal(accountId);
      const entry = manifest.entries.find((e) => e.backupId === backupId);
      const stored = await this.backend!.getObject(objectKey);

      if (!stored || !entry) {
        return {
          ok: false,
          status: 'not_found',
          code: 'NOT_FOUND',
          reason: `Backup ${backupId} not found for account ${accountId}`,
          objectKey,
        };
      }

      const actualSha256 = sha256Hex(stored.body);
      if (!constantTimeHexEqual(actualSha256, entry.objectSha256)) {
        return {
          ok: false,
          status: 'tampered',
          code: 'CHECKSUM_MISMATCH',
          reason: 'SHA-256 checksum mismatch between stored object and manifest',
          objectKey,
          expectedSha256: entry.objectSha256,
          actualSha256,
        };
      }

      const parsed = JSON.parse(stored.body) as unknown;
      const validation = validateEncryptedEnvelopeContract(parsed);
      if (!validation.ok) {
        return {
          ok: false,
          status: 'tampered',
          code: validation.code,
          reason: validation.reason,
          objectKey,
          expectedSha256: entry.objectSha256,
          actualSha256,
        };
      }

      if (
        validation.envelope.accountId !== accountId ||
        validation.envelope.backupId !== backupId
      ) {
        return {
          ok: false,
          status: 'tampered',
          code: 'ACCOUNT_MISMATCH',
          reason: 'Envelope accountId or backupId does not match requested key',
          objectKey,
          expectedSha256: entry.objectSha256,
          actualSha256,
        };
      }

      return {
        ok: true,
        status: 'verified',
        envelope: validation.envelope,
        objectKey,
        expectedSha256: entry.objectSha256,
        actualSha256,
      };
    } catch (err) {
      return {
        ok: false,
        status: 'error',
        code: 'STORAGE_ERROR',
        reason: err instanceof Error ? err.message : 'R2 download failed',
      };
    }
  }

  public async deleteEncryptedBackup(
    accountId: string,
    backupId: string,
  ): Promise<{
    ok: boolean;
    status: 'deleted' | 'not_found' | 'unavailable' | 'error';
    code?: R2ErrorCode;
    reason?: string;
    objectKey?: string;
  }> {
    if (!this.isAvailable()) {
      return {
        ok: false,
        status: 'unavailable',
        code: 'UNAVAILABLE',
        reason: this.getStatus().reason,
      };
    }
    try {
      const objectKey = buildR2BackupObjectKey(accountId, backupId);
      const manifest = await this.readManifestInternal(accountId);
      const exists = manifest.entries.some((e) => e.backupId === backupId);
      const deletedObj = await this.backend!.deleteObject(objectKey);
      if (!exists && !deletedObj) {
        return {
          ok: false,
          status: 'not_found',
          code: 'NOT_FOUND',
          reason: `Backup ${backupId} not found for account ${accountId}`,
          objectKey,
        };
      }
      if (exists) {
        await this.writeManifestInternal({
          schemaVersion: R2_MANIFEST_SCHEMA_VERSION,
          accountId,
          updatedAtIso: new Date().toISOString(),
          entries: manifest.entries.filter((e) => e.backupId !== backupId),
        });
      }
      return { ok: true, status: 'deleted', objectKey };
    } catch (err) {
      return {
        ok: false,
        status: 'error',
        code: 'STORAGE_ERROR',
        reason: err instanceof Error ? err.message : 'R2 delete failed',
      };
    }
  }

  public async verifyObjectIntegrity(
    accountId: string,
    backupId: string,
  ): Promise<R2IntegrityResult> {
    const res = await this.downloadEncryptedBackup(accountId, backupId);
    if (res.ok) {
      return {
        ok: true,
        status: 'verified',
        expectedSha256: res.expectedSha256,
        actualSha256: res.actualSha256,
      };
    }
    return {
      ok: false,
      status: res.status,
      code: res.code,
      reason: res.reason,
      expectedSha256: res.expectedSha256,
      actualSha256: res.actualSha256,
    };
  }

  public async pruneRetention(
    accountId: string,
    policy: R2RetentionPolicy = {},
  ): Promise<R2PruneResult> {
    if (!this.isAvailable()) {
      return {
        ok: false,
        status: 'unavailable',
        code: 'UNAVAILABLE',
        reason: this.getStatus().reason,
        keptCount: 0,
        prunedCount: 0,
        prunedIds: [],
      };
    }

    try {
      const manifest = await this.readManifestInternal(accountId);
      const { keep, prune } = applyRetentionPolicy(manifest.entries, policy);

      const prunedIds: string[] = [];
      for (const entry of prune) {
        await this.backend!.deleteObject(entry.objectKey);
        prunedIds.push(entry.backupId);
      }

      if (prunedIds.length > 0) {
        await this.writeManifestInternal({
          schemaVersion: R2_MANIFEST_SCHEMA_VERSION,
          accountId,
          updatedAtIso: policy.nowIso ?? new Date().toISOString(),
          entries: keep,
        });
      }

      return {
        ok: true,
        status: 'pruned',
        keptCount: keep.length,
        prunedCount: prunedIds.length,
        prunedIds,
      };
    } catch (err) {
      return {
        ok: false,
        status: 'error',
        code: 'STORAGE_ERROR',
        reason: err instanceof Error ? err.message : 'R2 retention pruning failed',
        keptCount: 0,
        prunedCount: 0,
        prunedIds: [],
      };
    }
  }
}

/**
 * Creates an `R2BackupAdapter` from environment variables.
 * When R2 credentials are absent (default zero-cost setup), returns an adapter
 * in honest `unavailable` state without enabling billing or throwing errors.
 */
export function createR2BackupAdapterFromEnv(
  env: Record<string, string | undefined> = process.env,
  backend: R2ObjectStorageBackend | null = null,
): R2BackupAdapter {
  const { config, missing } = resolveR2ConfigFromEnv(env);
  if (!config) {
    return new R2BackupAdapter({
      config: null,
      backend: null,
      unavailableReason: `Cloudflare R2 unavailable: missing env vars (${missing.join(', ')}). Billing is not enabled.`,
    });
  }
  if (backend) {
    return new R2BackupAdapter({ config, backend });
  }
  const hasS3Pair = Boolean(config.accessKeyId?.trim() && config.secretAccessKey?.trim());
  if (!hasS3Pair) {
    return new R2BackupAdapter({
      config: null,
      backend: null,
      unavailableReason: config.apiToken?.trim()
        ? R2_GENERIC_TOKEN_REJECTED_REASON
        : 'CLOUDFLARE_R2_ACCESS_KEY_ID and CLOUDFLARE_R2_SECRET_ACCESS_KEY are required for S3-compatible R2 transport.',
    });
  }
  const s3Backend = createS3R2Backend(config);
  return new R2BackupAdapter({ config, backend: s3Backend });
}
