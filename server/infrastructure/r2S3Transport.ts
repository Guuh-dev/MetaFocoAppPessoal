/**
 * META 3.0 (P29) — Cloudflare R2 S3-compatible transport using official @aws-sdk/client-s3.
 *
 * Guarantees:
 * - Uses official `@aws-sdk/client-s3` configured for Cloudflare R2 (`region: 'auto'`,
 *   `forcePathStyle: true`, endpoint override for local S3-compatible test servers).
 * - Strictly requires `accountId`, `bucket`, `accessKeyId`, AND `secretAccessKey`.
 *   Generic `CLOUDFLARE_R2_API_TOKEN` values are explicitly rejected as S3 credentials.
 * - Applies per-request timeout via AbortController (default 15s) and propagates optional AbortSignal.
 * - Supports paginated `listObjects(prefix)` (`ContinuationToken` loop) and `headObject(key)`.
 * - Never logs secrets, credentials, or plaintext payloads; never transmits any recovery key.
 */

import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
import type {
  R2CredentialsConfig,
  R2ObjectStorageBackend,
  R2ObjectSummary,
  R2StoredObject,
} from './r2BackupAdapter';

export const R2_DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
export const R2_GENERIC_TOKEN_REJECTED_REASON =
  'CLOUDFLARE_R2_ACCESS_KEY_ID and CLOUDFLARE_R2_SECRET_ACCESS_KEY are required for S3-compatible R2 transport; generic API token is not accepted as S3 credentials.';

export interface R2S3TransportConfig extends R2CredentialsConfig {
  accessKeyId: string;
  secretAccessKey: string;
  requestTimeoutMs?: number;
}

export interface R2S3OperationOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface R2HeadObjectResult {
  key: string;
  byteSize: number;
  metadata: Record<string, string>;
  updatedAtIso: string;
  etag?: string;
}

export interface R2S3ObjectStorageBackend extends R2ObjectStorageBackend {
  readonly transport: 's3';
  readonly endpoint: string;
  readonly bucket: string;
  putObject(
    key: string,
    body: string,
    metadata: Record<string, string>,
    options?: R2S3OperationOptions,
  ): Promise<void>;
  getObject(key: string, options?: R2S3OperationOptions): Promise<R2StoredObject | null>;
  headObject(key: string, options?: R2S3OperationOptions): Promise<R2HeadObjectResult | null>;
  deleteObject(key: string, options?: R2S3OperationOptions): Promise<boolean>;
  listObjects(prefix: string, options?: R2S3OperationOptions): Promise<R2ObjectSummary[]>;
  destroy(): void;
}

export function validateR2S3Credentials(
  config: R2CredentialsConfig,
): { ok: true; validated: R2S3TransportConfig } | { ok: false; reason: string } {
  const accountId = (config.accountId || '').trim();
  const bucket = (config.bucket || '').trim();
  const accessKeyId = (config.accessKeyId || '').trim();
  const secretAccessKey = (config.secretAccessKey || '').trim();
  const apiToken = (config.apiToken || '').trim();
  const endpoint = config.endpoint?.trim() || undefined;

  if (!accountId) {
    return { ok: false, reason: 'CLOUDFLARE_R2_ACCOUNT_ID is required for S3-compatible R2 transport.' };
  }
  if (!bucket) {
    return { ok: false, reason: 'CLOUDFLARE_R2_BUCKET is required for S3-compatible R2 transport.' };
  }
  if (!accessKeyId || !secretAccessKey) {
    if (apiToken) {
      return { ok: false, reason: R2_GENERIC_TOKEN_REJECTED_REASON };
    }
    return {
      ok: false,
      reason:
        'CLOUDFLARE_R2_ACCESS_KEY_ID and CLOUDFLARE_R2_SECRET_ACCESS_KEY are required for S3-compatible R2 transport.',
    };
  }

  return {
    ok: true,
    validated: {
      accountId,
      bucket,
      accessKeyId,
      secretAccessKey,
      ...(endpoint ? { endpoint } : {}),
    },
  };
}

function resolveR2Endpoint(config: R2S3TransportConfig): string {
  const raw = config.endpoint?.trim();
  if (raw) {
    return raw.replace(/\/+$/, '');
  }
  return `https://${config.accountId}.r2.cloudflarestorage.com`;
}

function sanitizeMetadata(metadata: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [rawKey, rawValue] of Object.entries(metadata)) {
    const key = rawKey.trim().toLowerCase();
    if (!key) continue;
    // Never transmit any recovery key material in object metadata.
    if (/recovery[-_]?key/i.test(key)) continue;
    out[key] = String(rawValue);
  }
  return out;
}

function isNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as {
    name?: string;
    Code?: string;
    code?: string;
    $metadata?: { httpStatusCode?: number };
  };
  if (e.$metadata?.httpStatusCode === 404) return true;
  const name = e.name || e.Code || e.code || '';
  return name === 'NoSuchKey' || name === 'NotFound' || name === 'NoSuchBucket';
}

function withTimeoutSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const effectiveTimeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0
    ? timeoutMs
    : R2_DEFAULT_REQUEST_TIMEOUT_MS;

  const timer = setTimeout(() => {
    controller.abort(new Error(`R2 S3 request timed out after ${effectiveTimeoutMs}ms`));
  }, effectiveTimeoutMs);

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason ?? new Error('R2 S3 request aborted'));
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      controller.abort(externalSignal.reason ?? new Error('R2 S3 request aborted'));
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

