# META 3.0 — Checklist Operacional P29 (Release Candidate & Staging)

> [!CAUTION]
> **Este documento é um roteiro operacional, NÃO uma aprovação de produção.**
> O período de **14 dias reais de estabilidade** ainda **não começou** (`0/14`) e só deve ser iniciado após todos os itens de dispositivo físico, staging, backup/restore remoto e rotação de credenciais estarem concluídos com evidências sem segredos.

> [!NOTE]
> **Nomes de variáveis verificados diretamente no código** (`recovery/v3-foundation-gate` @ `ff85656`). Os nomes divergentes encontrados em docs antigos (`ENV_INVENTORY.md` externo, `EXTERNAL_SETUP.md` untracked e comentário em `infra/cloudflare-cron/wrangler.toml`) foram corrigidos abaixo.
>
> **Atualização 2026-12-31:** o roteiro executável, o inventário de rotação, a pesquisa de IA/backup e o checklist único do proprietário estão em [`OPERATIONAL_BOOTSTRAP.md`](./OPERATIONAL_BOOTSTRAP.md). Este arquivo mantém a matriz histórica; onde houver divergência, prevalece o bootstrap.

## 1. Matriz por Serviço & Ambiente

| Serviço | Já existe hoje | Precisa ser criado / validado | Autenticação pessoal? | Variáveis reais no código (apenas nomes) | Permissões mínimas | Teste de validação | Impacto em produção |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- | :--- |
| **Galaxy A16 5G (ADB)** | APK debug isolado `android/app/build/outputs/apk/debug/app-debug.apk` (`app.metafoco.android.v3debug`, `versionCode 2`, `versionName 2.0.0`, `minSdk 26`, `target 36`, `7.208.061` bytes) | Conectar via USB, habilitar Depuração USB e autorizar host QA; **NÃO instalar sem autorização explícita** | Sim (físico) | `VITE_API_BASE_URL` (com `adb reverse tcp:4406 tcp:4406`, **usar `http://localhost:4406`**, pois `meta_debug_network_security_config.xml` bloqueia `127.0.0.1`) | Nenhuma credencial de produção | `adb devices -l` → install isolado → Biometria/Keystore, Health Connect, notificações, haptics, teclado/safe areas, lifecycle, offline/reconexão | Zero (`applicationId` isolado `.v3debug`) |
| **Biometria & Keystore** | `MetaSecurityPlugin.kt` (AES-GCM + `BiometricPrompt`) compilado e testado em JVM | Validar em device real: registro, migração da API key fora do `localStorage`, cold start bloqueado e recuperação | Sim (biometria) | — | Android Keystore local | Ativar bloqueio → kill app → reabrir → exigir biometria → desativar | Zero |
| **Health Connect** | `MetaHealthConnectPlugin.kt` (SDK 1.1.0, `minSdk 26`) + rota persistente PG16 testada (`3/3`) | Validar consentimento granular, importação idempotente, exclusão e revogação no A16 com dados sintéticos | Sim (permissões SO) | `DATABASE_URL` (staging) | Read-only passos/sono/exercício | Conceder → importar 7 dias → repetir (sem duplicar) → excluir → revogar | Zero |
| **Notificações, Haptics & Lifecycle** | `nativeNotifications.ts`, `FocusModeModal.tsx`, `MainActivity.kt` | Confirmar permissão Android 13+, entrega em background, deep links (`metafoco://`, `app.metafoco.android://auth/callback`), back button e haptics | Sim (permissões SO) | — | `POST_NOTIFICATIONS` | Agendar missão/foco → minimizar → receber → abrir via deep link | Zero |
| **OTA Local Assinada** | Engine Kotlin ES256 (`OtaManifestVerifier`, `OtaInstallPolicy`, `OtaTransactionRecovery`) + JVM `19/19` + E2E `113/113` + chave QA em `~/.meta-vault/` | Testar crash/restart e rollback assinado no A16 em canal `preview` **sem publicar OTA** | Sim (chave de assinatura fora do repo) | `META_OTA_SIGNING_KEY_FILE`, `META_OTA_VERIFY_KEY_FILE`, `GITHUB_OTA_TOKEN`, `GITHUB_OTA_REPO` (rota release) | Chave privada apenas no host/secret protegido | Build `preview` → tamper 1 byte (rejeitar) → upgrade → rollback assinado | Zero (canal `preview` isolado) |
| **Neon Staging (PG16)** | Projeto previsto `meta-v3-staging` / DB `meta_staging` / role `meta_staging_owner` | Confirmar/criar branch/DB/role de staging sem duplicar; **nunca usar `neondb` antiga** | Sim (console Neon) | `DATABASE_URL` (obrigatória para `V3UnifiedApiBridge` e `McpStore`), `V3_DATABASE_URL` (opcional), `MCP_DATABASE_URL` (só 3º fallback em `v3Schema.ts`), `META_OWNER_DATABASE_URL` (obrigatória em `owner_session`), `DATABASE_SSL_REJECT_UNAUTHORIZED` (`'true'` recomendado em staging), `PGSSLMODE` | Role dedicada de menor privilégio, TLS estrito | Migrações idempotentes → CRUD nos 9 domínios → isolamento cross-account → restart | Zero (projeto separado) |
| **Render Staging** | `render.staging.yaml` (blueprint dedicado, `plan: free`, health `/api/health`), `Dockerfile` e `server.mjs` prontos; `render.yaml` é produção | Criar/validar serviço gratuito `meta-v3-staging` a partir de `render.staging.yaml` apontando para Neon staging e HTTPS; validar os build args Firebase | Sim (console Render) | `NODE_ENV`, `PORT`, `DATABASE_URL`, `DATABASE_SSL_REJECT_UNAUTHORIZED`, `APP_URL`, `CORS_ALLOWED_ORIGINS`, `META_API_KEY`, `META_AUTH_MODE`, `META_CRON_SECRET`, `META_OWNER_*`, `GOOGLE_OAUTH_*`, `CLOUDFLARE_R2_*`, `VITE_FIREBASE_*`, `VITE_API_BASE_URL` | Free Tier, sem auto-promoção para produção | `GET /api/health` (`ok: true`, `v3PostgresStorage: "postgres"`) + `node scripts/p29-smoke.mjs --base-url ...` | Zero (serviço separado) |
| **Google OAuth (GIS + PKCE)** | Fluxo OIDC + cookie `__Host-meta_session` + PKCE mobile (`T4-03` PASS) | Configurar origens HTTPS de staging e Client ID/Secret novos | Sim (Google Cloud Console) | `META_AUTH_MODE=owner_session`, `META_OWNER_GOOGLE_CLIENT_ID`, `META_OWNER_GOOGLE_SUB`, `META_OWNER_ORIGIN` (HTTPS), `META_OWNER_DATABASE_URL`, `META_OWNER_COOKIE_SAMESITE` (`Strict` padrão), `META_OWNER_TRUST_PROXY_IPS`, `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_SESSION_SECRET`, `APP_URL` (fallback `GOOGLE_CLIENT_ID` em `/api/auth/session/config`) | Escopos mínimos (`openid email profile` / Calendar opt-in) | Login web + mobile PKCE + revogação + CSRF bloqueado | Zero (client separado) |
| **Gemini API (Orion)** | `OrionBudgetTracker` + `ModelRegistry` + fail-closed `503` sem chave; runtime atual é **hardwired em `@google/genai`** | **Não usar Gemini Free para dados pessoais:** termos 2026 usam conteúdo não pago para melhorar produtos e permitem revisão humana. Gerar chave paga só com billing autorizado, ou escolher modelo local/Groq/Workers AI e implementar adaptador (ver `OPERATIONAL_BOOTSTRAP.md` §5) | Sim (AI Studio / provedor escolhido) | `GEMINI_API_KEY`, `GEMINI_BILLING_TIER`, `ORION_ENGINE`, `ORION_FAST_MODEL`, `ORION_THINKING_MODEL`, `ORION_DAILY_TOKEN_BUDGET` | Quota diária limitada no backend | 1 chamada autenticada → checar orçamento PG → cancelar/rate-limit; sem provedor, Orion fica `503` | Zero se local/desligado; pago se Gemini pago |
| **Tavily (Research P9)** | SSRF hardening + modo `unavailable` honesto (`search_provider_not_configured`) sem chave | Gerar nova chave Free Tier de staging se desejar pesquisa pública ao vivo (`EXA_API_KEY` **não** é lida pelo runtime do servidor) | Sim (Tavily) | `TAVILY_API_KEY` | Somente leitura pública | Pesquisa curta → verificar fontes citadas e sanitização | Zero |
| **GitHub Integration** | `DevWorkspace` mostra `Desconectado` honestamente sem token | Configurar Fine-grained token de leitura mínima apenas para repos autorizados | Sim (GitHub) | `GITHUB_TOKEN` (fallback `GITHUB_OTA_TOKEN` em `researchAgent.ts`), `GITHUB_USERNAME` (default `'Guuh-dev'`) | `contents:read`, `metadata:read` | Listar status sem escrita; revogar token antigo | Zero |
| **Cloudflare Workers / Cron / R2** | `infra/cloudflare-cron/wrangler.staging.toml` + `worker.ts`; `r2S3Transport.ts` (@aws-sdk/client-s3) **já conectado** em `createR2BackupAdapterFromEnv`; testes de transporte/rotas R2 PASS | Provisionar Worker cron staging (ajustar `META_BACKEND_URL` e publicar `META_CRON_SECRET`); provisionar bucket R2 dedicado **somente após autorização explícita** (pode exigir perfil de faturamento). Alternativa sem billing obrigatório: cópia offsite do `.metabackup` criptografado | Sim (Cloudflare Dashboard / CLI) | Cron: `META_BACKEND_URL` (HTTPS staging), `META_CRON_SECRET` (`>= 16` chars). R2: `CLOUDFLARE_R2_ACCOUNT_ID`, `CLOUDFLARE_R2_BUCKET`, `CLOUDFLARE_R2_ACCESS_KEY_ID` + `CLOUDFLARE_R2_SECRET_ACCESS_KEY`, opcional `CLOUDFLARE_R2_ENDPOINT` (token genérico é rejeitado) | `META_CRON_SECRET` aceito **só** em `POST /api/automations/tick`; R2 escopado ao bucket | Disparo sintético → Kill Switch → upload/download criptografado AES-256-GCM | Zero dentro do free tier; R2 acima de 10 GB é pago |
| **Firebase Staging** | Regras `firestore.rules` + Emulator (`4/4` PASS). `firebaseConfig.ts`/`firebaseClient.ts` suportam `VITE_FIREBASE_ENV=staging` fail-closed (exige projeto diferente do fallback `firebase-applet-config.json`); `Dockerfile` repassa os build args | Projeto Firebase Spark separado de staging + config própria de staging | Sim (Firebase Console) | `VITE_FIREBASE_ENV=staging`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_FIRESTORE_DATABASE_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_MEASUREMENT_ID`, `VITE_API_BASE_URL` | Regras default-deny por owner | Sync chat/tombstone + isolamento de conta | Zero (Spark) |
| **MCP Remoto** | `McpStore` (`file` ou PG via `DATABASE_URL`) | Configurar `DATABASE_URL`, origens permitidas e token estático (só hash SHA-256) se usar cliente externo | Sim (cliente externo) | `DATABASE_URL`, `MCP_ALLOWED_ORIGINS`, `MCP_DATA_DIR`, `MCP_STATIC_TOKEN_HASH`, `MCP_STATIC_TOKEN_SCOPES`, `MCP_STATIC_TOKEN_LABEL` | Escopos mínimos por cliente | `GET /api/mcp/capabilities` + recusa sem token/escopo | Zero |

## 2. Backup Remoto, Restauração e Rollback (Roteiro Executável)

> **Estado atual do transporte R2 (atualizado 2026-12-31):** o transporte S3/R2 **já está conectado** em `createR2BackupAdapterFromEnv` via `server/infrastructure/r2S3Transport.ts` (`@aws-sdk/client-s3`); testes de transporte, ponta a ponta HTTP e adapter passaram. O que falta é provisionar/ autorizar o bucket e as credenciais S3. Estratégia sem billing obrigatório e ordem exata: [`OPERATIONAL_BOOTSTRAP.md`](./OPERATIONAL_BOOTSTRAP.md) §6.

1. Implementar e testar o transporte HTTP S3/R2 assinado (SigV4) para `R2ObjectStorageBackend` sem dependências pagas.
2. Gerar snapshot prévio do banco Neon staging.
3. Rodar migrações versionadas (`v3_schema_migrations`) e validar checksums.
4. Exportar backup `.metabackup` criptografado (AES-256-GCM + Recovery Key 256-bit).
5. Enviar para bucket R2 de staging e conferir hash SHA-256.
6. Executar restauração seletiva e completa em ambiente limpo com dados sintéticos.
7. Injetar falha controlada no meio da restauração e validar detecção + rollback para o backup preventivo.
8. Registrar logs sanitizados (zero credenciais ou dados pessoais).

## 3. Checklist Obrigatório de Rotação & Revogação de Credenciais

Execute **antes** de aprovar a Release Candidate final da V3 (nunca imprimir ou colar valores):

- [ ] **GitHub PAT antigo** compartilhado em chat → revogar em GitHub → Settings → Developer settings → Fine-grained tokens.
- [ ] **Neon `DATABASE_URL` antiga** (`neondb` / `neondb_owner`) → rotacionar senha/role no console Neon.
- [ ] **`GEMINI_API_KEY`** compartilhada em chat → revogar no Google AI Studio e gerar nova (exclusiva de staging/produção).
- [ ] **`GOOGLE_OAUTH_CLIENT_SECRET`** compartilhado em chat → resetar no Google Cloud Console.
- [ ] **`TAVILY_API_KEY`** compartilhada em chat → revogar no dashboard Tavily.
- [ ] **`META_API_KEY` / `META_CRON_SECRET` / chaves temporárias** de testes manuais → substituir por chaves novas exclusivas de staging/produção via cofre oficial (`~/.meta-vault/` / Render Secret).
- [ ] Nota: `server/auth/ownerSessionHttp.ts:85` cria `Pool` sem passar `resolvePgSslConfig()` — confirmar TLS explícito (`?sslmode=require`) na `META_OWNER_DATABASE_URL`.

## 4. Critérios dos 14 Dias Reais de Estabilidade

> **Status atual:** **NÃO INICIADO** (`0/14` dias creditados). Iniciar somente após: Galaxy A16 aprovado, staging HTTPS/PG16 ativo, transporte/backup/restore remoto R2 validado e todas as credenciais rotacionadas.

| Dia | Data (UTC) | `/api/health` (OK / ms) | Erros `5xx` | Sync (IDB/FS/PG) | Kill Switch | Tokens / % Free Tier | Backup SHA-256 | Incidentes / Rollback |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| 1/14 | — | — | — | — | — | — | — | Não iniciado |
| ... | — | — | — | — | — | — | — | — |
| 14/14 | — | — | — | — | — | — | — | — |

- Critério de saída para Release Candidate: **14 dias consecutivos sem perda de dados, sem falha crítica de segurança, sem vazamento de credenciais e com recuperação comprovada**.
