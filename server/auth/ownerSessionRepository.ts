import { createHash, randomBytes, randomUUID } from 'node:crypto';

/** Minimal query surface used by the owner-session repository and middleware. */
export interface SessionQuery {
  query<Row = Record<string, unknown>>(sql: string, values?: unknown[]): Promise<{ rows: Row[]; rowCount?: number | null }>;
}

export interface OwnerSession {
  id: string;
  ownerSubject: string;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
}

type SessionRow = {
  id: string;
  owner_subject: string;
  created_at: Date | string;
  expires_at: Date | string;
  revoked_at: Date | string | null;
};

export const OWNER_SESSION_SCHEMA = `CREATE TABLE IF NOT EXISTS meta_owner_sessions (
  id UUID PRIMARY KEY,
  owner_subject TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NULL,
  CHECK (expires_at > created_at)
)`;

function digestToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function toSession(row: SessionRow): OwnerSession {
  return {
    id: row.id,
    ownerSubject: row.owner_subject,
    createdAt: new Date(row.created_at),
    expiresAt: new Date(row.expires_at),
    revokedAt: row.revoked_at ? new Date(row.revoked_at) : null,
  };
}

const TOKEN_PATTERN = /^meta_session_[A-Za-z0-9_-]{43}$/;
const MAX_TTL_SECONDS = 30 * 24 * 60 * 60;

/** Database must be durable and identity authorization must happen before issue(). */
export class OwnerSessionRepository {
  constructor(private readonly db: SessionQuery) {}

  async migrate(): Promise<void> {
    await this.db.query(OWNER_SESSION_SCHEMA);
  }

  async issue(ownerSubject: string, ttlSeconds: number): Promise<{ token: string; session: OwnerSession }> {
    const subject = ownerSubject.trim();
    if (!subject || subject.length > 255 || !Number.isSafeInteger(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > MAX_TTL_SECONDS) {
      throw new Error('Invalid session parameters');
    }
    const token = `meta_session_${randomBytes(32).toString('base64url')}`;
    const id = randomUUID();
    const result = await this.db.query<SessionRow>(
      `INSERT INTO meta_owner_sessions (id, owner_subject, token_hash, expires_at)
       VALUES ($1, $2, $3, NOW() + ($4 * INTERVAL '1 second'))
       RETURNING id, owner_subject, created_at, expires_at, revoked_at`,
      [id, subject, digestToken(token), ttlSeconds],
    );
    if (!result.rows[0]) throw new Error('Session was not persisted');
    return { token, session: toSession(result.rows[0]) };
  }

  async authenticate(token: string): Promise<OwnerSession | null> {
    if (!TOKEN_PATTERN.test(token)) return null;
    const result = await this.db.query<SessionRow>(
      `SELECT id, owner_subject, created_at, expires_at, revoked_at FROM meta_owner_sessions
       WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > NOW()`,
      [digestToken(token)],
    );
    return result.rows[0] ? toSession(result.rows[0]) : null;
  }

  async revoke(ownerSubject: string, sessionId: string): Promise<boolean> {
    if (!ownerSubject.trim() || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)) return false;
    const result = await this.db.query(
      `UPDATE meta_owner_sessions SET revoked_at = NOW()
       WHERE id = $1 AND owner_subject = $2 AND revoked_at IS NULL RETURNING id`,
      [sessionId, ownerSubject.trim()],
    );
    return result.rows.length > 0;
  }
}
