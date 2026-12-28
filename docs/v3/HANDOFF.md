# META 3.0 — Final Handoff to Codex

## P28 local checkpoint — 2026-12-28

- Checkout `recovery/v3-foundation-gate` at `28578e9`; no commit, push, merge, deploy or production change. Existing P27 tracked/untracked work and external backups preserved. Execution checklist: `P28_EXECUTION_CHECKLIST.md`.
- Disposable PG16 at `127.0.0.1:54399/meta_mcp_test`: full `test:v3` **167/167, zero skips**. The 19 previously fake-backed memory assertions were run against real SQL. Fixed dedup parameter typing, confidence update SQL, retracted filtering and parameterized list limit. Corrected one invalid fixture expectation (one `rotina`, not two). MemoryRepository has no runtime constructor callsite identified; this is a validated library, not proof of integrated account isolation.
- Backup/restore **12/12**; runtime Orion **3/3**; Firestore Emulator, unit **262/262**, security **32/32**, contracts **81/81**, lint, lint:rules, build:prod, scanner, release-check and verify passed. `test:v3` outside PG failed because the new real-DB suite requires `MCP_TEST_DATABASE_URL`; the authoritative PG run passed. Logs: `artifacts/qa/p28-final/`.
- Android `assembleDebug` passed and `:app:testDebugUnitTest --rerun-tasks` executed **19/19** with isolated JDK 21. No APK install. Chrome/PG16 visual matrix: **100 screenshots**, **35 Axe checks with zero violations**, zero overflow/console/page/API errors; gallery: `artifacts/qa/p28-final/visual-matrix/index.html`. Functional checks include objective percentage, honest business margin and 360px headings; this does not establish every workflow or native runtime.
- Final local Chrome performance sample: server ready 1555 ms, `page.goto` DOM ready 329 ms, Navigation DCL 323 ms, FCP 588 ms; five hash transitions including a fixed 100 ms settle took 109–145 ms. Build: entry JS 372.11 kB (103.25 gzip), Firebase 579.88 kB (173.86 gzip). No Firebase architecture change without measured benefit.
- Legacy `test:e2e:v1` is **PASS — 113/113 (0 fail, 0 skipped, 67.1s)** in the final consolidated run after P28 closure and CI portability cleanup (up from 83/113 → 93/113 → **113/113**). Consolidated local gates: `git diff --check` PASS, `lint` PASS, `lint:rules` PASS, `build:prod` PASS, `test:unit` PASS, `test:security` **32/32**, `test:contracts` **81/81**, `test:v3` PG16 **167/167 (0 skips)**, `test:mcp` PG16 **35/35 (0 skips)**, `v3_pg16_full_integration` **2/2**, Firestore Emulator **4/4**, `security:secrets` **0 leaks**, `release:check` (`app v2.0.0 / web v2.6.10`). Operational P29 checklist: `docs/v3/P29_OPERATIONAL_CHECKLIST.md`. Android debug APK preserved at `android/app/build/outputs/apk/debug/app-debug.apk` (not installed).

### P29 external procedure (requires owner-controlled environments)

1. Connect Galaxy A16 to an authorized QA host; verify debug application ID, Keystore/biometric migration, Health Connect permissions/revocation and OTA crash/restart with synthetic data. Do not install from this session.
2. Provision isolated staging with separate Neon database, Render service, Cloudflare Worker/R2 and Firebase project; inject new secrets through each provider's secret store. Rotate any credentials known compromised before use. Verify OAuth redirects, Gemini/Tavily availability and GitHub integration with least privilege.
3. Snapshot staging first; run migrations, authenticated cross-account tests, encrypted backup export/import, selective restore and remote rollback; compare checksums and recover from an injected interruption. Record logs without secrets.
4. Start a dated 14-day real stability log only after staging and device gates pass. Record daily availability, sync, errors, cost and recovery checks. No day is credited by this local session.

## Atualização P27 — 2026-12-27

