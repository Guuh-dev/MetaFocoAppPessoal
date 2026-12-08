export interface OrionDateScope {
  kind: 'date' | 'range' | 'all';
  startDate?: string;
  endDate?: string;
  isPastScope?: boolean;
  includePastOrOverdue?: boolean;
}

function normalizeIntentText(text: string): string {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9/:-]+/g, ' ')
    .trim();
}

function addDays(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function validDate(year: number, month: number, day: number): string | undefined {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    month < 1 ||
    month > 12 ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return undefined;
  }
  return date.toISOString().slice(0, 10);
}

export function isPastOrOverdueScopePrompt(text: string): boolean {
  const normalized = normalizeIntentText(text);
  return /\b(atrasad[oa]s?|vencid[oa]s?|dias?\s+passad[oa]s?|dias?\s+anteriores?|anteriores|passad[oa]s?)\b/.test(
    normalized,
  );
}

export function isCompoundTodayAndPastDeletePrompt(text: string): boolean {
  const normalized = normalizeIntentText(text);
  const destructive =
    /\b(exclu\w*|apag\w*|limp\w*|remov\w*|delet\w*|cance\w*|zer\w*|reset\w*)\b/.test(normalized);
  if (!destructive || !isPastOrOverdueScopePrompt(text)) return false;
  return /\b(?:missoes|tarefas|rotinas|tudo|todas|todos|eventos|compromissos)\s+(?:de\s+)?hoje\b|\bhoje\s+e\s+(?:as?\s+|os?\s+)?(?:atrasad|passad|vencid|anteriores)\w*|\b(?:atrasad|passad|vencid|anteriores)\w*\s+e\s+(?:as?\s+|os?\s+)?(?:de\s+)?hoje\b/.test(
    normalized,
  );
}

export function resolveOrionDateScope(text: string, todayStr: string): OrionDateScope | undefined {
  const normalized = normalizeIntentText(text);
  const [year, month, day] = todayStr.split('-').map(Number);

  if (/\b(?:proxima\s+)?semana\b/.test(normalized)) {
    const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    const mondayOffset = weekday === 0 ? -6 : 1 - weekday;
    const nextWeek = /\bproxima\s+semana\b/.test(normalized);
    const startDate = addDays(todayStr, mondayOffset + (nextWeek ? 7 : 0));
    return { kind: 'range', startDate, endDate: addDays(startDate, 6) };
  }

  const iso = normalized.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) {
    const date = validDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    if (date) return { kind: 'date', startDate: date, endDate: date };
  }

  const dayMonth = normalized.match(/\b([0-3]?\d)\/([01]?\d)(?:\/(\d{2,4}))?\b/);
  if (dayMonth) {
    const targetMonth = Number(dayMonth[2]);
    let targetYear = dayMonth[3] ? Number(dayMonth[3]) : year;
    if (targetYear < 100) targetYear += 2000;
    if (!dayMonth[3] && targetMonth < month && month - targetMonth > 6) targetYear += 1;
    const date = validDate(targetYear, targetMonth, Number(dayMonth[1]));
    if (date) return { kind: 'date', startDate: date, endDate: date };
  }

  if (/\bdepois de amanha\b/.test(normalized)) {
    const date = addDays(todayStr, 2);
    return { kind: 'date', startDate: date, endDate: date };
  }
  if (/\bamanha\b/.test(normalized)) {
    const date = addDays(todayStr, 1);
    return { kind: 'date', startDate: date, endDate: date };
  }
  if (/\bhoje\b/.test(normalized)) {
    return {
      kind: 'date',
      startDate: todayStr,
      endDate: todayStr,
      includePastOrOverdue: isCompoundTodayAndPastDeletePrompt(text),
    };
  }
  if (/\bontem\b/.test(normalized)) {
    const date = addDays(todayStr, -1);
    return { kind: 'date', startDate: date, endDate: date };
  }

  const weekdays = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
  const weekdayMatch = normalized.match(
    /\b(proxima\s+)?(domingo|segunda(?:\s+feira)?|terca(?:\s+feira)?|quarta(?:\s+feira)?|quinta(?:\s+feira)?|sexta(?:\s+feira)?|sabado)\b/,
  );
  if (weekdayMatch) {
    const targetWeekday = weekdays.findIndex((name) => weekdayMatch[2].startsWith(name));
    const currentWeekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    let offset = (targetWeekday - currentWeekday + 7) % 7;
    if (offset === 0 || weekdayMatch[1]) offset += 7;
    const date = addDays(todayStr, offset);
    return { kind: 'date', startDate: date, endDate: date };
  }

  if (isPastOrOverdueScopePrompt(text)) {
    return {
      kind: 'range',
      endDate: addDays(todayStr, -1),
      isPastScope: true,
    };
  }

  if (/\b(tudo|todos|todas|inteir[oa]s?|complet[oa]s?|geral)\b/.test(normalized)) {
    return { kind: 'all' };
  }
  return undefined;
}

