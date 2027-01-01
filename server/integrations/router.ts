import express from 'express';
import { resolveAuthenticatedAccountId } from '../auth/requestAccount.ts';
import { IntegrationHttpError } from './httpClient.ts';
import { isIntegrationProvider, type IntegrationProvider } from './engineTypes.ts';
import type { IntegrationsEngine } from './engine.ts';
import { buildOrionIntegrationContracts } from './orionContracts.ts';

function errorResponse(res: express.Response, err: unknown): void {
  if (err instanceof IntegrationHttpError) {
    res.status(err.status).json({ ok: false, error: err.message, code: err.code });
    return;
  }
  const message = err instanceof Error ? err.message : 'Erro interno na integração.';
  res.status(500).json({ ok: false, error: message.slice(0, 240), code: 'INTEGRATION_INTERNAL_ERROR' });
}

function wrap(handler: (req: express.Request, res: express.Response) => Promise<unknown>): express.RequestHandler {
  return (req, res) => {
    void Promise.resolve(handler(req, res)).catch((err) => {
      if (!res.headersSent) errorResponse(res, err);
    });
  };
}

function requireProvider(value: unknown): IntegrationProvider {
  if (!isIntegrationProvider(value)) {
    throw new IntegrationHttpError({ message: 'Integração desconhecida.', status: 404, code: 'PROVIDER_NOT_FOUND' });
  }
  return value;
}

