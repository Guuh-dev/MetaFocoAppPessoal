import crypto from 'node:crypto';
import type { PgPoolLike } from '../mcp/pgBackend';

/**
 * P6 — Orion semantic/temporal memory store.
 *
 * Two interchangeable drivers share the same ranking/contradiction logic:
 * - `PgVectorOrionMemoryStore`: PostgreSQL + pgvector (`orion_memory_items`, migration v3).
 * - `InMemoryOrionMemoryStore`: deterministic lexical/hash-embedding fallback used in tests
 *   and environments without `DATABASE_URL`.
 *
 * Every operation requires both `accountId` and `projectId`, and all reads/writes/deletes
 * are scoped by both columns. There is no unscoped or cross-project access path.
 */

export const ORION_MEMORY_EMBEDDING_DIM = 768;
export const ORION_MEMORY_TABLE = 'orion_memory_items';
const DEFAULT_HALF_LIFE_DAYS = 30;
const DEFAULT_TEMPORAL_FLOOR = 0.25;
const DEFAULT_SEMANTIC_WEIGHT = 0.6;
const DEFAULT_LEXICAL_WEIGHT = 0.4;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;
const MAX_CONTENT_LENGTH = 20_000;
/**
 * P6-DB-02: single shared cap for scoped rows and search candidates so the in-memory and
 * pgvector drivers evaluate exactly the same maximum number of records.
 */
export const ORION_MEMORY_MAX_CANDIDATES = 1000;

export type OrionMemoryKind = 'fact' | 'preference' | 'decision' | 'event' | 'note';
export type OrionMemoryStatus = 'active' | 'superseded' | 'archived';

export interface OrionMemoryRecord {
  id: string;
  accountId: string;
  projectId: string;
  content: string;
  kind: OrionMemoryKind;
  subject: string;
  value: string;
  status: OrionMemoryStatus;
  importance: number;
  embedding: number[] | null;
  source: string;
  metadata: Record<string, unknown>;
  createdAtMs: number;
  updatedAtMs: number;
  expiresAtMs: number | null;
  supersededBy: string | null;
}

export interface OrionMemoryInput {
  id?: string;
  accountId: string;
  projectId: string;
  content: string;
  kind?: OrionMemoryKind;
  subject?: string;
  value?: string;
  importance?: number;
  embedding?: number[];
  source?: string;
  metadata?: Record<string, unknown>;
  createdAtMs?: number;
  updatedAtMs?: number;
  expiresAtMs?: number | null;
}

export interface OrionMemoryContradiction {
  existingId: string;
  existingContent: string;
  reason: 'subject_value_conflict' | 'negation_conflict';
  detail: string;
}

export interface OrionMemoryUpsertResult {
  memory: OrionMemoryRecord;
  contradictions: OrionMemoryContradiction[];
}

export interface OrionMemoryScope {
  accountId: string;
  projectId: string;
}

export interface OrionMemorySearchParams extends OrionMemoryScope {
  query?: string;
  queryEmbedding?: number[];
  nowMs?: number;
  limit?: number;
  kind?: OrionMemoryKind;
  includeExpired?: boolean;
  includeInactive?: boolean;
  halfLifeDays?: number;
  minScore?: number;
  semanticWeight?: number;
  lexicalWeight?: number;
  temporalFloor?: number;
}

export interface OrionMemorySearchHit {
  memory: OrionMemoryRecord;
  score: number;
  semanticSimilarity: number;
  lexicalSimilarity: number;
  temporalDecay: number;
  ageDays: number;
}

export interface OrionMemoryStore {
  readonly driver: 'memory' | 'pgvector' | 'unavailable';
  upsert(
    input: OrionMemoryInput,
    options?: { nowMs?: number; supersedeContradictions?: boolean },
  ): Promise<OrionMemoryUpsertResult>;
  get(params: OrionMemoryScope & { id: string }): Promise<OrionMemoryRecord | null>;
  list(
    params: OrionMemoryScope & {
      kind?: OrionMemoryKind;
      status?: OrionMemoryStatus;
      limit?: number;
    },
  ): Promise<OrionMemoryRecord[]>;
  search(params: OrionMemorySearchParams): Promise<OrionMemorySearchHit[]>;
  delete(params: OrionMemoryScope & { id: string }): Promise<boolean>;
  count(params: OrionMemoryScope & { includeInactive?: boolean }): Promise<number>;
}

// ── Validation & normalization ─────────────────────────────────────────────

export function normalizeOrionMemoryScope(scope: OrionMemoryScope): OrionMemoryScope {
  const accountId = String(scope?.accountId ?? '').trim();
  const projectId = String(scope?.projectId ?? '').trim();
  if (!accountId || accountId.length > 128) {
    throw new Error('orion_memory_invalid_account_scope');
  }
  if (!projectId || projectId.length > 128) {
    throw new Error('orion_memory_invalid_project_scope');
  }
  return { accountId, projectId };
}

function normalizeMemoryId(id: string): string {
  const value = String(id ?? '').trim();
  if (!/^[A-Za-z0-9._:-]{1,128}$/.test(value)) {
    throw new Error('orion_memory_invalid_id');
  }
  return value;
}

function assertEmbeddingDimension(embedding: number[]): number[] {
  if (!Array.isArray(embedding) || embedding.length !== ORION_MEMORY_EMBEDDING_DIM) {
    throw new Error('orion_memory_invalid_embedding_dimension');
  }
  const normalized = embedding.map((value) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error('orion_memory_invalid_embedding_value');
    }
    return value;
  });
  return normalized;
}

