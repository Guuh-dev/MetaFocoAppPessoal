# Android Emulator QA (device-independent)

**Status: infraestrutura de QA remoto, não é homologação física.**
O Galaxy A16 continua sendo necessário para biometria, haptics, sensores, notificações
reais e comportamento do WebView físico. Este documento descreve a camada que roda sem
o aparelho.

## Camadas de QA

| Camada | Comando | Cobre |
| :--- | :--- | :--- |
| Web local (Chromium) | `npm run test:web:regression` | Navegação, onboarding, workspaces, Orion, CRUD, persistência, temas, Axe, viewports |
| Android remoto (emulador) | workflow `android-emulator-qa.yml` | APK real, WebView Android, safe areas do sistema, teclado, lifecycle, Maestro, Logcat |
| Físico (Galaxy A16) | sessão manual | Hardware real: biometria, haptics, sensores, Health Connect, performance real |

## Arquitetura do workflow

`.github/workflows/android-emulator-qa.yml`:

1. **Runner:** `ubuntu-latest` (KVM acelerado habilitado via udev).
2. **Emulador:** API 34 (`google_apis`, `x86_64`, Pixel 6) pelo
   `reactivecircus/android-emulator-runner@v2`.
3. **APK:** build isolado `app.metafoco.android.v3debug` (mesmo `applicationId` QA,
   mesma assinatura persistente `f2057296…2bae`, Firebase sintético, OTA desativado).
   O keystore vem dos mesmos secrets `QA_ANDROID_*`; nada é publicado.
4. **Backend sintético:** `server.mjs` local em `127.0.0.1:4406` (loopback, nunca público)
   com `META_API_KEY` efêmera gerada no run (mascarada, nunca impressa).
5. **PostgreSQL:** serviço `postgres:16` do runner, exposto apenas em `127.0.0.1:54399`,
   banco descartável `meta_mcp_test`.
6. **Rede do emulador:** `adb reverse tcp:4406 tcp:4406`; o WebView fala com
   `http://localhost:4406` (cleartext permitido apenas para loopback no build debug).
7. **Credencial:** configurada via CDP no diálogo real do app (vai para o Keystore
   nativo); o script confirma `API key configurada: sim` e os probes
   `/api/health` e `/api/finance/summary` em HTTP 200 sem imprimir a chave.
8. **Maestro:** fluxos em `maestro/qa/` para onboarding, navegação, Orion e teclado.
   A imagem API 34 traz WebView 113, que não expõe placeholders de input ao
   UIAutomator; por isso os fluxos de formulário (workspaces, CRUD e persistência)
   rodam em `scripts/qa/emulator-functional.mjs` via CDP cru (`Runtime.evaluate`),
   e as verificações nativas em `scripts/qa/emulator-native-checks.mjs` usam o
   mesmo cliente CDP, sem depender do Playwright.
9. **Estabilidade do emulador:** o emulador 37.x com SwiftShader GLES crasha ao
   renderizar WebView (SIGSEGV); o workflow fixa o build 13823996 (36.1.9) e usa
   `-gpu swangle_indirect`. A permissão `POST_NOTIFICATIONS` do app QA é
   pré-concedida para o diálogo do sistema não cobrir o onboarding.
10. **Evidências:** screenshots, JUnit XML, `functional-results.json`,
    `native-checks.json`, `dumpsys` de janela/atividades/memória/GPU e Logcat
    sanitizado como artefatos (7 dias).

## Acionamento controlado

- Trigger de push limitado à branch `recovery/v3-termux-qa` e apenas aos caminhos da
  infraestrutura (workflow, scripts QA e fluxos Maestro) para não consumir minutos a
  cada commit de produto.
- `workflow_dispatch` com inputs `api_level` (31/33/34) e `run_maestro` quando o
  workflow estiver disponível para dispatch manual.

## Custos e quotas

- Repositório **público**: minutos de GitHub Actions são gratuitos; o emulador em
  `ubuntu-latest` não gera cobrança.
- **Firebase Test Lab** foi avaliado como alternativa: Spark tem 10 testes/dia em
  dispositivos virtuais (60 min) e 5 em físicos (30 min), mas o serviço está
  **deprecado** (desligamento em 30/09/2027) e tem cota diária. Não foi adotado.
- **Maestro Cloud** exige plano pago; usamos o Maestro CLI gratuito no emulador.
- Nenhum billing é habilitado.

## Limitações honestas

- Emulador **não** equivale ao aparelho físico: FPS, bateria, aquecimento, câmera,
  biometria real, haptics e sensores não são homologados aqui.
- O APK QA é `debuggable` (necessário para CDP); não representa o build de release.
- Sem provedor de IA configurado, os fluxos de geração do Orion usam estados honestos
  de indisponibilidade.
- **Limitação conhecida (API 34 / Android 14):** nos temas escuros a faixa da status bar
  permanece clara com ícones claros (relógio/bateria ilegíveis) porque o WebView não é
  edge-to-edge e o `SystemBars` mantém o fundo da janela claro. Chamadas a
  `StatusBar.setBackgroundColor`/`setOverlaysWebView` não alteraram o resultado no
  emulador. No Galaxy A16 (Android 16, edge-to-edge) o comportamento foi validado
  correto na sessão física. Correção nativa para Android 14 segue pendente.

## Último run verde verificado

- Workflow run `53029635932` (commit de código `6227105`): conclusão **success**.
- Maestro: `00-onboarding`, `01-navigation`, `02-orion`, `05-keyboard` — 4/4.
- Diagnóstico QA autenticado: `/api/health` e `/api/finance/summary` HTTP 200; chave nativa detectada.
- Jornadas funcionais CDP: **17/17**; verificações nativas: **10/10** (safe areas por janela
  no API 34, teclado `adjustResize`, lifecycle, 5 temas sem sobreposição).
- Artefato: `meta-android-emulator-qa-10`; logs e capturas locais em
  `C:\Users\Gusta\meta-qa-web\artifacts\android-emulator\final`.

## Pendências exclusivamente físicas

Ver a checklist do relatório da sessão: biometria/Keystore real, notificações,
haptics, deep links, Health Connect, performance do A16 e OTA local assinada.
