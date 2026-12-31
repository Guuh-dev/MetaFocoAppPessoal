#!/usr/bin/env node
/**
 * META 3.0 — offsite backup bundle (encrypted local state + encrypted PostgreSQL).
 *
 * Creates a manifest-backed directory containing:
 *   - local-state.metabackup        (already AES-256-GCM encrypted by the app)
 *   - postgres-primary.pgbackup.json (AES-256-GCM logical PG backup via pg-backup.mjs)
 *   - postgres-owner.pgbackup.json   (only when META_OWNER_DATABASE_URL differs)
 *   - manifest.json                 (sizes + SHA-256, no secrets)
 *
 * Optional upload: set RCLONE_REMOTE="gdrive:meta-backups/staging" (configured by owner).
 * Without RCLONE_REMOTE the bundle remains local_only; --require-offsite fails in that case.
 *
 * Env (never printed): DATABASE_URL/PG_BACKUP_DATABASE_URL, META_OWNER_DATABASE_URL,
 * BACKUP_PASSPHRASE, RCLONE_REMOTE.
 *
 * CLI:
 *   node scripts/ops/offsite-backup.mjs create --local-backup <file.metabackup> [--out-dir <dir>] [--require-offsite]
 *   node scripts/ops/offsite-backup.mjs verify --dir <bundle-dir>
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createPgBackup } from './pg-backup.mjs';

export const OFFSITE_BUNDLE_FORMAT = 'META_OFFSITE_BUNDLE_V1';
export const LOCAL_BACKUP_FORMAT = 'META_ENCRYPTED_BACKUP_V2';

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

export function verifyLocalMetabackupFile(filePath) {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) throw new Error(`Local backup not found: ${resolved}`);
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
  } catch {
    throw new Error('Local backup is not valid JSON.');
  }
  if (parsed?.format !== LOCAL_BACKUP_FORMAT) {
    throw new Error(`Local backup format must be ${LOCAL_BACKUP_FORMAT}.`);
  }
  return { file: resolved, format: parsed.format, bytes: fs.statSync(resolved).size, sha256: sha256File(resolved) };
}

export async function createOffsiteBundle({
  localBackupPath,
  outputDir,
  databaseUrl,
  ownerDatabaseUrl = '',
  passphrase,
  rcloneRemote = '',
  requireOffsite = false,
  label = 'staging',
}) {
  if (!localBackupPath) throw new Error('--local-backup <file.metabackup> is required.');
  if (!outputDir) throw new Error('--out-dir <dir> is required.');
  const local = verifyLocalMetabackupFile(localBackupPath);
  const primaryUrl = (databaseUrl || '').trim();
  if (!primaryUrl) throw new Error('DATABASE_URL or PG_BACKUP_DATABASE_URL is required.');
  const outDir = path.resolve(outputDir);
  fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });

  const files = [];
  const localTarget = path.join(outDir, 'local-state.metabackup');
  fs.copyFileSync(local.file, localTarget);
  files.push({
    name: 'local-state.metabackup',
    kind: 'local_state_encrypted',
    format: local.format,
    bytes: fs.statSync(localTarget).size,
    sha256: sha256File(localTarget),
  });

  const pgBackups = [];
  const primaryTarget = path.join(outDir, 'postgres-primary.pgbackup.json');
  const primary = await createPgBackup({
    databaseUrl: primaryUrl,
    passphrase,
    outputFile: primaryTarget,
    label: `${label}-primary`,
  });
  files.push({
    name: 'postgres-primary.pgbackup.json',
    kind: 'postgres_encrypted',
    format: primary.format,
    bytes: primary.bytes,
    sha256: sha256File(primaryTarget),
  });
  pgBackups.push({
    role: 'primary',
    file: 'postgres-primary.pgbackup.json',
    tables: primary.tables.length,
    totalRows: primary.totalRows,
    schemaVersions: primary.schemaVersions,
  });

  const ownerUrl = (ownerDatabaseUrl || '').trim();
  if (ownerUrl && ownerUrl !== primaryUrl) {
    const ownerTarget = path.join(outDir, 'postgres-owner.pgbackup.json');
    const owner = await createPgBackup({
      databaseUrl: ownerUrl,
      passphrase,
      outputFile: ownerTarget,
      label: `${label}-owner`,
    });
    files.push({
      name: 'postgres-owner.pgbackup.json',
      kind: 'postgres_encrypted',
      format: owner.format,
      bytes: owner.bytes,
      sha256: sha256File(ownerTarget),
    });
    pgBackups.push({
      role: 'owner',
      file: 'postgres-owner.pgbackup.json',
      tables: owner.tables.length,
      totalRows: owner.totalRows,
      schemaVersions: owner.schemaVersions,
    });
  }

  const manifest = {
    format: OFFSITE_BUNDLE_FORMAT,
    version: 1,
    createdAtIso: new Date().toISOString(),
    label,
    coverage: ['local_state', 'postgres'],
    postgresBackups: pgBackups,
    files,
    encryption: {
      localState: 'AES-256-GCM (META_ENCRYPTED_BACKUP_V2)',
      postgres: 'AES-256-GCM (META_PG_BACKUP_V1, PBKDF2-SHA-256)',
    },
    restore: {
      localState: 'META Backup Center / backup-recovery harness with original passphrase or Recovery Key',
      postgres: 'node scripts/ops/pg-backup.mjs restore --in <file> [--allow-non-empty] with matching schema and BACKUP_PASSPHRASE',
    },
  };
  const manifestPath = path.join(outDir, 'manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), { mode: 0o600 });

  let offsite = { status: 'local_only', remoteConfigured: false, reason: 'RCLONE_REMOTE not configured' };
  if (rcloneRemote) {
    const which = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', ['rclone'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 10_000,
    });
    if (which.status !== 0) {
      offsite = { status: 'failed', remoteConfigured: true, reason: 'rclone executable not found' };
    } else {
      const copy = spawnSync('rclone', ['copy', outDir, rcloneRemote, '--fast-list'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 120_000,
      });
      offsite = copy.status === 0
        ? { status: 'copied', remoteConfigured: true }
        : { status: 'failed', remoteConfigured: true, reason: `rclone exited with code ${copy.status}; stderr redacted` };
    }
  }
  const verified = verifyOffsiteBundle(outDir);
  return {
    ok: verified.ok && (offsite.status === 'copied' || (!requireOffsite && offsite.status === 'local_only')),
    manifest: manifestPath,
    outputDir: outDir,
    files: manifest.files,
    postgresBackups: manifest.postgresBackups,
    offsite,
    verified: verified.ok,
  };
}

export function verifyOffsiteBundle(bundleDir) {
  const dir = path.resolve(bundleDir);
  const manifestPath = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) throw new Error('manifest.json not found in bundle directory.');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (manifest?.format !== OFFSITE_BUNDLE_FORMAT || manifest?.version !== 1) {
    throw new Error('Unsupported offsite bundle format.');
  }
  const errors = [];
  const verifiedFiles = [];
  for (const entry of manifest.files || []) {
    if (!entry || typeof entry.name !== 'string' || entry.name.includes('/') || entry.name.includes('\\') || entry.name === '..') {
      errors.push('invalid manifest file entry');
      continue;
    }
    const filePath = path.join(dir, entry.name);
    if (!fs.existsSync(filePath)) {
      errors.push(`missing:${entry.name}`);
      continue;
    }
    const bytes = fs.statSync(filePath).size;
    const sha256 = sha256File(filePath);
    if (bytes !== entry.bytes || sha256 !== entry.sha256) {
      errors.push(`mismatch:${entry.name}`);
      continue;
    }
    verifiedFiles.push({ name: entry.name, bytes, sha256 });
  }
  return { ok: errors.length === 0, manifest, verifiedFiles, errors };
}

function parseCli(argv) {
  const command = argv[0];
  const args = { command, requireOffsite: false };
  for (let i = 1; i < argv.length; i += 1) {
    if (argv[i] === '--local-backup' && argv[i + 1]) args.localBackup = argv[++i];
    else if (argv[i] === '--out-dir' && argv[i + 1]) args.outDir = argv[++i];
    else if (argv[i] === '--dir' && argv[i + 1]) args.dir = argv[++i];
    else if (argv[i] === '--require-offsite') args.requireOffsite = true;
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  return args;
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  try {
    const args = parseCli(process.argv.slice(2));
    if (args.command === 'create') {
      const defaultOut = path.join(process.cwd(), 'artifacts', 'qa', 'offsite-backup', new Date().toISOString().replace(/[:.]/g, '-'));
      const result = await createOffsiteBundle({
        localBackupPath: args.localBackup || process.env.LOCAL_STATE_BACKUP_FILE || '',
        outputDir: args.outDir || process.env.OFFSITE_BACKUP_OUT_DIR || defaultOut,
        databaseUrl: process.env.PG_BACKUP_DATABASE_URL || process.env.DATABASE_URL || '',
        ownerDatabaseUrl: process.env.META_OWNER_DATABASE_URL || '',
        passphrase: process.env.BACKUP_PASSPHRASE || '',
        rcloneRemote: process.env.RCLONE_REMOTE || '',
        requireOffsite: args.requireOffsite,
      });
      console.log(JSON.stringify(result));
      process.exit(result.ok ? 0 : 1);
    } else if (args.command === 'verify') {
      if (!args.dir) throw new Error('--dir <bundle-dir> is required.');
      const result = verifyOffsiteBundle(args.dir);
      console.log(JSON.stringify(result));
      process.exit(result.ok ? 0 : 1);
    } else {
      console.error('Usage: node scripts/ops/offsite-backup.mjs <create|verify> --local-backup <file> --out-dir <dir> [--require-offsite] | --dir <dir>');
      process.exit(2);
    }
  } catch (error) {
    console.error(`offsite-backup failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    process.exit(1);
  }
}
