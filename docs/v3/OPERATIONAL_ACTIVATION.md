# META 3.0 — Operational Activation Status (staging)

Data: 2026-12-31. Branch: `recovery/v3-termux-qa`. Baseline deste registro: `2b3cc56` (deploy Render) + correções locais desta rodada.

> **Escopo:** staging isolado, gratuito e sintético. Produção, billing, APK de produção, OTA e Release não foram tocados. Os 14 dias de estabilidade continuam **NÃO INICIADOS (0/14)**.

## 1. Serviços ativados / reutilizados

| Serviço | Estado | Identificação / configuração |
|---|---|---|
| **Neon staging** | **PASS / ativo** | Projeto existente reutilizado `meta-v3-staging` (`raspy-violet-02773806`), branch `production`, PostgreSQL 16.16, banco `meta_staging`, role `meta_staging_owner`, plano Free. Senha de staging rotacionada e guardada só no cofre local (`~/.meta-vault/`). Schema validado: migrações 1, 2 e 3, tabela `meta_owner_sessions` e `v3_domain_records`. Demo `playing_with_neon` removida. |
| **Render staging** | **PASS / live** | Blueprint `meta-v3-staging` (`exs-dcrcduh42hec73df0ing`), serviço `meta-v3-staging` (`srv-dcrcm6uk1f9s73avum20`), `https://meta-v3-staging.onrender.com`, Docker Free, branch `recovery/v3-termux-qa`, commit `2b3cc56`. `META_AUTH_MODE=owner_session`, `META_OWNER_TRUST_PROXY_HOPS=1`, `ORION_ENABLED=false`, PostgreSQL ativo. |
| **Firebase staging** | **PASS / isolado** | Projeto novo Spark `meta-v3-staging` em conta de staging dedicada, separado do projeto de produção `gen-lang-client-0526944897` (outra conta). Auth Google habilitado, Firestore `(default)` criado em modo produção, regras `firestore.rules` publicadas, domínio `meta-v3-staging.onrender.com` autorizado. Config web salva em `~/.meta-vault/firebase-staging.json` (não versionada). O console exibe um segundo app web de mesmo rótulo; apenas um é usado pelo Render e a limpeza do redundante é opcional. |
| **Google OAuth staging** | **PASS / login real** | Cliente Web novo no projeto `meta-v3-staging`, origem `https://meta-v3-staging.onrender.com`, callbacks `/api/auth/google/callback` e URIs locais de configuração. Consentimento externo do projeto; login real com a conta proprietária concluiu com cookie `__Host-meta_session` HttpOnly/Secure/SameSite=Strict. O cliente inicial e seus segredos foram descartados/recriados antes do uso; segredo atual somente no cofre local. |
| **Orion** | **PASS / desativado** | `ORION_ENABLED=false` no Render e no preflight. `/api/health` retorna `aiConfigured=false`, `orionEnabled=false`, `orionStatus=disabled`; rotas de IA retornam `503 ORION_DISABLED`; nenhuma chave de IA fictícia ou real foi configurada. Provedor local-first continua pendente de adaptador. |
| **Cloudflare Worker Cron staging** | **PASS / deployado** | Worker `meta-v3-cron-staging`, cron `*/30 * * * *`, `workers_dev=false`, `preview_urls=false`, `META_ENV=staging`, `META_BACKEND_URL=https://meta-v3-staging.onrender.com`; segredo `META_CRON_SECRET` publicado. Backend testado: tick autenticado HTTP 200, replay 200, sem segredo 403. |
| **Backup offsite Google Drive** | **PASS / restauração comprovada** | `rclone` v1.76.1 configurado em `~/.meta-vault/rclone.conf` (remote `gdrive`, escopo Drive, conta proprietária). Bundle `META_OFFSITE_BUNDLE_V1` enviado para `gdrive:meta-backups/staging`: `local-state.metabackup` (AES-256-GCM) + `postgres-primary.pgbackup.json` (AES-256-GCM/PBKDF2, **18 tabelas, 26 linhas**, schema 1–3, **sem sessões/tokens**) + `manifest.json`. Senha do backup somente em `~/.meta-vault/offsite-backup-passphrase.txt`. Backup diário automatizado via Cloudflare Cron → GitHub Actions → rclone, com retenção de 14 dias. |
| **Observabilidade gratuita** | **PASS / básica** | UptimeRobot monitor HTTP `meta-v3-staging.onrender.com` a cada 5 min, estado atual **Up 100%**; logs/eventos do Render disponíveis; `p29-smoke` reproduzível sob demanda. Sentry/Grafana não foram ativados para não criar mais contas. |
| **R2** | **ADIADO** | Não provisionado, conforme decisão. Código de transporte S3/R2 permanece pronto, sem credenciais/bucket. |

## 2. Validações executadas