- Branch `recovery/v3-foundation-gate`, sem commit/push/merge/deploy. O checkout real usa ativação nativa adiada (`registerType: prompt`, `skipWaiting: false`, `clientsClaim: false`) com aviso visível nas abas V3; o Workbox mantém precache e `/api/` `NetworkOnly`.
- Matriz reproduzível: `node scripts/qa/pwa-deferred-update.mjs`. Três execuções completas em Chrome instalado/perfil persistente passaram instalação defeituosa → V3 preservada → retry waiting → CDP `activated` → duas abas V4 → restart → offline → IndexedDB/outbox por conta → `/api/` sem Cache Storage. A versão mais recente do retry foi identificada antes do restart e confirmada terminal após o restart. Evidências e screenshots em `artifacts/qa/p27-final/`.
- Gates: lint, lint:rules, unit 262/262, security 32/32, contracts 81/81, build:prod, verify/release-check e scanner 0 achados; persistência focada 8/8. Verify MCP 33 pass/2 skip sem PG real. O `activating` antigo de `autoUpdate` não teve causa interna demonstrada; este protocolo passou sem forçar ativação.
- P28 permanece parcial: integrações externas, performance medida e auditoria funcional ainda exigem evidências. P29 segue bloqueada por staging/restore/rollback remoto, Android físico/Health Connect, QA final e 14 dias reais de estabilidade. As seções anteriores abaixo preservam o histórico do fluxo antigo e não substituem a evidência nova.

## Final Closure — estado observado em 2026-12-27

### Revalidação de gates desta etapa

- Branch `recovery/v3-foundation-gate`; código Health Connect validado no commit `073b0baa4093cc2c928234d3075a0d3c0cd75f75`. PR #167 Draft para `develop/v3`, sem merge.
- Chrome instalado/headless com perfil persistente: falha de instalação V4 deixou V3 e IndexedDB/outbox intactos. Após restart, retry em duas abas gerou `controllerchange` em ambas; o worker V4 controlou as abas e serviu seu asset versionado online e offline. Contudo, `registration.active.state` ficou `activating` na leitura terminal, sem confirmação estável de `activated`; a assertion estrita falha, P27 permanece bloqueada. Tirar fetch repetido do polling não alterou o resultado. `skipWaiting` e `clientsClaim` estão no worker; a causa interna exata da ativação não terminal não foi isolada, portanto sem atribuição especulativa. Evidência: `scripts/qa/pwa-update-recovery.json`.
- PostgreSQL 16 temporário descartável: MCP + bridge V3 (8 domínios) + Health Connect, **9/9 passou, zero skips**. Health Connect persiste consentido no domínio Health, deduplica por conta/dia, sobrevive recriação do router, respeita isolamento e permite exclusão; 3 testes exercitam essa rota, sem Health Connect físico.
- Web: verify (262 unitários, MCP 33/2 skip sem URL PG), lint rules, security 32/32, contracts 81/81, Firestore Emulator 4/4, build:prod, release-check e secret scan 0 passaram. Android build debug e 19 JVM passaram; APK isolado não foi instalado e ADB não encontrou dispositivo.
- QA visual atual: Playwright + Chrome, 100 capturas em 10 superfícies × 5 temas × desktop/mobile; 35 auditorias Axe WCAG 2.1 AA sem violações, sem overflow, erro de página/console ou falha API. Galeria `artifacts/qa/final-closure-2026-12-27/index.html`; matriz `visual-matrix/index.html`; ZIP `artifacts/qa/final-closure-2026-12-27/META3-final-closure-QA-v2.zip` (~19,3 MB).
- `vendor-firebase` permanece 579,88 kB (173,86 kB gzip); FPS não medido. Teste local não rastreado `tests/unit/v3MemoryPostgres.test.ts` reprova 10/19 usando `createStatefulV3FakePool`, cujo fallback devolve `rows: []` e não implementa SQL `memories`. Um smoke de `MemoryRepository` (initialize/save/list/stats/delete) em PG16 descartável passou 1/1, então as falhas observadas vêm do test double inadequado; os 19 cenários não foram reexecutados em PG real. Arquivo mantido intacto; sem origem Git, timestamp local 2026-12-22. P27, QA físico, staging/restore remoto e 14 dias de estabilidade impedem RC aprovado.

