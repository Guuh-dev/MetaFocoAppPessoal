import crypto from 'node:crypto';
import type {
  IntegrationConnection,
  IntegrationItem,
  IntegrationOverview,
} from './engineTypes.ts';
import { INTEGRATION_LIMITS, PROVIDER_CATALOG, envValue } from './catalog.ts';
import { IntegrationHttpError, type IntegrationHttpResponse } from './httpClient.ts';
import type { IntegrationRuntime } from './integrationContext.ts';
import { isProviderCredentialRevoked } from './engineStore.ts';

const GITHUB_HOSTS = ['api.github.com'];
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

interface GitHubSyncResult {
  ok: true;
  provider: 'github';
  mode: 'anonymous' | 'token';
  reposSynced: number;
  counts: {
    repos: number;
    commits: number;
    issues: number;
    pullRequests: number;
    workflowRuns: number;
    failedRuns: number;
    releases: number;
  };
  rateLimit?: { remaining?: number; limit?: number; resetAt?: string };
  warnings: string[];
  syncedAt: string;
}

function deterministicTaskId(repo: string, number: number): string {
  const digest = crypto.createHash('sha1').update(`${repo}#${number}`).digest('hex').slice(0, 10);
  return `gh_${digest}`;
}

function safeText(value: unknown, max = 300): string {
  return String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').slice(0, max);
}

function iso(value: unknown): string | undefined {
  if (!value) return undefined;
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function parseLinkNext(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(',')) {
    const m = /<([^>]+)>\s*;\s*rel="next"/.exec(part.trim());
    if (m) return m[1];
  }
  return null;
}

export const GITHUB_CONTRIBUTIONS_GRAPHQL_QUERY =
  'query($login:String!,$from:DateTime!,$to:DateTime!){user(login:$login){contributionsCollection(from:$from,to:$to){contributionCalendar{totalContributions weeks{contributionDays{date contributionCount contributionLevel}}}}}}';

const GITHUB_LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;

/**
 * Only the single fixed contributions query with strictly typed variables is permitted.
 * Arbitrary GraphQL strings are rejected outright so no mutation, subscription, or mixed
 * operation (with whitespace, comments, semicolons, or commas) can ever reach GitHub.
 */
export function isAllowedContributionsGraphqlBody(body: unknown): boolean {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const record = body as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.some((k) => k !== 'query' && k !== 'variables')) return false;
  if (record.query !== GITHUB_CONTRIBUTIONS_GRAPHQL_QUERY) return false;
  if (!record.variables || typeof record.variables !== 'object' || Array.isArray(record.variables)) return false;
  const vars = record.variables as Record<string, unknown>;
  const varKeys = Object.keys(vars);
  if (varKeys.length !== 3 || !varKeys.every((k) => k === 'login' || k === 'from' || k === 'to')) return false;
  if (typeof vars.login !== 'string' || !GITHUB_LOGIN_RE.test(vars.login)) return false;
  if (typeof vars.from !== 'string' || !ISO_UTC_RE.test(vars.from) || Number.isNaN(Date.parse(vars.from))) return false;
  if (typeof vars.to !== 'string' || !ISO_UTC_RE.test(vars.to) || Number.isNaN(Date.parse(vars.to))) return false;
  return true;
}

export class GitHubIntegrationService {
  constructor(private readonly rt: IntegrationRuntime) {}

  private async resolveToken(
    accountId: string,
    connection?: IntegrationConnection | null,
  ): Promise<{ token: string; source: 'vault' | 'env' | 'anonymous' }> {
    const conn = connection === undefined ? await this.rt.store.getConnection(accountId, 'github') : connection;
    // Respect persistent disconnect tombstones: do not fall back to env token after revocation.
    if (isProviderCredentialRevoked(conn)) return { token: '', source: 'anonymous' };
    const vaultToken = typeof conn?.credentials?.accessToken === 'string' ? conn.credentials.accessToken.trim() : '';
    if (vaultToken) return { token: vaultToken, source: 'vault' };
    // Deliberately does NOT fall back to legacy GITHUB_TOKEN/GITHUB_OTA_TOKEN (previously exposed).
    const envToken = envValue(this.rt.env, 'GITHUB_INTEGRATION_TOKEN');
    if (envToken) return { token: envToken, source: 'env' };
    return { token: '', source: 'anonymous' };
  }

  private username(): string {
    return envValue(this.rt.env, 'GITHUB_INTEGRATION_USERNAME') || envValue(this.rt.env, 'GITHUB_USERNAME') || 'Guuh-dev';
  }

