import {
  ORION_TIER_PRICING_ESTIMATE,
  type ModelTier,
  type TierCostEstimate,
  type TierCostRatesUsdPerMillionTokens,
  estimateTierCostUsd,
  resolveModelTierForThinking,
  selectTierWithBudget,
} from './budgetTracker';
import type { ActiveProposal, OrionLane, OrionToolName } from './types';

export type OrionBudgetPressure = 'normal' | 'moderate' | 'high' | 'exhausted';

export interface OrionRouteDecision {
  lane: OrionLane;
  tier: ModelTier;
  desiredTier: ModelTier;
  budgetDowngraded: boolean;
  mutationRequestedByUser: boolean;
  isConfirmationTurn: boolean;
  allowedTools: OrionToolName[];
  primaryModel: string;
  fallbackModels: string[];
  thinkingLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  disallowFlashLite: boolean;
  /** P7 — reference rates for the effective tier (estimates only, never billed here). */
  estimatedCostRates: TierCostRatesUsdPerMillionTokens;
  /** P7 — balanced/deep routes are the ones eligible for explicit context caching. */
  cacheCapable: boolean;
  /** P7 — budget pressure band derived from the daily utilization ratio. */
  budgetPressure: OrionBudgetPressure;
}

type RouteBase = Omit<
  OrionRouteDecision,
  | 'tier'
  | 'desiredTier'
  | 'budgetDowngraded'
  | 'estimatedCostRates'
  | 'cacheCapable'
  | 'budgetPressure'
>;

function classifyBudgetPressure(ratio: number): OrionBudgetPressure {
  if (ratio >= 1) return 'exhausted';
  if (ratio >= 0.85) return 'high';
  if (ratio >= 0.65) return 'moderate';
  return 'normal';
}

function isCacheCapableTier(tier: ModelTier): boolean {
  return tier === 'balanced' || tier === 'deep';
}

function withCostMetadata(
  decision: RouteBase,
  effectiveTier: ModelTier,
  desiredTier: ModelTier,
  ratio: number,
): OrionRouteDecision {
  return {
    ...decision,
    tier: effectiveTier,
    desiredTier,
    budgetDowngraded: effectiveTier !== desiredTier,
    estimatedCostRates: ORION_TIER_PRICING_ESTIMATE[effectiveTier],
    cacheCapable: isCacheCapableTier(effectiveTier),
    budgetPressure: classifyBudgetPressure(ratio),
  };
}

/**
 * P7 read-only helper: estimates the USD cost of a routed request for the effective tier.
 * `estimatedCostUsd` is an estimate for telemetry/budgeting, not an invoice.
 */
export function estimateOrionRouteCostUsd(
  decision: Pick<OrionRouteDecision, 'tier' | 'estimatedCostRates'>,
  usage: { promptTokens: number; outputTokens: number; cachedTokens?: number },
): TierCostEstimate {
  return estimateTierCostUsd({
    tier: decision.tier,
    promptTokens: usage.promptTokens,
    outputTokens: usage.outputTokens,
    cachedTokens: usage.cachedTokens,
    pricing: {
      ...ORION_TIER_PRICING_ESTIMATE,
      [decision.tier]: decision.estimatedCostRates,
    },
  });
}

export function getOrionRoutingPolicy() {
  return {
    tiers: ['fast', 'balanced', 'deep', 'fallback'] as const,
    degradationThresholds: {
      deepToBalanced: 0.65,
      toFast: 0.85,
      toFallback: 1,
    },
    costEstimateRatesUsdPerMillionTokens: ORION_TIER_PRICING_ESTIMATE,
  };
}

const CONFIRMATION_TURN_RE =
  /\b(curti\s+a\s+op[cç][aã]o|op[cç][aã]o\s*[1-5]|primeir[ao]\s+op[cç][aã]o|segund[ao]\s+op[cç][aã]o|terceir[ao]\s+op[cç][aã]o|cria\s+esses\s+blocos|cria\s+os\s+blocos|pode\s+criar\s+esses|pode\s+agendar|o\s+que\s+voc[eê]\s+recomendou|a\s+que\s+voc[eê]\s+recomendou|vamos\s+com\s+a\s+op[cç][aã]o|escolho\s+a\s+op[cç][aã]o|fechou\s+a\s+op[cç][aã]o)\b/i;

const RESEARCH_RECOMMEND_RE =
  /\b(meu\s+github|reposit[oó]rios?\s+do\s+github|portf[oó]lio|ideias?\s+de\s+projetos?|me\s+recomenda\s+\d*\s*(?:ideias?|projetos?|op[cç][oõ]es)|sugere\s+\d*\s*projetos?|pesquisa\s+na\s+web|tend[eê]ncias)\b/i;

