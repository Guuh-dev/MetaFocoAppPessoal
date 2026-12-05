export function normalizeTextKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

export function stripMarkdownAndLeadingEmojis(value: string): string {
  return value
    .replace(/[*_`]/g, '')
    .replace(/^[\p{Emoji_Presentation}\p{Extended_Pictographic}\u2600-\u27BF\uFE0F\u200D\s]+/gu, '')
    .trim();
}

export const METADATA_LABEL_PREFIX_RE =
  /^(horario|data|atributo|recompensa|objetivo|motivo|cor|local|descricao|dica|lembrete|calendario|agenda|status|prioridade)\s*:/i;

export const METADATA_ONLY_TITLE_RE =
  /^(horario|data|cor|local|objetivo|atributo|recompensa|lembrete):?$/i;

export function isMetadataSubBulletLabel(rawStripped: string): boolean {
  return METADATA_LABEL_PREFIX_RE.test(
    normalizeTextKey(stripMarkdownAndLeadingEmojis(rawStripped)),
  );
}

export function parseDayMonthToISO(dayStr: string, monthStr: string, todayStr: string): string {
  const day = Number(dayStr);
  const month = Number(monthStr);
  if (
    !Number.isFinite(day) ||
    !Number.isFinite(month) ||
    day < 1 ||
    day > 31 ||
    month < 1 ||
    month > 12
  ) {
    return todayStr;
  }
  const [baseYearStr, baseMonthStr] = todayStr.split('-');
  let year = Number(baseYearStr) || new Date().getFullYear();
  const baseMonth = Number(baseMonthStr) || 1;
  if (baseMonth >= 11 && month <= 2) {
    year += 1;
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(day)}`;
}

export interface MarkdownBulletEntry {
  stripped: string;
  combined: string;
  title: string;
  normTitle: string;
  timeMatch: RegExpMatchArray | null;
  dateMatch: RegExpMatchArray | null;
  durMatch: RegExpMatchArray | null;
}

/**
 * Parses top-level markdown bullets and collects their indented/metadata sub-bullets
 * cleanly for both mission suggestions and Google Calendar fallback recovery.
 */
export function parseMarkdownBulletEntries(
  markdownText: string,
  maxSubLines = 4,
): MarkdownBulletEntry[] {
  if (!markdownText || !markdownText.trim()) return [];
  const lines = markdownText.split(/\r?\n/);
  const entries: MarkdownBulletEntry[] = [];

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i].trim();
    if (!/^[-*•\d.)]+\s+/.test(rawLine)) continue;

    const stripped = rawLine.replace(/^[-*•\d.)]+\s+/, '').trim();
    if (isMetadataSubBulletLabel(stripped)) continue;

    let combined = stripped;
    for (let j = i + 1; j < lines.length && j <= i + maxSubLines; j++) {
      const nextTrim = lines[j].trim();
      if (!nextTrim) break;
      const nextStripped = nextTrim.replace(/^[-*•]+\s+/, '').trim();
      if (
        isMetadataSubBulletLabel(nextStripped) ||
        /^\s{2,}[-*•]/.test(lines[j]) ||
        /^\*[^*]+\*$/.test(nextTrim)
      ) {
        combined += ' ' + nextTrim;
      } else {
        break;
      }
    }

    const boldMatch = stripped.match(/\*\*([^*]{3,120})\*\*/);
    const rawTitle = boldMatch?.[1]?.trim() || stripped.split(/\s*(?:\(|\||—|–|\bàs\b)/i)[0].trim();
    const title = stripMarkdownAndLeadingEmojis(rawTitle);
    const normTitle = normalizeTextKey(title);

    if (
      title.length < 3 ||
      METADATA_LABEL_PREFIX_RE.test(normTitle) ||
      METADATA_ONLY_TITLE_RE.test(normTitle)
    ) {
      continue;
    }

    entries.push({
      stripped,
      combined,
      title,
      normTitle,
      timeMatch: combined.match(/(?:às|as|@|\b)\s*([01]?\d|2[0-3]):([0-5]\d)\b/i),
      dateMatch:
        combined.match(/\b(\d{4}-\d{2}-\d{2})\b/) ||
        combined.match(/\b(\d{1,2})\/(\d{1,2})\b/),
      durMatch: combined.match(/(\d{1,3})\s*(?:min|minutos?)\b/i),
    });
  }

  return entries;
}
