import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKUP_ENVELOPE_VERSION,
  createBackupEnvelope,
  decryptBackupPayload,
  encryptBackupPayload,
  restoreSelectedBackupDomains,
  verifyBackupEnvelope,
} from './backupIntegrity';

test('createBackupEnvelope and verifyBackupEnvelope detect tampering cleanly', async () => {
  const payload = {
    profile: { name: 'Gustavo' },
    missions: [{ id: 'm1', title: 'Estudar arquitetura' }],
  };
  const envelope = await createBackupEnvelope(payload, '2026-12-20T20:00:00.000Z');
  assert.equal(envelope.schemaVersion, BACKUP_ENVELOPE_VERSION);
  assert.match(envelope.sha256, /^[a-f0-9]{64}$/);
  assert.ok(envelope.byteSize > 0);

  const valid = await verifyBackupEnvelope<typeof payload>(envelope);
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.deepEqual(valid.payload, payload);
  }

  const tampered = {
    ...envelope,
    payload: { ...payload, missions: [{ id: 'm1', title: 'Adulterado' }] },
  };
  const failed = await verifyBackupEnvelope(tampered);
  assert.equal(failed.ok, false);
  if (!failed.ok) {
    assert.equal(failed.code, 'CHECKSUM_MISMATCH');
  }

  const badVersion = await verifyBackupEnvelope({ ...envelope, schemaVersion: 99 });
  assert.equal(badVersion.ok, false);
  if (!badVersion.ok) {
    assert.equal(badVersion.code, 'UNSUPPORTED_VERSION');
  }
});

test('encryptBackupPayload and decryptBackupPayload protect data with AES-256-GCM', async () => {
  const payload = { secretNote: 'META 3.0 private backup', missions: 12 };
  const encrypted = await encryptBackupPayload(payload, 'strong-passphrase-123');
  assert.equal(encrypted.encrypted, true);
  assert.equal(encrypted.algorithm, 'AES-256-GCM');

  const decrypted = await decryptBackupPayload<typeof payload>(encrypted, 'strong-passphrase-123');
  assert.deepEqual(decrypted, payload);

  await assert.rejects(() => decryptBackupPayload(encrypted, 'wrong-passphrase-999'));
  await assert.rejects(() => encryptBackupPayload(payload, 'short'));
});

test('restoreSelectedBackupDomains updates only explicitly selected domains', () => {
  const current = { missions: ['a'], habits: ['h1'], profile: { name: 'Gustavo' } };
  const backup = { missions: ['b', 'c'], habits: ['h2'], profile: { name: 'Old' } };
  const restored = restoreSelectedBackupDomains(current, backup, ['missions']);
  assert.deepEqual(restored.missions, ['b', 'c']);
  assert.deepEqual(restored.habits, ['h1']);
  assert.deepEqual(restored.profile, { name: 'Gustavo' });
});
