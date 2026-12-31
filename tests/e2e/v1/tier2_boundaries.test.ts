import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { describe, it } from 'node:test';
import {
  ALL_WORKFLOW_FILES,
  REPO_ROOT,
  addDaysLocalISO,
  buildSampleAppState,
  compareSemver,
  createSyntheticOtaDist,
  extractWorkflowSteps,
  formatLocalDateISO,
  loadDynamicModule,
  parseYamlWithYq,
  pickExportedFunction,
  readRepoFile,
  readRepoJson,
  repoPath,
  runSubprocess,
  startV1Server,
  withMockLocalStorage,
  withTempDir,
} from './helpers.ts';
import {
  createEphemeralOtaSigningEnv,
  verifyOtaManifestEnvelope,
} from './otaTestFixtures.ts';

function asRecord(value: unknown, label: string): Record<string, unknown> {
  assert.ok(
    value !== null && typeof value === 'object' && !Array.isArray(value),
    `Expected ${label} to be an object`,
  );
  return value as Record<string, unknown>;
}

describe('Tier 2 — Area 1: Capacitor 8, Android & Repo Hygiene Boundaries (F01, F02, F09, F10)', () => {
  it('T2-A1-01: git hygiene — dev-dist untracked, zero sensitive/plan files tracked, git check-ignore covers build/signing/env', () => {
    const devDistTracked = runSubprocess('git', ['ls-files', 'dev-dist']);
    assert.equal(devDistTracked.status, 0, `git ls-files dev-dist failed: ${devDistTracked.stderr}`);
    assert.equal(
      devDistTracked.stdout.trim(),
      '',
      `dev-dist/ must have zero tracked files (found:\n${devDistTracked.stdout})`,
    );

    const allTrackedRes = runSubprocess('git', ['ls-files']);
    assert.equal(allTrackedRes.status, 0);
    const tracked = allTrackedRes.stdout.split(/\r?\n/).filter(Boolean);
    const forbiddenTrackedPatterns = [
      // Allow only the sanitized local templates; forbid real env files and any other .env.*.
      /^\.env($|\.(?!example$|staging\.example$))/,
      /^\.whatsapp-auth\//,
      /\.(jks|keystore|p12)$/i,
      /^PROJECT\.md$/,
      /^TEST_INFRA\.md$/,
      /^TEST_READY\.md$/,
      /^\.agents\//,
    ];
    for (const file of tracked) {
      for (const pat of forbiddenTrackedPatterns) {
        assert.ok(!pat.test(file), `Forbidden file is tracked in git: ${file}`);
      }
    }

    const mustBeIgnored = [
      'dev-dist/sw.js',
      'android/app/build/outputs/apk/debug/app-debug.apk',
      'android/.gradle/cache',
      'android/local.properties',
      'release.keystore',
      'upload.jks',
      '.env',
      '.whatsapp-auth/creds.json',
    ];
    for (const syntheticPath of mustBeIgnored) {
      const check = runSubprocess('git', ['check-ignore', '--no-index', syntheticPath]);
      assert.equal(
        check.status,
        0,
        `.gitignore must ignore "${syntheticPath}" (git check-ignore exited ${check.status})`,
      );
    }
  });

  it('T2-A1-02: tsconfig.json excludes android and dev-dist alongside dist', () => {
    const tsconfig = readRepoJson<{ exclude?: string[] }>('tsconfig.json');
    const exclude = tsconfig.exclude ?? [];
    assert.ok(Array.isArray(exclude), 'tsconfig.json exclude must be an array');
    assert.ok(exclude.some((e) => /^dist(\/\*\*)?$/.test(e)), 'tsconfig.json must exclude dist');
    assert.ok(exclude.some((e) => /^android(\/\*\*)?$/.test(e)), 'tsconfig.json must exclude android');
    assert.ok(exclude.some((e) => /^dev-dist(\/\*\*)?$/.test(e)), 'tsconfig.json must exclude dev-dist');
  });

  it('T2-A1-03: installed node_modules/@grpc/grpc-js resolves CVE GHSA-m9gg-hp2v-232j (>= 1.14.5)', () => {
    const pkg = readRepoJson<{ overrides?: Record<string, string> }>('package.json');
    const overrideVer = pkg.overrides?.['@grpc/grpc-js'];
    assert.ok(
      typeof overrideVer === 'string' && compareSemver(overrideVer, '1.14.5') >= 0,
      `package.json overrides["@grpc/grpc-js"] must be >= 1.14.5 (got ${String(overrideVer)})`,
    );

    const installedPath = repoPath('node_modules/@grpc/grpc-js/package.json');
    assert.ok(fs.existsSync(installedPath), 'node_modules/@grpc/grpc-js/package.json must exist on disk');
    const installed = JSON.parse(fs.readFileSync(installedPath, 'utf8')) as { version?: string };
    assert.ok(
      typeof installed.version === 'string' && compareSemver(installed.version, '1.14.5') >= 0,
      `Installed @grpc/grpc-js must be >= 1.14.5 (got "${String(installed.version)}")`,
    );
  });

  it('T2-A1-04: AndroidManifest.xml rejects allowBackup=true, global cleartext traffic & invasive permissions', () => {
    const manifest = readRepoFile('android/app/src/main/AndroidManifest.xml');
    assert.doesNotMatch(manifest, /android:allowBackup="true"/, 'allowBackup="true" is forbidden');
    assert.doesNotMatch(
      manifest,
      /android:usesCleartextTraffic="true"/,
      'Global usesCleartextTraffic="true" is forbidden in main AndroidManifest.xml',
    );
    const forbiddenPermissions = [
      'READ_CONTACTS',
      'READ_SMS',
      'SEND_SMS',
      'ACCESS_FINE_LOCATION',
      'ACCESS_COARSE_LOCATION',
      'READ_CALL_LOG',
      'RECORD_AUDIO',
    ];
    for (const perm of forbiddenPermissions) {
      assert.doesNotMatch(
        manifest,
        new RegExp(`android\\.permission\\.${perm}\\b`),
        `AndroidManifest.xml must not request invasive permission ${perm}`,
      );
    }
  });

  it('T2-A1-05: nativeBridge.ts deep-link parser rejects malformed/adversarial URLs without throwing', async () => {
    const mod = await loadDynamicModule('src/services/nativeBridge.ts', true);
    const parseDeepLink = pickExportedFunction<
      (rawUrl: string) => unknown
    >(
      mod,
      ['parseMetaDeepLink', 'parseDeepLinkUrl', 'parseNativeDeepLink', 'parseDeepLink'],
      'nativeBridge deep-link parser',
    );

    // Valid deep links must parse cleanly
    const focusParsed = parseDeepLink('metafoco://focus?missionId=m-123');
    assert.ok(focusParsed !== null && focusParsed !== undefined, 'Valid metafoco://focus must parse');
    const homeParsed = parseDeepLink('metafoco://home');
    assert.ok(homeParsed !== null && homeParsed !== undefined, 'Valid metafoco://home must parse');
    const reviewParsed = parseDeepLink('metafoco://insights?section=sunday-review');
    assert.ok(reviewParsed !== null && reviewParsed !== undefined, 'Valid metafoco://insights must parse');

    // Adversarial & malformed inputs must never throw and must be rejected (null/undefined)
    const badUrls = [
      '',
      'not-a-url',
      'https://evil.com/focus',
      'http://evil.com/home',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'metafoco://unknown-route-xyz',
    ];
    for (const bad of badUrls) {
      let result: unknown;
      assert.doesNotThrow(() => {
        result = parseDeepLink(bad);
      }, `Deep-link parser threw on adversarial input "${bad}"`);
      assert.ok(
        result === null || result === undefined,
        `Adversarial/unknown deep link "${bad}" must be rejected (got ${JSON.stringify(result)})`,
      );
    }

    // Traversal parameter must not throw or crash
    assert.doesNotThrow(() => {
      parseDeepLink('metafoco://focus?missionId=../../etc/passwd');
    });
  });

  it('T2-A1-06: nativeBridge.ts async calls no-op cleanly in Node/SSR while preserving web #111312 anti-FOUC & PWA manifest', async () => {
    const mod = await loadDynamicModule('src/services/nativeBridge.ts', true);
    const safeAsyncNames = [
      'syncNativeTheme',
      'syncSystemBarsTheme',
      'syncStatusBarTheme',
      'hideNativeSplash',
      'hideSplashScreen',
      'initNativeBridge',
    ];
    let called = 0;
    for (const name of safeAsyncNames) {
      const fn = mod[name];
      if (typeof fn !== 'function') continue;
      called += 1;
      await assert.doesNotReject(async () => {
        if (name.toLowerCase().includes('theme')) {
          await (fn as (t: string) => Promise<unknown>)('obsidian');
        } else {
          await (fn as () => Promise<unknown>)();
        }
      }, `nativeBridge.${name} threw in Node/web environment`);
    }
    assert.ok(called >= 1, `Expected >= 1 async bridge function in nativeBridge.ts (exports: ${Object.keys(mod).join(', ')})`);

    const indexHtml = readRepoFile('index.html');
    assert.match(indexHtml, /#111312/i, 'index.html must preserve #111312 anti-FOUC dark theme-color');
    const viteCfg = readRepoFile('vite.config.ts');
    assert.match(viteCfg, /theme_color\s*:\s*['"]#111312['"]/i, 'vite.config.ts must preserve PWA #111312 theme_color');
  });
});

describe('Tier 2 — Area 2: Kotlin Android Home Screen Widget Boundaries (F11)', () => {
  it('T2-A2-01: widget snapshot handles 0-missions empty state with zero NaN & valid integer weeklyPercent', async () => {
    const mod = await loadDynamicModule('src/services/widgetSync.ts', true);
    const buildSnapshot = pickExportedFunction<
      (state: Record<string, unknown>) => Record<string, unknown>
    >(
      mod,
      ['buildWidgetSnapshot', 'createWidgetSnapshot', 'computeWidgetSnapshot'],
      'widget snapshot builder',
    );

    const state = buildSampleAppState({ theme: 'obsidian', missions: [] });
    const snap = asRecord(buildSnapshot(state), 'empty WidgetSnapshot');
    assert.equal(snap.totalMissions, 0);
    assert.equal(snap.completedMissions, 0);
    assert.equal(snap.overdueCount, 0);
    assert.deepEqual(snap.upcomingMissions, []);
    assert.ok(
      typeof snap.weeklyPercent === 'number' &&
        Number.isInteger(snap.weeklyPercent) &&
        !Number.isNaN(snap.weeklyPercent) &&
        snap.weeklyPercent >= 0 &&
        snap.weeklyPercent <= 100,
      `weeklyPercent must be finite integer 0..100 for empty missions (got ${String(snap.weeklyPercent)})`,
    );
  });

  it('T2-A2-02: widget snapshot strictly caps upcomingMissions at 3 when >3 pending missions exist', async () => {
    const mod = await loadDynamicModule('src/services/widgetSync.ts', true);
    const buildSnapshot = pickExportedFunction<
      (state: Record<string, unknown>) => Record<string, unknown>
    >(
      mod,
      ['buildWidgetSnapshot', 'createWidgetSnapshot', 'computeWidgetSnapshot'],
      'widget snapshot builder',
    );

    const today = formatLocalDateISO(new Date());
    const missions = Array.from({ length: 7 }, (_, i) => ({
      id: `m-cap-${i + 1}`,
      title: `Missão ${i + 1}`,
      date: today,
      time: `${String(9 + i).padStart(2, '0')}:00`,
      completed: false,
      priority: i === 0,
    }));

    const state = buildSampleAppState({ theme: 'obsidian', missions });
    const snap = asRecord(buildSnapshot(state), 'capped WidgetSnapshot');
    assert.ok(Array.isArray(snap.upcomingMissions));
    assert.equal(
      (snap.upcomingMissions as unknown[]).length,
      3,
      'upcomingMissions must strictly cap at 3 entries for Android RemoteViews',
    );
  });

  it('T2-A2-03: widget snapshot enforces overdue-first sorting, priority tie-breaking & completed/future exclusion', async () => {
    const mod = await loadDynamicModule('src/services/widgetSync.ts', true);
    const buildSnapshot = pickExportedFunction<
      (state: Record<string, unknown>) => Record<string, unknown>
    >(
      mod,
      ['buildWidgetSnapshot', 'createWidgetSnapshot', 'computeWidgetSnapshot'],
      'widget snapshot builder',
    );

    const now = new Date();
    const today = formatLocalDateISO(now);
    const old3 = addDaysLocalISO(now, -3);
    const old1 = addDaysLocalISO(now, -1);
    const tomorrow = addDaysLocalISO(now, 1);

    const state = buildSampleAppState({
      theme: 'obsidian',
      missions: [
        { id: 'm-today-low', title: 'Hoje normal cedo', date: today, time: '08:00', priority: false, completed: false },
        { id: 'm-old-1', title: 'Atrasada recente', date: old1, time: '10:00', priority: false, completed: false },
        { id: 'm-done', title: 'Concluída hoje', date: today, time: '09:00', priority: true, completed: true },
        { id: 'm-tomorrow', title: 'Amanhã', date: tomorrow, time: '09:00', priority: true, completed: false },
        { id: 'm-old-2', title: 'Atrasada mais antiga', date: old3, time: '11:00', priority: false, completed: false },
        { id: 'm-today-prio', title: 'Hoje prioritária', date: today, time: '15:00', priority: true, completed: false },
      ],
    });

    const snap = asRecord(buildSnapshot(state), 'sorted WidgetSnapshot');
    assert.equal(snap.overdueCount, 2);
    const upcoming = snap.upcomingMissions as Array<Record<string, unknown>>;
    assert.equal(upcoming.length, 3);
    assert.equal(upcoming[0].id, 'm-old-2', 'Oldest overdue mission must appear first');
    assert.equal(upcoming[0].overdue, true);
    assert.equal(upcoming[1].id, 'm-old-1', 'Second overdue mission must appear second');
    assert.equal(upcoming[1].overdue, true);
    assert.equal(upcoming[2].id, 'm-today-prio', 'Today priority mission must beat non-priority earlier time');
    assert.equal(upcoming[2].overdue, false);
    assert.ok(!upcoming.some((m) => m.id === 'm-done'), 'Completed missions must be excluded');
    assert.ok(!upcoming.some((m) => m.id === 'm-tomorrow'), 'Future missions must be excluded when overdue/today fill slots');
  });

  it('T2-A2-04: widget snapshot safely serializes pt-BR accents, emoji, HTML/quotes & 250-char titles', async () => {
    const mod = await loadDynamicModule('src/services/widgetSync.ts', true);
    const buildSnapshot = pickExportedFunction<
      (state: Record<string, unknown>) => Record<string, unknown>
    >(
      mod,
      ['buildWidgetSnapshot', 'createWidgetSnapshot', 'computeWidgetSnapshot'],
      'widget snapshot builder',
    );

    const today = formatLocalDateISO(new Date());
    const longTitle = `Missão muito longa ${'🚀'.repeat(10)} ${'A'.repeat(230)}`;
    const state = buildSampleAppState({
      theme: 'obsidian',
      missions: [
        { id: 'm-pt', title: 'Revisão — Ação & Foco (çãõé)', date: today, time: '09:00' },
        { id: 'm-xss', title: '"Drop" <script>alert(1)</script>', date: today, time: '10:00' },
        { id: 'm-long', title: longTitle, date: today, time: '11:00' },
      ],
    });

    const snap = buildSnapshot(state);
    const serialized = JSON.stringify(snap);
    const roundTripped = asRecord(JSON.parse(serialized), 'round-tripped WidgetSnapshot');
    const upcoming = roundTripped.upcomingMissions as Array<Record<string, unknown>>;
    assert.equal(upcoming.length, 3);
    for (const item of upcoming) {
      assert.ok(typeof item.title === 'string' && item.title.length > 0);
    }
  });

  it('T2-A2-05: widget snapshot maps all 4 META themes to dark/light & strict Android Color.parseColor() #RRGGBB hexes', async () => {
    const mod = await loadDynamicModule('src/services/widgetSync.ts', true);
    const buildSnapshot = pickExportedFunction<
      (state: Record<string, unknown>) => Record<string, unknown>
    >(
      mod,
      ['buildWidgetSnapshot', 'createWidgetSnapshot', 'computeWidgetSnapshot'],
      'widget snapshot builder',
    );

    const expectations: Array<{
      id: 'obsidian' | 'claude' | 'sage' | 'terracotta';
      mode: 'dark' | 'light';
      expectedBg?: string;
    }> = [
      { id: 'obsidian', mode: 'dark', expectedBg: '#111312' },
      { id: 'claude', mode: 'dark' },
      { id: 'sage', mode: 'light', expectedBg: '#FAF8F5' },
      { id: 'terracotta', mode: 'light' },
    ];

    const hexRegex = /^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$/;
    for (const exp of expectations) {
      const state = buildSampleAppState({ theme: exp.id });
      const snap = asRecord(buildSnapshot(state), `WidgetSnapshot(${exp.id})`);
      assert.equal(snap.theme, exp.mode, `Theme ${exp.id} must resolve to widget mode "${exp.mode}"`);
      if (exp.expectedBg) {
        assert.equal(
          String(snap.backgroundColor).toUpperCase(),
          exp.expectedBg.toUpperCase(),
          `Theme ${exp.id} backgroundColor must match ${exp.expectedBg}`,
        );
      }
      for (const field of ['accentColor', 'backgroundColor', 'surfaceColor', 'textColor', 'mutedTextColor']) {
        const val = String(snap[field] ?? '');
        assert.match(
          val,
          hexRegex,
          `Theme ${exp.id}.${field} must be strict #RRGGBB hex for Android Color.parseColor() (got "${val}")`,
        );
        assert.ok(!val.includes('var(') && !val.includes('rgb'), `CSS functions forbidden in ${exp.id}.${field}`);
      }
    }
  });

  it('T2-A2-06: Android RemoteViews bans unsafe views, MetaWidgetProvider catches corrupt JSON & shareTextFile blocks path traversal', () => {
    const layout = readRepoFile('android/app/src/main/res/layout/widget_meta_home.xml');
    const forbiddenViews = [
      'ConstraintLayout',
      'CardView',
      'RecyclerView',
      'WebView',
      'ScrollView',
      'EditText',
    ];
    for (const view of forbiddenViews) {
      assert.doesNotMatch(
        layout,
        new RegExp(`<[^>]*\\b${view}\\b`),
        `widget_meta_home.xml must NOT use RemoteViews-incompatible view "${view}"`,
      );
    }

    const providerKt = readRepoFile('android/app/src/main/java/app/metafoco/android/MetaWidgetProvider.kt');
    assert.match(providerKt, /\btry\s*\{[\s\S]*?\bcatch\s*\(/, 'MetaWidgetProvider.kt must catch malformed JSON safely');
    assert.match(providerKt, /FLAG_IMMUTABLE/, 'MetaWidgetProvider.kt must use PendingIntent.FLAG_IMMUTABLE');
    assert.doesNotMatch(providerKt, /FLAG_MUTABLE/, 'MetaWidgetProvider.kt must not use PendingIntent.FLAG_MUTABLE');

    const pluginKt = readRepoFile('android/app/src/main/java/app/metafoco/android/MetaNativePlugin.kt');
    const shareIdx = pluginKt.indexOf('shareTextFile');
    assert.ok(shareIdx >= 0, 'MetaNativePlugin.kt must implement shareTextFile');
    const shareSlice = pluginKt.slice(shareIdx);
    assert.match(
      shareSlice,
      /\.name\b|replace\s*\(|sanitize|canonicalPath|substringAfterLast/i,
      'MetaNativePlugin.kt shareTextFile must sanitize filename against ../ path traversal',
    );
  });
});

describe('Tier 2 — Area 3: Native Local Notifications & Focus Timer Boundaries (F12)', () => {
  it('T2-A3-01: notificationsEnabled: false schedules 0 mission notifications', async () => {
    const mod = await loadDynamicModule('src/services/nativeNotifications.ts', true);
    const planFn = pickExportedFunction<
      (state: Record<string, unknown>, now?: Date) => Array<Record<string, unknown>>
    >(
      mod,
      ['buildNotificationSchedule', 'buildMissionNotificationPlan', 'planLocalNotifications', 'buildLocalNotifications'],
      'notification schedule builder',
    );

    const now = new Date('2026-12-05T09:00:00');
    const state = buildSampleAppState({
      notificationsEnabled: false,
      weeklyReviewReminderEnabled: false,
      missions: [
        { id: 'm-1', title: 'Futura 1', date: '2026-12-05', time: '14:00', reminder: true, completed: false },
        { id: 'm-2', title: 'Futura 2', date: '2026-12-06', time: '10:00', reminder: true, completed: false },
      ],
    });
    const planned = planFn(state, now);
    const missionNotifs = planned.filter((n) => n.channelId === 'meta_missions');
    assert.equal(missionNotifs.length, 0, 'Must schedule 0 mission notifications when notificationsEnabled is false');
  });

  it('T2-A3-02: weeklyReviewReminderEnabled: false omits Sunday Review notification 300_001 even when notificationsEnabled is true', async () => {
    const mod = await loadDynamicModule('src/services/nativeNotifications.ts', true);
    const planFn = pickExportedFunction<
      (state: Record<string, unknown>, now?: Date) => Array<Record<string, unknown>>
    >(
      mod,
      ['buildNotificationSchedule', 'buildMissionNotificationPlan', 'planLocalNotifications', 'buildLocalNotifications'],
      'notification schedule builder',
    );

    const now = new Date('2026-12-05T09:00:00');
    const state = buildSampleAppState({
      notificationsEnabled: true,
      weeklyReviewReminderEnabled: false,
      missions: [
        { id: 'm-1', title: 'Futura 1', date: '2026-12-05', time: '14:00', reminder: true, completed: false },
      ],
    });
    const planned = planFn(state, now);
    assert.ok(
      !planned.some((n) => n.id === 300_001 || n.channelId === 'meta_sunday_review'),
      'Sunday Review 300_001 must be omitted when weeklyReviewReminderEnabled is false',
    );
  });

  it('T2-A3-03: completed, reminder=false & past-timestamp missions are excluded from scheduled notifications', async () => {
    const mod = await loadDynamicModule('src/services/nativeNotifications.ts', true);
    const planFn = pickExportedFunction<
      (state: Record<string, unknown>, now?: Date) => Array<Record<string, unknown>>
    >(
      mod,
      ['buildNotificationSchedule', 'buildMissionNotificationPlan', 'planLocalNotifications', 'buildLocalNotifications'],
      'notification schedule builder',
    );

    const now = new Date('2026-12-05T12:00:00');
    const state = buildSampleAppState({
      notificationsEnabled: true,
      weeklyReviewReminderEnabled: false,
      missions: [
        { id: 'm-done', title: 'Já feita', date: '2026-12-05', time: '15:00', reminder: true, completed: true },
        { id: 'm-no-rem', title: 'Sem lembrete', date: '2026-12-05', time: '16:00', reminder: false, completed: false },
        { id: 'm-past', title: 'No passado', date: '2026-12-05', time: '08:00', reminder: true, completed: false },
        { id: 'm-valid', title: 'Válida futura', date: '2026-12-05', time: '18:00', reminder: true, completed: false },
      ],
    });
    const planned = planFn(state, now);
    const missionNotifs = planned.filter((n) => n.channelId === 'meta_missions');
    assert.equal(missionNotifs.length, 1, `Only the single valid future mission should be scheduled (got ${missionNotifs.length})`);
    assert.match(JSON.stringify(missionNotifs[0]), /Válida futura/);
  });

  it('T2-A3-04: malformed mission dates & times are safely skipped with zero exceptions and zero Invalid Date', async () => {
    const mod = await loadDynamicModule('src/services/nativeNotifications.ts', true);
    const planFn = pickExportedFunction<
      (state: Record<string, unknown>, now?: Date) => Array<Record<string, unknown>>
    >(
      mod,
      ['buildNotificationSchedule', 'buildMissionNotificationPlan', 'planLocalNotifications', 'buildLocalNotifications'],
      'notification schedule builder',
    );

    const now = new Date('2026-12-05T09:00:00');
    const state = buildSampleAppState({
      notificationsEnabled: true,
      weeklyReviewReminderEnabled: false,
      missions: [
        { id: 'm-undef-time', title: 'Sem hora', date: '2026-12-05', time: undefined, reminder: true, completed: false },
        { id: 'm-empty-time', title: 'Hora vazia', date: '2026-12-05', time: '', reminder: true, completed: false },
        { id: 'm-bad-time', title: 'Hora 25:99', date: '2026-12-05', time: '25:99', reminder: true, completed: false },
        { id: 'm-txt-time', title: 'Hora texto', date: '2026-12-05', time: 'invalid', reminder: true, completed: false },
        { id: 'm-bad-date', title: 'Data ruim', date: '2026-99-99', time: '14:00', reminder: true, completed: false },
        { id: 'm-abc-date', title: 'Data abc', date: 'not-a-date', time: '14:00', reminder: true, completed: false },
      ],
    });

    let planned: Array<Record<string, unknown>> = [];
    assert.doesNotThrow(() => {
      planned = planFn(state, now);
    }, 'Planner must never throw on malformed mission date/time');

    const missionNotifs = planned.filter((n) => n.channelId === 'meta_missions');
    assert.equal(missionNotifs.length, 0, `Malformed missions must be skipped (got ${missionNotifs.length})`);
    for (const n of planned) {
      const sched = n.schedule as Record<string, unknown> | undefined;
      if (sched?.at instanceof Date) {
        assert.ok(!Number.isNaN(sched.at.getTime()), 'Must never emit Invalid Date in schedule.at');
      }
    }
  });

  it('T2-A3-05: focus notification handles past/zero endAtMs safely and cancellation targets ID 200_001', async () => {
    const mod = await loadDynamicModule('src/services/nativeNotifications.ts', true);
    const buildFocusNotif = pickExportedFunction<
      (...args: unknown[]) => Record<string, unknown> | null | undefined
    >(
      mod,
      ['buildFocusEndNotification', 'buildFocusNotification', 'createFocusEndNotification'],
      'focus-end notification builder',
    );

    const pastMs = Date.now() - 60_000;
    let pastRes: unknown;
    assert.doesNotThrow(() => {
      pastRes = buildFocusNotif({ endAtMs: pastMs, missionTitle: 'Expirado' });
    });
    if (pastRes && typeof pastRes === 'object') {
      const sched = (pastRes as Record<string, unknown>).schedule as Record<string, unknown> | undefined;
      assert.ok(
        !sched?.at || (sched.at instanceof Date && sched.at.getTime() > Date.now() - 5000),
        'Focus notification builder must either return null or clamp past endAtMs into a valid future timestamp',
      );
    }

    const src = readRepoFile('src/services/nativeNotifications.ts');
    assert.match(src, /cancel[\s\S]*?200_?001|200_?001[\s\S]*?cancel/i, 'Focus cancel must clear notification ID 200_001');
  });

  it('T2-A3-06: FocusModeModal.tsx handles screen-lock wall-clock expiry, pause preservation & exit alarm cancellation', () => {
    const src = readRepoFile('src/components/FocusModeModal.tsx');
    assert.match(src, /Math\.(?:max|ceil|round|floor)\s*\([\s\S]*?Date\.now\s*\(\)/, 'Remaining time must be derived from Date.now() diff');
    assert.match(src, /setPhase\s*\(\s*['"]done['"]\s*\)/, 'Expired wall-clock countdown must transition cleanly to "done"');
    assert.match(src, /paused/, 'Pause state must freeze wall-clock countdown and recompute endAtMs on resume');
    assert.match(src, /cancelFocusEndNotification/, 'Pause/exit/completion must cancel scheduled focus notification');
  });
});

describe('Tier 2 — Area 4: Unified apiClient & Backend Production Kit Boundaries (F03, F04, F05, F08)', () => {
  it('T2-A4-01: apiClient.ts safely rejects/normalizes dangerous & malformed URLs without throwing', async () => {
    const mod = await loadDynamicModule('src/services/apiClient.ts', true);
    const normalizeUrl = mod.normalizeBackendUrl as (raw: string) => string;
    const resolveUrl = mod.resolveApiUrl as (p: string, cfg?: Record<string, unknown>) => string;

    const badUrls = [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'ftp://files.example.com',
      'not a valid url at all',
      '   ',
    ];
    for (const raw of badUrls) {
      let normalized = '';
      assert.doesNotThrow(() => {
        normalized = normalizeUrl(raw);
      }, `normalizeBackendUrl threw on "${raw}"`);
      assert.equal(normalized, '', `Dangerous/malformed URL "${raw}" must normalize to "" (got "${normalized}")`);
    }

    assert.equal(normalizeUrl('https://api.meta.app///'), 'https://api.meta.app');
    assert.equal(
      resolveUrl('/api/health', { backendUrl: 'javascript:alert(1)' }),
      '/api/health',
      'Unsafe backendUrl must fall back to relative path instead of emitting javascript:',
    );
  });

  it('T2-A4-02: live server.ts rejects missing/wrong/length-varied auth headers with 401 JSON (never 500) & supports API_SECRET_KEY alias', async () => {
    const secret = 'meta-timing-safe-secret-v1';
    const srv = await startV1Server({ env: { META_API_KEY: secret } });
    try {
      const badHeadersList: Array<{ label: string; headers: Record<string, string>; urlSuffix?: string }> = [
        { label: 'missing header', headers: {} },
        { label: 'wrong key', headers: { Authorization: 'Bearer wrong' } },
        { label: 'truncated prefix', headers: { Authorization: `Bearer ${secret.slice(0, 10)}` } },
        { label: 'extended key', headers: { Authorization: `Bearer ${secret}-extra` } },
        { label: 'empty Bearer', headers: { Authorization: 'Bearer ' } },
        { label: 'Basic scheme', headers: { Authorization: 'Basic dGVzdDp0ZXN0' } },
        { label: '512-char key', headers: { 'X-META-API-Key': 'x'.repeat(512) } },
        { label: 'query param bypass attempt', headers: {}, urlSuffix: `?apiKey=${secret}` },
      ];

      for (const item of badHeadersList) {
        const res = await fetch(
          `${srv.baseUrl}/api/whatsapp/status${item.urlSuffix ?? ''}`,
          { headers: item.headers },
        );
        assert.equal(
          res.status,
          401,
          `Auth boundary "${item.label}" must return 401 (got ${res.status})`,
        );
        assert.match(res.headers.get('content-type') ?? '', /application\/json/i);
        assert.match(
          res.headers.get('www-authenticate') ?? '',
          /Bearer/i,
          `401 response for "${item.label}" must include WWW-Authenticate: Bearer`,
        );
        const body = (await res.json()) as Record<string, unknown>;
        assert.ok(typeof body.error === 'string' && body.error.length > 0);
      }
    } finally {
      await srv.stop();
    }

    // Verify API_SECRET_KEY env alias fallback
    const aliasSecret = 'meta-alias-secret-v1';
    const aliasSrv = await startV1Server({
      env: { META_API_KEY: '', API_SECRET_KEY: aliasSecret },
    });
    try {
      const health = (await (await fetch(`${aliasSrv.baseUrl}/api/health`)).json()) as Record<string, unknown>;
      assert.equal(health.authRequired, true, 'API_SECRET_KEY alias must enable authRequired');
      const unauth = await fetch(`${aliasSrv.baseUrl}/api/whatsapp/status`);
      assert.equal(unauth.status, 401);
      const authed = await fetch(`${aliasSrv.baseUrl}/api/whatsapp/status`, {
        headers: { Authorization: `Bearer ${aliasSecret}` },
      });
      assert.equal(authed.status, 200);
    } finally {
      await aliasSrv.stop();
    }
  });

  it('T2-A4-03: live server.ts blocks disallowed CORS origins and allows APP_URL + CORS_ALLOWED_ORIGINS', async () => {
    const srv = await startV1Server({
      env: {
        META_API_KEY: 'cors-test-key',
        APP_URL: 'https://meta.example.org/app',
        CORS_ALLOWED_ORIGINS: 'https://extra1.test, https://extra2.test',
      },
    });
    try {
      for (const allowed of ['https://meta.example.org', 'https://extra2.test', 'capacitor://localhost']) {
        const res = await fetch(`${srv.baseUrl}/api/whatsapp/status`, {
          method: 'OPTIONS',
          headers: {
            Origin: allowed,
            'Access-Control-Request-Method': 'GET',
          },
        });
        assert.equal(res.status, 204, `Allowed origin ${allowed} must succeed with 204`);
        assert.equal(res.headers.get('access-control-allow-origin'), allowed);
      }

      const evilOptions = await fetch(`${srv.baseUrl}/api/ai/chat`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://evil.attacker.invalid',
          'Access-Control-Request-Method': 'POST',
        },
      });
      assert.equal(
        evilOptions.headers.get('access-control-allow-origin'),
        null,
        'Disallowed origin on OPTIONS must never receive Access-Control-Allow-Origin',
      );

      const evilGet = await fetch(`${srv.baseUrl}/api/health`, {
        headers: { Origin: 'https://evil.attacker.invalid' },
      });
      const acao = evilGet.headers.get('access-control-allow-origin');
      assert.ok(
        acao === null || (acao !== '*' && acao !== 'https://evil.attacker.invalid'),
        `Disallowed origin on GET must never receive Access-Control-Allow-Origin or * (got "${String(acao)}")`,
      );
    } finally {
      await srv.stop();
    }
  });

  it('T2-A4-04: backup JSON secret isolation keeps meta_server_connection_v1 strictly outside AppState', async () => {
    const apiMod = await loadDynamicModule('src/services/apiClient.ts', true);
    const saveCfg = apiMod.saveServerConnectionConfig as (cfg: Record<string, unknown>) => unknown;
    const engineMod = await loadDynamicModule('src/utils/metaEngine.ts', true);
    const validateBackupState = pickExportedFunction<(raw: unknown) => Record<string, unknown> | null>(
      engineMod,
      ['validateBackupState'],
      'metaEngine.validateBackupState',
    );

    const secretKey = 'SUPER_SECRET_BACKUP_ISOLATION_TOKEN_999';
    await withMockLocalStorage({}, () => {
      saveCfg({
        backendUrl: 'https://private.meta.app',
        apiKey: secretKey,
        otaChannel: 'production',
      });
      const state = buildSampleAppState({ theme: 'obsidian' });
      const backupJson = JSON.stringify(state);
      assert.ok(!backupJson.includes(secretKey), 'AppState backup JSON must never contain apiKey');
      assert.ok(!backupJson.includes('meta_server_connection_v1'), 'AppState backup JSON must not reference connection storage key');

      const parsed = validateBackupState(JSON.parse(backupJson));
      assert.ok(parsed !== null, 'Clean AppState backup must validate');
      assert.ok(!JSON.stringify(parsed).includes(secretKey));
    });
  });

  it('T2-A4-05: clearWhatsAppAuthDir preserves mount-point directory inode (no EBUSY rmdir) & handles missing dir safely', async () => {
    const mod = await loadDynamicModule('serverIntegrations.ts', true);
    const clearWaDir = pickExportedFunction<(dir?: string) => void>(
      mod,
      ['clearWhatsAppAuthDir'],
      'serverIntegrations.clearWhatsAppAuthDir',
    );

    await withTempDir('meta-wa-inode', (tmpDir) => {
      const beforeIno = fs.statSync(tmpDir).ino;
      fs.writeFileSync(path.join(tmpDir, 'creds.json'), '{}', 'utf8');
      fs.mkdirSync(path.join(tmpDir, 'sub', 'deep'), { recursive: true });
      fs.writeFileSync(path.join(tmpDir, 'sub', 'deep', 'k.json'), '{}', 'utf8');

      clearWaDir(tmpDir);
      assert.ok(fs.existsSync(tmpDir), 'Root mount-point directory must still exist');
      assert.equal(fs.statSync(tmpDir).ino, beforeIno, 'Root directory inode must be preserved (never rmSync root dir)');
      assert.equal(fs.readdirSync(tmpDir).length, 0);

      // Safe no-op on non-existent dir
      const missingDir = path.join(tmpDir, 'does-not-exist-subdir');
      assert.doesNotThrow(() => clearWaDir(missingDir));
    });

    const src = readRepoFile('serverIntegrations.ts');
    assert.doesNotMatch(
      src,
      /fs\.rmSync\s*\(\s*WA_AUTH_DIR\b/,
      'serverIntegrations.ts must not call fs.rmSync(WA_AUTH_DIR) directly on the mount root',
    );
  });

  it('T2-A4-06: apiClient.testServerConnection handles wrong key & unreachable closed port cleanly without throwing', async () => {
    const apiMod = await loadDynamicModule('src/services/apiClient.ts', true);
    const testConn = apiMod.testServerConnection as (
      cfg?: Record<string, unknown>,
    ) => Promise<Record<string, unknown>>;

    const srv = await startV1Server({ env: { META_API_KEY: 'live-probe-key' } });
    try {
      const good = await testConn({ backendUrl: srv.baseUrl, apiKey: 'live-probe-key' });
      assert.equal(good.ok, true, `Expected valid connection probe ok:true (got ${JSON.stringify(good)})`);

      const wrongKey = await testConn({ backendUrl: srv.baseUrl, apiKey: 'wrong-key-xyz' });
      assert.equal(
        wrongKey.ok,
        false,
        `Expected wrong API key probe to report ok:false (got ${JSON.stringify(wrongKey)})`,
      );
    } finally {
      await srv.stop();
    }

    // Closed/unreachable port must resolve cleanly with structured failure (never unhandled rejection)
    const unreachable = await testConn({ backendUrl: 'http://127.0.0.1:1', apiKey: '' });
    assert.equal(unreachable.ok, false, 'Unreachable server must return structured ok:false');
  });
});

describe('Tier 2 — Area 5: Mobile/Native Google Login Fallback Boundaries (F07)', () => {
  it('T2-A5-01: unconfigured GOOGLE_OAUTH_CLIENT_SECRET yields googleOAuthConfigured: false & 503 GOOGLE_OAUTH_NOT_CONFIGURED', async () => {
    const apiKey = 'meta-t2-a5-01-ephemeral-key';
    const srv = await startV1Server({
      env: {
        META_API_KEY: apiKey,
        GOOGLE_OAUTH_CLIENT_SECRET: '',
      },
    });
    try {
      const health = (await (await fetch(`${srv.baseUrl}/api/health`)).json()) as Record<string, unknown>;
      assert.equal(health.googleOAuthConfigured, false);

      const startRes = await fetch(`${srv.baseUrl}/api/auth/google/start`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      assert.equal(startRes.status, 503);
      const body = (await startRes.json()) as Record<string, unknown>;
      assert.equal(body.code, 'GOOGLE_OAUTH_NOT_CONFIGURED');
      assert.ok(typeof body.error === 'string' && body.error.length > 0);
    } finally {
      await srv.stop();
    }
  });

  it('T2-A5-02: /api/auth/google/callback rejects missing code/state and forged unknown state with 400 (never 500)', async () => {
    const srv = await startV1Server({
      env: {
        GOOGLE_OAUTH_CLIENT_ID: '123456-e2e.apps.googleusercontent.com',
        GOOGLE_OAUTH_CLIENT_SECRET: 'e2e-oauth-secret-value',
      },
    });
    try {
      const missingRes = await fetch(`${srv.baseUrl}/api/auth/google/callback`);
      assert.equal(missingRes.status, 400);

      const forgedRes = await fetch(
        `${srv.baseUrl}/api/auth/google/callback?code=fake-code&state=forged-unknown-state-12345`,
      );
      assert.equal(forgedRes.status, 400);
    } finally {
      await srv.stop();
    }
  });

  it('T2-A5-03: /api/auth/google/callback escapes XSS in error param & enforces single-use state against replay', async () => {
    const apiKey = 'meta-t2-a5-03-ephemeral-key';
    const srv = await startV1Server({
      env: {
        META_API_KEY: apiKey,
        GOOGLE_OAUTH_CLIENT_ID: '123456-e2e.apps.googleusercontent.com',
        GOOGLE_OAUTH_CLIENT_SECRET: 'e2e-oauth-secret-value',
      },
    });
    try {
      const startRes = await fetch(`${srv.baseUrl}/api/auth/google/start`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      assert.equal(startRes.status, 200);
      const { state } = (await startRes.json()) as { state: string };

      const xssPayload = '<script>alert(1)</script>';
      const cancelRes = await fetch(
        `${srv.baseUrl}/api/auth/google/callback?error=${encodeURIComponent(xssPayload)}&state=${encodeURIComponent(state)}`,
      );
      assert.ok(cancelRes.status < 500, `Callback error handling must not 500 (got ${cancelRes.status})`);
      const html = await cancelRes.text();
      assert.ok(!html.includes('<script>alert(1)</script>'), 'Callback HTML must escape untrusted error query params');

      // Replay with the already-consumed state must fail with 400
      const replayRes = await fetch(
        `${srv.baseUrl}/api/auth/google/callback?code=replayed-code&state=${encodeURIComponent(state)}`,
      );
      assert.equal(replayRes.status, 400, 'Consumed OAuth state must be rejected on replay');
    } finally {
      await srv.stop();
    }
  });

  it('T2-A5-04: /api/auth/google/exchange rejects empty, non-string & unknown handoff tokens with 4xx JSON', async () => {
    const apiKey = 'meta-t2-a5-04-ephemeral-key';
    const srv = await startV1Server({
      env: {
        META_API_KEY: apiKey,
        GOOGLE_OAUTH_CLIENT_ID: '123456-e2e.apps.googleusercontent.com',
        GOOGLE_OAUTH_CLIENT_SECRET: 'e2e-oauth-secret-value',
      },
    });
    try {
      const payloads: unknown[] = [
        {},
        { handoff: '' },
        { handoff: 123 },
        { handoff: 'unknown-handoff-token-abc' },
      ];
      for (const payload of payloads) {
        const res = await fetch(`${srv.baseUrl}/api/auth/google/exchange`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify(payload),
        });
        assert.ok(
          res.status >= 400 && res.status < 500,
          `Invalid handoff ${JSON.stringify(payload)} must return 4xx (got ${res.status})`,
        );
        assert.match(res.headers.get('content-type') ?? '', /application\/json/i);
        const body = (await res.json()) as Record<string, unknown>;
        assert.ok(typeof body.error === 'string' && body.error.length > 0);
      }
    } finally {
      await srv.stop();
    }
  });

  it('T2-A5-05: googleCalendarService.ts never emits AI Studio desktop ↗/iframe copy on native path & keeps tokens off storage', () => {
    const src = readRepoFile('src/services/googleCalendarService.ts');
    assert.match(src, /isNativePlatform\s*\(\)/);
    // Ensure native error handling returns native-specific guidance rather than falling through to ↗ Preview instructions
    assert.match(
      src,
      /GOOGLE_OAUTH_NOT_CONFIGURED|signInWithGoogleNative|native/i,
      'Must have dedicated native Google OAuth error handling',
    );
    assert.doesNotMatch(
      src,
      /localStorage\.setItem\([^)]*token/i,
      'Must never write OAuth tokens to localStorage',
    );
    assert.doesNotMatch(
      src,
      /sessionStorage\.setItem\([^)]*token/i,
      'Must never write OAuth tokens to sessionStorage',
    );
  });

  it('T2-A5-06: googleCalendarService.ts & CalendarSyncModal.tsx degrade gracefully when backend OAuth is unavailable', () => {
    const svcSrc = readRepoFile('src/services/googleCalendarService.ts');
    const modalSrc = readRepoFile('src/components/CalendarSyncModal.tsx');
    assert.match(svcSrc, /503|GOOGLE_OAUTH_NOT_CONFIGURED|não configurado/i);
    assert.match(modalSrc, /role="alert"/);
    assert.match(modalSrc, /\.ics/);
  });
});

describe('Tier 2 — Area 6: Self-Hosted Kotlin OTA Engine & Script Boundaries (F06, F13)', () => {
  it('T2-A6-01: build-ota-bundle.mjs rejects missing index.html, invalid --channel & nonexistent --dist', async () => {
    const scriptAbs = repoPath('scripts/build-ota-bundle.mjs');
    assert.ok(fs.existsSync(scriptAbs), 'scripts/build-ota-bundle.mjs must exist');

    await withTempDir('meta-ota-t2-bad', (tmpDir) => {
      const noIndexDist = path.join(tmpDir, 'dist-no-index');
      createSyntheticOtaDist(noIndexDist, { includeIndex: false });

      const r1 = runSubprocess(process.execPath, [
        scriptAbs,
        '--channel',
        'preview',
        '--dist',
        noIndexDist,
        '--out-dir',
        path.join(tmpDir, 'out1'),
      ]);
      assert.notEqual(r1.status, 0, 'Missing index.html must exit non-zero');

      const validDist = path.join(tmpDir, 'dist-valid');
      createSyntheticOtaDist(validDist);
      const r2 = runSubprocess(process.execPath, [
        scriptAbs,
        '--channel',
        'staging-invalid',
        '--dist',
        validDist,
        '--out-dir',
        path.join(tmpDir, 'out2'),
      ]);
      assert.notEqual(r2.status, 0, 'Invalid --channel must exit non-zero');

      const r3 = runSubprocess(process.execPath, [
        scriptAbs,
        '--channel',
        'preview',
        '--dist',
        path.join(tmpDir, 'does-not-exist'),
        '--out-dir',
        path.join(tmpDir, 'out3'),
      ]);
      assert.notEqual(r3.status, 0, 'Nonexistent --dist must exit non-zero');
    });
  });

  it('T2-A6-02: build-ota-bundle.mjs rejects oversized (> 25 MB) uncompressible OTA bundle', async () => {
    const scriptAbs = repoPath('scripts/build-ota-bundle.mjs');
    assert.ok(fs.existsSync(scriptAbs), 'scripts/build-ota-bundle.mjs must exist');

    await withTempDir('meta-ota-t2-big', (tmpDir) => {
      const bigDist = path.join(tmpDir, 'dist-big');
      createSyntheticOtaDist(bigDist);
      // 26 MB of random bytes cannot compress below the 25 MB OTA safety ceiling
      fs.writeFileSync(
        path.join(bigDist, 'assets', 'huge.bin'),
        crypto.randomBytes(26 * 1024 * 1024),
      );

      const res = runSubprocess(
        process.execPath,
        [
          scriptAbs,
          '--channel',
          'preview',
          '--dist',
          bigDist,
          '--out-dir',
          path.join(tmpDir, 'out'),
        ],
        { timeoutMs: 45_000 },
      );
      assert.notEqual(res.status, 0, 'Oversized (> 25 MB) OTA bundle must be rejected with non-zero exit');
    });
  });

  it('T2-A6-03: rollback-ota-manifest.mjs rejects empty history (--target previous) and unknown --target ID', async () => {
    const rollbackScript = repoPath('scripts/rollback-ota-manifest.mjs');
    assert.ok(fs.existsSync(rollbackScript), 'scripts/rollback-ota-manifest.mjs must exist');

    await withTempDir('meta-ota-t2-rb-empty', (tmpDir) => {
      const emptyManifestPath = path.join(tmpDir, 'manifest.json');
      fs.writeFileSync(
        emptyManifestPath,
        JSON.stringify({
          schemaVersion: 1,
          channel: 'production',
          appVersion: '1.0.0',
          minNativeVersion: '1.0.0',
          bundleId: 'v1.0.0-only',
          commitSha: 'abc1234',
          message: 'Initial',
          assetName: 'meta-ota-production-v1.0.0-only.zip',
          downloadUrl: 'https://example.com/meta-ota-production-v1.0.0-only.zip',
          sha256: 'a'.repeat(64),
          sizeBytes: 100,
          publishedAt: '2026-12-04T04:00:00Z',
          previousBundleId: null,
          history: [],
        }),
        'utf8',
      );

      const r1 = runSubprocess(process.execPath, [
        rollbackScript,
        '--manifest',
        emptyManifestPath,
        '--target',
        'previous',
        '--out-manifest',
        path.join(tmpDir, 'out1.json'),
      ]);
      assert.notEqual(r1.status, 0, 'Rollback --target previous on empty history must exit non-zero');

      const r2 = runSubprocess(process.execPath, [
        rollbackScript,
        '--manifest',
        emptyManifestPath,
        '--target',
        'nonexistent-bundle-id',
        '--out-manifest',
        path.join(tmpDir, 'out2.json'),
      ]);
      assert.notEqual(r2.status, 0, 'Rollback to unknown --target must exit non-zero');
    });
  });

  it('T2-A6-04: rollback-ota-manifest.mjs fails closed on 1-byte tampered zip SHA-256 and does NOT emit out-manifest', async () => {
    const buildScript = repoPath('scripts/build-ota-bundle.mjs');
    const rollbackScript = repoPath('scripts/rollback-ota-manifest.mjs');
    assert.ok(fs.existsSync(buildScript), 'scripts/build-ota-bundle.mjs must exist');
    assert.ok(fs.existsSync(rollbackScript), 'scripts/rollback-ota-manifest.mjs must exist');
    const otaEnv = createEphemeralOtaSigningEnv('meta-ota-t2-a604');

    try {
      await withTempDir('meta-ota-t2-tamper', async (tmpDir) => {
        const d1 = path.join(tmpDir, 'd1');
        const o1 = path.join(tmpDir, 'o1');
        createSyntheticOtaDist(d1, { indexHtml: '<html>v1</html>' });
        const b1 = runSubprocess(process.execPath, [
          buildScript, '--channel', 'preview', '--dist', d1, '--out-dir', o1, '--message', 'v1',
        ], { env: otaEnv.env });
        assert.equal(b1.status, 0, `Build 1 failed: ${b1.stderr}`);
        const m1Path = path.join(o1, 'ota-manifest.json');
        const m1 = verifyOtaManifestEnvelope(JSON.parse(fs.readFileSync(m1Path, 'utf8')), otaEnv.publicKeyPem);
        assert.ok(m1, 'Build 1 manifest must have valid ES256 signature');
        const zip1 = path.join(o1, String(m1.assetName));

        await new Promise((r) => setTimeout(r, 1100));
        const d2 = path.join(tmpDir, 'd2');
        const o2 = path.join(tmpDir, 'o2');
        createSyntheticOtaDist(d2, { indexHtml: '<html>v2</html>' });
        const b2 = runSubprocess(process.execPath, [
          buildScript, '--channel', 'preview', '--dist', d2, '--out-dir', o2, '--previous-manifest', m1Path, '--message', 'v2',
        ], { env: otaEnv.env });
        assert.equal(b2.status, 0, `Build 2 failed: ${b2.stderr}`);
        const m2Path = path.join(o2, 'ota-manifest.json');

        const tamperedZip = path.join(tmpDir, 'tampered.zip');
        const buf = fs.readFileSync(zip1);
        buf[0] ^= 0xff;
        fs.writeFileSync(tamperedZip, buf);

        const outManifest = path.join(tmpDir, 'should-not-exist.json');
        const rb = runSubprocess(process.execPath, [
          rollbackScript,
          '--manifest',
          m2Path,
          '--target',
          'previous',
          '--verify-file',
          tamperedZip,
          '--out-manifest',
          outManifest,
        ], { env: otaEnv.env });
        assert.notEqual(rb.status, 0, 'Tampered zip SHA-256 must fail closed with non-zero exit');
        assert.ok(!fs.existsSync(outManifest), 'Failed rollback verification must NOT emit out-manifest');
      });
    } finally {
      otaEnv.cleanup();
    }
  });

  it('T2-A6-05: live server.ts /api/ota/* rejects invalid channels, missing asset & Zip-Slip/traversal filenames with 400 JSON', async () => {
    const apiKey = 'ota-boundary-key';
    const srv = await startV1Server({
      mode: 'production',
      env: { META_API_KEY: apiKey },
    });
    try {
      const headers = { Authorization: `Bearer ${apiKey}` };
      const invalidUrls = [
        '/api/ota/manifest?channel=evil',
        '/api/ota/manifest?channel=../etc',
        '/api/ota/bundle?channel=production',
        '/api/ota/bundle?channel=production&asset=../../../etc/passwd',
        '/api/ota/bundle?channel=production&asset=meta-ota-../secret.zip',
        '/api/ota/bundle?channel=production&asset=evil.zip',
        '/api/ota/bundle?channel=production&asset=meta-ota-prod%2F..%2Fleak.zip',
      ];
      for (const relUrl of invalidUrls) {
        const res = await fetch(`${srv.baseUrl}${relUrl}`, { headers });
        assert.equal(
          res.status,
          400,
          `Expected 400 JSON for "${relUrl}" (got ${res.status})`,
        );
        assert.match(res.headers.get('content-type') ?? '', /application\/json/i);
      }
    } finally {
      await srv.stop();
    }
  });

  it('T2-A6-06: Kotlin OTA semver/bundleId/HTTPS guardrails & otaService.ts minNativeVersion/schema rejection', async () => {
    const semverKt = readRepoFile('android/app/src/main/java/app/metafoco/android/OtaSemver.kt');
    assert.match(semverKt, /toIntOrNull|toInt/, 'OtaSemver.kt must compare numeric semver components (not lexicographic compareTo)');
    assert.match(semverKt, /null|false|IllegalArgumentException/, 'OtaSemver.kt must fail closed on invalid version strings');

    const pluginKt = readRepoFile('android/app/src/main/java/app/metafoco/android/MetaOtaPlugin.kt');
    assert.match(pluginKt, /https:\/\//i, 'MetaOtaPlugin.kt must enforce HTTPS download URL guard');
    assert.match(pluginKt, /Regex|matches|bundleId/, 'MetaOtaPlugin.kt must validate bundleId against traversal');

    const otaMod = await loadDynamicModule('src/services/otaService.ts', true);
    const validateFn = pickExportedFunction<(manifest: unknown) => unknown>(
      otaMod,
      ['validateOtaManifest', 'parseOtaManifest', 'isValidOtaManifest'],
      'OTA manifest validator',
    );

    const invalidManifests = [
      { schemaVersion: 2, sha256: 'a'.repeat(64) },
      { schemaVersion: 1, channel: 'production', sha256: 'not-64-hex', minNativeVersion: '1.0.0' },
      null,
    ];
    for (const bad of invalidManifests) {
      let ok = false;
      try {
        const res = validateFn(bad);
        ok = Boolean(res);
      } catch {
        ok = false;
      }
      assert.equal(ok, false, `Invalid manifest ${JSON.stringify(bad)} must fail validation`);
    }

    const src = readRepoFile('src/services/otaService.ts');
    assert.match(src, /minNativeVersion/, 'otaService.ts must gate updates against minNativeVersion');
  });
});

describe('Tier 2 — Area 7: GitHub Actions & Verification Script Boundaries (F15, F16)', () => {
  it('T2-A7-01: native-change-classifier.mjs isolates backend-only edits (backendChanged=true, nativeChanged=false, otaChanged=false)', async () => {
    const mod = await loadDynamicModule('scripts/native-change-classifier.mjs', true);
    const classify = pickExportedFunction<
      (files: string[]) => Record<string, unknown>
    >(
      mod,
      ['classifyChangedFiles', 'classifyNativeChanges', 'classifyChanges'],
      'native change classifier',
    );

    const res = asRecord(
      classify([
        'server.ts',
        'serverIntegrations.ts',
        'Dockerfile',
        '.dockerignore',
        'firestore.rules',
        'firebase-blueprint.json',
        'skills/google-calendar/skill.md',
      ]),
      'backend-only classification',
    );
    assert.equal(res.backendChanged, true, 'Backend-only edits must flag backendChanged: true');
    assert.equal(res.nativeChanged, false, 'Backend-only edits must NOT flag nativeChanged');
    assert.equal(res.otaChanged, false, 'Backend-only edits must NOT trigger Android OTA bundles');
  });

  it('T2-A7-02: native-change-classifier.mjs gives native precedence on mixed edits & flags branding assets as native', async () => {
    const mod = await loadDynamicModule('scripts/native-change-classifier.mjs', true);
    const classify = pickExportedFunction<
      (files: string[]) => Record<string, unknown>
    >(
      mod,
      ['classifyChangedFiles', 'classifyNativeChanges', 'classifyChanges'],
      'native change classifier',
    );

    const mixed = asRecord(classify(['src/App.tsx', 'android/app/build.gradle']), 'mixed PR');
    assert.equal(mixed.nativeChanged, true, 'Native changes must take precedence over web OTA changes');

    const svgIcon = asRecord(classify(['public/icon.svg']), 'icon.svg');
    assert.equal(svgIcon.nativeChanged, true, 'public/icon.svg change must require native APK rebuild');

    const pngIcon = asRecord(classify(['public/pwa-512x512.png']), 'pwa-512x512.png');
    assert.equal(pngIcon.nativeChanged, true, 'public/pwa-512x512.png change must require native APK rebuild');
  });

  it('T2-A7-03: detect-native-changes.mjs fails closed (native_changed=true, ota_changed=false) on invalid git refs & bad diffMode', async () => {
    const detectorAbs = repoPath('scripts/detect-native-changes.mjs');
    assert.ok(fs.existsSync(detectorAbs), 'scripts/detect-native-changes.mjs must exist');

    await withTempDir('meta-detect-t2', (tmpDir) => {
      const ghOut1 = path.join(tmpDir, 'gh1.txt');
      fs.writeFileSync(ghOut1, '', 'utf8');
      const r1 = runSubprocess(
        process.execPath,
        [detectorAbs, 'nonexistent-ref-111', 'nonexistent-ref-222', 'merge-base'],
        { env: { META_CHANGED_FILES: undefined, GITHUB_OUTPUT: ghOut1 } },
      );
      const out1 = `${fs.readFileSync(ghOut1, 'utf8')}\n${r1.stdout}`;
      assert.match(out1, /native_changed=true|"nativeChanged"\s*:\s*true/, 'Invalid git refs must fail closed with native_changed=true');
      assert.match(out1, /ota_changed=false|"otaChanged"\s*:\s*false/, 'Invalid git refs must disable OTA with ota_changed=false');

      const ghOut2 = path.join(tmpDir, 'gh2.txt');
      fs.writeFileSync(ghOut2, '', 'utf8');
      const r2 = runSubprocess(
        process.execPath,
        [detectorAbs, 'HEAD~1', 'HEAD', 'invalid-diff-mode'],
        { env: { META_CHANGED_FILES: undefined, GITHUB_OUTPUT: ghOut2 } },
      );
      const out2 = `${fs.readFileSync(ghOut2, 'utf8')}\n${r2.stdout}`;
      const failedSafely =
        r2.status !== 0 || /native_changed=true|"nativeChanged"\s*:\s*true/.test(out2);
      assert.ok(failedSafely, 'Invalid diffMode must either exit non-zero or fail closed with native_changed=true');
    });
  });

  it('T2-A7-04: scan-secrets.mjs allowlists firebase-applet-config.json ONLY and blocks synthetic leaks (incl. --dist) in mktemp', async () => {
    const scanAbs = repoPath('scripts/scan-secrets.mjs');
    const scanSrc = readRepoFile('scripts/scan-secrets.mjs');
    const supportsRootFlag = /--root\b/.test(scanSrc);

    const runScanInDir = (dir: string, extraArgs: string[] = []) => {
      const args = supportsRootFlag ? [scanAbs, '--root', dir, ...extraArgs] : [scanAbs, ...extraArgs];
      return runSubprocess(process.execPath, args, { cwd: dir, timeoutMs: 25_000 });
    };

    const firebaseConfigRaw = readRepoFile('firebase-applet-config.json');

    // Dynamic synthetic secret payloads (never hardcoded as literal scanner patterns in test code)
    const syntheticGoogleKey = 'AIza' + 'Sy' + 'A'.repeat(35);
    const syntheticDistKey = 'AIza' + 'Sy' + 'B'.repeat(35);
    const syntheticGhPat = 'gh' + 'p_' + 'a'.repeat(36);
    const syntheticPrivKey = '-----BEGIN ' + 'PRIVATE KEY-----\nMIIEfake\n-----END ' + 'PRIVATE KEY-----';
    const syntheticViteKey = 'VITE_' + 'GEMINI_API_KEY';

    // Case A: allowlist control (only firebase-applet-config.json) -> exit 0
    await withTempDir('meta-sec-allow', (dir) => {
      fs.writeFileSync(path.join(dir, 'firebase-applet-config.json'), firebaseConfigRaw, 'utf8');
      const res = runScanInDir(dir);
      assert.equal(res.status, 0, `Allowlist control should pass (exit 0), stderr: ${res.stderr}\nstdout: ${res.stdout}`);
    });

    // Cases B-F: leak files outside allowlist -> exit non-zero
    const leakCases: Array<{ label: string; relPath: string; content: string; extraArgs?: string[] }> = [
      { label: 'Google API key in src', relPath: 'src/bad.ts', content: `export const k = "${syntheticGoogleKey}";\n` },
      { label: 'GitHub PAT in src', relPath: 'src/pat.ts', content: `export const t = "${syntheticGhPat}";\n` },
      { label: 'Private key PEM', relPath: 'src/key.pem', content: `${syntheticPrivKey}\n` },
      { label: 'Vite client Gemini key', relPath: 'src/cfg.ts', content: `export const x = import.meta.env.${syntheticViteKey};\n` },
      { label: 'Committed .env.production', relPath: '.env.production', content: 'META_API_KEY=real_leaked_token_987654321\n' },
      { label: '--dist bundle leak', relPath: 'dist/assets/bundle.js', content: `var k="${syntheticDistKey}";\n`, extraArgs: ['--dist'] },
    ];

    for (const c of leakCases) {
      await withTempDir('meta-sec-leak', (dir) => {
        const target = path.join(dir, c.relPath);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, c.content, 'utf8');
        const res = runScanInDir(dir, c.extraArgs ?? []);
        assert.notEqual(
          res.status,
          0,
          `scan-secrets.mjs MUST block synthetic leak "${c.label}" (got exit 0; stdout=${res.stdout})`,
        );
      });
    }
  });

  it('T2-A7-05: workflows prevent shell injection (${{ inputs.* }} in run:), enforce literal confirmations, Gradle safety & concurrency', () => {
    for (const wfPath of ALL_WORKFLOW_FILES) {
      const parsed = parseYamlWithYq(wfPath);
      assert.ok(parsed.concurrency, `${wfPath} must define a concurrency: block`);

      for (const { jobId, step } of extractWorkflowSteps(parsed)) {
        const runStr = typeof step.run === 'string' ? step.run : '';
        assert.doesNotMatch(
          runStr,
          /\$\{\{\s*(?:github\.event\.)?inputs\./,
          `${wfPath} job "${jobId}" directly interpolates inputs.* in run: (shell injection risk; route via env:)`,
        );
      }
    }

    // Literal confirmations & branch gates
    const otaProdRaw = readRepoFile('.github/workflows/ota-production.yml');
    assert.match(otaProdRaw, /PRODUCTION/, 'ota-production.yml must enforce literal "PRODUCTION" confirmation');
    assert.match(otaProdRaw, /refs\/heads\/main/, 'ota-production.yml must gate on refs/heads/main');

    const otaRbRaw = readRepoFile('.github/workflows/ota-rollback.yml');
    assert.match(otaRbRaw, /ROLLBACK/, 'ota-rollback.yml must enforce literal "ROLLBACK" confirmation');

    // Deploy/release workflows must NOT cancel in-progress deploys
    for (const deployWf of [
      '.github/workflows/release.yml',
      '.github/workflows/ota-production.yml',
      '.github/workflows/ota-rollback.yml',
      '.github/workflows/android-build.yml',
    ]) {
      const parsed = parseYamlWithYq(deployWf);
      const conc = asRecord(parsed.concurrency, `${deployWf} concurrency`);
      assert.equal(
        conc['cancel-in-progress'],
        false,
        `${deployWf} concurrency must set cancel-in-progress: false`,
      );
    }

    // Gradle workflows must ensure gradlew +x and --no-daemon
    for (const gradleWf of [
      '.github/workflows/ci.yml',
      '.github/workflows/android-build.yml',
      '.github/workflows/release.yml',
    ]) {
      const raw = readRepoFile(gradleWf);
      if (raw.includes('gradlew')) {
        assert.match(raw, /chmod\s+\+x[\s\S]*gradlew/, `${gradleWf} must ensure chmod +x gradlew`);
        assert.match(raw, /--no-daemon/, `${gradleWf} must invoke gradlew with --no-daemon`);
      }
    }
  });

  it('T2-A7-06: check-model-prices.mjs tolerates tertiary deprecation in non-strict mode & release-check.mjs genuinely checks version/appId drift', () => {
    const priceScript = repoPath('scripts/check-model-prices.mjs');
    assert.ok(fs.existsSync(priceScript), 'scripts/check-model-prices.mjs must exist');
    const nonStrict = runSubprocess(process.execPath, [priceScript], {
      env: { GEMINI_API_KEY: '', STRICT_DEPRECATIONS: 'false' },
      timeoutMs: 45_000,
    });
    assert.equal(
      nonStrict.status,
      0,
      `check-model-prices.mjs with STRICT_DEPRECATIONS=false must exit 0:\n${nonStrict.stderr}\n${nonStrict.stdout}`,
    );

    const releaseSrc = readRepoFile('scripts/release-check.mjs');
    for (const expectedTarget of [
      'package.json',
      'release.ts',
      'capacitor.config.ts',
      'build.gradle',
      'AndroidManifest.xml',
    ]) {
      assert.ok(
        releaseSrc.includes(expectedTarget),
        `scripts/release-check.mjs must cross-check ${expectedTarget} (anti-stub verification)`,
      );
    }
  });
});

describe('Tier 2 — Area 8: Settings UI & Frontend Native Guard Boundaries (F08, F14)', () => {
  it('T2-A8-01: ProfileSettingsModal.tsx masks API key & never writes backend secrets into AppState/profile', () => {
    const src = readRepoFile('src/components/ProfileSettingsModal.tsx');
    assert.match(src, /type=["']password["']/);
    assert.doesNotMatch(
      src,
      /onUpdateState[\s\S]{0,180}(?:apiKey|backendUrl|meta_server_connection_v1)/,
      'ProfileSettingsModal must NEVER write backendUrl/apiKey into AppState via onUpdateState',
    );
  });

  it('T2-A8-02: ProfileSettingsModal.tsx validates backend URL / surfaces error states & handles OTA check errors gracefully', () => {
    const src = readRepoFile('src/components/ProfileSettingsModal.tsx');
    assert.match(src, /normalizeBackendUrl|testServerConnection/);
    assert.match(src, /catch\s*\(/, 'Settings async actions (health probe / OTA check) must handle failures gracefully');
    assert.match(src, /error|erro|falh/i);
  });

  it('T2-A8-03: src/main.tsx actively unregisters Service Workers on native rather than only skipping registerSW', () => {
    const src = readRepoFile('src/main.tsx');
    assert.match(src, /isNativePlatform\s*\(\)/);
    assert.match(src, /navigator\.serviceWorker\.getRegistrations\s*\(\)/, 'Must enumerate existing SW registrations on native');
    assert.match(src, /\.unregister\s*\(\)/, 'Must actively unregister stale SW registrations on native');
    assert.match(src, /registerSW\s*\(/, 'Must preserve web PWA registerSW when not native');
  });

  it('T2-A8-04: src/hooks/usePWAInstall.ts keeps web standalone + beforeinstallprompt while suppressing prompt on native', () => {
    const src = readRepoFile('src/hooks/usePWAInstall.ts');
    assert.match(src, /isNativePlatform\s*\(\)/);
    assert.match(src, /display-mode:\s*standalone/);
    assert.match(src, /beforeinstallprompt/);
  });

  it('T2-A8-05: WelcomeMorphIllustration.tsx cleans up visibilitychange listener on unmount & resumes animation on visible', () => {
    const src = readRepoFile('src/components/WelcomeMorphIllustration.tsx');
    assert.match(src, /addEventListener\s*\(\s*['"]visibilitychange['"]/);
    assert.match(src, /removeEventListener\s*\(\s*['"]visibilitychange['"]/, 'Must remove visibilitychange listener on unmount');
    assert.match(src, /document\.hidden/);
    assert.match(src, /requestAnimationFrame/);
    assert.match(src, /cancelAnimationFrame/);
  });

  it('T2-A8-06: App.tsx .ics & .json exports preserve browser <a download> fallback & exclude meta_server_connection_v1', () => {
    const src = readRepoFile('src/App.tsx');
    assert.match(src, /handleExportMissionsICS/);
    assert.match(src, /handleExportBackup/);
    assert.match(src, /shareTextFile|navigator\.share/);
    assert.match(src, /\.download\s*=/, 'Browser <a download> fallback must be preserved when native share is unavailable');
    assert.doesNotMatch(
      src,
      /handleExportBackup[\s\S]{0,600}meta_server_connection_v1/,
      'Backup export must NEVER read or embed meta_server_connection_v1',
    );
  });
});
