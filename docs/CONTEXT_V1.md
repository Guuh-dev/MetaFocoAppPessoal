# META — Contexto completo e próximos passos (handoff)

> Atualizado em 2026-12-13 (`META_WEB_VERSION = 2.4.8` / `META_APP_VERSION = 2.0.0`). Leia este arquivo inteiro antes de mexer em qualquer coisa.
> Idioma com o usuário: **português (pt-BR)**, respostas concisas. Usuário: Gustavo (GitHub `Guuh-dev`).

## 1. O projeto

**META** é um app pessoal de produtividade gamificada (missões, hábitos, foco, XP/moedas/ranks, revisão de domingo, assistente de IA "Orion", sincronização com Google Calendar/Gmail, WhatsApp e Servidor MCP remoto).
Repo: `Guuh-dev/MetaFocoAppPessoal` (privado). Stack: React + Vite + TypeScript + Tailwind, backend Express (`server.ts`, `serverIntegrations.ts`, `server/orion/`, `server/mcp/`), Firebase (Auth/Firestore), Gemini (IA), Capacitor 8 + Android nativo Kotlin.

## 2. Histórico recente (marcos)

- **v2.4.8 (`2026-12-13` — Sliding Pill BottomNav + Boot 401 & Empty-State Fixes, OTA-only):**
  - **Sliding Pill Bottom Bar (`BottomNav.tsx`, `MotionPrimitives.tsx`, `tabNavigationHelpers.ts`, `index.css`):** Capsule flutuante icon-only com tokens `--nav-dock-*` nos 4 temas, springs assimétricos por borda (`SLIDING_PILL_LEADING_SPRING` / `SLIDING_PILL_TRAILING_SPRING`), `ResizeObserver` seguro por refs (`[hidden]` apenas), micro-pop no ícone ativo, transição direcional entre abas (240ms + fade), `prefers-reduced-motion` e safe-area mobile.
  - **Boot sem 401 & Empty States acionáveis (`apiClient.ts`, `App.tsx`, `ChatView.tsx`, `HomeView.tsx`, `RpgShopView.tsx`):** `canAutoAccessProtectedBackend()` + `resetProtectedBackendAuthCache()` evitam chamadas passivas `401` no boot/chat quando `META_API_KEY` está ativa sem chave local; botões `+ Criar hábito` e `+ Criar recompensa` nos estados vazios.
  - **Zero mudanças em `android/`:** `META_APP_VERSION` permanece congelada em `2.0.0` e `META_WEB_VERSION` sobe para `2.4.8`.
- **v2.4.7 (`2026-12-11` — Remote MCP Server + Aba MCP HITL, OTA-only):**
  - **Servidor MCP Remoto (`/mcp`):** Protocolo MCP Streamable HTTP (`2025-03-26`, JSON-RPC 2.0 + SSE + `Mcp-Session-Id`), autenticação Bearer com hash SHA-256 (`server/mcp/tokenService.ts`), 20 tools e 6 resources (`meta://today`, `meta://week`, `meta://rpg`, `meta://calendar/upcoming`, `meta://memories`, `meta://receipts/recent`) reutilizando `timeEngine`, `planLinter`, `conflictDetector` e `ExecutionLedger`.
  - **Segurança HITL & Permissões (`server/mcp/`):** Políticas configuráveis por domínio (`allow` | `ask` | `deny`), fila de aprovações com preview/diff e expiração automática (30 min), e histórico de auditoria com Undo reversível.
  - **Aba MCP no App (`src/components/McpView.tsx`, `src/services/mcpService.ts`):** Acessível pela barra lateral do Orion, Configurações e banner ao vivo de pendências; gera/revoga tokens (segredo exibido 1x + snippet pronto para Muse AI), aprova/recusa ações HITL com diff, edita permissões por domínio, desfaz chamadas e sincroniza o estado bidirecionalmente via `/api/mcp/sync`.
  - **Zero mudanças em `android/`:** `META_APP_VERSION` permanece congelada em `2.0.0` e `META_WEB_VERSION` sobe para `2.4.7`.
