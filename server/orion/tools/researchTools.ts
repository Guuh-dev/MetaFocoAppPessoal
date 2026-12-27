import type { ExecutionLedger } from '../executionLedger';
import {
  executeCleanTavilySearch,
  fetchGitHubPortfolioWithCache,
  type GitHubRepoRaw,
} from '../researchAgent';
import { formatZodValidationError } from '../toolFeedback';
import type { GitHubPortfolioProfile } from '../types';
import { fetchGithubPortfolioSchema, searchWebTavilySchema } from './schemas';

export interface ResearchToolsContext {
  ledger: ExecutionLedger;
  githubUsername?: string;
  seedRepos?: GitHubRepoRaw[];
  lastFetchedPortfolio?: GitHubPortfolioProfile;
  fetchImpl?: typeof fetch;
}

export async function executeFetchGithubPortfolio(
  rawArgs: Record<string, unknown>,
  ctx: ResearchToolsContext
): Promise<Record<string, unknown>> {
  const parsed = fetchGithubPortfolioSchema.safeParse(rawArgs);
  if (!parsed.success) {
    const feedback = formatZodValidationError(
      'fetch_github_portfolio',
      parsed.error,
      'Envie opcionalmente username (string) e forceRefresh (boolean).'
    );
    ctx.ledger.recordToolCall({
      toolName: 'fetch_github_portfolio',
      args: rawArgs,
      status: 'failed',
      requestedCount: 1,
      matchedCount: 0,
      appliedCount: 0,
      failedCount: 1,
      resolvedIds: [],
      failedIds: [],
      humanSummary: 'Parâmetros inválidos ao buscar portfólio do GitHub.',
      warnings: [feedback.error],
    });
    return feedback as unknown as Record<string, unknown>;
  }

  const profile = await fetchGitHubPortfolioWithCache({
    username: parsed.data.username || ctx.githubUsername,
    forceRefresh: parsed.data.forceRefresh,
    seedRepos: ctx.seedRepos,
    fetchImpl: ctx.fetchImpl,
  });

  ctx.lastFetchedPortfolio = profile;

  ctx.ledger.recordToolCall({
    toolName: 'fetch_github_portfolio',
    args: parsed.data,
    status: 'read',
    requestedCount: 1,
    matchedCount: profile.existingProjectNames.length,
    appliedCount: profile.existingProjectNames.length,
    failedCount: 0,
    resolvedIds: profile.existingProjectNames,
    failedIds: [],
    humanSummary: `Portfólio GitHub (@${profile.username}) analisado: ${profile.existingProjectNames.length} repositório(s)${profile.fromCache ? ' (cache ETag/304)' : ''}`,
    warnings: [],
  });

  return {
    ok: true,
    username: profile.username,
    fromCache: profile.fromCache,
    existingProjectNames: profile.existingProjectNames,
    dominantStack: profile.dominantStack,
    exploredDomains: profile.exploredDomains,
    suggestedDomainGaps: profile.suggestedDomainGaps,
    repos: profile.existingRepoDescriptions,
  };
}

export async function executeSearchWebTavily(
  rawArgs: Record<string, unknown>,
  ctx: ResearchToolsContext
): Promise<Record<string, unknown>> {
  const parsed = searchWebTavilySchema.safeParse(rawArgs);
  if (!parsed.success) {
    const feedback = formatZodValidationError(
      'search_web_tavily',
      parsed.error,
      'Informe topic (string não vazia) e opcionalmente stackFocus, domainGap e userWorkToolToExclude.'
    );
    ctx.ledger.recordToolCall({
      toolName: 'search_web_tavily',
      args: rawArgs,
      status: 'failed',
      requestedCount: 1,
      matchedCount: 0,
      appliedCount: 0,
      failedCount: 1,
      resolvedIds: [],
      failedIds: [],
      humanSummary: 'Parâmetros inválidos na busca web Tavily.',
      warnings: [feedback.error],
    });
    return feedback as unknown as Record<string, unknown>;
  }

  const result = await executeCleanTavilySearch({
    topic: parsed.data.topic,
    stackFocus: parsed.data.stackFocus,
    domainGap: parsed.data.domainGap,
    userWorkToolToExclude: parsed.data.userWorkToolToExclude,
    portfolio: ctx.lastFetchedPortfolio,
    fetchImpl: ctx.fetchImpl,
  });

  if (!result.available) {
    ctx.ledger.recordToolCall({
      toolName: 'search_web_tavily',
      args: { ...parsed.data, cleanQuery: result.cleanQuery },
      status: 'failed',
      requestedCount: 1,
      matchedCount: 0,
      appliedCount: 0,
      failedCount: 1,
      resolvedIds: [],
      failedIds: [],
      humanSummary: 'Pesquisa indisponível: provedor de busca não configurado ou falhou.',
      warnings: [result.unavailableReason ?? 'search_provider_failed'],
    });
    return { ok: false, error: result.unavailableReason ?? 'search_provider_failed', results: [] };
  }

  ctx.ledger.recordWebSearch(result.cleanQuery, result.results);
  ctx.ledger.recordToolCall({
    toolName: 'search_web_tavily',
    args: { ...parsed.data, cleanQuery: result.cleanQuery },
    status: 'read',
    requestedCount: 1,
    matchedCount: result.results.length,
    appliedCount: result.results.length,
    failedCount: 0,
    resolvedIds: result.results.map((r) => r.title),
    failedIds: [],
    humanSummary: `Pesquisa técnica concluída ("${result.cleanQuery}"): ${result.results.length} referências inéditas`,
    warnings: [],
  });

  return {
    ok: true,
    cleanQuery: result.cleanQuery,
    excludedWorkTools: result.excludedWorkTools,
    excludedExistingRepos: result.excludedExistingRepos,
    results: result.results,
  };
}
