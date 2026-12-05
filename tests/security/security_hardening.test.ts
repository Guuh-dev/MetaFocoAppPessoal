import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../..');

describe('META Security Hardening Suite', () => {
  it('firestore.rules enforces default-deny, verified email owner & strict schema validators', () => {
    const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
    assert.match(rules, /match\s+\/\{document=\*\*\}\s*\{\s*allow\s+read,\s*write:\s*if\s+false;/);
    assert.match(rules, /request\.auth\.token\.email_verified\s*==\s*true/);
    assert.match(rules, /isValidOrionMemory/);
    assert.match(rules, /isValidOrionChatThread/);
    assert.match(rules, /isValidOrionChatMessage/);
  });

  it('scripts/scan-secrets.mjs passes on the repository tree', () => {
    const res = spawnSync(process.execPath, [path.join(ROOT, 'scripts/scan-secrets.mjs')], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, `scan-secrets.mjs failed: ${res.stderr}\n${res.stdout}`);
  });

  it('Android native plugins guard against path traversal, Zip-Slip, Cleartext OTA and mutable PendingIntents', () => {
    const otaKt = fs.readFileSync(
      path.join(ROOT, 'android/app/src/main/java/app/metafoco/android/MetaOtaPlugin.kt'),
      'utf8',
    );
    assert.match(otaKt, /canonicalPath/);
    assert.match(otaKt, /https:\/\//i);
    assert.match(otaKt, /SHA-256/);

    const widgetKt = fs.readFileSync(
      path.join(ROOT, 'android/app/src/main/java/app/metafoco/android/MetaWidgetProvider.kt'),
      'utf8',
    );
    assert.match(widgetKt, /FLAG_IMMUTABLE/);
    assert.doesNotMatch(widgetKt, /FLAG_MUTABLE/);
  });

  it('apiClient and backup export isolate meta_server_connection_v1 from AppState', () => {
    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
    const profileSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/ProfileSettingsModal.tsx'),
      'utf8',
    );
    assert.doesNotMatch(
      appSrc,
      /handleExportBackup[\s\S]{0,500}meta_server_connection_v1/,
      'Backup export must not include meta_server_connection_v1',
    );
    assert.match(profileSrc, /type=["']password["']/);
  });
});
