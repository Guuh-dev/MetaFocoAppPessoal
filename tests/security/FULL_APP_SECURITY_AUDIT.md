# Auditoria Total de Segurança + QA Pós-Implementação — Rodada 4 (P6 + P7)

- **Frente:** Sentinel (QA, auditoria, debug e segurança)
- **Data:** 2026-01-02
- **Escopo:** varredura de vulnerabilidades do app inteiro + auditoria independente P6/P7 sobre as entregas de Forge, Atlas e Relay.
- **Natureza:** somente leitura em `src/`, `server/`, `serverIntegrations.ts`, `server.ts` e `android/`. Nenhum patch foi aplicado fora de `tests/security/`.
- **Segredos:** somente nomes de variáveis foram conferidos; nenhum valor foi lido ou exibido.

## 0. Bases auditadas (snapshot)

| Frente | Worktree | Branch | HEAD auditado |
| --- | --- | --- | --- |
| Baseline | `MetaFocoAppPessoal` | `main` | `ff60bb9` |
| Forge (backend P6/P7) | `worktrees/r4-forge-orion-backend` | `feat/v3-p6-p7-orion-backend` | `19498ec` |
| Atlas (frontend P6/P7) | `worktrees/r4-atlas-orion-ui` | `feat/v3-p6-p7-orion-ui` | `a829a08` |
| Relay (evals/auditoria) | `worktrees/r4-relay-orion-evals` | `feat/v3-p6-p7-orion-evals` | `d6a57dc` |
| Sentinel (testes/matriz) | `worktrees/r4-sentinel-qa` | `test/v3-p6-p7-security-matrix` | `00cc18e` + commits desta entrega |

Se algum worktree receber commits posteriores, o diff desde o HEAD acima deve ser reauditado nos pontos afetados.

> **Atualização Fase 4 (reauditoria):** HEADs reauditados — Forge `93dee2c`, Atlas `c094f3a`, Relay `3b6f132` (`main` segue `ff60bb9`). A seção 7 traz o status daquela rodada e o achado `R4-QA-01`.
>
> **Atualização Fase 6 (histórico):** HEADs daquela rodada — Forge `d05baae`, Atlas `88938ac`, Relay `3b6f132` (`main` segue `ff60bb9`). A seção 8 registra o veredito da Fase 6.
>
> **Atualização Fase 7 / §9 (histórico):** HEADs daquela rodada — Forge `c004800`, Atlas `88938ac`, Relay `3b6f132` (`main` segue `ff60bb9`). A seção 9 registra o veredito da Fase 7.
>
> **Atualização Fase 8 / §10 — Reauditoria final de Release 3.0 (veredito final vigente):** HEADs confirmados — **Forge `12badda`** (2 commits desde `c004800`: `b8debd8`, `12badda`), **Atlas `9628cbd`** (1 commit desde `88938ac`: `9628cbd`), **Relay `3b6f132`** (inalterado); `main` segue `ff60bb9`. A **seção 10 é o veredito vigente**; as seções 1–9 permanecem como registro histórico.

---

## 1. Veredito executivo

| Frente / Entrega | Veredito | Motivo objetivo |
| --- | --- | --- |
| **P6 — Forge (backend)** | **REPROVADO** | `P6-SAN-01` reprovado (Bloqueante — nenhuma sanitização/redação de segredos antes de gravar memória ou gerar embedding) e `P6-TMP-06` reprovado (Média — supersessão de contradição sem transação). |
| **P7 — Forge (backend)** | **REPROVADO** | `P7-BYP-01` reprovado (Alta — rotas `/api/ai/plan`, `/api/ai/weekly-diagnostic` e `/api/ai/chat` legado chamam Gemini direto, sem `routeOrionRequest` e sem `recordUsage`), `P7-BUD-05`/`P7-CST-05` reprovados (Média — F-01 residual no caminho real de rota), `P7-BYP-05` (Média — fail-open após falha de persistência + restart). |
| **P6/P7 — Atlas (frontend)** | **APROVADO COM RESSALVAS** | Contratos alinhados com Forge (`/api/orion/memories`, `/api/orion/budget`, `/api/orion/routing`), sem segredos, sem `dangerouslySetInnerHTML`, sem sinks XSS novos; ressalvas Baixas de semântica de UI e de execução de lint/testes não realizada localmente (sem `node_modules`). |
| **P6/P7 — Relay (evals/auditoria)** | **APROVADO COM RESSALVAS** | 37/37 evals offline aprovados, US$ 0, escopo respeitado; ressalva Média `P7-EVL-02`: o runner espelha os limiares em JavaScript sem importar `router.ts`/`budgetTracker.ts`. Achados `INT-01..07` confirmados por amostragem independente. |
| **App inteiro (baseline + integração)** | **REPROVADO para release** | Sem vazamento crítico de segredo encontrado e com autenticação/sessão/MCP/rules sólidos, porém há achados Altos/Médios abertos: `R4-SEC-01`, `R4-SEC-02`, `R4-SEC-03`, `R4-SEC-04`, `R4-SEC-11`, `R4-SEC-13`, `R4-SEC-14`. |

**Matriz P6/P7:** 53 critérios aplicados (23 em P6, 30 em P7) → **43 aprovados**, **10 reprovados** (1 Bloqueante, 2 Altos, 5 Médios, 2 Baixos), 0 não avaliados. Detalhe por critério na seção 4.

---

## 2. Achados novos da Rodada 4 (P6/P7)

### R4-SEC-01 — Bypass do gate de orçamento por rotas legadas de IA
- **Severidade:** Alta · **Critério:** `P7-BYP-01` (reprovado)
- **Onde:** `r4-forge-orion-backend` HEAD `19498ec` — `server.ts:2745` (`/api/ai/plan`), `server.ts:2822` (`/api/ai/weekly-diagnostic`), `server.ts:4359` e `server.ts:4516` (`/api/ai/chat` quando `ORION_ENGINE=legacy`); helper `generateStructuredJsonWithTelemetry` em `server.ts:431-512` chama `ai.models.generateContent` direto. Equivalente no `main`: `server.ts:2507`, `2584`, `4121`, `4278`.
- **Risco:** essas rotas não chamam `routeOrionRequest` nem `orionBudgetTracker.recordUsage`. Mesmo com o orçamento diário em 100% (`fallback`), elas continuam usando os modelos completos e não contabilizam tokens. O gate só protege o caminho `runOrionAgentLoop`. Hoje exige credencial de proprietário, mas anula o controle de custos de P7.
- **Correção recomendada:** passar `budgetTracker` para `generateStructuredJsonWithTelemetry/Retry` e aplicar `selectTierWithBudget`/`routeOrionRequest` antes de escolher candidatos, registrando `recordUsage({ tier, model, promptTokens, outputTokens, cachedTokens })` após cada resposta; ou redirecionar as três rotas para o pipeline `runOrionAgentLoop` e aposentar o caminho legado.
- **Critério de aceite:** teste que zera o orçamento e comprova que `/api/ai/plan`, `/api/ai/weekly-diagnostic` e `/api/ai/chat` (legacy) usam apenas o modelo de fallback e incrementam `requestCount`/`totalTokens`.

### R4-SEC-02 — F-01 residual: rota real ainda usa razão arredondada
- **Severidade:** Média · **Critério:** `P7-BUD-05`, `P7-CST-05` (reprovados)
- **Onde:** `server/orion/agentLoop.ts:116` — `budgetUtilizationRatio: input.budgetTracker?.getSnapshot().utilizationRatio`. `budgetTracker.ts:408-410` devolve `utilizationRatio` com `toFixed(4)`; o `recommendedTier` do snapshot já usa a razão exata (`budgetTracker.ts:483-485`), mas a rota não.
- **Evidência (probe determinístico em `19498ec`):** orçamento `100000`, consumo `64999` → `snapshot.utilizationRatio = 0.65`, `snapshot.recommendedTier = deep`, porém `routeOrionRequest({budgetUtilizationRatio: snapshot.utilizationRatio, ...})` retorna `tier = balanced`, `budgetDowngraded = true`. Degradação antecipada em 64,999%.
- **Correção recomendada:** expor razão exata no snapshot (ex.: `utilizationRatioExact`) e usá-la em `agentLoop.ts:116`, ou passar `budgetTracker.getRecommendedTier(desired)`/calcular no router com `totalTokens / dailyTokenBudget`.
- **Critério de aceite:** com `64999/100000` a rota permanece `deep`; com `65000/100000` vai para `balanced`. `tests/security/orionP6P7BudgetBaseline.test.ts` já cobre o snapshot; o teste da rota deve ser adicionado por Forge.

### R4-SEC-03 — Memória P6 grava segredos sem sanitização/redação
- **Severidade:** Bloqueante (matriz) · **Critério:** `P6-SAN-01` (reprovado)
- **Onde:** `server/orion/memoryStore.ts:418-470` (`buildMemoryRecord` usa `content`/`subject`/`value`/`metadata` crus), `upsert` em `:497` (in-memory) e `:713` (pgvector).
- **Evidência (probe com segredo sintético):** conteúdo contendo chave/token fictícios foi persistido e devolvido idêntico por `get()`, e o embedding foi gerado sobre o texto bruto.
- **Risco:** qualquer write path atual ou futuro (endpoint, tool MCP, job de importação) grava segredos em texto claro em `orion_memory_items` e em vetores. **Atenção à exploração atual:** não existe rota de escrita de memória em P6 (`GET /api/orion/memories` é somente leitura) nem provedor externo de embeddings (o embedding é determinístico local), então hoje não há egresso de segredo para terceiros; a reprovação é de contrato/defesa em profundidade e precisa ser fechada antes de habilitar qualquer escrita.
- **Correção recomendada:** aplicar sanitizador de segredos (reutilizar abordagem do backup: Bearer/Basic, `AIza…`, `ghp_…`, PEM, URLs com credencial, JWT) em `content`, `subject`, `value` e `metadata` antes de `buildMemoryRecord`; rejeitar/redigir e nunca gerar embedding do texto não sanitizado. Limitar `metadata` (tamanho/profundidade).
- **Critério de aceite:** teste com payload sintético comprova que o segredo não aparece no registro retornado, no `INSERT` nem no embedding.

### R4-SEC-04 — Supersessão de contradição sem transação no driver pgvector
- **Severidade:** Média · **Critério:** `P6-TMP-06` (reprovado)
- **Onde:** `server/orion/memoryStore.ts:713-790` — `upsert` executa `UPDATE ... SET status='superseded', superseded_by=$4` para cada contradição (`:735`) e só depois o `INSERT ... ON CONFLICT` (`:749`), sem transação.
- **Risco:** se o `INSERT` falhar (queda de conexão, timeout), memórias antigas ficam `superseded` apontando para um `supersededBy` inexistente; novas tentativas podem marcar mais registros sem consolidar o novo fato. Concorrência entre dois upserts do mesmo escopo não é serializada.
- **Correção recomendada:** envolver supersessão + insert em transação no mesmo client (`BEGIN/COMMIT/ROLLBACK`) ou inserir o novo registro primeiro e atualizar os antigos por último (com rollback dos antigos em falha).
- **Critério de aceite:** teste com pool falso que rejeita o `INSERT` comprova que nenhum registro antigo foi alterado.

