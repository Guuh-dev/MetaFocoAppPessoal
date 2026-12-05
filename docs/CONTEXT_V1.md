# META — Contexto completo e próximos passos (handoff)

> Atualizado em 2026-12-04. Leia este arquivo inteiro antes de mexer em qualquer coisa.
> Idioma com o usuário: **português (pt-BR)**, respostas concisas. Usuário: Gustavo (GitHub `Guuh-dev`).

## 1. O projeto

**META** é um app pessoal de produtividade gamificada (missões, hábitos, foco, XP/moedas/ranks, revisão de domingo, assistente de IA "Orion", sincronização com Google Calendar/Gmail, WhatsApp).
Repo: `Guuh-dev/MetaFocoAppPessoal` (privado). Stack: React + Vite + TypeScript + Tailwind, backend Express (`server.ts`, `serverIntegrations.ts`), Firebase (Auth/Firestore), Gemini (IA), PWA com Workbox.

Objetivo atual: transformar o PWA (`v0.7.0`) em um **app Android nativo `v1.0.0`** de verdade, com widget, notificações nativas, OTA e APK próprio, CI/CD completo no GitHub Actions.

## 2. Histórico da conversa (cronológico)

1. **Animação de boas-vindas parada** no celular (screenshot do Chrome): o mini gif/vídeo não animava. Corrigido (animação recortada; modo economia de bateria / reduced-motion não pausa mais).
2. **Otimização:** a animação demorava segundos para aparecer. Usuário perguntou se fazer só com código seria mais rápido. Resposta: sim → substituí vídeo/webp de vários MB por um **canvas 60fps em código puro** (`src/components/WelcomeMorphIllustration.tsx`), aparece instantaneamente. Já está no `main` (commit `52623ee`).
3. **"Como virar app real no celular?"** Pelo navegador só existe web, sem vínculo com o sistema.
4. Decisão: **app nativo, com certeza**. Planeja widgets e integrações de sistema. Regras: **sempre atualizar o GitHub; mudanças grandes/versões → branch/fork + PR + tag/release**.
5. Decisões fechadas:
   - Nome de pacote profissional: **`app.metafoco.android`**, nome do app **META**.
   - **Capacitor + camada nativa Kotlin**.
   - **GitHub Actions completo e perfeitamente configurado**, tudo testado até passar. O usuário mostrou os actions de **outro app dele ("Nexus")** como referência de escopo (OTA, APK, etc.) — **trocar "Nexus" pelo nome do nosso app**; depois esclareceu: *não precisa se inspirar no Nexus; criar no repo do META, o mais otimizado e profissional possível*.
   - Usou `/teamwork` (orquestradores de agentes). Vários morreram por cota (`resource_exhausted`) / restart da VM. Trabalho em disco foi preservado.
6. Fase atual: o agente seguiu sozinho (sem teamwork) implementando em passos pequenos com commit/push frequente.
7. **Incidente de branch:** durante o trabalho, o usuário (ou outra ferramenta dele, fuso -0300) empurrou 2 commits na `feat/native-android-v1` com implementação paralela. Resolvido por merge: base remota + minha config Gradle/OTA/ícones/testes (ver §5).
8. Pedido atual: este documento, para o usuário "botar o outro chat pra trabalhar".

## 3. Estado do repositório

- `main` = `52623ee` (v0.7.0 + animação instantânea). **Nada de v1 está no main ainda.**
- Branch de trabalho: **`feat/native-android-v1`** (pushada; HEAD ≈ `8c8e616`). **Sem PR aberto ainda. Sem tag. Sem workflows.**
- **Aviso de conflito:** se outro chat/pessoa também commita nessa branch, **faça `git fetch` e `git pull --rebase` antes de trabalhar** e avise o usuário. Já houve colisão uma vez.
- Branch local de backup do agente anterior: `backup/meta-agent-m2` (só na VM do agente anterior, pode não existir).

