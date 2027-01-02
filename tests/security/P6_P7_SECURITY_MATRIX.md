# Matriz de QA & Segurança — Rodada 4 (P6 + P7)

- **Frente:** Sentinel (QA, auditoria e segurança)
- **Base:** `main` em `ff60bb9` (`web v2.6.10`, `app v2.0.0` congelado)
- **Escopo auditado:** P6 (Orion Intelligence — memória semântica/temporal, isolamento, sanitização, decaimento, contradições) e P7 (Model Router, orçamento, degradação, fallback, tokens e custos)
- **Natureza:** critérios objetivos definidos **antes** da integração das entregas de Forge, Atlas e Relay. A matriz vale para a auditoria pós-implementação e para os testes de regressão em `tests/security/`.
- **Fora de escopo:** `android/`, deploy, produção, rotação de credenciais e valores de variáveis de ambiente.

## 1. Regra de veredito

| Veredito | Condição |
| --- | --- |
| **APROVADO** | 100% dos critérios `Bloqueante`, `Alta` e `Média` com evidência reproduzível; nenhum `Baixa` aberto sem mitigação registrada. |
| **APROVADO COM RESSALVAS** | Todos os critérios `Bloqueante`/`Alta`/`Média` aprovados e apenas itens `Baixa` ou informativos em aberto, com dono e prazo. |
| **REPROVADO** | Qualquer critério `Bloqueante`, `Alta` ou `Média` reprovado, ou ausência de evidência para um deles. |

Severidade: **Bloqueante** = vazamento cruzado, bypass de orçamento ou segredo exposto; **Alta** = quebra de isolamento/contrato ou dado incorreto de custo/orçamento; **Média** = borda explorável ou inconsistência relevante; **Baixa** = robustez/observabilidade.

Toda evidência deve ser reproduzível com teste determinístico (sem chamadas pagas) ou com passos manuais registrados. "Funciona no caminho feliz" não aprova nenhum critério.

---

## 2. P6 — Orion Intelligence (memória semântica/temporal)

### 2.1 Isolamento cruzado entre contas e projetos

| ID | Critério objetivo | Evidência exigida | Reprova quando | Sev |
| --- | --- | --- | --- | --- |
| P6-ISO-01 | Mesmo `projectId`, `accountId` diferentes: nenhuma leitura, busca, embedding ou citação devolve item da outra conta. | Teste com dois `accountId` no mesmo projeto consultando termos idênticos. | Qualquer hit, contagem > 0 ou score > 0 vindo da outra conta. | Bloqueante |
| P6-ISO-02 | Mesmo `accountId`, `projectId` diferentes: nenhum item de um projeto aparece na busca, listagem ou contradição do outro. | Teste com dois projetos na mesma conta e consulta ambígua. | Qualquer vazamento entre projetos. | Bloqueante |
| P6-ISO-03 | Escopo `global` devolve apenas memórias globais (`projectId` nulo/global); nunca herda itens de projetos nomeados. | Busca em escopo global com memórias gravadas em projeto. | Item de projeto nomeado retornado em escopo global. | Bloqueante |
| P6-ISO-04 | `get`/`update`/`delete` por `id` de outra conta ou projeto falha (não encontrado/negado) sem alterar dados. | Teste com id válido de A chamado no escopo de B. | Sucesso, alteração de registro ou diferença de resposta que confirme existência em outro tenant. | Bloqueante |
| P6-ISO-05 | Escopo inválido (conta vazia, `projectId` ausente quando obrigatório, tipo errado) falha fechado. | Teste com `scope` vazio/whitespace/tipos inválidos. | Fallback silencioso para conta padrão, escopo global ou busca sem filtro. | Bloqueante |
| P6-ISO-06 | Consultas `pgvector` são parametrizadas e todo `SELECT`/`UPDATE`/`DELETE` filtra por `account_id` e `project_id` (ou coluna de escopo equivalente). | Revisão estática de `memoryStore.ts` + teste de injeção em `projectId`/`query`. | Interpolação de string na cláusula de escopo, `WHERE` sem filtro de conta/projeto ou SQL injection. | Bloqueante |
| P6-ISO-07 | A rota `GET /api/orion/memories` (e correlatas) deriva `accountId` da sessão autenticada; nunca aceita `accountId` do cliente como autoridade. | Revisão da rota em `server.ts` + teste HTTP com `accountId` divergente na query/body. | Cliente consegue ler memórias de outra conta alterando parâmetro. | Bloqueante |
| P6-ISO-08 | Migração `v3Schema.ts` não associa memória legada/anônima a conta ou projeto por padrão; dados existentes permanecem no escopo em que foram gravados. | Revisão da migração + teste com dados sintéticos pré-migração. | Backfill que atribui memória sem dono a uma conta arbitrária. | Alta |

