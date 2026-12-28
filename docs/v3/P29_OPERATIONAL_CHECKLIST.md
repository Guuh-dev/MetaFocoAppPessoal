# META 3.0 — Checklist Operacional P29 (Release Candidate & Staging)

> [!CAUTION]
> **Este documento é um roteiro operacional, NÃO uma aprovação de produção.**
> O período de **14 dias reais de estabilidade** ainda **não começou** e só deve ser iniciado após todos os itens de dispositivo físico, staging, backup/restore remoto e rotação de credenciais estarem concluídos com evidências sem segredos.

## 1. Matriz por Serviço & Ambiente

| Serviço | Já existe hoje | Precisa ser criado / validado | Autenticação pessoal? | Variáveis (apenas nomes) | Permissões mínimas | Teste de validação | Impacto em produção |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- | :--- |
| **Galaxy A16 5G (ADB)** | APK debug isolado `android/app/build/outputs/apk/debug/app-debug.apk` (`app.metafoco.android.v3debug`, `2.0.0`, `minSdk 26`, `target 36`) | Conectar via USB, habilitar Depuração USB e autorizar host QA; testar apenas com autorização explícita | Sim (físico) | `VITE_API_BASE_URL` (apenas backend sintético local via `adb reverse`) | Nenhuma credencial de produção | `adb devices -l` → install isolado → Biometria/Keystore, Health Connect, notificações, haptics, teclado/safe areas, lifecycle, offline/reconexão | Zero (`applicationId` isolado `.v3debug`) |
| **Biometria & Keystore** | `MetaSecurityPlugin.kt` (AES-GCM + `BiometricPrompt`) compilado e testado em JVM | Validar em device real: registro, migração da API key fora do `localStorage`, cold start bloqueado e recuperação | Sim (biometria) | — | Android Keystore local | Ativar bloqueio → kill app → reabrir → exigir biometria → desativar | Zero |
| **Health Connect** | `MetaHealthConnectPlugin.kt` (SDK 1.1.0, `minSdk 26`) + rota persistente PG16 testada (`3/3`) | Validar consentimento granular, importação idempotente, exclusão e revogação no A16 com dados sintéticos | Sim (permissões SO) | `DATABASE_URL` (staging) | Read-only passos/sono/exercício | Conceder → importar 7 dias → repetir (sem duplicar) → excluir → revogar | Zero |
| **Notificações, Haptics & Lifecycle** | `nativeNotifications.ts`, `FocusModeModal.tsx`, `MainActivity.kt` | Confirmar permissão Android 13+, entrega em background (`allowWhileIdle`), deep link `metafoco://`, back button e haptics | Sim (permissões SO) | — | `POST_NOTIFICATIONS` | Agendar missão/foco → minimizar → receber → abrir via deep link | Zero |
| **OTA Local Assinada** | Engine Kotlin ES256 (`OtaManifestVerifier`, `OtaInstallPolicy`, `OtaTransactionRecovery`) + JVM `19/19` + E2E `113/113` | Testar crash/restart e rollback assinado no A16 em canal `preview` **sem publicar OTA** | Sim (chave de assinatura fora do repo) | `META_OTA_SIGNING_KEY_FILE`, `META_OTA_VERIFY_KEY_FILE` | Chave privada apenas no host/secret protegido | Build `preview` → tamper 1 byte (rejeitar) → upgrade → rollback assinado | Zero (canal `preview` isolado) |
| **Neon Staging (PG16)** | Projeto previsto `meta-v3-staging` / DB `meta_staging` / role `meta_staging_owner` | Confirmar/criar branch/DB/role de staging sem duplicar; **nunca usar `neondb` antiga** | Sim (console Neon) | `DATABASE_URL` | Role dedicada de menor privilégio, TLS estrito | Migrações idempotentes → CRUD nos 9 domínios → isolamento cross-account → restart | Zero (projeto separado) |
| **Render Staging** | `render.yaml` / `server.mjs` prontos | Criar/validar serviço gratuito `meta-v3-staging` apontando para Neon staging e HTTPS | Sim (console Render) | `NODE_ENV`, `PORT`, `DATABASE_URL`, `META_API_KEY`, `CORS_ALLOWED_ORIGINS` | Free Tier, sem auto-promoção para produção | `GET /api/health` (`ok: true`, PG ativo) + bloqueio `401` sem auth | Zero (serviço separado) |
| **Google OAuth (GIS)** | Fluxo OIDC + cookie `__Host-meta_session` + PKCE mobile (`T4-03` PASS) | Configurar origens HTTPS de staging e Client ID/Secret novos | Sim (Google Cloud Console) | `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `META_OWNER_GOOGLE_CLIENT_ID`, `META_OWNER_GOOGLE_SUB` | Escopos mínimos (`openid email profile` / Calendar opt-in) | Login web + mobile PKCE + revogação + CSRF bloqueado | Zero (client separado) |
| **Gemini API (Orion)** | `OrionBudgetTracker` + `ModelRegistry` + fail-closed `503` sem chave | Gerar nova chave Free Tier exclusiva de staging (nunca reutilizar chave antiga exposta) | Sim (AI Studio) | `GEMINI_API_KEY`, `ORION_FAST_MODEL`, `ORION_THINKING_MODEL` | Quota diária limitada no backend | 1 chamada autenticada → checar orçamento PG → cancelar/rate-limit | Zero |
| **Tavily (Research P9)** | SSRF hardening + modo `unavailable` honesto sem chave | Gerar nova chave Free Tier de staging se desejar pesquisa pública ao vivo | Sim (Tavily) | `TAVILY_API_KEY` | Somente leitura pública | Pesquisa curta → verificar fontes citadas e sanitização | Zero |
| **GitHub Integration** | `DevWorkspace` mostra `Desconectado` honestamente sem token | Configurar OAuth App / Fine-grained token de leitura mínima apenas para repos autorizados | Sim (GitHub) | `GITHUB_TOKEN`, `GITHUB_USERNAME` | `contents:read`, `metadata:read` | Listar status sem escrita; revogar token antigo | Zero |
| **Cloudflare Workers / Cron / R2** | `infra/cloudflare-cron/worker.ts` + `server/infrastructure/r2BackupAdapter.ts` (`6/6`) | Provisionar Worker cron staging + bucket R2 dedicado (Free Tier) | Sim (Cloudflare Dashboard) | `META_CRON_SECRET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | `META_CRON_SECRET` aceito **só** em `/api/automations/tick`; R2 escopado ao bucket | Disparo sintético → Kill Switch → upload/download criptografado AES-256-GCM | Zero |
| **Firebase Staging** | Regras `firestore.rules` + Emulator (`4/4` PASS) | Projeto Firebase separado de staging (nunca misturar dados sintéticos com produção) | Sim (Firebase Console) | `VITE_FIREBASE_*` (públicos client) | Regras default-deny por owner | Sync chat/tombstone + isolamento de conta | Zero |

