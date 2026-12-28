import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createMetaApp } from '../../server';
import {
  R2_BACKUP_FORMAT,
  R2_REQUIRED_ALGORITHM,
  createInMemoryR2Backend,
  sha256Hex,
} from '../../server/infrastructure/r2BackupAdapter';

function makeEncryptedEnvelope(accountId: string, backupId: string) {
  return {
    format: R2_BACKUP_FORMAT,
    schemaVersion: 2,
    backupId,
    accountId,
    label: 'QA Encrypted Backup',
    kind: 'manual' as const,
    createdAtIso: '2026-12-28T12:00:00.000Z',
    algorithm: R2_REQUIRED_ALGORITHM,
    ivBase64: Buffer.from('123456789012').toString('base64'),
    ciphertextBase64: Buffer.from('synthetic-encrypted-ciphertext').toString('base64'),
    outerSha256: sha256Hex(`${accountId}:${backupId}`),
  };
}

test('R2 HTTP backup routes enforce auth, block plaintext/recoveryKey, isolate accounts, verify tamper, and delete cleanly', async () => {
  const apiKey = 'synthetic-qa-api-key-for-r2-e2e-test';
  const r2Backend = createInMemoryR2Backend();
  const app = await createMetaApp({
    env: {
      NODE_ENV: 'production',
      META_API_KEY: apiKey,
      CLOUDFLARE_R2_ACCOUNT_ID: 'test-account',
      CLOUDFLARE_R2_BUCKET: 'meta-backups-qa',
      CLOUDFLARE_R2_ACCESS_KEY_ID: 'test-ak',
      CLOUDFLARE_R2_SECRET_ACCESS_KEY: 'test-sk',
    },
    enableViteDev: false,
    restoreWhatsApp: false,
    mcpInMemory: true,
    r2Backend,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const authHeaders = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };

  try {
    // 1. Unauthenticated request blocked fail-closed (401)
    const unauth = await fetch(`${baseUrl}/api/backups/r2/objects?accountId=acct-a`);
    assert.equal(unauth.status, 401);

    // 2. Recovery Key rejected (400)
    const envA = makeEncryptedEnvelope('acct-a', 'bk-1');
    const rkRes = await fetch(`${baseUrl}/api/backups/r2/upload`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ ...envA, recoveryKey: 'NEVER-SEND' }),
    });
    assert.equal(rkRes.status, 400);
    const rkBody = (await rkRes.json()) as { code?: string };
    assert.equal(rkBody.code, 'RECOVERY_KEY_FORBIDDEN');

    // 3. Plaintext rejected (400)
    const plainRes = await fetch(`${baseUrl}/api/backups/r2/upload`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ accountId: 'acct-a', appState: { secret: 'plain' } }),
    });
    assert.equal(plainRes.status, 400);

    // 4. Encrypted upload succeeds (201) and idempotent replay returns 200
    const uploadRes = await fetch(`${baseUrl}/api/backups/r2/upload`, {
      method: 'POST',
      headers: { ...authHeaders, 'Idempotency-Key': 'idem-bk-1' },
      body: JSON.stringify(envA),
    });
    assert.equal(uploadRes.status, 201);

    const replayRes = await fetch(`${baseUrl}/api/backups/r2/upload`, {
      method: 'POST',
      headers: { ...authHeaders, 'Idempotency-Key': 'idem-bk-1' },
      body: JSON.stringify(envA),
    });
    assert.equal(replayRes.status, 200);
    const replayBody = (await replayRes.json()) as { status?: string };
    assert.equal(replayBody.status, 'idempotent_replay');

    // 5. List & download verified for acct-a
    const listRes = await fetch(`${baseUrl}/api/backups/r2/objects?accountId=acct-a`, {
      headers: authHeaders,
    });
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as { entries: Array<{ backupId: string }> };
    assert.equal(listBody.entries.length, 1);
    assert.equal(listBody.entries[0].backupId, 'bk-1');

    const dlRes = await fetch(`${baseUrl}/api/backups/r2/objects/bk-1?accountId=acct-a`, {
      headers: authHeaders,
    });
    assert.equal(dlRes.status, 200);
    const dlBody = (await dlRes.json()) as { status: string; envelope: { backupId: string } };
    assert.equal(dlBody.status, 'verified');
    assert.equal(dlBody.envelope.backupId, 'bk-1');

    // 6. Cross-account isolation: acct-b cannot see or download acct-a's backup
    const otherList = await fetch(`${baseUrl}/api/backups/r2/objects?accountId=acct-b`, {
      headers: authHeaders,
    });
    assert.equal(otherList.status, 200);
    const otherListBody = (await otherList.json()) as { entries: unknown[] };
    assert.equal(otherListBody.entries.length, 0);

    const otherDl = await fetch(`${baseUrl}/api/backups/r2/objects/bk-1?accountId=acct-b`, {
      headers: authHeaders,
    });
    assert.equal(otherDl.status, 404);

    // 7. Tampered object returns 409
    r2Backend._rawOverwriteForTest('accounts/acct-a/backups/bk-1.metabackup.json', '{"tampered":true}');
    const tamperRes = await fetch(`${baseUrl}/api/backups/r2/objects/bk-1?accountId=acct-a`, {
      headers: authHeaders,
    });
    assert.equal(tamperRes.status, 409);

    // 8. Delete removes object + manifest entry cleanly
    const delRes = await fetch(`${baseUrl}/api/backups/r2/objects/bk-1?accountId=acct-a`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    assert.equal(delRes.status, 200);

    const postDelList = await fetch(`${baseUrl}/api/backups/r2/objects?accountId=acct-a`, {
      headers: authHeaders,
    });
    const postDelBody = (await postDelList.json()) as { entries: unknown[] };
    assert.equal(postDelBody.entries.length, 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