- **v2.4.6 (`2026-12-10` — Orion Intelligence Mini-Update):** Engenharia de contexto, memória persistente (`save_user_memory`), edição nativa `update_meta_items`, detecção de conflitos META ↔ Calendar (`conflictDetector.ts`), feedback estruturado auto-corretivo (`toolFeedback.ts`) e 11 evals automatizadas.
- **v1.0.0:** App Android nativo `app.metafoco.android` (Capacitor + Kotlin, widget, notificações nativas, OTA e APK) e suíte de 9 workflows GitHub Actions integrados na `main`.
- **v1.0.1 – v1.0.13:** Sessão OAuth nativa do Google com bridge no servidor, leitura de múltiplos calendários ±30 dias, sincronização Google Calendar, scroll de teclado Android, notificações nativas e símbolos/lembretes por missão.
- **v1.5.0 (`2026-12-06`, atual — Orion Core v2):**
  - **Contrato de Verdade & Bloqueio de Chips Falsos:** `enforceOrionResponseTruthContract` + validação estrita em `normalizeRawAppOperation` (`editar_missoes` / `excluir_*` / `concluir_*`) e bloqueio de chips falsos (`"Confirmar..."`, `"Aprovar..."`, `"Permitir..."`) em `sanitizeQuickReplies` e no pós-processamento de `/api/ai/chat`.
  - **Matriz Execução Imediata vs. Pop-up:** Operações **não destrutivas** do App META executam imediatamente com `OrionInlineActionCard` rico (mostrando símbolos `✦`/`☾`/etc., horários e antecedência); ações **destrutivas** do META e ações de escrita no **Google Calendar / Gmail / WhatsApp** abrem `OrionPermissionModal`.
  - **Memória Real (Curto + Longo Prazo):** `buildConversationTurnSummary` injeta `[CONTEXTO DE AÇÕES DO TURNO]` no histórico para resolver anáforas (`"Crie pra mim isso por favor"`, `"Faz isso"`), `extractImplicitUserMemories` captura preferências/rotinas duráveis automaticamente e `ProfileSettingsModal` exibe o gerenciador discreto **Memória do Orion**.
  - **Snapshot de Notificações & UI:** `aiService.ts` / `server.ts` serializam `notificationEnabled`, `notificationSymbol`, `notificationLeadMinutes`, `notificationNote` por missão, e `ChatView` ganha fade superior sem `backdrop-blur` nos botões flutuantes.
- **v1.5.1 (`2026-12-06` — Correções do Orion):**
  - **Datas e títulos anafóricos:** o resumo enviado ao servidor inclui data e horário das missões estruturadas; confirmações como "Cria isso pra mim" preservam a data explícita da solicitação/proposta, e sufixos de duração, atributo, XP e moedas (mesmo incompletos) são removidos do título.
  - **Espelhamento Calendar:** intenção explícita para enviar missões citadas/recém-criadas transforma também payloads legados `adicionar_missoes` em ação Calendar em lote, abre `OrionPermissionModal` e o Contrato de Verdade só reconhece uma permissão Calendar realmente enfileirada.
  - **Scroll e memória:** a conversa alcança o limite real do container após renderizações enquanto o usuário permanece no fundo, sem roubar a rolagem manual; frases imperativas como "Anota aí que..." são removidas das memórias salvas.
- **v1.5.2 (`2026-12-06` — Sugestões e scroll do Orion):**
  - **Sugestões limpas:** a linha não clicável "Adicionar ao App META" é removida no cliente e no servidor; quando apenas sugere missões, Orion pergunta naturalmente se a pessoa quer adicioná-las à grade.
  - **Auto-scroll:** o chat detecta o elemento rolável real, fixa o documento no fundo após montar, enviar mensagens e renderizar conteúdo, e preserva a leitura manual do histórico.
- **v1.6.0 (`2026-12-06` — Orion Action Engine & Truth Contract):**
  - **Ações em lote por escopo:** comandos destrutivos por data, weekday ou semana resolvem missões META por IDs/títulos reais e eventos Google editáveis; quando ambas as plataformas têm itens, o modal de Calendar é enfileirado após a confirmação META.
  - **Extração determinística e verdade:** servidor e cliente recuperam intenções estruturadas; o contrato final verifica ações aplicadas e a fila real de modais, removendo alegações falsas e informando quando o escopo não contém itens.
  - **Contexto multi-turno:** os últimos seis turnos preservam sugestões/criações estruturadas, data-alvo e plataforma para edição, conclusão e espelhamento anafóricos.