- **Git/PR:** branch `recovery/v3-foundation-gate`, entrada `52812fe`; PR #167 continua Draft, base `develop/v3`, sem merge. CI #322 e Security #297 passaram no HEAD `52812fe`; Vercel também consta success. Alterações antigas locais permanecem sem stage. Nenhum código desta verificação foi publicado.
- **P27:** limite de investigação respeitado. Em Chrome instalado/headless com perfil persistente, a instalação injetada falhou e V3 + IndexedDB/outbox sintéticos sobreviveram. O retry correto deixou V4 em `waiting/installed`, manteve V3 ativo, não emitiu `controllerchange` e não serviu V4 offline. O teste anterior tinha corrida: lia `registration.active` antes de `fetch` assíncrono e julgava uma referência antiga; além disso, passava timeout ao slot de argumento de `waitForFunction`. O teste agora julga o worker atual depois do fetch e mantém assertions estritas. Evidência: `scripts/qa/pwa-update-recovery.json`; P27 continua bloqueado. Workbox documenta que `skipWaiting` pode mudar a ativação antes de páginas antigas fecharem e pode quebrar carregamento lazy; preservar V3 é o comportamento seguro até uma correção validada.
- **PostgreSQL 16:** banco local temporário descartável, sem dados pessoais: `mcpPostgresReal.test.ts` e `v3UnifiedApiBridge.test.ts`, **6/6 pass, 0 skips**. Cobriu sessão MCP após recreação/revogação/expiração, conflito de snapshot, migrações/round-trip de 8 domínios e isolamento entre contas. A suíte `test:mcp` normal ainda tem 2 skips por desenho quando a URL de PG não é injetada; os dois foram executados separadamente contra PG16 real.
- **Android:** `assembleDebug testDebugUnitTest` passou com JDK 21 e Android SDK locais isolados. APK atual: `android/app/build/outputs/apk/debug/app-debug.apk`, `app.metafoco.android.v3debug`, versionName `2.0.0`, minSdk 26, target 36. `adb devices` vazio; não instalado. Health Connect lê agregados e tem disponibilidade/permissões/revogação, mas **não importa nem persiste dados**, não deduplica e não tem prova funcional em dispositivo. API 24–25 (Android 7) não são suportadas.
- **Gates locais:** `verify`, lint rules, security **32/32**, contracts **81/81**, Firestore Emulator **4/4**, build:prod, secret scan **0 findings** e release-check passaram. Unit **262/262**. `verify` reporta MCP **33 pass/2 skip**; PG real em separado passou 6/6. APK build/JVM Gradle passaram. PWA falhou nas assertions de retry/ativação. Sem validação visual integrada nova, teste físico, backup remoto/restauração em R2 ou staging externo.
- **Limites e segurança:** Firebase chunk **579.88 kB (173.86 kB gzip)** segue acima do aviso de 500 kB; nenhuma refatoração ou FPS foi alegado. Gemini/Tavily não têm credenciais válidas configuradas para esta execução; Orion retorna indisponibilidade honesta sem provider. Nenhum serviço externo, billing, produção, OTA ou APK distribuído foi alterado.
- **Próximo passo técnico:** corrigir/validar a ativação do SW sem trocar para bundle incompleto; depois conectar o Galaxy A16 e autorizar a instalação isolada para QA nativo. Importação Health Connect exige consentimento, persistência/deduplicação/exclusão e teste com dados sintéticos. Só reavaliar RC após esses gates e staging/backup/rollback reais.

## Final Sprint — continuidade atual (2026-12-27)

- **Git:** branch `recovery/v3-foundation-gate`, entrada `ec0e0e2`, quatro commits locais anteriores preservados. P27 recovery continua com evidência negativa da assertion terminal em `scripts/qa/pwa-update-recovery.json`; não relaxar o gate.
- **PWA:** o teste confirmou falha instalada preserva V3, dados IndexedDB/outbox, restart, duas abas controladas e asset V4 online/offline. A referência anterior ficou `redundant`; a atual foi observada `activating`. Não há causa comprovada nem critério terminal verde. Última tentativa da rodada concluída.
- **Android:** minSdk 26 autorizado e aplicado; Android 7/API 24–25 não é suportado. Health Connect 1.1.0 usa SDK oficial para disponibilidade, permissões/read agregados e revoke. Build debug + 19 testes JVM passaram com JDK 21 local isolado. APK `.v3debug` não foi instalado; A16 ainda precisa ser conectado/autorizado por USB. Backend local sintético, apenas debug, aceita localhost e pode ser ligado via `adb reverse tcp:3000 tcp:3000`.
- **Orion/P28:** ToolExecutionEngine conectado ao endpoint read-only de contexto com scope e filtro por conta; pipeline existente conectado com consentimento, custo/limite, cancelamento e provider server-side opcional. Sem provider retorna 503 honesto; mocks são identificados nos testes. Observability integrado ao middleware/API e Orion. Tavily sem provider/falha não fabrica mais referências.
- **Gates:** lint/rules, unit 262/262, contracts 81/81, security 32/32, MCP 33 pass/2 skip (testes reais de PostgreSQL sem URL/serviço), Firestore Emulator 4/4, build:prod, release-check, secrets scan 0, Android build + 19 JVM. PWA terminal assertion falha; sem visual matrix/Android físico/PostgreSQL real nesta rodada.
- **Performance:** entry 370.57 kB (102.86 gzip), Firebase 579.88 kB (173.86 gzip). Não refatorado; métrica anterior de FCP/DCL é amostra única e não comprova FPS.
- **Externo:** staging e providers sem credenciais/sessões de staging disponíveis. Sem deploy, OTA, billing, produção ou instalação no aparelho. Commits `6fa3e81`, `29ba759`, `532762c`, `e8befb9` publicados; PR #167 draft/no merge. CI #321 queued e Security #296 in progress na consulta.

