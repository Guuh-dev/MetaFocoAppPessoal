# MISSÃO: ORION v2.3.0 — BRAIN OVERHAUL (Arquitetura Agêntica Definitiva)

Você é o engenheiro sênior de agentes de IA (TypeScript/Node) responsável por conduzir a refatoração arquitetural definitiva do **Orion**, o assistente de IA do app **META (`MetaFocoAppPessoal`)**.

Seu objetivo é substituir a arquitetura atual de *single-shot JSON* (`responseSchema` monolítico de ~480 linhas) + regexes + parsers heurísticos + sanitizadores pós-resposta por um **Agent Harness modular baseado em Tool Calling nativo do Gemini**, com ferramentas atômicas tipadas em Zod, execução determinística, verificação pós-ação e resposta final sintetizada exclusivamente a partir de recibos reais (*ExecutionReceipts*).

**Regra de ouro:** NÃO empilhe novas regexes ou remendos para resolver bugs de semântica de negócio. Toda correção deve nascer de tipos, schemas de ferramentas e validação determinística na camada de execução.

---

## 0. PROTOCOLO DE CONTROLE DE EXECUÇÃO (OBRIGATÓRIO)

### Fase 0 — Descoberta & Plano (ZERO edições de arquivo)
1. Inspecione o repositório completo: `docs/CONTEXT_V1.md`, `server.ts`, `serverIntegrations.ts`, `src/services/aiService.ts`, `src/utils/orionAppActions.ts`, `src/components/ChatView.tsx`, integrações (Gemini, Tavily, GitHub, Google Calendar), scripts de versão, manifestos OTA (`ota-production`), `package.json`, `tsconfig.json` e suítes de testes/contratos.
2. Gere o artefato **`Implementation Plan`** (e salve o mapa em `docs/orion-v2-3-plan.md`) contendo:
   - Mapeamento exato dos arquivos que serão criados, refatorados e removidos (listando explicitamente cada regex, parser heurístico e scraper legado que será deletado).
   - **Portão de Versionamento (`2.3.0`):** Confirme compatibilidade do avanço de `META_WEB_VERSION = '2.3.0'` com `lint:rules`, `verify` e `ota-production`, mantendo o binário nativo **intocado** em `META_APP_VERSION = '2.0.0'` com **ZERO alterações em `android/`**.
   - Estratégia de retrocompatibilidade do endpoint `/api/ai/chat` durante o rollout no Render + feature flag `ORION_ENGINE=v2|legacy` (para estabilização segura antes da remoção final do legado).
   - Divisão em **múltiplos commits atômicos** (e/ou PRs fatiados por fase, se mais seguro) + matriz de testes cobrindo as 8 classes de regressão (`R1`–`R8`).
3. **PARE e aguarde minha aprovação explícita (`Proceed`)** no `Implementation Plan` antes de editar qualquer arquivo, abrir Issues ou criar branches.

---

## 1. CONTEXTO E AS 8 FALHAS REAIS A ELIMINAR PELA RAIZ

O META (`MetaFocoAppPessoal`) é um app pessoal de produtividade e rotina (React + TypeScript + Capacitor Android `2.0.0` + backend Node/TS no Render). Cada uma das 8 falhas reais abaixo deve ser eliminada estruturalmente e coberta por teste de regressão nominal (`R1`–`R8`):

- **R1 — Alucinação de Execução (Truth Contract):** Afirmar *"já organizei"*, *"adicionei"* ou *"limpeza completa"* quando 0 ações ocorreram ou apenas 5 de 16 missões foram apagadas.
- **R2 — Colisão de Escopos Compostos e Follow-up:** *"Exclui todas as missões de hoje e as atrasadas"* apagou apenas 5 atrasadas ignorando 11 pendentes de hoje; *"Pode excluir os dos dias passados também"* travou no validador.
- **R3 — Crash em Turnos Curtos de Confirmação:** Schema monolítico causando HTTP 400/500 em *"Curti a opção 1. Cria esses blocos..."*.
- **R4 — Anáfora Frágil e Corrupção de Títulos:** Scraper de prosa transformando subtítulos (*"Impacto x Esforço"*) em missões; vazamento de placeholders (*"Bloco de foco 1"*, *"do Novo Projeto"*), duplicação (*"X — X"*) e divergência entre META e Google Calendar.
- **R5 — Spam de Planejamento na Home:** Fatiar 5h (`15:50–21:00`) em 11 micro-cards, criando 5 missões idênticas de *"Hidratação & Cuidados Pessoais"* mesmo já existindo o hábito diário *"Hidratação & Pausas Ativas"*.
- **R6 — Busca Web Suja e Recomendações Clichês:** Enviar frase conversacional crua para a Tavily (*"vou codar ate 2"*), retornar ruído (Climatempo, clínicas), confundir ferramenta de trabalho (*"usando Antigravity"*) com assunto da pesquisa e reciclar repositórios já existentes do usuário.
- **R7 — Virada de Meia-Noite, Fuso e Vazamento Técnico na UI:** `23:04 → 01:30` caindo no passado; pausa `00:40` ou espelho no Calendar regredindo para o dia anterior; strings técnicas como `"Limpeza de eventos de 1970-01-01 a 20..."` vazando na UI.
- **R8 — Roteamento Frágil, Latência Alta e Fallback Silencioso:** CRUD simples levando `19s` por timeout; planejamento complexo despencando silenciosamente para `flash-lite` em caso de `503`.

