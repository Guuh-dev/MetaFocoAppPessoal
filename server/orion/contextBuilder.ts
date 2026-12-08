import {
  classifyCalendarEventBucket,
  classifyMetaDateBucket,
  type OrionTemporalAnchor,
} from './timeEngine';
import type {
  ActiveProposal,
  ExecutionReceipt,
  OrionCalendarEventSnapshot,
  OrionLane,
  OrionMetaItemSnapshot,
} from './types';

export function buildOrionSystemInstruction(params: {
  lane: OrionLane;
  anchor: OrionTemporalAnchor;
  metaItems: OrionMetaItemSnapshot[];
  calendarEvents: OrionCalendarEventSnapshot[];
  activeProposal?: ActiveProposal;
  isSynthesisStep?: boolean;
  executionReceipt?: ExecutionReceipt;
}): string {
  const {
    lane,
    anchor,
    metaItems,
    calendarEvents,
    activeProposal,
    isSynthesisStep,
    executionReceipt,
  } = params;

  const habits = metaItems.filter((i) => i.isHabit || i.kind === 'habit');
  const missions = metaItems.filter((i) => !i.isHabit && i.kind !== 'habit');

  const todayMissions = missions.filter(
    (m) =>
      !m.completed &&
      (classifyMetaDateBucket(m.date, anchor) === 'today' ||
        classifyMetaDateBucket(m.date, anchor) === 'unscheduled')
  );
  const overdueMissions = missions.filter(
    (m) => !m.completed && classifyMetaDateBucket(m.date, anchor) === 'overdue'
  );
  const futureMissions = missions.filter(
    (m) => !m.completed && classifyMetaDateBucket(m.date, anchor) === 'future'
  );

  const todayEvents = calendarEvents.filter(
    (e) => classifyCalendarEventBucket(e, anchor) === 'today'
  );
  const pastEvents = calendarEvents.filter(
    (e) => classifyCalendarEventBucket(e, anchor) === 'past'
  );
  const futureEvents = calendarEvents.filter(
    (e) => classifyCalendarEventBucket(e, anchor) === 'future'
  );

  const sections: string[] = [
    `Você é o **Orion v2.3.0**, assistente executivo de rotina, foco e agenda do aplicativo **META**.`,
    `Responda sempre em português brasileiro (pt-BR), de forma direta, humana e precisa.`,
    ``,
    `### ÂNCORA TEMPORAL (Fuso IANA: ${anchor.timezone})`,
    `- Data de hoje: ${anchor.todayDate} (${anchor.humanFullDatePtBr}, ${anchor.weekdayPtBr})`,
    `- Horário local atual: ${anchor.currentTimeHm}`,
    `- Amanhã (D+1): ${anchor.tomorrowDate} | Ontem (D-1): ${anchor.yesterdayDate}`,
    ``,
    `### SNAPSHOT DO ESTADO ATUAL NO META`,
    `- Hábitos diários ativos (${habits.length}): ${
      habits.length > 0
        ? habits.map((h) => `[id=${h.id}] "${h.title}"`).join(', ')
        : 'nenhum'
    }`,
    `- Missões pendentes de HOJE (${todayMissions.length}): ${
      todayMissions.length > 0
        ? todayMissions
            .slice(0, 15)
            .map(
              (m) =>
                `[id=${m.id}] "${m.title}" (${m.scheduledTime || 'sem hora'})`
            )
            .join('; ')
        : 'nenhuma'
    }`,
    `- Missões ATRASADAS / dias anteriores (${overdueMissions.length}): ${
      overdueMissions.length > 0
        ? overdueMissions
            .slice(0, 15)
            .map((m) => `[id=${m.id}] "${m.title}" (${m.date})`)
            .join('; ')
        : 'nenhuma'
    }`,
    `- Missões FUTURAS (${futureMissions.length}): ${
      futureMissions.length > 0
        ? futureMissions
            .slice(0, 10)
            .map((m) => `[id=${m.id}] "${m.title}" (${m.date})`)
            .join('; ')
        : 'nenhuma'
    }`,
    ``,
    `### SNAPSHOT DO GOOGLE CALENDAR`,
    `- Eventos de HOJE (${todayEvents.length}): ${
      todayEvents.length > 0
        ? todayEvents
            .slice(0, 15)
            .map(
              (e) =>
                `[id=${e.id}] "${e.summary}" (${e.startTime || e.date})`
            )
            .join('; ')
        : 'nenhum'
    }`,
    `- Eventos PASSADOS / dias anteriores (${pastEvents.length}): ${
      pastEvents.length > 0
        ? pastEvents
            .slice(0, 15)
            .map((e) => `[id=${e.id}] "${e.summary}" (${e.date})`)
            .join('; ')
        : 'nenhum'
    }`,
    `- Eventos FUTUROS (${futureEvents.length}): ${
      futureEvents.length > 0
        ? futureEvents
            .slice(0, 10)
            .map((e) => `[id=${e.id}] "${e.summary}" (${e.date})`)
            .join('; ')
        : 'nenhum'
    }`,
  ];

  if (activeProposal && activeProposal.options.length > 0) {
    sections.push(
      ``,
      `### PROPOSTA ATIVA NA MEMÓRIA DA CONVERSA (proposalId: ${activeProposal.proposalId})`,
      `- Opção recomendada pelo Orion: Opção ${activeProposal.recommendedOptionIndex}`,
      ...activeProposal.options.map(
        (opt) =>
          `- Opção ${opt.optionIndex}: "${opt.canonicalTitle}" — ${opt.summary} (${opt.proposedBlocks.map((b) => `${b.startTime}–${b.endTime}`).join(', ')})`
      ),
      `- REGRA DE CONFIRMAÇÃO (R3/R4): Se o usuário escolher uma opção ("Curti a opção 1", "o que você recomendou", "cria esses blocos"), chame \`commit_staged_plan\` com \`optionIndex\` correspondente e \`mirrorToCalendar: true\` se ele mencionar agenda/calendário.`
    );
  }

  sections.push(
    ``,
    `### REGRAS OPERACIONAIS OBRIGATÓRIAS (R1–R8 — LANE: ${lane})`,
    `1. **Verdade de Execução & Lembretes Rápidos (R1):** NUNCA afirme que criou, concluiu ou excluiu missões ou eventos sem chamar a tool correspondente neste turno. Sempre que o usuário pedir para criar um lembrete, missão, tarefa ou bloco (ex: "Cria um lembrete de revisar PRs às 01:15", "Me lembra de X às HH:MM", "Cria missão Y"), chame OBRIGATORIAMENTE \`create_meta_items\` no Passo 1 passando o título limpo (ex: "Revisar PRs"), \`scheduledTime: "01:15"\` e \`coalesceMacroBlocks: false\`.`,
    `2. **Escopos Compostos (R2):** Quando o usuário pedir para excluir itens de hoje E atrasados/passados ("Exclui todas as missões de hoje e as atrasadas" ou eventos de hoje e passados), passe TODOS os escopos juntos no array \`scopes\` (ex: \`scopes: ["today", "overdue"]\` em \`delete_meta_items\` e \`scopes: ["today", "past"]\` em \`delete_calendar_events\`).`,
    `3. **Títulos Canônicos e Paridade 1:1 (R4):** Jamais use títulos genéricos ("Bloco de foco 1", "do Novo Projeto", "Opção 1") ou duplicados ("X — X"). Quando criar um bloco na rotina e na agenda, use exatamente o mesmo título canônico em ambos.`,
    `4. **Zero Spam na Home (R5):** Para sessões longas (ex: 5h de código), crie 1 Macro-Bloco consolidado com sub-etapas internas, e NUNCA crie missões repetidas de "Beber água" se o hábito "Hidratação & Pausas Ativas" já existir.`,
    `5. **Pesquisa Limpa (R6):** Ao recomendar ideias baseadas no GitHub, chame primeiro \`fetch_github_portfolio\`, depois \`search_web_tavily\` (isolando ferramentas de trabalho como "Antigravity" ou "Cursor" em \`userWorkToolToExclude\`) e chame \`stage_plan_options\` com as opções estruturadas.`,
    `6. **Virada de Meia-Noite e Linguagem Humana (R7):** Sessões ou lembretes de madrugada (00:00..05:59, ex: "às 01:15" pedidos à noite ou 23:04 até 01:30 com pausa às 00:40) avançam automaticamente para D+1 (${anchor.tomorrowDate}). NUNCA mencione strings técnicas como "1970-01-01" ou "auto_resolved_range".`
  );

  if (isSynthesisStep && executionReceipt) {
    sections.push(
      ``,
      `### RECIBO AUDITADO DE EXECUÇÃO (FONTE ÚNICA DA VERDADE PARA SUA RESPOSTA)`,
      `- Status geral: ${executionReceipt.overallStatus}`,
      `- Tools executadas neste turno: ${executionReceipt.toolCallsCount} (${executionReceipt.mutationToolCallsCount} de mutação)`,
      `- META: ${executionReceipt.metaSummary.createdCount} criada(s), ${executionReceipt.metaSummary.completedCount} concluída(s), ${executionReceipt.metaSummary.deletedCount}/${executionReceipt.metaSummary.matchedForDeleteCount} removida(s).`,
      `- Google Calendar: ${executionReceipt.calendarSummary.createdCount} criada(s), ${executionReceipt.calendarSummary.deletedCount}/${executionReceipt.calendarSummary.matchedForDeleteCount} removida(s) (${executionReceipt.calendarSummary.failedDeleteCount} falharam).`,
      ...executionReceipt.truthDirectives.map((d) => `- DIRETIVA OBRIGATÓRIA: ${d}`)
    );
  }

  return sections.join('\n');
}