### Registro histórico P27 recovery + início P28

- Chrome instalado/headless com perfil persistente. Falha de instalação V4 observada como `redundant`; V3 e dados sintéticos sobreviveram ao restart offline. No retry, `updatefound → installed → activating → controllerchange` foi registrado nas duas abas. O worker/asset V4 foi servido e sobreviveu ao modo offline, mas a assertion do estado terminal falhou porque `registration.active.state` foi observado como `activating`. P27 continua incompleto.
- Diagnóstico sustentado: `registerType: 'autoUpdate'` força Workbox `skipWaiting`/`clientsClaim`; a transição pode pular rapidamente o estado observável `waiting`, e `controllerchange` chegou enquanto o novo worker ainda estava `activating`. O teste anterior aguardava `waiting` e podia perder a transição. A permanência observada em `activating` ainda não tem causa comprovada; manter a falha e não relaxar assertions.
- O SHA-256 do worker V4 limpo, de recuperação e servido coincidiu; a variante com fault injection diferiu. `/api/` sintético não foi encontrado no Cache Storage; IndexedDB/outbox sintéticos por `qa-a` e `qa-b` permaneceram separados. Offline foi simulado em Playwright; não houve corte físico de rede nem validação de instalação pela UI.
- P28 inicial: correção High vincula `ownerSession.sub` à conta autenticada e bloqueia divergência em Finance e Orion (403); segurança 32/32 e lint passaram. Removido o probe Firestore disparado no import, mas fluxos de Auth/Firestore ainda podem comunicar externamente. Orion pipeline, ToolExecutionEngine e observability engine não têm callsite de runtime identificado; Research sem provider retorna indisponibilidade honesta. Detalhes em `CURRENT_STATUS.md`.
- Android: Galaxy A16 não conectado/autorizado; nenhum APK instalado. Para retomar, conectar USB, habilitar Depuração USB e autorizar ADB. Identificador debug `app.metafoco.android.v3debug`; minSdk 24. Emulator bloqueado por virtualização ausente/imagem inexistente; build fresco também precisa JDK 21 (host tem JDK 17). Não alterar BIOS/Windows.
- Health Connect oficial requer `minSdk 26`; serviço fica disponível a partir do API 28. Elevar o mínimo exclui Android 7/API 24–25. Decisão técnica do proprietário: aceitar minSdk 26 para a integração oficial ou manter 24 e adiar Health Connect. Não usar override de manifest.
- Retomada ADB segura (não executar instalação sem autorização):
  ```powershell
  $adb = "$env:USERPROFILE\.gemini\antigravity\scratch\meta-v3-local-toolchain\android-sdk\platform-tools\adb.exe"
  & $adb devices -l
  & $adb reverse tcp:3000 tcp:3000
  # apenas após autorização explícita para instalar o build debug isolado:
  # & $adb install -r .\android\app\build\outputs\apk\debug\app-debug.apk
  # & $adb shell monkey -p app.metafoco.android.v3debug 1
  # & $adb logcat -s AndroidRuntime Capacitor/Console
  # & $adb reverse --remove tcp:3000
  ```
  Usar somente backend local sintético em porta 3000; `adb reverse` expõe esse backend apenas ao aparelho conectado e não muda o APK de produção. Validar com dataset sintético: Keystore/biometria registrada, haptics, notificações, deep link, back/teclado/safe areas, foreground/background, encerramento forçado/reabertura, offline/reconexão e OTA assinada/rollback. Não enviar saúde pessoal a serviço externo.