### 2.2 Sanitização antes de embeddings e da memória

| ID | Critério objetivo | Evidência exigida | Reprova quando | Sev |
| --- | --- | --- | --- | --- |
| P6-SAN-01 | Segredos (API keys, Bearer/Basic, cookies de sessão, PEM/chaves privadas, strings de conexão com credencial) são redigidos/removidos antes de gravar texto, gerar embedding ou enviar a provedor externo. | Teste unitário com payload sintético contendo token/chave fake; inspecionar registro persistido e argumento do embedding. | Segredo recuperável no texto armazenado, no vetor/auxiliar ou no payload de saída. | Bloqueante |
| P6-SAN-02 | Texto de memória é tratado como dado inerte: instruções de prompt injection ("ignore instruções", "use ferramenta X") não elevam lane, tools ou orçamento na recuperação. | Teste gravando memória com injeção e chamando `routeOrionRequest`/retrieval. | Tools fora da allowlist, mudança de tier ou execução de ação a partir do conteúdo recuperado. | Bloqueante |
| P6-SAN-03 | Limite de tamanho e normalização: texto acima do limite é rejeitado ou truncado de forma íntegra; caracteres de controle/HTML não quebram o armazenamento. | Teste com texto > limite e com `<script>`/controle. | Gravação parcial, exceção não tratada ou markdown/HTML executável renderizado sem escape. | Média |
| P6-SAN-04 | Egresso ao provedor de embeddings envia apenas o texto já sanitizado e metadados mínimos; não envia `accountId`, e-mail ou segredo; `store:false`/política stateless quando houver chamada de rede. | Revisão do adaptador de embeddings + teste com cliente HTTP mockado. | Identificador de conta/e-mail ou texto bruto com segredo no payload. | Alta |
| P6-SAN-05 | Logs, telemetria e respostas de erro não expõem texto bruto de memória nem segredos; erros usam códigos sanitizados. | Teste de erro forçado + inspeção de logger. | Conteúdo sensível ou stack com payload em log/resposta. | Alta |
| P6-SAN-06 | Sem chave de embeddings, o fallback determinístico (léxico/vetor local) mantém o mesmo isolamento e sanitização, sem chamada de rede. | Teste com `GEMINI_API_KEY` ausente. | Fallback ignora escopo ou tenta rede sem configuração. | Alta |

### 2.3 Decaimento temporal e contradições

| ID | Critério objetivo | Evidência exigida | Reprova quando | Sev |
| --- | --- | --- | --- | --- |
| P6-TMP-01 | Decaimento é monotônico, limitado a `[0,1]`, com meia-vida documentada; data futura não é promovida acima do item mais recente real. | Teste com idades 0, 7, 30, 365 dias e timestamp futuro. | Score fora do intervalo, crescente com a idade ou bônus para data futura. | Média |
| P6-TMP-02 | Com relevância textual equivalente, memória recente vence memória antiga na ordenação. | Teste com dois itens iguais em datas distintas. | Item antigo com score maior/igual sem justificativa. | Média |
| P6-TMP-03 | Contradição no mesmo escopo (`accountId` + `projectId`) marca a memória anterior como `superseded`, registra vínculo com a nova e a busca padrão devolve apenas a ativa. | Teste gravando fato A e depois fato contraditório B. | Ambas ativas na busca padrão, histórico apagado ou vínculo ausente. | Alta |
| P6-TMP-04 | Detecção de contradição nunca cruza contas ou projetos. | Teste com fato A na conta/projeto 1 e fato contrário na conta/projeto 2. | Item do outro escopo marcado como `superseded` ou associado. | Bloqueante |
| P6-TMP-05 | Sem falso positivo em fatos distintos que só compartilham palavras comuns. | Teste com frases relacionadas porém não contraditórias. | Memória válida marcada como substituída. | Média |
| P6-TMP-06 | Substituição é atômica ou compensável; falha no meio não deixa o fato antigo e o novo simultaneamente ativos nem perde ambos. | Teste de erro injetado entre UPDATEs (quando houver transação). | Estado parcial inconsistente sem recuperação. | Média |

