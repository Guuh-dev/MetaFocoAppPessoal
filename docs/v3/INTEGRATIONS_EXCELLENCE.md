# META 3.0 — Integration Excellence (GitHub, Calendar, Gmail, WhatsApp, Tavily)

**Baseline:** `d5577fac642d480b532d0da86fb3b7f4999fa4ee`
**Código validado nesta rodada:** `c82e695e6f1a101b27585866b556dede2cf05e2c` (branch `recovery/v3-termux-qa`)
**Data da verificação:** 2026-12-31 (custos/limites oficiais conferidos nesta data)
**Escopo respeitado:** somente staging; sem produção, billing, merge, Release/OTA, sem ativar Orion e sem iniciar os 14 dias.

> Critério de honestidade: **PASS** = comprovado por teste real ou chamada real autorizada; **BLOCKED** = impede operação real por consentimento, credencial nova, elegibilidade ou custo; **N/A** = não se aplica. Mocks comprovam o motor/contrato, não substituem integração externa real.

## 1. Matriz antes → depois

| Integração | Antes (baseline `d5577fa`) | Depois (implementado nesta rodada) | Evidência real / status |
|---|---|---|---|
| **GitHub** | Só portfólio read-only (`/users/{u}/repos`), fallback fabricado quando offline, token legado `GITHUB_TOKEN/GITHUB_OTA_TOKEN`; sem issues/PRs/Actions/heatmap/missões. | Allowlist read-only de repositórios; REST paginado com cache/ETag e sincronização incremental por `since`; commits, issues (PRs filtrados), PRs, Actions runs, releases; heatmap GraphQL autenticado separado de commits; resumo semanal determinístico; issue → missão + tarefa Dev idempotente; vínculo repo ↔ projeto Dev; escrita não implementada; token legado não é mais usado. | **PASS staging real (anônimo público)**: 1 repo autorizado, 300 commits (3 páginas), 66 issues, 102 PRs, 30 execuções (9 falhas), 3 releases; issue real `#168` convertida em missão + Dev task, dedup no replay. **BLOCKED**: heatmap/contribuições e repos privados exigem fine-grained PAT read-only (`GITHUB_INTEGRATION_TOKEN`). |
| **Google Calendar** | Somente cliente (browser/Capacitor) com janela fixa ±30 dias, sem syncToken, sem cache persistente, escopos amplos de Gmail junto do Calendar. | OAuth incremental granular (`calendar.readonly`; escrita adiciona `calendar.events`); token criptografado no servidor; múltiplos calendários; sync incremental com `nextSyncToken`, tratamento de `410 Gone` (limpa cache e refaz full), paginação; timezones IANA; eventos recorrentes (instâncias); detecção de conflitos; time blocking; ações create/update/delete via proposta + aprovação explícita; vínculo missão ↔ evento; agenda no Home/Week/Command Center. | **PASS (motor/backend/UI/testes)**: fluxo OAuth mock E2E, sync/410/multi-calendário, conflito → aprovação, time blocking. **PASS start OAuth live**: escopos exatos `calendar.readonly calendar.events`. **BLOCKED live**: consentimento Google do proprietário necessário para conectar/sincronizar/executar ação real. |
| **Gmail** | `src/services/gmailService.ts` no cliente: lista metadados, envia e modifica direto com token do browser; escopos `gmail.modify` + `gmail.send` juntos; sem rascunhos, threads, labels, missões ou follow-ups. | OAuth em níveis separados: `gmail.readonly`, `+gmail.compose` (rascunhos), `+gmail.send` (envio), `gmail.modify` opcional para organizar; envio exige `gmail.send` **e** aprovação explícita; cache só de metadados da inbox (máx. 25/busca, retenção 30 dias/300 itens); threads e corpos lidos ao vivo sem persistir; labels; busca; rascunhos/respostas por MIME seguro; e-mail → missão + follow-up em Negócios; indicadores no Command Center. | **PASS (motor/backend/UI/testes)**: escopos separados, rascunho sem envio até aprovar, envio bloqueado sem `gmail.send`, thread sem HTML/script, missão + lead idempotentes. **PASS start OAuth live** (draft exclui `gmail.send`). **BLOCKED live**: consentimento Google (External/Testing: 100 testadores, refresh ~7 dias; Restricted scopes exigem verificação + CASA para uso público). |
| **WhatsApp** | `serverIntegrations.ts` usava **Baileys/WhatsApp Web não oficial**, com QR, credenciais em disco e risco de banimento; sem webhooks oficiais, consentimento ou templates. | Baileys removido do código/dependência; rotas legadas `/api/whatsapp/*` retornam **410**; WhatsApp Business **Cloud API oficial**: verificação de webhook GET, HMAC SHA-256 `X-Hub-Signature-256` sobre corpo bruto, deduplicação de entregas, contatos com opt-in explícito, janela de 24h, templates aprovados, status de entrega, orçamento local, rascunhos com aprovação, follow-up em Negócios, sem histórico pessoal. Envio de template bloqueado por padrão (`WHATSAPP_ALLOW_TEMPLATE_SENDS=false`) para não gerar cobrança. | **PASS (motor/backend/UI/testes)**: assinatura inválida 401, entrega válida processada, replay deduplicado, inbound não presume opt-in, janela 24h, template bloqueado sem flag, aprovação envia, budget bloqueia, conversa → missão + lead. **BLOCKED live**: faltam conta Meta Business, número elegível e token/app secret/verify token oficiais de staging. Histórico do WhatsApp pessoal **N/A** (API oficial não oferece). |
| **Tavily** | Busca básica no `serverIntegrations.ts` com `TAVILY_API_KEY` antiga, cache em memória, sem extract/filtros estruturados/histórico/library/budget; Orion dependia de LLM para parte do valor. | Engine Tavily dedicado com chave **nova** (`TAVILY_INTEGRATION_API_KEY`, sem reutilizar a exposta): search (basic/advanced/fast/ultra-fast, domínios, datas/`time_range`, tópico, answer/raw_content, `max_age_hours`), extract (1–10 URLs, SSRF bloqueado), deep research determinístico com citações e contradições, cache 15 min, dedupe canônico de URLs, histórico com proteção de consultas sensíveis, Biblioteca de Conhecimento, exportação BibTeX/RIS/JSON/Markdown, orçamento mensal de créditos e bloqueio sem key; funciona com Orion desligado. | **PASS (motor/backend/UI/testes)**: cache não consome crédito, dedupe, citações reais, orçamento 429, consulta sensível não fica em claro, extract com falha parcial, deep research com fontes reais, export. **BLOCKED live**: sem `TAVILY_INTEGRATION_API_KEY` nova; chamada live retorna 503 `TAVILY_NOT_CONFIGURED` (nada é fabricado). |