- Ambiente host: `npm run android:build:debug` gerou bundle web, mas o wrapper npm no Windows tentou chamar `./gradlew`; execução direta de `gradlew.bat assembleDebug` não passou por falta de SDK path configurado no primeiro comando e depois por JDK 21 ausente (host tem JDK 17). O APK debug já existente é anterior a esta tentativa; não foi instalado.
- Não commitado nem enviado nesta etapa; PR #167 segue draft, sem merge.

> [!IMPORTANT]
> **AVISO OBRIGATÓRIO AO CODEX (SEGURANÇA):** Antes de qualquer aprovação final da V3, **lembre explicitamente o Gustavo** de revogar e rotacionar todas as credenciais temporárias/expostas anteriormente em chat (listadas por nome em `META3_CODEX_HANDOFF/ENV_INVENTORY.md`), sem imprimir seus valores.

## 1. Estado do Repositório & PR

- **Checkout local:** `C:\Users\Gusta\.gemini\antigravity\scratch\MetaFocoAppPessoal`
- **Branch ativa:** `recovery/v3-foundation-gate`
- **HEAD local de entrada (antes das mudanças P26/P27):** `fb5f61c` (`fb5f61c5e2e50fc949479f616cdb768bd723af66`)
- **HEAD remoto (`origin/recovery/v3-foundation-gate`):** `fb5f61c` (`fb5f61c5e2e50fc949479f616cdb768bd723af66`) — os sete commits preservados foram publicados após autenticação oficial pelo Git Credential Manager.
- **PR Draft:** `#167` → `develop/v3` (`https://github.com/Guuh-dev/MetaFocoAppPessoal/pull/167`), linked to Issue `#168` for remaining P26/P27 acceptance criteria.
- **Invariantes preservadas neste checkpoint:** `main`, produção (`metafocoapppessoal.onrender.com`), publicação OTA/APK e billing intocados; `META_APP_VERSION = '2.0.0'` (`META_WEB_VERSION = '2.6.10'`). Alterações Android locais autorizadas ficaram na branch V3 e no applicationId `.v3debug`.

### Commits preservados no branch recovery (em ordem)
1. `b74ecfe` — `feat(v3): connect all 9 domain routers to PostgreSQL 16 unified bridge`
2. `17dec0a` — `feat(spaces): add independent API-backed META Spaces and connected Command Center`
3. `dc0cfbd` — `docs(v3): record Round 13.6 PostgreSQL integration and visual QA evidence`
4. `7e0fe35` — `fix(v3): infer objective quantity progress and omit unproven business margin`
5. `0818cb0` — `feat(polish): refine Liquid Glass depth, motion primitives, and specialized workspaces`
6. `cf061ee` — `docs(v3): record Round 13.7 Polish Pass QA and 0-violation Axe results`
7. `fb5f61c` — `docs(v3): finalize Codex handoff checkpoint after Round 13.7`
8. `9b1461b` — `fix(security): allow configured Firebase key in Android bundle scan`
9. `d34042a` — `fix(android): isolate V3 debug app identity`

---

## 2. Estado Individual P0–P25

