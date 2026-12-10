import { Type, type FunctionDeclaration } from '@google/genai';
import { z } from 'zod';
import type { OrionToolName } from '../types';

export const metaItemScopeEnum = z.enum([
  'today',
  'overdue',
  'future',
  'all',
  'date_range',
]);

export const calendarEventScopeEnum = z.enum([
  'today',
  'past',
  'future',
  'all',
  'date_range',
]);

export const listMetaItemsSchema = z.object({
  scopes: z.array(metaItemScopeEnum).min(1).default(['today']),
  status: z.enum(['pending', 'completed', 'all']).default('pending'),
  kind: z.enum(['mission', 'habit', 'goal', 'all']).default('all'),
  titleQuery: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
});

export const createMetaItemEntrySchema = z.object({
  title: z.string().min(2),
  kind: z
    .string()
    .optional()
    .transform((val): 'mission' | 'habit' | 'goal' => {
      const norm = String(val || 'mission').trim().toLowerCase();
      if (norm === 'habit' || norm === 'habito' || norm === 'hábito') return 'habit';
      if (norm === 'goal' || norm === 'meta') return 'goal';
      return 'mission';
    }),
  category: z.string().default('Foco'),
  priority: z
    .string()
    .optional()
    .transform((val): 'high' | 'medium' | 'low' => {
      const norm = String(val || 'high').trim().toLowerCase();
      if (norm === 'low' || norm === 'baixa') return 'low';
      if (norm === 'medium' || norm === 'media' || norm === 'média') return 'medium';
      return 'high';
    }),
  date: z.string().optional(),
  scheduledTime: z.string().optional(),
  startTime: z.string().optional(),
  time: z.string().optional(),
  horario: z.string().optional(),
  endTime: z.string().optional(),
  durationMinutes: z.number().int().positive().optional(),
  isHabit: z.boolean().optional(),
  subtasks: z.array(z.string()).default([]),
  notes: z.string().optional(),
  isBreak: z.boolean().optional(),
});

export const createMetaItemsSchema = z.object({
  items: z.array(createMetaItemEntrySchema).min(1),
  coalesceMacroBlocks: z.boolean().default(true),
});

export const updateMetaItemPatchSchema = z.object({
  targetId: z.string().optional(),
  titleMatch: z.string().optional(),
  newTitle: z.string().min(2).optional(),
  newDate: z.string().optional(),
  newTime: z.string().optional(),
  scheduledTime: z.string().optional(),
  durationMinutes: z.number().int().positive().max(480).optional(),
  category: z.string().optional(),
  priority: z
    .string()
    .optional()
    .transform((val): 'high' | 'medium' | 'low' | undefined => {
      if (!val) return undefined;
      const norm = val.trim().toLowerCase();
      if (norm === 'low' || norm === 'baixa') return 'low';
      if (norm === 'medium' || norm === 'media' || norm === 'média') return 'medium';
      if (norm === 'high' || norm === 'alta') return 'high';
      return undefined;
    }),
  notes: z.string().optional(),
  reason: z.string().optional(),
});

export const updateMetaItemsSchema = z.object({
  updates: z.array(updateMetaItemPatchSchema).min(1),
});

export const completeMetaItemsSchema = z.object({
  targetIds: z.array(z.string()).optional(),
  titleMatch: z.string().optional(),
  scopes: z.array(metaItemScopeEnum).default(['today', 'overdue']),
});

export const deleteMetaItemsSchema = z.object({
  scopes: z.array(metaItemScopeEnum).min(1),
  targetIds: z.array(z.string()).optional(),
  titleMatch: z.string().optional(),
  includeHabits: z.boolean().default(false),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
});

export const listCalendarEventsSchema = z.object({
  scopes: z.array(calendarEventScopeEnum).min(1).default(['today']),
  titleQuery: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
});

export const createCalendarEventEntrySchema = z.object({
  title: z.string().min(2),
  date: z.string().optional(),
  startTime: z.string().min(1),
  endTime: z.string().optional(),
  durationMinutes: z.number().int().positive().optional(),
  description: z.string().optional(),
});

export const createCalendarEventsSchema = z.object({
  events: z.array(createCalendarEventEntrySchema).min(1),
});

export const deleteCalendarEventsSchema = z.object({
  scopes: z.array(calendarEventScopeEnum).min(1),
  targetIds: z.array(z.string()).optional(),
  titleMatch: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
});

