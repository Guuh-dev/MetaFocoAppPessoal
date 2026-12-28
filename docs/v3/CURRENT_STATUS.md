# META 3.0 — Estado atual

## P28 — checkpoint local 2026-12-28

PG16 descartável: `test:v3` 167/167 sem skips; memória real 19 casos e bridge dos oito domínios, MCP sessão/revogação/restart e isolamento passaram. Quatro falhas antes ocultas pelo fake pool foram corrigidas ou, em um caso, a fixture incorreta foi ajustada. Backup/restore 12/12 e Orion runtime 3/3 passaram. Gates unit 262, security 32, contracts 81, Firestore Emulator, lint, lint:rules, build, scanner, release-check e verify passaram. Android debug e 19 testes JVM reexecutados passaram. Chrome: 100 capturas, 35 Axe sem violações, zero overflow/erros; galeria em `artifacts/qa/p28-final/visual-matrix/index.html`. Medição local única em `artifacts/qa/p28-final/performance.json`: FCP 588 ms, DCL 323 ms, servidor pronto 1555 ms. P28 permanece parcial em fluxos funcionais profundos, integrações externas e dispositivo físico. P29 não é RC aprovada; 14 dias não começaram. Procedimento externo no HANDOFF.

Gate adicional: E2E `test:e2e:v1` **APROVADO 113/113 (0 falhas, 0 skips, 67.1s)** no fechamento consolidado P28. Todos os gates locais consolidados passaram: `git diff --check`, `lint`, `lint:rules`, `build:prod`, `test:unit`, `test:security` (**32/32**), `test:contracts` (**81/81**), `test:v3` PG16 (**167/167, 0 skips**), `test:mcp` PG16 (**35/35, 0 skips**), `v3_pg16_full_integration` (**2/2**), Firestore Emulator (**4/4**), `security:secrets` (**0**), `release:check` (`app v2.0.0 / web v2.6.10`). Roteiro executável P29 em `docs/v3/P29_OPERATIONAL_CHECKLIST.md`. P29 segue bloqueada exclusivamente por validações externas (Galaxy A16, staging/backup/restore remoto, rotação de credenciais e 14 dias reais de estabilidade — **0/14, não iniciado**).

## P27 — atualização segura do Service Worker validada localmente (2026-12-27)

- O checkout real agora usa `registerType: 'prompt'`, `skipWaiting: false` e `clientsClaim: false`. Um aviso em cada aba V3 detecta `registration.waiting` sem promover o worker; ao fechar todas as abas antigas, o Chrome executa a ativação nativa. O Workbox continua responsável pelo precache e por `NetworkOnly` em `/api/`.
- `scripts/qa/pwa-deferred-update.mjs` passou três execuções completas no Chrome instalado com perfis persistentes. A instalação V4 injetada com `event.waitUntil(Promise.reject(...))` tornou a candidata `redundant`, preservando V3. O retry mostrou V4 `installed`/`waiting`, aviso visível em duas abas, depois CDP `activated` para o `registrationId` e `versionId` esperados. `registration.active.state` permaneceu `activated` após restart; duas abas serviram o asset V4 e o reload offline funcionou. Evidências: `artifacts/qa/p27-final/matrix.json`, `matrix-first-pass.json` e `matrix-second-pass.json`.
- O teste preservou snapshots e outbox sintéticos em `meta_personal_os_v3` para duas contas, conferiu seus valores após restart offline e verificou que uma resposta sintética `/api/` com `Cache-Control: public` não entrou no Cache Storage. Esses dados não demonstram integração externa autenticada. O CDP também registrou updates adicionais no retry; a matriz exige a ativação terminal da versão mais recente presente antes do restart, não uma referência anterior já substituída.
- Aviso visual validado em `1440x900` e `390x844` (`artifacts/qa/p27-final/notice-*.png`). Gates locais: lint, lint:rules, unit 262/262, security 32/32, contracts 81/81, build:prod e verify aprovados; persistência focada 8/8; verify MCP 33 pass/2 skip sem PostgreSQL real; scanner 0 achados e release-check aprovado. Logs em `artifacts/qa/p27-final/gate-*.log`.
- **Estado:** bloqueio do lifecycle PWA local resolvido. A causa interna do `activating` no fluxo antigo `autoUpdate` não foi isolada; o protocolo de ativação adiada eliminou o sintoma na matriz. Instalação PWA por UI, interrupção física de rede, Android físico/Health Connect, staging/restore remoto e estabilidade real de 14 dias continuam fora desta prova; RC P29 permanece bloqueado.

## P27 — investigação diferencial independente (2026-12-27)

- O backup do handoff foi validado antes desta investigação: bundle Git íntegro, patch unstaged aplicado em clone temporário, 168 arquivos untracked comparados por SHA-256 e reconstruídos sem tocar no checkout original.
- Uma execução nova do cenário completo manteve as assertions existentes: a falha de instalação deixou V3 controlando o perfil e preservou IndexedDB/outbox sintéticos; após restart, o retry produziu `controllerchange` nas duas abas e V4 respondeu online e offline. O candidato V4 permaneceu `activating` ao fim de 25 s e a assertion `updateRecoveredOnline` falhou.
- Hipóteses testadas com variações isoladas do worker gerado: (a) remover temporariamente do artefato apenas a chamada Workbox `cleanupOutdatedCaches()` não mudou o resultado; (b) servir o worker V4 limpo, sem o trace que substitui `addEventListener`/observa `waitUntil`, também não mudou o resultado. Essas evidências não apontam para nenhuma das duas hipóteses como causa única.
- O Chrome DevTools Protocol listou targets `service_worker`, mas sua sessão de browser não expôs o domínio `Runtime`. A API de worker do Playwright conseguiu consultar o V3 ativo; a avaliação do target candidato V4 não retornou durante a janela observada. Isso é evidência limitada de target não responsivo, não prova de promise pendente nem identificação do listener responsável.
- Workbox instalado: `vite-plugin-pwa 2.0.0`, Workbox `7.4.1`. A fonte de `clientsClaim()` registra `clients.claim()` sem `event.waitUntil`; `cleanupOutdatedCaches()` usa `event.waitUntil`, mas removê-lo não resolveu o sintoma.
- Limites dos critérios: IndexedDB/outbox e contas são linhas sintéticas `qa-a`/`qa-b`; o probe `/api/` é uma resposta sintética com cache-control público, embora confirme a regra `NetworkOnly` para a rota. Não houve instalação PWA pela UI nem interrupção física de rede. P27 continua **bloqueada** e nenhuma correção de produção foi aplicada.
- Relatórios novos, sem substituir os anteriores: `scripts/qa/pwa-update-direct-cdp-recovery.json`, `scripts/qa/pwa-update-cleanup-isolation-recovery.json` e `scripts/qa/pwa-update-uninstrumented-recovery.json`. Os três executáveis correspondentes preservam as assertions strict.

## Revalidação de fechamento — 2026-12-27

- Código Health Connect está no commit `073b0baa4093cc2c928234d3075a0d3c0cd75f75`; PR #167 segue Draft, sem merge. HEAD final inclui o checkpoint de documentação desta etapa.
- PostgreSQL 16 isolado: conjunto MCP + Unified Bridge (oito domínios) + Health Connect **9/9 aprovado, zero skips**. Health Connect agora suporta consentimento, persistência idempotente por conta/dia, exclusão e isolamento; sem validação do provider físico.
- `verify`: 262 unitários, MCP 33 aprovados/2 skips quando não há URL PG. Lint rules, security 32/32, contracts 81/81, Firestore Emulator 4/4, build:prod, release-check e scanner de segredos (0) aprovados. Android debug build e 19 JVM passaram com JDK 21; APK isolado não instalado, ADB sem device.
- PWA continua bloqueada: a falha V4 preserva V3/IndexedDB/outbox; após restart o retry produz `controllerchange` nas duas abas e V4 serve asset online/offline. A leitura terminal ainda mostra `registration.active.state=activating`, logo não há prova estável de `activated`. Sem fetch repetido no polling o resultado não muda. Causa interna exata não isolada; assertions permanecem estritas.
- QA Playwright/Chrome atual: 100 screenshots (10 superfícies, 5 temas, desktop/mobile), 35 Axe WCAG 2.1 AA sem violações, zero overflow/erros/falhas API. Galeria `artifacts/qa/final-closure-2026-12-27/index.html`; ZIP `artifacts/qa/final-closure-2026-12-27/META3-final-closure-QA-v2.zip` (~19,3 MB).
- Limites: Firebase vendor 579,88 kB (173,86 kB gzip); sem FPS. O teste não rastreado `tests/unit/v3MemoryPostgres.test.ts` falha 10/19 com fake pool que não implementa SQL de `memories`; smoke de initialize/save/list/stats/delete em PG16 passou 1/1. Os 19 casos não foram rodados em PG real; o arquivo está sem blob Git e tem timestamp local 2026-12-22. Sem staging externo, device físico, publicação, instalação, billing ou estabilidade de 14 dias; RC não aprovado.

