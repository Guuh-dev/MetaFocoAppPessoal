import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import {
  R2_BACKUP_FORMAT,
  R2_REQUIRED_ALGORITHM,
  buildR2BackupObjectKey,
  createR2BackupAdapterFromEnv,
  sha256Hex,
  type R2EncryptedEnvelopeContract,
} from '../../server/infrastructure/r2BackupAdapter';
import {
  R2_GENERIC_TOKEN_REJECTED_REASON,
  createS3R2Backend,
} from '../../server/infrastructure/r2S3Transport';

interface MockStoredItem {
  body: Buffer;
  metadata: Record<string, string>;
  lastModified: Date;
  etag: string;
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function startMockS3Server(options?: { pageSize?: number; delayMs?: number }) {
  const store = new Map<string, MockStoredItem>();
  const pageSize = options?.pageSize ?? 2;
  const delayMs = options?.delayMs ?? 0;

  const server = http.createServer(async (req, res) => {
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const parts = url.pathname.split('/').filter(Boolean);
    const bucket = parts[0] || '';
    const key = parts.slice(1).map(decodeURIComponent).join('/');

    if (!bucket) {
      res.writeHead(400);
      res.end('Missing bucket');
      return;
    }

    const storeKey = `${bucket}/${key}`;

    // ListObjectsV2
    if (req.method === 'GET' && !key && url.searchParams.get('list-type') === '2') {
      const prefix = url.searchParams.get('prefix') || '';
      const token = url.searchParams.get('continuation-token') || '';
      const startIndex = token ? Number.parseInt(token, 10) || 0 : 0;

      const matching = [...store.entries()]
        .filter(([k]) => k.startsWith(`${bucket}/${prefix}`))
        .map(([k, v]) => ({ key: k.slice(bucket.length + 1), item: v }))
        .sort((a, b) => a.key.localeCompare(b.key));

      const page = matching.slice(startIndex, startIndex + pageSize);
      const nextIndex = startIndex + page.length;
      const isTruncated = nextIndex < matching.length;

      const contentsXml = page
        .map(
          ({ key: objKey, item }) =>
            `<Contents>` +
            `<Key>${escapeXml(objKey)}</Key>` +
            `<LastModified>${item.lastModified.toISOString()}</LastModified>` +
            `<ETag>${escapeXml(item.etag)}</ETag>` +
            `<Size>${item.body.byteLength}</Size>` +
            `</Contents>`,
        )
        .join('');

      const xml =
        `<?xml version="1.0" encoding="UTF-8"?>` +
        `<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">` +
        `<Name>${escapeXml(bucket)}</Name>` +
        `<Prefix>${escapeXml(prefix)}</Prefix>` +
        `<KeyCount>${page.length}</KeyCount>` +
        `<MaxKeys>${pageSize}</MaxKeys>` +
        `<IsTruncated>${isTruncated ? 'true' : 'false'}</IsTruncated>` +
        (isTruncated ? `<NextContinuationToken>${nextIndex}</NextContinuationToken>` : '') +
        contentsXml +
        `</ListBucketResult>`;

      res.writeHead(200, { 'Content-Type': 'application/xml' });
      res.end(xml);
      return;
    }

    if (req.method === 'PUT' && key) {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const body = Buffer.concat(chunks);
      const metadata: Record<string, string> = {};
      for (const [hKey, hVal] of Object.entries(req.headers)) {
        if (hKey.startsWith('x-amz-meta-') && typeof hVal === 'string') {
          metadata[hKey.slice('x-amz-meta-'.length)] = hVal;
        }
      }
      const etag = `"${sha256Hex(body.toString('utf8')).slice(0, 32)}"`;
      store.set(storeKey, {
        body,
        metadata,
        lastModified: new Date('2026-12-28T12:00:00.000Z'),
        etag,
      });
      res.writeHead(200, { ETag: etag });
      res.end();
      return;
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && key) {
      const item = store.get(storeKey);
      if (!item) {
        res.writeHead(404, { 'Content-Type': 'application/xml' });
        if (req.method === 'HEAD') {
          res.end();
        } else {
          res.end(
            `<?xml version="1.0" encoding="UTF-8"?><Error><Code>NoSuchKey</Code><Message>Not found</Message></Error>`,
          );
        }
        return;
      }
      const headers: Record<string, string> = {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': String(item.body.byteLength),
        'Last-Modified': item.lastModified.toUTCString(),
        ETag: item.etag,
      };
      for (const [mKey, mVal] of Object.entries(item.metadata)) {
        headers[`x-amz-meta-${mKey}`] = mVal;
      }
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : item.body);
      return;
    }

    if (req.method === 'DELETE' && key) {
      store.delete(storeKey);
      res.writeHead(204);
      res.end();
      return;
    }

    res.writeHead(405);
    res.end('Method not allowed');
  });

