import {
  parseHmToMinutes,
  resolveTimeWindow,
  type OrionTemporalAnchor,
} from './timeEngine';
import type { OrionMetaItemSnapshot } from './types';

export interface RawPlanBlockInput {
  blockId?: string;
  title: string;
  canonicalTitle?: string;
  category?: string;
  priority?: 'high' | 'medium' | 'low';
  date?: string;
  startTime: string;
  endTime?: string;
  durationMinutes?: number;
  subtasks?: string[];
  notes?: string;
  isBreak?: boolean;
  kind?: 'mission' | 'habit' | 'goal';
  isHabit?: boolean;
  hasExplicitSchedule?: boolean;
}

export interface LintedPlanBlock {
  blockId: string;
  title: string;
  canonicalTitle: string;
  category: string;
  priority: 'high' | 'medium' | 'low';
  date: string;
  startTime: string;
  endTime: string;
  startIso: string;
  endIso: string;
  durationMinutes: number;
  rolloverNextDay: boolean;
  subtasks: string[];
  notes: string;
  isBreak: boolean;
  hasExplicitSchedule: boolean;
}

export interface PlanLintResult {
  blocks: LintedPlanBlock[];
  coalesced: boolean;
  deduplicatedHabitNotes: string[];
  warnings: string[];
}

const PLACEHOLDER_PATTERNS: RegExp[] = [
  /\bdo\s+novo\s+projeto\b/gi,
  /\bnovo\s+projeto\b/gi,
  /\bbloco\s+de\s+foco\s*\d*\b/gi,
  /\bop[cç][aã]o\s+\d+\b/gi,
  /\bprojeto\s+escolhido\b/gi,
  /\btarefa\s+gen[eé]rica\b/gi,
];