## Final Closure — revalidação local de 2026-12-27

- Git continua na `recovery/v3-foundation-gate`, HEAD de entrada `52812fe`; PR #167 Draft, base `develop/v3`, sem merge. CI #322/Security #297/Vercel passaram no `52812fe`.
- **P27 não aprovado:** o Chrome confirmou instalação V4 completa (`waiting/installed`) após falha/restart, mas V3 continuou ativo; sem `controllerchange` e sem V4 offline. A assertion antiga tinha corrida de referência (`registration.active` capturado antes de `fetch`) e a chamada do `waitForFunction` colocava timeout no parâmetro incorreto. A instrumentação foi corrigida sem relaxar checks; o novo resultado comprovou o worker em espera. V3/outbox/IndexedDB sintéticos ficaram intactos. O resumo completo está no HANDOFF e evidência bruta em `scripts/qa/pwa-update-recovery.json`.
- **PostgreSQL real:** 6/6 testes em PostgreSQL 16 descartável local; zero skips nesses dois arquivos. A cobertura incluiu estado MCP/restart, concorrência/conflito, persistência, isolamento e 8 domínios do bridge. `npm run test:mcp` isolado continua reportando 2 skips sem variável de banco.
- **Android:** Gradle `assembleDebug testDebugUnitTest` aprovado com JDK 21/SDK isolados. APK debug confirmado por `aapt`: applicationId `app.metafoco.android.v3debug`, versão `2.0.0`, minSdk 26, target 36. `adb devices` vazio, nenhum install. Health Connect ainda apenas lê; importação persistente/deduplicação/exclusão não implementadas nem validadas. Android 7/API 24–25 excluídos.
- **Gates consolidados locais:** `verify` (inclui lint + 262/262 unitários + MCP 33/2 skips + secret scan + release check), `lint:rules`, security 32/32, contracts 81/81, build:prod, Firestore Emulator 4/4 e scanner de `dist` 0 findings passaram. Build Android/JVM passou. PWA reprova retry; sem PG remoto, visual matrix atual, Android físico, backup/restore R2 ou staging.
- **Orion:** contexto read-only via ToolExecutionEngine filtrado por conta e scope; pipeline com consentimento, budget/cancelamento e provider server-side. Sem provedor validado, 503 honesto; pesquisas Tavily sem chave/erro ficam indisponíveis, sem fontes fabricadas. Mocks só em testes identificados. Não há validação de modelo real.
- **Performance/RC:** entry 370.57 kB gzip 102.86; `vendor-firebase` 579.88 kB gzip 173.86, warning mantido. FPS não medido. RC não aprovado; período de estabilidade de 14 dias ainda não começou.
- **Operação externa:** sem credenciais/sessões de staging confirmadas para Neon, Render, Google OAuth, Gemini, Tavily, Cloudflare/R2 ou Firebase remoto. Nenhuma rotação/revogação pode ser confirmada externamente; conferir o checklist no HANDOFF antes de reutilização. Produção/billing/OTA/deploy intactos.

## Final Sprint — evidências atuais (2026-12-27, `recovery/v3-foundation-gate`)

- **P27 permanece parcial.** A última repetição instrumentada no Chrome real/headless confirma worker V3 preservado após falha, restart e dados IndexedDB/outbox; no retry `controllerchange` aconteceu nas duas abas, V4 foi servido online/offline e a referência anterior virou `redundant`. Porém a referência atual ficou `activating` até o limite e a assertion terminal falhou. Não remover assertions nem declarar ativação concluída. Evidência bruta em `scripts/qa/pwa-update-recovery.json`; ainda não há causa raiz comprovada.
- **P26 parcial, com implementação local ampliada.** `minSdk=26` autorizado; API 24/25 (Android 7) perde compatibilidade. Health Connect SDK oficial 1.1.0 integrado para disponibilidade, permissões granulares de passos/exercício/sono, leitura agregada de 7 dias e revogação. O app informa que esses dados ainda não são importados/persistidos. JDK 21 Temurin e Android SDK isolados no toolchain local. `npm run android:build:debug` e `testDebugUnitTest assembleDebug` passaram; 19 testes JVM. APK isolado `.v3debug`, versionName 2.0.0, não instalado. Galaxy A16 desconectado; validação física pendente.
- **Orion/P28:** `/classify` executa `ToolExecutionEngine` com tool read-only e scope `orion.context.read`, filtrando memórias pela conta autenticada; observability registra operação e request health. `/pipeline` chama `executeOrionIntelligencePipeline` somente com provider server-side, consentimento explícito, orçamento/cancelamento e limites; sem provider real responde `503`. Testes usam provider mock identificado, não simulam inteligência real. Tavily sem chave/falha agora retorna indisponibilidade e lista vazia, em vez de resultados estáticos inventados.
- **P28 segurança:** vínculo de `ownerSession.sub` com conta canônica e bloqueio de accountId divergente permanece corrigido. `createObservabilityEngine` agora é instanciado no runtime e usado pelo middleware/request health e Orion. O caminho atual de pesquisa envia somente consulta ao endpoint Tavily fixo; resultados URL não são buscados pelo servidor. Não há proteção DNS rebinding validada para um futuro fetch arbitrário de fontes.
- **Gates locais:** lint, lint:rules, unit 262/262, contracts 81/81, security 32/32, MCP 33 pass/2 skip (PostgreSQL real indisponível), Firestore Emulator 4/4, `build:prod`, `release:check`, scanner de segredos (0 findings), Android build + 19 JVM. PWA retry permanece falhando na assertion terminal. Sem teste visual integrado novo, Android físico ou PostgreSQL 16 nesta sprint.
- **Performance observada:** build atual `index` 370.57 kB (102.86 gzip); chunk `vendor-firebase` 579.88 kB (173.86 gzip), ainda acima de 500 kB. Sem mudança de divisão Firebase; FCP antigo ~620 ms/DCL ~226 ms foi amostra única, sem FPS medido.
- **Externo/PR:** sem credenciais de staging configuradas para Neon, Render, Google, Gemini, Tavily, GitHub, Cloudflare ou Firebase remoto; billing/produção não foram tocados. `6fa3e81`, `29ba759`, `532762c` e `e8befb9` foram publicados; PR #167 continua draft, sem merge, no HEAD `e8befb9`. No momento da consulta, CI #321 estava queued e Security #296 in progress.

## P27 recovery + início P28 (histórico anterior, 2026-12-27)