- **v1.6.1 (`2026-12-06` — Timeout & Fallback OTA):**
  - `fetchOtaManifest` aplica timeout explícito de 10s (`AbortController` no proxy/fallback e `Promise.race` no plugin nativo `MetaOta.fetchManifest`) com mensagens claras para timeout/404, e `ProfileSettingsModal` garante `try/finally` + feedback claro quando já está atualizado.
- **v1.6.2 (`2026-12-06` — Anáfora Multi-turno, Contrato de Verdade & Edição Múltipla):**
  - `resolveAnaphoricMissionOperations` prioriza `lastSuggestedItems` da última resposta do assistente sobre histórico antigo; `enforceOrionResponseTruthContract` substitui placeholders de erro do servidor quando o cliente aplicou ações ou enfileirou modais; `resolveAppOperationsWithFallback` mapeia múltiplos horários posicionalmente (`16h e 17h`) e `resolveCalendarActionWithFallback` reconcilia horários atualizados de `stateMissions`.
- **v1.7.0 (`2026-12-06` — Orion Research Engine & Advisory Intent Separation):**
  - Separação de intenção em 3 modos (`ADVISORY_SUGGESTION`, `READ_QUERY`, `MUTATION_ACTION`) via `classifyOrionIntent` no cliente e servidor, impedindo que respostas de consultoria/estudo sejam sobrescritas pelo Contrato de Verdade e extraindo `lastSuggestedItems` estruturados (`extractSuggestedMissionsFromReply`) para criação anafórica imediata.
  - Pesquisa web reativada e curada (`shouldTriggerOrionWebSearch`, `buildOrionSearchQueries`, fontes oficiais + DDG + Wikipedia PT/EN) com treinamento pedagógico no system prompt de `server.ts`.
- **v1.8.0 (`2026-12-06` — DevOps Automation, Orion UX Polish, OTA Hardening & Edge-Case Resilience):**
  - **DevOps & Governança:** `.github/workflows/render-deploy.yml` dispara o deploy automático no Render quando `RENDER_DEPLOY_HOOK_URL` está configurado nos GitHub Secrets (com aviso não bloqueante se ausente); adicionados `.github/PULL_REQUEST_TEMPLATE.md` e `.github/ISSUE_TEMPLATE/{bug_report,feature_request,config}.yml`.
  - **OTA & Chat UX:** `fetchOtaManifest` faz 1 retry com backoff curto (1.5s) para falhas transitórias; `ProfileSettingsModal` exibe o horário da última verificação OTA (`meta_ota_last_check_v1`) e botão **"Forçar verificação agora"**; `ChatView` mostra `"Pesquisando fontes na web..."` durante turnos de pesquisa e botão **"Desfazer"** em 1 toque (`buildUndoAppOperations`) nos cards aplicados do META.
  - **Resiliência:** comandos compostos criar+espelhar, exclusão parcial por atributo (`"Apaga só as missões de estudo de amanhã"`) e fallback offline/timeout gracioso em `runFreeWebSearchWithStatus` (`webSearchUnavailable`).
- **v1.9.0 (`2026-12-06` — Smart Title Normalization, Full Undo Calendar Sync, Chat UX Polish & Backend Hardening):**
  - **Orion & Undo Sync:** `cleanMissionTitle` capitaliza títulos extraídos; duração padrão respeita preferência de 50 min da memória; botão **"Desfazer"** em cards espelhados enfileira remoção reversa no Google Calendar (`buildCalendarReverseDeleteAction`); copy refinada para ações compostas e parciais.
  - **UX & A11y:** botão flutuante `↓` no `ChatView` quando rolado para cima, trava `sendingLockRef` + `Ctrl/Cmd+Enter`, latência em ms no teste `/api/health`, CTA **"Planejar com Orion"** em dias vazios no `WeekView` e `aria-label` / `focus-visible`.
  - **Backend & Docs:** `X-Request-Id` / `X-Response-Time-Ms`, validação JSON 400 em `/api/ai/*`, diagnóstico seguro no boot, e documentação completa (`SECURITY.md`, `CONTRIBUTING.md`, `CHANGELOG.md`).
