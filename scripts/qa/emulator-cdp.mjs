/**
 * Shared CDP connection helper for the Android emulator QA workflow.
 * Connects to the debuggable QA WebView through adb, exactly like a local
 * Playwright target. Credentials are never printed.
 */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');

export const APP_ID = 'app.metafoco.android.v3debug';
export const ACTIVITY = `${APP_ID}/app.metafoco.android.MainActivity`;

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

export async function connectEmulator() {
  const pid = adb('shell', 'pidof', APP_ID);
  if (!pid) throw new Error('QA app is not running on the emulator');
  try {
    adb('forward', '--remove', 'tcp:9222');
  } catch {
    // No previous forward.
  }
  adb('forward', 'tcp:9222', `localabstract:webview_devtools_remote_${pid}`);
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const contexts = browser.contexts();
  const context = contexts[0];
  const pages = context ? context.pages() : [];
  const page = pages.find((candidate) => candidate.url().startsWith('http://localhost')) || pages[0];
  if (!page) {
    await browser.close();
    throw new Error('No WebView page exposed over CDP');
  }
  return { browser, context, page, pid };
}
