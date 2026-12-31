# META 3.0 — Plano de rotação de credenciais expostas (sem valores)

> **Escopo:** preparação executável. Nenhuma credencial de produção foi revogada, alterada ou lida nesta rodada. Produção só deve ser tocada após autorização específica do proprietário. Nunca colar valores em chat, issue, commit ou log.

## 1. Inventário de consumidores (nomes de variáveis apenas)

| Credencial exposta | Consumidores conhecidos | Ação de substituição | Revogação da antiga |
|---|---|---|---|
| **GitHub PAT / `GITHUB_TOKEN` / `GITHUB_OTA_TOKEN`** | `server.ts`, `server/orion/researchAgent.ts`, `serverIntegrations.ts`, `server/integrations/integrationHub.ts`; Render produção/staging; GitHub Actions OTA; segredo do Worker staging `GITHUB_DISPATCH_TOKEN` (staging já usa a credencial atual do proprietário apenas para criar tags `ops-*`) | Emitir fine-grained PATs separados por finalidade (leitura de repo para integração; OTA separado; dispatch staging com `contents: write` apenas no repo). Atualizar cada consumidor em janela controlada. | Revogar PATs antigos após validar os novos; nunca reutilizar token de OTA em staging. |
| **Neon `DATABASE_URL` antiga (`neondb`/role antigo)** | App AI Studio de produção (`MetaFocoAppPessoal`, segredo `DATABASE_URL` listado no console), Render produção (se aplicável), scripts locais antigos. Staging **não** usa essa URL (usa `meta-v3-staging`/`meta_staging_owner`). | Criar role/banco de produção novo ou rotacionar senha no projeto correto; migrar dados/consumidores; validar. | Revogar senha/role antigo somente depois de todos os consumidores migrarem. |
| **`GEMINI_API_KEY` antiga** | `server.ts`, `server/orion/modelClient.ts`, `server/orion/agentLoop.ts`, app AI Studio/produção (se configurada). Staging está com Orion desligado e sem chave. | Decidir provedor: local-first (recomendado) ou Gemini pago com billing autorizado; gerar chave nova somente no provedor elegível. | Revogar a antiga no AI Studio; não usar quota gratuita para dados pessoais. |
| **`GOOGLE_OAUTH_CLIENT_SECRET` / `GOOGLE_OAUTH_SESSION_SECRET`** | `server.ts`, serviços de Calendar, Render produção; cliente OAuth de produção. Staging usa cliente OAuth novo `META V3 Staging Web` no projeto `meta-v3-staging`. | Criar/rotacionar cliente OAuth de produção no projeto correto; atualizar Render produção; testar login/Calendar. | Resetar segredo antigo após validar; invalida sessões/consumidores atuais. |
| **`TAVILY_API_KEY`** | `server/orion/researchAgent.ts`, `server/commandCenter/commandCenterEngine.ts`, `serverIntegrations.ts`; opcional em produção/staging (staging sem chave). | Gerar nova chave apenas se pesquisa ao vivo for necessária. | Revogar antiga no dashboard Tavily. |
| **`META_API_KEY` / `API_SECRET_KEY`** | `server.ts`, `server/middleware/security.ts`, clientes web/Android de produção (não o staging atual, que usa `owner_session`). | Gerar 32+ hex novo, atualizar clientes e Render produção em conjunto. | Revogar antiga imediatamente após a troca coordenada. |
| **`META_CRON_SECRET`** | Worker Cron de produção (se existir), Render produção. Staging já usa segredo novo exclusivo (`meta-v3-cron-staging`). | Gerar ≥32 hex; atualizar Worker e backend na mesma janela; testar tick e recusa sem segredo. | Revogar antigo nos dois lados. |
| **Segredos do app AI Studio de produção** (`DATABASE_URL`, `MCP_ALLOWED_ORIGINS`, `MCP_DATA_DIR`, `MCP_STATIC_TOKEN_HASH`, `MCP_STATIC_TOKEN_LABEL`) | App `MetaFocoAppPessoal` (conta de produção no AI Studio); valores não foram lidos/copiados. | Revisar cada um com o proprietário; `MCP_STATIC_TOKEN_HASH` exige gerar novo token e novo hash; `DATABASE_URL` depende da rotação Neon. | Após atualizar o app, invalidar tokens/URLs antigos. |
| **Credenciais de staging** | Neon staging (senha rotacionada), Render staging (segredos novos gerados), OAuth staging (cliente novo), Worker staging (segredos novos), GitHub Actions secrets (`STAGING_DATABASE_URL`, `BACKUP_PASSPHRASE`, `RCLONE_CONFIG_B64`) | Já rotacionadas/criadas nesta ativação; não reutilizar em produção. | Antigas de staging não são usadas por produção. |

## 2. Ordem segura de execução (quando o proprietário autorizar)

1. **Congelar janela e backup:** confirmar backup offsite verificado (`gdrive:meta-backups/staging/daily/<dia>`) e snapshot do banco de produção antes de qualquer rotação.
2. **Mapear consumidores ativos:** conferir Render produção, Worker Cron de produção, app AI Studio, integrações Calendar/GitHub/Tavily, GitHub Actions secrets e Android/Web configs. Não revogar antes de saber quem usa.
3. **Emitir substitutas** com escopo mínimo, uma credencial por vez; armazenar somente em cofre local (`~/.meta-vault/`) e secrets oficiais.
4. **Atualizar consumidores de produção** (somente com autorização específica): Render → Worker → app AI Studio → clientes web/Android → integrações.
5. **Validar:** health/smoke de produção, login/Calendar, tick de automação, leitura GitHub/Tavily e teste de sincronização; verificar logs sem segredos.
6. **Revogar antigas** e registrar apenas data, serviço, responsável e “smoke PASS” (nunca o valor).
7. **Pós-rotação:** rodar `npm run security:secrets`, revisar `docs/v3/OPERATIONAL_BOOTSTRAP.md` §4 e atualizar o rastreador de estabilidade (`credentialsRotated=true` somente com evidência).

## 3. O que NÃO fazer sem autorização específica

- Não alterar variáveis/segredos do Render produção, app AI Studio de produção, Worker Cron de produção ou contas Google/GitHub de produção.
- Não revogar PAT, chave Gemini, segredo OAuth, Tavily, `META_API_KEY` ou `META_CRON_SECRET` antigos antes de confirmar a substituta e seus consumidores.
- Não reutilizar credenciais de produção em staging nem copiar valores de produção para o repositório/cofre de staging.
- Não reescrever histórico Git para “apagar” exposições antigas; rotação é a mitigação correta.
