#!/usr/bin/env node
/**
 * META 3.0 — encrypted logical PostgreSQL backup/restore (AES-256-GCM).
 *
 * Portable Node + pg implementation (no pg_dump dependency). Captures all base tables
 * in non-system schemas, per-table JSONB data, row-count/MD5 digests, sequences and
 * schema migration versions. Restores only into an empty target with matching schema
 * and verifies every table digest inside the restore transaction.
 *
 * Environment:
 *   DATABASE_URL (or PG_BACKUP_DATABASE_URL)  Isolated staging database. Never printed.
 *   BACKUP_PASSPHRASE                         Required for backup/restore. Never printed.
 *
 * CLI:
 *   node scripts/ops/pg-backup.mjs backup --out <file.pgbackup.json>
 *   node scripts/ops/pg-backup.mjs inspect --in <file.pgbackup.json>
 *   node scripts/ops/pg-backup.mjs restore --in <file.pgbackup.json> [--allow-non-empty]
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Client } = pg;
export const PG_BACKUP_FORMAT = 'META_PG_BACKUP_V1';
export const PG_BACKUP_PAYLOAD_FORMAT = 'META_PG_BACKUP_PAYLOAD_V1';
export const PG_BACKUP_VERSION = 1;
const KDF_ITERATIONS = 310_000;
const SYSTEM_SCHEMAS = new Set(['pg_catalog', 'information_schema', 'pg_toast']);
const MIGRATIONS_TABLE = { schema: 'public', name: 'v3_schema_migrations' };
/**
 * Authentication/session stores are intentionally never exported or restored.
 * Restoring an old backup must not reactivate previously issued sessions or MCP tokens.
 */
const EXCLUDED_AUTH_TABLES = new Set([
  'public.meta_owner_sessions',
  'public.mcp_tokens',
  // OAuth connections and in-flight PKCE states are credentials; never restore them.
  'public.integration_connections',
  'public.integration_oauth_states',
]);
const SENSITIVE_JSON_KEY_RE =
  /(^|_)(authorization|access_token|refresh_token|id_token|session_token|token_hash|api_key|apikey|client_secret|private_key|secret|password|passphrase|credential|cookie)($|_)|^token$/i;

export function isSensitiveBackupKey(key) {
  return SENSITIVE_JSON_KEY_RE.test(String(key));
}

export function sanitizeBackupJson(value) {
  if (Array.isArray(value)) return value.map(sanitizeBackupJson);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, child] of Object.entries(value)) {
      if (isSensitiveBackupKey(key)) continue;
      out[key] = sanitizeBackupJson(child);
    }
    return out;
  }
  return value;
}

function quoteIdent(value) {
  return `"${String(value).replace(/"/g, '""')}"`;
}
function qualified(schema, name) {
  return `${quoteIdent(schema)}.${quoteIdent(name)}`;
}
function isSystemSchema(schema) {
  return SYSTEM_SCHEMAS.has(schema) || schema.startsWith('pg_toast') || schema.startsWith('pg_temp_');
}
function assertPassphrase(passphrase) {
  if (typeof passphrase !== 'string' || passphrase.length < 12) {
    throw new Error('BACKUP_PASSPHRASE must contain at least 12 characters.');
  }
  return passphrase;
}
function deriveKey(passphrase, salt, iterations) {
  return crypto.pbkdf2Sync(passphrase, salt, iterations, 32, 'sha256');
}
function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}
function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]));
  }
  return value;
}
/**
 * Logical row digest computed in Node so it is independent of PostgreSQL
 * jsonb text formatting/key ordering and session timezone differences.
 */
function canonicalRowsDigest(rows) {
  const lines = rows.map((row) => JSON.stringify(canonicalize(row))).sort();
  return crypto.createHash('md5').update(lines.join('\n')).digest('hex');
}