function clamp01(value: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(1, Math.max(0, value));
}

function safeLimit(raw: number | undefined, fallback = DEFAULT_LIMIT): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor(raw)));
}

// ── Text processing & deterministic embeddings ─────────────────────────────

const STOPWORDS = new Set([
  'a', 'o', 'e', 'de', 'da', 'do', 'das', 'dos', 'em', 'na', 'no', 'nas', 'nos',
  'um', 'uma', 'uns', 'umas', 'para', 'por', 'pelo', 'pela', 'com', 'sem', 'que',
  'se', 'ao', 'aos', 'as', 'os', 'ou', 'como', 'mais', 'mas', 'foi', 'ser', 'sao',
  'the', 'an', 'of', 'to', 'in', 'on', 'for', 'and', 'or', 'is', 'are', 'was',
  'were', 'be', 'with', 'at', 'by', 'from', 'it', 'this', 'that',
]);

const NEGATION_RE =
  /\b(nao|nunca|jamais|nenhum|nenhuma|nada|not|never|none|without|dont|doesnt|didnt|isnt|arent|wont|cant)\b/;

// ── Secret redaction (P6-SAN-01 / R4-SEC-03) ───────────────────────────────

export const ORION_MEMORY_REDACTED = '[REDACTED]';
const MAX_METADATA_DEPTH = 6;
const MAX_METADATA_KEYS = 100;
const MAX_METADATA_ARRAY_ITEMS = 100;
const MAX_METADATA_STRING = 2000;
const MAX_METADATA_SERIALIZED = 32_000;
const SECRET_METADATA_KEY_RE =
  /^(?:password|passwd|senha|secret|token|api[_-]?key|apikey|authorization|auth|auth[_-]?header|credential|credentials|private[_-]?key|database[_-]?url|connection[_-]?string|access[_-]?token|refresh[_-]?token)$/i;

/**
 * Patterns for credentials/secret material that must never be persisted in memory rows
 * nor embedded. Applied to every free-text field and metadata value before storage.
 */
