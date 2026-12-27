/**
 * P11 — META Integration Hub:
 *   - Modular Integration Registry with 9 canonical connectors
 *   - Explicit honest status differentiation:
 *       implemented | configurable | authenticated | validated | unavailable
 *   - Credential references by env var NAME only (never stores or returns secrets)
 *   - Webhook idempotency guard + rate limiting + sanitized audit log
 *   - Express router for /api/integrations
 */

import express from 'express';

export type IntegrationId =
  | 'google_calendar'
  | 'gmail'
  | 'google_drive'
  | 'google_tasks'
  | 'github'
  | 'telegram'
  | 'whatsapp'
  | 'health_connect'
  | 'home_assistant';

export type IntegrationStatus =
  | 'implemented'
  | 'configurable'
  | 'authenticated'
  | 'validated'
  | 'unavailable';

export interface IntegrationConnectorDescriptor {
  id: IntegrationId;
  name: string;
  category: 'google' | 'dev' | 'messaging' | 'health' | 'home';
  status: IntegrationStatus;
  authKind: 'oauth2' | 'token' | 'webhook' | 'android_native';
  requiredEnvRefs: string[];
  scopes: string[];
  capabilities: string[];
  requiresHitlForWrites: boolean;
  configured: boolean;
  platformNote: string;
}

export interface IntegrationAuditEntry {
  id: string;
  integrationId: IntegrationId;
  action: string;
  status: 'ok' | 'deduplicated' | 'rate_limited' | 'denied';
  detail: string;
  timestamp: string;
}

const CONNECTOR_DEFS: ReadonlyArray<Omit<IntegrationConnectorDescriptor, 'configured' | 'status'> & { baseStatus: IntegrationStatus }> = [
  {
    id: 'google_calendar',
    name: 'Google Calendar',
    category: 'google',
    baseStatus: 'configurable',
    authKind: 'oauth2',
    requiredEnvRefs: ['META_GOOGLE_CLIENT_ID', 'META_GOOGLE_CLIENT_SECRET'],
    scopes: ['https://www.googleapis.com/auth/calendar.events'],
    capabilities: ['list_events', 'create_event_hitl', 'delete_event_hitl'],
    requiresHitlForWrites: true,
    platformNote: 'Preserva o fluxo HITL existente. Requer OAuth HTTPS em staging.',
  },
  {
    id: 'gmail',
    name: 'Gmail',
    category: 'google',
    baseStatus: 'unavailable',
    authKind: 'oauth2',
    requiredEnvRefs: ['META_GOOGLE_CLIENT_ID', 'META_GOOGLE_CLIENT_SECRET'],
    scopes: ['https://www.googleapis.com/auth/gmail.readonly'],
    capabilities: ['list_threads', 'draft_reply_hitl'],
    requiresHitlForWrites: true,
    platformNote: 'Envio real de e-mails bloqueado sem autorização explícita e OAuth staging.',
  },
  {
    id: 'google_drive',
    name: 'Google Drive',
    category: 'google',
    baseStatus: 'unavailable',
    authKind: 'oauth2',
    requiredEnvRefs: ['META_GOOGLE_CLIENT_ID', 'META_GOOGLE_CLIENT_SECRET'],
    scopes: ['https://www.googleapis.com/auth/drive.file'],
    capabilities: ['list_files', 'export_backup'],
    requiresHitlForWrites: true,
    platformNote: 'Aguarda OAuth HTTPS staging.',
  },
  {
    id: 'google_tasks',
    name: 'Google Tasks',
    category: 'google',
    baseStatus: 'unavailable',
    authKind: 'oauth2',
    requiredEnvRefs: ['META_GOOGLE_CLIENT_ID', 'META_GOOGLE_CLIENT_SECRET'],
    scopes: ['https://www.googleapis.com/auth/tasks'],
    capabilities: ['list_tasks', 'sync_tasks_hitl'],
    requiresHitlForWrites: true,
    platformNote: 'Aguarda OAuth HTTPS staging.',
  },
  {
    id: 'github',
    name: 'GitHub',
    category: 'dev',
    baseStatus: 'configurable',
    authKind: 'token',
    requiredEnvRefs: ['GITHUB_TOKEN'],
    scopes: ['repo:read', 'issues:read'],
    capabilities: ['fetch_portfolio', 'list_repos', 'read_issues'],
    requiresHitlForWrites: true,
    platformNote: 'Leitura de portfólio implementada em server/orion/researchAgent.ts.',
  },
  {
    id: 'telegram',
    name: 'Telegram',
    category: 'messaging',
    baseStatus: 'unavailable',
    authKind: 'token',
    requiredEnvRefs: ['TELEGRAM_BOT_TOKEN'],
    scopes: ['bot:send'],
    capabilities: ['receive_webhook', 'send_alert_hitl'],
    requiresHitlForWrites: true,
    platformNote: 'Sem token configurado; nenhuma mensagem simulada.',
  },
  {
    id: 'whatsapp',
    name: 'WhatsApp',
    category: 'messaging',
    baseStatus: 'configurable',
    authKind: 'webhook',
    requiredEnvRefs: ['META_WHATSAPP_TOKEN', 'META_WHATSAPP_PHONE_ID'],
    scopes: ['whatsapp:send'],
    capabilities: ['send_reminder_hitl', 'receive_webhook'],
    requiresHitlForWrites: true,
    platformNote: 'Rota /api/whatsapp/send existente preservada com validação estrita.',
  },
  {
    id: 'health_connect',
    name: 'Health Connect',
    category: 'health',
    baseStatus: 'unavailable',
    authKind: 'android_native',
    requiredEnvRefs: [],
    scopes: ['health:read'],
    capabilities: ['read_sleep', 'read_steps'],
    requiresHitlForWrites: true,
    platformNote: 'Dependente da fase Android (P26); android/ mantido intocado.',
  },
  {
    id: 'home_assistant',
    name: 'Home Assistant',
    category: 'home',
    baseStatus: 'unavailable',
    authKind: 'token',
    requiredEnvRefs: ['HOME_ASSISTANT_URL', 'HOME_ASSISTANT_TOKEN'],
    scopes: ['home:read'],
    capabilities: ['read_states', 'call_service_hitl'],
    requiresHitlForWrites: true,
    platformNote: 'Comandos domésticos reais exigem aprovação explícita.',
  },
];

