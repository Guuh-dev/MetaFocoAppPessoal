#!/usr/bin/env node
/**
 * META 3.0 PWA + Service Worker reliability regression (local, real Chromium).
 *
 * Builds two isolated frontend versions (v1 and v2 with a harmless index marker),
 * serves them from a loopback server, and validates: installability criteria,
 * offline start from cache, no API caching (NetworkOnly), deferred update with two
 * tabs open, activation only after all tabs close, IndexedDB/localStorage
 * preservation, offline v2 and reconnect.
 *
 * Env:
 *   QA_PWA_PORT          Loopback port (default 4438).
 *   QA_ARTIFACT_DIR      Evidence root (default <repo>/artifacts/qa).
 *   PLAYWRIGHT_CHROMIUM_EXECUTABLE  Optional Chrome/Chromium/Edge executable.
 *
 * The source index.html is restored and the original dist rebuilt in finally.
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { REPO_ROOT, resolveExecutable } from './local-web-harness.mjs';

const OUT = path.resolve((process.env.QA_ARTIFACT_DIR || '').trim() || path.join(REPO_ROOT, 'artifacts', 'qa'));
const EVIDENCE = path.join(OUT, 'pwa-sw');
const PORT = Number(process.env.QA_PWA_PORT || 4438);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const V1 = path.join(EVIDENCE, 'dist-v1');
const V2 = path.join(EVIDENCE, 'dist-v2');
const PROFILE = path.join(EVIDENCE, 'chrome-profile');
fs.mkdirSync(EVIDENCE, { recursive: true });
for (const dir of [V1, V2, PROFILE]) fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(V1, { recursive: true });
fs.mkdirSync(V2, { recursive: true });

const report = { startedAt: new Date().toISOString(), protocol: 'Chromium + Service Worker API', origin: ORIGIN, results: [], screenshots: [] };
const results = report.results;
const check = (name, status, detail = '') => {
  results.push({ name, status, detail });
  console.log(`[${status}] ${name}${detail ? ` — ${String(detail).slice(0, 240)}` : ''}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function build(label) {
  const viteBin = path.join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const result = spawnSync(process.execPath, [viteBin, 'build'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 120000,
  });
  if (result.status !== 0) throw new Error(`build ${label} falhou: ${(result.stderr || result.stdout).slice(-600)}`);
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'dist', 'sw.js'));
  return createHash('sha256').update(sw).digest('hex').slice(0, 16);
}

// ---- Build v1 and v2 without leaving source changes ----
const indexPath = path.join(REPO_ROOT, 'index.html');
const originalIndex = fs.readFileSync(indexPath, 'utf8');
let hashV1;
let hashV2;
let sourceRestored = false;
try {
  hashV1 = build('v1');
  fs.cpSync(path.join(REPO_ROOT, 'dist'), V1, { recursive: true });
  fs.writeFileSync(indexPath, `${originalIndex}\n<!-- pwa-qa-v2 -->\n`);
  hashV2 = build('v2');
  fs.cpSync(path.join(REPO_ROOT, 'dist'), V2, { recursive: true });
} finally {
  fs.writeFileSync(indexPath, originalIndex);
  sourceRestored = fs.readFileSync(indexPath, 'utf8') === originalIndex;
  build('restore');
}
check('Builds isolados v1 e v2 gerados e index.html restaurado', hashV1 !== hashV2 && sourceRestored ? 'PASS' : 'FAIL', `SW v1=${hashV1}, SW v2=${hashV2}, sourceRestored=${sourceRestored}`);

// ---- Loopback server swapping active dist; dynamic API probe ----
let activeRoot = V1;
let apiCounter = 0;
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.woff': 'font/woff', '.woff2': 'font/woff2',
};
const server = http.createServer((request, response) => {
  const pathname = new URL(request.url, ORIGIN).pathname;
  if (pathname === '/api/qa-probe') {
    apiCounter += 1;
    response.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'public, max-age=3600' });
    response.end(`probe-${apiCounter}`);
    return;
  }
  if (pathname.startsWith('/api/')) {
    response.writeHead(404, { 'Cache-Control': 'no-store' });
    response.end('not found');
    return;
  }
  const requested = path.resolve(activeRoot, `.${decodeURIComponent(pathname)}`);
  if (requested !== activeRoot && !requested.startsWith(activeRoot + path.sep)) {
    response.writeHead(403);
    response.end();
    return;
  }
  let file = requested;
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    if (path.extname(pathname)) {
      response.writeHead(404, { 'Cache-Control': 'no-store' });
      response.end();
      return;
    }
    file = path.join(activeRoot, 'index.html');
  }
  response.writeHead(200, {
    'Content-Type': mime[path.extname(file)] || 'application/octet-stream',
    'Cache-Control': pathname === '/sw.js' ? 'no-cache' : 'no-store',
  });
  fs.createReadStream(file).pipe(response);
});
await new Promise((resolve, reject) => server.listen(PORT, '127.0.0.1', (error) => (error ? reject(error) : resolve())));

let context = null;
const pageErrors = [];
const consoleErrors = [];
const attachMonitors = (page) => {
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/Failed to fetch|ERR_INTERNET_DISCONNECTED|net::ERR/.test(message.text())) {
      consoleErrors.push(message.text());
    }
  });
};
const swState = (page) => page.evaluate(async () => {
  const registration = await navigator.serviceWorker.getRegistration();
  return {
    supported: 'serviceWorker' in navigator,
    controller: Boolean(navigator.serviceWorker.controller),
    active: registration?.active ? { state: registration.active.state, url: registration.active.scriptURL } : null,
    waiting: registration?.waiting ? { state: registration.waiting.state, url: registration.waiting.scriptURL } : null,
    installing: registration?.installing ? { state: registration.installing.state } : null,
    notice: Boolean(document.querySelector('[data-testid="pwa-update-notice"]')),
  };
});
const seedDb = (page) => page.evaluate(async () => {
  const request = indexedDB.open('meta_personal_os_v3', 1);
  request.onupgradeneeded = () => {
    const database = request.result;
    if (!database.objectStoreNames.contains('snapshots')) database.createObjectStore('snapshots', { keyPath: 'accountId' });
    if (!database.objectStoreNames.contains('outbox')) {
      const outbox = database.createObjectStore('outbox', { keyPath: 'id' });
      outbox.createIndex('by_account', 'accountId', { unique: false });
      outbox.createIndex('by_status', 'status', { unique: false });
    }
    if (!database.objectStoreNames.contains('quarantine')) {
      const quarantine = database.createObjectStore('quarantine', { keyPath: 'id' });
      quarantine.createIndex('by_account', 'accountId', { unique: false });
    }
    if (!database.objectStoreNames.contains('meta')) database.createObjectStore('meta', { keyPath: 'key' });
  };
  const database = await new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const tx = database.transaction(['snapshots', 'outbox'], 'readwrite');
  tx.objectStore('snapshots').put({ accountId: 'pwa-qa-account', schemaVersion: 3, revision: 7, updatedAtMs: Date.now(), state: { marker: 'pwa-qa-persist' } });
  tx.objectStore('outbox').put({ id: 'pwa-qa-outbox', accountId: 'pwa-qa-account', entityType: 'workspace_sync', entityId: 'pwa-qa', action: 'sync', payload: { marker: 'pwa-qa-outbox-payload' }, status: 'pending', attempts: 0, maxAttempts: 6, createdAtMs: Date.now(), updatedAtMs: Date.now(), nextRetryAtMs: Date.now() });
  await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
  database.close();
  localStorage.setItem('meta_pwa_qa_marker', 'preserved');
  return true;
});
const readDb = (page) => page.evaluate(async () => {
  const database = await new Promise((resolve, reject) => {
    const request = indexedDB.open('meta_personal_os_v3', 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const tx = database.transaction(['snapshots', 'outbox'], 'readonly');
  const snapshots = await new Promise((resolve, reject) => { const r = tx.objectStore('snapshots').getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  const outbox = await new Promise((resolve, reject) => { const r = tx.objectStore('outbox').getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  database.close();
  return {
    snapshot: snapshots.find((item) => item.accountId === 'pwa-qa-account')?.state?.marker || null,
    outbox: outbox.find((item) => item.id === 'pwa-qa-outbox')?.payload?.marker || null,
    localStorage: localStorage.getItem('meta_pwa_qa_marker'),
  };
});

try {
  const executablePath = resolveExecutable();
  context = await chromium.launchPersistentContext(PROFILE, {
    ...(executablePath ? { executablePath } : {}),
    headless: true,
    viewport: { width: 1440, height: 900 },
  });
  const page1 = context.pages()[0] || await context.newPage();
  attachMonitors(page1);
  await page1.goto(ORIGIN, { waitUntil: 'networkidle' });
  await page1.evaluate(async () => { await navigator.serviceWorker.ready; });
  let state = await swState(page1);
  if (!state.controller) {
    await page1.reload({ waitUntil: 'networkidle' });
    await page1.waitForFunction(() => Boolean(navigator.serviceWorker.controller), { timeout: 15000 }).catch(() => {});
    state = await swState(page1);
  }
  if (!state.controller) throw new Error(`Service Worker não controlou a página: ${JSON.stringify(state)}`);
  check('Service Worker registrado e controlando a página', 'PASS', JSON.stringify({ active: state.active?.state, controller: state.controller }));

  // ---- PWA installability criteria ----
  const pwa = await page1.evaluate(async () => {
    const link = document.querySelector('link[rel="manifest"]');
    const manifestUrl = link ? new URL(link.getAttribute('href'), location.href).href : null;
    let manifest = null;
    let status = null;
    if (manifestUrl) {
      const response = await fetch(manifestUrl);
      status = response.status;
      manifest = await response.json().catch(() => null);
    }
    const cacheKeys = 'caches' in window ? await caches.keys() : [];
    let precacheEntries = 0;
    for (const name of cacheKeys) {
      const cache = await caches.open(name);
      precacheEntries += (await cache.keys()).length;
    }
    return {
      secure: window.isSecureContext, manifestUrl, manifestStatus: status,
      name: manifest?.name || null, shortName: manifest?.short_name || null,
      display: manifest?.display || null, startUrl: manifest?.start_url || null,
      icons: manifest?.icons?.length || 0, cacheKeys, precacheEntries,
    };
  });
  report.pwa = pwa;
  check('Requisitos de instalabilidade PWA (manifest, ícones, SW, contexto seguro)', pwa.manifestStatus === 200 && pwa.display === 'standalone' && pwa.icons >= 2 && pwa.secure && state.controller ? 'PASS' : 'FAIL', JSON.stringify({ name: pwa.name, shortName: pwa.shortName, display: pwa.display, icons: pwa.icons, caches: pwa.cacheKeys.length, precacheEntries: pwa.precacheEntries }));
  check('Instalação pela UI do navegador (prompt nativo)', 'NOT APPLICABLE', 'Chromium headless não expõe prompt de instalação; critérios de instalabilidade validados');

  await seedDb(page1);
  const seeded = await readDb(page1);
  check('Semear IndexedDB e localStorage sintéticos antes do ciclo PWA', seeded.snapshot === 'pwa-qa-persist' && seeded.outbox === 'pwa-qa-outbox-payload' && seeded.localStorage === 'preserved' ? 'PASS' : 'FAIL', JSON.stringify(seeded));

  const cachedIndexV1 = await page1.evaluate(async () => (await fetch('/index.html')).text());
  check('Cache v1 ativo não contém o marcador da versão v2', cachedIndexV1.includes('pwa-qa-v2') ? 'FAIL' : 'PASS', `index.html v1 (${cachedIndexV1.length} chars)`);
  await page1.screenshot({ path: path.join(EVIDENCE, '01-pwa-v1-online.png') });
  report.screenshots.push(path.join(EVIDENCE, '01-pwa-v1-online.png'));

  // ---- Offline start from SW cache ----
  await context.setOffline(true);
  const offlinePage = await context.newPage();
  attachMonitors(offlinePage);
  await offlinePage.goto(ORIGIN, { waitUntil: 'domcontentloaded' });
  await offlinePage.waitForFunction(() => document.body && document.body.innerText.includes('META'), { timeout: 15000 });
  const offlineInfo = await offlinePage.evaluate(async () => ({
    title: document.title,
    text: (document.body.innerText || '').slice(0, 160),
    controller: Boolean(navigator.serviceWorker.controller),
  }));
  await offlinePage.screenshot({ path: path.join(EVIDENCE, '02-pwa-offline-start.png') });
  report.screenshots.push(path.join(EVIDENCE, '02-pwa-offline-start.png'));
  check('Inicialização offline a partir do cache do Service Worker', offlineInfo.controller && /META/.test(offlineInfo.title) && /META/.test(offlineInfo.text) ? 'PASS' : 'FAIL', JSON.stringify({ title: offlineInfo.title, text: offlineInfo.text.replace(/\s+/g, ' ').slice(0, 80), controller: offlineInfo.controller }));
  const apiOffline = await offlinePage.evaluate(() => fetch('/api/qa-probe').then((response) => `status:${response.status}`).catch(() => 'network-error'));
  check('API autenticada/probe não é servida do cache quando offline', apiOffline === 'network-error' ? 'PASS' : 'FAIL', `resultado offline=${apiOffline}`);
  await offlinePage.close();
  await context.setOffline(false);
  await sleep(500);

  // ---- API NetworkOnly while online + no API entries in Cache Storage ----
  const api1 = await page1.evaluate(() => fetch('/api/qa-probe', { cache: 'no-store' }).then((response) => response.text()));
  const api2 = await page1.evaluate(() => fetch('/api/qa-probe').then((response) => response.text()));
  const apiCacheAudit = await page1.evaluate(async () => {
    const found = [];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        if (new URL(request.url).pathname.startsWith('/api/')) found.push(`${name}:${request.url}`);
      }
    }
    return found;
  });
  check('Requisições /api não são cacheadas pelo Service Worker (NetworkOnly)', api1 !== api2 && apiCacheAudit.length === 0 ? 'PASS' : 'FAIL', `respostas=${api1}/${api2}; entradas /api em CacheStorage=${apiCacheAudit.length}`);

  // ---- Two tabs open; serve v2; update must wait ----
  const page2 = await context.newPage();
  attachMonitors(page2);
  await page2.goto(ORIGIN, { waitUntil: 'networkidle' });
  await page2.waitForFunction(() => Boolean(navigator.serviceWorker.controller), { timeout: 10000 });
  activeRoot = V2;
  const updateResult = await page1.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    await registration.update();
    return true;
  });
  await page1.waitForFunction(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return Boolean(registration?.waiting);
  }, { timeout: 20000 });
  const reg2State = await page2.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    for (let i = 0; i < 40 && !registration?.waiting; i += 1) {
      await registration.update();
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return { waiting: Boolean(registration?.waiting), controller: Boolean(navigator.serviceWorker.controller) };
  });
  await page1.waitForSelector('[data-testid="pwa-update-notice"]', { timeout: 5000 });
  await page2.waitForSelector('[data-testid="pwa-update-notice"]', { timeout: 5000 }).catch(() => {});
  const notices = {
    tab1: await page1.locator('[data-testid="pwa-update-notice"]').isVisible(),
    tab2: await page2.locator('[data-testid="pwa-update-notice"]').isVisible(),
  };
  await page1.screenshot({ path: path.join(EVIDENCE, '03-pwa-update-waiting-two-tabs.png') });
  report.screenshots.push(path.join(EVIDENCE, '03-pwa-update-waiting-two-tabs.png'));
  const stillV1 = !(await page1.evaluate(async () => (await fetch('/index.html')).text())).includes('pwa-qa-v2');
  check('Atualização v1→v2 detectada e mantida em espera com múltiplas abas abertas', reg2State.waiting && stillV1 ? 'PASS' : 'FAIL', `update()=${updateResult}; waiting tab2=${reg2State.waiting}; aviso tab1=${notices.tab1}/tab2=${notices.tab2}; cache ainda v1=${stillV1}`);

  // ---- Close all tabs -> new worker activates; new tab gets v2, data preserved ----
  await Promise.all([page1.close(), page2.close()]);
  await sleep(2500);
  const page3 = await context.newPage();
  attachMonitors(page3);
  await page3.goto(ORIGIN, { waitUntil: 'networkidle' });
  await page3.waitForFunction(() => Boolean(navigator.serviceWorker.controller), { timeout: 15000 }).catch(() => {});
  const state3 = await swState(page3);
  const cachedIndexV2 = await page3.evaluate(async () => (await fetch('/index.html')).text());
  const dbAfter = await readDb(page3);
  await page3.screenshot({ path: path.join(EVIDENCE, '04-pwa-v2-after-all-tabs-closed.png') });
  report.screenshots.push(path.join(EVIDENCE, '04-pwa-v2-after-all-tabs-closed.png'));
  check('Nova versão só ativa após fechar todas as abas e passa a controlar a nova aba', state3.controller && !state3.waiting && cachedIndexV2.includes('pwa-qa-v2') ? 'PASS' : 'FAIL', `waiting=${Boolean(state3.waiting)}; cache v2=${cachedIndexV2.includes('pwa-qa-v2')}; controller=${Boolean(state3.controller)}`);
  check('IndexedDB e localStorage preservados após atualização do Service Worker', dbAfter.snapshot === 'pwa-qa-persist' && dbAfter.outbox === 'pwa-qa-outbox-payload' && dbAfter.localStorage === 'preserved' ? 'PASS' : 'FAIL', JSON.stringify(dbAfter));

  // ---- Offline again on v2 + reconnect ----
  await context.setOffline(true);
  const offline2 = await context.newPage();
  attachMonitors(offline2);
  await offline2.goto(ORIGIN, { waitUntil: 'domcontentloaded' });
  await offline2.waitForFunction(() => document.body && document.body.innerText.includes('META'), { timeout: 15000 });
  const v2Offline = await offline2.evaluate(async () => {
    const html = await (await fetch('/index.html')).text();
    return {
      title: document.title,
      controller: Boolean(navigator.serviceWorker.controller),
      hasV2: html.includes('pwa-qa-v2'),
    };
  });
  check('Inicialização offline com a versão v2 após atualização', v2Offline.controller && /META/.test(v2Offline.title) && v2Offline.hasV2 ? 'PASS' : 'FAIL', JSON.stringify({ title: v2Offline.title, controller: v2Offline.controller, cacheV2: v2Offline.hasV2 }));
  await context.setOffline(false);
  const apiReconnect = await offline2.evaluate(() => fetch('/api/qa-probe', { cache: 'no-store' }).then((response) => response.text()).catch(() => 'network-error'));
  check('Reconexão após período offline restaura chamadas de rede', /^probe-\d+$/.test(apiReconnect) ? 'PASS' : 'FAIL', `resposta após reconexão=${apiReconnect}`);
  await offline2.close();

  const totalErrors = pageErrors.length + consoleErrors.length;
  check('Sem erros de página/console inesperados durante o ciclo PWA', totalErrors === 0 ? 'PASS' : 'FAIL', totalErrors ? JSON.stringify({ pageErrors: pageErrors.slice(0, 2), consoleErrors: consoleErrors.slice(0, 2) }) : '0 erros');
} catch (error) {
  check('Ciclo PWA/Service Worker', 'FAIL', error.message.split('\n').slice(0, 3).join(' | '));
} finally {
  report.finishedAt = new Date().toISOString();
  report.errors = { pageErrors, consoleErrors };
  fs.writeFileSync(path.join(EVIDENCE, 'report.json'), JSON.stringify(report, null, 2));
  const failed = results.filter((result) => result.status === 'FAIL');
  console.log(`PWA/SW: ${results.length - failed.length}/${results.length} passed (${failed.length} fail)`);
  console.log(`Evidence: ${EVIDENCE}`);
  await context?.close().catch(() => {});
  await new Promise((resolve) => server.close(resolve));
  process.exit(failed.length ? 1 : 0);
}