const SECRET_REDACTION_PATTERNS: readonly RegExp[] = [
  // PEM private key blocks
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/gi,
  // Database / broker connection strings with (optional) credentials
  /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqps?):\/\/[^\s'"`<>]+/gi,
  // Explicit DATABASE_URL assignments
  /\bDATABASE_URL\s*[=:]\s*["']?[^\s'"`,;]+/gi,
  // Authorization headers
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\bBasic\s+[A-Za-z0-9+/=]{8,}/gi,
  // JWT
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
  // Provider API keys
  /\bsk-(?:proj-|live-|test-|ant-)?[A-Za-z0-9_-]{12,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{12,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{16,}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\btvly-[A-Za-z0-9_-]{12,}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{12,}\b/g,
  // Key=value / key: value credential assignments (password, senha, token, api key, secret)
  /\b(?:password|passwd|senha|secret|token|api[_-]?key)\s*[:=]\s*["']?[^\s"',;]{4,}/gi,
];

export function redactOrionMemorySecrets(input: string): string {
  let output = String(input ?? '');
  for (const pattern of SECRET_REDACTION_PATTERNS) {
    output = output.replace(pattern, ORION_MEMORY_REDACTED);
  }
  return output;
}

function sanitizeMetadataValue(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string') {
    return redactOrionMemorySecrets(value).slice(0, MAX_METADATA_STRING);
  }
  if (depth >= MAX_METADATA_DEPTH) return '[TRUNCATED]';
  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_METADATA_ARRAY_ITEMS)
      .map((item) => sanitizeMetadataValue(item, depth + 1, seen));
  }
  if (typeof value === 'object') {
    if (seen.has(value)) return '[CIRCULAR]';
    seen.add(value);
    const output: Record<string, unknown> = {};
    for (const [rawKey, rawValue] of Object.entries(value as Record<string, unknown>).slice(
      0,
      MAX_METADATA_KEYS,
    )) {
      const key = redactOrionMemorySecrets(rawKey).slice(0, 128);
      // Sensitive metadata keys are redacted regardless of the value's format (e.g. "password": "...").
      if (SECRET_METADATA_KEY_RE.test(rawKey)) {
        output[key] = ORION_MEMORY_REDACTED;
        continue;
      }
      output[key] = sanitizeMetadataValue(rawValue, depth + 1, seen);
    }
    seen.delete(value);
    return output;
  }
  // functions/symbols/undefined are not JSON-serializable: drop them.
  return undefined;
}

/**
 * Recursively redacts secrets and enforces depth/key/size limits on memory metadata.
 * Metadata is untrusted input: only JSON-safe, sanitized values are kept.
 */
export function sanitizeOrionMemoryMetadata(
  metadata: Record<string, unknown> | undefined | null,
): Record<string, unknown> {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return {};
  const sanitized = sanitizeMetadataValue(metadata, 0, new WeakSet<object>());
  if (!sanitized || typeof sanitized !== 'object' || Array.isArray(sanitized)) return {};
  const record = sanitized as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (record[key] === undefined) delete record[key];
  }
  try {
    if (JSON.stringify(record).length > MAX_METADATA_SERIALIZED) {
      return { truncated: true, note: 'metadata excedeu o limite permitido' };
    }
  } catch {
    return {};
  }
  return record;
}

export function normalizeMemoryText(text: string): string {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeMemoryText(text: string): string[] {
  const normalized = normalizeMemoryText(text);
  const matches = normalized.match(/[a-z0-9]+/g) ?? [];
  return matches.filter((token) => token.length >= 2 && !STOPWORDS.has(token));
}

export function hasNegation(text: string): boolean {
  return NEGATION_RE.test(normalizeMemoryText(text));
}

/**
 * Deterministic local embedding (768 dims, L2-normalized) derived from SHA-256 token hashing.
 * It is NOT a semantic model: it keeps the in-memory/pgvector fallback reproducible in tests
 * and allows pgvector storage even when no external embedding provider is configured.
 * Production semantic quality should use `gemini-embedding-2` vectors supplied by the caller.
 */
export function computeDeterministicEmbedding(
  text: string,
  dim = ORION_MEMORY_EMBEDDING_DIM,
): number[] {
  const vector = new Array<number>(dim).fill(0);
  const tokens = tokenizeMemoryText(text);
  if (tokens.length === 0) {
    vector[0] = 1;
    return vector;
  }
  for (const token of tokens) {
    const digest = crypto.createHash('sha256').update(token).digest();
    const index = digest.readUInt32BE(0) % dim;
    const sign = (digest[4] & 1) === 0 ? 1 : -1;
    vector[index] += sign;
  }
  let norm = 0;
  for (const value of vector) norm += value * value;
  norm = Math.sqrt(norm) || 1;
  return vector.map((value) => Number((value / norm).toFixed(6)));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const va = Number.isFinite(a[i]) ? a[i] : 0;
    const vb = Number.isFinite(b[i]) ? b[i] : 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA === 0 || normB === 0) return 0;
  const simil = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  return Math.max(-1, Math.min(1, simil));
}

export function lexicalSimilarity(queryTokens: string[], memoryTokens: string[]): number {
  if (!queryTokens.length || !memoryTokens.length) return 0;
  const memorySet = new Set(memoryTokens);
  const querySet = new Set(queryTokens);
  const union = new Set<string>([...querySet, ...memorySet]);
  let overlap = 0;
  for (const token of querySet) {
    if (memorySet.has(token)) overlap += 1;
  }
  const coverage = overlap / querySet.size;
  const jaccard = union.size > 0 ? overlap / union.size : 0;
  return Number((0.7 * coverage + 0.3 * jaccard).toFixed(6));
}

export function computeTemporalDecay(ageMs: number, halfLifeDays = DEFAULT_HALF_LIFE_DAYS): number {
  const halfLife = Number.isFinite(halfLifeDays) && halfLifeDays > 0 ? halfLifeDays : DEFAULT_HALF_LIFE_DAYS;
  const ageDays = Math.max(0, Number.isFinite(ageMs) ? ageMs : 0) / 86_400_000;
  return 0.5 ** (ageDays / halfLife);
}

// ── P6: basic contradiction detection ──────────────────────────────────────

function normalizeSlotValue(value: string | undefined): string {
  return normalizeMemoryText(value ?? '');
}

function negationAwareTokens(text: string): string[] {
  return tokenizeMemoryText(text).filter(
    (token) => !NEGATION_RE.test(token) && !['nao', 'nunca', 'jamais'].includes(token),
  );
}

export function detectMemoryContradictions(
  candidate: Pick<OrionMemoryRecord, 'id' | 'content' | 'subject' | 'value'>,
  existing: readonly OrionMemoryRecord[],
): OrionMemoryContradiction[] {
  const contradictions: OrionMemoryContradiction[] = [];
  const candidateSubject = normalizeSlotValue(candidate.subject);
  const candidateValue = normalizeSlotValue(candidate.value);
  const candidateTokens = negationAwareTokens(candidate.content);
  const candidateNegated = hasNegation(candidate.content);

  for (const memory of existing) {
    if (memory.id === candidate.id || memory.status !== 'active') continue;

    const existingSubject = normalizeSlotValue(memory.subject);
    const existingValue = normalizeSlotValue(memory.value);

    if (candidateSubject && existingSubject && candidateSubject === existingSubject) {
      if (candidateValue && existingValue && candidateValue !== existingValue) {
        contradictions.push({
          existingId: memory.id,
          existingContent: memory.content,
          reason: 'subject_value_conflict',
          detail: `subject "${candidateSubject}" has different values`,
        });
        continue;
      }
    }

    const existingNegated = hasNegation(memory.content);
    if (candidateNegated !== existingNegated) {
      const similarity = lexicalSimilarity(candidateTokens, negationAwareTokens(memory.content));
      if (similarity >= 0.6) {
        contradictions.push({
          existingId: memory.id,
          existingContent: memory.content,
          reason: 'negation_conflict',
          detail: `opposite polarity with lexical_overlap=${similarity}`,
        });
      }
    }
  }

  return contradictions;
}

// ── Shared ranking ─────────────────────────────────────────────────────────

interface RankParams {
  query: string;
  queryEmbedding: number[];
  candidates: readonly OrionMemoryRecord[];
  nowMs: number;
  limit: number;
  kind?: OrionMemoryKind;
  includeExpired?: boolean;
  includeInactive?: boolean;
  halfLifeDays?: number;
  minScore?: number;
  semanticWeight?: number;
  lexicalWeight?: number;
  temporalFloor?: number;
}

function rankMemoryCandidates(params: RankParams): OrionMemorySearchHit[] {
  const query = String(params.query ?? '').trim();
  const queryTokens = tokenizeMemoryText(query);
  const hasQuery = queryTokens.length > 0;
  const halfLifeDays = params.halfLifeDays ?? DEFAULT_HALF_LIFE_DAYS;
  const temporalFloor = clamp01(params.temporalFloor ?? DEFAULT_TEMPORAL_FLOOR, DEFAULT_TEMPORAL_FLOOR);
  const semanticWeight = Math.max(0, params.semanticWeight ?? DEFAULT_SEMANTIC_WEIGHT);
  const lexicalWeight = Math.max(0, params.lexicalWeight ?? DEFAULT_LEXICAL_WEIGHT);
  const weightSum = semanticWeight + lexicalWeight || 1;
  const minScore = Math.max(0, params.minScore ?? (hasQuery ? 0.05 : 0));

  const hits: OrionMemorySearchHit[] = [];

  for (const memory of params.candidates) {
    if (params.kind && memory.kind !== params.kind) continue;
    if (!params.includeInactive && memory.status !== 'active') continue;
    if (!params.includeExpired && memory.expiresAtMs !== null && memory.expiresAtMs <= params.nowMs) {
      continue;
    }

    const memoryEmbedding =
      memory.embedding && memory.embedding.length === ORION_MEMORY_EMBEDDING_DIM
        ? memory.embedding
        : computeDeterministicEmbedding(`${memory.content} ${memory.subject} ${memory.value}`);

    const semanticRaw = cosineSimilarity(params.queryEmbedding, memoryEmbedding);
    const semanticSimilarity = Number(Math.max(0, semanticRaw).toFixed(6));
    const lexical = lexicalSimilarity(
      queryTokens,
      tokenizeMemoryText(`${memory.content} ${memory.subject} ${memory.value}`),
    );

    let relevance = 1;
    if (hasQuery) {
      relevance = (semanticWeight * semanticSimilarity + lexicalWeight * lexical) / weightSum;
    }

    const effectiveTimestamp = memory.updatedAtMs || memory.createdAtMs;
    const ageMs = Math.max(0, params.nowMs - effectiveTimestamp);
    const ageDays = Number((ageMs / 86_400_000).toFixed(4));
    const temporalDecay = computeTemporalDecay(ageMs, halfLifeDays);
    const temporalFactor = temporalFloor + (1 - temporalFloor) * temporalDecay;
    const importanceFactor = 0.5 + 0.5 * clamp01(memory.importance, 0.5);
    const score = Number((relevance * temporalFactor * importanceFactor).toFixed(6));

    if (hasQuery && score < minScore) continue;

    hits.push({
      memory: cloneMemoryRecord(memory),
      score,
      semanticSimilarity,
      lexicalSimilarity: lexical,
      temporalDecay: Number(temporalDecay.toFixed(6)),
      ageDays,
    });
  }

  hits.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const timeDiff = (b.memory.updatedAtMs || b.memory.createdAtMs) - (a.memory.updatedAtMs || a.memory.createdAtMs);
    if (timeDiff !== 0) return timeDiff;
    return a.memory.id.localeCompare(b.memory.id);
  });

  return hits.slice(0, params.limit);
}

function resolveMemorySearchCandidateLimit(limit: number): number {
  return Math.min(ORION_MEMORY_MAX_CANDIDATES, Math.max(limit * 10, 100));
}

/**
 * P6-DB-02: shared two-phase candidate selection. Both drivers apply the same scope filters,
 * cap, and deterministic pre-ranking (vector similarity desc, updated_at desc, id asc) before
 * the lexical/temporal ranking phase, so the evaluated candidate set is identical.
 * Rows without an embedding sort last, matching PostgreSQL `NULLS LAST`.
 */
function selectMemorySearchCandidates(params: {
  candidates: OrionMemoryRecord[];
  queryEmbedding: number[];
  kind?: OrionMemoryKind;
  includeExpired?: boolean;
  includeInactive?: boolean;
  nowMs: number;
  candidateLimit: number;
}): OrionMemoryRecord[] {
  const eligible: Array<{ memory: OrionMemoryRecord; similarity: number | null }> = [];
  for (const memory of params.candidates) {
    if (!params.includeInactive && memory.status !== 'active') continue;
    if (params.kind && memory.kind !== params.kind) continue;
    if (
      !params.includeExpired &&
      memory.expiresAtMs !== null &&
      memory.expiresAtMs <= params.nowMs
    ) {
      continue;
    }
    const embedding =
      memory.embedding && memory.embedding.length === ORION_MEMORY_EMBEDDING_DIM
        ? memory.embedding
        : null;
    eligible.push({
      memory,
      similarity: embedding ? cosineSimilarity(params.queryEmbedding, embedding) : null,
    });
  }
  eligible.sort((a, b) => {
    if (a.similarity === null && b.similarity !== null) return 1;
    if (a.similarity !== null && b.similarity === null) return -1;
    if (
      a.similarity !== null &&
      b.similarity !== null &&
      b.similarity !== a.similarity
    ) {
      return b.similarity - a.similarity;
    }
    const timeDiff =
      (b.memory.updatedAtMs || b.memory.createdAtMs) -
      (a.memory.updatedAtMs || a.memory.createdAtMs);
    if (timeDiff !== 0) return timeDiff;
    return a.memory.id.localeCompare(b.memory.id);
  });
  return eligible.slice(0, params.candidateLimit).map((entry) => entry.memory);
}

function cloneMemoryRecord(record: OrionMemoryRecord): OrionMemoryRecord {
  return {
    ...record,
    embedding: record.embedding ? [...record.embedding] : null,
    metadata: { ...record.metadata },
  };
}

function buildMemoryRecord(
  input: OrionMemoryInput,
  nowMs: number,
  existing?: OrionMemoryRecord | null,
): OrionMemoryRecord {
  const scope = normalizeOrionMemoryScope(input);
  // R4-SEC-03: redact secrets from every free-text field BEFORE validation/embedding/persistence.
  const rawContent = String(input.content ?? '').trim();
  const rawSubject = String(input.subject ?? existing?.subject ?? '').trim();
  const rawValue = String(input.value ?? existing?.value ?? '').trim();
  const content = redactOrionMemorySecrets(rawContent);
  if (!content || content.length > MAX_CONTENT_LENGTH) {
    throw new Error('orion_memory_invalid_content');
  }
  const id = input.id
    ? normalizeMemoryId(input.id)
    : existing?.id ?? `mem_${crypto.randomBytes(8).toString('hex')}`;
  if (existing && (existing.accountId !== scope.accountId || existing.projectId !== scope.projectId)) {
    throw new Error('orion_memory_scope_mismatch');
  }
  const kind = input.kind ?? existing?.kind ?? 'fact';
  if (!['fact', 'preference', 'decision', 'event', 'note'].includes(kind)) {
    throw new Error('orion_memory_invalid_kind');
  }
  const subject = redactOrionMemorySecrets(rawSubject);
  const value = redactOrionMemorySecrets(rawValue);
  const sourceRedacted = content !== rawContent || subject !== rawSubject || value !== rawValue;
  const embeddingSource = `${content} ${subject} ${value}`.trim();
  // A caller-supplied/existing embedding is only honored when no secret was redacted;
  // otherwise the vector is recomputed from the sanitized text so the secret cannot be embedded.
  const embedding =
    !sourceRedacted && input.embedding
      ? assertEmbeddingDimension(input.embedding)
      : !sourceRedacted && existing?.embedding
        ? [...existing.embedding]
        : computeDeterministicEmbedding(embeddingSource);
  const createdAtMs = existing?.createdAtMs ?? input.createdAtMs ?? nowMs;
  const metadata: Record<string, unknown> = sanitizeOrionMemoryMetadata({
    ...(existing?.metadata ?? {}),
    ...(input.metadata ?? {}),
  });

  return {
    id,
    accountId: scope.accountId,
    projectId: scope.projectId,
    content,
    kind,
    subject,
    value,
    status: existing?.status ?? 'active',
    importance: clamp01(input.importance ?? existing?.importance ?? 0.5, 0.5),
    embedding,
    source: redactOrionMemorySecrets(String(input.source ?? existing?.source ?? '').trim()),
    metadata,
    createdAtMs: Math.round(createdAtMs),
    updatedAtMs: Math.round(input.updatedAtMs ?? nowMs),
    expiresAtMs:
      input.expiresAtMs === null
        ? null
        : typeof input.expiresAtMs === 'number'
          ? Math.round(input.expiresAtMs)
          : existing?.expiresAtMs ?? null,
    supersededBy: existing?.supersededBy ?? null,
  };
}

// ── In-memory driver (deterministic fallback) ──────────────────────────────

export class InMemoryOrionMemoryStore implements OrionMemoryStore {
  public readonly driver = 'memory' as const;
  private readonly buckets = new Map<string, Map<string, OrionMemoryRecord>>();

  private bucketKey(scope: OrionMemoryScope): string {
    return JSON.stringify([scope.accountId, scope.projectId]);
  }

  /** Write path only: creates the bucket lazily. */
  private bucket(scope: OrionMemoryScope): Map<string, OrionMemoryRecord> {
    const key = this.bucketKey(scope);
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = new Map<string, OrionMemoryRecord>();
      this.buckets.set(key, bucket);
    }
    return bucket;
  }

  /** R4-SEC-06: read path never allocates empty buckets for unknown scopes. */
  private readBucket(scope: OrionMemoryScope): Map<string, OrionMemoryRecord> | undefined {
    return this.buckets.get(this.bucketKey(scope));
  }

  public async upsert(
    input: OrionMemoryInput,
    options?: { nowMs?: number; supersedeContradictions?: boolean },
  ): Promise<OrionMemoryUpsertResult> {
    const scope = normalizeOrionMemoryScope(input);
    const nowMs = options?.nowMs ?? input.updatedAtMs ?? Date.now();
    const bucket = this.bucket(scope);
    const existing = input.id ? bucket.get(normalizeMemoryId(input.id)) ?? null : null;
    const record = buildMemoryRecord(input, nowMs, existing);

    const others = Array.from(bucket.values()).filter((item) => item.id !== record.id);
    const contradictions = detectMemoryContradictions(record, others);

    if (options?.supersedeContradictions) {
      for (const contradiction of contradictions) {
        const previous = bucket.get(contradiction.existingId);
        if (previous) {
          bucket.set(previous.id, {
            ...previous,
            status: 'superseded',
            supersededBy: record.id,
            updatedAtMs: nowMs,
          });
        }
      }
    }

    bucket.set(record.id, cloneMemoryRecord(record));
    return { memory: cloneMemoryRecord(record), contradictions };
  }

  public async get(params: OrionMemoryScope & { id: string }): Promise<OrionMemoryRecord | null> {
    const scope = normalizeOrionMemoryScope(params);
    const found = this.readBucket(scope)?.get(normalizeMemoryId(params.id));
    return found ? cloneMemoryRecord(found) : null;
  }

  public async list(
    params: OrionMemoryScope & {
      kind?: OrionMemoryKind;
      status?: OrionMemoryStatus;
      limit?: number;
    },
  ): Promise<OrionMemoryRecord[]> {
    const scope = normalizeOrionMemoryScope(params);
    const limit = safeLimit(params.limit, 50);
    const bucket = this.readBucket(scope);
    if (!bucket) return [];
    return Array.from(bucket.values())
      .filter((item) => (params.status ? item.status === params.status : true))
      .filter((item) => (params.kind ? item.kind === params.kind : true))
      .sort((a, b) => {
        const timeDiff = (b.updatedAtMs || b.createdAtMs) - (a.updatedAtMs || a.createdAtMs);
        return timeDiff !== 0 ? timeDiff : a.id.localeCompare(b.id);
      })
      .slice(0, limit)
      .map(cloneMemoryRecord);
  }

  public async search(params: OrionMemorySearchParams): Promise<OrionMemorySearchHit[]> {
    const scope = normalizeOrionMemoryScope(params);
    const limit = safeLimit(params.limit, DEFAULT_LIMIT);
    const query = String(params.query ?? '').trim();
    const queryEmbedding = params.queryEmbedding
      ? assertEmbeddingDimension(params.queryEmbedding)
      : computeDeterministicEmbedding(query);
    const nowMs = params.nowMs ?? Date.now();
    const bucket = this.readBucket(scope);
    const candidates = selectMemorySearchCandidates({
      candidates: bucket ? Array.from(bucket.values()) : [],
      queryEmbedding,
      kind: params.kind,
      includeExpired: params.includeExpired,
      includeInactive: params.includeInactive,
      nowMs,
      candidateLimit: resolveMemorySearchCandidateLimit(limit),
    });
    return rankMemoryCandidates({
      query,
      queryEmbedding,
      candidates,
      nowMs,
      limit,
      kind: params.kind,
      includeExpired: params.includeExpired,
      includeInactive: params.includeInactive,
      halfLifeDays: params.halfLifeDays,
      minScore: params.minScore,
      semanticWeight: params.semanticWeight,
      lexicalWeight: params.lexicalWeight,
      temporalFloor: params.temporalFloor,
    });
  }

  public async delete(params: OrionMemoryScope & { id: string }): Promise<boolean> {
    const scope = normalizeOrionMemoryScope(params);
    return this.readBucket(scope)?.delete(normalizeMemoryId(params.id)) ?? false;
  }

  public async count(params: OrionMemoryScope & { includeInactive?: boolean }): Promise<number> {
    const scope = normalizeOrionMemoryScope(params);
    const bucket = this.readBucket(scope);
    if (!bucket) return 0;
    let total = 0;
    for (const item of bucket.values()) {
      if (!params.includeInactive && item.status !== 'active') continue;
      total += 1;
    }
    return total;
  }
}

// ── pgvector driver ────────────────────────────────────────────────────────

type MemoryRow = {
  id: string;
  account_id: string;
  project_id: string;
  content: string;
  kind: string;
  subject: string | null;
  value: string | null;
  status: string;
  importance: string | number | null;
  embedding: unknown;
  source: string | null;
  metadata_json: unknown;
  created_at: unknown;
  updated_at: unknown;
  expires_at: unknown;
  superseded_by: string | null;
};

const MEMORY_COLUMNS = `id, account_id, project_id, content, kind, subject, value, status,
  importance, embedding, source, metadata_json, created_at, updated_at, expires_at, superseded_by`;

function parseEmbedding(value: unknown): number[] | null {
  if (Array.isArray(value)) {
    const numbers = value.map((item) => Number(item));
    return numbers.every((item) => Number.isFinite(item)) ? numbers : null;
  }
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (Array.isArray(parsed)) {
        const numbers = parsed.map((item) => Number(item));
        return numbers.every((item) => Number.isFinite(item)) ? numbers : null;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function parseMetadata(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return { ...(value as Record<string, unknown>) };
  }
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { ...(parsed as Record<string, unknown>) };
      }
    } catch {
      return {};
    }
  }
  return {};
}

function parseTimestampMs(value: unknown, fallback: number): number {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? fallback : value.getTime();
  }
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? fallback : parsed;
  }
  return fallback;
}

function rowToMemoryRecord(row: MemoryRow, fallbackNowMs: number): OrionMemoryRecord {
  const createdAtMs = parseTimestampMs(row.created_at, fallbackNowMs);
  const updatedAtMs = parseTimestampMs(row.updated_at, createdAtMs);
  const expiresAtMs = row.expires_at == null ? null : parseTimestampMs(row.expires_at, Number.MAX_SAFE_INTEGER);
  const kind = (row.kind || 'fact') as OrionMemoryKind;
  const status = (row.status || 'active') as OrionMemoryStatus;
  return {
    id: String(row.id),
    accountId: String(row.account_id),
    projectId: String(row.project_id),
    content: String(row.content ?? ''),
    kind: ['fact', 'preference', 'decision', 'event', 'note'].includes(kind) ? kind : 'fact',
    subject: String(row.subject ?? ''),
    value: String(row.value ?? ''),
    status: ['active', 'superseded', 'archived'].includes(status) ? status : 'active',
    importance: clamp01(Number(row.importance), 0.5),
    embedding: parseEmbedding(row.embedding),
    source: String(row.source ?? ''),
    metadata: parseMetadata(row.metadata_json),
    createdAtMs,
    updatedAtMs,
    expiresAtMs,
    supersededBy: row.superseded_by ?? null,
  };
}

function toVectorLiteral(embedding: number[]): string {
  return `[${embedding.join(',')}]`;
}

export class PgVectorOrionMemoryStore implements OrionMemoryStore {
  public readonly driver = 'pgvector' as const;

  constructor(private readonly pool: PgPoolLike) {}

  private async listScopedRows(
    scope: OrionMemoryScope,
    limit = ORION_MEMORY_MAX_CANDIDATES,
  ): Promise<OrionMemoryRecord[]> {
    const res = await this.pool.query<MemoryRow>(
      `SELECT ${MEMORY_COLUMNS} FROM ${ORION_MEMORY_TABLE}
       WHERE account_id = $1 AND project_id = $2
       ORDER BY updated_at DESC, id ASC
       LIMIT $3`,
      [scope.accountId, scope.projectId, limit],
    );
    return res.rows.map((row) => rowToMemoryRecord(row, 0));
  }

  public async upsert(
    input: OrionMemoryInput,
    options?: { nowMs?: number; supersedeContradictions?: boolean },
  ): Promise<OrionMemoryUpsertResult> {
    const scope = normalizeOrionMemoryScope(input);
    const nowMs = options?.nowMs ?? input.updatedAtMs ?? Date.now();

    let existing: OrionMemoryRecord | null = null;
    if (input.id) {
      existing = await this.get({ ...scope, id: input.id });
    }
    const record = buildMemoryRecord(input, nowMs, existing);

    // Scope-filtered candidates only: contradictions are never evaluated across projects/accounts.
    const scoped = await this.listScopedRows(scope);
    const others = scoped.filter((item) => item.id !== record.id);
    const contradictions = detectMemoryContradictions(record, others);

    // R4-SEC-04: supersession UPDATEs and the UPSERT share one explicit transaction on the
    // same client. If the insert fails, every prior supersession is rolled back atomically.
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      if (options?.supersedeContradictions) {
        for (const contradiction of contradictions) {
          await client.query(
            `UPDATE ${ORION_MEMORY_TABLE}
             SET status = 'superseded', superseded_by = $4, updated_at = $5
             WHERE account_id = $1 AND project_id = $2 AND id = $3`,
            [
              scope.accountId,
              scope.projectId,
              contradiction.existingId,
              record.id,
              new Date(nowMs).toISOString(),
            ],
          );
        }
      }

      await client.query(
        `INSERT INTO ${ORION_MEMORY_TABLE}
          (account_id, project_id, id, content, kind, subject, value, status, importance,
           embedding, source, metadata_json, created_at, updated_at, expires_at, superseded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::vector, $11, $12::jsonb, $13, $14, $15, $16)
         ON CONFLICT (account_id, project_id, id) DO UPDATE SET
           content = EXCLUDED.content,
           kind = EXCLUDED.kind,
           subject = EXCLUDED.subject,
           value = EXCLUDED.value,
           status = EXCLUDED.status,
           importance = EXCLUDED.importance,
           embedding = EXCLUDED.embedding,
           source = EXCLUDED.source,
           metadata_json = EXCLUDED.metadata_json,
           updated_at = EXCLUDED.updated_at,
           expires_at = EXCLUDED.expires_at,
           superseded_by = EXCLUDED.superseded_by`,
        [
          scope.accountId,
          scope.projectId,
          record.id,
          record.content,
          record.kind,
          record.subject,
          record.value,
          record.status,
          record.importance,
          toVectorLiteral(record.embedding ?? computeDeterministicEmbedding(record.content)),
          record.source,
          JSON.stringify(record.metadata),
          new Date(record.createdAtMs).toISOString(),
          new Date(record.updatedAtMs).toISOString(),
          record.expiresAtMs === null ? null : new Date(record.expiresAtMs).toISOString(),
          record.supersededBy,
        ],
      );

      await client.query('COMMIT');
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Preserve the original failure; the pool will discard the broken connection.
      }
      throw err;
    } finally {
      client.release();
    }

    return { memory: cloneMemoryRecord(record), contradictions };
  }

  public async get(params: OrionMemoryScope & { id: string }): Promise<OrionMemoryRecord | null> {
    const scope = normalizeOrionMemoryScope(params);
    const id = normalizeMemoryId(params.id);
    const res = await this.pool.query<MemoryRow>(
      `SELECT ${MEMORY_COLUMNS} FROM ${ORION_MEMORY_TABLE}
       WHERE account_id = $1 AND project_id = $2 AND id = $3
       LIMIT 1`,
      [scope.accountId, scope.projectId, id],
    );
    if (!res.rows.length) return null;
    return rowToMemoryRecord(res.rows[0], Date.now());
  }

  public async list(
    params: OrionMemoryScope & {
      kind?: OrionMemoryKind;
      status?: OrionMemoryStatus;
      limit?: number;
    },
  ): Promise<OrionMemoryRecord[]> {
    const scope = normalizeOrionMemoryScope(params);
    const limit = safeLimit(params.limit, 50);
    const values: unknown[] = [scope.accountId, scope.projectId];
    const filters = ['account_id = $1', 'project_id = $2'];
    if (params.status) {
      values.push(params.status);
      filters.push(`status = $${values.length}`);
    }
    if (params.kind) {
      values.push(params.kind);
      filters.push(`kind = $${values.length}`);
    }
    values.push(limit);
    const res = await this.pool.query<MemoryRow>(
      `SELECT ${MEMORY_COLUMNS} FROM ${ORION_MEMORY_TABLE}
       WHERE ${filters.join(' AND ')}
       ORDER BY updated_at DESC, id ASC
       LIMIT $${values.length}`,
      values,
    );
    return res.rows.map((row) => rowToMemoryRecord(row, Date.now()));
  }

  public async search(params: OrionMemorySearchParams): Promise<OrionMemorySearchHit[]> {
    const scope = normalizeOrionMemoryScope(params);
    const limit = safeLimit(params.limit, DEFAULT_LIMIT);
    const query = String(params.query ?? '').trim();
    const queryEmbedding = params.queryEmbedding
      ? assertEmbeddingDimension(params.queryEmbedding)
      : computeDeterministicEmbedding(query);
    const nowMs = params.nowMs ?? Date.now();
    const candidateLimit = resolveMemorySearchCandidateLimit(limit);

    const values: unknown[] = [scope.accountId, scope.projectId];
    const filters = ['account_id = $1', 'project_id = $2'];
    if (!params.includeInactive) {
      filters.push(`status = 'active'`);
    }
    if (params.kind) {
      values.push(params.kind);
      filters.push(`kind = $${values.length}`);
    }
    if (!params.includeExpired) {
      values.push(new Date(nowMs).toISOString());
      filters.push(`(expires_at IS NULL OR expires_at > $${values.length})`);
    }
    values.push(toVectorLiteral(queryEmbedding));
    const vectorParam = values.length;
    values.push(candidateLimit);
    const limitParam = values.length;

    // Scope filters are always applied before vector ordering; pgvector only ranks inside the scope.
    const res = await this.pool.query<MemoryRow>(
      `SELECT ${MEMORY_COLUMNS} FROM ${ORION_MEMORY_TABLE}
       WHERE ${filters.join(' AND ')}
       ORDER BY embedding <=> $${vectorParam}::vector NULLS LAST, updated_at DESC, id ASC
       LIMIT $${limitParam}`,
      values,
    );

    const candidates = res.rows.map((row) => rowToMemoryRecord(row, nowMs));
    return rankMemoryCandidates({
      query,
      queryEmbedding,
      candidates,
      nowMs,
      limit,
      kind: params.kind,
      includeExpired: params.includeExpired,
      includeInactive: params.includeInactive,
      halfLifeDays: params.halfLifeDays,
      minScore: params.minScore,
      semanticWeight: params.semanticWeight,
      lexicalWeight: params.lexicalWeight,
      temporalFloor: params.temporalFloor,
    });
  }

  public async delete(params: OrionMemoryScope & { id: string }): Promise<boolean> {
    const scope = normalizeOrionMemoryScope(params);
    const id = normalizeMemoryId(params.id);
    const res = await this.pool.query(
      `DELETE FROM ${ORION_MEMORY_TABLE}
       WHERE account_id = $1 AND project_id = $2 AND id = $3`,
      [scope.accountId, scope.projectId, id],
    );
    return (res.rowCount ?? 0) > 0;
  }

  public async count(params: OrionMemoryScope & { includeInactive?: boolean }): Promise<number> {
    const scope = normalizeOrionMemoryScope(params);
    const res = await this.pool.query<{ count: string | number }>(
      `SELECT COUNT(*)::int AS count FROM ${ORION_MEMORY_TABLE}
       WHERE account_id = $1 AND project_id = $2${params.includeInactive ? '' : ` AND status = 'active'`}`,
      [scope.accountId, scope.projectId],
    );
    return Math.max(0, Number(res.rows[0]?.count) || 0);
  }
}

/**
 * Explicitly unavailable memory store used when PostgreSQL is healthy but the optional
 * pgvector migration could not be applied. Reads/writes fail so the API answers 503 instead
 * of silently serving a different (in-memory) source of truth.
 */
export class UnavailableOrionMemoryStore implements OrionMemoryStore {
  public readonly driver = 'unavailable' as const;

  private fail(): never {
    throw new Error('orion_memory_pgvector_unavailable');
  }

  public async upsert(
    _input: OrionMemoryInput,
    _options?: { nowMs?: number; supersedeContradictions?: boolean },
  ): Promise<OrionMemoryUpsertResult> {
    this.fail();
  }

  public async get(_params: OrionMemoryScope & { id: string }): Promise<OrionMemoryRecord | null> {
    this.fail();
  }

  public async list(
    _params: OrionMemoryScope & {
      kind?: OrionMemoryKind;
      status?: OrionMemoryStatus;
      limit?: number;
    },
  ): Promise<OrionMemoryRecord[]> {
    this.fail();
  }

  public async search(_params: OrionMemorySearchParams): Promise<OrionMemorySearchHit[]> {
    this.fail();
  }

  public async delete(_params: OrionMemoryScope & { id: string }): Promise<boolean> {
    this.fail();
  }

  public async count(_params: OrionMemoryScope & { includeInactive?: boolean }): Promise<number> {
    this.fail();
  }
}

export function createOrionMemoryStore(options?: {
  pool?: PgPoolLike | null;
}): OrionMemoryStore {
  return options?.pool
    ? new PgVectorOrionMemoryStore(options.pool)
    : new InMemoryOrionMemoryStore();
}

/**
 * Derives the server-side account scope from already-authenticated credentials.
 * Client-supplied account identifiers are never accepted; the result is a stable,
 * non-reversible scope key (never the raw key/subject) used for memory isolation.
 */
export function deriveOrionAccountId(params: {
  authMode: 'owner_session' | 'api_key' | string;
  ownerSubject?: string;
  apiKey?: string;
}): string {
  if (params.authMode === 'owner_session') {
    const subject = String(params.ownerSubject ?? '').trim();
    if (!subject) throw new Error('orion_memory_missing_owner_identity');
    const digest = crypto.createHash('sha256').update(`owner:${subject}`).digest('hex').slice(0, 24);
    return `owner:${digest}`;
  }
  const apiKey = String(params.apiKey ?? '').trim();
  if (!apiKey) throw new Error('orion_memory_missing_api_identity');
  const digest = crypto.createHash('sha256').update(`api:${apiKey}`).digest('hex').slice(0, 24);
  return `api:${digest}`;
}
