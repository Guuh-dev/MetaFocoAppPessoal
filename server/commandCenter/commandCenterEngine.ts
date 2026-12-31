/**
 * P19 — META Command Center Engine (real store queries, zero hardcoded facts).
 * Separates Command Center briefing from the global Command Palette.
 */

import express from 'express';
import { resolveAuthenticatedAccountId } from '../auth/requestAccount';
import {
  createDomainStateAccessor,
  mapDomainRouteError,
  normalizeDomainRouterOptions,
  type DomainRouterInput,
} from '../persistence/v3UnifiedApiBridge';
import { computeFinanceSummary, type FinanceStoreState } from '../finance/financeEngine';
import type { StudyStoreState } from '../study/studyEngine';
import type { DevStoreState } from '../dev/devEngine';
import type { BusinessStoreState } from '../business/businessEngine';
import { computeHealthAnalytics, type HealthStoreState } from '../health/healthEngine';
import { computeObjectiveProgress, type ObjectivesStoreState } from '../objectives/objectivesEngine';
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

export interface CommandCenterIntegrationSource {
  getCommandCenterSummary(accountId: string): Promise<Record<string, unknown>>;
}

export function createCommandCenterRouter(
  options?: DomainRouterInput & { integrations?: CommandCenterIntegrationSource },
): express.Router {
  const router = express.Router();
  const opts = normalizeDomainRouterOptions(options);
  const integrationSource =
    options && typeof options === 'object' && 'integrations' in options
      ? (options as { integrations?: CommandCenterIntegrationSource }).integrations
      : undefined;

  const financeAccessor = createDomainStateAccessor<FinanceStoreState>(
    'finance',
    'meta-finance.json',
    () => ({ accounts: [], transactions: [], budgets: [], goals: [] }),
    opts,
  );
  const studyAccessor = createDomainStateAccessor<StudyStoreState>(
    'study',
    'meta-study.json',
    () => ({ subjects: [], flashcards: [], sessions: [] }),
    opts,
  );
  const devAccessor = createDomainStateAccessor<DevStoreState>(
    'dev',
    'meta-dev.json',
    () => ({ projects: [], tasks: [], aiSessions: [] }),
    opts,
  );
  const businessAccessor = createDomainStateAccessor<BusinessStoreState>(
    'business',
    'meta-business.json',
    () => ({ leads: [], offers: [], subscriptions: [], syncedFinanceKeys: [] }),
    opts,
  );
  const healthAccessor = createDomainStateAccessor<HealthStoreState>(
    'health',
    'meta-health.json',
    () => ({ sleepLogs: [], hydrationLogs: [], workouts: [], goalsByAccount: {} }),
    opts,
  );
  const objectivesAccessor = createDomainStateAccessor<ObjectivesStoreState>(
    'objectives',
    'meta-objectives.json',
    () => ({ objectives: [] }),
    opts,
  );
  const discoveryAccessor = createDomainStateAccessor<DiscoveryStoreState>(
    'discovery',
    'meta-orion-discovery.json',
    () => ({ profiles: {} }),
    opts,
  );

  router.get('/briefing', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;

    try {
      const [
        financeState,
        studyState,
        devState,
        businessState,
        healthState,
        objState,
        discState,
      ] = await Promise.all([
        financeAccessor.load(accountId),
        studyAccessor.load(accountId),
        devAccessor.load(accountId),
        businessAccessor.load(accountId),
        healthAccessor.load(accountId),
        objectivesAccessor.load(accountId),
        discoveryAccessor.load(accountId),
      ]);

      const nowMs = Date.now();
      const financeTransactions = financeState.transactions.filter((t) => t.accountId === accountId);
      const financeSummary = computeFinanceSummary({
        accountId,
        accounts: financeState.accounts,
        transactions: financeState.transactions,
        budgets: financeState.budgets,
      });
      const highPriorityFinanceGoals = financeState.goals.filter(
        (g) => g.accountId === accountId && g.priority === 'high',
      );

      const studySubjects = studyState.subjects.filter((s) => s.accountId === accountId);
      const accountFlashcards = studyState.flashcards.filter((f) => f.accountId === accountId);
      const dueFlashcardsCount = accountFlashcards.filter((f) => {
        const nextTs = Date.parse(f.nextReviewAt);
        return Number.isFinite(nextTs) && nextTs <= nowMs;
      }).length;

      const activeProjects = devState.projects.filter((p) => p.accountId === accountId && p.status === 'active');
      const blockedTasks = devState.tasks.filter((t) => t.accountId === accountId && t.status === 'blocked');
      const highPriorityDevTasks = devState.tasks.filter(
        (t) => t.accountId === accountId && t.status !== 'done' && (t.status === 'blocked' || t.priority === 'high'),
      );

      const openLeads = businessState.leads.filter(
        (l) => l.accountId === accountId && l.stage !== 'won' && l.stage !== 'lost',
      );
      const highPriorityOpenLeads = openLeads.filter((l) => l.priority === 'high');
      const activeSubscriptions = businessState.subscriptions.filter(
        (s) => s.accountId === accountId && s.status === 'active',
      );

      const accountObjectives = objState.objectives.filter((o) => o.accountId === accountId);
      const activeObjectives = accountObjectives.filter(
        (o) => computeObjectiveProgress(o).status !== 'completed',
      );
      const highPriorityObjectives = activeObjectives.filter((o) => o.priority === 'high');

      const healthAnalytics = computeHealthAnalytics(healthState, accountId);
      const workoutsCount = healthState.workouts.filter((w) => w.accountId === accountId).length;
      const discProfile = discState.profiles[accountId];
      const unconfirmedDiscoveryCount = discProfile
        ? discProfile.entries.filter((e) => !e.confirmedByUser).length
        : 0;

      const integrationBriefing = integrationSource
        ? await integrationSource.getCommandCenterSummary(accountId).catch(() => null)
        : null;
      const searchConfigured = Boolean(process.env.TAVILY_INTEGRATION_API_KEY);
      const prioritiesCount =
        highPriorityDevTasks.length +
        highPriorityObjectives.length +
        highPriorityOpenLeads.length +
        highPriorityFinanceGoals.length;
      const integrationNextActions: Array<{ id: string; title: string; subtitle: string; hashTarget: string }> = [];
      const ib = integrationBriefing as Record<string, any> | null;
      if (ib) {
        const unread = Number(ib.gmail?.cachedUnread || 0);
        if (unread > 0) {
          integrationNextActions.push({
            id: 'int_gmail_unread',
            title: `Revisar ${unread} e-mail${unread > 1 ? 's' : ''} não lido${unread > 1 ? 's' : ''} no Gmail`,
            subtitle: 'Integrações • Communication Center',
            hashTarget: '#v3-integrations',
          });
        }
        const nextEvent = Array.isArray(ib.upcomingEvents) ? ib.upcomingEvents[0] : null;
        if (nextEvent?.summary) {
          integrationNextActions.push({
            id: 'int_calendar_next',
            title: `Próximo evento: ${String(nextEvent.summary).slice(0, 60)}`,
            subtitle: 'Google Calendar • Agenda sincronizada',
            hashTarget: '#v3-integrations',
          });
        }
        const failedRuns = Number(ib.github?.failedRuns || 0);
        if (failedRuns > 0) {
          integrationNextActions.push({
            id: 'int_github_failed',
            title: `${failedRuns} build${failedRuns > 1 ? 's' : ''} com falha no GitHub Actions`,
            subtitle: 'GitHub • Developer Intelligence',
            hashTarget: '#v3-integrations',
          });
        }
        const missionsOpen = Number(ib.openMissionsCount || 0);
        if (missionsOpen > 0) {
          integrationNextActions.push({
            id: 'int_missions',
            title: `Acompanhar ${missionsOpen} missão${missionsOpen > 1 ? 'ões' : ''} de integração`,
            subtitle: 'Missões vinculadas a Gmail, GitHub e WhatsApp',
            hashTarget: '#v3-integrations',
          });
        }
        const pending = Number(ib.pendingActionsCount || 0);
        if (pending > 0) {
          integrationNextActions.push({
            id: 'int_pending_actions',
            title: `${pending} ação${pending > 1 ? 'ões' : ''} externa${pending > 1 ? 's' : ''} aguardando aprovação`,
            subtitle: 'Integrações • Controle humano (HITL)',
            hashTarget: '#v3-integrations',
          });
        }
      }

      return res.json({
        ok: true,
        accountId,
        generatedAt: new Date(nowMs).toISOString(),
        source: financeAccessor.mode === 'postgres' ? 'postgresql_v3_bridge' : 'local_persistent_stores',
        recordedFacts: {
          prioritiesCount,
          dueFlashcardsCount,
          unconfirmedDiscoveryCount,
          pendingReviewsCount: dueFlashcardsCount + unconfirmedDiscoveryCount,
          activeObjectivesCount: activeObjectives.length,
          totalObjectivesCount: accountObjectives.length,
          activeProjectsCount: activeProjects.length,
          blockedTasksCount: blockedTasks.length,
          openLeadsCount: openLeads.length,
          activeSubscriptionsCount: activeSubscriptions.length,
          financeTransactionsCount: financeTransactions.length,
          financeNetWorthCents: financeSummary.netWorthCents,
          studySubjectsCount: studySubjects.length,
          workoutsRecordedCount: workoutsCount,
          todayHydrationMl: healthAnalytics.todayHydrationMl,
          searchProviderConfigured: searchConfigured,
          externalIntegrationsConnected: Number(ib?.connectedCount || 0),
          integrationPendingActions: Number(ib?.pendingActionsCount || 0),
          integrationOpenMissions: Number(ib?.openMissionsCount || 0),
        },
        integrationBriefing,
        nextActions: [
          ...integrationNextActions,
          ...(dueFlashcardsCount > 0
            ? [{
                id: 'act_due_cards',
                title: `Revisar ${dueFlashcardsCount} flashcard${dueFlashcardsCount > 1 ? 's' : ''} pendente${dueFlashcardsCount > 1 ? 's' : ''}`,
                subtitle: 'Estudos · Revisão espaçada',
                hashTarget: '#v3-study',
              }]
            : []),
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
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.get('/commands', (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    return res.json({ ok: true, commands: COMMAND_PALETTE_ITEMS });
  });

  return router;
}
