import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const failures: string[] = [];

function exists(relativePath: string): void {
  if (!fs.existsSync(path.join(root, relativePath))) {
    failures.push(`Arquivo ausente: ${relativePath}`);
  }
}

function readJson(relativePath: string): Record<string, unknown> | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, relativePath), 'utf8')) as Record<string, unknown>;
  } catch {
    failures.push(`JSON inválido ou ausente: ${relativePath}`);
    return null;
  }
}

const pkg = readJson('package.json');
if (pkg?.version !== '1.0.0') {
  failures.push('package.json deve declarar version 1.0.0');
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
