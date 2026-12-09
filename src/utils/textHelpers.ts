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

export function removePhantomAppActionLines(value: string): string {
  return String(value || '')
    .split(/\r?\n/)
    .filter((line) => {
      const withoutListMarker = line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '');
      const normalized = normalizeTextKey(stripMarkdownAndLeadingEmojis(withoutListMarker))
        .replace(/[.!?]+$/, '')
        .replace(/\s+/g, ' ')
        .trim();
      return !/^(?:adicionar|add)\s+(?:ao|no)\s+app\s+meta$/.test(normalized);
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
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

const META_EVENT_PREFIX_RE = /^\s*\[meta\]\s*/i;
const EMOJI_STRIP_GLOBAL_RE =
  /[\p{Emoji_Presentation}\p{Extended_Pictographic}\u2600-\u27BF\uFE0F\u200D]+/gu;

/**
 * Normalizes a mission or Google Calendar event title into a canonical key for deduplication
 * (strips `[META]` prefix, markdown markers, emojis, accents, extra spaces, and trailing colons).
 */
export function normalizeScheduleTitleKey(value: string): string {
  const withoutPrefix = String(value || '').replace(META_EVENT_PREFIX_RE, '');
  const withoutMarkdownAndEmoji = withoutPrefix
    .replace(/[*_`]/g, '')
    .replace(EMOJI_STRIP_GLOBAL_RE, ' ');
  const normalized = normalizeTextKey(withoutMarkdownAndEmoji)
    .replace(/\s+/g, ' ')
    .replace(/[:;.,\-–—]+$/, '')
    .trim();
  if (normalized) return normalized;
  return normalizeTextKey(withoutPrefix).replace(/\s+/g, ' ').trim();
}

/**
 * Normalizes a start time string (`HH:MM` or all-day) for schedule deduplication keys.
 */
export function normalizeScheduleTimeKey(
  value?: string | null,
  allDay?: boolean,
): string {
  if (allDay) return 'all-day';
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^dia\s+todo$/i.test(raw)) return 'all-day';
  const match = raw.match(/^([01]?\d|2[0-3]):([0-5]\d)/);
  if (match) {
    return `${match[1].padStart(2, '0')}:${match[2]}`;
  }
  return '';
}

/**
 * Builds an idempotency key from `(date, normalizedTitle, startTime)` so identical blocks
 * in the META app or Google Calendar are updated/deduplicated instead of duplicated.
 */
export function buildScheduleDedupKey(params: {
  date?: string | null;
  title?: string | null;
  startTime?: string | null;
  allDay?: boolean;
}): string | null {
  const dateKey = String(params.date || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
  const titleKey = normalizeScheduleTitleKey(String(params.title || ''));
  if (!titleKey) return null;
  const timeKey = normalizeScheduleTimeKey(params.startTime, params.allDay);
  return `${dateKey}::${timeKey}::${titleKey}`;
}

export type InlineMarkdownToken =
  | { type: 'text'; content: string }
  | { type: 'bold'; content: string }
  | { type: 'italic'; content: string }
  | { type: 'code'; content: string };

/**
 * Normalizes malformed or inline-collapsed Markdown from LLM responses so headings (`#`..`####`),
 * dividers (`---`), and bulleted bold labels (`* **App META:**` or `App META:*`) always render cleanly.
 */
export function normalizeOrionMarkdownFormatting(rawText: string): string {
  if (!rawText) return '';
  let text = String(rawText).replace(/\r\n/g, '\n');

  // 1. Repair stray single asterisk after a colon label (e.g., "App META:* 12 missões" or "*App META:*")
  text = text.replace(
    /(?:^|(?<=\s))\*(?=[A-Za-zÀ-ÿ0-9])([^*\n:]{1,40}:)\*(?!\*)/g,
    '**$1**',
  );
  text = text.replace(
    /(?<!\*)\b([A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9\s]{0,30}:)\*(?!\*)/g,
    '**$1**',
  );

  // 2. Break inline "* **Label:**" or "- **Label:**" glued after a colon/period onto a new bullet line
  text = text.replace(/([.!?:])[ \t]+[*•-][ \t]+(\*\*[^*\n]+\*\*)/g, '$1\n- $2');

  // 3. Separate inline "--- ### Heading" into proper divider + heading blocks
  text = text.replace(/[ \t]*---+[ \t]*(?=#{1,4}\s+)/g, '\n\n---\n\n');

  // 4. Separate inline "---" divider glued between sentences (avoiding table rows or frontmatter)
  text = text.replace(/([^\n|])[ \t]+---+[ \t]+([^\n|-])/g, '$1\n\n---\n\n$2');
  text = text.replace(/([^\n|])[ \t]+---+[ \t]*$/gm, '$1\n\n---');

  // 5. Separate inline headings (# to ####) glued after sentence text/punctuation/emojis
  text = text.replace(/([^\n#])[ \t]+(#{1,4}\s+[^\n]+)/g, '$1\n\n$2');

  // 6. Collapse excessive horizontal spaces while preserving line breaks
  text = text
    .split('\n')
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return text;
}

/**
 * Safely tokenizes inline markdown (`code`, **bold**, *italic*) into typed JSX-ready segments.
 */
export function parseInlineMarkdownTokens(line: string): InlineMarkdownToken[] {
  if (!line) return [];
  const cleanedLine = line
    .replace(/(?:^|(?<=\s))\*(?=[A-Za-zÀ-ÿ0-9])([^*\n:]{1,40}:)\*(?!\*)/g, '**$1**')
    .replace(/(?<!\*)\b([A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9\s]{0,30}:)\*(?!\*)/g, '**$1**');
  const parts = cleanedLine.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*|\*(?!\s)[^*\n]+(?<!\s)\*)/g);
  const tokens: InlineMarkdownToken[] = [];
  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      tokens.push({ type: 'code', content: part.slice(1, -1) });
    } else if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      tokens.push({ type: 'bold', content: part.slice(2, -2) });
    } else if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      tokens.push({ type: 'italic', content: part.slice(1, -1) });
    } else {
      tokens.push({ type: 'text', content: part });
    }
  }
  return tokens;
}

export type MarkdownMessageBlock =
  | { type: 'spacer' }
  | { type: 'hr' }
  | { type: 'heading'; level: 1 | 2 | 3 | 4; content: string }
  | { type: 'bullet'; content: string }
  | { type: 'ordered'; marker: string; content: string }
  | { type: 'paragraph'; content: string };

/**
 * Parses assistant message text into structured semantic blocks supporting
 * headings (# to ####), bullets (- / * / •), ordered lists (1.), dividers (---), and paragraphs.
 */
export function parseMarkdownMessageBlocks(content: string): MarkdownMessageBlock[] {
  const normalizedContent = normalizeOrionMarkdownFormatting(content);
  return normalizedContent.split(/\r?\n/).map((rawLine) => {
    const line = rawLine.trim();
    if (!line) return { type: 'spacer' };
    if (/^[-*_]{3,}$/.test(line)) return { type: 'hr' };

    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = Math.min(4, Math.max(1, headingMatch[1].length)) as 1 | 2 | 3 | 4;
      return { type: 'heading', level, content: headingMatch[2].trim() };
    }

    if (line.startsWith('- ') || line.startsWith('• ') || /^\*\s+/.test(line)) {
      return { type: 'bullet', content: line.replace(/^(?:-|•|\*)\s+/, '') };
    }

    const orderedMatch = line.match(/^(\d+\.)\s+(.+)$/);
    if (orderedMatch) {
      return { type: 'ordered', marker: orderedMatch[1], content: orderedMatch[2] };
    }

    return { type: 'paragraph', content: line };
  });
}

export const SCROLL_TO_BOTTOM_THRESHOLD_PX = 180;

export interface ScrollTarget {
  scrollHeight: number;
  clientHeight: number;
  scrollTop: number;
  scrollTo(options: ScrollToOptions): void;
}

export function scrollElementToBottom(
  element: ScrollTarget,
  behavior: ScrollBehavior = 'auto',
): void {
  const top = Math.max(0, element.scrollHeight - element.clientHeight);
  if (behavior === 'smooth') {
    element.scrollTo({ top, behavior });
  } else {
    element.scrollTop = top;
  }
}

export function forceScrollElementToBottom(
  getElement: () => ScrollTarget,
  requestFrame: (callback: FrameRequestCallback) => number,
  onReachedBottom?: () => void,
): void {
  scrollElementToBottom(getElement(), 'smooth');
  const ensureBottom = (framesRemaining: number) => {
    requestFrame(() => {
      const element = getElement();
      scrollElementToBottom(element, 'auto');
      const distanceFromBottom = element.scrollHeight - element.scrollTop - element.clientHeight;
      if (distanceFromBottom <= 16) {
        onReachedBottom?.();
      } else if (framesRemaining > 0) {
        ensureBottom(framesRemaining - 1);
      }
    });
  };
  ensureBottom(3);
}

export function shouldShowScrollToBottomButton(
  distanceFromBottom: number,
  thresholdPx: number = SCROLL_TO_BOTTOM_THRESHOLD_PX,
): boolean {
  return Number.isFinite(distanceFromBottom) && distanceFromBottom > thresholdPx;
}

/**
 * Matches sentences that falsely claim missions/alerts were already applied or added
 * to the META app (both active first-person and passive voice) when 0 mutations ran.
 */
export const PHANTOM_APPLIED_IN_META_SENTENCE_RE =
  /(?:^|(?<=[.\n!?]\s*))[^.\n!?]*?(?:(?:confira|veja|acompanhe)(?:\s+os\s+detalhes)?\s+(?:no|em)\s+(?:cart[aã]o|card)\s+abaixo|(?:cart[aã]o|card)\s+abaixo|alertas?\s+ativados?\s+no\s+app|lembretes?\s+e\s+s[ií]mbolos?\s+ativados?|(?:preparei|criei|adicionei|salvei|apliquei)\s+(?:as\s+|suas\s+)?miss[oõ]es(?:\s+com\s+(?:os\s+)?alertas?\s+visuais)?(?:\s+no\s+(?:app|meta))?|\bj[aá]\s+(?:organizei|apliquei|criei|agendei|salvei)\b[^.\n!?]*?\bno\s+(?:app\s+)?meta\b|\bapliquei\s+na\s+sua\s+grade\b|(?:todas\s+as\s+)?miss[oõ]es\s+(?:j[aá]\s+)?foram\s+(?:adicionadas|criadas|aplicadas|salvas|agendadas|organizadas|ativadas)\b|\bj[aá]\s+foram\s+(?:adicionad|criad|aplicad|salv|agendad|ativad)[ao]s\s+(?:no|ao)\s+(?:seu\s+)?(?:app\s+)?meta\b)[^.\n!?]*[.!?]?/gi;

/**
 * Safely closes or strips unbalanced `**` bold markers on each line so truncated
 * JSON/LLM outputs never leak raw `**` tokens into rendered chat bubbles.
 */
export function sanitizeUnbalancedMarkdownBold(text: string): string {
  if (!text || !text.includes('**')) return text;
  let inFence = false;
  return text
    .split('\n')
    .map((line) => {
      if (/^\s*```/.test(line)) {
        inFence = !inFence;
        return line;
      }
      if (inFence) return line;
      const matches = line.match(/\*\*/g);
      if (!matches || matches.length % 2 === 0) return line;
      const lastIdx = line.lastIndexOf('**');
      const before = line.slice(0, lastIdx);
      const after = line.slice(lastIdx + 2);
      if (!after.trim()) {
        return before.trimEnd();
      }
      const trailingPunctMatch = after.match(/^(.*?)([.!?:;,]+)\s*$/);
      if (trailingPunctMatch && trailingPunctMatch[1].trim()) {
        return `${before}**${trailingPunctMatch[1].trimEnd()}**${trailingPunctMatch[2]}`;
      }
      return `${before}**${after.trimEnd()}**`;
    })
    .join('\n');
}

