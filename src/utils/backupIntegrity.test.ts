import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKUP_ENVELOPE_VERSION,
  createBackupEnvelope,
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
