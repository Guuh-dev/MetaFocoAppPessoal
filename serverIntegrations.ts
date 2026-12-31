import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export function getWhatsAppAuthDir(): string {
  const envDir = process.env.WA_AUTH_DIR?.trim();
  return envDir ? path.resolve(envDir) : path.resolve(__dirname, '.whatsapp-auth');
}

export function clearWhatsAppAuthDir(dir: string = getWhatsAppAuthDir()): void {
  try {
    const entries = fs.readdirSync(dir);
    for (const entry of entries) {
      try {
        fs.rmSync(path.join(dir, entry), { recursive: true, force: true });
      } catch {
        // Ignore individual entry cleanup errors
      }
    }
  } catch (err) {
    // Gracefully ignore ENOENT/ENOTDIR; never rmdir the mount point itself (prevents Docker EBUSY)
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code && code !== 'ENOENT' && code !== 'ENOTDIR') {
      // Best-effort silent cleanup
    }
  }
}

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

// Legacy unofficial WhatsApp Web/Baileys runtime was permanently removed.
// Official Cloud API integration lives under server/integrations/whatsappService.ts.

const HIGH_AUTHORITY_DOMAINS = [
  'docs.docker.com',
  'docs.github.com',
  'developer.mozilla.org',
  'react.dev',
  'postgresql.org',
  'roadmap.sh',
  'kubernetes.io',
  'nodejs.org',
  'typescriptlang.org',
  'stackoverflow.com',
  'en.wikipedia.org',
  'pt.wikipedia.org',
];

const AUTHORITATIVE_TECH_REFERENCES: Array<{
  pattern: RegExp;
  title: string;
  url: string;
  snippet: string;
}> = [
  {
    pattern: /\bdocker\b/i,
    title: 'Docker Official Documentation — Containers, Dockerfile & Compose',
    url: 'https://docs.docker.com/get-started/',
    snippet: 'Guias oficiais de imagens, multi-stage builds, Docker Compose, volumes, redes e boas práticas de produção.',
  },
  {
    pattern: /\b(ci\/?cd|github\s*actions|pipeline|deploy\s*automatizado)\b/i,
    title: 'GitHub Actions Documentation — CI/CD Workflows & Automation',
    url: 'https://docs.github.com/en/actions',
    snippet: 'Documentação oficial para workflows de CI/CD, testes automatizados, cache de dependências, secrets e deploy contínuo.',
  },
  {
    pattern: /\b(api|rest|restful|oauth2?|jwt|http)\b/i,
    title: 'MDN Web Docs — HTTP & REST API Guides',
    url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP',
    snippet: 'Referência oficial sobre verbos HTTP, status codes, headers, CORS, autenticação e segurança em APIs.',
  },
  {
    pattern: /\b(sql|postgres|postgresql|banco\s+de\s+dados)\b/i,
    title: 'PostgreSQL Official Documentation — Queries, Indexes & Modeling',
    url: 'https://www.postgresql.org/docs/current/',
    snippet: 'Documentação oficial sobre modelagem relacional, índices, EXPLAIN ANALYZE e otimização de consultas SQL.',
  },
  {
    pattern: /\b(react|hooks|frontend)\b/i,
    title: 'React Official Documentation',
    url: 'https://react.dev/learn',
    snippet: 'Documentação oficial do React com padrões modernos de componentes, hooks, estado e performance.',
  },
  {
    pattern: /\b(typescript|ts)\b/i,
    title: 'TypeScript Handbook — Official Docs',
    url: 'https://www.typescriptlang.org/docs/handbook/intro.html',
    snippet: 'Guia oficial de tipagem estática, generics, narrowing e boas práticas em TypeScript.',
  },
  {
    pattern: /\b(kubernetes|k8s)\b/i,
    title: 'Kubernetes Official Documentation',
    url: 'https://kubernetes.io/docs/home/',
    snippet: 'Referência oficial para pods, deployments, services, ingress e orquestração de containers.',
  },
  {
    pattern: /\b(roadmap|trilha|carreira|plano\s+de\s+estudo)\b/i,
    title: 'roadmap.sh — Developer Roadmaps & Study Paths',
    url: 'https://roadmap.sh/',
    snippet: 'Trilhas atualizadas de engenharia de software, backend, frontend, DevOps e arquitetura.',
  },
];

export const ORION_TAVILY_MIN_SCORE = 0.45;

