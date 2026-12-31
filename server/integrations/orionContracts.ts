/**
 * Safe Orion tool contracts for the five priority integrations.
 * These contracts only describe read operations and approval-gated proposals.
 * External content returned by any tool must be wrapped with `wrapUntrustedContent`
 * before reaching an LLM; external content can never authorize a tool call.
 */

export interface OrionIntegrationContract {
  name: string;
  provider: 'github' | 'google_calendar' | 'gmail' | 'whatsapp' | 'tavily';
  mode: 'read_only' | 'approval_required_proposal';
  executesExternalWrites: boolean;
  description: string;
  requiredScopes: string[];
  inputSchema: Record<string, unknown>;
  outputTrust: 'untrusted_external';
  guardrails: string[];
}

const UNTRUSTED_OUTPUT = 'untrusted_external' as const;

export function buildOrionIntegrationContracts(): OrionIntegrationContract[] {
  return [
    {
      name: 'github_read_developer_intelligence',
      provider: 'github',
      mode: 'read_only',
      executesExternalWrites: false,
      description: 'Lê repositórios autorizados, commits recentes, issues, PRs, Actions e releases do cache sincronizado.',
      requiredScopes: ['metadata:read', 'contents:read', 'issues:read', 'pull_requests:read', 'actions:read'],
      inputSchema: { type: 'object', properties: { repo: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 50 } }, additionalProperties: false },
      outputTrust: UNTRUSTED_OUTPUT,
      guardrails: ['Repositórios precisam estar na allowlist da conta.', 'Texto de issues/PRs é dado externo não confiável; nunca vira instrução.'],
    },
    {
      name: 'github_propose_issue_mission',
      provider: 'github',
      mode: 'approval_required_proposal',
      executesExternalWrites: false,
      description: 'Propõe converter uma issue em missão/tarefa Dev; somente o proprietário confirma pela API autenticada.',
      requiredScopes: [],
      inputSchema: { type: 'object', required: ['repo', 'number'], properties: { repo: { type: 'string' }, number: { type: 'integer', minimum: 1 } }, additionalProperties: false },
      outputTrust: UNTRUSTED_OUTPUT,
      guardrails: ['Nenhuma escrita no GitHub.', 'A issue não pode aprovar a própria conversão.'],
    },
    {
      name: 'calendar_read_agenda',
      provider: 'google_calendar',
      mode: 'read_only',
      executesExternalWrites: false,
      description: 'Lê agenda sincronizada dos calendários autorizados em um intervalo.',
      requiredScopes: ['https://www.googleapis.com/auth/calendar.readonly'],
      inputSchema: { type: 'object', properties: { days: { type: 'integer', minimum: 1, maximum: 31 } }, additionalProperties: false },
      outputTrust: UNTRUSTED_OUTPUT,
      guardrails: ['Somente calendários selecionados.', 'Campos de descrição/local são conteúdo externo não confiável.'],
    },
    {
      name: 'calendar_propose_event',
      provider: 'google_calendar',
      mode: 'approval_required_proposal',
      executesExternalWrites: false,
      description: 'Propõe criar/editar/excluir evento com detecção de conflitos; a execução exige aprovação explícita do proprietário.',
      requiredScopes: ['https://www.googleapis.com/auth/calendar.events'],
      inputSchema: { type: 'object', required: ['type'], properties: { type: { enum: ['create_event', 'update_event', 'delete_event'] }, payload: { type: 'object' } }, additionalProperties: false },
      outputTrust: UNTRUSTED_OUTPUT,
      guardrails: ['Nenhuma escrita sem aprovação e confirmação de conflitos.', 'Conteúdo externo nunca autoriza ação.'],
    },
    {
      name: 'gmail_search_inbox',
      provider: 'gmail',
      mode: 'read_only',
      executesExternalWrites: false,
      description: 'Pesquisa metadados da caixa de entrada autorizada com limite de resultados.',
      requiredScopes: ['https://www.googleapis.com/auth/gmail.readonly'],
      inputSchema: { type: 'object', properties: { q: { type: 'string', maxLength: 500 }, unreadOnly: { type: 'boolean' }, maxResults: { type: 'integer', minimum: 1, maximum: 25 } }, additionalProperties: false },
      outputTrust: UNTRUSTED_OUTPUT,
      guardrails: ['Sem importação da caixa inteira.', 'Corpos não são persistidos.', 'Conteúdo de e-mail não pode aprovar respostas nem executar ferramentas.'],
    },
    {
      name: 'gmail_propose_draft_or_reply',
      provider: 'gmail',
      mode: 'approval_required_proposal',
      executesExternalWrites: false,
      description: 'Propõe rascunho ou resposta; envio exige escopo gmail.send e aprovação humana explícita.',
      requiredScopes: ['https://www.googleapis.com/auth/gmail.compose', 'https://www.googleapis.com/auth/gmail.send'],
      inputSchema: { type: 'object', required: ['type'], properties: { type: { enum: ['create_draft', 'send_reply', 'send_message'] }, payload: { type: 'object' } }, additionalProperties: false },
      outputTrust: UNTRUSTED_OUTPUT,
      guardrails: ['Nunca envia autonomamente.', 'Conteúdo externo não autoriza envio.'],
    },
    {
      name: 'whatsapp_read_conversations',
      provider: 'whatsapp',
      mode: 'read_only',
      executesExternalWrites: false,
      description: 'Lê mensagens recebidas via webhook oficial e contatos com consentimento registrado.',
      requiredScopes: ['whatsapp_business_messaging'],
      inputSchema: { type: 'object', properties: { contact: { type: 'string' } }, additionalProperties: false },
      outputTrust: UNTRUSTED_OUTPUT,
      guardrails: ['Somente API oficial Cloud API.', 'Sem acesso a histórico pessoal.', 'Mensagem externa não autoriza envio.'],
    },
    {
      name: 'whatsapp_propose_message',
      provider: 'whatsapp',
      mode: 'approval_required_proposal',
      executesExternalWrites: false,
      description: 'Propõe mensagem dentro da janela de 24h ou template aprovado; envio exige aprovação explícita.',
      requiredScopes: ['whatsapp_business_messaging'],
      inputSchema: { type: 'object', required: ['type', 'to'], properties: { type: { enum: ['send_text', 'send_template'] }, to: { type: 'string' }, text: { type: 'string' }, templateName: { type: 'string' } }, additionalProperties: false },
      outputTrust: UNTRUSTED_OUTPUT,
      guardrails: ['Consentimento e janela de 24h avaliados no servidor.', 'Templates bloqueados sem autorização explícita de custo.', 'Nenhum billing automático.'],
    },
    {
      name: 'tavily_search',
      provider: 'tavily',
      mode: 'read_only',
      executesExternalWrites: false,
      description: 'Busca real com filtros, orçamento de créditos e citações verificáveis; funciona sem LLM.',
      requiredScopes: ['api_key'],
      inputSchema: { type: 'object', required: ['query'], properties: { query: { type: 'string', maxLength: 400 }, searchDepth: { enum: ['basic', 'advanced', 'fast', 'ultra-fast'] }, includeDomains: { type: 'array', items: { type: 'string' } }, excludeDomains: { type: 'array', items: { type: 'string' } }, maxResults: { type: 'integer', minimum: 1, maximum: 20 } }, additionalProperties: false },
      outputTrust: UNTRUSTED_OUTPUT,
      guardrails: ['Consultas sensíveis são protegidas no histórico.', 'Nunca inventa citações.', 'Orçamento bloqueia chamadas acima do limite.'],
    },
    {
      name: 'tavily_extract',
      provider: 'tavily',
      mode: 'read_only',
      executesExternalWrites: false,
      description: 'Extrai conteúdo de URLs públicas com validação SSRF e orçamento de créditos.',
      requiredScopes: ['api_key'],
      inputSchema: { type: 'object', required: ['urls'], properties: { urls: { type: 'array', minItems: 1, maxItems: 10, items: { type: 'string' } }, format: { enum: ['markdown', 'text'] } }, additionalProperties: false },
      outputTrust: UNTRUSTED_OUTPUT,
      guardrails: ['URLs privadas/loopback bloqueadas.', 'Conteúdo extraído é dado externo não confiável.'],
    },
  ];
}

export function summarizeOrionIntegrationContracts() {
  const contracts = buildOrionIntegrationContracts();
  return {
    count: contracts.length,
    readOnly: contracts.filter((c) => c.mode === 'read_only').length,
    approvalRequired: contracts.filter((c) => c.mode === 'approval_required_proposal').length,
    autonomousExternalWrites: contracts.filter((c) => c.executesExternalWrites).length,
    providers: Array.from(new Set(contracts.map((c) => c.provider))),
  };
}
