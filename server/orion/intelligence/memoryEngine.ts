/**
 * P6 — Orion Intelligence Engine:
 *   - Multi-domain intent & privacy classifier
 *   - Hybrid memory retrieval (lexical + optional JSONB cosine + temporal + confidence)
 *   - Strict account & project isolation + Free Tier private embedding block
 *   - Contradiction detection + token-bounded Context Engineering
 */

import type {
  OrionAgentDomain,
  OrionContextPacket,
  OrionIntentClassification,
  OrionMemoryEntry,
  OrionMemoryHit,
  OrionMemoryQuery,
  OrionPrivacyLevel,
} from './agentContracts';

const DOMAIN_PATTERNS: ReadonlyArray<{ domain: OrionAgentDomain; re: RegExp; weight: number }> = [
  { domain: 'finance', re: /\b(finan[cç]|or[cç]amento|gast|receita|invest|pix|fatura|custo|dinheiro|reais|r\$|usd)\b/i, weight: 2 },
  { domain: 'study', re: /\b(estud|prova|curso|aula|resumo|flashcard|revis[aã]o|aprender|faculdade|livro)\b/i, weight: 2 },
  { domain: 'software_dev', re: /\b(c[oó]dig|bug|debug|api|react|typescript|postgres|git|pr|deploy|refator|arquitetura|teste)\b/i, weight: 2 },
  { domain: 'research', re: /\b(pesquis|deep research|compar[ae]|fontes?|evid[eê]ncia|benchmark|tend[eê]ncia|refer[eê]ncia|artigo)\b/i, weight: 2 },
  { domain: 'automations', re: /\b(automa[cç]|cron|rotina autom[aá]tica|gatilho|briefing|alerta|webhook|agendar rotina)\b/i, weight: 2 },
  { domain: 'projects', re: /\b(projeto|roadmap|milestone|entrega|sprint|backlog|escope|escopo)\b/i, weight: 1.5 },
  { domain: 'organization', re: /\b(organiz|h[aá]bito|nota|lembrete|checklist|prioriz|caixa de entrada|email|gmail|agenda|calendar)\b/i, weight: 1.5 },
  { domain: 'planning', re: /\b(planej|replanej|semana|amanh[aã]|hoje|cronograma|bloco de foco|meta|objetivo)\b/i, weight: 1.5 },
];

const PRIVATE_RE = /\b(senha|token|chave|cpf|cnpj|sal[aá]rio|conta banc[aá]ria|cart[aã]o|exame|m[eé]dic|sa[uú]de|diagn[oó]stico|privad|confidencial|segredo|receita m[eé]dica)\b/i;
const DEEP_RESEARCH_RE = /\b(deep research|pesquisa profunda|comparativo completo|investiga[cç][aã]o completa|relat[oó]rio detalhado)\b/i;
const TOOLS_RE = /\b(cria|criar|crie|adicion|agend|exclu|apag|remov|edit|alter|conclu|marque|envi|busc|sincroniz)\b/i;

