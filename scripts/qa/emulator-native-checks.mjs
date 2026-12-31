/**
 * Emulator-only native checks for the META QA APK:
 * real system-bar insets/safe areas, dock clearance, soft keyboard (adjustResize),
 * Android lifecycle (HOME -> resume) and the five themes rendered on the emulator.
 *
 * Uses raw CDP Runtime.evaluate (compatible with older system WebViews).
 * These checks exercise the Android WebView, not the physical Galaxy A16;
 * hardware-only features stay pending for a physical session.
 */
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { openCdp, adb, artifactPath, screenshot, sleep, ACTIVITY } from './emulator-cdp.mjs';

const DOCK = 'nav[aria-label="Navegação principal"]';
const results = [];
const record = (name, status, detail) => {
  results.push({ name, status, detail });
  console.log(`[${status}] ${name}${detail ? ` — ${detail}` : ''}`);
};
const px = (value) => {
  const match = /(-?\d+(?:\.\d+)?)px/.exec(String(value || ''));
  return match ? Number(match[1]) : 0;
};

let cdp = null;

const clickDock = (label) => `(() => {
  const button = [...document.querySelectorAll(${JSON.stringify(DOCK)} + ' button')]
    .find((candidate) => candidate.getAttribute('aria-label') === ${JSON.stringify(label)});
  if (!button) return false;
  button.click();
  return true;
})()`;

const readLayout = `(() => {
  const read = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const dock = document.querySelector(${JSON.stringify(DOCK)});
  const track = dock ? dock.querySelector('[data-testid="bottom-nav-track"]') : null;
  const firstHeader = [...document.querySelectorAll('main header, header')].find((el) => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
  const rectOf = (el) => (el ? el.getBoundingClientRect().toJSON() : null);
  return {
    sat: read('--sat'), sar: read('--sar'), sab: read('--sab'), sal: read('--sal'),
    innerHeight: window.innerHeight, innerWidth: window.innerWidth, dpr: window.devicePixelRatio,
    track: rectOf(track), header: rectOf(firstHeader),
    theme: document.documentElement.getAttribute('data-theme'),
  };
})()`;

