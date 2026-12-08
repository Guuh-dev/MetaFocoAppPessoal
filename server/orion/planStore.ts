import { lintAndCoalescePlanBlocks, sanitizeCanonicalTitle } from './planLinter';
import type { OrionTemporalAnchor } from './timeEngine';
import type {
  ActiveProposal,
  ActiveProposalOption,
  OrionMetaItemSnapshot,
} from './types';

const activeProposalStore = new Map<string, ActiveProposal>();

export function getConversationProposalKey(conversationId?: string | null): string {
  return conversationId && conversationId.trim() ? conversationId.trim() : 'default';
}

export function setActiveProposal(
  conversationId: string | undefined | null,
  proposal: ActiveProposal
): void {
  activeProposalStore.set(getConversationProposalKey(conversationId), proposal);
}

export function getActiveProposal(
  conversationId?: string | null,
  fallbackFromRequest?: ActiveProposal | null
): ActiveProposal | undefined {
  const key = getConversationProposalKey(conversationId);
  const existing = activeProposalStore.get(key);
  if (existing) return existing;
  if (fallbackFromRequest && Array.isArray(fallbackFromRequest.options)) {
    activeProposalStore.set(key, fallbackFromRequest);
    return fallbackFromRequest;
  }
  return undefined;
}

export function clearActiveProposal(conversationId?: string | null): void {
  activeProposalStore.delete(getConversationProposalKey(conversationId));
}

export function stageStructuredProposal(params: {
  conversationId?: string | null;
  topic: string;
  recommendedOptionIndex?: number;
  options: Array<{
    optionIndex: number;
    canonicalTitle: string;
    summary: string;
    whyItFits?: string;
    stack?: string[];
    domain?: string;
    proposedBlocks?: Array<{
      title: string;
      category?: string;
      priority?: 'high' | 'medium' | 'low';
      date?: string;
      startTime: string;
      endTime?: string;
      durationMinutes?: number;
      subtasks?: string[];
      notes?: string;
      isBreak?: boolean;
    }>;
  }>;
  anchor: OrionTemporalAnchor;
  existingHabits: OrionMetaItemSnapshot[];
}): ActiveProposal {
  const proposalId = `prop-${Date.now()}`;
  const normalizedOptions: ActiveProposalOption[] = params.options.map((opt, idx) => {
    const optionIndex = opt.optionIndex || idx + 1;
    const canonicalTitle = sanitizeCanonicalTitle(opt.canonicalTitle);

    const rawBlocks =
      opt.proposedBlocks && opt.proposedBlocks.length > 0
        ? opt.proposedBlocks
        : [
            {
              title: canonicalTitle,
              category: 'Código',
              priority: 'high' as const,
              date: params.anchor.todayDate,
              startTime: '21:00',
              endTime: '23:00',
              subtasks: [opt.summary],
              notes: opt.whyItFits || '',
            },
          ];

    const linted = lintAndCoalescePlanBlocks({
      rawBlocks: rawBlocks.map((b, bIdx) => ({
        blockId: `${proposalId}-opt${optionIndex}-blk${bIdx + 1}`,
        title: b.title,
        canonicalTitle,
        category: b.category || 'Código',
        priority: b.priority || 'high',
        date: b.date || params.anchor.todayDate,
        startTime: b.startTime,
        endTime: b.endTime,
        durationMinutes: b.durationMinutes,
        subtasks: b.subtasks || [],
        notes: b.notes || '',
        isBreak: b.isBreak,
        hasExplicitSchedule: true,
      })),
      existingHabits: params.existingHabits,
      anchor: params.anchor,
      chosenCanonicalTitle: canonicalTitle,
      coalesceMacroBlocks: true,
    });

    return {
      optionIndex,
      canonicalTitle,
      summary: opt.summary,
      whyItFits: opt.whyItFits,
      stack: opt.stack,
      domain: opt.domain,
      proposedBlocks: linted.blocks,
    };
  });

  const recommended =
    params.recommendedOptionIndex &&
    normalizedOptions.some((o) => o.optionIndex === params.recommendedOptionIndex)
      ? params.recommendedOptionIndex
      : normalizedOptions[0]?.optionIndex || 1;

  const proposal: ActiveProposal = {
    proposalId,
    createdAt: params.anchor.nowIso,
    topic: params.topic,
    recommendedOptionIndex: recommended,
    options: normalizedOptions,
  };

  setActiveProposal(params.conversationId, proposal);
  return proposal;
}

/**
 * Resolves which option from an ActiveProposal the user selected, supporting:
 * 1. Explicit `optionIndex` passed to `commit_staged_plan`
 * 2. `useRecommended: true`
 * 3. Natural language anaphora fallback ("opção 1", "primeira", "a segunda", "o que você recomendou")
 */
export function resolveSelectedProposalOption(params: {
  proposal: ActiveProposal;
  optionIndex?: number;
  useRecommended?: boolean;
  userPrompt?: string;
}): ActiveProposalOption {
  const { proposal, optionIndex, useRecommended, userPrompt } = params;

  if (typeof optionIndex === 'number') {
    const exact = proposal.options.find((o) => o.optionIndex === optionIndex);
    if (exact) return exact;
  }

  if (useRecommended) {
    const rec = proposal.options.find(
      (o) => o.optionIndex === proposal.recommendedOptionIndex
    );
    if (rec) return rec;
  }

  if (userPrompt) {
    const norm = userPrompt
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();

    const numMatch = norm.match(/\b(?:opcao|ideia|alternativa|item|numero)\s*(\d)\b/);
    if (numMatch) {
      const idx = Number(numMatch[1]);
      const found = proposal.options.find((o) => o.optionIndex === idx);
      if (found) return found;
    }

    if (/\b(primeir[ao]|opcao 1|#1)\b/.test(norm)) {
      const found = proposal.options.find((o) => o.optionIndex === 1);
      if (found) return found;
    }
    if (/\b(segund[ao]|opcao 2|#2)\b/.test(norm)) {
      const found = proposal.options.find((o) => o.optionIndex === 2);
      if (found) return found;
    }
    if (/\b(terceir[ao]|opcao 3|#3)\b/.test(norm)) {
      const found = proposal.options.find((o) => o.optionIndex === 3);
      if (found) return found;
    }
    if (/\b(recomendad[ao]|voce recomendou|sua recomendacao|melhor opcao)\b/.test(norm)) {
      const rec = proposal.options.find(
        (o) => o.optionIndex === proposal.recommendedOptionIndex
      );
      if (rec) return rec;
    }

    // Match by option canonicalTitle substring
    for (const opt of proposal.options) {
      const titleNorm = opt.canonicalTitle
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      if (titleNorm && norm.includes(titleNorm)) {
        return opt;
      }
    }
  }

  return (
    proposal.options.find(
      (o) => o.optionIndex === proposal.recommendedOptionIndex
    ) || proposal.options[0]
  );
}