| Validação | Resultado | Evidência |
|---|---|---|
| Preflight staging com env real (sem imprimir valores) | **PASS** — 0 obrigatórios ausentes, 0 inválidos; `ORION_ENABLED` configurado; `GEMINI_API_KEY` optativa ausente | `C:\Users\Gusta\meta-qa-web\artifacts\staging-preflight.txt` |
| Smoke staging (`api_key` inicial) | **12/12 PASS** | `...\artifacts\staging-smoke-api-key.json` |
| Smoke staging final (`owner_session`) | **12/12 PASS** (duas execuções, 21:54 e 22:12 UTC) | `...\artifacts\staging-smoke-owner-session.json` e `...\staging-smoke-owner-session-final.json` |
| CRUD staging autenticado em `api_key` (Finanças, Dev, Negócios, Saúde, Objetivos, isolamento de conta) | **PASS (12 checks)** | `...\artifacts\staging-crud-smoke-api-key.log` |
| CRUD staging autenticado em `owner_session` | **PASS** — Finanças (201/200, renda 54321, cross-account 403); Dev, Negócios, Saúde, Objetivos (201; progresso 20%) | `browse` na sessão staging / banco Neon |
| Login Google real + persistência + logout | **PASS** — AuthAtiva no UI, sessão persistiu em nova aba (HTTP 200), DELETE 200 e sessão seguinte 401 | Sessão de staging no Chrome; banco Neon |
| Owner-session E2E local PostgreSQL | **6/6 PASS** | `...\artifacts\owner-session-e2e.log` |
| Backup PG criptografado portátil (roundtrip local) | **9/9 PASS** — inclui exclusão de `meta_owner_sessions`/`mcp_tokens`, sanitização de chaves JSON e não reativação de sessão/token | `...\artifacts\pg-backup-roundtrip.log` |
| Backup offsite Google Drive → download → restauração PG em banco limpo | **4/4 PASS** — hashes do bundle conferem; senha errada rejeitada; **18 tabelas / 26 linhas** restauradas com digests idênticos; migrações 1,2,3 compatíveis | `...\artifacts\offsite-restore\restore-proof.json` e `run.log` |
| Estado local dentro do bundle | **PASS (formato + hash)** — `local-state.metabackup` é byte-idêntico ao backup que passou no harness de restauração local 10/10 | `...\artifacts\offsite-restore\verify-from-drive.json`; `...\backup-recovery\` |
| Cron backend autenticado / replay / sem segredo | **PASS** — 200 / 200 / 403 | execução direta contra staging |
| Testes focados (preflight, owner_session, Orion desligado, R2/Firebase/Cron) | **PASS** | `tests/security/orionDisabled.test.ts`, `tests/security/ownerSession*.test.ts`, `tests/unit/p29Preflight.test.ts` etc. |

### Correções de código feitas para a ativação

- `server/orion/availability.ts`: desligamento explícito `ORION_ENABLED=false` e fail-closed para valor inválido; health expõe `orionEnabled`/`orionStatus`.
- `scripts/p29-preflight.mjs`: `ORION_ENABLED=false` dispensa chave de IA sem placeholder; valor inválido continua `inválido`.
- `server/auth/ownerSessionHttp.ts` + `server.ts`: suporte a `META_OWNER_TRUST_PROXY_HOPS=1` para TLS do Render; validação de origem HTTPS alinhada ao `/api/auth/session/config`; pool de sessões com tratamento de erro e `dispose()` no shutdown.
- `scripts/ops/pg-backup.mjs`: backup lógico criptografado portátil em Node/pg, com schema/migrações, FKs, sequências, digests lógicos independentes de timezone/formato textual do PostgreSQL e restauração transacional verificada.
- `scripts/ops/offsite-backup.mjs`, `verify-offsite-restore.mjs`, `staging-crud-smoke.mjs`: bundle offsite, prova de restauração e CRUD de staging reproduzíveis.

## 3. Pendências reais (não bloqueiam o staging no ar, mas bloqueiam release)

- **Rotação das credenciais antigas expostas:** inventário de consumidores em `OPERATIONAL_BOOTSTRAP.md` §4. Não revogar/alterar consumidores de produção (ex.: app AI Studio/produção) sem autorização específica do proprietário. O app `MetaFocoAppPessoal` no AI Studio lista 5 segredos por nome (`DATABASE_URL`, `MCP_ALLOWED_ORIGINS`, `MCP_DATA_DIR`, `MCP_STATIC_TOKEN_HASH`, `MCP_STATIC_TOKEN_LABEL`); os valores não foram lidos/copiados.
- **Adaptador Orion local-first:** ainda não implementado; modelo local não foi instalado/avaliado neste host. Orion permanece desligado.
- **Automação diária do backup offsite:** o bundle/upload/restauração foi executado manualmente e comprovado; agendamento recorrente (rclone/host do proprietário) ainda depende de decisão operacional e da disponibilidade da máquina.
- **Observabilidade:** UptimeRobot cobre HTTP 5 min; alertas por e-mail devem ser confirmados pelo proprietário; Sentry/Grafana não ativados.
- **Firebase:** remover app web redundante é opcional; OAuth consent é externo/não verificado (esperado em staging, não usar com público geral).
- **R2:** adiado; não ativar sem autorização.
- **Homologação física Galaxy A16:** biometria/Keystore real, notificações reais, haptics, deep links, Health Connect, performance e OTA local assinada seguem pendentes.
- **14 dias de estabilidade:** relógio **não iniciado**; critérios de entrada em `OPERATIONAL_BOOTSTRAP.md` §9. Este status não é aprovação de produção.

## 4. Segredos e evidências locais (fora do Git)

- Cofre local: `C:\Users\Gusta\.meta-vault\` — `.env.staging`, `firebase-staging.json`, `oauth-staging.json`, `neon-staging*.url`, `google-owner-sub.txt`, `staging-render-secrets.json`, `offsite-backup-passphrase.txt`, `rclone.conf`.
- Evidências: `C:\Users\Gusta\meta-qa-web\artifacts\` (`staging-preflight.txt`, `staging-smoke-*.json`, `staging-crud-smoke-api-key.log`, `offsite-backup-staging-create.json`, `offsite-restore/restore-proof.json`, `offsite-restore/run.log`, `owner-session-e2e.log`, `pg-backup-roundtrip.log`).
- Nenhum arquivo de cofre ou evidência com segredo foi adicionado ao repositório.

## 5. Operational Closure (2026-12-31, continuação)

- **Render:** o serviço staging é Blueprint-managed e auto-deploya a branch QA; o commit live foi conferido no dashboard após o primeiro push (`cccec8f`) e o deploy seguinte foi acompanhado até o commit de código desta rodada. `GET /api/health` e `/api/auth/session/config` seguem 200/coerentes.
- **Backup offsite diário automatizado:** `scripts/ops/daily-offsite-backup.mjs` (idempotente por dia UTC, retenção 14 dias, verificação por download+hash+decriptação, logs JSON sanitizados, detecção de lacuna para recuperação). Workflow `.github/workflows/staging-ops.yml` roda em Ubuntu com `rclone` e `pg`, usando GitHub Secrets criptografados (`STAGING_DATABASE_URL`, `BACKUP_PASSPHRASE`, `RCLONE_CONFIG_B64`).
- **Agendamento sem depender do PC:** Cloudflare Worker Cron `0 6,18 * * *` dispara smoke + backup (06:00 e 18:00 UTC; 18:00 é a janela de recuperação caso 06:00 falhe) criando tags efêmeras `ops-smoke-*` / `ops-backup-*` no commit da branch QA. O `workflow_dispatch` do GitHub só existe no branch default, por isso o dispatch usa tags (sem commits extras e sem tocar `main`). O cron `*/30 * * * *` continua chamando `/api/automations/tick`.
- **Execução real do Cron:** `wrangler tail` registrou a invocação agendada real de `*/30` em 2026-12-31 22:30:16 UTC com `cf_cron_tick_ok` HTTP 200. O dispatch diário usa o mesmo handler testado e os tags `ops-smoke-*` / `ops-backup-*` dispararam execuções reais no GitHub Actions: smoke `53048360284` (success) e backup `53049262743` (success, bundle verificado e restaurado em banco limpo: 18 tabelas / 26 linhas).
- **Kill Switch real:** ativado via `POST /api/automations/kill-switch` em staging; tick comprometido retornou `killSwitchActive=true` com 0 execuções; restaurado em seguida e tick voltou a `false`. Sessão de teste temporária removida.
- **Restauração não reativa autenticação:** `meta_owner_sessions` e `mcp_tokens` são excluídos do backup e limpos no destino durante restore; chaves sensíveis dentro de JSONB são removidas recursivamente. Teste de roundtrip 9/9 PASS comprova sessão/token antigos ausentes e `authenticate(token)=null` mesmo com sessão ativa pré-existente no destino.
- **Orion local-first:** adaptador `server/orion/localProvider.ts` + 3 testes PASS; avaliação de capacidade para GTX 1650/Ryzen 5 3600/8 GB RAM em `docs/v3/ORION_LOCAL_FIRST.md`. Nenhum modelo instalado; Orion permanece desligado.
- **14 dias:** rastreador `scripts/ops/stability-tracker.mjs` + estado `docs/v3/stability-state.json` (`NOT_STARTED`, 0/14); `start` recusa enquanto `credentialsRotated`, `integrationsDecided` e `physicalA16` não estiverem comprovados.
- **Homologação física:** checklist curto em `docs/v3/PHYSICAL_HOMOLOGATION_A16.md` (apenas o que o emulador não comprova).
- **Privacidade:** e-mails/contas pessoais removidos da documentação pública; permanece apenas o e-mail obrigatório de autoria definido em `AGENT_RULES.md`; histórico Git não foi reescrito.
- **Regressões direcionadas:** 48/48 testes PASS (owner_session, Orion desligado/local, backup/R2, preflight, Cron staging); `lint` PASS; `security:secrets` 0 vazamentos; roundtrip 9/9 PASS; offsite restore do bundle diário 4/4 PASS.