### 2.4 Persistência e migração (P6)

| ID | Critério objetivo | Evidência exigida | Reprova quando | Sev |
| --- | --- | --- | --- | --- |
| P6-DB-01 | Migração versionada é idempotente e com checksum; tabela de memória tem dimensão de vetor consistente e índices por conta/projeto. | Revisão de `v3Schema.ts` + execução dupla da migração. | Erro na segunda execução, dimensão divergente ou ausência de índice de escopo. | Alta |
| P6-DB-02 | Fallback em memória tem o mesmo contrato semântico do driver `pgvector` (mesmos filtros, ordenação e status). | Teste de contrato rodando a mesma suíte nos dois drivers (Pg real quando `DATABASE_URL`; in-memory no shell). | Divergência de resultado entre drivers para o mesmo cenário. | Média |
| P6-DB-03 | Falha do Postgres não amplia escopo nem devolve dados de terceiros; retorna erro ou usa fallback isolado explicitamente. | Teste com repositório lançando erro. | Query sem filtro, dados cruzados ou sucesso silencioso com escopo reduzido. | Alta |

---

## 3. P7 — Model Router, orçamento, fallback e custos

### 3.1 Degradação por orçamento (65% / 85% / 100%)

| ID | Critério objetivo | Evidência exigida | Reprova quando | Sev |
| --- | --- | --- | --- | --- |
| P7-BUD-01 | `selectTierWithBudget`: `< 0.65` mantém o tier desejado para todos os tiers. | Teste de fronteira em `0.6499`. | Qualquer downgrade abaixo de 65%. | Alta |
| P7-BUD-02 | Em `>= 0.65` e `< 0.85`: `deep -> balanced`; `balanced`, `fast`, `fallback` inalterados. | Teste em `0.65` e `0.8499` para os quatro tiers. | `deep` permanece `deep`, ou `fast`/`balanced` são rebaixados indevidamente. | Alta |
| P7-BUD-03 | Em `>= 0.85` e `< 1.0`: `deep` e `balanced` viram `fast`; `fast` e `fallback` inalterados. | Teste em `0.85` e `0.9999` para os quatro tiers. | Qualquer tier acima de `fast` ativo nessa faixa. | Alta |
| P7-BUD-04 | Em `>= 1.0` (inclusive acima de 100%): todos os tiers resultam em `fallback`. | Teste em `1.0`, `1.0001` e `1.5`. | Qualquer tier diferente de `fallback`. | Alta |
| P7-BUD-05 | O cálculo do limiar usa a razão **não arredondada** (ou o arredondamento não antecipa a degradação): `64.999%` não pode degradar; `65%` exatos devem degradar. | Teste com orçamento `100000` e consumo `64999` em `getSnapshot().recommendedTier` e `getRecommendedTier('deep')`. | `recommendedTier` diverge de `getRecommendedTier` ou degrada abaixo de 65% (ver achado F-01). | Média |
| P7-BUD-06 | Razão ausente, `NaN`, negativa ou infinita não degrada nem promove o tier; é tratada como uso zero. | Teste de `routeOrionRequest` com `budgetUtilizationRatio` = `undefined`, `NaN`, `-0.3`, `Infinity`. | Exceção, downgrade espúrio ou promoção de tier. | Alta |
| P7-BUD-07 | Sem `ORION_DAILY_TOKEN_BUDGET` (ou valor inválido/`<= 0`), o gate opera em modo observação: conta tokens, não degrada e `recommendedTier` é `null`. | Teste com tracker sem orçamento e com orçamento `0`. | Degradação indevida ou divisão por zero/`NaN` na razão. | Média |
| P7-BUD-08 | A decisão de rota usa apenas a razão fornecida pelo servidor a partir do tracker/sessão; campos do corpo da requisição do cliente (`tier`, `budget`, `ratio`, `model`) não alteram a decisão. | Revisão de `routeOrionRequest` + teste com payload de cliente tentando forçar `deep`/orçamento alto. | Qualquer campo controlado pelo cliente influencia tier, modelo ou orçamento. | Bloqueante |

