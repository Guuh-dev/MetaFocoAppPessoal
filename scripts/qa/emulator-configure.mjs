/**
 * Configures the QA APK on the emulator with the synthetic loopback backend and
 * the ephemeral CI API key. The key comes from QA_API_KEY and is never printed.
 * Uses raw CDP Runtime.evaluate so it works on older system WebViews.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openCdp, sleep, artifactPath } from './emulator-cdp.mjs';

const BACKEND_URL = (process.env.QA_BACKEND_URL || 'http://localhost:4406').replace(/\/+$/, '');
const API_KEY = (process.env.QA_API_KEY || '').trim();
const MAX_ATTEMPTS = 3;
const SETTINGS = '[role="dialog"][aria-label^="Perfil e Configura"]';

if (!API_KEY) {
  console.error('QA_API_KEY is required');
  process.exit(2);
}

const fillInput = (selector, value) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) return false;
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  setter.call(el, ${JSON.stringify(value)});
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
})()`;

async function runAttempt() {
  const cdp = await openCdp();
  try {
    // Open Settings if not already open.
    await cdp.evaluate(`(() => {
      const current = document.querySelector(${JSON.stringify(SETTINGS)});
      if (current) return true;
      const opener = document.querySelector('button[aria-label*="Abrir perfil"]');
      if (opener) opener.click();
      return Boolean(opener);
    })()`);
    await cdp.waitFor(`!!document.querySelector(${JSON.stringify(SETTINGS)})`, 8000, 'settings dialog');
    await sleep(500);

    const urlOk = await cdp.evaluate(fillInput(`${SETTINGS} input[type="url"]`, BACKEND_URL));
    const keyOk = await cdp.evaluate(fillInput(`${SETTINGS} input[type="password"]`, API_KEY));
    assert.ok(urlOk && keyOk, 'failed to fill server URL/API key fields');
    console.log(`[configure] backend=${BACKEND_URL} | key configured in secure field (length ${API_KEY.length}, not printed)`);

    const clicked = await cdp.evaluate(`(() => {
      const button = [...document.querySelectorAll(${JSON.stringify(SETTINGS)} + ' button, button')]
        .find((candidate) => candidate.closest(${JSON.stringify(SETTINGS)}) && /Salvar e testar conex/.test(candidate.innerText || ''));
      if (!button) return false;
      button.click();
      return true;
    })()`);
    assert.ok(clicked, 'save/test button not found');
    await sleep(1800);

    // The diagnostics panel auto-runs when Settings opens (before the new key is
    // saved), so trigger an explicit re-run and wait for both HTTP 200 probes.
    await cdp.evaluate(`(() => {
      const button = [...document.querySelectorAll('button')].find((candidate) => /Executar diagn/.test(candidate.getAttribute('aria-label') || ''));
      if (button) button.click();
      return Boolean(button);
    })()`);
    await cdp.waitFor(`(() => {
      const dialog = document.querySelector(${JSON.stringify(SETTINGS)});
      if (!dialog) return false;
      const text = dialog.innerText || '';
      const normalized = text.replace(/\\n+/g, ' | ');
      return (text.match(/HTTP 200/g) || []).length >= 2 && /API key configurada \\| sim/.test(normalized);
    })()`, 15000, 'diagnostics with HTTP 200 x2 and native key');
    await sleep(400);

    const stored = await cdp.evaluate(`(() => {
      try {
        const raw = localStorage.getItem('meta_server_connection_v1');
        return raw ? JSON.parse(raw) : null;
      } catch { return null; }
    })()`);
    if (stored) {
      assert.equal(stored.backendUrl, BACKEND_URL, 'stored backend URL mismatch');
      assert.equal(Boolean(stored.apiKey), false, 'native platform must not persist the API key in localStorage');
    }

    const corsProbe = await cdp.evaluate(`(async () => {
      try {
        const res = await fetch(${JSON.stringify(`${BACKEND_URL}/api/health`)}, { credentials: 'include', cache: 'no-store' });
        return { ok: res.ok, status: res.status };
      } catch (error) {
        return { error: ${'`${error.name}: ${error.message}`'} };
      }
    })()`);
    console.log('[configure] credentialed fetch /api/health:', JSON.stringify(corsProbe));
    assert.equal(corsProbe.ok, true, `credentialed CORS fetch failed: ${JSON.stringify(corsProbe)}`);

    const diagnostics = await cdp.evaluate(`(() => {
      const dialog = document.querySelector(${JSON.stringify(SETTINGS)});
      const text = (dialog ? dialog.innerText : document.body.innerText || '').replace(/\\n+/g, ' | ');
      const start = text.indexOf('Diagn');
      return start >= 0 ? text.slice(start, start + 1500) : text.slice(0, 1500);
    })()`);
    const http200 = (diagnostics.match(/HTTP 200/g) || []).length;
    const keyConfigured = /API key configurada \| sim/.test(diagnostics);
    console.log(`[configure] diagnostics: HTTP 200 count=${http200} keyConfigured=${keyConfigured}`);
    console.log(diagnostics.slice(0, 560));
    assert.ok(keyConfigured, 'native secure credential was not detected by the app');
    assert.ok(http200 >= 2, `expected public + authenticated probes to return HTTP 200, got ${http200}`);

    // Leave the app on Home so subsequent Maestro flows start from a clean surface.
    await cdp.evaluate(`(() => {
      const close = document.querySelector('button[aria-label*="Fechar configura"]');
      if (close) close.click();
      return Boolean(close);
    })()`);
    await cdp.waitFor(`!document.querySelector(${JSON.stringify(SETTINGS)})`, 6000, 'settings dialog to close');
    await sleep(400);
    return { diagnostics, corsProbe };
  } finally {
    cdp.close();
  }
}

let lastError = null;
for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
  try {
    const result = await runAttempt();
    fs.writeFileSync(
      artifactPath('configure-result.json'),
      JSON.stringify({ ok: true, backendUrl: BACKEND_URL, corsProbe: result.corsProbe, http200: (result.diagnostics.match(/HTTP 200/g) || []).length, keyConfigured: true }, null, 2),
    );
    console.log('[configure] PASS');
    process.exit(0);
  } catch (error) {
    lastError = error;
    console.error(`[configure] attempt ${attempt}/${MAX_ATTEMPTS} failed: ${error.message.split('\n')[0]}`);
    await sleep(2500);
  }
}

console.error('[configure] FAILED', lastError?.message);
fs.writeFileSync(artifactPath('configure-result.json'), JSON.stringify({ ok: false, error: lastError?.message }, null, 2));
process.exit(1);
