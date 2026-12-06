# META — Contexto completo e próximos passos (handoff)

> Atualizado em 2026-12-06 (`META_WEB_VERSION = 1.0.13` / `META_APP_VERSION = 1.0.0`). Leia este arquivo inteiro antes de mexer em qualquer coisa.
> Idioma com o usuário: **português (pt-BR)**, respostas concisas. Usuário: Gustavo (GitHub `Guuh-dev`).

## 1. O projeto

**META** é um app pessoal de produtividade gamificada (missões, hábitos, foco, XP/moedas/ranks, revisão de domingo, assistente de IA "Orion", sincronização com Google Calendar/Gmail, WhatsApp).
Repo: `Guuh-dev/MetaFocoAppPessoal` (privado). Stack: React + Vite + TypeScript + Tailwind, backend Express (`server.ts`, `serverIntegrations.ts`), Firebase (Auth/Firestore), Gemini (IA), Capacitor 8 + Android nativo Kotlin.

## 2. Histórico recente (marcos)

- **v1.0.0:** App Android nativo `app.metafoco.android` (Capacitor + Kotlin, widget, notificações nativas, OTA e APK) e suíte de 9 workflows GitHub Actions integrados na `main`.
- **v1.0.1 – v1.0.7 (até commit `a8561fc`):** Sessão OAuth nativa do Google com bridge no servidor, leitura de múltiplos calendários ±30 dias, pop-up de permissão para alterações no App META e no Google Calendar, e OTAs de produção até `v1.0.7`.
- **v1.0.8 (`2026-12-06`, atual):** Correção crítica do Orion contra duplicação e raspagem de texto:
  - Removidos raspadores de bullets em Markdown (`parseMarkdownBulletEntries`, `extractSuggestedMissionsFromMarkdown`, `extractSuggestedHabitsFromMarkdown`, `extractCalendarEventsFromMarkdown`). Fallbacks atuam apenas em payloads estruturados e intenções determinísticas.
  - Adicionados deduplicação determinística (`deduplicar_missoes` no App META + `findDuplicateCalendarEvents` no Calendar) e escopo diário (`hoje`/`data` em `limpar_missoes`), além de comparação estrita por `ids` em `excluir_missoes` quando fornecidos.
  - Idempotência pela chave canônica `(data, tituloNormalizado, horarioInicio)` via `buildScheduleDedupKey` (`upsertMissionsIdempotent` no META e reconciliação para `Editar`/ordem delete-first no Google Calendar).
  - Card e pop-up do Google Calendar sempre exibem explicitamente `Excluir`/`Editar`/`Criar` (`OrionPermissionModal`, `ChatActionCards`), e janela de contexto do Orion ampliada para `60` missões (`aiService.ts` / `server.ts`).

## 3. Estado do repositório

- Branch ativa: **`main`** (v1.0.0+ já mergeada; `feat/native-android-v1` alinhada em `a8561fc`, não é mais necessário trabalhar em branch separada para correções web/backend, salvo mudanças grandes/nativas).
- **Regra Inquebrável (Git + OTA):** sempre rodar `git fetch --all` e `git pull` antes de começar; sempre validar lint, testes e build, atualizar este documento e dar `git commit` + `git push` ao finalizar. **Sempre que houver alteração em arquivos web/frontend (`src/`), além do `git commit` e `git push`, publicar automaticamente a nova versão no canal `ota-production` (`gh workflow run ota-production.yml --ref main -f confirm=PRODUCTION`) antes de finalizar.**
- Versões atuais: `package.json` `version = "1.0.0"`, `META_APP_VERSION = '1.0.0'` (nunca alterar em OTA web), `META_WEB_VERSION = '1.0.8'` em `src/constants/release.ts`.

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
- **OTA manifest** (`schemaVersion 1`): `channel(production|preview), appVersion, minNativeVersion, bundleId, commitSha, message, assetName (^meta-ota-[a-z0-9._-]+\.zip$), downloadUrl, sha256, sizeBytes, publishedAt, previousBundleId, history[≤10]`. Bundle ≤ 25 MB; **remover** `aistudio/`, `sw.js`, `workbox-*`, `*.map`, `.env*`. Release GitHub `ota-<channel>` guarda `ota-manifest.json` + zip.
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

## 6. Ambiente de desenvolvimento

- VM Linux: OpenJDK 21, `ANDROID_HOME=/opt/android-sdk`, Node 22, Bun, Docker, `gh` autenticado. **Usar `android/gradlew`**.
- Nunca commitar: `.env`, `.agents/`, `.whatsapp-auth/`, `dev-dist/`, `META.zip`, keystores, `local.properties`.
- Não burlar CAPTCHAs/controles de acesso; se o plugin GitHub falhar a autenticação, pedir reconexão ao usuário.