export function encryptPgPayload(payload, passphrase) {
  const secret = assertPassphrase(passphrase);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const createdAtIso = new Date().toISOString();
  const aad = Buffer.from(`${PG_BACKUP_FORMAT}:${PG_BACKUP_VERSION}:${createdAtIso}`, 'utf8');
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(secret, salt, KDF_ITERATIONS), iv);
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    format: PG_BACKUP_FORMAT,
    version: PG_BACKUP_VERSION,
    algorithm: 'AES-256-GCM',
    kdf: { name: 'PBKDF2-SHA-256', iterations: KDF_ITERATIONS, saltBase64: salt.toString('base64') },
    createdAtIso,
    ivBase64: iv.toString('base64'),
    authTagBase64: authTag.toString('base64'),
    ciphertextBase64: ciphertext.toString('base64'),
    ciphertextSha256: sha256Hex(ciphertext),
  };
}

export function decryptPgEnvelope(envelope, passphrase) {
  const secret = assertPassphrase(passphrase);
  if (!envelope || envelope.format !== PG_BACKUP_FORMAT || envelope.version !== PG_BACKUP_VERSION) {
    throw new Error('Unsupported PG backup format.');
  }
  if (envelope.algorithm !== 'AES-256-GCM' || envelope.kdf?.name !== 'PBKDF2-SHA-256') {
    throw new Error('Unsupported PG backup cryptography.');
  }
  const salt = Buffer.from(String(envelope.kdf.saltBase64 || ''), 'base64');
  const iv = Buffer.from(String(envelope.ivBase64 || ''), 'base64');
  const authTag = Buffer.from(String(envelope.authTagBase64 || ''), 'base64');
  const ciphertext = Buffer.from(String(envelope.ciphertextBase64 || ''), 'base64');
  if (salt.length !== 16 || iv.length !== 12 || authTag.length !== 16 || ciphertext.length === 0) {
    throw new Error('Malformed PG backup envelope.');
  }
  if (envelope.ciphertextSha256 !== sha256Hex(ciphertext)) {
    throw new Error('PG backup ciphertext checksum mismatch.');
  }
  const aad = Buffer.from(`${PG_BACKUP_FORMAT}:${PG_BACKUP_VERSION}:${envelope.createdAtIso}`, 'utf8');
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(secret, salt, Number(envelope.kdf.iterations) || KDF_ITERATIONS), iv);
    decipher.setAAD(aad);
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const payload = JSON.parse(plaintext);
    if (payload?.format !== PG_BACKUP_PAYLOAD_FORMAT || payload?.version !== PG_BACKUP_VERSION) {
      throw new Error('Unsupported PG backup payload format.');
    }
    return payload;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Unsupported PG backup payload')) throw error;
    throw new Error('Falha ao descriptografar backup PG (senha incorreta ou arquivo adulterado).');
  }
}

async function listTables(client) {
  const result = await client.query(
    `SELECT table_schema, table_name
       FROM information_schema.tables
      WHERE table_type = 'BASE TABLE'
      ORDER BY table_schema, table_name`,
  );
  return result.rows
    .map((row) => ({ schema: String(row.table_schema), name: String(row.table_name) }))
    .filter((table) => !isSystemSchema(table.schema));
}

async function readSchemaMigrations(client, tables) {
  const exists = tables.some((table) => table.schema === MIGRATIONS_TABLE.schema && table.name === MIGRATIONS_TABLE.name);
  if (!exists) return { exists: false, versions: [] };
  const result = await client.query(
    `SELECT version, name, checksum FROM ${qualified(MIGRATIONS_TABLE.schema, MIGRATIONS_TABLE.name)} ORDER BY version`,
  );
  return {
    exists: true,
    versions: result.rows.map((row) => ({
      version: Number(row.version),
      name: String(row.name),
      checksum: String(row.checksum),
    })),
  };
}