### R4-SEC-05 — Migração v3 acopla pgvector a toda a persistência operacional
- **Severidade:** Média (operacional/regressão) · **Critério:** `P6-DB-01` (reprovado parcial)
- **Onde:** `server/persistence/v3Schema.ts:115-153` — a versão 3 inclui `CREATE EXTENSION IF NOT EXISTS vector`, tabelas e índice HNSW no mesmo lote; `server.ts:1749-1764` executa `v3Repo.migrateVersioned()` num único `try`.
- **Risco:** em Postgres/Neon cujo papel não possa criar a extensão `vector` (ou plano sem pgvector), a migração v3 inteira falha e o `try` cai para armazenamento em memória: orçamento Orion, proatividade durável e deduplicação MCP perdem persistência — regressão em relação à Rodada 2/3. O erro só fica em log.
- **Correção recomendada:** separar a migração de memória (tolerante a falha/feature flag) da migração base, ou verificar `pg_available_extensions`; expor estado no `/api/health` (ex.: `orionMemoryStorage: 'unavailable'`).
- **Critério de aceite:** simular banco sem `vector` e comprovar que orçamento/proatividade/MCP continuam em `postgres` e que a API de memória responde 503 explícito.

### R4-SEC-06 — Fallback em memória cresce com escopos de leitura arbitrários
- **Severidade:** Baixa · **Critério:** `P6-ISO` / robustez
- **Onde:** `server/orion/memoryStore.ts:487-495` (`bucket()` cria mapa para qualquer escopo em `get/search/list/delete/count`); `GET /api/orion/memories` aceita `projectId` de até 128 caracteres do cliente.
- **Risco:** com driver em memória, requisições repetidas com `projectId` diferentes criam entradas vazias sem limite no `Map` (crescimento de heap). Exige credencial de proprietário.
- **Correção recomendada:** não criar bucket em operações de leitura (retornar vazio) ou usar LRU com limite de escopos.
- **Critério de aceite:** 10.000 leituras com escopos distintos não aumentam o número de buckets.

### R4-SEC-07 — Paridade divergente entre drivers em bases grandes
- **Severidade:** Baixa · **Critério:** `P6-DB-02` (reprovado)
- **Onde:** `server/orion/memoryStore.ts:702` (`listScopedRows` limita a 1000 candidatos para contradições) e `:840-870` (busca pgvector limita `candidateLimit ≤ 500` por distância vetorial antes do ranking lexical/temporal); `InMemory` avalia todos os registros.
- **Risco:** em escopos grandes, contradições antigas (>1000) não são detectadas e termos só léxicos podem ficar fora do topo vetorial; resultados diferem entre `pgvector` e `memory`.
- **Correção recomendada:** documentar o limite ou fazer segunda consulta lexical/por `subject` para contradições e fallback lexical quando o vetor não cobrir.

### R4-SEC-08 — Telemetria P7 apresenta "tier ativo" como recomendação global
- **Severidade:** Baixa · **Critério:** `P7-CST-06` (reprovado)
- **Onde:** `server/orion/budgetTracker.ts:523-525` (`desiredTier: 'deep'`, `activeTier = recommendedTier ?? 'deep'`); `src/components/OrionRouterStatusCard.tsx:83` (`isDowngraded = budget.budgetDowngraded || ratio >= 0.65`).
- **Risco:** sem `ORION_DAILY_TOKEN_BUDGET` (modo observação), a UI exibe "Deep Thinking" como tier ativo; com razão ≥65% a UI sinaliza degradação mesmo quando o tier desejado da requisição era `fast`. É informação enganosa, não vazamento.
- **Correção recomendada:** rotular os campos como recomendação/telemetria diária, retornar `activeTier: null` sem orçamento e calcular `isDowngraded` a partir de `budgetDowngraded` do backend e dos limiares aplicáveis ao tier desejado.

### R4-SEC-09 — Evals do Relay espelham o roteador em vez de importar o código real
- **Severidade:** Média · **Critério:** `P7-EVL-02` (reprovado)
- **Onde:** `r4-relay-orion-evals/tests/evals/run_p6_p7_evals.mjs:6-8` — importa apenas `node:fs`, `node:path`, `node:url`; os limiares 65/85/100 e o fallback são reimplementados no próprio runner.
- **Risco:** um eval pode passar enquanto `server/orion/router.ts`/`budgetTracker.ts` diverge (exatamente o caso de R4-SEC-02, em que o eval de contorno bruto passa mas a rota real falha). Mitigação existente: `tests/unit/orionCostCacheP7.test.ts` (Forge) e `tests/security/orionP6P7BudgetBaseline.test.ts` (Sentinel) importam o código real.
- **Correção recomendada:** fazer o runner chamar os módulos reais (via `tsx`/build) ou declarar explicitamente que os evals são de política e que a regressão de código fica nas suítes que importam `router.ts`.

### R4-SEC-10 — P6 sem provedor de embeddings nem rota de escrita (lacuna funcional)
- **Severidade:** Informativa (funcional) · **Critério:** `P6-SAN-04` / escopo P6
- **Onde:** `server/orion/memoryStore.ts:200-230` (embedding determinístico por hash SHA-256 de tokens, explicitamente "não é modelo semântico"); `createOrionMemoryStore` só recebe `pool`; `GET /api/orion/memories` é somente leitura.
- **Risco:** a "memória semântica" de P6 opera com similaridade léxica/hash local até existir integração com `gemini-embedding-2`, e não há como gravar memória pelo backend novo. Não é falha de segurança; é limite do que foi entregue e deve constar no status da Rodada 4.

---

## 3. Achados pré-existentes no app (já em `main` `ff60bb9`)

| ID | Sev | Local (main) | Risco | Correção recomendada |
| --- | --- | --- | --- | --- |
| **R4-SEC-11** | Alta | `server.ts:2144` | `POST /api/whatsapp/send` usa `optInConfirmed !== false`; omitir o campo faz `undefined !== false` → `true`, contornando o guard de opt-in confirmado por Relay (`INT-01`). | Trocar por `optInConfirmed === true` e adicionar teste HTTP de regressão. |
| **R4-SEC-12** | Baixa (funcional) | `serverIntegrations.ts:890` e `:1204`; `server.ts:2128` | Tavily lê `TAVILY_API_KEY` e GitHub lê `GITHUB_TOKEN`, mas o cofre de staging tem `TAVILY_INTEGRATION_API_KEY` e `GITHUB_INTEGRATION_TOKEN` → integrações caem em fallback/falha sem erro claro. `whatsappOutboundTimestamps` é em memória (rate limit zera no restart). | Aceitar os dois nomes ou alinhar o cofre; persistir rate limit se necessário. |
| **R4-SEC-13** | Média | `src/components/OrionActivityTrace.tsx:671`; `serverIntegrations.ts:821,871,1073` | `href={src.url}` de resultados de busca externos (Tavily/Exa/DDG) sem validar esquema `https?://`. React bloqueia `javascript:` em `href`, mas `data:`/esquemas custom (WebView Capacitor) não são filtrados no componente nem na origem. | Validar URL no servidor antes de compor `results` (`new URL`, protocolo `http:`/`https:`) e repetir a checagem no componente. |
| **R4-SEC-14** | Média | `server.ts:4976-4995` | HTML principal servido sem CSP, `X-Frame-Options`/`frame-ancestors`, `X-Content-Type-Options` ou `Referrer-Policy` (só o callback OAuth tem esses headers). Clickjacking e ausência de defesa em profundidade contra script injetado. | Middleware global de headers para HTML: `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` e CSP com hash do script inline de tema. |
| **R4-SEC-15** | Média | `src/services/apiClient.ts:279-290`; `ProfileSettingsModal.tsx:1467` | `META_API_KEY` estático de longa duração fica no armazenamento do cliente e é enviado em header; sem expiração/rotação. Dívida já conhecida de P1. | Concluir migração para `owner_session` (cookie HttpOnly) no navegador e restringir `META_API_KEY` a chamadas máquina-a-máquina. |
| **R4-SEC-16** | Baixa | `server.ts:1970-1972`, `:2005-2012` | `GET/POST /api/backups/metadata` aceitam `accountId` do cliente sem derivá-lo da sessão; em cenário multi-conta permitiria listar/sobrescrever metadados de outro `accountId` por `id`. Hoje há um único proprietário. | Derivar `accountId` do principal autenticado (como em `deriveOrionAccountId`). |
| **R4-SEC-17** | Baixa | `Dockerfile:7,15` | `npm install` sem lockfile (o repositório versiona `bun.lock`, sem `package-lock.json`) → builds não determinísticos e superfície de supply chain. | Usar Bun com `bun install --frozen-lockfile` nos estágios builder/prod-deps. |
| **R4-SEC-18** | Baixa | `server.ts:1756`; `server/auth/ownerSessionHttp.ts:88-97` | Log de inicialização do Postgres grava `err.message` cru (sem `sanitizeErrorForLog`). Throttle de login por IP usa bucket único quando `META_OWNER_TRUST_PROXY_IPS` não está definido atrás de proxy (DoS de login, não bypass). | Sanitizar a mensagem e validar a configuração de proxy no boot. |
| **R4-SEC-19** | Baixa | `server.ts:933` (`fetchGitHubReleaseAsset`) | Envia `Authorization: Bearer <token>` para `asset.url` devolvido pela API do GitHub sem validar host; resposta é confiável via TLS, mas é hardening simples. | Exigir `https://api.github.com/` ou `https://github.com/` antes do fetch autenticado. |

**Itens verificados e considerados sólidos (sem achado):**
- **Autenticação/sessão:** `__Host-meta_session` com `Httponly; Secure; SameSite=Strict` (ou `SameSite=None; Partitioned` opt-in), hash SHA-256 do token em `meta_owner_sessions`, validação de `iss`/`aud`/`exp`/`iat`/`email_verified`, checagem de `Origin` exato + `Sec-Fetch-Site: cross-site` para métodos não-GET, rate limit de login, logout com `Max-Age=0`.
- **`META_CRON_SECRET`:** restrito a `POST /api/automations/tick`, mínimo de 16 caracteres, comparação em tempo constante, negado em qualquer outra rota/método; fail-closed em produção sem `META_API_KEY`; assinatura HMAC do bundle OTA válida só para asset/canal permitidos.
- **MCP:** Bearer com hash SHA-256 e comparação em tempo constante, escopos por domínio, `ask` por padrão para `calendar_write`/escritas, fila de aprovação atômica, deduplicação por idempotência; `DELETE` de evento usa `encodeURIComponent`.
- **CORS/redirect/SSRF:** origens por allowlist (sem refletir `Origin` arbitrário), sem open redirect, `apiFetch` recusa URL absoluta fora da base configurada e exige HTTPS para credenciais, hosts de saída fixos (GitHub, Google, Tavily, Exa, DuckDuckGo, Wikipedia).
- **Injeção/execução:** zero `child_process`/`execSync`/`eval`/`new Function`; `loadSkillMarkdown` só recebe constantes; `escapeHtml` no callback OAuth; sem `dangerouslySetInnerHTML`; wrapper `formatStructuredLog`/`sanitizeErrorForLog` presente.
- **Firestore:** default-deny global, `request.auth.uid == userId`, `email_verified == true`, `userId`/`chatId` validados por regex, mensagens validam dono do thread pai, `update` imutável em mensagens, `createdAt == request.time`.
- **Segredos:** `VITE_*` auditado só por nomes (9 chaves públicas); `scan-secrets` 0 vazamentos; nenhum segredo em `localStorage`.
- **Google OAuth bridge:** state PKCE single-use com TTL, handoff single-use, `sealSessionHandle` AES-256-GCM, callback com CSP+nonce e escapa `deepLink`/`message`.
- **Startup:** `render.yaml` não fixa segredos; Dockerfile roda como `node` (não-root).

---

## 4. Matriz P6/P7 aplicada (53 critérios)

### P6 (23 critérios) — 18 aprovados, 5 reprovados