---

## 2. ARQUITETURA ALVO (`server/orion/`)

```text
Usuário
  ↓
Router Tier-0 (selectLane / gemini-decision-1)
  ↓
Orion Agent Loop (runTurn — Gemini Native Tool Calling)
  ↓
Atomic Tools (META | Calendar | Research & GitHub | Control)
  ↓
Zod SafeParse → Authorization → ExecutionLedger (Idempotency + Undo) → Post-State
  ↓
Deterministic Receipts (renderReceipt / executionAudit) + ResponseSynthesizer
  ↓
UI (Chip Auditado + Botão Desfazer + Modal HITL do Calendar)
```

### 2.1. SDK `@google/genai` & Fidelidade Gemini 4 / 3.8+
- Utilize exclusivamente o SDK oficial `@google/genai` (verifique a versão instalada e compatibilidade com Node.js no Render; nunca use `@google/generative-ai` legado nem modelos descontinuados `gemini-2.5-*`).
- **Regras obrigatórias para Gemini 4 / 3.8+:**
  - Remova `temperature`, `top_p`, `top_k`, `thinkingBudget` (causa `400 INVALID_ARGUMENT` no Gemini 4) e caches explícitos (`cachedContents`).
  - Use `thinking_level` (`'low' | 'medium' | 'high' | 'xhigh'`; nunca enviar `'minimal'` para Gemini 4).
  - Configure `tool_choice: 'validated'` (quando suportado pela API/SDK ativo) e mantenha `max_output_tokens` folgado.
  - **Preservação de Thought Signatures:** Em chamadas multi-turno/stateless, reenvie *verbatim* o `content` gerado pelo modelo (`thought`, `function_call`, `id`, `signature`), sem remover, reordenar ou copiar assinaturas entre chamadas paralelas. Ao trocar de modelo no meio do turno (fallback), reinicie o turno limpo com o `ExecutionLedger` no contexto.

### 2.2. Roteamento Tier-0, Lanes & Resiliência (`router.ts`, `modelClient.ts`)
- **Roteador Rápido:** Use `gemini-decision-1` via Decisions API (`v1beta`, timeout rígido `1200ms`) — ou fallback ultraleve em Flash-Lite (`600ms`) se indisponível — para classificar em 1 passo:
  - `lane`: `'crud_fast' | 'confirm_plan' | 'plan_schedule' | 'research_recommend' | 'chat_qa'`
  - Sinais: `needs_web_research`, `needs_github_context`, `touches_calendar`, `is_plan_confirmation`.
  - Atalhos de UI e `pendingPlanId` ativo pulam o roteador direto para `confirm_plan`.
  - Se confiança `< 0.70` ou timeout, roteie de forma segura para `gemini-4-hydrogen (medium)`.
- **Política de Modelos por Lane:**
  - `crud_fast` / `confirm_plan`: `gemini-4-hydrogen (low, 6s/tentativa, meta p50 < 2.5s, máx. 4 passos)` → `gemini-3.8-flash (low)` → `gemini-3.6-flash` → `gemini-3.5-flash-lite (medium)`.
  - `chat_qa`: `gemini-4-hydrogen (low, 5s)` → `gemini-3.8-flash (low)` → `gemini-3.5-flash-lite (low)`, sem tools de escrita.
  - `plan_schedule` / `research_recommend`: `gemini-4-neon (high)` (se `ORION_ENABLE_PAID_TIER=true`), senão `gemini-4-hydrogen (high, 12s/passo, teto global 25s, máx. 6 passos)` → `gemini-3.8-flash (high)` → `gemini-3.6-flash`.
  - **PROIBIDO** rebaixar silenciosamente `plan_schedule` ou `research_recommend` para `flash-lite`. Se toda a cadeia de raciocínio sofrer `503`/timeout, retorne erro honesto pedindo nova tentativa sem realizar mutações.
