#!/usr/bin/env node
/**
 * Scans the repository (and optionally dist/ with --dist) for leaked secrets, tokens, or committed .env files.
 * Allowlists ONLY the public Firebase client apiKey from firebase-applet-config.json.
 * Supports --root <dir> and --dist.
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const rootIdx = args.indexOf('--root');
const rootDir = path.resolve(rootIdx >= 0 && args[rootIdx + 1] ? args[rootIdx + 1] : process.cwd());
const includeDist = args.includes('--dist');

const SKIP_DIRS = new Set([
  '.git',
  '.aistudio',
  'node_modules',
  '.whatsapp-auth',
  'dev-dist',
  '.gradle',
  'build',
  'ota-output',
]);
if (!includeDist) {
  SKIP_DIRS.add('dist');
}

const SKIP_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.zip',
  '.jar',
  '.apk',
  '.aab',
  '.lock',
]);

let allowedFirebaseKey = null;
const firebaseConfigPath = path.join(rootDir, 'firebase-applet-config.json');
if (fs.existsSync(firebaseConfigPath)) {
  try {
    const parsed = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8'));
    if (typeof parsed.apiKey === 'string' && parsed.apiKey.startsWith('AIza')) {
      allowedFirebaseKey = parsed.apiKey.trim();
    }
  } catch {
    // ignore malformed json
  }
}

const GOOGLE_KEY_REGEX = new RegExp('AIza' + 'Sy[0-9A-Za-z_-]{33}', 'g');
const GITHUB_PAT_REGEX = new RegExp('\\b(?:gh' + 'p|gh' + 'o|gh' + 'u|gh' + 's|gh' + 'r)_[0-9A-Za-z]{36,}\\b', 'g');
const GITHUB_FINE_PAT_REGEX = new RegExp('\\bgithub_pat_[0-9A-Za-z_]{50,}\\b', 'g');
const PRIVATE_KEY_REGEX = new RegExp('-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----');
const VITE_GEMINI_REGEX = new RegExp('\\bVITE_' + 'GEMINI_API_KEY\\b');

const findings = [];

function checkEnvFile(relPath, fullPath) {
  const base = path.basename(relPath);
  if (base === '.env.example' || base === '.env.staging.example') return;
  if (base === '.env' || base.startsWith('.env.')) {
    findings.push(`${relPath}: arquivo .env proibido no repositório (${base})`);
    return;
  }
  if (base.endsWith('.jks') || base.endsWith('.keystore')) {
    findings.push(`${relPath}: arquivo keystore Android proibido no repositório`);
  }
}

function scanFileContent(relPath, fullPath) {
  checkEnvFile(relPath, fullPath);
  const ext = path.extname(relPath).toLowerCase();
  if (SKIP_EXTENSIONS.has(ext)) return;

  let stat;
  try {
    stat = fs.statSync(fullPath);
  } catch {
    return;
  }
  if (stat.size > 8 * 1024 * 1024) return;

  let content;
  try {
    content = fs.readFileSync(fullPath, 'utf8');
  } catch {
    return;
  }

  // 1. Google API keys (AIzaSy...)
  const googleMatches = content.match(GOOGLE_KEY_REGEX) || [];
  for (const match of googleMatches) {
    const isAllowlistedSource =
      relPath === 'firebase-applet-config.json' && allowedFirebaseKey && match === allowedFirebaseKey;
    const isAllowlistedDist =
      includeDist &&
      relPath.startsWith('dist/') &&
      allowedFirebaseKey &&
      match === allowedFirebaseKey;
    const isAllowlistedAndroidBundle =
      relPath.startsWith('android/app/src/main/assets/public/') &&
      allowedFirebaseKey &&
      match === allowedFirebaseKey;
    if (!isAllowlistedSource && !isAllowlistedDist && !isAllowlistedAndroidBundle) {
      findings.push(`${relPath}: chave Google API detectada fora da allowlist (${match.slice(0, 10)}…)`);
    }
  }

  // 2. GitHub PATs
  const ghMatches = [
    ...(content.match(GITHUB_PAT_REGEX) || []),
    ...(content.match(GITHUB_FINE_PAT_REGEX) || []),
  ];
  for (const match of ghMatches) {
    findings.push(`${relPath}: token GitHub PAT detectado (${match.slice(0, 8)}…)`);
  }

  // 3. Private Key PEM blocks
  if (PRIVATE_KEY_REGEX.test(content)) {
    findings.push(`${relPath}: bloco PEM de chave privada detectado`);
  }

  // 4. Client-exposed VITE_GEMINI_ key
  if (
    relPath !== 'scripts/scan-secrets.mjs' &&
    !relPath.startsWith('docs/') &&
    !relPath.startsWith('tests/') &&
    VITE_GEMINI_REGEX.test(content)
  ) {
    findings.push(`${relPath}: uso proibido de VITE_${'GEMINI_API_KEY'} no cliente`);
  }
}

function walk(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(path.join(dir, entry.name));
    } else if (entry.isFile()) {
      const fullPath = path.join(dir, entry.name);
      const relPath = path.relative(rootDir, fullPath).replace(/\\/g, '/');
      scanFileContent(relPath, fullPath);
    }
  }
}

walk(rootDir);

if (findings.length > 0) {
  console.error('META security scan: segredos ou arquivos proibidos detectados:');
  for (const f of findings) {
    console.error(` - ${f}`);
  }
  process.exit(1);
}

console.log(
  `META security scan: 0 vazamentos detectados (root=${rootDir}, dist=${includeDist}).`,
);