- **v1.9.1 (`2026-12-07` — Theme Persistence, Multi-Intent Overdue, Canonical Date Guard & Scroll Button):**
  - **Tema & Sidebar:** `resolveToggledThemeVariant` preserva a variante escura/clara escolhida (`Carvão & Terracota` ↔ `Terracota & Areia`) e `ChatSidebarDrawer` exibe o estado real (`Modo escuro` / `Modo claro` + badge `Ativo`).
  - **Orion & Scroll:** exclusão de atrasadas (`date < today && !completed`) combinada a planejamento sem overwrite falso no Truth Contract; `enforceCanonicalTodayDateInProse` impede alucinação de data em `"hoje"`; botão `↓` vinculado ao container rolável real (`> 180px`).
- **v2.0.0 (`2026-12-07` — Orion Core v3, Floating Scroll Fix & Smooth Permission Modal Transitions):**
  - **Orion Core v3 (Agentic Multi-Intent Engine):** decomposição explícita de sub-intenções (`decomposeOrionSubIntents`), verificador de cobertura (`verifyOrionIntentCoverage`), loop silencioso de reparo de 1 passagem no backend (`server.ts`), síntese paralela determinística no cliente (`synthesizeMissingMultiIntentCreates`: exclusão de atrasadas + bloco de foco com notificação/símbolo + hidratação sem conflito) e Contrato de Verdade granular baseado no ledger (`ledgerOperations`).
  - **Chat Scroll-to-Bottom Fix:** botão `↓` movido para posicionamento puramente flutuante (`absolute bottom-full`, 0px de barra sólida) com `forceScrollToBottomNow` (`scrollIntoView` + fallback direto de `scrollTop` para Android WebView).
  - **OrionPermissionModal Smooth Transitions:** transições sequenciais com `AnimatePresence mode="wait"` mantendo o backdrop estável, curvas `[0.22, 1, 0.36, 1]` e indicador de progresso (`Etapa X de Y`) para filas com múltiplos pop-ups.
  - **Estabilização v2.0.0:** pesquisa web limpa o ruído conversacional, usa a mesma query limpa no trace e na busca, retorna curadoria oficial imediatamente, limita DDG/Wikipedia a 1,5s e mantém cache de 15 min; sugestões consultivas de planejamento não acionam reparo de mutações nem são sobrescritas pelo Truth Contract.
  - **Ações compostas e rolagem:** exclusões são avaliadas antes das criações usando o estado pré-turno; cards aplicados mostram o resumo real e não confundem itens novos com exclusões. O botão `↓` usa o mesmo container observado/rolado e força a chegada ao fim absoluto em um toque.
  - **Calendar e permissões compostas:** limpeza diária META combinada a novas missões inclui exclusões dos eventos editáveis daquela data antes das criações no mesmo modal do Google Calendar; o toast intermediário do META é suprimido quando outra etapa de permissão vai abrir.
  - **OTA da mesma versão:** atualização é identificada pelo `bundleId` (que inclui hash da compilação) quando o semver permanece `2.0.0`; `META_WEB_VERSION` e `META_APP_VERSION` permanecem `2.0.0`.
  - **Release nativa Android:** o APK v2.0.0 usa `versionCode = 2`; o workflow `release.yml` publica `META-v2.0.0.apk` no GitHub Releases após a tag `v2.0.0` ou despacho manual em `main`.
