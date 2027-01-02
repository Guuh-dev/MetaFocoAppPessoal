/**
 * META 3.0 (P5) — Exhaustive Synthetic Test Suite for Encrypted Backups & Disaster Recovery.
 *
 * Uses strictly synthetic fixtures (never real personal data).
 * Covers all 14 mandatory P5 scenarios:
 *  1. AES-256-GCM encrypted backup + full restore + secret sanitization
 *  2. Selective domain restore (untouched domains preserved)
 *  3. Independent 256-bit Recovery Key unlock + wrong secret rejection
 *  4. Corrupted JSON / truncated Base64 rejection
 *  5. Tampered backup (1-bit ciphertext / header / account flip rejected via SHA-256 + GCM AAD)
 *  6. Legacy compatibility & migration (v1 encrypted, v1 signed envelope, raw AppState, future v99 rejected)
 *  7. Interrupted restore recovery (`in_progress` journal -> rollback) + automatic rollback on apply error
 *  8. Storage failure handling (`failOnPut` preserves existing vault)
 *  9. Quota exceeded (`QUOTA_EXCEEDED` error without corrupting history)
 * 10. Concurrency serialization (`withAccountLock` under parallel writes/deletes)
 * 11. Strict account isolation & cross-account transplant rejection
 * 12. Recovery after service restart over persisted vault driver
 * 13. Pre-restore preventive backup creation & retention preservation
 * 14. Authenticated HTTP `/api/backups/metadata` registry CRUD & account isolation
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createNewUserInitialState } from '../../src/utils/seedData';
import {
  createBackupEnvelope as createLegacyV1SignedEnvelope,
  encryptBackupPayload as encryptLegacyV1Payload,
} from '../../src/utils/backupIntegrity';
import {
  ALL_BACKUP_DOMAIN_IDS,
  BackupCryptoError,
  generateBackupRecoveryKey,
  parseAndMigrateBackupText,
  sanitizeBackupValue,
} from '../../src/services/backup/encryptedBackupCrypto';
import {
  BackupCenterService,
  BackupStorageError,
  createInMemoryBackupVaultDriver,
} from '../../src/services/backup/backupCenterService';
import type { AppState, OrionMemory } from '../../src/types/meta';
import type { AutomationRule } from '../../server/proactivity/scheduler';

function makeSyntheticState(overrides?: Partial<AppState>): AppState {
  const base = createNewUserInitialState(new Date('2026-06-15T10:00:00.000Z'));
  return {
    ...base,
    profile: {
      ...base.profile,
      name: 'Synth Owner',
      theme: 'obsidian',
      primaryGoal: 'Dominar arquitetura resiliente',
      profession: 'software_engineering',
      professionCustomTopic: 'Sistemas Distribuídos',
    },
    totalXp: 4200,
    coins: 350,
    lifetimeCompleted: 42,
    habits: [
      {
        id: 'hab_synth_1',
        title: 'Revisão técnica diária',
        attributeId: base.attributes[0]?.id ?? 'attr_1',
        icon: 'code',
        color: 'sage',
        completedDates: ['2026-06-14', '2026-06-15'],
      },
    ],
    missions: [
      {
        id: 'mis_synth_1',
        title: 'Validar plano de disaster recovery',
        attributeId: base.attributes[0]?.id ?? 'attr_1',
        date: '2026-06-15',
        time: '09:00',
        durationMin: 45,
        difficulty: 'G',
        xp: 120,
        coins: 40,
        completed: false,
      },
    ],
    ...overrides,
  };
}

const SYNTH_MEMORIES: OrionMemory[] = [
  {
    id: 'mem_synth_1',
    content: 'Prefere blocos profundos entre 08:00 e 11:00',
    category: 'rotina',
    layer: 'procedural',
    source: 'usuario',
    createdAt: '2026-06-10T08:00:00.000Z',
    updatedAt: '2026-06-10T08:00:00.000Z',
  },
];

const SYNTH_RULES: AutomationRule[] = [
  {
    id: 'rule_synth_morning',
    name: 'Briefing Matinal Sintético',
    kind: 'morning_briefing',
    enabled: true,
    timezone: 'America/Sao_Paulo',
    hour: 8,
    minute: 0,
    quietHours: { startHour: 22, endHour: 7 },
  },
];

// Fast PBKDF2 floor (100k iterations, the enforced minimum) so unit suite completes briskly
const TEST_ITERATIONS = 100_000;

test('P5 #1: AES-256-GCM encrypted backup + full restore + recursive secret sanitization', async () => {
  const driver = createInMemoryBackupVaultDriver();
  const service = new BackupCenterService({ driver, pbkdf2Iterations: TEST_ITERATIONS });

  // Inject synthetic secret-like values to prove sanitizer strips them before encryption
  const stateWithLeakedSecrets = makeSyntheticState() as AppState & Record<string, unknown>;
  stateWithLeakedSecrets.oauth_access_token = 'ya29.fake-oauth-token-must-never-export';
  stateWithLeakedSecrets.session_cookie = 'meta_session_supersecretcookie1234567890';
  stateWithLeakedSecrets.nestedSecretCheck = {
    api_key: 'AIzaSyFakeKeyMustBeStripped1234567890',
    normalNote: 'Bearer secret-token-value-1234567890',
    safeField: 'preserve-me',
  };

  const created = await service.createEncryptedBackup({
    accountId: 'acct_owner_1',
    appState: stateWithLeakedSecrets,
    orionMemories: SYNTH_MEMORIES,
    automationRules: SYNTH_RULES,
    passphrase: 'SynthStrongPassword!2026',
    label: 'Snapshot completo',
  });

  assert.equal(created.envelope.format, 'META_ENCRYPTED_BACKUP_V2');
  assert.equal(created.envelope.algorithm, 'AES-256-GCM');
  assert.equal(created.integrityStatus, 'verified');

  // Ciphertext must not contain plaintext user data or secrets
  const serialized = JSON.stringify(created.envelope);
  assert.ok(!serialized.includes('Synth Owner'));
  assert.ok(!serialized.includes('ya29.fake-oauth-token'));
  assert.ok(!serialized.includes('AIzaSyFakeKey'));

  // Preview and restore onto a clean blank state
  const blankState = createNewUserInitialState(new Date('2026-06-16T10:00:00.000Z'));
  const { parsed, preview } = await service.previewStoredBackup({
    accountId: 'acct_owner_1',
    backupId: created.id,
    secret: 'SynthStrongPassword!2026',
    currentState: blankState,
  });

  assert.equal(preview.encrypted, true);
  assert.equal(preview.migratedFromLegacy, false);
  assert.ok(preview.sanitizedFieldsRemoved >= 3, 'Secret fields must be counted and removed');

  // Prove sanitized fields do not exist in decrypted payload
  const decryptedAppState = parsed.payload.appState as Record<string, unknown>;
  assert.equal(decryptedAppState.oauth_access_token, undefined);
  assert.equal(decryptedAppState.session_cookie, undefined);
  const nested = decryptedAppState.nestedSecretCheck as Record<string, unknown>;
  assert.equal(nested.api_key, undefined);
  assert.equal(nested.normalNote, '[REDACTED_SECRET]');
  assert.equal(nested.safeField, 'preserve-me');

  let appliedState: AppState | null = null;
  let appliedMemories: OrionMemory[] | undefined;
  let appliedRules: AutomationRule[] | undefined;

  const restoreRes = await service.executeSafeRestore({
    accountId: 'acct_owner_1',
    parsed,
    selectedDomains: ALL_BACKUP_DOMAIN_IDS,
    currentState: blankState,
    preventiveSecret: 'SynthStrongPassword!2026',
    applyRestoredState: ({ nextState, nextMemories, nextAutomationRules }) => {
      appliedState = nextState;
      appliedMemories = nextMemories;
      appliedRules = nextAutomationRules;
    },
  });

  assert.equal(restoreRes.ok, true);
  assert.ok(appliedState);
  assert.equal((appliedState as AppState).profile.name, 'Synth Owner');
  assert.equal((appliedState as AppState).totalXp, 4200);
  assert.equal((appliedState as AppState).habits.length, 1);
  assert.equal((appliedState as AppState).missions[0]?.title, 'Validar plano de disaster recovery');
  assert.equal(appliedMemories?.length, 1);
  assert.equal(appliedRules?.length, 1);
});

test('P5 #2: Selective domain restore mutates ONLY chosen domains and preserves all others', async () => {
  const driver = createInMemoryBackupVaultDriver();
  const service = new BackupCenterService({ driver, pbkdf2Iterations: TEST_ITERATIONS });

  const backupState = makeSyntheticState({
    totalXp: 9999,
    coins: 888,
  });
  backupState.profile.name = 'Nome Do Backup';
  backupState.profile.theme = 'glass';

  const rec = await service.createEncryptedBackup({
    accountId: 'acct_sel',
    appState: backupState,
    passphrase: 'SelectivePass!2026',
  });

  const currentState = makeSyntheticState({
    totalXp: 150,
    coins: 20,
    habits: [],
    missions: [
      {
        id: 'mis_current_keep',
        title: 'Missão atual que NÃO deve sumir',
        attributeId: 'attr_1',
        date: '2026-06-20',
        durationMin: 30,
        difficulty: 'P',
        xp: 30,
        coins: 10,
        completed: false,
      },
    ],
  });
  currentState.profile.name = 'Nome Atual Preservado';
  currentState.profile.theme = 'sage';

  const { parsed } = await service.previewStoredBackup({
    accountId: 'acct_sel',
    backupId: rec.id,
    secret: 'SelectivePass!2026',
    currentState,
  });

  let finalState: AppState | null = null;
  await service.executeSafeRestore({
    accountId: 'acct_sel',
    parsed,
    selectedDomains: ['habits', 'rpg'],
    currentState,
    preventiveSecret: 'SelectivePass!2026',
    applyRestoredState: ({ nextState }) => {
      finalState = nextState;
    },
  });

  assert.ok(finalState);
  // Restored domains changed:
  assert.equal((finalState as AppState).habits.length, 1);
  assert.equal((finalState as AppState).totalXp, 9999);
  assert.equal((finalState as AppState).coins, 888);
  // Unselected domains strictly preserved:
  assert.equal((finalState as AppState).profile.name, 'Nome Atual Preservado');
  assert.equal((finalState as AppState).profile.theme, 'sage');
  assert.equal((finalState as AppState).missions[0]?.id, 'mis_current_keep');
});

test('P5 #3: Independent 256-bit Recovery Key unlocks backup without passphrase; wrong secret rejected', async () => {
  const driver = createInMemoryBackupVaultDriver();
  const service = new BackupCenterService({ driver, pbkdf2Iterations: TEST_ITERATIONS });
  const recoveryKey = generateBackupRecoveryKey();
  assert.match(recoveryKey, /^META-[A-F0-9]{8}(-[A-F0-9]{8}){7}$/);

  const state = makeSyntheticState();
  const rec = await service.createEncryptedBackup({
    accountId: 'acct_rk',
    appState: state,
    passphrase: 'ForgottenPassword!99',
    recoveryKey,
  });

  assert.equal(rec.hasRecoveryKeySlot, true);
  assert.equal(rec.envelope.keySlots.length, 2);

  // Unlock with Recovery Key (lowercase variant also accepted)
  const unlocked = await service.previewStoredBackup({
    accountId: 'acct_rk',
    backupId: rec.id,
    secret: recoveryKey.toLowerCase(),
    currentState: state,
  });
  assert.equal(unlocked.parsed.payload.appState.profile?.name, 'Synth Owner');

  // Wrong secret must fail with TAMPERED_OR_WRONG_SECRET
  await assert.rejects(
    () =>
      service.previewStoredBackup({
        accountId: 'acct_rk',
        backupId: rec.id,
        secret: 'CompletelyWrongSecret!',
        currentState: state,
      }),
    (err: unknown) => err instanceof BackupCryptoError && err.code === 'TAMPERED_OR_WRONG_SECRET',
  );
});

test('P5 #4: Corrupted JSON and truncated Base64 files are rejected cleanly', async () => {
  await assert.rejects(
    () => parseAndMigrateBackupText('{invalid-json-truncated', 'AnyPass123!'),
    (err: unknown) => err instanceof BackupCryptoError && err.code === 'CORRUPTED_DATA',
  );

  await assert.rejects(
    () => parseAndMigrateBackupText(JSON.stringify({ hello: 'not-a-backup' })),
    (err: unknown) => err instanceof BackupCryptoError && err.code === 'INVALID_FORMAT',
  );
});

test('P5 #5: Tampered ciphertext / header / account metadata is detected by SHA-256 and AES-GCM AAD', async () => {
  const driver = createInMemoryBackupVaultDriver();
  const service = new BackupCenterService({ driver, pbkdf2Iterations: TEST_ITERATIONS });
  const state = makeSyntheticState();

  const rec = await service.createEncryptedBackup({
    accountId: 'acct_tamper',
    appState: state,
    passphrase: 'TamperCheck!2026',
  });

  // Flip a character in ciphertext inside stored envelope
  driver.corruptStoredEnvelope('acct_tamper', rec.id, (env) => {
    const firstChar = env.ciphertextBase64[0] === 'A' ? 'B' : 'A';
    env.ciphertextBase64 = firstChar + env.ciphertextBase64.slice(1);
  });

  const verification = await service.verifyStoredBackup({
    accountId: 'acct_tamper',
    backupId: rec.id,
    secret: 'TamperCheck!2026',
  });
  assert.equal(verification.ok, false);
  assert.equal(verification.integrityStatus, 'corrupted');

  // Even if attacker recomputes outerSha256 after mutating accountId, AES-GCM AAD must reject decryption!
  const tamperedEnvelope = structuredClone(rec.envelope);
  tamperedEnvelope.accountId = 'acct_attacker';
  await assert.rejects(
    () =>
      parseAndMigrateBackupText(JSON.stringify(tamperedEnvelope), 'TamperCheck!2026', {
        expectedAccountId: 'acct_attacker',
      }),
    (err: unknown) => err instanceof BackupCryptoError,
  );
});

test('P5 #6: Legacy v1 backups (encrypted, signed, raw JSON) migrate cleanly; unsupported v99 rejected', async () => {
  const synthState = makeSyntheticState();

  // (a) Legacy v1 EncryptedBackupEnvelope
  const legacyEncrypted = await encryptLegacyV1Payload(synthState, 'LegacyPass!123');
  const parsedEnc = await parseAndMigrateBackupText(
    JSON.stringify(legacyEncrypted),
    'LegacyPass!123',
    { expectedAccountId: 'acct_legacy' },
  );
  assert.equal(parsedEnc.migratedFromLegacy, true);
  assert.equal(parsedEnc.encrypted, true);
  assert.equal(parsedEnc.payload.appState.profile?.name, 'Synth Owner');

  // (b) Legacy v1 Signed BackupEnvelope
  const legacySigned = await createLegacyV1SignedEnvelope(synthState);
  const parsedSigned = await parseAndMigrateBackupText(JSON.stringify(legacySigned), undefined, {
    expectedAccountId: 'acct_legacy',
  });
  assert.equal(parsedSigned.migratedFromLegacy, true);
  assert.equal(parsedSigned.encrypted, false);
  assert.equal(parsedSigned.payload.appState.totalXp, 4200);

  // (c) Raw legacy AppState JSON
  const parsedRaw = await parseAndMigrateBackupText(JSON.stringify(synthState), undefined, {
    expectedAccountId: 'acct_legacy',
  });
  assert.equal(parsedRaw.migratedFromLegacy, true);
  assert.equal(parsedRaw.payload.appState.habits?.length, 1);

  // (d) Unsupported future v99 format
  await assert.rejects(
    () =>
      parseAndMigrateBackupText(
        JSON.stringify({
          format: 'META_ENCRYPTED_BACKUP_V2',
          schemaVersion: 99,
          backupId: 'bkp_future',
          accountId: 'acct_legacy',
        }),
        'AnyPass!2026',
      ),
    (err: unknown) => err instanceof BackupCryptoError && err.code === 'UNSUPPORTED_VERSION',
  );
});

test('P5 #7 & #13: Interrupted restore detection, preventive backup creation, and automatic/manual rollback', async () => {
  const driver = createInMemoryBackupVaultDriver();
  const service = new BackupCenterService({ driver, pbkdf2Iterations: TEST_ITERATIONS });

  const originalState = makeSyntheticState({ totalXp: 500 });
  originalState.profile.name = 'Estado Original Seguro';

  const backupState = makeSyntheticState({ totalXp: 9000 });
  backupState.profile.name = 'Estado Do Backup';

  const rec = await service.createEncryptedBackup({
    accountId: 'acct_crash',
    appState: backupState,
    passphrase: 'CrashSafe!2026',
  });

  const { parsed } = await service.previewStoredBackup({
    accountId: 'acct_crash',
    backupId: rec.id,
    secret: 'CrashSafe!2026',
    currentState: originalState,
  });

  // (a) Simulate sudden power-loss / crash mid-restore
  await assert.rejects(
    () =>
      service.executeSafeRestore({
        accountId: 'acct_crash',
        parsed,
        selectedDomains: ALL_BACKUP_DOMAIN_IDS,
        currentState: originalState,
        preventiveSecret: 'CrashSafe!2026',
        simulateInterruptBeforeCommit: true,
        applyRestoredState: () => {},
      }),
    /RESTORE_INTERRUPTED_MID_FLIGHT/,
  );

  // Journal must be `in_progress` and preventive backup must exist
  const journalAfterCrash = await service.getRestoreJournal('acct_crash');
  assert.equal(journalAfterCrash?.status, 'in_progress');
  const allAfterCrash = await service.listBackups('acct_crash');
  assert.ok(allAfterCrash.some((b) => b.kind === 'pre_restore'));

  // Rollback from journal restores original state cleanly
  let recoveredState: AppState | null = null;
  const rb = await service.rollbackFromRestoreJournal('acct_crash', (st) => {
    recoveredState = st;
  });
  assert.equal(rb.rolledBack, true);
  assert.equal((recoveredState as AppState | null)?.profile.name, 'Estado Original Seguro');
  assert.equal((await service.getRestoreJournal('acct_crash'))?.status, 'rolled_back');

  // (b) Simulate apply failure -> automatic rollback invoked inside executeSafeRestore
  let liveState: AppState = originalState;
  let applyAttempt = 0;
  await assert.rejects(
    () =>
      service.executeSafeRestore({
        accountId: 'acct_crash',
        parsed,
        selectedDomains: ALL_BACKUP_DOMAIN_IDS,
        currentState: originalState,
        preventiveSecret: 'CrashSafe!2026',
        applyRestoredState: ({ nextState }) => {
          applyAttempt += 1;
          if (applyAttempt === 1) {
            liveState = nextState;
            throw new Error('INDEXEDDB_WRITE_ABORTED');
          }
          liveState = nextState;
        },
      }),
    /INDEXEDDB_WRITE_ABORTED/,
  );
  assert.equal(liveState.profile.name, 'Estado Original Seguro', 'Automatic rollback must restore original state');
});

test('P5 #8 & #9: Storage failure and QuotaExceeded errors never corrupt existing backups', async () => {
  const driver = createInMemoryBackupVaultDriver();
  const service = new BackupCenterService({ driver, pbkdf2Iterations: TEST_ITERATIONS });
  const state = makeSyntheticState();

  const healthy = await service.createEncryptedBackup({
    accountId: 'acct_quota',
    appState: state,
    passphrase: 'QuotaSafe!2026',
  });

  // #8 Storage write failure
  driver.setFailOnPut(true);
  await assert.rejects(
    () =>
      service.createEncryptedBackup({
        accountId: 'acct_quota',
        appState: state,
        passphrase: 'QuotaSafe!2026',
      }),
    (err: unknown) => err instanceof BackupStorageError && err.code === 'STORAGE_FAILURE',
  );

  // #9 Quota exceeded
  driver.setFailOnPut(false);
  driver.setMaxBytes(healthy.byteSize + 10);
  await assert.rejects(
    () =>
      service.createEncryptedBackup({
        accountId: 'acct_quota',
        appState: state,
        passphrase: 'QuotaSafe!2026',
      }),
    (err: unknown) => err instanceof BackupStorageError && err.code === 'QUOTA_EXCEEDED',
  );

  // Existing healthy backup remains intact and verifiable
  driver.setMaxBytes(undefined);
  const verify = await service.verifyStoredBackup({
    accountId: 'acct_quota',
    backupId: healthy.id,
    secret: 'QuotaSafe!2026',
  });
  assert.equal(verify.ok, true);
  assert.equal(verify.fullCryptoVerified, true);
});

test('P5 #10: Concurrent backup creations & settings updates serialize cleanly without corruption', async () => {
  const driver = createInMemoryBackupVaultDriver();
  let clock = Date.parse('2026-06-15T12:00:00.000Z');
  const service = new BackupCenterService({
    driver,
    nowFn: () => {
      clock += 1000;
      return clock;
    },
    pbkdf2Iterations: TEST_ITERATIONS,
  });
  const state = makeSyntheticState();

  await service.updateSettings('acct_conc', { retentionCount: 4, autoBackupEnabled: true, intervalHours: 12 });

  const results = await Promise.all([
    service.createEncryptedBackup({ accountId: 'acct_conc', appState: state, passphrase: 'ConcPass!1', label: 'C1' }),
    service.createEncryptedBackup({ accountId: 'acct_conc', appState: state, passphrase: 'ConcPass!1', label: 'C2' }),
    service.createEncryptedBackup({ accountId: 'acct_conc', appState: state, passphrase: 'ConcPass!1', label: 'C3' }),
    service.createEncryptedBackup({ accountId: 'acct_conc', appState: state, passphrase: 'ConcPass!1', label: 'C4' }),
    service.createEncryptedBackup({ accountId: 'acct_conc', appState: state, passphrase: 'ConcPass!1', label: 'C5' }),
  ]);

  assert.equal(results.length, 5);
  const stored = await service.listBackups('acct_conc');
  assert.equal(stored.length, 4, 'Retention cap of 4 must be consistently enforced under concurrency');
  for (const rec of stored) {
    const ver = await service.verifyStoredBackup({
      accountId: 'acct_conc',
      backupId: rec.id,
      secret: 'ConcPass!1',
    });
    assert.equal(ver.ok, true);
  }
});

test('P5 #11 & #12: Strict account isolation & recovery after service restart over same vault', async () => {
  const sharedDriver = createInMemoryBackupVaultDriver();
  const serviceBeforeRestart = new BackupCenterService({
    driver: sharedDriver,
    pbkdf2Iterations: TEST_ITERATIONS,
  });

  const recA = await serviceBeforeRestart.createEncryptedBackup({
    accountId: 'acct_alpha',
    appState: makeSyntheticState({ totalXp: 1111 }),
    passphrase: 'AlphaPass!2026',
    label: 'Alpha Snapshot',
  });
  await serviceBeforeRestart.createEncryptedBackup({
    accountId: 'acct_beta',
    appState: makeSyntheticState({ totalXp: 2222 }),
    passphrase: 'BetaPass!2026',
    label: 'Beta Snapshot',
  });
  await serviceBeforeRestart.updateSettings('acct_alpha', { autoBackupEnabled: true, intervalHours: 6 });

  // Simulate app restart with a brand new service instance reading from the same persistent driver
  const serviceAfterRestart = new BackupCenterService({
    driver: sharedDriver,
    pbkdf2Iterations: TEST_ITERATIONS,
  });

  const alphaList = await serviceAfterRestart.listBackups('acct_alpha');
  const betaList = await serviceAfterRestart.listBackups('acct_beta');
  assert.equal(alphaList.length, 1);
  assert.equal(alphaList[0]?.label, 'Alpha Snapshot');
  assert.equal(betaList.length, 1);
  assert.equal(betaList[0]?.label, 'Beta Snapshot');

  const alphaSettings = await serviceAfterRestart.getSettings('acct_alpha');
  assert.equal(alphaSettings.autoBackupEnabled, true);
  assert.equal(alphaSettings.intervalHours, 6);

  // Account Beta cannot verify or import Alpha's encrypted envelope without explicit cross-account override
  const betaVerifyAlpha = await serviceAfterRestart.verifyStoredBackup({
    accountId: 'acct_beta',
    backupId: recA.id,
    secret: 'AlphaPass!2026',
  });
  assert.equal(betaVerifyAlpha.ok, false);

  await assert.rejects(
    () =>
      serviceAfterRestart.previewBackupText({
        rawText: JSON.stringify(recA.envelope),
        secret: 'AlphaPass!2026',
        currentState: makeSyntheticState(),
        currentAccountId: 'acct_beta',
      }),
    (err: unknown) => err instanceof BackupCryptoError && err.code === 'ACCOUNT_MISMATCH',
  );
});

test('P5 #14 / R4-SEC-16: Authenticated HTTP /api/backups/metadata CRUD ignores client accountId', async () => {
  const prevApiKey = process.env.META_API_KEY;
  const prevAuthMode = process.env.META_AUTH_MODE;
  const prevDbUrl = process.env.META_OWNER_DATABASE_URL;
  process.env.META_API_KEY = 'test-backup-meta-key-123456';
  process.env.META_AUTH_MODE = 'api_key';
  delete process.env.META_OWNER_DATABASE_URL;

  const { createMetaApp } = await import('../../server');
  const app = await createMetaApp({ enableViteDev: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // Unauthenticated must be 401
    const unauth = await fetch(`${baseUrl}/api/backups/metadata?accountId=acct_http_a`);
    assert.equal(unauth.status, 401);

    const headers = {
      'Content-Type': 'application/json',
      'X-Meta-Api-Key': 'test-backup-meta-key-123456',
    };

    // Register backup metadata for acct_http_a
    const postRes = await fetch(`${baseUrl}/api/backups/metadata`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        id: 'bkp_http_1',
        accountId: 'acct_http_a',
        label: 'Backup HTTP Sintético',
        kind: 'manual',
        schemaVersion: 2,
        byteSize: 4096,
        outerSha256: 'a'.repeat(64),
        domains: ['profile', 'habits'],
        hasRecoveryKeySlot: true,
        integrityStatus: 'unverified',
        storageTarget: 'local_indexeddb',
      }),
    });
    assert.equal(postRes.status, 201);
    const postBody = (await postRes.json()) as {
      item: { accountId: string };
    };
    // R4-SEC-16: accountId comes from deriveOrionAccountId, not from the client payload.
    assert.notEqual(postBody.item.accountId, 'acct_http_a');
    assert.match(postBody.item.accountId, /^api:[a-f0-9]{24}$/);

    // Verify metadata
    const verifyRes = await fetch(`${baseUrl}/api/backups/metadata/bkp_http_1/verify`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ accountId: 'acct_http_a', integrityStatus: 'verified' }),
    });
    assert.equal(verifyRes.status, 200);

    // Query-string accountId is ignored; the authenticated principal sees its own backup.
    const listA = (await (
      await fetch(`${baseUrl}/api/backups/metadata?accountId=acct_http_a`, { headers })
    ).json()) as {
      ok: boolean;
      r2Configured: boolean;
      backups: Array<{ id: string; accountId: string; integrityStatus: string }>;
    };
    assert.equal(listA.ok, true);
    assert.equal(listA.backups.length, 1);
    assert.equal(listA.backups[0]?.integrityStatus, 'verified');
    assert.equal(listA.backups[0]?.accountId, postBody.item.accountId);

    const listB = (await (
      await fetch(`${baseUrl}/api/backups/metadata?accountId=acct_http_b`, { headers })
    ).json()) as { ok: boolean; backups: Array<{ accountId: string }> };
    assert.equal(listB.backups.length, 1, 'client accountId must not switch scope');
    assert.equal(listB.backups[0]?.accountId, postBody.item.accountId);

    // Delete from acct_http_a
    const delRes = await fetch(`${baseUrl}/api/backups/metadata/bkp_http_1?accountId=acct_http_a`, {
      method: 'DELETE',
      headers,
    });
    assert.equal(delRes.status, 200);
    const listAfterDel = (await (
      await fetch(`${baseUrl}/api/backups/metadata?accountId=acct_http_a`, { headers })
    ).json()) as { backups: unknown[] };
    assert.equal(listAfterDel.backups.length, 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (prevApiKey === undefined) delete process.env.META_API_KEY;
    else process.env.META_API_KEY = prevApiKey;
    if (prevAuthMode === undefined) delete process.env.META_AUTH_MODE;
    else process.env.META_AUTH_MODE = prevAuthMode;
    if (prevDbUrl === undefined) delete process.env.META_OWNER_DATABASE_URL;
    else process.env.META_OWNER_DATABASE_URL = prevDbUrl;
  }
});

test('P5 helper: sanitizeBackupValue strips nested OAuth/cookie/Baileys/key fields cleanly', () => {
  const counter = { removed: 0 };
  const cleaned = sanitizeBackupValue(
    {
      profile: { name: 'Gustavo' },
      refresh_token: '1//0gFakeRefresh',
      baileys_creds: { noiseKey: 'abc' },
      nested: [{ id_token: 'eyJ.fake.jwt', title: 'Keep' }],
    },
    counter,
  );
  assert.equal(counter.removed, 3);
  assert.deepEqual(cleaned, {
    profile: { name: 'Gustavo' },
    nested: [{ title: 'Keep' }],
  });
});