export function isBulkDeleteIntent(text: string): boolean {
  const normalized = normalizeIntentText(text);
  const destructive =
    /\b(exclu\w*|apag\w*|limp\w*|remov\w*|delet\w*|cance\w*|zer\w*|reset\w*)\b/.test(normalized);
  if (!destructive) return false;
  if (/\b(duplicad\w*|repetid\w*|clonad\w*|dobrad\w*|deduplic\w*)\b/.test(normalized)) {
    return false;
  }

  return (
    isPastOrOverdueScopePrompt(text) ||
    /\b(tudo|todos|todas|inteir[oa]s?|complet[oa]s?|geral|dia)\b/.test(normalized) ||
    /\b(missoes|objetivos|tarefas|habitos|rotina|agenda|eventos?|compromissos?)\b/.test(normalized)
  );
}

export function isUniversalCalendarDeleteIntent(text: string): boolean {
  const normalized = normalizeIntentText(text);
  const destructive =
    /\b(exclu\w*|apag\w*|limp\w*|remov\w*|delet\w*|cance\w*|zer\w*|reset\w*)\b/.test(normalized);
  const asksForAll = /\b(tudo|todos|todas|inteir[oa]s?|complet[oa]s?|geral)\b/.test(normalized);
  const pluralCalendarItems = /\b(eventos|compromissos)\b/.test(normalized);
  const mentionsCalendar = /\b(agenda|calendario|google\s*calendar)\b/.test(normalized);
  const namesSingleCalendarItem = /\b(evento|compromisso)\s+(?:de\s+)?[a-z0-9]/.test(normalized);
  return (
    destructive &&
    (isPastOrOverdueScopePrompt(text) ||
      asksForAll ||
      pluralCalendarItems ||
      (mentionsCalendar && !namesSingleCalendarItem))
  );
}

export type OrionSubIntentKind =
  | 'delete_overdue_missions'
  | 'delete_scoped_missions'
  | 'create_focus_mission_with_notification'
  | 'create_hydration_reminders'
  | 'create_mission'
  | 'edit_missions'
  | 'mirror_google_calendar'
  | 'web_research'
  | 'gmail_action'
  | 'whatsapp_action'
  | 'memory_update';

export type OrionSubIntentStatus =
  | 'pending'
  | 'resolved'
  | 'queued_for_permission'
  | 'needs_clarification';

export interface OrionSubIntent {
  kind: OrionSubIntentKind;
  status: OrionSubIntentStatus;
  detail: string;
  timeHint?: string;
  dateHint?: string;
  wantsNotification?: boolean;
}