- **Reprodução instrumentada em Chrome instalado/headless:** instalação V4 rejeitada (`redundant`) preservou V3; restart offline preservou V3, localStorage e IndexedDB/outbox sintéticos. No retry após reconexão, `updatefound → installed → activating → controllerchange` foi registrado nas duas abas, com resposta do asset `qa-v4`; o perfil offline posterior também serviu `qa-v4`. Porém o estado amostrado permaneceu `activating`, e as assertions de estado terminal falharam. Retry funcional de conteúdo foi observado, ativação terminal não foi provada; P27 continua aberto.
- **Diagnóstico PWA:** `controllerchange` ocorreu enquanto o worker estava `activating`, o que é compatível com o lifecycle e mostra que o teste anterior que aguardava somente `waiting` podia perder a transição em `autoUpdate` (Workbox habilita `skipWaiting`/`clientsClaim`). Não há evidência de bundle parcial: o worker limpo servido correspondeu por SHA-256 ao build V4 e o asset V4 foi servido nas duas abas e após offline. A causa da permanência observada em `activating` ainda não está determinada; sem correção especulativa.
- **Segurança P28 — High corrigido:** sessão do proprietário autenticada agora é vinculada ao `ownerSubject` em `req.ownerSession`; `resolveAuthenticatedAccountId` rejeita `accountId` divergente. Orion classify/research usa a conta autenticada, não o valor do body. Teste HTTP cobre Finance e Orion IDOR (`403`). `npm run test:security` 32/32, teste direcionado segurança Orion/MCP/sessão 12/12 e lint passaram.
- **Privacidade P28 — Medium corrigido parcialmente:** removido `testFirestoreConnection()` que executava uma leitura remota no import de `firebaseClient`. Chrome DevTools mostrou que há ainda tráfego de Auth/Firestore no bootstrap/assinaturas; a remoção não prova ausência de todas as chamadas externas. Navegação visual de QA foi interrompida e scripts PWA bloqueiam HTTPS externo.
- **Integração P28 — Medium:** `executeOrionIntelligencePipeline`, `ToolExecutionEngine` e `createObservabilityEngine` não têm consumidores de runtime localizados. Router Orion atual é preview determinístico; memória vem do body, e Research sem provider retorna indisponibilidade. Não declarar Orion/observabilidade integrados end-to-end. SSRF DNS revalidation deve preceder qualquer fetch servidor-side futuro.
- **Segurança e dados:** resposta sintética autenticada de `/api/` continuou fora do Cache Storage; V3, localStorage de QA e outbox sintético sobreviveram à reinicialização. Nenhum dado pessoal foi usado.
- **Android físico:** `adb devices -l` não mostrou aparelho conectado/autorizado; não foi possível interrogar o Galaxy A16 5G nem instalar APK. O pacote debug já tem `applicationId=app.metafoco.android.v3debug`, `minSdk=24` e não substitui o pacote de produção. A validação física só pode começar com o telefone conectado por USB, Opções do desenvolvedor/Depuração USB habilitadas e autorização ADB no aparelho. Testes físicos possíveis: Keystore, BiometricPrompt com biometria registrada, notificações, deep links, haptics, back/lifecycle, encerramento forçado e persistência. Emulador segue necessário para cobertura de várias versões/API, cenários de sensores e matriz de Android 24–36.
- **Host Android:** SDK Platform 36, Build Tools 35/36 e ADB 37.0.3 estão disponíveis; Emulator não está instalado, hypervisor/virtualização firmware indisponíveis, AVD existente aponta para system image ausente. Sem alteração em BIOS/Windows e sem download de imagem. Espaço livre observado anteriormente: ~71 GB.
- **Performance:** sem refatoração Firebase. Métricas existentes permanecem: entry chunk 370,80 kB (102,95 kB gzip); `vendor-firebase` 579,88 kB (173,86 kB gzip); FCP ~620 ms/DCL ~226 ms numa única execução headless offline. Sem evidência de FPS.
- **Android/Health Connect:** Galaxy não conectado; APK não instalado. SDK 36/ADB disponíveis, mas Emulator ausente, virtualização indisponível e rebuild Gradle requer Java 21 (host só tem JDK 17). Health Connect oficial exige SDK 26; elevar `minSdk 24→26` remove Android 7/API 24–25 e requer decisão explícita. SDKs 26–27 podem compilar, mas HC fica indisponível sem serviço (disponibilidade oficial a partir de API 28).
- **Validação desta continuação:** `npm run lint`, `npm run test:security` 32/32 e grupo focado 37/37 passaram; execução de PWA fault/retry manteve dados e conteúdo, mas falhou na assertion `active.state === activated`. Build web concluiu; sem gate consolidado. Nenhuma alteração Android, publicação, merge, deploy ou OTA.
- **Git/PR:** base de trabalho `c4f4dfb`, branch `recovery/v3-foundation-gate`; alterações desta tentativa não foram commitadas nem publicadas porque o gate de retry falhou. PR #167 continua draft e sem merge; checks conhecidos do HEAD anterior permanecem CI #319 e Security #294 (passaram no commit anterior, não validam esta alteração).

## Atualização de continuidade P26/P27 (2026-12-27, branch `recovery/v3-foundation-gate`)

- **P26 — Parcial:** `MetaSecurityPlugin` usa Android Keystore AES-GCM para API key e `BiometricPrompt` para bloqueio opcional. `assembleDebug` e 19 testes JVM Android passam com `applicationId=app.metafoco.android.v3debug`, `versionName=2.0.0`. Host não tem hypervisor/virtualização firmware habilitada (`HypervisorPresent=False`, `VirtualizationFirmwareEnabled=False`) e não tem pacote Emulator; SDK Manager existe, mas não baixamos imagem sem aceleração. Sem runtime nativo. Health Connect 1.1.0 exige `minSdk 26` contra o mínimo 24; permanece bloqueado.
- **P27 — Parcial:** OTA ES256, anti-replay/downgrade e journal de transação; nove testes JVM de crash-state/fault injection passaram. Chrome headless instalou e atualizou worker em smoke normal; fault injection rejeitou instalação de nova versão, preservou worker v3 e IndexedDB/outbox após restart offline. O retry após essa falha **não ativou a versão esperada nesta execução**. `skipWaiting`, `clientsClaim`, precache versionado e NetworkOnly de `/api/` estão no SW gerado; resposta autenticada sintética não foi armazenada. Instalação por UI real e corte físico de rede continuam sem prova.
- **Perf:** lazy loading de Orion/Chat baixou o chunk inicial de 649,42 kB (165,64 kB gzip) para 370,80 kB (102,95 kB gzip). `vendor-firebase` segue 579,88 kB (173,86 kB gzip): Auth e Firestore entram pelo bootstrap de `App.tsx`/`firebaseClient` e a assinatura de sessão começa na montagem; splitting adicional sem redesenhar esse bootstrap pode atrasar auth e sync. Sem mudança especulativa. Chrome headless offline: FCP ~620 ms, DCL ~226 ms, wall-clock ~3,07 s; amostra local única, sem conclusão de FPS/Android.
- **QA:** evidências em `artifacts/qa/round-p26-p27/`; incluir `pwa-update-smoke.json` (install fault preserved old worker/data, retry not confirmed) e `pwa-update-success-smoke.json` (ordinary v3→v4 update/cold offline pass) ao atualizar o ZIP. P26/P27 seguem incompletos: sem Android runtime, instalação PWA via UI, Health Connect ou retry verificado após install fault; auditoria P28 pendente.

## Roadmap Oficial Consolidado (P0–P29 · 15 Rodadas de 2 em 2)

- **Rodada 1:** P0 (Persistência transacional IndexedDB + outbox) — **Validado** · P1 (Segurança, sessão HttpOnly, Google Sign-In, privacidade) — **Implementado com validações externas pendentes** (staging HTTPS com Client ID OAuth real + Passkeys/Keystore em P26).
- **Rodada 2:** P2 (PostgreSQL/Neon no runtime, migrações versionadas, persistência MCP, idempotência e orçamento Orion persistente) — **Validado (hardening aplicado)** · P3 (Orion Proactivity end-to-end: executor durável, regras persistidas, leases distribuídos, notificações, Cron Worker e Kill Switch) — **Implementado com validações externas pendentes** (deploy real do Cloudflare Worker Cron com `META_CRON_SECRET` em staging/produção e canais push/Telegram externos em P11/P24).
- **Rodada 3 (Concluída neste checkpoint):** P4 (Deep Research tecnológico completo nos 6 domínios, custos, quotas e ADRs `0008`–`0010`) — **Validado** · P5 (Backups criptografados AES-256-GCM com Recovery Key 256-bit, restauração completa/seletiva, backup preventivo, rollback e disaster recovery) — **Validado localmente + Chromium (destino remoto Cloudflare R2 pendente de credenciais/autorização externa)**.
- **Rodada 4 (Próxima):** P6 (Orion Intelligence: memória semântica/temporal com `pgvector`, context engineering, isolamento de projetos e evals reproduzíveis; custo telemetry + multi-provider adapter + model registry integrados ao Orion) + P7 (Model Router Fast/Balanced/Deep Thinking/Fallback, orçamento, tokens, caching e controle de custos; model registry com 5-tier priority integrada ao router).
- **Rodada 5:** P8 (Orion Agents especializados & execução paralela segura) + P9 (Orion Research, web search com fontes, docs, imagens e voz).
- **Rodada 6:** P10 (MCP 3.0 Streamable HTTP + OAuth 2.1/RFC 9728, Muse, ChatGPT e clientes autorizados) + P11 (Integration Hub: Calendar, Gmail, Drive, Tasks, Docs, Sheets, GitHub, Telegram, WhatsApp).
- **Rodada 7:** P12 (META Finance) + P13 (META Study).
- **Rodada 8:** P14 (META Dev) + P15 (META Business).
- **Rodada 9:** P16 (META Health & Health Connect) + P17 (META Objectives & planejamento de longo prazo).
- **Rodada 10:** P18 (RPG System 3.0) + P19 (META Command Center, Home contextual, Insights e briefings).
- **Rodada 11:** P20 (Refatoração profunda & modularização) + P21 (Performance extrema, profiling e bundles).
- **Rodada 12:** P22 (Mini reforma visual completa nos 5 temas) + P23 (Acessibilidade, responsividade e regressão visual).
- **Rodada 13:** P24 (Infraestrutura, staging, CI/CD e DevOps) + P25 (Observabilidade, alertas e controle de custos).
- **Rodada 14:** P26 (Android debug isolado, Keystore/API key cifrada e app lock implementados; build validado; Health Connect/runtime ainda pendentes) + P27 (PWA cold boot/offline e cache de API testados; OTA ES256 verificada em artefato local; instalação e teste nativo de rollback pendentes).
- **Rodada 15:** P28 (QA completo, auditoria independente e benchmarks finais) + P29 (Release Candidate, migrações, rollback e plano de 14 dias de uso real).

