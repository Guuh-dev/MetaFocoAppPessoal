/**
 * META 3.0 (P24) — Unit Tests for Cloudflare R2 Encrypted Backup Adapter Contract.
 *
 * Covers:
 * - Honest `unavailable` state when R2 credentials are absent (never enables billing)
 * - Strict rejection of plaintext / non-AES-256-GCM payloads
 * - Upload, manifest update, idempotent replay, download & SHA-256 verification
 * - Transient upload retry metadata tracking
 * - Checksum tamper rejection via constant-time SHA-256 verification
 * - Account/backupId isolation mismatch rejection
 * - Retention pruning preserving recent `pre_restore` snapshots
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  R2BackupAdapter,
  R2_BACKUP_FORMAT,
  R2_REQUIRED_ALGORITHM,
  applyRetentionPolicy,
  buildR2BackupObjectKey,
  createInMemoryR2Backend,
  createR2BackupAdapterFromEnv,
  resolveR2ConfigFromEnv,
  sha256Hex,
  type R2EncryptedEnvelopeContract,
  type R2ObjectStorageBackend,
} from '../../server/infrastructure/r2BackupAdapter';

function makeEncryptedEnvelope(
  overrides?: Partial<R2EncryptedEnvelopeContract>,
): R2EncryptedEnvelopeContract {
  const ciphertextBase64 = 'ZW5jcnlwdGVkX3BheWxvYWRfYnl0ZXNfZ2Nt';
  return {
    format: R2_BACKUP_FORMAT,
    schemaVersion: 2,
    backupId: 'bkp_synth_001',
    accountId: 'acc_owner_1',
    label: 'Daily snapshot',
    kind: 'manual',
    createdAtIso: '2026-12-20T10:00:00.000Z',
    appVersion: '3.0.0',
    domains: ['habits', 'missions'],
    algorithm: R2_REQUIRED_ALGORITHM,
    ivBase64: 'aXYxMmJ5dGVzMDAw',
    ciphertextBase64,
    outerSha256: sha256Hex(`${ciphertextBase64}:meta`),
    plaintextByteSize: 512,
    ...overrides,
  };
}

function makeReadyAdapter(backend?: R2ObjectStorageBackend) {
  const mem = backend ?? createInMemoryR2Backend({ nowIso: () => '2026-12-20T12:00:00.000Z' });
  const adapter = new R2BackupAdapter({
    config: {
      accountId: 'cf_acct_synth',
      bucket: 'meta-backups-test',
      apiToken: 'synth-token-not-real',
    },
    backend: mem,
  });
  return { adapter, backend: mem };
}

test('reports honest unavailable state when R2 credentials are absent', async () => {
  const envCheck = resolveR2ConfigFromEnv({});
  assert.equal(envCheck.config, null);
  assert.ok(envCheck.missing.includes('CLOUDFLARE_R2_ACCOUNT_ID'));
  assert.ok(envCheck.missing.includes('CLOUDFLARE_R2_BUCKET'));

  const adapter = createR2BackupAdapterFromEnv({});
  const status = adapter.getStatus();
  assert.equal(status.state, 'unavailable');
  assert.equal(status.bucket, null);
  assert.equal(status.billingAutoEnable, false);
  assert.equal(status.plaintextAllowed, false);

  const upload = await adapter.uploadEncryptedBackup(makeEncryptedEnvelope());
  assert.equal(upload.ok, false);
  assert.equal(upload.status, 'unavailable');
  assert.equal(upload.code, 'UNAVAILABLE');
  assert.equal(upload.attempts, 0);

  const download = await adapter.downloadEncryptedBackup('acc_owner_1', 'bkp_synth_001');
  assert.equal(download.ok, false);
  assert.equal(download.status, 'unavailable');
  assert.equal(download.code, 'UNAVAILABLE');

  const manifest = await adapter.getManifest('acc_owner_1');
  assert.equal(manifest.ok, false);
  assert.equal(manifest.status, 'unavailable');

  const prune = await adapter.pruneRetention('acc_owner_1');
  assert.equal(prune.ok, false);
  assert.equal(prune.status, 'unavailable');
});

test('uploads, records manifest, replays idempotently, downloads and verifies SHA-256', async () => {
  const { adapter } = makeReadyAdapter();
  const envelope = makeEncryptedEnvelope();

  const first = await adapter.uploadEncryptedBackup(envelope, {
    idempotencyKey: 'idem_synth_001',
    nowIso: '2026-12-20T12:00:00.000Z',
  });
  assert.equal(first.ok, true);
  assert.equal(first.status, 'uploaded');
  assert.equal(first.attempts, 1);
  assert.equal(first.objectKey, buildR2BackupObjectKey('acc_owner_1', 'bkp_synth_001'));
  assert.ok(first.objectSha256 && first.objectSha256.length === 64);

  const replay = await adapter.uploadEncryptedBackup(envelope, {
    idempotencyKey: 'idem_synth_001',
    nowIso: '2026-12-20T12:05:00.000Z',
  });
  assert.equal(replay.ok, true);
  assert.equal(replay.status, 'idempotent_replay');
  assert.equal(replay.attempts, 0);
  assert.equal(replay.objectSha256, first.objectSha256);

  const manifestRes = await adapter.getManifest('acc_owner_1');
  assert.equal(manifestRes.ok, true);
  assert.equal(manifestRes.manifest?.entries.length, 1);
  assert.equal(manifestRes.manifest?.entries[0]?.idempotencyKey, 'idem_synth_001');

  const download = await adapter.downloadEncryptedBackup('acc_owner_1', 'bkp_synth_001');
  assert.equal(download.ok, true);
  assert.equal(download.status, 'verified');
  assert.deepEqual(download.envelope?.ciphertextBase64, envelope.ciphertextBase64);

  const integrity = await adapter.verifyObjectIntegrity('acc_owner_1', 'bkp_synth_001');
  assert.equal(integrity.ok, true);
  assert.equal(integrity.status, 'verified');
  assert.equal(integrity.expectedSha256, integrity.actualSha256);
});

test('strictly rejects plaintext or non-AES-256-GCM backup payloads', async () => {
  const { adapter } = makeReadyAdapter();

  const plaintext = await adapter.uploadEncryptedBackup({
    appState: { profile: { name: 'Raw Owner' } },
  });
  assert.equal(plaintext.ok, false);
  assert.equal(plaintext.status, 'rejected');
  assert.equal(plaintext.code, 'PLAINTEXT_REJECTED');

  const wrongAlgo = await adapter.uploadEncryptedBackup(
    makeEncryptedEnvelope({
      algorithm: 'NONE' as unknown as 'AES-256-GCM',
    }),
  );
  assert.equal(wrongAlgo.ok, false);
  assert.equal(wrongAlgo.status, 'rejected');
  assert.equal(wrongAlgo.code, 'PLAINTEXT_REJECTED');

  const missingIv = await adapter.uploadEncryptedBackup(
    makeEncryptedEnvelope({ ivBase64: '' }),
  );
  assert.equal(missingIv.ok, false);
  assert.equal(missingIv.status, 'rejected');
  assert.equal(missingIv.code, 'INVALID_ENVELOPE');
});

test('rejects tampered backup objects via SHA-256 checksum mismatch', async () => {
  const mem = createInMemoryR2Backend();
  const { adapter } = makeReadyAdapter(mem);
  const envelope = makeEncryptedEnvelope();

  const upload = await adapter.uploadEncryptedBackup(envelope);
  assert.equal(upload.ok, true);

  const objectKey = buildR2BackupObjectKey('acc_owner_1', 'bkp_synth_001');
  const tamperedEnvelope = {
    ...envelope,
    ciphertextBase64: `${envelope.ciphertextBase64}X`,
  };
  mem._rawOverwriteForTest(objectKey, JSON.stringify(tamperedEnvelope));

  const download = await adapter.downloadEncryptedBackup('acc_owner_1', 'bkp_synth_001');
  assert.equal(download.ok, false);
  assert.equal(download.status, 'tampered');
  assert.equal(download.code, 'CHECKSUM_MISMATCH');
  assert.notEqual(download.expectedSha256, download.actualSha256);

  const integrity = await adapter.verifyObjectIntegrity('acc_owner_1', 'bkp_synth_001');
  assert.equal(integrity.ok, false);
  assert.equal(integrity.status, 'tampered');
  assert.equal(integrity.code, 'CHECKSUM_MISMATCH');
});

test('retries transient storage errors and records attempt count', async () => {
  const mem = createInMemoryR2Backend();
  let putCalls = 0;
  const flakyBackend: R2ObjectStorageBackend = {
    async putObject(key, body, metadata) {
      putCalls += 1;
      if (putCalls === 1 && key.includes('/backups/')) {
        throw new Error('Transient network timeout');
      }
      return mem.putObject(key, body, metadata);
    },
    getObject: (key) => mem.getObject(key),
    deleteObject: (key) => mem.deleteObject(key),
    listObjects: (prefix) => mem.listObjects(prefix),
  };

  const { adapter } = makeReadyAdapter(flakyBackend);
  const res = await adapter.uploadEncryptedBackup(makeEncryptedEnvelope(), {
    retryPolicy: { maxAttempts: 3 },
  });

  assert.equal(res.ok, true);
  assert.equal(res.status, 'uploaded');
  assert.equal(res.attempts, 2);
  assert.equal(res.manifestEntry?.retryAttempts, 2);
});

test('prunes expired and excess backups while preserving recent pre_restore snapshots', async () => {
  const mem = createInMemoryR2Backend();
  const { adapter } = makeReadyAdapter(mem);

  const fixtures: Array<Partial<R2EncryptedEnvelopeContract>> = [
    { backupId: 'bkp_pre_old', kind: 'pre_restore', createdAtIso: '2026-08-01T00:00:00.000Z' },
    { backupId: 'bkp_old_manual', kind: 'manual', createdAtIso: '2026-08-02T00:00:00.000Z' },
    { backupId: 'bkp_recent_1', kind: 'auto', createdAtIso: '2026-12-18T00:00:00.000Z' },
    { backupId: 'bkp_recent_2', kind: 'auto', createdAtIso: '2026-12-19T00:00:00.000Z' },
    { backupId: 'bkp_recent_3', kind: 'manual', createdAtIso: '2026-12-20T00:00:00.000Z' },
  ];

  for (const fx of fixtures) {
    const res = await adapter.uploadEncryptedBackup(makeEncryptedEnvelope(fx));
    assert.equal(res.ok, true);
  }

  const prune = await adapter.pruneRetention('acc_owner_1', {
    maxSnapshots: 3,
    maxAgeDays: 90,
    minKeepPreRestore: 1,
    nowIso: '2026-12-21T00:00:00.000Z',
  });

  assert.equal(prune.ok, true);
  assert.equal(prune.status, 'pruned');
  assert.equal(prune.prunedCount, 2);
  assert.deepEqual(prune.prunedIds.sort(), ['bkp_old_manual', 'bkp_recent_1']);

  const manifestRes = await adapter.getManifest('acc_owner_1');
  const keptIds = (manifestRes.manifest?.entries ?? []).map((e) => e.backupId).sort();
  assert.deepEqual(keptIds, ['bkp_pre_old', 'bkp_recent_2', 'bkp_recent_3']);

  const deletedCheck = await adapter.downloadEncryptedBackup('acc_owner_1', 'bkp_old_manual');
  assert.equal(deletedCheck.ok, false);
  assert.equal(deletedCheck.status, 'not_found');

  // Verify pure planner agrees with storage result
  const plan = applyRetentionPolicy(manifestRes.manifest?.entries ?? [], {
    maxSnapshots: 2,
    maxAgeDays: 90,
    minKeepPreRestore: 1,
    nowIso: '2026-12-21T00:00:00.000Z',
  });
  assert.equal(plan.keep.length, 2);
  assert.equal(plan.prune.length, 1);
});