| Fase | Estado | Resumo objetivo |
| :--- | :--- | :--- |
| **P0–P5** | Concluído local | Fundação, auth fail-closed, sessões, outbox, backup AES-256-GCM, regressões Firestore (`4/4` emulator). |
| **P6** | Concluído local | Orion Intelligence, `agentContracts`, Memory Core, Context Engineering, intenção, proveniência e isolamento. |
| **P7** | Concluído local | Model Router, Model Registry, Provider Adapters, Cost Governor, reservas atômicas, fallback e telemetria. |
| **P8** | Concluído local | Agent Engine integrado ao runtime (`/api/orion/intelligence/*`). |
| **P9** | Concluído local | Research Engine com SSRF hardening + magic bytes; pesquisa pública retorna `unavailable` honesto sem provedor real. |
| **P10** | Concluído local | MCP 3.0 Capabilities Registry (`GET /api/mcp/capabilities`) + testes PostgreSQL 16 (`35/35`). |
| **P11** | Concluído local | Integration Hub (`/api/integrations`, 9 conectores com status honestos). |
| **P12** | Full-Stack PG16 | Finanças (`/api/finance` + `FinanceWorkspace.tsx`), centavos inteiros, SVG interativo, `role="group"`, categoria real. |
| **P13** | Full-Stack PG16 | Estudos (`/api/study` + `StudyWorkspace.tsx`), disciplinas, revisão espaçada tátil sem cartões demo. |
| **P14** | Full-Stack PG16 | Dev (`/api/dev` + `DevWorkspace.tsx`), heatmap 84 dias real com legenda/tooltips, handoffs, GitHub honesto. |
| **P15** | Full-Stack PG16 | Negócios (`/api/business` + `BusinessWorkspace.tsx`), MRR/ARR/Setup separados, CRM Kanban, margem honesta (`null` sem custos). |
| **P16** | Full-Stack PG16 | Saúde (`/api/health-module` + `HealthWorkspace.tsx`), 3 `ActivityRing`, hidratação rápida, Health Connect `unavailable` (P26). |
| **P17** | Full-Stack PG16 | Objetivos (`/api/objectives` + `ObjectivesWorkspace.tsx`), `8/10 → 80%` corrigido, layout Things 3 com `SmoothCollapse`. |
| **P18** | Full-Stack PG16 | META RPG (`/api/rpg` + `V3CommandOverlay.tsx`), XP idempotente, toggle gamificação, zero penalidade por descanso. |
| **P19** | Full-Stack PG16 | Command Center (`CommandCenterView.tsx` lendo `/api/command-center/briefing`) separado da `CommandPalette` (`Ctrl+K`). |
| **P20** | Concluído local | `V3DomainPgRepository` + `V3UnifiedApiBridge` conectados a **todos os 9 roteadores** + arquitetura independente `META Spaces`. |
| **P21** | Concluído local | Lazy code-splitting em `App.tsx` e `docs/v3/PERFORMANCE_REPORT.md` (build Vite ~`731ms`). |
| **P22** | Concluído local | `DesignSystem.tsx` (`ActivityRing`, `AnimatedProgressBar`, `EditorialMetricCard`) + `.meta-glass-*` em `src/index.css`. |
| **P23** | Concluído local | Auditoria Axe WCAG 2.1 AA: **0 / 35 violações** em TODOS os 5 temas (`obsidian`, `claude`, `sage`, `terracotta`, `glass`). |
| **P24** | Parcial (local pronto) | `r2BackupAdapter.ts` (`6/6`) e runbooks prontos; provisionamento externo (Neon/Render/Cloudflare/R2/OAuth) pendente. |
| **P25** | Concluído local | `observabilityEngine.ts` (`5/5`) + `docs/v3/OBSERVABILITY.md`. |

---

## 3. Resumo das Rodadas 13.5, 13.6 e 13.7

- **Rodada 13.5 (Experience & Integration Overhaul):** `DESIGN_RESEARCH.md`, `v3UnifiedApiBridge.ts` (`4/4` PG16), remoção de jargões internos/demo flashcard/nome hardcoded, ZIP `round-13.5-visual-qa.zip` (`7,41 MB`).
- **Rodada 13.6 (Integration Lockdown & META Spaces):** todos os 9 roteadores conectados ao `V3UnifiedApiBridge` (PG16 real, fail-closed em produção sem `DATABASE_URL`), `src/services/v3ApiClient.ts` (zero `localStorage` canônico), `SpacesLauncher`, `WorkspaceShell` e 7 workspaces independentes, E2E live Playwright + PG16 (`13/13 PASS` incluindo criação UI → HTTP 201 → 2º contexto → edição HTTP 200 → restart `server.mjs` → durabilidade → isolamento entre contas), `90` screenshots, `0` violações Axe, ZIP `round-13.6-visual-qa.zip`.
- **Rodada 13.7 (The Polish Pass):**
  - Bug `Objectives 8/10 → 80%` corrigido na causa raiz (`server/objectives/objectivesEngine.ts`).
  - `Business` margem bruta honesta (`null` / *"Custos não informados"* quando zero custos cadastrados) + amostra real na conversão.
  - Liquid Glass real em `src/index.css` (`.meta-space-canvas`, `.meta-glass-card`, `.meta-glass-card-hero`, `.meta-glass-pill`, `.meta-glass-sidebar`) sobre base opaca `#050811` (zero vazamento de onboarding, sem blur animado pesado).
  - Header mobile em 2 linhas (`WorkspaceShell.tsx`) eliminando truncamento `Meu Un...` em `360px` e `390px`.
  - `ActivityRing` com sweep elástico + pulso discreto em `100%`, `AnimatedProgressBar` GPU, gráfico SVG de Finanças com tooltip interativo e `role="group"`, heatmap 84 dias em Dev com meses/legenda/tooltips, flashcards táteis em Estudos e mini-chat guiado local em `OrionDiscoveryView.tsx`.
  - `100` screenshots (10 superfícies × 5 temas × D+M) + `10` pares antes/depois + `5` frames de animação + `discovery-360.png`; **`0` overflow**, **`0` erros de console/página/API**, **`0 / 35` violações Axe**, ZIP `round-13.7-polish-qa.zip` (`19,2 MB`).

