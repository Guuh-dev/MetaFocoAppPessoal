/**
 * P19 — META Command Center Engine (real store queries, zero hardcoded facts).
 * Separates Command Center briefing from the global Command Palette.
 */

import express from 'express';
import { AtomicJsonStore } from '../persistence/jsonFileStore';
import { resolveAuthenticatedAccountId } from '../auth/requestAccount';
import type { DevStoreState } from '../dev/devEngine';
import type { ObjectivesStoreState } from '../objectives/objectivesEngine';
import type { HealthStoreState } from '../health/healthEngine';
import type { DiscoveryStoreState } from '../orion/discovery/discoveryEngine';

export interface CommandPaletteItem {
  id: string;
  label: string;
  category: 'quick_action' | 'workspace' | 'orion';
  hashTarget: string;
  requiresApproval: boolean;
}

export const COMMAND_PALETTE_ITEMS: readonly CommandPaletteItem[] = [
  { id: 'act_orion', label: 'Perguntar ao Orion', category: 'orion', hashTarget: '#chat', requiresApproval: false },
  { id: 'act_tx', label: 'Nova transação', category: 'quick_action', hashTarget: '#v3-finance', requiresApproval: false },
  { id: 'act_study', label: 'Iniciar sessão de estudo', category: 'quick_action', hashTarget: '#v3-study', requiresApproval: false },
  { id: 'act_goal', label: 'Criar objetivo', category: 'quick_action', hashTarget: '#v3-objectives', requiresApproval: false },
  { id: 'ws_finance', label: 'Finanças', category: 'workspace', hashTarget: '#v3-finance', requiresApproval: false },
  { id: 'ws_study', label: 'Estudos', category: 'workspace', hashTarget: '#v3-study', requiresApproval: false },
  { id: 'ws_dev', label: 'Desenvolvimento', category: 'workspace', hashTarget: '#v3-dev', requiresApproval: false },
  { id: 'ws_business', label: 'Negócios', category: 'workspace', hashTarget: '#v3-business', requiresApproval: false },
  { id: 'ws_health', label: 'Saúde', category: 'workspace', hashTarget: '#v3-health', requiresApproval: false },
  { id: 'ws_objectives', label: 'Objetivos', category: 'workspace', hashTarget: '#v3-objectives', requiresApproval: false },
  { id: 'ws_rpg', label: 'RPG', category: 'workspace', hashTarget: '#v3-rpg', requiresApproval: false },
  { id: 'ws_discovery', label: 'Meu Universo', category: 'workspace', hashTarget: '#v3-discovery', requiresApproval: false },
  { id: 'ws_command', label: 'Command Center', category: 'workspace', hashTarget: '#v3-command', requiresApproval: false },
];

export function createCommandCenterRouter(dataDir?: string): express.Router {
  const router = express.Router();

  router.get('/briefing', (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;

    const devStore = new AtomicJsonStore<DevStoreState>('meta-dev.json', () => ({ projects: [], tasks: [], aiSessions: [] }), dataDir);
    const objStore = new AtomicJsonStore<ObjectivesStoreState>('meta-objectives.json', () => ({ objectives: [] }), dataDir);
    const healthStore = new AtomicJsonStore<HealthStoreState>('meta-health.json', () => ({ sleepLogs: [], hydrationLogs: [], workouts: [], goalsByAccount: {} }), dataDir);
    const discStore = new AtomicJsonStore<DiscoveryStoreState>('meta-orion-discovery.json', () => ({ profiles: {} }), dataDir);

    const devState = devStore.read();
    const objState = objStore.read();
    const healthState = healthStore.read();
    const discProfile = discStore.read().profiles[accountId];

    const activeProjects = devState.projects.filter((p) => p.accountId === accountId && p.status === 'active');
    const blockedTasks = devState.tasks.filter((t) => t.accountId === accountId && t.status === 'blocked');
    const activeObjectives = objState.objectives.filter((o) => o.accountId === accountId);
    const workoutsCount = healthState.workouts.filter((w) => w.accountId === accountId).length;
    const searchConfigured = Boolean(process.env.TAVILY_API_KEY);

    return res.json({
      ok: true,
      accountId,
      generatedAt: new Date().toISOString(),
      source: 'local_persistent_stores',
      recordedFacts: {
        prioritiesCount: blockedTasks.length + activeObjectives.filter((o) => o.priority === 'high').length,
        activeObjectivesCount: activeObjectives.length,
        activeProjectsCount: activeProjects.length,
        pendingReviewsCount: discProfile ? discProfile.entries.filter((e) => !e.confirmedByUser).length : 0,
        workoutsRecordedCount: workoutsCount,
        searchProviderConfigured: searchConfigured,
        externalIntegrationsConnected: 0,
      },
      nextActions: [
        ...activeProjects.slice(0, 2).map((p) => ({
          id: `proj_${p.id}`,
          title: `Continuar ${p.name}`,
          subtitle: 'Dev · Projeto ativo',
          hashTarget: '#v3-dev',
        })),
        { id: 'act_fin', title: 'Revisar planejamento mensal', subtitle: 'Finanças · Planejamento', hashTarget: '#v3-finance' },
        { id: 'act_obj', title: 'Preparar rotina de amanhã', subtitle: 'Objetivos · Organização', hashTarget: '#v3-objectives' },
      ],
      aiRecommendations: [], // Never invent AI recommendations without a real model call
      commands: COMMAND_PALETTE_ITEMS,
    });
  });

  router.get('/commands', (_req, res) => {
    res.json({ ok: true, commands: COMMAND_PALETTE_ITEMS });
  });

  return router;
}
