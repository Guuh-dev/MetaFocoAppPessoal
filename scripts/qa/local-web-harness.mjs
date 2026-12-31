#!/usr/bin/env node
/**
 * Shared local-only web QA harness for META 3.0.
 *
 * Configuration (never printed):
 *   QA_BASE_URL              Loopback URL of the synthetic QA backend (default http://127.0.0.1:4406).
 *   QA_API_KEY               Synthetic local API key for that backend.
 *   QA_ENV_FILE              Optional JSON file with { "apiKey": "..." } used when QA_API_KEY is unset.
 *   QA_ARTIFACT_DIR          Optional evidence root (default <repo>/artifacts/qa).
 *   PLAYWRIGHT_CHROMIUM_EXECUTABLE  Optional Chrome/Chromium/Edge executable.
 *
 * The harness refuses non-loopback hosts and never prints credentials.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export function resolveExecutable() {
  const candidates = [
    (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || '').trim(),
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

export function readQaConfig() {
  const baseUrl = (process.env.QA_BASE_URL || 'http://127.0.0.1:4406').replace(/\/+$/, '');
  let apiKey = (process.env.QA_API_KEY || '').trim();
  const envFile = (process.env.QA_ENV_FILE || '').trim();
  if (!apiKey && envFile && fs.existsSync(envFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(envFile, 'utf8'));
      apiKey = typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '';
    } catch {
      throw new Error('QA_ENV_FILE is not valid JSON');
    }
  }
  const artifactRoot = path.resolve(
    (process.env.QA_ARTIFACT_DIR || '').trim() || path.join(REPO_ROOT, 'artifacts', 'qa'),
  );
  return { baseUrl, apiKey, artifactRoot };
}

export function assertLoopback(url) {
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('QA_BASE_URL must use http or https');
  const host = parsed.hostname.toLowerCase();
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) {
    throw new Error(`Refusing to run against non-loopback host: ${host}`);
  }
}

export function artifactDir(name, root) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export async function launchBrowser() {
  const executablePath = resolveExecutable();
  return chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    headless: true,
    args: ['--disable-dev-shm-usage', '--no-first-run'],
  });
}

export async function newQaContext(browser, config, options = {}) {
  assertLoopback(config.baseUrl);
  if (!config.apiKey) {
    throw new Error('QA_API_KEY (or QA_ENV_FILE with apiKey) is required; use a synthetic local QA key only.');
  }
  const context = await browser.newContext({
    viewport: options.viewport ?? { width: 390, height: 844 },
    deviceScaleFactor: 1,
    serviceWorkers: options.serviceWorkers ?? 'block',
    reducedMotion: options.reducedMotion,
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    ...options.contextOptions,
  });
  const cfg = JSON.stringify({
    backendUrl: config.baseUrl,
    apiKey: config.apiKey,
    otaChannel: 'preview',
    otaManifestUrl: '',
  });
  await context.addInitScript(({ origin, serialized }) => {
    if (location.origin === origin) localStorage.setItem('meta_server_connection_v1', serialized);
  }, { origin: config.baseUrl, serialized: cfg });
  return context;
}

export function monitorPage(page, baseUrl) {
  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  const badResponses = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('requestfailed', (request) => {
    const failure = request.failure()?.errorText || 'unknown';
    if (!/ERR_ABORTED/.test(failure)) failedRequests.push({ method: request.method(), url: request.url(), failure });
  });
  page.on('response', (response) => {
    const url = response.url();
    if (!url.startsWith(baseUrl)) return;
    const status = response.status();
    if (url.includes('/api/') ? status >= 400 : status >= 400) {
      badResponses.push({ method: response.request().method(), url, status });
    }
  });
  return {
    snapshot() {
      return {
        consoleErrors: [...consoleErrors],
        pageErrors: [...pageErrors],
        failedRequests: [...failedRequests],
        badResponses: [...badResponses],
      };
    },
  };
}

export async function overflowReport(page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const docOverflow = Math.max(0, document.documentElement.scrollWidth - vw);
    const bodyOverflow = Math.max(0, document.body.scrollWidth - vw);
    const offenders = [];
    for (const el of document.querySelectorAll('body *')) {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.position === 'fixed') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (rect.right > vw + 1.5 || rect.left < -1.5) {
        let clipped = false;
        let parent = el.parentElement;
        while (parent && parent !== document.body) {
          const parentStyle = getComputedStyle(parent);
          if (/(auto|scroll|hidden|clip)/.test(parentStyle.overflowX)) { clipped = true; break; }
          parent = parent.parentElement;
        }
        if (!clipped) {
          offenders.push({
            tag: el.tagName.toLowerCase(),
            testid: el.getAttribute('data-testid') || undefined,
            text: (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 80),
            left: Math.round(rect.left),
            right: Math.round(rect.right),
            width: Math.round(rect.width),
          });
          if (offenders.length >= 12) break;
        }
      }
    }
    return { viewport: vw, docOverflow, bodyOverflow, offenders };
  });
}

export async function shot(page, dir, name, options = {}) {
  const file = path.join(dir, `${name}.png`);
  await page.screenshot({ path: file, fullPage: options.fullPage ?? false, animations: options.animations ?? 'disabled' });
  return file;
}

export async function completeOnboarding(page, options = {}) {
  const name = options.name ?? 'QA Sintético';
  await page.getByRole('dialog', { name: 'Menu de início do META' }).waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: 'Começar agora' }).click();
  await page.waitForTimeout(350);
  await page.getByRole('textbox', { name: /Qual .* o seu nome/ }).fill(name);
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.waitForTimeout(450);
  const skipProfession = page.getByRole('button', { name: /Configurar depois|Pular/i }).first();
  if (await skipProfession.isVisible().catch(() => false)) {
    await skipProfession.click();
  } else {
    const continueButton = page.getByRole('button', { name: 'Continuar' });
    if (await continueButton.isVisible().catch(() => false)) await continueButton.click();
    else await page.getByRole('button', { name: /Continuar|Usar este assunto/i }).first().click();
  }
  await page.waitForTimeout(450);
  if ((await page.locator('[role="checkbox"][aria-checked="true"]').count()) === 0) {
    await page.locator('[role="checkbox"]').first().click();
  }
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.waitForTimeout(450);
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.waitForTimeout(450);
  if (options.goal) {
    await page.getByPlaceholder(/Lançar meu projeto/).fill(options.goal);
  }
  await page.getByRole('button', { name: 'Entrar no META' }).click();
  await page.waitForTimeout(800);
  await page.locator('nav[aria-label="Navegação principal"]').waitFor({ timeout: 10000 });
}