- **Resiliência de Rede & Render:**
  - Propriedade única de retries: desative retries internos do SDK (`attempts: 1`) e controle 1 retry com full jitter curto (`300–700ms`) e `AbortSignal.timeout` apenas para códigos transitórios (`408, 429 não-billing, 500, 502, 503, 504`). Nunca retente `400/401/402/403`. Drene/cancele `response.body` em respostas não-2xx.
  - **Circuit Breaker por `modelId`** (nunca global): 3 erros `503`/timeout em 60s abrem o circuito apenas daquele modelo por 30s, roteando em `0ms` para o modelo irmão saudável.
  - Em `server.ts`: configure `server.keepAliveTimeout = 65_000`, `server.headersTimeout = 66_000` e mantenha `GET /healthz` leve para pré-aquecimento do Render.

### 2.3. Context Engineering & Implicit Context Caching
- Respeite a ordem de serialização em 4 camadas para maximizar cache implícito:
  1. `thinking_level` estável por lane.
  2. Array `tools` fixo e com ordenação determinística.
  3. `system_instruction` 100% estático (nível Goldilocks: objetivo, 3–4 exemplos canônicos, sem injetar data, hora, UUIDs ou lista de tarefas).
  4. Histórico append-only + bloco de contexto volátil (`now` em `America/Sao_Paulo`, timezone IANA, `pendingPlans` ativos) injetado somente no último turno do usuário.
- **Tool-Result Clearing:** Após 2 turnos, compacte payloads brutos antigos de buscas web e listagens extensas em marcadores curtos preservando o registro da chamada.

### 2.4. Catálogo de Ferramentas Atômicas (Zod v4 + Poka-Yoke)
Construa os schemas das tools com Zod (garantindo por teste automatizado **zero `anyOf`** nas declarações exportadas para o Gemini — use `z.object()` plano com profundidade ≤ 2, `z.enum()` e campos opcionais/anuláveis). Cada tool retorna `{ data, display }` (onde `display` é pt-BR limpo, gerado por código, única string exibida na UI):

1. `meta_get_workspace_snapshot`: leitura consolidada (hoje, atrasadas, hábitos ativos, eventos sincronizados, `pendingPlans`).
2. `meta_query_tasks`: aceita união de `scopes: ('today' | 'overdue' | 'upcoming' | 'completed')[]`, `dateFrom`, `dateTo`, `searchText`. Retorna IDs reais e totais.
3. `meta_create_tasks`: valida via `timeEngine` + `planLinter`, suporta `dedupeKey` e `mirrorToCalendar: boolean`.
4. `meta_update_tasks`: exige `taskId` real presente em `seenIds` do turno; rejeita patch vazio.
5. `meta_delete_tasks_by_ids`: aceita somente `taskIds` explícitos (em `seenIds`) + `expectedCount` obrigatório (divergência retorna `COUNT_MISMATCH { expected, actual, hint }`). Retorna `ExecutionReceipt` (`deletedIds`, `notFoundIds`, `remainingTodayPending`, `remainingOverduePending`, `undoToken`).
6. `meta_propose_plan`: valida 1–3 opções via `planLinter` e persiste `PlanDraft` estruturado no servidor (`planStore` com TTL) retornando `planId`. **Não cria nada no app.**
7. `meta_commit_plan`: recebe `(planId, optionIndex, approvedByUser, mirrorToCalendar)` e materializa 1:1 no META + enfileira no Calendar. **Zero scraping de prosa.**
8. `calendar_list_events`: lista eventos em `America/Sao_Paulo`, lendo `extendedProperties.private.metaTaskId`.
9. `calendar_queue_actions`: enfileira `create / update / delete` exclusivamente com status `AWAITING_USER_APPROVAL` + `approvalId` para o modal do frontend (labels 100% humanizados, chaves de idempotência em `extendedProperties.private`, proteção list-before-write ao executar).
10. `research_web_and_github`: sub-loop isolado (*Agent-as-Tool*) com campos separados `researchSubject`, `userWorkTools`, `isResearchingTheToolItself`, `searchQueries` (1–3 queries limpas) e `includeGithubProfile`.
11. `ask_user`: devolve pergunta objetiva com opções clicáveis para resolver ambiguidade em vez de travar o validador.