| Grupo | Aprovados | Reprovados |
| --- | --- | --- |
| Isolamento (`P6-ISO-01..08`) | 01 cross-account (0 hits), 02 cross-project (0 hits), 03 escopo global inexistente/`general` isolado, 04 get/delete cross-scope → `null`/`false`, 05 escopo vazio lança erro, 06 SQL parametrizado com `account_id`/`project_id` em todas as queries, 07 `accountId` derivado do servidor (sessão/chave), 08 tabelas novas sem backfill | — |
| Sanitização (`P6-SAN-01..06`) | 02 memória é dado inerte, 03 limite 20k lança erro (HTML bruto é escapado no JSX; `metadata` sem limite → observação), 04 N/A — não há egresso a provedor externo, 05 erro loga só `err.name` e responde genérico, 06 fallback herda isolamento | **01** segredos gravados sem redação (R4-SEC-03) |
| Temporal/contradição (`P6-TMP-01..06`) | 01 decaimento `[0,1]` monotônico (0d=1,0; 30d=0,5; 365d≈0,0002), 02 ordenação por score+tempo, 03 supersessão com vínculo e busca padrão só ativa, 04 contradição não cruza conta/projeto, 05 sem falso positivo em preferências relacionadas | **06** supersessão sem transação (R4-SEC-04) |
| Persistência (`P6-DB-01..03`) | 03 falha do Postgres retorna 503 sem ampliar escopo | **01** migração v3 acopla extensão `vector` (R4-SEC-05), **02** paridade limitada por `LIMIT` (R4-SEC-07) |

### P7 (30 critérios) — 25 aprovados, 5 reprovados

| Grupo | Aprovados | Reprovados |
| --- | --- | --- |
| Degradação (`P7-BUD-01..08`) | 01–04 fronteiras exatas 0.6499/0.65/0.8499/0.85/0.9999/1.0/1.5 para os 4 tiers; 06 `undefined/NaN/-0.3/Infinity` → sem downgrade; 07 sem orçamento → observação e `recommendedTier: null`; 08 razão não vem do cliente | **05** F-01 residual na rota real (R4-SEC-02) |
| Fallback (`P7-FBK-01..05`) | 01 tier `fallback`, `thinkingLevel LOW`, primário `gemini-3.5-flash-lite` (ou `ORION_FALLBACK_MODEL`); 02 cadeia sem duplicata; 03 não amplia lane/tools; 04 contratos protegidos conforme relato de Forge (81/81, não reexecutado neste shell por falta de `node_modules`); 05 uso registrado após sucesso | — |
| Bypass (`P7-BYP-01..08`) | 02 prompt injection não eleva tier; 03 negativos/NaN não reduzem consumo; 04 `cachedTokens` fora do total faturável; 06 retrocesso de relógio não zera (F-03 corrigido); 07 rotas de leitura autenticadas e sem mutação; 08 resposta de budget sem segredos | **01** rotas de IA legadas fora do gate (R4-SEC-01), **05** fail-open após erro de persistência + restart (ver abaixo) |
| Tokens/custos (`P7-CST-01..07`) | 01–04 somas, fórmula de custo/cache, rótulo de estimativa e chamadas offline conforme testes de Forge (12/12 + 13/13); 07 preços não decidem rota | **05** divergência snapshot × rota (R4-SEC-02), **06** tier "ativo" é recomendação global (R4-SEC-08) |
| Evals (`P7-EVL-01..02`) | 01 runner Relay 37/37 offline, US$ 0 | **02** runner espelha o roteador sem importar código real (R4-SEC-09) |

**Detalhe `P7-BYP-05` (Média):** `OrionBudgetTracker.recordUsage` atualiza a memória mesmo se a gravação no Postgres falhar (`budgetTracker.ts` encadeia a escrita e captura o erro em `lastPersistenceError`), mas uma nova instância após restart hidrata apenas o que foi persistido; se todas as escritas do dia falharam, o orçamento reinicia em zero (fail-open). Além disso `hydrate()` só recarrega uma vez por dia por instância (`hydratedDateKey`), então múltiplas instâncias somam apenas o que existia no boot. **Correção:** em erro de persistência, manter estado degradado visível e bloquear/rebaixar conforme política até sincronizar (ou re-hidratar com `Math.max` antes de rotear); expor `lastPersistenceError` no `/api/orion/budget`.

---

## 5. Evidências executadas neste shell

| Verificação | Resultado |
| --- | --- |
| `npx tsx --test tests/security/orionP6P7BudgetBaseline.test.ts` (no worktree de Forge `19498ec`) | **12 pass / 0 fail / 1 todo**; o caso F-01 do snapshot (`64999/100000` → `recommendedTier deep`) agora passa, confirmando a correção parcial. |
| Probe determinístico `agentLoop` (snapshot arredondado → `routeOrionRequest`) | **Falha reproduzida:** `snapshot.utilizationRatio=0.65`, `recommendedTier=deep`, `route.tier=balanced` (R4-SEC-02). |
| Probe P6 no `InMemoryOrionMemoryStore` (Forge `19498ec`) | Isolamento cross-account/cross-project = 0 hits; cross-scope get/delete = `null`/`false`; escopo vazio lança erro; contradição mesma conta substitui e vincula; outra conta intacta; decaimento 30d = 0,5; **segredo sintético persistido sem redação**. |
| `npx tsx --test tests/unit/orionMemoryP6.test.ts tests/unit/orionCostCacheP7.test.ts` (Forge `19498ec`) | **13 pass / 0 fail**. |
| `node tests/evals/run_p6_p7_evals.mjs` (Relay `d6a57dc`) | **37/37 passed** (project_isolation 4/4, temporal 4/4, router_budget 9/9, multi_turn 4/4, schedule_conflict 3/3, tool_recovery 3/3, LLM01 5/5, LLM03 5/5). |
| `npx tsx --test tests/security/appSecurityInvariants.test.ts` (novo, neste worktree) | **11 pass / 0 fail**. |
| `npx tsx --test tests/security/orionP6P7BudgetBaseline.test.ts` (main `ff60bb9`) | **12 pass / 0 fail / 1 todo** (F-01 falha como esperado no baseline). |
| `node scripts/scan-secrets.mjs` | **0 vazamentos** (executado neste worktree e nos worktrees de Forge/Atlas/Relay conforme relatos; revalidado no fim). |
| Suíte completa `tests/security/*.test.ts` neste shell | Falhas apenas por ausência de `node_modules` (`dotenv`/`express` em `server.ts`/testes de sessão); não é regressão. `npm run lint` e `build:prod` não executados localmente pelo mesmo motivo. |

**Limitações:** não houve execução contra PostgreSQL real com `pgvector` (migração v3 e driver `PgVectorOrionMemoryStore` avaliados por revisão estática e testes com pool falso de Forge); não houve chamadas pagas de API; `test:contracts` (81/81) e `lint` foram reportados por Forge e ficam para o CI. A varredura do app cobriu os arquivos centrais e padrões de risco elencados; não substitui pentest externo nem DAST.

---

## 6. Checklist de remediação para reauditar e aprovar

- [ ] **R4-SEC-01 (Alta):** gate de orçamento + `recordUsage` em `/api/ai/plan`, `/api/ai/weekly-diagnostic` e `/api/ai/chat` legado; teste com orçamento esgotado.
- [ ] **R4-SEC-02 (Média):** `agentLoop.ts:116` usar razão exata; teste `64999/100000` → `deep` e `65000/100000` → `balanced` na rota.
- [ ] **R4-SEC-03 (Bloqueante):** sanitizador de segredos antes de `buildMemoryRecord`/embedding + limite de `metadata`; teste com payload sintético.
- [ ] **R4-SEC-04 (Média):** transação no `upsert` pgvector; teste de falha no `INSERT`.
- [ ] **R4-SEC-05 (Média):** migração de memória desacoplada da base; health expõe indisponibilidade sem derrubar orçamento/proatividade/MCP.
- [ ] **R4-SEC-11 (Alta):** `optInConfirmed === true` em `server.ts:2144` + teste HTTP.
- [ ] **R4-SEC-13 (Média):** validar `http(s)` nos resultados de busca e no `href`.
- [ ] **R4-SEC-14 (Média):** headers de segurança/CSP no HTML principal.
- [ ] **R4-SEC-06/07/08/09/10, 12, 15–19 (Baixas):** tratar ou registrar aceite com dono e prazo.
- [ ] Reexecutar `test:security`, `test:contracts` (81/81), `lint`, `test:v3`, `security:secrets`, `release:check` e `build:prod` no CI sobre os commits integrados.
- [ ] Confirmar `git diff --name-only main -- android/` vazio e autoria `Guuh-dev` sem `Co-authored-by`.

Com os itens Bloqueante/Alta/Média fechados e os gates verdes, o veredito de P6/P7 e do app pode migrar para **APROVADO**.

---

## 7. Fase 4 — Reauditoria final independente

- **Data:** 2026-01-02
- **Escopo do Sentinel:** somente `tests/security/` (nenhuma edição em `src/`, `server/` ou `android/` dos demais worktrees; `main` intocada em `ff60bb9`).
- **Bases reauditadas:** Forge `93dee2c` (10 commits desde `19498ec`), Atlas `c094f3a` (3 commits desde `a829a08`), Relay `3b6f132` (2 commits desde `d6a57dc`). Todos os worktrees limpos; autoria exclusiva `Guuh-dev <guzinpro1137@gmail.com>`; zero `Co-authored-by`; zero diff em `android/`.
- **Natureza:** verificação independente por leitura de código real, execução das suítes dos worktrees e probes próprios; sem chamadas pagas e sem PostgreSQL/pgvector real.

### 7.1 Status final de cada achado

