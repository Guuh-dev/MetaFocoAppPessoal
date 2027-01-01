# Credenciais de provedores no cofre (Missão 2)

## Objetivo

Guardar chaves/tokens de provedores que não usam OAuth de integração (Tavily, WhatsApp Cloud API e GitHub) no mesmo cofre criptografado do Integration Engine, sem expor o valor em respostas, logs ou auditoria.

## Criptografia e persistência

- Algoritmo: AES-256-GCM com AAD `accountId:provider` (mesmo envelope de Gmail/Calendar).
- Chave: `INTEGRATION_TOKEN_KEY` (obrigatória em staging/produção; mínimo 32 caracteres). Sem a chave não há gravação de credencial.
- Tabela: `integration_connections.credentials_encrypted`, via `store.saveConnection`.
- Atualizações de status/metadados que omitem `credentials` **preservam** o envelope existente (`COALESCE` no UPDATE do PostgreSQL e retenção no store em memória). Apenas `disconnect`/`deleteConnection` remove o envelope.
- Migração legada: envelopes antigos só abrem com `INTEGRATION_TOKEN_LEGACY_KEYS` temporário e são regravados com a chave ativa no boot.

## Contrato HTTP (proprietário autenticado)

`PUT /api/integrations/:provider/credentials`

- Provedores aceitos: `tavily`, `whatsapp`, `github`. Provedores OAuth (`gmail`, `google_calendar`) retornam `400 PROVIDER_NOT_TOKEN_BASED`.
- Corpo: `{ "credential": "<token ou chave>", "label": "opcional" }` (aliases `apiKey`/`token` aceitos).
- Validação: 8 a 4096 caracteres, sem espaços/controle. Falha: `400 INVALID_CREDENTIAL`.
- Resposta: `{ ok: true, provider, saved: true, storage: "vault", credentialSource: "vault", externalAccountLabel }`. O valor nunca é devolvido.
- Auditoria: evento `credential_saved` com `storage=vault; source=operator; value=redacted`.
- Conta: resolvida por `resolveAuthenticatedAccountId` (sessão do proprietário; modo legado `api_key` mantém as limitações documentadas em `LEGACY_API_KEY_MODE.md`).

`POST /api/integrations/:provider/disconnect`

- Rejeita ações pendentes, apaga dados do provedor e remove a conexão com o envelope. Para Google, revoga o token no provedor.

## Resolução nos adaptadores

Ordem: credencial do cofre da conta (`connection.credentials.accessToken`) e, se ausente, variável de ambiente dedicada (compatibilidade de implantação). Envelope ilegível falha fechado e não cai para env.

| Provedor | Credencial no cofre | Segredos de aplicação (somente deploy env) | Fonte exibida no overview |
|---|---|---|---|
| Tavily | API key (`tvly-...`) | orçamento mensal; limite por minuto | `settingsSummary.credentialSource` |
| WhatsApp | token oficial da Cloud API | `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_ALLOW_TEMPLATE_SENDS=false` | `settingsSummary.credentialSource` |
| GitHub | PAT fine-grained read-only ou token de instalação | `GITHUB_INTEGRATION_TOKEN` (fallback) | `settingsSummary.credentialSource` |

## Desconexão efetiva (revogação por conta)

- `POST /api/integrations/:provider/disconnect` revoga o token Google quando aplicável, rejeita ações pendentes, purga dados/caches do provedor, apaga o envelope criptografado e grava um **tombstone persistente** da conta/provedor em `integration_connections`: `status = 'revoked'`, `settings.credentialRevoked = true`, `settings.credentialRevokedAt`, sem credencial e sem dados do provedor.
- Enquanto o tombstone existir, os resolvedores de credencial ignoram o cofre (já vazio) **e qualquer fallback por variável de ambiente** (`TAVILY_INTEGRATION_API_KEY`, `WHATSAPP_CLOUD_ACCESS_TOKEN`, `GITHUB_INTEGRATION_TOKEN`). O helper é `isProviderCredentialRevoked(conn)` em `server/integrations/engineStore.ts`.
- `GET /api/integrations/overview` reporta `status: "revoked"`, `configured: false`, `connected: false` para essa conta. Outras contas não são afetadas.
- A revogação sobrevive a reinícios porque vive na linha da conexão no PostgreSQL. Chamadas em voo que terminem depois do disconnect não ressuscitam a conta (atualizações de status checam o tombstone).
- Reconectar é explícito: `PUT /api/integrations/:provider/credentials` (ou novo consentimento OAuth) grava nova credencial e remove `credentialRevoked`/`credentialRevokedAt`.
- No GitHub, a leitura pública anônima continua sem autenticação; o que fica bloqueado é o uso de token do cofre ou do ambiente após a revogação.

## Limites locais do Tavily

- `TAVILY_MONTHLY_CREDIT_BUDGET` (padrão 1000, plano gratuito): bloqueia antes de estourar com `429 TAVILY_BUDGET_EXCEEDED`.
- **Entre processos e após reinícios:** cada chamada reserva créditos de forma atômica no banco (`integration_usage_reservations`, transação com `pg_advisory_xact_lock` por conta+provedor). A verificação soma o uso mensal persistido (`integration_usage`) + reservas ativas + crédito pedido contra o teto. Reservas vêm de `reserveUsageBudget`/`releaseUsageBudget` no store e expiram em 180 s (TTL), então um processo que morreu no meio de uma chamada não trava o orçamento para sempre. Tabela criada de forma idempotente no boot do store PostgreSQL.
- `TAVILY_MAX_CALLS_PER_MINUTE` (padrão 20, faixa 1 a 600): janela deslizante de 60 s por conta no processo; excedente retorna `429 TAVILY_RATE_LIMITED` sem chamar o provedor. (O teto por minuto é local ao processo; o teto mensal é compartilhado.)
- Cache de 15 min evita consumo repetido; respostas em cache têm `creditsUsed: 0`.
- Nenhum billing ou cartão é ativado pela integração.