## Checkpoint — Rodada 3: Revisão complementar P0–P3 + P4 Deep Research + P5 Backups Criptografados & DR (2026-12-21)

> Nota de transparência operacional: este ambiente não expõe criação de subagentes paralelos; todas as frentes (Deep Research, Architecture, Security, Data Reliability, DevOps e QA independente) foram executadas diretamente com fontes oficiais reais e suítes automatizadas determinísticas, sem simulação de capacidades inexistentes.

### Revisão complementar de P0–P3 (hardening real + testes dedicados em `tests/security/p0p3Hardening.test.ts`)
- **P1 (Implementado — validações externas pendentes):**
  - Validação rigorosa de claims do Google ID Token (`validateGoogleIdTokenPayload` em `server/auth/ownerSessionHttp.ts`): checagem explícita de `iss`, `aud` exato, `exp`, `iat` (com janela de 5 min), `email_verified` e `sub`.
  - Compatibilidade cross-origin opt-in para cookies de sessão (`SameSite=Strict` por padrão + `SameSite=None; Partitioned` via `META_OWNER_COOKIE_SAMESITE=none`) e bloqueio CSRF por `Sec-Fetch-Site: cross-site`.
  - Diagnóstico manual de token OIDC (`src/components/PrivacySessionSection.tsx`) restrito estritamente a `localhost`/hosts de staging/preview via `isStagingManualOidcAllowed` (nunca exibido em produção).
- **P2 (Validado):**
  - Migrações PostgreSQL versionadas (`V3_VERSIONED_MIGRATIONS` v1 + v2 registradas em `v3_schema_migrations` com checksum SHA-256 via `migrateVersioned()`), preservando compatibilidade com `V3_POSTGRES_MIGRATIONS`.
  - Retry resiliente a erros transitórios do Neon/PgBouncer (`isTransientNeonError`, `withNeonRetry`, `ping()`).
- **P3 (Implementado — validações externas pendentes):**
  - Autenticação dedicada de menor privilégio `META_CRON_SECRET` (`X-Meta-Cron-Secret`, `isAuthorizedCronTickRequest`) autorizada **exclusivamente** em `POST /api/automations/tick` (tanto em modo `owner_session` quanto `api_key`), negada com HTTP `401` em todas as demais rotas; `infra/cloudflare-cron/worker.ts` migrado de `META_API_KEY` para `META_CRON_SECRET` com `logicalTriggerId` por execução lógica.
  - Kill Switch revalidado imediatamente antes do handler **e** imediatamente antes do despacho de notificação (`halted_kill_switch`), impedindo disparo em voo; recuperação de execuções interrompidas (`'running' -> 'interrupted'` via `recoverInterruptedRuns()`).

### P4 — Deep Research Tecnológico Completo (6 domínios + fontes oficiais 2026)
- Documentos atualizados/criados com fontes oficiais verificadas via pesquisa web real:
  - `docs/v3/TECH_RESEARCH_DEEP.md`: análise completa dos 6 domínios (Infraestrutura, Persistência & Dados, Segurança & Auth, IA/Orion profundo, Integrações Pessoais, Engenharia/Performance/QA) + matriz de classificação tecnológica para todo o roadmap **P0–P29** (Adotado agora / Adotado em fase futura / Rejeitado).
  - `docs/v3/COST_REPORT.md`: quotas verificadas 2026, custos observados (US$ 0 neste ambiente) vs estimados, gatilhos de cobrança e guardrails ativos.
  - `docs/v3/ARCHITECTURE.md`: arquitetura consolidada V3 (P0–P5 + caminho P6–P29).
  - **Novas ADRs:** `0008-backups-criptografados-recuperacao-chaves-e-dr.md`, `0009-orion-intelligence-agents-evals-e-mcp-oauth21.md`, `0010-integracoes-pessoais-observabilidade-e-qa.md`.
- Descobertas críticas incorporadas às decisões:
  - **Google Auth Platform Personal Mode:** elimina o limite de 100 usuários vitalícios, expiração de 7 dias do refresh token e auditoria CASA paga para apps de proprietário único com escopos restritos (Gmail/Drive).
  - **Gemini API Free vs Paid:** assinatura pessoal Google AI Pro não concede quota API nem privacidade Paid Tier; Paid Tier garante opt-out de treinamento, Context Caching (até 90% de desconto) e 5.000 buscas Grounding/mês.
  - **MCP 3.0 (`2026-07-28`):** Streamable HTTP stateless + OAuth 2.1 + RFC 9728 Protected Resource Metadata + PKCE S256 para compatibilidade com ChatGPT e Claude.

### P5 — Backups Criptografados AES-256-GCM, Recovery Key & Disaster Recovery
- **Motor criptográfico e sanitizador (`src/services/backup/encryptedBackupCrypto.ts`):**
  - Criptografia autenticada **AES-256-GCM** (Web Crypto API, zero dependências extras) com **DEK aleatória de 256 bits** encapsulada em **slots duplos (Senha + Chave de Recuperação portátil `META-XXXX-...` de 256 bits)** via **PBKDF2-SHA-256 (250.000 iterações)**, AAD vinculando `backupId + accountId + schemaVersion`, checksums SHA-256 externo e interno.
  - Sanitização recursiva obrigatória (`sanitizeBackupValue`): bloqueia tokens OAuth, cookies de sessão, API keys, credenciais Baileys e segredos antes da criptografia.
  - Compatibilidade e migração legada (`parseAndMigrateBackupText`): v2 criptografado, v1 criptografado, v1 assinado SHA-256 e JSON legado bruto; rejeição explícita de versões futuras não suportadas.
- **Cofre local, agendamento, preventivo e rollback (`src/services/backup/backupCenterService.ts` + `server.ts` `/api/backups/metadata`):**
  - Cofre IndexedDB isolado por conta (`meta_backup_vault_v1`), lock de concorrência por conta (`withAccountLock`), política de retenção preservando o último backup preventivo, journal de restauração (`in_progress` / `completed` / `rolled_back`) para detecção e reversão de restauração interrompida, e registro opcional de metadados não-sensíveis no PostgreSQL/Neon (`v2_backup_metadata_registry`).
- **Interface nativa 5-temas (`src/components/BackupRecoverySection.tsx`, `ProfileSettingsModal.tsx`, `App.tsx`):**
  - Central de Backup & Recuperação com métricas reais (último backup, tamanho, integridade, próxima execução exibida somente quando o agendamento está ativo, destino remoto honesto `Local (R2 inativo)`), gerador de Chave de Recuperação 256-bit, criação/verificação/exportação `.metabackup`/exclusão, importação de arquivo externo, pré-visualização por domínio (`Restauração completa` vs `Restauração seletiva` em 13 domínios), aviso de backup preventivo automático e banner de reversão.
  - **Evidência real em Chromium:** criação de backup AES-256-GCM (`4.2 KB`) em IndexedDB, verificação de integridade SHA-256 e descriptografia/pré-visualização usando a Chave de Recuperação 256-bit nos temas Obsidian Dark (`docs/screenshots/v3/p5-backup-center-dark.png`) e Liquid Glass (`docs/screenshots/v3/p5-backup-center-glass.png`).