const OFF_TOPIC_RESULT_RE =
  /\b(climatempo|previs[aã]o\s+do\s+tempo|homeopatia|farmac[eê]utico|odontolog\w*|implaorto|cl[ií]nica\s+dent|hor[oó]scopo|receita\s+de\s+bolo|previsao\s+tempo)\b/i;

const TECHNICAL_QUERY_RE =
  /\b(arquitetura|agent\w*|software|github|antigravity|dev|code|codigo|api|sql|postgres|react|typescript|docker|ai|ia|llm|neural|mcp|cli|sdk|backend|frontend|devops)\b/i;

const TECHNICAL_RESULT_RE =
  /\b(agentic|architecture|neural|retrieval|workflow|github|open[- ]?source|developer|software|typescript|react|python|rust|docker|postgres|sql|api|llm|mcp|cli|sdk|tool\s+execution|codebase|repository|repo)\b/i;

export function isSearchResultRelevant(
  item: Pick<WebSearchResult, 'title' | 'url' | 'snippet'>,
  query: string,
): boolean {
  const haystack = `${item.title} ${item.url} ${item.snippet}`;
  if (OFF_TOPIC_RESULT_RE.test(haystack)) return false;

  const queryNorm = (query || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const queryTokens = queryNorm
    .split(/[^a-z0-9]+/)
    .filter(
      (t) =>
        t.length >= 3 &&
        !['2025', '2026', 'best', 'open', 'source', 'ideas', 'projects', 'workflow'].includes(t),
    );

  if (queryTokens.length === 0) return true;
  const hayNorm = haystack
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (queryTokens.some((tok) => hayNorm.includes(tok) || (tok.length >= 5 && hayNorm.includes(tok.slice(0, 5))))) {
    return true;
  }
  if (TECHNICAL_QUERY_RE.test(queryNorm) && TECHNICAL_RESULT_RE.test(hayNorm)) {
    return true;
  }
  return false;
}

export function buildOrionSearchQueries(userText: string): string[] {
  const clean = (userText || '').trim();
  if (!clean) return [];

  const searchText = clean.normalize('NFD').replace(/\p{Diacritic}/gu, '');
  const asksAboutIdeItself =
    /\b(?:novidades?|como\s+usar|como\s+funciona|documentacao|tutorial|pricing|preco|review|o\s+que\s+e|compar\w*)\s+(?:do\s+|da\s+|de\s+|sobre\s+(?:o\s+)?)?(?:google\s+)?(?:antigravity|cursor|copilot|windsurf|claude\s*code)\b/i.test(
      searchText,
    );
  const mentionsIdeAsExecutionTool =
    /\b(?:usando|com|via|pelo|no)\s+(?:o\s+|a\s+)?(?:google\s+)?(?:antigravity|cursor|copilot|vs\s*code|vscode|windsurf|claude\s*code)\b/i.test(
      searchText,
    ) ||
    (/\b(?:antigravity|cursor|copilot|windsurf)\b/i.test(searchText) && !asksAboutIdeItself);
  const isProductOrPortfolioDiscovery =
    /\b(?:github|portf[oó]lio|reposit[oó]rio|repos?|sugest\w*|ideia\w*|projeto\w*|micro-?saas|produto\w*|upar\s+c[oó]digo|subir\s+c[oó]digo)\b/i.test(
      clean,
    );

  // When user asks for real project/GitHub ideas USING an IDE/agent tool, search for high-impact
  // software products & open-source tools — NOT tutorials about the IDE itself.
  if (isProductOrPortfolioDiscovery && !asksAboutIdeItself) {
    const domainClean = searchText
      .replace(/\b(?:hoje|amanha|depois\s+de\s+amanha|esta\s+semana|essa\s+semana)\b/gi, ' ')
      .replace(/\b(?:vou|quero|preciso|posso|devo|bora|vamos)\s+(?:dormir|deitar|acordar|codar|programar|estudar|trabalhar|focar|desenvolver|fazer|agir|ficar)\b/gi, ' ')
      .replace(/\b(?:dormir|deitar|acordar|codar|programar)\b/gi, ' ')
      .replace(/\b(?:ate|das?|de)\s+(?:as?\s+)?\d{1,2}(?:\s*[:h]\s*\d{2}|\s*h)?\b/gi, ' ')
      .replace(/\b\d{1,2}\s*(?::\s*\d{2}|h(?:\s*\d{2})?)\b/gi, ' ')
      .replace(/\b(?:madrugada|manha|tarde|noite|horario|horarios|pausa|pausas|rotina|agenda)\b/gi, ' ')
      .replace(/\b(?:hidratacao|hidratar|agua|skincare|espinhas?|acne|cuidado\w*\s+(?:com\s+a\s+|pra\s+|para\s+)?pele|pele)\b/gi, ' ')
      .replace(/\b(?:google\s+)?(?:antigravity|cursor|copilot|vs\s*code|vscode|windsurf|claude\s*code)\b/gi, ' ')
      .replace(/\b(?:por\s+favor|me\s+da|me\s+de|me\s+passa|pesquis\w*|busqu\w*|procur\w*|quero\s+agir\s+bastante|agir\s+bastante|ja\s+organiza\w*|organiza\w*|meu\s+perfil|perfil|usando|bastante|reais|real|bom|boas|bons|github|sugest\w*|suger\w*|sugira|recomenda\w*|ideia\w*|projeto\w*|portfolio|vou|ate|nov[oa]s?|monta\w*|monte|grade|cronograma|blocos?|foco|cria\w*|crie|faz|faca|plano|roteiro|trilha)\b/gi, ' ')
      .replace(/\b(?:de|do|da|dos|das|no|na|nos|nas|pro|pra|para|com|sem|em|por|que|e|o|a|os|as|um|uma|uns|umas|meu|minha|meus|minhas|ja|me)\b/gi, ' ')
      .replace(/[.,!?;:()]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (domainClean.length >= 4) {
      return [
        `high impact ${domainClean.split(' ').slice(0, 4).join(' ')} open source project ideas GitHub 2026`,
        'high impact AI developer tools micro-SaaS open source project ideas GitHub 2026',
      ];
    }
    return [
      'high impact AI developer tools micro-SaaS open source project ideas GitHub 2026',
      'trending full stack TypeScript AI automation projects GitHub 2026',
    ];
  }

  let stripped = searchText
    .replace(/\b(?:hoje|amanha|depois\s+de\s+amanha|esta\s+semana|essa\s+semana)\b/gi, ' ')
    .replace(/\b(?:vou|quero|preciso|posso|devo|bora|vamos)\s+(?:dormir|deitar|acordar|codar|programar|estudar|trabalhar|focar|desenvolver|fazer|agir|ficar)\b/gi, ' ')
    .replace(/\b(?:dormir|deitar|acordar|codar|programar)\b/gi, ' ')
    .replace(/\b(?:ate|das?|de)\s+(?:as?\s+)?\d{1,2}(?:\s*[:h]\s*\d{2}|\s*h)?\b/gi, ' ')
    .replace(/\b\d{1,2}\s*(?::\s*\d{2}|h(?:\s*\d{2})?)\b/gi, ' ')
    .replace(/\b(?:madrugada|manha|tarde|noite|horario|horarios|pausa|pausas|rotina|agenda)\b/gi, ' ')
    .replace(/\b(?:hidratacao|hidratar|agua|skincare|espinhas?|acne|cuidado\w*\s+(?:com\s+a\s+|pra\s+|para\s+)?pele|pele)\b/gi, ' ')
    .replace(/\b(?:por\s+favor|me\s+da|me\s+de|me\s+passa|pesquis\w*|busqu\w*|procur\w*|quero\s+agir\s+bastante|agir\s+bastante|ja\s+organiza\w*|organiza\w*|meu\s+perfil|perfil|usando|bastante|reais|real|bom|boas|bons|vou|ate)\b/gi, ' ')
    .replace(/\b(?:me\s+)?(?:sugere|sugira|sugestoes?|recomenda\w*|monta|monte|cria|crie|faz|faca|quero|plano|roteiro|trilha|blocos?\s+de\s+estudo|dicas?|ideias?)\b/gi, ' ')
    .replace(/\b(?:um|uma|uns|umas|\d+)\s+blocos?\b/gi, ' ')
    .replace(/\b(?:estudando|estudar|estude|aprendendo|aprender)\b/gi, ' ')
    .replace(/\b(?:no\s+app|no\s+meta)\b/gi, ' ')
    .replace(/\b(?:de|do|da|dos|das|no|na|nos|nas|pro|pra|para|com|sem|em|por|que|e|o|a|os|as|um|uma|uns|umas|meu|minha|meus|minhas|ja|me)\b/gi, ' ')
    .replace(/[.,!?;:()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\bpostgres\b/gi, 'PostgreSQL');

  if (mentionsIdeAsExecutionTool && !asksAboutIdeItself) {
    stripped = stripped
      .replace(/\b(?:google\s+)?(?:antigravity|cursor|copilot|vs\s*code|vscode|windsurf|claude\s*code)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  } else {
    stripped = stripped.replace(/\bantigravity\b/gi, 'Google Antigravity');
  }

  const conciseWords = stripped.split(' ').filter(Boolean).slice(0, 7).join(' ');
  const coreTopic = conciseWords.length >= 3 ? conciseWords : searchText.slice(0, 60).trim();
  return [coreTopic];
}

export function shouldTriggerOrionWebSearch(userText: string, mode?: string): boolean {
  const clean = (userText || '').trim();
  if (!clean) return false;
  if (
    /\b(google\s*calendar|calend[aá]rio|gmail|e-?mail|whatsapp|\bwpp\b|\bzap\b)\b/i.test(
      clean,
    )
  ) {
    return false;
  }
  // Pure personal routine CRUD commands without advisory/study/research intent should never search the web
  const isPureRoutineCrud =
    /\b(exclua|excluir|apague|apagar|limpe|limpar|remova|remover|deduplique|muda\w*|alter\w*|remarc\w*|reagend\w*|troc\w*|cria\s+(?:os|as|uma?|esse|esses)|conclui\w*|marca\s+como)\b/i.test(
      clean,
    ) &&
    !/\b(suger\w*|sugest\w*|pesquis\w*|busqu\w*|estud\w*|roteir\w*|boas\s+praticas|melhores\s+praticas|como\s+funciona|ideia\w*)\b/i.test(
      clean,
    );
  if (isPureRoutineCrud) {
    return false;
  }
  if (mode === 'professor') {
    return clean.length >= 12;
  }
  return /\b(pesquis\w*|busqu\w*|procur\w*|google|internet|not[ií]cia|atualizad[oa]|pre[cç]o|cota[cç][aã]o|quem\s+[eé]|o\s+que\s+[eé]|como\s+funciona|quando\s+foi|vers[aã]o\s+mais\s+recente|expliqu\w*|ensin\w*|estud\w*|resumo\s+sobre|diferen[cç]a\s+entre|tutorial|suger\w*|sugest\w*|recomen\w*|roteir\w*|roadmap|trilha|boas\s+pr[aá]ticas|melhores\s+pr[aá]ticas|arquitetura|stack|compara\w*|documenta[cç][aã]o|ferramenta\w*|docker|ci\/?cd|kubernetes|api|sql|react|typescript|node|python|devops|cloud|antigravity|2025|2026)\b/i.test(
    clean,
  );
}

export const shouldTriggerWebSearch = shouldTriggerOrionWebSearch;

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function getDomainAuthorityScore(url: string): number {
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    const idx = HIGH_AUTHORITY_DOMAINS.findIndex(
      (domain) => hostname === domain || hostname.endsWith(`.${domain}`),
    );
    return idx >= 0 ? HIGH_AUTHORITY_DOMAINS.length - idx + 10 : 1;
  } catch {
    return 0;
  }
}

export type WebSearchProviderTag =
  | 'tavily'
  | 'exa'
  | 'tavily+exa'
  | 'official_docs'
  | 'ddg_wiki'
  | 'cache'
  | 'none';

export interface WebSearchRunStatus {
  results: WebSearchResult[];
  externalAvailable: boolean;
  timedOut: boolean;
  provider?: WebSearchProviderTag;
}

export const ORION_WEB_SEARCH_TIMEOUT_MS = 1_500;
export const ORION_PREMIUM_SEARCH_TIMEOUT_MS = 2_500;
export const ORION_WEB_SEARCH_CACHE_TTL_MS = 15 * 60 * 1_000;
const ORION_WEB_SEARCH_CACHE_MAX_ENTRIES = 100;
const orionWebSearchCache = new Map<
  string,
  { expiresAt: number; status: WebSearchRunStatus }
>();

export function clearOrionWebSearchCache(): void {
  orionWebSearchCache.clear();
}

function cloneWebSearchStatus(status: WebSearchRunStatus): WebSearchRunStatus {
  return { ...status, results: status.results.map((result) => ({ ...result })) };
}

function cacheWebSearchStatus(cacheKey: string, status: WebSearchRunStatus): void {
  if (orionWebSearchCache.size >= ORION_WEB_SEARCH_CACHE_MAX_ENTRIES) {
    const oldestKey = orionWebSearchCache.keys().next().value;
    if (oldestKey) orionWebSearchCache.delete(oldestKey);
  }
  orionWebSearchCache.set(cacheKey, {
    expiresAt: Date.now() + ORION_WEB_SEARCH_CACHE_TTL_MS,
    status: cloneWebSearchStatus(status),
  });
}

async function runTavilySearch(
  query: string,
  limit: number,
  apiKey: string,
  signal: AbortSignal,
): Promise<{ ok: boolean; results: WebSearchResult[] }> {
  const response = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      api_key: apiKey,
      query,
      search_depth: 'basic',
      max_results: Math.min(8, limit + 2),
      include_answer: false,
      include_raw_content: false,
    }),
  });
  if (!response.ok) return { ok: false, results: [] };
  const payload = (await response.json()) as {
    results?: Array<{ title?: string; url?: string; content?: string; score?: number }>;
  } | null;
  const items: WebSearchResult[] = [];
  for (const entry of payload?.results || []) {
    if (!entry?.url || !entry?.title) continue;
    if (typeof entry.score === 'number' && entry.score < ORION_TAVILY_MIN_SCORE) continue;
    const candidate: WebSearchResult = {
      title: String(entry.title).trim().slice(0, 120),
      url: String(entry.url).trim(),
      snippet: String(entry.content || entry.title).replace(/\s+/g, ' ').trim().slice(0, 280),
    };
    if (!isSearchResultRelevant(candidate, query)) continue;
    items.push(candidate);
  }
  return { ok: true, results: items };
}

