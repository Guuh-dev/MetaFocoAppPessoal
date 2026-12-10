import type { ExecutionReceipt, RenderReceipt } from './types';
import { normalizeOrionMarkdownFormatting } from '../../src/utils/textHelpers';

const TECHNICAL_LEAK_PATTERNS: RegExp[] = [
  /1970-01-01/gi,
  /auto_resolved_range/gi,
  /explicit_range/gi,
  /fullMutationResponseSchema/gi,
  /advisoryResponseSchema/gi,
];

/**
 * Sanitizes any accidental technical token from human-facing receipt strings
 * while preserving intentional multi-line markdown formatting.
 */
export function sanitizeHumanReceiptText(text: string): string {
  if (!text) return '';
  let cleaned = text;
  cleaned = cleaned.replace(
    /de\s+1970-01-01\s+(?:a|até)\s+(\d{4})-(\d{2})-(\d{2})/gi,
    'anteriores a $3/$2'
  );
  cleaned = cleaned.replace(/1970-01-01/g, 'datas anteriores');
  for (const pattern of TECHNICAL_LEAK_PATTERNS) {
    cleaned = cleaned.replace(pattern, '');
  }
  return cleaned
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Builds a clean, human-readable Portuguese RenderReceipt directly from the deterministic ExecutionReceipt.
 * Guarantees R1 (no fake confirmation) and R7 (zero technical string leaks).
 */
export function buildRenderReceipt(receipt: ExecutionReceipt): RenderReceipt {
  const bullets: string[] = [];
  let metaCardSummary: string | undefined;
  let calendarCardSummary: string | undefined;

  const { metaSummary, calendarSummary } = receipt;

  if (metaSummary.createdCount > 0) {
    const names = metaSummary.createdTitles.slice(0, 3).join(', ');
    const suffix =
      metaSummary.createdCount > 3 ? ` (+${metaSummary.createdCount - 3})` : '';
    const line =
      metaSummary.createdCount === 1
        ? `1 missão adicionada no META: ${names}`
        : `${metaSummary.createdCount} missões adicionadas no META: ${names}${suffix}`;
    bullets.push(sanitizeHumanReceiptText(line));
    metaCardSummary = sanitizeHumanReceiptText(line);
  }

  if (metaSummary.updatedCount > 0) {
    const updatedNames = (metaSummary.updatedTitles || []).slice(0, 3).join(', ');
    const suffix =
      metaSummary.updatedCount > 3 ? ` (+${metaSummary.updatedCount - 3})` : '';
    const namePart = updatedNames ? `: ${updatedNames}${suffix}` : '';
    const line =
      metaSummary.updatedCount === 1
        ? `1 missão atualizada no META${namePart}`
        : `${metaSummary.updatedCount} missões atualizadas no META${namePart}`;
    bullets.push(sanitizeHumanReceiptText(line));
    metaCardSummary = metaCardSummary
      ? `${metaCardSummary} • ${sanitizeHumanReceiptText(line)}`
      : sanitizeHumanReceiptText(line);
  }

  if (metaSummary.completedCount > 0) {
    const names = metaSummary.completedTitles.slice(0, 3).join(', ');
    const line =
      metaSummary.completedCount === 1
        ? `1 missão concluída no META: ${names}`
        : `${metaSummary.completedCount} missões concluídas no META: ${names}`;
    bullets.push(sanitizeHumanReceiptText(line));
    metaCardSummary = metaCardSummary
      ? `${metaCardSummary} • ${sanitizeHumanReceiptText(line)}`
      : sanitizeHumanReceiptText(line);
  }

  if (metaSummary.deletedCount > 0 || metaSummary.matchedForDeleteCount > 0) {
    const line =
      metaSummary.deletedCount === metaSummary.matchedForDeleteCount
        ? metaSummary.deletedCount === 1
          ? `1 missão removida do META`
          : `${metaSummary.deletedCount} missões removidas do META`
        : `${metaSummary.deletedCount} de ${metaSummary.matchedForDeleteCount} missões removidas do META`;
    bullets.push(sanitizeHumanReceiptText(line));
    metaCardSummary = metaCardSummary
      ? `${metaCardSummary} • ${sanitizeHumanReceiptText(line)}`
      : sanitizeHumanReceiptText(line);
  }

  if (calendarSummary.createdCount > 0) {
    const names = calendarSummary.createdTitles.slice(0, 3).join(', ');
    const line =
      calendarSummary.createdCount === 1
        ? `1 evento agendado no Google Calendar: ${names}`
        : `${calendarSummary.createdCount} eventos agendados no Google Calendar: ${names}`;
    bullets.push(sanitizeHumanReceiptText(line));
    calendarCardSummary = sanitizeHumanReceiptText(line);
  }

  if (calendarSummary.deletedCount > 0 || calendarSummary.matchedForDeleteCount > 0) {
    let line: string;
    if (calendarSummary.matchedForDeleteCount === 0) {
      line = 'Nenhum evento correspondente encontrado no Google Calendar para exclusão';
    } else if (
      calendarSummary.deletedCount === calendarSummary.matchedForDeleteCount &&
      calendarSummary.failedDeleteCount === 0
    ) {
      line =
        calendarSummary.deletedCount === 1
          ? '1 evento removido do Google Calendar'
          : `${calendarSummary.deletedCount} eventos removidos do Google Calendar`;
    } else {
      line = `${calendarSummary.deletedCount} de ${calendarSummary.matchedForDeleteCount} eventos removidos do Google Calendar (${calendarSummary.failedDeleteCount} falharam)`;
    }
    bullets.push(sanitizeHumanReceiptText(line));
    calendarCardSummary = calendarCardSummary
      ? `${calendarCardSummary} • ${sanitizeHumanReceiptText(line)}`
      : sanitizeHumanReceiptText(line);
  }

  if (receipt.proposalStaged && bullets.length === 0) {
    const count = receipt.proposalStaged.options.length;
    bullets.push(
      `${count} opções estruturadas preparadas — escolha uma opção para agendar no META e Google Calendar`
    );
  }

  const sanitizedWarnings = receipt.warnings
    .map((w) => sanitizeHumanReceiptText(w))
    .filter(Boolean);

  if (
    receipt.overallStatus === 'advisory' &&
    bullets.length === 0 &&
    !receipt.mutationRequestedByUser
  ) {
    return {
      visible: false,
      statusBadge: 'Nenhuma Alteração',
      headline: '',
      bullets: [],
      warnings: sanitizedWarnings,
    };
  }

  let statusBadge: RenderReceipt['statusBadge'] = 'Concluído';
  let headline = 'Ações executadas com sucesso';

  if (receipt.overallStatus === 'partial') {
    statusBadge = 'Parcial';
    headline = 'Execução concluída parcialmente';
  } else if (receipt.overallStatus === 'staged') {
    statusBadge = 'Proposta Pronta';
    headline = 'Opções preparadas para sua confirmação';
  } else if (receipt.overallStatus === 'failed') {
    statusBadge = 'Atenção';
    headline = 'Não foi possível concluir todas as ações solicitadas';
  } else if (receipt.overallStatus === 'noop') {
    statusBadge = 'Nenhuma Alteração';
    headline = receipt.mutationRequestedByUser
      ? 'Nenhum item correspondente foi alterado'
      : 'Nenhuma alteração realizada';
    if (bullets.length === 0 && receipt.mutationRequestedByUser) {
      bullets.push('Nenhuma missão ou evento correspondente encontrado para a ação solicitada.');
    }
  }

  return {
    visible: bullets.length > 0 || receipt.mutationRequestedByUser || sanitizedWarnings.length > 0,
    statusBadge,
    headline: sanitizeHumanReceiptText(headline),
    bullets,
    metaCardSummary,
    calendarCardSummary,
    warnings: sanitizedWarnings,
  };
}

/**
 * Post-execution guard that ensures the synthesized reply never violates R1
 * (claiming mutations happened when 0 occurred or hiding partial failures)
 * and never leaks R7 technical tokens.
 */
export function enforceReceiptTruthOnReply(
  rawReply: string,
  receipt: ExecutionReceipt,
  renderReceipt: RenderReceipt
): string {
  let reply = normalizeOrionMarkdownFormatting(
    sanitizeHumanReceiptText(rawReply || '')
  );

  // If user requested a mutation, 0 mutation tools ran (or 0 items changed), and no proposal was staged,
  // ensure we do not emit false confirmation statements.
  const totalAppliedMutations =
    receipt.metaSummary.createdCount +
    receipt.metaSummary.updatedCount +
    receipt.metaSummary.completedCount +
    receipt.metaSummary.deletedCount +
    receipt.calendarSummary.createdCount +
    receipt.calendarSummary.deletedCount;

  if (
    receipt.mutationRequestedByUser &&
    totalAppliedMutations === 0 &&
    !receipt.proposalStaged
  ) {
    const falseSuccessPattern =
      /\b(criei|adicionei|agendei|exclu[ií]|apaguei|removi|limpei|conclu[ií]|marquei como conclu[ií]d[ao]|tudo pronto e agendado|altera[çc][õo]es aplicadas)\b/i;

    if (!reply || falseSuccessPattern.test(reply)) {
      if (
        receipt.metaSummary.matchedForDeleteCount === 0 &&
        receipt.calendarSummary.matchedForDeleteCount === 0 &&
        receipt.mutationToolCallsCount > 0
      ) {
        return 'Verifiquei sua rotina e agenda, mas não encontrei missões ou eventos correspondentes ao filtro solicitado para alterar ou excluir.';
      }
      return 'Nenhuma alteração foi aplicada no META ou no Google Calendar neste turno. Confirme os itens ou o horário desejado para que eu execute a ação.';
    }
  }

  // If partial calendar deletion occurred, ensure the exact partial numbers appear in the response
  if (
    receipt.calendarSummary.matchedForDeleteCount > 0 &&
    receipt.calendarSummary.deletedCount < receipt.calendarSummary.matchedForDeleteCount
  ) {
    const partialNotice = `Removi ${receipt.calendarSummary.deletedCount} de ${receipt.calendarSummary.matchedForDeleteCount} eventos do Google Calendar (${receipt.calendarSummary.failedDeleteCount} não puderam ser excluídos).`;
    if (
      !reply.includes(
        `${receipt.calendarSummary.deletedCount} de ${receipt.calendarSummary.matchedForDeleteCount}`
      ) &&
      !reply.includes(
        `${receipt.calendarSummary.deletedCount}/${receipt.calendarSummary.matchedForDeleteCount}`
      )
    ) {
      reply = reply ? `${reply}\n\n${partialNotice}` : partialNotice;
    }
  }

  if (!reply && renderReceipt.bullets.length > 0) {
    return `${renderReceipt.headline}: ${renderReceipt.bullets.join('; ')}.`;
  }

  return reply;
}
