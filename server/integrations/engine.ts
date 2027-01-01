import crypto from 'node:crypto';
import type { PgPoolLike } from '../mcp/pgBackend.ts';
import {
  createDomainStateAccessor,
  type DomainStateAccessor,
  type V3UnifiedApiBridge,
} from '../persistence/v3UnifiedApiBridge.ts';
import type { DevStoreState } from '../dev/devEngine.ts';
import type { BusinessStoreState } from '../business/businessEngine.ts';
import {
  CALENDAR_READ_SCOPES,
  CALENDAR_WRITE_SCOPES,
  GMAIL_DRAFT_SCOPES,
  GMAIL_MANAGE_SCOPES,
  GMAIL_READ_SCOPES,
  GMAIL_SEND_SCOPES,
  GOOGLE_LEVEL_SCOPES,
  PROVIDER_CATALOG,
  requiredEnvMissing,
} from './catalog.ts';
import {
  INTEGRATION_PROVIDERS,
  type IntegrationOverview,
} from './engineTypes.ts';
import {
  createIntegrationStore,
  IntegrationVaultError,
  isProviderCredentialRevoked,
  type IntegrationStore,
} from './engineStore.ts';
import {
  IntegrationHttpError,
  IntegrationHttpClient,
  type HttpClientOptions,
} from './httpClient.ts';
import {
  buildGoogleOAuthUrl,
  createGooglePkcePair,
  exchangeGoogleAuthorizationCode,
  fetchGoogleUserInfo,
  getIntegrationGoogleConfig,
  parseExplicitScopes,
  parseGrantedScopes,
  validateStrictScopes,
  refreshGoogleAccessToken,
  resolveIntegrationOAuthRedirectUri,
  revokeGoogleToken,
} from './googleOAuth.ts';
import {
  createDefaultBusinessState,
  createDefaultDevState,
  type IntegrationRuntime,
} from './integrationContext.ts';
import type {
  IntegrationAction,
  IntegrationAuditEntry,
  IntegrationConnection,
  IntegrationProvider,
  OAuthStateRecord,
} from './engineTypes.ts';
import { GitHubIntegrationService } from './githubService.ts';
import { GoogleCalendarIntegrationService } from './calendarService.ts';
import { GmailIntegrationService } from './gmailService.ts';
import { TavilyIntegrationService } from './tavilyService.ts';
import { WhatsAppIntegrationService } from './whatsappService.ts';

export interface IntegrationsEngineOptions {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  nowFn?: () => number;
  sleepFn?: (ms: number) => Promise<void>;
  store?: IntegrationStore;
  http?: IntegrationHttpClient;
  httpOptions?: Partial<HttpClientOptions>;
  devAccessor?: DomainStateAccessor<DevStoreState>;
  businessAccessor?: DomainStateAccessor<BusinessStoreState>;
  bridge?: V3UnifiedApiBridge | null;
  pool?: PgPoolLike;
  connectionString?: string;
  dataDir?: string;
}

export class IntegrationsEngine {
  readonly env: NodeJS.ProcessEnv;
  readonly store: IntegrationStore;
  readonly http: IntegrationHttpClient;
  readonly fetchImpl: typeof fetch;
  readonly nowFn: () => number;
  readonly persistentStore: boolean;
  readonly vaultReady: boolean;
  readonly vaultIssue?: 'INTEGRATION_TOKEN_KEY_MISSING' | 'INTEGRATION_TOKEN_KEY_INVALID' | 'INTEGRATION_STORAGE_REQUIRES_POSTGRES';
  readonly volatileVaultKey: boolean;
  readonly github: GitHubIntegrationService;
  readonly calendar: GoogleCalendarIntegrationService;
  readonly gmail: GmailIntegrationService;
  readonly tavily: TavilyIntegrationService;
  readonly whatsapp: WhatsAppIntegrationService;
  private readonly runtime: IntegrationRuntime;
  private initialized = false;

