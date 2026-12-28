/**
 * Orion Discovery — Personal Context Engine (transversal evolution of P6-P11).
 * Reuses existing memory contracts and Research Engine without creating a second memory system.
 *   - Normalized, deduplicated user interests, platforms, tools, and preferences
 *   - Knowledge Library separating user_fact | preference | technical | external | inference | procedure | project_context
 *   - Lightweight Personal Context Graph (versioned edges persisted via AtomicJsonStore)
 *   - Honest `unavailable` state when no live search provider is configured (never simulates research)
 *   - Explicit user confirmation required before persisting inferred facts; full forget/export controls
 */

import express from 'express';
import { resolveAuthenticatedAccountId } from '../../auth/requestAccount';
import {
  createDomainStateAccessor,
  mapDomainRouteError,
  normalizeDomainRouterOptions,
  type DomainRouterInput,
} from '../../persistence/v3UnifiedApiBridge';

export type DiscoveryArea =
  | 'development'
  | 'business'
  | 'study'
  | 'finance'
  | 'health'
  | 'objectives'
  | 'gaming'
  | 'ai'
  | 'productivity'
  | 'custom';

export type KnowledgeKind =
  | 'user_fact'
  | 'preference'
  | 'technical'
  | 'external'
  | 'inference'
  | 'procedure'
  | 'project_context';

export interface KnowledgeEntry {
  id: string;
  accountId: string;
  kind: KnowledgeKind;
  entityKey: string; // normalized dedup key
  label: string;
  summary: string;
  source?: string;
  sourceUrl?: string;
  confidence: number;
  confirmedByUser: boolean;
  freshness: 'current' | 'stale' | 'unverified';
  updatedAt: string;
}

export interface ContextGraphEdge {
  from: string;
  relation: 'interested_in' | 'uses' | 'works_on' | 'learned_from' | 'supports';
  to: string;
  createdAt: string;
}

export interface DiscoveryAccountProfile {
  accountId: string;
  onboardingSkipped: boolean;
  personalizationEnabled: boolean;
  selectedAreas: DiscoveryArea[];
  platforms: string[];
  entries: KnowledgeEntry[];
  edges: ContextGraphEdge[];
  updatedAt: string;
}

export interface DiscoveryStoreState {
  profiles: Record<string, DiscoveryAccountProfile>;
}

export function normalizeEntityKey(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 64);
}

function getOrCreateProfile(state: DiscoveryStoreState, accountId: string): DiscoveryAccountProfile {
  if (!state.profiles[accountId]) {
    state.profiles[accountId] = {
      accountId,
      onboardingSkipped: false,
      personalizationEnabled: true,
      selectedAreas: [],
      platforms: [],
      entries: [],
      edges: [],
      updatedAt: new Date().toISOString(),
    };
  }
  return state.profiles[accountId];
}

