#!/usr/bin/env node
/**
 * Local-only web regression checks for the META 3.0 unified app shell.
 *
 * Prerequisites:
 *   - A local QA server running with a disposable PostgreSQL database and synthetic data.
 *   - QA_BASE_URL (loopback only: http://127.0.0.1:<port> or http://localhost:<port>)
 *   - QA_API_KEY (synthetic local API key configured on that QA server)
 *   - Optional PLAYWRIGHT_CHROMIUM_EXECUTABLE pointing to Chrome/Chromium/Edge.
 *
 * The script refuses non-loopback hosts and never prints the API key.
 */
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import AxeBuilder from '@axe-core/playwright';

const BASE_URL = (process.env.QA_BASE_URL || 'http://127.0.0.1:4406').replace(/\/+$/, '');
const API_KEY = (process.env.QA_API_KEY || '').trim();

function assertLoopback(url) {
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('QA_BASE_URL must use http or https');
  const host = parsed.hostname.toLowerCase();
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) {
    throw new Error(`Refusing to run against non-loopback host: ${host}`);
  }
}

function resolveExecutable() {
  const envPath = (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || '').trim();
  const candidates = [
    envPath,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  return candidates.find((candidate) => fs.existsSync(candidate));
}

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push({ name, status: 'PASS' });
    console.log(`PASS ${name}`);
  } catch (error) {
    results.push({ name, status: 'FAIL', error: error instanceof Error ? error.message : String(error) });
    console.log(`FAIL ${name}: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`);
  }
}

assertLoopback(BASE_URL);
if (!API_KEY) {
  console.error('QA_API_KEY is required. Use a synthetic local QA key; never use production credentials.');
  process.exit(2);
}

const executablePath = resolveExecutable();
const browser = await chromium.launch({
  ...(executablePath ? { executablePath } : {}),
  headless: true,
  args: ['--disable-dev-shm-usage', '--no-first-run'],
});