async function runExaSearch(
  query: string,
  limit: number,
  apiKey: string,
  signal: AbortSignal,
): Promise<{ ok: boolean; results: WebSearchResult[] }> {
  const response = await fetch('https://api.exa.ai/search', {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
    },
    body: JSON.stringify({
      query,
      numResults: Math.min(8, limit + 2),
      type: 'neural',
      contents: {
        highlights: { numSentences: 2, highlightsPerUrl: 2 },
      },
    }),
  });
  if (!response.ok) return { ok: false, results: [] };
  const payload = (await response.json()) as {
    results?: Array<{
      title?: string;
      url?: string;
      text?: string;
      highlights?: string[];
      score?: number;
    }>;
  } | null;
  const items: WebSearchResult[] = [];
  for (const entry of payload?.results || []) {
    if (!entry?.url) continue;
    if (typeof entry.score === 'number' && entry.score < ORION_TAVILY_MIN_SCORE) continue;
    const title = String(entry.title || entry.url).trim().slice(0, 120);
    const highlightText = Array.isArray(entry.highlights) ? entry.highlights.join(' ') : '';
    const snippetSource = highlightText || entry.text || title;
    const candidate: WebSearchResult = {
      title,
      url: String(entry.url).trim(),
      snippet: String(snippetSource).replace(/\s+/g, ' ').trim().slice(0, 280),
    };
    if (!isSearchResultRelevant(candidate, query)) continue;
    items.push(candidate);
  }
  return { ok: true, results: items };
}