## 2. Integration Engine compartilhada

- **Código:** `server/integrations/` (`engine.ts`, `engineStore.ts`, `httpClient.ts`, `googleOAuth.ts`, serviços por provedor, `router.ts`, `orionContracts.ts`).
- **Persistência (PostgreSQL, migração `v3_schema_migrations` versão 4):** `integration_connections`, `integration_sync_state`, `integration_items`, `integration_actions`, `integration_audit`, `integration_usage`, `integration_oauth_states`, `integration_webhook_events`.
- **Isolamento:** todas as consultas são por `account_id` autenticado (owner session/API key); ações e auditoria são por conta. O webhook oficial atribui eventos ao proprietário único de staging via HMAC (segredo do app), sem confiar em conteúdo externo.
- **Cofre de tokens:** AES-256-GCM com AAD `accountId:provider`, chave derivada exclusivamente de `INTEGRATION_TOKEN_KEY` (32+ caracteres, obrigatória em staging/produção e validada pelo preflight). Envelopes antigos podem ser migrados explicitamente com `INTEGRATION_TOKEN_LEGACY_KEYS`; sem correspondência o boot falha sem apagar tokens. Tokens nunca são devolvidos por endpoints, logs ou auditoria.
- **Backup/restore:** `integration_connections` e `integration_oauth_states` são **excluídas** do backup e limpas no destino (como `meta_owner_sessions`/`mcp_tokens`). Roundtrip local 9/9 PASS comprova que conexões OAuth antigas não são reativadas.
- **Resiliência:** timeout, retry limitado com backoff/`Retry-After`, circuit breaker por conta+provedor, rate limit headers, registro de uso/créditos, cache e idempotência (`idempotency_key` única por conta+provedor).
- **HITL:** toda escrita externa (Calendar create/update/delete, Gmail draft/send/modify, WhatsApp send) vira `integration_actions` com `status=pending_approval`, preview, expiração e aprovação/rejeição explícita do proprietário; ações já decididas não reexecutam; corpo de e-mail/mensagem é limpo da ação após execução.
- **Conteúdo externo não confiável:** `wrapUntrustedContent` marca `trust=untrusted_external` e detecta padrões de prompt injection; serviços retornam `untrustedExternalContent: true`; contratos de Orion são read-only ou propostas com aprovação e **zero** escritas autônomas (`executesExternalWrites=false`). Conteúdo de e-mail, issue, mensagem, evento ou página nunca autoriza ferramenta, aprovação ou leitura de segredo.
- **Orion:** permanece `ORION_ENABLED=false`; a pesquisa Tavily e o valor das integrações não dependem de LLM. Contratos de ferramentas preparados em `/api/integrations/orion/contracts` (10 contratos; 6 read-only diretos/contextuais + propostas HITL).
- **UI:** `src/components/IntegrationHubPanel.tsx` dentro de `V3ModulesHub` (aba Conectores), com status real, permissões, última sync, erros, conexão/reconexão, revogação, ações, limites/orçamento, missões e auditoria; `CommandCenterView` exibe briefing real; Home/Week consomem a agenda server-side quando houver Calendar conectado. Design usa tokens CSS existentes (`--bg-card`, `--accent`, `--pastel-*`, `--font-editorial`) e preserva os 5 temas.

