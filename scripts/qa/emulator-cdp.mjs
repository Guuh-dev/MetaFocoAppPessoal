/**
 * Minimal raw Chrome DevTools Protocol client for the QA Android WebView.
 *
 * Playwright's connectOverCDP assumes browser-context management that older
 * system WebViews (e.g. API 34 emulator images) do not implement. The QA
 * workflows only need Runtime.evaluate, so a tiny WebSocket client is both
 * more compatible and dependency-free (Node >= 22 global WebSocket).
 */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

export const APP_ID = 'app.metafoco.android.v3debug';
export const ACTIVITY = `${APP_ID}/app.metafoco.android.MainActivity`;
export const DOCK = 'nav[aria-label="Navegação principal"]';

export function adb(...args) {
  return execFileSync('adb', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).trim();
}

export function adbBuffer(...args) {
  return execFileSync('adb', args, { maxBuffer: 64 * 1024 * 1024 });
}

export function artifactPath(name) {
  const dir = process.env.GITHUB_WORKSPACE
    ? `${process.env.GITHUB_WORKSPACE}/emulator-artifacts`
    : 'emulator-artifacts';
  fs.mkdirSync(dir, { recursive: true });
  return `${dir}/${name}`;
}

export function screenshot(name) {
  const file = `${artifactPath(name)}.png`;
  fs.writeFileSync(file, adbBuffer('exec-out', 'screencap', '-p'));
  return file;
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function openCdp(retries = 3) {
  let lastError;
  for (let attempt = 0; attempt < retries; attempt += 1) {
    try {
      const pid = adb('shell', 'pidof', APP_ID);
      if (!pid) throw new Error('QA app is not running on the emulator');
      try {
        adb('forward', '--remove', 'tcp:9222');
      } catch {
        // No previous forward.
      }
      adb('forward', 'tcp:9222', `localabstract:webview_devtools_remote_${pid}`);
      let targets = [];
      for (let i = 0; i < 20; i += 1) {
        try {
          const res = await fetch('http://127.0.0.1:9222/json/list', { signal: AbortSignal.timeout(4000) });
          if (res.ok) {
            targets = await res.json();
            if (Array.isArray(targets) && targets.some((t) => t.type === 'page')) break;
          }
        } catch {
          // Devtools socket still starting.
        }
        await sleep(500);
      }
      const target =
        targets.find((t) => t.type === 'page' && String(t.url).startsWith('http://localhost')) ||
        targets.find((t) => t.type === 'page');
      if (!target?.webSocketDebuggerUrl) throw new Error('No WebView page target exposed over CDP');

      const ws = new WebSocket(target.webSocketDebuggerUrl);
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('CDP WebSocket connect timeout')), 8000);
        ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
        ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('CDP WebSocket connect error')); }, { once: true });
      });

      let nextId = 1;
      const pending = new Map();
      ws.addEventListener('message', (event) => {
        let message;
        try {
          message = JSON.parse(String(event.data));
        } catch {
          return;
        }
        if (message.id && pending.has(message.id)) {
          const { resolve, reject } = pending.get(message.id);
          pending.delete(message.id);
          if (message.error) reject(new Error(message.error.message || 'CDP error'));
          else resolve(message.result);
        }
      });
      ws.addEventListener('close', () => {
        for (const { reject } of pending.values()) reject(new Error('CDP socket closed'));
        pending.clear();
      });

      const send = (method, params = {}, timeoutMs = 30000) =>
        new Promise((resolve, reject) => {
          const id = nextId++;
          const timer = setTimeout(() => {
            pending.delete(id);
            reject(new Error(`CDP timeout: ${method}`));
          }, timeoutMs);
          pending.set(id, {
            resolve: (result) => { clearTimeout(timer); resolve(result); },
            reject: (error) => { clearTimeout(timer); reject(error); },
          });
          ws.send(JSON.stringify({ id, method, params }));
        });

      const evaluate = async (expression, awaitPromise = true) => {
        const result = await send('Runtime.evaluate', {
          expression,
          awaitPromise,
          returnByValue: true,
          userGesture: true,
        });
        if (result.exceptionDetails) {
          const detail = result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'evaluation failed';
          throw new Error(`Runtime.evaluate failed: ${detail}`);
        }
        return result.result?.value;
      };

      const waitFor = async (predicateExpression, timeoutMs = 10000, label = predicateExpression) => {
        const deadline = Date.now() + timeoutMs;
        let last;
        while (Date.now() < deadline) {
          try {
            last = await evaluate(`Boolean(${predicateExpression})`);
            if (last) return true;
          } catch {
            // Execution context can be destroyed during a reload; retry.
          }
          await sleep(250);
        }
        throw new Error(`Timed out waiting for ${label}`);
      };

      return {
        pid,
        send,
        evaluate,
        waitFor,
        close() {
          try { ws.close(); } catch { /* ignore */ }
        },
      };
    } catch (error) {
      lastError = error;
      await sleep(1500);
    }
  }
  throw lastError || new Error('Unable to connect to WebView CDP');
}