export function createIntegrationsRouter(engine: IntegrationsEngine): express.Router {
  const router = express.Router();
  router.use((_req, res, next) => {
    if (!engine.isReady()) {
      res.status(503).json({
        ok: false,
        error: 'Integrações indisponíveis: armazenamento ou cofre de credenciais não inicializado.',
        code: 'INTEGRATIONS_UNAVAILABLE',
      });
      return;
    }
    next();
  });
  const accountOf = (req: express.Request): string => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) throw new IntegrationHttpError({ message: acct.error, status: 403, code: 'ACCOUNT_FORBIDDEN' });
    return acct.accountId;
  };

  router.get('/overview', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.setHeader('Cache-Control', 'no-store');
    res.json(await engine.getOverview(accountId));
  }));

  router.get('/audit', wrap(async (req, res) => {
    const accountId = accountOf(req);
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 60) || 60));
    res.json({ ok: true, audit: await engine.store.listAudit(accountId, limit) });
  }));

  router.get('/actions', wrap(async (req, res) => {
    const accountId = accountOf(req);
    const provider = req.query.provider ? requireProvider(req.query.provider) : undefined;
    const statusInput = typeof req.query.status === 'string' ? req.query.status : undefined;
    const status = statusInput === 'pending_approval' || statusInput === 'executed' || statusInput === 'rejected' || statusInput === 'failed' || statusInput === 'expired' || statusInput === 'approved'
      ? statusInput
      : undefined;
    const actions = await engine.store.listActions(accountId, { provider, status, limit: 100 });
    res.json({ ok: true, actions, note: 'Ações externas ficam pendentes até aprovação explícita do proprietário.' });
  }));

  router.post('/actions/:id/approve', wrap(async (req, res) => {
    const accountId = accountOf(req);
    const confirmed = req.body?.confirm === true || req.body?.confirm === undefined;
    if (req.body?.confirm === false) {
      throw new IntegrationHttpError({ message: 'Aprovação exige confirm=true.', status: 400, code: 'CONFIRMATION_REQUIRED' });
    }
    void confirmed;
    const action = await engine.approveAction(accountId, req.params.id, {
      confirmConflicts: req.body?.confirmConflicts === true,
    });
    res.json({ ok: true, action });
  }));

  router.post('/actions/:id/reject', wrap(async (req, res) => {
    const accountId = accountOf(req);
    const action = await engine.rejectAction(accountId, req.params.id, req.body?.reason);
    res.json({ ok: true, action });
  }));

  router.get('/missions', wrap(async (req, res) => {
    const accountId = accountOf(req);
    const provider = req.query.provider ? requireProvider(req.query.provider) : undefined;
    const providers = provider ? [provider] : (['github', 'gmail', 'whatsapp', 'google_calendar', 'tavily'] as IntegrationProvider[]);
    const missions = [];
    for (const p of providers) {
      const items = await engine.store.listItems(accountId, p, { types: ['mission'], limit: 200 });
      missions.push(...items.map((i) => i.payload));
    }
    missions.sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));
    res.json({ ok: true, missions, count: missions.length });
  }));

  router.patch('/missions', wrap(async (req, res) => {
    const accountId = accountOf(req);
    const provider = requireProvider(req.body?.provider);
    const id = String(req.body?.id || '').trim();
    const status = req.body?.status === 'done' ? 'done' : req.body?.status === 'open' ? 'open' : null;
    if (!id || !status) throw new IntegrationHttpError({ message: 'provider, id e status (open|done) são obrigatórios.', status: 400, code: 'INVALID_MISSION_UPDATE' });
    const item = (await engine.store.listItems(accountId, provider, { types: ['mission'], externalIds: [id], limit: 1 }))[0];
    if (!item) throw new IntegrationHttpError({ message: 'Missão não encontrada.', status: 404, code: 'MISSION_NOT_FOUND' });
    const now = new Date(engine.nowFn()).toISOString();
    const payload = { ...item.payload, status, completedAt: status === 'done' ? now : null, updatedAt: now };
    await engine.store.upsertItems([{ ...item, payload, fetchedAt: now }]);
    await engine.audit(accountId, provider, 'mission_updated', 'ok', `${id} -> ${status}`);
    res.json({ ok: true, mission: payload });
  }));

  router.get('/orion/contracts', wrap(async (req, res) => {
    accountOf(req);
    res.json({ ok: true, orionEnabled: false, contracts: buildOrionIntegrationContracts(), note: 'Contratos apenas para leitura/planejamento; Orion permanece desligado sem provedor autorizado.' });
  }));

  // ── GitHub ────────────────────────────────────────────────────────────────
  router.get('/github/overview', wrap(async (req, res) => {
    const accountId = accountOf(req);
    const data = await engine.github.getOverviewData(accountId);
    res.json({ ...data, ok: true });
  }));
  router.put('/github/repositories', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.github.saveRepositories(accountId, req.body?.repos));
  }));
  router.post('/github/sync', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.github.sync(accountId, { forceFull: req.body?.forceFull === true }));
  }));
  router.get('/github/weekly-summary', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.github.getWeeklySummary(accountId));
  }));
  router.post('/github/links', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.github.linkRepository(accountId, req.body?.repo, req.body?.devProjectId));
  }));
  router.post('/github/issues/to-mission', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.github.issueToMission(accountId, req.body ?? {}));
  }));
  router.get('/github/branches', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.github.listBranches(accountId, req.query.repo, req.query.limit));
  }));
  router.get('/github/search', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.github.searchCodeAndDocs(accountId, {
      query: req.query.q,
      repo: req.query.repo,
      limit: req.query.limit,
    }));
  }));

  // ── Google OAuth (Calendar + Gmail) ───────────────────────────────────────
  router.post('/:provider/oauth/start', wrap(async (req, res) => {
    const accountId = accountOf(req);
    const provider = req.params.provider === 'google_calendar' || req.params.provider === 'gmail' ? req.params.provider : null;
    if (!provider) throw new IntegrationHttpError({ message: 'OAuth disponível para google_calendar e gmail.', status: 404, code: 'PROVIDER_NOT_FOUND' });
    res.json(await engine.startGoogleOAuth(accountId, provider, req.body?.level));
  }));

  // ── Google Calendar ───────────────────────────────────────────────────────
  router.post('/google_calendar/sync', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.calendar.sync(accountId, { forceFull: req.body?.forceFull === true }));
  }));
  router.get('/google_calendar/calendars', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.calendar.getCalendars(accountId));
  }));
  router.put('/google_calendar/calendars', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.calendar.saveCalendars(accountId, req.body?.calendarIds));
  }));
  router.put('/google_calendar/timezone', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.calendar.saveTimeZone(accountId, req.body?.timeZone));
  }));
  router.get('/google_calendar/agenda', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.calendar.agenda(accountId, {
      fromIso: typeof req.query.from === 'string' ? req.query.from : undefined,
      toIso: typeof req.query.to === 'string' ? req.query.to : undefined,
      days: Number(req.query.days ?? 7) || 7,
    }));
  }));
  router.post('/google_calendar/time-blocks/preview', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.calendar.previewTimeBlocks(accountId, req.body ?? {}));
  }));
  router.post('/google_calendar/actions', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.calendar.createAction(accountId, req.body ?? {}));
  }));

  // ── Gmail ─────────────────────────────────────────────────────────────────
  router.post('/gmail/sync', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.gmail.sync(accountId, req.body ?? {}));
  }));
  router.get('/gmail/messages', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.gmail.listCachedMessages(accountId, {
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
      unreadOnly: req.query.unread === '1' || req.query.unread === 'true',
      limit: Number(req.query.limit ?? 50) || 50,
    }));
  }));
  router.get('/gmail/labels', wrap(async (req, res) => {
    const accountId = accountOf(req);
    const data = await engine.gmail.listCachedMessages(accountId, { limit: 1 });
    res.json({ ok: true, labels: data.labels });
  }));
  router.get('/gmail/threads/:threadId', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.gmail.getThread(accountId, req.params.threadId));
  }));
  router.post('/gmail/actions', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.gmail.createAction(accountId, req.body ?? {}));
  }));
  router.post('/gmail/messages/:messageId/to-mission', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.gmail.messageToMission(accountId, req.params.messageId, req.body ?? {}));
  }));

  // ── WhatsApp Cloud API (official only) ───────────────────────────────────
  router.post('/whatsapp/refresh', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.whatsapp.refreshAccount(accountId));
  }));
  router.get('/whatsapp/webhook', (req, res) => {
    const result = engine.whatsapp.verifyWebhookChallenge(req.query as Record<string, unknown>);
    if (!result.ok) {
      res.status(result.status).type('text/plain').send(result.reason || 'forbidden');
      return;
    }
    res.status(200).type('text/plain').send(result.challenge || '');
  });
  router.post('/whatsapp/webhook', wrap(async (req, res) => {
    const rawBody: Buffer = (req as express.Request & { rawBody?: Buffer }).rawBody
      || Buffer.from(typeof (req as unknown as { rawBody?: string }).rawBody === 'string' ? (req as unknown as { rawBody: string }).rawBody : JSON.stringify(req.body ?? {}), 'utf8');
    const result = await engine.whatsapp.receiveWebhook(rawBody, req.get('x-hub-signature-256') || undefined, req.body ?? {});
    res.status(200).json(result);
  }));
  router.get('/whatsapp/contacts', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.whatsapp.listContacts(accountId));
  }));
  router.post('/whatsapp/contacts', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.whatsapp.saveContact(accountId, req.body ?? {}));
  }));
  router.post('/whatsapp/contacts/:phone/revoke', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.whatsapp.revokeContactConsent(accountId, req.params.phone));
  }));
  router.post('/whatsapp/templates/sync', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.whatsapp.syncTemplates(accountId));
  }));
  router.get('/whatsapp/templates', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.whatsapp.listTemplates(accountId));
  }));
  router.post('/whatsapp/actions', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.whatsapp.createAction(accountId, req.body ?? {}));
  }));
  router.post('/whatsapp/conversations/:phone/to-task', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.whatsapp.conversationToTask(accountId, req.params.phone, req.body ?? {}));
  }));
  router.get('/whatsapp/messages', wrap(async (req, res) => {
    const accountId = accountOf(req);
    const items = await engine.store.listItems(accountId, 'whatsapp', { types: ['wa_message'], limit: 200 });
    const contactFilter = typeof req.query.contact === 'string' ? req.query.contact.replace(/\D/g, '') : '';
    const messages = items
      .filter((i) => !contactFilter || i.payload.from === contactFilter || i.payload.to === contactFilter)
      .sort((a, b) => String(b.payload.timestampIso || b.payload.createdAt || b.fetchedAt).localeCompare(String(a.payload.timestampIso || a.payload.createdAt || a.fetchedAt)))
      .slice(0, 100)
      .map((i) => i.payload);
    res.json({ ok: true, messages, note: 'Mensagens recebidas via webhook oficial e enviadas com aprovação; histórico pessoal do WhatsApp não é acessível.' });
  }));

  // ── Tavily ────────────────────────────────────────────────────────────────
  router.post('/tavily/search', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.tavily.search(accountId, req.body ?? {}));
  }));
  router.post('/tavily/extract', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.tavily.extract(accountId, req.body ?? {}));
  }));
  router.post('/tavily/research', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.tavily.research(accountId, req.body ?? {}));
  }));
  router.get('/tavily/budget', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json({ ok: true, budget: await engine.tavily.getBudget(accountId) });
  }));
  router.get('/tavily/history', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.tavily.listHistory(accountId, {
      savedOnly: req.query.saved === '1' || req.query.saved === 'true',
      kind: typeof req.query.kind === 'string' ? req.query.kind : undefined,
      limit: Number(req.query.limit ?? 50) || 50,
    }));
  }));
  router.patch('/tavily/history/:id', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.tavily.updateHistory(accountId, req.params.id, req.body ?? {}));
  }));
  router.get('/tavily/library', wrap(async (req, res) => {
    const accountId = accountOf(req);
    res.json(await engine.tavily.listHistory(accountId, { savedOnly: true, limit: 100 }));
  }));
  router.get('/tavily/library/export', wrap(async (req, res) => {
    const accountId = accountOf(req);
    const format = typeof req.query.format === 'string' ? req.query.format : 'bibtex';
    const ids = typeof req.query.ids === 'string' && req.query.ids.trim()
      ? req.query.ids.split(',').map((s) => s.trim()).filter(Boolean)
      : undefined;
    const exported = await engine.tavily.exportLibrary(accountId, format, ids);
    res.setHeader('Content-Type', exported.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
    res.status(200).send(exported.body);
  }));

  // ── Disconnect / revoke ───────────────────────────────────────────────────
  // Write-only vault credentials for token-based providers: encrypted with INTEGRATION_TOKEN_KEY
  // (AES-256-GCM, AAD accountId:provider); the secret is never returned or audited.
  router.put('/:provider/credentials', wrap(async (req, res) => {
    const accountId = accountOf(req);
    const provider = requireProvider(req.params.provider);
    const result = await engine.saveProviderCredential(accountId, provider, {
      credential: req.body?.credential ?? req.body?.apiKey ?? req.body?.token,
      label: req.body?.label,
    });
    res.json(result);
  }));

  router.post('/:provider/disconnect', wrap(async (req, res) => {
    const accountId = accountOf(req);
    const provider = requireProvider(req.params.provider);
    res.json(await engine.disconnect(accountId, provider));
  }));

  return router;
}