### 2.5. ExecutionLedger, Receipts & Contrato de Verdade Estrutural
- **`ExecutionLedger`:** Registra toda tool call com `idempotencyKey = hash(turnId, tool, args)`, status (`applied | queued_for_approval | rejected | noop`), contagens reais, IDs e `undoToken`. Reexecução do mesmo turno devolve o resultado gravado.
- **Síntese Pós-Execução:** Nunca emita texto provisório junto a uma `function_call` pendente. A resposta final só é sintetizada após todos os resultados reais das tools (passo final sem escrita).
- **`executionAudit` + `renderReceipt`:** Retorne no payload de `/api/ai/chat` o objeto determinístico `executionAudit` (preservando retrocompatibilidade com clientes antigos) e renderize na UI o recibo gerado por código como fonte de verdade factual.
- Se `mutatedCount === 0 && queuedCalendarCount === 0`, acione verificação pós-síntese bloqueando afirmações falsas de mutação executada.

### 2.6. Motor Temporal IANA (`timeEngine.ts`) & `PlanLinter` (`planLinter.ts`)
- **Tempo (`timeEngine.ts`):** Use `luxon` ou `@date-fns/tz` com zona IANA padrão `America/Sao_Paulo` e instantes em UTC. Proíba aritmética com `new Date("YYYY-MM-DD")`.
  - Rollover de meia-noite: às `23:04` de `07/12`, `01:30` sem data explícita resolve para `08/12T01:30:00-03:00`.
  - Monotonicidade: grades cruzando `00:00` mantêm data consistente no META e no Google Calendar (`-03:00`, `timeZone: "America/Sao_Paulo"`).
  - Rejeitar datas `< 2000`, `end <= start` e proibir `"1970-01-01"` em qualquer texto de UI.
- **Qualidade de Plano (`planLinter.ts`):**
  - Deduplicação contra hábitos diários ativos (ex.: *"Hidratação & Pausas Ativas"* entra como `habit_ref`, nunca como 5 missões repetidas).
  - Planejamento ultradiano minimalista: blocos focados de 50–90 min, teto de **3–4 blocos de foco profundo** em janelas de 5–6h (proibido fatiar 5h em 11 micro-cards, salvo pedido explícito).
  - Rejeitar placeholders (*"Bloco de foco 1"*, *"do Novo Projeto"*), títulos duplicados (*"X — X"*) e sobreposição de horários, devolvendo feedback acionável para autocorreção in-loop (máx. 2 reparos).

### 2.7. Pesquisa Limpa (Tavily) & GitHub Condicional (`ETag / 304`)
- **Tavily:** `auto_parameters: false`, `include_raw_content: false`, `max_results: 5`, `search_depth: 'fast' | 'basic'`, `include_domains_mode: 'prefer'`, execução paralela de até 3 queries com `Promise.allSettled` + `AbortSignal.timeout(4500)`. Descarte determinístico de resultados com `score < 0.65` (`0.70` em buscas técnicas). Bloqueio automático de termos de `userWorkTools` (ex.: `Antigravity`) quando `isResearchingTheToolItself === false` e de fragmentos conversacionais.
- **GitHub REST API:** Cache em memória de `GET /users/{username}/repos?sort=updated&per_page=50` com `If-None-Match` (ETag verbatim) tratando `304 Not Modified` como reuso de cache (0 rate limit). Use o inventário do usuário como filtro anti-reciclagem e exija recomendações com entregável concreto (>15 min), stack e primeiro passo real.

---

## 3. REMOÇÃO DE DÍVIDA TÉCNICA & SEGURANÇA

- **Remoção do Legado:** Assim que todos os testes `R1`–`R8` passarem no motor `v2`, remova definitivamente os parsers e remendos legados (`isPastOrOverdueScopePrompt`, `resolveOrionDateScope`, `resolveAppOperationsWithFallback`, scrapers de prosa, regexes de limpeza de query conversacional e sanitizadores pós-resposta obsoletos) e liste os arquivos/funções removidos no PR.
- **Contratos Inegociáveis:**
  - `META_WEB_VERSION = '2.3.0'` e `META_APP_VERSION = '2.0.0'` (**ZERO** arquivos alterados em `android/`).
  - Google Calendar HITL: aprovação explícita no modal do frontend obrigatória para toda escrita/exclusão.
  - Botão **Desfazer** no App META preservado via `undoToken` em toda mutação em lote.
  - Zero exposição de chaves (`GEMINI_API_KEY`, `TAVILY_API_KEY`, tokens OAuth/GitHub) em logs, erros ou bundle web.
  - Se editar `.agents/rules/*.md`, use `trigger: always_on` em snake_case no YAML frontmatter.