export const stagePlanOptionBlockSchema = z.object({
  title: z.string().min(2),
  category: z.string().default('Foco'),
  priority: z.enum(['high', 'medium', 'low']).default('high'),
  date: z.string().optional(),
  startTime: z.string().min(1),
  endTime: z.string().optional(),
  durationMinutes: z.number().int().positive().optional(),
  subtasks: z.array(z.string()).default([]),
  notes: z.string().optional(),
  isBreak: z.boolean().optional(),
});

export const stagePlanOptionEntrySchema = z.object({
  optionIndex: z.number().int().min(1).max(5),
  canonicalTitle: z.string().min(3),
  summary: z.string().min(3),
  whyItFits: z.string().optional(),
  stack: z.array(z.string()).optional(),
  domain: z.string().optional(),
  proposedBlocks: z.array(stagePlanOptionBlockSchema).default([]),
});

export const stagePlanOptionsSchema = z.object({
  topic: z.string().min(2),
  recommendedOptionIndex: z.number().int().min(1).default(1),
  options: z.array(stagePlanOptionEntrySchema).min(1),
});

export const commitStagedPlanSchema = z.object({
  proposalId: z.string().optional(),
  optionIndex: z.number().int().min(1).optional(),
  useRecommended: z.boolean().optional(),
  overrideDate: z.string().optional(),
  overrideStartTime: z.string().optional(),
  overrideEndTime: z.string().optional(),
  mirrorToCalendar: z.boolean().default(false),
  mirrorFocusBlocksOnly: z.boolean().optional(),
});

export const fetchGithubPortfolioSchema = z.object({
  username: z.string().optional(),
  forceRefresh: z.boolean().default(false),
});

export const searchWebTavilySchema = z.object({
  topic: z.string().min(2),
  stackFocus: z.array(z.string()).default([]),
  domainGap: z.string().optional(),
  userWorkToolToExclude: z.string().optional(),
});

export const saveUserMemorySchema = z.object({
  content: z.string().trim().min(5).max(300),
  category: z
    .enum(['rotina', 'objetivo', 'preferencia', 'estudo', 'restricao'])
    .default('preferencia'),
  layer: z.enum(['semantic', 'episodic', 'procedural']).optional(),
});

export const ORION_TOOL_ZOD_SCHEMAS: Record<OrionToolName, z.ZodTypeAny> = {
  list_meta_items: listMetaItemsSchema,
  create_meta_items: createMetaItemsSchema,
  update_meta_items: updateMetaItemsSchema,
  complete_meta_items: completeMetaItemsSchema,
  delete_meta_items: deleteMetaItemsSchema,
  list_calendar_events: listCalendarEventsSchema,
  create_calendar_events: createCalendarEventsSchema,
  delete_calendar_events: deleteCalendarEventsSchema,
  stage_plan_options: stagePlanOptionsSchema,
  commit_staged_plan: commitStagedPlanSchema,
  fetch_github_portfolio: fetchGithubPortfolioSchema,
  search_web_tavily: searchWebTavilySchema,
  save_user_memory: saveUserMemorySchema,
};

