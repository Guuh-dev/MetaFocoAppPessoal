#!/usr/bin/env node
/**
 * Cross-checks release metadata consistency across package.json, src/constants/release.ts,
 * capacitor.config.ts, android/app/build.gradle, and android/app/src/main/AndroidManifest.xml.
 */
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const errors = [];

function mustRead(relPath) {
  const full = path.join(root, relPath);
  if (!fs.existsSync(full)) {
    errors.push(`Arquivo obrigatório ausente: ${relPath}`);
    return '';
  }
  return fs.readFileSync(full, 'utf8');
}

// 1. package.json
const pkgRaw = mustRead('package.json');
let pkgVersion = '';
if (pkgRaw) {
  try {
    const pkg = JSON.parse(pkgRaw);
    pkgVersion = String(pkg.version || '');
    if (pkgVersion !== '1.0.0') {
      errors.push(`package.json version esperado "1.0.0", encontrado "${pkgVersion}"`);
    }
  } catch {
    errors.push('package.json inválido');
  }
}

// 2. src/constants/release.ts
const releaseTs = mustRead('src/constants/release.ts');
if (releaseTs) {
  if (!releaseTs.includes("META_APP_VERSION = '1.0.0'")) {
    errors.push('src/constants/release.ts deve declarar META_APP_VERSION = 1.0.0');
  }
  if (!releaseTs.includes("META_APP_ID = 'app.metafoco.android'")) {
    errors.push('src/constants/release.ts deve declarar META_APP_ID = app.metafoco.android');
  }
}

// 3. capacitor.config.ts
const capConfig = mustRead('capacitor.config.ts');
if (capConfig) {
  if (!capConfig.includes('app.metafoco.android')) {
    errors.push('capacitor.config.ts deve conter appId "app.metafoco.android"');
  }
}

// 4. android/app/build.gradle
const buildGradle = mustRead('android/app/build.gradle');
if (buildGradle) {
  if (!buildGradle.includes('app.metafoco.android')) {
    errors.push('android/app/build.gradle deve declarar applicationId "app.metafoco.android"');
  }
  if (!/versionName\s+["']1\.0\.0["']/.test(buildGradle)) {
    errors.push('android/app/build.gradle deve declarar versionName "1.0.0"');
  }
}

// 5. android/app/src/main/AndroidManifest.xml
const manifestXml = mustRead('android/app/src/main/AndroidManifest.xml');
if (manifestXml) {
  if (!manifestXml.includes('MetaWidgetProvider')) {
    errors.push('AndroidManifest.xml deve registrar MetaWidgetProvider');
  }
  if (!manifestXml.includes('metafoco')) {
    errors.push('AndroidManifest.xml deve registrar scheme deep link metafoco');
  }
}

if (errors.length > 0) {
  console.error('META release-check falhou:');
  for (const err of errors) {
    console.error(` - ${err}`);
  }
  process.exit(1);
}

console.log(
  `META release-check aprovado: v${pkgVersion || '1.0.0'} (app.metafoco.android sincronizado em package.json, release.ts, capacitor.config.ts, build.gradle e AndroidManifest.xml).`,
);