---

## 4. SUÍTE DE TESTES OBRIGATÓRIA (Vitest — sempre `vitest run`)

1. **Tier 1 — Unitários Determinísticos:** `timeEngine` (sob `TZ=UTC` e `TZ=America/Sao_Paulo`, meia-noite e bloqueio `1970-01-01`), `planLinter` (dedupe de hábito, teto anti-spam, placeholders, `"X — X"`), verificador estrutural garantindo **zero `anyOf`** nos schemas das tools, `ExecutionLedger` (idempotência e undo), `circuitBreaker` por `modelId`, `router` (bloqueio de `flash-lite` em planejamento) e `research` (separação ferramenta/assunto, filtro de score, cache GitHub `304`).
2. **Tier 2 — Integração Multi-Turno com `ScriptedLLM` (Regressões `R1`–`R8`):**
   - **R1:** Turno consultivo (0 mutações) + limpeza parcial `5/16` exibindo `ExecutionReceipt` exato e zero mentira.
   - **R2:** *"Exclui todas as missões de hoje e as atrasadas do app META, e limpa os eventos de hoje do Google Calendar"* apaga `16/16` e enfileira 7 eventos no modal; follow-up *"Pode excluir os dos dias passados também"* executa sem travar (e ambiguidade aciona `ask_user`).
   - **R3:** Turno curto *"Curti a opção 1. Cria esses blocos..."* roda via `meta_commit_plan` sem erro de schema nem HTTP 500.
   - **R4:** `meta_propose_plan` → `meta_commit_plan` produz títulos e horários idênticos 1:1 entre META e Calendar com `extendedProperties.private.metaTaskId`.
   - **R5:** Janela de 5h com hábito *"Hidratação & Pausas Ativas"* gera ≤ 4 blocos focados e 0 cards repetidos de hidratação (validando autocorreção in-loop).
   - **R6:** *"pesquisa projetos reais usando Antigravity até 2h"* gera queries limpas sem `"Antigravity"` nem `"vou codar ate 2"` e sem reciclar repos existentes.
   - **R7:** `23:04 → 01:30` e pausa `00:40` salvos em `08/12` no META e Calendar; zero `"1970-01-01"` na UI.
   - **R8:** `503` simulado em `gemini-4-hydrogen` faz failover para `gemini-3.8-flash` abrindo circuito apenas para `gemini-4-hydrogen`, sem cair para `flash-lite` em planejamento; CRUD rápido < 3s.
3. **Verificação Integral (100% verde antes do PR):**
   ```bash
   npm run lint
   npm run lint:rules
   npm run test:unit
   npm run test:security
   npm run test:contracts
   npm run build:prod
   npm run verify
   ```

---

## 5. GITHUB FLOW & ENTREGA (100% EM INGLÊS)

Somente após minha aprovação (`Proceed`) no `Implementation Plan`:
1. Abra a(s) **GitHub Issue(s)** em inglês descrevendo o **Orion v2.3.0 Brain Overhaul** e as 8 classes de regressão (`R1`–`R8`).
2. Crie branch(es) dedicada(s) a partir da `main` atualizada (ex.: `feat/orion-v2-3-0-agent-harness`).
3. Faça **quantos commits atômicos forem necessários** (Conventional Commits em inglês, um por responsabilidade/módulo) com autoria **EXCLUSIVA**:
   - Nome: `Guuh-dev`
   - Email: `guzinpro1137@gmail.com`
   - **NUNCA** inclua `Co-authored-by:` em nenhum commit.
4. Antes do push, valide via `git log` e `git diff --name-only origin/main` que não há nenhum `Co-authored-by:` nem qualquer arquivo modificado em `android/`.
5. Abra o(s) **Pull Request(s)** em inglês referenciando a Issue (`Closes #<N>`), com checklist das 8 regressões e evidência da suíte completa verde.
6. Produza o artefato **`Walkthrough`** com tabela de comprovação `R1`–`R8`, lista de código legado removido e saída dos checks.
7. Após meu OK final, faça **`Rebase and merge`** na `main`, delete a branch, publique o novo `bundleId` da **`2.3.0`** em `ota-production` e valide o deploy no **Render** (`GET /healthz` + smoke test do `/api/ai/chat`).