- **v2.1.0 (`2026-12-07` — Orion Intelligence Upgrade, OTA-only):**
  - **Cascata Tavily/Exa + Conector GitHub:** `runFreeWebSearchWithStatus` usa `TAVILY_API_KEY` e `EXA_API_KEY` em paralelo (`<= 2.5s`) com cache de 15 min e fallback para docs oficiais/DDG/Wikipedia; `fetchGitHubPortfolioSummary` injeta os repositórios reais recentes de `GITHUB_USERNAME` (`Guuh-dev`) com cache de 15 min e timeout `<= 1.2s`.
  - **Model Router + Thinking (`gemini-4-hydrogen`):** `selectOrionModelRoute` e `resolveOrionModelCandidates` direcionam CRUD rápido para `ORION_FAST_MODEL` (`gemini-3.6-flash`) e consultoria/pesquisa/janelas para `ORION_THINKING_MODEL` (`gemini-4-hydrogen` com `ThinkingLevel.LOW` + fallback automático para `gemini-3.6-flash` / `gemini-3.5-flash-lite` / `gemini-3.1-flash-lite`).
  - **Time-Slot Solver (`src/utils/timeSlotSolver.ts`):** `buildAvailableTimeSlots` fatia janelas explícitas (incluindo virada de meia-noite como `22:33 -> 02:00`) em blocos contínuos 50/10 sem lacunas, subtraindo missões e eventos do Calendar.
  - **Memória em 3 Camadas + Rubrica Anti-Clichê + Selo de Cartão Fantasma:** `OrionMemory.layer` (`semantic` | `episodic` | `procedural`) retrocompatível via `formatMemoriesByLayer`, rubrica anti-clichê no system prompt (repositórios GitHub como contexto secundário anti-repetição exigindo `>= 2` ideias novas ancoradas na web) e remoção determinística de referências a *"cartão abaixo"* / *"alertas visuais"* / *"já organizei ... no app META"* / `"(Aplicada no META)"` quando `appliedActions` e `queuedModals` estão vazios.
  - **Estabilização Estrutural v2.1.0 (versão congelada em `2.1.0` via novo `bundleId`):** validação real de modelos contra `/v1beta/models` (cache 30 min) com fallback `gemini-2.5-pro`/`gemini-2.5-flash`, rota `fast` com `thinkingBudget: 0`, `ThinkingLevel.MEDIUM` em consultoria e telemetria real (`Modelo · ms · Busca`) no Trace; separação ferramenta-de-trabalho vs. assunto do produto na Tavily/Exa + rubrica anti-boilerplate; poda dinâmica de `responseSchema` por intenção (`proposedBlocks` antes de `resposta` em turnos consultivos) + poda de contexto irrelevante + extração concreta `extractProposedBlocksFromScheduleProse` (zero vazamento de `"Bloco de foco 1"`, categoria `Projetos`/`Saúde`); rollover de madrugada em pausas (`slot.breakAfter.date`) e herança estrita de `mission.date` no Google Calendar; remoção de afirmações na voz passiva (`"Todas as missões já foram adicionadas..."`) na bolha e no `Resumo` + `sanitizeUnbalancedMarkdownBold`.

## 3. Estado do repositório

- Branch padrão de integração: **`main`**. Não trabalhe diretamente nela.
- **GitHub Flow Padrão (Issue → Branch → PR → Merge → Delete Branch):** antes de qualquer bugfix, melhoria ou feature, atualize a `main` com `git fetch --all` e `git pull --ff-only`; abra uma Issue com escopo e labels adequadas; crie uma branch dedicada `fix/...`, `feat/...` ou `chore/...`; faça commits Conventional Commits organizados; abra um PR para `main` vinculando a Issue (`Closes #<numero>`); aguarde todos os checks obrigatórios passarem antes de fazer merge; após o merge, exclua a branch local e remotamente. Nunca commite diretamente em `main`. PRs criados por agentes devem ser integrados por `Guuh-dev` usando **Squash and Merge** (ou **Rebase and Merge** quando solicitado para preservar commits atômicos) em `main`, para preservar a autoria exclusiva de `Guuh-dev` no commit integrado. **Todo artefato do GitHub — Issues, nomes de branches, mensagens de commit, títulos e descrições de PR e labels — deve estar estritamente em inglês. Todos os commits e PRs futuros devem ser de autoria exclusiva de `Guuh-dev`; commits nunca devem incluir trailers `Co-authored-by: Copilot`, e `Guuh-dev` deve ser o único autor e committer.**
- **Regra de validação e OTA:** rode os checks aplicáveis, atualize este documento e publique OTA apenas depois do merge em `main`. **Sempre que houver alteração em arquivos web/frontend (`src/`), publique a nova versão no canal `ota-production` (`gh workflow run ota-production.yml --ref main -f confirm=PRODUCTION`) após o merge.**
- **Deploy Automático Render:** configure o secret `RENDER_DEPLOY_HOOK_URL` em **Settings → Secrets and variables → Actions** para que `.github/workflows/render-deploy.yml` dispare o deploy do backend automaticamente ao alterar `server.ts` ou `serverIntegrations.ts` na `main`.
- Versões atuais: `package.json` `version = "2.0.0"`, `META_APP_VERSION = '2.0.0'`, `META_WEB_VERSION = '2.1.0'` em `src/constants/release.ts`; `android/app/build.gradle` usa `versionCode = 2`. Alterações web OTA não incrementam a versão nativa.

