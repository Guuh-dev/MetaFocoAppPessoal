import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const args = process.argv.slice(2);
const value = (name: string, fallback?: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};

const root = process.cwd();
const channel = value('--channel', 'preview');
if (!['production', 'preview'].includes(channel)) throw new Error('Canal OTA inválido');
const dist = path.resolve(value('--dist', 'dist')!);
const outDir = path.resolve(value('--out-dir', 'ota-output')!);
if (!fs.existsSync(path.join(dist, 'index.html'))) throw new Error('dist/index.html ausente');

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

const zipPath = path.join(outDir, `meta-ota-${channel}-1.0.0.zip`);
const tempDir = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'meta-ota-'));

function copyDir(source: string, target: string) {
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    if (entry.name === '.env' || entry.name === '.env.local' || entry.name.endsWith('.map')) continue;
    if (entry.name === 'sw.js' || entry.name.startsWith('workbox-')) continue;
    if (entry.name === 'aistudio') continue;
    const from = path.join(source, entry.name);
    const to = path.join(target, entry.name);
    if (entry.isDirectory()) {
      fs.mkdirSync(to, { recursive: true });
      copyDir(from, to);
    } else {
      fs.copyFileSync(from, to);
    }
  }
}
copyDir(dist, tempDir);

const zip = `${process.platform === 'win32' ? 'powershell Compress-Archive' : 'cd ' + tempDir + ' && zip -r'}`;
if (process.platform !== 'win32') {
  const { execFileSync } = await import('node:child_process');
  execFileSync('zip', ['-qr', zipPath, '.'], { cwd: tempDir });
} else {
  throw new Error('O OTA builder precisa ser executado em Linux/macOS no CI.');
}

const bytes = fs.readFileSync(zipPath);
const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
const manifest = {
  schemaVersion: 1,
  channel,
  appVersion: '1.0.0',
  minNativeVersion: '1.0.0',
  bundleId: `v1.0.0-${sha256.slice(0, 8)}`,
  assetName: path.basename(zipPath),
  downloadUrl: `https://github.com/Guuh-dev/MetaFocoAppPessoal/releases/download/ota-${channel}/${path.basename(zipPath)}`,
  sha256,
  sizeBytes: bytes.length,
  publishedAt: new Date().toISOString(),
  history: [],
};
fs.writeFileSync(path.join(outDir, 'ota-manifest.json'), JSON.stringify(manifest, null, 2));
console.log(JSON.stringify(manifest, null, 2));