function tokenize(input: string): string[] {
  return (input || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

/** Deterministic intent & privacy classifier across the 8 Orion domains. */
export function classifyOrionIntent(prompt: string): OrionIntentClassification {
  const clean = (prompt || '').trim();
  const scores: Array<{ domain: OrionAgentDomain; score: number }> = [];

  for (const entry of DOMAIN_PATTERNS) {
    if (entry.re.test(clean)) {
      scores.push({ domain: entry.domain, score: entry.weight });
    }
  }
  scores.sort((a, b) => b.score - a.score);

  const domain: OrionAgentDomain = scores[0]?.domain ?? 'planning';
  const secondaryDomains = scores.slice(1, 3).map((s) => s.domain);
  const requiresDeepResearch = DEEP_RESEARCH_RE.test(clean);
  const requiresResearch = requiresDeepResearch || domain === 'research';
  const requiresTools = TOOLS_RE.test(clean);
  const privacyLevel: OrionPrivacyLevel = PRIVATE_RE.test(clean)
    ? 'private'
    : domain === 'finance'
      ? 'private'
      : 'standard';

  const recommendedMode = requiresDeepResearch
    ? 'deep'
    : domain === 'software_dev' || clean.length > 260
      ? 'thinking'
      : requiresResearch || domain === 'planning'
        ? 'balanced'
        : 'fast';

  const confidence = scores.length === 0 ? 0.45 : Math.min(0.95, 0.55 + scores.length * 0.15);

  return {
    domain,
    secondaryDomains,
    confidence: Number(confidence.toFixed(2)),
    recommendedMode,
    requiresResearch,
    requiresDeepResearch,
    requiresTools,
    privacyLevel,
    summary: `Domínio principal: ${domain}; modo: ${recommendedMode}; privacidade: ${privacyLevel}.`,
  };
}

/** Safe cosine similarity for JSONB embedding vectors (returns 0 on mismatch/empty). */
export function cosineSimilarity(a?: number[], b?: number[]): number {
  if (!a || !b || a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const va = a[i];
    const vb = b[i];
    if (!Number.isFinite(va) || !Number.isFinite(vb)) return 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function computeTemporalScore(entry: OrionMemoryEntry, nowMs: number): number {
  if (entry.temporal.expiresAt && Date.parse(entry.temporal.expiresAt) < nowMs) {
    return 0;
  }
  const refMs = Date.parse(entry.temporal.lastAccessedAt || entry.temporal.createdAt);
  if (!Number.isFinite(refMs)) return 0.5;
  const ageDays = Math.max(0, (nowMs - refMs) / 86_400_000);
  // Semantic/procedural memories decay far more slowly than episodic ones.
  const halfLifeDays = entry.layer === 'episodic' ? 14 : 90;
  return Math.exp(-ageDays / halfLifeDays);
}

/**
 * Hybrid memory retrieval with strict account + project isolation and
 * Free Tier private embedding protection.
 */
export function hybridRetrieveMemories(
  records: ReadonlyArray<OrionMemoryEntry>,
  query: OrionMemoryQuery,
): { hits: OrionMemoryHit[]; blockedPrivateCount: number; contradictions: Array<{ memoryA: string; memoryB: string; reason: string }> } {
  const nowMs = query.nowMs ?? Date.now();
  const maxResults = Math.max(1, Math.min(query.maxResults ?? 8, 50));
  const minConfidence = query.minConfidence ?? 0.2;
  const queryTokens = new Set(tokenize(query.text));
  const isFreeTier = query.billingTier === 'free';
  const allowVector = Boolean(query.queryEmbedding?.length) && !(isFreeTier && !query.allowPrivateEmbeddings);

  let blockedPrivateCount = 0;
  const hits: OrionMemoryHit[] = [];

  for (const memory of records) {
    // 1. Strict account isolation
    if (memory.accountId !== query.accountId) continue;
    // 2. Strict project isolation (when query targets a project, allow only same project or global undefined)
    if (query.projectId && memory.projectId && memory.projectId !== query.projectId) continue;
    // 3. Validity & expiration guard
    if (memory.validity === 'retracted' || memory.validity === 'expired') continue;
    if (memory.temporal.expiresAt && Date.parse(memory.temporal.expiresAt) < nowMs) continue;
    if (memory.confidence < minConfidence) continue;

    // 4. Privacy guard: never send private memory content to Free Tier vector matching
    const isPrivateMemory = memory.privacyLevel === 'private' || PRIVATE_RE.test(memory.content);
    const useVectorForThis = allowVector && !(isFreeTier && isPrivateMemory);
    if (isFreeTier && isPrivateMemory && query.queryEmbedding?.length && !query.allowPrivateEmbeddings) {
      blockedPrivateCount += 1;
    }

    const memTokens = tokenize(memory.content);
    let overlap = 0;
    for (const tok of memTokens) {
      if (queryTokens.has(tok)) overlap += 1;
    }
    const lexicalScore = queryTokens.size > 0 ? Math.min(1, overlap / queryTokens.size) : 0;
    const vectorScore = useVectorForThis
      ? Math.max(0, cosineSimilarity(query.queryEmbedding, memory.embedding))
      : 0;
    const temporalScore = computeTemporalScore(memory, nowMs);

    const reasons: string[] = [];
    if (lexicalScore > 0) reasons.push(`lexical:${lexicalScore.toFixed(2)}`);
    if (vectorScore > 0) reasons.push(`cosine:${vectorScore.toFixed(2)}`);
    reasons.push(`temporal:${temporalScore.toFixed(2)}`);
    if (memory.validity === 'contradicted') reasons.push('contradicted');

    const score =
      lexicalScore * 0.45 +
      vectorScore * 0.35 +
      temporalScore * 0.12 +
      memory.confidence * 0.08;

    if (queryTokens.size === 0 || lexicalScore > 0 || vectorScore > 0.15) {
      hits.push({
        memory,
        score: Number(score.toFixed(4)),
        lexicalScore: Number(lexicalScore.toFixed(4)),
        vectorScore: Number(vectorScore.toFixed(4)),
        temporalScore: Number(temporalScore.toFixed(4)),
        reasons,
      });
    }
  }

  hits.sort((a, b) => b.score - a.score);
  const topHits = hits.slice(0, maxResults);

  // Contradiction check among returned hits (conflicting wake times or explicit link)
  const contradictions: Array<{ memoryA: string; memoryB: string; reason: string }> = [];
  for (let i = 0; i < topHits.length; i++) {
    const a = topHits[i].memory;
    for (let j = i + 1; j < topHits.length; j++) {
      const b = topHits[j].memory;
      if (a.contradictionId === b.id || b.contradictionId === a.id) {
        contradictions.push({ memoryA: a.id, memoryB: b.id, reason: 'explicit_contradiction_link' });
        continue;
      }
      if (a.category === b.category && a.category === 'rotina') {
        const wakeA = a.content.match(/acord[oa]\s+[aà]s\s+(\d{1,2})/i)?.[1];
        const wakeB = b.content.match(/acord[oa]\s+[aà]s\s+(\d{1,2})/i)?.[1];
        if (wakeA && wakeB && wakeA !== wakeB) {
          contradictions.push({ memoryA: a.id, memoryB: b.id, reason: `conflicting_wake_time:${wakeA}vs${wakeB}` });
        }
      }
    }
  }

  return { hits: topHits, blockedPrivateCount, contradictions };
}

/** Build a bounded, privacy-aware Context Engineering packet for Orion. */
export function buildEngineeredContext(params: {
  prompt: string;
  accountId: string;
  projectId?: string;
  memories: ReadonlyArray<OrionMemoryEntry>;
  billingTier?: 'free' | 'paid';
  queryEmbedding?: number[];
  maxContextTokens?: number;
  nowMs?: number;
}): OrionContextPacket {
  const intent = classifyOrionIntent(params.prompt);
  const retrieval = hybridRetrieveMemories(params.memories, {
    text: params.prompt,
    accountId: params.accountId,
    projectId: params.projectId,
    queryEmbedding: params.queryEmbedding,
    billingTier: params.billingTier,
    allowPrivateEmbeddings: params.billingTier === 'paid',
    nowMs: params.nowMs,
  });

  const maxChars = Math.max(200, (params.maxContextTokens ?? 800) * 4);
  const lines: string[] = [];
  let usedChars = 0;

  for (const hit of retrieval.hits) {
    const label = `[${hit.memory.layer}/${hit.memory.category}] ${hit.memory.content}`;
    if (usedChars + label.length + 1 > maxChars) break;
    lines.push(label);
    usedChars += label.length + 1;
  }

  const contextText = lines.join('\n');
  const estimatedTokens = Math.ceil(contextText.length / 4);

  return {
    accountId: params.accountId,
    projectId: params.projectId,
    privacyLevel: intent.privacyLevel,
    intent,
    memories: retrieval.hits,
    contradictions: retrieval.contradictions,
    blockedPrivateMemories: retrieval.blockedPrivateCount,
    contextText,
    estimatedTokens,
  };
}