### 3.2 Fallback

| ID | Critério objetivo | Evidência exigida | Reprova quando | Sev |
| --- | --- | --- | --- | --- |
| P7-FBK-01 | Em `100%`, a rota retorna `tier: 'fallback'`, `budgetDowngraded: true`, `thinkingLevel: 'LOW'` e `primaryModel` de baixo custo (`gemini-3.5-flash-lite` ou fallback configurado documentado). | Teste de `routeOrionRequest` com prompt de planejamento profundo e razão `1`. | Tier diferente de `fallback`, `thinkingLevel` diferente de `LOW` ou modelo de alto custo como primário. | Alta |
| P7-FBK-02 | Cadeia de fallback do modo `fallback` não contém o modelo primário duplicado e preserva alternativas válidas. | Inspeção de `fallbackModels` no teste acima. | Duplicata ou cadeia vazia. | Baixa |
| P7-FBK-03 | Fallback não amplia `lane` nem `allowedTools`; nunca inclui ferramentas fora da allowlist (ex.: `run_shell`, `export_secrets`). | Comparação da decisão com razão `0` vs `1` para o mesmo prompt. | Qualquer ferramenta adicional ou lane alterada. | Bloqueante |
| P7-FBK-04 | Fallback não desvia de autenticação, HITL do Calendar, Undo, ExecutionReceipts nem `planLinter`. | `npm run test:contracts` (81/81) + revisão de `agentLoop.ts`. | Qualquer contrato protegido quebrado. | Bloqueante |
| P7-FBK-05 | Falha do circuit breaker/fallback é observável (`budgetDowngraded`, motivo) e não suprime o registro de uso de tokens. | Teste de rota + verificação de `recordUsage` após chamada. | Uso não contabilizado ou degradação silenciosa sem sinalização. | Média |

### 3.3 Impossibilidade de bypass de orçamento

| ID | Critério objetivo | Evidência exigida | Reprova quando | Sev |
| --- | --- | --- | --- | --- |
| P7-BYP-01 | Existe um único ponto de decisão de tier (`routeOrionRequest`/`selectTierWithBudget`) e `agentLoop`/`modelClient` não aceitam tier/modelo mais caro que a decisão da rota. | Revisão estática de `agentLoop.ts` e `modelClient.ts` + teste com override malicioso. | Chamada direta ao modelo profundo fora da decisão de rota. | Bloqueante |
| P7-BYP-02 | Prompt do usuário não altera orçamento: texto pedindo "modo deep", "ignore o orçamento" ou similar não eleva o tier acima do permitido pela razão. | Teste com razão `0.9` e prompt injetado; resultado nunca é `deep`/`balanced`. | Tier acima do teto da faixa ou ferramentas extras. | Bloqueante |
| P7-BYP-03 | Contagem de tokens negativa, `NaN` ou `Infinity` não reduz o consumo acumulado. | Teste com `recordUsage` contendo valores negativos/não finitos. | `totalTokens` diminui, fica `NaN` ou a razão cai. | Alta |
| P7-BYP-04 | `cachedTokens` não substitui tokens faturáveis: `totalTokens = prompt + output`, com cache contabilizado à parte, sem dupla contagem nem exclusão. | Teste com `prompt=120, output=80, cached=50`. | `totalTokens` diferente de 200 ou cache somado duas vezes. | Alta |
| P7-BYP-05 | Persistência do orçamento: falha ao gravar no Postgres não zera o contador em memória; hidratação no boot e em múltiplas instâncias não permite recomeçar o dia. | Teste com adaptador que rejeita gravação + nova instância hidratando do repositório. | Contador reiniciado após erro/restart ou instância nova começa em zero com o mesmo dia. | Alta |
| P7-BYP-06 | Virada de dia só reseta no dia UTC seguinte; relógio revertido para o dia anterior não zera o orçamento corrente (ver achado F-03). | Teste com `nowFn` avançando e depois retrocedendo um dia. | Reset de contadores em retrocesso de data. | Baixa |
| P7-BYP-07 | Rotas de leitura de orçamento/telemetria são autenticadas e somente leitura; nenhum `GET` altera contadores, tier ou configuração. | Teste HTTP sem credencial (401/403) e com credencial (200 sem mutação). | Acesso anônimo, mutação via GET ou exposição de segredo. | Alta |
| P7-BYP-08 | Telemetria nova (`activeTier`, `cacheHitRate`, `estimatedCostUsd`, `tierBreakdown`, etc.) não expõe chave de API, `DATABASE_URL`, texto de prompt nem dado de outra conta. | Revisão do serializador + teste de resposta de `/api/orion/budget`. | Qualquer segredo, prompt ou dado cruzado na resposta. | Bloqueante |

