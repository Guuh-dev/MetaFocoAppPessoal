import crypto from 'node:crypto';
import type { McpStore } from './store';
import {
  ALL_MCP_SCOPES,
  type McpPublicToken,
  type McpScope,
  type McpTokenRecord,
} from './types';

export const MCP_TOKEN_PREFIX = 'meta_mcp_';
const VALID_SCOPE_SET = new Set<string>(ALL_MCP_SCOPES);
const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/i;

export function hashMcpToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function timingSafeHashEquals(expectedHex: string, providedHex: string): boolean {
  if (!SHA256_HEX_REGEX.test(expectedHex) || !SHA256_HEX_REGEX.test(providedHex)) {
    return false;
  }
  const expectedBuf = Buffer.from(expectedHex.toLowerCase(), 'hex');
  const providedBuf = Buffer.from(providedHex.toLowerCase(), 'hex');
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

export function extractBearerTokenFromHeader(
  authHeader: string | string[] | undefined,
): string {
  const headerValue = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (typeof headerValue !== 'string') return '';
  const match = headerValue.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() ?? '';
}

export function sanitizeScopes(rawScopes: unknown): McpScope[] {
  if (!Array.isArray(rawScopes) || rawScopes.length === 0) {
    throw new Error('At least one valid MCP scope is required.');
  }
  const unique = new Set<McpScope>();
  for (const item of rawScopes) {
    if (typeof item !== 'string' || !VALID_SCOPE_SET.has(item)) {
      throw new Error('Invalid MCP scope.');
    }
    unique.add(item as McpScope);
  }
  return Array.from(unique);
}

function configuredStaticScopes(env: NodeJS.ProcessEnv): McpScope[] | null {
  try {
    return sanitizeScopes((env.MCP_STATIC_TOKEN_SCOPES || '').split(',').map((scope) => scope.trim()));
  } catch {
    return null;
  }
}

export function toPublicToken(record: McpTokenRecord, nowMs = Date.now()): McpPublicToken {
  const expired =
    typeof record.expiresAt === 'string' &&
    !Number.isNaN(Date.parse(record.expiresAt)) &&
    Date.parse(record.expiresAt) <= nowMs;
  const active = !record.revokedAt && !expired;
  return {
    id: record.id,
    label: record.label,
    prefix: record.prefix,
    scopes: [...record.scopes],
    createdAt: record.createdAt,
    ...(record.lastUsedAt ? { lastUsedAt: record.lastUsedAt } : {}),
    ...(record.expiresAt ? { expiresAt: record.expiresAt } : {}),
    ...(record.revokedAt ? { revokedAt: record.revokedAt } : {}),
    active,
  };
}

export interface CreateMcpTokenInput {
  label: string;
  scopes: unknown;
  expiresInDays?: number | null;
}

export interface CreateMcpTokenResult {
  token: string;
  record: McpPublicToken;
}

export interface VerifiedMcpToken {
  ok: true;
  tokenId: string;
  label: string;
  prefix: string;
  scopes: McpScope[];
  isStatic?: boolean;
}

export interface RejectedMcpToken {
  ok: false;
  code:
    | 'MISSING_TOKEN'
    | 'INVALID_FORMAT'
    | 'INVALID_TOKEN'
    | 'REVOKED_TOKEN'
    | 'EXPIRED_TOKEN'
    | 'INSUFFICIENT_SCOPE';
  message: string;
}

export type VerifyMcpTokenResult = VerifiedMcpToken | RejectedMcpToken;

export class McpTokenService {
  constructor(
    private readonly store: McpStore,
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {}

  public isStaticTokenConfigured(): boolean {
    return SHA256_HEX_REGEX.test((this.env.MCP_STATIC_TOKEN_HASH || '').trim()) && configuredStaticScopes(this.env) !== null;
  }

  public createToken(input: CreateMcpTokenInput): CreateMcpTokenResult {
    const cleanLabel = String(input.label || '')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 64);
    if (!cleanLabel) {
      throw new Error('Token label is required.');
    }

    const scopes = sanitizeScopes(input.scopes);
    const secretPart = crypto.randomBytes(32).toString('base64url');
    const rawToken = `${MCP_TOKEN_PREFIX}${secretPart}`;
    const tokenHash = hashMcpToken(rawToken);
    const prefix = `${MCP_TOKEN_PREFIX}${secretPart.slice(0, 6)}...${secretPart.slice(-4)}`;
    const nowMs = this.store.nowMs();
    const createdAt = new Date(nowMs).toISOString();

    let expiresAt: string | undefined;
    if (
      typeof input.expiresInDays === 'number' &&
      Number.isFinite(input.expiresInDays) &&
      input.expiresInDays > 0
    ) {
      const clampedDays = Math.min(365, Math.max(1, Math.round(input.expiresInDays)));
      expiresAt = new Date(nowMs + clampedDays * 24 * 60 * 60 * 1000).toISOString();
    }

    const record: McpTokenRecord = {
      id: `tok_${crypto.randomUUID()}`,
      label: cleanLabel,
      prefix,
      tokenHash,
      scopes,
      createdAt,
      ...(expiresAt ? { expiresAt } : {}),
    };

    this.store.update((draft) => {
      draft.tokens.unshift(record);
    });

    return {
      token: rawToken,
      record: toPublicToken(record, nowMs),
    };
  }

  public listTokens(): McpPublicToken[] {
    const nowMs = this.store.nowMs();
    return this.store.getTokensRaw().map((record) => toPublicToken(record, nowMs));
  }

  public revokeToken(tokenId: string): McpPublicToken | null {
    const cleanId = String(tokenId || '').trim();
    if (!cleanId) return null;
    const nowMs = this.store.nowMs();
    let updated: McpTokenRecord | null = null;
    this.store.update((draft) => {
      const target = draft.tokens.find((t) => t.id === cleanId);
      if (target) {
        if (!target.revokedAt) {
          target.revokedAt = new Date(nowMs).toISOString();
        }
        updated = structuredClone(target);
      }
    });
    return updated ? toPublicToken(updated, nowMs) : null;
  }

  public verifyToken(rawToken: string, requiredScope?: McpScope): VerifyMcpTokenResult {
    const token = String(rawToken || '').trim();
    if (!token) {
      return {
        ok: false,
        code: 'MISSING_TOKEN',
        message: 'Missing Authorization: Bearer <token> header.',
      };
    }

    if (!token.startsWith(MCP_TOKEN_PREFIX) || token.length < MCP_TOKEN_PREFIX.length + 16) {
      return {
        ok: false,
        code: 'INVALID_FORMAT',
        message: 'Invalid MCP Bearer token format.',
      };
    }

    const providedHash = hashMcpToken(token);
    const nowMs = this.store.nowMs();
    const records = this.store.getTokensRaw();

    let matchedRecord: McpTokenRecord | null = null;
    for (const record of records) {
      if (timingSafeHashEquals(record.tokenHash, providedHash)) {
        matchedRecord = record;
        break;
      }
    }

    // Optional Render static fallback token hash configured via env var
    if (!matchedRecord) {
      const staticHash = (this.env.MCP_STATIC_TOKEN_HASH || '').trim();
      if (staticHash && timingSafeHashEquals(staticHash, providedHash)) {
        const staticScopes = configuredStaticScopes(this.env);
        if (!staticScopes) {
          return {
            ok: false,
            code: 'INSUFFICIENT_SCOPE',
            message: 'Static token scopes are not configured correctly.',
          };
        }
        if (requiredScope && !staticScopes.includes(requiredScope)) {
          return {
            ok: false,
            code: 'INSUFFICIENT_SCOPE',
            message: `Token does not grant required scope "${requiredScope}".`,
          };
        }
        return {
          ok: true,
          tokenId: 'tok_env_static',
          label: (this.env.MCP_STATIC_TOKEN_LABEL || 'Static Render Token').trim(),
          prefix: `${MCP_TOKEN_PREFIX}static...env`,
          scopes: staticScopes,
          isStatic: true,
        };
      }

      return {
        ok: false,
        code: 'INVALID_TOKEN',
        message: 'Unauthorized MCP Bearer token.',
      };
    }

    if (matchedRecord.revokedAt) {
      return {
        ok: false,
        code: 'REVOKED_TOKEN',
        message: 'This MCP token has been revoked.',
      };
    }

    if (matchedRecord.expiresAt) {
      const expMs = Date.parse(matchedRecord.expiresAt);
      if (!Number.isNaN(expMs) && expMs <= nowMs) {
        return {
          ok: false,
          code: 'EXPIRED_TOKEN',
          message: 'This MCP token has expired.',
        };
      }
    }

    if (requiredScope && !matchedRecord.scopes.includes(requiredScope)) {
      return {
        ok: false,
        code: 'INSUFFICIENT_SCOPE',
        message: `Token "${matchedRecord.label}" lacks required scope "${requiredScope}".`,
      };
    }

    const matchedId = matchedRecord.id;
    const usedAtIso = new Date(nowMs).toISOString();
    this.store.updateAsyncPersist((draft) => {
      const target = draft.tokens.find((t) => t.id === matchedId);
      if (target) {
        target.lastUsedAt = usedAtIso;
      }
    });

    return {
      ok: true,
      tokenId: matchedRecord.id,
      label: matchedRecord.label,
      prefix: matchedRecord.prefix,
      scopes: [...matchedRecord.scopes],
    };
  }
}