| Achado (sev. achado / matriz) | Status Fase 4 | Evidência e observações |
| --- | --- | --- |
| **R4-SEC-03 / P6-SAN-01** (Bloqueante) | **CORRIGIDO** | `server/orion/memoryStore.ts:221` (`redactOrionMemorySecrets`), `:268` (`sanitizeOrionMemoryMetadata`), `:526-580` (redação antes de validar/embedar/persistir em `content`, `subject`, `value`, `source` e `metadata` aninhada; embedding recalculado quando há redação; `metadata` com limites de profundidade/chaves/tamanho). Probe independente com fixtures sintéticas (Bearer, chave `sk-`, PAT `ghp_`, URL de banco com credencial, `tvly-`, `password:` e `AIza` em metadata aninhada): nenhum fragmento bruto no registro persistido e embedding idêntico ao do texto já sanitizado. Teste de Forge `orionMemorySecurityP6` (5) passou. |
| **R4-SEC-04 / P6-TMP-06** (Média) | **CORRIGIDO** | `memoryStore.ts:848-910`: `BEGIN` → `UPDATE` de supersessão → `INSERT ... ON CONFLICT` → `COMMIT`; `ROLLBACK` em falha e `release()` em `finally`. Teste de Forge com falha injetada no `INSERT` confirma `ROLLBACK`, ausência de `COMMIT` e `superseded_by` inalterado. Observação Baixa: a transação garante atomicidade, mas não serializa upserts concorrentes do mesmo escopo (permanece possível corrida entre duas transações `READ COMMITTED`). |
| **R4-SEC-05 / P6-DB-01** (Média no achado / Alta na matriz) | **CORRIGIDO** | `server/persistence/v3Schema.ts:19,141-166`: versão 3 passa a conter apenas `orion_token_usage_daily_tier`; pgvector vira versão **4 opcional** (`failedOptionalVersions`). Probe independente com pool falso que rejeita `CREATE EXTENSION vector`: `appliedVersions=[1,2,3]`, `currentVersion=3`, `failedOptionalVersions=[4]`, versão 4 não gravada em `v3_schema_migrations`, tabela de memória não criada. `server.ts:1867,1880-1900`: base continua em Postgres, memória usa `UnavailableOrionMemoryStore` (503 genérico) e `/api/health` expõe `orionMemoryStorage: 'unavailable'`. |
| **R4-SEC-02 / P7-BUD-05** (Média) | **CORRIGIDO** | `budgetTracker.ts:136,484` expõe `utilizationRatioExact`; `agentLoop.ts:117` passa a razão bruta ao router. Live-module runner (Relay) contra Forge `93dee2c`: **22/22**; contra `main`: **18/22**, falhando exatamente F-01 (64,999%/84,999%/99,999%) e F-03, provando que lê o código real. Teste de Forge cobre 64,999% → `deep` e 65% → `balanced`. |
| **R4-SEC-01 / P7-BYP-01** (Alta no achado / Bloqueante na matriz) | **CORRIGIDO** | `server.ts:438-500`: `generateStructuredJsonWithTelemetry` aceita `budgetTracker`, aplica `getRecommendedTier`, força modelo de fallback em `fallback` e registra `recordUsage` com tokens reais (`usageMetadata`); chamadas em `server.ts:2858` (`/api/ai/plan`), `:2909` (`/api/ai/weekly-diagnostic`), `:4442` e `:4592` (`/api/ai/chat` legado + reparo). Teste HTTP `orionAiBudgetGateP7`: orçamento hidratado em 100% → as 3 rotas usam somente o fallback e o total vai a 100.054 tokens / 4 requisições / `byTier.fallback.requests=3`. Observação Baixa: na rota legada `thinking` com orçamento na faixa 65–85% (`balanced`), a cadeia de modelos continua a de `thinking` (thinking level LOW) e o uso é rotulado como `balanced`; não há bypass do fallback em ≥100%, mas a estimativa por tier pode ficar levemente subestimada. |
| **R4-SEC-11 / INT-01** (Alta) | **CORRIGIDO** | `server.ts:2452`: `optInConfirmed === true` (fail-closed). Teste HTTP `whatsappOptInFailClosed` rejeita campo ausente, `false` e string `'true'` com 400 `OPT_IN_REQUIRED`, sem envio. Suíte `tests/security/*.test.ts` de Forge: 33/33. |
| **R4-SEC-14** (Média) | **CORRIGIDO PARCIALMENTE** | `server.ts:1796-1801`: middleware global adiciona `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` e `X-Frame-Options: DENY`; teste HTTP cobre `/healthz`, `/` e `/api/health`. **CSP continua ausente** no HTML principal (o achado original citava CSP/frame-ancestors/nosniff/Referrer). Ressalva: adicionar `Content-Security-Policy` compatível com o shell (hash/nonce do script de tema). |
| **R4-SEC-13** (Média) | **CORRIGIDO (UI)** | Atlas `OrionActivityTrace.tsx:21-42`: `sanitizeExternalHttpUrl` aceita apenas `http:`/`https:`, rejeita credenciais embutidas e caracteres de controle; `:689-736` usa `safeHref` e renderiza bloco não clicável quando bloqueado, mantendo `rel="noopener noreferrer"`. Testes `externalUrlSafety` 2/2 passaram. Ressalva Baixa: `serverIntegrations.ts` continua devolvendo URLs de busca sem validação de esquema na origem (consumidores não-UI não ficam protegidos). |
| **P7-CST-06 / R4-SEC-08** (Média na matriz / Baixa no achado) | **CORRIGIDO** | `budgetTracker.ts:520-535`: `activeTier` é `ModelTier \| null` e fica `null` sem orçamento; `budgetDowngraded` é `false` em modo observação. Atlas `OrionRouterStatusCard.tsx:83-101`: em `fast` antes de 100% não há alerta de downgrade salvo `budgetDowngraded` vindo do backend; em `≥100%`/fallback o alerta aparece. Testes Atlas de `deriveOrionRouterStatus` passaram (inclui `fast` em 90% sem downgrade, `fastDowngradedByBackend` e esgotado). |
| **INT-04 / INT-05** (Alta em staging) | **CORRIGIDO PARCIALMENTE** | `serverIntegrations.ts:884-893,906,1220`: `resolveTavilyApiKey` (aceita `TAVILY_INTEGRATION_API_KEY`) e `resolveGitHubToken` (aceita `GITHUB_INTEGRATION_TOKEN`); testes `integrationEnvAliases` 2/2. **Residual:** `server/orion/researchAgent.ts:164` lê apenas `GITHUB_TOKEN`/`GITHUB_OTA_TOKEN` e `:321` lê apenas `TAVILY_API_KEY`; essas funções são usadas por `server/orion/tools/researchTools.ts:46,108` (ferramentas de pesquisa do Orion). Em staging, cujo cofre só tem os nomes `*_INTEGRATION_*`, as ferramentas de pesquisa do Orion continuam sem credencial. Correção: reutilizar os mesmos resolvedores (ou fallback equivalente) em `researchAgent.ts`. |
| **P7-EVL-02** (Média no achado / Alta na matriz) | **CORRIGIDO** | Relay `tests/evals/run_p6_p7_evals_live_modules.ts` importa `router.ts` e `budgetTracker.ts` reais via `ORION_EVAL_REPO_ROOT` e testa fronteiras, casos `router_budget` do corpus e rollback de relógio. Execução independente: **22/22** contra Forge `93dee2c`; **18/22** contra `main` (contraste esperado); `run_p6_p7_evals.mjs` offline segue **37/37**. |
| **P7-BYP-05** (Alta na matriz) | **NÃO CORRIGIDO — ABERTO** | `budgetTracker.ts:315-393`: falha de persistência apenas grava `lastPersistenceError`; o contador em memória continua, mas restart/instância nova hidrata do Postgres defasado (fail-open) e `hydrate()` só recarrega uma vez por dia por instância (`hydratedDateKey`). `lastPersistenceError` não é exposto em `/api/orion/budget`. Correção: em erro de persistência, operar em estado degradado/fail-closed (ou rehidratar com `Math.max` antes de rotear), expor o estado de persistência e cobrir com teste de adaptador que rejeita gravação + nova instância. |
| **P6-DB-02 / R4-SEC-07** (Média na matriz / Baixa no texto da Fase 2) | **NÃO CORRIGIDO — ABERTO** | `memoryStore.ts:815` mantém `limit = 1000` para candidatos a contradição e `:971` mantém `candidateLimit = min(500, ...)` na busca pgvector; o driver em memória avalia todos os itens. Em escopos grandes os drivers divergem e não há documentação de limite. Correção: segunda consulta lexical/por `subject` para contradições e fallback lexical, ou alinhar/documentar o limite com teste de contrato. |
| **R4-SEC-06** (Baixa) | **ABERTO** | `memoryStore.ts:600`: `bucket()` ainda cria bucket em operações de leitura; `GET /api/orion/memories` aceita `projectId` arbitrário (até 128 chars) e pode crescer o `Map` do driver em memória. |
| **R4-SEC-15** (Média) | **ABERTO** | Atlas `src/services/apiClient.ts:279,380` ainda usa `getServerConnectionConfig().apiKey` (`META_API_KEY` estática de longa duração no cliente). Migração para `owner_session` (cookie HttpOnly) não foi feita nesta fase. |
| **R4-SEC-12** (Baixa) | **PARCIAL** | Nomes Tavily/GitHub resolvidos em `serverIntegrations.ts`; `whatsappOutboundTimestamps` continua em memória (rate limit zera no restart) e as ferramentas do Orion têm o residual de `researchAgent.ts` acima. |
| **R4-SEC-16 / 17 / 18 / 19** (Baixas) | **ABERTOS** | Não tratados nesta fase: `accountId` de backups vindo do cliente (`server.ts:1970-1972`), `Dockerfile` com `npm install` sem lockfile, log de init Postgres sem `sanitizeErrorForLog` (`server.ts:1756`) + throttle de login por proxy, `asset.url` do GitHub sem validar host (`server.ts:933`). |
| **R4-SEC-10** (Informativo) | **PERMANECE** | Lacuna funcional: sem provedor externo de embeddings (vetor determinístico local) e sem rota de escrita de memória; `GET /api/orion/memories` é somente leitura. |

### 7.2 Novo achado — R4-QA-01 (Médio, funcional + gate de lint, Atlas `c094f3a`)

- **Onde:** `r4-atlas-orion-ui/src/components/OrionIntelligenceSection.tsx:151` e `r4-atlas-orion-ui/src/services/apiClient.ts:1516`.
- **Problema 1 (funcional, P6):** `filterOrionMemoryItems` compara `item.layer !== options.layer`, mas a opção se chama `options.layerFilter`. Como `options.layer` é sempre `undefined`, **todo filtro por camada (`semantic`, `episodic` ou `procedural`) devolve `[]`** — o painel de memórias do Orion fica vazio ao filtrar por camada. O teste `tests/unit/orionIntelligenceUi.test.ts:108` falha: esperado `['m3']`, obtido `[]`.
- **Problema 2 (gate de lint):** `npm run lint` (`tsc --noEmit`) **falha** neste HEAD com 2 erros: `TS2339` em `OrionIntelligenceSection.tsx:151` (propriedade `layer` inexistente) e `TS2322` em `apiClient.ts:1516` (`layer` do DTO inferido como `string \| undefined`, incompatível com `OrionMemoryRecordDto`).
- **Origem:** introduzido nos commits da própria branch Atlas (P6 UI, `f261fe8`/`543bede`), não existe em `main` (`ff60bb9`). Passou despercebido porque o lint/testes do Atlas não rodaram no worktree sem `node_modules`.
- **Evidência independente:** `git archive HEAD` do Atlas para `/var/tmp/opencode/atlas-full` com symlink para o `node_modules` do worktree Forge: `tsc --noEmit` → exit 2, exatamente 2 erros; `tsx --test externalUrlSafety.test.ts orionIntelligenceUi.test.ts` → **8 testes, 7 pass, 1 fail** (o teste acima). Os testes de URL (`R4-SEC-13`) e os de P7 (`deriveOrionRouterStatus`, normalização de orçamento e fallback de routing) passam.
- **Correção recomendada:** trocar `options.layer` por `options.layerFilter` na linha 151; tipar o callback do `map` em `apiClient.ts:1516` como `(item, idx): OrionMemoryRecordDto => ({ ... })` (ou anotar `layer` explicitamente como `MemoryLayer | undefined`).
- **Critério de aceite:** `tsc --noEmit` com 0 erros no branch Atlas; 8/8 testes de UI passando; filtrar por `semantic`, `episodic` e `procedural` retorna somente os itens da camada correspondente.

### 7.3 Evidências executadas na Fase 4

