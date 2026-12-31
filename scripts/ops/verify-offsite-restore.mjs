#!/usr/bin/env node
/**
 * Verifies an offsite bundle and restores its encrypted PostgreSQL backup into a
 * disposable loopback database with matching staging schema.
 *
 * Run with: npx tsx scripts/ops/verify-offsite-restore.mjs --bundle-dir <dir>
 * Env: PG_BACKUP_TEST_DATABASE_URL or DATABASE_URL (loopback admin DB),
 *      BACKUP_PASSPHRASE (never printed).
 */
import crypto from 'node:crypto';
import path from 'node:path';
import pg from 'pg';
import { createV3PostgresRepository } from '../../server/persistence/v3Schema.ts';
import { MCP_POSTGRES_MIGRATIONS } from '../../server/mcp/pgBackend.ts';
import { OWNER_SESSION_SCHEMA } from '../../server/auth/ownerSessionRepository.ts';
import { V3UnifiedApiBridge } from '../../server/persistence/v3UnifiedApiBridge.ts';
import { decryptPgEnvelope } from './pg-backup.mjs';
import { restorePgBackup } from './pg-backup.mjs';
import { verifyOffsiteBundle } from './offsite-backup.mjs';

const args = { bundleDir: '' };
for (let i = 2; i < process.argv.length; i += 1) {
  if (process.argv[i] === '--bundle-dir' && process.argv[i + 1]) args.bundleDir = process.argv[++i];
  else throw new Error(`Unknown argument: ${process.argv[i]}`);
}
if (!args.bundleDir) {
  console.error('--bundle-dir is required.');
  process.exit(2);
}
const baseUrl = (process.env.PG_BACKUP_TEST_DATABASE_URL || process.env.DATABASE_URL || '').trim();
if (!baseUrl) {
  console.error('PG_BACKUP_TEST_DATABASE_URL or DATABASE_URL is required.');
  process.exit(2);
}
const parsedBase = new URL(baseUrl);
if (!['127.0.0.1', 'localhost', '::1'].includes(parsedBase.hostname) || parsedBase.protocol !== 'postgresql:') {
  console.error('Offsite restore proof only accepts a loopback synthetic PostgreSQL URL.');
  process.exit(2);
}
const passphrase = process.env.BACKUP_PASSPHRASE || '';
if (!passphrase) {
  console.error('BACKUP_PASSPHRASE is required.');
  process.exit(2);
}
const bundle = verifyOffsiteBundle(args.bundleDir);
if (!bundle.ok) {
  console.error(`Offsite bundle verification failed: ${bundle.errors.join(', ')}`);
  process.exit(1);
}
const pgEntry = bundle.manifest.files.find((entry) => entry.kind === 'postgres_encrypted');
const localEntry = bundle.manifest.files.find((entry) => entry.kind === 'local_state_encrypted');
if (!pgEntry) {
  console.error('Bundle has no PostgreSQL backup.');
  process.exit(1);
}
const dbName = `meta_offsite_restore_${crypto.randomBytes(4).toString('hex')}`;
const urlForDb = (name) => {
  const next = new URL(baseUrl);
  next.pathname = `/${name}`;
  return next.toString();
};
const admin = new pg.Client({ connectionString: urlForDb('postgres') });
const results = [];
const check = (name, detail) => {
  results.push({ name, status: 'PASS', detail });
  console.log(`[PASS] ${name}${detail ? ` — ${detail}` : ''}`);
};

async function applySchema(databaseUrl) {
  const repo = createV3PostgresRepository({
    connectionString: databaseUrl,
    env: { ...process.env, DATABASE_URL: databaseUrl, DATABASE_SSL_REJECT_UNAUTHORIZED: 'false' },
  });
  if (!repo) throw new Error('Could not create V3 repository');
  try {
    await repo.migrateVersioned();
  } finally {
    await repo.close();
  }
  const bridge = V3UnifiedApiBridge.fromEnv({
    connectionString: databaseUrl,
    env: { ...process.env, NODE_ENV: 'test', DATABASE_URL: databaseUrl },
  });
  try {
    await bridge.migrate();
  } finally {
    await bridge.close();
  }
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    for (const statement of MCP_POSTGRES_MIGRATIONS) await client.query(statement);
    await client.query(OWNER_SESSION_SCHEMA);
  } finally {
    await client.end();
  }
}

try {
  check('Bundle offsite verificado (hashes e manifesto)', `${bundle.manifest.files.length} arquivos; estado local ${localEntry?.bytes ?? 0} bytes`);
  const pgPath = path.join(path.resolve(args.bundleDir), pgEntry.name);
  const envelope = JSON.parse((await import('node:fs')).readFileSync(pgPath, 'utf8'));
  let wrongRejected = false;
  try { decryptPgEnvelope(envelope, 'Wrong-Offsite-Passphrase-2026!'); } catch { wrongRejected = true; }
  if (!wrongRejected) throw new Error('wrong passphrase was accepted for downloaded PG backup');
  check('Senha incorreta rejeitada no backup baixado do Drive', 'AES-256-GCM auth tag inválido');

  await admin.connect();
  // Use UTF8 with C locale so real external content (emoji/Unicode) restores on any local cluster.
  await admin.query(`CREATE DATABASE "${dbName}" WITH ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0`);
  const restoreUrl = urlForDb(dbName);
  await applySchema(restoreUrl);
  const restored = await restorePgBackup({
    databaseUrl: restoreUrl,
    passphrase,
    inputFile: pgPath,
    allowNonEmpty: true, // target has only the migration-seeded mcp_snapshot_revision row; replace is transactional
  });
  check('Restauração do PostgreSQL do Drive em banco limpo', `${restored.tables.length} tabelas, ${restored.totalRows} linhas, digests idênticos ao backup`);
  check('Schema do backup compatível com staging', `migrações ${restored.schemaVersions.join(', ')}`);

  const output = {
    ok: true,
    finishedAt: new Date().toISOString(),
    bundleManifestCreatedAt: bundle.manifest.createdAtIso,
    localStateSha256: localEntry?.sha256 || null,
    postgresCiphertextSha256: envelope.ciphertextSha256,
    restoredTables: restored.tables.map((item) => item.table),
    restoredRows: restored.totalRows,
    results,
  };
  const reportPath = path.join(path.resolve(args.bundleDir), '..', 'restore-proof.json');
  (await import('node:fs')).writeFileSync(reportPath, JSON.stringify(output, null, 2));
  console.log(`Offsite restore: ${results.length}/${results.length} PASS`);
  console.log(`Evidence: ${reportPath}`);
} catch (error) {
  console.error(`Offsite restore failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`).catch(() => {});
  await admin.end().catch(() => {});
}
