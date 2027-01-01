import type { IntegrationAuthKind, IntegrationProvider } from './engineTypes.ts';

export const CALENDAR_READ_SCOPES = ['https://www.googleapis.com/auth/calendar.readonly'];
export const CALENDAR_WRITE_SCOPES = [
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/calendar.events',
];
export const GMAIL_READ_SCOPES = ['https://www.googleapis.com/auth/gmail.readonly'];
export const GMAIL_DRAFT_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
];
export const GMAIL_SEND_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/gmail.send',
];
export const GMAIL_MANAGE_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.modify',
];

/** Minimal OAuth scopes per requested capability level. */
export const GOOGLE_LEVEL_SCOPES: Record<string, string[]> = {
  calendar_read: CALENDAR_READ_SCOPES,
  calendar_write: CALENDAR_WRITE_SCOPES,
  gmail_read: GMAIL_READ_SCOPES,
  gmail_draft: GMAIL_DRAFT_SCOPES,
  gmail_send: GMAIL_SEND_SCOPES,
  gmail_manage: GMAIL_MANAGE_SCOPES,
};

export interface ProviderDefinition {
  id: IntegrationProvider;
  name: string;
  description: string;
  authKind: IntegrationAuthKind;
  requiresHitlForWrites: boolean;
  capabilities: string[];
  officialDocs: string[];
  plan: string;
  limitsNote: string;
  budgetNote: string;
}