| Verificação | Resultado |
| --- | --- |
| Forge `npm run lint` (`tsc --noEmit`) em `93dee2c` | **0 erros** (exit 0) |
| Forge testes focados (`orionMemorySecurityP6`, `orionAiBudgetGateP7`, `orionBudgetFindingsP7`, `orionContractsP6P7`, `orionMemoryP6`, `orionCostCacheP7`, `integrationEnvAliases`, `whatsappOptInFailClosed`, `securityHeadersR4Sec14`) | **35 pass / 0 fail** |
| Forge `tests/security/*.test.ts` | **33 pass / 0 fail** |
| Forge `npm run test:contracts` | **81 pass / 0 fail** |
| Probe independente Sentinel (P6): redação de segredos em registro + embedding; migração v4 opcional com `CREATE EXTENSION` falhando | **OK** (sem segredo persistido; embedding da fixture == embedding do texto sanitizado; `failedOptionalVersions=[4]`, `currentVersion=3`, tabela de memória não criada) |
| Relay `node tests/evals/run_p6_p7_evals.mjs` | **37/37** offline |
| Relay `run_p6_p7_evals_live_modules.ts` contra Forge `93dee2c` | **22/22** |
| Relay `run_p6_p7_evals_live_modules.ts` contra `main` `ff60bb9` (contraste) | **18/22** (falham F-01 em 64.999/84.999/99.999% e F-03, como esperado) |
| Atlas (cópia `git archive HEAD` + `node_modules` do Forge): `tsc --noEmit` | **exit 2 — 2 erros** (R4-QA-01) |
| Atlas (mesma cópia): `externalUrlSafety.test.ts` + `orionIntelligenceUi.test.ts` | **7 pass / 1 fail** (falha em `filterOrionMemoryItems` por camada — R4-QA-01) |
| Atlas `BackupRecoverySection.tsx` (foco visível) | 5 ocorrências de `focus-visible:ring-2` nos 5 inputs |
| Sentinel `orionP6P7BudgetBaseline.test.ts` + `appSecurityInvariants.test.ts` + `orionPromptInjection.test.ts` | **26 pass / 0 fail / 1 todo** |
| `node scripts/scan-secrets.mjs` nos 4 worktrees (Sentinel, Forge, Atlas, Relay) | **0 vazamentos** em todos |
| Autoria/escopo dos 15 commits da Fase 3 | Todos `Guuh-dev <guzinpro1137@gmail.com>`, **0 `Co-authored-by`**, **0 diff em `android/`**, `main` limpa em `ff60bb9` |

**Limitações:** sem PostgreSQL/pgvector real (migração, transação e driver avaliados por revisão estática, testes de Forge com pool falso e probe próprio); sem chamadas pagas; `build:prod`, renderização em Chromium e a suíte completa de UI do Atlas não rodaram (o worktree Atlas não tem `node_modules`; a cópia arquivada com dependências do Forge foi usada apenas para `tsc` e para os 2 arquivos de teste de UI relevantes); testes de Forge com mocks/fixtures de rede e banco. Validação final de CI (`lint`, `test:contracts`, `test:v3`, `build:prod`, `release:check`) segue necessária.

### 7.4 Veredito final da Fase 4 (histórico — superado pela seção 8)

| Alvo | Veredito | Fundamento |
| --- | --- | --- |
| **P6 — backend (Forge `93dee2c`)** | **REPROVADO** | Todos os itens Bloqueantes/Altos das correções delegadas foram fechados (`P6-SAN-01`, `P6-TMP-06`, `P6-DB-01`) e isolamento/decaimento permanecem aprovados. Porém `P6-DB-02` (**Média na matriz**) segue aberto: limites 1000/500 divergem entre `pgvector` e memória. Pela regra da matriz, critério Médio reprovado ⇒ REPROVADO. Se `P6-DB-02` for formalmente aceito como ressalva mitigada/documentada, migra para **APROVADO COM RESSALVAS** (restam apenas `R4-SEC-06` Baixa e `R4-SEC-10` informativo). |
| **P6 — UI (Atlas `c094f3a`)** | **REPROVADO** | `R4-QA-01` (**Médio**): filtro por camada sempre vazio e `npm run lint` falhando com 2 erros TypeScript. Os demais itens P6/P7 da UI passam nos testes executados. |
| **P7 — backend (Forge `93dee2c`)** | **REPROVADO** | `P7-BYP-05` (**Alto na matriz**) segue aberto: fail-open do orçamento após falha de persistência + restart/nova instância. Os demais critérios P7 (`P7-BYP-01`, `P7-BUD-05`, `P7-CST-06`, `P7-EVL-02`, fallback, tokens/cache) foram corrigidos e testados. |
| **P7 — UI (Atlas) + evals (Relay `3b6f132`)** | **APROVADO COM RESSALVAS** | `P7-CST-06` corrigido e testado na UI; `P7-EVL-02` corrigido no Relay (22/22 no código real de Forge, 37/37 offline). Ressalva: o branch Atlas não passa `tsc` por causa de `R4-QA-01` (fora do P7) e o build/Chromium não rodaram localmente. Relay: **APROVADO**. |
| **App (main `ff60bb9` + integrações da Rodada 4)** | **REPROVADO para release** | Abertos: `P7-BYP-05` (Alto), `P6-DB-02`, `R4-SEC-15` e `R4-QA-01` (Médios), `R4-SEC-14` parcial (sem CSP), `INT-04/05` residual em `researchAgent.ts` (funcional em staging) e Baixas `R4-SEC-06/12/16/17/18/19`. Dos 11 itens delegados na Fase 3, **9 foram corrigidos integralmente** (`R4-SEC-01`, `02`, `03`, `04`, `05`, `11`, `13`, `P7-CST-06`, `P7-EVL-02`) e **2 parcialmente** (`R4-SEC-14`, `INT-04/05`). Não há segredo exposto, bypass de autenticação ou vazamento cruzado conhecido em aberto. |

### 7.5 Pendências para fechar a Rodada 4 (nova reauditoria após commits)

- [ ] **Forge — P7-BYP-05 (Alto):** tratar erro de persistência do orçamento sem fail-open (degradar/fail-closed ou rehidratar com `Math.max` antes de rotear), expor `lastPersistenceError` em `/api/orion/budget` e testar adaptador que rejeita gravação + reinício.
- [ ] **Forge — P6-DB-02 (Médio):** alinhar/documentar limites 1000/500 e cobrir com teste de paridade ou segunda consulta lexical/por `subject`.
- [ ] **Forge — INT-04/05 residual (funcional):** aplicar `GITHUB_INTEGRATION_TOKEN` e `TAVILY_INTEGRATION_API_KEY` também em `server/orion/researchAgent.ts:164,321`.
- [ ] **Forge — R4-SEC-14 (parcial):** adicionar `Content-Security-Policy` ao HTML principal.
- [ ] **Atlas — R4-QA-01 (Médio):** corrigir `options.layerFilter` (`OrionIntelligenceSection.tsx:151`) e tipagem de `layer` no `map` (`apiClient.ts:1516`); rodar `tsc --noEmit` e os testes de UI (8/8).
- [ ] **App — R4-SEC-15 (Médio):** concluir migração do cliente para `owner_session` (cookie HttpOnly) e restringir `META_API_KEY` a chamadas máquina-a-máquina.
- [ ] **Baixas:** `R4-SEC-06` (não criar bucket em leitura), `R4-SEC-12` (rate limit WhatsApp persistente), `R4-SEC-16` (`accountId` de backups pela sessão), `R4-SEC-17` (lockfile no Dockerfile), `R4-SEC-18` (sanitizar log de init + proxy), `R4-SEC-19` (validar host de `asset.url`). Registrar aceite com dono/prazo se adiadas.
- [ ] Reexecutar no CI sobre os branches integrados: `lint`, `test:v3`, `test:contracts` (81/81), `test:security`, `security:secrets`, `release:check` e `build:prod` (sequencial, sem paralelizar).

Com esses itens fechados e os gates verdes, P6, P7 e o app podem migrar para **APROVADO**.

---

## 8. Fase 6 — Veredito final independente

- **Data:** 2026-01-02
- **Escopo do Sentinel:** somente `tests/security/` (nenhuma edição em `src/`, `server/` ou `android/`; `main` intocada em `ff60bb9`).
- **HEADs confirmados:** Forge `d05baae` (4 commits desde `93dee2c`: `e51b1fb`, `f4ac3b1`, `b165f38`, `d05baae`), Atlas `88938ac` (1 commit desde `c094f3a`: `88938ac`), Relay `3b6f132` (inalterado). Todos os worktrees limpos; autoria exclusiva `Guuh-dev <guzinpro1137@gmail.com>`; zero `Co-authored-by`; zero diff em `android/`; zero edição de Atlas em `server/`.

### 8.1 Confirmação dos últimos ajustes

| Item | Status Fase 6 | Evidência e observações |
| --- | --- | --- |
| **R4-QA-01** (Atlas `88938ac`, Médio) | **CORRIGIDO** | `src/components/OrionIntelligenceSection.tsx:151` agora compara `item.layer !== options.layerFilter`; `src/services/apiClient.ts:1516` tipa o callback do `.map` como `OrionMemoryRecordDto` (linha 1518 no arquivo). Cópia `git archive HEAD` do Atlas com `node_modules` do Forge: `tsc --noEmit` **exit 0 (0 erros)**; `externalUrlSafety.test.ts` + `orionIntelligenceUi.test.ts` **8/8 passaram** (inclui filtro por camada e P7). Nenhum outro arquivo alterado. |
| **P7-BYP-05** (Forge `e51b1fb`, Alto na matriz) | **PARCIALMENTE CORRIGIDO — ABERTO** | Entregue: `persistenceDegraded` e `lastPersistenceError` sanitizado (`sanitizeBudgetPersistenceError` usa redação de segredos, remove stack/newlines, corta em 160 chars) no `BudgetSnapshot` e nas rotas `/api/orion/budget` e `/api/orion/routing`; retry imediato quando a hidratação inicial falha; cooldown de 30 s (configurável) para re-hidratar após falha de escrita; `/api/ai/plan`, `/api/ai/weekly-diagnostic` e `/api/ai/chat` chamam `hydrate()` antes do gate. **Porém o fail-open do critério persiste:** o adaptador grava **deltas aditivos** (`orion_token_usage_daily.prompt_tokens + EXCLUDED.prompt_tokens` em `v3Schema.ts:507-529`) e não há retry/re-persistência do delta que falhou. Probe independente com adaptador falso: (1) hidrata 50.000; (2) `recordUsage` de 40.000 com escrita falhando → memória 90.000, `persistenceDegraded=true`, erro sanitizado; (3) `hydrate(force)` → 90.000 e `degraded=false`, mas persistido continua **50.000**; (4) nova instância (restart) hidrata **50.000** em vez de 90.000. Ou seja, o delta perdido nunca chega ao Postgres, o estado degradado é limpo indevidamente no passo 3 e o restart volta a subcontar o orçamento. Além disso, instâncias já hidratadas não re-sincronizam enquanto saudáveis (`hydrate()` só recarrega no boot ou quando degradado). O teste exigido pela matriz (“adaptador que rejeita gravação + nova instância hidratando do repositório”) não foi adicionado. |
| **P6-DB-02** (Forge `f4ac3b1`, Médio na matriz) | **PARCIALMENTE CORRIGIDO — ABERTO** | Entregue: `ORION_MEMORY_MAX_CANDIDATES = 1000` exportado e usado em `PgVectorOrionMemoryStore.listScopedRows` (default), no teto de `candidateLimit` da busca vetorial e no corte da `InMemoryOrionMemoryStore.search`; teste novo em `orionMemoryP6.test.ts:659` valida o teto com `limit: 100` e um item em memória. **Paridade semântica não comprovada:** no caso padrão `limit=10`, o pgvector usa `candidateLimit = max(limit*10, 100) = 100`, enquanto a memória avalia até 1000; a pgvector ordena por distância vetorial + `updated_at` e a memória fatia os 1000 primeiros na ordem de inserção antes do ranking. Em escopos >100 itens os conjuntos de candidatos continuam diferentes, e não há teste de contrato rodando a mesma suíte nos dois drivers. |
| **INT-04 / INT-05 residual** (Forge `b165f38`) | **CORRIGIDO** | Novo `server/orion/credentials.ts` com `resolveTavilyApiKey` (`TAVILY_API_KEY \|\| TAVILY_INTEGRATION_API_KEY`) e `resolveGitHubToken` (`GITHUB_TOKEN \|\| GITHUB_INTEGRATION_TOKEN`), reexportados por `serverIntegrations.ts`. `server/orion/researchAgent.ts:165-167` usa `resolveGitHubToken()` mantendo fallback `GITHUB_OTA_TOKEN`; `:323` usa `resolveTavilyApiKey()`. Teste `integrationEnvAliases.test.ts:54` valida headers/chamadas do `researchAgent` com os aliases do cofre; suíte focada 75/75. |
| **R4-SEC-14 residual** (Forge `d05baae`) | **CORRIGIDO (com ressalva Baixa)** | `server.ts:90-105` cria `MAIN_HTML_CONTENT_SECURITY_POLICY` e `:1824` envia `Content-Security-Policy` no middleware global; inclui `default-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`, allowlist Firebase/GSI/Google Fonts e `worker-src 'self' blob:`. Teste `securityHeadersR4Sec14.test.ts` valida `/healthz`, `/` e `/api/health`, presença de `frame-ancestors 'none'` e ausência de `'unsafe-eval'`; **75/75** testes focados passaram. Ressalvas Baixas: `script-src` mantém `'unsafe-inline'` (necessário ao shell inline; ideal evoluir para hash/nonce) e `connect-src` inclui `ws://localhost:*`/`ws://127.0.0.1:*` também em produção; `style-src` usa `'unsafe-inline'`. Não bloqueante. |