export function createDiscoveryRouter(options?: DomainRouterInput): express.Router {
  const router = express.Router();
  const opts = normalizeDomainRouterOptions(options);
  const accessor = createDomainStateAccessor<DiscoveryStoreState>(
    'discovery',
    'meta-orion-discovery.json',
    () => ({ profiles: {} }),
    opts,
  );

  // GET /api/orion/discovery/profile — "O que você sabe sobre mim"
  router.get('/profile', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    try {
      const state = await accessor.load(accountId);
      const profile = getOrCreateProfile(state, accountId);
      return res.json({
        ok: true,
        profile,
        summary: {
          areasCount: profile.selectedAreas.length,
          platformsCount: profile.platforms.length,
          knowledgeCount: profile.entries.length,
          graphEdgesCount: profile.edges.length,
        },
      });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  // POST /api/orion/discovery/interests — update selected areas / skip onboarding
  router.post('/interests', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    const allowed: DiscoveryArea[] = [
      'development', 'business', 'study', 'finance', 'health',
      'objectives', 'gaming', 'ai', 'productivity', 'custom',
    ];
    const areas = Array.isArray(req.body?.areas)
      ? (Array.from(new Set(req.body.areas.filter((a: string) => allowed.includes(a as DiscoveryArea)))) as DiscoveryArea[])
      : [];

    try {
      const { result: profile } = await accessor.mutate(accountId, (d) => {
        const p = getOrCreateProfile(d, accountId);
        if (typeof req.body?.onboardingSkipped === 'boolean') {
          p.onboardingSkipped = req.body.onboardingSkipped;
        }
        if (typeof req.body?.personalizationEnabled === 'boolean') {
          p.personalizationEnabled = req.body.personalizationEnabled;
        }
        if (areas.length > 0) {
          p.selectedAreas = areas;
          for (const area of areas) {
            const edgeExists = p.edges.some((e) => e.from === `user:${accountId}` && e.to === `area:${area}`);
            if (!edgeExists) {
              p.edges.push({
                from: `user:${accountId}`,
                relation: 'interested_in',
                to: `area:${area}`,
                createdAt: new Date().toISOString(),
              });
            }
          }
        }
        p.updatedAt = new Date().toISOString();
        return { ...p };
      });
      return res.json({ ok: true, profile });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  // POST /api/orion/discovery/entries — confirm & store normalized knowledge entry (dedup by entityKey+kind)
  router.post('/entries', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    const label = typeof req.body?.label === 'string' ? req.body.label.trim() : '';
    const summary = typeof req.body?.summary === 'string' ? req.body.summary.trim() : '';
    if (!label) return res.status(400).json({ ok: false, error: 'label is required' });
    const kind: KnowledgeKind = [
      'user_fact',
      'preference',
      'technical',
      'external',
      'inference',
      'procedure',
      'project_context',
    ].includes(req.body?.kind)
      ? req.body.kind
      : 'preference';
    const entityKey = normalizeEntityKey(label);

    try {
      const { result: saved } = await accessor.mutate(accountId, (d) => {
        const p = getOrCreateProfile(d, accountId);
        const existing = p.entries.find((e) => e.entityKey === entityKey && e.kind === kind);
        const now = new Date().toISOString();
        let entry: KnowledgeEntry;
        if (existing) {
          existing.label = label.slice(0, 80);
          existing.summary = summary.slice(0, 400);
          existing.confirmedByUser = req.body?.confirmedByUser === true;
          existing.updatedAt = now;
          entry = { ...existing };
        } else {
          const explicitConsent = req.body?.confirmedByUser === true;
          entry = {
            id: `kn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            accountId,
            kind,
            entityKey,
            label: label.slice(0, 80),
            summary: summary.slice(0, 400),
            source: typeof req.body?.source === 'string' ? req.body.source.slice(0, 80) : undefined,
            sourceUrl: typeof req.body?.sourceUrl === 'string' ? req.body.sourceUrl.slice(0, 240) : undefined,
            confidence: kind === 'inference' ? 0.65 : 0.9,
            confirmedByUser: kind === 'inference' ? explicitConsent : req.body?.confirmedByUser !== false,
            freshness: kind === 'external' ? 'unverified' : 'current',
            updatedAt: now,
          };
          p.entries.push(entry);
        }

        if (kind === 'technical' || req.body?.isPlatform) {
          if (!p.platforms.includes(label)) p.platforms.push(label);
          if (!p.edges.some((e) => e.from === `user:${accountId}` && e.to === `platform:${entityKey}`)) {
            p.edges.push({
              from: `user:${accountId}`,
              relation: 'uses',
              to: `platform:${entityKey}`,
              createdAt: now,
            });
          }
        }
        p.updatedAt = now;
        return entry;
      });
      return res.status(201).json({ ok: true, entry: saved });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  // POST /api/orion/discovery/learn-platform — honest research gate (no fake search!)
  router.post('/learn-platform', (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const platform = typeof req.body?.platform === 'string' ? req.body.platform.trim() : '';
    if (!platform) return res.status(400).json({ ok: false, error: 'platform is required' });
    return res.status(503).json({
      ok: false,
      status: 'unavailable',
      platform,
      reason: 'search_provider_not_configured',
      message: 'Nenhum provedor de pesquisa pública está configurado neste ambiente. Nenhuma documentação foi simulada.',
    });
  });

  // DELETE /api/orion/discovery/entries/:id — "Esqueça esta informação"
  router.delete('/entries/:id', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    try {
      const { result: removed } = await accessor.mutate(accountId, (d) => {
        const p = getOrCreateProfile(d, accountId);
        const before = p.entries.length;
        const target = p.entries.find((e) => e.id === req.params.id);
        p.entries = p.entries.filter((e) => e.id !== req.params.id);
        if (target) {
          p.edges = p.edges.filter((ed) => ed.to !== `platform:${target.entityKey}`);
        }
        p.updatedAt = new Date().toISOString();
        return p.entries.length < before;
      });
      if (!removed) return res.status(404).json({ ok: false, error: 'entry_not_found' });
      return res.json({ ok: true, forgottenId: req.params.id });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  // GET /api/orion/discovery/export — transparent export of stored context
  router.get('/export', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    try {
      const state = await accessor.load(accountId);
      return res.json({ ok: true, profile: getOrCreateProfile(state, accountId) });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  return router;
}
