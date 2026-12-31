/**
 * Applies the owner-session table schema to an isolated staging database.
 * Reads META_OWNER_DATABASE_URL; never prints the URL or credentials.
 */
import { Client } from 'pg';
import { OWNER_SESSION_SCHEMA } from '../../server/auth/ownerSessionRepository.ts';
import { buildSafePgPoolConfig } from '../../server/mcp/pgBackend.ts';

const connectionString = (process.env.META_OWNER_DATABASE_URL || '').trim();
if (!connectionString) {
  console.error('META_OWNER_DATABASE_URL is required (isolated staging database only).');
  process.exit(2);
}

const client = new Client(buildSafePgPoolConfig(connectionString, process.env));
try {
  await client.connect();
  await client.query(OWNER_SESSION_SCHEMA);
  const result = await client.query<{ table_name: string | null }>(
    `SELECT to_regclass('public.meta_owner_sessions')::text AS table_name`,
  );
  const exists = Boolean(result.rows[0]?.table_name);
  console.log(JSON.stringify({ ok: exists, table: 'meta_owner_sessions', exists }));
  if (!exists) process.exitCode = 1;
} catch (error) {
  console.error(`owner-session schema migration failed: ${error instanceof Error ? error.message : 'unknown error'}`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
