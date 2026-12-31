/**
 * Emulator-only native checks for the META QA APK:
 * real system-bar insets/safe areas, dock clearance, soft keyboard (adjustResize),
 * Android lifecycle (HOME -> resume) and the five themes rendered on the emulator.
 *
 * These checks exercise the Android WebView, not the physical Galaxy A16;
 * hardware-only features stay pending for a physical session.
 */
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { connectEmulator, adb, artifactPath, screenshot, ACTIVITY } from './emulator-cdp.mjs';

const results = [];
const record = (name, status, detail) => {
  results.push({ name, status, detail });
  console.log(`[${status}] ${name}${detail ? ` — ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let connection = null;
let page = null;

try {
  connection = await connectEmulator();
  page = connection.page;
  const dock = page.locator('nav[aria-label="Navegação principal"]');
  await dock.waitFor({ timeout: 10000 });

  // ---- Safe areas / insets ----
  const insets = await page.evaluate(() => {
    const read = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return {
      sat: read('--sat'),
      sar: read('--sar'),
      sab: read('--sab'),
      sal: read('--sal'),
      innerHeight: window.innerHeight,
      innerWidth: window.innerWidth,
      dpr: window.devicePixelRatio,
    };
  });
  const px = (value) => {
    const match = /(-?\d+(?:\.\d+)?)px/.exec(value);
    return match ? Number(match[1]) : 0;
  };
  const sab = px(insets.sab);
  const sat = px(insets.sat);
  record('Insetes reais do sistema lidos pelo WebView', sat > 0 && sab > 0 ? 'PASS' : 'FAIL', JSON.stringify(insets));
  assert.ok(sat > 0, 'status-bar inset must be greater than zero on the emulator');
  assert.ok(sab > 0, 'navigation-bar inset must be greater than zero on the emulator');

  const dockBox = await dock.locator('[data-testid="bottom-nav-track"]').boundingBox();
  assert.ok(dockBox, 'dock track must have a bounding box');
  const dockClearance = insets.innerHeight - sab - (dockBox.y + dockBox.height);
  record(
    'Dock não invade a área da barra de gestos',
    dockClearance >= -1 ? 'PASS' : 'FAIL',
    `folga acima do inset inferior: ${dockClearance.toFixed(1)}px (sab=${sab}px)`,
  );
  assert.ok(dockClearance >= -1, `dock overlaps gesture inset by ${(-dockClearance).toFixed(1)}px`);

  const headerTop = await page.evaluate(() => {
    const header = document.querySelector('main header') || document.querySelector('header');
    return header ? Math.round(header.getBoundingClientRect().top) : null;
  });
  record('Conteúdo inicia abaixo da status bar', headerTop === null || headerTop >= sat - 1 ? 'PASS' : 'FAIL', `headerTop=${headerTop}px sat=${sat}px`);
  assert.ok(headerTop === null || headerTop >= sat - 1, 'header overlaps the status bar');
  await screenshot('native-01-home-safe-area');

  // ---- Soft keyboard / adjustResize ----
  await dock.getByRole('button', { name: 'Chat', exact: true }).click();
  await sleep(600);
  const beforeKeyboard = await page.evaluate(() => window.innerHeight);
  const composer = page.getByRole('button', { name: 'Pergunte ao Orion', exact: true });
  if (await composer.isVisible().catch(() => false)) {
    await composer.click();
  } else {
    await page.locator('textarea[placeholder="Pergunte ao Orion"]').first().click();
  }
  await sleep(1600);
  const withKeyboard = await page.evaluate(() => window.innerHeight);
  await screenshot('native-02-keyboard-open');
  adb('shell', 'input', 'keyevent', '4');
  await sleep(1200);
  const afterKeyboard = await page.evaluate(() => window.innerHeight);
  const keyboardShrunk = withKeyboard < beforeKeyboard - 50;
  record(
    'Teclado redimensiona a WebView (adjustResize)',
    keyboardShrunk && afterKeyboard >= withKeyboard ? 'PASS' : 'FAIL',
    `altura antes=${beforeKeyboard} com teclado=${withKeyboard} depois=${afterKeyboard}`,
  );
  assert.ok(keyboardShrunk, `soft keyboard did not resize the WebView (${beforeKeyboard} -> ${withKeyboard})`);
  await page.getByRole('button', { name: 'Voltar para a tela anterior' }).click();
  await sleep(500);

  // ---- Lifecycle: HOME then resume ----
  await page.evaluate(() => { window.__qaLifecycleMarker = 'preserved'; });
  adb('shell', 'input', 'keyevent', '3'); // HOME
  await sleep(2500);
  const backgroundActivity = adb('shell', 'dumpsys', 'activity', 'activities');
  const wentBackground = /launcher|launcheractivity|nexuslauncher/i.test(backgroundActivity);
  adb('shell', 'am', 'start', '-W', '-n', ACTIVITY);
  await sleep(2500);
  let resumed = await page.evaluate(() => ({
    visibility: document.visibilityState,
    marker: window.__qaLifecycleMarker || null,
    body: (document.body.innerText || '').slice(0, 120),
  })).catch(async () => {
    connection = await connectEmulator();
    page = connection.page;
    return page.evaluate(() => ({
      visibility: document.visibilityState,
      marker: window.__qaLifecycleMarker || null,
      body: (document.body.innerText || '').slice(0, 120),
    }));
  });
  const lifecycleOk = wentBackground && resumed.visibility === 'visible' && resumed.marker === 'preserved';
  record(
    'Lifecycle: HOME em segundo plano e retomada sem perder estado',
    lifecycleOk ? 'PASS' : 'FAIL',
    `background=${wentBackground} visibility=${resumed.visibility} marker=${resumed.marker}`,
  );
  assert.ok(wentBackground, 'app did not go to background after HOME');
  assert.equal(resumed.visibility, 'visible', 'app did not resume');
  assert.equal(resumed.marker, 'preserved', 'WebView state was lost on resume (process may have been killed)');
  await screenshot('native-03-after-resume');

  // ---- Five themes on the emulator ----
  const themes = [
    ['obsidian', 'Obsidian'],
    ['claude', 'Orion Dark'],
    ['sage', 'Sage'],
    ['terracotta', 'Terracotta'],
    ['glass', 'Liquid Glass'],
  ];
  for (const [id, label] of themes) {
    await page.evaluate((theme) => {
      const key = 'meta_personal_app_state_v2';
      const state = JSON.parse(localStorage.getItem(key) || '{}');
      state.profile = { ...(state.profile || {}), theme };
      localStorage.setItem(key, JSON.stringify(state));
      location.reload();
    }, id);
    await sleep(1800);
    await dock.waitFor({ timeout: 10000 });
    const applied = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    assert.equal(applied, id, `theme ${label} not applied (got ${applied})`);
    const themeInsets = await page.evaluate(() => {
      const read = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      const dockEl = document.querySelector('nav[aria-label="Navegação principal"]');
      const track = dockEl?.querySelector('[data-testid="bottom-nav-track"]');
      const header = document.querySelector('main header') || document.querySelector('header');
      const rect = (el) => (el ? el.getBoundingClientRect().toJSON() : null);
      return { sat: read('--sat'), sab: read('--sab'), track: rect(track), header: rect(header), innerHeight: window.innerHeight };
    });
    const tSab = px(themeInsets.sab);
    const tSat = px(themeInsets.sat);
    const overlapBottom = themeInsets.track ? themeInsets.track.bottom - (themeInsets.innerHeight - tSab) : 0;
    const overlapTop = themeInsets.header ? tSat - themeInsets.header.top : 0;
    const ok = overlapBottom <= 1 && overlapTop <= 1;
    record(`Tema ${label} no emulador sem sobreposição de barras`, ok ? 'PASS' : 'FAIL', `bottomOverlap=${overlapBottom.toFixed(1)}px topOverlap=${overlapTop.toFixed(1)}px`);
    await screenshot(`theme-${id}`);
    assert.ok(ok, `theme ${label} overlaps system bars`);
  }

  // Restore the default system theme for subsequent steps.
  await page.evaluate(() => {
    const key = 'meta_personal_app_state_v2';
    const state = JSON.parse(localStorage.getItem(key) || '{}');
    state.profile = { ...(state.profile || {}), theme: 'system' };
    localStorage.setItem(key, JSON.stringify(state));
    location.reload();
  });
  await sleep(1500);
} catch (error) {
  record('Native checks', 'FAIL', error.message.split('\n')[0]);
  await screenshot('native-FAIL').catch(() => {});
  fs.writeFileSync(artifactPath('native-checks.json'), JSON.stringify({ results, error: error.message }, null, 2));
  await connection?.browser.close().catch(() => {});
  process.exit(1);
}

fs.writeFileSync(artifactPath('native-checks.json'), JSON.stringify({ results }, null, 2));
const failed = results.filter((entry) => entry.status === 'FAIL');
console.log(`Native checks: ${results.length - failed.length}/${results.length} passed`);
await connection?.browser.close().catch(() => {});
process.exit(failed.length ? 1 : 0);