async function readTableSnapshot(client, table) {
  const qual = qualified(table.schema, table.name);
  const rowsResult = await client.query(
    `SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb)::text AS rows_json FROM ${qual} t`,
  );
  const rawRows = JSON.parse(String(rowsResult.rows[0]?.rows_json ?? '[]'));
  const rows = sanitizeBackupJson(rawRows);
  return {
    schema: table.schema,
    name: table.name,
    rowCount: rows.length,
    digest: canonicalRowsDigest(rows),
    rowsJson: JSON.stringify(rows),
  };
}

async function readSequences(client) {
  const result = await client.query(
    `SELECT schemaname, sequencename, last_value
       FROM pg_sequences
      ORDER BY schemaname, sequencename`,
  );
  return result.rows
    .filter((row) => !isSystemSchema(String(row.schemaname)))
    .map((row) => ({
      schema: String(row.schemaname),
      name: String(row.sequencename),
      lastValue: row.last_value === null || row.last_value === undefined ? null : Number(row.last_value),
    }));
}

async function readForeignKeys(client) {
  const result = await client.query(
    `SELECT tc.table_schema, tc.table_name,
            ccu.table_schema AS ref_schema, ccu.table_name AS ref_table
       FROM information_schema.table_constraints tc
       JOIN information_schema.constraint_column_usage ccu
         ON ccu.constraint_name = tc.constraint_name
        AND ccu.table_schema = tc.table_schema
      WHERE tc.constraint_type = 'FOREIGN KEY'`,
  );
  return result.rows.map((row) => ({
    schema: String(row.table_schema),
    name: String(row.table_name),
    refSchema: String(row.ref_schema),
    refName: String(row.ref_table),
  }));
}

function tableKey(table) {
  return `${table.schema}.${table.name}`;
}

function orderTablesByForeignKeys(tables, foreignKeys) {
  const keys = tables.map(tableKey);
  const set = new Set(keys);
  const deps = new Map(keys.map((key) => [key, new Set()]));
  for (const fk of foreignKeys) {
    const child = `${fk.schema}.${fk.name}`;
    const parent = `${fk.refSchema}.${fk.refName}`;
    if (child !== parent && set.has(child) && set.has(parent)) deps.get(child).add(parent);
  }
  const result = [];
  const visited = new Set();
  const visiting = new Set();
  const visit = (key) => {
    if (visited.has(key)) return;
    if (visiting.has(key)) return; // cycle: append remaining later
    visiting.add(key);
    for (const dep of deps.get(key) || []) visit(dep);
    visiting.delete(key);
    visited.add(key);
    result.push(key);
  };
  for (const key of keys) visit(key);
  for (const key of keys) if (!visited.has(key)) result.push(key);
  return result;
}

export async function createPgBackup({ databaseUrl, passphrase, outputFile, label = 'staging' }) {
  const connectionString = (databaseUrl || '').trim();
  if (!connectionString) throw new Error('DATABASE_URL (or PG_BACKUP_DATABASE_URL) is required.');
  const secret = assertPassphrase(passphrase);
  const client = new Client({ connectionString, connectionTimeoutMillis: 15_000 });
  await client.connect();
  try {
    // Digest/JSON timestamp text must be independent of the server/session timezone.
    await client.query("SET TIME ZONE 'UTC'");
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const allTables = await listTables(client);
    const migrations = await readSchemaMigrations(client, allTables);
    const dataTables = allTables.filter(
      (table) =>
        !(table.schema === MIGRATIONS_TABLE.schema && table.name === MIGRATIONS_TABLE.name) &&
        !EXCLUDED_AUTH_TABLES.has(tableKey(table)),
    );
    const tables = [];
    for (const table of dataTables) tables.push(await readTableSnapshot(client, table));
    const foreignKeys = await readForeignKeys(client);
    const sequences = await readSequences(client);
    await client.query('COMMIT');

    const payload = {
      format: PG_BACKUP_PAYLOAD_FORMAT,
      version: PG_BACKUP_VERSION,
      createdAtIso: new Date().toISOString(),
      label,
      schemaMigrations: migrations,
      tableOrder: orderTablesByForeignKeys(dataTables, foreignKeys),
      tables,
      sequences,
    };
    const envelope = encryptPgPayload(payload, secret);
    const target = path.resolve(outputFile);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, JSON.stringify(envelope, null, 2), { mode: 0o600 });
    return {
      file: target,
      format: envelope.format,
      createdAtIso: envelope.createdAtIso,
      bytes: fs.statSync(target).size,
      ciphertextSha256: envelope.ciphertextSha256,
      tables: tables.map((table) => ({ table: `${table.schema}.${table.name}`, rowCount: table.rowCount })),
      totalRows: tables.reduce((sum, table) => sum + table.rowCount, 0),
      schemaVersions: migrations.versions.map((entry) => entry.version),
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await client.end().catch(() => {});
  }
}

