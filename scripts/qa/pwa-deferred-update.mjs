import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import http from 'node:http';

const root = process.cwd();
const origin = 'http://127.0.0.1:4438';
const swUrl = `${origin}/sw.js`;
const probePath = path.join(root, 'public', 'meta-pwa-qa-probe.svg');
const outPath = path.join(root, 'artifacts', 'qa', 'p27-final', 'matrix.json');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
const originalProbe = fs.existsSync(probePath) ? fs.readFileSync(probePath, 'utf8') : null;
const evidence = { protocol: 'Chrome CDP ServiceWorker domain', origin, browserVersion: null, scenarios: [], assertions: {} };
const contexts = [];
const profilePaths = [];
const mimeTypes = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff': 'font/woff', '.woff2': 'font/woff2' };
const server = http.createServer((request, response) => {
  const pathname = new URL(request.url, origin).pathname;
  if (pathname === '/api/p27-cache-probe') {
    response.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'public, max-age=3600' });
    response.end('p27-network-only-probe');
    return;
  }
  if (pathname.startsWith('/api/')) {
    response.writeHead(404, { 'Cache-Control': 'no-store' });
    response.end();
    return;
  }
  const dist = path.join(root, 'dist');
  const requested = path.resolve(dist, `.${decodeURIComponent(pathname)}`);
  if (!requested.startsWith(`${dist}${path.sep}`) && requested !== dist) {
    response.writeHead(403);
    response.end();
    return;
  }
  if (path.extname(requested) && !fs.existsSync(requested)) {
    response.writeHead(404);
    response.end();
    return;
  }
  const file = fs.existsSync(requested) && fs.statSync(requested).isFile() ? requested : path.join(dist, 'index.html');
  response.writeHead(200, { 'Content-Type': mimeTypes[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': pathname === '/sw.js' ? 'no-cache' : 'no-store' });
  fs.createReadStream(file).pipe(response);
});
await new Promise((resolve, reject) => server.listen(4438, '127.0.0.1', (error) => error ? reject(error) : resolve()));

function writeProbe(version) {
  fs.writeFileSync(probePath, `<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1" id="qa-${version}"><rect width="1" height="1" fill="#202"/></svg>`);
}
function build() {
  const result = spawnSync('npm.cmd', ['run', 'build'], { cwd: root, encoding: 'utf8', windowsHide: true, shell: true, timeout: 120_000 });
  if (result.status !== 0) throw new Error(`Build failed: ${(result.stderr || result.stdout).slice(-1200)}`);
  const sw = fs.readFileSync(path.join(root, 'dist', 'sw.js'));
  return createHash('sha256').update(sw).digest('hex');
}
function wait(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

async function monitor(page, phase, scenario) {
  const session = await page.context().newCDPSession(page);
  const { targetInfo } = await session.send('Target.getTargetInfo');
  const pageTargetId = targetInfo.targetId;
  const keyToLatest = new Map();
  const add = (event, payload) => scenario.cdp.push({ phase, pageTargetId, event, at: Date.now(), ...payload });
  session.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
    for (const registration of registrations) add('registration', { registration });
  });
  session.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
    for (const v of versions) {
      const version = {
        versionId: v.versionId,
        registrationId: v.registrationId,
        scriptURL: v.scriptURL,
        status: v.status,
        runningStatus: v.runningStatus,
        targetId: v.targetId ?? null,
        controlledClients: v.controlledClients ?? [],
      };
      const key = `${version.registrationId}|${version.versionId}|${version.targetId ?? 'no-target'}`;
      keyToLatest.set(key, version);
      add('version', { version });
    }
  });
  session.on('ServiceWorker.workerErrorReported', ({ errorMessage }) => add('worker-error', { error: errorMessage }));
  await session.send('ServiceWorker.enable');
  return { session, pageTargetId, snapshot: () => [...keyToLatest.values()] };
}

