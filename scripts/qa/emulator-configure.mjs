/**
 * Configures the QA APK on the emulator with the synthetic loopback backend and
 * the ephemeral CI API key. The key comes from QA_API_KEY and is never printed.
 * Verifies the in-app QA diagnostics (public + authenticated probes) end to end.
 */
import assert from 'node:assert/strict';
import { connectEmulator } from './emulator-cdp.mjs';

const BACKEND_URL = (process.env.QA_BACKEND_URL || 'http://localhost:4406').replace(/\/+$/, '');
const API_KEY = (process.env.QA_API_KEY || '').trim();
const MAX_ATTEMPTS = 3;

if (!API_KEY) {
  console.error('QA_API_KEY is required');
  process.exit(2);
}

async function openSettings(page) {
  const dialog = page.locator('[role="dialog"][aria-label^="Perfil e Configura"]');
  if (await dialog.isVisible().catch(() => false)) return dialog;
  if (await page.locator('[role="dialog"]:visible').count()) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  }
  await page.locator('button[aria-label*="Abrir perfil"]').first().click();
  await dialog.waitFor({ timeout: 8000 });
  await page.waitForTimeout(300);
  return dialog;
}

async function readDiagnostics(page) {
  const dialog = await openSettings(page);
  return dialog.evaluate((node) => {
    const text = (node.innerText || '').replace(/\n+/g, ' | ');
    const start = text.indexOf('Diagn');
    return start >= 0 ? text.slice(start, start + 1500) : text.slice(0, 1500);
  });
}

let lastError = null;
for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
  let connection;
  try {
    connection = await connectEmulator();
    const { page, browser } = connection;
    const dialog = await openSettings(page);
    const urlInput = dialog.locator('input[type="url"]');
    await urlInput.scrollIntoViewIfNeeded();
    await urlInput.fill(BACKEND_URL);
    const keyInput = dialog.locator('input[type="password"]').first();
    await keyInput.fill(API_KEY);
    console.log(`[configure] backend=${BACKEND_URL} | key configured in field (length ${API_KEY.length}, not printed)`);

    // Saving may reload the WebView and drop the CDP session; tolerate it.
    await dialog.getByRole('button', { name: /Salvar e testar conex/ }).click();
    await page.waitForTimeout(4000).catch(() => {});

    const stored = await page.evaluate(() => {
      try {
        const raw = localStorage.getItem('meta_server_connection_v1');
        return raw ? JSON.parse(raw) : null;
      } catch {
        return null;
      }
    }).catch(() => null);
    if (stored) {
      assert.equal(stored.backendUrl, BACKEND_URL, 'stored backend URL mismatch');
      assert.equal(Boolean(stored.apiKey), false, 'native platform must not persist the API key in localStorage');
    }

    // Credentialed CORS fetch from the real WebView origin.
    const corsProbe = await page.evaluate(async (url) => {
      try {
        const res = await fetch(`${url}/api/health`, { credentials: 'include', cache: 'no-store' });
        return { ok: res.ok, status: res.status };
      } catch (error) {
        return { error: `${error.name}: ${error.message}` };
      }
    }, BACKEND_URL);
    console.log('[configure] credentialed fetch /api/health:', JSON.stringify(corsProbe));
    assert.equal(corsProbe.ok, true, `credentialed CORS fetch failed: ${JSON.stringify(corsProbe)}`);

    const diagnostics = await readDiagnostics(page);
    const http200 = (diagnostics.match(/HTTP 200/g) || []).length;
    const keyConfigured = /API key configurada \| sim/.test(diagnostics);
    console.log(`[configure] diagnostics: HTTP 200 count=${http200} keyConfigured=${keyConfigured}`);
    console.log(diagnostics.slice(0, 520));
    assert.ok(keyConfigured, 'native secure credential was not detected by the app');
    assert.ok(http200 >= 2, `expected public + authenticated probes to return HTTP 200, got ${http200}`);

    // Leave the app on Home so subsequent Maestro flows start from a clean surface.
    await page.locator('button[aria-label*="Fechar configura"]').first().click().catch(() => {});
    await page.waitForTimeout(600).catch(() => {});

    await browser.close();
    console.log('[configure] PASS');
    process.exit(0);
  } catch (error) {
    lastError = error;
    console.error(`[configure] attempt ${attempt}/${MAX_ATTEMPTS} failed: ${error.message.split('\n')[0]}`);
    try {
      await connection?.browser.close();
    } catch {
      // ignore
    }
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
}

console.error('[configure] FAILED', lastError?.message);
process.exit(1);