const PLAN_SCHEDULE_RE =
  /\b(planej[ae]|replanej[ae]|reorganiz[ae]|remanej[ae]|organiza\s+minha|monta\s+minha\s+rotina|encaix[ae]\s+(?:na|minha)\s+(?:rotina|agenda|semana)|distribui\s+(?:minhas?\s+)?(?:tarefas?|miss[oõ]es)|estou\s+atrasad[oa]|cronograma|madrugada\s+de\s+c[oó]digo|blocos?\s+de\s+foco|das\s+\d{1,2}(?:h|:\d{2})?\s+[aà]s\s+\d{1,2}(?:h|:\d{2})?|at[eé]\s+(?:as\s+)?\d{1,2}(?:h|:\d{2})|pausa\s+[aà]s\s+\d{1,2}(?:h|:\d{2}))\b/i;

const MUTATION_VERB_RE =
  /\b(cria|criar|crie|adiciona|adicionar|adicione|agenda|agendar|agende|exclu[ií]|excluir|exclua|apaga|apagar|apague|remove|remover|remova|limpa|limpar|limpe|deleta|deletar|delete|conclu[ií]|concluir|conclua|marca\s+como\s+conclu[ií]d[ao]|edit[ae]|editar|alter[ae]|alterar|mud[ae]|mudar|mov[ae]|mover|reagend[ae]|reagendar|adi[ae]|adiar|antecip[ae]|antecipar|remanej[ae]|remanejar|troc[ae]|trocar|renomei[ae]|renomear|atualiz[ae]|atualizar|planej[ae]|replanej[ae]|reorganiz[ae]|monta)\b/i;

const HIGH_THINKING_RE =
  /\b(semana\s+inteira|reorganiz\w*\s+minha\s+semana|replanej\w*\s+(?:a\s+)?semana|compar[ae]|trade-?offs?|arquitetura|estrat[eé]gia|portf[oó]lio|meu\s+github|\d+\s+op[cç][oõ]es|\d+\s+ideias)\b/i;

const FOLLOW_UP_DELETE_RE =
  /\b(pode\s+excluir|exclui\s+tamb[eé]m|apaga\s+tamb[eé]m|remove\s+tamb[eé]m|os\s+dos?\s+dias?\s+passados?|as\s+atrasadas?\s+tamb[eé]m|limpa\s+tudo)\b/i;

export const ORION_DEFAULT_FALLBACK_MODEL = 'gemini-3.5-flash-lite';

export const ORION_THINKING_MODEL_CHAIN = [
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
] as const;

export const ORION_FAST_MODEL_CHAIN = [
  'gemini-3.6-flash',
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
] as const;

function applyBudgetAwareTier(
  decision: RouteBase,
  params: {
    budgetUtilizationRatio?: number;
    fastModel: string;
    fastFallbacks: string[];
    fallbackModel: string;
  },
): OrionRouteDecision {
  const desiredTier = resolveModelTierForThinking(decision.thinkingLevel, decision.lane);
  const ratio =
    typeof params.budgetUtilizationRatio === 'number' && Number.isFinite(params.budgetUtilizationRatio)
      ? Math.max(0, params.budgetUtilizationRatio)
      : 0;
  const effectiveTier = selectTierWithBudget(desiredTier, ratio);
  const budgetDowngraded = effectiveTier !== desiredTier;

  if (!budgetDowngraded) {
    return withCostMetadata(decision, effectiveTier, desiredTier, ratio);
  }

  if (effectiveTier === 'fallback') {
    const lowCostModel = params.fallbackModel.trim() || ORION_DEFAULT_FALLBACK_MODEL;
    return withCostMetadata(
      {
        ...decision,
        primaryModel: lowCostModel,
        fallbackModels: [params.fastModel, ...params.fastFallbacks].filter((m) => m !== lowCostModel),
        thinkingLevel: 'LOW',
        disallowFlashLite: false,
      },
      effectiveTier,
      desiredTier,
      ratio,
    );
  }

  if (effectiveTier === 'fast') {
    return withCostMetadata(
      {
        ...decision,
        primaryModel: params.fastModel,
        fallbackModels: params.fastFallbacks,
        thinkingLevel: 'LOW',
      },
      effectiveTier,
      desiredTier,
      ratio,
    );
  }

  // Downgraded from deep -> balanced
  return withCostMetadata(
    {
      ...decision,
      thinkingLevel: 'MEDIUM',
    },
    effectiveTier,
    desiredTier,
    ratio,
  );
}