export const PROVIDER_CATALOG: Record<IntegrationProvider, ProviderDefinition> = {
  github: {
    id: 'github',
    name: 'GitHub',
    description: 'Developer Intelligence: repositórios autorizados, commits, issues, PRs, Actions, releases e resumo semanal.',
    authKind: 'token',
    requiresHitlForWrites: true,
    capabilities: [
      'repos_autorizados', 'commits', 'issues', 'pull_requests', 'actions_runs', 'releases',
      'heatmap_contribuicoes', 'issue_para_missao', 'resumo_semanal', 'read_only',
    ],
    officialDocs: [
      'https://docs.github.com/en/rest',
      'https://docs.github.com/en/graphql',
      'https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api',
      'https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens',
    ],
    plan: 'Público (anônimo, 60 req/h) ou fine-grained PAT somente leitura (5.000 req/h)',
    limitsNote:
      'REST autenticado: 5.000 req/h por usuário; anônimo: 60 req/h por IP. GraphQL: 5.000 pontos/h. Limites secundários: até 100 requisições concorrentes, 900 pontos/min REST e 2.000 pontos/min GraphQL. Fine-grained PAT read-only exige Metadata, Contents, Issues, Pull Requests e Actions: read nos repositórios escolhidos. Heatmap de contribuições usa GraphQL autenticado; commits são contados separadamente de contribuições.',
    budgetNote: 'Gratuito; sem billing. Escritas não são executadas nesta integração.',
  },
  google_calendar: {
    id: 'google_calendar',
    name: 'Google Calendar',
    description: 'Smart Scheduling: calendários autorizados, sync incremental, eventos reais, time blocking e ações com aprovação.',
    authKind: 'oauth2',
    requiresHitlForWrites: true,
    capabilities: [
      'sync_incremental', 'multiplos_calendarios', 'eventos_recorrentes', 'timezones',
      'deteccao_conflitos', 'time_blocking', 'criar_editar_excluir_com_aprovacao', 'agenda_para_briefing',
    ],
    officialDocs: [
      'https://developers.google.com/workspace/calendar/api/v3/reference/events/list',
      'https://developers.google.com/workspace/calendar/api/guides/sync',
      'https://developers.google.com/workspace/calendar/api/auth',
      'https://developers.google.com/workspace/calendar/api/guides/quota',
    ],
    plan: 'Google Calendar API v3 — cota gratuita por projeto',
    limitsNote:
      'Cotas oficiais (2026): 10.000 req/min por projeto e 600 req/min por usuário/projeto, além de limites operacionais de escrita. Sync incremental usa nextSyncToken; 410 Gone exige limpar o cache e refazer a sincronização completa. Escopos: calendar.readonly para leitura e calendar.events para escrita; calendar.events não pode ser combinado com syncToken em parâmetros inválidos como orderBy/timeMin.',
    budgetNote: 'Sem custo direto para uso pessoal típico; billing do Google Cloud não é ativado por esta integração.',
  },
  gmail: {
    id: 'gmail',
    name: 'Gmail',
    description: 'Communication Center: caixa autorizada, busca, threads, labels, follow-ups, rascunhos e respostas com confirmação.',
    authKind: 'oauth2',
    requiresHitlForWrites: true,
    capabilities: [
      'ler_inbox_autorizada', 'nao_lidos', 'pesquisa', 'threads', 'labels', 'destaques',
      'email_para_missao', 'followup_negocios', 'rascunhos', 'respostas_com_aprovacao',
    ],
    officialDocs: [
      'https://developers.google.com/workspace/gmail/api/reference/rest',
      'https://developers.google.com/workspace/gmail/api/auth/scopes',
      'https://developers.google.com/workspace/gmail/api/guides/threads',
      'https://developers.google.com/workspace/gmail/api/reference/quota',
    ],
    plan: 'Gmail API v1 — cota gratuita do projeto Google Cloud',
    limitsNote:
      'Escopos: gmail.readonly, gmail.compose e gmail.modify são restritos; gmail.send é sensível. gmail.compose cria/gerencia rascunhos e também pode enviar; este engine só permite envio quando gmail.send foi concedido e a ação foi aprovada. Em app External/Testing: máximo de 100 usuários de teste e refresh tokens expiram em ~7 dias; uso público exige verificação Google e avaliação de segurança CASA anual para escopos restritos. Cotas desde 05/2026: 1.200.000 unidades/min/projeto e 6.000/min/usuário; mensagens.list=5, messages.get=20 (full/raw=60), threads.get=40, drafts.create=10, drafts.send/messages.send=100. Nenhuma importação da caixa inteira.',
    budgetNote: 'Standard Tier gratuito (Scaled REST billing apenas a partir de 04/2027). Envio/recebimento depende da conta e das políticas do Google. Nenhum envio autônomo.',
  },
  whatsapp: {
    id: 'whatsapp',
    name: 'WhatsApp',
    description: 'Communication & Follow-up oficial via WhatsApp Business Cloud API: webhooks autenticados, consentimento, janela de 24h, templates e aprovação.',
    authKind: 'webhook',
    requiresHitlForWrites: true,
    capabilities: [
      'cloud_api_oficial', 'webhook_assinado', 'contatos_com_consentimento', 'mensagens_recebidas',
      'janela_atendimento_24h', 'templates', 'followups', 'drafts_com_aprovacao', 'status_entrega',
    ],
    officialDocs: [
      'https://developers.facebook.com/docs/whatsapp/cloud-api',
      'https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks/payload-examples',
      'https://developers.facebook.com/docs/whatsapp/pricing',
      'https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint',
    ],
    plan: 'WhatsApp Business Platform (Cloud API) — requer conta comercial Meta e número elegível',
    limitsNote:
      'Somente API oficial. Não acessa histórico do WhatsApp pessoal (a Cloud API só entrega eventos futuros via webhook; sincronização de histórico existe apenas no app WhatsApp Business via Embedded Signup, com permissão, em até 24h do onboarding). Envio livre permitido apenas dentro da janela de atendimento de 24h iniciada por mensagem do cliente; fora dela, apenas templates aprovados. Conta de teste só envia para destinatários cadastrados/verificados (erro 131030). Exige Meta Business, número elegível (não ativo no WhatsApp), token oficial e templates aprovados. Webhooks falhos são repetidos por até 7 dias e podem duplicar — o engine deduplica por assinatura.',
    budgetNote:
      'Desde 01/07/2025 a Meta cobra por mensagem entregue. Desde 01/10/2026 cada número comercial recebe 1.000 mensagens de serviço grátis/mês (não cumulativas); marketing, utilidade e autenticação são cobrados. Preços variam por país/categoria. Billing NÃO é ativado por esta integração; envio de template só é permitido com flag explícita e orçamento local.',
  },
  tavily: {
    id: 'tavily',
    name: 'Tavily',
    description: 'Research Engine: busca real, extração, filtros, citações verificáveis, histórico, biblioteca e orçamento de créditos.',
    authKind: 'token',
    requiresHitlForWrites: false,
    capabilities: [
      'pesquisa_real', 'extract', 'filtros_dominio', 'filtros_temporais', 'profundidade',
      'citacoes_verificaveis', 'historico', 'cache', 'deduplicacao', 'biblioteca',
      'exportacao_referencias', 'orcamento_creditos', 'deep_research',
    ],
    officialDocs: [
      'https://docs.tavily.com/documentation/api-reference/endpoint/search',
      'https://docs.tavily.com/documentation/api-reference/endpoint/extract',
      'https://docs.tavily.com/documentation/api-credits',
      'https://docs.tavily.com/documentation/api-reference/endpoint/usage',
    ],
    plan: 'Tavily API — researcher/developer com 1.000 créditos mensais gratuitos (sem cartão)',
    limitsNote:
      'Requer chave própria nova (não reutiliza chave exposta). Search: basic/fast/ultra-fast = 1 crédito, advanced = 2; auto_parameters pode escolher advanced e é evitado. max_results até 20; include_domains até 300; exclude_domains até 150; filtros de data usam start_date/end_date (YYYY-MM-DD) com filter_by_published_date=true, ou time_range=day|week|month|year; não há parâmetro days. Extract: até 20 URLs; basic = 1 crédito por 5 URLs bem-sucedidas, advanced = 2 por 5; falhas não são cobradas. Rate limit do plano gratuito: ~100 RPM; endpoint /usage limitado a 10 req/10 min. Cache local de 15 min evita consumo repetido.',
    budgetNote: 'Plano gratuito não exige cartão; upgrade pago não é ativado. O engine bloqueia chamadas ao atingir o orçamento mensal configurado (TAVILY_MONTHLY_CREDIT_BUDGET, padrão 1.000).',
  },
};