### Arquivos importantes já na branch
| Área | Arquivos |
|---|---|
| Backend prod | `server.ts` (auth `/api/*` via `META_API_KEY`, CORS, proxy OTA `/api/ota/manifest|bundle`), `serverIntegrations.ts` (`WA_AUTH_DIR`), `Dockerfile` (3 estágios, non-root, healthcheck), `docker-compose.yml`, `.dockerignore`, `.env.example` |
| Cliente API | `src/services/apiClient.ts` (URL do backend + API key, `normalizeBackendUrl`, `testServerConnection`), `src/constants/release.ts` |
| Android | `android/` (Capacitor 8.6.3, AGP 8.13, Gradle wrapper 8.14.3, Kotlin 2.0.21, minSdk 24, compile/target 36, JDK 21), `capacitor.config.ts` |
| Kotlin | `MainActivity.kt` (registra plugins, **restaura bundle OTA no boot + rollback automático**), `MetaNativePlugin.kt` (`syncWidgetSnapshot`, `shareTextFile`), `MetaWidgetProvider.kt`, `MetaOtaPlugin.kt`, `OtaBootGuard.kt`, `OtaSemver` |
| Widget | `res/layout/widget_meta_home.xml`, `res/xml/meta_widget_info.xml`, `res/drawable/widget_bg_{dark,light}.xml` |
| Web nativo | `src/services/{nativeBridge,widgetSync,nativeNotifications,otaService}.ts`, hooks em `src/App.tsx` (tema da status bar, splash, snapshot do widget, deep links, botão voltar, notificações) |
| OTA scripts | `scripts/build-ota-bundle.mjs`, `scripts/rollback-ota-manifest.mjs`, `scripts/verify-v1-baseline.mjs` (JS válido; reescritos) |
| Testes | `src/utils/*.test.ts` (79 unitários), `src/utils/widgetSnapshot.test.ts`, Kotlin `android/app/src/test/.../MetaNativePluginTest.kt`, `tests/e2e/v1/{helpers,tier1_features,tier2_boundaries}.test.ts` |
| Planejamento | `PROJECT.md` (F01–F18, contratos de interface), `docs/ANDROID_1.0.0.md`, `android/README.md` |

### Verificado por último
- `npx tsc --noEmit` ✅, `npx tsx --test src/utils/*.test.ts` **79/79** ✅
- `cd android && ./gradlew --no-daemon :app:testDebugUnitTest :app:assembleDebug` ✅ (APK debug ~9 MB)
- Scripts OTA reescritos: **NÃO testados de ponta a ponta** (rodar build + build com `--previous-manifest` + rollback).
- Docker build/smoke test **não feito**.
- E2E v1 tier1/tier2 **não rodados contra o estado atual** (podem exigir ajustes de nomes/contratos).

## 4. Contratos e decisões técnicas (resumo)

- **IDs de notificação:** missões `100_000 + hash % 98_900` (deve ficar em 100_000–198_999), foco `200_001`, revisão de domingo `300_001`. Canais: `meta_missions` (importance 4), `meta_focus` (4), `meta_sunday_review` (3). `allowWhileIdle: true`.
- **Deep links:** `metafoco://focus[?missionId=]`, `metafoco://home`, `metafoco://insights?section=sunday-review`; OAuth: `app.metafoco.android://auth/callback`.
- **Widget snapshot** (`WidgetSnapshot`): `updatedAt, theme(dark|light), accent/background/surface/text/mutedTextColor, weeklyPercent, completed/totalMissions, overdueCount, level, rank, coins, focusActive, focusLabel?, upcomingMissions[≤3: id,title,time?,overdue,priority?]`. Atrasadas primeiro. Prefs: `meta_widget_prefs` / chave `snapshot`.
- **OTA manifest** (`schemaVersion 1`): `channel(production|preview), appVersion, minNativeVersion, bundleId, commitSha, message, assetName (^meta-ota-[a-z0-9._-]+\.zip$), downloadUrl, sha256, sizeBytes, publishedAt, previousBundleId, history[≤10]`. Bundle ≤ 25 MB; **remover** `aistudio/`, `sw.js`, `workbox-*`, `*.map`, `.env*`. Release GitHub `ota-<channel>` guarda `ota-manifest.json` + zip.
- **Service Worker desativado no nativo** (`main.tsx` desregistra SW e caches workbox).
- **Cores de tema** (`themeHelpers.ts`): obsidian `#111312`, sage `#FAF8F5`, claude `#141413`, terracotta `#FAF4EC` (escuros = obsidian/claude).
- **Nunca** colocar API key do backend dentro do `AppState`/Firestore. Guardar só em storage de conexão (`meta_server_connection_v1`).
- Overlays/modais **sem backdrop-blur**. Preservar comentários existentes. Manter `app.post('/api/ai/plan'` **antes** de `app.post('/api/ai/chat'` em `server.ts`.
- Em testes, **nunca usar porta 3000**; usar ≥ 4300 e `WA_AUTH_DIR` temporário.