  private envRepos(): string[] {
    return envValue(this.rt.env, 'GITHUB_INTEGRATION_REPOS')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => REPO_RE.test(s));
  }

  private async authorizedRepos(accountId: string, connection?: IntegrationConnection | null): Promise<string[]> {
    const conn = connection === undefined ? await this.rt.store.getConnection(accountId, 'github') : connection;
    const saved = asArray<unknown>(conn?.settings?.authorizedRepos).map(String).filter((r) => REPO_RE.test(r));
    return Array.from(new Set(saved.length > 0 ? saved : this.envRepos())).slice(0, INTEGRATION_LIMITS.GITHUB_MAX_REPOS);
  }

  private async itemsOfType(accountId: string, itemType: string, limit = 500): Promise<IntegrationItem[]> {
    return this.rt.store.listItems(accountId, 'github', { types: [itemType], limit });
  }

  async getOverview(accountId: string): Promise<Partial<IntegrationOverview>> {
    const conn = await this.rt.store.getConnection(accountId, 'github');
    const resolved = await this.resolveToken(accountId, conn);
    const hasToken = Boolean(resolved.token);
    const repos = await this.authorizedRepos(accountId, conn);
    const [repoItems, commitItems, issueItems, prItems, runItems, releaseItems] = await Promise.all([
      this.itemsOfType(accountId, 'github_repo'),
      this.itemsOfType(accountId, 'github_commit'),
      this.itemsOfType(accountId, 'github_issue'),
      this.itemsOfType(accountId, 'github_pr'),
      this.itemsOfType(accountId, 'github_actions_run'),
      this.itemsOfType(accountId, 'github_release'),
    ]);
    const failedRuns = runItems.filter(
      (i) => ['failure', 'timed_out', 'startup_failure'].includes(String(i.payload.conclusion)),
    ).length;
    const repoProjects = (conn?.settings?.repositoryProjects as Record<string, unknown> | undefined) || {};
    const syncMeta = await this.rt.store.getSyncState(accountId, 'github', 'github:sync');
    return {
      configured: repos.length > 0 || hasToken,
      connected: conn?.status === 'connected',
      status: conn?.status === 'error' ? 'error' : conn?.status === 'connected' ? 'connected' : repos.length > 0 || hasToken ? 'configured' : 'blocked',
      missingConfig: repos.length === 0 ? ['authorizedRepositories'] : [],
      externalAccountLabel: conn?.externalAccountLabel || (hasToken ? this.username() : undefined),
      lastSyncAt: conn?.lastSyncAt,
      lastError: conn?.lastError,
      lastErrorCode: conn?.lastErrorCode,
      pendingActions: 0,
      counts: {
        authorizedRepos: repos.length,
        linkedProjects: Object.keys(repoProjects).length,
        repos: repoItems.length,
        commits: commitItems.length,
        issuesOpen: issueItems.filter((i) => i.payload.state === 'open').length,
        issuesClosed: issueItems.filter((i) => i.payload.state === 'closed').length,
        pullRequestsOpen: prItems.filter((i) => i.payload.state === 'open').length,
        pullRequestsMerged: prItems.filter((i) => i.payload.merged === true).length,
        failedRuns,
        releases: releaseItems.length,
      },
      settingsSummary: {
        authorizedRepos: repos,
        repositoryProjects: repoProjects,
        authMode: hasToken ? 'fine_grained_token_read_only' : 'anonymous_public_only',
        credentialSource: resolved.source,
        readOnly: true,
        username: this.username(),
        rateLimit: syncMeta?.metadata?.rateLimit ?? null,
      },
    };
  }

  async saveRepositories(accountId: string, rawRepos: unknown): Promise<{ ok: true; repos: string[] }> {
    if (!Array.isArray(rawRepos)) {
      throw new IntegrationHttpError({ message: 'repos deve ser uma lista de owner/repo.', status: 400, code: 'INVALID_REPOS' });
    }
    const repos = Array.from(
      new Set(
        rawRepos
          .map((r) => String(r).trim())
          .filter((r) => REPO_RE.test(r)),
      ),
    );
    if (repos.length !== rawRepos.length) {
      throw new IntegrationHttpError({
        message: 'Use apenas repositórios no formato owner/repo, sem duplicatas.',
        status: 400,
        code: 'INVALID_REPO_FORMAT',
      });
    }
    if (repos.length > INTEGRATION_LIMITS.GITHUB_MAX_REPOS) {
      throw new IntegrationHttpError({
        message: `Máximo de ${INTEGRATION_LIMITS.GITHUB_MAX_REPOS} repositórios autorizados por conta.`,
        status: 400,
        code: 'TOO_MANY_REPOS',
      });
    }
    const now = new Date(this.rt.nowFn()).toISOString();
    const existing = await this.rt.store.getConnection(accountId, 'github');
    const resolved = await this.resolveToken(accountId, existing);
    const hasToken = Boolean(resolved.token);
    const connection: IntegrationConnection = {
      accountId,
      provider: 'github',
      status: repos.length > 0 ? 'configured' : hasToken ? 'configured' : 'blocked',
      authKind: 'token',
      externalAccountLabel: existing?.externalAccountLabel || (hasToken ? this.username() : undefined),
      scopes: ['metadata:read', 'contents:read', 'issues:read', 'pull_requests:read', 'actions:read'],
      settings: {
        ...(existing?.settings ?? {}),
        authorizedRepos: repos,
        repositoryProjects: (existing?.settings?.repositoryProjects as Record<string, unknown> | undefined) || {},
      },
      lastSyncAt: existing?.lastSyncAt,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
    await this.rt.store.saveConnection(connection);
    await this.rt.audit(accountId, 'github', 'repositories_authorized', 'ok', `${repos.length} repositório(s) autorizado(s)`);
    return { ok: true, repos };
  }

  private async request<T>(
    accountId: string,
    pathOrUrl: string,
    options: { etag?: string; method?: string; body?: unknown; acceptedStatuses?: number[] } = {},
  ): Promise<IntegrationHttpResponse<T>> {
    const method = (options.method || 'GET').toUpperCase();
    const isAllowedGraphqlRead = method === 'POST' && pathOrUrl === '/graphql' && isAllowedContributionsGraphqlBody(options.body);
    if (method !== 'GET' && !isAllowedGraphqlRead) {
      throw new IntegrationHttpError({
        message: 'Integração GitHub é estritamente somente leitura.',
        status: 405,
        code: 'GITHUB_READ_ONLY_VIOLATION',
      });
    }
    const url = pathOrUrl.startsWith('https://') ? pathOrUrl : `https://api.github.com${pathOrUrl}`;
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    const { token } = await this.resolveToken(accountId);
    if (token) headers.Authorization = `Bearer ${token}`;
    if (options.etag) headers['If-None-Match'] = options.etag;
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    try {
      return await this.rt.http.request<T>({
        accountId,
        provider: 'github',
        url,
        init: {
          method,
          headers,
          body: options.body === undefined ? undefined : JSON.stringify(options.body),
        },
        allowedHosts: GITHUB_HOSTS,
        acceptedStatuses: options.acceptedStatuses,
        timeoutMs: 15_000,
      });
    } catch (err) {
      if (err instanceof IntegrationHttpError && err.upstreamStatus === 403) {
        const similarly = err.message.toLowerCase();
        if (similarly.includes('rate limit') || similarly.includes('secondary')) {
          throw new IntegrationHttpError({
            message: 'Limite de taxa do GitHub atingido. Aguarde a janela de reset ou configure um fine-grained token read-only.',
            status: 429,
            code: 'RATE_LIMITED',
            retryable: true,
          });
        }
      }
      throw err;
    }
  }

  private async paginate<T>(
    accountId: string,
    firstUrl: string,
    options: { etag?: string; maxPages: number; onPage?: (data: T[], headers: Headers) => void },
  ): Promise<{ data: T[]; notModified: boolean; rateLimit?: IntegrationHttpResponse['rateLimit'] }> {
    const collected: T[] = [];
    let url: string | null = firstUrl;
    let page = 0;
    let lastRateLimit: IntegrationHttpResponse['rateLimit'];
    let first = true;
    while (url && page < options.maxPages) {
      const res = await this.request<T[]>(accountId, url, {
        etag: first ? options.etag : undefined,
        acceptedStatuses: [304],
      });
      lastRateLimit = res.rateLimit ?? lastRateLimit;
      if (res.status === 304 && first) {
        return { data: [], notModified: true, rateLimit: lastRateLimit };
      }
      const pageData = Array.isArray(res.data) ? res.data : [];
      collected.push(...pageData);
      options.onPage?.(pageData, res.headers);
      url = parseLinkNext(res.headers.get('link'));
      first = false;
      page += 1;
    }
    return { data: collected, notModified: false, rateLimit: lastRateLimit };
  }

  async sync(accountId: string, options: { forceFull?: boolean } = {}): Promise<GitHubSyncResult> {
    const existing = await this.rt.store.getConnection(accountId, 'github');
    const repos = await this.authorizedRepos(accountId, existing);
    const { token } = await this.resolveToken(accountId, existing);
    const nowMs = this.rt.nowFn();
    const nowIso = new Date(nowMs).toISOString();
    if (repos.length === 0) {
      throw new IntegrationHttpError({
        message: token
          ? 'Nenhum repositório autorizado. Adicione owner/repo antes de sincronizar.'
          : 'Adicione ao menos um repositório público autorizado (owner/repo) ou configure GITHUB_INTEGRATION_TOKEN para repositórios privados.',
        status: 400,
        code: 'GITHUB_REPOS_NOT_CONFIGURED',
      });
    }

    const previousSync = await this.rt.store.getSyncState(accountId, 'github', 'github:sync');
    const endpointMeta = (previousSync?.metadata?.endpoints as Record<string, Record<string, unknown>> | undefined) || {};
    const repoProjects = (existing?.settings?.repositoryProjects as Record<string, unknown> | undefined) || {};
    const items: IntegrationItem[] = [];
    const warnings: string[] = [];
    let rateLimit: GitHubSyncResult['rateLimit'];
    let login = existing?.externalAccountLabel || this.username();

    const fetchedAt = nowIso;
    const push = (itemType: string, externalId: string, payload: Record<string, unknown>, sourceUpdatedAt?: string) => {
      items.push({
        accountId,
        provider: 'github',
        itemType,
        externalId,
        payload,
        sourceUpdatedAt,
        fetchedAt,
      });
    };

    try {
      if (token) {
        try {
          const userRes = await this.request<{ login?: string; name?: string }>(accountId, '/user');
          if (typeof userRes.data?.login === 'string' && userRes.data.login.trim()) {
            login = userRes.data.login.trim();
          }
        } catch {
          warnings.push('Não foi possível consultar /user; usando username configurado.');
        }
      }

      const sinceDefault = options.forceFull
        ? undefined
        : previousSync?.lastSyncedAt
          ? new Date(Date.parse(previousSync.lastSyncedAt) - 60_000).toISOString()
          : undefined;

      for (const repo of repos) {
        const displayRepo = repo;
        const repoKey = `repo:${displayRepo.toLowerCase()}`;
        const meta = endpointMeta[repoKey] || {};

        // Repository metadata (ETag conditional).
        const repoRes = await this.request<Record<string, unknown>>(accountId, `/repos/${repo}`, {
          etag: options.forceFull ? undefined : (meta.repoEtag as string | undefined),
          acceptedStatuses: [304],
        });
        rateLimit = repoRes.rateLimit ?? rateLimit;
        if (repoRes.status !== 304 && repoRes.data && typeof repoRes.data === 'object') {
          const r = repoRes.data;
          push('github_repo', displayRepo, {
            repo: displayRepo,
            name: safeText(r.name, 120),
            fullName: safeText(r.full_name, 160),
            description: safeText(r.description, 500),
            htmlUrl: safeText(r.html_url, 300),
            defaultBranch: safeText(r.default_branch, 100),
            language: r.language ? safeText(r.language, 60) : null,
            private: Boolean(r.private),
            fork: Boolean(r.fork),
            archived: Boolean(r.archived),
            stars: Number(r.stargazers_count ?? 0),
            forks: Number(r.forks_count ?? 0),
            openIssuesCount: Number(r.open_issues_count ?? 0),
            pushedAt: iso(r.pushed_at),
            updatedAt: iso(r.updated_at),
            permissions: r.permissions && typeof r.permissions === 'object' ? r.permissions : undefined,
            linkedDevProjectId: repoProjects[displayRepo] || repoProjects[displayRepo.toLowerCase()] || null,
            authorizedReadOnly: true,
            untrustedExternalContent: true,
          }, iso(r.updated_at));
          meta.repoEtag = repoRes.headers.get('etag') || undefined;
        } else if (repoRes.status === 304) {
          warnings.push(`${displayRepo}: metadados sem alteração (304).`);
        }

        // Commits — incremental by `since` when available, bounded to 3 pages.
        const commitMeta = (meta.commits as Record<string, unknown> | undefined) || {};
        const commitSince = options.forceFull ? undefined : ((commitMeta.since as string | undefined) || sinceDefault);
        const commitsUrl = `/repos/${repo}/commits?per_page=100${commitSince ? `&since=${encodeURIComponent(commitSince)}` : ''}`;
        const commitsRes = await this.paginate<Record<string, unknown>>(accountId, commitsUrl, {
          etag: commitSince ? undefined : (commitMeta.etag as string | undefined),
          maxPages: INTEGRATION_LIMITS.GITHUB_SYNC_PAGE_CAP,
        });
        rateLimit = commitsRes.rateLimit ?? rateLimit;
        if (!commitsRes.notModified) {
          for (const c of commitsRes.data) {
            const sha = safeText(c.sha, 64);
            if (!sha) continue;
            const commit = (c.commit as Record<string, unknown> | undefined) || {};
            const author = (commit.author as Record<string, unknown> | undefined) || {};
            const committer = (commit.committer as Record<string, unknown> | undefined) || {};
            const ghAuthor = c.author && typeof c.author === 'object' ? (c.author as Record<string, unknown>) : null;
            const message = safeText(commit.message, 2000);
            const firstLine = message.split('\n')[0].slice(0, 180);
            push('github_commit', `${displayRepo}#${sha}`, {
              repo: displayRepo,
              sha,
              messageTitle: firstLine,
              messageExcerpt: message.slice(0, 500),
              authorLogin: ghAuthor?.login ? safeText(ghAuthor.login, 80) : null,
              authorName: safeText(author.name, 120) || null,
              authoredAt: iso(author.date),
              committedAt: iso(committer.date),
              htmlUrl: safeText(c.html_url, 300),
              isMerge: /^Merge (pull request|branch|remote-tracking)/i.test(message),
              untrustedExternalContent: true,
            }, iso(committer.date) || iso(author.date));
          }
          commitMeta.etag = commitsRes.data.length > 0 && !commitSince ? (commitsRes.rateLimit ? undefined : commitMeta.etag) : commitMeta.etag;
        } else {
          warnings.push(`${displayRepo}: commits sem alteração (304).`);
        }
        commitMeta.since = nowIso;

        // Issues — /issues includes PRs; filter them out. Incremental by `since` (updated).
        const issueMeta = (meta.issues as Record<string, unknown> | undefined) || {};
        const issueSince = options.forceFull ? undefined : ((issueMeta.since as string | undefined) || sinceDefault);
        const issuesRes = await this.paginate<Record<string, unknown>>(accountId, `/repos/${repo}/issues?state=all&per_page=100&sort=updated&direction=desc${issueSince ? `&since=${encodeURIComponent(issueSince)}` : ''}`, {
          etag: issueSince ? undefined : (issueMeta.etag as string | undefined),
          maxPages: INTEGRATION_LIMITS.GITHUB_SYNC_PAGE_CAP,
        });
        rateLimit = issuesRes.rateLimit ?? rateLimit;
        if (!issuesRes.notModified) {
          for (const raw of issuesRes.data) {
            if (raw.pull_request) continue;
            const number = Number(raw.number);
            if (!Number.isFinite(number)) continue;
            const labels = asArray<Record<string, unknown>>(raw.labels).map((l) => safeText(typeof l === 'string' ? l : l.name, 60)).filter(Boolean);
            const assignees = asArray<Record<string, unknown>>(raw.assignees).map((a) => safeText(a.login, 80)).filter(Boolean);
            push('github_issue', `${displayRepo}#${number}`, {
              repo: displayRepo,
              number,
              title: safeText(raw.title, 240),
              state: raw.state === 'closed' ? 'closed' : 'open',
              labels,
              assignees,
              author: raw.user && typeof raw.user === 'object' ? safeText((raw.user as Record<string, unknown>).login, 80) : null,
              comments: Number(raw.comments ?? 0),
              createdAt: iso(raw.created_at),
              updatedAt: iso(raw.updated_at),
              closedAt: iso(raw.closed_at),
              htmlUrl: safeText(raw.html_url, 300),
              bodyExcerpt: safeText(raw.body, 1000),
              isPullRequest: false,
              untrustedExternalContent: true,
            }, iso(raw.updated_at));
          }
        } else {
          warnings.push(`${displayRepo}: issues sem alteração (304).`);
        }
        issueMeta.since = nowIso;

        // Pull requests — sorted by updated; ETag conditional, bounded pages.
        const prMeta = (meta.pulls as Record<string, unknown> | undefined) || {};
        const pullsRes = await this.paginate<Record<string, unknown>>(accountId, `/repos/${repo}/pulls?state=all&per_page=100&sort=updated&direction=desc`, {
          etag: options.forceFull ? undefined : (prMeta.etag as string | undefined),
          maxPages: INTEGRATION_LIMITS.GITHUB_SYNC_PAGE_CAP,
        });
        rateLimit = pullsRes.rateLimit ?? rateLimit;
        if (!pullsRes.notModified) {
          for (const raw of pullsRes.data) {
            const number = Number(raw.number);
            if (!Number.isFinite(number)) continue;
            push('github_pr', `${displayRepo}#${number}`, {
              repo: displayRepo,
              number,
              title: safeText(raw.title, 240),
              state: raw.state === 'closed' ? 'closed' : 'open',
              draft: Boolean(raw.draft),
              merged: Boolean(raw.merged_at),
              mergedAt: iso(raw.merged_at),
              createdAt: iso(raw.created_at),
              updatedAt: iso(raw.updated_at),
              closedAt: iso(raw.closed_at),
              author: raw.user && typeof raw.user === 'object' ? safeText((raw.user as Record<string, unknown>).login, 80) : null,
              headRef: raw.head && typeof raw.head === 'object' ? safeText((raw.head as Record<string, unknown>).ref, 100) : null,
              baseRef: raw.base && typeof raw.base === 'object' ? safeText((raw.base as Record<string, unknown>).ref, 100) : null,
              htmlUrl: safeText(raw.html_url, 300),
              comments: Number(raw.comments ?? 0),
              untrustedExternalContent: true,
            }, iso(raw.updated_at));
          }
        }

        // Actions workflow runs.
        const runMeta = (meta.runs as Record<string, unknown> | undefined) || {};
        const runsRes = await this.request<{ workflow_runs?: Record<string, unknown>[] }>(accountId, `/repos/${repo}/actions/runs?per_page=30`, {
          etag: options.forceFull ? undefined : (runMeta.etag as string | undefined),
          acceptedStatuses: [304],
        });
        rateLimit = runsRes.rateLimit ?? rateLimit;
        if (runsRes.status !== 304) {
          for (const raw of asArray<Record<string, unknown>>(runsRes.data?.workflow_runs)) {
            const runId = Number(raw.id);
            if (!Number.isFinite(runId)) continue;
            push('github_actions_run', `${displayRepo}#${runId}`, {
              repo: displayRepo,
              id: runId,
              name: safeText(raw.name, 160),
              displayTitle: safeText(raw.display_title, 240),
              workflowName: safeText(raw.name, 160),
              event: safeText(raw.event, 60),
              status: safeText(raw.status, 40),
              conclusion: raw.conclusion ? safeText(raw.conclusion, 40) : null,
              headBranch: safeText(raw.head_branch, 120),
              headSha: safeText(raw.head_sha, 64),
              runNumber: Number(raw.run_number ?? 0),
              runAttempt: Number(raw.run_attempt ?? 1),
              htmlUrl: safeText(raw.html_url, 300),
              actor: raw.actor && typeof raw.actor === 'object' ? safeText((raw.actor as Record<string, unknown>).login, 80) : null,
              createdAt: iso(raw.created_at),
              updatedAt: iso(raw.updated_at),
              untrustedExternalContent: true,
            }, iso(raw.updated_at));
          }
          runMeta.etag = runsRes.headers.get('etag') || undefined;
        }

        // Releases.
        const releaseMeta = (meta.releases as Record<string, unknown> | undefined) || {};
        const releasesRes = await this.request<Record<string, unknown>[]>(accountId, `/repos/${repo}/releases?per_page=20`, {
          etag: options.forceFull ? undefined : (releaseMeta.etag as string | undefined),
          acceptedStatuses: [304],
        });
        rateLimit = releasesRes.rateLimit ?? rateLimit;
        if (releasesRes.status !== 304) {
          for (const raw of asArray<Record<string, unknown>>(releasesRes.data)) {
            const id = Number(raw.id);
            if (!Number.isFinite(id)) continue;
            push('github_release', `${displayRepo}#${id}`, {
              repo: displayRepo,
              id,
              tagName: safeText(raw.tag_name, 100),
              name: safeText(raw.name, 160),
              draft: Boolean(raw.draft),
              prerelease: Boolean(raw.prerelease),
              publishedAt: iso(raw.published_at),
              createdAt: iso(raw.created_at),
              htmlUrl: safeText(raw.html_url, 300),
              author: raw.author && typeof raw.author === 'object' ? safeText((raw.author as Record<string, unknown>).login, 80) : null,
              bodyExcerpt: safeText(raw.body, 600),
              untrustedExternalContent: true,
            }, iso(raw.published_at) || iso(raw.created_at));
          }
          releaseMeta.etag = releasesRes.headers.get('etag') || undefined;
        }

        endpointMeta[repoKey] = {
          repoEtag: meta.repoEtag,
          commits: commitMeta,
          issues: issueMeta,
          pulls: prMeta,
          runs: runMeta,
          releases: releaseMeta,
        };
      }

      // Contribution heatmap via GraphQL only when a real token is available.
      if (token && login) {
        try {
          const to = new Date(nowMs).toISOString();
          const from = new Date(nowMs - 364 * 24 * 60 * 60 * 1000).toISOString();
          const query = GITHUB_CONTRIBUTIONS_GRAPHQL_QUERY;
          const gql = await this.request<{
            data?: { user?: { contributionsCollection?: { contributionCalendar?: { totalContributions?: number; weeks?: Array<{ contributionDays?: Array<{ date?: string; contributionCount?: number; contributionLevel?: string }> }> } } } };
            errors?: Array<{ message?: string }>;
          }>(accountId, '/graphql', { method: 'POST', body: { query, variables: { login, from, to } } });
          if (gql.data?.errors?.length) {
            warnings.push('Heatmap de contribuições indisponível via GraphQL.');
          } else {
            const cal = gql.data?.data?.user?.contributionsCollection?.contributionCalendar;
            type ContributionDay = { date?: string; contributionCount?: number; contributionLevel?: string };
            const weeks = asArray<{ contributionDays?: ContributionDay[] }>(cal?.weeks);
            const days = weeks
              .flatMap((w) => asArray<ContributionDay>(w.contributionDays))
              .map((d) => ({
                date: safeText(d.date, 10),
                count: Number(d.contributionCount ?? 0),
                level: safeText(d.contributionLevel, 20),
              }))
              .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.date));
            if (cal && days.length > 0) {
              push('github_contributions', login, {
                login,
                from: from.slice(0, 10),
                to: to.slice(0, 10),
                totalContributions: Number(cal.totalContributions ?? 0),
                days,
                source: 'github_graphql',
                note: 'Contribuições incluem commits, issues, PRs e reviews; são diferentes da contagem isolada de commits.',
                fetchedAt: nowIso,
              }, nowIso);
            }
          }
        } catch {
          warnings.push('Não foi possível obter o heatmap de contribuições (GraphQL). Commits continuam disponíveis via REST.');
        }
      } else {
        warnings.push('Sem token GitHub: heatmap de contribuições exige GraphQL autenticado; commits são contados separadamente.');
      }

      await this.rt.store.upsertItems(items);
      await this.rt.store.saveSyncState({
        accountId,
        provider: 'github',
        resourceKey: 'github:sync',
        cursor: nowIso,
        metadata: { endpoints: endpointMeta, rateLimit: rateLimit ?? null, login, mode: token ? 'token' : 'anonymous' },
        lastSyncedAt: nowIso,
        updatedAt: nowIso,
      });

      const connection: IntegrationConnection = {
        accountId,
        provider: 'github',
        status: 'connected',
        authKind: 'token',
        externalAccountLabel: login,
        scopes: ['metadata:read', 'contents:read', 'issues:read', 'pull_requests:read', 'actions:read'],
        settings: {
          ...(existing?.settings ?? {}),
          authorizedRepos: repos,
          repositoryProjects: repoProjects,
        },
        lastSyncAt: nowIso,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      };
      await this.rt.store.saveConnection(connection);

      const all = await this.rt.store.listItems(accountId, 'github', { limit: 500 });
      const failing = items.filter((i) => i.itemType === 'github_actions_run' && ['failure', 'timed_out', 'startup_failure'].includes(String(i.payload.conclusion))).length;
      const result: GitHubSyncResult = {
        ok: true,
        provider: 'github',
        mode: token ? 'token' : 'anonymous',
        reposSynced: repos.length,
        counts: {
          repos: items.filter((i) => i.itemType === 'github_repo').length,
          commits: items.filter((i) => i.itemType === 'github_commit').length,
          issues: items.filter((i) => i.itemType === 'github_issue').length,
          pullRequests: items.filter((i) => i.itemType === 'github_pr').length,
          workflowRuns: items.filter((i) => i.itemType === 'github_actions_run').length,
          failedRuns: failing,
          releases: items.filter((i) => i.itemType === 'github_release').length,
        },
        rateLimit,
        warnings,
        syncedAt: nowIso,
      };
      await this.rt.audit(
        accountId,
        'github',
        'sync',
        'ok',
        `${repos.length} repo(s); ${result.counts.commits} commits atualizados; ${result.counts.issues} issues; ${all.length} itens em cache`,
      );
      return result;
    } catch (err) {
      const code = err instanceof IntegrationHttpError ? err.code : 'GITHUB_SYNC_FAILED';
      const message = err instanceof Error ? err.message : 'Falha ao sincronizar GitHub.';
      await this.rt.store.saveConnection({
        accountId,
        provider: 'github',
        status: existing?.status === 'connected' ? 'error' : 'error',
        authKind: 'token',
        externalAccountLabel: existing?.externalAccountLabel,
        scopes: existing?.scopes ?? [],
        settings: existing?.settings ?? {},
        lastSyncAt: existing?.lastSyncAt,
        lastError: message.slice(0, 300),
        lastErrorCode: code,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      });
      await this.rt.audit(accountId, 'github', 'sync', 'error', `${code}`);
      throw err;
    }
  }

  async getOverviewData(accountId: string) {
    const conn = await this.rt.store.getConnection(accountId, 'github');
    const [resolved, authorizedRepos, repoItems, commitItems, issueItems, prItems, runItems, releaseItems, contributionItems] = await Promise.all([
      this.resolveToken(accountId, conn),
      this.authorizedRepos(accountId, conn),
      this.itemsOfType(accountId, 'github_repo'),
      this.itemsOfType(accountId, 'github_commit'),
      this.itemsOfType(accountId, 'github_issue'),
      this.itemsOfType(accountId, 'github_pr'),
      this.itemsOfType(accountId, 'github_actions_run'),
      this.itemsOfType(accountId, 'github_release'),
      this.itemsOfType(accountId, 'github_contributions', 1),
    ]);
    const sortItems = (rows: IntegrationItem[]) => rows
      .slice()
      .sort((a, b) => String(b.payload.updatedAt || b.payload.authoredAt || b.sourceUpdatedAt || b.fetchedAt).localeCompare(String(a.payload.updatedAt || a.payload.authoredAt || a.sourceUpdatedAt || a.fetchedAt)));
    const contributions = contributionItems[0];
    return {
      ok: true,
      connected: conn?.status === 'connected',
      lastSyncAt: conn?.lastSyncAt,
      lastError: conn?.lastError,
      repos: sortItems(repoItems),
      commits: sortItems(commitItems).slice(0, 50),
      issues: sortItems(issueItems),
      pullRequests: sortItems(prItems),
      workflowRuns: sortItems(runItems).slice(0, 30),
      releases: sortItems(releaseItems).slice(0, 20),
      contributions: contributions
        ? {
            available: true,
            login: contributions.payload.login,
            totalContributions: contributions.payload.totalContributions,
            from: contributions.payload.from,
            to: contributions.payload.to,
            days: contributions.payload.days,
            source: 'github_graphql',
          }
        : {
            available: false,
            reason: 'github_token_required',
            note: 'Contribuições (heatmap) exigem GraphQL autenticado. Commits recentes abaixo vêm do REST e não equivalem a contribuições.',
          },
      settings: conn?.settings ?? {},
      authorizedRepos,
      readOnly: true,
      authMode: resolved.token ? 'token' : 'anonymous',
      credentialSource: resolved.source,
    };
  }

  async getWeeklySummary(accountId: string) {
    const [commitItems, issues, prs, runItems, releaseItems] = await Promise.all([
      this.itemsOfType(accountId, 'github_commit'),
      this.itemsOfType(accountId, 'github_issue'),
      this.itemsOfType(accountId, 'github_pr'),
      this.itemsOfType(accountId, 'github_actions_run'),
      this.itemsOfType(accountId, 'github_release'),
    ]);
    const now = this.rt.nowFn();
    const sinceMs = now - 7 * 24 * 60 * 60 * 1000;
    const inWindow = (value: unknown) => {
      const t = Date.parse(String(value || ''));
      return Number.isFinite(t) && t >= sinceMs && t <= now + 60_000;
    };
    const commits = commitItems.filter((i) => inWindow(i.payload.committedAt || i.payload.authoredAt));
    const openedIssues = issues.filter((i) => inWindow(i.payload.createdAt));
    const closedIssues = issues.filter((i) => inWindow(i.payload.closedAt));
    const openedPrs = prs.filter((i) => inWindow(i.payload.createdAt));
    const mergedPrs = prs.filter((i) => inWindow(i.payload.mergedAt));
    const runs = runItems.filter((i) => inWindow(i.payload.updatedAt || i.payload.createdAt));
    const failedRuns = runs.filter((i) => ['failure', 'timed_out', 'startup_failure'].includes(String(i.payload.conclusion)));
    const releases = releaseItems.filter((i) => inWindow(i.payload.publishedAt || i.payload.createdAt));
    const activityByRepo: Record<string, number> = {};
    const bump = (repo: unknown) => {
      const key = String(repo || 'desconhecido');
      activityByRepo[key] = (activityByRepo[key] ?? 0) + 1;
    };
    commits.forEach((i) => bump(i.payload.repo));
    openedIssues.forEach((i) => bump(i.payload.repo));
    closedIssues.forEach((i) => bump(i.payload.repo));
    openedPrs.forEach((i) => bump(i.payload.repo));
    mergedPrs.forEach((i) => bump(i.payload.repo));
    runs.forEach((i) => bump(i.payload.repo));
    releases.forEach((i) => bump(i.payload.repo));
    const periodStart = new Date(sinceMs).toISOString();
    const periodEnd = new Date(now).toISOString();
    const summary =
      `Últimos 7 dias (dados reais em cache): ${commits.length} commit(s), ${openedIssues.length} issue(s) aberta(s), ${closedIssues.length} concluída(s), ` +
      `${openedPrs.length} PR(s) aberto(s), ${mergedPrs.length} PR(s) mesclado(s), ${runs.length} execução(ões) de Actions ` +
      `(${failedRuns.length} com falha) e ${releases.length} release(s). Commit não é equivalente a contribuição.`;
    return {
      ok: true,
      generatedAt: new Date(now).toISOString(),
      periodStart,
      periodEnd,
      generatedFromCache: true,
      summary,
      counts: {
        commits: commits.length,
        issuesOpened: openedIssues.length,
        issuesClosed: closedIssues.length,
        pullRequestsOpened: openedPrs.length,
        pullRequestsMerged: mergedPrs.length,
        workflowRuns: runs.length,
        failedRuns: failedRuns.length,
        releases: releases.length,
      },
      failedRuns: failedRuns.map((i) => ({
        repo: i.payload.repo,
        id: i.payload.id,
        name: i.payload.name,
        conclusion: i.payload.conclusion,
        htmlUrl: i.payload.htmlUrl,
        updatedAt: i.payload.updatedAt,
      })),
      activityByRepo,
      distinctCommitVsContributions: true,
      note: 'Resumo determinístico calculado apenas sobre dados reais sincronizados; nenhuma IA ou dado simulado.',
    };
  }

  async linkRepository(accountId: string, repoInput: unknown, devProjectIdInput: unknown) {
    const repo = String(repoInput || '').trim();
    const devProjectId = String(devProjectIdInput || '').trim();
    if (!REPO_RE.test(repo) || !devProjectId) {
      throw new IntegrationHttpError({ message: 'repo e devProjectId são obrigatórios.', status: 400, code: 'INVALID_LINK' });
    }
    const repos = await this.authorizedRepos(accountId);
    if (!repos.includes(repo)) {
      throw new IntegrationHttpError({ message: 'Autorize o repositório antes de vinculá-lo ao Dev Workspace.', status: 400, code: 'REPO_NOT_AUTHORIZED' });
    }
    let linkedProject: Record<string, unknown> | null = null;
    const mutation = await this.rt.devAccessor.mutate(accountId, (state) => {
      const project = state.projects.find((p) => p.accountId === accountId && p.id === devProjectId);
      if (!project) return null;
      project.repoUrl = `https://github.com/${repo}`;
      project.updatedAt = new Date(this.rt.nowFn()).toISOString();
      linkedProject = { ...project };
      return project.id;
    });
    if (!mutation.result) {
      throw new IntegrationHttpError({ message: 'Projeto Dev não encontrado nesta conta.', status: 404, code: 'DEV_PROJECT_NOT_FOUND' });
    }
    const existing = await this.rt.store.getConnection(accountId, 'github');
    const now = new Date(this.rt.nowFn()).toISOString();
    await this.rt.store.saveConnection({
      accountId,
      provider: 'github',
      status: existing?.status ?? 'configured',
      authKind: 'token',
      externalAccountLabel: existing?.externalAccountLabel,
      scopes: existing?.scopes ?? [],
      settings: {
        ...(existing?.settings ?? {}),
        authorizedRepos: repos,
        repositoryProjects: { ...((existing?.settings?.repositoryProjects as Record<string, unknown>) || {}), [repo]: devProjectId },
      },
      lastSyncAt: existing?.lastSyncAt,
      lastError: existing?.lastError,
      lastErrorCode: existing?.lastErrorCode,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    });
    await this.rt.audit(accountId, 'github', 'repository_linked', 'ok', `${repo} -> ${devProjectId}`);
    return { ok: true, repo, devProjectId, project: linkedProject };
  }

  async issueToMission(accountId: string, body: { repo?: unknown; number?: unknown; priority?: unknown }) {
    const repo = String(body.repo || '').trim();
    const number = Number(body.number);
    if (!REPO_RE.test(repo) || !Number.isFinite(number) || number <= 0) {
      throw new IntegrationHttpError({ message: 'repo e number válidos são obrigatórios.', status: 400, code: 'INVALID_ISSUE' });
    }
    const repos = await this.authorizedRepos(accountId);
    if (!repos.includes(repo)) {
      throw new IntegrationHttpError({ message: 'Repositório não autorizado.', status: 403, code: 'REPO_NOT_AUTHORIZED' });
    }
    const externalKey = `${repo}#${number}`;
    const existingMission = (await this.rt.store.listItems(accountId, 'github', { types: ['mission'], externalIds: [`gh:${externalKey}`], limit: 1 }))[0];
    if (existingMission) {
      return { ok: true, deduplicated: true, mission: existingMission, devTask: null, message: 'Issue já convertida em missão.' };
    }
    let issue = (await this.rt.store.listItems(accountId, 'github', { types: ['github_issue'], externalIds: [externalKey], limit: 1 }))[0];
    if (!issue) {
      const res = await this.request<Record<string, unknown>>(accountId, `/repos/${repo}/issues/${number}`);
      const raw = res.data;
      if (!raw || raw.pull_request) {
        throw new IntegrationHttpError({ message: 'Issue não encontrada.', status: 404, code: 'ISSUE_NOT_FOUND' });
      }
      issue = {
        accountId,
        provider: 'github',
        itemType: 'github_issue',
        externalId: externalKey,
        payload: {
          repo,
          number,
          title: safeText(raw.title, 240),
          state: raw.state === 'closed' ? 'closed' : 'open',
          labels: asArray<Record<string, unknown>>(raw.labels).map((l) => safeText(typeof l === 'string' ? l : l.name, 60)),
          htmlUrl: safeText(raw.html_url, 300),
          bodyExcerpt: safeText(raw.body, 1000),
          updatedAt: iso(raw.updated_at),
        },
        fetchedAt: new Date(this.rt.nowFn()).toISOString(),
      };
      await this.rt.store.upsertItems([issue]);
    }

    const now = new Date(this.rt.nowFn()).toISOString();
    const conn = await this.rt.store.getConnection(accountId, 'github');
    const mapping = (conn?.settings?.repositoryProjects as Record<string, unknown> | undefined) || {};
    const linkedProjectId = typeof mapping[repo] === 'string' ? mapping[repo] as string : undefined;
    const labels = asArray<string>(issue.payload.labels).map(String);
    const kind = labels.some((l) => /bug/i.test(l)) ? 'bug' : labels.some((l) => /release|entrega/i.test(l)) ? 'release' : labels.some((l) => /tech|debt|dívida/i.test(l)) ? 'tech_debt' : 'feature';
    const priority = body.priority === 'high' || body.priority === 'low' || body.priority === 'medium'
      ? body.priority
      : labels.some((l) => /priority:\s*high|p0|urgent|urgente/i.test(l)) ? 'high' : 'medium';
    const missionId = `gh:${externalKey}`;
    let devTask: Record<string, unknown> | null = null;
    if (linkedProjectId) {
      const existingTaskId = deterministicTaskId(repo, number);
      const taskMutation = await this.rt.devAccessor.mutate(accountId, (state) => {
        const project = state.projects.find((p) => p.accountId === accountId && p.id === linkedProjectId);
        if (!project) return null;
        const existingTask = state.tasks.find((t) => t.accountId === accountId && (t.id === existingTaskId || (t.externalSource === 'github' && t.externalId === externalKey)));
        if (existingTask) return { task: { ...existingTask }, deduplicated: true };
        const task = {
          id: existingTaskId,
          accountId,
          projectId: linkedProjectId,
          title: `#${number} ${safeText(issue.payload.title, 120)}`.slice(0, 140),
          kind: kind as 'feature' | 'bug' | 'tech_debt' | 'release',
          status: 'backlog' as const,
          priority: priority as 'high' | 'medium' | 'low',
          createdAt: now,
          externalSource: 'github' as const,
          externalId: externalKey,
          externalUrl: safeText(issue.payload.htmlUrl, 300),
          linkedMissionId: missionId,
        };
        state.tasks.push(task);
        return { task: { ...task }, deduplicated: false };
      });
      if (taskMutation.result) devTask = taskMutation.result.task;
    }
    const mission: IntegrationItem = {
      accountId,
      provider: 'github',
      itemType: 'mission',
      externalId: missionId,
      payload: {
        id: missionId,
        title: `#${number} ${safeText(issue.payload.title, 200)}`,
        sourceProvider: 'github',
        sourceId: externalKey,
        sourceUrl: safeText(issue.payload.htmlUrl, 300),
        status: 'open',
        priority,
        kind,
        repo,
        number,
        labels,
        devProjectId: linkedProjectId || null,
        devTaskId: devTask ? (devTask as { id?: string }).id ?? null : null,
        calendarEventId: null,
        businessLeadId: null,
        createdAt: now,
        updatedAt: now,
        untrustedExternalContent: true,
      },
      sourceUpdatedAt: iso(issue.payload.updatedAt) || now,
      fetchedAt: now,
    };
    await this.rt.store.upsertItems([mission]);
    await this.rt.audit(accountId, 'github', 'issue_to_mission', 'ok', `${externalKey} -> ${missionId}${devTask ? ' + Dev task' : ''}`);
    return {
      ok: true,
      deduplicated: false,
      mission,
      devTask,
      linkedProject: linkedProjectId || null,
      note: linkedProjectId ? 'Missão criada e vinculada ao Dev Workspace.' : 'Missão criada. Vincule o repositório a um projeto Dev para também gerar tarefa no backlog.',
    };
  }

  async listBranches(accountId: string, repoInput: unknown, limitInput?: unknown) {
    const repo = String(repoInput || '').trim();
    if (!REPO_RE.test(repo)) {
      throw new IntegrationHttpError({ message: 'Repositório inválido (use owner/repo).', status: 400, code: 'INVALID_REPO' });
    }
    const repos = await this.authorizedRepos(accountId);
    if (!repos.includes(repo)) {
      throw new IntegrationHttpError({ message: 'Repositório não está na allowlist autorizada.', status: 403, code: 'REPO_NOT_AUTHORIZED' });
    }
    const limit = Math.min(100, Math.max(1, Math.floor(Number(limitInput ?? 30) || 30)));
    const res = await this.request<Array<Record<string, unknown>>>(
      accountId,
      `/repos/${repo}/branches?per_page=${limit}`,
    );
    const branches = asArray<Record<string, unknown>>(res.data).map((b) => {
      const commit = (b.commit && typeof b.commit === 'object') ? b.commit as Record<string, unknown> : {};
      return {
        name: safeText(b.name, 200),
        sha: safeText(commit.sha, 64),
        protected: Boolean(b.protected),
      };
    });
    await this.rt.audit(accountId, 'github', 'branches_listed', 'ok', `${repo}: ${branches.length} branch(es)`);
    return {
      ok: true,
      repo,
      count: branches.length,
      branches,
      rateLimit: res.rateLimit,
      readOnly: true,
    };
  }

  async searchCodeAndDocs(
    accountId: string,
    input: { query?: unknown; repo?: unknown; limit?: unknown },
  ) {
    const { token } = await this.resolveToken(accountId);
    if (!token) {
      throw new IntegrationHttpError({
        message: 'A pesquisa de código e documentação no GitHub exige fine-grained PAT read-only salvo no cofre ou em GITHUB_INTEGRATION_TOKEN.',
        status: 503,
        code: 'GITHUB_TOKEN_REQUIRED_FOR_CODE_SEARCH',
      });
    }
    const rawQuery = String(input.query || '').replace(/[\r\n]+/g, ' ').trim();
    if (!rawQuery || rawQuery.length < 2 || rawQuery.length > 200) {
      throw new IntegrationHttpError({
        message: 'Informe um termo de busca entre 2 e 200 caracteres.',
        status: 400,
        code: 'INVALID_SEARCH_QUERY',
      });
    }
    // Strip user-supplied repo/org qualifiers so callers cannot escape the allowlist.
    const sanitizedTerm = rawQuery.replace(/\b(repo|org|user):[^\s]+/gi, '').trim();
    if (!sanitizedTerm) {
      throw new IntegrationHttpError({
        message: 'A consulta não pode conter apenas qualificadores de repositório.',
        status: 400,
        code: 'INVALID_SEARCH_QUERY',
      });
    }
    const repo = String(input.repo || '').trim();
    if (!REPO_RE.test(repo)) {
      throw new IntegrationHttpError({ message: 'Repositório inválido (use owner/repo).', status: 400, code: 'INVALID_REPO' });
    }
    const repos = await this.authorizedRepos(accountId);
    if (!repos.includes(repo)) {
      throw new IntegrationHttpError({ message: 'Repositório não está na allowlist autorizada.', status: 403, code: 'REPO_NOT_AUTHORIZED' });
    }
    const limit = Math.min(30, Math.max(1, Math.floor(Number(input.limit ?? 10) || 10)));
    const q = `${sanitizedTerm} repo:${repo}`;
    const res = await this.request<{ total_count?: number; incomplete_results?: boolean; items?: Array<Record<string, unknown>> }>(
      accountId,
      `/search/code?q=${encodeURIComponent(q)}&per_page=${limit}`,
    );
    const items = asArray<Record<string, unknown>>(res.data?.items).map((item) => {
      const repository = (item.repository && typeof item.repository === 'object') ? item.repository as Record<string, unknown> : {};
      return {
        name: safeText(item.name, 200),
        path: safeText(item.path, 400),
        sha: safeText(item.sha, 64),
        repo: safeText(repository.full_name || repo, 200),
        htmlUrl: safeText(item.html_url, 400),
      };
    });
    await this.rt.audit(accountId, 'github', 'code_searched', 'ok', `${repo}: ${items.length} resultado(s)`);
    return {
      ok: true,
      repo,
      totalCount: Number(res.data?.total_count ?? items.length) || 0,
      incompleteResults: Boolean(res.data?.incomplete_results),
      items,
      rateLimit: res.rateLimit,
      readOnly: true,
      untrustedExternalContent: true,
    };
  }
}