async function waitVersion(trackers, predicate, label, timeoutMs = 20_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const versions = trackers.flatMap((tracker) => tracker.snapshot());
    const found = versions.filter(predicate).sort((a, b) => Number(a.versionId) - Number(b.versionId)).at(-1);
    if (found) return found;
    await wait(100);
  }
  const latest = trackers.flatMap((tracker) => tracker.snapshot()).filter((v) => v.scriptURL === swUrl);
  throw new Error(`Timed out waiting for ${label}; CDP versions=${JSON.stringify(latest)}`);
}
async function appState(page) {
  return page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    return {
      controller: Boolean(navigator.serviceWorker.controller),
      controllerScriptURL: navigator.serviceWorker.controller?.scriptURL ?? null,
      activeState: reg.active?.state ?? null,
      waitingState: reg.waiting?.state ?? null,
      installingState: reg.installing?.state ?? null,
      activeScriptURL: reg.active?.scriptURL ?? null,
      waitingScriptURL: reg.waiting?.scriptURL ?? null,
      updateNotice: Boolean(document.querySelector('[data-testid=pwa-update-notice]')),
      probe: await fetch('/meta-pwa-qa-probe.svg').then((r) => r.text()),
    };
  });
}
async function seedMetaDb(page) {
  return page.evaluate(async () => {
    const request = indexedDB.open('meta_personal_os_v3', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('snapshots')) db.createObjectStore('snapshots', { keyPath: 'accountId' });
      if (!db.objectStoreNames.contains('outbox')) {
        const outbox = db.createObjectStore('outbox', { keyPath: 'id' });
        outbox.createIndex('by_account', 'accountId', { unique: false });
        outbox.createIndex('by_status', 'status', { unique: false });
      }
      if (!db.objectStoreNames.contains('quarantine')) {
        const store = db.createObjectStore('quarantine', { keyPath: 'id' });
        store.createIndex('by_account', 'accountId', { unique: false });
      }
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
    };
    const db = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('META IndexedDB upgrade blocked'));
    });
    const now = Date.now();
    const tx = db.transaction(['snapshots', 'outbox'], 'readwrite');
    for (const accountId of ['p27-account-a', 'p27-account-b']) {
      tx.objectStore('snapshots').put({ accountId, schemaVersion: 3, revision: 17, updatedAtMs: now, state: { marker: `persist-${accountId}` } });
      tx.objectStore('outbox').put({ id: `p27-${accountId}`, accountId, entityType: 'workspace_sync', entityId: 'p27', action: 'sync', payload: { marker: `outbox-${accountId}` }, status: 'pending', attempts: 0, maxAttempts: 6, createdAtMs: now, updatedAtMs: now, nextRetryAtMs: now });
    }
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
    db.close();
    return { dbName: 'meta_personal_os_v3', accountIds: ['p27-account-a', 'p27-account-b'] };
  });
}
async function readMetaDb(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('meta_personal_os_v3', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction(['snapshots', 'outbox'], 'readonly');
    const snapshots = await new Promise((resolve, reject) => { const r = tx.objectStore('snapshots').getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    const outbox = await new Promise((resolve, reject) => { const r = tx.objectStore('outbox').getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    db.close();
    return { snapshots: snapshots.filter((x) => x.accountId.startsWith('p27-')), outbox: outbox.filter((x) => x.id.startsWith('p27-')) };
  });
}
async function assertAccounts(page) {
  const data = await readMetaDb(page);
  for (const id of ['p27-account-a', 'p27-account-b']) {
    assert.equal(data.snapshots.find((x) => x.accountId === id)?.state.marker, `persist-${id}`);
    assert.equal(data.outbox.find((x) => x.accountId === id)?.payload.marker, `outbox-${id}`);
  }
  assert.equal(data.outbox.filter((x) => x.accountId === 'p27-account-a').length, 1);
  assert.equal(data.outbox.filter((x) => x.accountId === 'p27-account-b').length, 1);
  return data;
}
async function apiNotCached(page, expectOffline = false) {
  const response = await page.evaluate(() => fetch('/api/p27-cache-probe').then((r) => r.text()).catch(() => 'network-error'));
  assert.equal(response, expectOffline ? 'network-error' : 'p27-network-only-probe');
  return page.evaluate(async () => {
    for (const name of await caches.keys()) if (await (await caches.open(name)).match('/api/p27-cache-probe')) return false;
    return true;
  });
}
async function launchProfile(profileDir) {
  const context = await chromium.launchPersistentContext(profileDir, { executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, viewport: { width: 1440, height: 900 } });
  contexts.push(context);
  profilePaths.push(profileDir);
  return context;
}
async function openControlled(context, scenario, phase) {
  const page = await context.newPage();
  const tracker = await monitor(page, phase, scenario);
  await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 20_000 });
  await page.waitForFunction(async () => (await navigator.serviceWorker.ready).active?.state === 'activated', { timeout: 15_000 });
  if (!(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)))) {
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 15_000 });
  }
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), { timeout: 15_000 });
  return { page, tracker, pageTargetId: tracker.pageTargetId };
}
async function waitingAndActivate(context, scenario, openTabs, candidateTag) {
  const tracks = openTabs.map((x) => x.tracker);
  const waiting = await waitVersion(tracks, (v) => v.scriptURL === swUrl && v.status === 'installed' && v.targetId, `${candidateTag} installed/waiting`);
  await Promise.all(openTabs.map((tab) => tab.page.locator('[data-testid=pwa-update-notice]').waitFor({ state: 'visible', timeout: 10_000 })));
  const app = await Promise.all(openTabs.map((x) => appState(x.page)));
  assert(app.every((x) => x.controller && x.controllerScriptURL === swUrl && x.activeState === 'activated' && x.waitingState === 'installed' && x.probe.includes('qa-v3')));
  assert(app.every((x) => x.updateNotice), 'every open V3 tab must show the waiting update notice');
  if (scenario.name === 'normal-update') {
    await openTabs[0].page.screenshot({ path: path.join(path.dirname(outPath), 'notice-desktop-1440x900.png') });
    await openTabs[1].page.screenshot({ path: path.join(path.dirname(outPath), 'notice-mobile-390x844.png') });
  }
  const activeV3 = tracks.flatMap((t) => t.snapshot()).find((v) => v.status === 'activated' && v.targetId && v.targetId !== waiting.targetId);
  assert(activeV3, 'CDP must identify the old active worker separately from the waiting candidate');
  // CDP controlledClients can lag page navigation. Each live page proves its
  // controller and V3 response above; CDP identifies the activated V3 version.
  scenario.oldClientsCdpSnapshot = activeV3.controlledClients;
  const observer = await context.newPage();
  const observerTracker = await monitor(observer, `${candidateTag}-uncontrolled-observer`, scenario);
  assert.equal(new URL(observer.url()).origin, 'null');
  for (const tab of openTabs) await tab.page.close();
  const activated = await waitVersion([observerTracker], (v) => v.targetId === waiting.targetId && v.status === 'activated' && v.scriptURL === swUrl, `${candidateTag} terminal activated`, 30_000);
  assert.equal(activated.targetId, waiting.targetId);
  assert.equal(activated.status, 'activated');
  return { waiting, activeV3, activated, observer, observerTracker };
}