  return {
    server,
    store,
    async listen(): Promise<string> {
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      return `http://127.0.0.1:${addr.port}`;
    },
    async close(): Promise<void> {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    },
  };
}

function makeEnvelope(overrides?: Partial<R2EncryptedEnvelopeContract>): R2EncryptedEnvelopeContract {
  const ciphertextBase64 = 'ZW5jcnlwdGVkX3MyX3Rlc3RfZ2Nt';
  return {
    format: R2_BACKUP_FORMAT,
    schemaVersion: 2,
    backupId: 'bkp_s3_001',
    accountId: 'acc_s3_owner',
    label: 'S3 mock test',
    kind: 'manual',
    createdAtIso: '2026-12-28T10:00:00.000Z',
    appVersion: '3.0.0',
    algorithm: R2_REQUIRED_ALGORITHM,
    ivBase64: 'aXYxMmJ5dGVzMDAw',
    ciphertextBase64,
    outerSha256: sha256Hex(`${ciphertextBase64}:outer`),
    ...overrides,
  };
}

test('real @aws-sdk/client-s3 transport performs put/get/head/paginated-list/delete against local S3 mock', async () => {
  const mock = startMockS3Server({ pageSize: 2 });
  const endpoint = await mock.listen();
  const backend = createS3R2Backend({
    accountId: 'acct_test',
    bucket: 'meta-backups-local',
    accessKeyId: 'test-access-key',
    secretAccessKey: 'test-secret-key',
    endpoint,
  });

  try {
    assert.equal(backend.transport, 's3');
    assert.equal(backend.endpoint, endpoint);

    for (let i = 1; i <= 5; i += 1) {
      await backend.putObject(
        `accounts/a1/backups/b${i}.json`,
        JSON.stringify({ idx: i }),
        {
          'x-meta-seq': String(i),
          'x-meta-recovery-key': 'SHOULD_BE_STRIPPED',
        },
      );
    }

    const head = await backend.headObject('accounts/a1/backups/b1.json');
    assert.ok(head);
    assert.equal(head.metadata['x-meta-seq'], '1');
    assert.equal(head.metadata['x-meta-recovery-key'], undefined);
    assert.ok(head.byteSize > 0);
    assert.ok(head.etag);

    const fetched = await backend.getObject('accounts/a1/backups/b3.json');
    assert.ok(fetched);
    assert.equal(fetched.body, JSON.stringify({ idx: 3 }));
    assert.equal(fetched.metadata['x-meta-seq'], '3');
    assert.equal(fetched.metadata['x-meta-recovery-key'], undefined);

    const listed = await backend.listObjects('accounts/a1/backups/');
    assert.equal(listed.length, 5);
    assert.deepEqual(
      listed.map((o) => o.key),
      [
        'accounts/a1/backups/b1.json',
        'accounts/a1/backups/b2.json',
        'accounts/a1/backups/b3.json',
        'accounts/a1/backups/b4.json',
        'accounts/a1/backups/b5.json',
      ],
    );

    const deleted = await backend.deleteObject('accounts/a1/backups/b2.json');
    assert.equal(deleted, true);
    const missing = await backend.getObject('accounts/a1/backups/b2.json');
    assert.equal(missing, null);
    const missingHead = await backend.headObject('accounts/a1/backups/b2.json');
    assert.equal(missingHead, null);
  } finally {
    backend.destroy();
    await mock.close();
  }
});

