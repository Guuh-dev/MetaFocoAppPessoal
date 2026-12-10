import type { ZodError } from 'zod';
import type { OrionToolName } from './types';

export interface StructuredToolValidationError {
  ok: false;
  errorCode: 'INVALID_TOOL_ARGS';
  tool: OrionToolName;
  error: string;
  issues: Array<{ path: string; message: string }>;
  hint: string;
}

export interface FuzzyCandidateInput {
  id: string;
  title: string;
  date?: string;
  scheduledTime?: string;
}

export interface FuzzyCandidateMatch {
  id: string;
  title: string;
  date?: string;
  scheduledTime?: string;
  similarity: number;
}

function normalizeForFuzzy(value: string): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function toBigrams(text: string): Map<string, number> {
  const compact = text.replace(/\s+/g, '');
  const map = new Map<string, number>();
  if (compact.length < 2) {
    if (compact.length === 1) map.set(compact, 1);
    return map;
  }
  for (let i = 0; i < compact.length - 1; i++) {
    const bg = compact.slice(i, i + 2);
    map.set(bg, (map.get(bg) || 0) + 1);
  }
  return map;
}

function diceSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const aMap = toBigrams(a);
  const bMap = toBigrams(b);
  let aTotal = 0;
  let bTotal = 0;
  let intersection = 0;
  for (const [k, count] of aMap.entries()) {
    aTotal += count;
    const bCount = bMap.get(k) || 0;
    intersection += Math.min(count, bCount);
  }
  for (const count of bMap.values()) {
    bTotal += count;
  }
  if (aTotal + bTotal === 0) return 0;
  return (2 * intersection) / (aTotal + bTotal);
}

function tokenOverlapScore(queryNorm: string, candidateNorm: string): number {
  const qTokens = queryNorm.split(' ').filter((t) => t.length >= 2);
  const cTokens = candidateNorm.split(' ').filter((t) => t.length >= 2);
  if (qTokens.length === 0 || cTokens.length === 0) return 0;
  let hits = 0;
  for (const qt of qTokens) {
    if (
      cTokens.some(
        (ct) => ct === qt || ct.includes(qt) || qt.includes(ct) || diceSimilarity(qt, ct) >= 0.65
      )
    ) {
      hits += 1;
    }
  }
  return hits / qTokens.length;
}

export function formatZodValidationError(
  toolName: OrionToolName,
  zodError: ZodError,
  hint: string
): StructuredToolValidationError {
  const issues = zodError.issues.slice(0, 6).map((issue) => ({
    path: issue.path.length > 0 ? issue.path.join('.') : 'root',
    message: issue.message,
  }));

  const summary = issues
    .map((i) => `${i.path}: ${i.message}`)
    .join('; ');

  return {
    ok: false,
    errorCode: 'INVALID_TOOL_ARGS',
    tool: toolName,
    error: summary || zodError.message,
    issues,
    hint,
  };
}

export function findFuzzyItemCandidates(
  query: string,
  candidates: FuzzyCandidateInput[],
  limit = 5
): FuzzyCandidateMatch[] {
  const queryNorm = normalizeForFuzzy(query);
  if (!queryNorm || candidates.length === 0) {
    return [];
  }

  const scored: FuzzyCandidateMatch[] = [];

  for (const cand of candidates) {
    const candNorm = normalizeForFuzzy(cand.title);
    if (!candNorm) continue;

    let score = 0;
    if (candNorm === queryNorm) {
      score = 1;
    } else if (candNorm.includes(queryNorm) || queryNorm.includes(candNorm)) {
      score = 0.88;
    } else {
      const dice = diceSimilarity(queryNorm, candNorm);
      const tokenScore = tokenOverlapScore(queryNorm, candNorm);
      score = Math.max(dice, tokenScore * 0.9, (dice + tokenScore) / 2);
    }

    if (score >= 0.25) {
      scored.push({
        id: cand.id,
        title: cand.title,
        ...(cand.date ? { date: cand.date } : {}),
        ...(cand.scheduledTime ? { scheduledTime: cand.scheduledTime } : {}),
        similarity: Number(score.toFixed(2)),
      });
    }
  }

  return scored
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, Math.max(1, limit));
}

export function buildNoMatchRecoveryHint(params: {
  entityLabel: string;
  query?: string;
  suggestedCandidates: FuzzyCandidateMatch[];
}): string {
  if (params.suggestedCandidates.length > 0) {
    const sample = params.suggestedCandidates
      .slice(0, 3)
      .map((c) => `[id=${c.id}] "${c.title}"`)
      .join(', ');
    return `Nenhum item exato encontrado para "${params.query || ''}". Use um dos IDs sugeridos em suggestedCandidates (${sample}) e tente novamente.`;
  }
  return `Nenhum(a) ${params.entityLabel} correspondente encontrado(a). Liste os itens ativos antes de tentar novamente ou informe o usuário.`;
}