const HYDRATION_OR_ACTIVE_BREAK_RE =
  /\b(beber\s+[aá]gua|tomar\s+[aá]gua|hidrata[cç][aã]o|copo\s+d['e]?\s*[aá]gua|lembrar\s+de\s+beber\s+[aá]gua|pausa\s+para\s+[aá]gua)\b/i;

const EXISTING_HYDRATION_HABIT_RE =
  /\b(hidrata[cç][aã]o|[aá]gua|pausas?\s+ativas?)\b/i;

/**
 * R4 Guard: Cleans up mission/event titles, removes generic placeholders
 * ("Bloco de foco 1", "do Novo Projeto", "Opção 1"), eliminates duplicated
 * segments ("X — X" or "X: X"), and injects a concrete chosenCanonicalTitle
 * when available.
 */
export function sanitizeCanonicalTitle(
  rawTitle: string,
  chosenCanonicalTitle?: string
): string {
  const concreteChosen = chosenCanonicalTitle
    ? stripDuplicateTitleSegments(chosenCanonicalTitle.trim())
    : '';

  let title = (rawTitle || '').trim();
  if (!title && concreteChosen) {
    return concreteChosen;
  }

  // If concreteChosen is present, replace placeholder fragments with concreteChosen
  if (concreteChosen) {
    let replacedPlaceholder = false;
    if (/\s*[-—:]?\s*\bdo\s+novo\s+projeto\b/i.test(title)) {
      title = title.replace(/\s*[-—:]?\s*\bdo\s+novo\s+projeto\b/gi, ` — ${concreteChosen}`);
      replacedPlaceholder = true;
    } else {
      for (const pattern of PLACEHOLDER_PATTERNS) {
        if (pattern.test(title)) {
          title = title.replace(pattern, concreteChosen);
          replacedPlaceholder = true;
        }
      }
    }
    // If title was purely generic or doesn't mention concreteChosen at all, prefix or replace cleanly
    const normTitle = normalizeForCompare(title);
    const normChosen = normalizeForCompare(concreteChosen);
    if (!normTitle || isPurePlaceholder(title)) {
      title = concreteChosen;
    } else if (!replacedPlaceholder && !normTitle.includes(normChosen)) {
      title = `${concreteChosen} — ${title}`;
    }
  } else {
    // Strip dangling placeholder suffixes like "— do Novo Projeto"
    title = title
      .replace(/\s*[-—:]\s*(?:do\s+)?novo\s+projeto\b/gi, '')
      .replace(/\b(?:do\s+)?novo\s+projeto\s*[-—:]\s*/gi, '')
      .replace(/^bloco\s+de\s+foco\s*\d*\s*[-—:]\s*/i, '')
      .replace(/^op[cç][aã]o\s+\d+\s*[-—:]\s*/i, '');

    if (isPurePlaceholder(title)) {
      title = 'Sessão de Foco Estruturada';
    }
  }

  title = stripDuplicateTitleSegments(title);
  return title || concreteChosen || 'Sessão de Foco';
}

function isPurePlaceholder(title: string): boolean {
  const norm = normalizeForCompare(title);
  return (
    !norm ||
    /^bloco de foco\s*\d*$/.test(norm) ||
    /^(do )?novo projeto$/.test(norm) ||
    /^opcao\s*\d+$/.test(norm)
  );
}

function normalizeForCompare(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function stripDuplicateTitleSegments(raw: string): string {
  let cleaned = raw
    .replace(/\s{2,}/g, ' ')
    .replace(/^[-—:\s]+|[-—:\s]+$/g, '')
    .trim();

  // Split on em-dash / double-dash / spaced hyphen separators and collapse repeated segments while keeping internal colons ("Foco: ...")
  const parts = cleaned
    .split(/\s*(?:—|--|\s-\s)\s*/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length <= 1) {
    return cleaned;
  }

  const deduped: string[] = [];
  for (const part of parts) {
    const normPart = normalizeForCompare(part);
    if (!normPart) continue;
    const alreadyExists = deduped.some((existing) => {
      const normExisting = normalizeForCompare(existing);
      return normExisting === normPart || normExisting.includes(normPart);
    });
    if (!alreadyExists) {
      deduped.push(part);
    }
  }

  return deduped.join(' — ');
}

function isBreakLikeBlock(block: RawPlanBlockInput): boolean {
  if (block.isBreak) return true;
  const norm = normalizeForCompare(block.title);
  return /^(pausa|intervalo|descanso|alongamento)\b/.test(norm);
}

/**
 * R5 + R7 Linter:
 * 1. Deduplicates hydration/water blocks against existing daily habits (e.g. "Hidratação & Pausas Ativas")
 *    or multiple hydration blocks in the same plan, folding them into the focus block's notes.
 * 2. Coalesces multi-slice focus sessions (e.g., 5h night session split into 11 Pomodoro/micro-cards or blocks < 45min)
 *    into a single Macro-Block with subtasks & notes.
 * 3. Resolves every block's time window using IANA timezone + D+1 overnight rollover.
 */
export function lintAndCoalescePlanBlocks(params: {
  rawBlocks: RawPlanBlockInput[];
  existingHabits: OrionMetaItemSnapshot[];
  existingTodayItems?: OrionMetaItemSnapshot[];
  anchor: OrionTemporalAnchor;
  chosenCanonicalTitle?: string;
  coalesceMacroBlocks?: boolean;
  sessionStartMinutes?: number;
  sessionBaseDate?: string;
}): PlanLintResult {
  const warnings: string[] = [];
  const deduplicatedHabitNotes: string[] = [];
  const coalesceEnabled = params.coalesceMacroBlocks !== false;

  const hasExistingHydrationHabit =
    params.existingHabits.some((h) => EXISTING_HYDRATION_HABIT_RE.test(h.title)) ||
    (params.existingTodayItems || []).some(
      (i) => (i.isHabit || i.kind === 'habit') && EXISTING_HYDRATION_HABIT_RE.test(i.title)
    );

  const nonHydrationBlocks: RawPlanBlockInput[] = [];
  const hydrationBlocks: RawPlanBlockInput[] = [];

  for (const blk of params.rawBlocks) {
    if (HYDRATION_OR_ACTIVE_BREAK_RE.test(blk.title)) {
      hydrationBlocks.push(blk);
    } else {
      nonHydrationBlocks.push(blk);
    }
  }

  // R5 Habit Deduplication Rule:
  // If user already has a hydration habit ("Hidratação & Pausas Ativas"), OR if there are focus blocks
  // alongside hydration reminders, fold hydration into the focus block's notes instead of spamming standalone cards!
  if (hydrationBlocks.length > 0 && (hasExistingHydrationHabit || nonHydrationBlocks.length > 0)) {
    const habitName =
      params.existingHabits.find((h) => EXISTING_HYDRATION_HABIT_RE.test(h.title))?.title ||
      'Hidratação & Pausas Ativas';
    const note = hasExistingHydrationHabit
      ? `Lembrete de hidratação vinculado ao hábito "${habitName}" (pausas para água a cada ciclo de foco).`
      : 'Lembrete integrado: manter água por perto e hidratar-se a cada ciclo de 50 min.';
    deduplicatedHabitNotes.push(note);
  } else if (hydrationBlocks.length > 1 && nonHydrationBlocks.length === 0) {
    // Even if user only asked for water reminders and has no existing habit, never create 5 separate cards—keep at most 1
    nonHydrationBlocks.push(hydrationBlocks[0]);
    deduplicatedHabitNotes.push(
      `${hydrationBlocks.length} lembretes de hidratação consolidados em 1 único card.`
    );
  } else if (hydrationBlocks.length === 1 && nonHydrationBlocks.length === 0) {
    nonHydrationBlocks.push(hydrationBlocks[0]);
  }

  const workingRaw =
    nonHydrationBlocks.length > 0 ? nonHydrationBlocks : params.rawBlocks.slice(0, 1);

  // Determine session start time for overnight D+1 anchoring
  let sessionStartMinutes = params.sessionStartMinutes;
  let sessionBaseDate = params.sessionBaseDate;
  for (const blk of workingRaw) {
    if (blk.startTime) {
      const hm = parseHmToMinutes(blk.startTime);
      if (hm && sessionStartMinutes === undefined) {
        sessionStartMinutes = hm.totalMinutes;
        sessionBaseDate = blk.date || params.anchor.todayDate;
      }
    }
  }

  // First resolve each block's time window and canonical title
  const resolvedIndividual: LintedPlanBlock[] = workingRaw.map((blk, idx) => {
    const isBreak = isBreakLikeBlock(blk);
    const win = resolveTimeWindow({
      baseDate: blk.date,
      startTime: blk.startTime || params.anchor.currentTimeHm,
      endTime: blk.endTime,
      durationMinutes: blk.durationMinutes,
      anchor: params.anchor,
      sessionStartMinutes,
      sessionBaseDate,
    });

    const cleanTitle = isBreak
      ? stripDuplicateTitleSegments(blk.title.trim())
      : sanitizeCanonicalTitle(
          blk.canonicalTitle || blk.title,
          params.chosenCanonicalTitle
        );

    const baseNotes = (blk.notes || '').trim();
    const mergedNotes =
      !isBreak && deduplicatedHabitNotes.length > 0 && idx === 0
        ? [baseNotes, ...deduplicatedHabitNotes].filter(Boolean).join(' • ')
        : baseNotes;

    return {
      blockId: blk.blockId || `block-${Date.now()}-${idx + 1}`,
      title: cleanTitle,
      canonicalTitle: cleanTitle,
      category: blk.category || (isBreak ? 'Saúde' : 'Foco'),
      priority: blk.priority || (isBreak ? 'medium' : 'high'),
      date: win.anchorDate,
      startTime: win.startTime,
      endTime: win.endTime,
      startIso: win.startIso,
      endIso: win.endIso,
      durationMinutes: win.durationMinutes,
      rolloverNextDay: win.rolloverNextDay,
      subtasks: [...(blk.subtasks || [])],
      notes: mergedNotes,
      isBreak,
      hasExplicitSchedule: blk.hasExplicitSchedule !== false,
    };
  });

  // Check if we should coalesce micro-blocks into 1 Macro-Block (R5)
  const focusBlocks = resolvedIndividual.filter((b) => !b.isBreak);
  const breakBlocks = resolvedIndividual.filter((b) => b.isBreak);

  const hasMicroFocusSlices =
    focusBlocks.length > 1 &&
    focusBlocks.some((b) => b.durationMinutes < 45);
  const hasExcessiveBlockCount =
    resolvedIndividual.length > 2 &&
    focusBlocks.length >= 2;

  if (coalesceEnabled && (hasMicroFocusSlices || hasExcessiveBlockCount)) {
    const firstBlock = focusBlocks[0] || resolvedIndividual[0];
    const lastBlock =
      focusBlocks[focusBlocks.length - 1] ||
      resolvedIndividual[resolvedIndividual.length - 1];

    const macroWindow = resolveTimeWindow({
      baseDate: firstBlock.date,
      startTime: firstBlock.startTime,
      endTime: lastBlock.endTime,
      anchor: params.anchor,
      sessionStartMinutes,
      sessionBaseDate,
    });

    const macroTitle = sanitizeCanonicalTitle(
      params.chosenCanonicalTitle || firstBlock.canonicalTitle,
      params.chosenCanonicalTitle
    );

    const collectedSubtasks: string[] = [];
    for (const blk of resolvedIndividual) {
      if (blk.isBreak) {
        collectedSubtasks.push(`Pausa ativa (${blk.startTime}–${blk.endTime})`);
      } else {
        collectedSubtasks.push(
          `${blk.startTime}–${blk.endTime}: ${blk.title}`
        );
      }
      for (const sub of blk.subtasks) {
        if (!collectedSubtasks.includes(sub)) {
          collectedSubtasks.push(sub);
        }
      }
    }

    const combinedNotes = Array.from(
      new Set([
        ...resolvedIndividual.map((b) => b.notes).filter(Boolean),
        ...deduplicatedHabitNotes,
        `Sessão consolidada em Macro-Bloco (${macroWindow.startTime}–${macroWindow.endTime}) com ciclos de foco e pausas internas.`,
      ])
    ).join(' • ');

    const macroBlock: LintedPlanBlock = {
      blockId: firstBlock.blockId,
      title: macroTitle,
      canonicalTitle: macroTitle,
      category: firstBlock.category,
      priority: firstBlock.priority,
      date: macroWindow.anchorDate,
      startTime: macroWindow.startTime,
      endTime: macroWindow.endTime,
      startIso: macroWindow.startIso,
      endIso: macroWindow.endIso,
      durationMinutes: macroWindow.durationMinutes,
      rolloverNextDay: macroWindow.rolloverNextDay,
      subtasks: collectedSubtasks,
      notes: combinedNotes,
      isBreak: false,
      hasExplicitSchedule: firstBlock.hasExplicitSchedule,
    };

    return {
      blocks: [macroBlock],
      coalesced: true,
      deduplicatedHabitNotes,
      warnings,
    };
  }

  // If there is 1 focus block and at most 1 explicit break (e.g. "foco até 01:30 e pausa às 00:40"),
  // keep them as-is with their resolved D/D+1 dates!
  if (focusBlocks.length === 1 && breakBlocks.length > 1 && coalesceEnabled) {
    // Coalesce multiple breaks into 1 break or fold extra breaks into notes
    return {
      blocks: [focusBlocks[0], breakBlocks[0]],
      coalesced: true,
      deduplicatedHabitNotes,
      warnings,
    };
  }

  return {
    blocks: resolvedIndividual,
    coalesced: false,
    deduplicatedHabitNotes,
    warnings,
  };
}