export function decomposeOrionSubIntents(
  userText: string,
  todayIso: string,
): OrionSubIntent[] {
  const norm = normalizeIntentText(userText || '');
  if (!norm) return [];

  const intents: OrionSubIntent[] = [];
  const dateScope = resolveOrionDateScope(userText, todayIso);
  const dateHint = dateScope?.startDate || todayIso;

  const hasDeleteVerb =
    /\b(exclu\w*|apag\w*|limp\w*|remov\w*|delet\w*|zerar|reset\w*)\b/.test(norm);
  const mentionsOverdue = /\b(atrasad[oa]s?|vencid[oa]s?)\b/.test(norm);
  const isCalendarOnly =
    /\b(google\s*calendar|calendario|eventos?|compromissos?)\b/.test(norm) &&
    !/\b(missoes|objetivos|tarefas|habitos|rotinas?)\b/.test(norm);

  if (hasDeleteVerb && mentionsOverdue && !isCalendarOnly) {
    intents.push({
      kind: 'delete_overdue_missions',
      status: 'pending',
      detail: 'Excluir rotinas/missões atrasadas',
    });
  } else if (isBulkDeleteIntent(userText) && !isCalendarOnly) {
    intents.push({
      kind: 'delete_scoped_missions',
      status: 'pending',
      detail: `Excluir missões no escopo (${dateHint})`,
      dateHint,
    });
  }

  const wantsNotification = /\b(notificac\w*|lembret\w*|alerta\w*|avis\w*)\b/.test(norm);
  const focusTimeMatch = norm.match(
    /\b(?:(?:as?|pras?|para\s+as?|quando\s+for)\s*)([01]?\d|2[0-3])\s*(?::\s*([0-5]\d)|h(?:\s*([0-5]\d))?)\b/i,
  );
  const focusTime = focusTimeMatch
    ? `${String(Number(focusTimeMatch[1])).padStart(2, '0')}:${String(
        Number(focusTimeMatch[2] ?? focusTimeMatch[3] ?? 0),
      ).padStart(2, '0')}`
    : undefined;
  const mentionsFocusBlock =
    /\b(focar|foco|deep\s*work|github|estudar|programar|trabalhar\s+no|sessao\s+de\s+foco)\b/.test(
      norm,
    ) &&
    (Boolean(focusTime) || /\b(quero|vou|cri[ae]\w*|coloc\w*|planej\w*|agend\w*)\b/.test(norm));

  if (mentionsFocusBlock && focusTime) {
    intents.push({
      kind: 'create_focus_mission_with_notification',
      status: 'pending',
      detail: `Criar bloco de foco às ${focusTime}${wantsNotification ? ' com notificação' : ''}`,
      timeHint: focusTime,
      dateHint,
      wantsNotification,
    });
  } else if (
    /\b(cri[ae]\w*|adicion\w*|agend\w*|coloc\w*|mont\w*)\s+(?:(?:uma?|nova?)\s+)?(?:missao|tarefa|bloco)\b/.test(
      norm,
    )
  ) {
    intents.push({
      kind: 'create_mission',
      status: 'pending',
      detail: 'Criar missão solicitada',
      timeHint: focusTime,
      dateHint,
      wantsNotification,
    });
  }

  const mentionsHydration =
    /\b(hidratac\w*|beber\s+agua|tomar\s+agua|agua\s+.*horari\w*|lembretes?\s+de\s+agua|lembretes?\s+de\s+hidratac\w*)\b/.test(
      norm,
    );
  if (mentionsHydration) {
    intents.push({
      kind: 'create_hydration_reminders',
      status: 'pending',
      detail: 'Criar lembretes de hidratação em horários livres do dia',
      dateHint,
      wantsNotification: true,
    });
  }

  if (
    /\b(mud\w*|alter\w*|edit\w*|troc\w*|remarc\w*|reagend\w*)\b/.test(norm) &&
    !/\b(suger\w*|sugest\w*)\b/.test(norm)
  ) {
    intents.push({
      kind: 'edit_missions',
      status: 'pending',
      detail: 'Editar ou reagendar missões existentes',
      dateHint,
    });
  }

  if (
    /\b(google\s*calendar|calendario)\b/.test(norm) &&
    /\b(jog\w*|espelh\w*|sincroniz\w*|adicion\w*|coloc\w*|cri[ae]\w*|exclu\w*|apag\w*|limp\w*|mud\w*)\b/.test(
      norm,
    )
  ) {
    intents.push({
      kind: 'mirror_google_calendar',
      status: 'pending',
      detail: 'Atualizar ou espelhar eventos no Google Calendar',
      dateHint,
    });
  }

  if (
    /\b(suger\w*|sugest\w*|pesquis\w*|busqu\w*|roteir\w*|boas\s+praticas|melhores\s+praticas|roadmap|como\s+funciona)\b/.test(
      norm,
    )
  ) {
    intents.push({
      kind: 'web_research',
      status: 'pending',
      detail: 'Pesquisar referências técnicas na web',
    });
  }

  if (/\b(gmail|e-?mail)\b/.test(norm) && /\b(envi\w*|mand\w*|arquiv\w*|lido)\b/.test(norm)) {
    intents.push({
      kind: 'gmail_action',
      status: 'pending',
      detail: 'Executar ação no Gmail',
    });
  }

  if (
    /\b(whatsapp|wpp|zap)\b/.test(norm) &&
    /\b(envi\w*|mand\w*|avis\w*|mensagem)\b/.test(norm)
  ) {
    intents.push({
      kind: 'whatsapp_action',
      status: 'pending',
      detail: 'Enviar mensagem no WhatsApp',
    });
  }

  if (/\b(anota\s+ai|lembra\s+que|salva\s+que|sempre\s+prefiro)\b/.test(norm)) {
    intents.push({
      kind: 'memory_update',
      status: 'pending',
      detail: 'Salvar preferência na Memória do Orion',
    });
  }

  return intents;
}