  constructor(options: IntegrationsEngineOptions = {}) {
    this.env = options.env ?? process.env;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.nowFn = options.nowFn ?? (() => Date.now());
    if (options.store) {
      this.store = options.store;
      this.persistentStore = true;
      this.vaultReady = true;
      this.volatileVaultKey = false;
    } else {
      const created = createIntegrationStore({
        env: this.env,
        pool: options.pool,
        connectionString: options.connectionString,
      });
      this.store = created.store;
      this.persistentStore = created.persistent;
      this.vaultReady = created.vaultReady;
      this.vaultIssue = created.vaultIssue;
      this.volatileVaultKey = Boolean(created.volatileVaultKey);
    }
    this.http = options.http ?? new IntegrationHttpClient({
      fetchImpl: this.fetchImpl,
      nowFn: this.nowFn,
      sleepFn: options.sleepFn,
      store: this.store,
      ...options.httpOptions,
    });
    const devAccessor = options.devAccessor ?? createDomainStateAccessor<DevStoreState>(
      'dev',
      'meta-dev.json',
      createDefaultDevState,
      { bridge: options.bridge ?? null, env: this.env, dataDir: options.dataDir },
    );
    const businessAccessor = options.businessAccessor ?? createDomainStateAccessor<BusinessStoreState>(
      'business',
      'meta-business.json',
      createDefaultBusinessState,
      { bridge: options.bridge ?? null, env: this.env, dataDir: options.dataDir },
    );
    this.runtime = {
      env: this.env,
      store: this.store,
      fetchImpl: this.fetchImpl,
      nowFn: this.nowFn,
      http: this.http,
      devAccessor,
      businessAccessor,
      getGoogleAccessToken: (accountId, provider, requiredScopes) => this.getGoogleAccessToken(accountId, provider, requiredScopes),
      audit: (accountId, provider, action, status, detail) => this.audit(accountId, provider, action, status, detail),
    };
    this.github = new GitHubIntegrationService(this.runtime);
    this.calendar = new GoogleCalendarIntegrationService(this.runtime);
    this.gmail = new GmailIntegrationService(this.runtime);
    this.tavily = new TavilyIntegrationService(this.runtime);
    this.whatsapp = new WhatsAppIntegrationService(this.runtime);
  }

  isReady(): boolean {
    return this.initialized;
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    if (!this.vaultReady) {
      const code = this.vaultIssue ?? 'INTEGRATION_TOKEN_KEY_MISSING';
      throw new IntegrationVaultError(
        code,
        code === 'INTEGRATION_STORAGE_REQUIRES_POSTGRES'
          ? 'Armazenamento persistente de integrações indisponível: configure DATABASE_URL ou pool PostgreSQL em produção/staging.'
          : 'INTEGRATION_TOKEN_KEY ausente ou inválida (mínimo de 32 caracteres). O cofre de integrações está indisponível.',
      );
    }
    await this.store.init();
    this.initialized = true;
  }

  async close(): Promise<void> {
    await this.store.close();
  }

