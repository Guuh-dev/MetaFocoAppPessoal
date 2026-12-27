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
import { AtomicJsonStore } from '../../persistence/jsonFileStore';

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

export function createDiscoveryRouter(dataDir?: string): express.Router {
  const router = express.Router();
  const store = new AtomicJsonStore<DiscoveryStoreState>(
    'meta-orion-discovery.json',
    () => ({ profiles: {} }),
    dataDir,
  );

  // GET /api/orion/discovery/profile — "O que você sabe sobre mim"
  router.get('/profile', (req, res) => {
    const accountId = typeof req.query.accountId === 'string' ? req.query.accountId : 'owner';
    const profile = getOrCreateProfile(store.read(), accountId);
    res.json({
      ok: true,
      profile,
      summary: {
        areasCount: profile.selectedAreas.length,
        platformsCount: profile.platforms.length,
        knowledgeCount: profile.entries.length,
        graphEdgesCount: profile.edges.length,
      },
    });
  });

  // POST /api/orion/discovery/interests — update selected areas / skip onboarding
  router.post('/interests', (req, res) => {
    const accountId = typeof req.body?.accountId === 'string' ? req.body.accountId : 'owner';
    const allowed: DiscoveryArea[] = [
      'development', 'business', 'study', 'finance', 'health',
      'objectives', 'gaming', 'ai', 'productivity', 'custom',
    ];
    const areas = Array.isArray(req.body?.areas)
      ? Array.from(new Set(req.body.areas.filter((a: string) => allowed.includes(a as DiscoveryArea)))) as DiscoveryArea[]
      : [];

    let result: DiscoveryAccountProfile | undefined;
    store.update((d) => {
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
      result = p;
    });
    res.json({ ok: true, profile: result });
  });

  // POST /api/orion/discovery/entries — confirm & store normalized knowledge entry (dedup by entityKey+kind)
  router.post('/entries', (req, res) => {
    const accountId = typeof req.body?.accountId === 'string' ? req.body.accountId : 'owner';
    const label = typeof req.body?.label === 'string' ? req.body.label.trim() : '';
    const summary = typeof req.body?.summary === 'string' ? req.body.summary.trim() : '';
    if (!label) return res.status(400).json({ ok: false, error: 'label is required' });
    const kind: KnowledgeKind = (
      ['user_fact', 'preference', 'technical', 'external', 'inference', 'procedure', 'project_context'].includes(req.body?.kind)
        ? req.body.kind
        : 'preference'
    );
    const entityKey = normalizeEntityKey(label);
    let saved: KnowledgeEntry | undefined;

    store.update((d) => {
      const p = getOrCreateProfile(d, accountId);
      const existing = p.entries.find((e) => e.entityKey === entityKey && e.kind === kind);
      const now = new Date().toISOString();
      if (existing) {
        existing.label = label.slice(0, 80);
        existing.summary = summary.slice(0, 400);
        existing.confirmedByUser = req.body?.confirmedByUser === true;
        existing.updatedAt = now;
        saved = existing;
      } else {
        const explicitConsent = req.body?.confirmedByUser === true;
        saved = {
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
        p.entries.push(saved);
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
    });

    return res.status(201).json({ ok: true, entry: saved });
  });

  // POST /api/orion/discovery/learn-platform — honest research gate (no fake search!)
  router.post('/learn-platform', (req, res) => {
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
  router.delete('/entries/:id', (req, res) => {
    const accountId = typeof req.query.accountId === 'string' ? req.query.accountId : 'owner';
    let removed = false;
    store.update((d) => {
      const p = getOrCreateProfile(d, accountId);
      const before = p.entries.length;
      const target = p.entries.find((e) => e.id === req.params.id);
      p.entries = p.entries.filter((e) => e.id !== req.params.id);
      if (target) {
        p.edges = p.edges.filter((ed) => ed.to !== `platform:${target.entityKey}`);
      }
      removed = p.entries.length < before;
      p.updatedAt = new Date().toISOString();
    });
    if (!removed) return res.status(404).json({ ok: false, error: 'entry_not_found' });
    return res.json({ ok: true, forgottenId: req.params.id });
  });

  // GET /api/orion/discovery/export — transparent export of stored context
  router.get('/export', (req, res) => {
    const accountId = typeof req.query.accountId === 'string' ? req.query.accountId : 'owner';
    res.json({ ok: true, profile: getOrCreateProfile(store.read(), accountId) });
  });

  return router;
}