export interface OrionIntentCoverageReport {
  detected: OrionSubIntent[];
  covered: OrionSubIntent[];
  missing: OrionSubIntent[];
}

export function verifyOrionIntentCoverage(params: {
  intents: OrionSubIntent[];
  operacoesApp?: ReadonlyArray<{
    tipo?: string;
    missoes?: ReadonlyArray<{ titulo?: string; horario?: string; notificationEnabled?: boolean; lembrete?: boolean }>;
    ids?: ReadonlyArray<string>;
    escopo?: string;
  }>;
  acao?: { tipo?: string; eventosGoogleParaCriar?: unknown[]; eventosGoogleParaEditar?: unknown[]; eventosGoogleParaExcluir?: unknown[] } | null;
  acaoGmail?: { tipo?: string } | null;
  acaoWhatsApp?: { tipo?: string } | null;
  hasOverdueMissionsInState?: boolean;
}): OrionIntentCoverageReport {
  const {
    intents,
    operacoesApp = [],
    acao,
    acaoGmail,
    acaoWhatsApp,
    hasOverdueMissionsInState = true,
  } = params;

  const addMissions = operacoesApp
    .filter((op) => op.tipo === 'adicionar_missoes')
    .flatMap((op) => op.missoes || []);
  const hasDeleteOp = operacoesApp.some(
    (op) =>
      op.tipo === 'excluir_missoes' ||
      op.tipo === 'limpar_missoes' ||
      op.tipo === 'limpar_tudo_rotina',
  );
  const hasEditOp = operacoesApp.some((op) => op.tipo === 'editar_missoes');
  const hasCalOp = Boolean(
    acao &&
      acao.tipo === 'gerenciar_google_calendar' &&
      ((acao.eventosGoogleParaCriar?.length || 0) > 0 ||
        (acao.eventosGoogleParaEditar?.length || 0) > 0 ||
        (acao.eventosGoogleParaExcluir?.length || 0) > 0),
  );

  const covered: OrionSubIntent[] = [];
  const missing: OrionSubIntent[] = [];

  for (const intent of intents) {
    let isCovered = true;
    switch (intent.kind) {
      case 'delete_overdue_missions':
        isCovered = !hasOverdueMissionsInState || hasDeleteOp;
        break;
      case 'delete_scoped_missions':
        isCovered = hasDeleteOp;
        break;
      case 'create_focus_mission_with_notification': {
        const hasFocusMission = addMissions.some(
          (m) =>
            (intent.timeHint && m.horario === intent.timeHint) ||
            /\b(foco|focar|github|deep\s*work|estudo|sprint)\b/.test(
              normalizeIntentText(m.titulo || ''),
            ),
        );
        isCovered = hasFocusMission;
        break;
      }
      case 'create_hydration_reminders': {
        const hasHydrationMission = addMissions.some((m) =>
          /\b(hidrat\w*|agua|beber)\b/.test(normalizeIntentText(m.titulo || '')),
        );
        isCovered = hasHydrationMission;
        break;
      }
      case 'create_mission':
        isCovered = addMissions.length > 0;
        break;
      case 'edit_missions':
        isCovered = hasEditOp;
        break;
      case 'mirror_google_calendar':
        isCovered = hasCalOp;
        break;
      case 'gmail_action':
        isCovered = Boolean(acaoGmail && acaoGmail.tipo && acaoGmail.tipo !== 'nenhuma');
        break;
      case 'whatsapp_action':
        isCovered = Boolean(acaoWhatsApp && acaoWhatsApp.tipo === 'enviar_mensagem');
        break;
      case 'web_research':
      case 'memory_update':
        isCovered = true;
        break;
    }

    if (isCovered) {
      covered.push({
        ...intent,
        status:
          intent.kind === 'delete_overdue_missions' ||
          intent.kind === 'delete_scoped_missions' ||
          intent.kind === 'mirror_google_calendar' ||
          intent.kind === 'gmail_action' ||
          intent.kind === 'whatsapp_action'
            ? 'queued_for_permission'
            : 'resolved',
      });
    } else {
      missing.push({ ...intent, status: 'pending' });
    }
  }

  return { detected: intents, covered, missing };
}