export const INTEGRATION_LIMITS = {
  TAVILY_DEFAULT_MONTHLY_CREDITS: 1000,
  TAVILY_DEFAULT_MAX_CALLS_PER_MINUTE: 20,
  GITHUB_ANON_REPO_LIMIT: 10,
  GITHUB_SYNC_PAGE_CAP: 3,
  GITHUB_MAX_REPOS: 10,
  CALENDAR_FULL_WINDOW_DAYS_PAST: 7,
  CALENDAR_FULL_WINDOW_DAYS_FUTURE: 30,
  CALENDAR_MAX_PAGES: 10,
  GMAIL_MAX_RESULTS: 25,
  WHATSAPP_SERVICE_WINDOW_MS: 24 * 60 * 60 * 1000,
} as const;

export function envValue(env: NodeJS.ProcessEnv, name: string): string {
  return (env[name] || '').trim();
}

export function requiredEnvMissing(env: NodeJS.ProcessEnv, provider: IntegrationProvider): string[] {
  if (provider === 'github') return [];
  if (provider === 'tavily') return envValue(env, 'TAVILY_INTEGRATION_API_KEY') ? [] : ['TAVILY_INTEGRATION_API_KEY'];
  if (provider === 'whatsapp') {
    const missing: string[] = [];
    if (!envValue(env, 'WHATSAPP_CLOUD_ACCESS_TOKEN')) missing.push('WHATSAPP_CLOUD_ACCESS_TOKEN');
    if (!envValue(env, 'WHATSAPP_PHONE_NUMBER_ID')) missing.push('WHATSAPP_PHONE_NUMBER_ID');
    if (!envValue(env, 'WHATSAPP_APP_SECRET')) missing.push('WHATSAPP_APP_SECRET');
    if (!envValue(env, 'WHATSAPP_WEBHOOK_VERIFY_TOKEN')) missing.push('WHATSAPP_WEBHOOK_VERIFY_TOKEN');
    return missing;
  }
  const missing: string[] = [];
  if (!envValue(env, 'GOOGLE_OAUTH_CLIENT_ID') && !envValue(env, 'GOOGLE_CLIENT_ID')) missing.push('GOOGLE_OAUTH_CLIENT_ID');
  if (!envValue(env, 'GOOGLE_OAUTH_CLIENT_SECRET')) missing.push('GOOGLE_OAUTH_CLIENT_SECRET');
  if (!envValue(env, 'APP_URL') && !envValue(env, 'META_BACKEND_URL')) missing.push('APP_URL');
  return missing;
}