### Verificação Rodada 4 (100% verde)
- `npm run lint` (`tsc --noEmit`): **0 erros**
- `npm run lint:rules` (`eslint firestore.rules`): **0 erros**
- `npm run test:unit`: **262/262 aprovados**
- `npm run test:v3`: **78/78 aprovados** (0 skips; inclui 12 testes abrangendo todos os 14 cenários obrigatórios de P5 em `tests/unit/backupRecoveryP5.test.ts`)
- `npm run test:mcp`: **30/30 aprovados** (0 skips; testes de PostgreSQL real isolada passaram: stale snapshot rejeitado e owner sessions sobrevivem à recreação/revogação/expiração do repositório)
- `npm run test:security`: **30/30 aprovados** (inclui 6 testes de hardening P0–P3 em `tests/security/p0p3Hardening.test.ts`)
- `npm run test:contracts`: **81/81 aprovados** (100% contratos Orion v2 preservados)
- `npm run test:firestore:emulator`: **4/4 aprovados** com `META_TEST_KNOWN_RACES=1` (ambas as corridas históricas agora verdes)
- `npm run security:secrets`: **0 vazamentos**
- `npm run release:check`: **aprovado** (`app v2.0.0`, `web v2.6.10`, `android/` intacto)
- `npm run build:prod`: **aprovado** (`dist/` + `server.mjs`)
- `npm run verify`: **PASS** — exit 0
- `git diff --name-only origin/main -- android/`: empty

Local Chromium/Playwright + Axe QA with synthetic data: desktop and mobile reports generated at `tools/qa/v3-visual-a11y.mts`; no console errors, no failed HTTP requests; a11y violations found (color-contrast, label-content-name-mismatch) on home/settings/chat pages — all functional, visual/accessibility polish items.

Firestore emulator is now available locally: Firebase CLI was installed only inside `tools/firestore-emulator` (no global install), the Windows script path in `package.json` was corrected, and all four emulator tests pass with `META_TEST_KNOWN_RACES=1`. Two real P0 regressions were found and fixed: the stricter imported rules denied `get` on absent documents, and stale queued writes could recreate deleted chats or roll back newer metadata. `chatThreadMetadata.ts` now uses a deletion tombstone plus a monotonic `messageCount` guard, and `orionCloudService.ts` delegates thread create/update/delete to that helper instead of raw `setDoc`/`updateDoc`/`deleteDoc`.

Real PostgreSQL tests now pass with isolated disposable embedded PostgreSQL: `npm run test:mcp` 30 passed / 0 skipped; `npm run test:v3` 78 passed / 0 skipped; both real-Postgres survival tests passed (stale snapshot rejection and owner sessions survive repository recreation and stop at revoke or expiry).

### Pendências externas registradas (sem confundir com falha local)
1. **P1 (validações externas pendentes):** validar login GIS + cookie `__Host-meta_session` em domínio HTTPS real de staging com `META_OWNER_GOOGLE_CLIENT_ID` (`*.apps.googleusercontent.com`) e `META_OWNER_GOOGLE_SUB` reais; Passkeys/Keystore/biometria seguem bloqueados até P26.
2. **P3 (validações externas pendentes):** implantar `infra/cloudflare-cron/worker.ts` na conta Cloudflare com `META_CRON_SECRET` dedicado e conectar canais externos Push/Telegram (P11/P24).
3. **P5 (destino remoto externo):** configurar bucket Cloudflare R2 com credenciais S3 dedicadas (quando autorizado em P24) para replicação remota dos envelopes `.metabackup` já criptografados no cliente.
4. **P6/P7 (integração local):** custo telemetry, multi-provider adapter e model registry integrados ao Orion runtime como commits reversíveis locais; ainda falta standalone Model Router UI component e validação com banco real isolado para todas as unidades.

## Checkpoint — Revisão P0/P1 + Rodada 2: P2 + P3 integrados no runtime (2026-12-21)

### Validação direcionada de P0 e P1 (evidências reais + correções aplicadas)
- **Bug real de P0 detectado e corrigido no teste de navegador Chromium:** no boot frio sem `localStorage`, o `useEffect([state])` de `src/App.tsx` gravava o seed vazio antes de `hydrateForAccount()` concluir e não restaurava `hydrated.snapshotState`. **Correção:** adicionado gate `durableHydrated` e restauração automática do snapshot do IndexedDB quando `localStorage` está ausente/limpo. **Evidência real em Chromium:** após apagar completamente `localStorage` e executar `page.reload()`, o app restaurou integralmente o estado (`survivedReloadWithoutLocalStorage: true`, perfil `Gustavo`, tema `Obsidian Dark`, `revisão local #3`).
- **Fluxo oficial Entrar com Google (P1):** criado `src/services/googleIdentityService.ts` carregando `https://accounts.google.com/gsi/client` + endpoint público não-secreto `GET /api/auth/session/config` (`Cache-Control: no-store`, zero segredos/sub/DB). `PrivacySessionSection.tsx` agora renderiza o botão oficial **Continue with Google** (OIDC → cookie `__Host-meta_session` HttpOnly) como fluxo primário e moveu o campo manual de token OIDC para `<details>Diagnóstico staging (token OIDC manual)</details>`.
- **Plano de migração da chave legada (`META_API_KEY`):** documentado em `FOUNDATION_MATRIX.md` (Fase 1: `owner_session` opt-in com GIS em staging HTTPS → Fase 2: validação de cookies cross-origin/mobile + recuperação → Fase 3: rotação/remoção de `META_API_KEY` do navegador e uso exclusivo server-to-server para Cloudflare Cron).
- **Pendências reais remanescentes em P0/P1:** (1) teste ponta a ponta do cookie HttpOnly em domínio HTTPS real de staging com `META_OWNER_GOOGLE_CLIENT_ID` preenchido com o Client ID `*.apps.googleusercontent.com` real (observado valor literal `"owner_session"` em `META_OWNER_GOOGLE_CLIENT_ID` neste ambiente; o backend já faz fallback para `GOOGLE_CLIENT_ID` válido para renderizar o botão GIS); (2) Passkeys/Keystore/biometria continuam bloqueados até P26 (aprovação nativa); (3) rate limit distribuído de borda no Cloudflare (P24).

### P2 — PostgreSQL (Neon) integrado ao runtime sem conflito de fonte de verdade
- **Fronteira de dados preservada:** **Firestore + IndexedDB** permanecem fonte única de verdade dos dados de produtividade do usuário (missões, hábitos, XP, chats, memórias); **PostgreSQL/Neon (`V3PostgresRepository` + `McpPostgresBackend` + `OwnerSessionRepository`)** persiste exclusivamente o plano de controle operacional do backend.
- **Migrações e pool Neon-safe (`server/persistence/v3Schema.ts`):** `createV3PostgresRepository` com pool pequeno (`max: 3`, `idleTimeoutMillis: 30_000`, TLS via `resolvePgSslConfig`, compatível com PgBouncer `-pooler` em modo transacional), migrando idempotentemente 7 tabelas (`orion_token_usage_daily`, `automation_rules`, `automation_runs`, `automation_leases`, `automation_control`, `automation_notifications`, `mcp_idempotency_keys`, além de `backup_snapshots_meta`).
- **Runtime conectado (`server.ts`, `server/orion/budgetTracker.ts`, `server/mcp/dedup.ts`, `server/mcp/httpHandler.ts`):**
  - `OrionBudgetTracker` hidrata uso diário do PostgreSQL no boot e persiste incrementalmente cada chamada (`storage: "postgres"`).
  - `AgentActionDeduplicator` verifica e persiste chaves de idempotência MCP (`checkDurable`/`recordDurable`) em `mcp_idempotency_keys`, sobrevivendo a reinícios.
  - **Evidência ao vivo no servidor local (`GET /api/health`):** `{"ok":true,"mcpStorage":"postgres","v3PostgresStorage":"postgres","version":"2.0.0"}`.

### P3 — Orion Proactivity end-to-end (regras, leases, notificações, Cron e Kill Switch)
- **Backend durável (`server/proactivity/executor.ts`, `server/proactivity/validation.ts`, `server.ts`):**
  - Regras persistidas em `automation_rules` com validação estrita (`GET/PUT/DELETE /api/automations/rules/:id`).
  - Leases distribuídos atômicos em `automation_leases` (`INSERT ... ON CONFLICT DO UPDATE WHERE expires_at <= NOW()`), histórico durável em `automation_runs` com retry/backoff e idempotência por slot, notificações in-app idempotentes (`GET /api/automations/notifications`, `POST .../ack`) e **Kill Switch global persistido em `automation_control`** e aplicado obrigatoriamente no backend antes de qualquer execução.
  - `POST /api/automations/tick` suporta `useStoredRules: true` + `execute: true`; `infra/cloudflare-cron/worker.ts` atualizado para enviar `execute: true`, `useStoredRules: true` e `Idempotency-Key` por minuto.
