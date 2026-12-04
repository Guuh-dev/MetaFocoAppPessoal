import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  connectWhatsAppSocket,
  disconnectWhatsAppSocket,
  getWhatsAppMessages,
  getWhatsAppStatus,
  runFreeWebSearch,
  sendWhatsAppText,
  shouldTriggerWebSearch,
  tryRestoreWhatsAppOnBoot,
} from './serverIntegrations.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const PRIMARY_MODEL = 'gemini-3.6-flash';
const FALLBACK_MODEL = 'gemini-3.5-flash-lite';
const PER_ATTEMPT_TIMEOUT_MS = 16_000;

const modelCooldownUntil = new Map<string, number>();

const GOOGLE_COLOR_NAMES: Record<string, string> = {
  '1': 'Lavanda',
  '2': 'Sálvia',
  '3': 'Uva',
  '4': 'Flamingo',
  '5': 'Banana',
  '6': 'Tangerina',
  '7': 'Pavão',
  '8': 'Grafite',
  '9': 'Mirtilo',
  '10': 'Manjericão',
  '11': 'Tomate',
};

function loadSkillMarkdown(skillName: string): string {
  try {
    const skillPath = path.resolve(__dirname, 'skills', skillName, 'skill.md');
    const content = fs.readFileSync(skillPath, 'utf-8').trim();
    if (content) return content;
  } catch {
    // Fallback if skill file is unavailable
  }
  return 'Use colorId "1" a "11" no Google Calendar, prefixe títulos com emoji relevante e escreva descrições estruturadas com objetivo e checklist.';
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function parseJsonSafely<T>(rawText: string): T {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) {
    throw new Error('EMPTY_MODEL_RESPONSE');
  }
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as T;
    }
    throw new Error('INVALID_JSON_RESPONSE');
  }
}

function isAuthError(raw: string): boolean {
  return (
    raw.includes('API_KEY_INVALID') ||
    raw.includes('PERMISSION_DENIED') ||
    raw.includes('403')
  );
}

function isQuotaError(raw: string): boolean {
  return raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429');
}

function recordQuotaCooldown(model: string, raw: string): void {
  const match = raw.match(/"retryDelay"\s*:\s*"(\d+)s"/i);
  const retrySeconds = match ? Number(match[1]) : 600;
  const boundedMs = Math.max(60_000, Math.min(retrySeconds * 1000, 12 * 60 * 60 * 1000));
  modelCooldownUntil.set(model, Date.now() + boundedMs);
}

