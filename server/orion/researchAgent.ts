import type {
  GitHubPortfolioProfile,
  TavilyCleanSearchResult,
} from './types';
import { resolveGitHubToken, resolveTavilyApiKey } from './credentials';

interface CachedGitHubEntry {
  profile: GitHubPortfolioProfile;
  etag?: string;
  expiresAt: number;
}

const GITHUB_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const githubPortfolioCache = new Map<string, CachedGitHubEntry>();

export const KNOWN_DEVELOPER_WORK_TOOLS = [
  'antigravity',
  'cursor',
  'windsurf',
  'claude code',
  'github copilot',
  'copilot',
  'vscode',
  'vs code',
  'aider',
  'zed',
  'neovim',
  'trae',
];

const CONVERSATIONAL_FILLER_CLAUSES: RegExp[] = [
  /\bvou\s+codar\s+at[eé]\s+(?:as\s+)?\d{1,2}(?:h|:\d{2})?\b/gi,
  /\bquero\s+codar\s+at[eé]\s+(?:as\s+)?\d{1,2}(?:h|:\d{2})?\b/gi,
  /\bme\s+recomenda\s+\d*\s*(?:ideias?|op[cç][oõ]es|projetos?)\b/gi,
  /\bbasead[ao]s?\s+no\s+meu\s+github\b/gi,
  /\bolhando\s+(?:o\s+)?meu\s+github\b/gi,
  /\busando\s+(?:o\s+)?(?:antigravity|cursor|windsurf|claude\s+code|copilot|vs\s*code|vscode)\b/gi,
  /\bcom\s+(?:o\s+)?(?:antigravity|cursor|windsurf|claude\s+code|copilot|vs\s*code|vscode)\b/gi,
  /\bno\s+(?:antigravity|cursor|windsurf|vs\s*code|vscode)\b/gi,
  /\bpra\s+hoje\s+[aà]\s+noite\b/gi,
  /\bpara\s+esta\s+madrugada\b/gi,
];

const CANDIDATE_DOMAINS: Array<{ domain: string; keywords: RegExp }> = [
  { domain: 'produtividade & hábitos', keywords: /\b(foco|meta|habit|rotina|todo|task|pomodoro|agenda)\b/i },
  { domain: 'developer tools & CLI', keywords: /\b(cli|terminal|linter|ast|compiler|sdk|devtools|git)\b/i },
  { domain: 'finanças & observabilidade de custos', keywords: /\b(finan|budget|cost|billing|telemetry|metrics|observability)\b/i },
  { domain: 'segurança & criptografia local', keywords: /\b(sec|auth|vault|crypto|scanner|audit|firewall)\b/i },
  { domain: 'automação & webhooks', keywords: /\b(bot|webhook|workflow|cron|pipeline|scraper)\b/i },
  { domain: 'tempo real & colaboração', keywords: /\b(realtime|websocket|canvas|sync|webrtc|multiplayer)\b/i },
];

export function clearGitHubPortfolioCache(): void {
  githubPortfolioCache.clear();
}

export interface GitHubRepoRaw {
  name: string;
  description?: string | null;
  language?: string | null;
  topics?: string[];
  fork?: boolean;
}

export function analyzeGitHubRepos(
  username: string,
  repos: GitHubRepoRaw[],
  etag?: string,
  fromCache = false
): GitHubPortfolioProfile {
  const ownRepos = repos.filter((r) => !r.fork);
  const existingProjectNames = ownRepos.map((r) => r.name);

  const langCounts = new Map<string, number>();
  for (const r of ownRepos) {
    if (r.language) {
      langCounts.set(r.language, (langCounts.get(r.language) || 0) + 1);
    }
  }

  const dominantStack = Array.from(langCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([lang]) => lang);

  if (dominantStack.length === 0) {
    dominantStack.push('TypeScript', 'Node.js', 'React');
  }

  const exploredDomains = new Set<string>();
  for (const r of ownRepos) {
    const corpus = `${r.name} ${r.description || ''} ${(r.topics || []).join(' ')}`;
    for (const cand of CANDIDATE_DOMAINS) {
      if (cand.keywords.test(corpus)) {
        exploredDomains.add(cand.domain);
      }
    }
  }

  const suggestedDomainGaps = CANDIDATE_DOMAINS.map((c) => c.domain).filter(
    (d) => !exploredDomains.has(d)
  );

  return {
    username,
    fetchedAt: new Date().toISOString(),
    etag,
    fromCache,
    existingProjectNames,
    existingRepoDescriptions: ownRepos.slice(0, 12).map((r) => ({
      name: r.name,
      description: r.description || '',
      language: r.language || 'TypeScript',
      topics: r.topics || [],
    })),
    dominantStack,
    exploredDomains: Array.from(exploredDomains),
    suggestedDomainGaps:
      suggestedDomainGaps.length > 0
        ? suggestedDomainGaps
        : ['developer tools & CLI', 'observabilidade & telemetria'],
  };
}