try {
  cdp = await openCdp();
  await cdp.waitFor(`!!document.querySelector(${JSON.stringify(DOCK)})`, 12000, 'global dock');

  // ---- Safe areas / insets ----
  const layout = await cdp.evaluate(readLayout);
  const sat = px(layout.sat);
  const sab = px(layout.sab);
  const wmSize = adb('shell', 'wm', 'size');
  const physicalMatch = /Physical size:\s*(\d+)x(\d+)/.exec(wmSize);
  const screenCssHeight = physicalMatch ? Number(physicalMatch[2]) / layout.dpr : 0;
  if (sat > 0 || sab > 0) {
    // Edge-to-edge devices (Android 15+/16, e.g. Galaxy A16): CSS safe-area insets are populated.
    record('Insetes reais do sistema lidos pelo WebView', sat > 0 && sab > 0 ? 'PASS' : 'FAIL', JSON.stringify({ sat: layout.sat, sab: layout.sab, innerHeight: layout.innerHeight, innerWidth: layout.innerWidth }));
    assert.ok(sat > 0, 'status-bar inset must be greater than zero in edge-to-edge mode');
    assert.ok(sab > 0, 'navigation-bar inset must be greater than zero in edge-to-edge mode');
  } else {
    // Android 14 (API 34): the system lays the WebView out between the status and
    // navigation bars, so env()/Capacitor CSS insets are legitimately 0. Verify the
    // WebView viewport is smaller than the physical display instead.
    const windowInset = screenCssHeight > 0 && layout.innerHeight < screenCssHeight - 20;
    record('Safe areas tratadas pela janela nativa (API 34, sem edge-to-edge)', windowInset ? 'PASS' : 'FAIL', `CSS sat/sab=0; viewport=${layout.innerHeight} CSS px; tela=${screenCssHeight.toFixed(1)} CSS px`);
    assert.ok(windowInset, 'CSS insets are zero and the WebView appears full-screen; safe areas unverified');
  }

  assert.ok(layout.track, 'dock track must have a bounding box');
  const dockClearance = layout.innerHeight - sab - (layout.track.y + layout.track.height);
  record('Dock não invade a área da barra de gestos', dockClearance >= -1 ? 'PASS' : 'FAIL', `folga acima do inset inferior: ${dockClearance.toFixed(1)}px (sab=${sab}px)`);
  assert.ok(dockClearance >= -1, `dock overlaps gesture inset by ${(-dockClearance).toFixed(1)}px`);

  const headerTop = layout.header ? Math.round(layout.header.top) : null;
  record('Conteúdo inicia abaixo da status bar', headerTop === null || headerTop >= sat - 1 ? 'PASS' : 'FAIL', `headerTop=${headerTop}px sat=${sat}px`);
  assert.ok(headerTop === null || headerTop >= sat - 1, 'header overlaps the status bar');
  screenshot('native-01-home-safe-area');

  // ---- Soft keyboard / adjustResize ----
  assert.ok(await cdp.evaluate(clickDock('Chat')), 'Chat dock button not found');
  await sleep(700);
  const beforeKeyboard = await cdp.evaluate('window.innerHeight');
  const composerTarget = await cdp.evaluate(`(() => {
    const placeholderButton = [...document.querySelectorAll('button')]
      .find((candidate) => /Pergunte ao Orion/.test((candidate.innerText || '').trim()) && !candidate.closest('textarea'));
    if (placeholderButton) { placeholderButton.click(); return 'placeholder-button'; }
    const textarea = document.querySelector('textarea[placeholder="Pergunte ao Orion"]');
    if (textarea) { textarea.focus(); textarea.click(); return 'textarea'; }
    return null;
  })()`);
  assert.ok(composerTarget, 'Orion composer not found');
  await sleep(1800);
  const withKeyboard = await cdp.evaluate('window.innerHeight');
  screenshot('native-02-keyboard-open');
  adb('shell', 'input', 'keyevent', '4');
  await sleep(1400);
  const afterKeyboard = await cdp.evaluate('window.innerHeight');
  const keyboardShrunk = withKeyboard < beforeKeyboard - 50;
  record(
    'Teclado redimensiona a WebView (adjustResize)',
    keyboardShrunk && afterKeyboard >= withKeyboard ? 'PASS' : 'FAIL',
    `alvo=${composerTarget}; altura antes=${beforeKeyboard} com teclado=${withKeyboard} depois=${afterKeyboard}`,
  );
  assert.ok(keyboardShrunk, `soft keyboard did not resize the WebView (${beforeKeyboard} -> ${withKeyboard})`);
  await cdp.evaluate(`(() => {
    const back = document.querySelector('button[aria-label="Voltar para a tela anterior"]');
    if (back) back.click();
    return Boolean(back);
  })()`);
  await sleep(700);

  // ---- Lifecycle: HOME then resume ----
  await cdp.evaluate(`window.__qaLifecycleMarker = 'preserved'; true`);
  adb('shell', 'input', 'keyevent', '3'); // HOME
  await sleep(2500);
  const backgroundActivity = adb('shell', 'dumpsys', 'activity', 'activities');
  const wentBackground = /launcher|launcheractivity|nexuslauncher/i.test(backgroundActivity);
  adb('shell', 'am', 'start', '-W', '-n', ACTIVITY);
  await sleep(2500);
  cdp.close();
  cdp = await openCdp();
  const resumed = await cdp.evaluate(`({
    visibility: document.visibilityState,
    marker: window.__qaLifecycleMarker || null,
    hasDock: Boolean(document.querySelector(${JSON.stringify(DOCK)})),
  })`);
  const lifecycleOk = wentBackground && resumed.visibility === 'visible' && resumed.marker === 'preserved' && resumed.hasDock;
  record(
    'Lifecycle: HOME em segundo plano e retomada sem perder estado',
    lifecycleOk ? 'PASS' : 'FAIL',
    `background=${wentBackground} visibility=${resumed.visibility} marker=${resumed.marker} dock=${resumed.hasDock}`,
  );
  assert.ok(wentBackground, 'app did not go to background after HOME');
  assert.equal(resumed.visibility, 'visible', 'app did not resume');
  assert.equal(resumed.marker, 'preserved', 'WebView state was lost on resume (process may have been killed)');
  assert.ok(resumed.hasDock, 'app shell not rendered after resume');
  screenshot('native-03-after-resume');

  // ---- Five themes on the emulator ----
  const themes = [
    ['obsidian', 'Obsidian'],
    ['claude', 'Orion Dark'],
    ['sage', 'Sage'],
    ['terracotta', 'Terracotta'],
    ['glass', 'Liquid Glass'],
  ];
  for (const [id, label] of themes) {
    await cdp.evaluate(`(() => {
      const key = 'meta_personal_app_state_v2';
      const state = JSON.parse(localStorage.getItem(key) || '{}');
      state.profile = { ...(state.profile || {}), theme: ${JSON.stringify(id)} };
      localStorage.setItem(key, JSON.stringify(state));
      location.reload();
      return true;
    })()`).catch(() => {});
    await sleep(1800);
    await cdp.waitFor(`document.documentElement.getAttribute('data-theme') === ${JSON.stringify(id)}`, 10000, `theme ${label}`);
    await cdp.waitFor(`!!document.querySelector(${JSON.stringify(DOCK)})`, 10000, `dock in theme ${label}`);
    await sleep(500);
    const themeLayout = await cdp.evaluate(readLayout);
    const tSab = px(themeLayout.sab);
    const tSat = px(themeLayout.sat);
    const overlapBottom = themeLayout.track ? themeLayout.track.bottom - (themeLayout.innerHeight - tSab) : 0;
    const overlapTop = themeLayout.header ? tSat - themeLayout.header.top : 0;
    const ok = overlapBottom <= 1 && overlapTop <= 1;
    record(`Tema ${label} no emulador sem sobreposição de barras`, ok ? 'PASS' : 'FAIL', `bottomOverlap=${overlapBottom.toFixed(1)}px topOverlap=${overlapTop.toFixed(1)}px`);
    screenshot(`theme-${id}`);
    assert.ok(ok, `theme ${label} overlaps system bars`);
  }

  // Restore the default system theme for subsequent runs.
  await cdp.evaluate(`(() => {
    const key = 'meta_personal_app_state_v2';
    const state = JSON.parse(localStorage.getItem(key) || '{}');
    state.profile = { ...(state.profile || {}), theme: 'system' };
    localStorage.setItem(key, JSON.stringify(state));
    location.reload();
    return true;
  })()`).catch(() => {});
  await sleep(1500);
  await cdp.waitFor(`!!document.querySelector(${JSON.stringify(DOCK)})`, 8000, 'dock after restoring theme');
} catch (error) {
  record('Native checks', 'FAIL', error.message.split('\n')[0]);
  try { screenshot('native-FAIL'); } catch { /* ignore */ }
  fs.writeFileSync(artifactPath('native-checks.json'), JSON.stringify({ results, error: error.message }, null, 2));
  cdp?.close();
  process.exit(1);
}

fs.writeFileSync(artifactPath('native-checks.json'), JSON.stringify({ results }, null, 2));
const failed = results.filter((entry) => entry.status === 'FAIL');
console.log(`Native checks: ${results.length - failed.length}/${results.length} passed`);
cdp?.close();
process.exit(failed.length ? 1 : 0);