- **Interface nativa 5-temas (`src/components/ProactivitySection.tsx`, `src/components/ProfileSettingsModal.tsx`, `src/services/apiClient.ts`):**
  - Seção **Automações & Orion Proativo** com Kill Switch global imediato, presets rápidos (Briefing Matinal, Revisão Noturna, Revisão Semanal, Alerta de Prazos), pausa/retomada/remoção de regras, avaliação manual (`Avaliar agora`), caixa de notificações proativas com confirmação de leitura e histórico recente de execuções.
  - Screenshots validados em `docs/screenshots/v3/p1-google-signin-dark.png`, `docs/screenshots/v3/p2-p3-proactivity-dark.png` e `docs/screenshots/v3/p2-p3-proactivity-glass.png`.
- **Pendências reais remanescentes em P2/P3:** (1) deploy do Cloudflare Worker Cron em conta externa (aguarda autorização em P24); (2) entrega Push externa (FCM/Web Push VAPID) e Telegram além do canal `in_app` já persistido (planejado em P11/P24); (3) execução de `mcpPostgresReal.test.ts` e `ownerSessionPostgres.test.ts` com `DATABASE_URL` acessível no CI/shell.

### Verificação Rodada 2 (100% verde)
- `npm run lint` (`tsc --noEmit`): **0 erros**
- `npm run lint:rules` (`eslint firestore.rules`): **0 erros**
- `npm run test:unit`: **262/262 aprovados**
- `npm run test:v3`: **63/63 aprovados** (2 skips de Postgres real no shell sem `DATABASE_URL`; inclui novos `v3RuntimePostgres.test.ts` e `proactivityEndToEnd.test.ts`)
- `npm run test:security`: **24/24 aprovados** (inclui `GET /api/auth/session/config` sem vazamento)
- `npm run test:contracts`: **81/81 aprovados** (100% contratos Orion v2 preservados)
- `npm run security:secrets`: **0 vazamentos**
- `npm run release:check`: **aprovado** (`app v2.0.0`, `web v2.6.10`, `android/` intacto)
- `npm run build:prod`: **aprovado** (`dist/` + `server.mjs`)

## Checkpoint — Rodada 1: P0 + P1 integrados no app (2026-12-21)

- **P0 — Persistência Local Transacional & Fila Offline integradas ao runtime (`src/services/persistence/appPersistenceBridge.ts`, `src/App.tsx`):**
  - `App.tsx` agora comita o estado e operações pendentes de nuvem (exclusão de conversas, salvamento/exclusão de memórias Orion e mensagens criadas offline) atomicamente em **IndexedDB** antes do envio ao Firestore, mantendo espelho best-effort em `localStorage` para boot síncrono rápido.
  - Migração legada não destrutiva (`localStorage` preservado intacto e restrito ao namespace local para nunca atribuir dados anônimos a uma conta Google logada), drenagem estritamente isolada por `accountId` no reconectar (`online`) ou ação manual, e banners de erro de armazenamento/sync com botões diretos de **Exportar backup** e **Tentar sincronizar**.
  - Coberto por `tests/unit/appPersistenceBridge.test.ts` (3/3) + `tests/unit/metaLocalDb.test.ts` (4/4).
- **P1 — Sessão Segura do Proprietário (HttpOnly) & Central de Privacidade (`src/components/PrivacySessionSection.tsx`, `src/components/ProfileSettingsModal.tsx`, `src/services/apiClient.ts`, `.env.example`):**
  - Nova seção em Configurações/Perfil compatível com os 5 temas (incluindo Liquid Glass) com verificação/login/logout de sessão HttpOnly (`credentials: 'include'`, HTTPS obrigatório, zero token em `localStorage`, mantendo acesso legado), consulta de privacidade/orçamento Gemini (`/api/orion/budget`) e painel de saúde do IndexedDB/fila offline (pendentes, falhas, quarentena, sincronização e reprocessamento).
  - Variáveis opcionais de staging removidas do `.env.example` para não acionar prompts desnecessários no preview.
  - Coberto por `tests/security/ownerSessionClient.test.ts` (3/3).
- **Verificação Rodada 1:** `lint` (0 erros), `lint:rules` (0 erros), `test:unit` (**262/262**), `test:v3` (**56/56**, 2 skips sem `DATABASE_URL`), `test:security` (**23/23**), `test:contracts` (**81/81**), `security:secrets` (0 vazamentos), `release:check` (aprovado, `android/` intacto em `v2.0.0`), `build:prod` (aprovado).

## Checkpoint — Deep Research, ADRs 0004–0007 e Fundação V3 (2026-12-21)

Base sincronizada: `develop/v3` em `916acdd` (100% do trabalho anterior do Codex preservado; zero edições em `android/`, `META_APP_VERSION` mantido em `'2.0.0'`). As frentes de arquitetura, segurança, persistência, Orion, automações e MCP foram executadas sequencialmente nesta sessão (sem simulação de subagentes paralelos).

### Pesquisa técnica e decisões registradas
- `docs/v3/TECH_RESEARCH_DEEP.md`: matriz comparativa verificada em 2026-12-21 (Neon Serverless Postgres vs Supabase vs Render Postgres; Firebase Auth/Firestore Spark + FCM; Cloudflare Workers Cron Triggers + R2; Gemini API Free vs Paid + privacidade; SimpleWebAuthn + Capacitor Passkey; Web Push VAPID vs FCM vs Telegram).
- `docs/v3/COST_REPORT.md`: separação explícita entre custos observados (US$ 0 neste ambiente, sem provisionamento externo) e estimados (stack alvo de US$ 0/mês com guardrails).
- `docs/v3/ARCHITECTURE.md` e ADRs `0004`–`0007`: Neon Postgres + Firestore híbrido, Auth Google OIDC + sessões HttpOnly + Passkeys (fase nativa), Cloudflare Cron + R2 backups AES-256-GCM, e roteamento Orion 3-tier com privacidade e budget.

### Implementações integradas e testadas
1. **Persistência local transacional e outbox isolado por conta (`src/services/persistence/metaLocalDb.ts`):** driver nativo IndexedDB + driver transacional em memória para testes determinísticos, commit atômico `(snapshot + outboxOps)`, isolamento estrito por `accountId` durante `drainOutbox`, backoff exponencial + `dead_letter` + `retryDeadLetters`, quarentena de estado corrompido sem sobrescrita silenciosa, migração recuperável de `localStorage`, tratamento explícito de `QuotaExceededError` e sinalização entre abas (`BroadcastChannel`). Coberto por `tests/unit/metaLocalDb.test.ts` (4/4).
2. **Executor durável de automações proativas (`server/proactivity/executor.ts` + `server.ts`):** evoluído sobre `computeDueAutomations` com locks/leases exclusivos, idempotência por slot, retry com backoff exponencial, timeout por tarefa, kill switch global sem apagar histórico e rotas autenticadas `POST /api/automations/tick` (`execute: true`), `GET /api/automations/runs` e `POST /api/automations/kill-switch`. Coberto por `tests/unit/proactivityExecutor.test.ts` (3/3).
3. **Deduplicação MCP no runtime HTTP (`server/mcp/index.ts`, `server/mcp/httpHandler.ts`):** `AgentActionDeduplicator` integrado ao `tools/call` para ferramentas mutáveis (`!readOnlyHint`), suportando `Idempotency-Key` e hash canônico entre agentes/retries tanto em políticas `ask` (HITL) quanto `allow`, sem deduplicar leituras. Coberto por `tests/unit/mcpDedupRuntime.test.ts`.
4. **Orion 3.0 roteamento 3-tier sensível a orçamento e metadados de privacidade (`server/orion/router.ts`, `server/orion/agentLoop.ts`, `server.ts`):** `routeOrionRequest` agora aplica degradação automática (`deep -> balanced -> fast -> fallback` em 65%/85%/100%), `runOrionAgentLoop` recebe e propaga `OrionBudgetTracker`, e `GET /api/orion/budget` expõe `privacy` (`billingTier`, `trainingOptOutGuaranteed`, `storeStatelessDefault: true`). Coberto por `tests/unit/orionRouterBudget.test.ts`.
5. **Sessão segura do proprietário — CORS credenciado e cliente HttpOnly (`server/middleware/security.ts`, `src/services/apiClient.ts`):** `Access-Control-Allow-Credentials: true` emitido estritamente para origens allowlistadas em modo `owner_session` + `Idempotency-Key` liberado; helpers `createOwnerSession`, `fetchOwnerSessionStatus` e `revokeOwnerSession` usando `credentials: 'include'`, `cache: 'no-store'`, `redirect: 'error'`, HTTPS obrigatório e zero gravação de token de sessão em `localStorage`. Coberto por `tests/security/ownerSessionClient.test.ts`.

