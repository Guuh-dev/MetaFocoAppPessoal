import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const failures = [];

function exists(relativePath) {
  if (!fs.existsSync(path.join(root, relativePath))) {
    failures.push(`Arquivo ausente: ${relativePath}`);
  }
}

function readJson(relativePath) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, relativePath), 'utf8'));
  } catch {
    failures.push(`JSON inválido ou ausente: ${relativePath}`);
    return null;
  }
}

const pkg = readJson('package.json');
if (!/^\d+\.\d+\.\d+$/.test(String(pkg?.version || ''))) {
  failures.push('package.json deve declarar uma versão SemVer válida');
}

exists('capacitor.config.ts');
exists('android/settings.gradle');
exists('android/app/build.gradle');
exists('android/app/src/main/AndroidManifest.xml');
exists('android/app/src/main/java/app/metafoco/android/MainActivity.kt');
exists('android/gradle/wrapper/gradle-wrapper.properties');
exists('src/services/nativeBridge.ts');
exists('server.ts');
exists('firestore.rules');

if (failures.length > 0) {
  console.error('META: baseline das etapas 0-3 não aprovado.');
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log('META: baseline das etapas 0-3 aprovado.');