try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    reducedMotion: 'no-preference',
  });
  const configJson = JSON.stringify({
    backendUrl: BASE_URL,
    apiKey: API_KEY,
    otaChannel: 'preview',
    otaManifestUrl: '',
  });
  await context.addInitScript(({ origin, cfg }) => {
    if (location.origin === origin) localStorage.setItem('meta_server_connection_v1', cfg);
  }, { origin: BASE_URL, cfg: configJson });

  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  const badApiResponses = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('response', (response) => {
    if (response.url().startsWith(BASE_URL) && response.url().includes('/api/') && response.status() >= 400) {
      badApiResponses.push({ method: response.request().method(), url: response.url(), status: response.status() });
    }
  });

  const dock = page.locator('nav[aria-label="Navegação principal"]');
  const sheet = (label) => page.locator(`[role="dialog"][aria-label="${label}"]`);

  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);

  await check('BUG-001: onboarding stays independent from the global dock', async () => {
    await sheet('Menu de início do META').waitFor({ timeout: 15000 });
    assert.equal(await dock.count(), 0, 'global dock must not render on onboarding step 1');
    const recovery = page.getByRole('button', { name: 'Já tenho conta ou backup' });
    await recovery.waitFor({ state: 'visible' });
    const box = await recovery.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= 390 && box.y + box.height <= 844, 'recovery CTA must be inside viewport');
    await recovery.click();
    await page.getByRole('button', { name: 'Importar backup JSON' }).waitFor({ state: 'visible' });
    assert.equal(await dock.count(), 0, 'global dock must not render in onboarding recovery options');
    await page.getByRole('button', { name: 'Já tenho conta ou backup' }).click();
  });

  await check('Onboarding completes without exposing the global dock', async () => {
    await page.getByRole('button', { name: 'Começar agora' }).click();
    await page.getByRole('textbox', { name: /Qual .* o seu nome/ }).fill('QA Regressão');
    await page.getByRole('button', { name: 'Continuar' }).click();
    await page.getByRole('button', { name: 'Configurar depois' }).click();
    await page.waitForTimeout(350);
    const checked = page.locator('[role="checkbox"][aria-checked="true"]');
    if ((await checked.count()) === 0) await page.locator('[role="checkbox"]').first().click();
    await page.getByRole('button', { name: 'Continuar' }).click();
    await page.waitForTimeout(350);
    assert.equal(await dock.count(), 0, 'global dock must not render on onboarding steps 4-6');
    await page.getByRole('button', { name: 'Continuar' }).click();
    await page.waitForTimeout(350);
    assert.equal(await dock.count(), 0, 'global dock must not render on onboarding step 6');
    await page.getByRole('button', { name: 'Entrar no META' }).click();
    await dock.waitFor({ state: 'visible', timeout: 10000 });
    await page.waitForTimeout(700);
  });

  let createdMissionTitle = '';
  await check('Blocking mission sheet hides the dock and keeps the primary CTA clickable', async () => {
    createdMissionTitle = `Regressão Web QA ${Date.now().toString(36).slice(-4)}`;
    await page.getByRole('button', { name: 'Missão', exact: true }).first().click();
    const modal = sheet('Nova missão');
    await modal.waitFor({ timeout: 6000 });
    const modalState = await page.evaluate(() => {
      const nav = document.querySelector('nav[aria-label="Navegação principal"]');
      const navButton = nav?.querySelector('button');
      return {
        visibility: nav ? getComputedStyle(nav).visibility : null,
        pointerEvents: nav ? getComputedStyle(nav).pointerEvents : null,
        childPointerEvents: navButton ? getComputedStyle(navButton).pointerEvents : null,
      };
    });
    assert.equal(modalState.visibility, 'hidden', 'dock must be hidden behind blocking modal');
    assert.equal(modalState.childPointerEvents, 'none', 'dock children must not intercept clicks');
    await modal.getByPlaceholder(/30 min de inglês/).fill(createdMissionTitle);
    await modal.getByRole('button', { name: 'Criar missão' }).click();
    await modal.waitFor({ state: 'detached', timeout: 8000 });
    await page.waitForTimeout(500);
    assert.ok(await page.getByText(createdMissionTitle).count(), 'mission created from sheet must appear');
  });

  await check('Active Spaces dock destination returns to launcher from a workspace', async () => {
    const launcher = page.locator('[data-testid="spaces-launcher"]');
    await dock.getByRole('button', { name: 'Espaços', exact: true }).click();
    await launcher.waitFor({ timeout: 8000 });
    await page.locator('[data-testid="space-row-finance"]').click();
    await page.locator('[data-testid="workspace-finance"]').waitFor({ timeout: 10000 });
    await page.waitForTimeout(650);
    assert.equal(await dock.locator('button[aria-current="page"]').getAttribute('aria-label'), 'Espaços');
    await dock.getByRole('button', { name: 'Espaços', exact: true }).click();
    await launcher.waitFor({ state: 'visible', timeout: 8000 });
  });

  await check('All seven workspace primary actions expose accessible names on mobile', async () => {
    const launcher = page.locator('[data-testid="spaces-launcher"]');
    const spaces = [
      ['finance', 'finance-primary-cta'],
      ['study', 'study-primary-cta'],
      ['dev', 'dev-primary-cta'],
      ['business', 'business-primary-cta'],
      ['health', 'health-primary-cta'],
      ['objectives', 'objectives-primary-cta'],
      ['discovery', 'discovery-add-entry'],
    ];
    for (const [spaceId, testId] of spaces) {
      if (!(await launcher.isVisible().catch(() => false))) {
        await dock.getByRole('button', { name: 'Espaços', exact: true }).click();
        await launcher.waitFor({ timeout: 8000 });
      }
      await page.locator(`[data-testid="space-row-${spaceId}"]`).click();
      await page.locator(`[data-testid="workspace-${spaceId}"]`).waitFor({ timeout: 10000 });
      await page.waitForTimeout(400);
      const aria = await page.locator(`[data-testid="${testId}"]:visible`).first().getAttribute('aria-label');
      assert.ok(aria && aria.trim().length > 0, `${spaceId} primary CTA must have an aria-label`);
      await dock.getByRole('button', { name: 'Espaços', exact: true }).click();
      await launcher.waitFor({ state: 'visible', timeout: 8000 });
    }
  });

  await check('Integrations hub loads connectors with authenticated API request', async () => {
    badApiResponses.length = 0;
    if (!(await page.locator('[data-testid="spaces-launcher"]').isVisible().catch(() => false))) {
      await dock.getByRole('button', { name: 'Espaços', exact: true }).click();
      await page.locator('[data-testid="spaces-launcher"]').waitFor({ timeout: 8000 });
    }
    await page.locator('[data-testid="space-utility-integrations"]').click();
    const hub = page.locator('[data-testid="v3-modules-hub"]');
    await hub.waitFor({ timeout: 10000 });
    await page.waitForTimeout(1300);
    const text = await hub.innerText();
    assert.match(text, /sincronizado/i, 'hub must show synchronized badge after authenticated fetch');
    assert.match(text, /Google Calendar/, 'hub must render backend connectors');
    assert.equal(
      badApiResponses.some((entry) => entry.url.includes('/api/integrations')),
      false,
      'GET /api/integrations must not return 4xx/5xx',
    );
    await page.locator('[data-testid="v3-modules-hub"] button[aria-label="Fechar"]:visible').first().click();
    await page.waitForTimeout(350);
    await dock.getByRole('button', { name: 'Home', exact: true }).click();
    await page.waitForTimeout(500);
  });

  await check('Chat response font preference survives reload without entering recovery', async () => {
    await page.getByRole('button', { name: /Abrir perfil e configurações/ }).click();
    const settings = sheet('Perfil e Configurações');
    await settings.waitFor({ timeout: 8000 });
    await page.getByRole('button', { name: /Serif Newsreader/ }).click();
    await page.waitForTimeout(300);
    await page.getByRole('button', { name: 'Fechar configurações' }).click();
    await settings.waitFor({ state: 'detached', timeout: 6000 });
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(900);
    const body = await page.locator('body').innerText();
    assert.equal(/Não foi possível abrir seus dados/.test(body), false, 'app must not enter recovery after saving chatResponseFont');
    await dock.waitFor({ state: 'visible', timeout: 8000 });
    await page.getByRole('button', { name: /Abrir perfil e configurações/ }).click();
    await sheet('Perfil e Configurações').waitFor({ timeout: 8000 });
    const serifPressed = await page.getByRole('button', { name: /Serif Newsreader/ }).getAttribute('aria-pressed');
    assert.equal(serifPressed, 'true', 'serif response font must remain selected after reload');
    await page.getByRole('button', { name: 'Fechar configurações' }).click();
    await sheet('Perfil e Configurações').waitFor({ state: 'detached', timeout: 6000 });
  });

  await check('Home quick actions fit and wrap inside the desktop shell at 1440x900', async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(900);
    for (const label of ['Espaços', 'Missão', 'IA Planejar', 'Foco', 'Loja']) {
      const button = page.getByRole('button', { name: label, exact: true }).first();
      await button.waitFor({ state: 'visible', timeout: 6000 });
      const box = await button.boundingBox();
      assert.ok(box, `${label} quick action must have a bounding box`);
      assert.ok(box.x >= 0 && box.x + box.width <= 1440, `${label} quick action must be horizontally inside viewport`);
      const clipped = await button.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        let parent = el.parentElement;
        while (parent && parent !== document.documentElement) {
          const style = getComputedStyle(parent);
          if (/(hidden|clip)/.test(style.overflowX)) {
            const pr = parent.getBoundingClientRect();
            if (rect.left < pr.left - 1 || rect.right > pr.right + 1) return true;
          }
          parent = parent.parentElement;
        }
        return false;
      });
      assert.equal(clipped, false, `${label} quick action must not be clipped by an ancestor`);
    }
  });

  await check('Business workspace header controls are not clipped at 360x800', async () => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(800);
    await dock.getByRole('button', { name: 'Espaços', exact: true }).click();
    await page.locator('[data-testid="spaces-launcher"]').waitFor({ timeout: 8000 });
    await page.locator('[data-testid="space-row-business"]').click();
    await page.locator('[data-testid="workspace-business"]').waitFor({ timeout: 10000 });
    await page.waitForTimeout(600);
    const closeBox = await page.locator('button[aria-label="Fechar espaço"]:visible').first().boundingBox();
    assert.ok(closeBox, 'mobile close button must be visible');
    assert.ok(closeBox.x >= 0 && closeBox.x + closeBox.width <= 360, `close button clipped: right=${Math.round(closeBox.x + closeBox.width)}`);
    const ctaBox = await page.locator('[data-testid="business-primary-cta"]:visible').first().boundingBox();
    assert.ok(ctaBox && ctaBox.x >= 0 && ctaBox.x + ctaBox.width <= 360, 'business primary CTA must remain inside viewport');
  });

  await check('Home has zero axe WCAG 2.1 AA violations on mobile', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.waitForTimeout(900);
    await dock.waitFor({ state: 'visible', timeout: 8000 });
    const resultsAxe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    assert.equal(resultsAxe.violations.length, 0, resultsAxe.violations.map((v) => v.id).join(', '));
  });

  await check('No unexpected page errors or console errors during regression', async () => {
    assert.equal(pageErrors.length, 0, `page errors: ${pageErrors.slice(0, 2).join(' | ')}`);
    assert.equal(consoleErrors.length, 0, `console errors: ${consoleErrors.slice(0, 2).join(' | ')}`);
  });

  await context.close();
} finally {
  await browser.close();
}

const failed = results.filter((entry) => entry.status === 'FAIL');
console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed`);
if (failed.length) {
  for (const failure of failed) console.log(`- ${failure.name}: ${failure.error}`);
  process.exit(1);
}
