#!/usr/bin/env node
/**
 * Unified CLI runner for META v2.0.0 E2E & Contract Test Suites (Tiers 1–4).
 * Usage:
 *   node tests/e2e/v1/run_all.mjs --tier all
 *   node tests/e2e/v1/run_all.mjs --tier 1
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../..');

const args = process.argv.slice(2);
const tierIdx = args.indexOf('--tier');
const tierArg = (tierIdx >= 0 && args[tierIdx + 1] ? args[tierIdx + 1] : 'all').toLowerCase();

const TIER_MAP = {
  '1': ['tests/e2e/v1/tier1_features.test.ts'],
  '2': ['tests/e2e/v1/tier2_boundaries.test.ts'],
  '3': ['tests/e2e/v1/tier3_combinations.test.ts'],
  '4': ['tests/e2e/v1/tier4_scenarios.test.ts'],
  all: [
    'tests/e2e/v1/tier1_features.test.ts',
    'tests/e2e/v1/tier2_boundaries.test.ts',
    'tests/e2e/v1/tier3_combinations.test.ts',
    'tests/e2e/v1/tier4_scenarios.test.ts',
  ],
};

const selectedFiles = TIER_MAP[tierArg];
if (!selectedFiles) {
  console.error(`Invalid --tier "${tierArg}". Expected 1, 2, 3, 4, or all.`);
  process.exit(2);
}

const localTsxCli = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const localTsx = path.join(
  REPO_ROOT,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'tsx.cmd' : 'tsx',
);
const useDirectNode = fs.existsSync(localTsxCli);
const cmd = useDirectNode
  ? process.execPath
  : fs.existsSync(localTsx)
    ? localTsx
    : process.platform === 'win32'
      ? 'npx.cmd'
      : 'npx';
const cmdArgs = useDirectNode
  ? [localTsxCli, '--test', ...selectedFiles]
  : fs.existsSync(localTsx)
    ? ['--test', ...selectedFiles]
    : ['tsx', '--test', ...selectedFiles];

console.log(`[META v2.0.0 E2E] Running tier=${tierArg} (${selectedFiles.length} suite file(s))...`);
const result = spawnSync(cmd, cmdArgs, {
  cwd: REPO_ROOT,
  stdio: 'inherit',
  env: process.env,
  shell: !useDirectNode && process.platform === 'win32',
  windowsHide: true,
});

process.exit(result.status ?? 1);