export function inspectPgBackupFile(inputFile) {
  const envelope = JSON.parse(fs.readFileSync(path.resolve(inputFile), 'utf8'));
  if (envelope?.format !== PG_BACKUP_FORMAT || envelope?.version !== PG_BACKUP_VERSION) {
    throw new Error('Unsupported PG backup format.');
  }
  return {
    format: envelope.format,
    version: envelope.version,
    algorithm: envelope.algorithm,
    createdAtIso: envelope.createdAtIso,
    ciphertextSha256: envelope.ciphertextSha256,
    bytes: fs.statSync(path.resolve(inputFile)).size,
  };
}

async function verifyDigest(client, table) {
  const qual = qualified(table.schema, table.name);
  const result = await client.query(`SELECT to_jsonb(t) AS row_json FROM ${qual} t`);
  const rows = result.rows.map((row) => row.row_json);
  return {
    rowCount: rows.length,
    digest: canonicalRowsDigest(rows),
  };
}

export async function restorePgBackup({ databaseUrl, passphrase, inputFile, allowNonEmpty = false }) {
  const connectionString = (databaseUrl || '').trim();
  if (!connectionString) throw new Error('DATABASE_URL (or PG_BACKUP_DATABASE_URL) is required.');
  const envelope = JSON.parse(fs.readFileSync(path.resolve(inputFile), 'utf8'));
  const payload = decryptPgEnvelope(envelope, passphrase);
  const client = new Client({ connectionString, connectionTimeoutMillis: 15_000 });
  await client.connect();
  try {
    await client.query("SET TIME ZONE 'UTC'");
    const targetTables = await listTables(client);
    const targetKeys = new Set(targetTables.map(tableKey));
    for (const table of payload.tables || []) {
      if (!targetKeys.has(tableKey(table))) throw new Error(`SCHEMA_MISSING_TABLE: ${tableKey(table)}`);
    }
    if (payload.schemaMigrations?.exists) {
      const targetMigrations = await readSchemaMigrations(client, targetTables);
      if (!targetMigrations.exists) throw new Error('SCHEMA_MIGRATIONS_MISSING');
      const expected = JSON.stringify(payload.schemaMigrations.versions);
      const actual = JSON.stringify(targetMigrations.versions);
      if (expected !== actual) throw new Error('SCHEMA_MIGRATIONS_MISMATCH: target schema does not match backup');
    }
    if (!allowNonEmpty) {
      for (const table of payload.tables || []) {
        const countResult = await client.query(`SELECT COUNT(*)::int AS count FROM ${qualified(table.schema, table.name)}`);
        if (Number(countResult.rows[0]?.count ?? 0) > 0) {
          throw new Error(`TARGET_NOT_EMPTY: ${tableKey(table)} tem dados; restauração recusada sem --allow-non-empty`);
        }
      }
    }
    const tableByKey = new Map((payload.tables || []).map((table) => [tableKey(table), table]));
    const orderedKeys = (payload.tableOrder || []).filter((key) => tableByKey.has(key));
    for (const key of tableByKey.keys()) if (!orderedKeys.includes(key)) orderedKeys.push(key);

    await client.query('BEGIN');
    try {
      if (allowNonEmpty) {
        // Explicit replace mode is transactional: a failed restore rolls back to prior data.
        for (const key of [...orderedKeys].reverse()) {
          const table = tableByKey.get(key);
          await client.query(`DELETE FROM ${qualified(table.schema, table.name)}`);
        }
      }
      // Never carry sessions/tokens across a restore; clear any pre-existing auth rows in target.
      for (const authKey of EXCLUDED_AUTH_TABLES) {
        if (!targetKeys.has(authKey)) continue;
        const [schema, name] = authKey.split('.');
        await client.query(`DELETE FROM ${qualified(schema, name)}`);
      }
      for (const key of orderedKeys) {
        const table = tableByKey.get(key);
        const qual = qualified(table.schema, table.name);
        await client.query(
          `INSERT INTO ${qual} SELECT * FROM jsonb_populate_recordset(NULL::${qual}, $1::jsonb)`,
          [table.rowsJson],
        );
      }
      for (const sequence of payload.sequences || []) {
        if (sequence.lastValue === null || sequence.lastValue === undefined) continue;
        await client.query('SELECT setval($1::regclass, $2::bigint, true)', [
          qualified(sequence.schema, sequence.name),
          sequence.lastValue,
        ]);
      }
      for (const table of payload.tables || []) {
        const actual = await verifyDigest(client, table);
        if (actual.rowCount !== table.rowCount || actual.digest !== table.digest) {
          throw new Error(`RESTORE_DIGEST_MISMATCH: ${tableKey(table)}`);
        }
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    }
    return {
      ok: true,
      createdAtIso: payload.createdAtIso,
      schemaVersions: (payload.schemaMigrations?.versions || []).map((entry) => entry.version),
      tables: (payload.tables || []).map((table) => ({ table: tableKey(table), rowCount: table.rowCount, digest: table.digest })),
      totalRows: (payload.tables || []).reduce((sum, table) => sum + table.rowCount, 0),
    };
  } finally {
    await client.end().catch(() => {});
  }
}

function parseCli(argv) {
  const command = argv[0];
  const options = { command, allowNonEmpty: false };
  for (let i = 1; i < argv.length; i += 1) {
    if (argv[i] === '--out' && argv[i + 1]) options.out = argv[++i];
    else if (argv[i] === '--in' && argv[i + 1]) options.input = argv[++i];
    else if (argv[i] === '--allow-non-empty') options.allowNonEmpty = true;
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  return options;
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  try {
    const options = parseCli(process.argv.slice(2));
    const databaseUrl = (process.env.PG_BACKUP_DATABASE_URL || process.env.DATABASE_URL || '').trim();
    const passphrase = process.env.BACKUP_PASSPHRASE || '';
    if (options.command === 'backup') {
      if (!options.out) throw new Error('--out <file.pgbackup.json> is required.');
      const result = await createPgBackup({ databaseUrl, passphrase, outputFile: options.out });
      console.log(JSON.stringify({ ok: true, ...result }));
    } else if (options.command === 'inspect') {
      if (!options.input) throw new Error('--in <file.pgbackup.json> is required.');
      console.log(JSON.stringify({ ok: true, ...inspectPgBackupFile(options.input) }));
    } else if (options.command === 'restore') {
      if (!options.input) throw new Error('--in <file.pgbackup.json> is required.');
      const result = await restorePgBackup({ databaseUrl, passphrase, inputFile: options.input, allowNonEmpty: options.allowNonEmpty });
      console.log(JSON.stringify(result));
    } else {
      console.error('Usage: node scripts/ops/pg-backup.mjs <backup|inspect|restore> [--out file | --in file] [--allow-non-empty]');
      process.exit(2);
    }
  } catch (error) {
    console.error(`pg-backup failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    process.exit(1);
  }
}