## 5. Merge feito (para entender o histórico)
Remoto (usuário) tinha: Capacitor/Android hand-written (compileSdk 35 → quebrava), `.mjs` com tipos TS (inválido), `widgetSync/nativeBridge` com API diferente, `nativeNotifications.ts`, `otaService.ts`, `MetaOtaPlugin.kt`. Resolução: manter `nativeNotifications`, `otaService`, `MetaOtaPlugin`; restaurar minha configuração Gradle/Android que compila; reescrever scripts em JS válido; `initNativeBridge()` chama `notifyOtaAppReady`. `src/native/v1-entry.ts` removido.

## 6. Próximos passos (ordem recomendada)

### A. Código do app (M3)
1. **`FocusModeModal.tsx`** — relógio de parede: guardar `endAtMs`; recalcular ao `visibilitychange`; pausar/retomar (`paused`); ao concluir `setPhase('done')`; chamar `scheduleFocusEndNotification(endAtMs, título)` ao iniciar/retomar e `cancelFocusEndNotification()` ao pausar/cancelar/fechar/concluir. (Hoje usa `setInterval` com `secondsLeft`.)
2. **`ProfileSettingsModal.tsx`** — novos cards:
   - **Backend:** URL + API key (`<input type="password">`) + botão testar (`testServerConnection`/`normalizeBackendUrl`), mensagens de erro com `catch (`.
   - **Notificações:** toggle + toggle **"Revisão de Domingo"** (`weeklyReviewReminderEnabled`) + ajuda para alarmes exatos.
   - **OTA:** canal production/preview, verificar atualização, aplicar, rollback (`fetchOtaManifest`, `applyOtaUpdate`, `rollbackOta`); mostrar versão nativa/bundle.
3. Completar `nativeNotifications.ts` conforme contratos (exports: `buildNotificationSchedule`, `buildFocusEndNotification`, `scheduleFocusEndNotification`, `cancelFocusEndNotification`; Domingo 18:00 `weekday 1`; extras com `deepLink`). Hoje há versão básica; conferir contra `tests/e2e/v1/tier1_features.test.ts`.
4. `otaService.ts`: fallback direto ao GitHub se proxy falhar; semver `minNativeVersion` vs versão nativa; `validateOtaManifest` ok.
5. Testes unitários novos: `nativeNotifications.test.ts`, `otaHelpers.test.ts`.

### B. CI/CD — GitHub Actions + dependabot (M4)
Repo privado, `default_workflow_permissions: read`, sem GHAS ⇒ **sem CodeQL/SARIF**. `permissions:` explícito em todo workflow, `concurrency` em todos, `inputs.*` sempre via `env:` (evitar injection). Lockfile é `bun.lock` ⇒ `bun install --frozen-lockfile` (Bun 1.3.13). Versões de actions (Node 24): `actions/checkout@v7`, `setup-node@v7`, `setup-java@v6` (temurin 21), `upload-artifact@v7`, `download-artifact@v8`, `gradle/actions/setup-gradle@v6`, `oven-sh/setup-bun@v2`. Capacitor 8 (não 9: exige Node 24).

Criar `.github/dependabot.yml` (npm/bun, gradle `/android`, github-actions, docker) e **9 workflows** com "META" no nome:
1. `ci.yml` — lint (`tsc`), `lint:rules` (eslint firestore.rules), unit, contratos, build.
2. `android-build.yml` — APK debug (+release assinado se houver secrets), `chmod +x gradlew`, `--no-daemon`, `cancel-in-progress: false`, testes Kotlin.
3. `native-change-detector.yml` — classifica arquivos alterados (`merge-base`) para decidir OTA vs novo APK (`scripts/native-change-classifier.mjs`, `detect-native-changes.mjs`, fail-closed).
4. `ota-preview.yml` — build bundle canal preview; diff via `tree`; publica release `ota-preview`.
5. `ota-production.yml` — gate `refs/heads/main`, confirmação literal `PRODUCTION`, `cancel-in-progress: false`.
6. `ota-rollback.yml` — confirmação literal `ROLLBACK`, usa `rollback-ota-manifest.mjs` (`--manifest --target --verify-file --out-manifest --out-audit`).
7. `release.yml` — em tag `v*`: `release:check`, build APK, release com `.apk` + baseline OTA; `cancel-in-progress: false`.
8. `security.yml` — ≥3 jobs independentes: `npm/bun audit` (override `@grpc/grpc-js ^1.14.5` já existe), `scan-secrets.mjs --dist` (allowlist só do `apiKey` do `firebase-applet-config.json`), eslint rules.
9. `model-price-watch.yml` — `scripts/check-model-prices.mjs` (models.dev + LiteLLM). Modelos: primário `gemini-3.6-flash`, fallback `gemini-3.5-flash-lite` (hard-fail); `gemini-3.1-flash-lite` deprecado (2027-05-07) = só warning.