## 3. Limites e custos oficiais verificados (2026-12-31)

| Serviço | Plano/limite verificado | Custo / billing | Fonte oficial |
|---|---|---|---|
| GitHub | REST autenticado 5.000 req/h; anônimo 60 req/h; GraphQL 5.000 pontos/h; até 100 concorrentes, 900 pontos/min REST, 2.000/min GraphQL; fine-grained read-only: Metadata, Contents, Issues, PRs, Actions read. | Gratuito; sem billing. | docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api |
| Google Calendar | 10.000 req/min/projeto; 600 req/min/usuário/projeto; `nextSyncToken`; `410` força full sync; `calendar.events` para escrita, `calendar.readonly` para leitura. | Standard Tier gratuito; cobrança escalada só a partir de 04/2027; billing não ativado. | developers.google.com/workspace/calendar/api/guides/quota |
| Gmail | 1.200.000 unidades/min/projeto; 6.000/min/usuário; messages.list=5, messages.get=20 (full/raw=60), threads.get=40, drafts.create=10, drafts.send/messages.send=100. External Testing: 100 testadores, refresh ~7 dias; Restricted scopes exigem verificação + CASA anual para público. | Standard Tier gratuito; Scaled REST billing só a partir de 04/2027; sem billing. | developers.google.com/workspace/gmail/api/reference/quota e /auth/scopes |
| WhatsApp Cloud API | Conta Meta Business + número elegível; teste só envia para destinatários cadastrados/verificados (131030); janela de serviço 24h; fora dela apenas template aprovado; webhooks reenviam até 7 dias e podem duplicar. Sem histórico pessoal. | Por mensagem entregue desde 01/07/2025; desde 01/10/2026, 1.000 mensagens de serviço grátis/mês por número (não cumulativas); templates e excedentes cobrados por país/categoria. Billing **não** ativado; template bloqueado por flag. | developers.facebook.com/docs/whatsapp/pricing |
| Tavily | 1.000 créditos/mês grátis (sem cartão); basic/fast/ultra-fast=1, advanced=2; extract basic=1/5 URLs, advanced=2/5; falhas não cobradas; max_results 20; include_domains 300 / exclude 150; `start_date`/`end_date` + `filter_by_published_date`, ou `time_range`; sem `days`; cache/best practices; /usage 10 req/10 min. | Plano gratuito sem cartão; upgrade pago não ativado; orçamento local bloqueia excesso. | docs.tavily.com/documentation/api-credits e endpoints search/extract |

## 4. Testes e evidências