/**
 * Fetches the user's GitHub portfolio with conditional ETag / If-None-Match caching (10-minute TTL).
 */
export async function fetchGitHubPortfolioWithCache(params: {
  username?: string;
  forceRefresh?: boolean;
  seedRepos?: GitHubRepoRaw[];
  fetchImpl?: typeof fetch;
}): Promise<GitHubPortfolioProfile> {
  const username = (
    params.username ||
    process.env.GITHUB_USERNAME ||
    'Guuh-dev'
  ).trim();
  const cacheKey = username.toLowerCase();
  const now = Date.now();
  const cached = githubPortfolioCache.get(cacheKey);

  if (!params.forceRefresh && cached && cached.expiresAt > now) {
    return {
      ...cached.profile,
      fromCache: true,
    };
  }

  if (params.seedRepos) {
    const profile = analyzeGitHubRepos(username, params.seedRepos, 'W/"seed-etag"', false);
    githubPortfolioCache.set(cacheKey, {
      profile,
      etag: 'W/"seed-etag"',
      expiresAt: now + GITHUB_CACHE_TTL_MS,
    });
    return profile;
  }

  const fetcher = params.fetchImpl || globalThis.fetch;
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'MetaFoco-Orion-v2.3.0',
  };
  const ghToken =
    resolveGitHubToken() || process.env.GITHUB_OTA_TOKEN?.trim() || '';
  if (ghToken) {
    headers.Authorization = `Bearer ${ghToken}`;
  }
  if (cached?.etag && !params.forceRefresh) {
    headers['If-None-Match'] = cached.etag;
  }

  try {
    const res = await fetcher(
      `https://api.github.com/users/${encodeURIComponent(username)}/repos?per_page=30&sort=updated`,
      { headers }
    );

    if (res.status === 304 && cached) {
      cached.expiresAt = now + GITHUB_CACHE_TTL_MS;
      return {
        ...cached.profile,
        fromCache: true,
      };
    }

    if (res.ok) {
      const repos = (await res.json()) as GitHubRepoRaw[];
      const etag = res.headers.get('etag') || undefined;
      const profile = analyzeGitHubRepos(username, repos, etag, false);
      githubPortfolioCache.set(cacheKey, {
        profile,
        etag,
        expiresAt: now + GITHUB_CACHE_TTL_MS,
      });
      return profile;
    }
  } catch {
    // Fallback to cached or baseline profile if offline
  }

  if (cached) {
    return { ...cached.profile, fromCache: true };
  }

  const fallbackRepos: GitHubRepoRaw[] = [
    {
      name: 'MetaFocoAppPessoal',
      description: 'App gamificado de rotina, missões diárias, foco e assistente Orion',
      language: 'TypeScript',
      topics: ['productivity', 'habit-tracker', 'react', 'capacitor'],
    },
  ];
  const fallbackProfile = analyzeGitHubRepos(
    username,
    fallbackRepos,
    undefined,
    false
  );
  githubPortfolioCache.set(cacheKey, {
    profile: fallbackProfile,
    expiresAt: now + GITHUB_CACHE_TTL_MS,
  });
  return fallbackProfile;
}

/**
 * R6 Guard: Extracts a clean, semantic technical search query for Tavily.
 * - Separates the user's coding IDE/agent ("Antigravity", "Cursor", "VS Code") from the topic.
 * - Never leaks raw conversational clauses ("vou codar até as 2h", "baseadas no meu GitHub").
 */
