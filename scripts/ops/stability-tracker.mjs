#!/usr/bin/env node
/**
 * META 3.0 — 14-day stability tracker (refuses to start until every entry criterion is proven).
 *
 * CLI:
 *   node scripts/ops/stability-tracker.mjs status
 *   node scripts/ops/stability-tracker.mjs start --evidence <start-evidence.json>
 *   node scripts/ops/stability-tracker.mjs evaluate --day YYYY-MM-DD --evidence <daily-evidence.json>
 *   optional: --state <path> (default docs/v3/stability-state.json)
 *
 * Start evidence JSON:
 *   { "startDate": "YYYY-MM-DD", "entryCriteria": { "key": { "proven": true, "evidence": "..." }, ... } }
 * Daily evidence JSON:
 *   { "smokeOk": true, "healthOk": true, "backupVerified": true, "fiveXxRateOk": true,
 *     "securityOk": true, "dataLossFree": true, "outageOk": true, "killSwitchOk": true }
 *
 * The streak only increments for consecutive UTC calendar days; any failure or gap resets it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEFAULT_STATE = path.join(REPO_ROOT, 'docs', 'v3', 'stability-state.json');
const DAILY_KEYS = ['smokeOk', 'healthOk', 'backupVerified', 'fiveXxRateOk', 'securityOk', 'dataLossFree', 'outageOk', 'killSwitchOk'];

function parseArgs(argv) {
  const command = argv[0];
  const args = { command, statePath: DEFAULT_STATE };
  for (let i = 1; i < argv.length; i += 1) {
    if (argv[i] === '--state' && argv[i + 1]) args.statePath = path.resolve(argv[++i]);
    else if (argv[i] === '--evidence' && argv[i + 1]) args.evidence = path.resolve(argv[++i]);
    else if (argv[i] === '--day' && argv[i + 1]) args.day = argv[++i];
    else throw new Error(`Unknown or incomplete argument: ${argv[i]}`);
  }
  return args;
}
function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}
function writeState(statePath, state) {
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  fs.writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
}
function isIsoDay(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) && !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`));
}
function nextDay(day) {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

const args = parseArgs(process.argv.slice(2));
const state = readJson(args.statePath);
const output = (payload, code = 0) => {
  console.log(JSON.stringify(payload, null, 2));
  process.exit(code);
};

if (args.command === 'status') {
  const failed = Object.entries(state.entryCriteria || {}).filter(([, value]) => !value?.proven).map(([key]) => key);
  output({
    started: Boolean(state.started),
    startDate: state.startDate,
    completed: Boolean(state.completed),
    currentStreak: Number(state.currentStreak || 0),
    requiredDays: Number(state.requiredDays || 14),
    status: state.completed ? 'COMPLETED' : state.started ? 'RUNNING' : 'NOT_STARTED',
    pendingEntryCriteria: failed,
    lastEvaluatedDay: state.lastEvaluatedDay,
  });
}

if (args.command === 'start') {
  if (state.started) output({ ok: false, error: 'Stability clock already started.', startDate: state.startDate }, 1);
  if (!args.evidence) output({ ok: false, error: '--evidence <start-evidence.json> is required.' }, 2);
  const evidence = readJson(args.evidence);
  const merged = { ...(state.entryCriteria || {}) };
  for (const [key, value] of Object.entries(evidence.entryCriteria || {})) {
    if (value && typeof value === 'object') merged[key] = { proven: value.proven === true, evidence: String(value.evidence || '') };
  }
  const pending = Object.entries(merged).filter(([, value]) => !value?.proven).map(([key]) => key);
  if (!isIsoDay(evidence.startDate)) output({ ok: false, error: 'startDate must be YYYY-MM-DD.' }, 2);
  if (pending.length > 0) {
    output({ ok: false, error: 'Entry criteria not proven; stability clock NOT started.', pendingEntryCriteria: pending, currentStreak: 0 }, 1);
  }
  state.entryCriteria = merged;
  state.started = true;
  state.startDate = evidence.startDate;
  state.currentStreak = 0;
  state.lastEvaluatedDay = null;
  state.days = [];
  state.completed = false;
  state.completedAt = null;
  writeState(args.statePath, state);
  output({ ok: true, started: true, startDate: state.startDate, requiredDays: state.requiredDays });
}

if (args.command === 'evaluate') {
  if (!state.started) output({ ok: false, error: 'Stability clock NOT started; entry criteria are still pending.', currentStreak: 0 }, 1);
  if (state.completed) output({ ok: false, error: 'Stability period already completed.', completedAt: state.completedAt }, 1);
  if (!isIsoDay(args.day)) output({ ok: false, error: '--day YYYY-MM-DD is required.' }, 2);
  if (!args.evidence) output({ ok: false, error: '--evidence <daily-evidence.json> is required.' }, 2);
  const evidence = readJson(args.evidence);
  const today = new Date().toISOString().slice(0, 10);
  if (args.day > today) output({ ok: false, error: 'Cannot evaluate a future UTC day.' }, 2);
  if (state.days.some((item) => item.day === args.day)) output({ ok: false, error: 'Day already evaluated.', day: args.day }, 1);
  const failedChecks = DAILY_KEYS.filter((key) => evidence[key] !== true);
  const expectedDay = state.lastEvaluatedDay ? nextDay(state.lastEvaluatedDay) : state.startDate;
  const consecutive = args.day === expectedDay;
  const passed = failedChecks.length === 0;
  const record = { day: args.day, passed, consecutive, failedChecks };
  state.days.push(record);
  state.lastEvaluatedDay = args.day;
  if (passed && consecutive) state.currentStreak = Math.min(state.requiredDays, Number(state.currentStreak || 0) + 1);
  else state.currentStreak = 0;
  if (state.currentStreak >= state.requiredDays) {
    state.completed = true;
    state.completedAt = new Date().toISOString();
  }
  writeState(args.statePath, state);
  output({
    ok: true,
    day: args.day,
    passed,
    consecutive,
    failedChecks,
    currentStreak: state.currentStreak,
    requiredDays: state.requiredDays,
    completed: state.completed,
  });
}

output({ ok: false, error: 'Usage: status | start --evidence <file> | evaluate --day YYYY-MM-DD --evidence <file> [--state <file>]' }, 2);
