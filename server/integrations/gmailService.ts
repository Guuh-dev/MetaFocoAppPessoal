import crypto from 'node:crypto';
import {
  GMAIL_DRAFT_SCOPES,
  GMAIL_MANAGE_SCOPES,
  GMAIL_READ_SCOPES,
  GMAIL_SEND_SCOPES,
  INTEGRATION_LIMITS,
  envValue,
} from './catalog.ts';
import type {
  IntegrationAction,
  IntegrationConnection,
  IntegrationItem,
  IntegrationOverview,
} from './engineTypes.ts';
import { IntegrationHttpError } from './httpClient.ts';
import type { IntegrationRuntime } from './integrationContext.ts';

const GMAIL_HOSTS = ['gmail.googleapis.com'];
const GMAIL_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

function safeText(value: unknown, max = 500): string {
  return String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').slice(0, max);
}

function header(headers: Array<{ name?: string; value?: string }> | undefined, name: string): string {
  const target = name.toLowerCase();
  const found = (headers || []).find((h) => String(h.name || '').toLowerCase() === target);
  return safeText(found?.value || '', 2000);
}

function parseAddress(raw: string): { name: string; email: string } | null {
  const text = safeText(raw, 300).trim();
  const angled = /^(.*?)<([^<>\s@]+@[^<>\s@]+\.[^<>\s@]+)>$/.exec(text);
  if (angled) {
    const email = angled[2].trim().toLowerCase();
    const name = angled[1].trim().replace(/^["']|["']$/g, '').slice(0, 100);
    return { name: name || email.split('@')[0], email };
  }
  const email = text.toLowerCase();
  if (/^[^@\s<>,;]+@[^@\s<>,;]+\.[^@\s<>,;]+$/.test(email)) {
    return { name: email.split('@')[0], email };
  }
  return null;
}

function validateEmail(raw: unknown): string {
  const value = safeText(raw, 300).trim();
  const parsed = parseAddress(value);
  if (!parsed) throw new IntegrationHttpError({ message: 'Endereço de e-mail inválido.', status: 400, code: 'INVALID_EMAIL' });
  return parsed.email;
}

function validateOptionalSubject(raw: unknown): string {
  return safeText(raw ?? '', 300).replace(/[\r\n]+/g, ' ').trim();
}

function escapeHtmlToText(html: string): string {
  return html
    .replace(/<\s*(script|style)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, ' ')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*\/\s*(p|div|li|tr|h[1-6])\s*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function decodeBase64UrlText(data: string): string {
  try {
    return Buffer.from(data, 'base64url').toString('utf8');
  } catch {
    return '';
  }
}

function extractPartText(part: Record<string, unknown> | undefined, out: { plain: string[]; html: string[] }): void {
  if (!part || typeof part !== 'object') return;
  const mimeType = String(part.mimeType || '').toLowerCase();
  const body = part.body && typeof part.body === 'object' ? (part.body as Record<string, unknown>) : undefined;
  if (body && typeof body.data === 'string' && body.data) {
    const text = decodeBase64UrlText(body.data);
    if (mimeType === 'text/plain') out.plain.push(text);
    else if (mimeType === 'text/html') out.html.push(text);
  }
  if (Array.isArray(part.parts)) {
    for (const child of part.parts) extractPartText(child as Record<string, unknown>, out);
  }
}

function buildRawMime(params: {
  to: string;
  subject: string;
  body: string;
  inReplyTo?: string;
  references?: string;
  messageId?: string;
}): string {
  const to = validateEmail(params.to);
  const subject = validateOptionalSubject(params.subject);
  const body = String(params.body || '').slice(0, 50_000);
  const encodeHeader = (value: string) => `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`;
  const bodyBase64 = Buffer.from(body, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
  const lines = [
    `To: ${to}`,
    `Subject: ${encodeHeader(subject || '(sem assunto)')}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
  ];
  const cleanId = (value: string | undefined) => (value || '').replace(/[\r\n<>]/g, '').trim();
  if (params.inReplyTo) lines.push(`In-Reply-To: <${cleanId(params.inReplyTo)}>`);
  if (params.references) {
    const refs = params.references
      .split(/\s+/)
      .map((r) => cleanId(r))
      .filter(Boolean)
      .slice(0, 20)
      .map((r) => `<${r}>`)
      .join(' ');
    if (refs) lines.push(`References: ${refs}`);
  }
  const msgId = cleanId(params.messageId) || `${crypto.randomUUID()}@meta-foco.invalid`;
  lines.push(`Message-ID: <${msgId}>`);
  lines.push('', bodyBase64);
  return Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url');
}

function hasAnyScope(connection: IntegrationConnection | null | undefined, scopes: string[]): boolean {
  return Boolean(connection && scopes.some((s) => connection.scopes.includes(s)));
}

function hasScope(connection: IntegrationConnection | null | undefined, scope: string): boolean {
  return Boolean(connection && connection.scopes.includes(scope));
}

function publicMessage(payload: Record<string, unknown>): Record<string, unknown> {
  return {
    id: payload.id,
    threadId: payload.threadId,
    from: payload.from,
    to: payload.to,
    subject: payload.subject,
    date: payload.date,
    dateIso: payload.dateIso,
    snippet: payload.snippet,
    unread: Boolean(payload.unread),
    important: Boolean(payload.important),
    starred: Boolean(payload.starred),
    labelIds: payload.labelIds,
    hasAttachment: Boolean(payload.hasAttachment),
    sent: Boolean(payload.sent),
    fetchedAt: payload.fetchedAt,
    untrustedExternalContent: true,
  };
}

export class GmailIntegrationService {
  constructor(private readonly rt: IntegrationRuntime) {}

  private async api<T>(
    accountId: string,
    path: string,
    options: { method?: string; body?: unknown; requiredScopes?: string[]; acceptedStatuses?: number[]; usage?: { calls?: number; units?: number } } = {},
  ) {
    const { token } = await this.rt.getGoogleAccessToken(accountId, 'gmail', options.requiredScopes);
    try {
      return await this.rt.http.request<T>({
        accountId,
        provider: 'gmail',
        url: `${GMAIL_BASE}${path}`,
        init: {
          method: options.method || 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
            ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          },
          body: options.body === undefined ? undefined : JSON.stringify(options.body),
        },
        allowedHosts: GMAIL_HOSTS,
        acceptedStatuses: options.acceptedStatuses,
        maxAttempts: options.method === 'POST' ? 1 : undefined,
        timeoutMs: 15_000,
        usage: options.usage,
      });
    } catch (err) {
      if (err instanceof IntegrationHttpError && (err.upstreamStatus === 401 || err.upstreamStatus === 403)) {
        if (err.code === 'RATE_LIMITED') throw err;
        throw new IntegrationHttpError({
          message: 'Permissão do Gmail ausente, expirada ou insuficiente para esta operação. Reconecte o nível necessário.',
          status: 403,
          code: 'GMAIL_SCOPE_OR_AUTH_REQUIRED',
        });
      }
      throw err;
    }
  }

  async getOverview(accountId: string): Promise<Partial<IntegrationOverview>> {
    const conn = await this.rt.store.getConnection(accountId, 'gmail');
    const items = await this.rt.store.listItems(accountId, 'gmail', { limit: 500 });
    const pending = await this.rt.store.listActions(accountId, { provider: 'gmail', status: 'pending_approval', limit: 50 });
    const messages = items.filter((i) => i.itemType === 'gmail_message');
    const missing = envValue(this.rt.env, 'GOOGLE_OAUTH_CLIENT_ID') || envValue(this.rt.env, 'GOOGLE_CLIENT_ID')
      ? envValue(this.rt.env, 'GOOGLE_OAUTH_CLIENT_SECRET')
        ? []
        : ['GOOGLE_OAUTH_CLIENT_SECRET']
      : ['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET'];
    const read = hasAnyScope(conn, GMAIL_READ_SCOPES) || hasScope(conn, GMAIL_MANAGE_SCOPES[1]);
    const draft = hasScope(conn, GMAIL_DRAFT_SCOPES[1]) || hasScope(conn, GMAIL_MANAGE_SCOPES[1]);
    const send = hasScope(conn, GMAIL_SEND_SCOPES[2]);
    const modify = hasScope(conn, GMAIL_MANAGE_SCOPES[1]);
    return {
      configured: missing.length === 0,
      connected: conn?.status === 'connected',
      status: conn?.status === 'error' ? 'error' : conn?.status === 'connected' ? 'connected' : missing.length > 0 ? 'blocked' : 'needs_auth',
      missingConfig: missing,
      externalAccountLabel: conn?.externalAccountLabel,
      scopes: read && draft && send ? GMAIL_SEND_SCOPES : read ? GMAIL_READ_SCOPES : [],
      lastSyncAt: conn?.lastSyncAt,
      lastError: conn?.lastError,
      lastErrorCode: conn?.lastErrorCode,
      pendingActions: pending.length,
      counts: {
        cachedMessages: messages.length,
        unread: messages.filter((m) => m.payload.unread === true).length,
        labels: items.filter((i) => i.itemType === 'gmail_label').length,
      },
      settingsSummary: {
        permissions: {
          read,
          draft,
          send,
          modify,
          explicitSendRequiresApproval: true,
          autonomy: 'Nenhum envio autônomo; envio exige aprovação explícita e escopo gmail.send.',
        },
        mode: 'inbox_bounded_no_full_import',
      },
    };
  }

  private async fetchMessageMetadata(accountId: string, messageId: string, requiredScopes: string[] = GMAIL_READ_SCOPES): Promise<Record<string, unknown>> {
    const id = safeText(messageId, 200).trim();
    if (!id) throw new IntegrationHttpError({ message: 'messageId inválido.', status: 400, code: 'INVALID_MESSAGE_ID' });
    const res = await this.api<Record<string, unknown>>(
      accountId,
      `/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=Message-ID&metadataHeaders=References&metadataHeaders=In-Reply-To&metadataHeaders=List-Unsubscribe`,
      { requiredScopes, usage: { calls: 1, units: 20 } },
    );
    const raw = res.data || {};
    const payload = raw.payload && typeof raw.payload === 'object' ? (raw.payload as Record<string, unknown>) : {};
    const headers = Array.isArray(payload.headers) ? (payload.headers as Array<{ name?: string; value?: string }>) : [];
    const labelIds = Array.isArray(raw.labelIds) ? raw.labelIds.map(String) : [];
    const internalMs = Number(raw.internalDate);
    const dateIso = Number.isFinite(internalMs) && internalMs > 0 ? new Date(internalMs).toISOString() : undefined;
    const from = header(headers, 'From') || 'Remetente desconhecido';
    const to = header(headers, 'To');
    const subject = header(headers, 'Subject') || '(Sem assunto)';
    return {
      id: safeText(raw.id || id, 200),
      threadId: safeText(raw.threadId, 200),
      from,
      to,
      cc: header(headers, 'Cc'),
      subject,
      date: header(headers, 'Date') || dateIso || '',
      dateIso: dateIso || header(headers, 'Date'),
      snippet: safeText(raw.snippet, 500),
      unread: labelIds.includes('UNREAD'),
      important: labelIds.includes('IMPORTANT'),
      starred: labelIds.includes('STARRED'),
      labelIds,
      hasAttachment: Boolean(raw.payload && Array.isArray((raw.payload as Record<string, unknown>).parts) && ((raw.payload as Record<string, unknown>).parts as unknown[]).some((p) => {
        const obj = p as Record<string, unknown>;
        return Boolean(obj.filename) || String(obj.mimeType || '').startsWith('multipart/') === false;
      })),
      messageIdHeader: header(headers, 'Message-ID'),
      referencesHeader: header(headers, 'References'),
      inReplyToHeader: header(headers, 'In-Reply-To'),
      listUnsubscribe: header(headers, 'List-Unsubscribe'),
      sizeEstimate: Number(raw.sizeEstimate ?? 0),
      internalDateMs: Number.isFinite(internalMs) ? internalMs : undefined,
      untrustedExternalContent: true,
    };
  }

  private async mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
    const results: R[] = new Array(items.length);
    let next = 0;
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const idx = next;
        next += 1;
        results[idx] = await fn(items[idx]);
      }
    });
    await Promise.all(workers);
    return results;
  }

  async sync(
    accountId: string,
    body: { q?: unknown; unreadOnly?: unknown; maxResults?: unknown; pageToken?: unknown } = {},
  ) {
    const conn = await this.rt.store.getConnection(accountId, 'gmail');
    if (!conn || conn.status !== 'connected') {
      throw new IntegrationHttpError({ message: 'Conecte o Gmail antes de sincronizar.', status: 401, code: 'GMAIL_NOT_CONNECTED' });
    }
    if (!hasAnyScope(conn, GMAIL_READ_SCOPES) && !hasScope(conn, GMAIL_MANAGE_SCOPES[1])) {
      throw new IntegrationHttpError({ message: 'Escopo gmail.readonly não concedido.', status: 403, code: 'GMAIL_READ_SCOPE_REQUIRED' });
    }
    const nowIso = new Date(this.rt.nowFn()).toISOString();
    const rawQuery = typeof body.q === 'string' ? safeText(body.q, 500).trim() : '';
    const unreadOnly = body.unreadOnly === true;
    const maxResults = Math.min(INTEGRATION_LIMITS.GMAIL_MAX_RESULTS, Math.max(1, Number(body.maxResults ?? 15) || 15));
    // Always bounded to the authorized inbox, never a full-mailbox import.
    const query = ['in:inbox', rawQuery, unreadOnly ? 'is:unread' : ''].filter(Boolean).join(' ');
    try {
      const warnings: string[] = [];
      // Labels list (1 unit).
      let labelItems: IntegrationItem[] = [];
      try {
        const labelsRes = await this.api<{ labels?: Array<Record<string, unknown>> }>(accountId, '/labels', {
          requiredScopes: [GMAIL_READ_SCOPES[0]],
          usage: { calls: 1, units: 1 },
        });
        labelItems = (labelsRes.data?.labels || []).map((l) => ({
          accountId,
          provider: 'gmail' as const,
          itemType: 'gmail_label',
          externalId: safeText(l.id, 200),
          payload: {
            id: safeText(l.id, 200),
            name: safeText(l.name, 120),
            type: safeText(l.type, 20),
            messageListVisibility: safeText(l.messageListVisibility, 40),
            labelListVisibility: safeText(l.labelListVisibility, 40),
            messagesTotal: Number(l.messagesTotal ?? 0),
            messagesUnread: Number(l.messagesUnread ?? 0),
            untrustedExternalContent: true,
          },
          fetchedAt: nowIso,
        })).filter((i) => Boolean(i.externalId));
        if (labelItems.length > 0) await this.rt.store.upsertItems(labelItems);
      } catch (err) {
        warnings.push(err instanceof IntegrationHttpError && err.code === 'GMAIL_SCOPE_OR_AUTH_REQUIRED'
          ? 'Não foi possível listar labels com os escopos atuais.'
          : 'Falha ao listar labels do Gmail.');
      }

      const listRes = await this.api<{ messages?: Array<{ id?: string; threadId?: string }>; nextPageToken?: string; resultSizeEstimate?: number }>(
        accountId,
        `/messages?maxResults=${maxResults}&q=${encodeURIComponent(query)}${typeof body.pageToken === 'string' && body.pageToken ? `&pageToken=${encodeURIComponent(body.pageToken)}` : ''}`,
        { requiredScopes: [GMAIL_READ_SCOPES[0]], usage: { calls: 1, units: 5 } },
      );
      const refs = (listRes.data?.messages || []).filter((m) => typeof m.id === 'string' && m.id).slice(0, maxResults);
      const fetched = await this.mapLimit(refs, 4, async (ref) => {
        try {
          const meta = await this.fetchMessageMetadata(accountId, String(ref.id));
          return { ...meta, fetchedAt: nowIso } as Record<string, unknown>;
        } catch {
          warnings.push('Uma mensagem não pôde ser lida (permissão ou removida).');
          return null;
        }
      });
      const messages = fetched.filter((m): m is Record<string, unknown> => Boolean(m));
      const items: IntegrationItem[] = messages.map((m) => ({
        accountId,
        provider: 'gmail',
        itemType: 'gmail_message',
        externalId: String(m.id),
        payload: m,
        sourceUpdatedAt: typeof m.dateIso === 'string' && !Number.isNaN(Date.parse(m.dateIso)) ? new Date(String(m.dateIso)).toISOString() : nowIso,
        fetchedAt: nowIso,
      }));
      if (items.length > 0) await this.rt.store.upsertItems(items);

      // Retention: prune cached message metadata older than 30 days or beyond the 300 newest.
      const cached = await this.rt.store.listItems(accountId, 'gmail', { types: ['gmail_message'], limit: 500 });
      const cutoff = this.rt.nowFn() - 30 * 24 * 3600_000;
      const sorted = cached.sort((a, b) => String(b.payload.dateIso || b.fetchedAt).localeCompare(String(a.payload.dateIso || a.fetchedAt)));
      for (let i = 0; i < sorted.length; i += 1) {
        const item = sorted[i];
        const ts = Date.parse(String(item.payload.dateIso || item.fetchedAt));
        if (i >= 300 || (Number.isFinite(ts) && ts < cutoff)) {
          await this.rt.store.deleteItem(accountId, 'gmail', 'gmail_message', item.externalId);
        }
      }

      const latest = await this.rt.store.getConnection(accountId, 'gmail');
      await this.rt.store.saveConnection({
        ...(latest || conn),
        status: 'connected',
        lastSyncAt: nowIso,
        lastError: undefined,
        lastErrorCode: undefined,
        updatedAt: nowIso,
      });
      await this.rt.audit(accountId, 'gmail', 'sync', 'ok', `${messages.length} mensagem(ns) de metadados; consulta limitada à inbox`);
      return {
        ok: true,
        provider: 'gmail' as const,
        query,
        syncedAt: nowIso,
        messages: messages.map(publicMessage),
        nextPageToken: listRes.data?.nextPageToken,
        labels: labelItems.map((i) => i.payload),
        warnings,
        scopeNotice: 'Somente metadados da inbox autorizada; corpos completos não são persistidos.',
      };
    } catch (err) {
      const code = err instanceof IntegrationHttpError ? err.code : 'GMAIL_SYNC_FAILED';
      const message = err instanceof Error ? err.message : 'Falha ao sincronizar Gmail.';
      const latest = await this.rt.store.getConnection(accountId, 'gmail');
      if (latest) {
        await this.rt.store.saveConnection({ ...latest, status: 'error', lastError: message.slice(0, 300), lastErrorCode: code, updatedAt: nowIso });
      }
      await this.rt.audit(accountId, 'gmail', 'sync', 'error', code);
      throw err;
    }
  }

  async listCachedMessages(accountId: string, filter: { q?: string; unreadOnly?: boolean; limit?: number } = {}) {
    const conn = await this.rt.store.getConnection(accountId, 'gmail');
    const items = await this.rt.store.listItems(accountId, 'gmail', { types: ['gmail_message'], limit: 300 });
    const q = (filter.q || '').trim().toLowerCase();
    const messages = items
      .filter((i) => !filter.unreadOnly || i.payload.unread === true)
      .filter((i) => {
        if (!q) return true;
        return [i.payload.from, i.payload.subject, i.payload.snippet, i.payload.to]
          .some((v) => String(v || '').toLowerCase().includes(q));
      })
      .sort((a, b) => String(b.payload.dateIso || b.fetchedAt).localeCompare(String(a.payload.dateIso || a.fetchedAt)))
      .slice(0, Math.min(100, filter.limit ?? 50))
      .map((i) => publicMessage(i.payload));
    const labels = (await this.rt.store.listItems(accountId, 'gmail', { types: ['gmail_label'], limit: 100 })).map((i) => i.payload);
    return {
      ok: true,
      connected: conn?.status === 'connected',
      lastSyncAt: conn?.lastSyncAt,
      messages,
      labels,
      cachedOnly: true,
      note: 'Lista do cache local; use a busca para consultar o Gmail ao vivo.',
    };
  }

  async getThread(accountId: string, threadIdInput: unknown) {
    const threadId = safeText(threadIdInput, 200).trim();
    if (!threadId) throw new IntegrationHttpError({ message: 'threadId inválido.', status: 400, code: 'INVALID_THREAD_ID' });
    const res = await this.api<{ id?: string; messages?: Array<Record<string, unknown>> }>(
      accountId,
      `/threads/${encodeURIComponent(threadId)}?format=full`,
      { requiredScopes: [GMAIL_READ_SCOPES[0]], usage: { calls: 1, units: 120 } },
    );
    const messages = (res.data?.messages || []).slice(0, 20).map((raw) => {
      const payload = raw.payload && typeof raw.payload === 'object' ? (raw.payload as Record<string, unknown>) : {};
      const headers = Array.isArray(payload.headers) ? (payload.headers as Array<{ name?: string; value?: string }>) : [];
      const parts: { plain: string[]; html: string[] } = { plain: [], html: [] };
      extractPartText(payload, parts);
      const plain = parts.plain.join('\n').trim();
      const bodyText = safeText(plain || escapeHtmlToText(parts.html.join('\n')), 20_000);
      const internalMs = Number(raw.internalDate);
      const dateIso = Number.isFinite(internalMs) && internalMs > 0 ? new Date(internalMs).toISOString() : header(headers, 'Date');
      const labelIds = Array.isArray(raw.labelIds) ? raw.labelIds.map(String) : [];
      return {
        id: safeText(raw.id, 200),
        threadId: safeText(res.data?.id || threadId, 200),
        from: header(headers, 'From'),
        to: header(headers, 'To'),
        cc: header(headers, 'Cc'),
        subject: header(headers, 'Subject') || '(Sem assunto)',
        date: header(headers, 'Date') || dateIso,
        dateIso,
        snippet: safeText(raw.snippet, 500),
        bodyText,
        unread: labelIds.includes('UNREAD'),
        labelIds,
        messageIdHeader: header(headers, 'Message-ID'),
        referencesHeader: header(headers, 'References'),
        untrustedExternalContent: true,
      };
    });
    return { ok: true, threadId, messages, persisted: false, note: 'Corpo buscado ao vivo e não persistido no cache do servidor.' };
  }

  private async resolveReplyContext(accountId: string, payload: Record<string, unknown>, requiredScopes: string[]) {
    let original: Record<string, unknown> | null = null;
    if (payload.messageId) {
      original = await this.fetchMessageMetadata(accountId, String(payload.messageId), requiredScopes);
    }
    const parsedFrom = original ? parseAddress(String(original.from || '')) : null;
    const to = payload.to ? validateEmail(payload.to) : parsedFrom?.email;
    if (!to) throw new IntegrationHttpError({ message: 'to é obrigatório (ou informe messageId original).', status: 400, code: 'GMAIL_TO_REQUIRED' });
    let subject = validateOptionalSubject(payload.subject);
    const originalSubject = original ? String(original.subject || '') : '';
    if (!subject) {
      subject = originalSubject
        ? (/^re:/i.test(originalSubject) ? originalSubject : `Re: ${originalSubject}`)
        : '(sem assunto)';
    }
    const body = safeText(payload.body ?? '', 50_000);
    if (!body.trim()) throw new IntegrationHttpError({ message: 'body não pode ser vazio.', status: 400, code: 'GMAIL_BODY_REQUIRED' });
    return {
      to,
      subject,
      body,
      threadId: original?.threadId ? String(original.threadId) : (payload.threadId ? safeText(payload.threadId, 200) : undefined),
      inReplyTo: original?.messageIdHeader ? String(original.messageIdHeader) : undefined,
      references: original ? [original.referencesHeader, original.messageIdHeader].filter(Boolean).join(' ') : undefined,
      original,
    };
  }

  async createAction(accountId: string, body: Record<string, unknown>): Promise<{ ok: true; action: IntegrationAction; deduplicated: boolean }> {
    const conn = await this.rt.store.getConnection(accountId, 'gmail');
    if (!conn || conn.status !== 'connected') {
      throw new IntegrationHttpError({ message: 'Conecte o Gmail antes de propor ações.', status: 401, code: 'GMAIL_NOT_CONNECTED' });
    }
    const actionType = String(body.type || '');
    const payload = body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
      ? (body.payload as Record<string, unknown>)
      : {};
    const idempotencyKey = typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
      ? body.idempotencyKey.trim().slice(0, 160)
      : `gmail_${crypto.randomBytes(12).toString('hex')}`;
    const now = this.rt.nowFn();
    const nowIso = new Date(now).toISOString();
    let request: Record<string, unknown> = { ...payload };
    let preview: Record<string, unknown>;
    let targetKey: string | undefined;

    if (actionType === 'create_draft' || actionType === 'send_reply' || actionType === 'send_message') {
      const canDraft = hasScope(conn, GMAIL_DRAFT_SCOPES[1]) || hasScope(conn, GMAIL_MANAGE_SCOPES[1]);
      const canSend = hasScope(conn, GMAIL_SEND_SCOPES[2]);
      if (actionType === 'create_draft' && !canDraft) {
        throw new IntegrationHttpError({ message: 'Escopo gmail.compose necessário para criar rascunhos.', status: 403, code: 'GMAIL_DRAFT_SCOPE_REQUIRED' });
      }
      if ((actionType === 'send_reply' || actionType === 'send_message') && !canSend) {
        throw new IntegrationHttpError({
          message: 'Escopo gmail.send não concedido. Conecte o Gmail no nível de envio e aprove explicitamente; nenhum e-mail é enviado sem confirmação.',
          status: 403,
          code: 'GMAIL_SEND_SCOPE_REQUIRED',
        });
      }
      if (actionType === 'send_reply' && !payload.messageId) {
        throw new IntegrationHttpError({ message: 'send_reply exige messageId da mensagem original.', status: 400, code: 'GMAIL_MESSAGE_ID_REQUIRED' });
      }
      const scopes = actionType === 'create_draft' ? GMAIL_DRAFT_SCOPES : GMAIL_SEND_SCOPES;
      const resolved = await this.resolveReplyContext(accountId, payload, scopes);
      request = {
        ...resolved,
        original: undefined,
        messageId: payload.messageId ? safeText(payload.messageId, 200) : undefined,
        inReplyTo: resolved.inReplyTo,
        references: resolved.references,
        threadId: resolved.threadId,
      };
      targetKey = resolved.threadId || resolved.to;
      preview = {
        action: actionType === 'create_draft' ? 'Criar rascunho no Gmail (requer aprovação)' : 'Enviar e-mail (requer aprovação explícita)',
        to: resolved.to,
        subject: resolved.subject,
        bodyPreview: resolved.body.slice(0, 300),
        bodyChars: resolved.body.length,
        threadId: resolved.threadId || null,
        inReplyTo: resolved.inReplyTo || null,
        requiresConfirmation: true,
        externalEffect: actionType === 'create_draft' ? 'gmail.users.drafts.create' : 'gmail.users.messages.send',
        reply: actionType === 'send_reply',
        note: 'Nenhum envio ocorre na criação da proposta.',
      };
    } else if (actionType === 'modify_message') {
      if (!hasScope(conn, GMAIL_MANAGE_SCOPES[1])) {
        throw new IntegrationHttpError({
          message: 'Escopo gmail.modify necessário para arquivar/marcar mensagens. Conecte o nível de gerenciamento explicitamente.',
          status: 403,
          code: 'GMAIL_MODIFY_SCOPE_REQUIRED',
        });
      }
      const messageId = safeText(payload.messageId, 200).trim();
      const op = String(payload.operation || '');
      const allowedOps = new Set(['archive', 'mark_read', 'mark_unread', 'star', 'unstar']);
      if (!messageId || !allowedOps.has(op)) {
        throw new IntegrationHttpError({ message: 'messageId e operation (archive|mark_read|mark_unread|star|unstar) são obrigatórios.', status: 400, code: 'GMAIL_MODIFY_INVALID' });
      }
      request = { messageId, operation: op };
      targetKey = messageId;
      preview = {
        action: `Modificar mensagem (${op}) — requer aprovação`,
        messageId,
        operation: op,
        requiresConfirmation: true,
        externalEffect: 'gmail.users.messages.modify',
      };
    } else {
      throw new IntegrationHttpError({
        message: 'type deve ser create_draft, send_reply, send_message ou modify_message.',
        status: 400,
        code: 'INVALID_ACTION_TYPE',
      });
    }

    const action: IntegrationAction = {
      id: `gmailact_${crypto.randomBytes(9).toString('hex')}`,
      accountId,
      provider: 'gmail',
      actionType,
      targetKey,
      idempotencyKey,
      status: 'pending_approval',
      request,
      preview,
      createdAt: nowIso,
      expiresAt: new Date(now + 7 * 24 * 3600_000).toISOString(),
    };
    const stored = await this.rt.store.createAction(action);
    await this.rt.audit(accountId, 'gmail', `action_proposed:${actionType}`, stored.deduplicated ? 'deduplicated' : 'ok', stored.action.id);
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
      throw new IntegrationHttpError({ message: 'Ação expirada.', status: 410, code: 'ACTION_EXPIRED' });
    }
    await this.rt.store.updateAction({ ...action, status: 'approved', decidedAt: nowIso });
    try {
      const req = action.request;
      let result: Record<string, unknown>;
      if (action.actionType === 'create_draft') {
        const raw = buildRawMime({
          to: String(req.to),
          subject: String(req.subject),
          body: String(req.body),
          inReplyTo: req.inReplyTo ? String(req.inReplyTo) : undefined,
          references: req.references ? String(req.references) : undefined,
        });
        const res = await this.api<{ id?: string; message?: { id?: string; threadId?: string } }>(action.accountId, '/drafts', {
          method: 'POST',
          body: { message: { raw, ...(req.threadId ? { threadId: String(req.threadId) } : {}) } },
          requiredScopes: GMAIL_DRAFT_SCOPES,
          usage: { calls: 1, units: 10 },
        });
        result = {
          draftId: res.data?.id || null,
          messageId: res.data?.message?.id || null,
          threadId: res.data?.message?.threadId || req.threadId || null,
          to: req.to,
          subject: req.subject,
        };
      } else if (action.actionType === 'send_reply' || action.actionType === 'send_message') {
        const raw = buildRawMime({
          to: String(req.to),
          subject: String(req.subject),
          body: String(req.body),
          inReplyTo: req.inReplyTo ? String(req.inReplyTo) : undefined,
          references: req.references ? String(req.references) : undefined,
        });
        const res = await this.api<{ id?: string; threadId?: string; labelIds?: string[] }>(action.accountId, '/messages/send', {
          method: 'POST',
          body: { raw, ...(req.threadId ? { threadId: String(req.threadId) } : {}) },
          requiredScopes: [GMAIL_SEND_SCOPES[2]],
          usage: { calls: 1, units: 100 },
        });
        result = {
          messageId: res.data?.id || null,
          threadId: res.data?.threadId || req.threadId || null,
          labelIds: res.data?.labelIds || [],
          to: req.to,
          subject: req.subject,
          sent: true,
        };
        if (res.data?.id) {
          await this.rt.store.upsertItems([{
            accountId: action.accountId,
            provider: 'gmail',
            itemType: 'gmail_message',
            externalId: res.data.id,
            payload: {
              id: res.data.id,
              threadId: res.data.threadId || req.threadId || '',
              from: 'me',
              to: req.to,
              subject: req.subject,
              date: nowIso,
              dateIso: nowIso,
              snippet: String(req.body || '').replace(/\s+/g, ' ').slice(0, 160),
              unread: false,
              important: false,
              starred: false,
              labelIds: res.data.labelIds || ['SENT'],
              sent: true,
              fetchedAt: nowIso,
              untrustedExternalContent: false,
            },
            fetchedAt: nowIso,
          }]);
        }
      } else if (action.actionType === 'modify_message') {
        const op = String(req.operation);
        const map: Record<string, { addLabelIds?: string[]; removeLabelIds?: string[] }> = {
          archive: { removeLabelIds: ['INBOX'] },
          mark_read: { removeLabelIds: ['UNREAD'] },
          mark_unread: { addLabelIds: ['UNREAD'] },
          star: { addLabelIds: ['STARRED'] },
          unstar: { removeLabelIds: ['STARRED'] },
        };
        const modification = map[op];
        if (!modification) throw new IntegrationHttpError({ message: 'Operação inválida.', status: 400, code: 'GMAIL_MODIFY_INVALID' });
        const res = await this.api<{ id?: string; labelIds?: string[] }>(action.accountId, `/messages/${encodeURIComponent(String(req.messageId))}/modify`, {
          method: 'POST',
          body: modification,
          requiredScopes: GMAIL_MANAGE_SCOPES,
          usage: { calls: 1, units: 5 },
        });
        const cached = (await this.rt.store.listItems(action.accountId, 'gmail', { types: ['gmail_message'], externalIds: [String(req.messageId)], limit: 1 }))[0];
        if (cached) {
          const labelIds = Array.isArray(res.data?.labelIds) ? (res.data?.labelIds as string[]) : (cached.payload.labelIds as string[] || []);
          await this.rt.store.upsertItems([{
            ...cached,
            payload: {
              ...cached.payload,
              labelIds,
              unread: labelIds.includes('UNREAD'),
              starred: labelIds.includes('STARRED'),
            },
            fetchedAt: nowIso,
          }]);
        }
        result = { messageId: req.messageId, operation: op, labelIds: res.data?.labelIds || [] };
      } else {
        throw new IntegrationHttpError({ message: 'Tipo de ação desconhecido.', status: 400, code: 'INVALID_ACTION_TYPE' });
      }
      let safeRequest = req;
      if (action.actionType === 'create_draft' || action.actionType === 'send_reply' || action.actionType === 'send_message') {
        const { body: _clearedBody, ...restRequest } = req;
        safeRequest = { ...restRequest, bodyClearedAfterExecution: true, bodyChars: Number(action.preview.bodyChars || 0) };
      }
      const executed: IntegrationAction = {
        ...action,
        request: safeRequest,
        status: 'executed',
        decidedAt: nowIso,
        executedAt: new Date(this.rt.nowFn()).toISOString(),
        result,
      };
      await this.rt.store.updateAction(executed);
      await this.rt.audit(action.accountId, 'gmail', `action_executed:${action.actionType}`, 'ok', String(result.messageId || result.draftId || action.id));
      return executed;
    } catch (err) {
      const code = err instanceof IntegrationHttpError ? err.code : 'ACTION_EXECUTION_FAILED';
      const message = err instanceof Error ? err.message : 'Falha ao executar ação no Gmail.';
      await this.rt.store.updateAction({
        ...action,
        status: 'failed',
        decidedAt: nowIso,
        executedAt: new Date(this.rt.nowFn()).toISOString(),
        error: `${code}: ${message}`.slice(0, 400),
      });
      await this.rt.audit(action.accountId, 'gmail', `action_failed:${action.actionType}`, 'error', code);
      throw err;
    }
  }

  async messageToMission(accountId: string, messageIdInput: unknown, body: { leadId?: unknown; createLead?: unknown; priority?: unknown } = {}) {
    const messageId = safeText(messageIdInput, 200).trim();
    if (!messageId) throw new IntegrationHttpError({ message: 'messageId inválido.', status: 400, code: 'INVALID_MESSAGE_ID' });
    const existingMission = (await this.rt.store.listItems(accountId, 'gmail', { types: ['mission'], externalIds: [`gmail:${messageId}`], limit: 1 }))[0];
    let message = (await this.rt.store.listItems(accountId, 'gmail', { types: ['gmail_message'], externalIds: [messageId], limit: 1 }))[0]?.payload;
    if (!message) {
      message = await this.fetchMessageMetadata(accountId, messageId);
    }
    const from = parseAddress(String(message.from || '')) || { name: 'Contato', email: '' };
    const subject = safeText(message.subject || '(Sem assunto)', 200);
    const now = new Date(this.rt.nowFn()).toISOString();
    const priority = body.priority === 'high' || body.priority === 'low' || body.priority === 'medium' ? body.priority : 'medium';

    let lead: Record<string, unknown> | null = null;
    let leadDeduplicated = false;
    const mutation = await this.rt.businessAccessor.mutate(accountId, (state) => {
      let target = typeof body.leadId === 'string' && body.leadId.trim()
        ? state.leads.find((l) => l.accountId === accountId && l.id === body.leadId)
        : undefined;
      if (!target && from.email) {
        target = state.leads.find((l) => l.accountId === accountId && l.sourceIntegration === 'gmail' && l.sourceExternalId === from.email);
      }
      if (target) {
        leadDeduplicated = true;
        target.nextAction = `Responder e-mail: ${subject}`.slice(0, 160);
        target.lastFollowUpAt = now;
        target.sourceIntegration = 'gmail';
        target.sourceExternalId = from.email || target.sourceExternalId;
        target.updatedAt = now;
        return { ...target };
      }
      if (body.createLead === false) return null;
      const created = {
        id: `lead_${crypto.randomBytes(8).toString('hex')}`,
        accountId,
        name: (from.name || from.email || 'Contato Gmail').slice(0, 100),
        company: from.email ? from.email.split('@')[1] : undefined,
        segment: 'gmail',
        origin: 'gmail',
        stage: 'lead' as const,
        priority: priority as 'high' | 'medium' | 'low',
        estimatedValueCents: 0,
        currency: 'BRL' as const,
        nextAction: `Responder e-mail: ${subject}`.slice(0, 160),
        sourceIntegration: 'gmail' as const,
        sourceExternalId: from.email || undefined,
        sourceUrl: `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(messageId)}`,
        lastFollowUpAt: now,
        createdAt: now,
        updatedAt: now,
      };
      state.leads.push(created);
      return { ...created };
    });
    lead = mutation.result;

    if (existingMission) {
      return { ok: true, deduplicated: true, mission: existingMission, lead, leadDeduplicated };
    }
    const mission: IntegrationItem = {
      accountId,
      provider: 'gmail',
      itemType: 'mission',
      externalId: `gmail:${messageId}`,
      payload: {
        id: `gmail:${messageId}`,
        title: `Responder e-mail: ${subject}`.slice(0, 240),
        notes: safeText(message.snippet, 300),
        sourceProvider: 'gmail',
        sourceId: messageId,
        sourceUrl: `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(messageId)}`,
        status: 'open',
        priority,
        threadId: message.threadId,
        fromEmail: from.email,
        fromName: from.name,
        subject,
        businessLeadId: lead ? String(lead.id) : null,
        devTaskId: null,
        calendarEventId: null,
        calendarId: null,
        createdAt: now,
        updatedAt: now,
        untrustedExternalContent: true,
      },
      fetchedAt: now,
    };
    await this.rt.store.upsertItems([mission]);
    await this.rt.audit(accountId, 'gmail', 'message_to_mission', 'ok', `gmail:${messageId}`);
    return {
      ok: true,
      deduplicated: false,
      mission,
      lead,
      leadDeduplicated,
      note: lead ? 'Missão criada e follow-up vinculado ao workspace Negócios.' : 'Missão criada sem lead (createLead=false ou lead não encontrado).',
    };
  }
}
