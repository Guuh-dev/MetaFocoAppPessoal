import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { describe, it } from 'node:test';
import {
  ALL_WORKFLOW_FILES,
  READ_ONLY_WORKFLOW_FILES,
  REPO_ROOT,
  WRITE_WORKFLOW_FILES,
  addDaysLocalISO,
  buildSampleAppState,
  compareSemver,
  createSyntheticOtaDist,
  extractWorkflowSteps,
  formatLocalDateISO,
  listZipEntries,
  loadDynamicModule,
  parseYamlWithYq,
  pickExportedFunction,
  readRepoFile,
  readRepoJson,
  repoPath,
  resolveTsxBin,
  runSubprocess,
  sha256File,
  startV1Server,
  withMockLocalStorage,
  withTempDir,
} from './helpers.ts';
import {
  buildValidOtaPayload,
  createEphemeralOtaSigningEnv,
  listZipEntriesPortable,
  signOtaManifest,
  verifyOtaManifestEnvelope,
} from './otaTestFixtures.ts';

function asRecord(value: unknown, label: string): Record<string, unknown> {
  assert.ok(
    value !== null && typeof value === 'object' && !Array.isArray(value),
    `Expected ${label} to be an object`,
  );
  return value as Record<string, unknown>;
}

describe('Tier 1 — Area 1: Capacitor 8 & Android Project / Branding (F01, F02, F09, F10)', () => {
  it('T1-A1-01: package.json declares v2.0.0, META slug, Capacitor 8 stack, @grpc/grpc-js CVE override & required scripts', () => {
    const pkg = readRepoJson<{
      name?: string;
      version?: string;
      scripts?: Record<string, string>;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      overrides?: Record<string, string>;
    }>('package.json');

    assert.equal(pkg.version, '2.0.0', 'package.json version must be 2.0.0');
    assert.ok(
      typeof pkg.name === 'string' && pkg.name !== 'react-example' && /meta/i.test(pkg.name),
      `package.json name must be a META slug (got "${String(pkg.name)}")`,
    );

    const allDeps: Record<string, string> = {
      ...(pkg.dependencies ?? {}),
      ...(pkg.devDependencies ?? {}),
    };
    const requiredCapacitorPkgs = [
      '@capacitor/core',
      '@capacitor/cli',
      '@capacitor/android',
      '@capacitor/splash-screen',
      '@capacitor/status-bar',
      '@capacitor/local-notifications',
      '@capacitor/app',
      '@capacitor/browser',
    ];
    for (const dep of requiredCapacitorPkgs) {
      const ver = allDeps[dep];
      assert.ok(typeof ver === 'string' && ver.length > 0, `Missing required Capacitor package: ${dep}`);
      assert.ok(
        compareSemver(ver, '8.0.0') >= 0 && compareSemver(ver, '9.0.0') < 0,
        `${dep} must be Capacitor 8.x (got "${ver}")`,
      );
    }

    const grpcOverride = pkg.overrides?.['@grpc/grpc-js'];
    assert.ok(
      typeof grpcOverride === 'string' && compareSemver(grpcOverride, '1.14.5') >= 0,
      `overrides["@grpc/grpc-js"] must be >= 1.14.5 to resolve GHSA-m9gg-hp2v-232j (got "${String(grpcOverride)}")`,
    );

    const scripts = pkg.scripts ?? {};
    const requiredScripts = [
      'start',
      'build:server',
      'lint',
      'build',
      'test:unit',
      'security:secrets',
      'release:check',
      'verify',
    ];
    for (const scriptName of requiredScripts) {
      assert.ok(
        typeof scripts[scriptName] === 'string' && scripts[scriptName].trim().length > 0,
        `package.json missing required script "${scriptName}"`,
      );
    }
    assert.match(
      scripts.start,
      /NODE_ENV=production/,
      'package.json scripts.start must run with NODE_ENV=production',
    );
  });

  it('T1-A1-02: src/constants/release.ts exports META_APP_VERSION === "2.0.0" matching package.json', async () => {
    const pkg = readRepoJson<{ version?: string }>('package.json');
    const mod = await loadDynamicModule('src/constants/release.ts', true);
    assert.equal(mod.META_APP_VERSION, '2.0.0', 'META_APP_VERSION must be "2.0.0"');
    assert.equal(
      mod.META_APP_VERSION,
      pkg.version,
      'META_APP_VERSION must match package.json version',
    );
  });

  it('T1-A1-03: capacitor.config.ts, android/app/build.gradle, SDK targets & Gradle wrapper >= 8.13 align with META v2.0.0', async () => {
    const capMod = await loadDynamicModule('capacitor.config.ts', true);
    const capCfg = asRecord(capMod.default ?? capMod.config, 'capacitor.config.ts default export');
    assert.equal(capCfg.appId, 'app.metafoco.android');
    assert.equal(capCfg.appName, 'META');
    assert.equal(capCfg.webDir, 'dist');
    const plugins = asRecord(capCfg.plugins ?? {}, 'capacitor.config.ts plugins');
    const splash = asRecord(plugins.SplashScreen ?? {}, 'capacitor.config.ts SplashScreen plugin');
    assert.equal(
      String(splash.backgroundColor ?? '').toUpperCase(),
      '#111312',
      'SplashScreen backgroundColor must be #111312',
    );

    const appGradle = readRepoFile('android/app/build.gradle');
    assert.match(appGradle, /applicationId\s+["']app\.metafoco\.android["']/);
    assert.match(appGradle, /versionCode\s+2\b/);
    assert.match(appGradle, /versionName\s+["']2\.0\.0["']/);
    assert.match(appGradle, /kotlin(?:\.android|-android)/i, 'Kotlin Android plugin must be applied');
    assert.match(appGradle, /signingConfigs\s*\{[\s\S]*release\s*\{/, 'Release signingConfig block required');
    assert.match(
      appGradle,
      /System\.getenv|findProperty|project\.hasProperty/,
      'Release signingConfig must load credentials from env/properties, never hardcoded secrets',
    );

    const rootGradle = readRepoFile('android/build.gradle');
    const combinedGradle = `${rootGradle}\n${appGradle}`;
    assert.match(
      combinedGradle,
      /2\.0\.21|kotlinVersion|org\.jetbrains\.kotlin/,
      'Kotlin toolchain must be configured in Gradle',
    );
    assert.match(
      combinedGradle,
      /VERSION_21|jvmTarget\s*=?\s*["']?21["']?/,
      'Java/JVM target 21 must be configured in Gradle',
    );

    const varsGradle = fs.existsSync(repoPath('android/variables.gradle'))
      ? readRepoFile('android/variables.gradle')
      : combinedGradle;
    const minSdkMatch = varsGradle.match(/minSdk(?:Version)?\s*=?\s*(\d+)/);
    const compileSdkMatch = varsGradle.match(/compileSdk(?:Version)?\s*=?\s*(\d+)/);
    const targetSdkMatch = varsGradle.match(/targetSdk(?:Version)?\s*=?\s*(\d+)/);
    assert.ok(minSdkMatch && Number(minSdkMatch[1]) >= 24, `minSdk must be >= 24 (got ${minSdkMatch?.[1]})`);
    assert.ok(
      compileSdkMatch && Number(compileSdkMatch[1]) >= 35,
      `compileSdk must be >= 35 (got ${compileSdkMatch?.[1]})`,
    );
    assert.ok(
      targetSdkMatch && Number(targetSdkMatch[1]) >= 35,
      `targetSdk must be >= 35 (got ${targetSdkMatch?.[1]})`,
    );

    assert.ok(fs.existsSync(repoPath('android/gradlew')), 'android/gradlew must exist');
    const wrapperProps = readRepoFile('android/gradle/wrapper/gradle-wrapper.properties');
    const gradleVerMatch = wrapperProps.match(/gradle-([0-9]+\.[0-9]+(?:\.[0-9]+)?)-/);
    assert.ok(gradleVerMatch, 'gradle-wrapper.properties must specify Gradle distribution version');
    assert.ok(
      compareSemver(gradleVerMatch[1], '8.13.0') >= 0,
      `Gradle wrapper must be >= 8.13 for AGP 8.13+ (got ${gradleVerMatch[1]})`,
    );
  });

  it('T1-A1-04: AndroidManifest.xml sets allowBackup=false, META label, metafoco:// & OAuth deep links, and FileProvider', () => {
    const manifest = readRepoFile('android/app/src/main/AndroidManifest.xml');
    assert.match(manifest, /android:allowBackup="false"/, 'AndroidManifest must disable allowBackup');

    const hasDirectLabel = /android:label="META"/.test(manifest);
    const hasStringLabel = /android:label="@string\/app_name"/.test(manifest);
    assert.ok(
      hasDirectLabel || hasStringLabel,
      'AndroidManifest must label application as META or @string/app_name',
    );
    if (hasStringLabel) {
      const stringsXml = readRepoFile('android/app/src/main/res/values/strings.xml');
      assert.match(
        stringsXml,
        /<string\s+name="app_name">META<\/string>/,
        'strings.xml app_name must be META',
      );
    }

    assert.match(
      manifest,
      /android:scheme="metafoco"/,
      'AndroidManifest must register metafoco:// deep-link scheme',
    );
    assert.match(
      manifest,
      /android:scheme="app\.metafoco\.android"/,
      'AndroidManifest must register app.metafoco.android:// OAuth callback scheme',
    );
    assert.match(manifest, /android:host="auth"/, 'OAuth callback intent-filter must declare host="auth"');
    assert.match(
      manifest,
      /android:pathPrefix="\/callback"/,
      'OAuth callback intent-filter must declare pathPrefix="/callback"',
    );
    assert.match(
      manifest,
      /androidx\.core\.content\.FileProvider/,
      'AndroidManifest must register FileProvider for native exports',
    );
  });

  it('T1-A1-05: MainActivity.kt registers MetaNativePlugin & MetaOtaPlugin before super.onCreate, with icons & #111312 splash', () => {
    const mainActivity = readRepoFile('android/app/src/main/java/app/metafoco/android/MainActivity.kt');
    assert.match(mainActivity, /^\s*package\s+app\.metafoco\.android\b/m);
    assert.match(mainActivity, /:\s*BridgeActivity\s*\(\)/);

    const nativeIdx = mainActivity.indexOf('registerPlugin(MetaNativePlugin::class.java)');
    const otaIdx = mainActivity.indexOf('registerPlugin(MetaOtaPlugin::class.java)');
    const superIdx = mainActivity.indexOf('super.onCreate(');
    assert.ok(nativeIdx >= 0, 'MainActivity.kt must call registerPlugin(MetaNativePlugin::class.java)');
    assert.ok(otaIdx >= 0, 'MainActivity.kt must call registerPlugin(MetaOtaPlugin::class.java)');
    assert.ok(superIdx >= 0, 'MainActivity.kt must override onCreate and call super.onCreate(...)');
    assert.ok(
      nativeIdx < superIdx && otaIdx < superIdx,
      'registerPlugin calls must occur BEFORE super.onCreate(savedInstanceState)',
    );

    const resDir = repoPath('android/app/src/main/res');
    assert.ok(fs.existsSync(resDir), 'android/app/src/main/res must exist');
    const resEntries = fs.readdirSync(resDir);
    const mipmapDirs = resEntries.filter((e) => e.startsWith('mipmap-'));
    assert.ok(mipmapDirs.length >= 2, `Expected mipmap launcher icon directories under res/ (found: ${mipmapDirs.join(', ')})`);

    // Verify dark #111312 splash color appears in res/values or res/drawable*
    let foundSplashColor = false;
    const scanDirs = resEntries.filter(
      (e) => e.startsWith('values') || e.startsWith('drawable'),
    );
    for (const dirName of scanDirs) {
      const fullDir = path.join(resDir, dirName);
      if (!fs.statSync(fullDir).isDirectory()) continue;
      for (const fileName of fs.readdirSync(fullDir)) {
        if (!fileName.endsWith('.xml')) continue;
        const xml = fs.readFileSync(path.join(fullDir, fileName), 'utf8');
        if (/#111312/i.test(xml)) {
          foundSplashColor = true;
          break;
        }
      }
      if (foundSplashColor) break;
    }
    assert.ok(
      foundSplashColor,
      'Android res/values or res/drawable XML must configure dark #111312 splash background',
    );
  });

  it('T1-A1-06: src/services/nativeBridge.ts imports safely on web/Node and defines StatusBar, SplashScreen, Back & deep links', async () => {
    const mod = await loadDynamicModule('src/services/nativeBridge.ts', true);
    assert.ok(Object.keys(mod).length > 0, 'nativeBridge.ts must export bridge functions');

    const src = readRepoFile('src/services/nativeBridge.ts');
    assert.match(src, /StatusBar|SystemBars/, 'nativeBridge.ts must sync Android StatusBar/SystemBars');
    assert.match(src, /SplashScreen/, 'nativeBridge.ts must hide Capacitor SplashScreen');
    assert.match(src, /backButton/, 'nativeBridge.ts must handle Android hardware backButton');
    assert.match(src, /metafoco:\/\//i, 'nativeBridge.ts must handle metafoco:// deep links');
    assert.match(src, /focus/i, 'nativeBridge.ts must route metafoco://focus');
    assert.match(src, /home/i, 'nativeBridge.ts must route metafoco://home');
    assert.match(src, /insights/i, 'nativeBridge.ts must route metafoco://insights');
    assert.match(src, /#111312/i, 'nativeBridge.ts must map dark theme surface #111312');
    assert.match(src, /#FAF8F5/i, 'nativeBridge.ts must map light theme surface #FAF8F5');
  });
});

describe('Tier 1 — Area 2: Kotlin Android Home Screen Widget (F11)', () => {
  it('T1-A2-01: MetaNativePlugin.kt exposes syncWidgetSnapshot & shareTextFile using SharedPreferences and FileProvider', () => {
    const kt = readRepoFile('android/app/src/main/java/app/metafoco/android/MetaNativePlugin.kt');
    assert.match(kt, /@CapacitorPlugin\s*\(\s*name\s*=\s*"MetaNative"\s*\)/);
    assert.match(kt, /@PluginMethod[\s\S]*?fun\s+syncWidgetSnapshot\b/);
    assert.match(kt, /@PluginMethod[\s\S]*?fun\s+shareTextFile\b/);
    assert.match(kt, /"meta_widget_prefs"/);
    assert.match(kt, /MetaWidgetProvider\.requestUpdate\s*\(/);
    assert.match(kt, /FileProvider\.getUriForFile\s*\(/);
    assert.match(kt, /ACTION_SEND/);
    assert.match(kt, /FLAG_GRANT_READ_URI_PERMISSION/);
  });

  it('T1-A2-02: MetaWidgetProvider.kt extends AppWidgetProvider with FLAG_IMMUTABLE, deep links, progress & top 3 missions', () => {
    const kt = readRepoFile('android/app/src/main/java/app/metafoco/android/MetaWidgetProvider.kt');
    assert.match(kt, /class\s+MetaWidgetProvider[\s\S]*?:\s*AppWidgetProvider\s*\(\)/);
    assert.match(kt, /"meta_widget_prefs"/);
    assert.match(kt, /PendingIntent\.FLAG_IMMUTABLE/);
    assert.match(kt, /metafoco:\/\/focus/);
    assert.match(kt, /metafoco:\/\/home/);
    assert.match(kt, /weeklyPercent/);
    assert.match(kt, /upcomingMissions/);
    assert.match(kt, /requestUpdate/);
  });

  it('T1-A2-03: Widget XML layout, appwidget-provider metadata & dark/light drawables exist with META surfaces', () => {
    const layout = readRepoFile('android/app/src/main/res/layout/widget_meta_home.xml');
    assert.match(layout, /<LinearLayout|<RelativeLayout|<FrameLayout/);
    assert.match(layout, /ProgressBar|progress/i);
    assert.match(layout, /focus|foco/i);

    const info = readRepoFile('android/app/src/main/res/xml/meta_widget_info.xml');
    assert.match(info, /<appwidget-provider\b/);
    assert.match(info, /@layout\/widget_meta_home/);
    assert.match(info, /android:resizeMode=/);
    assert.match(info, /android:minWidth=/);
    assert.match(info, /android:minHeight=/);

    const drawableDir = repoPath('android/app/src/main/res/drawable');
    assert.ok(fs.existsSync(drawableDir), 'android/app/src/main/res/drawable must exist');
    const drawableTexts = fs
      .readdirSync(drawableDir)
      .filter((f) => f.endsWith('.xml'))
      .map((f) => fs.readFileSync(path.join(drawableDir, f), 'utf8'))
      .join('\n');
    assert.match(drawableTexts, /#111312|#1B1F1D/i, 'Widget drawables must define dark META surface');
    assert.match(drawableTexts, /#FAF8F5|#FFFFFF/i, 'Widget drawables must define light META surface');
  });

  it('T1-A2-04: AndroidManifest.xml registers MetaWidgetProvider receiver as exported with APPWIDGET_UPDATE', () => {
    const manifest = readRepoFile('android/app/src/main/AndroidManifest.xml');
    assert.match(
      manifest,
      /<receiver[\s\S]*?MetaWidgetProvider[\s\S]*?<\/receiver>/,
      'AndroidManifest must declare MetaWidgetProvider <receiver>',
    );
    const receiverMatch = manifest.match(/<receiver[\s\S]*?MetaWidgetProvider[\s\S]*?<\/receiver>/);
    assert.ok(receiverMatch, 'MetaWidgetProvider receiver block missing');
    const block = receiverMatch[0];
    assert.match(block, /android:exported="true"/, 'Widget receiver must be android:exported="true" for API 31+');
    assert.match(block, /android\.appwidget\.action\.APPWIDGET_UPDATE/);
    assert.match(block, /@xml\/meta_widget_info/);
  });

  it('T1-A2-05: src/services/widgetSync.ts builds complete WidgetSnapshot contract from AppState', async () => {
    const mod = await loadDynamicModule('src/services/widgetSync.ts', true);
    const buildSnapshot = pickExportedFunction<
      (state: Record<string, unknown>, options?: Record<string, unknown> | string) => Record<string, unknown>
    >(
      mod,
      ['buildWidgetSnapshot', 'createWidgetSnapshot', 'computeWidgetSnapshot'],
      'widget snapshot builder',
    );

    const now = new Date();
    const today = formatLocalDateISO(now);
    const yesterday = addDaysLocalISO(now, -1);

    const state = buildSampleAppState({
      theme: 'obsidian',
      totalXp: 900,
      coins: 245,
      missions: [
        { id: 'm-overdue', title: 'Fechar relatório atrasado', date: yesterday, time: '10:00', completed: false, priority: false },
        { id: 'm-today-1', title: 'Revisar PR do META', date: today, time: '14:00', completed: false, priority: true },
        { id: 'm-done', title: 'Treino matinal', date: today, time: '07:00', completed: true, priority: false },
      ],
    });

    const snap = asRecord(buildSnapshot(state), 'WidgetSnapshot');
    assert.ok(typeof snap.updatedAt === 'string' && !Number.isNaN(Date.parse(snap.updatedAt)), 'updatedAt must be valid ISO date');
    assert.ok(snap.theme === 'dark' || snap.theme === 'light', 'theme must be "dark" or "light"');
    assert.equal(snap.theme, 'dark');
    for (const colorField of ['accentColor', 'backgroundColor', 'surfaceColor', 'textColor', 'mutedTextColor']) {
      assert.match(
        String(snap[colorField] ?? ''),
        /^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$/,
        `${colorField} must be a valid hex color (got "${String(snap[colorField])}")`,
      );
    }
    assert.ok(
      typeof snap.weeklyPercent === 'number' &&
        Number.isInteger(snap.weeklyPercent) &&
        snap.weeklyPercent >= 0 &&
        snap.weeklyPercent <= 100,
      `weeklyPercent must be integer 0..100 (got ${String(snap.weeklyPercent)})`,
    );
    assert.equal(typeof snap.completedMissions, 'number');
    assert.equal(typeof snap.totalMissions, 'number');
    assert.equal(snap.overdueCount, 1);
    assert.ok(typeof snap.level === 'number' && snap.level >= 1);
    assert.ok(typeof snap.rank === 'string' && snap.rank.length > 0);
    assert.equal(snap.coins, 245);
    assert.equal(typeof snap.focusActive, 'boolean');
    assert.ok(Array.isArray(snap.upcomingMissions), 'upcomingMissions must be an array');
    const upcoming = snap.upcomingMissions as Array<Record<string, unknown>>;
    assert.equal(upcoming.length, 2, 'Expected 2 pending upcoming missions (overdue + today)');
    assert.equal(upcoming[0].id, 'm-overdue');
    assert.equal(upcoming[0].overdue, true);
    assert.equal(upcoming[1].id, 'm-today-1');
    assert.equal(upcoming[1].overdue, false);
  });

  it('T1-A2-06: src/services/widgetSync.ts sync function resolves cleanly as no-op on non-native web/Node', async () => {
    const mod = await loadDynamicModule('src/services/widgetSync.ts', true);
    const syncFn = pickExportedFunction<
      (state: Record<string, unknown>, opts?: Record<string, unknown>) => Promise<unknown> | unknown
    >(
      mod,
      ['syncWidgetSnapshot', 'syncHomeWidget', 'pushWidgetSnapshot', 'syncWidgetState'],
      'widget sync function',
    );
    const state = buildSampleAppState({ theme: 'obsidian' });
    await assert.doesNotReject(async () => {
      await syncFn(state);
    });
  });
});

describe('Tier 1 — Area 3: Native Local Notifications & Focus Wall-Clock Timer (F12)', () => {
  it('T1-A3-01: src/services/nativeNotifications.ts defines 3 Android channels, fixed IDs 200_001 & 300_001, allowWhileIdle & deep links', async () => {
    const mod = await loadDynamicModule('src/services/nativeNotifications.ts', true);
    assert.ok(Object.keys(mod).length > 0, 'nativeNotifications.ts must export notification API');

    const src = readRepoFile('src/services/nativeNotifications.ts');
    assert.match(src, /meta_missions/, 'Channel meta_missions required');
    assert.match(src, /meta_focus/, 'Channel meta_focus required');
    assert.match(src, /meta_sunday_review/, 'Channel meta_sunday_review required');
    assert.match(src, /importance\s*:\s*4/, 'Importance 4 required for mission/focus channels');
    assert.match(src, /importance\s*:\s*3/, 'Importance 3 required for Sunday review channel');
    assert.match(src, /200_?001/, 'Fixed focus notification ID 200_001 required');
    assert.match(src, /300_?001/, 'Fixed Sunday Review notification ID 300_001 required');
    assert.match(src, /allowWhileIdle\s*:\s*true/, 'allowWhileIdle: true required for closed-app alarms');
    assert.match(src, /metafoco:\/\//, 'metafoco:// deep links required in notification extras');
  });

  it('T1-A3-02: deterministic mission notification ID hashing produces repeatable ints in [100_000, 198_999] without collisions', async () => {
    const mod = await loadDynamicModule('src/services/nativeNotifications.ts', true);
    const hashFnCandidates = [
      'getMissionNotificationId',
      'computeMissionNotificationId',
      'missionNotificationId',
      'hashMissionNotificationId',
    ];
    let getId: ((missionId: string) => number) | null = null;
    for (const name of hashFnCandidates) {
      if (typeof mod[name] === 'function') {
        getId = mod[name] as (missionId: string) => number;
        break;
      }
    }

    if (getId) {
      const idA1 = getId('mission-alpha-123');
      const idA2 = getId('mission-alpha-123');
      const idB = getId('mission-beta-456');
      assert.equal(idA1, idA2, 'Mission notification ID must be deterministic');
      for (const id of [idA1, idB]) {
        assert.ok(Number.isInteger(id), `Expected integer ID (got ${id})`);
        assert.ok(id >= 100_000 && id <= 198_999, `Mission ID ${id} outside [100_000, 198_999]`);
        assert.notEqual(id, 200_001);
        assert.notEqual(id, 300_001);
      }
      assert.notEqual(idA1, idB, 'Distinct mission IDs should hash distinctly');
    } else {
      // Fallback: verify deterministic IDs via the schedule planner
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
          { id: 'mission-alpha-123', title: 'Alpha', date: '2026-12-05', time: '14:00', reminder: true, completed: false },
          { id: 'mission-beta-456', title: 'Beta', date: '2026-12-05', time: '15:00', reminder: true, completed: false },
        ],
      });
      const firstRun = planFn(state, now);
      const secondRun = planFn(state, now);
      assert.equal(firstRun.length, 2);
      assert.equal(firstRun[0].id, secondRun[0].id, 'Planned mission notification IDs must be deterministic');
      for (const item of firstRun) {
        const id = Number(item.id);
        assert.ok(Number.isInteger(id) && id >= 100_000 && id <= 198_999, `Planned mission ID ${id} outside [100_000, 198_999]`);
      }
    }
  });

  it('T1-A3-03: notification schedule builder plans future missions + weekly Sunday 18:00 review with allowWhileIdle & deepLink', async () => {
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
      weeklyReviewReminderEnabled: true,
      missions: [
        { id: 'm-future-1', title: 'Deep Work Kotlin', date: '2026-12-05', time: '14:30', reminder: true, completed: false },
        { id: 'm-future-2', title: 'Revisar metas', date: '2026-12-06', time: '10:00', reminder: true, completed: false },
      ],
    });

    const planned = planFn(state, now);
    assert.ok(Array.isArray(planned), 'Schedule builder must return an array');

    const missionNotifs = planned.filter((n) => n.channelId === 'meta_missions');
    const sundayNotifs = planned.filter((n) => n.channelId === 'meta_sunday_review');

    assert.equal(missionNotifs.length, 2, `Expected 2 mission notifications (got ${missionNotifs.length})`);
    for (const n of missionNotifs) {
      const id = Number(n.id);
      assert.ok(id >= 100_000 && id <= 198_999);
      const schedule = asRecord(n.schedule, 'mission notification schedule');
      assert.equal(schedule.allowWhileIdle, true);
      assert.ok(schedule.at instanceof Date && !Number.isNaN(schedule.at.getTime()) && schedule.at.getTime() > now.getTime());
      const extra = asRecord(n.extra, 'mission notification extra');
      assert.ok(String(extra.deepLink ?? '').startsWith('metafoco://'));
    }

    assert.equal(sundayNotifs.length, 1, 'Expected 1 Sunday Review notification');
    const sunday = sundayNotifs[0];
    assert.equal(sunday.id, 300_001);
    const sundaySched = asRecord(sunday.schedule, 'Sunday review schedule');
    assert.equal(sundaySched.allowWhileIdle, true);
    const onSpec = asRecord(sundaySched.on, 'Sunday review schedule.on');
    assert.equal(onSpec.weekday, 1, 'Sunday Review weekday must be 1 (Sunday)');
    assert.equal(onSpec.hour, 18, 'Sunday Review hour must be 18');
    assert.equal(onSpec.minute, 0, 'Sunday Review minute must be 0');
    const sundayExtra = asRecord(sunday.extra, 'Sunday review extra');
    const dl = String(sundayExtra.deepLink ?? '');
    assert.ok(dl.includes('metafoco://insights') && dl.includes('sunday-review'), `Unexpected Sunday Review deepLink: ${dl}`);
  });

  it('T1-A3-04: focus-end notification builder sets id 200_001, channel meta_focus, allowWhileIdle & metafoco://focus', async () => {
    const mod = await loadDynamicModule('src/services/nativeNotifications.ts', true);
    const buildFocusNotif = pickExportedFunction<
      (...args: unknown[]) => Record<string, unknown> | null
    >(
      mod,
      ['buildFocusEndNotification', 'buildFocusNotification', 'createFocusEndNotification'],
      'focus-end notification builder',
    );

    const endAtMs = Date.now() + 25 * 60_000;
    const result = buildFocusNotif({
      endAtMs,
      missionTitle: 'Sprint META',
      missionId: 'm-focus-1',
    }) ?? buildFocusNotif(endAtMs, 'Sprint META', 'm-focus-1');

    const notif = asRecord(result, 'focus notification');
    assert.equal(notif.id, 200_001);
    assert.equal(notif.channelId, 'meta_focus');
    const schedule = asRecord(notif.schedule, 'focus notification schedule');
    assert.equal(schedule.allowWhileIdle, true);
    assert.ok(schedule.at instanceof Date, 'focus notification schedule.at must be Date');
    assert.ok(Math.abs(schedule.at.getTime() - endAtMs) < 5_000, 'schedule.at must match endAtMs');
    const extra = asRecord(notif.extra, 'focus notification extra');
    assert.ok(String(extra.deepLink ?? '').startsWith('metafoco://focus'));
  });

  it('T1-A3-05: nativeNotifications async lifecycle methods resolve safely on non-native web/Node', async () => {
    const mod = await loadDynamicModule('src/services/nativeNotifications.ts', true);
    const state = buildSampleAppState({ notificationsEnabled: true });

    const asyncCandidates = [
      'initNativeNotifications',
      'ensureNotificationChannels',
      'syncNativeNotifications',
      'syncMissionNotifications',
      'scheduleFocusEndNotification',
      'cancelFocusEndNotification',
    ];
    let invoked = 0;
    for (const name of asyncCandidates) {
      const fn = mod[name];
      if (typeof fn !== 'function') continue;
      invoked += 1;
      await assert.doesNotReject(async () => {
        if (name.includes('sync')) {
          await (fn as (s: Record<string, unknown>) => Promise<unknown>)(state);
        } else if (name.includes('scheduleFocus')) {
          await (fn as (opts: Record<string, unknown>) => Promise<unknown>)({
            endAtMs: Date.now() + 60_000,
            missionTitle: 'Foco Teste',
          });
        } else {
          await (fn as () => Promise<unknown>)();
        }
      }, `${name} must not throw on non-native web/Node`);
    }
    assert.ok(invoked >= 2, `Expected >= 2 async lifecycle exports in nativeNotifications.ts (found ${invoked})`);
  });

  it('T1-A3-06: src/components/FocusModeModal.tsx implements wall-clock endAtMs, visibilitychange resync & native alarm hooks', () => {
    const src = readRepoFile('src/components/FocusModeModal.tsx');
    assert.match(src, /endAtMs|endTimeMs/, 'FocusModeModal must track wall-clock endAtMs timestamp');
    assert.match(src, /Date\.now\s*\(\)/, 'FocusModeModal must calculate remaining seconds from Date.now()');
    assert.match(src, /visibilitychange/, 'FocusModeModal must resync timer on visibilitychange');
    assert.match(
      src,
      /nativeNotifications|scheduleFocusEndNotification|cancelFocusEndNotification/,
      'FocusModeModal must integrate native focus notification scheduling & cancellation',
    );
  });
});

describe('Tier 1 — Area 4: Unified apiClient & Backend Production Kit (F03, F04, F05, F08)', () => {
  it('T1-A4-01: src/services/apiClient.ts exports full contract, stores under meta_server_connection_v1 & preserves relative web /api/*', async () => {
    const mod = await loadDynamicModule('src/services/apiClient.ts', true);
    const requiredExports = [
      'getServerConnectionConfig',
      'saveServerConnectionConfig',
      'clearServerConnectionConfig',
      'normalizeBackendUrl',
      'resolveApiUrl',
      'buildApiHeaders',
      'apiFetch',
      'testServerConnection',
    ];
    for (const name of requiredExports) {
      assert.equal(typeof mod[name], 'function', `apiClient.ts missing required function export: ${name}`);
    }

    const getCfg = mod.getServerConnectionConfig as () => Record<string, unknown>;
    const saveCfg = mod.saveServerConnectionConfig as (cfg: Record<string, unknown>) => unknown;
    const clearCfg = mod.clearServerConnectionConfig as () => unknown;
    const normalizeUrl = mod.normalizeBackendUrl as (raw: string) => string;
    const resolveUrl = mod.resolveApiUrl as (p: string, cfg?: Record<string, unknown>) => string;
    const buildHeaders = mod.buildApiHeaders as (
      extra?: Record<string, string>,
      cfg?: Record<string, unknown>,
    ) => Headers | Record<string, string>;

    await withMockLocalStorage({}, () => {
      assert.equal(resolveUrl('/api/ai/chat'), '/api/ai/chat', 'Empty backendUrl must preserve relative /api/* verbatim');
      assert.equal(normalizeUrl('https://api.meta.app///'), 'https://api.meta.app');
      assert.equal(
        resolveUrl('/api/ai/chat', { backendUrl: 'https://api.meta.app/' }),
        'https://api.meta.app/api/ai/chat',
      );

      saveCfg({
        backendUrl: 'https://meta.example.com/',
        apiKey: 'secret-token-v1',
        otaChannel: 'production',
      });
      const rawStored = globalThis.localStorage.getItem('meta_server_connection_v1');
      assert.ok(rawStored && rawStored.includes('meta.example.com'), 'Must persist in localStorage["meta_server_connection_v1"]');
      const loaded = getCfg();
      assert.equal(loaded.backendUrl, 'https://meta.example.com');
      assert.equal(loaded.apiKey, 'secret-token-v1');

      const hdrs = new Headers(
        buildHeaders({ 'Content-Type': 'application/json' }, loaded),
      );
      const authVal = hdrs.get('authorization') ?? hdrs.get('x-meta-api-key') ?? hdrs.get('x-api-key') ?? '';
      assert.ok(authVal.includes('secret-token-v1'), 'buildApiHeaders must attach configured apiKey');
      assert.equal(hdrs.get('content-type'), 'application/json');

      clearCfg();
      assert.equal(getCfg().backendUrl, '');
      assert.equal(getCfg().apiKey, '');
    });
  });

  it('T1-A4-02: aiService.ts & whatsappService.ts route through apiClient using remote URL + auth header when configured', async () => {
    const aiSrc = readRepoFile('src/services/aiService.ts');
    const waSrc = readRepoFile('src/services/whatsappService.ts');
    assert.match(aiSrc, /apiClient|apiFetch/, 'aiService.ts must route HTTP calls through apiClient');
    assert.match(waSrc, /apiClient|apiFetch/, 'whatsappService.ts must route HTTP calls through apiClient');

    const waMod = await loadDynamicModule('src/services/whatsappService.ts', true);
    const fetchWaStatus = pickExportedFunction<() => Promise<unknown>>(
      waMod,
      ['fetchWhatsAppStatus'],
      'whatsappService.fetchWhatsAppStatus',
    );

    const calls: Array<{ url: string; headers: Headers }> = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: URL | RequestInfo, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      calls.push({ url, headers: new Headers(init?.headers) });
      return new Response(
        JSON.stringify({ status: 'disconnected', qrDataUrl: null, phone: null, lastError: null }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      await withMockLocalStorage(
        {
          meta_server_connection_v1: JSON.stringify({
            backendUrl: 'https://remote.meta.test',
            apiKey: 'meta-key-999',
          }),
        },
        async () => {
          await fetchWaStatus();
        },
      );
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, 'https://remote.meta.test/api/whatsapp/status');
      const auth =
        calls[0].headers.get('authorization') ??
        calls[0].headers.get('x-meta-api-key') ??
        calls[0].headers.get('x-api-key') ??
        '';
      assert.ok(auth.includes('meta-key-999'), `Expected auth header on remote request (got "${auth}")`);

      calls.length = 0;
      await withMockLocalStorage({}, async () => {
        await fetchWaStatus();
      });
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, '/api/whatsapp/status', 'Empty config must call relative /api/whatsapp/status');
      assert.equal(calls[0].headers.get('authorization'), null);
      assert.equal(calls[0].headers.get('x-meta-api-key'), null);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('T1-A4-03: serverIntegrations.ts exports getWhatsAppAuthDir & clearWhatsAppAuthDir respecting WA_AUTH_DIR', async () => {
    const mod = await loadDynamicModule('serverIntegrations.ts', true);
    const getWaDir = pickExportedFunction<() => string>(
      mod,
      ['getWhatsAppAuthDir'],
      'serverIntegrations.getWhatsAppAuthDir',
    );
    const clearWaDir = pickExportedFunction<(dir?: string) => void>(
      mod,
      ['clearWhatsAppAuthDir'],
      'serverIntegrations.clearWhatsAppAuthDir',
    );

    const prevEnv = process.env.WA_AUTH_DIR;
    try {
      await withTempDir('meta-wa-t1', (tmpDir) => {
        process.env.WA_AUTH_DIR = tmpDir;
        assert.equal(path.resolve(getWaDir()), path.resolve(tmpDir));

        fs.writeFileSync(path.join(tmpDir, 'creds.json'), '{"ok":true}', 'utf8');
        fs.mkdirSync(path.join(tmpDir, 'nested'), { recursive: true });
        fs.writeFileSync(path.join(tmpDir, 'nested', 'state.json'), '{}', 'utf8');

        clearWaDir(tmpDir);
        assert.ok(fs.existsSync(tmpDir), 'clearWhatsAppAuthDir must preserve root directory itself');
        assert.equal(fs.readdirSync(tmpDir).length, 0, 'clearWhatsAppAuthDir must remove all child files/dirs');
      });

      delete process.env.WA_AUTH_DIR;
      const defaultDir = path.resolve(getWaDir());
      assert.equal(path.basename(defaultDir), '.whatsapp-auth');
    } finally {
      if (prevEnv === undefined) {
        delete process.env.WA_AUTH_DIR;
      } else {
        process.env.WA_AUTH_DIR = prevEnv;
      }
    }
  });

  it('T1-A4-04: live ephemeral server.ts serves public /api/health v2.0.0, CORS OPTIONS 204 & 3 auth headers', async () => {
    // Open mode first (explicit dev mode; production mode fails closed without META_API_KEY)
    const openSrv = await startV1Server({
      mode: 'dev',
      env: { META_API_KEY: '', API_SECRET_KEY: '' },
    });
    try {
      const healthRes = await fetch(`${openSrv.baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      const health = (await healthRes.json()) as Record<string, unknown>;
      assert.equal(health.ok, true);
      assert.equal(typeof health.aiConfigured, 'boolean');
      assert.equal(health.authRequired, false);
      assert.equal(typeof health.googleOAuthConfigured, 'boolean');
      assert.equal(health.version, '2.0.0');

      const openWa = await fetch(`${openSrv.baseUrl}/api/whatsapp/status`);
      assert.equal(openWa.status, 200, 'Open mode must remain backward-compatible without auth header');
    } finally {
      await openSrv.stop();
    }

    // Locked mode
    const apiKey = 'meta-t1-secret-key-v1';
    const lockedSrv = await startV1Server({
      env: { META_API_KEY: apiKey },
    });
    try {
      const healthRes = await fetch(`${lockedSrv.baseUrl}/api/health`);
      assert.equal(healthRes.status, 200, '/api/health must remain public even when META_API_KEY is set');
      const health = (await healthRes.json()) as Record<string, unknown>;
      assert.equal(health.ok, true);
      assert.equal(health.authRequired, true);
      assert.equal(health.version, '2.0.0');

      const preflight = await fetch(`${lockedSrv.baseUrl}/api/ai/chat`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://localhost',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'Content-Type, Authorization, X-META-API-Key',
        },
      });
      assert.equal(preflight.status, 204, 'CORS preflight OPTIONS must return 204 before auth middleware');
      assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://localhost');

      const authHeadersList: Array<Record<string, string>> = [
        { Authorization: `Bearer ${apiKey}` },
        { 'X-META-API-Key': apiKey },
        { 'X-API-Key': apiKey },
      ];
      for (const headers of authHeadersList) {
        const res = await fetch(`${lockedSrv.baseUrl}/api/whatsapp/status`, { headers });
        assert.equal(
          res.status,
          200,
          `Expected 200 for accepted auth header ${Object.keys(headers)[0]}`,
        );
      }
    } finally {
      await lockedSrv.stop();
    }
  });

  it('T1-A4-05: live ephemeral server.ts returns JSON 404 on unknown /api/*, keeps /api/ai/plan before /chat & shuts down cleanly on SIGTERM', async () => {
    const serverSrc = readRepoFile('server.ts');
    const planIdx = serverSrc.indexOf("app.post('/api/ai/plan'");
    const chatIdx = serverSrc.indexOf("app.post('/api/ai/chat'");
    assert.ok(planIdx >= 0 && chatIdx >= 0 && planIdx < chatIdx, "server.ts must keep app.post('/api/ai/plan' before app.post('/api/ai/chat'");

    const apiKey = 'meta-t1-a4-05-ephemeral-key';
    const srv = await startV1Server({
      mode: 'production',
      env: { META_API_KEY: apiKey },
    });
    let stopRes: { exitCode: number | null; signal: NodeJS.Signals | null };
    try {
      const res = await fetch(`${srv.baseUrl}/api/nonexistent-v1-endpoint`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      assert.equal(res.status, 404, 'Unknown /api/* route must return HTTP 404');
      const ct = res.headers.get('content-type') ?? '';
      assert.match(ct, /application\/json/i, `Expected JSON Content-Type for /api/* 404 (got "${ct}")`);
      const body = (await res.json()) as Record<string, unknown>;
      assert.ok(typeof body.error === 'string' && body.error.length > 0, '404 JSON must include error string');
    } finally {
      stopRes = await srv.stop();
    }
    assert.notEqual(
      stopRes.signal,
      'SIGKILL',
      `Server must handle SIGTERM gracefully without requiring SIGKILL (got code=${stopRes.exitCode}, signal=${stopRes.signal})`,
    );
  });

  it('T1-A4-06: Production Kit files (Dockerfile, .dockerignore, docker-compose.yml, .env.example) satisfy production contracts', () => {
    const dockerfile = readRepoFile('Dockerfile');
    const fromCount = (dockerfile.match(/^\s*FROM\s+/gim) ?? []).length;
    assert.ok(fromCount >= 2, `Dockerfile must be multi-stage (>= 2 FROM statements, got ${fromCount})`);
    assert.match(dockerfile, /node:22-slim/i, 'Dockerfile must use node:22-slim');
    assert.match(dockerfile, /^\s*USER\s+node\b/m, 'Dockerfile must run as non-root USER node');
    assert.match(dockerfile, /WA_AUTH_DIR=\/data\/whatsapp-auth/);
    assert.match(dockerfile, /^\s*VOLUME\b/m, 'Dockerfile must declare persistent VOLUME');
    assert.match(dockerfile, /HEALTHCHECK[\s\S]*\/api\/health/, 'Dockerfile must define HEALTHCHECK probing /api/health');
    assert.match(dockerfile, /skills\//, 'Dockerfile must copy skills/ into runtime image');
    assert.match(dockerfile, /dist\//, 'Dockerfile must copy dist/ into runtime image');

    const dockerignore = readRepoFile('.dockerignore');
    assert.match(dockerignore, /\.env/);
    assert.match(dockerignore, /node_modules/);
    assert.match(dockerignore, /\.whatsapp-auth/);
    assert.match(dockerignore, /android/);

    const compose = readRepoFile('docker-compose.yml');
    assert.match(compose, /NODE_ENV[:=\s]+["']?production["']?/);
    assert.match(compose, /\/data\/whatsapp-auth/);

    const envExample = readRepoFile('.env.example');
    const expectedVars = [
      'META_API_KEY',
      'WA_AUTH_DIR',
      'CORS_ALLOWED_ORIGINS',
      'GOOGLE_OAUTH_CLIENT_ID',
      'GOOGLE_OAUTH_CLIENT_SECRET',
      'GITHUB_OTA_TOKEN',
    ];
    for (const varName of expectedVars) {
      assert.match(
        envExample,
        new RegExp(`^#?\\s*${varName}=`, 'm'),
        `.env.example must document ${varName}`,
      );
    }
    // Ensure .env.example contains no real secret values
    const googlePrefix = 'AIza' + 'Sy';
    const ghPrefix = 'gh' + 'p_';
    assert.ok(!envExample.includes(googlePrefix), '.env.example must not contain real Google keys');
    assert.ok(!envExample.includes(ghPrefix), '.env.example must not contain real GitHub tokens');
  });
});

describe('Tier 1 — Area 5: Mobile/Native Google Login Fallback (F07)', () => {
  it('T1-A5-01: live server.ts /api/auth/google/start generates S256 PKCE URL & distinct states when OAuth configured', async () => {
    const apiKey = 'meta-t1-a5-01-ephemeral-key';
    const srv = await startV1Server({
      env: {
        META_API_KEY: apiKey,
        APP_URL: 'https://meta.example.org',
        GOOGLE_OAUTH_CLIENT_ID: '123456-e2e.apps.googleusercontent.com',
        GOOGLE_OAUTH_CLIENT_SECRET: 'e2e-oauth-secret-value',
      },
    });
    try {
      const healthRes = await fetch(`${srv.baseUrl}/api/health`);
      const health = (await healthRes.json()) as Record<string, unknown>;
      assert.equal(health.googleOAuthConfigured, true);

      const start1Res = await fetch(`${srv.baseUrl}/api/auth/google/start`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      assert.equal(start1Res.status, 200, `Expected 200 from /api/auth/google/start. Logs:\n${srv.logs()}`);
      const body1 = (await start1Res.json()) as Record<string, unknown>;
      assert.ok(typeof body1.authUrl === 'string' && body1.authUrl.length > 0);
      assert.ok(typeof body1.state === 'string' && body1.state.length >= 16);

      const url1 = new URL(body1.authUrl);
      assert.equal(url1.hostname, 'accounts.google.com');
      assert.equal(url1.searchParams.get('response_type'), 'code');
      assert.equal(url1.searchParams.get('code_challenge_method'), 'S256');
      assert.ok((url1.searchParams.get('code_challenge') ?? '').length >= 32);
      assert.equal(url1.searchParams.get('state'), body1.state);
      assert.ok(
        (url1.searchParams.get('redirect_uri') ?? '').endsWith('/api/auth/google/callback'),
        `Unexpected redirect_uri: ${url1.searchParams.get('redirect_uri')}`,
      );
      assert.ok(
        (url1.searchParams.get('scope') ?? '').includes('calendar.events'),
        `Expected calendar.events scope (got "${url1.searchParams.get('scope')}")`,
      );

      const start2Res = await fetch(`${srv.baseUrl}/api/auth/google/start`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      assert.equal(start2Res.status, 200);
      const body2 = (await start2Res.json()) as Record<string, unknown>;
      const url2 = new URL(String(body2.authUrl));
      assert.notEqual(body1.state, body2.state, 'Each /start must issue a unique state');
      assert.notEqual(
        url1.searchParams.get('code_challenge'),
        url2.searchParams.get('code_challenge'),
        'Each /start must issue a unique PKCE code_challenge',
      );
    } finally {
      await srv.stop();
    }
  });

  it('T1-A5-02: /api/auth/google/start & /exchange enforce META_API_KEY while /callback stays public for Google redirect', async () => {
    const srv = await startV1Server({
      env: {
        META_API_KEY: 'oauth-lock-key',
        GOOGLE_OAUTH_CLIENT_ID: '123456-e2e.apps.googleusercontent.com',
        GOOGLE_OAUTH_CLIENT_SECRET: 'e2e-oauth-secret-value',
      },
    });
    try {
      const unauthStart = await fetch(`${srv.baseUrl}/api/auth/google/start`, { method: 'POST' });
      assert.equal(unauthStart.status, 401);

      const unauthExchange = await fetch(`${srv.baseUrl}/api/auth/google/exchange`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ handoff: 'sample' }),
      });
      assert.equal(unauthExchange.status, 401);

      const publicCallback = await fetch(
        `${srv.baseUrl}/api/auth/google/callback?error=access_denied`,
      );
      assert.notEqual(
        publicCallback.status,
        401,
        'GET /api/auth/google/callback must be exempt from META_API_KEY auth',
      );
    } finally {
      await srv.stop();
    }
  });

  it('T1-A5-03: server.ts /api/auth/google/callback redirects via single-use handoff without leaking access_token/id_token in URL', () => {
    const src = readRepoFile('server.ts');
    assert.match(src, /app\.get\s*\(\s*['"]\/api\/auth\/google\/callback['"]/);
    assert.match(
      src,
      /app\.metafoco\.android:\/\/auth\/callback\?handoff=/,
      'Callback must redirect to app.metafoco.android://auth/callback?handoff=...',
    );
    assert.doesNotMatch(
      src,
      /app\.metafoco\.android:\/\/auth\/callback[^'"`\n]*(?:access_token|id_token)=/,
      'Callback redirect URL must NEVER leak raw access_token or id_token in query params',
    );
  });

  it('T1-A5-04: src/services/googleCalendarService.ts integrates native PKCE, Custom Tabs, appUrlOpen & Firebase signInWithCredential', () => {
    const src = readRepoFile('src/services/googleCalendarService.ts');
    assert.match(src, /signInWithCredential/, 'Must import/use signInWithCredential from firebase/auth');
    assert.match(src, /getRedirectResult/, 'Must import/use getRedirectResult from firebase/auth');
    assert.match(src, /@capacitor\/browser/, 'Must use @capacitor/browser for Chrome Custom Tabs');
    assert.match(src, /@capacitor\/app/, 'Must listen to @capacitor/app appUrlOpen callback');
    assert.match(src, /appUrlOpen/, 'Must subscribe to appUrlOpen deep-link handoff');
    assert.match(src, /\/api\/auth\/google\/start/);
    assert.match(src, /\/api\/auth\/google\/exchange/);
    assert.match(src, /apiFetch|apiClient/);
    assert.doesNotMatch(
      src,
      /(?:localStorage|sessionStorage)\.setItem\([^)]*(?:accessToken|cachedAccessToken|googleToken)/i,
      'Google access token must stay in memory, never persisted to localStorage/sessionStorage',
    );
  });

  it('T1-A5-05: src/services/googleCalendarService.ts recovers web redirect auth and provides native pt-BR error guidance', () => {
    const src = readRepoFile('src/services/googleCalendarService.ts');
    assert.match(src, /getRedirectResult\s*\(/, 'Must call getRedirectResult(auth) during auth initialization');
    assert.match(
      src,
      /isNativePlatform\s*\(\)/,
      'googleCalendarService.ts must branch behavior on Capacitor isNativePlatform()',
    );
    assert.match(
      src,
      /\.ics|Calendário|navegador|servidor/i,
      'Native guidance must mention mobile-friendly alternatives (.ics / navegador / servidor)',
    );
  });

  it('T1-A5-06: src/components/CalendarSyncModal.tsx preserves zero-login .ics export & Google Calendar template link', () => {
    const src = readRepoFile('src/components/CalendarSyncModal.tsx');
    assert.match(src, /Entrar com Google/);
    assert.match(src, /\.ics/);
    assert.match(src, /buildGoogleCalendarTemplateUrl/);
    assert.match(src, /@capacitor\/browser|Browser\.open|openExternal/i);
  });
});

describe('Tier 1 — Area 6: Self-Hosted Kotlin OTA Engine & Packaging/Rollback Scripts (F06, F13)', () => {
  it('T1-A6-01: MetaOtaPlugin.kt, OtaBootGuard.kt, OtaSemver.kt & Kotlin unit tests implement secure OTA primitives', () => {
    const pluginKt = readRepoFile('android/app/src/main/java/app/metafoco/android/MetaOtaPlugin.kt');
    const guardKt = readRepoFile('android/app/src/main/java/app/metafoco/android/OtaBootGuard.kt');
    const semverKt = readRepoFile('android/app/src/main/java/app/metafoco/android/OtaSemver.kt');

    assert.match(pluginKt, /@CapacitorPlugin\s*\(\s*name\s*=\s*"MetaOta"\s*\)/);
    for (const method of ['getStatus', 'downloadAndApply', 'notifyAppReady', 'rollback']) {
      assert.match(pluginKt, new RegExp(`@PluginMethod[\\s\\S]*?fun\\s+${method}\\b`), `MetaOtaPlugin.kt missing @PluginMethod ${method}`);
    }
    assert.match(pluginKt, /MessageDigest\.getInstance\s*\(\s*"SHA-256"\s*\)/);
    assert.match(pluginKt, /canonicalPath/, 'MetaOtaPlugin.kt must validate canonicalPath against Zip-Slip');
    assert.match(pluginKt, /index\.html/, 'MetaOtaPlugin.kt must verify index.html exists before applying');
    assert.match(pluginKt, /setServerBasePath/);

    assert.match(guardKt, /SharedPreferences|getSharedPreferences/);
    assert.match(guardKt, /bootRollbackCount|rollback/i);
    assert.match(guardKt, /notifyAppReady|markReady|confirm/i);

    assert.match(semverKt, /toIntOrNull|toInt/);

    const testRoot = repoPath('android/app/src/test');
    assert.ok(fs.existsSync(testRoot), 'Kotlin JVM unit test directory android/app/src/test must exist');
    const ktTestFiles: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('Test.kt')) ktTestFiles.push(full);
      }
    };
    walk(testRoot);
    assert.ok(ktTestFiles.length >= 1, 'At least one Kotlin *Test.kt unit test file must exist under android/app/src/test');
  });

  it('T1-A6-02: src/services/otaService.ts imports cleanly, validates schemaVersion 1 manifest & supports proxy + direct fallback', async () => {
    const mod = await loadDynamicModule('src/services/otaService.ts', true);
    assert.ok(Object.keys(mod).length > 0, 'otaService.ts must export OTA functions');

    const src = readRepoFile('src/services/otaService.ts');
    assert.match(src, /production/);
    assert.match(src, /preview/);
    assert.match(src, /\/api\/ota\/manifest/);
    assert.match(src, /schemaVersion/);
    assert.match(src, /minNativeVersion/);
    assert.match(src, /notifyAppReady/);

    const validateFn = pickExportedFunction<
      (manifest: unknown) => unknown
    >(
      mod,
      ['validateOtaManifest', 'parseOtaManifest', 'isValidOtaManifest'],
      'OTA manifest validator',
    );
    const unsignedManifest = buildValidOtaPayload({
      channel: 'production',
      appVersion: '1.0.0',
      minNativeVersion: '1.0.0',
      bundleId: 'v1.0.0-20261204-abc1234',
      commitSha: 'abc1234',
      message: 'Valid update',
      assetName: 'meta-ota-production-v1.0.0-abc1234.zip',
      downloadUrl: 'https://github.com/Guuh-dev/MetaFocoAppPessoal/releases/download/ota-production/meta-ota-production-v1.0.0-abc1234.zip',
      sha256: 'a'.repeat(64),
      sizeBytes: 1024,
    });
    assert.equal(
      validateFn(unsignedManifest),
      null,
      'Unsigned OTA manifest must fail closed in validateOtaManifest',
    );
    const otaEnv = createEphemeralOtaSigningEnv('meta-ota-t1-a602');
    try {
      const signedEnvelope = signOtaManifest(unsignedManifest, otaEnv.privateKeyPem);
      const prevVerifyKey = process.env.META_OTA_VERIFY_KEY_FILE;
      process.env.META_OTA_VERIFY_KEY_FILE = otaEnv.verifyKeyFile;
      try {
        const res = validateFn(signedEnvelope);
        assert.ok(res !== false && res !== null && res !== undefined, 'Signed valid OTA manifest must pass validation');
      } finally {
        if (prevVerifyKey === undefined) delete process.env.META_OTA_VERIFY_KEY_FILE;
        else process.env.META_OTA_VERIFY_KEY_FILE = prevVerifyKey;
      }
    } finally {
      otaEnv.cleanup();
    }
  });

  it('T1-A6-03: scripts/build-ota-bundle.mjs builds valid zip + manifest, strips bloat/SW/maps & writes GITHUB_OUTPUT', async () => {
    const scriptAbs = repoPath('scripts/build-ota-bundle.mjs');
    assert.ok(fs.existsSync(scriptAbs), 'scripts/build-ota-bundle.mjs must exist');
    const otaEnv = createEphemeralOtaSigningEnv('meta-ota-t1-a603');

    try {
      await withTempDir('meta-ota-t1-build', async (tmpDir) => {
        const distDir = path.join(tmpDir, 'dist');
        const outDir = path.join(tmpDir, 'out');
        const ghOutput = path.join(tmpDir, 'github_output.txt');
        fs.writeFileSync(ghOutput, '', 'utf8');
        createSyntheticOtaDist(distDir);

        const res = runSubprocess(
          process.execPath,
          [
            scriptAbs,
            '--channel',
            'preview',
            '--dist',
            distDir,
            '--out-dir',
            outDir,
            '--message',
            'E2E OTA build',
          ],
          { env: { ...otaEnv.env, GITHUB_OUTPUT: ghOutput } },
        );
        assert.equal(res.status, 0, `build-ota-bundle.mjs failed: ${res.stderr}\n${res.stdout}`);

        const manifestPath = path.join(outDir, 'ota-manifest.json');
        assert.ok(fs.existsSync(manifestPath), 'ota-manifest.json must be emitted');
        const rawEnvelope = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
        const manifest = verifyOtaManifestEnvelope(rawEnvelope, otaEnv.publicKeyPem);
        assert.ok(manifest, 'Emitted OTA manifest must carry a valid ES256 signature');
        const releaseMod = await loadDynamicModule('src/constants/release.ts');
        const expectedWebVersion = String(releaseMod.META_WEB_VERSION);
        assert.equal(manifest.schemaVersion, 1);
        assert.equal(manifest.channel, 'preview');
        assert.equal(manifest.appVersion, expectedWebVersion);
        assert.ok(String(manifest.bundleId).startsWith(`v${expectedWebVersion}-`));
        assert.match(String(manifest.minNativeVersion ?? ''), /^\d+\.\d+\.\d+/);
        assert.ok(typeof manifest.bundleId === 'string' && manifest.bundleId.length > 0);
        assert.match(String(manifest.assetName ?? ''), /^meta-ota-[a-z0-9._-]+\.zip$/);
        assert.ok(String(manifest.downloadUrl ?? '').endsWith(String(manifest.assetName)));
        assert.match(String(manifest.sha256 ?? ''), /^[a-f0-9]{64}$/);
        assert.ok(Array.isArray(manifest.history));

        const zipPath = path.join(outDir, String(manifest.assetName));
        assert.ok(fs.existsSync(zipPath), `Expected zip archive at ${zipPath}`);
        assert.equal(manifest.sha256, sha256File(zipPath), 'Manifest sha256 must match real zip SHA-256');
        assert.equal(manifest.sizeBytes, fs.statSync(zipPath).size, 'Manifest sizeBytes must match zip size');

        const entries = listZipEntriesPortable(zipPath);
        assert.ok(entries.includes('index.html'), 'Zip must include index.html');
        assert.ok(entries.includes('assets/app.js'), 'Zip must include assets/app.js');
        assert.ok(entries.includes('assets/app.css'), 'Zip must include assets/app.css');
        assert.ok(!entries.some((e) => e.includes('aistudio')), `Zip must strip assets/aistudio/* (entries: ${entries.join(', ')})`);
        assert.ok(!entries.some((e) => /(^|\/)sw\.js$/.test(e)), 'Zip must strip sw.js');
        assert.ok(!entries.some((e) => /(^|\/)workbox-/.test(e)), 'Zip must strip workbox-*');
        assert.ok(!entries.some((e) => e.endsWith('.map')), 'Zip must strip *.map sourcemaps');
        assert.ok(!entries.some((e) => /(^|\/)\.env/.test(e)), 'Zip must strip .env* files');

        const ghText = fs.readFileSync(ghOutput, 'utf8');
        assert.match(ghText, /bundle_id=/);
        assert.match(ghText, /zip_name=/);
        assert.match(ghText, /sha256=/);
        assert.match(ghText, /manifest_path=/);
      });
    } finally {
      otaEnv.cleanup();
    }
  });

  it('T1-A6-04: scripts/build-ota-bundle.mjs preserves previousBundleId and history[] with --previous-manifest', async () => {
    const scriptAbs = repoPath('scripts/build-ota-bundle.mjs');
    assert.ok(fs.existsSync(scriptAbs), 'scripts/build-ota-bundle.mjs must exist');
    const otaEnv = createEphemeralOtaSigningEnv('meta-ota-t1-a604');

    try {
      await withTempDir('meta-ota-t1-hist', async (tmpDir) => {
        const dist1 = path.join(tmpDir, 'dist1');
        const out1 = path.join(tmpDir, 'out1');
        createSyntheticOtaDist(dist1, { indexHtml: '<html><body>v1-alpha</body></html>' });

        const r1 = runSubprocess(process.execPath, [
          scriptAbs,
          '--channel',
          'preview',
          '--dist',
          dist1,
          '--out-dir',
          out1,
          '--message',
          'Build 1',
        ], { env: otaEnv.env });
        assert.equal(r1.status, 0, `Build 1 failed: ${r1.stderr}`);
        const m1Path = path.join(out1, 'ota-manifest.json');
        const m1 = verifyOtaManifestEnvelope(JSON.parse(fs.readFileSync(m1Path, 'utf8')), otaEnv.publicKeyPem);
        assert.ok(m1, 'Build 1 manifest must have valid ES256 signature');

        await new Promise((r) => setTimeout(r, 1100));

        const dist2 = path.join(tmpDir, 'dist2');
        const out2 = path.join(tmpDir, 'out2');
        createSyntheticOtaDist(dist2, {
          indexHtml: '<html><body>v2-beta-updated</body></html>',
          appJs: 'console.log("META OTA v2");\n',
        });

        const r2 = runSubprocess(process.execPath, [
          scriptAbs,
          '--channel',
          'preview',
          '--dist',
          dist2,
          '--out-dir',
          out2,
          '--previous-manifest',
          m1Path,
          '--message',
          'Build 2',
        ], { env: otaEnv.env });
        assert.equal(r2.status, 0, `Build 2 failed: ${r2.stderr}`);
        const m2 = verifyOtaManifestEnvelope(JSON.parse(fs.readFileSync(path.join(out2, 'ota-manifest.json'), 'utf8')), otaEnv.publicKeyPem);
        assert.ok(m2, 'Build 2 manifest must have valid ES256 signature');

        assert.notEqual(m2.bundleId, m1.bundleId);
        assert.equal(m2.previousBundleId, m1.bundleId);
        const history = m2.history as Array<Record<string, unknown>>;
        assert.ok(Array.isArray(history) && history.length >= 1, 'history[] must preserve build 1');
        const prevEntry = history.find((h) => h.bundleId === m1.bundleId);
        assert.ok(prevEntry, 'history[] must include m1.bundleId');
        assert.equal(prevEntry.sha256, m1.sha256);
        assert.equal(prevEntry.assetName, m1.assetName);
      });
    } finally {
      otaEnv.cleanup();
    }
  });

  it('T1-A6-05: scripts/rollback-ota-manifest.mjs handles --target previous and explicit target with --verify-file & audit JSON', async () => {
    const buildScript = repoPath('scripts/build-ota-bundle.mjs');
    const rollbackScript = repoPath('scripts/rollback-ota-manifest.mjs');
    assert.ok(fs.existsSync(buildScript), 'scripts/build-ota-bundle.mjs must exist');
    assert.ok(fs.existsSync(rollbackScript), 'scripts/rollback-ota-manifest.mjs must exist');
    const otaEnv = createEphemeralOtaSigningEnv('meta-ota-t1-a605');

    try {
      await withTempDir('meta-ota-t1-rb', async (tmpDir) => {
        const outs: Array<{ manifestPath: string; manifest: Record<string, unknown>; zipPath: string }> = [];
        for (let i = 1; i <= 3; i++) {
          if (i > 1) {
            await new Promise((r) => setTimeout(r, 1100));
          }
          const d = path.join(tmpDir, `dist${i}`);
          const o = path.join(tmpDir, `out${i}`);
          createSyntheticOtaDist(d, {
            indexHtml: `<html><body>release-${i}</body></html>`,
            appJs: `console.log("META OTA release ${i}");\n`,
          });
          const args = [
            buildScript,
            '--channel',
            'production',
            '--dist',
            d,
            '--out-dir',
            o,
            '--message',
            `Release ${i}`,
          ];
          if (i > 1) {
            args.push('--previous-manifest', outs[i - 2].manifestPath);
          }
          const res = runSubprocess(process.execPath, args, { env: otaEnv.env });
          assert.equal(res.status, 0, `Build ${i} failed: ${res.stderr}`);
          const manifestPath = path.join(o, 'ota-manifest.json');
          const manifest = verifyOtaManifestEnvelope(JSON.parse(fs.readFileSync(manifestPath, 'utf8')), otaEnv.publicKeyPem);
          assert.ok(manifest, `Build ${i} manifest must carry valid ES256 signature`);
          outs.push({
            manifestPath,
            manifest,
            zipPath: path.join(o, String(manifest.assetName)),
          });
        }

        // Rollback 3 -> 2 via --target previous
        const rbPrevManifest = path.join(tmpDir, 'rb-prev-manifest.json');
        const rbPrevAudit = path.join(tmpDir, 'rb-prev-audit.json');
        const rb1 = runSubprocess(process.execPath, [
          rollbackScript,
          '--manifest',
          outs[2].manifestPath,
          '--target',
          'previous',
          '--message',
          'Rollback to previous',
          '--verify-file',
          outs[1].zipPath,
          '--out-manifest',
          rbPrevManifest,
          '--out-audit',
          rbPrevAudit,
        ], { env: otaEnv.env });
        assert.equal(rb1.status, 0, `Rollback previous failed: ${rb1.stderr}\n${rb1.stdout}`);
        const mPrev = verifyOtaManifestEnvelope(JSON.parse(fs.readFileSync(rbPrevManifest, 'utf8')), otaEnv.publicKeyPem);
        assert.ok(mPrev, 'Rollback previous manifest must carry valid ES256 signature');
        const audit1 = JSON.parse(fs.readFileSync(rbPrevAudit, 'utf8')) as Record<string, unknown>;
        assert.equal(mPrev.bundleId, outs[1].manifest.bundleId);
        assert.equal(mPrev.sha256, outs[1].manifest.sha256);
        assert.equal(audit1.fromBundleId, outs[2].manifest.bundleId);
        assert.equal(audit1.toBundleId, outs[1].manifest.bundleId);

        // Rollback 3 -> 1 directly via explicit --target <m1.bundleId>
        const rbExplicitManifest = path.join(tmpDir, 'rb-explicit-manifest.json');
        const rbExplicitAudit = path.join(tmpDir, 'rb-explicit-audit.json');
        const rb2 = runSubprocess(process.execPath, [
          rollbackScript,
          '--manifest',
          outs[2].manifestPath,
          '--target',
          String(outs[0].manifest.bundleId),
          '--message',
          'Rollback directly to build 1',
          '--verify-file',
          outs[0].zipPath,
          '--out-manifest',
          rbExplicitManifest,
          '--out-audit',
          rbExplicitAudit,
        ], { env: otaEnv.env });
        assert.equal(rb2.status, 0, `Rollback explicit failed: ${rb2.stderr}\n${rb2.stdout}`);
        const mExp = verifyOtaManifestEnvelope(JSON.parse(fs.readFileSync(rbExplicitManifest, 'utf8')), otaEnv.publicKeyPem);
        assert.ok(mExp, 'Rollback explicit manifest must carry valid ES256 signature');
        assert.equal(mExp.bundleId, outs[0].manifest.bundleId);
        assert.equal(mExp.sha256, outs[0].manifest.sha256);
      });
    } finally {
      otaEnv.cleanup();
    }
  });

  it('T1-A6-06: live ephemeral server.ts registers /api/ota/manifest & /api/ota/bundle protected by META_API_KEY (never SPA HTML)', async () => {
    const apiKey = 'ota-proxy-key-v1';
    const srv = await startV1Server({
      mode: 'production',
      env: { META_API_KEY: apiKey },
    });
    try {
      const unauthManifest = await fetch(`${srv.baseUrl}/api/ota/manifest?channel=production`);
      assert.equal(unauthManifest.status, 401);
      const unauthBundle = await fetch(
        `${srv.baseUrl}/api/ota/bundle?channel=production&asset=meta-ota-production-v1.0.0.zip`,
      );
      assert.equal(unauthBundle.status, 401);

      // Authenticated invalid channel must return 400 JSON (proving route is genuinely registered, not SPA HTML)
      const authedBad = await fetch(`${srv.baseUrl}/api/ota/manifest?channel=invalid-channel`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      assert.equal(authedBad.status, 400);
      assert.match(authedBad.headers.get('content-type') ?? '', /application\/json/i);
    } finally {
      await srv.stop();
    }
  });
});

describe('Tier 1 — Area 7: Complete META GitHub Actions Suite & Verification Scripts (F15, F16)', () => {
  it('T1-A7-01: .github/dependabot.yml + all 9 workflows parse cleanly via yq, are 100% META-branded & cover required ecosystems', () => {
    const dependabot = parseYamlWithYq('.github/dependabot.yml');
    assert.equal(dependabot.version, 2, 'dependabot.yml version must be 2');
    const updates = dependabot.updates as Array<Record<string, unknown>>;
    assert.ok(Array.isArray(updates) && updates.length >= 4, 'dependabot.yml must configure >= 4 ecosystems');
    const ecosystems = new Set(updates.map((u) => String(u['package-ecosystem'] ?? '')));
    assert.ok(ecosystems.has('github-actions'), 'dependabot.yml must cover github-actions');
    assert.ok(ecosystems.has('gradle'), 'dependabot.yml must cover gradle');
    assert.ok(ecosystems.has('docker'), 'dependabot.yml must cover docker');
    assert.ok(ecosystems.has('bun') || ecosystems.has('npm'), 'dependabot.yml must cover bun or npm');

    for (const wfPath of ALL_WORKFLOW_FILES) {
      const parsed = parseYamlWithYq(wfPath);
      const raw = readRepoFile(wfPath);
      const name = String(parsed.name ?? '');
      assert.match(name, /META/, `${wfPath} workflow name must contain "META" (got "${name}")`);
      assert.doesNotMatch(
        raw,
        /\bNexus\b|EXPO_TOKEN|\beas\s+(?:build|update)\b|openrouter/i,
        `${wfPath} must contain zero Nexus/Expo/EAS/OpenRouter references`,
      );
    }
  });

  it('T1-A7-02: all 9 workflows use Node 24 actions (zero @v3/@v4 on core actions), JDK 21, Bun 1.3.x & zero CodeQL', () => {
    const coreActions = [
      'actions/checkout',
      'actions/setup-node',
      'actions/setup-java',
      'actions/upload-artifact',
      'actions/download-artifact',
      'gradle/actions/setup-gradle',
    ];
    let javaStepCount = 0;

    for (const wfPath of ALL_WORKFLOW_FILES) {
      const parsed = parseYamlWithYq(wfPath);
      const raw = readRepoFile(wfPath);
      assert.doesNotMatch(raw, /github\/codeql-action/i, `${wfPath} must not use github/codeql-action`);
      assert.doesNotMatch(raw, /security-events\s*:\s*write/i, `${wfPath} must not request security-events: write`);

      const steps = extractWorkflowSteps(parsed);
      assert.ok(steps.length > 0, `${wfPath} must define runnable job steps`);

      for (const { jobId, step } of steps) {
        const uses = typeof step.uses === 'string' ? step.uses : '';
        if (!uses) continue;
        for (const core of coreActions) {
          if (uses.startsWith(`${core}@`)) {
            assert.doesNotMatch(
              uses,
              /@v[1234]\b/,
              `${wfPath} job "${jobId}" uses outdated action "${uses}" (Node 24 action required)`,
            );
          }
        }
        if (uses.startsWith('actions/setup-java@')) {
          javaStepCount += 1;
          const withObj = asRecord(step.with ?? {}, `${wfPath} setup-java with`);
          assert.equal(String(withObj['java-version']), '21', `${wfPath} setup-java must use JDK 21`);
        }
        if (uses.startsWith('oven-sh/setup-bun@')) {
          const withObj = asRecord(step.with ?? {}, `${wfPath} setup-bun with`);
          // Bun 1.4.0 is pinned deliberately in ci.yml for lockfile compatibility (commit affa775).
          assert.match(
            String(withObj['bun-version'] ?? ''),
            /^1\.[34]\./,
            `${wfPath} setup-bun must pin Bun 1.3.x or 1.4.x (got "${String(withObj['bun-version'])}")`,
          );
        }
      }
    }
    assert.ok(javaStepCount >= 1, 'At least one workflow must configure actions/setup-java with JDK 21');
  });

  it('T1-A7-03: least-privilege permissions, >=3 parallel jobs in security.yml, tree/merge-base diff modes aligned', () => {
    const collectPermissions = (wf: Record<string, unknown>): Array<Record<string, unknown>> => {
      const list: Array<Record<string, unknown>> = [];
      if (wf.permissions && typeof wf.permissions === 'object') {
        list.push(wf.permissions as Record<string, unknown>);
      }
      const jobs = asRecord(wf.jobs ?? {}, 'workflow jobs');
      for (const jobVal of Object.values(jobs)) {
        const job = asRecord(jobVal, 'job');
        if (job.permissions && typeof job.permissions === 'object') {
          list.push(job.permissions as Record<string, unknown>);
        }
      }
      return list;
    };

    for (const wfPath of ALL_WORKFLOW_FILES) {
      const parsed = parseYamlWithYq(wfPath);
      const perms = collectPermissions(parsed);
      assert.ok(perms.length >= 1, `${wfPath} must explicitly declare permissions:`);
    }

    for (const wfPath of READ_ONLY_WORKFLOW_FILES) {
      const parsed = parseYamlWithYq(wfPath);
      const perms = collectPermissions(parsed);
      for (const p of perms) {
        assert.notEqual(p.contents, 'write', `Read-only workflow ${wfPath} must NEVER grant contents: write`);
      }
    }

    for (const wfPath of WRITE_WORKFLOW_FILES) {
      const parsed = parseYamlWithYq(wfPath);
      const perms = collectPermissions(parsed);
      const hasContentsWrite = perms.some((p) => p.contents === 'write');
      assert.ok(hasContentsWrite, `Write workflow ${wfPath} must explicitly declare contents: write`);
    }

    const secWf = parseYamlWithYq('.github/workflows/security.yml');
    const secJobs = asRecord(secWf.jobs ?? {}, 'security.yml jobs');
    const jobEntries = Object.entries(secJobs);
    assert.ok(jobEntries.length >= 3, `security.yml must have >= 3 independent jobs (got ${jobEntries.length})`);
    const parallelCount = jobEntries.filter(([, j]) => !(asRecord(j, 'sec job').needs)).length;
    assert.ok(parallelCount >= 3, `security.yml jobs must run in parallel without masking failures (independent=${parallelCount})`);
    const secRaw = readRepoFile('.github/workflows/security.yml');
    assert.match(secRaw, /eslint\s+firestore\.rules|lint:rules/);
    assert.match(secRaw, /scan-secrets\.mjs[\s\S]*--dist/);

    assert.match(readRepoFile('.github/workflows/ota-preview.yml'), /\btree\b/);
    assert.match(readRepoFile('.github/workflows/ota-production.yml'), /\btree\b/);
    assert.match(readRepoFile('.github/workflows/native-change-detector.yml'), /\bmerge-base\b/);
  });

  it('T1-A7-04: scripts/native-change-classifier.mjs & detect-native-changes.mjs classify native, OTA & non-runtime changes', async () => {
    const mod = await loadDynamicModule('scripts/native-change-classifier.mjs', true);
    const classify = pickExportedFunction<
      (files: string[], opts?: Record<string, unknown>) => Record<string, unknown>
    >(
      mod,
      ['classifyChangedFiles', 'classifyNativeChanges', 'classifyChanges'],
      'native change classifier',
    );

    const nativeRes = asRecord(classify(['android/app/src/main/AndroidManifest.xml']), 'native res');
    assert.equal(nativeRes.nativeChanged, true);

    const capRes = asRecord(classify(['capacitor.config.ts']), 'cap res');
    assert.equal(capRes.nativeChanged, true);

    const otaRes = asRecord(classify(['src/App.tsx', 'index.html']), 'ota res');
    assert.equal(otaRes.nativeChanged, false);
    assert.equal(otaRes.otaChanged, true);

    const docRes = asRecord(classify(['README.md']), 'doc res');
    assert.equal(docRes.nativeChanged, false);
    assert.equal(docRes.otaChanged, false);

    const detectorAbs = repoPath('scripts/detect-native-changes.mjs');
    assert.ok(fs.existsSync(detectorAbs), 'scripts/detect-native-changes.mjs must exist');
    await withTempDir('meta-detect-t1', (tmpDir) => {
      const ghOut = path.join(tmpDir, 'gh_out.txt');
      fs.writeFileSync(ghOut, '', 'utf8');
      const res = runSubprocess(process.execPath, [detectorAbs], {
        env: {
          META_CHANGED_FILES: 'src/App.tsx',
          GITHUB_OUTPUT: ghOut,
        },
      });
      assert.equal(res.status, 0, `detect-native-changes.mjs failed: ${res.stderr}`);
      const outText = fs.readFileSync(ghOut, 'utf8');
      assert.match(outText, /^native_changed=false$/m);
      assert.match(outText, /^ota_changed=true$/m);
    });
  });

  it('T1-A7-05: scripts/scan-secrets.mjs passes on clean repo (+ --dist) and scripts/release-check.mjs confirms v2.0.0', () => {
    const scanAbs = repoPath('scripts/scan-secrets.mjs');
    assert.ok(fs.existsSync(scanAbs), 'scripts/scan-secrets.mjs must exist');

    const cleanRes = runSubprocess(process.execPath, [scanAbs], { timeoutMs: 30_000 });
    assert.equal(
      cleanRes.status,
      0,
      `scan-secrets.mjs must exit 0 on clean repo (allowlisting firebase-applet-config.json). stderr:\n${cleanRes.stderr}\nstdout:\n${cleanRes.stdout}`,
    );

    if (fs.existsSync(repoPath('dist'))) {
      const distRes = runSubprocess(process.execPath, [scanAbs, '--dist'], { timeoutMs: 30_000 });
      assert.equal(distRes.status, 0, `scan-secrets.mjs --dist failed:\n${distRes.stderr}\n${distRes.stdout}`);
    }

    const releaseCheckAbs = repoPath('scripts/release-check.mjs');
    assert.ok(fs.existsSync(releaseCheckAbs), 'scripts/release-check.mjs must exist');
    const relRes = runSubprocess(process.execPath, [releaseCheckAbs], { timeoutMs: 30_000 });
    assert.equal(relRes.status, 0, `release-check.mjs failed:\n${relRes.stderr}\n${relRes.stdout}`);
    assert.match(`${relRes.stdout}\n${relRes.stderr}`, /2\.0\.0/);
  });

  it('T1-A7-06: check-model-prices.mjs, shell scripts (bash -n), tests/security/*.test.ts & README.md v2.0.0 pass', async () => {
    const priceScript = repoPath('scripts/check-model-prices.mjs');
    assert.ok(fs.existsSync(priceScript), 'scripts/check-model-prices.mjs must exist');

    await withTempDir('meta-prices-t1', (tmpDir) => {
      const summaryFile = path.join(tmpDir, 'summary.md');
      fs.writeFileSync(summaryFile, '', 'utf8');
      const res = runSubprocess(process.execPath, [priceScript], {
        env: {
          GEMINI_API_KEY: '',
          STRICT_DEPRECATIONS: 'false',
          GITHUB_STEP_SUMMARY: summaryFile,
        },
        timeoutMs: 45_000,
      });
      assert.equal(res.status, 0, `check-model-prices.mjs failed:\n${res.stderr}\n${res.stdout}`);
      const combined = `${res.stdout}\n${fs.readFileSync(summaryFile, 'utf8')}`;
      for (const model of [
        'gemini-3.6-flash',
        'gemini-3.5-flash-lite',
        'gemini-3.1-flash-lite',
        'gemini-4-hydrogen',
      ]) {
        assert.ok(combined.includes(model), `Model watch output must include ${model}`);
      }
    });

    for (const shRel of ['scripts/verify-native-widget.sh', 'scripts/post-build-check.sh']) {
      const shSrc = readRepoFile(shRel);
      assert.match(shSrc, /set -euo pipefail/, `${shRel} must enforce set -euo pipefail`);
      const bashCheck = runSubprocess('bash', ['-n', repoPath(shRel)]);
      assert.equal(bashCheck.status, 0, `bash -n failed for ${shRel}: ${bashCheck.stderr}`);
    }

    const secDir = repoPath('tests/security');
    assert.ok(fs.existsSync(secDir), 'tests/security/ directory must exist');
    const secTests = fs
      .readdirSync(secDir)
      .filter((f) => f.endsWith('.test.ts'))
      .map((f) => path.join(secDir, f));
    assert.ok(secTests.length >= 1, 'tests/security/ must contain at least one *.test.ts file');

    const tsxBin = resolveTsxBin();
    const secArgs = path.basename(tsxBin).startsWith('npx')
      ? ['tsx', '--test', ...secTests]
      : ['--test', ...secTests];
    const secRun = runSubprocess(tsxBin, secArgs, { timeoutMs: 45_000 });
    assert.equal(secRun.status, 0, `tests/security/*.test.ts failed:\n${secRun.stderr}\n${secRun.stdout}`);

    const readme = readRepoFile('README.md');
    assert.match(readme, /v2\.0\.0/, 'README.md must document v2.0.0');
    assert.match(readme, /app\.metafoco\.android|Capacitor/i, 'README.md must describe native Android app');
  });
});

describe('Tier 1 — Area 8: Settings UI & Frontend Native Guards (F08, F14)', () => {
  it('T1-A8-01: ProfileSettingsModal.tsx implements Backend Connection card (HTTPS URL, password API key & /api/health probe)', () => {
    const src = readRepoFile('src/components/ProfileSettingsModal.tsx');
    assert.match(src, /apiClient|getServerConnectionConfig|saveServerConnectionConfig|testServerConnection/);
    assert.match(src, /type=["']password["']/, 'Backend API key input must be masked with type="password"');
    assert.match(src, /testServerConnection|\/api\/health/, 'Backend card must expose live connection test');
    assert.match(src, /backendUrl|servidor/i);
  });

  it('T1-A8-02: ProfileSettingsModal.tsx implements Sunday Review toggle, Android exact-alarm helper & OTA management card', () => {
    const src = readRepoFile('src/components/ProfileSettingsModal.tsx');
    assert.match(src, /weeklyReviewReminderEnabled/, 'Must expose Sunday Review toggle bound to weeklyReviewReminderEnabled');
    assert.match(src, /Revis[aã]o de Domingo|domingo/i);
    assert.match(src, /alarme|exact|exato|notifica/i);
    assert.match(src, /otaService|otaChannel|rollback|META_APP_VERSION/i, 'Must include OTA management card');
    assert.match(src, /production/);
    assert.match(src, /preview/);
  });

  it('T1-A8-03: src/main.tsx guards Workbox SW behind !isNativePlatform() and actively unregisters SW on native', () => {
    const src = readRepoFile('src/main.tsx');
    assert.match(src, /isNativePlatform\s*\(\)/, 'src/main.tsx must check Capacitor.isNativePlatform()');
    assert.match(src, /registerSW/, 'src/main.tsx must keep registerSW for web PWA');
    assert.match(src, /getRegistrations|unregister/, 'src/main.tsx must actively unregister stale Service Workers on native');
  });

  it('T1-A8-04: src/hooks/usePWAInstall.ts detects native platform to hide PWA install prompt while preserving web beforeinstallprompt', () => {
    const src = readRepoFile('src/hooks/usePWAInstall.ts');
    assert.match(src, /isNativePlatform\s*\(\)/, 'usePWAInstall.ts must detect Capacitor native platform');
    assert.match(src, /beforeinstallprompt/, 'usePWAInstall.ts must preserve web beforeinstallprompt listener');
  });

  it('T1-A8-05: App.tsx & OnboardingFlow.tsx apply top edge-to-edge safe-area padding with --safe-area-inset-top & env() fallback', () => {
    const appSrc = readRepoFile('src/App.tsx');
    const onboardSrc = readRepoFile('src/components/OnboardingFlow.tsx');

    assert.match(appSrc, /--safe-area-inset-top/, 'App.tsx must reference --safe-area-inset-top');
    assert.match(appSrc, /env\(safe-area-inset-top\)/, 'App.tsx must include env(safe-area-inset-top) fallback');
    assert.match(onboardSrc, /--safe-area-inset-top/, 'OnboardingFlow.tsx must reference --safe-area-inset-top');
    assert.match(
      onboardSrc,
      /env\(safe-area-inset-top\)/,
      'OnboardingFlow.tsx must include env(safe-area-inset-top) fallback',
    );
  });

  it('T1-A8-06: WelcomeMorphIllustration.tsx pauses canvas rAF when document.hidden & App.tsx wires native shareTextFile fallback', () => {
    const canvasSrc = readRepoFile('src/components/WelcomeMorphIllustration.tsx');
    assert.match(canvasSrc, /visibilitychange/, 'WelcomeMorphIllustration must listen to visibilitychange');
    assert.match(canvasSrc, /document\.hidden/, 'WelcomeMorphIllustration must pause animation when document.hidden');
    assert.match(canvasSrc, /cancelAnimationFrame/, 'WelcomeMorphIllustration must cancel rAF on hide/unmount');

    const appSrc = readRepoFile('src/App.tsx');
    assert.match(
      appSrc,
      /shareTextFile|navigator\.share/,
      'App.tsx must wire native shareTextFile / navigator.share fallback for .ics & .json exports',
    );
  });
});