### Arquivos principais
| Área | Arquivos |
|---|---|
| Backend prod | `server.ts` (auth `/api/*` via `META_API_KEY`, CORS, proxy OTA `/api/ota/manifest|bundle`, `/api/ai/plan` e `/api/ai/chat` + schema `operacoesApp`), `serverIntegrations.ts` (`WA_AUTH_DIR`), `Dockerfile`, `docker-compose.yml` |
| Orion & Agenda | `src/utils/orionAppActions.ts`, `src/utils/orionMemoryHelpers.ts`, `src/utils/calendarHelpers.ts`, `src/utils/textHelpers.ts`, `src/services/aiService.ts`, `src/services/googleCalendarService.ts`, `src/components/ChatView.tsx`, `src/components/ChatActionCards.tsx`, `src/components/OrionPermissionModal.tsx` |
| Cliente API & App | `src/App.tsx`, `src/services/apiClient.ts`, `src/constants/release.ts`, `src/types/meta.ts` |
| Android & Nativo | `android/` (Capacitor 8.6.3, AGP 8.13, Gradle 8.14.3, Kotlin 2.0.21, minSdk 24, compile/target 36, JDK 21), `MainActivity.kt`, `MetaNativePlugin.kt`, `MetaWidgetProvider.kt`, `MetaOtaPlugin.kt`, `OtaBootGuard.kt`, `OtaSemver`, `src/services/{nativeBridge,widgetSync,nativeNotifications,otaService}.ts` |
| OTA & CI scripts | `scripts/{build-ota-bundle,rollback-ota-manifest,verify-v1-baseline,native-change-classifier,detect-native-changes,scan-secrets,release-check,check-model-prices}.mjs`, `scripts/{verify-native-widget,post-build-check}.sh` |
| Testes | `src/utils/*.test.ts`, `tests/security/*.test.ts`, `tests/e2e/v1/{helpers,tier1_features,tier2_boundaries}.test.ts`, Kotlin `android/app/src/test/.../MetaNativePluginTest.kt` |

## 4. Contratos e decisões técnicas (resumo)

