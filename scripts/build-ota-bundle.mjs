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
import os from 'node:os';
import { signOtaPayload, verifyOtaEnvelope } from './ota-manifest-signing.mjs';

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
const signingKeyPath = process.env.META_OTA_SIGNING_KEY_FILE;
if (!signingKeyPath || !fs.existsSync(signingKeyPath)) {
  fail('META_OTA_SIGNING_KEY_FILE deve apontar para uma chave privada ES256 protegida fora do repositório');
}
if (!fs.existsSync(dist) || !fs.existsSync(path.join(dist, 'index.html'))) {
  fail(`${dist}/index.html ausente (rode npm run build)`);
}

const releaseSource = fs.readFileSync('src/constants/release.ts', 'utf8');
const version = releaseSource.match(/export const META_WEB_VERSION\s*=\s*['"]([^'"]+)['"]\s*;/)?.[1];
if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
  fail('META_WEB_VERSION ausente ou inválida em src/constants/release.ts');
}
let commit = process.env.GITHUB_SHA || '';
if (!commit) {
  try {
    commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    commit = 'local';
  }
}
const shortCommit = commit.slice(0, 7) || 'local';

const SKIP_DIRS = new Set(['aistudio']);
const skipFile = (n) =>
  n === '.env' ||
  n.startsWith('.env.') ||
  n.endsWith('.map') ||
  n === 'sw.js' ||
  n.startsWith('workbox-') ||
  n === 'registerSW.js';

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

function createZipArchive(stagingDir, targetZipPath) {
  try {
    execFileSync('zip', ['-qr', '-X', targetZipPath, '.'], { cwd: stagingDir, stdio: 'ignore' });
    return;
  } catch {
    // Fallback to python3 zipfile when system zip binary is unavailable
  }
  const pyCode = [
    'import os, sys, zipfile',
    'src, out = sys.argv[1], sys.argv[2]',
    'with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zf:',
    '    for root, dirs, files in os.walk(src):',
    '        dirs.sort()',
    '        for f in sorted(files):',
    '            full = os.path.join(root, f)',
    '            rel = os.path.relpath(full, src).replace(os.sep, "/")',
    '            zf.write(full, rel)',
  ].join('\n');
  execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-c', pyCode, stagingDir, targetZipPath]);
}

fs.mkdirSync(outDir, { recursive: true });
const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'meta-ota-'));
copyDir(dist, staging);

const tempZipPath = path.join(outDir, 'staging-bundle.zip');
try {
  createZipArchive(staging, tempZipPath);
} catch (err) {
  fail(`falha ao empacotar zip OTA: ${err instanceof Error ? err.message : String(err)}`);
} finally {
  fs.rmSync(staging, { recursive: true, force: true });
}

const bytes = fs.readFileSync(tempZipPath);
if (bytes.length > MAX_BYTES) {
  fs.rmSync(tempZipPath, { force: true });
  fail(`bundle ${bytes.length}B excede ${MAX_BYTES}B`);
}
const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
const hashTag = sha256.slice(0, 8);
const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
const bundleId = `v${version}-${stamp}-${shortCommit}-${hashTag}`.toLowerCase();
const assetName = `meta-ota-${channel}-${bundleId}.zip`;
const zipPath = path.join(outDir, assetName);
fs.renameSync(tempZipPath, zipPath);

let previous = null;
if (previousPath && fs.existsSync(previousPath)) {
  try {
    const priorEnvelope = JSON.parse(fs.readFileSync(previousPath, 'utf8'));
    const publicKeyPath = process.env.META_OTA_VERIFY_KEY_FILE;
    if (!publicKeyPath || !fs.existsSync(publicKeyPath)) fail('META_OTA_VERIFY_KEY_FILE é obrigatório para consumir manifesto anterior');
    previous = verifyOtaEnvelope(priorEnvelope.signing, fs.readFileSync(publicKeyPath, 'utf8'));
    if (!previous) fail('manifesto anterior não possui assinatura confiável');
  } catch {
    fail('não foi possível verificar o manifesto anterior');
  }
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
    appVersion: previous.appVersion,
    minNativeVersion: previous.minNativeVersion,
  });
  for (const h of previous.history || []) {
    if (h && h.bundleId && !history.some((x) => x.bundleId === h.bundleId)) {
      history.push(h);
    }
  }
}

const manifestPath = path.join(outDir, 'ota-manifest.json');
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
  sequence: Math.max(1, Number(previous?.sequence || 0) + 1),
  issuedAt: Date.now(),
  expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
  rollbackOf: null,
};
const signedManifest = {
  signing: signOtaPayload(manifest, fs.readFileSync(signingKeyPath, 'utf8')),
};
fs.writeFileSync(manifestPath, `${JSON.stringify(signedManifest, null, 2)}\n`);

if (process.env.GITHUB_OUTPUT) {
  fs.appendFileSync(
    process.env.GITHUB_OUTPUT,
    `bundle_id=${bundleId}\nzip_name=${assetName}\nasset_name=${assetName}\nsha256=${sha256}\nsize_bytes=${bytes.length}\nmanifest_path=${manifestPath}\n`,
  );
}
console.log(
  `META OTA ${channel}: ${assetName} (${bytes.length} bytes, sha256 ${sha256.slice(0, 12)}…)`,
);