### 8.2 Evidências executadas na Fase 6

| Verificação | Resultado |
| --- | --- |
| Atlas `88938ac` (cópia `git archive HEAD` + `node_modules` do Forge): `tsc --noEmit` | **0 erros (exit 0)** |
| Atlas `88938ac` (mesma cópia): `externalUrlSafety.test.ts` + `orionIntelligenceUi.test.ts` | **8/8 pass** |
| Forge `d05baae`: `npm run lint` (`tsc --noEmit`) | **0 erros (exit 0)** |
| Forge `d05baae`: `tests/unit/orion*.test.ts` + `integrationEnvAliases` + `tests/security/*.test.ts` | **75 pass / 0 fail** |
| Forge `d05baae`: `tests/unit/orionBudgetPersistenceDegradedP7` + `orionMemoryP6` + `integrationEnvAliases` + `securityHeadersR4Sec14` + `orionMemorySecurityP6` + `orionAiBudgetGateP7` | **23 pass / 0 fail** |
| Forge `d05baae`: `npm run test:contracts` | **81 pass / 0 fail** |
| Probe independente P7-BYP-05 (adaptador com escrita rejeitada + re-hidratação + nova instância) | **Reprova o critério:** nova instância hidrata 50.000 em vez de 90.000; `degraded` vira `false` com persistido ainda em 50.000 |
| Relay `3b6f132`: `node tests/evals/run_p6_p7_evals.mjs` | **37/37** offline |
| Relay `3b6f132`: `run_p6_p7_evals_live_modules.ts` contra Forge `d05baae` | **22/22** |
| `node scripts/scan-secrets.mjs` nos 4 worktrees (Sentinel, Forge, Atlas, Relay) | **0 vazamentos** em todos |
| Autoria/escopo dos 5 commits novos (`e51b1fb`, `f4ac3b1`, `b165f38`, `d05baae`, `88938ac`) | `Guuh-dev <guzinpro1137@gmail.com>`, **0 `Co-authored-by`**, **0 diff em `android/`**, Atlas sem diff em `server/` |

**Limitações:** sem PostgreSQL/pgvector real e sem chamadas pagas; `build:prod`, Chromium e a suíte completa do Atlas não foram executados (worktree Atlas sem `node_modules`; usada cópia arquivada com dependências do Forge para `tsc` e os 2 arquivos de teste de UI). Gates de CI (`test:v3`, `build:prod`, `release:check`) continuam necessários antes de integração.

### 8.3 Veredito final (vigente)

| Alvo | Veredito | Fundamento |
| --- | --- | --- |
| **P6 — backend (Forge `d05baae`)** | **REPROVADO** | `P6-DB-02` (**Médio na matriz**) segue parcialmente aberto: teto máximo compartilhado em 1000, mas o conjunto efetivo de candidatos ainda diverge entre pgvector (`candidateLimit=100` no `limit=10`, ordenação vetorial) e memória (fatia 1000 na ordem de inserção antes do ranking), sem teste de contrato nos dois drivers. Se o owner aceitar formalmente o limite compartilhado como mitigação e registrar a divergência restante como ressalva Baixa, o backend migra para **APROVADO COM RESSALVAS** (restam `R4-SEC-06` Baixa e `R4-SEC-10` informativo). Todos os demais critérios P6 (isolamento, sanitização, temporal, migração) estão aprovados. |
| **P6 — UI (Atlas `88938ac`)** | **APROVADO** | `R4-QA-01` corrigido e comprovado: `tsc` 0 erros, 8/8 testes de UI, filtro por camada funcional. |
| **P7 — backend (Forge `d05baae`)** | **REPROVADO** | `P7-BYP-05` (**Alto na matriz**) permanece aberto: observabilidade e retry foram adicionados, mas uma escrita que falha perde o delta permanentemente, o `degraded` é limpo na re-hidratação sem reconciliar o persistido e um restart sobe com o contador defasado (probe: 50.000 em vez de 90.000). Demais critérios P7 (BYP-01, BUD-05, CST-06, EVL-02, fallback, tokens/cache) aprovados. |
| **P7 — UI (Atlas `88938ac`)** | **APROVADO** | `P7-CST-06` já corrigido; testes P7 de `deriveOrionRouterStatus`/orçamento passam no `tsc` limpo e 8/8. |
| **Relay (evals, `3b6f132`)** | **APROVADO** | 37/37 offline, 22/22 módulos reais contra `d05baae`, escopo somente `tests/evals/`, 0 vazamentos. |
| **App (`ff60bb9` + Rodada 4)** | **REPROVADO para release** | Abertos: `P7-BYP-05` (Alto), `P6-DB-02` (Médio), `R4-SEC-15` (Médio — `META_API_KEY` estática ainda usada no cliente em `apiClient.ts:279,380`; demanda migração para `owner_session`), além das Baixas `R4-SEC-06`, `R4-SEC-12` (rate limit WhatsApp em memória), `R4-SEC-16` (`accountId` de backups vindo do cliente), `R4-SEC-17` (Dockerfile sem lockfile), `R4-SEC-18` (log de init Postgres/proxy) e `R4-SEC-19` (`asset.url` do GitHub sem validar host). `R4-SEC-14` agora está coberto com ressalva Baixa de endurecimento de CSP. Não há segredo exposto, bypass de autenticação ou vazamento cruzado conhecido em aberto. |

### 8.4 Pendências mínimas para o fechamento

- [ ] **Forge — P7-BYP-05 (Alto):** persistir o delta que falhou (outbox/fila com retry ou gravação de totais absolutos/snapshot) e só limpar `persistenceDegraded` após o persistido alcançar o total em memória; re-sincronizar instâncias saudáveis periodicamente (ou por request/lease); adicionar teste “adaptador rejeita gravação → nova instância hidrata o total correto”.
- [ ] **Forge — P6-DB-02 (Médio):** igualar o conjunto/ordenação de candidatos entre drivers (ex.: busca em duas fases com o mesmo teto e ordenação determinística) ou registrar aceite formal do owner com prazo e teste de contrato com pool falso para os dois drivers.
- [ ] **App — R4-SEC-15 (Médio):** concluir migração do cliente para `owner_session` (cookie HttpOnly) e restringir `META_API_KEY` a chamadas máquina-a-máquina.
- [ ] **Baixas e gates:** tratar ou registrar aceite de `R4-SEC-06/12/16/17/18/19`; endurecer CSP (`'unsafe-inline'`/`ws://localhost` fora de produção) quando possível; rodar no CI `lint`, `test:v3`, `test:contracts` (81/81), `test:security`, `security:secrets`, `release:check` e `build:prod`.

Com esses itens fechados e os gates verdes, P6, P7 e o app podem migrar para **APROVADO**.

---

## 9. Fase 7 — Veredito final pós-fechamento

- **Data:** 2026-01-02
- **Escopo do Sentinel:** somente `tests/security/` (nenhuma edição em `src/`, `server/` ou `android/`; `main` intocada em `ff60bb9`).
- **HEADs confirmados:** **Forge `c004800`** (7 commits desde `d05baae`: `528b1e8`, `31c5bc6`, `39d6c12`, `a4bfc9b`, `a40f96f`, `ec6d526`, `c004800`), **Atlas `88938ac`** (inalterado), **Relay `3b6f132`** (inalterado). Todos os worktrees limpos; autoria dos 7 commits exclusiva `Guuh-dev <guzinpro1137@gmail.com>`; zero `Co-authored-by`; zero diff em `android/` nos 4 worktrees; Atlas sem diff em `server/`/`server.ts`.

### 9.1 Verificação independente dos 7 commits do Forge

