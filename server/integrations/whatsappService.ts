import crypto from 'node:crypto';
import {
  INTEGRATION_LIMITS,
  PROVIDER_CATALOG,
  envValue,
} from './catalog.ts';
import type {
  IntegrationAction,
  IntegrationConnection,
  IntegrationItem,
  IntegrationOverview,
} from './engineTypes.ts';
import { IntegrationHttpError } from './httpClient.ts';
import { isProviderCredentialRevoked } from './engineStore.ts';
import type { IntegrationRuntime } from './integrationContext.ts';

const GRAPH_HOSTS = ['graph.facebook.com'];

function safeText(value: unknown, max = 500): string {
  return String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').slice(0, max);
}

export function normalizeWhatsAppPhone(raw: unknown): string | null {
  let digits = String(raw ?? '').replace(/[^\d]/g, '');
  if (digits.length < 8 || digits.length > 15) return null;
  if (digits.startsWith('00')) digits = digits.slice(2);
  return digits;
}

function maskPhone(phone: string): string {
  return phone.length <= 4 ? '****' : `***${phone.slice(-4)}`;
}

function signatureValid(rawBody: Buffer, signatureHeader: string | undefined, appSecret: string): boolean {
  if (!rawBody || rawBody.length === 0 || !appSecret || typeof signatureHeader !== 'string') return false;
  const match = /^sha256=([a-f0-9]{64})$/i.exec(signatureHeader.trim());
  if (!match) return false;
  const expected = crypto.createHmac('sha256', appSecret).update(rawBody).digest();
  let provided: Buffer;
  try {
    provided = Buffer.from(match[1], 'hex');
  } catch {
    return false;
  }
  return expected.length === provided.length && crypto.timingSafeEqual(expected, provided);
}