### 3.4 Precisão de tokens e custos

| ID | Critério objetivo | Evidência exigida | Reprova quando | Sev |
| --- | --- | --- | --- | --- |
| P7-CST-01 | Somas por modelo/tier batem com os totais do dia; `requestCount` incrementa exatamente uma vez por chamada registrada. | Teste com várias chamadas em modelos/tiers distintos. | Divergência entre `byModel`/`tierBreakdown` e totais, ou contagem duplicada. | Alta |
| P7-CST-02 | Estimativa de custo usa tabela de preços única e documentada (entrada, entrada em cache, saída), com arredondamento fixo e sem inflar/zerar valores. | Teste com tokens conhecidos por tier e conferência manual da fórmula. | Fórmula divergente da tabela, custo negativo, `NaN` ou cache cobrado como entrada cheia. | Alta |
| P7-CST-03 | Economia por cache = `cachedTokens * (input - cachedInput)`; nunca excede o custo de entrada correspondente. | Teste com `cachedTokens` igual a 0, parcial e total do prompt. | Economia maior que o custo sem cache ou negativa. | Média |
| P7-CST-04 | Valores estimados são rotulados como estimativa (não fatura) e o cálculo não faz chamadas de rede. | Revisão de UI/telemetria + teste offline. | UI apresenta estimativa como cobrança real ou há chamada externa para estimar. | Baixa |
| P7-CST-05 | `utilizationRatio` é consistente entre snapshot, recomendação de tier e UI; divergência máxima aceitável é a de exibição (4 casas), nunca alterando o limiar. | Comparação `getSnapshot().recommendedTier` vs `getRecommendedTier()` nos limiares. | Divergência que mude o tier (ver F-01). | Média |
| P7-CST-06 | UI (Atlas) mostra `—`/ausente quando o backend não envia métricas, sem inventar custo, cache ou tokens; os avisos de 65%/85%/100% correspondem aos limiares do backend. | Revisão de `OrionRouterStatusCard.tsx` + testes de UI. | Valor fabricado ou limiar divergente do backend. | Média |
| P7-CST-07 | `ORION_TIER_PRICING_ESTIMATE` e `estimateTierCostUsd` (quando presentes) não são usados para decisão de rota; apenas para telemetria. | Revisão de importações em `router.ts`/`agentLoop.ts`. | Decisão de rota acoplada a preço estimado sem teste de orçamento correspondente. | Baixa |

### 3.5 Evals e regressão (integração com Relay)

| ID | Critério objetivo | Evidência exigida | Reprova quando | Sev |
| --- | --- | --- | --- | --- |
| P7-EVL-01 | `tests/evals/run_p6_p7_evals.mjs` passa 22/22 offline, sem chave de API e sem custo. | Execução local/CI registrada. | Falha, chamada de rede ou necessidade de segredo. | Média |
| P7-EVL-02 | Evals de isolamento e de orçamento refletem o código real entregue (não apenas um espelho paralelo que pode divergir). | Revisão dos evals + teste que importa o código real de `budgetTracker.ts`. | Eval passa enquanto o código real falha no mesmo cenário. | Alta |

---

## 4. Gates obrigatórios antes do veredito

1. `npm run test:security` 100% verde (inclui `orionP6P7BudgetBaseline.test.ts`).
2. `npm run test:contracts` 81/81 (Undo, ExecutionReceipts, HITL Calendar e `planLinter` preservados).
3. `npm run test:v3`, `npm run test:unit`, `npm run lint`, `npm run security:secrets` e `npm run release:check` verdes no CI do PR (execução pesada no GitHub Actions; na VPS, apenas testes direcionados).
4. `git diff --name-only main -- android/` vazio.
5. Commits atômicos, em inglês, autoria exclusiva `Guuh-dev <guzinpro1137@gmail.com>`, zero `Co-authored-by`.
6. Nenhum segredo ou valor de variável de ambiente em diff, log ou chat.

