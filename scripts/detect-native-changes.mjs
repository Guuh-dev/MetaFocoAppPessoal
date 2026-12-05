#!/usr/bin/env node
/**
 * Detects changed files between two git refs (merge-base or tree diff) or from META_CHANGED_FILES.
 * Fails closed (native_changed=true, ota_changed=false) if git refs or diffMode are invalid.
 */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { classifyChangedFiles } from './native-change-classifier.mjs';

const args = process.argv.slice(2);
const baseRef = args[0] || process.env.META_BASE_REF || 'HEAD~1';
const headRef = args[1] || process.env.META_HEAD_REF || 'HEAD';
const diffMode = args[2] || process.env.META_DIFF_MODE || 'merge-base';

function emitOutputs(result, failedClosed = false, reason = '') {
  const payload = {
    nativeChanged: Boolean(result.nativeChanged),
    otaChanged: Boolean(result.otaChanged),
    backendChanged: Boolean(result.backendChanged),
    decision: result.decision || (result.nativeChanged ? 'native_apk_required' : 'none'),
    failedClosed,
    reason,
  };

  if (process.env.GITHUB_OUTPUT) {
    const lines = [
      `native_changed=${payload.nativeChanged}`,
      `ota_changed=${payload.otaChanged}`,
      `backend_changed=${payload.backendChanged}`,
      `decision=${payload.decision}`,
      `failed_closed=${payload.failedClosed}`,
    ];
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join('\n')}\n`, 'utf8');
  }

  console.log(JSON.stringify(payload, null, 2));
}

function failClosed(reason, exitCode = 0) {
  emitOutputs(
    {
      nativeChanged: true,
      otaChanged: false,
      backendChanged: false,
      decision: 'native_apk_required',
    },
    true,
    reason,
  );
  process.exit(exitCode);
}

const envFilesRaw = process.env.META_CHANGED_FILES;
if (typeof envFilesRaw === 'string' && envFilesRaw.trim().length > 0) {
  const list = envFilesRaw
    .split(/[\r\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const classified = classifyChangedFiles(list);
  emitOutputs(classified, false);
  process.exit(0);
}

if (diffMode !== 'merge-base' && diffMode !== 'tree') {
  failClosed(`Invalid diffMode: ${diffMode}`, 1);
}

try {
  execFileSync('git', ['rev-parse', '--verify', `${baseRef}^{commit}`], { stdio: 'ignore' });
  execFileSync('git', ['rev-parse', '--verify', `${headRef}^{commit}`], { stdio: 'ignore' });

  const diffArgs =
    diffMode === 'tree'
      ? ['diff', '--name-only', baseRef, headRef]
      : ['diff', '--name-only', `${baseRef}...${headRef}`];

  const stdout = execFileSync('git', diffArgs, { encoding: 'utf8' });
  const files = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const classified = classifyChangedFiles(files);
  emitOutputs(classified, false);
} catch (err) {
  const msg = err instanceof Error ? err.message : String(err);
  failClosed(`Git diff failed (${baseRef}..${headRef}, mode=${diffMode}): ${msg}`, 0);
}
