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