| Item (commit) | Status | Evidência e observações |
| --- | --- | --- |
| **P7-BYP-05** (`528b1e8`, Alto) | **CORRIGIDO** | `budgetTracker.ts`: outbox local (`pendingWrites`) retém cada delta até o adaptador confirmar; `drainPendingWrites()` processa em ordem e remove só após sucesso; `verifyPersistedCatchUp()` só limpa `lastPersistenceError`/`persistenceDegraded` quando `loadDay()` confirma `persisted >= memória` em prompt/output/cached/requests e a fila está vazia; `persistedReachedMemory()`; re-sync periódico de instâncias saudáveis via `resyncIntervalMs` (default 30 s); `pendingPersistenceWrites` exposto no snapshot. `v3Schema.ts:506-550`: `recordDailyTokenUsage` grava as duas tabelas (`orion_token_usage_daily` e `_tier`) em transação `BEGIN`/`COMMIT`/`ROLLBACK`/`release()`. **Probe independente (mesmo da Fase 6, adaptado):** 1) `t1.hydrate()` → 50.000, `degraded=false`, `pending=0`; 2) `recordUsage(40.000)` com escrita falhando + `flushPendingPersistence()` → memória **90.000**, `degraded=true`, `pending=1`, erro `db write unavailable [REDACTED]`, persistido 50.000; 3) `hydrate(force)` com escrita ainda falhando → memória 90.000, **`degraded=true`, `pending=1`** (NÃO limpa), persistido 50.000; 4) nova instância durante a indisponibilidade hidrata 50.000 (esperado: a outbox é local ao processo); 5) escrita volta + `flush` → memória 90.000, **`degraded=false`, `pending=0`, `err=null`, persistido 90.000**; 6) **nova instância hidrata 90.000** (não 50.000); 7-9) `t3` saudável: +10 s ainda 90.000 (dentro do intervalo), +31 s re-sincroniza para **91.000** após escrita de 1.000 da `t2` cujo flush concluiu; 10) pool falso com falha na 2ª tabela → sequência `BEGIN, INSERT, INSERT, ROLLBACK, RELEASE` e erro propagado; 11) sucesso → `BEGIN, INSERT, INSERT, COMMIT, RELEASE`. Teste novo `orionBudgetPersistenceDegradedP7.test.ts:254,311` cobre o cenário 50k+40k=90k e o re-sync multi-instância. **Limite inerente registrado:** a outbox é em memória do processo; um crash/restart do processo **antes** de qualquer flush bem-sucedido perde o delta pendente (persistência durável da outbox não foi implementada), e instâncias saudáveis durante indisponibilidade do banco não têm como sinalizar `degraded` — mitigado pelo re-sync de 30 s quando o banco volta. Não é bloqueante para o critério da matriz (adaptador rejeita → retry → nova instância correta), que passou. |
| **P6-DB-02** (`31c5bc6`, Médio) | **CORRIGIDO** | `memoryStore.ts`: `resolveMemorySearchCandidateLimit(limit) = min(1000, max(limit*10, 100))` aplicado aos dois drivers; `selectMemorySearchCandidates()` compartilhada filtra escopo/status/kind/expiração, calcula similaridade de cosseno, ordena por similaridade desc → `updated_at` desc → `id` asc (sem embedding por último, equivalente a `NULLS LAST`) e corta no teto antes do ranking léxico/temporal. No pgvector a query usa `ORDER BY embedding <=> $q::vector NULLS LAST, updated_at DESC, id ASC LIMIT $candidateLimit` com os mesmos filtros. Novo teste de contrato `tests/unit/orionMemoryParityP6.test.ts` (2 testes) roda a mesma bateria nos dois drivers com pool fake fiel (parse de literal vetorial, distância de cosseno, `NULLS LAST`, tie-breaks, filtros, linha expirada/inativa e 1005 registros para provar o teto e o top candidato inserido por último) e compara ids/scores; **passou**. Ressalva Baixa: o tie-break do in-memory usa `localeCompare` enquanto o SQL usa collation do banco (pode divergir para ids com maiúsculas/acentos; ids gerados são hex minúsculos), e o fake reimplementa o `ORDER BY` em vez de executar pgvector real. |
| **R4-SEC-06** (`39d6c12`, Baixa) | **CORRIGIDO** | `InMemoryOrionMemoryStore` usa `readBucket()` (somente leitura) em `get/list/search/delete/count`; `bucket()` (criador) só permanece no write path (`upsert`). Teste `tests/unit/orionMemoryReadBucketsR4Sec06.test.ts` verifica `buckets.size === 0` após todas as operações de leitura/delete/count — passou. |
| **R4-SEC-14 residual** (`a4bfc9b`, Baixa) | **CORRIGIDO** | `buildMainHtmlContentSecurityPolicy(env)` em `server.ts`: `ws://localhost:*` e `ws://127.0.0.1:*` só entram em `connect-src` quando `env.NODE_ENV !== 'production'`; middleware global usa a política computada. Teste `securityHeadersR4Sec14.test.ts`: produção (`/healthz`, `/`, `/api/health`) sem `ws://localhost`/`ws://127.0.0.1`; desenvolvimento mantém as origens para HMR. Permanece apenas a ressalva Baixa de `'unsafe-inline'` em `script-src`/`style-src` e a allowlist ampla de Firebase/Google. |
| **R4-SEC-16** (`a40f96f`, Baixa) | **CORRIGIDO** | `GET /api/backups/metadata` e `POST /api/backups/metadata` em `server.ts:2339-2385` usam `resolveAuthenticatedOrionAccountId()` (deriva de `META_AUTH_MODE`/owner/api key configurada) e retornam 503 se indisponível; `accountId` de query/body é ignorado. Teste HTTP `backupRecoveryP5.test.ts` (P5 #14 / R4-SEC-16): sem auth → 401; `POST` com `accountId: acct_http_a` grava `api:<24 hex>`; `GET ?accountId=acct_http_b` continua retornando apenas o backup do principal; `DELETE` funciona. Observação pré-existente (não introduzida aqui, não bloqueante para app single-owner): `POST /:id/verify` e `DELETE /:id` operam por id sem filtro de `accountId` (protegidos por auth; em modo single-owner o escopo é único). |
| **R4-SEC-18** (`ec6d526`, Baixa) | **CORRIGIDO** | Log `v3_postgres_init_failed` agora usa `sanitizeErrorForLog(err.message)` (redige `?key=`/`&key=` e chaves `AIza...`, remove quebras de linha, limita a 320 chars). |
| **R4-SEC-19** (`c004800`, Baixa) | **CORRIGIDO** | `isAllowedGitHubReleaseAssetUrl()` valida `https:`, ausência de credenciais na URL e `origin` exato `https://api.github.com` ou `https://github.com` antes do `fetch` do asset; rejeição retorna 502 sem chamar o host. Teste `tests/security/otaReleaseAssetUrlR4Sec19.test.ts` (2 testes): URL maliciosa não recebe o Bearer; URL allowlist recebe o token. |

### 9.2 Suítes e evidências executadas na Fase 7

| Verificação | Resultado |
| --- | --- |
| Forge `c004800`: `npm run lint` (`tsc --noEmit`) | **exit 0, 0 erros** |
| Forge `c004800`: `tests/unit/orion*.test.ts` + `integrationEnvAliases` + `v3RuntimePostgres` + `v3Routes` + `proactivityExecutor` + `v3Persistence` + `backupRecoveryP5` + `tests/security/*.test.ts` | **103 pass / 0 fail / 0 todo** |
| Forge `c004800`: `npm run test:contracts` | **81 pass / 0 fail** |
| Probe independente P7-BYP-05 (outbox + `hydrate(force)` + flush + nova instância + re-sync multi-instância + transação) | **Aprovado:** 90.000 em memória, `degraded=true` sob falha, nova instância hidrata 90.000 após recuperação, re-sync 91.000, `ROLLBACK`/`COMMIT` corretos |
| Atlas `88938ac` (inalterado; cópia `git archive HEAD` + `node_modules` do Forge): `tsc --noEmit` | **exit 0, 0 erros** |
| Atlas `88938ac`: `externalUrlSafety.test.ts` + `orionIntelligenceUi.test.ts` | **8/8 pass** |
| Relay `3b6f132`: `node tests/evals/run_p6_p7_evals.mjs` (offline) | **37/37 pass** (`orion-p6-p7-deterministic v1.1.0`) |
| Relay `3b6f132`: `run_p6_p7_evals_live_modules.ts` contra Forge `c004800` | **22/22 pass** |
| `node scripts/scan-secrets.mjs` nos 4 worktrees (Sentinel, Forge, Atlas, Relay) | **0 vazamentos** em todos |
| Git: HEADs, árvore limpa, autoria e escopo | Forge `c004800`, Atlas `88938ac`, Relay `3b6f132`, Sentinel `bb5c92d`; 7/7 commits `Guuh-dev <guzinpro1137@gmail.com>`; **0 `Co-authored-by`**; **0 diff em `android/`** nos 4; Atlas sem diff em `server/` |

**Não executado / limites:** sem PostgreSQL/pgvector real (teste de paridade usa pool fake fiel) e sem chamadas pagas de API; `build:prod`, Chromium, suíte completa do Atlas e `test:v3`/`release:check` completos continuam pendentes de CI. R4-SEC-12 (rate limit WhatsApp em memória) e R4-SEC-17 (`Dockerfile` com `npm install` sem lockfile) não foram alterados nesta rodada.

### 9.3 Veredito final vigente — Fase 7

| Alvo | Veredito | Fundamento |
| --- | --- | --- |
| **P6 — backend (Forge `c004800`)** | **APROVADO COM RESSALVAS** | Todos os critérios Bloqueante/Alta/Média aprovados: `P6-DB-02` corrigido com paridade de candidatos, ordenação determinística e teste de contrato nos dois drivers; `R4-SEC-06` corrigido. Ressalvas apenas Baixas/informativas: `R4-SEC-10` (informativo, sem embeddings externos/write path), tie-break `localeCompare` vs collation SQL e fake pool no lugar de pgvector real. |
| **P6 — UI (Atlas `88938ac`)** | **APROVADO** | Inalterado desde a Fase 6; `tsc` 0 erros e 8/8 testes reexecutados nesta fase. `R4-QA-01` corrigido. |
| **P7 — backend (Forge `c004800`)** | **APROVADO** | `P7-BYP-05` corrigido e comprovado por probe independente (outbox, reconciliação, transação atômica, re-sync multi-instância, nova instância 90.000). Demais critérios P7 (BYP-01, BUD-05, CST-06, EVL-02, fallback, tokens/cache) já aprovados. Limite documentado: outbox em memória do processo (crash antes do flush perde o delta pendente). |
| **P7 — UI (Atlas `88938ac`)** | **APROVADO** | Inalterado; `P7-CST-06` e testes P7 passam. |
| **Relay (evals, `3b6f132`)** | **APROVADO** | 37/37 offline, 22/22 módulos reais contra `c004800`, escopo `tests/evals/`, 0 vazamentos. |
| **App (`ff60bb9` + Rodada 4)** | **REPROVADO para release (estrito)** — **único Médio restante é pré-existente** | Pela regra da matriz (qualquer Médio aberto ⇒ REPROVADO), o app ainda não fecha release por **`R4-SEC-15` (Médio, pré-existente, fora do escopo do Forge nesta rodada)** — o cliente ainda envia chave de API configurável (`Authorization`/`X-META-API-Key` em `apiClient.ts:277-287`) em vez de usar prioritariamente `owner_session` (cookie HttpOnly); o servidor já suporta `owner_session` e não há chave estática embutida em `src/`. Os bloqueios da Rodada 4 foram todos fechados: `P7-BYP-05`, `P6-DB-02`, `R4-SEC-06/14 residual/16/18/19`; **a entrega da Rodada 4 (P6+P7) está aprovada**. Baixas restantes: `R4-SEC-12` (rate limit WhatsApp em memória) e `R4-SEC-17` (`Dockerfile` sem lockfile). Gates não executados localmente: PostgreSQL/pgvector real, `build:prod`, Chromium nos 5 temas, `test:v3`/`release:check` no CI. Sem segredo exposto, bypass de autenticação ou vazamento cruzado conhecido em aberto. |

### 9.4 Pendências restantes (não bloqueiam P6/P7)

- [ ] **App — R4-SEC-15 (Médio, pré-existente):** preferir `owner_session` (HttpOnly) no cliente e restringir o uso de chave estática a fluxos máquina-a-máquina.
- [ ] **Baixas:** `R4-SEC-12` (mover rate limit WhatsApp para storage compartilhado), `R4-SEC-17` (usar lockfile no `Dockerfile`), endurecer CSP (`'unsafe-inline'`/allowlist) quando viável; `verify`/`delete` de backups por id (observação pré-existente).
- [ ] **CI:** rodar `lint`, `test:v3`, `test:contracts`, `test:security`, `security:secrets`, `release:check`, `build:prod` e validação com PostgreSQL/pgvector real + Chromium.
- [ ] **Forge (opcional):** persistir a outbox de tokens em storage durável se crash durante outage do banco precisar ser coberto.

**Conclusão:** P6 backend, P6 UI, P7 backend, P7 UI e Relay estão **aprovados** (P6 backend com ressalvas apenas Baixas/informativas). A **Rodada 4 (P6+P7) está aprovada** e pronta para PR/CI após aprovação do owner. O **App** continua **REPROVADO para release no critério estrito**, exclusivamente pelo `R4-SEC-15` (Médio pré-existente, cliente → `owner_session`) e pelas Baixas/gates de CI listados; nenhum push/merge/deploy foi feito.

---

## 10. Fase 8 — Reauditoria final de Release 3.0

- **Data:** 2026-01-02
- **Escopo do Sentinel:** somente `tests/security/` (nenhuma edição em `src/`, `server/` ou `android/`; `main` intocada em `ff60bb9`).
- **HEADs confirmados:** **Atlas `9628cbd`** (1 commit desde `88938ac`: `9628cbd` — R4-SEC-15), **Forge `12badda`** (2 commits desde `c004800`: `b8debd8` — R4-SEC-12, `12badda` — R4-SEC-17), **Relay `3b6f132`** (inalterado). Todos os worktrees limpos; autoria dos 3 commits exclusiva `Guuh-dev <guzinpro1137@gmail.com>`; zero `Co-authored-by`; zero diff em `android/` nos 4 worktrees; Atlas sem diff em `server/`/`server.ts`/`serverIntegrations.ts`; Forge sem diff em `src/`.

### 10.1 Verificação independente dos 3 commits finais

| Item (commit) | Status | Evidência e observações |
| --- | --- | --- |
| **R4-SEC-15** (Atlas `9628cbd`, Médio) | **CORRIGIDO (com ressalva Baixa)** | `src/services/apiClient.ts`: `apiFetch` usa `credentials: init.credentials ?? 'include'` (preservando override explícito); `shouldAttachStaticApiKeyHeader(overrideConfig)` retorna `false` no browser quando `ownerSessionActive` e sem `overrideConfig.apiKey`, mantém headers com `overrideConfig.apiKey` explícito e em Capacitor nativo (via `isCapacitorNativeRuntime()`); `createOwnerSession`/`fetchOwnerSessionStatus`/`revokeOwnerSession` atualizam o flag em memória (sem `localStorage`/logs); `canAutoAccessProtectedBackend` envia `credentials: 'include'` no probe de `/api/health`, aceita `ownerSessionActive: true` do payload e retorna `true` sem chave estática quando o flag está ativo. `ProfileSettingsModal.tsx`: textos atualizados priorizando sessão HttpOnly no navegador e indicando chave como opcional (legado/nativo/M2M). Testes `apiClientAuthR4Sec15.test.ts` (4), `externalUrlSafety` (2), `orionIntelligenceUi` (6), `src/utils/apiClient.test.ts` (18) → **30/30 pass**; `tsc --noEmit` **0 erros**.<br>**Ressalva Baixa (bootstrap/persistência do flag):** `ownerSessionActive` é estado de módulo iniciado em `false`. Após reload completo da página, até que o app chame `fetchOwnerSessionStatus`/`createOwnerSession` (ação em `PrivacySessionSection`, não automática no boot) ou receba `ownerSessionActive: true`, uma chave legada salva em `localStorage` ainda é anexada em `Authorization`/`X-META-API-Key`. O teste de `canAutoAccessProtectedBackend` simula `ownerSessionActive: true` em `/api/health`, mas o servidor real (`server.ts` healthHandler) **não** expõe esse campo, de modo que esse caminho de detecção automática é inerte contra o backend atual. Impacto prático é Baixo: em `META_AUTH_MODE=owner_session` o servidor ignora cabeçalhos de API key (usa cookie) e a chave só vai para a origem configurada pelo próprio usuário; recomenda-se (follow-up opcional) expor `ownerSessionActive` (booleano) em `/api/health` ou chamar `fetchOwnerSessionStatus` no boot e limpar chave legada ao estabelecer sessão. |
| **R4-SEC-12** (Forge `b8debd8`, Baixa) | **CORRIGIDO** | Novo `server/integrations/whatsappOutboundRateLimit.ts`: `WhatsAppOutboundRateLimiter` persiste janela deslizante de 1 h em `whatsapp-outbound-rate-limit.json` dentro de `WA_AUTH_DIR`/`getWhatsAppAuthDir()`; escrita atômica `tmp` (`crypto.randomBytes`) + `chmod 600` + `rename` + `chmod 600`, `mkdirSync(recursive, 0700)`; `normalize()` poda expirados (`cutoff = now - 1h`), rejeita inválidos e futuros além de 60 s de skew; bound `maxPerHour` (20 por padrão — `WHATSAPP_MAX_OUTBOUND_PER_HOUR`), preservando a decisão exata da janela; construtor recarrega do disco (restart); falha de FS ativa fallback em memória (`persistenceDegraded=true`, nunca lança e não desabilita o limite). `server.ts` usa o limiter em `POST /api/whatsapp/send` (`countRecent` no guard, `record` somente após envio bem-sucedido); `clearWhatsAppAuthDir` preserva o arquivo de rate limit (logout/re-pareamento não zera a janela). Nenhuma migração v3/v4 alterada. **Probe independente:** 20 registros → arquivo com 20 timestamps, `mode 600`; nova instância recarrega 20 e bloqueia no mesmo ponto; +50 registros → persistido mantém **20** (bounded); timestamps futuro/stale rejeitados; diretório não gravável → 5 eventos em memória, `degraded=true`; `clearWhatsAppAuthDir` manteve o rate limit e apagou `creds.json`. Teste HTTP em `whatsappOutboundRateLimitR4Sec12.test.ts` confirma 429 persistente entre instâncias. Ressalva informativa: read-modify-write sem lock de arquivo — duas instâncias simultâneas no mesmo volume podem perder um evento (single-owner/instância única; fallback nunca libera). |
| **R4-SEC-17** (Forge `12badda`, Baixa) | **CORRIGIDO** | `Dockerfile`: estágios `builder` e `prod-deps` agora `FROM oven/bun:1-slim`, `COPY package.json bun.lock ./`, `RUN bun install --frozen-lockfile` (builder) e `RUN bun install --frozen-lockfile --production` (prod-deps); builder roda `bun run build && bun run build:server` (equivalente a `build:prod`); runner mantém `FROM node:22-slim`, `USER node`, `HEALTHCHECK` e `CMD ["node", "server.mjs"]`; zero `npm install`/`npm ci` no arquivo. `bun.lock` versionado (237 KB) e teste estático `dockerfileFrozenLockfileR4Sec17.test.ts` valida estágios, comandos, runner e igualdade de `dependencies`/`devDependencies` do workspace raiz do lock com `package.json` — **passou**. Limite: sem `docker`/`bun` no host, validação apenas estática (sem build real da imagem). |

### 10.2 Suítes e evidências executadas na Fase 8

| Verificação | Resultado |
| --- | --- |
| Forge `12badda`: `npm run lint` (`tsc --noEmit`) | **exit 0, 0 erros** |
| Forge `12badda`: `whatsappOutboundRateLimitR4Sec12` + `orion*` + `integrationEnvAliases` + `v3RuntimePostgres` + `v3Routes` + `proactivityExecutor` + `v3Persistence` + `backupRecoveryP5` + `integrationHub` + `src/utils/serverAuth.test.ts` + `tests/security/*.test.ts` | **123 pass / 0 fail / 0 todo** |
| Forge `12badda`: `npm run test:contracts` | **81 pass / 0 fail** |
| Probe independente R4-SEC-12 (persistência/0600/bound/fallback/clear) | **Aprovado** (20 eventos, bound 20, fallback em memória, arquivo preservado no logout) |
| Atlas `9628cbd` (cópia `git archive HEAD` + `node_modules` do Forge): `tsc --noEmit` | **exit 0, 0 erros** |
| Atlas `9628cbd`: `apiClientAuthR4Sec15` + `externalUrlSafety` + `orionIntelligenceUi` + `src/utils/apiClient.test.ts` | **30/30 pass** |
| Relay `3b6f132`: `run_p6_p7_evals_live_modules.ts` contra Forge `12badda` | **22/22 pass** |
| `node scripts/scan-secrets.mjs` nos 4 worktrees (Sentinel, Forge, Atlas, Relay) | **0 vazamentos** em todos |
| Git: HEADs, árvore limpa, autoria e escopo | Atlas `9628cbd`, Forge `12badda`, Relay `3b6f132`, Sentinel `b73aba7`; 3/3 commits `Guuh-dev <guzinpro1137@gmail.com>`; **0 `Co-authored-by`**; **0 diff em `android/`**; Atlas sem diff em `server/`; Forge sem diff em `src/` |

**Não executado / limites:** sem `docker`/`bun` no host (Dockerfile validado estaticamente); sem PostgreSQL/pgvector real e sem chamadas pagas; `build:prod` real, imagem Docker, Chromium nos 5 temas, `test:v3` completo e `release:check` continuam pendentes de execução no CI/RC.

### 10.3 Veredito final vigente — Release 3.0

| Alvo | Veredito | Fundamento |
| --- | --- | --- |
| **P6 — backend (Forge `12badda`)** | **APROVADO COM RESSALVAS** | `P6-DB-02` e `R4-SEC-06` corrigidos na Fase 7 e inalterados; `R4-SEC-12` e `R4-SEC-17` fechados sem regressão (123/123, contratos 81/81). Ressalvas apenas Baixas/informativas: `R4-SEC-10` (informativo), tie-break/collation e fake pool na paridade, lock de arquivo do rate limit em multi-instância. |
| **P6 — UI (Atlas `9628cbd`)** | **APROVADO** | `R4-QA-01` corrigido anteriormente; 30/30 testes e `tsc` 0 nesta fase; mudança de auth não afeta memória/UI. |
| **P7 — backend (Forge `12badda`)** | **APROVADO** | `P7-BYP-05` comprovado por probe independente na Fase 7; mudanças posteriores (rate limit WhatsApp, Dockerfile) não tocam orçamento/router; Relay live 22/22 contra `12badda`. |
| **P7 — UI (Atlas `9628cbd`)** | **APROVADO** | `P7-CST-06` e testes P7 passam nos 30/30; `apiFetch` agora envia cookie de sessão por padrão sem afetar contrato de headers. |
| **Relay (`3b6f132`)** | **APROVADO** | Inalterado; 22/22 módulos reais contra `12badda`, 37/37 offline na Fase 7, 0 vazamentos. |
| **App (`ff60bb9` + Rodada 4 + fechamento 3.0)** | **APROVADO COM RESSALVAS (RC 3.0)** | Todos os itens Bloqueante/Alta/Médio estão fechados: `R4-SEC-15` corrigido com ressalva Baixa de bootstrap do flag `ownerSessionActive`/health sem o campo; `R4-SEC-12` e `R4-SEC-17` corrigidos. Permanecem apenas Baixas/informativos: bootstrap do flag de sessão no browser, CSP `'unsafe-inline'`/allowlist ampla Google/Firebase, `R4-SEC-10` informativo, `verify`/`delete` de backups por id sob auth single-owner, lock de arquivo do rate limit em multi-instância e `INT-03` (Baileys vs Cloud API oficial). Gates de CI/RC ainda não executados localmente: build real da imagem Docker com `bun.lock`, `build:prod`, Chromium nos 5 temas, PostgreSQL/pgvector real, `test:v3`, `release:check`. Sem segredo exposto, bypass de autenticação ou vazamento cruzado conhecido em aberto. |

### 10.4 Pendências estritas antes de promover RC → produção

- [ ] **Gates de CI/RC (obrigatórios):** `lint`, `test:contracts` (81/81), `test:security`, `test:v3`, `security:secrets`, `release:check`, `build:prod`, build real da imagem Docker com `oven/bun:1-slim` + `bun.lock`, Chromium nos 5 temas e validação com PostgreSQL/pgvector real.
- [ ] **Follow-ups Baixos (opcionais, não bloqueiam o RC):** expor `ownerSessionActive` em `/api/health` ou checar sessão no boot e limpar chave legada do `localStorage`; endurecer CSP (`'unsafe-inline'`/allowlist); lock de arquivo no rate limit se houver mais de uma instância; `INT-03` (migrar Baileys para Cloud API oficial do WhatsApp).
- [ ] **Decisões do owner:** aprovar PR/merge das branches e escolher a branch do Render `meta-v3-staging`.

**Conclusão:** a **Rodada 4 (P6+P7) + fechamento 3.0** está **APROVADA para Release Candidate**, com o **App APROVADO COM RESSALVAS** (apenas Baixas/informativos abertos; pendente a execução dos gates pesados no CI/RC). Nenhum push, merge, PR, deploy ou chamada paga foi feito; `main` segue intacta em `ff60bb9`.