function verifyTokenValid(provided: unknown, expected: string): boolean {
  if (typeof provided !== 'string' || !expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

export class WhatsAppIntegrationService {
  constructor(private readonly rt: IntegrationRuntime) {}

  private config() {
    const accessToken = envValue(this.rt.env, 'WHATSAPP_CLOUD_ACCESS_TOKEN');
    const phoneNumberId = envValue(this.rt.env, 'WHATSAPP_PHONE_NUMBER_ID');
    const businessAccountId = envValue(this.rt.env, 'WHATSAPP_BUSINESS_ACCOUNT_ID');
    const appSecret = envValue(this.rt.env, 'WHATSAPP_APP_SECRET');
    const verifyToken = envValue(this.rt.env, 'WHATSAPP_WEBHOOK_VERIFY_TOKEN');
    const apiVersion = envValue(this.rt.env, 'WHATSAPP_GRAPH_API_VERSION') || 'v23.0';
    const allowTemplateSends = envValue(this.rt.env, 'WHATSAPP_ALLOW_TEMPLATE_SENDS').toLowerCase() === 'true';
    const monthlyMessageBudget = Math.max(0, Math.floor(Number(envValue(this.rt.env, 'WHATSAPP_MONTHLY_MESSAGE_BUDGET') || '100') || 100));
    const estimatedCostPerMessageUsd = Math.max(0, Number(envValue(this.rt.env, 'WHATSAPP_ESTIMATED_COST_PER_MESSAGE_USD') || '0') || 0);
    return {
      accessToken,
      phoneNumberId,
      businessAccountId,
      appSecret,
      verifyToken,
      apiVersion,
      allowTemplateSends,
      monthlyMessageBudget,
      estimatedCostPerMessageUsd,
    };
  }

  private async resolveAccessToken(accountId: string): Promise<{ token: string; source: 'vault' | 'env' | 'none' }> {
    try {
      const conn = await this.rt.store.getConnection(accountId, 'whatsapp');
      // Account-level revocation suppresses both the vault (already deleted) and the env fallback.
      if (isProviderCredentialRevoked(conn)) return { token: '', source: 'none' };
      const vaultToken = (conn?.credentials?.accessToken || '').trim();
      if (vaultToken) return { token: vaultToken, source: 'vault' };
    } catch {
      // Unreadable vault envelope fails closed; never falls back to a different env token.
      return { token: '', source: 'none' };
    }
    const envToken = envValue(this.rt.env, 'WHATSAPP_CLOUD_ACCESS_TOKEN');
    return envToken ? { token: envToken, source: 'env' } : { token: '', source: 'none' };
  }

  private async missingConfig(accountId: string): Promise<string[]> {
    const cfg = this.config();
    const token = await this.resolveAccessToken(accountId);
    const missing: string[] = [];
    if (!token.token) missing.push('WHATSAPP_CLOUD_ACCESS_TOKEN');
    if (!cfg.phoneNumberId) missing.push('WHATSAPP_PHONE_NUMBER_ID');
    if (!cfg.appSecret) missing.push('WHATSAPP_APP_SECRET');
    if (!cfg.verifyToken) missing.push('WHATSAPP_WEBHOOK_VERIFY_TOKEN');
    return missing;
  }

  private async graph<T>(
    accountId: string,
    path: string,
    options: { method?: string; body?: unknown; acceptedStatuses?: number[]; maxAttempts?: number; usageCalls?: number } = {},
  ): Promise<T> {
    const cfg = this.config();
    const { token } = await this.resolveAccessToken(accountId);
    if (!token) {
      throw new IntegrationHttpError({ message: 'WhatsApp Cloud API não configurado: token oficial ausente.', status: 503, code: 'WHATSAPP_NOT_CONFIGURED' });
    }
    return (await this.rt.http.request<T>({
      accountId,
      provider: 'whatsapp',
      url: `https://graph.facebook.com/${cfg.apiVersion}${path}`,
      init: {
        method: options.method || 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
      },
      allowedHosts: GRAPH_HOSTS,
      acceptedStatuses: options.acceptedStatuses,
      maxAttempts: options.maxAttempts ?? (options.method === 'POST' ? 1 : undefined),
      timeoutMs: 15_000,
      usage: { calls: options.usageCalls ?? 1, units: 0 },
    })).data;
  }

  private async usage(accountId: string) {
    const now = this.rt.nowFn();
    const monthKey = new Date(now).toISOString().slice(0, 7);
    const rows = await this.rt.store.getUsage(accountId, 'whatsapp', { monthKey });
    const messageCount = rows.reduce((sum, r) => sum + r.units, 0);
    const calls = rows.reduce((sum, r) => sum + r.calls, 0);
    const estimatedCostUsd = rows.reduce((sum, r) => sum + r.costUsd, 0);
    const cfg = this.config();
    return {
      monthKey,
      messagesUsed: messageCount,
      monthlyMessageBudget: cfg.monthlyMessageBudget,
      remainingMessages: Math.max(0, cfg.monthlyMessageBudget - messageCount),
      calls,
      estimatedCostUsd: Number(estimatedCostUsd.toFixed(6)),
      billingEnabled: false as const,
      templateSendsAllowed: cfg.allowTemplateSends,
      note: 'Billing não é ativado por esta integração. Templates ficam bloqueados por flag explícita; custos da Meta variam por país/categoria e não são cobrados aqui.',
    };
  }

  async getOverview(accountId: string): Promise<Partial<IntegrationOverview>> {
    const missing = await this.missingConfig(accountId);
    const cfg = this.config();
    const { source: tokenSource } = await this.resolveAccessToken(accountId);
    const conn = await this.rt.store.getConnection(accountId, 'whatsapp');
    const items = await this.rt.store.listItems(accountId, 'whatsapp', { limit: 500 });
    const pending = await this.rt.store.listActions(accountId, { provider: 'whatsapp', status: 'pending_approval', limit: 50 });
    const usage = await this.usage(accountId);
    return {
      configured: missing.length === 0,
      connected: conn?.status === 'connected' && missing.length === 0,
      status: missing.length > 0 ? 'blocked' : conn?.status === 'error' ? 'error' : conn?.status === 'connected' ? 'connected' : 'configured',
      missingConfig: missing,
      externalAccountLabel: conn?.externalAccountLabel,
      lastSyncAt: conn?.lastSyncAt,
      lastError: conn?.lastError,
      lastErrorCode: conn?.lastErrorCode,
      pendingActions: pending.length,
      counts: {
        contacts: items.filter((i) => i.itemType === 'wa_contact').length,
        optedInContacts: items.filter((i) => i.itemType === 'wa_contact' && i.payload.optIn === true).length,
        inboundMessages: items.filter((i) => i.itemType === 'wa_message' && i.payload.direction === 'inbound').length,
        outboundMessages: items.filter((i) => i.itemType === 'wa_message' && i.payload.direction === 'outbound').length,
        templates: items.filter((i) => i.itemType === 'wa_template').length,
        approvedTemplates: items.filter((i) => i.itemType === 'wa_template' && i.payload.status === 'APPROVED').length,
      },
      settingsSummary: {
        webhookPath: '/api/integrations/whatsapp/webhook',
        webhookLastEventAt: conn?.settings?.webhookLastEventAt || null,
        phoneNumberIdConfigured: Boolean(cfg.phoneNumberId),
        businessAccountIdConfigured: Boolean(cfg.businessAccountId),
        usage,
        officialOnly: true,
        credentialSource: tokenSource,
        personalHistoryAvailable: false,
      },
    };
  }

  async refreshAccount(accountId: string) {
    const cfg = this.config();
    const missing = await this.missingConfig(accountId);
    if (missing.length > 0) {
      throw new IntegrationHttpError({
        message: `WhatsApp Cloud API bloqueado por configuração ausente: ${missing.join(', ')}.`,
        status: 503,
        code: 'WHATSAPP_NOT_CONFIGURED',
      });
    }
    if (!cfg.phoneNumberId) throw new IntegrationHttpError({ message: 'WHATSAPP_PHONE_NUMBER_ID ausente.', status: 503, code: 'WHATSAPP_NOT_CONFIGURED' });
    const nowIso = new Date(this.rt.nowFn()).toISOString();
    try {
      const data = await this.graph<Record<string, unknown>>(
        accountId,
        `/${encodeURIComponent(cfg.phoneNumberId)}?fields=display_phone_number,verified_name,quality_rating,platform_type,code_verification_status`,
      );
      const existing = await this.rt.store.getConnection(accountId, 'whatsapp');
      // An in-flight validation finishing after disconnect must never resurrect a revoked account.
      if (isProviderCredentialRevoked(existing)) {
        throw new IntegrationHttpError({ message: 'Conta desconectada durante a validação; reconecte para usar o WhatsApp.', status: 409, code: 'PROVIDER_REVOKED' });
      }
      await this.rt.store.saveConnection({
        accountId,
        provider: 'whatsapp',
        status: 'connected',
        authKind: 'webhook',
        externalAccountId: cfg.phoneNumberId,
        externalAccountLabel: `${safeText(data.verified_name || 'WhatsApp Business', 80)} (${safeText(data.display_phone_number || maskPhone(cfg.phoneNumberId), 40)})`,
        scopes: ['whatsapp_business_messaging', 'whatsapp_business_management'],
        settings: { ...(existing?.settings ?? {}), qualityRating: data.quality_rating || null, platformType: data.platform_type || null, codeVerificationStatus: data.code_verification_status || null },
        lastSyncAt: nowIso,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      });
      await this.rt.audit(accountId, 'whatsapp', 'account_verified', 'ok', 'Cloud API phone number validado');
      return { ok: true, provider: 'whatsapp' as const, verifiedName: safeText(data.verified_name, 80), displayPhoneNumber: safeText(data.display_phone_number, 40), qualityRating: data.quality_rating || null };
    } catch (err) {
      if (err instanceof IntegrationHttpError && err.code === 'PROVIDER_REVOKED') throw err;
      const existing = await this.rt.store.getConnection(accountId, 'whatsapp');
      // Do not overwrite a revocation tombstone with an error state from an in-flight call.
      if (isProviderCredentialRevoked(existing)) {
        throw new IntegrationHttpError({ message: 'Conta desconectada durante a validação; reconecte para usar o WhatsApp.', status: 409, code: 'PROVIDER_REVOKED' });
      }
      await this.rt.store.saveConnection({
        accountId,
        provider: 'whatsapp',
        status: 'error',
        authKind: 'webhook',
        externalAccountId: cfg.phoneNumberId,
        externalAccountLabel: existing?.externalAccountLabel,
        scopes: existing?.scopes ?? [],
        settings: existing?.settings ?? {},
        lastError: 'Falha ao validar credenciais oficiais do WhatsApp Cloud API.',
        lastErrorCode: err instanceof IntegrationHttpError ? err.code : 'WHATSAPP_VERIFY_FAILED',
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      });
      throw new IntegrationHttpError({
        message: 'Não foi possível validar o número/token no WhatsApp Cloud API. Verifique as credenciais oficiais de staging e o número de teste.',
        status: err instanceof IntegrationHttpError && err.status < 500 ? err.status : 502,
        code: err instanceof IntegrationHttpError ? err.code : 'WHATSAPP_VERIFY_FAILED',
      });
    }
  }

  verifyWebhookChallenge(query: Record<string, unknown>): { ok: boolean; status: number; challenge?: string; reason?: string } {
    const cfg = this.config();
    if (!cfg.verifyToken) return { ok: false, status: 503, reason: 'WHATSAPP_WEBHOOK_VERIFY_TOKEN não configurado.' };
    if (query['hub.mode'] !== 'subscribe') return { ok: false, status: 400, reason: 'hub.mode inválido.' };
    if (!verifyTokenValid(query['hub.verify_token'], cfg.verifyToken)) return { ok: false, status: 403, reason: 'hub.verify_token inválido.' };
    const challenge = typeof query['hub.challenge'] === 'string' ? query['hub.challenge'] : '';
    if (!challenge) return { ok: false, status: 400, reason: 'hub.challenge ausente.' };
    return { ok: true, status: 200, challenge };
  }

  async receiveWebhook(rawBody: Buffer, signatureHeader: string | undefined, payload: Record<string, unknown>) {
    const cfg = this.config();
    if (!cfg.appSecret) {
      throw new IntegrationHttpError({ message: 'Webhook WhatsApp indisponível: WHATSAPP_APP_SECRET não configurado.', status: 503, code: 'WHATSAPP_WEBHOOK_NOT_CONFIGURED' });
    }
    if (!signatureValid(rawBody, signatureHeader, cfg.appSecret)) {
      throw new IntegrationHttpError({ message: 'Assinatura X-Hub-Signature-256 inválida.', status: 401, code: 'WHATSAPP_INVALID_SIGNATURE' });
    }
    const deliveryId = crypto.createHash('sha256').update(rawBody).digest('hex');
    const fresh = await this.rt.store.admitWebhook('whatsapp', deliveryId);
    if (!fresh) {
      return { ok: true, duplicate: true, processedMessages: 0, processedStatuses: 0, note: 'Entrega já processada (idempotência).' };
    }
    const nowMs = this.rt.nowFn();
    const nowIso = new Date(nowMs).toISOString();
    // Webhook payloads are attributed to the single owner account in this single-owner deployment.
    // The delivery is authenticated by HMAC; cross-account injection is impossible without the app secret.
    const accountId = (envValue(this.rt.env, 'META_OWNER_GOOGLE_SUB') || 'owner').trim();
    let processedMessages = 0;
    let processedStatuses = 0;
    const warnings: string[] = [];
    if (payload?.object !== 'whatsapp_business_account') {
      warnings.push('Objeto de webhook não é whatsapp_business_account; ignorado.');
    } else {
      const entries = asArray<Record<string, unknown>>(payload.entry);
      for (const entry of entries) {
        const changes = asArray<Record<string, unknown>>(entry.changes);
        for (const change of changes) {
          const value = change.value && typeof change.value === 'object' ? (change.value as Record<string, unknown>) : {};
          const metadata = value.metadata && typeof value.metadata === 'object' ? (value.metadata as Record<string, unknown>) : {};
          const phoneNumberId = safeText(metadata.phone_number_id, 80);
          const displayNumber = safeText(metadata.display_phone_number, 40);
          const contacts = asArray<Record<string, unknown>>(value.contacts);
          const namesByWaId = new Map<string, string>();
          for (const c of contacts) {
            const profile = c.profile && typeof c.profile === 'object' ? (c.profile as Record<string, unknown>) : {};
            if (typeof c.wa_id === 'string') namesByWaId.set(c.wa_id, safeText(profile.name, 100));
          }
          for (const msg of asArray<Record<string, unknown>>(value.messages)) {
            const wamid = safeText(msg.id, 200);
            const from = normalizeWhatsAppPhone(msg.from);
            if (!wamid || !from) { warnings.push('Mensagem sem id/telefone válidos ignorada.'); continue; }
            const existing = (await this.rt.store.listItems(accountId, 'whatsapp', { types: ['wa_message'], externalIds: [wamid], limit: 1 }))[0];
            if (existing) continue;
            const ts = Number(msg.timestamp);
            const timestampMs = Number.isFinite(ts) && ts > 0 ? (ts < 10_000_000_000 ? ts * 1000 : ts) : nowMs;
            const timestampIso = new Date(timestampMs).toISOString();
            const type = safeText(msg.type || 'unknown', 30);
            let text = '';
            let mediaId: string | undefined;
            if (msg.text && typeof msg.text === 'object') text = safeText((msg.text as Record<string, unknown>).body, 4000);
            else if (msg.button && typeof msg.button === 'object') text = safeText((msg.button as Record<string, unknown>).text, 1000);
            else if (msg.interactive && typeof msg.interactive === 'object') {
              const interactive = msg.interactive as Record<string, unknown>;
              const btn = interactive.button_reply as Record<string, unknown> | undefined;
              const list = interactive.list_reply as Record<string, unknown> | undefined;
              text = safeText(btn?.title || list?.title || list?.description || '', 1000);
            } else if (msg.image || msg.document || msg.audio || msg.video) {
              const media = (msg[type] as Record<string, unknown> | undefined) || {};
              mediaId = media.id ? safeText(media.id, 200) : undefined;
              text = safeText(media.caption || `[${type} recebido; mídia não baixada automaticamente]`, 1000);
            } else {
              text = `[mensagem tipo ${type}]`;
            }
            const name = namesByWaId.get(from) || safeText(contacts.find((c) => normalizeWhatsAppPhone(c.wa_id) === from)?.profile ? (contacts.find((c) => normalizeWhatsAppPhone(c.wa_id) === from)!.profile as Record<string, unknown>).name : '', 100);
            const windowExpiresMs = timestampMs + INTEGRATION_LIMITS.WHATSAPP_SERVICE_WINDOW_MS;
            const messageItem: IntegrationItem = {
              accountId,
              provider: 'whatsapp',
              itemType: 'wa_message',
              externalId: wamid,
              payload: {
                id: wamid,
                direction: 'inbound',
                from,
                name,
                timestampIso,
                type,
                text,
                mediaId: mediaId || null,
                phoneNumberId: phoneNumberId || cfg.phoneNumberId || null,
                status: 'received',
                conversationWindowExpiresAt: new Date(windowExpiresMs).toISOString(),
                untrustedExternalContent: true,
              },
              sourceUpdatedAt: timestampIso,
              fetchedAt: nowIso,
            };
            await this.rt.store.upsertItems([messageItem]);
            processedMessages += 1;
            const existingContact = (await this.rt.store.listItems(accountId, 'whatsapp', { types: ['wa_contact'], externalIds: [from], limit: 1 }))[0];
            const contactPayload = {
              phone: from,
              name: name || String(existingContact?.payload.name || `Contato ${maskPhone(from)}`),
              optIn: existingContact?.payload.optIn === true,
              optInSource: existingContact?.payload.optInSource || null,
              optInAt: existingContact?.payload.optInAt || null,
              lastInboundAt: timestampIso,
              lastMessageAt: timestampIso,
              serviceWindowExpiresAt: new Date(windowExpiresMs).toISOString(),
              leadId: existingContact?.payload.leadId || null,
              createdAt: existingContact?.payload.createdAt || nowIso,
              updatedAt: nowIso,
              note: 'Mensagem recebida via webhook oficial; opt-in para mensagens iniciadas pelo negócio precisa ser registrado explicitamente.',
            };
            await this.rt.store.upsertItems([{
              accountId,
              provider: 'whatsapp',
              itemType: 'wa_contact',
              externalId: from,
              payload: contactPayload,
              fetchedAt: nowIso,
            }]);
          }
          for (const status of asArray<Record<string, unknown>>(value.statuses)) {
            const id = safeText(status.id, 200);
            if (!id) continue;
            const statusName = safeText(status.status || 'unknown', 30);
            const existing = (await this.rt.store.listItems(accountId, 'whatsapp', { types: ['wa_message'], externalIds: [id], limit: 1 }))[0];
            if (!existing) continue;
            const ts = Number(status.timestamp);
            const statusAt = Number.isFinite(ts) && ts > 0 ? new Date((ts < 10_000_000_000 ? ts * 1000 : ts)).toISOString() : nowIso;
            const errors = asArray<Record<string, unknown>>(status.errors).map((e) => ({
              code: safeText(e.code, 20),
              title: safeText(e.title, 120),
              message: safeText(e.message || (e.error_data as Record<string, unknown> | undefined)?.details, 200),
            }));
            await this.rt.store.upsertItems([{
              ...existing,
              payload: {
                ...existing.payload,
                status: statusName,
                statusUpdatedAt: statusAt,
                ...(errors.length > 0 ? { deliveryErrors: errors } : {}),
              },
              fetchedAt: nowIso,
            }]);
            processedStatuses += 1;
          }
        }
      }
    }
    const conn = await this.rt.store.getConnection(accountId, 'whatsapp');
    if (conn) {
      await this.rt.store.saveConnection({
        ...conn,
        settings: { ...conn.settings, webhookLastEventAt: nowIso, webhookVerifiedAt: conn.settings.webhookVerifiedAt || nowIso },
        updatedAt: nowIso,
      });
    }
    await this.rt.audit(accountId, 'whatsapp', 'webhook_received', 'ok', `${processedMessages} mensagem(ns); ${processedStatuses} status(es); assinatura válida`);
    return { ok: true, duplicate: false, processedMessages, processedStatuses, warnings, note: 'Webhook oficial autenticado; conteúdo tratado como externo não confiável.' };
  }

  async listContacts(accountId: string) {
    const items = await this.rt.store.listItems(accountId, 'whatsapp', { types: ['wa_contact'], limit: 300 });
    return { ok: true, contacts: items.map((i) => i.payload) };
  }

  async saveContact(accountId: string, body: Record<string, unknown>) {
    const phone = normalizeWhatsAppPhone(body.phone);
    if (!phone) throw new IntegrationHttpError({ message: 'Telefone inválido (use DDI + DDD + número).', status: 400, code: 'WHATSAPP_INVALID_PHONE' });
    if (body.optIn !== true) {
      throw new IntegrationHttpError({
        message: 'Consentimento explícito obrigatório (optIn=true) para cadastrar contato comercial autorizado. Mensagens recebidas não presumem opt-in.',
        status: 400,
        code: 'WHATSAPP_OPT_IN_REQUIRED',
      });
    }
    const existing = (await this.rt.store.listItems(accountId, 'whatsapp', { types: ['wa_contact'], externalIds: [phone], limit: 1 }))[0];
    const nowIso = new Date(this.rt.nowFn()).toISOString();
    const payload = {
      phone,
      name: safeText(body.name || existing?.payload.name || `Contato ${maskPhone(phone)}`, 100),
      optIn: true,
      optInSource: safeText(body.source || 'owner_confirmed', 80),
      optInAt: existing?.payload.optInAt || nowIso,
      lastInboundAt: existing?.payload.lastInboundAt || null,
      lastMessageAt: existing?.payload.lastMessageAt || null,
      serviceWindowExpiresAt: existing?.payload.serviceWindowExpiresAt || null,
      leadId: existing?.payload.leadId || (typeof body.leadId === 'string' && body.leadId.trim() ? body.leadId.trim() : null),
      createdAt: existing?.payload.createdAt || nowIso,
      updatedAt: nowIso,
    };
    await this.rt.store.upsertItems([{ accountId, provider: 'whatsapp', itemType: 'wa_contact', externalId: phone, payload, fetchedAt: nowIso }]);
    await this.rt.audit(accountId, 'whatsapp', 'contact_consent_recorded', 'ok', maskPhone(phone));
    return { ok: true, contact: payload };
  }

  async revokeContactConsent(accountId: string, rawPhone: string) {
    const phone = normalizeWhatsAppPhone(rawPhone);
    if (!phone) throw new IntegrationHttpError({ message: 'Telefone inválido.', status: 400, code: 'WHATSAPP_INVALID_PHONE' });
    const existing = (await this.rt.store.listItems(accountId, 'whatsapp', { types: ['wa_contact'], externalIds: [phone], limit: 1 }))[0];
    if (!existing) throw new IntegrationHttpError({ message: 'Contato não encontrado.', status: 404, code: 'WHATSAPP_CONTACT_NOT_FOUND' });
    const nowIso = new Date(this.rt.nowFn()).toISOString();
    const payload = { ...existing.payload, optIn: false, optOutAt: nowIso, updatedAt: nowIso };
    await this.rt.store.upsertItems([{ ...existing, payload, fetchedAt: nowIso }]);
    await this.rt.audit(accountId, 'whatsapp', 'contact_opt_out', 'ok', maskPhone(phone));
    return { ok: true, contact: payload };
  }

  async syncTemplates(accountId: string) {
    const cfg = this.config();
    const { token } = await this.resolveAccessToken(accountId);
    if (!token || !cfg.businessAccountId) {
      throw new IntegrationHttpError({
        message: 'WHATSAPP_BUSINESS_ACCOUNT_ID e WHATSAPP_CLOUD_ACCESS_TOKEN são necessários para listar templates oficiais.',
        status: 503,
        code: 'WHATSAPP_TEMPLATES_NOT_CONFIGURED',
      });
    }
    const data = await this.graph<{ data?: Array<Record<string, unknown>> }>(
      accountId,
      `/${encodeURIComponent(cfg.businessAccountId)}/message_templates?fields=name,status,language,category,components&limit=100`,
    );
    const nowIso = new Date(this.rt.nowFn()).toISOString();
    const items: IntegrationItem[] = (data?.data || []).map((t) => ({
      accountId,
      provider: 'whatsapp' as const,
      itemType: 'wa_template',
      externalId: `${safeText(t.name, 120)}::${safeText(t.language, 20)}`,
      payload: {
        name: safeText(t.name, 120),
        language: safeText(t.language, 20),
        status: safeText(t.status, 30),
        category: safeText(t.category, 40),
        components: asArray<Record<string, unknown>>(t.components).slice(0, 3),
      },
      fetchedAt: nowIso,
    })).filter((i) => Boolean(i.payload.name && i.payload.language));
    if (items.length > 0) await this.rt.store.upsertItems(items);
    const existing = await this.rt.store.getConnection(accountId, 'whatsapp');
    if (existing) await this.rt.store.saveConnection({ ...existing, lastSyncAt: nowIso, updatedAt: nowIso });
    await this.rt.audit(accountId, 'whatsapp', 'templates_synced', 'ok', `${items.length} template(s)`);
    return { ok: true, templates: items.map((i) => i.payload), count: items.length, note: 'Somente templates oficiais da WABA; envio de template exige aprovação e flag explícita.' };
  }

  async listTemplates(accountId: string) {
    const items = await this.rt.store.listItems(accountId, 'whatsapp', { types: ['wa_template'], limit: 200 });
    return { ok: true, templates: items.map((i) => i.payload), note: 'Templates em cache da WABA; sincronize para atualizar.' };
  }

  private async evaluateSendPolicy(accountId: string, params: { type: 'send_text' | 'send_template'; to: string; templateName?: string; language?: string }) {
    const nowMs = this.rt.nowFn();
    const contactItem = (await this.rt.store.listItems(accountId, 'whatsapp', { types: ['wa_contact'], externalIds: [params.to], limit: 1 }))[0];
    const contact = contactItem?.payload;
    const lastInboundMs = contact?.lastInboundAt ? Date.parse(String(contact.lastInboundAt)) : NaN;
    const windowExpiresMs = Number.isFinite(lastInboundMs) ? lastInboundMs + INTEGRATION_LIMITS.WHATSAPP_SERVICE_WINDOW_MS : 0;
    const windowOpen = windowExpiresMs > nowMs;
    const cfg = this.config();
    const usage = await this.usage(accountId);

    if (usage.messagesUsed >= usage.monthlyMessageBudget) {
      throw new IntegrationHttpError({
        message: `Orçamento mensal de mensagens WhatsApp atingido (${usage.messagesUsed}/${usage.monthlyMessageBudget}). Nenhuma cobrança será ativada.`,
        status: 429,
        code: 'WHATSAPP_BUDGET_EXCEEDED',
      });
    }
    if (params.type === 'send_text') {
      if (!contact) {
        throw new IntegrationHttpError({
          message: 'Contato não autorizado. Registre consentimento ou aguarde uma mensagem recebida via webhook oficial.',
          status: 403,
          code: 'WHATSAPP_CONTACT_NOT_AUTHORIZED',
        });
      }
      if (!windowOpen) {
        throw new IntegrationHttpError({
          message: 'Janela de atendimento de 24h fechada. Envio livre bloqueado; use template oficial aprovado (se permitido) ou aguarde o contato iniciar a conversa.',
          status: 409,
          code: 'WHATSAPP_OUTSIDE_SERVICE_WINDOW',
        });
      }
      return {
        allowed: true,
        category: 'service' as const,
        windowOpen: true,
        windowExpiresAt: new Date(windowExpiresMs).toISOString(),
        categoryNote: 'Mensagem de atendimento (service) dentro da janela de 24h.',
      };
    }
    if (!cfg.allowTemplateSends) {
      throw new IntegrationHttpError({
        message: 'Envio de templates oficiais está desabilitado por padrão porque pode gerar cobrança da Meta. Configure WHATSAPP_ALLOW_TEMPLATE_SENDS=true explicitamente após aceitar custos/elegibilidade.',
        status: 403,
        code: 'WHATSAPP_TEMPLATE_SENDS_DISABLED',
      });
    }
    if (!contact || contact.optIn !== true) {
      throw new IntegrationHttpError({
        message: 'Template para mensagem iniciada pelo negócio exige opt-in explícito registrado para este contato.',
        status: 403,
        code: 'WHATSAPP_OPT_IN_REQUIRED',
      });
    }
    const templateName = params.templateName || '';
    const language = params.language || 'pt_BR';
    const template = (await this.rt.store.listItems(accountId, 'whatsapp', {
      types: ['wa_template'],
      externalIds: [`${templateName}::${language}`],
      limit: 1,
    }))[0];
    if (!template) {
      throw new IntegrationHttpError({
        message: 'Template não encontrado no cache oficial. Sincronize os templates da WABA antes de enviar.',
        status: 400,
        code: 'WHATSAPP_TEMPLATE_NOT_FOUND',
      });
    }
    if (template.payload.status !== 'APPROVED') {
      throw new IntegrationHttpError({
        message: `Template ${templateName} não está aprovado pela Meta (status=${String(template.payload.status)}).`,
        status: 409,
        code: 'WHATSAPP_TEMPLATE_NOT_APPROVED',
      });
    }
    return {
      allowed: true,
      category: 'template' as const,
      windowOpen,
      windowExpiresAt: windowExpiresMs > 0 ? new Date(windowExpiresMs).toISOString() : null,
      templateStatus: template.payload.status,
      templateCategory: template.payload.category,
      categoryNote: 'Template aprovado; mensagem iniciada pelo negócio pode gerar custo conforme categoria/país na Meta.',
    };
  }

  async createAction(accountId: string, body: Record<string, unknown>): Promise<{ ok: true; action: IntegrationAction; deduplicated: boolean }> {
    const missing = await this.missingConfig(accountId);
    if (missing.length > 0) {
      throw new IntegrationHttpError({
        message: `WhatsApp Cloud API oficial bloqueado por configuração/elegibilidade: ${missing.join(', ')}.`,
        status: 503,
        code: 'WHATSAPP_NOT_CONFIGURED',
      });
    }
    const typeRaw = String(body.type || '');
    const type = typeRaw === 'send_template' ? 'send_template' : typeRaw === 'send_text' ? 'send_text' : null;
    if (!type) throw new IntegrationHttpError({ message: 'type deve ser send_text ou send_template.', status: 400, code: 'INVALID_ACTION_TYPE' });
    const to = normalizeWhatsAppPhone(body.to);
    if (!to) throw new IntegrationHttpError({ message: 'Telefone inválido.', status: 400, code: 'WHATSAPP_INVALID_PHONE' });
    const text = safeText(body.text ?? '', 4096);
    const templateName = safeText(body.templateName ?? '', 120);
    const language = safeText(body.language || 'pt_BR', 20);
    const components = Array.isArray(body.components) ? body.components.slice(0, 5) : undefined;
    if (type === 'send_text' && !text.trim()) {
      throw new IntegrationHttpError({ message: 'text é obrigatório para send_text.', status: 400, code: 'WHATSAPP_TEXT_REQUIRED' });
    }
    if (type === 'send_template' && !templateName) {
      throw new IntegrationHttpError({ message: 'templateName é obrigatório para send_template.', status: 400, code: 'WHATSAPP_TEMPLATE_REQUIRED' });
    }
    const policy = await this.evaluateSendPolicy(accountId, { type, to, templateName, language });
    const idempotencyKey = typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
      ? body.idempotencyKey.trim().slice(0, 160)
      : `wa_${crypto.randomBytes(12).toString('hex')}`;
    const now = this.rt.nowFn();
    const nowIso = new Date(now).toISOString();
    const cfg = this.config();
    const action: IntegrationAction = {
      id: `waact_${crypto.randomBytes(9).toString('hex')}`,
      accountId,
      provider: 'whatsapp',
      actionType: type,
      targetKey: to,
      idempotencyKey,
      status: 'pending_approval',
      request: {
        type,
        to,
        text: type === 'send_text' ? text : undefined,
        templateName: type === 'send_template' ? templateName : undefined,
        language: type === 'send_template' ? language : undefined,
        components: type === 'send_template' ? components : undefined,
        estimate: { category: policy.category, estimatedCostUsd: cfg.estimatedCostPerMessageUsd, billingEnabled: false },
      },
      preview: {
        action: type === 'send_text' ? 'Enviar mensagem de atendimento (requer aprovação)' : 'Enviar template oficial (requer aprovação)',
        toMasked: maskPhone(to),
        type,
        textPreview: type === 'send_text' ? text.slice(0, 300) : null,
        templateName: templateName || null,
        language: language || null,
        category: policy.category,
        windowOpen: policy.windowOpen,
        windowExpiresAt: policy.windowExpiresAt,
        requiresConfirmation: true,
        externalEffect: 'whatsapp.cloud_api.messages.send',
        billingEnabled: false,
        estimatedCostUsd: cfg.estimatedCostPerMessageUsd,
        note: 'Rascunho pendente; nada é enviado sem aprovação humana explícita. Histórico pessoal do WhatsApp não é acessível pela API oficial.',
      },
      createdAt: nowIso,
      expiresAt: new Date(now + 24 * 3600_000).toISOString(),
    };
    const stored = await this.rt.store.createAction(action);
    await this.rt.audit(accountId, 'whatsapp', `action_proposed:${type}`, stored.deduplicated ? 'deduplicated' : 'ok', `${maskPhone(to)}`);
    return { ok: true, action: stored.action, deduplicated: stored.deduplicated };
  }

  async approveAction(action: IntegrationAction): Promise<IntegrationAction> {
    const now = this.rt.nowFn();
    const nowIso = new Date(now).toISOString();
    if (action.status !== 'pending_approval') {
      throw new IntegrationHttpError({ message: `Ação já está em estado ${action.status}.`, status: 409, code: 'ACTION_NOT_PENDING' });
    }
    if (action.expiresAt && Date.parse(action.expiresAt) <= now) {
      await this.rt.store.updateAction({ ...action, status: 'expired', decidedAt: nowIso });
      throw new IntegrationHttpError({ message: 'Rascunho expirado. Crie uma nova proposta.', status: 410, code: 'ACTION_EXPIRED' });
    }
    const missing = await this.missingConfig(action.accountId);
    if (missing.length > 0) {
      throw new IntegrationHttpError({ message: `WhatsApp Cloud API não configurado: ${missing.join(', ')}.`, status: 503, code: 'WHATSAPP_NOT_CONFIGURED' });
    }
    const req = action.request;
    const to = String(req.to || '');
    const type = action.actionType === 'send_template' ? 'send_template' : 'send_text';
    // Re-check window/consent/budget/templates at approval time.
    const policy = await this.evaluateSendPolicy(action.accountId, {
      type,
      to,
      templateName: req.templateName ? String(req.templateName) : undefined,
      language: req.language ? String(req.language) : undefined,
    });
    await this.rt.store.updateAction({ ...action, status: 'approved', decidedAt: nowIso });
    try {
      const cfg = this.config();
      const messageBody: Record<string, unknown> = type === 'send_text'
        ? { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'text', text: { preview_url: false, body: String(req.text || '') } }
        : {
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to,
            type: 'template',
            template: {
              name: String(req.templateName || ''),
              language: { code: String(req.language || 'pt_BR') },
              ...(Array.isArray(req.components) && req.components.length > 0 ? { components: req.components } : {}),
            },
          };
      const data = await this.graph<{ messages?: Array<{ id?: string }> }>(
        action.accountId,
        `/${encodeURIComponent(cfg.phoneNumberId)}/messages`,
        { method: 'POST', body: messageBody, maxAttempts: 1 },
      );
      const messageId = data?.messages?.[0]?.id ? safeText(data.messages[0].id, 200) : `local_${crypto.randomBytes(8).toString('hex')}`;
      const executedAt = new Date(this.rt.nowFn()).toISOString();
      const estimatedCost = cfg.estimatedCostPerMessageUsd;
      await this.rt.store.recordUsage({
        accountId: action.accountId,
        provider: 'whatsapp',
        dateKey: executedAt.slice(0, 10),
        calls: 0,
        units: 1,
        costUsd: estimatedCost,
      });
      await this.rt.store.upsertItems([{
        accountId: action.accountId,
        provider: 'whatsapp',
        itemType: 'wa_message',
        externalId: messageId,
        payload: {
          id: messageId,
          direction: 'outbound',
          to,
          type,
          text: type === 'send_text' ? String(req.text || '') : '',
          templateName: type === 'send_template' ? String(req.templateName || '') : null,
          language: type === 'send_template' ? String(req.language || 'pt_BR') : null,
          status: 'accepted',
          createdAt: executedAt,
          actionId: action.id,
          category: policy.category,
          estimatedCostUsd: estimatedCost,
          billingEnabled: false,
          phoneNumberId: cfg.phoneNumberId,
          untrustedExternalContent: false,
        },
        fetchedAt: executedAt,
      }]);
      const result = {
        messageId,
        status: 'accepted',
        category: policy.category,
        toMasked: maskPhone(to),
        estimatedCostUsd: estimatedCost,
        billingEnabled: false,
        windowOpenAtApproval: policy.windowOpen,
        note: 'Aceito pela Cloud API; estados entregue/lido/falha chegam por webhook oficial.',
      };
      const executed: IntegrationAction = {
        ...action,
        request: { ...req, text: type === 'send_text' ? undefined : req.text, textClearedAfterExecution: type === 'send_text' },
        status: 'executed',
        decidedAt: nowIso,
        executedAt,
        result,
      };
      await this.rt.store.updateAction(executed);
      await this.rt.audit(action.accountId, 'whatsapp', `action_executed:${type}`, 'ok', `${maskPhone(to)} -> ${messageId}`);
      return executed;
    } catch (err) {
      const code = err instanceof IntegrationHttpError ? err.code : 'ACTION_EXECUTION_FAILED';
      const message = err instanceof Error ? err.message : 'Falha ao enviar mensagem oficial.';
      await this.rt.store.updateAction({
        ...action,
        status: 'failed',
        decidedAt: nowIso,
        executedAt: new Date(this.rt.nowFn()).toISOString(),
        error: `${code}: ${message}`.slice(0, 400),
      });
      await this.rt.audit(action.accountId, 'whatsapp', `action_failed:${type}`, 'error', code);
      throw err;
    }
  }

  async conversationToTask(accountId: string, rawPhone: string, body: Record<string, unknown> = {}) {
    const phone = normalizeWhatsAppPhone(rawPhone);
    if (!phone) throw new IntegrationHttpError({ message: 'Telefone inválido.', status: 400, code: 'WHATSAPP_INVALID_PHONE' });
    const contact = (await this.rt.store.listItems(accountId, 'whatsapp', { types: ['wa_contact'], externalIds: [phone], limit: 1 }))[0];
    if (!contact) throw new IntegrationHttpError({ message: 'Contato não encontrado. Necessário haver conversa recebida ou contato autorizado.', status: 404, code: 'WHATSAPP_CONTACT_NOT_FOUND' });
    const messages = (await this.rt.store.listItems(accountId, 'whatsapp', { types: ['wa_message'], limit: 300 }))
      .filter((i) => (i.payload.from === phone || i.payload.to === phone))
      .sort((a, b) => String(b.payload.timestampIso || b.payload.createdAt || '').localeCompare(String(a.payload.timestampIso || a.payload.createdAt || '')));
    const lastMessage = messages[0]?.payload;
    const now = new Date(this.rt.nowFn()).toISOString();
    const name = String(contact.payload.name || `Contato ${maskPhone(phone)}`);
    const missionExternalId = `wa:${phone}`;
    const existingMission = (await this.rt.store.listItems(accountId, 'whatsapp', { types: ['mission'], externalIds: [missionExternalId], limit: 1 }))[0];
    const mutation = await this.rt.businessAccessor.mutate(accountId, (state) => {
      let lead = typeof body.leadId === 'string' && body.leadId.trim()
        ? state.leads.find((l) => l.accountId === accountId && l.id === body.leadId)
        : undefined;
      if (!lead) lead = state.leads.find((l) => l.accountId === accountId && l.sourceIntegration === 'whatsapp' && l.sourceExternalId === phone);
      const actionText = `Acompanhar conversa WhatsApp: ${name}`.slice(0, 160);
      if (lead) {
        lead.nextAction = actionText;
        lead.lastFollowUpAt = now;
        lead.sourceIntegration = 'whatsapp';
        lead.sourceExternalId = phone;
        lead.updatedAt = now;
        return { lead: { ...lead }, created: false };
      }
      if (body.createLead === false) return { lead: null, created: false };
      const createdLead = {
        id: `lead_${crypto.randomBytes(8).toString('hex')}`,
        accountId,
        name: name.slice(0, 100),
        company: undefined,
        segment: 'whatsapp',
        origin: 'whatsapp_cloud_api',
        stage: 'lead' as const,
        priority: 'medium' as const,
        estimatedValueCents: 0,
        currency: 'BRL' as const,
        nextAction: actionText,
        sourceIntegration: 'whatsapp' as const,
        sourceExternalId: phone,
        sourceUrl: undefined,
        lastFollowUpAt: now,
        createdAt: now,
        updatedAt: now,
      };
      state.leads.push(createdLead);
      return { lead: { ...createdLead }, created: true };
    });
    const lead = mutation.result.lead;
    if (lead) {
      const payload = { ...contact.payload, leadId: lead.id, updatedAt: now };
      await this.rt.store.upsertItems([{ ...contact, payload, fetchedAt: now }]);
    }
    if (existingMission && body.refresh !== true) {
      return { ok: true, deduplicated: true, mission: existingMission, lead, leadCreated: mutation.result.created, note: 'Já existe missão de acompanhamento para este contato.' };
    }
    const mission: IntegrationItem = {
      accountId,
      provider: 'whatsapp',
      itemType: 'mission',
      externalId: missionExternalId,
      payload: {
        id: missionExternalId,
        title: `Acompanhar conversa WhatsApp: ${name}`.slice(0, 240),
        notes: typeof body.note === 'string' ? safeText(body.note, 500) : '',
        sourceProvider: 'whatsapp',
        sourceId: phone,
        sourceUrl: null,
        status: 'open',
        priority: body.priority === 'high' || body.priority === 'low' ? body.priority : 'medium',
        contactPhoneMasked: maskPhone(phone),
        contactName: name,
        businessLeadId: lead ? lead.id : null,
        lastMessageExcerpt: lastMessage ? safeText(lastMessage.text, 300) : null,
        devTaskId: null,
        calendarEventId: null,
        calendarId: null,
        createdAt: existingMission?.payload.createdAt || now,
        updatedAt: now,
        untrustedExternalContent: true,
      },
      fetchedAt: now,
    };
    await this.rt.store.upsertItems([mission]);
    await this.rt.audit(accountId, 'whatsapp', 'conversation_to_task', 'ok', maskPhone(phone));
    return {
      ok: true,
      deduplicated: false,
      mission,
      lead,
      leadCreated: mutation.result.created,
      note: 'Tarefa de acompanhamento criada e vinculada ao workspace Negócios.',
    };
  }
}