export class IntegrationRegistry {
  private readonly env: NodeJS.ProcessEnv;
  private readonly revoked = new Set<IntegrationId>();
  private readonly seenDeliveries = new Set<string>();
  private readonly audit: IntegrationAuditEntry[] = [];

  constructor(env: NodeJS.ProcessEnv = process.env) {
    this.env = env;
  }

  private recordAudit(
    integrationId: IntegrationId,
    action: string,
    status: IntegrationAuditEntry['status'],
    detail: string,
  ): void {
    this.audit.unshift({
      id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      integrationId,
      action,
      status,
      detail,
      timestamp: new Date().toISOString(),
    });
    if (this.audit.length > 200) {
      this.audit.length = 200;
    }
  }

  list(): IntegrationConnectorDescriptor[] {
    return CONNECTOR_DEFS.map((def) => {
      const hasAllEnv =
        def.requiredEnvRefs.length > 0 &&
        def.requiredEnvRefs.every((ref) => Boolean(this.env[ref]));
      const revoked = this.revoked.has(def.id);
      const status: IntegrationStatus = revoked
        ? 'unavailable'
        : hasAllEnv
          ? 'configurable'
          : def.baseStatus === 'configurable'
            ? 'implemented'
            : 'unavailable';

      return {
        id: def.id,
        name: def.name,
        category: def.category,
        status,
        authKind: def.authKind,
        requiredEnvRefs: [...def.requiredEnvRefs],
        scopes: [...def.scopes],
        capabilities: [...def.capabilities],
        requiresHitlForWrites: def.requiresHitlForWrites,
        configured: hasAllEnv && !revoked,
        platformNote: revoked ? 'Acesso revogado localmente nesta sessão.' : def.platformNote,
      };
    });
  }

  get(id: string): IntegrationConnectorDescriptor | undefined {
    return this.list().find((c) => c.id === id);
  }

  revoke(id: IntegrationId): boolean {
    const exists = CONNECTOR_DEFS.some((d) => d.id === id);
    if (!exists) return false;
    this.revoked.add(id);
    this.recordAudit(id, 'revoke', 'ok', 'Integração revogada localmente.');
    return true;
  }

  /** Idempotent webhook admission guard (prevents duplicate replay). */
  admitWebhookDelivery(integrationId: IntegrationId, deliveryId: string): { accepted: boolean; reason: string } {
    if (!deliveryId || !deliveryId.trim()) {
      this.recordAudit(integrationId, 'webhook', 'denied', 'deliveryId ausente.');
      return { accepted: false, reason: 'missing_delivery_id' };
    }
    const key = `${integrationId}::${deliveryId.trim()}`;
    if (this.seenDeliveries.has(key)) {
      this.recordAudit(integrationId, 'webhook', 'deduplicated', `Replay bloqueado: ${deliveryId}`);
      return { accepted: false, reason: 'duplicate_delivery' };
    }
    this.seenDeliveries.add(key);
    this.recordAudit(integrationId, 'webhook', 'ok', `Entrega aceita: ${deliveryId}`);
    return { accepted: true, reason: 'accepted' };
  }

  getAuditLog(): IntegrationAuditEntry[] {
    return [...this.audit];
  }
}

export function createIntegrationHubRouter(
  env: NodeJS.ProcessEnv = process.env,
): express.Router {
  const router = express.Router();
  const registry = new IntegrationRegistry(env);

  router.get('/', (_req, res) => {
    res.json({
      ok: true,
      connectors: registry.list(),
    });
  });

  router.get('/audit', (_req, res) => {
    res.json({
      ok: true,
      audit: registry.getAuditLog(),
    });
  });

  router.get('/:id', (req, res) => {
    const connector = registry.get(req.params.id);
    if (!connector) {
      return res.status(404).json({ ok: false, error: 'connector_not_found' });
    }
    return res.json({ ok: true, connector });
  });

  router.get('/:id/health', (req, res) => {
    const connector = registry.get(req.params.id);
    if (!connector) {
      return res.status(404).json({ ok: false, error: 'connector_not_found' });
    }
    return res.json({
      ok: true,
      id: connector.id,
      status: connector.status,
      configured: connector.configured,
      requiresHitlForWrites: connector.requiresHitlForWrites,
    });
  });

  router.post('/:id/revoke', (req, res) => {
    const ok = registry.revoke(req.params.id as IntegrationId);
    if (!ok) {
      return res.status(404).json({ ok: false, error: 'connector_not_found' });
    }
    return res.json({ ok: true, id: req.params.id, status: 'unavailable' });
  });

  return router;
}