test('createR2BackupAdapterFromEnv wires S3 backend for upload/idempotency/download/tamper rejection', async () => {
  const mock = startMockS3Server();
  const endpoint = await mock.listen();
  const adapter = createR2BackupAdapterFromEnv({
    CLOUDFLARE_R2_ACCOUNT_ID: 'acct_env',
    CLOUDFLARE_R2_BUCKET: 'meta-backups-env',
    CLOUDFLARE_R2_ACCESS_KEY_ID: 'env-key-id',
    CLOUDFLARE_R2_SECRET_ACCESS_KEY: 'env-secret',
    CLOUDFLARE_R2_ENDPOINT: endpoint,
  });

  try {
    const status = adapter.getStatus();
    assert.equal(status.state, 'ready');
    assert.equal(status.transport, 's3');
    assert.equal(status.hasRemoteS3Transport, true);
    assert.equal(status.bucket, 'meta-backups-env');

    const envPayload = makeEnvelope();
    const first = await adapter.uploadEncryptedBackup(envPayload, { idempotencyKey: 'idem_s3_1' });
    assert.equal(first.ok, true);
    assert.equal(first.status, 'uploaded');

    const replay = await adapter.uploadEncryptedBackup(envPayload, { idempotencyKey: 'idem_s3_1' });
    assert.equal(replay.ok, true);
    assert.equal(replay.status, 'idempotent_replay');

    const okDownload = await adapter.downloadEncryptedBackup(envPayload.accountId, envPayload.backupId);
    assert.equal(okDownload.ok, true);
    assert.equal(okDownload.status, 'verified');

    // Tamper stored object directly in mock bucket
    const objKey = buildR2BackupObjectKey(envPayload.accountId, envPayload.backupId);
    const item = mock.store.get(`meta-backups-env/${objKey}`);
    assert.ok(item);
    item.body = Buffer.from(JSON.stringify({ ...envPayload, ciphertextBase64: 'TAMPERED' }), 'utf8');

    const tampered = await adapter.downloadEncryptedBackup(envPayload.accountId, envPayload.backupId);
    assert.equal(tampered.ok, false);
    assert.equal(tampered.status, 'tampered');
    assert.equal(tampered.code, 'CHECKSUM_MISMATCH');
  } finally {
    await mock.close();
  }
});

test('rejects generic CLOUDFLARE_R2_API_TOKEN without S3 key pair', () => {
  const adapter = createR2BackupAdapterFromEnv({
    CLOUDFLARE_R2_ACCOUNT_ID: 'acct_token_only',
    CLOUDFLARE_R2_BUCKET: 'meta-backups',
    CLOUDFLARE_R2_API_TOKEN: 'generic-token-not-s3',
  });
  const status = adapter.getStatus();
  assert.equal(status.state, 'unavailable');
  assert.equal(status.transport, 'none');
  assert.equal(status.hasRemoteS3Transport, false);
  assert.equal(status.reason, R2_GENERIC_TOKEN_REJECTED_REASON);

  assert.throws(
    () =>
      createS3R2Backend({
        accountId: 'acct_token_only',
        bucket: 'meta-backups',
        apiToken: 'generic-token-not-s3',
      }),
    /generic API token is not accepted/,
  );
});

test('missing credentials report unavailable and S3 backend uses default Cloudflare R2 endpoint', () => {
  const adapter = createR2BackupAdapterFromEnv({});
  const status = adapter.getStatus();
  assert.equal(status.state, 'unavailable');
  assert.equal(status.transport, 'none');
  assert.equal(status.hasRemoteS3Transport, false);

  const backend = createS3R2Backend({
    accountId: 'cf123456',
    bucket: 'meta-prod-backups',
    accessKeyId: 'ak_test',
    secretAccessKey: 'sk_test',
  });
  try {
    assert.equal(backend.endpoint, 'https://cf123456.r2.cloudflarestorage.com');
  } finally {
    backend.destroy();
  }
});

test('aborts slow S3 requests when requestTimeoutMs elapses', async () => {
  const mock = startMockS3Server({ delayMs: 250 });
  const endpoint = await mock.listen();
  const backend = createS3R2Backend(
    {
      accountId: 'acct_timeout',
      bucket: 'meta-backups-timeout',
      accessKeyId: 'ak_timeout',
      secretAccessKey: 'sk_timeout',
      endpoint,
    },
    { requestTimeoutMs: 40 },
  );

  try {
    await assert.rejects(
      () => backend.getObject('accounts/a1/backups/slow.json'),
      (err: unknown) => err instanceof Error,
    );
  } finally {
    backend.destroy();
    await mock.close();
  }
});