---

## 4. Arquitetura, Banco Local e Artefatos

- **Fluxo canônico:** `Workspace UI → src/services/v3ApiClient.ts → Express Router autenticado → V3UnifiedApiBridge → V3DomainPgRepository → PostgreSQL 16`.
- **PostgreSQL 16 local isolado (sem admin/UAC, zero custo):**
  - Pasta: `C:\Users\Gusta\.gemini\antigravity\scratch\meta-pg16`
  - Script runner: `node C:\Users\Gusta\.gemini\antigravity\scratch\meta-pg16\run-pg16-tests.mjs "<comando>"`
  - Banco temporário: `127.0.0.1:54399/meta_mcp_test`
- **Playwright + Axe local (usa Chrome do sistema):**
  - Pasta: `C:\Users\Gusta\.gemini\antigravity\scratch\meta-qa-pw`
  - Script Rodada 13.7: `run-round137-polish-qa.mjs`
- **Artefatos de QA (Rodada 13.6 & 13.7):**
  - `C:\Users\Gusta\.gemini\antigravity\brain\6f804ced-8a6b-4754-b38d-8a253fb5fda9\artifacts\qa\round-13.7-polish-qa.zip` (`19,2 MB`, também copiado para `META3_CODEX_HANDOFF/` na Área de Trabalho)
  - `C:\Users\Gusta\.gemini\antigravity\brain\6f804ced-8a6b-4754-b38d-8a253fb5fda9\artifacts\qa\round-13.7\index.html`
  - `C:\Users\Gusta\.gemini\antigravity\brain\6f804ced-8a6b-4754-b38d-8a253fb5fda9\artifacts\qa\round-13.6-visual-qa.zip` (`7,55 MB`)

---

## 5. Limitações Conhecidas & Pendências Externas

### Continuidade P26/P27 — atualização após `d00350fe`

- **OTA (implementação local):** envelope assinado ES256 (ECDSA P-256/SHA-256), payload canônico em base64url e raiz pública pinada em `OtaManifestVerifier` no APK. O plugin verifica assinatura, janela, canal, schema, versão nativa, tamanho e SHA-256; bloqueia replay/downgrade e só aceita rollback assinado ao bundle anterior confiável. Journal é gravado com fsync antes do swap e recuperado no próximo startup; falhas de gravação de preferências restauram o bundle anterior. O build validou compilação, sem crash-injection em dispositivo. Chave de QA/staging em `~/.meta-vault/meta-ota-p256-staging.pem`, ACL limitada ao usuário e fora do checkout. Bundle preview, sequência posterior, rollback assinado e verificação pública passaram; nada publicado. Rotação da raiz exige APK nativo novo.
- **Android:** `MetaSecurity` usa AES-GCM via Android Keystore, migração lazy da API key e bloqueio opcional `BiometricPrompt`. Build debug e 19 testes JVM passaram (`OtaTransactionRecoveryTest` 9; `OtaInstallPolicyTest` 5; testes nativos existentes 5). Host tem platform 36/SDK Manager/ADB e ~71 GB livres, mas firmware virtualization e hypervisor estão desabilitados; Emulator não instalado. Não baixamos imagem grande sem aceleração. Sem device/emulador, nenhum recurso nativo foi testado em runtime.
- **Health Connect:** bloqueado por compatibilidade: `androidx.health.connect:connect-client:1.1.0` declara `minSdk 26`; não aumentamos o mínimo 24 nem usamos `tools:overrideLibrary`. A UI permanece honesta e não importa dados.
- **PWA:** Chrome headless com perfil persistente: cold boot offline, snapshots/outbox sintéticos separados por `accountId`, update normal do asset `qa-v3→qa-v4` e resposta sintética `/api/` fora do Cache Storage. Fault injection rejeitou um SW install; worker antigo e IndexedDB/outbox sobreviveram a restart offline. O retry após essa falha não ativou o asset esperado nesta rodada. Não houve instalação via UI nem interrupção física de rede/dispositivo. SW gerado tem `skipWaiting`, `clientsClaim`, precache Workbox e `NetworkOnly` para `/api/`.
- **Performance:** `ChatView` lazy reduziu entrada `index` de 649,42 kB (gzip 165,64) para 370,79 kB (gzip 102,95); `ChatView` isolado pesa 289,02 kB (gzip 66,93). `vendor-firebase` segue 579,88 kB (gzip 173,86); Auth/Firestore são importados pelo bootstrap e a assinatura de sessão inicia ao montar `App`. Divisão adicional sem separar inicialização de auth pode atrasar login/sync, então ficou sem refatoração especulativa. FCP ~620 ms e DCL ~226 ms em uma captura headless offline; sem resultado de FPS ou Android.
- **QA atual:** `artifacts/qa/round-p26-p27/`, pacote `artifacts/qa/round-p26-p27-qa.zip`; capturas online/offline persistentes em 390×844, JSON e script. Há perfil sintético apenas; sem dados pessoais.

