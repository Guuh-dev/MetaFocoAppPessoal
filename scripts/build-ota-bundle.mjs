#!/usr/bin/env node
/**
 * Builds the META OTA web bundle (zip + ota-manifest.json) from dist/.
 * Usage: node scripts/build-ota-bundle.mjs --channel preview|production [--dist dist] [--out-dir ota-output]
 *        [--previous-manifest file] [--message "text"] [--repo owner/repo]
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const MAX_BYTES = 25 * 1024 * 1024;
const MAX_HISTORY = 10;
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};
const fail = (msg) => {
  console.error(`META OTA: ${msg}`);
  process.exit(1);
};

const channel = opt('--channel', 'preview');
if (!['production', 'preview'].includes(channel)) fail('canal inválido (use production|preview)');
const dist = path.resolve(opt('--dist', 'dist'));
const outDir = path.resolve(opt('--out-dir', 'ota-output'));
const message = String(opt('--message', 'META web update')).replace(/[\r\n]+/g, ' ').slice(0, 200);
const repo = opt('--repo', process.env.GITHUB_REPOSITORY || 'Guuh-dev/MetaFocoAppPessoal');
const previousPath = opt('--previous-manifest');
if (!fs.existsSync(path.join(dist, 'index.html'))) fail(`${dist}/index.html ausente (rode npm run build)`);

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const version = pkg.version;
let commit = process.env.GITHUB_SHA || '';
if (!commit) {
  try { commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { commit = 'local'; }
}
const short = commit.slice(0, 7);

const SKIP_DIRS = new Set(['aistudio']);
const skipFile = (n) =>
  n === '.env' || n.startsWith('.env.') || n.endsWith('.map') || n === 'sw.js' || n.startsWith('workbox-') || n === 'registerSW.js';

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) copyDir(path.join(src, e.name), path.join(dst, e.name));
    } else if (!skipFile(e.name)) {
      fs.copyFileSync(path.join(src, e.name), path.join(dst, e.name));
    }
  }
}

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
const staging = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'meta-ota-'));
copyDir(dist, staging);

// Never ship a service worker reference into the native WebView bundle.
const assetName = `meta-ota-${channel}-v${version}-${short}.zip`;
const zipPath = path.join(outDir, assetName);
try {
  execFileSync('zip', ['-qr', '-X', zipPath, '.'], { cwd: staging });
} catch {
  fail('comando "zip" indisponível');
} finally {
  fs.rmSync(staging, { recursive: true, force: true });
}

const bytes = fs.readFileSync(zipPath);
if (bytes.length > MAX_BYTES) fail(`bundle ${bytes.length}B excede ${MAX_BYTES}B`);
const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');

let previous = null;
if (previousPath && fs.existsSync(previousPath)) {
  try { previous = JSON.parse(fs.readFileSync(previousPath, 'utf8')); } catch { previous = null; }
}
const history = [];
if (previous && previous.bundleId) {
  history.push({
    bundleId: previous.bundleId,
    commitSha: previous.commitSha,
    assetName: previous.assetName,
    downloadUrl: previous.downloadUrl,
    sha256: previous.sha256,
    sizeBytes: previous.sizeBytes,
    publishedAt: previous.publishedAt,
  });
  for (const h of previous.history || []) history.push(h);
}

const bundleId = `v${version}-${short}`;
const manifest = {
  schemaVersion: 1,
  channel,
  appVersion: version,
  minNativeVersion: '1.0.0',
  bundleId,
  commitSha: commit,
  message,
  assetName,
  downloadUrl: `https://github.com/${repo}/releases/download/ota-${channel}/${assetName}`,
  sha256,
  sizeBytes: bytes.length,
  publishedAt: new Date().toISOString(),
  previousBundleId: previous?.bundleId ?? null,
  history: history.slice(0, MAX_HISTORY),
};
fs.writeFileSync(path.join(outDir, 'ota-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

if (process.env.GITHUB_OUTPUT) {
  fs.appendFileSync(
    process.env.GITHUB_OUTPUT,
    `bundle_id=${bundleId}\nasset_name=${assetName}\nsha256=${sha256}\nsize_bytes=${bytes.length}\nmanifest_path=${path.join(outDir, 'ota-manifest.json')}\n`,
  );
}
console.log(`META OTA ${channel}: ${assetName} (${bytes.length} bytes, sha256 ${sha256.slice(0, 12)}…)`);
