import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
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
  repoPath,
  runSubprocess,
  sha256File,
  startV1Server,
  withMockLocalStorage,
  withTempDir,
} from './helpers.ts';
import {
  createEphemeralOtaSigningEnv,
  listZipEntriesPortable,
  verifyOtaManifestEnvelope,
} from './otaTestFixtures.ts';

describe('Tier 4 — End-to-End User & Production Scenarios (5 full lifecycles)', () => {
  it('T4-01: Full Native User Day Lifecycle — missions, overdue priority, widget snapshot, local notifications & focus session', async () => {
    const widgetMod = await loadDynamicModule('src/services/widgetSync.ts', true);
    const notifMod = await loadDynamicModule('src/services/nativeNotifications.ts', true);
    const engineMod = await loadDynamicModule('src/utils/metaEngine.ts', true);

    const buildSnapshot = pickExportedFunction<
      (
        state: unknown,
        opts: { now?: Date; focusActive?: boolean; prefersLight?: boolean },
      ) => Record<string, unknown>
    >(widgetMod, ['buildWidgetSnapshot'], 'buildWidgetSnapshot');
    const buildSchedule = pickExportedFunction<
      (state: unknown, now?: Date) => Array<Record<string, unknown>>
    >(notifMod, ['buildNotificationSchedule'], 'buildNotificationSchedule');
    const toggleMission = pickExportedFunction<
      (state: Record<string, unknown>, id: string, todayStr: string) => { nextState: Record<string, unknown> }
    >(engineMod, ['toggleMissionCompletionInState'], 'toggleMissionCompletionInState');

    const now = new Date();
    const todayStr = formatLocalDateISO(now);
    const yesterdayStr = addDaysLocalISO(now, -1);
    const tomorrowStr = addDaysLocalISO(now, 1);

    const initialState = buildSampleAppState({
      theme: 'obsidian',
      notificationsEnabled: true,
      weeklyReviewReminderEnabled: true,
      missions: [
        {
          id: 'm-overdue-1',
          title: 'Fechar relatório semanal',
          attributeId: 'attr-business',
          date: yesterdayStr,
          time: '17:00',
          durationMin: 45,
          completed: false,
        },
        {
          id: 'm-tomorrow-1',
          title: 'Estudo Kotlin Android',
          attributeId: 'attr-study',
          date: tomorrowStr,
          time: '10:30',
          durationMin: 60,
          completed: false,
        },
      ],
    });

    // 1. Initial widget snapshot prioritizes overdue mission
    const snap1 = buildSnapshot(initialState, { now, focusActive: true });
    const list1 = snap1.upcomingMissions as Array<{ id: string; overdue: boolean }>;
    assert.equal(list1[0].id, 'm-overdue-1');
    assert.equal(list1[0].overdue, true);

    // 2. Notification schedule includes tomorrow's mission + Sunday review (skips yesterday's past mission)
    const schedule1 = buildSchedule(initialState, now);
    assert.equal(schedule1.length, 2);

    // 3. User completes the overdue mission -> XP increases & widget snapshot updates
    const { nextState } = toggleMission(initialState, 'm-overdue-1', todayStr);
    const snap2 = buildSnapshot(nextState, { now, focusActive: false });
    const list2 = snap2.upcomingMissions as Array<{ id: string; overdue: boolean }>;
    assert.equal(list2.length, 1);
    assert.equal(list2[0].id, 'm-tomorrow-1');
  });

  it('T4-02: Complete Self-Hosted OTA Lifecycle — build v1 -> build v2 -> tamper detection -> verified rollback', async () => {
    const buildScript = repoPath('scripts/build-ota-bundle.mjs');
    const rollbackScript = repoPath('scripts/rollback-ota-manifest.mjs');
    const otaEnv = createEphemeralOtaSigningEnv('meta-t4-ota-e2e-key-');
    const untrustedEnv = createEphemeralOtaSigningEnv('meta-t4-ota-untrusted-key-');

    try {
      await withTempDir('meta-t4-ota-e2e', async (tmpDir) => {
        const dist1 = path.join(tmpDir, 'dist-v1');
        const out1 = path.join(tmpDir, 'out-v1');
        createSyntheticOtaDist(dist1, { indexHtml: '<html><body>ota-release-1</body></html>' });

        const b1 = runSubprocess(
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
            'OTA Production Release 1',
          ],
          { env: otaEnv.env },
        );
        assert.equal(b1.status, 0, b1.stderr);
        const m1Path = path.join(out1, 'ota-manifest.json');
        const m1Env = JSON.parse(fs.readFileSync(m1Path, 'utf8'));
        const m1 = verifyOtaManifestEnvelope(m1Env, otaEnv.publicKeyPem);
        assert.ok(m1, 'v1 manifest must verify with trusted ephemeral ES256 public key');
        assert.equal(
          verifyOtaManifestEnvelope(m1Env, untrustedEnv.publicKeyPem),
          null,
          'v1 manifest must fail verification with untrusted public key',
        );
        const zip1Path = path.join(out1, String(m1.assetName));

        // Verify bloat/SW/maps stripped from v1 zip
        const zip1Entries = listZipEntriesPortable(zip1Path);
        assert.ok(zip1Entries.includes('index.html'));
        assert.ok(!zip1Entries.some((e) => e.includes('aistudio') || e.endsWith('.map') || e.endsWith('sw.js')));

        await new Promise((r) => setTimeout(r, 25));

        const dist2 = path.join(tmpDir, 'dist-v2');
        const out2 = path.join(tmpDir, 'out-v2');
        createSyntheticOtaDist(dist2, { indexHtml: '<html><body>ota-release-2</body></html>' });
        const b2 = runSubprocess(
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
            'OTA Production Release 2',
          ],
          { env: otaEnv.env },
        );
        assert.equal(b2.status, 0, b2.stderr);
        const m2Path = path.join(out2, 'ota-manifest.json');
        const m2Env = JSON.parse(fs.readFileSync(m2Path, 'utf8'));
        const m2 = verifyOtaManifestEnvelope(m2Env, otaEnv.publicKeyPem);
        assert.ok(m2, 'v2 manifest must verify with trusted ephemeral ES256 public key');
        assert.equal(m2.sequence, Number(m1.sequence) + 1);

        // Tampered zip must be rejected by rollback script
        const tamperedZip = path.join(tmpDir, 'tampered.zip');
        fs.copyFileSync(zip1Path, tamperedZip);
        fs.appendFileSync(tamperedZip, Buffer.from([0x42]));
        const badOut = path.join(tmpDir, 'bad-out.json');
        const badRb = runSubprocess(
          process.execPath,
          [
            rollbackScript,
            '--manifest',
            m2Path,
            '--target',
            'previous',
            '--verify-file',
            tamperedZip,
            '--out-manifest',
            badOut,
          ],
          { env: otaEnv.env },
        );
        assert.notEqual(badRb.status, 0, 'Tampered zip must abort rollback');
        assert.equal(fs.existsSync(badOut), false);

        // Authentic zip succeeds and restores v1 manifest with higher monotonic sequence
        const goodOut = path.join(tmpDir, 'good-out.json');
        const goodRb = runSubprocess(
          process.execPath,
          [
            rollbackScript,
            '--manifest',
            m2Path,
            '--target',
            String(m1.bundleId),
            '--verify-file',
            zip1Path,
            '--out-manifest',
            goodOut,
          ],
          { env: otaEnv.env },
        );
        assert.equal(goodRb.status, 0, goodRb.stderr);
        const restoredEnv = JSON.parse(fs.readFileSync(goodOut, 'utf8'));
        const restored = verifyOtaManifestEnvelope(restoredEnv, otaEnv.publicKeyPem);
        assert.ok(restored, 'restored manifest must verify with trusted ephemeral ES256 public key');
        assert.equal(restored.bundleId, m1.bundleId);
        assert.equal(restored.sha256, sha256File(zip1Path));
        assert.equal(restored.sequence, Number(m2.sequence) + 1);
        assert.equal(restored.rollbackOf, m2.bundleId);
      });
    } finally {
      otaEnv.cleanup();
      untrustedEnv.cleanup();
    }
  });

  it('T4-03: Mobile Google OAuth PKCE Bridge — start -> XSS/state replay defense -> callback -> single-use handoff', async () => {
    const bridgeMod = await loadDynamicModule('server.ts', true);
    const createBridge = pickExportedFunction<
      (deps: Record<string, unknown>) => {
        handleStart: (req: unknown, res: unknown) => void;
        handleCallback: (req: unknown, res: unknown) => Promise<void>;
        handleExchange: (req: unknown, res: unknown) => void;
      }
    >(bridgeMod, ['createGoogleOAuthBridge'], 'createGoogleOAuthBridge');

    const bridge = createBridge({
      getConfig: () => ({
        clientId: 'client-123.apps.googleusercontent.com',
        clientSecret: 'secret-456',
        appUrl: 'https://meta.example.com',
        configured: true,
      }),
      fetchFn: async (input: URL | RequestInfo) => {
        const url = String(input);
        if (url.includes('oauth2.googleapis.com/token')) {
          return new Response(
            JSON.stringify({
              access_token: 'ya29.mock-native-access-token',
              expires_in: 3599,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            email: 'guuh@metafoco.app',
            name: 'Guuh Dev',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    const app = (await import('express')).default();
    app.use((await import('express')).default.json());
    app.post('/api/auth/google/start', bridge.handleStart as never);
    app.get('/api/auth/google/callback', bridge.handleCallback as never);
    app.post('/api/auth/google/exchange', bridge.handleExchange as never);

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      // 1. Start PKCE flow
      const startRes = await fetch(`${baseUrl}/api/auth/google/start`, { method: 'POST' });
      assert.equal(startRes.status, 200);
      const { state } = (await startRes.json()) as { authUrl: string; state: string };

      // 2. Callback exchanges code and emits deep link with single-use handoff
      const cbRes = await fetch(
        `${baseUrl}/api/auth/google/callback?state=${encodeURIComponent(state)}&code=valid-google-code`,
      );
      assert.equal(cbRes.status, 200);
      const html = await cbRes.text();
      assert.ok(!html.includes('ya29.mock-native-access-token'), 'HTML must never embed raw access_token');
      const handoffMatch = html.match(/app\.metafoco\.android:\/\/auth\/callback\?handoff=([A-Za-z0-9_-]+)/);
      assert.ok(handoffMatch, 'Callback HTML must contain native deep link with handoff code');
      const handoff = handoffMatch[1];

      // 3. Replaying the same state must fail with 400
      const replayStateRes = await fetch(
        `${baseUrl}/api/auth/google/callback?state=${encodeURIComponent(state)}&code=valid-google-code`,
      );
      assert.equal(replayStateRes.status, 400);

      // 4. First handoff exchange succeeds
      const ex1 = await fetch(`${baseUrl}/api/auth/google/exchange`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ handoff }),
      });
      assert.equal(ex1.status, 200);
      const tokenPayload = (await ex1.json()) as Record<string, unknown>;
      assert.equal(tokenPayload.accessToken, 'ya29.mock-native-access-token');

      // 5. Second handoff exchange (replay) is rejected with 401
      const ex2 = await fetch(`${baseUrl}/api/auth/google/exchange`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ handoff }),
      });
      assert.equal(ex2.status, 401);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('T4-04: Security Boundary Defense — secret scanner catches leaks while passing clean repo', async () => {
    const scanAbs = repoPath('scripts/scan-secrets.mjs');
    const cleanRun = runSubprocess(process.execPath, [scanAbs]);
    assert.equal(cleanRun.status, 0, cleanRun.stderr);

    await withTempDir('meta-t4-sec', (tmpDir) => {
      const leakedKey = 'AIza' + 'Sy' + 'Z'.repeat(33);
      fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
      fs.writeFileSync(path.join(tmpDir, 'src', 'leak.ts'), `export const k = "${leakedKey}";\n`, 'utf8');
      const leakRun = runSubprocess(process.execPath, [scanAbs, '--root', tmpDir]);
      assert.notEqual(leakRun.status, 0, 'Scanner must fail when unallowlisted Google API key is present');
    });
  });

  it('T4-05: Standalone Production Server Lifecycle — locked API key auth, health check, unknown route 404 & graceful SIGTERM', async () => {
    const apiKey = 't4-prod-meta-api-key-2026';
    const srv = await startV1Server({
      mode: 'production',
      env: { META_API_KEY: apiKey },
    });
    let stopInfo: { exitCode: number | null; signal: NodeJS.Signals | null };
    try {
      const healthRes = await fetch(`${srv.baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      const health = (await healthRes.json()) as Record<string, unknown>;
      assert.equal(health.ok, true);
      assert.equal(health.authRequired, true);
      assert.equal(health.version, '2.0.0');

      const denied = await fetch(`${srv.baseUrl}/api/whatsapp/status`);
      assert.equal(denied.status, 401);

      const allowed = await fetch(`${srv.baseUrl}/api/whatsapp/status`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      assert.equal(allowed.status, 200);

      const notFound = await fetch(`${srv.baseUrl}/api/does-not-exist`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      assert.equal(notFound.status, 404);
      assert.match(notFound.headers.get('content-type') ?? '', /application\/json/i);
    } finally {
      stopInfo = await srv.stop();
    }
    assert.notEqual(stopInfo.signal, 'SIGKILL', 'Server must exit cleanly on SIGTERM');
  });
});