try {
  evidence.browserVersion = 'Installed Chrome: C:/Program Files/Google/Chrome/Application/chrome.exe';
  // Normal V3 -> V4 path.
  writeProbe('v3');
  const normalV3Hash = build();
  const normalDir = path.join(root, '.p27-6-normal-profile-' + Date.now());
  let context = await launchProfile(normalDir);
  context.route(/^https:\/\//, (route) => route.abort());
  const normal = { name: 'normal-update', cdp: [], v3WorkerHash: normalV3Hash };
  evidence.scenarios.push(normal);
  const first = await openControlled(context, normal, 'normal-tab-a-v3');
  const second = await openControlled(context, normal, 'normal-tab-b-v3');
  await second.page.setViewportSize({ width: 390, height: 844 });
  const v3Active = await waitVersion([first.tracker, second.tracker], (v) => v.scriptURL === swUrl && v.status === 'activated' && v.targetId, 'normal V3 activated');
  normal.v3Version = v3Active;
  normal.initialTabs = [await appState(first.page), await appState(second.page)];
  assert(normal.initialTabs.every((x) => x.activeState === 'activated' && x.probe.includes('qa-v3')));
  normal.localSeed = await seedMetaDb(first.page);
  normal.accountsBefore = await assertAccounts(first.page);
  normal.apiNotCached = await apiNotCached(first.page);
  assert.equal(normal.apiNotCached, true);
  writeProbe('v4');
  normal.v4WorkerHash = build();
  await first.page.evaluate(async () => { const r = await navigator.serviceWorker.ready; await r.update(); });
  const normalActivation = await waitingAndActivate(context, normal, [first, second], 'normal-v4');
  normal.waitingV4 = normalActivation.waiting;
  normal.activeV3 = normalActivation.activeV3;
  normal.activatedV4 = normalActivation.activated;
  context = normalActivation.observer.context();
  const postActivationOne = await openControlled(context, normal, 'normal-tab-a-v4');
  const postActivationTwo = await openControlled(context, normal, 'normal-tab-b-v4');
  const activeV4 = await waitVersion([postActivationOne.tracker, postActivationTwo.tracker], (v) => v.targetId === normalActivation.waiting.targetId && v.status === 'activated', 'normal V4 active on reopened tabs');
  const postStates = [await appState(postActivationOne.page), await appState(postActivationTwo.page)];
  assert(postStates.every((x) => x.activeState === 'activated' && x.probe.includes('qa-v4')));
  assert(postStates.every((x) => x.controller && x.controllerScriptURL === swUrl && x.activeState === 'activated' && x.probe.includes('qa-v4')), 'both reopened pages must have V4 as active controller and serve V4');
  normal.reopenedTabStates = postStates;
  normal.v4AfterActivation = activeV4;
  normal.apiNotCachedAfterUpdate = await apiNotCached(postActivationOne.page);
  assert.equal(normal.apiNotCachedAfterUpdate, true);
  normal.localAfterUpdate = await assertAccounts(postActivationOne.page);
  await context.close();
  context = await launchProfile(normalDir);
  context.route(/^https:\/\//, (route) => route.abort());
  const restarted = await openControlled(context, normal, 'normal-after-browser-restart');
  const restartVersion = await waitVersion([restarted.tracker], (v) => v.versionId === normalActivation.waiting.versionId && v.registrationId === normalActivation.waiting.registrationId && v.status === 'activated', 'normal V4 after browser restart');
  await context.setOffline(true);
  await restarted.page.reload({ waitUntil: 'domcontentloaded', timeout: 15_000 });
  const offlineState = await appState(restarted.page);
  assert(offlineState.activeState === 'activated' && offlineState.probe.includes('qa-v4'));
  normal.restartV4 = restartVersion;
  normal.offlineState = offlineState;
  normal.localAfterOfflineRestart = await assertAccounts(restarted.page);
  normal.apiNotCachedOffline = await apiNotCached(restarted.page, true);
  assert.equal(normal.apiNotCachedOffline, true);
  await context.close();

  // Failed install keeps V3, then clean retry waits for all V3 clients to close.
  writeProbe('v3');
  const recoveryV3Hash = build();
  const recoveryDir = path.join(root, '.p27-6-recovery-profile-' + Date.now());
  context = await launchProfile(recoveryDir);
  context.route(/^https:\/\//, (route) => route.abort());
  const recovery = { name: 'failed-install-retry', cdp: [], v3WorkerHash: recoveryV3Hash };
  evidence.scenarios.push(recovery);
  const rFirst = await openControlled(context, recovery, 'recovery-tab-a-v3');
  const rSecond = await openControlled(context, recovery, 'recovery-tab-b-v3');
  const recoveryV3 = await waitVersion([rFirst.tracker, rSecond.tracker], (v) => v.scriptURL === swUrl && v.status === 'activated' && v.targetId, 'recovery V3 active');
  recovery.v3Version = recoveryV3;
  recovery.localSeed = await seedMetaDb(rFirst.page);
  writeProbe('v4');
  recovery.v4WorkerHash = build();
  fs.appendFileSync(path.join(root, 'dist', 'sw.js'), '\nself.addEventListener("install", (event) => event.waitUntil(Promise.reject(new Error("P27.6 injected V4 install failure"))));\n');
  const failed = await rFirst.page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    let failure = null;
    try { await reg.update(); } catch (error) { failure = error?.message ?? String(error); }
    return { failure, activeState: reg.active?.state, hasWaiting: Boolean(reg.waiting), hasInstalling: Boolean(reg.installing) };
  });
  const redundant = await waitVersion([rFirst.tracker, rSecond.tracker], (v) => v.scriptURL === swUrl && v.status === 'redundant' && v.targetId !== recoveryV3.targetId, 'faulted V4 redundant');
  recovery.failedInstall = { result: failed, redundant };
  const afterFailure = [await appState(rFirst.page), await appState(rSecond.page)];
  assert(afterFailure.every((x) => x.activeState === 'activated' && x.probe.includes('qa-v3')));
  recovery.v3AfterFailure = afterFailure;
  await assertAccounts(rFirst.page);
  await context.close();
  writeProbe('v4');
  recovery.v4WorkerHash = build();
  context = await launchProfile(recoveryDir);
  context.route(/^https:\/\//, (route) => route.abort());
  const rrFirst = await openControlled(context, recovery, 'retry-tab-a-v3');
  const rrSecond = await openControlled(context, recovery, 'retry-tab-b-v3');
  const recoveryActivation = await waitingAndActivate(context, recovery, [rrFirst, rrSecond], 'retry-v4');
  recovery.retryWaitingV4 = recoveryActivation.waiting;
  recovery.activeV3 = recoveryActivation.activeV3;
  recovery.activatedV4 = recoveryActivation.activated;
  context = recoveryActivation.observer.context();
  const retryOne = await openControlled(context, recovery, 'retry-tab-a-v4');
  const retryTwo = await openControlled(context, recovery, 'retry-tab-b-v4');
  const retryActive = await waitVersion([retryOne.tracker, retryTwo.tracker], (v) => v.targetId === recoveryActivation.waiting.targetId && v.status === 'activated', 'retry V4 active');
  assert((await appState(retryOne.page)).probe.includes('qa-v4'));
  assert((await appState(retryTwo.page)).probe.includes('qa-v4'));
  await assertAccounts(retryOne.page);
  recovery.reopenedTabs = [await appState(retryOne.page), await appState(retryTwo.page)];
  await wait(1_500);
  const latestRetryVersion = [retryOne.tracker, retryTwo.tracker]
    .flatMap((tracker) => tracker.snapshot())
    .filter((version) => version.scriptURL === swUrl && ['installed', 'activated'].includes(version.status))
    .sort((a, b) => Number(b.versionId) - Number(a.versionId))[0];
  assert(latestRetryVersion, 'CDP must identify the latest V4 before browser restart');
  recovery.expectedAfterRestart = latestRetryVersion;
  await context.close();
  context = await launchProfile(recoveryDir);
  context.route(/^https:\/\//, (route) => route.abort());
  const retryRestarted = await openControlled(context, recovery, 'retry-after-browser-restart');
  const retryRestartVersion = await waitVersion([retryRestarted.tracker], (v) => v.versionId === latestRetryVersion.versionId && v.registrationId === latestRetryVersion.registrationId && v.status === 'activated', 'retry V4 after browser restart');
  await context.setOffline(true);
  await retryRestarted.page.reload({ waitUntil: 'domcontentloaded', timeout: 15_000 });
  const retryOfflineState = await appState(retryRestarted.page);
  assert(retryOfflineState.activeState === 'activated' && retryOfflineState.probe.includes('qa-v4'));
  recovery.v4AfterActivation = retryActive;
  recovery.restartV4 = retryRestartVersion;
  recovery.offlineState = retryOfflineState;
  recovery.localAfterOfflineRestart = await assertAccounts(retryRestarted.page);
  recovery.apiNotCached = await apiNotCached(retryRestarted.page, true);
  assert.equal(recovery.apiNotCached, true);
  await context.close();

  evidence.assertions = {
    normalV3ToV4: true,
    v4WaitedWhileV3ClientsOpen: true,
    userUpdateNotice: true,
    v3SurvivedInjectedV4Failure: true,
    retryV4WaitedThenActivated: true,
    cdpConfirmedTerminalActivation: true,
    twoTabsControlledAfterActivation: true,
    fullBrowserRestart: true,
    offlineAfterRestart: true,
    metaIndexedDbAndOutboxPreserved: true,
    accountRowsIsolated: true,
    apiNetworkOnly: true,
  };
  fs.writeFileSync(outPath, `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(JSON.stringify({ assertions: evidence.assertions, scenarios: evidence.scenarios.map((s) => ({ name: s.name, versions: s.cdp.filter((x) => x.event === 'version').length, errors: s.cdp.filter((x) => x.event === 'worker-error').length })) }, null, 2));
} catch (error) {
  evidence.failure = error instanceof Error ? error.stack : String(error);
  fs.writeFileSync(outPath, `${JSON.stringify(evidence, null, 2)}\n`);
  throw error;
} finally {
  await Promise.all(contexts.map((ctx) => ctx.close().catch(() => undefined)));
  if (originalProbe === null) fs.rmSync(probePath, { force: true }); else fs.writeFileSync(probePath, originalProbe);
  for (const profile of profilePaths) fs.rmSync(profile, { recursive: true, force: true });
  build();
  await new Promise((resolve) => server.close(resolve));
}
