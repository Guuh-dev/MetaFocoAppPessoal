import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const androidDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'android');
const wrapper = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';
const args = process.argv.slice(2);
if (args.length === 0) {
  console.error('Usage: node scripts/android-gradle.mjs <gradle task> [...]');
  process.exit(2);
}

const result = spawnSync(wrapper, [...args, '--no-daemon'], {
  cwd: androidDir,
  stdio: 'inherit',
  windowsHide: true,
  shell: process.platform === 'win32',
});
if (result.error) {
  console.error(`Gradle wrapper could not start: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