- **Round 2 commits:** `be464ef` — JVM fault injection e política OTA anti-replay/downgrade; `6684847` — estado e evidências P26/P27. Ambos publicados na branch autorizada.
- **PR #167:** aberto, draft, base `develop/v3`, vinculado à Issue `#168`; HEAD `6684847`. Checks PR CI #319 e Security #294 concluíram sucesso. Nenhum merge executado.
- **P26 (parcial):** build debug e 19 testes JVM Android passaram; emulador bloqueado no host por virtualização firmware/hypervisor desabilitados (não baixamos imagem). Sem runtime de Keystore/BiometricPrompt/notificações/deep link/haptics/lifecycle. Health Connect segue bloqueado pelo `minSdk 26` da dependência oficial; o app fica em `minSdk 24`.
- **P27 (parcial):** Chrome headless confirmou update normal, offline/restart e preservação de IndexedDB/outbox sintéticos; falha injetada no install preservou o worker anterior. Retry após esse erro não confirmou a versão nova; instalação por UI e interrupção física não testadas.
- **Risco OTA:** assinatura e recovery têm teste JVM/fault injection, mas ainda não tiveram crash-injection em Android. Revisar e provar retry após install failure no navegador; gerir rotação da raiz antes de liberar OTA.
- **Build web:** `npm run build:prod` passou. Chunk inicial caiu de 649,42 para 370,80 kB; `vendor-firebase` segue 579,88 kB (173,86 kB gzip), portanto o warning de chunk continua.
- **Figma MCP:** autenticado como plano `starter` com assento `View` (somente leitura).
- **Video WebM:** `ffmpeg` não está instalado localmente; QA da Rodada 13.7 usou sequência real de frames de animação.
- **Configurações externas pendentes (staging gratuito):** Neon `meta-v3-staging` (`meta_staging`), Render `meta-v3-staging`, Google OAuth staging, Cloudflare Cron Worker, R2 replica, provedor de pesquisa pública (`TAVILY_API_KEY`) e Health Connect (P26).

---

## 6. Próximas Rodadas

1. **Validar P26 em runtime:** obter emulador/telefone de QA sem instalar no aparelho pessoal; exercitar Keystore, biometria, API key, intents/back, notificações e interrupção. Health Connect exige decidir compatibilidade para `minSdk 24` sem forçar a dependência `minSdk 26`.
2. **Fechar P27:** confirmar instalação PWA em janela de Chrome com UI, lifecycle de update interrompido/retomado e verificação OTA no Android; manter canal preview isolado.
3. **P28 Auditoria Independente + P29 Release Candidate:**
   - Revisão independente de segurança, privacidade, acessibilidade, persistência PG staging e rollback.
   - Confirmar rotação/revogação de **todas** as credenciais temporárias antes do merge/promoção final da V3.

## 7. Checklist de Rotação de Credenciais (Obrigatório antes da aprovação final)

- [ ] GitHub PAT temporário compartilhado em chat.
- [ ] Neon `DATABASE_URL` antiga (`neondb` / `neondb_owner`).
- [ ] Gemini API Key (`GEMINI_API_KEY`).
- [ ] Google OAuth Client Secret (`GOOGLE_CLIENT_SECRET`).
- [ ] Tavily API Key (`TAVILY_API_KEY`).
- [ ] Quaisquer chaves de staging/preview criadas durante testes manuais.