export function buildCleanTavilySearchQuery(params: {
  topic: string;
  stackFocus?: string[];
  domainGap?: string;
  userWorkToolToExclude?: string;
  portfolio?: GitHubPortfolioProfile;
}): { cleanQuery: string; excludedWorkTools: string[] } {
  let cleanTopic = params.topic || '';

  const excludedWorkTools: string[] = [];
  if (params.userWorkToolToExclude) {
    excludedWorkTools.push(params.userWorkToolToExclude.trim().toLowerCase());
  }

  for (const tool of KNOWN_DEVELOPER_WORK_TOOLS) {
    const escaped = tool.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\\b${escaped}\\b`, 'gi');
    if (re.test(cleanTopic)) {
      if (!excludedWorkTools.includes(tool)) {
        excludedWorkTools.push(tool);
      }
      cleanTopic = cleanTopic.replace(re, ' ');
    }
  }

  for (const regex of CONVERSATIONAL_FILLER_CLAUSES) {
    cleanTopic = cleanTopic.replace(regex, ' ');
  }

  for (const tool of excludedWorkTools) {
    const escaped = tool.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    cleanTopic = cleanTopic.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), ' ');
  }

  cleanTopic = cleanTopic
    .replace(
      /\b(usando|baseadas?|meu|github|ideias?|recomenda\w*|sugere|sugira|vou|codar|ate|hoje|noite|nov[oa]s?|monta\w*|monte|grade|cronograma|blocos?|foco|pausa|pausas|rotina|agenda|cria\w*|crie)\b/gi,
      ' '
    )
    .replace(/\s{2,}/g, ' ')
    .trim();

  const stack =
    params.stackFocus && params.stackFocus.length > 0
      ? params.stackFocus.slice(0, 3)
      : params.portfolio?.dominantStack.slice(0, 2) || ['TypeScript', 'Node.js'];

  const domain =
    params.domainGap ||
    params.portfolio?.suggestedDomainGaps[0] ||
    'developer tools CLI observability';

  const parts = [
    cleanTopic || 'open source software architecture project',
    domain,
    ...stack,
  ]
    .map((p) => p.trim())
    .filter(Boolean);

  // Deduplicate tokens while preserving order
  const uniqueWords: string[] = [];
  const seen = new Set<string>();
  for (const word of parts.join(' ').split(/\s+/)) {
    const lower = word.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      uniqueWords.push(word);
    }
  }

  return {
    cleanQuery: uniqueWords.join(' ').slice(0, 160).trim(),
    excludedWorkTools,
  };
}

export async function executeCleanTavilySearch(params: {
  topic: string;
  stackFocus?: string[];
  domainGap?: string;
  userWorkToolToExclude?: string;
  portfolio?: GitHubPortfolioProfile;
  fetchImpl?: typeof fetch;
}): Promise<TavilyCleanSearchResult> {
  const { cleanQuery, excludedWorkTools } = buildCleanTavilySearchQuery(params);
  const existingNames = (params.portfolio?.existingProjectNames || []).map((n) =>
    n.toLowerCase()
  );

  const apiKey = resolveTavilyApiKey();
  const fetcher = params.fetchImpl || globalThis.fetch;

  let rawResults: Array<{ title: string; url: string; snippet: string }> = [];

  if (apiKey) {
    try {
      const res = await fetcher('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          api_key: apiKey,
          query: cleanQuery,
          search_depth: 'basic',
          max_results: 6,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          results?: Array<{ title?: string; url?: string; content?: string }>;
        };
        rawResults = (data.results || []).map((r) => ({
          title: r.title || 'Referência Técnica',
          url: r.url || '',
          snippet: r.content || '',
        }));
      }
    } catch {
      // Fallback to curated domain-gap inspirations below
    }
  }

  if (rawResults.length === 0) {
    rawResults = [
      {
        title: 'Local-First CLI Secret & API Drift Auditor (TypeScript/Node.js)',
        url: 'https://github.com/topics/developer-tools',
        snippet:
          'Ferramenta CLI e daemon local para auditar contratos de API, latência de LLM e vazamento de segredos em tempo real.',
      },
      {
        title: 'LLM Cost & Circuit-Breaker Telemetry Proxy',
        url: 'https://github.com/topics/observability',
        snippet:
          'Proxy leve com circuit-breaker por modelo, rastreamento de tokens/custo e replay determinístico de tool calls.',
      },
      {
        title: 'CRDT Real-Time Markdown Architecture Canvas',
        url: 'https://github.com/topics/local-first',
        snippet:
          ' Quadro arquitetural colaborativo local-first com sincronização WebSocket e exportação direta para diagramas.',
      },
    ];
  }

  // Filter out any item that collides with an existing repo in the user's GitHub portfolio
  const filtered = rawResults.filter((item) => {
    const titleLower = item.title.toLowerCase();
    return !existingNames.some((repoName) => repoName && titleLower.includes(repoName));
  });

  return {
    cleanQuery,
    excludedWorkTools,
    excludedExistingRepos: params.portfolio?.existingProjectNames || [],
    results: filtered,
  };
}