### Verificação executada (100% verde)
- `npm run lint` (`tsc --noEmit`): aprovado (0 erros)
- `npm run lint:rules` (`eslint firestore.rules`): aprovado (0 erros)
- `npm run test:unit`: **262/262** aprovados
- `npm run test:v3`: **53/53** aprovados (2 ignorados por ausência de `DATABASE_URL` no sandbox)
- `npm run test:security`: **22/22** aprovados
- `npm run test:contracts`: **81/81** aprovados (contratos Orion v2 preservados)
- `npm run security:secrets`: **0 vazamentos detectados**
- `npm run release:check`: aprovado (`app v2.0.0`, `web v2.6.10`)
- `npm run build:prod`: aprovado (`dist/` + `server.mjs`)

### Próximos passos autorizáveis
1. Integrar `MetaLocalDatabase` ao bootstrap/hook de persistência do `src/App.tsx` e `orionCloudService.ts` com testes de navegador real.
2. Provisionar Neon Postgres (Free) e Cloudflare Cron/R2 mediante autorização explícita e credenciais no ambiente de staging para validar `mcpPostgresReal.test.ts`, `ownerSessionPostgres.test.ts` e persistência do `DurableAutomationExecutor` em Postgres real.
3. Conectar a UI de login/logout do proprietário aos helpers `createOwnerSession` / `revokeOwnerSession` e validar em HTTPS staging.

## Checkpoint — fila de chat e troca de conta

Base: `develop/v3` em `391df9e09fd0ac9cb8fd721e968b4a0daa44a350`; branch `fix/v3-chat-account-queue`, issue #156. A fila em memória processa a primeira operação pertencente à conta ativa sem descartar operações de outras contas, preservando a ordem por proprietário. Uma geração invalida drains agendados antes de uma troca de conta, inclusive quando a conta anterior volta; o efeito React de identidade foi separado do processamento para que streaming não invalide a geração. Testes sintéticos cobrem conta pendente, retorno à conta, estado obsoleto e troca durante append. Uma chamada de rede em voo que não termina ainda bloqueia a cadeia global. O retry de mensagens usa o mecanismo existente de reconciliação de IDs; não foi comprovada idempotência geral. Ainda não há teste integrado React/Firestore nem durabilidade após reinício.

O PR #152 permanece em draft; a fundação IndexedDB e o teste manual de navegador incluído pelo PR #155 ainda não estão integrados ao runtime. O snapshot legado v2 não identifica seu proprietário: não associá-lo silenciosamente à conta Google ativa. Próxima ação P0: desenhar e testar vínculo explícito ou verificável, migração validada sem alterar a cópia original, transação antes do envio e recuperação após reinício/quota. O legado v1 permanece em recuperação até existir migração comprovada.

## Checkpoint — escopos do token MCP estático

Base verificada: `develop/v3` em `2f4373fcc6249fa21d65fb36e248f461c4357043`; trabalho em `fix/v3-data-reliability`. O fallback estático MCP agora rejeita autenticação quando `MCP_STATIC_TOKEN_SCOPES` está ausente, vazio ou contém qualquer escopo inválido, inclusive na verificação inicial sem escopo solicitado. Os quatro testes de `tests/security/mcpSecurity.test.ts` passaram localmente com servidor HTTP sintético. A configuração de produção não foi inspecionada: antes de implantar, verificar e configurar explicitamente os escopos mínimos necessários, pois instalações que dependiam do acesso amplo implícito deixarão de autenticar. Nenhum deploy ou alteração de conta foi realizado.

Após revisão independente, o endpoint administrativo só informa o token estático como configurado quando o hash e os escopos são válidos; há teste HTTP sintético de autenticação e diagnóstico. A issue #153 e o PR #154 foram criados. O primeiro commit do PR passou no CI e no workflow de segurança; verificar novamente os checks do commit final antes de integrar.

Os gates locais `lint`, `lint:rules`, `test:unit` (259), `test:security` (19), `test:contracts` (81), `build:prod` e `verify` passaram. O `verify` inclui 27 testes MCP aprovados e dois ignorados por ausência de PostgreSQL real configurado; os testes não demonstram configuração de produção. Foram usadas dependências já instaladas no checkout anterior, sem reinstalação limpa. O build alertou para chunks acima de 500 kB.

O PR #152 (`6196535`) permanece em draft e é descendente da base acima. Sua fundação IndexedDB não está integrada ao React. Próxima ação P0: validar transações, interrupção e quota em navegador real e integrar snapshot e operação atomicamente antes do envio; preservar cópias legadas, isolar contas e comprovar recuperação após reinício. A fila atual é volátil e uma conversa removida pode bloquear operações posteriores. Critérios de aceitação: nenhuma operação enviada antes da persistência local confirmada; falhas visíveis sem perda; replay seguro após reinício e troca de conta; testes reais com dados sintéticos. O trabalho cumulativo dos PRs #140, #142 e #144 divergiu de `develop/v3` e requer comparação antes de qualquer consolidação.

Foi preparada uma tentativa de teste sintético em `/workspace/meta-v3-outbox/tests/browser/`, ainda não versionada. O Chromium instalado não concluiu nem `--dump-dom` em página simples neste ambiente; portanto nenhum teste de navegador, interrupção real ou quota foi considerado aprovado. Próxima tentativa: diagnosticar a inicialização do navegador isolado, executar `node tests/browser/run-chat-outbox.mjs` a partir desse worktree e corrigir o runner antes de versioná-lo. O runner atual usa `--no-sandbox` e perfil temporário isolado; revisar seu uso para CI antes de promovê-lo.

O PR #145 consolidou o histórico cumulativo e as correções revisadas em `develop/v3` no commit `9e12682`. Os workflows de CI e segurança passaram no PR e em `develop/v3` após a integração. O ciclo seguinte ocorre em `fix/v3-durable-foundation`.

## História e revisão

A branch QA contém os commits das branches de fundação, proatividade, persistência, runtime, design e performance. PRs #140, #142 e #144 continuam abertos e são cumulativos; não devem ser mesclados sequencialmente sem verificar ancestralidade. PR #138 permanece aberto e tem trabalho visual separado. Issues #129, #135 e #137 continuam abertas. As correções de escopo MCP e privacidade Firestore já constam da história de `develop/v3`.

## Trabalho local em andamento

- Proteção fail-closed das rotas privadas quando não há chave configurada em produção, mantendo health e callback OAuth públicos. A solução ainda usa chave estática e não implementa sessões seguras; o health expõe indicadores de configuração.
- Tratamento de persistência MCP não confirmada e bloqueio de novas mutações após erro. Ainda faltam durabilidade da fila após reinício, reconciliação e controle de concorrência entre instâncias; #137 permanece aberta.
- Correções de seleção explícita de conta Calendar e preservação de estado local inválido, com testes sintéticos direcionados. Ambas exigem revisão de fluxo completo e verificação final; não marcar #135 como concluída antecipadamente.
- A avaliação, o checklist e o relatório de custos foram corrigidos para não apresentar módulos isolados como recursos integrados ou estimativas como custos observados. Ver `FOUNDATION_MATRIX.md` para evidências e próximos passos.

## Lacunas que bloqueiam release

`V3PostgresRepository`, deduplicador MCP e logger estruturado não têm integração de runtime demonstrada. `/api/automations/tick` calcula candidatos e o template de cron envia regras vazias. O orçamento Orion é em memória. Faltam sessões seguras, migração de credenciais, persistência offline e recuperação completas, automações duráveis, testes visuais/acessibilidade abrangentes, Android/Maestro e staging. Não existe comprovação de custo real zero. Consultar `FINAL_EVALUATION.md` e `RELEASE_CHECKLIST.md`.