Scripts a criar: `native-change-classifier.mjs`, `detect-native-changes.mjs`, `scan-secrets.mjs`, `release-check.mjs`, `check-model-prices.mjs`, `verify-native-widget.sh`, `post-build-check.sh` (`set -euo pipefail`), `tests/security/*.test.ts`. Scripts do package.json: `security:secrets`, `release:check`, `verify`.
Extra: o build OTA precisa de `zip` no runner (ubuntu-latest tem).

### C. E2E e qualidade
- Escrever `tests/e2e/v1/tier3_combinations.test.ts` (12), `tier4_scenarios.test.ts` (5), `run_all.mjs` (`--tier 1|2|3|4|all`).
- Rodar tudo: lint, unit (79+), tier1/2 legados (`bash tests/e2e/run_e2e.sh`), v1 tiers, `npm run build`, `build:prod`, gradle.
- Smoke Docker: `docker build -t meta-smoke .`, rodar em porta ≥4300 com `META_API_KEY`, checar `/api/health`, 401 sem key / 200 com key.
- Testar scripts OTA ponta a ponta (build, build com `--previous-manifest`, rollback `--verify-file`).

### D. Release (M5)
1. Garantir branch atualizada; abrir **PR** `feat/native-android-v1` → `main` (`gh pr create`).
2. Acompanhar Actions (`gh run list`, `gh run view --log-failed`) e corrigir até **todos verdes**.
3. Merge → tag **`v1.0.0`** → `release.yml` gera Release com `.apk` + baseline OTA. Verificar o asset.
4. Disparar manualmente (workflow_dispatch) e confirmar que passam: ota-preview, ota-rollback (preview), ota-production (`allow_no_diff`), native-change-detector, model-price-watch, security, android-build.
5. README v1.0.0 + changelog.

### E. Setup externo (guiar o usuário depois)
- Hospedar backend com **disco persistente** (Railway/Render/VPS via Dockerfile); variáveis: `META_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_OAUTH_CLIENT_ID/SECRET`, `GITHUB_OTA_TOKEN`, `WA_AUTH_DIR`.
- Firebase (projeto `gen-lang-client-0526944897`): adicionar app Android `app.metafoco.android` + SHA-1; habilitar Calendar/Gmail APIs; usuário de teste OAuth.
- GitHub Secrets: `ANDROID_KEYSTORE_PATH/BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`; variável opcional `META_BACKEND_URL`. Gerar keystore **e nunca commitar** (`*.jks/*.keystore` já ignorados).
- Instalar o APK no celular e testar widget, notificações, deep links, OTA.

## 7. Ambiente de desenvolvimento
- VM Linux: OpenJDK 21, `ANDROID_HOME=/opt/android-sdk` (platforms 34/35/36; pode precisar de `build-tools;36.0.0`), Node 22, Bun 1.2.14, Docker, `gh` autenticado. **Usar `android/gradlew`** (Gradle do sistema é antigo). Primeira build Gradle leva ~3 min.
- Nunca commitar: `.env`, `.agents/`, `.whatsapp-auth/`, `dev-dist/`, `META.zip`, keystores, `local.properties`.
- Fluxo Git: mudanças grandes → branch → PR → tag/release. Commits pequenos e frequentes; sempre `git fetch` antes de começar.
- Não burlar CAPTCHAs/controles de acesso; se o plugin GitHub falhar a autenticação, pedir reconexão ao usuário.
- Subagentes/teamwork morreram várias vezes por cota; prefira trabalho direto em passos curtos, com commit a cada etapa.
