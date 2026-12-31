#!/usr/bin/env node
/**
 * META 3.0 — daily encrypted offsite backup (Google Drive via rclone).
 *
 * - Builds an encrypted bundle with the current PostgreSQL staging backup and the
 *   current local-state .metabackup (provided or downloaded from Drive).
 * - Uploads to <RCLONE_REMOTE>/daily/<YYYY-MM-DD>/ and updates <RCLONE_REMOTE>/latest.
 * - Idempotent per UTC day: an existing valid daily bundle is not regenerated.
 * - Verifies the uploaded copy by downloading it and checking manifest hashes, then
 *   decrypts the PG envelope and validates the local-state envelope format.
 * - Applies retention (BACKUP_RETENTION_DAYS, default 14) to daily folders.
 * - Prints sanitized JSON logs only; never prints secrets or passphrases.
 *
 * Environment (never printed):
 *   DATABASE_URL / PG_BACKUP_DATABASE_URL
 *   BACKUP_PASSPHRASE
 *   RCLONE_REMOTE (default gdrive:meta-backups/staging)
 *   RCLONE_CONFIG (optional; rclone's normal config resolution otherwise)
 *   LOCAL_STATE_BACKUP_FILE (optional; otherwise downloaded from <remote>/local-state.metabackup)
 *   BACKUP_RETENTION_DAYS (default 14)
 *   BACKUP_DAY (optional YYYY-MM-DD override, for tests)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createOffsiteBundle, verifyOffsiteBundle, verifyLocalMetabackupFile } from './offsite-backup.mjs';
import { decryptPgEnvelope } from './pg-backup.mjs';

function rclone(args, { allowFailure = false } = {}) {
  const result = spawnSync('rclone', args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 180_000,
    env: process.env,
  });
  if (result.status !== 0 && !allowFailure) {
    const err = (result.stderr || result.stdout || 'rclone failed').split(/\r?\n/)[0].slice(0, 200);
    throw new Error(`rclone ${args[0]} failed (status ${result.status}): ${err}`);
  }
  return { status: result.status, stdout: result.stdout || '', stderr: result.stderr || '' };
}
function log(event, payload) {
  console.log(JSON.stringify({ ts: new Date().toISOString(), event, ...payload }));
}
function listDailyFolders(remote) {
  const res = rclone(['lsf', '--dirs-only', `${remote}/daily`], { allowFailure: true });
  if (res.status !== 0) return [];
  return res.stdout
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/\/+$/, ''))
    .filter((name) => /^\d{4}-\d{2}-\d{2}$/.test(name))
    .sort();
}
function computePreviousDay(day) {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
async function verifyDownloadedBundle(remoteDir, passphrase, workDir) {
  const verifyDir = path.join(workDir, 'verify');
  fs.rmSync(verifyDir, { recursive: true, force: true });
  fs.mkdirSync(verifyDir, { recursive: true });
  rclone(['copy', remoteDir, verifyDir]);
  const verified = verifyOffsiteBundle(verifyDir);
  if (!verified.ok) throw new Error(`remote bundle verification failed: ${verified.errors.join(', ')}`);
  const pgEntry = verified.manifest.files.find((entry) => entry.kind === 'postgres_encrypted');
  const localEntry = verified.manifest.files.find((entry) => entry.kind === 'local_state_encrypted');
  if (!pgEntry || !localEntry) throw new Error('remote bundle is missing local or PostgreSQL backup');
  const pgEnvelope = JSON.parse(fs.readFileSync(path.join(verifyDir, pgEntry.name), 'utf8'));
  const payload = decryptPgEnvelope(pgEnvelope, passphrase);
  const local = verifyLocalMetabackupFile(path.join(verifyDir, localEntry.name));
  return { verified, payload, local };
}

const remote = (process.env.RCLONE_REMOTE || 'gdrive:meta-backups/staging').replace(/\/+$/, '');
const passphrase = process.env.BACKUP_PASSPHRASE || '';
const databaseUrl = (process.env.PG_BACKUP_DATABASE_URL || process.env.DATABASE_URL || '').trim();
const retentionDays = Math.max(1, Math.min(90, Number(process.env.BACKUP_RETENTION_DAYS || 14) || 14));
const day = /^\d{4}-\d{2}-\d{2}$/.test(process.env.BACKUP_DAY || '')
  ? process.env.BACKUP_DAY
  : new Date().toISOString().slice(0, 10);
if (!passphrase || passphrase.length < 12) throw new Error('BACKUP_PASSPHRASE (>= 12 chars) is required.');
if (!databaseUrl) throw new Error('DATABASE_URL or PG_BACKUP_DATABASE_URL is required.');

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meta-daily-backup-'));
log('meta_offsite_daily_backup_start', { day, remote, retentionDays });
try {
  const daysBefore = listDailyFolders(remote);
  const existingValid = daysBefore.includes(day);
  if (existingValid) {
    try {
      const existing = await verifyDownloadedBundle(`${remote}/daily/${day}`, passphrase, workDir);
      log('meta_offsite_daily_backup_result', {
        ok: true,
        status: 'already_done',
        day,
        remote,
        verified: true,
        pgTables: existing.payload.tables.length,
        pgRows: existing.payload.tables.reduce((sum, table) => sum + table.rowCount, 0),
        localStateSha256: existing.local.sha256,
        scheduleRecovery: false,
        retention: { keepDays: retentionDays, kept: daysBefore.length, pruned: [] },
      });
      process.exit(0);
    } catch (error) {
      log('meta_offsite_daily_backup_existing_invalid', { day, detail: error instanceof Error ? error.message.slice(0, 160) : 'invalid' });
    }
  }

  let localStatePath = (process.env.LOCAL_STATE_BACKUP_FILE || '').trim();
  if (!localStatePath) {
    localStatePath = path.join(workDir, 'local-state.metabackup');
    rclone(['copyto', `${remote}/local-state.metabackup`, localStatePath]);
  }
  const localCheck = verifyLocalMetabackupFile(localStatePath);

  const expectedPreviousDay = computePreviousDay(day);
  const latestPrevious = daysBefore.filter((entry) => entry < day).at(-1) || null;
  const scheduleRecovery = !daysBefore.includes(day) && latestPrevious !== expectedPreviousDay;

  const bundleDir = path.join(workDir, 'bundle');
  const created = await createOffsiteBundle({
    localBackupPath: localStatePath,
    outputDir: bundleDir,
    databaseUrl,
    passphrase,
    rcloneRemote: '',
  });
  if (!created.ok) throw new Error('bundle creation failed');

  rclone(['copy', bundleDir, `${remote}/daily/${day}`]);
  rclone(['copy', bundleDir, `${remote}/latest`]);

  const verified = await verifyDownloadedBundle(`${remote}/daily/${day}`, passphrase, workDir);
  const daysAfter = listDailyFolders(remote);
  const kept = daysAfter.slice(-retentionDays);
  const pruned = daysAfter.slice(0, Math.max(0, daysAfter.length - retentionDays));
  for (const oldDay of pruned) {
    rclone(['purge', `${remote}/daily/${oldDay}`]);
  }
  log('meta_offsite_daily_backup_result', {
    ok: true,
    status: 'uploaded',
    day,
    remote,
    scheduleRecovery,
    previousBackupDay: latestPrevious,
    files: verified.verified.verifiedFiles.map((file) => ({ name: file.name, bytes: file.bytes, sha256: file.sha256 })),
    pgTables: verified.payload.tables.length,
    pgRows: verified.payload.tables.reduce((sum, table) => sum + table.rowCount, 0),
    schemaVersions: (verified.payload.schemaMigrations?.versions || []).map((entry) => entry.version),
    localStateSha256: localCheck.sha256,
    verified: true,
    retention: { keepDays: retentionDays, keptCount: kept.length, pruned },
  });
} catch (error) {
  log('meta_offsite_daily_backup_result', {
    ok: false,
    status: 'failed',
    day,
    remote,
    error: error instanceof Error ? error.message.slice(0, 240) : 'unknown error',
  });
  process.exitCode = 1;
} finally {
  fs.rmSync(workDir, { recursive: true, force: true });
}