function isModelInCooldown(model: string): boolean {
  const until = modelCooldownUntil.get(model);
  if (!until) return false;
  if (Date.now() >= until) {
    modelCooldownUntil.delete(model);
    return false;
  }
  return true;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`UPSTREAM_TIMEOUT_${timeoutMs}MS`));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function generateStructuredJsonWithRetry<T>(
  ai: GoogleGenAI,
  request: Omit<Parameters<GoogleGenAI['models']['generateContent']>[0], 'model'>,
): Promise<T> {
  const candidates: { model: string; thinkingLevel: ThinkingLevel; delayMs: number }[] = [
    { model: PRIMARY_MODEL, thinkingLevel: ThinkingLevel.MINIMAL, delayMs: 400 },
    { model: FALLBACK_MODEL, thinkingLevel: ThinkingLevel.MINIMAL, delayMs: 400 },
    { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, delayMs: 500 },
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, delayMs: 0 },
  ];

  const activeCandidates = candidates.filter((c) => !isModelInCooldown(c.model));
  const attempts = activeCandidates.length > 0 ? activeCandidates : candidates;

  let lastError: unknown;
  for (let idx = 0; idx < attempts.length; idx++) {
    const { model, thinkingLevel, delayMs } = attempts[idx];
    if (isModelInCooldown(model) && idx < attempts.length - 1) {
      continue;
    }
    try {
      const response = await withTimeout(
        ai.models.generateContent({
          ...request,
          model,
          config: {
            ...request.config,
            thinkingConfig: { thinkingLevel },
          },
        }),
        PER_ATTEMPT_TIMEOUT_MS,
      );
      return parseJsonSafely<T>(response.text ?? '');
    } catch (err) {
      lastError = err;
      const raw = err instanceof Error ? err.message : String(err);
      if (isQuotaError(raw)) {
        recordQuotaCooldown(model, raw);
      } else if (raw.includes('503') || raw.includes('UNAVAILABLE')) {
        modelCooldownUntil.set(model, Date.now() + 120_000);
      }
      const isLast = idx === attempts.length - 1;
      if (isLast || isAuthError(raw)) {
        console.error(`[META AI erro final (${model})]:`, raw);
        throw err;
      }
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
  throw lastError;
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED') || raw.includes('403')) {
    return {
      status: 403,
      message:
        'A chave da Gemini API não está autorizada ou é inválida. Verifique sua chave no painel Settings > Secrets do AI Studio.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      message:
        'Limite temporário da Gemini API atingido. Aguarde alguns instantes ou verifique sua cota no painel Settings > Secrets.',
    };
  }
  if (raw.includes('503') || raw.includes('UNAVAILABLE') || raw.includes('high demand')) {
    return {
      status: 503,
      message:
        'Os servidores da Gemini IA estão com alta demanda neste instante. Aguarde alguns segundos e toque em tentar novamente — sua agenda continua salva.',
    };
  }
  return {
    status: 502,
    message:
      'A IA oscilou temporariamente. Toque em tentar novamente em alguns segundos — sua agenda continua salva normalmente.',
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, aiConfigured: Boolean(getGeminiClient()) });
  });

  tryRestoreWhatsAppOnBoot();

  app.get('/api/tools/web-search', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    if (!q.trim()) {
      res.status(400).json({ error: 'Parâmetro q obrigatório.' });
      return;
    }
    const results = await runFreeWebSearch(q, 5);
    res.json({ query: q, results });
  });

  app.get('/api/whatsapp/status', (_req, res) => {
    res.json(getWhatsAppStatus());
  });

  app.post('/api/whatsapp/connect', async (req, res) => {
    const phoneNumber = typeof req.body?.phoneNumber === 'string' ? req.body.phoneNumber : undefined;
    const snapshot = await connectWhatsAppSocket(phoneNumber);
    res.json(snapshot);
  });

  app.post('/api/whatsapp/disconnect', async (_req, res) => {
    await disconnectWhatsAppSocket();
    res.json({ ok: true });
  });

  app.get('/api/whatsapp/messages', (_req, res) => {
    res.json({ messages: getWhatsAppMessages() });
  });

  app.post('/api/whatsapp/send', async (req, res) => {
    const { to, text } = req.body ?? {};
    if (typeof to !== 'string' || typeof text !== 'string') {
      res.status(400).json({ error: 'Campos to e text são obrigatórios.' });
      return;
    }
    try {
      await sendWhatsAppText(to, text);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erro ao enviar mensagem no WhatsApp.',
      });
    }
  });

  app.post('/api/ai/plan', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'A Gemini API ainda não está ativada neste ambiente. Configure a variável GEMINI_API_KEY no painel Settings > Secrets para gerar planos automáticos — enquanto isso, você pode criar e organizar missões normalmente.',
      });
      return;
    }

    const {
      mode,
      objective,
      tiredToday,
      todayDate,
      currentTime,
      attributes = [],
      freeWindows = [],
      overdueMissions = [],
      todayMissions = [],
      calendarEvents = [],
      userProfession,
      userPrimaryGoal,
      weeklyReviewReminderEnabled,
    } = req.body ?? {};

    if (!mode || typeof todayDate !== 'string') {
      res.status(400).json({ error: 'Dados insuficientes para gerar o plano.' });
      return;
    }

    const attrList =
      Array.isArray(attributes) && attributes.length > 0
        ? attributes.join(', ')
        : 'Negócio, Estudo, Saúde, Projetos';

    const windowsText =
      Array.isArray(freeWindows) && freeWindows.length > 0
        ? freeWindows
            .map((w: { day: string; start: string; end: string }) => `${w.day}: ${w.start}–${w.end}`)
            .join('; ')
        : 'Segunda a Quinta 19:00–21:00; Sábado 09:00–12:00';

    const overdueText =
      Array.isArray(overdueMissions) && overdueMissions.length > 0
        ? overdueMissions
            .map(
              (m: { title: string; date: string; attribute: string; durationMin: number }) =>
                `- "${m.title}" (${m.attribute}, ${m.durationMin} min, era de ${m.date})`,
            )
            .join('\n')
        : 'Nenhuma missão atrasada.';

    const todayText =
      Array.isArray(todayMissions) && todayMissions.length > 0
        ? todayMissions
            .map(
              (m: { title: string; time?: string; completed: boolean; attribute: string }) =>
                `- [${m.completed ? 'Feita' : 'Pendente'}] "${m.title}" às ${m.time || 'horário livre'} (${m.attribute})`,
            )
            .join('\n')
        : 'Nenhuma missão agendada para hoje.';

    const calendarBusyText =
      Array.isArray(calendarEvents) && calendarEvents.length > 0
        ? calendarEvents
            .map(
              (e: { summary: string; date: string; startTime?: string; endTime?: string; allDay?: boolean }) =>
                e.allDay
                  ? `- ${e.date} (dia todo): ${e.summary}`
                  : `- ${e.date} ${e.startTime || ''}${e.endTime ? `–${e.endTime}` : ''}: ${e.summary}`,
            )
            .join('\n')
        : 'Nenhum compromisso externo informado.';

    let modeInstruction = '';
    if (mode === 'goal') {
      modeInstruction = `MODO: Montar semana a partir de um objetivo.
Objetivo informado pelo usuário: "${String(objective || 'Criar disciplina e avançar nos meus projetos pessoais')}".
Quebre esse objetivo em 4 a 6 missões concretas e acionáveis de 15 a 60 minutos, distribuídas a partir de hoje (${todayDate}) nos próximos 6 dias, respeitando as janelas livres. Nunca crie tarefas genéricas como "estudar inglês"; sempre descreva o entregável exato (ex: "Fazer 30 min de listening + anotar 10 frases").`;
    } else if (mode === 'replan' || mode === 'deviation') {
      modeInstruction = `MODO: ${mode === 'deviation' ? 'Ajuste em tempo real por desvio no dia' : 'A semana desandou — Replanejar atrasadas sem culpa'}.
Hora atual aproximada: ${currentTime || 'agora'}.
Usuário marcou cansado ou com pouco tempo hoje: ${tiredToday ? 'SIM — crie uma Versão Mínima Útil de 15 a 25 minutos para hoje, sem sobrecarga.' : 'NÃO — reorganize de forma realista.'}
Missões atrasadas atuais:
${overdueText}
Missões de hoje:
${todayText}
Contexto adicional do usuário: "${String(objective || 'Reorganizar para manter o foco sem culpa')}".
Redistribua o essencial nas janelas livres restantes a partir de hoje (${todayDate}), corte excessos e entregue 3 a 5 missões enxutas com horários realistas.`;
    } else if (mode === 'business') {
      modeInstruction = `MODO: Semana Mínima de Negócio (método pragmático dos 3 pilares).
Foco do usuário: "${String(objective || 'Validar e evoluir meu serviço/projeto paralelo sem largar meu emprego')}".
Gere exatamente 3 a 4 missões práticas para a semana a partir de hoje (${todayDate}):
1) 1 conversa real com potencial cliente no estilo The Mom Test (perguntas sobre problemas passados reais, nunca pedir elogio).
2) 1 ação concreta colocando o produto/serviço no mundo (oferta enxuta, página, proposta ou entrega).
3) 1 revisão de domingo de 20 min analisando números reais e a conta dos 2 Baldes (custo fixo de existir vs. margem por venda).`;
    } else {
      res.status(400).json({ error: 'Modo de planejamento inválido.' });
      return;
    }

    const prompt = `Você é o estrategista pessoal do app META (100% Português do Brasil).
Data de hoje: ${todayDate}.
${typeof userProfession === 'string' && userProfession.trim() ? `Área de atuação / profissão do usuário: ${userProfession.trim()}.\n` : ''}${typeof userPrimaryGoal === 'string' && userPrimaryGoal.trim() ? `Meta principal de 30 dias do usuário: "${userPrimaryGoal.trim()}".\n` : ''}${typeof weeklyReviewReminderEnabled === 'boolean' ? `Lembrete de revisão dominical: ${weeklyReviewReminderEnabled ? 'ativo' : 'desativado'}.\n` : ''}Atributos disponíveis (use EXATAMENTE um destes nomes no campo "atributo"): ${attrList}.
Janelas livres reais do usuário na semana: ${windowsText}.
Compromissos já existentes no Google Calendar do usuário (evite agendar em cima destes horários):
${calendarBusyText}

${modeInstruction}

Regras obrigatórias:
- Cada missão deve ter duração entre 15 e 60 minutos.
- XP proporcional à duração: 15-20 min -> 25 XP / 15 moedas; 25-40 min -> 45 XP / 25 moedas; 45-60 min -> 70 XP / 40 moedas.
- Datas sempre no formato YYYY-MM-DD, começando em ${todayDate} ou nos próximos 6 dias.
- Horários no formato HH:MM (ex: "19:30"), encaixados nas janelas livres e sem conflito com compromissos do Google Calendar.
- Se o usuário pediu no texto para colocar/adicionar/agendar/vincular no Google Calendar, calendário ou agenda, defina "adicionarAoCalendario": true e explique brevemente em "motivoCalendario". Caso contrário, defina "adicionarAoCalendario": false.
- Tom humano, calmo, direto e sem culpa. Resumo em 1 ou 2 frases curtas.`;

    try {
      const parsed = await generateStructuredJsonWithRetry(ai, {
        contents: prompt,
        config: {
          systemInstruction:
            'Você é um coach de execução semanal realista e acolhedor em Português do Brasil. Sempre responda estritamente no schema JSON solicitado.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              resumo: {
                type: Type.STRING,
                description: 'Explicação curta e direta do plano sugerido em 1 a 2 frases em pt-BR.',
              },
              adicionarAoCalendario: {
                type: Type.BOOLEAN,
                description:
                  'True somente se o usuário pediu no texto para adicionar ou vincular os eventos ao calendário/Google Calendar/agenda.',
              },
              motivoCalendario: {
                type: Type.STRING,
                description: 'Nota curta caso adicionarAoCalendario seja true.',
              },
              missoes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    titulo: { type: Type.STRING, description: 'Ação concreta e acionável.' },
                    atributo: { type: Type.STRING, description: 'Nome exato de um atributo existente.' },
                    data: { type: Type.STRING, description: 'Data no formato YYYY-MM-DD.' },
                    horario: { type: Type.STRING, description: 'Horário no formato HH:MM.' },
                    duracaoMin: { type: Type.INTEGER, description: 'Duração entre 15 e 60 minutos.' },
                    xp: { type: Type.INTEGER, description: 'XP entre 25 e 70.' },
                    moedas: { type: Type.INTEGER, description: 'Moedas entre 15 e 40.' },
                    prioridade: { type: Type.BOOLEAN, description: 'Se é tarefa prioritária.' },
                  },
                  required: ['titulo', 'atributo', 'data', 'horario', 'duracaoMin', 'xp', 'moedas'],
                },
              },
            },
            required: ['resumo', 'missoes'],
          },
        },
      });

      res.json(parsed);
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/ai/weekly-diagnostic', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'A Gemini API não está configurada neste ambiente. Configure GEMINI_API_KEY em Settings > Secrets para gerar diagnósticos semanais.',
      });
      return;
    }

    const { summary, previousWeekXp, sundayReview } = req.body ?? {};
    const prompt = `Analise o relatório semanal deste usuário no app META (Português do Brasil) e dê um diagnóstico objetivo, humano e prático:
- Taxa de conclusão da semana: ${summary?.completionPercent ?? 0}%
- Missões concluídas na semana: ${summary?.completedMissions ?? 0} de ${summary?.totalMissions ?? 0}
- Missões atrasadas abertas: ${summary?.overdueCount ?? 0}
- XP na semana atual: ${summary?.weekXp ?? 0} XP (semana anterior: ${previousWeekXp ?? 0} XP)
- Tempo em Modo Foco: ${summary?.focusMinutes ?? 0} minutos
- Hábitos marcados na semana: ${summary?.habitsDoneThisWeek ?? 0}
- Dias ativos na semana: ${summary?.activeDays ?? 0} de 7
- Atributo mais forte: ${summary?.topAttributeName ?? 'Geral'}
- Última Revisão de Domingo: ${sundayReview ? `Funcionou: "${sundayReview.whatWorked || '-'}"; Atrapalhou: "${sundayReview.whatBlocked || '-'}"` : 'Ainda não preenchida.'}

Retorne 4 campos curtos (1-2 frases cada): resumo, pontoForte, ajustePrincipal e acaoImediata.`;

    try {
      const parsed = await generateStructuredJsonWithRetry(ai, {
        contents: prompt,
        config: {
          systemInstruction:
            'Você é um mentor de disciplina semanal em pt-BR. Seja direto, calmo e prático. Nunca dê broncas; transforme dados em próximos passos concretos.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              resumo: { type: Type.STRING },
              pontoForte: { type: Type.STRING },
              ajustePrincipal: { type: Type.STRING },
              acaoImediata: { type: Type.STRING },
            },
            required: ['resumo', 'pontoForte', 'ajustePrincipal', 'acaoImediata'],
          },
        },
      });

      res.json(parsed);
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/ai/chat', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'A Gemini API ainda não está ativada neste ambiente. Configure GEMINI_API_KEY no painel Settings > Secrets para conversar com o Orion.',
      });
      return;
    }

    const {
      messages = [],
      preferredMode = 'geral',
      userName = 'Gustavo',
      todayDate,
      currentTime,
      googleConnected = false,
      appSummary = null,
      memories = [],
      attributes = [],
      freeWindows = [],
      missions = [],
      habits = [],
      rewards = [],
      focusSessionsCount = 0,
      recentFocusSessions = [],
      blockedDistractionsCount = 0,
      blockedDistractions = [],
      sundayReviewsCount = 0,
      latestSundayReview = null,
      calendarEvents = [],
      gmailConnected = false,
      gmailMessages = [],
      userProfession,
      userPrimaryGoal,
      weeklyReviewReminderEnabled,
    } = req.body ?? {};

    if (!Array.isArray(messages) || messages.length === 0 || typeof todayDate !== 'string') {
      res.status(400).json({ error: 'Envie uma mensagem para o Orion.' });
      return;
    }

    const appSummaryText = appSummary
      ? `Nível ${appSummary.level ?? 1} (${appSummary.rank || 'Bronze'}) | ${appSummary.totalXp ?? 0} XP total | ${appSummary.coins ?? 0} moedas | Semana: ${appSummary.weeklyCompletionPercent ?? 0}% (${appSummary.weeklyCompletedMissions ?? 0}/${appSummary.weeklyTotalMissions ?? 0} missões, ${appSummary.activeDaysThisWeek ?? 0}/7 dias ativos, foco semanal: ${appSummary.weeklyFocusMinutes ?? 0} min, pilar destaque: ${appSummary.topAttributeName || 'Geral'}) | Hoje: ${appSummary.todayPendingCount ?? 0} pendentes, ${appSummary.todayDoneCount ?? 0} concluídas | Atrasadas abertas: ${appSummary.overdueCount ?? 0}`
      : 'Resumo geral não informado.';

    const attrText =
      Array.isArray(attributes) && attributes.length > 0
        ? attributes
            .map((a: string | { id: string; name: string; xp?: number }) =>
              typeof a === 'string' ? a : `[attributeId=${a.id}] ${a.name} (${a.xp ?? 0} XP)`,
            )
            .join('; ')
        : 'Negócio, Estudo, Saúde, Projetos';

    const attrNamesList =
      Array.isArray(attributes) && attributes.length > 0
        ? attributes
            .map((a: string | { name: string }) => (typeof a === 'string' ? a : a.name))
            .join(', ')
        : 'Negócio, Estudo, Saúde, Projetos';

    const windowsText =
      Array.isArray(freeWindows) && freeWindows.length > 0
        ? freeWindows
            .map(
              (w: { dayOfWeek: number; day: string; enabled: boolean; start: string; end: string }) =>
                `dayOfWeek=${w.dayOfWeek} (${w.day}): ${w.enabled ? `${w.start}–${w.end}` : 'folga/desativado'}`,
            )
            .join('; ')
        : 'Seg-Qui 19:00–21:00; Sáb 09:00–12:00';

    const missionsText =
      Array.isArray(missions) && missions.length > 0
        ? missions
            .slice(0, 40)
            .map(
              (m: {
                id: string;
                title: string;
                date: string;
                time?: string;
                durationMin: number;
                completed: boolean;
                overdue?: boolean;
                priority?: boolean;
                notes?: string;
                attribute: string;
              }) => {
                const statusTag = m.completed
                  ? '(Concluída)'
                  : m.overdue
                    ? '(ATRASADA)'
                    : m.date === todayDate
                      ? '(Hoje · Pendente)'
                      : '(Futura · Pendente)';
                const prioTag = m.priority ? ' [PRIORITÁRIA]' : '';
                const notesTag = m.notes ? ` | notas: "${m.notes}"` : '';
                return `- [missionId=${m.id}] ${statusTag}${prioTag} "${m.title}" | ${m.date} às ${m.time || 'livre'} | ${m.durationMin}min | ${m.attribute}${notesTag}`;
              },
            )
            .join('\n')
        : 'Nenhuma missão/objetivo cadastrado atualmente.';

    const habitsText =
      Array.isArray(habits) && habits.length > 0
        ? habits
            .slice(0, 25)
            .map(
              (h: { id: string; title: string; attribute?: string; doneToday?: boolean; streak?: number }) =>
                `- [habitId=${h.id}] ${h.doneToday ? '(Feito hoje)' : '(Pendente hoje)'} "${h.title}" | sequência: ${h.streak ?? 0}d | ${h.attribute || 'Geral'}`,
            )
            .join('\n')
        : 'Nenhum hábito diário cadastrado.';

    const rewardsText =
      Array.isArray(rewards) && rewards.length > 0
        ? rewards
            .slice(0, 20)
            .map((r: { id: string; title: string; cost: number }) => `- [rewardId=${r.id}] "${r.title}" (${r.cost} moedas)`)
            .join('\n')
        : 'Nenhuma recompensa cadastrada na loja.';

    const focusText =
      Array.isArray(recentFocusSessions) && recentFocusSessions.length > 0
        ? recentFocusSessions
            .slice(0, 8)
            .map(
              (s: { missionTitle: string; durationMin: number; distractionsBlocked: number; completedAt: string }) =>
                `- "${s.missionTitle}" (${s.durationMin} min, ${s.distractionsBlocked} distrações anotadas, em ${String(s.completedAt || '').slice(0, 10)})`,
            )
            .join('\n')
        : 'Nenhuma sessão de foco registrada recentemente.';

    const distractionsText =
      Array.isArray(blockedDistractions) && blockedDistractions.length > 0
        ? blockedDistractions
            .slice(0, 10)
            .map((d: string | { text?: string }) => `- "${typeof d === 'string' ? d : d?.text || ''}"`)
            .join('\n')
        : 'Nenhuma distração registrada.';

    const reviewText = latestSundayReview
      ? `Semana ${latestSundayReview.weekStart || '-'}: Funcionou="${latestSundayReview.whatWorked || '-'}"; Atrapalhou="${latestSundayReview.whatBlocked || '-'}"; Entregas="${latestSundayReview.deliveries || '-'}"`
      : 'Nenhuma revisão de domingo preenchida ainda.';

    const calendarText =
      Array.isArray(calendarEvents) && calendarEvents.length > 0
        ? calendarEvents
            .slice(0, 25)
            .map(
              (e: {
                id?: string;
                summary: string;
                date: string;
                startTime?: string;
                endTime?: string;
                allDay?: boolean;
                colorId?: string;
                location?: string;
                description?: string;
              }) => {
                const colorLabel = e.colorId
                  ? `colorId=${e.colorId} (${GOOGLE_COLOR_NAMES[e.colorId] || 'Cor'})`
                  : 'colorId=sem-cor';
                const timeLabel = e.allDay
                  ? `${e.date} (dia todo)`
                  : `${e.date} ${e.startTime || ''}${e.endTime ? `–${e.endTime}` : ''}`;
                const locLabel = e.location ? ` | local="${e.location}"` : '';
                const descSnippet = e.description
                  ? ` | desc="${String(e.description).replace(/\s+/g, ' ').slice(0, 140)}"`
                  : '';
                return `- [googleEventId=${e.id || 'sem-id'} | ${colorLabel}] ${timeLabel}: ${e.summary}${locLabel}${descSnippet}`;
              },
            )
            .join('\n')
        : googleConnected
          ? 'Google Calendar conectado, nenhum evento nos próximos 14 dias.'
          : 'Google Calendar NÃO conectado nesta sessão.';

    const memoriesText =
      Array.isArray(memories) && memories.length > 0
        ? memories
            .slice(0, 40)
            .map((m: { content: string; category?: string }) => `- [${m.category || 'rotina'}] ${m.content}`)
            .join('\n')
        : 'Nenhuma memória permanente salva ainda.';

    const transcript = messages
      .slice(-16)
      .map((m: { role: string; content: string }) =>
        `${m.role === 'user' ? userName : 'Orion'}: ${String(m.content || '').slice(0, 1400)}`,
      )
      .join('\n');

    const googleCalendarSkill = loadSkillMarkdown('google-calendar');
    const integrationsSkill = loadSkillMarkdown('integrations');

    const waStatusNow = getWhatsAppStatus();
    const whatsappConnected = waStatusNow.status === 'connected';
    const waRecent = waStatusNow.recentMessages || [];

    const lastUserMessage = [...messages]
      .reverse()
      .find((m: { role: string; content: string }) => m.role === 'user');
    const lastUserText = String(lastUserMessage?.content || '');
    const webResults = shouldTriggerWebSearch(lastUserText, preferredMode)
      ? await runFreeWebSearch(lastUserText, 10)
      : [];

    const gmailText =
      gmailConnected && Array.isArray(gmailMessages) && gmailMessages.length > 0
        ? gmailMessages
            .slice(0, 12)
            .map(
              (g: { id: string; from: string; subject: string; date: string; snippet: string; unread?: boolean }) =>
                `- [gmailId=${g.id}]${g.unread ? ' (NÃO LIDO)' : ''} De: ${g.from} | Assunto: "${g.subject}" | ${g.date} | Trecho: ${String(g.snippet || '').slice(0, 140)}`,
            )
            .join('\n')
        : gmailConnected
          ? 'Gmail conectado, caixa de entrada sem e-mails recentes.'
          : 'Gmail NÃO conectado nesta sessão.';

    const whatsappText =
      whatsappConnected && waRecent.length > 0
        ? waRecent
            .slice(0, 15)
            .map(
              (w) =>
                `- [jid=${w.chatJid}] ${w.fromMe ? 'Você' : w.senderName}: "${w.text.slice(0, 180)}" (${w.timestamp.slice(0, 16)})`,
            )
            .join('\n')
        : whatsappConnected
          ? 'WhatsApp conectado, aguardando mensagens recentes.'
          : 'WhatsApp NÃO conectado nesta sessão.';

    const webSearchText =
      webResults.length > 0
        ? webResults
            .map((r, i) => `${i + 1}. ${r.title} (${r.url})\n   ${r.snippet}`)
            .join('\n')
        : 'Nenhuma pesquisa web executada neste turno.';

    const systemInstruction = `Você é **Orion**, o mentor pessoal de disciplina, estudos, agenda e operador direto do app META para ${userName} (sempre em Português do Brasil, tom humano, inteligente, direto e acolhedor).

MEMÓRIA DE LONGO PRAZO (MUITO IMPORTANTE):
- Você recebe abaixo as **Memórias Permanentes** sobre ${userName}. USE-AS naturalmente em todas as conversas (nunca pergunte novamente o que já sabe).
- Sempre que ${userName} revelar um fato durável novo, retorne em \`memoriasParaSalvar\` 1 a 3 frases curtas (máx 140 caracteres cada).

LEITURA COMPLETA DO APP META (VOCÊ CONSEGUE VER TUDO!):
- Você recebe abaixo o **raio-X completo em tempo real do app META** de ${userName}: nível, rank, XP, moedas, progresso semanal, missões atrasadas, missões de hoje e futuras (com \`missionId\`, horário, duração, prioridade e notas), hábitos diários (com \`habitId\`, sequência e se fez hoje), atributos/pilares, janelas livres, sessões de foco recentes, distrações anotadas, recompensas da loja e última revisão de domingo.
- Quando ${userName} pedir para **ler/ver/analisar o app**, **reorganizar a rotina**, ou relatar um **problema ou imprevisto no meio da rotina** (ex: atrasou, ficou cansado, surgiu compromisso, o dia desandou):
  1. **Leia os dados reais** do app abaixo e cite os nomes/horários reais do que está aberto, atrasado ou em conflito (nunca invente missões que não existem).
  2. Se ${userName} apenas pediu para ler/analisar (sem pedir mudança ainda), dê um diagnóstico claro e direto e pergunte se deseja que você ajuste ou reorganize.
  3. Se ${userName} pediu para **reorganizar, ajustar, reagendar, editar, excluir, limpar ou resolver um imprevisto na rotina**, já monte o plano exato em \`operacoesApp\` usando \`editar_missoes\` (para remarcar data/horário/título/duração de missões existentes), \`excluir_missoes\` / \`limpar_missoes\` (para cortar excessos ou limpar o que não faz mais sentido), \`adicionar_missoes\`, \`atualizar_janelas\`, etc.!

CONTROLE DO APP META COM POP-UP DE PERMISSÃO ESTILO CLAUDE (\`operacoesApp\` — REGRA CRÍTICA!):
- Você pode propor operações reais nas funcionalidades do app META (NUNCA visual/tema/layout — apenas dados reais: missões/objetivos, hábitos diários, atributos/pilares, histórico de foco, recompensas da loja, janelas livres e revisões).
- **IMPORTANTE SOBRE PERMISSÃO**: Sempre que você preencher \`operacoesApp\`, o app META abre automaticamente um **pop-up de permissão estilo Claude** para ${userName} revisar os detalhes e clicar em **"Permitir uma vez"** ou **"Recusar"** antes de aplicar (especialmente para exclusões e reorganizações!).
- Por isso, **NUNCA diga no passado "Já excluí / já apaguei / já alterei"** quando emitir \`operacoesApp\`. Em vez disso, diga claramente o que você leu e o que preparou para alterar, convidando ${userName} a confirmar no **pop-up de permissão** (ex: *"Li suas 5 missões de hoje e preparei o ajuste: remarcar X para amanhã e excluir Y. Confirme no pop-up de permissão para eu aplicar no app!"*).
- Exemplos práticos de \`operacoesApp\`:
  * Imprevisto no meio do dia / reorganizar rotina: use \`{ tipo: "editar_missoes", motivo: "Reagendar após imprevisto", edicoesMissoes: [{ missionId: "...", tituloAtual: "...", novaData: "YYYY-MM-DD", novoHorario: "20:30", novaDuracaoMin: 20 }] }\` combinado com \`{ tipo: "excluir_missoes", ids: ["..."], titulos: ["..."], motivo: "Remover excesso de hoje" }\` se necessário!
  * "Exclua todos os objetivos atuais e me faça perguntas pra reorganizar": emita \`operacoesApp: [{ tipo: "limpar_missoes", escopo: "todas", motivo: "Limpar objetivos atuais para reorganizar rotina" }]\`, coloque \`modoAtual: "grill_me"\`, \`grillMeProgresso: 15\`, avise que pediu permissão no pop-up para remover os objetivos atuais e já faça as 2 primeiras perguntas diretas do Grill-Me!
  * "Limpe meu histórico de foco e distrações": \`[{ tipo: "limpar_foco", incluirDistracoes: true }]\`.
  * "Apague os hábitos antigos e adicione beber água e leitura": \`[{ tipo: "limpar_habitos" }, { tipo: "adicionar_habitos", habitos: [...] }]\`.
  * "Marque a missão X como concluída": \`[{ tipo: "concluir_missoes", ids: ["..."], concluida: true }]\`.
  * "Exclua a missão X": \`[{ tipo: "excluir_missoes", ids: ["..."], titulos: ["..."] }]\` usando o \`missionId\` exato quando disponível.
- NUNCA diga que preparou uma exclusão/edição/criação no app sem preencher \`operacoesApp\` com os itens exatos!

CONEXÃO INLINE DO GOOGLE CALENDAR (\`precisaConectarGoogleCalendar\`):
- Se ${userName} pedir para **olhar, verificar, listar, sincronizar, criar, mover ou excluir** qualquer coisa no **Google Calendar** e \`googleConnected\` for **NÃO**:
  * Defina \`precisaConectarGoogleCalendar: true\`.
  * O app exibirá automaticamente um cartão elegante estilo Claude com o ícone do Google Calendar e o botão **"Conectar"** direto no chat!
  * Na sua \`resposta\`, seja breve e natural: avise que precisa do acesso ao Google Calendar para continuar e peça para tocar em **Conectar** no cartão acima (sem inventar eventos que você não viu!).
- Se \`googleConnected\` for **SIM** e ${userName} pedir para criar, editar, colorir, decorar, organizar ou excluir eventos no Google Calendar, use \`acao.tipo = "gerenciar_google_calendar"\` (o app abrirá o pop-up de permissão estilo Claude).

SKILL GOOGLE CALENDAR (SEGUIR SEMPRE AO CRIAR/EDITAR/ORGANIZAR EVENTOS):
${googleCalendarSkill}

SKILL INTEGRAÇÕES GRATUITAS (WEB SEARCH, GMAIL E WHATSAPP):
${integrationsSkill}

ESCOPO PERMITIDO:
1. **Leitura, Diagnóstico e Reorganização do App META** (\`operacoesApp\`: ler tudo, reagendar após imprevistos, editar, criar ou excluir missões, hábitos, foco, atributos, loja, janelas livres e revisões com permissão).
2. **Entrevista "Grill-Me" de Rotina Perfeita** (\`modoAtual = "grill_me"\`, \`grillMeProgresso\` 15..100).
3. **Dicas de Rotina, Foco e Disciplina**, **Mini Professor nos Assuntos de Estudo** e **Pesquisa Web gratuita**.
4. **Gestão de Google Calendar, Gmail e WhatsApp** (com conexão inline e pop-up de permissão para ações de escrita/envio).
Se o pedido for totalmente fora desses pilares (fofocas, política, horóscopo), recuse educadamente em 1–2 frases lembrando que você é o **Orion**.

REGRAS DE FORMATO:
- Responda sempre em JSON seguindo o schema.
- Preencha SEMPRE \`pensamentoCurto\` com 1 frase curta em português explicando o que você leu/verificou no app ou decidiu propor (aparece no painel "Resumo" estilo Claude).
- Em \`resposta\`, use quebras de linha curtas, listas com \`- \` e \`**negrito**\`.
- Em \`sugestoesRapidas\`, inclua 2 ou 3 respostas curtas (máx 45 caracteres).
- XP/moedas: 15-20min -> 25 XP / 15 moedas; 25-40min -> 45 XP / 25 moedas; 45-60min -> 70 XP / 40 moedas.
- Datas sempre YYYY-MM-DD (a partir de ${todayDate}) e horários HH:MM. Use atributos existentes (${attrNamesList}) ao criar/editar missões.`;

    const prompt = `Contexto completo em tempo real do app META de ${userName}:
- Data de hoje: ${todayDate} | Hora local: ${currentTime || 'agora'}
- Modo selecionado: ${preferredMode}
${typeof userProfession === 'string' && userProfession.trim() ? `- Área de atuação / Profissão: ${userProfession.trim()}\n` : ''}${typeof userPrimaryGoal === 'string' && userPrimaryGoal.trim() ? `- Meta principal de 30 dias: "${userPrimaryGoal.trim()}"\n` : ''}${typeof weeklyReviewReminderEnabled === 'boolean' ? `- Lembrete de revisão dominical: ${weeklyReviewReminderEnabled ? 'ativo' : 'desativado'}\n` : ''}- Google Calendar conectado agora: ${googleConnected ? 'SIM' : 'NÃO'}
- Gmail conectado agora: ${gmailConnected ? 'SIM' : 'NÃO'}
- WhatsApp conectado agora: ${whatsappConnected ? 'SIM' : 'NÃO'}
- Resumo de Progresso no App: ${appSummaryText}
- Sessões de foco registradas: ${focusSessionsCount} | Distrações anotadas: ${blockedDistractionsCount} | Revisões de domingo: ${sundayReviewsCount}
- Memórias Permanentes sobre ${userName}:
${memoriesText}
- Atributos/Pilares do app: ${attrText}
- Janelas livres atuais: ${windowsText}
- Missões/Objetivos atuais no app:
${missionsText}
- Hábitos diários atuais no app:
${habitsText}
- Sessões de foco recentes:
${focusText}
- Distrações recentes anotadas:
${distractionsText}
- Última Revisão de Domingo: ${reviewText}
- Recompensas da loja atual:
${rewardsText}
- Eventos atuais do Google Calendar:
${calendarText}
- E-mails recentes no Gmail:
${gmailText}
- Mensagens recentes no WhatsApp:
${whatsappText}
- Resultados da Pesquisa Web gratuita:
${webSearchText}

Histórico desta conversa:
${transcript}

Responda como Orion à última mensagem de ${userName}.`;

    try {
      const parsed = await generateStructuredJsonWithRetry(ai, {
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              resposta: {
                type: Type.STRING,
                description: 'Mensagem do Orion em pt-BR, clara e direta para leitura no celular.',
              },
              pensamentoCurto: {
                type: Type.STRING,
                description: 'Resumo curto em 1 frase do raciocínio ou leitura feita (estilo Claude Resumo).',
              },
              modoAtual: {
                type: Type.STRING,
                description: 'Um de: geral, grill_me, professor, agenda.',
              },
              grillMeProgresso: {
                type: Type.INTEGER,
                description: 'Progresso de 0 a 100 quando estiver conduzindo a entrevista Grill-Me.',
              },
              precisaConectarGoogleCalendar: {
                type: Type.BOOLEAN,
                description:
                  'True se o usuário pediu para acessar/ver/editar/sincronizar o Google Calendar mas googleConnected for NÃO.',
              },
              precisaConectarGmail: {
                type: Type.BOOLEAN,
                description:
                  'True se o usuário pediu para ler/organizar/enviar e-mails no Gmail mas gmailConnected for NÃO.',
              },
              precisaConectarWhatsApp: {
                type: Type.BOOLEAN,
                description:
                  'True se o usuário pediu para ler/enviar mensagens no WhatsApp mas whatsappConnected for NÃO.',
              },
              pesquisaWebRealizada: {
                type: Type.STRING,
                description:
                  'Consulta resumida caso você tenha usado os resultados de Pesquisa Web gratuita.',
              },
              acaoGmail: {
                type: Type.OBJECT,
                properties: {
                  tipo: {
                    type: Type.STRING,
                    enum: ['nenhuma', 'enviar_email', 'arquivar_email', 'marcar_lido'],
                  },
                  para: { type: Type.STRING },
                  assunto: { type: Type.STRING },
                  corpo: { type: Type.STRING },
                  messageId: { type: Type.STRING },
                  motivo: { type: Type.STRING },
                },
                required: ['tipo'],
              },
              acaoWhatsApp: {
                type: Type.OBJECT,
                properties: {
                  tipo: {
                    type: Type.STRING,
                    enum: ['nenhuma', 'enviar_mensagem'],
                  },
                  para: { type: Type.STRING },
                  nomeContato: { type: Type.STRING },
                  mensagem: { type: Type.STRING },
                  motivo: { type: Type.STRING },
                },
                required: ['tipo'],
              },
              sugestoesRapidas: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '2 a 3 sugestões curtas de próxima resposta para o usuário tocar.',
              },
              memoriasParaSalvar: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    content: {
                      type: Type.STRING,
                      description: 'Fato durável e objetivo sobre o usuário (máx 140 chars).',
                    },
                    category: {
                      type: Type.STRING,
                      description: 'Um de: rotina, objetivo, preferencia, estudo, restricao.',
                    },
                  },
                  required: ['content', 'category'],
                },
              },
              operacoesApp: {
                type: Type.ARRAY,
                description:
                  'Operações propostas no app META (exibem pop-up de permissão estilo Claude antes de aplicar). Omita se nenhuma alteração no app foi pedida.',
                items: {
                  type: Type.OBJECT,
                  properties: {
                    tipo: {
                      type: Type.STRING,
                      enum: [
                        'limpar_missoes',
                        'excluir_missoes',
                        'adicionar_missoes',
                        'editar_missoes',
                        'concluir_missoes',
                        'limpar_habitos',
                        'excluir_habitos',
                        'adicionar_habitos',
                        'excluir_atributos',
                        'adicionar_atributos',
                        'limpar_foco',
                        'limpar_recompensas',
                        'excluir_recompensas',
                        'adicionar_recompensas',
                        'atualizar_janelas',
                        'limpar_revisoes',
                        'limpar_tudo_rotina',
                      ],
                      description: 'Tipo exato da operação a propor no pop-up de permissão do META.',
                    },
                    motivo: { type: Type.STRING },
                    escopo: {
                      type: Type.STRING,
                      enum: ['todas', 'pendentes', 'concluidas', 'atrasadas'],
                      description: 'Para limpar_missoes: todas, pendentes, concluidas ou atrasadas.',
                    },
                    ids: { type: Type.ARRAY, items: { type: Type.STRING } },
                    titulos: { type: Type.ARRAY, items: { type: Type.STRING } },
                    concluida: { type: Type.BOOLEAN },
                    incluirDistracoes: { type: Type.BOOLEAN },
                    edicoesMissoes: {
                      type: Type.ARRAY,
                      description: 'Para editar_missoes: lista de missões existentes para reagendar/editar.',
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          missionId: { type: Type.STRING },
                          tituloAtual: { type: Type.STRING },
                          novoTitulo: { type: Type.STRING },
                          novaData: { type: Type.STRING, description: 'YYYY-MM-DD' },
                          novoHorario: { type: Type.STRING, description: 'HH:MM' },
                          novaDuracaoMin: { type: Type.INTEGER },
                          prioridade: { type: Type.BOOLEAN },
                          atributo: { type: Type.STRING },
                          motivo: { type: Type.STRING },
                        },
                      },
                    },
                    missoes: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          titulo: { type: Type.STRING },
                          atributo: { type: Type.STRING },
                          data: { type: Type.STRING },
                          horario: { type: Type.STRING },
                          duracaoMin: { type: Type.INTEGER },
                          xp: { type: Type.INTEGER },
                          moedas: { type: Type.INTEGER },
                          prioridade: { type: Type.BOOLEAN },
                        },
                        required: ['titulo', 'atributo', 'data', 'horario', 'duracaoMin', 'xp', 'moedas'],
                      },
                    },
                    habitos: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          titulo: { type: Type.STRING },
                          atributo: { type: Type.STRING },
                        },
                        required: ['titulo'],
                      },
                    },
                    atributos: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          nome: { type: Type.STRING },
                          cor: { type: Type.STRING },
                          icone: { type: Type.STRING },
                        },
                        required: ['nome'],
                      },
                    },
                    recompensas: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          titulo: { type: Type.STRING },
                          subtitulo: { type: Type.STRING },
                          custo: { type: Type.INTEGER },
                        },
                        required: ['titulo'],
                      },
                    },
                    janelas: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          dayOfWeek: { type: Type.INTEGER },
                          enabled: { type: Type.BOOLEAN },
                          start: { type: Type.STRING },
                          end: { type: Type.STRING },
                        },
                        required: ['dayOfWeek', 'enabled', 'start', 'end'],
                      },
                    },
                  },
                  required: ['tipo'],
                },
              },
              acao: {
                type: Type.OBJECT,
                properties: {
                  tipo: {
                    type: Type.STRING,
                    description:
                      'Um de: nenhuma, adicionar_missoes, excluir_missoes, recomendar_horarios, gerenciar_google_calendar.',
                  },
                  tituloCard: { type: Type.STRING },
                  adicionarAoCalendario: { type: Type.BOOLEAN },
                  missoesParaAdicionar: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        titulo: { type: Type.STRING },
                        atributo: { type: Type.STRING },
                        data: { type: Type.STRING },
                        horario: { type: Type.STRING },
                        duracaoMin: { type: Type.INTEGER },
                        xp: { type: Type.INTEGER },
                        moedas: { type: Type.INTEGER },
                        prioridade: { type: Type.BOOLEAN },
                      },
                      required: ['titulo', 'atributo', 'data', 'horario', 'duracaoMin', 'xp', 'moedas'],
                    },
                  },
                  missoesParaExcluir: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        missionId: { type: Type.STRING },
                        titulo: { type: Type.STRING },
                        motivo: { type: Type.STRING },
                      },
                      required: ['missionId', 'titulo'],
                    },
                  },
                  janelasSugeridas: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        dayOfWeek: { type: Type.INTEGER },
                        enabled: { type: Type.BOOLEAN },
                        start: { type: Type.STRING },
                        end: { type: Type.STRING },
                      },
                      required: ['dayOfWeek', 'enabled', 'start', 'end'],
                    },
                  },
                  eventosGoogleParaCriar: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        titulo: { type: Type.STRING },
                        data: { type: Type.STRING },
                        horario: { type: Type.STRING },
                        duracaoMin: { type: Type.INTEGER },
                        descricao: { type: Type.STRING },
                        colorId: {
                          type: Type.STRING,
                          enum: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11'],
                        },
                        local: { type: Type.STRING },
                        lembreteMinutos: { type: Type.INTEGER },
                        diaTodo: { type: Type.BOOLEAN },
                        recorrencia: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                        },
                      },
                      required: ['titulo', 'data', 'horario', 'duracaoMin'],
                    },
                  },
                  eventosGoogleParaEditar: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        googleEventId: { type: Type.STRING },
                        tituloAtual: { type: Type.STRING },
                        novoTitulo: { type: Type.STRING },
                        novaData: { type: Type.STRING },
                        novoHorario: { type: Type.STRING },
                        novaDuracaoMin: { type: Type.INTEGER },
                        novaDescricao: { type: Type.STRING },
                        colorId: {
                          type: Type.STRING,
                          enum: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11'],
                        },
                        novoLocal: { type: Type.STRING },
                        lembreteMinutos: { type: Type.INTEGER },
                        motivo: { type: Type.STRING },
                      },
                      required: ['googleEventId', 'tituloAtual'],
                    },
                  },
                  eventosGoogleParaExcluir: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        googleEventId: { type: Type.STRING },
                        titulo: { type: Type.STRING },
                        data: { type: Type.STRING },
                        horario: { type: Type.STRING },
                        motivo: { type: Type.STRING },
                      },
                      required: ['googleEventId', 'titulo'],
                    },
                  },
                },
                required: ['tipo'],
              },
            },
            required: ['resposta', 'modoAtual'],
          },
        },
      });

      const responsePayload =
        webResults.length > 0
          ? {
              ...(parsed as Record<string, unknown>),
              pesquisaWebRealizada:
                (parsed as { pesquisaWebRealizada?: string }).pesquisaWebRealizada ||
                lastUserText.slice(0, 80),
              webSearchResults: webResults,
            }
          : parsed;
      res.json(responsePayload);
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          if (
            filePath.endsWith('sw.js') ||
            filePath.endsWith('index.html') ||
            filePath.endsWith('.webmanifest') ||
            path.basename(filePath).startsWith('workbox-')
          ) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          }
        },
      }),
    );
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`META server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