  async audit(accountId: string, provider: IntegrationProvider, action: string, status: string, detail: string): Promise<void> {
    const entry: IntegrationAuditEntry = {
      id: `iaud_${this.nowFn().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
      accountId,
      provider,
      action: action.slice(0, 80),
      status: status.slice(0, 40),
      detail: detail.slice(0, 480),
      createdAt: new Date(this.nowFn()).toISOString(),
    };
    await this.store.addAudit(entry).catch(() => {});
  }

  async getGoogleAccessToken(
    accountId: string,
    provider: IntegrationProvider,
    requiredScopes: string[] = [],
  ): Promise<{ token: string; connection: IntegrationConnection }> {
    const connection = await this.store.getConnection(accountId, provider);
    if (!connection || connection.status === 'revoked') {
      throw new IntegrationHttpError({
        message: provider === 'gmail' ? 'Gmail não conectado.' : 'Google Calendar não conectado.',
        status: 401,
        code: 'GOOGLE_NOT_CONNECTED',
      });
    }
    if (provider === 'gmail' && connection.settings?.oauthLevel === 'gmail_read') {
      const readScopes = GOOGLE_LEVEL_SCOPES.gmail_read;
      const storedCheck = validateStrictScopes(connection.scopes, readScopes);
      const tokenScopeCheck = connection.credentials?.grantedScopes
        ? validateStrictScopes(parseExplicitScopes(connection.credentials.grantedScopes), readScopes)
        : storedCheck;
      if (!storedCheck.ok || !tokenScopeCheck.ok) {
        await this.audit(accountId, provider, 'token_scope_rejected', 'blocked', 'escopos Gmail fora do modo gmail_read');
        throw new IntegrationHttpError({
          message: 'A conexão Gmail em modo somente leitura possui escopos inválidos ou excessivos. Desconecte e reconecte apenas com gmail.readonly.',
          status: 403,
          code: 'OAUTH_SCOPE_NOT_ALLOWED',
        });
      }
    }
    if (requiredScopes.length > 0) {
      const missing = requiredScopes.filter((scope) => !connection.scopes.includes(scope));
      if (missing.length > 0) {
        throw new IntegrationHttpError({
          message: `Escopo ausente: ${missing.join(', ')}. Reconecte a integração concedendo o nível necessário.`,
          status: 403,
          code: 'SCOPE_REQUIRED',
        });
      }
    }
    const now = this.nowFn();
    const expiresMs = connection.tokenExpiresAt ? Date.parse(connection.tokenExpiresAt) : 0;
    if (connection.credentials?.accessToken && expiresMs > now + 30_000) {
      return { token: connection.credentials.accessToken, connection };
    }
    const refreshToken = connection.credentials?.refreshToken;
    const cfg = getIntegrationGoogleConfig(this.env);
    if (!refreshToken || !cfg.configured) {
      throw new IntegrationHttpError({
        message: 'Sessão Google expirada e sem refresh token válido. Reconecte a integração.',
        status: 401,
        code: 'GOOGLE_REAUTH_REQUIRED',
      });
    }
    try {
      const refreshed = await refreshGoogleAccessToken({
        fetchImpl: this.fetchImpl,
        clientId: cfg.clientId,
        clientSecret: cfg.clientSecret,
        refreshToken,
      });
      const isStrictGmailRead = provider === 'gmail' && connection.settings?.oauthLevel === 'gmail_read';
      let nextScopes: string[];
      if (isStrictGmailRead) {
        const readScopes = GOOGLE_LEVEL_SCOPES.gmail_read;
        const refreshedScopes = parseExplicitScopes(refreshed.scope);
        const check = validateStrictScopes(refreshedScopes, readScopes);
        if (!check.ok) {
          await this.audit(accountId, provider, 'token_refresh', 'blocked', `escopos recusados no refresh gmail_read=${check.reason}`);
          throw new IntegrationHttpError({
            message: 'O token renovado do Gmail trouxe escopos inválidos ou excessivos para o modo gmail_read. Reconecte apenas com gmail.readonly.',
            status: 403,
            code: 'OAUTH_SCOPE_NOT_ALLOWED',
          });
        }
        nextScopes = check.scopes;
      } else {
        const refreshedOrExisting = refreshed.scope ? parseGrantedScopes(refreshed.scope, connection.scopes) : connection.scopes;
        nextScopes = Array.from(new Set([...connection.scopes, ...refreshedOrExisting]));
      }
      const nextConnection: IntegrationConnection = {
        ...connection,
        status: 'connected',
        scopes: nextScopes,
        credentials: {
          ...connection.credentials,
          accessToken: refreshed.access_token,
          refreshToken: refreshed.refresh_token?.trim() || refreshToken,
          tokenType: refreshed.token_type || connection.credentials?.tokenType || 'Bearer',
          ...(isStrictGmailRead ? { grantedScopes: nextScopes.join(' ') } : {}),
        },
        tokenExpiresAt: new Date(now + Math.max(30, (refreshed.expires_in ?? 3600) - 30) * 1000).toISOString(),
        lastError: undefined,
        lastErrorCode: undefined,
        updatedAt: new Date(now).toISOString(),
      };
      await this.store.saveConnection(nextConnection);
      return { token: refreshed.access_token as string, connection: nextConnection };
    } catch (err) {
      if (err instanceof Error && (err as { code?: string }).code === 'OAUTH_REVOKED') {
        await this.store.saveConnection({
          ...connection,
          status: 'needs_auth',
          credentials: { ...connection.credentials, accessToken: undefined },
          lastError: 'Autorização Google expirada ou revogada. Reconecte a integração.',
          lastErrorCode: 'OAUTH_REVOKED',
          updatedAt: new Date(now).toISOString(),
        });
        await this.audit(accountId, provider, 'token_refresh', 'revoked', 'refresh token recusado pelo Google');
        throw new IntegrationHttpError({
          message: 'Autorização Google expirada ou revogada. Reconecte a integração.',
          status: 401,
          code: 'OAUTH_REVOKED',
        });
      }
      throw err;
    }
  }

  async startGoogleOAuth(
    accountId: string,
    provider: 'google_calendar' | 'gmail',
    levelInput: unknown,
  ) {
    const redirectUri = resolveIntegrationOAuthRedirectUri(this.env);
    if (!redirectUri) {
      throw new IntegrationHttpError({
        message: 'Origem canônica HTTPS de redirecionamento OAuth ausente ou não permitida.',
        status: 503,
        code: 'OAUTH_REDIRECT_ORIGIN_NOT_ALLOWED',
      });
    }
    const cfg = getIntegrationGoogleConfig(this.env);
    if (!cfg.configured) {
      throw new IntegrationHttpError({
        message: 'OAuth Google não configurado para integrações neste ambiente.',
        status: 503,
        code: 'GOOGLE_OAUTH_NOT_CONFIGURED',
      });
    }
    const level = provider === 'google_calendar'
      ? (levelInput === 'write' ? 'calendar_write' : 'calendar_read')
      : levelInput === 'send'
        ? 'gmail_send'
        : levelInput === 'draft'
          ? 'gmail_draft'
          : levelInput === 'manage'
            ? 'gmail_manage'
            : 'gmail_read';
    const scopes = GOOGLE_LEVEL_SCOPES[level];
    if (!scopes) {
      throw new IntegrationHttpError({ message: 'Nível de permissão inválido.', status: 400, code: 'INVALID_OAUTH_LEVEL' });
    }
    const { codeVerifier, codeChallenge } = createGooglePkcePair();
    const state = `int_${crypto.randomBytes(24).toString('base64url')}`;
    const now = this.nowFn();
    const record: OAuthStateRecord = {
      state,
      accountId,
      provider,
      level,
      codeVerifier,
      redirectUri,
      scopes,
      expiresAt: new Date(now + 10 * 60_000).toISOString(),
      createdAt: new Date(now).toISOString(),
    };
    await this.store.saveOAuthState(record);
    const authUrl = buildGoogleOAuthUrl({
      clientId: cfg.clientId,
      redirectUri,
      scopes,
      state,
      codeChallenge,
      includeGrantedScopes: level !== 'gmail_read',
    });
    await this.audit(accountId, provider, 'oauth_start', 'ok', `nível=${level}; escopos=${scopes.length}`);
    return {
      ok: true,
      provider,
      level,
      scopes,
      authUrl,
      redirectUri,
      expiresAt: record.expiresAt,
      note: 'Autorização incremental: somente os escopos do nível solicitado. Se o app Google estiver em Testing, o refresh token expira em ~7 dias e o usuário precisa estar na lista de testadores.',
    };
  }

  async handleGoogleOAuthCallback(params: { state?: string; code?: string; error?: string }) {
    const state = (params.state || '').trim();
    const record = state ? await this.store.consumeOAuthState(state) : null;
    const now = this.nowFn();
    if (!record || Date.parse(record.expiresAt) <= now) {
      throw new IntegrationHttpError({
        message: 'Estado OAuth inválido, expirado ou já utilizado. Inicie a conexão novamente.',
        status: 400,
        code: 'OAUTH_STATE_INVALID',
      });
    }
    if (params.error) {
      await this.audit(record.accountId, record.provider, 'oauth_callback', 'denied', `erro=${String(params.error).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 60)}`);
      throw new IntegrationHttpError({
        message: `O Google recusou a autorização (${String(params.error).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 60)}).`,
        status: 400,
        code: 'OAUTH_DENIED',
      });
    }
    const code = (params.code || '').trim();
    if (!code) {
      throw new IntegrationHttpError({ message: 'Código OAuth ausente.', status: 400, code: 'OAUTH_CODE_MISSING' });
    }
    const cfg = getIntegrationGoogleConfig(this.env);
    if (!cfg.configured) {
      throw new IntegrationHttpError({ message: 'OAuth Google não configurado.', status: 503, code: 'GOOGLE_OAUTH_NOT_CONFIGURED' });
    }
    const token = await exchangeGoogleAuthorizationCode({
      fetchImpl: this.fetchImpl,
      clientId: cfg.clientId,
      clientSecret: cfg.clientSecret,
      code,
      redirectUri: record.redirectUri,
      codeVerifier: record.codeVerifier,
    });
    const isStrictGmailRead = record.provider === 'gmail' && record.level === 'gmail_read';
    const existing = await this.store.getConnection(record.accountId, record.provider);
    const nowMs = this.nowFn();
    let granted: string[];
    if (isStrictGmailRead) {
      const explicitScopes = parseExplicitScopes(token.scope);
      const check = validateStrictScopes(explicitScopes, GOOGLE_LEVEL_SCOPES.gmail_read);
      if (!check.ok) {
        await this.audit(
          record.accountId,
          record.provider,
          'oauth_callback',
          'blocked',
          `nível=gmail_read; escopos rejeitados (${check.reason}); total=${explicitScopes.length}`,
        );
        throw new IntegrationHttpError({
          message: check.reason === 'missing_required'
            ? 'O Google não confirmou o escopo gmail.readonly necessário. Nenhuma credencial foi salva.'
            : 'O Google concedeu escopos desconhecidos ou além de gmail.readonly. Nenhuma credencial foi salva; revogue o acesso anterior e reconecte.',
          status: 403,
          code: check.reason === 'missing_required' ? 'OAUTH_SCOPE_MISSING' : 'OAUTH_SCOPE_NOT_ALLOWED',
        });
      }
      granted = check.scopes;
    } else {
      granted = parseGrantedScopes(token.scope, record.scopes);
    }
    const user = await fetchGoogleUserInfo({ fetchImpl: this.fetchImpl, accessToken: token.access_token });
    // Only a refresh token from this consent is bound to the newly verified read-only grant.
    const refreshToken = token.refresh_token?.trim()
      || (isStrictGmailRead ? undefined : existing?.credentials?.refreshToken);
    // A fresh OAuth consent lifts any previous account-level revocation tombstone.
    const freshSettings: Record<string, unknown> = { ...(existing?.settings ?? {}) };
    delete freshSettings.credentialRevoked;
    delete freshSettings.credentialRevokedAt;
    if (isStrictGmailRead) {
      freshSettings.oauthLevel = 'gmail_read';
    } else if (record.provider === 'gmail') {
      freshSettings.oauthLevel = record.level;
    }
    const connection: IntegrationConnection = {
      accountId: record.accountId,
      provider: record.provider,
      status: 'connected',
      authKind: 'oauth2',
      externalAccountId: user?.sub || existing?.externalAccountId,
      externalAccountLabel: user?.email || existing?.externalAccountLabel,
      // gmail_read replaces scopes strictly; never accumulate old send/modify permissions.
      scopes: isStrictGmailRead
        ? [...granted]
        : Array.from(new Set([...(existing?.scopes ?? []), ...granted])),
      credentials: {
        accessToken: token.access_token,
        ...(refreshToken ? { refreshToken } : {}),
        tokenType: token.token_type || 'Bearer',
        grantedScopes: granted.join(' '),
      },
      tokenExpiresAt: new Date(nowMs + Math.max(30, (token.expires_in ?? 3600) - 30) * 1000).toISOString(),
      settings: freshSettings,
      lastError: undefined,
      lastErrorCode: undefined,
      createdAt: existing?.createdAt || new Date(nowMs).toISOString(),
      updatedAt: new Date(nowMs).toISOString(),
    };
    if (!refreshToken) {
      // Offline refresh token is required for unattended sync; keep connection honest if absent.
      connection.status = 'needs_auth';
      connection.lastError = 'Google não retornou refresh token. Remova o acesso anterior em myaccount.google.com/permissions e conecte novamente com consentimento.';
      connection.lastErrorCode = 'GOOGLE_REFRESH_TOKEN_MISSING';
    }
    await this.store.saveConnection(connection);
    await this.audit(record.accountId, record.provider, 'oauth_connected', connection.status === 'connected' ? 'ok' : 'warning', `nível=${record.level}; escopos concedidos=${granted.length}`);
    return {
      provider: record.provider,
      level: record.level,
      connected: connection.status === 'connected',
      accountLabel: connection.externalAccountLabel || null,
      grantedScopes: granted,
      missingRefreshToken: !refreshToken,
    };
  }

  /**
   * Stores an operator-supplied API key/token for token-based providers in the encrypted vault.
   * The secret is write-only: it is never returned, echoed in audit logs or stored in settings.
   */
  async saveProviderCredential(
    accountId: string,
    provider: IntegrationProvider,
    input: { credential?: unknown; label?: unknown } = {},
  ): Promise<{ ok: true; provider: IntegrationProvider; saved: true; storage: 'vault'; credentialSource: 'vault'; externalAccountLabel?: string }> {
    if (provider !== 'tavily' && provider !== 'whatsapp' && provider !== 'github') {
      throw new IntegrationHttpError({
        message: 'Este provedor usa OAuth; inicie a conexão pelo fluxo OAuth.',
        status: 400,
        code: 'PROVIDER_NOT_TOKEN_BASED',
      });
    }
    const credential = typeof input.credential === 'string' ? input.credential.trim() : '';
    if (credential.length < 8 || credential.length > 4096 || /[\s\u0000-\u001F\u007F]/.test(credential)) {
      throw new IntegrationHttpError({
        message: 'Credencial inválida: informe um token ou chave sem espaços, com 8 a 4096 caracteres.',
        status: 400,
        code: 'INVALID_CREDENTIAL',
      });
    }
    const nowIso = new Date(this.nowFn()).toISOString();
    const existing = await this.store.getConnection(accountId, provider);
    const defaultLabel = provider === 'tavily' ? 'Tavily API' : provider === 'whatsapp' ? 'WhatsApp Cloud API' : 'GitHub';
    const label = typeof input.label === 'string' && input.label.trim()
      ? input.label.trim().slice(0, 80)
      : existing?.externalAccountLabel || defaultLabel;
    const defaultScopes = provider === 'github'
      ? ['metadata:read', 'contents:read', 'issues:read', 'pull_requests:read', 'actions:read']
      : provider === 'whatsapp'
        ? ['whatsapp_business_messaging', 'whatsapp_business_management']
        : ['api_key'];
    // A fresh credential lifts a previous account-level revocation.
    const nextSettings: Record<string, unknown> = { ...(existing?.settings ?? {}) };
    delete nextSettings.credentialRevoked;
    delete nextSettings.credentialRevokedAt;
    await this.store.saveConnection({
      accountId,
      provider,
      status: 'configured',
      authKind: provider === 'whatsapp' ? 'webhook' : 'token',
      externalAccountLabel: label,
      scopes: existing?.scopes?.length ? existing.scopes : defaultScopes,
      credentials: { accessToken: credential, tokenType: provider === 'tavily' ? 'api_key' : 'bearer' },
      settings: { ...nextSettings, credentialSource: 'vault', credentialUpdatedAt: nowIso },
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    });
    await this.audit(accountId, provider, 'credential_saved', 'ok', 'storage=vault; source=operator; value=redacted');
    return { ok: true, provider, saved: true, storage: 'vault', credentialSource: 'vault', externalAccountLabel: label };
  }

  async disconnect(accountId: string, provider: IntegrationProvider): Promise<{ ok: true; provider: IntegrationProvider; revoked: boolean }> {
    const conn = await this.store.getConnection(accountId, provider);
    let revoked = false;
    if (conn && (provider === 'google_calendar' || provider === 'gmail')) {
      const tokenToRevoke = conn.credentials?.refreshToken || conn.credentials?.accessToken;
      if (tokenToRevoke) {
        revoked = await revokeGoogleToken({ fetchImpl: this.fetchImpl, token: tokenToRevoke });
      }
    }
    // Pending external actions are explicitly rejected before purging cached provider data.
    const pending = await this.store.listActions(accountId, { provider, status: 'pending_approval', limit: 200 });
    const nowIso = new Date(this.nowFn()).toISOString();
    for (const action of pending) {
      await this.store.updateAction({ ...action, status: 'rejected', decidedAt: nowIso, error: 'provider_disconnected' });
    }
    await this.store.purgeProviderData(accountId, provider);
    // Removes the sealed envelope (and OAuth state) for good.
    await this.store.deleteConnection(accountId, provider);
    // Persists an account-level revocation tombstone without any secret. Credential resolvers must
    // ignore both the vault and environment fallbacks while it exists, so disconnecting really
    // revokes access for this account even when a deploy env var is still configured, and across
    // restarts. Only saving a new credential (or a fresh OAuth consent) lifts it.
    const tombstoneAt = new Date(this.nowFn()).toISOString();
    await this.store.saveConnection({
      accountId,
      provider,
      status: 'revoked',
      authKind: conn?.authKind ?? (provider === 'whatsapp' ? 'webhook' : provider === 'gmail' || provider === 'google_calendar' ? 'oauth2' : 'token'),
      scopes: [],
      settings: { credentialRevoked: true, credentialRevokedAt: tombstoneAt, credentialSource: 'revoked' },
      createdAt: conn?.createdAt || tombstoneAt,
      updatedAt: tombstoneAt,
    });
    await this.audit(accountId, provider, 'disconnected', 'ok', `revoked=${revoked}; pending_actions_rejected=${pending.length}; env_fallback=suppressed`);
    return { ok: true, provider, revoked };
  }

  async getOverview(accountId: string): Promise<{ ok: true; integrations: IntegrationOverview[] }> {
    const overviews: IntegrationOverview[] = [];
    for (const provider of INTEGRATION_PROVIDERS) {
      const def = PROVIDER_CATALOG[provider];
      const conn = await this.store.getConnection(accountId, provider);
      let partial: Partial<IntegrationOverview> = {};
      if (provider === 'github') partial = await this.github.getOverview(accountId);
      else if (provider === 'google_calendar') partial = await this.calendar.getOverview(accountId);
      else if (provider === 'gmail') partial = await this.gmail.getOverview(accountId);
      else if (provider === 'whatsapp') partial = await this.whatsapp.getOverview(accountId);
      else partial = await this.tavily.getOverview(accountId);
      const missingConfig = partial.missingConfig ?? requiredEnvMissing(this.env, provider);
      const revoked = isProviderCredentialRevoked(conn);
      const configured = revoked ? false : (partial.configured ?? missingConfig.length === 0);
      const connected = revoked ? false : (partial.connected ?? conn?.status === 'connected');
      const status = revoked ? 'revoked' : (partial.status ?? (connected ? 'connected' : configured ? 'configured' : 'blocked'));
      const scopes = partial.scopes ?? (provider === 'github'
        ? ['metadata:read', 'contents:read', 'issues:read', 'pull_requests:read', 'actions:read']
        : provider === 'whatsapp'
          ? ['whatsapp_business_messaging', 'whatsapp_business_management']
          : provider === 'tavily'
            ? ['api_key']
            : provider === 'gmail' ? GMAIL_READ_SCOPES : CALENDAR_READ_SCOPES);
      overviews.push({
        id: provider,
        name: def.name,
        description: def.description,
        authKind: def.authKind,
        status,
        configured,
        connected,
        requiresHitlForWrites: def.requiresHitlForWrites,
        scopes,
        grantedScopes: conn?.scopes ?? [],
        missingConfig,
        externalAccountLabel: partial.externalAccountLabel ?? conn?.externalAccountLabel,
        lastSyncAt: partial.lastSyncAt ?? conn?.lastSyncAt,
        lastError: partial.lastError ?? conn?.lastError,
        lastErrorCode: partial.lastErrorCode ?? conn?.lastErrorCode,
        capabilities: def.capabilities,
        pendingActions: partial.pendingActions ?? 0,
        counts: partial.counts ?? {},
        limits: partial.limits ?? {
          plan: def.plan,
          notes: def.limitsNote,
          officialDocs: def.officialDocs[0],
        },
        settingsSummary: partial.settingsSummary ?? {},
        officialDocs: def.officialDocs,
      });
    }
    return { ok: true, integrations: overviews };
  }

  async rejectAction(accountId: string, actionId: string, reasonInput?: unknown): Promise<IntegrationAction> {
    const action = await this.store.getAction(accountId, actionId);
    if (!action) throw new IntegrationHttpError({ message: 'Ação não encontrada.', status: 404, code: 'ACTION_NOT_FOUND' });
    if (action.status !== 'pending_approval') {
      throw new IntegrationHttpError({ message: `Ação já está em estado ${action.status}.`, status: 409, code: 'ACTION_NOT_PENDING' });
    }
    const nowIso = new Date(this.nowFn()).toISOString();
    const updated: IntegrationAction = {
      ...action,
      status: 'rejected',
      decidedAt: nowIso,
      error: typeof reasonInput === 'string' ? reasonInput.slice(0, 200) : 'rejected_by_owner',
    };
    await this.store.updateAction(updated);
    await this.audit(accountId, action.provider, `action_rejected:${action.actionType}`, 'ok', action.id);
    return updated;
  }

  async approveAction(accountId: string, actionId: string, decision: { confirmConflicts?: boolean } = {}): Promise<IntegrationAction> {
    const action = await this.store.getAction(accountId, actionId);
    if (!action) throw new IntegrationHttpError({ message: 'Ação não encontrada.', status: 404, code: 'ACTION_NOT_FOUND' });
    if (action.provider === 'google_calendar') return this.calendar.approveAction(action, decision);
    if (action.provider === 'gmail') return this.gmail.approveAction(action);
    if (action.provider === 'whatsapp') return this.whatsapp.approveAction(action);
    throw new IntegrationHttpError({
      message: 'Esta integração é somente leitura; não há ação externa para aprovar.',
      status: 400,
      code: 'PROVIDER_READ_ONLY',
    });
  }

  async getCommandCenterSummary(accountId: string) {
    const now = this.nowFn();
    const overview = await this.getOverview(accountId);
    const byId = Object.fromEntries(overview.integrations.map((i) => [i.id, i]));
    const events = await this.calendar.listEvents(accountId, {
      fromIso: new Date(now - 12 * 3600_000).toISOString(),
      toIso: new Date(now + 36 * 3600_000).toISOString(),
      limit: 12,
    });
    const gmailItems = await this.store.listItems(accountId, 'gmail', { types: ['gmail_message'], limit: 200 });
    const unreadGmail = gmailItems.filter((i) => i.payload.unread === true).slice(0, 5).map((i) => ({
      id: i.payload.id,
      from: i.payload.from,
      subject: i.payload.subject,
      dateIso: i.payload.dateIso,
      untrustedExternalContent: true,
    }));
    const [githubRunItems, githubIssueItems] = await Promise.all([
      this.store.listItems(accountId, 'github', { types: ['github_actions_run'], limit: 500 }),
      this.store.listItems(accountId, 'github', { types: ['github_issue'], limit: 500 }),
    ]);
    const failedRuns = githubRunItems.filter((i) => ['failure', 'timed_out', 'startup_failure'].includes(String(i.payload.conclusion)));
    const openIssues = githubIssueItems.filter((i) => i.payload.state === 'open');
    const missions: Array<Record<string, unknown>> = [];
    for (const provider of INTEGRATION_PROVIDERS) {
      const items = await this.store.listItems(accountId, provider, { types: ['mission'], limit: 100 });
      missions.push(...items.map((i) => i.payload));
    }
    const openMissions = missions.filter((m) => m.status !== 'done');
    const pendingActions = await this.store.listActions(accountId, { status: 'pending_approval', limit: 50 });
    const tavilyItems = await this.store.listItems(accountId, 'tavily', { types: ['tavily_research'], limit: 200 });
    const calendarConnected = Boolean(byId.google_calendar?.connected);
    const gmailConnected = Boolean(byId.gmail?.connected);
    return {
      connectedCount: overview.integrations.filter((i) => i.connected).length,
      configuredCount: overview.integrations.filter((i) => i.configured).length,
      connectedProviders: overview.integrations.filter((i) => i.connected).map((i) => i.id),
      pendingActionsCount: pendingActions.length,
      upcomingEvents: calendarConnected
        ? events.slice(0, 5).map((i) => ({
            calendarId: i.payload.calendarId,
            eventId: i.payload.eventId,
            summary: i.payload.summary,
            startIso: i.payload.startIso,
            endIso: i.payload.endIso,
            allDay: Boolean(i.payload.allDay),
            htmlLink: i.payload.htmlLink,
            recurringEventId: i.payload.recurringEventId || null,
            untrustedExternalContent: true,
          }))
        : [],
      calendar: { connected: calendarConnected, lastSyncAt: byId.google_calendar?.lastSyncAt || null, eventsInAgenda: calendarConnected ? events.length : 0 },
      gmail: { connected: gmailConnected, cachedUnread: gmailItems.filter((i) => i.payload.unread === true).length, unreadPreview: unreadGmail },
      github: {
        connected: Boolean(byId.github?.connected),
        failedRuns: failedRuns.length,
        failedRunsPreview: failedRuns.slice(0, 3).map((i) => ({ repo: i.payload.repo, name: i.payload.name, htmlUrl: i.payload.htmlUrl })),
        openIssues: openIssues.length,
        weeklySummary: byId.github?.connected ? await this.github.getWeeklySummary(accountId) : null,
      },
      whatsapp: {
        configured: Boolean(byId.whatsapp?.configured),
        connected: Boolean(byId.whatsapp?.connected),
        pendingDrafts: pendingActions.filter((a) => a.provider === 'whatsapp').length,
        officialOnly: true,
      },
      tavily: {
        configured: Boolean(byId.tavily?.configured),
        connected: Boolean(byId.tavily?.connected),
        history: tavilyItems.length,
        library: tavilyItems.filter((i) => i.payload.saved === true).length,
        budget: await this.tavily.getBudget(accountId),
      },
      openMissionsCount: openMissions.length,
      openMissions: openMissions.slice(0, 8),
      generatedAt: new Date(now).toISOString(),
    };
  }

  getRuntime(): IntegrationRuntime {
    return this.runtime;
  }
}

export function requiredGoogleScopeSummary() {
  return {
    google_calendar: { read: CALENDAR_READ_SCOPES, write: CALENDAR_WRITE_SCOPES },
    gmail: {
      read: GMAIL_READ_SCOPES,
      draft: GMAIL_DRAFT_SCOPES,
      send: GMAIL_SEND_SCOPES,
      manage: GMAIL_MANAGE_SCOPES,
    },
  };
}
