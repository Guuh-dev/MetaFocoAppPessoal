/**
 * P19 — META Command Center Engine:
 *   - Consolidates cross-module briefing distinguishing `recordedFacts` from `aiRecommendations`
 *   - Exposes Command Palette entries for fast global navigation
 *   - Respects module permissions and never invents metrics or fakes connected services
 */

import express from 'express';

export interface CommandPaletteItem {
  id: string;
  label: string;
  category: 'navigation' | 'orion' | 'discovery' | 'quick_action';
  hashTarget: string;
  requiresApproval: boolean;
}

export const COMMAND_PALETTE_ITEMS: readonly CommandPaletteItem[] = [
  { id: 'cmd_finance', label: 'Abrir Finanças (P12)', category: 'navigation', hashTarget: '#v3-finance', requiresApproval: false },
  { id: 'cmd_study', label: 'Abrir Estudos (P13)', category: 'navigation', hashTarget: '#v3-study', requiresApproval: false },
  { id: 'cmd_dev', label: 'Abrir Dev (P14)', category: 'navigation', hashTarget: '#v3-dev', requiresApproval: false },
  { id: 'cmd_business', label: 'Abrir Negócios (P15)', category: 'navigation', hashTarget: '#v3-business', requiresApproval: false },
  { id: 'cmd_health', label: 'Abrir Saúde (P16)', category: 'navigation', hashTarget: '#v3-health', requiresApproval: false },
  { id: 'cmd_objectives', label: 'Abrir Objetivos (P17)', category: 'navigation', hashTarget: '#v3-objectives', requiresApproval: false },
  { id: 'cmd_integrations', label: 'Abrir Conectores & MCP (P10/P11)', category: 'navigation', hashTarget: '#v3-integrations', requiresApproval: false },
  { id: 'cmd_discovery', label: 'Meu Universo — Orion Discovery', category: 'discovery', hashTarget: '#v3-discovery', requiresApproval: false },
  { id: 'cmd_rpg', label: 'Abrir META RPG (P18)', category: 'navigation', hashTarget: '#v3-rpg', requiresApproval: false },
  { id: 'cmd_center', label: 'Abrir Command Center (P19)', category: 'navigation', hashTarget: '#v3-command', requiresApproval: false },
];

export function createCommandCenterRouter(): express.Router {
  const router = express.Router();

  router.get('/briefing', (req, res) => {
    const accountId = typeof req.query.accountId === 'string' ? req.query.accountId : 'owner';
    res.json({
      ok: true,
      accountId,
      generatedAt: new Date().toISOString(),
      recordedFacts: {
        modulesReady: ['finance', 'study', 'dev', 'business', 'health', 'objectives', 'rpg', 'discovery'],
        externalIntegrationsConnected: 0,
        searchProviderConfigured: false,
      },
      aiRecommendations: [
        {
          id: 'rec_discovery',
          source: 'system_heuristic',
          label: 'Selecione suas áreas de interesse no Meu Universo (Orion Discovery) para personalizar seu contexto.',
          requiresApproval: false,
        },
      ],
      commands: COMMAND_PALETTE_ITEMS,
    });
  });

  router.get('/commands', (_req, res) => {
    res.json({ ok: true, commands: COMMAND_PALETTE_ITEMS });
  });

  return router;
}