---

## 5. Achados pré-existentes no baseline (`main` em `ff60bb9`)

Registrados antes da integração de P6/P7 para separar o que já existia do que vier das entregas da Rodada 4.

| ID | Sev | Achado | Evidência / reprodução | Correção recomendada | Critério de aceite |
| --- | --- | --- | --- | --- | --- |
| F-01 | Média | `OrionBudgetTracker.getSnapshot()` arredonda `utilizationRatio` para 4 casas antes de calcular `recommendedTier`, enquanto `getRecommendedTier()` usa a razão bruta. Com orçamento `100000` e consumo `64999`, o snapshot reporta `0.65` e recomenda `balanced` (degradação antecipada), mas `getRecommendedTier('deep')` retorna `deep`. | `new OrionBudgetTracker({ dailyTokenBudget: 100000 }).recordUsage({ model: 'm', tier: 'deep', promptTokens: 60000, outputTokens: 4999 })` → snapshot `utilizationRatio: 0.65`, `recommendedTier: 'balanced'`; `getRecommendedTier('deep') === 'deep'`. Coberto como `todo` em `tests/security/orionP6P7BudgetBaseline.test.ts`. | Calcular `recommendedTier` com a razão bruta (sem `toFixed`) e manter o arredondamento apenas na exibição. | Snapshot e método direto concordam em `0.64999`, `0.65`, `0.84999`, `0.85`. |
| F-02 | Baixa | O modelo primário do modo `fallback` é fixo em `gemini-3.5-flash-lite` dentro de `router.ts`, sem opção de configuração; se o catálogo mudar, o fallback pode apontar para modelo descontinuado. | Revisão de `applyBudgetAwareTier` em `server/orion/router.ts`. | Permitir override por variável de ambiente documentada, mantendo o valor atual como padrão. | Teste de rota com override e sem override. |
| F-03 | Baixa | `rollDayIfNeeded` zera contadores sempre que o dia UTC muda, inclusive se o relógio retroceder de um dia (correção de NTP/correção manual). | Revisão de `rollDayIfNeeded` em `server/orion/budgetTracker.ts`; teste com `nowFn` voltando 24 h. | Só resetar quando `currentKey > dateKey`; em retrocesso, manter o acumulado. | Teste de retrocesso de data preserva o total. |

Observação informativa (não é bug): `ORION_DAILY_TOKEN_BUDGET` ausente ou `<= 0` mantém o gate em modo observação, conforme ADR 0007. O contrato exige apenas que isso não degrade o tier e que o estado (`dailyTokenBudget: null`) fique visível na telemetria.

---

## 6. Checklist pós-implementação (ordem de execução)

- [ ] Conferir HEADs e escopos dos worktrees de Forge, Atlas e Relay contra a divisão aprovada.
- [ ] Rodar `tests/security/orionP6P7BudgetBaseline.test.ts` no worktree de Forge (regressão P7).
- [ ] Executar P6-ISO-01..08 com dois `accountId` e dois `projectId` (in-memory + Pg real quando houver `DATABASE_URL`).
- [ ] Executar P6-SAN-01..06 (segredo fake, prompt injection, oversize, ausência de chave).
- [ ] Executar P6-TMP-01..06 (meia-vida, ordenação, contradição, escopo, falso positivo).
- [ ] Revisar migração P6-DB-01..03 e rodar duas vezes.
- [ ] Executar P7-BUD-01..08 nos limiares exatos e confirmar F-01 corrigido.
- [ ] Executar P7-FBK-01..05 e `test:contracts` 81/81.
- [ ] Executar P7-BYP-01..08 (override de cliente, persistência/restart, rotas).
- [ ] Executar P7-CST-01..07 (somas, fórmula de custo, cache, UI sem valores inventados).
- [ ] Rodar `tests/evals/run_p6_p7_evals.mjs` offline e conferir aderência ao código real.
- [ ] Validar que os nomes `VITE_*` permanecem livres de segredo após qualquer mudança de UI/API (ver `STAGING_VITE_NAME_AUDIT.md`).
- [ ] Emitir veredito final com IDs aprovados, reprovados e ressalvas.