async function readBodyAsUtf8(body: unknown): Promise<string> {
  if (!body) return '';
  if (typeof body === 'string') return body;
  if (
    typeof body === 'object' &&
    'transformToString' in body &&
    typeof (body as { transformToString?: unknown }).transformToString === 'function'
  ) {
    return (body as { transformToString(encoding: string): Promise<string> }).transformToString(
      'utf8',
    );
  }
  if (body instanceof Uint8Array || Buffer.isBuffer(body)) {
    return Buffer.from(body).toString('utf8');
  }
  const chunks: Buffer[] = [];
  for await (const chunk of body as AsyncIterable<Uint8Array | string>) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function createS3R2Backend(
  config: R2CredentialsConfig,
  options?: { requestTimeoutMs?: number; s3Client?: S3Client },
): R2S3ObjectStorageBackend {
  const validation = validateR2S3Credentials(config);
  if (!validation.ok) {
    throw new Error(validation.reason);
  }

  const cfg = validation.validated;
  const endpoint = resolveR2Endpoint(cfg);
  const defaultTimeoutMs = options?.requestTimeoutMs ?? R2_DEFAULT_REQUEST_TIMEOUT_MS;

  const clientConfig: S3ClientConfig = {
    region: 'auto',
    endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
    },
    maxAttempts: 1,
  };

  const client = options?.s3Client ?? new S3Client(clientConfig);

  return {
    transport: 's3',
    endpoint,
    bucket: cfg.bucket,

    async putObject(key, body, metadata, opOptions) {
      const { signal, cleanup } = withTimeoutSignal(
        opOptions?.timeoutMs ?? defaultTimeoutMs,
        opOptions?.signal,
      );
      try {
        await client.send(
          new PutObjectCommand({
            Bucket: cfg.bucket,
            Key: key,
            Body: body,
            ContentType: 'application/json; charset=utf-8',
            Metadata: sanitizeMetadata(metadata),
          }),
          { abortSignal: signal },
        );
      } finally {
        cleanup();
      }
    },

    async getObject(key, opOptions) {
      const { signal, cleanup } = withTimeoutSignal(
        opOptions?.timeoutMs ?? defaultTimeoutMs,
        opOptions?.signal,
      );
      try {
        const res = await client.send(
          new GetObjectCommand({
            Bucket: cfg.bucket,
            Key: key,
          }),
          { abortSignal: signal },
        );
        const body = await readBodyAsUtf8(res.Body);
        const metadata = res.Metadata ? sanitizeMetadata(res.Metadata) : {};
        return {
          key,
          body,
          metadata,
          updatedAtIso: res.LastModified?.toISOString() ?? new Date().toISOString(),
        };
      } catch (err) {
        if (isNotFoundError(err)) return null;
        throw err;
      } finally {
        cleanup();
      }
    },

    async headObject(key, opOptions) {
      const { signal, cleanup } = withTimeoutSignal(
        opOptions?.timeoutMs ?? defaultTimeoutMs,
        opOptions?.signal,
      );
      try {
        const res = await client.send(
          new HeadObjectCommand({
            Bucket: cfg.bucket,
            Key: key,
          }),
          { abortSignal: signal },
        );
        const metadata = res.Metadata ? sanitizeMetadata(res.Metadata) : {};
        return {
          key,
          byteSize: Number(res.ContentLength ?? 0),
          metadata,
          updatedAtIso: res.LastModified?.toISOString() ?? new Date().toISOString(),
          ...(res.ETag ? { etag: res.ETag } : {}),
        };
      } catch (err) {
        if (isNotFoundError(err)) return null;
        throw err;
      } finally {
        cleanup();
      }
    },

    async deleteObject(key, opOptions) {
      const { signal, cleanup } = withTimeoutSignal(
        opOptions?.timeoutMs ?? defaultTimeoutMs,
        opOptions?.signal,
      );
      try {
        await client.send(
          new DeleteObjectCommand({
            Bucket: cfg.bucket,
            Key: key,
          }),
          { abortSignal: signal },
        );
        return true;
      } catch (err) {
        if (isNotFoundError(err)) return false;
        throw err;
      } finally {
        cleanup();
      }
    },

    async listObjects(prefix, opOptions) {
      const results: R2ObjectSummary[] = [];
      let continuationToken: string | undefined;
      const seenTokens = new Set<string>();

      do {
        const { signal, cleanup } = withTimeoutSignal(
          opOptions?.timeoutMs ?? defaultTimeoutMs,
          opOptions?.signal,
        );
        try {
          const res = await client.send(
            new ListObjectsV2Command({
              Bucket: cfg.bucket,
              Prefix: prefix,
              ...(continuationToken ? { ContinuationToken: continuationToken } : {}),
            }),
            { abortSignal: signal },
          );
          for (const item of res.Contents ?? []) {
            if (!item.Key) continue;
            results.push({
              key: item.Key,
              byteSize: Number(item.Size ?? 0),
              updatedAtIso: item.LastModified?.toISOString() ?? new Date().toISOString(),
            });
          }
          const nextToken = res.IsTruncated ? res.NextContinuationToken : undefined;
          if (nextToken && seenTokens.has(nextToken)) {
            break;
          }
          if (nextToken) {
            seenTokens.add(nextToken);
          }
          continuationToken = nextToken;
        } finally {
          cleanup();
        }
      } while (continuationToken);

      return results.sort((a, b) => a.key.localeCompare(b.key));
    },

    destroy() {
      client.destroy();
    },
  };
}