## 2. Backup Remoto, Restauração e Rollback (Roteiro Executável)

1. Gerar snapshot prévio do banco Neon staging.
2. Rodar migrações versionadas (`v3_schema_migrations`) e validar checksums.
3. Exportar backup `.metabackup` criptografado (AES-256-GCM + Recovery Key 256-bit).
4. Enviar para bucket R2 de staging e conferir hash SHA-256.
5. Executar restauração seletiva e completa em ambiente limpo com dados sintéticos.
6. Injetar falha controlada no meio da restauração e validar detecção + rollback para o backup preventivo.
7. Registrar logs sanitizados (zero credenciais ou dados pessoais).

## 3. Checklist Obrigatório de Rotação & Revogação de Credenciais

Execute **antes** de aprovar a Release Candidate final da V3:

- [ ] **GitHub PAT antigo** compartilhado em chat → revogar em GitHub → Settings → Developer settings → Fine-grained tokens.
- [ ] **Neon `DATABASE_URL` antiga** (`neondb` / `neondb_owner`) → rotacionar senha/role no console Neon.
- [ ] **`GEMINI_API_KEY`** compartilhada em chat → revogar no Google AI Studio e gerar nova.
- [ ] **`GOOGLE_OAUTH_CLIENT_SECRET`** compartilhado em chat → resetar no Google Cloud Console.
- [ ] **`TAVILY_API_KEY`** compartilhada em chat → revogar no dashboard Tavily.
- [ ] **`META_API_KEY` / chaves temporárias** de testes manuais → substituir por chaves novas exclusivas de staging/produção via cofre oficial (`~/.meta-vault/.env.master` / Render Secret).

## 4. Critérios dos 14 Dias Reais de Estabilidade

> **Status atual:** **NÃO INICIADO** (0/14 dias creditados). Iniciar somente após: Galaxy A16 aprovado, staging HTTPS/PG16 ativo, backup/restore remoto validado e todas as credenciais rotacionadas.

Registrar diariamente (data UTC, sem segredos):
- Disponibilidade (`GET /api/health` + tempo de resposta).
- Erros `5xx`, falhas de sync IndexedDB/Firestore/PG e ocorrências do Kill Switch.
- Uso diário de tokens/custo estimado dentro da faixa gratuita (alertar ao atingir 60% do free tier).
- Integridade do backup automático diário (SHA-256 válido).
- Incidentes, rollback executado (se houver) e tempo de recuperação.
- Critério de saída para Release Candidate: **14 dias consecutivos sem perda de dados, sem falha crítica de segurança, sem vazamento de credenciais e com recuperação comprovada**.