export async function runFreeWebSearchWithStatus(
  query: string,
  maxResults = 6,
  timeoutMs = ORION_WEB_SEARCH_TIMEOUT_MS,
): Promise<WebSearchRunStatus> {
  const queries = buildOrionSearchQueries(query);
  const cleanQuery = queries[0] || query.trim();
  if (!cleanQuery) return { results: [], externalAvailable: true, timedOut: false, provider: 'none' };
  const limit = Math.max(1, Math.min(10, maxResults));

  const tavilyKey = process.env.TAVILY_INTEGRATION_API_KEY?.trim() || '';
  const exaKey = process.env.EXA_API_KEY?.trim() || '';
  const hasPremiumSearch = Boolean(tavilyKey || exaKey);
  const cacheKey = `${queries.join('||').toLocaleLowerCase()}|${limit}|${tavilyKey ? 't' : ''}${exaKey ? 'e' : ''}`;
  const cached = orionWebSearchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cloneWebSearchStatus(cached.status);
  }
  if (cached) orionWebSearchCache.delete(cacheKey);

  const results: WebSearchResult[] = [];
  const pushUnique = (item: WebSearchResult) => {
    if (!item.url || !item.title) return;
    if (results.some((r) => r.url === item.url)) return;
    results.push(item);
  };

  // Seed with matching official authoritative documentation references
  for (const ref of AUTHORITATIVE_TECH_REFERENCES) {
    if (ref.pattern.test(query) || ref.pattern.test(cleanQuery)) {
      pushUnique({ title: ref.title, url: ref.url, snippet: ref.snippet });
    }
  }

  // Fast-path official docs when no Tavily/Exa key is configured
  if (!hasPremiumSearch && results.length > 0) {
    const status: WebSearchRunStatus = {
      results: results.slice(0, limit),
      externalAvailable: false,
      timedOut: false,
      provider: 'official_docs',
    };
    cacheWebSearchStatus(cacheKey, status);
    return status;
  }

  // 1. Premium Search Cascade (Tavily + Exa in parallel across 1-2 clean queries, <= 2.5s budget)
  if (hasPremiumSearch) {
    const premiumBudgetMs = Math.max(
      1,
      Math.min(
        ORION_PREMIUM_SEARCH_TIMEOUT_MS,
        timeoutMs > ORION_WEB_SEARCH_TIMEOUT_MS ? timeoutMs : ORION_PREMIUM_SEARCH_TIMEOUT_MS,
      ),
    );
    const premiumController = new AbortController();
    let premiumTimer: ReturnType<typeof setTimeout> | undefined;
    let premiumTimedOut = false;
    try {
      const activeQueries = queries.slice(0, 2);
      const premiumTasks: Array<
        Promise<{ source: 'tavily' | 'exa'; ok: boolean; results: WebSearchResult[] }>
      > = [];
      for (const q of activeQueries) {
        if (tavilyKey) {
          premiumTasks.push(
            runTavilySearch(q, limit, tavilyKey, premiumController.signal).then((res) => ({
              source: 'tavily' as const,
              ...res,
            })),
          );
        }
        if (exaKey) {
          premiumTasks.push(
            runExaSearch(q, limit, exaKey, premiumController.signal).then((res) => ({
              source: 'exa' as const,
              ...res,
            })),
          );
        }
      }
      const timeoutPromise = new Promise<null>((resolve) => {
        premiumTimer = setTimeout(() => {
          premiumTimedOut = true;
          premiumController.abort();
          resolve(null);
        }, premiumBudgetMs);
      });
      const settledPremium =
        (await Promise.race([Promise.allSettled(premiumTasks), timeoutPromise])) || [];

      let tavilyOk = false;
      let exaOk = false;
      for (const entry of settledPremium) {
        if (entry.status === 'fulfilled' && entry.value.ok) {
          if (entry.value.source === 'tavily') tavilyOk = true;
          if (entry.value.source === 'exa') exaOk = true;
          for (const item of entry.value.results) {
            pushUnique(item);
          }
        }
      }

      if ((tavilyOk || exaOk) && results.length > 0) {
        const provider: WebSearchProviderTag =
          tavilyOk && exaOk ? 'tavily+exa' : tavilyOk ? 'tavily' : 'exa';
        const status: WebSearchRunStatus = {
          results: results.slice(0, limit),
          externalAvailable: true,
          timedOut: premiumTimedOut,
          provider,
        };
        cacheWebSearchStatus(cacheKey, status);
        return status;
      }
    } catch {
      // Fall through cleanly to authoritative docs + DDG/Wikipedia fallback
    } finally {
      if (premiumTimer !== undefined) clearTimeout(premiumTimer);
    }

    if (results.length > 0) {
      return {
        results: results.slice(0, limit),
        externalAvailable: false,
        timedOut: premiumTimedOut,
        provider: 'official_docs',
      };
    }
  }

  // 2. Free Fallback Cascade (DuckDuckGo + Wikipedia PT/EN, <= 1.5s budget)
  const budgetMs = Math.max(1, Math.min(ORION_WEB_SEARCH_TIMEOUT_MS, timeoutMs));
  const controller = new AbortController();
  let didTimeout = false;
  let timeout: ReturnType<typeof setTimeout> | undefined;

  try {
    const ddgUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(cleanQuery)}&format=json&no_html=1&skip_disambig=1`;
    const wikiUrls = [
      `https://pt.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanQuery)}&srlimit=${limit}&format=json&utf8=1`,
      `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanQuery)}&srlimit=${limit}&format=json&utf8=1`,
    ];
    const externalRequests = [
      fetch(ddgUrl, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      }).then(async (response) => ({
        ok: response.ok,
        data: response.ok ? await response.json() : null,
      })),
      ...wikiUrls.map((url) =>
        fetch(url, {
          signal: controller.signal,
          headers: { 'User-Agent': 'METAFocoApp/1.0 (https://metafocoapppessoal.onrender.com)' },
        }).then(async (response) => ({
          ok: response.ok,
          data: response.ok ? await response.json() : null,
        })),
      ),
    ];
    const timeoutResult = new Promise<null>((resolve) => {
      timeout = setTimeout(() => {
        didTimeout = true;
        controller.abort();
        resolve(null);
      }, budgetMs);
    });
    const settledResults = await Promise.race([
      Promise.allSettled(externalRequests),
      timeoutResult,
    ]);
    const settled = settledResults || [];
    const externalAvailable = settled.some(
      (result) => result.status === 'fulfilled' && result.value.ok,
    );

    const ddgResult = settled[0];
    if (ddgResult?.status === 'fulfilled' && ddgResult.value.ok) {
      const ddg = ddgResult.value.data as {
        Heading?: string;
        AbstractText?: string;
        AbstractURL?: string;
        RelatedTopics?: Array<{
          Text?: string;
          FirstURL?: string;
          Topics?: Array<{ Text?: string; FirstURL?: string }>;
        }>;
      } | null;

      if (ddg?.AbstractText && ddg?.AbstractURL) {
        pushUnique({
          title: ddg.Heading || cleanQuery,
          url: ddg.AbstractURL,
          snippet: ddg.AbstractText.slice(0, 260),
        });
      }

      for (const topic of ddg?.RelatedTopics || []) {
        if (results.length >= limit + 4) break;
        if (topic.FirstURL && topic.Text) {
          pushUnique({
            title: topic.Text.split(' - ')[0]?.slice(0, 90) || cleanQuery,
            url: topic.FirstURL,
            snippet: topic.Text.slice(0, 240),
          });
        } else if (Array.isArray(topic.Topics)) {
          for (const sub of topic.Topics) {
            if (results.length >= limit + 4) break;
            if (sub.FirstURL && sub.Text) {
              pushUnique({
                title: sub.Text.split(' - ')[0]?.slice(0, 90) || cleanQuery,
                url: sub.FirstURL,
                snippet: sub.Text.slice(0, 240),
              });
            }
          }
        }
      }
    }

    for (let wIdx = 0; wIdx < 2; wIdx++) {
      const wikiResult = settled[wIdx + 1];
      if (wikiResult?.status !== 'fulfilled' || !wikiResult.value.ok) continue;
      const lang = wIdx === 0 ? 'pt' : 'en';
      const wikiJson = wikiResult.value.data as {
        query?: { search?: Array<{ title?: string; snippet?: string }> };
      } | null;
      for (const entry of wikiJson?.query?.search || []) {
        if (results.length >= limit + 4) break;
        if (!entry.title) continue;
        const url = `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(entry.title.replace(/\s+/g, '_'))}`;
        pushUnique({
          title: entry.title,
          url,
          snippet: stripHtmlTags(entry.snippet || '').slice(0, 240) || entry.title,
        });
      }
    }

    const status: WebSearchRunStatus = {
      results: results
        .sort((a, b) => getDomainAuthorityScore(b.url) - getDomainAuthorityScore(a.url))
        .slice(0, limit),
      externalAvailable,
      timedOut: didTimeout,
      provider: externalAvailable ? 'ddg_wiki' : 'none',
    };
    if (!didTimeout && externalAvailable) {
      cacheWebSearchStatus(cacheKey, status);
    }
    return status;
  } catch {
    return {
      results: results
        .sort((a, b) => getDomainAuthorityScore(b.url) - getDomainAuthorityScore(a.url))
        .slice(0, limit),
      externalAvailable: false,
      timedOut: didTimeout,
      provider: 'none',
    };
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

export async function runFreeWebSearch(
  query: string,
  maxResults = 6,
): Promise<WebSearchResult[]> {
  const { results } = await runFreeWebSearchWithStatus(query, maxResults);
  return results;
}

// ============================================================================
// GitHub Read-Only Portfolio Connector (v2.1.0)
// ============================================================================

export interface GitHubRepoSummary {
  name: string;
  language: string | null;
  description: string | null;
  updatedAt: string;
  url: string;
}

export const GITHUB_PORTFOLIO_TIMEOUT_MS = 1_200;
const GITHUB_PORTFOLIO_CACHE_TTL_MS = 15 * 60 * 1_000;
const githubPortfolioCache = new Map<
  string,
  { expiresAt: number; etag?: string; repos: GitHubRepoSummary[] }
>();

export function clearGitHubPortfolioCache(): void {
  githubPortfolioCache.clear();
}

export function shouldFetchGitHubPortfolioContext(userText: string): boolean {
  const clean = (userText || '').trim();
  if (!clean) return false;
  // Never hit GitHub API for simple routine edits/deletions (e.g., "Muda o horário do lembrete")
  if (
    /\b(muda\w*|alter\w*|remarc\w*|reagend\w*|exclui\w*|apag\w*|limp\w*|remov\w*|conclui\w*)\b/i.test(
      clean,
    ) &&
    !/\b(sugest\w*|ideia\w*|pesquis\w*|portf[oó]lio|reposit[oó]rio|antigravity|upar|subir\s+c[oó]digo)\b/i.test(
      clean,
    )
  ) {
    return false;
  }
  return /\b(github|portf[oó]lio|reposit[oó]rio|repos|projeto|projetos|commit|commits|antigravity|upar|subir\s+c[oó]digo|publicar\s+no\s+github)\b/i.test(
    clean,
  );
}

export async function fetchGitHubPortfolioSummary(options?: {
  username?: string;
  token?: string;
  timeoutMs?: number;
  forceRevalidate?: boolean;
}): Promise<GitHubRepoSummary[]> {
  const username =
    options?.username?.trim() || process.env.GITHUB_USERNAME?.trim() || 'Guuh-dev';
  const token = options?.token?.trim() || process.env.GITHUB_INTEGRATION_TOKEN?.trim() || '';
  const cacheKey = username.toLowerCase();
  const cached = githubPortfolioCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() && !options?.forceRevalidate) {
    return cached.repos.map((r) => ({ ...r }));
  }

  const budgetMs = Math.max(
    100,
    Math.min(GITHUB_PORTFOLIO_TIMEOUT_MS, options?.timeoutMs ?? GITHUB_PORTFOLIO_TIMEOUT_MS),
  );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), budgetMs);

  try {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'METAFocoApp/2.3.0',
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (cached?.etag) {
      headers['If-None-Match'] = cached.etag;
    }
    const response = await fetch(
      `https://api.github.com/users/${encodeURIComponent(username)}/repos?sort=updated&per_page=10`,
      { signal: controller.signal, headers },
    );
    if (response.status === 304 && cached) {
      cached.expiresAt = Date.now() + GITHUB_PORTFOLIO_CACHE_TTL_MS;
      return cached.repos.map((r) => ({ ...r }));
    }
    if (!response.ok) {
      return cached ? cached.repos.map((r) => ({ ...r })) : [];
    }
    const raw = (await response.json()) as Array<{
      name?: string;
      language?: string | null;
      description?: string | null;
      updated_at?: string;
      html_url?: string;
      fork?: boolean;
    }>;
    if (!Array.isArray(raw)) {
      return cached ? cached.repos.map((r) => ({ ...r })) : [];
    }

    const repos: GitHubRepoSummary[] = raw
      .filter((r) => r && typeof r.name === 'string' && !r.fork)
      .slice(0, 10)
      .map((r) => ({
        name: String(r.name),
        language: typeof r.language === 'string' ? r.language : null,
        description: typeof r.description === 'string' ? r.description.slice(0, 140) : null,
        updatedAt: typeof r.updated_at === 'string' ? r.updated_at.slice(0, 10) : '',
        url: typeof r.html_url === 'string' ? r.html_url : '',
      }));

    const etag = response.headers?.get?.('etag') || cached?.etag;
    githubPortfolioCache.set(cacheKey, {
      expiresAt: Date.now() + GITHUB_PORTFOLIO_CACHE_TTL_MS,
      etag: etag || undefined,
      repos: repos.map((r) => ({ ...r })),
    });
    return repos;
  } catch {
    return cached ? cached.repos.map((r) => ({ ...r })) : [];
  } finally {
    clearTimeout(timer);
  }
}