- **IDs de notificação:** missões `100_000 + hash % 98_900` (100_000–198_999), foco `200_001`, revisão de domingo `300_001`. Canais: `meta_missions` (importance 4), `meta_focus` (4), `meta_sunday_review` (3). `allowWhileIdle: true`.
- **Deep links:** `metafoco://focus[?missionId=]`, `metafoco://home`, `metafoco://insights?section=sunday-review`; OAuth: `app.metafoco.android://auth/callback`.
- **Widget snapshot** (`WidgetSnapshot`): `updatedAt, theme(dark|light), accent/background/surface/text/mutedTextColor, weeklyPercent, completed/totalMissions, overdueCount, level, rank, coins, focusActive, focusLabel?, upcomingMissions[≤3: id,title,time?,overdue,priority?]`. Atrasadas primeiro. Prefs: `meta_widget_prefs` / chave `snapshot`.
- **OTA manifest** (`schemaVersion 1`): `appVersion` acompanha `META_WEB_VERSION` de `src/constants/release.ts`; `minNativeVersion` continua `1.0.0` para preservar compatibilidade com instalações anteriores. Campos: `channel(production|preview), appVersion, minNativeVersion, bundleId, commitSha, message, assetName (^meta-ota-[a-z0-9._-]+\.zip$), downloadUrl, sha256, sizeBytes, publishedAt, previousBundleId, history[≤10]`. Bundle ≤ 25 MB; **remover** `aistudio/`, `sw.js`, `workbox-*`, `*.map`, `.env*`. Release GitHub `ota-<channel>` guarda `ota-manifest.json` + zip.
- **Service Worker desativado no nativo** (`main.tsx` desregistra SW e caches workbox).
- **Cores de tema** (`themeHelpers.ts`): obsidian `#111312`, sage `#FAF8F5`, claude `#141413`, terracotta `#FAF4EC` (escuros = obsidian/claude).
- **Nunca** colocar API key do backend dentro do `AppState`/Firestore. Guardar só em storage de conexão (`meta_server_connection_v1`).
- Overlays/modais **sem backdrop-blur**. Preservar comentários existentes. Manter `app.post('/api/ai/plan'` **antes** de `app.post('/api/ai/chat'` em `server.ts`.
- Em testes, **nunca usar porta 3000**; usar ≥ 4300 e `WA_AUTH_DIR` temporário.
- **Contratos do Orion (`v1.0.8`):**
  - **Zero raspagem de prosa:** jamais inferir missões/hábitos/eventos a partir de bullets Markdown na `resposta`. Somente payloads JSON (`operacoesApp`, `acao`, `missoesParaAdicionar`) e intenções determinísticas criam ou alteram itens.
  - **Idempotência de agenda:** chave `buildScheduleDedupKey({ date, title, startTime, allDay })` normaliza `[META]`, emojis, acentos, caixa e `HH:MM`; em criação repetida, atualiza in-place em vez de duplicar.
  - **Exclusão/Substituição segura:** pedidos puros de exclusão/duplicados descartam criações espúrias e preservam 1 cópia única (`deduplicar_missoes` / `eventosGoogleParaExcluir`); `excluir_missoes` com `ids` usa correspondência estrita por ID; no Google Calendar executa `deleteList` → `editList` → `createList` e remove vínculo `googleEventId` nas missões sem apagar blocos mantidos no META; sempre exibir rótulo `Excluir` no card/modal para remoções.

## 5. CI/CD, Deploy e Release

- Lockfile é `bun.lock` ⇒ `bun install --frozen-lockfile`. Gate local completo:
  `npm run lint && npm run lint:rules && npm run test:unit && npm run test:security && npm run test:contracts && npm run build:prod && npm run verify && bash scripts/post-build-check.sh dist`.
- Classificação de deploy (`scripts/native-change-classifier.mjs`):
  - Alterou `server.ts` / `serverIntegrations.ts` → **redeploy do backend no Render**.
  - Alterou `src/` (web/UI/lógica) → incrementar `META_WEB_VERSION` e rodar **`ota-production.yml`** (canal `production`, confirmação `PRODUCTION`).
  - Alterou `android/` → build de **novo APK** (`android-build.yml` / tag `release.yml`).
- **Release APK oficial v2.0.0:** após o merge do PR, crie e envie a tag anotada `v2.0.0` apontando para `main`; `.github/workflows/release.yml` também aceita despacho manual em `main` com `release_tag=v2.0.0`. Os quatro secrets Android de assinatura são obrigatórios; `GOOGLE_SERVICES_JSON_BASE64` é opcional. O workflow publica APK assinado e baseline OTA em `ota-production`.

## 6. Ambiente de desenvolvimento

- VM Linux: OpenJDK 21, `ANDROID_HOME=/opt/android-sdk`, Node 22, Bun, Docker, `gh` autenticado. **Usar `android/gradlew`**.
- Nunca commitar: `.env`, `.agents/`, `.whatsapp-auth/`, `dev-dist/`, `META.zip`, keystores, `local.properties`.
- Não burlar CAPTCHAs/controles de acesso; se o plugin GitHub falhar a autenticação, pedir reconexão ao usuário.