| Verificação | Resultado | Evidência |
|---|---|---|
| Novos testes do motor (9) | **PASS 9/9** | `tests/security/integrationEngine.test.ts` |
| Novo teste HTTP/segurança (auth, OAuth, webhook, Command Center, legado 410) | **PASS 1/1** | `tests/security/integrationsHttp.test.ts` |
| Regressões direcionadas (owner session, Orion desligado/local, Cron staging, preflight, integração legada, R2/backup) | **PASS 48/48** (rodada anterior) + **PASS 40/40** (subset pós-mudança) | logs em `C:\Users\Gusta\meta-qa-web\artifacts\closure-*.log` e execução local |
| Testes legados de Orion/app actions/serverAuth ajustados para credencial nova/rota oficial | **PASS 88/88** | execução `orionAppActions` + `orionV2Harness` + `serverAuth` |
| `npm run lint` (TypeScript) | **PASS** | execução local |
| `npm run build` (Vite/PWA) | **PASS** | execução local |
| `npm run security:secrets` | **0 vazamentos** | execução local |
| Backup roundtrip local (9 checks; sessões/tokens/conexões OAuth não reativados) | **PASS 9/9** | relatório local `meta-pgbackup-roundtrip-*.json` |
| Backup diário staging pós-integração via GitHub Actions run `53055224592` | **success** | bundle `gdrive:meta-backups/staging/daily/2026-12-31`: 24 tabelas, 547 linhas, schema 1–4, sem `integration_connections`/`integration_oauth_states` |
| Verificação/restauração do bundle diário do Drive em banco limpo | **PASS 4/4** | `artifacts\offsite-restore\integrations-restore.log` / `restore-proof.json` |
| Live staging API + Command Center (`integrations-live-check`) | **PASS 19/19** | `C:\Users\Gusta\meta-qa-web\artifacts\integrations-live-check.json` e `.log` |
| UI QA real em Chromium headless (desktop 1440x900 + mobile 390x844, sem overflow, sem exceções) | **PASS 6/6** | `artifacts\integration-hub-desktop-2026-12-31.png`, `integration-hub-mobile-2026-12-31.png`, `command-center-integrations-desktop-2026-12-31.png`, `integrations-ui-qa.json` |

### Evidências live staging (2026-12-31)

- Health: `integrationsStorage=postgres`, `integrationsStorageReady=true`, Orion `disabled`.
- Overview: `github=connected`, `google_calendar=needs_auth`, `gmail=needs_auth`, `whatsapp=blocked`, `tavily=blocked` — estados honestos.
- GitHub real (anônimo, repositório público autorizado `Guuh-dev/MetaFocoAppPessoal`): 1 repo, 300 commits (limite de 3 páginas×100), 66 issues, 102 PRs, 30 runs (9 falhas), 3 releases; issue real convertida em missão + tarefa Dev com deduplicação; projeto Dev existente vinculado.
- Command Center: `integrationBriefing.connectedCount=1`, GitHub conectado, `openMissionsCount=1`, `pendingActionsCount=0`; ações de próxima etapa geradas de dados reais.
- Tavily: `POST /api/integrations/tavily/search` → 503 `TAVILY_NOT_CONFIGURED` (sem invenção de resultados).
- WhatsApp: `POST /api/integrations/whatsapp/actions` → 503 `WHATSAPP_NOT_CONFIGURED`; legado `/api/whatsapp/status` → 410 `UNOFFICIAL_WHATSAPP_RETIRED`.
- Calendar/Gmail: `oauth/start` live retornou URLs Google com escopos exatos e PKCE; callback real não foi concluído por falta de consentimento interativo do proprietário (bloqueio esperado).
- Auditoria sem tokens/segredos; contratos Orion com `orionEnabled=false` e zero escritas autônomas.

### Gates finais executados (HEAD de código `c82e695`)

- `npm run lint` → exit 0.
- `npm run build:prod` → exit 0 (Vite/PWA + `server.mjs` 1.2 MB).
- `npm run test:security` → **49/49 PASS** (inclui os 10 novos testes de integração).
- `npm run test:unit` → **263/263 PASS**.
- `npm run test:contracts` → **81/81 PASS**.
- `npm run verify` → **exit 0** (MCP/Postgres 33 PASS, 2 skips de integração real condicionais; security secrets 0; release-check OK).
- `pg-backup-roundtrip.mjs` → **9/9 PASS**; `verify-offsite-restore.mjs` (bundle diário pós-integração) → **4/4 PASS** (24 tabelas, 547 linhas, migrações 1–4).
- UI QA Chromium real (desktop/mobile) → **6/6 PASS**, 0 exceções não tratadas, sem overflow horizontal.