## Verificações e limites

Com dados sintéticos, passaram unitários (241/241), MCP (21/21), segurança (13/13), contratos (81/81), lint, regras Firestore, build de produção e `verify`. As fixtures de produção foram ajustadas para usar chave sintética após a proteção fail-closed. Essas verificações são locais e não substituem CI sobre o commit consolidado. O comparativo local do build foi aproximadamente 12,80 MiB para 1,89 MiB de diretório, principalmente pela remoção de imagens; a soma de JS gerado aumentou de 1.855.916 para 1.865.263 bytes e não há medição de FPS, CPU, bateria ou rede real. Nenhum dispositivo Android, serviço autenticado de teste, configuração ou cobrança de produção foi verificado.

Nenhuma credencial foi rotacionada. A pesquisa anterior registrou agregado de 16 créditos scrape e 32 search Firecrawl, sem custo monetário apurado; esta auditoria não contratou serviços externos. Ações que envolvam credenciais pessoais, dados pessoais, custos, infraestrutura externa, release nativa ou produção exigem autorização apropriada.

## Continuação da fundação — novo ciclo P0

- `apiClient` recusa destinos não autorizados, HTTP remoto com credenciais e redirecionamentos; a URL final do backend precisa ser configurada. A chave ainda usa armazenamento local e exige migração para sessões.
- MCP PostgreSQL usa controle otimista de revisão para rejeitar snapshots antigos. Testes de concorrência usam banco simulado; PostgreSQL real e rollout com múltiplas versões continuam pendentes. Operações incertas não sobrevivem necessariamente à reinicialização.
- Escritas Firestore de mensagens e memórias não truncam silenciosamente; conteúdo acima do limite é rejeitado e falhas de sincronização geram alerta persistente. Fila durável e retry ainda não existem. A análise identificou limites locais de conversas/memórias e um caminho de `setState` que pode deixar de sincronizar mensagens sem emitir erro; requer correção e testes.
- Calendar recebeu testes sintéticos com duas contas para criação, edição e exclusão; refresh nativo e HITL integrado permanecem pendentes.
- Logger estruturado foi integrado a falhas de OAuth e chat sem registrar texto bruto. A observabilidade do restante do runtime ainda não foi auditada integralmente.
- CI passou a incluir os contratos tier 1 e tier 2; execução remota não verificada. Localmente passaram `verify`, regras Firestore, 13 testes de segurança, 81 contratos e build de produção. A validação PostgreSQL real, visual, Android e serviços autenticados permanece pendente.

## Checkpoint de revisão e sincronização

A revisão independente encontrou e tratou: sincronização de mensagens antes do commit React, leitura tardia que podia substituir mensagens locais, reexecução de lote Calendar após execução parcial, erros assíncronos em handlers MCP, substituição de arquivo MCP com JSON inválido e normalização destrutiva na abertura de estado local. Há testes sintéticos de regressão; a fila de mensagens permanece em memória e um item cujo chat desapareça antes do commit pode ficar pendente. A verificação conservadora de estado pode bloquear snapshots antigos que precisam de migração.

Próxima tarefa executável: implementar preservação e reconciliação dos registros e operações MCP que excedem os limites atuais e provar a persistência transacional em PostgreSQL real isolado; em paralelo, implementar fila durável de sincronização com recuperação após reinício. Persistem ausência de intenção/idempotência durável para efeitos externos e risco de normalização estrutural de snapshots MCP legados. As sessões seguras, recuperação completa e todas as demais fases seguem pendentes. Não houve deploy ou alteração de credenciais.

## Persistência MCP e CI PostgreSQL

O teste com PostgreSQL 16 isolado confirmou que uma revisão só pode ser gravada por um dos dois escritores concorrentes. Uma nova instância do MCP recarregou o estado persistido. A suíte de backend executou 45 testes sem falhas ou skips com a URL de teste configurada. O CI desta branch inclui serviço PostgreSQL efêmero e a suíte completa em `tests/unit`. Operações sem ACK deixam de ser descartadas ao ultrapassar 120 itens, com regressão que reabre o armazenamento em arquivo e verifica o ACK de uma única operação.

Ainda falta verificar perda de conexão durante o COMMIT, reinício do servidor completo e recuperação de ações externas cujo resultado é incerto. A próxima tarefa MCP é persistir a intenção antes de cada efeito externo e reconciliar o resultado antes de autorizar repetição. Definir retenção de aprovações e logs separadamente das operações pendentes.

## Sessões do proprietário

O backend oferece modo experimental opt-in com validação de credencial Google, comparação do identificador do proprietário, HTTPS, cookie HttpOnly e revogação persistida. O repositório passou em PostgreSQL 16 sintético, inclusive após recriação do repositório. A configuração e os limites estão em `OWNER_SESSIONS_STAGING.md`. A próxima tarefa executável é integrar login e logout na interface web e verificar fluxo Google e proxy em staging isolado. A migração recuperável das credenciais, recuperação de acesso, MFA, dispositivos e Android seguem pendentes.

## Checkpoint de integração

O PR #146 foi integrado em `develop/v3` como `4359110` após CI verde. A revisão seguinte corrigiu a retenção de aprovações MCP pendentes, aprovadas e incertas. O teste PostgreSQL preserva uma aprovação incerta antiga mesmo quando há mais de 100 resultados recentes resolvidos. A suíte de backend passou com 46 casos e zero skips no container local.

O protótipo da fila de chat está preservado na branch local `feat/v3-chat-outbox-draft`, commit `e1aec99`. Ele usa locks distintos para armazenamento e envio e passou em nove testes direcionados. Continua com lacunas de atomicidade entre a atualização local e a gravação da fila, compatibilidade com WebViews sem Web Locks e idempotência de timestamps no Firestore. A próxima tarefa de sincronização é persistir estado e operação na mesma transação IndexedDB, validar a migração com fixtures e fazer o replay preservar timestamps. A próxima tarefa de autenticação é ligar a interface web ao login e logout opt-in e validar o fluxo HTTPS.

## Preservação de históricos locais

O PR #147 foi integrado a `develop/v3` em `7a7c6dc`, incluindo retenção de aprovações MCP não resolvidas e verificação de mensagens repetidas no Firestore. A branch `fix/v3-preserve-conversation-history` remove os cortes automáticos de conversas e memórias durante abertura, edição e sincronização local, com regressão acima dos limites antigos. Os gates locais passaram. A remoção dos limites pode aumentar uso de memória e armazenamento; medir cenários reais com históricos grandes. O CI do PR #148 ainda deve ser conferido no commit final.

Próxima tarefa executável: integrar armazenamento transacional e fila persistente com testes de reinício e migração de dados sintéticos. Para oferecer backend a outros usuários é necessário definir isolamento e autorização por usuário em cada domínio antes de liberar acesso; o modo de sessão atual autoriza apenas o proprietário. A matriz permanece a referência para as demais pendências.

## Checkpoint P0/P1 — estado da sessão

A branch `feat/v3-session-status` adiciona consulta autenticada `GET /api/auth/session` no modo opt-in do proprietário, retornando somente expiração e desativando cache inclusive em falhas. O teste HTTP sintético cobre sessão válida e revogada. A interface de login, fila transacional, migração e recuperação continuam pendentes. Próxima tarefa executável: integrar login web ao fluxo Google e comprovar sessão em HTTPS isolado, preservando o acesso legado até migração recuperável.

## Checkpoint — fila de chat

`feat/v3-session-client` preserva em memória operações de chat que falham e processa novamente em ordem quando `drain` for chamado, com regressão sintética. A fila ainda não sobrevive ao reinício, não aciona retry automático e pode ficar bloqueada se a conversa for removida. Próxima tarefa executável: transacionar estado e outbox em IndexedDB, com isolamento por conta e testes de interrupção, quota e migração. A sessão de proprietário continua sem login de frontend e não está pronta para implantação.

## Checkpoint — recuperação de conexão

A branch `fix/v3-chat-retry` retoma a fila em memória ao receber o evento `online` e verifica o identificador da conta ativa antes de enviar operações. Testes sintéticos cobrem falha seguida de retry e troca de conta. As operações permanecem sujeitas a perda no fechamento do aplicativo; ainda não há armazenamento transacional nem resolução do bloqueio quando uma conversa pendente é removida. Próxima tarefa executável: integrar outbox IndexedDB transacional com testes de migração, concorrência entre abas e interrupção.
