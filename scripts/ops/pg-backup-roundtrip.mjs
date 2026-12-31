#!/usr/bin/env node
/**
 * Local synthetic roundtrip proof for the portable encrypted PostgreSQL backup.
 * Refuses non-loopback databases. Creates and drops two disposable databases.
 *
 * Run with: npx tsx scripts/ops/pg-backup-roundtrip.mjs
 * Environment: PG_BACKUP_TEST_DATABASE_URL or DATABASE_URL (loopback synthetic admin DB).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import pg from 'pg';
import { createV3PostgresRepository } from '../../server/persistence/v3Schema.ts';
import { MCP_POSTGRES_MIGRATIONS } from '../../server/mcp/pgBackend.ts';
import { OWNER_SESSION_SCHEMA, OwnerSessionRepository } from '../../server/auth/ownerSessionRepository.ts';
import {
  createPgBackup,
  decryptPgEnvelope,
  restorePgBackup,
} from './pg-backup.mjs';

const { Client } = pg;
const baseUrl = (process.env.PG_BACKUP_TEST_DATABASE_URL || process.env.DATABASE_URL || '').trim();
if (!baseUrl) {
  console.error('PG_BACKUP_TEST_DATABASE_URL or DATABASE_URL is required.');
  process.exit(2);
}
const parsedBase = new URL(baseUrl);
if (!['127.0.0.1', 'localhost', '::1'].includes(parsedBase.hostname) || parsedBase.protocol !== 'postgresql:') {
  console.error('Roundtrip proof only accepts a loopback synthetic PostgreSQL URL.');
  process.exit(2);
}
const passphrase = 'Synthetic-Backup-Roundtrip-Pass-2026!';
const suffix = crypto.randomBytes(4).toString('hex');
const sourceDb = `meta_pgbackup_src_${suffix}`;
const targetDb = `meta_pgbackup_dst_${suffix}`;
const urlForDb = (dbName) => {
  const next = new URL(baseUrl);
  next.pathname = `/${dbName}`;
  return next.toString();
};
const admin = new Client({ connectionString: urlForDb('postgres') });
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meta-pgbackup-roundtrip-'));
const backupFile = path.join(tempDir, 'staging.pgbackup.json');
const tamperedFile = path.join(tempDir, 'tampered.pgbackup.json');
const results = [];
const check = (name, detail) => {
  results.push({ name, status: 'PASS', detail });
  console.log(`[PASS] ${name}${detail ? ` — ${detail}` : ''}`);
};

async function applySchema(databaseUrl, seed = true) {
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
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    for (const statement of MCP_POSTGRES_MIGRATIONS) await client.query(statement);
    await client.query(OWNER_SESSION_SCHEMA);
    if (!seed) return;
    await client.query(`INSERT INTO orion_token_usage_daily (date_key, model, prompt_tokens, output_tokens, cached_tokens, request_count)
      VALUES ('2026-12-31', 'synthetic-model', 120, 80, 5, 2)`);
    await client.query(`INSERT INTO automation_rules (id, name, kind, enabled, paused, config_json)
      VALUES ('rule-synthetic-1', 'Regra sintética', 'custom_routine', TRUE, FALSE, '{"timezone":"America/Sao_Paulo","hour":9,"apiKey":"synthetic-api-secret","nested":{"refresh_token":"synthetic-refresh-token"}}'::jsonb)`);
    await client.query(`INSERT INTO automation_control (key, value_json)
      VALUES ('kill_switch', '{"active":false,"reason":"synthetic"}'::jsonb)`);
    await client.query(`INSERT INTO backup_snapshots_meta (id, sha256, byte_size, schema_version, account_id, label, domains_json, integrity_status)
      VALUES ('bkp-synthetic', $1, 1234, 2, 'synthetic-account', 'Roundtrip QA', '["missions","habits"]'::jsonb, 'verified')`, ['a'.repeat(64)]);
    await client.query(`INSERT INTO mcp_policies (domain, policy) VALUES ('tasks', 'read_only') ON CONFLICT (domain) DO UPDATE SET policy = EXCLUDED.policy`);
    const rawSessionToken = `meta_session_${'x'.repeat(43)}`;
    const syntheticTokenHash = crypto.createHash('sha256').update(rawSessionToken, 'utf8').digest('hex');
    await client.query(`INSERT INTO meta_owner_sessions (id, owner_subject, token_hash, expires_at)
      VALUES ('00000000-0000-4000-8000-000000000001', 'synthetic-owner', $1, NOW() + INTERVAL '1 hour')`, [syntheticTokenHash]);
    await client.query(`INSERT INTO mcp_tokens (id, label, prefix, token_hash, scopes)
      VALUES ('mcp-synthetic-token', 'Synthetic token', 'meta_mcp_', $1, '["read"]'::jsonb)`, ['c'.repeat(64)]);
    await client.query(`INSERT INTO integration_connections
      (account_id, provider, status, auth_kind, external_account_label, scopes_json, credentials_encrypted, settings_json)
      VALUES ('synthetic-account', 'gmail', 'connected', 'oauth2', 'synthetic@example.test', '["https://www.googleapis.com/auth/gmail.readonly"]'::jsonb,
              'synthetic-integration-refresh-token', '{"authorizedRepos":["owner/repo"]}'::jsonb)`);
    await client.query(`INSERT INTO integration_oauth_states
      (state, account_id, provider, level, code_verifier, redirect_uri, scopes_json, expires_at)
      VALUES ('int_synthetic_state', 'synthetic-account', 'gmail', 'gmail_read', 'synthetic-code-verifier',
              'https://staging.example.test/api/auth/google/callback', '["https://www.googleapis.com/auth/gmail.readonly"]'::jsonb, NOW() + INTERVAL '10 minutes')`);
  } finally {
    await client.end();
  }
}

async function tableCounts(databaseUrl) {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const result = await client.query(`SELECT table_schema, table_name FROM information_schema.tables
      WHERE table_type='BASE TABLE' AND table_schema NOT IN ('pg_catalog','information_schema')
      ORDER BY table_schema, table_name`);
    const counts = {};
    for (const row of result.rows) {
      const qual = `"${row.table_schema}"."${row.table_name}"`;
      const count = await client.query(`SELECT COUNT(*)::int AS count FROM ${qual}`);
      counts[`${row.table_schema}.${row.table_name}`] = Number(count.rows[0].count);
    }
    return counts;
  } finally {
    await client.end();
  }
}

try {
  await admin.connect();
  await admin.query(`CREATE DATABASE "${sourceDb}" WITH ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0`);
  await admin.query(`CREATE DATABASE "${targetDb}" WITH ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0`);
  const sourceUrl = urlForDb(sourceDb);
  const targetUrl = urlForDb(targetDb);
  await applySchema(sourceUrl, true);
  await applySchema(targetUrl, false);
  // Simulate an active session that already exists in the restore target before rollback.
  {
    const preexisting = new Client({ connectionString: targetUrl });
    await preexisting.connect();
    try {
      await preexisting.query(
        `INSERT INTO meta_owner_sessions (id, owner_subject, token_hash, expires_at)
         VALUES ('00000000-0000-4000-8000-000000000002', 'synthetic-owner', $1, NOW() + INTERVAL '1 hour')`,
        ['d'.repeat(64)],
      );
    } finally {
      await preexisting.end();
    }
  }

  const sourceCountsBefore = await tableCounts(sourceUrl);
  const created = await createPgBackup({ databaseUrl: sourceUrl, passphrase, outputFile: backupFile, label: 'roundtrip-qa' });
  check('Backup lógico criptografado criado', `${created.tables.length} tabelas, ${created.totalRows} linhas, ${created.bytes} bytes, SHA-256 ${created.ciphertextSha256.slice(0, 12)}…`);
  const envelope = JSON.parse(fs.readFileSync(backupFile, 'utf8'));
  const rawText = fs.readFileSync(backupFile, 'utf8');
  if (rawText.includes('Regra sintética') || rawText.includes('synthetic-owner') || rawText.includes('Roundtrip QA')) {
    throw new Error('plaintext synthetic data leaked into encrypted backup');
  }
  check('Envelope não contém dados sintéticos em texto claro', `formato=${envelope.format}, algoritmo=${envelope.algorithm}`);

  const decryptedPayload = decryptPgEnvelope(envelope, passphrase);
  const serializedPayload = JSON.stringify(decryptedPayload);
  if (decryptedPayload.tables.some((table) => ['meta_owner_sessions', 'mcp_tokens', 'integration_connections', 'integration_oauth_states'].includes(table.name))) {
    throw new Error('auth/session/integration credential tables leaked into backup payload');
  }
  if (serializedPayload.includes('synthetic-api-secret') || serializedPayload.includes('synthetic-refresh-token') || serializedPayload.includes('synthetic-integration-refresh-token') || serializedPayload.includes('synthetic-code-verifier') || serializedPayload.includes('b'.repeat(64)) || serializedPayload.includes('c'.repeat(64))) {
    throw new Error('sensitive JSON credentials leaked into backup payload');
  }
  const sanitizedRule = JSON.parse(decryptedPayload.tables.find((table) => table.name === 'automation_rules').rowsJson)[0]?.config_json || {};
  if ('apiKey' in sanitizedRule || 'refresh_token' in (sanitizedRule.nested || {})) {
    throw new Error('sensitive JSON keys were not stripped from automation rule');
  }
  check('Sessions, MCP tokens, OAuth connections and sensitive JSON keys excluded/sanitized', 'meta_owner_sessions/mcp_tokens/integration_connections/integration_oauth_states absent; apiKey and refresh_token removed from config_json');

  let wrongPassRejected = false;
  try { decryptPgEnvelope(envelope, 'Wrong-Passphrase-2026!'); } catch { wrongPassRejected = true; }
  if (!wrongPassRejected) throw new Error('wrong passphrase was accepted');
  check('Senha incorreta rejeitada', 'AES-256-GCM auth tag inválido');

  const tampered = JSON.parse(JSON.stringify(envelope));
  const mid = Math.floor(tampered.ciphertextBase64.length / 2);
  tampered.ciphertextBase64 = tampered.ciphertextBase64.slice(0, mid) + (tampered.ciphertextBase64[mid] === 'A' ? 'B' : 'A') + tampered.ciphertextBase64.slice(mid + 1);
  fs.writeFileSync(tamperedFile, JSON.stringify(tampered));
  let tamperRejected = false;
  try { await restorePgBackup({ databaseUrl: targetUrl, passphrase, inputFile: tamperedFile }); } catch { tamperRejected = true; }
  if (!tamperRejected) throw new Error('tampered backup was accepted');
  check('Arquivo adulterado rejeitado', 'checksum/auth tag inválidos');

  // Target is schema-empty except for the migration-seeded mcp_snapshot_revision row.
  const restored = await restorePgBackup({ databaseUrl: targetUrl, passphrase, inputFile: backupFile, allowNonEmpty: true });
  check('Restauração em banco limpo com verificação por tabela', `${restored.tables.length} tabelas, ${restored.totalRows} linhas, digests idênticos`);
  const targetCounts = await tableCounts(targetUrl);
  for (const [table, count] of Object.entries(restored.tables.reduce((acc, item) => ({ ...acc, [item.table]: item.rowCount }), {}))) {
    if (targetCounts[table] !== count || sourceCountsBefore[table] !== count) {
      throw new Error(`row count mismatch for ${table}: source=${sourceCountsBefore[table]} target=${targetCounts[table]} restored=${count}`);
    }
  }
  check('Contagens de origem e destino coincidem', 'todas as tabelas do backup conferidas');

  const targetClient = new Client({ connectionString: targetUrl });
  await targetClient.connect();
  try {
    const sessionCount = await targetClient.query('SELECT COUNT(*)::int AS count FROM meta_owner_sessions');
    const tokenCount = await targetClient.query('SELECT COUNT(*)::int AS count FROM mcp_tokens');
    const connectionCount = await targetClient.query('SELECT COUNT(*)::int AS count FROM integration_connections');
    const oauthStateCount = await targetClient.query('SELECT COUNT(*)::int AS count FROM integration_oauth_states');
    const rawSessionToken = `meta_session_${'x'.repeat(43)}`;
    const authRepo = new OwnerSessionRepository(targetClient);
    const authenticated = await authRepo.authenticate(rawSessionToken);
    if (sessionCount.rows[0].count !== 0 || tokenCount.rows[0].count !== 0 || connectionCount.rows[0].count !== 0 || oauthStateCount.rows[0].count !== 0 || authenticated !== null) {
      throw new Error(`auth state was restored unexpectedly: sessions=${sessionCount.rows[0].count}, tokens=${tokenCount.rows[0].count}, integrations=${connectionCount.rows[0].count}, oauthStates=${oauthStateCount.rows[0].count}`);
    }
  } finally {
    await targetClient.end();
  }
  check('Restore does not reactivate old sessions, MCP tokens or OAuth connections', 'meta_owner_sessions=0, mcp_tokens=0, integration_connections=0, integration_oauth_states=0, authenticate(token)=null');

  let nonEmptyRejected = false;
  try { await restorePgBackup({ databaseUrl: targetUrl, passphrase, inputFile: backupFile }); } catch (error) {
    nonEmptyRejected = String(error instanceof Error ? error.message : error).includes('TARGET_NOT_EMPTY');
  }
  if (!nonEmptyRejected) throw new Error('restore into non-empty target was not rejected');
  check('Restauração recusada em destino não vazio', 'TARGET_NOT_EMPTY sem --allow-non-empty');

  const output = {
    ok: true,
    finishedAt: new Date().toISOString(),
    backupFileBytes: fs.statSync(backupFile).size,
    ciphertextSha256: envelope.ciphertextSha256,
    tables: restored.tables.map((item) => item.table),
    totalRows: restored.totalRows,
    results,
  };
  fs.writeFileSync(path.join(tempDir, 'report.json'), JSON.stringify(output, null, 2));
  console.log(`PG backup roundtrip: ${results.length}/${results.length} PASS`);
  console.log(`Evidence: ${path.join(tempDir, 'report.json')}`);
} catch (error) {
  console.error(`PG backup roundtrip failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await admin.query(`DROP DATABASE IF EXISTS "${sourceDb}" WITH (FORCE)`).catch(() => {});
  await admin.query(`DROP DATABASE IF EXISTS "${targetDb}" WITH (FORCE)`).catch(() => {});
  await admin.end().catch(() => {});
}