export const ORION_FUNCTION_DECLARATIONS: Record<OrionToolName, FunctionDeclaration> = {
  list_meta_items: {
    name: 'list_meta_items',
    description:
      'Lista missões, hábitos ou metas do aplicativo META filtrados por um ou mais escopos de data (today, overdue, future, all, date_range).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        scopes: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Escopos de data: today, overdue, future, all, date_range.',
        },
        status: {
          type: Type.STRING,
          description: 'Filtro de status: pending, completed, ou all.',
        },
        kind: {
          type: Type.STRING,
          description: 'Tipo de item: mission, habit, goal, ou all.',
        },
        titleQuery: {
          type: Type.STRING,
          description: 'Filtro opcional por texto do título.',
        },
        startDate: {
          type: Type.STRING,
          description: 'Data inicial YYYY-MM-DD caso use date_range.',
        },
        endDate: {
          type: Type.STRING,
          description: 'Data final YYYY-MM-DD caso use date_range.',
        },
      },
      required: ['scopes'],
    },
  },
  create_meta_items: {
    name: 'create_meta_items',
    description:
      'Cria uma ou mais missões, Macro-Blocos de foco, hábitos ou metas no META. Sessões longas (>=90min) são consolidadas em Macro-Blocos para evitar spam na Home.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        items: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: {
                type: Type.STRING,
                description:
                  'Título canônico descritivo e concreto (proibido usar placeholders como "Bloco de foco 1" ou "do Novo Projeto").',
              },
              kind: {
                type: Type.STRING,
                description: 'mission, habit ou goal.',
              },
              category: {
                type: Type.STRING,
                description: 'Categoria da missão (ex: Código, Estudo, Saúde, Foco).',
              },
              priority: {
                type: Type.STRING,
                description: 'high, medium ou low.',
              },
              date: {
                type: Type.STRING,
                description: 'Data base YYYY-MM-DD no fuso do usuário.',
              },
              scheduledTime: {
                type: Type.STRING,
                description: 'Horário inicial HH:mm.',
              },
              endTime: {
                type: Type.STRING,
                description: 'Horário final HH:mm (suporta virada pós-meia-noite automática).',
              },
              durationMinutes: {
                type: Type.NUMBER,
                description: 'Duração em minutos caso endTime não seja informado.',
              },
              subtasks: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Sub-etapas internas ou ciclos Pomodoro dentro do Macro-Bloco.',
              },
              notes: {
                type: Type.STRING,
                description: 'Notas e lembretes embutidos (ex: hidratação e pausas ativas).',
              },
              isBreak: {
                type: Type.BOOLEAN,
                description: 'Se verdadeiro, indica que é uma pausa curta.',
              },
            },
            required: ['title'],
          },
        },
        coalesceMacroBlocks: {
          type: Type.BOOLEAN,
          description: 'Consolida micro-blocos consecutivos em um Macro-Bloco único (padrão true).',
        },
      },
      required: ['items'],
    },
  },
  update_meta_items: {
    name: 'update_meta_items',
    description:
      'Edita, renomeia, reagenda (data/horário/duração), muda prioridade ou atualiza notas de uma ou mais missões existentes no aplicativo META por ID ou título.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        updates: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              targetId: {
                type: Type.STRING,
                description: 'ID exato da missão no snapshot do META (preferencial quando conhecido).',
              },
              titleMatch: {
                type: Type.STRING,
                description: 'Título atual (ou trecho único) da missão a atualizar caso o ID não tenha sido informado.',
              },
              newTitle: {
                type: Type.STRING,
                description: 'Novo título canônico da missão, se for renomear.',
              },
              newDate: {
                type: Type.STRING,
                description: 'Nova data YYYY-MM-DD, se for reagendar o dia.',
              },
              newTime: {
                type: Type.STRING,
                description: 'Novo horário HH:mm, se for mudar o horário.',
              },
              durationMinutes: {
                type: Type.NUMBER,
                description: 'Nova duração em minutos (10–480).',
              },
              category: {
                type: Type.STRING,
                description: 'Nova categoria/atributo da missão.',
              },
              priority: {
                type: Type.STRING,
                description: 'Nova prioridade: high, medium ou low.',
              },
              notes: {
                type: Type.STRING,
                description: 'Novas notas/descrição da missão.',
              },
              reason: {
                type: Type.STRING,
                description: 'Motivo breve da edição.',
              },
            },
          },
        },
      },
      required: ['updates'],
    },
  },
  complete_meta_items: {
    name: 'complete_meta_items',
    description: 'Marca uma ou mais missões do META como concluídas por ID, título ou escopo.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        targetIds: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'IDs específicos das missões a concluir.',
        },
        titleMatch: {
          type: Type.STRING,
          description: 'Texto do título para buscar a missão correspondente.',
        },
        scopes: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Escopos para filtrar (ex: ["today", "overdue"]).',
        },
      },
    },
  },
  delete_meta_items: {
    name: 'delete_meta_items',
    description:
      'Remove missões do META. Aceita múltiplos escopos na mesma chamada (ex: scopes: ["today", "overdue"] para excluir todas as missões de hoje e as atrasadas de uma só vez).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        scopes: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description:
            'Lista de escopos a limpar simultaneamente: today, overdue, future, all, date_range.',
        },
        targetIds: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'IDs específicos caso o usuário peça exclusão de itens individuais.',
        },
        titleMatch: {
          type: Type.STRING,
          description: 'Filtro opcional por título.',
        },
        includeHabits: {
          type: Type.BOOLEAN,
          description: 'Se verdadeiro, também exclui hábitos fixos (padrão false).',
        },
        startDate: {
          type: Type.STRING,
          description: 'Data inicial YYYY-MM-DD para date_range.',
        },
        endDate: {
          type: Type.STRING,
          description: 'Data final YYYY-MM-DD para date_range.',
        },
      },
      required: ['scopes'],
    },
  },
  list_calendar_events: {
    name: 'list_calendar_events',
    description:
      'Lista eventos do Google Calendar filtrados por escopos (today, past, future, all, date_range).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        scopes: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Escopos de busca: today, past, future, all, date_range.',
        },
        titleQuery: {
          type: Type.STRING,
          description: 'Filtro opcional por título do evento.',
        },
        startDate: {
          type: Type.STRING,
          description: 'Data inicial YYYY-MM-DD.',
        },
        endDate: {
          type: Type.STRING,
          description: 'Data final YYYY-MM-DD.',
        },
      },
      required: ['scopes'],
    },
  },
  create_calendar_events: {
    name: 'create_calendar_events',
    description:
      'Agenda um ou mais eventos no Google Calendar no fuso horário do usuário, com suporte automático a virada de meia-noite (D+1).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        events: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: {
                type: Type.STRING,
                description:
                  'Título canônico do evento (deve ser idêntico ao título da missão no META quando espelhado).',
              },
              date: {
                type: Type.STRING,
                description: 'Data base YYYY-MM-DD.',
              },
              startTime: {
                type: Type.STRING,
                description: 'Horário inicial HH:mm.',
              },
              endTime: {
                type: Type.STRING,
                description: 'Horário final HH:mm.',
              },
              durationMinutes: {
                type: Type.NUMBER,
                description: 'Duração em minutos caso endTime não seja informado.',
              },
              description: {
                type: Type.STRING,
                description: 'Descrição e checklist do bloco.',
              },
            },
            required: ['title', 'startTime'],
          },
        },
      },
      required: ['events'],
    },
  },
  delete_calendar_events: {
    name: 'delete_calendar_events',
    description:
      'Remove eventos do Google Calendar em lote. Suporta múltiplos escopos simultâneos (ex: scopes: ["today", "past"] para limpar eventos de hoje e de dias passados).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        scopes: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Escopos a limpar: today, past, future, all, date_range.',
        },
        targetIds: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'IDs específicos de eventos a remover.',
        },
        titleMatch: {
          type: Type.STRING,
          description: 'Filtro opcional por título do evento.',
        },
        startDate: {
          type: Type.STRING,
          description: 'Data inicial YYYY-MM-DD.',
        },
        endDate: {
          type: Type.STRING,
          description: 'Data final YYYY-MM-DD.',
        },
      },
      required: ['scopes'],
    },
  },
  stage_plan_options: {
    name: 'stage_plan_options',
    description:
      'Salva opções numeradas (Opção 1, Opção 2, Opção 3) e seus blocos de horário na memória estruturada da conversa (ActiveProposal) para confirmação segura no próximo turno.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        topic: {
          type: Type.STRING,
          description: 'Tópico geral da proposta ou sessão de planejamento.',
        },
        recommendedOptionIndex: {
          type: Type.NUMBER,
          description: 'Índice 1-based da opção recomendada pelo Orion (ex: 1).',
        },
        options: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              optionIndex: {
                type: Type.NUMBER,
                description: 'Número da opção (1, 2, 3...).',
              },
              canonicalTitle: {
                type: Type.STRING,
                description: 'Nome concreto do projeto ou foco (ex: "Orion Guard CLI").',
              },
              summary: {
                type: Type.STRING,
                description: 'Resumo claro da opção.',
              },
              whyItFits: {
                type: Type.STRING,
                description: 'Por que complementa o portfólio/rotina do usuário.',
              },
              stack: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Tecnologias utilizadas.',
              },
              domain: {
                type: Type.STRING,
                description: 'Domínio do projeto.',
              },
              proposedBlocks: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    category: { type: Type.STRING },
                    priority: { type: Type.STRING },
                    date: { type: Type.STRING },
                    startTime: { type: Type.STRING },
                    endTime: { type: Type.STRING },
                    durationMinutes: { type: Type.NUMBER },
                    subtasks: { type: Type.ARRAY, items: { type: Type.STRING } },
                    notes: { type: Type.STRING },
                  },
                  required: ['title', 'startTime'],
                },
              },
            },
            required: ['optionIndex', 'canonicalTitle', 'summary'],
          },
        },
      },
      required: ['topic', 'options'],
    },
  },
  commit_staged_plan: {
    name: 'commit_staged_plan',
    description:
      'Efetiva uma opção previamente salva no ActiveProposal (ex: quando o usuário diz "Curti a opção 1, cria esses blocos na rotina e na agenda"), garantindo paridade 1:1 de título entre META e Google Calendar.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        proposalId: {
          type: Type.STRING,
          description: 'ID opcional da proposta ativa.',
        },
        optionIndex: {
          type: Type.NUMBER,
          description: 'Número da opção escolhida pelo usuário (ex: 1, 2 ou 3).',
        },
        useRecommended: {
          type: Type.BOOLEAN,
          description:
            'Se verdadeiro, seleciona a opção recomendada pelo Orion quando o usuário diz "pode ser a que você recomendou".',
        },
        overrideDate: {
          type: Type.STRING,
          description: 'Data YYYY-MM-DD caso o usuário especifique/altere o dia.',
        },
        overrideStartTime: {
          type: Type.STRING,
          description: 'Horário inicial HH:mm caso o usuário especifique na confirmação.',
        },
        overrideEndTime: {
          type: Type.STRING,
          description: 'Horário final HH:mm caso o usuário especifique na confirmação.',
        },
        mirrorToCalendar: {
          type: Type.BOOLEAN,
          description: 'Se verdadeiro, agenda os mesmos blocos com o mesmo título no Google Calendar.',
        },
      },
    },
  },
  fetch_github_portfolio: {
    name: 'fetch_github_portfolio',
    description:
      'Busca e analisa os repositórios públicos do GitHub do usuário (com cache ETag/304) para identificar projetos já existentes, stack dominante e lacunas de domínio.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        username: {
          type: Type.STRING,
          description: 'Username opcional do GitHub.',
        },
        forceRefresh: {
          type: Type.BOOLEAN,
          description: 'Força atualização ignorando TTL local.',
        },
      },
    },
  },
  search_web_tavily: {
    name: 'search_web_tavily',
    description:
      'Executa uma busca técnica semântica e limpa via Tavily para descobrir referências e ideias inéditas, isolando ferramentas de trabalho (ex: Antigravity, Cursor) do tema pesquisado.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        topic: {
          type: Type.STRING,
          description: 'Tema técnico limpo (sem frases conversacionais como "vou codar até as 2h").',
        },
        stackFocus: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Tecnologias principais para focar a busca.',
        },
        domainGap: {
          type: Type.STRING,
          description: 'Domínio ainda não explorado no GitHub do usuário.',
        },
        userWorkToolToExclude: {
          type: Type.STRING,
          description:
            'Ferramenta/IDE citada pelo usuário apenas como meio de trabalho (ex: "Antigravity", "Cursor", "VS Code") que NÃO deve poluir a query de busca.',
        },
      },
      required: ['topic'],
    },
  },
  save_user_memory: {
    name: 'save_user_memory',
    description:
      'Salva uma preferência, restrição, rotina ou objetivo durável do usuário na memória permanente do Orion. Use APENAS para fatos estáveis e reutilizáveis entre conversas (nunca para tarefas pontuais).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        content: {
          type: Type.STRING,
          description:
            'Fato durável conciso e objetivo em português (ex: "Prefere blocos de foco de 50/10 min à noite", "Acorda às 06:30 nos dias úteis").',
        },
        category: {
          type: Type.STRING,
          description:
            'Categoria da memória: rotina, objetivo, preferencia, estudo ou restricao.',
        },
        layer: {
          type: Type.STRING,
          description:
            'Camada opcional: procedural (regras/rotina), semantic (perfil/stack/objetivo) ou episodic (marco recente).',
        },
      },
      required: ['content'],
    },
  },
};

export function getFunctionDeclarationsForTools(
  allowedTools: OrionToolName[]
): FunctionDeclaration[] {
  return allowedTools
    .map((name) => ORION_FUNCTION_DECLARATIONS[name])
    .filter((decl): decl is FunctionDeclaration => Boolean(decl));
}