## 5. Limitações e bloqueios honestos

1. **Consentimento Google (Calendar/Gmail):** necessário clicar em conectar no Integration Hub staging e aprovar no Google. Em app External/Testing, refresh token expira em ~7 dias e só testadores cadastrados consentem; para uso público com Gmail restrito é exigida verificação Google + CASA. OAuth client de staging precisa manter `https://meta-v3-staging.onrender.com/api/auth/google/callback` registrado (reutilizado do fluxo já existente).
2. **Tavily:** falta uma chave **nova** de staging (`TAVILY_INTEGRATION_API_KEY`); a chave antiga exposta não é reutilizada. Sem ela, busca/extract/research ficam bloqueados honestamente.
3. **WhatsApp:** falta elegibilidade/credenciais oficiais da Meta (conta Business, número, token, app secret, verify token). Sem isso, apenas a fundação oficial, webhook e UI ficam prontos; nenhuma mensagem é enviada. Templates permanecem bloqueados por padrão para evitar cobrança. Histórico pessoal não é acessível (limitação oficial).
4. **GitHub:** sem fine-grained PAT read-only, apenas repositórios públicos e 60 req/h; heatmap de contribuições (GraphQL autenticado) permanece indisponível. PRs/commits são limitados a 3 páginas de 100 por sync (300 commits); não há escrita GitHub (somente leitura por design).
5. **Calendar:** detecção de conflitos usa o cache sincronizado (check-then-write não é atômico no Google); edição de horário de série recorrente inteira é bloqueada com `SERIES_TIME_EDIT_UNSUPPORTED` (editar ocorrência individual ou título/descrição/local da série é suportado). O cache de eventos é limpo em `410` e refeito.
6. **Gmail:** somente inbox, sem importar a caixa inteira; corpos de thread não são persistidos; sem push/watch; envio é `messages.send` após aprovação (não há envio autônomo). Escopos Gmail restritos seguem as políticas do Google descritas acima.
7. **Legado:** o fluxo antigo de chat/Google no cliente ainda existe e não foi ampliado; as rotas antigas de WhatsApp (Baileys) foram aposentadas (410) e a dependência removida. O login Google legado (mobile/chat) ainda agrega escopos de Calendar+Gmail; recomenda-se migrá-lo para os níveis granulares do Integration Hub antes de Release. O `serverIntegrations.ts` legado foi mantido apenas para busca/web/GitHub portfólio e não usa mais credenciais antigas.
8. **Produção/14 dias/Orion:** nenhuma mudança em produção, nenhum billing, nenhum merge/Release/OTA; Orion continua desligado; os 14 dias de estabilidade **não foram iniciados**. O plano de rotação de credenciais antigas permanece em `docs/v3/CREDENTIAL_ROTATION_PLAN.md`.

## 6. Ações restantes do proprietário

1. Abrir `https://meta-v3-staging.onrender.com/#v3-integrations` e concluir o consentimento Google para Calendar (leitura e, se quiser escrita, leitura+escrita) e Gmail (leitura, rascunho e, se quiser envio, envio). Testar uma sincronização real e aprovar uma ação de cada tipo.
2. Fornecer uma chave Tavily nova de staging (`TAVILY_INTEGRATION_API_KEY`) para validar busca/extract/research live.
3. Fornecer credenciais oficiais Meta WhatsApp Cloud API de staging (ou registrar bloqueio de elegibilidade) e decidir explicitamente se `WHATSAPP_ALLOW_TEMPLATE_SENDS=true` é autorizado após aceitar custos.
4. Opcional: cadastrar fine-grained PAT read-only (`GITHUB_INTEGRATION_TOKEN`) para repositórios privados e heatmap de contribuições.
5. Manter a rotação das credenciais antigas de produção conforme o plano (exige autorização específica; não foi executada).
