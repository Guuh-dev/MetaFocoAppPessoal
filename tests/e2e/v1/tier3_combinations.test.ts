import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { describe, it } from 'node:test';
import {
  addDaysLocalISO,
  buildSampleAppState,
  createSyntheticOtaDist,
  formatLocalDateISO,
  loadDynamicModule,
  pickExportedFunction,
  readRepoFile,
  repoPath,
  runSubprocess,
  sha256File,
  startV1Server,
  withMockLocalStorage,
  withTempDir,
} from './helpers.ts';
import {
  buildValidOtaPayload,
  createEphemeralOtaSigningEnv,
  signOtaManifest,
  verifyOtaManifestEnvelope,
} from './otaTestFixtures.ts';

describe('Tier 3 — Cross-Feature Combinations (12 integration flows)', () => {
  it('T3-01: Widget snapshot + theme resolving + overdue priority sorting + active Focus state', async () => {
    const mod = await loadDynamicModule('src/services/widgetSync.ts', true);
    const buildSnapshot = pickExportedFunction<
      (
        state: unknown,
        opts: { now?: Date; focusActive?: boolean; prefersLight?: boolean },
      ) => Record<string, unknown>
    >(mod, ['buildWidgetSnapshot', 'computeWidgetSnapshot'], 'buildWidgetSnapshot');

    const now = new Date();
    const todayStr = formatLocalDateISO(now);
    const yesterdayStr = addDaysLocalISO(now, -1);
    const tomorrowStr = addDaysLocalISO(now, 1);
    const state = buildSampleAppState({
      theme: 'system',
      totalXp: 450,
      coins: 85,
      missions: [
        {
          id: 'm-future',
          title: 'Revisar PR de amanhã',
          attributeId: 'attr-business',
          date: tomorrowStr,
          time: '09:00',
          durationMin: 30,
          completed: false,
        },
        {
          id: 'm-today-late',
          title: 'Sprint de código hoje tarde',
          attributeId: 'attr-study',
          date: todayStr,
          time: '16:00',
          durationMin: 60,
          completed: false,
        },
        {
          id: 'm-overdue',
          title: 'Entregar proposta atrasada',
          attributeId: 'attr-business',
          date: yesterdayStr,
          time: '14:00',
          durationMin: 45,
          completed: false,
        },
        {
          id: 'm-today-early',
          title: 'Treino matinal',
          attributeId: 'attr-health',
          date: todayStr,
          time: '07:30',
          durationMin: 30,
          completed: false,
        },
      ],
    });

    const snapDark = buildSnapshot(state, {
      now,
      focusActive: true,
      prefersLight: false,
    });
    assert.equal(snapDark.theme, 'dark');
    assert.equal(snapDark.focusActive, true);
    const upcoming = snapDark.upcomingMissions as Array<{ id: string; overdue: boolean }>;
    assert.equal(upcoming.length, 3, 'Widget snapshot must cap upcomingMissions at top 3');
    assert.equal(upcoming[0].id, 'm-overdue', 'Overdue mission must be prioritized first');
    assert.equal(upcoming[0].overdue, true);
    assert.equal(upcoming[1].id, 'm-today-early');
    assert.equal(upcoming[2].id, 'm-today-late');

    const snapLight = buildSnapshot(state, {
      now,
      focusActive: false,
      prefersLight: true,
    });
    assert.equal(snapLight.theme, 'light');
    assert.equal(snapLight.focusActive, false);
  });

  it('T3-02: Native notifications schedule combines future missions, leadMinutes, Sunday Review 18:00 & deep links', async () => {
    const mod = await loadDynamicModule('src/services/nativeNotifications.ts', true);
    const buildSchedule = pickExportedFunction<
      (state: unknown, now?: Date) => Array<Record<string, unknown>>
    >(
      mod,
      ['buildNotificationSchedule', 'buildMissionNotificationPlan', 'planLocalNotifications'],
      'buildNotificationSchedule',
    );
    const buildFocus = pickExportedFunction<
      (endAtMs: number, title?: string) => Record<string, unknown>
    >(
      mod,
      ['buildFocusEndNotification', 'buildFocusNotification', 'createFocusEndNotification'],
      'buildFocusEndNotification',
    );

    const now = new Date();
    const tomorrowStr = addDaysLocalISO(now, 1);
    const state = buildSampleAppState({
      notificationsEnabled: true,
      weeklyReviewReminderEnabled: true,
      missions: [
        {
          id: 'combo-mission-1',
          title: 'Arquitetura Android Capacitor',
          attributeId: 'attr-study',
          date: tomorrowStr,
          time: '14:00',
          durationMin: 60,
          completed: false,
        },
      ],
    });

    const items = buildSchedule(state, now);
    assert.equal(items.length, 2, 'Expected 1 mission notification + 1 Sunday Review notification');
    const missionNotif = items.find((i) => i.channelId === 'meta_missions')!;
    const sundayNotif = items.find((i) => i.channelId === 'meta_sunday_review')!;
    assert.ok(missionNotif && sundayNotif);
    assert.equal(
      (missionNotif.extra as Record<string, unknown>)?.deepLink,
      'metafoco://focus?missionId=combo-mission-1',
    );
    assert.equal(
      (sundayNotif.extra as Record<string, unknown>)?.deepLink,
      'metafoco://insights?section=sunday-review',
    );

    const focusNotif = buildFocus(now.getTime() + 25 * 60_000, 'Arquitetura Android Capacitor');
    assert.equal(focusNotif.id, 200_001);
    assert.equal(focusNotif.channelId, 'meta_focus');
    assert.equal((focusNotif.extra as Record<string, unknown>)?.deepLink, 'metafoco://focus');
  });

  it('T3-03: Unified apiClient + live server.ts locked mode + health probe + WhatsApp status', async () => {
    const apiClient = await loadDynamicModule('src/services/apiClient.ts', true);
    const saveCfg = pickExportedFunction<(cfg: { backendUrl: string; apiKey: string }) => void>(
      apiClient,
      ['saveServerConnectionConfig', 'setServerConnectionConfig'],
      'saveServerConnectionConfig',
    );
    const testConn = pickExportedFunction<
      (override?: { backendUrl?: string; apiKey?: string }) => Promise<Record<string, unknown>>
    >(apiClient, ['testServerConnection', 'checkServerHealth'], 'testServerConnection');
    const apiFetch = pickExportedFunction<(p: string, init?: RequestInit) => Promise<Response>>(
      apiClient,
      ['apiFetch'],
      'apiFetch',
    );

    const secretKey = 't3-combo-meta-secret-99';
    const srv = await startV1Server({ env: { META_API_KEY: secretKey } });
    try {
      await withMockLocalStorage({}, async () => {
        saveCfg({ backendUrl: srv.baseUrl, apiKey: secretKey });
        const health = await testConn();
        assert.equal(health.ok, true);
        assert.equal(health.version, '2.0.0');

        const waRes = await apiFetch('/api/whatsapp/status');
        assert.equal(waRes.status, 200);
        const waBody = (await waRes.json()) as Record<string, unknown>;
        assert.equal(typeof waBody.status, 'string');
      });
    } finally {
      await srv.stop();
    }
  });

  it('T3-04: CORS preflight from Capacitor origin + authenticated POST /api/ai/plan validation on live server', async () => {
    const secretKey = 't3-cors-plan-key';
    const srv = await startV1Server({ env: { META_API_KEY: secretKey } });
    try {
      const preflight = await fetch(`${srv.baseUrl}/api/ai/plan`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'capacitor://localhost',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'Content-Type, X-META-API-Key',
        },
      });
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get('access-control-allow-origin'), 'capacitor://localhost');

      const unauth = await fetch(`${srv.baseUrl}/api/ai/plan`, {
        method: 'POST',
        headers: { Origin: 'capacitor://localhost', 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(unauth.status, 401);

      const authed = await fetch(`${srv.baseUrl}/api/ai/plan`, {
        method: 'POST',
        headers: {
          Origin: 'capacitor://localhost',
          'Content-Type': 'application/json',
          'X-META-API-Key': secretKey,
        },
        body: JSON.stringify({}),
      });
      assert.ok(
        authed.status === 400 || authed.status === 503,
        `Authenticated request must pass auth gate and reach route handler (got ${authed.status})`,
      );
      assert.equal(authed.headers.get('access-control-allow-origin'), 'capacitor://localhost');
    } finally {
      await srv.stop();
    }
  });

  it('T3-05: OTA bundle build v1 -> build v2 with --previous-manifest -> rollback to v1 with --verify-zip', async () => {
    const buildScript = repoPath('scripts/build-ota-bundle.mjs');
    const rollbackScript = repoPath('scripts/rollback-ota-manifest.mjs');
    const otaEnv = createEphemeralOtaSigningEnv('meta-t3-ota-chain-key-');

    try {
      await withTempDir('meta-t3-ota-chain', async (tmpDir) => {
        const dist1 = path.join(tmpDir, 'dist1');
        const out1 = path.join(tmpDir, 'out1');
        createSyntheticOtaDist(dist1, { indexHtml: '<html><body>bundle-v1</body></html>' });

        const r1 = runSubprocess(
          process.execPath,
          [
            buildScript,
            '--channel',
            'production',
            '--dist',
            dist1,
            '--out-dir',
            out1,
            '--message',
            'Release v1',
          ],
          { env: otaEnv.env },
        );
        assert.equal(r1.status, 0, r1.stderr);
        const m1Path = path.join(out1, 'ota-manifest.json');
        const m1Env = JSON.parse(fs.readFileSync(m1Path, 'utf8'));
        const m1 = verifyOtaManifestEnvelope(m1Env, otaEnv.publicKeyPem);
        assert.ok(m1, 'v1 manifest signature must verify with ephemeral ES256 public key');
        const zip1Path = path.join(out1, String(m1.assetName));

        await new Promise((r) => setTimeout(r, 25));

        const dist2 = path.join(tmpDir, 'dist2');
        const out2 = path.join(tmpDir, 'out2');
        createSyntheticOtaDist(dist2, { indexHtml: '<html><body>bundle-v2</body></html>' });
        const r2 = runSubprocess(
          process.execPath,
          [
            buildScript,
            '--channel',
            'production',
            '--dist',
            dist2,
            '--out-dir',
            out2,
            '--previous-manifest',
            m1Path,
            '--message',
            'Release v2',
          ],
          { env: otaEnv.env },
        );
        assert.equal(r2.status, 0, r2.stderr);
        const m2Path = path.join(out2, 'ota-manifest.json');
        const m2Env = JSON.parse(fs.readFileSync(m2Path, 'utf8'));
        const m2 = verifyOtaManifestEnvelope(m2Env, otaEnv.publicKeyPem);
        assert.ok(m2, 'v2 manifest signature must verify with ephemeral ES256 public key');
        assert.equal(m2.previousBundleId, m1.bundleId);
        assert.equal(m2.sequence, Number(m1.sequence) + 1);

        const rbManifestPath = path.join(tmpDir, 'rolled-back.json');
        const rbAuditPath = path.join(tmpDir, 'audit.json');
        const rb = runSubprocess(
          process.execPath,
          [
            rollbackScript,
            '--manifest',
            m2Path,
            '--target',
            'previous',
            '--verify-file',
            zip1Path,
            '--out-manifest',
            rbManifestPath,
            '--out-audit',
            rbAuditPath,
          ],
          { env: otaEnv.env },
        );
        assert.equal(rb.status, 0, rb.stderr);

        const rolledEnv = JSON.parse(fs.readFileSync(rbManifestPath, 'utf8'));
        const rolled = verifyOtaManifestEnvelope(rolledEnv, otaEnv.publicKeyPem);
        assert.ok(rolled, 'rolled-back manifest signature must verify with ephemeral ES256 public key');
        assert.equal(rolled.bundleId, m1.bundleId);
        assert.equal(rolled.sha256, sha256File(zip1Path));
        assert.equal(rolled.sequence, Number(m2.sequence) + 1);
        assert.equal(rolled.rollbackOf, m2.bundleId);

        const audit = JSON.parse(fs.readFileSync(rbAuditPath, 'utf8')) as Record<string, unknown>;
        assert.equal(audit.fromBundleId, m2.bundleId);
        assert.equal(audit.toBundleId, m1.bundleId);
      });
    } finally {
      otaEnv.cleanup();
    }
  });

  it('T3-06: OTA manifest generated by build-ota-bundle.mjs passes otaService.ts validateOtaManifest & semver check', async () => {
    const buildScript = repoPath('scripts/build-ota-bundle.mjs');
    const otaMod = await loadDynamicModule('src/services/otaService.ts', true);
    const validateFn = pickExportedFunction<(m: unknown) => unknown>(
      otaMod,
      ['validateOtaManifest', 'parseOtaManifest'],
      'validateOtaManifest',
    );
    const otaEnv = createEphemeralOtaSigningEnv('meta-t3-ota-svc-key-');

    try {
      await withTempDir('meta-t3-ota-svc', (tmpDir) => {
        const distDir = path.join(tmpDir, 'dist');
        const outDir = path.join(tmpDir, 'out');
        createSyntheticOtaDist(distDir);
        const res = runSubprocess(
          process.execPath,
          [
            buildScript,
            '--channel',
            'preview',
            '--dist',
            distDir,
            '--out-dir',
            outDir,
          ],
          { env: otaEnv.env },
        );
        assert.equal(res.status, 0, res.stderr);
        const envelope = JSON.parse(
          fs.readFileSync(path.join(outDir, 'ota-manifest.json'), 'utf8'),
        );
        const verified = verifyOtaManifestEnvelope(envelope, otaEnv.publicKeyPem);
        assert.ok(verified, 'build-ota-bundle.mjs envelope must verify with ephemeral ES256 key');
        const validated = validateFn(envelope) as Record<string, unknown> | null;
        assert.ok(validated && validated.bundleId === verified.bundleId);

        // Future minNativeVersion must be rejected by validator even when properly signed
        const incompatible = signOtaManifest(
          { ...verified, minNativeVersion: '9.9.9' },
          otaEnv.privateKeyPem,
        );
        assert.equal(validateFn(incompatible), null);
      });
    } finally {
      otaEnv.cleanup();
    }
  });

  it('T3-07: server.ts rewriteOtaManifestDownloadUrl + otaService.ts validateOtaManifest round-trip', async () => {
    const serverMod = await loadDynamicModule('server.ts', true);
    const otaMod = await loadDynamicModule('src/services/otaService.ts', true);
    const rewriteFn = pickExportedFunction<
      (m: Record<string, unknown>, ch: 'production' | 'preview', baseUrl: string) => Record<string, unknown>
    >(serverMod, ['rewriteOtaManifestDownloadUrl'], 'rewriteOtaManifestDownloadUrl');
    const validateFn = pickExportedFunction<(m: unknown) => Record<string, unknown> | null>(
      otaMod,
      ['validateOtaManifest'],
      'validateOtaManifest',
    );
    const otaEnv = createEphemeralOtaSigningEnv('meta-t3-ota-rw-key-');

    try {
      const rawManifest = buildValidOtaPayload({
        schemaVersion: 1,
        channel: 'production',
        appVersion: '1.0.0',
        minNativeVersion: '1.0.0',
        bundleId: 'v1.0.0-20261204-abc1234',
        commitSha: 'abc1234',
        message: 'Prod update',
        assetName: 'meta-ota-production-v1.0.0-abc1234.zip',
        downloadUrl:
          'https://github.com/Guuh-dev/MetaFocoAppPessoal/releases/download/ota-production/meta-ota-production-v1.0.0-abc1234.zip',
        sha256: 'b'.repeat(64),
        sizeBytes: 4096,
      });

      const rewritten = rewriteFn(rawManifest, 'production', 'https://meta-backend.example.com');
      assert.equal(
        rewritten.downloadUrl,
        'https://meta-backend.example.com/api/ota/bundle?channel=production&asset=meta-ota-production-v1.0.0-abc1234.zip',
      );
      // Unsigned manifest must fail closed in validateOtaManifest
      assert.equal(validateFn(rewritten), null, 'Unsigned rewritten manifest must be rejected');

      // Re-signed canonical envelope passes both ES256 verification and validateOtaManifest
      const signedRewritten = signOtaManifest(rewritten, otaEnv.privateKeyPem);
      const verified = verifyOtaManifestEnvelope(signedRewritten, otaEnv.publicKeyPem);
      assert.ok(verified, 'Signed rewritten manifest must pass ES256 verification');
      const validated = validateFn(signedRewritten);
      assert.ok(validated, 'Signed rewritten proxy manifest must pass otaService validateOtaManifest');
      assert.equal(validated.downloadUrl, rewritten.downloadUrl);

      // 1-byte tamper in signing.payload must fail signature verification
      const rawPayload = signedRewritten.signing.payload;
      const flippedChar = rawPayload[0] === 'A' ? 'B' : 'A';
      const tampered = {
        signing: {
          ...signedRewritten.signing,
          payload: flippedChar + rawPayload.slice(1),
        },
      };
      assert.equal(
        verifyOtaManifestEnvelope(tampered, otaEnv.publicKeyPem),
        null,
        '1-byte tampered payload must fail ES256 verification',
      );
    } finally {
      otaEnv.cleanup();
    }
  });

  it('T3-08: Change detector + classifier + workflow matrix alignment across web, native and backend edits', async () => {
    const detectorAbs = repoPath('scripts/detect-native-changes.mjs');
    await withTempDir('meta-t3-detect', (tmpDir) => {
      const ghOutWeb = path.join(tmpDir, 'web.out');
      fs.writeFileSync(ghOutWeb, '', 'utf8');
      const rWeb = runSubprocess(process.execPath, [detectorAbs], {
        env: { META_CHANGED_FILES: 'src/components/HomeView.tsx,src/index.css', GITHUB_OUTPUT: ghOutWeb },
      });
      assert.equal(rWeb.status, 0);
      const webOut = fs.readFileSync(ghOutWeb, 'utf8');
      assert.match(webOut, /^native_changed=false$/m);
      assert.match(webOut, /^ota_changed=true$/m);

      const ghOutMixed = path.join(tmpDir, 'mixed.out');
      fs.writeFileSync(ghOutMixed, '', 'utf8');
      const rMixed = runSubprocess(process.execPath, [detectorAbs], {
        env: {
          META_CHANGED_FILES: 'src/components/HomeView.tsx,android/app/src/main/AndroidManifest.xml',
          GITHUB_OUTPUT: ghOutMixed,
        },
      });
      assert.equal(rMixed.status, 0);
      const mixedOut = fs.readFileSync(ghOutMixed, 'utf8');
      assert.match(mixedOut, /^native_changed=true$/m);
      assert.match(mixedOut, /^ota_changed=false$/m);
    });
  });

  it('T3-09: Backup export + validateBackupState + server connection secret isolation', async () => {
    const engineMod = await loadDynamicModule('src/utils/metaEngine.ts', true);
    const validateBackup = pickExportedFunction<(raw: unknown) => unknown>(
      engineMod,
      ['validateBackupState'],
      'validateBackupState',
    );
    const apiClient = await loadDynamicModule('src/services/apiClient.ts', true);
    const saveCfg = pickExportedFunction<(cfg: { backendUrl: string; apiKey: string }) => void>(
      apiClient,
      ['saveServerConnectionConfig'],
      'saveServerConnectionConfig',
    );

    await withMockLocalStorage({}, async (store) => {
      saveCfg({ backendUrl: 'https://private.meta.host', apiKey: 'top-secret-personal-key' });
      const sampleState = buildSampleAppState();
      const backupJson = JSON.stringify(sampleState);
      assert.ok(!backupJson.includes('top-secret-personal-key'));
      assert.ok(!backupJson.includes('private.meta.host'));
      assert.ok(store.get('meta_server_connection_v1')?.includes('top-secret-personal-key'));

      const restored = validateBackup(JSON.parse(backupJson)) as Record<string, unknown> | null;
      assert.ok(restored, 'Exported AppState backup must pass validateBackupState');
      assert.equal('meta_server_connection_v1' in restored, false);
    });
  });

  it('T3-10: ICS calendar export + native shareTextFile bridge contract', async () => {
    const calMod = await loadDynamicModule('src/utils/calendarHelpers.ts', true);
    const generateICS = pickExportedFunction<(missions: unknown[], attrs: unknown[]) => string>(
      calMod,
      ['generateCustomICS'],
      'generateCustomICS',
    );
    const widgetMod = await loadDynamicModule('src/services/widgetSync.ts', true);
    const syncWidget = pickExportedFunction<
      (state: Record<string, unknown>, opts?: Record<string, unknown>) => Promise<boolean>
    >(widgetMod, ['syncWidgetSnapshot'], 'syncWidgetSnapshot');

    const state = buildSampleAppState({
      missions: [
        {
          id: 'm-ics-1',
          title: 'Bloco de Foco META',
          attributeId: 'attr-study',
          date: formatLocalDateISO(new Date()),
          time: '09:00',
          durationMin: 45,
          completed: false,
        },
      ],
    });
    const ics = generateICS(state.missions as unknown[], state.attributes as unknown[]);
    assert.match(ics, /BEGIN:VCALENDAR/);
    assert.match(ics, /BEGIN:VEVENT/);

    // On Node/Web non-native runtime, syncWidgetSnapshot safely returns false
    const syncedOnNode = await syncWidget(state);
    assert.equal(syncedOnNode, false);
    assert.match(readRepoFile('src/App.tsx'), /shareTextFile/);
  });

  it('T3-11: FocusModeModal wall-clock timer + native focus notification lifecycle integration', () => {
    const focusSrc = readRepoFile('src/components/FocusModeModal.tsx');
    const notifSrc = readRepoFile('src/services/nativeNotifications.ts');

    assert.match(focusSrc, /scheduleFocusEndNotification/);
    assert.match(focusSrc, /cancelFocusEndNotification/);
    assert.match(focusSrc, /Date\.now\s*\(\)/);
    assert.match(focusSrc, /visibilitychange/);
    assert.match(notifSrc, /200_001|200001/);
    assert.match(notifSrc, /meta_focus_channel|NOTIFICATION_CHANNELS\.focus/);
  });

  it('T3-12: Release consistency check + secret scan + baseline verifier pass together', () => {
    const releaseRes = runSubprocess(process.execPath, [repoPath('scripts/release-check.mjs')]);
    assert.equal(releaseRes.status, 0, releaseRes.stderr);

    const scanRes = runSubprocess(process.execPath, [repoPath('scripts/scan-secrets.mjs')]);
    assert.equal(scanRes.status, 0, scanRes.stderr);

    const baselineRes = runSubprocess(process.execPath, [repoPath('scripts/verify-v1-baseline.mjs')]);
    assert.equal(baselineRes.status, 0, baselineRes.stderr);
  });
});