export function routeOrionRequest(params: {
  userPrompt: string;
  activeProposal?: ActiveProposal | null;
  fastModelEnv?: string;
  thinkingModelEnv?: string;
  fallbackModelEnv?: string;
  budgetUtilizationRatio?: number;
}): OrionRouteDecision {
  const prompt = (params.userPrompt || '').trim();
  const fastModel = (
    params.fastModelEnv ||
    process.env.ORION_FAST_MODEL ||
    ORION_FAST_MODEL_CHAIN[0]
  ).trim();
  const thinkingModel = (
    params.thinkingModelEnv ||
    process.env.ORION_THINKING_MODEL ||
    ORION_THINKING_MODEL_CHAIN[0]
  ).trim();

  const thinkingFallbacks = ORION_THINKING_MODEL_CHAIN.filter(
    (m) => m !== thinkingModel
  );
  const fastFallbacks = ORION_FAST_MODEL_CHAIN.filter((m) => m !== fastModel);
  const fallbackModel = (
    params.fallbackModelEnv ||
    process.env.ORION_FALLBACK_MODEL ||
    ORION_DEFAULT_FALLBACK_MODEL
  ).trim() || ORION_DEFAULT_FALLBACK_MODEL;
  const budgetCtx = {
    budgetUtilizationRatio: params.budgetUtilizationRatio,
    fastModel,
    fastFallbacks,
    fallbackModel,
  };

  const hasActiveProposal = Boolean(
    params.activeProposal && params.activeProposal.options.length > 0
  );
  const isConfirmationTurn =
    hasActiveProposal && CONFIRMATION_TURN_RE.test(prompt);
  const isFollowUpDelete = FOLLOW_UP_DELETE_RE.test(prompt);
  const mutationRequestedByUser =
    isConfirmationTurn ||
    isFollowUpDelete ||
    MUTATION_VERB_RE.test(prompt);
  const planningThinkingLevel: 'MEDIUM' | 'HIGH' = HIGH_THINKING_RE.test(prompt)
    ? 'HIGH'
    : 'MEDIUM';

  // 1. Confirmation turn -> fast model chain on plan_schedule lane
  if (isConfirmationTurn) {
    return applyBudgetAwareTier(
      {
        lane: 'plan_schedule',
        mutationRequestedByUser: true,
        isConfirmationTurn: true,
        allowedTools: [
          'commit_staged_plan',
          'create_meta_items',
          'create_calendar_events',
          'list_meta_items',
          'list_calendar_events',
        ],
        primaryModel: fastModel,
        fallbackModels: fastFallbacks,
        thinkingLevel: 'LOW',
        disallowFlashLite: true,
      },
      budgetCtx,
    );
  }

  // 2. Portfolio research & project recommendation -> research_recommend lane (Thinking chain)
  if (RESEARCH_RECOMMEND_RE.test(prompt)) {
    return applyBudgetAwareTier(
      {
        lane: 'research_recommend',
        mutationRequestedByUser: false,
        isConfirmationTurn: false,
        allowedTools: [
          'fetch_github_portfolio',
          'search_web_tavily',
          'stage_plan_options',
          'list_meta_items',
          'list_calendar_events',
          'save_user_memory',
        ],
        primaryModel: thinkingModel,
        fallbackModels: thinkingFallbacks,
        thinkingLevel: planningThinkingLevel,
        disallowFlashLite: true,
      },
      budgetCtx,
    );
  }

  // 3. Routine / focus block / overnight planning -> plan_schedule lane (Thinking chain)
  if (PLAN_SCHEDULE_RE.test(prompt)) {
    return applyBudgetAwareTier(
      {
        lane: 'plan_schedule',
        mutationRequestedByUser,
        isConfirmationTurn: false,
        allowedTools: [
          'list_meta_items',
          'create_meta_items',
          'update_meta_items',
          'complete_meta_items',
          'delete_meta_items',
          'list_calendar_events',
          'create_calendar_events',
          'delete_calendar_events',
          'stage_plan_options',
          'commit_staged_plan',
          'save_user_memory',
        ],
        primaryModel: thinkingModel,
        fallbackModels: thinkingFallbacks,
        thinkingLevel: planningThinkingLevel,
        disallowFlashLite: true,
      },
      budgetCtx,
    );
  }

  // 4. Direct CRUD (create/update/complete/delete missions or calendar events) -> fast_crud lane (Fast chain)
  if (mutationRequestedByUser) {
    return applyBudgetAwareTier(
      {
        lane: 'fast_crud',
        mutationRequestedByUser: true,
        isConfirmationTurn: false,
        allowedTools: [
          'list_meta_items',
          'create_meta_items',
          'update_meta_items',
          'complete_meta_items',
          'delete_meta_items',
          'list_calendar_events',
          'create_calendar_events',
          'delete_calendar_events',
          'save_user_memory',
        ],
        primaryModel: fastModel,
        fallbackModels: fastFallbacks,
        thinkingLevel: 'LOW',
        disallowFlashLite: false,
      },
      budgetCtx,
    );
  }

  // 5. Pure Q&A / status inquiry -> chat_qa lane (Fast chain)
  return applyBudgetAwareTier(
    {
      lane: 'chat_qa',
      mutationRequestedByUser: false,
      isConfirmationTurn: false,
      allowedTools: ['list_meta_items', 'list_calendar_events', 'save_user_memory'],
      primaryModel: fastModel,
      fallbackModels: fastFallbacks,
      thinkingLevel: 'LOW',
      disallowFlashLite: false,
    },
    budgetCtx,
  );
}
