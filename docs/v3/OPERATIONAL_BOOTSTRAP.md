# META 3.0 — Operational Bootstrap (staging isolado, zero billing por padrão)

> **Status de ativação real (2026-12-31):** [`OPERATIONAL_ACTIVATION.md`](./OPERATIONAL_ACTIVATION.md) — Neon, Render, Firebase, OAuth, Worker Cron, UptimeRobot e backup no Google Drive ativos/verificados; 14 dias **não iniciados**; rotação de credenciais de produção ainda depende de autorização específica.

> **Natureza:** plano operacional executável, não aprovação de produção.
> **Baseline Git:** `recovery/v3-termux-qa` @ `c117502` (Final Reliability Gate).
> **Pesquisa e preços verificados em:** 2026-12-31, nas páginas oficiais linkadas abaixo.
> Nenhuma conta, billing, deploy externo, segredo ou credencial de produção foi criado, alterado ou revogado neste bootstrap.

## 1. Inventário: o que já existe e o que falta provisionar

| Serviço | Já existe no repositório | Provisionado? | Gap real / ação |
|---|---|---|---|
| **Neon/PostgreSQL staging** | `DATABASE_URL`, `DATABASE_SSL_REJECT_UNAUTHORIZED`, `META_OWNER_DATABASE_URL`; migrações V3 automáticas; PostgreSQL 16 local validado | Não confirmado | Verificar console antes de criar. Projeto/branch/role de staging separados. `META_OWNER_DATABASE_URL` exige TLS explícito (`sslmode=require`/`verify-full`). |
| **Render staging** | `render.staging.yaml` (`meta-v3-staging`, Docker, free, health `/api/health`), `Dockerfile` com build args Firebase e `build:prod` | Não confirmado | Usar `render.staging.yaml`, nunca `render.yaml`/`metafocoapppessoal.onrender.com`. Free tier dorme após inatividade; aceitar cold start ou orçamento separado. |
| **Firebase staging** | `src/services/firebaseConfig.ts` + `firebaseClient.ts`: `VITE_FIREBASE_ENV=staging` falha fechado se faltar config ou se reutilizar o projeto de produção; `Dockerfile` repassa os `VITE_FIREBASE_*` | Não confirmado | Criar projeto Spark novo; Auth Google + Firestore; preencher build args no Render staging. `firebase-applet-config.json` continua sendo apenas fallback de produção. |
| **Google OAuth / owner_session** | Fluxo OIDC, cookie `__Host-meta_session`, PKCE mobile, testes HTTP com fixtures; `OWNER_SESSIONS_STAGING.md` | Não confirmado | **Risco:** o próprio documento classifica owner_session como experimental; login frontend, recuperação segura, dispositivos, throttling multi-instância e migração de chaves antigas seguem incompletos. Validar staging primeiro em `api_key`; só migrar para `owner_session` após E2E real e plano de recuperação. |
| **Orion / provedor de IA** | Runtime atual é **hardwired em `@google/genai`** (`server/orion/modelClient.ts`, `agentLoop.ts`, `server.ts`); orçamento e circuit breaker existem | Não | Escolher provedor elegível e implementar adaptador + testes antes de ativar. Sem chave, Orion degrada com `503` honesto. Gemini Free não é elegível para dados pessoais (seção 5). |
| **Observabilidade** | Logs JSON com redaction, `/api/health`, `/api/healthz`, `/api/system-health`; Sentry/Grafana apenas documentados | Parcial (local) | Ativar coleta externa free ou baseline diário de smoke + uptime. Não anexar billing. |
| **Backup remoto** | Backup local AES-256-GCM + recovery key validado; **transporte S3/R2 já conectado** via `r2S3Transport.ts` e `createR2BackupAdapterFromEnv` | Bucket não provisionado | Escolher estratégia sem cobrança obrigatória (seção 6). R2 só após autorização explícita. |
| **Automações / Cron** | `infra/cloudflare-cron/wrangler.staging.toml` + `worker.ts` com guarda de host de produção e `Idempotency-Key` | Não deployado | Configurar `META_BACKEND_URL` HTTPS de staging e secret `META_CRON_SECRET` (≥16 chars) no Worker e no Render; testar `/api/automations/tick` e Kill Switch. |
| **Integrações** | GitHub, Tavily, Google Calendar, MCP e WhatsApp com estados `unavailable` honestos | Não | Ativar só as necessárias. GitHub e Tavily são opcionais; não bloquear staging por integração não usada. |
| **Android QA** | Workflow remoto com emulador, Maestro, CDP, evidências | Sim (run `53029635932`) | Não alterar versão/assinatura; pendências físicas continuam no Galaxy A16. |

### Correções de documentação anterior

- O checklist P29 dizia que o transporte HTTP S3/R2 “ainda não está conectado”. **Isso está desatualizado:** `server/infrastructure/r2S3Transport.ts` usa `@aws-sdk/client-s3` e é ligado por `createR2BackupAdapterFromEnv`. O que falta é apenas provisionar/ autorizar o bucket e credenciais S3.
- O P29 dizia que o frontend não lia `VITE_FIREBASE_*`. **Está desatualizado:** `firebaseConfig.ts` implementa isolamento staging fail-closed e o `Dockerfile` repassa os build args.
- `scripts/p29-preflight.mjs` agora aceita `--env-file` para validar um arquivo `.env` local sem imprimir valores.

## 2. Ordem exata de configuração (executar só após autorização e conferir duplicidade)

1. **Conferir consoles antes de criar qualquer recurso:** Neon (projetos/branches/roles existentes), Render (serviços `meta-v3-staging` ou similares), Firebase (projetos), Google Cloud (OAuth clients), Cloudflare (Workers/R2), AI Studio/Groq/Workers AI. Registrar IDs/nomes encontrados; se já existir staging isolado, reutilizar em vez de duplicar.
2. **Preparar cofre local e inventário de rotação:** criar `~/.meta-vault/.env.staging` (fora do Git, permissão restrita, nunca imprimir) com placeholders de `.env.staging.example`; mapear consumidores das credenciais antigas (seção 4) antes de revogar qualquer coisa.
3. **Neon staging:** criar projeto/branch/banco/role dedicados (Free), TLS obrigatório, senha forte. Não usar `neondb`/role antiga. Se usar `owner_session`, criar banco/branch separado e aplicar `OWNER_SESSION_SCHEMA` (o servidor não aplica essa tabela automaticamente).
4. **Render staging — fase A (`api_key`):** criar Web Service Free a partir de `render.staging.yaml`, apontando para Neon staging. Configurar `DATABASE_URL`, `DATABASE_SSL_REJECT_UNAUTHORIZED=true`, `APP_URL`, `CORS_ALLOWED_ORIGINS`, `META_AUTH_MODE=api_key`, `META_API_KEY` novo (≥32 hex), `MCP_STATIC_TOKEN_HASH` se MCP externo. Validar `/api/health` com `v3PostgresStorage=postgres` e rodar o smoke.
5. **Firebase staging:** criar projeto Spark separado, Auth Google e Firestore com regras default-deny; gerar config web staging; configurar todos os `VITE_FIREBASE_*` e `VITE_API_BASE_URL` no Render; redeploy; validar que o bundle staging não contém o projectId de produção.
6. **Google OAuth + owner_session — fase B:** criar OAuth Client Web novo só para staging; adicionar origem e redirect HTTPS exatos; configurar `META_OWNER_*`, `GOOGLE_OAUTH_*`; aplicar schema owner; trocar `META_AUTH_MODE=owner_session`; testar login real, PKCE Android, CSRF, logout/revogação, sessão expirada, origem não autorizada e indisponibilidade do banco. Se o E2E falhar, voltar para `api_key` e registrar bloqueio de release.
7. **Provedor de IA:** decidir entre local-first, Groq (baixo volume) ou Workers AI; implementar adaptador e evals de orçamento/fallback; configurar segredo só após a decisão. Gemini pago só com billing autorizado. Sem provedor, manter Orion desabilitado com mensagem honesta.
8. **Backup remoto:** adotar o baseline sem billing obrigatório (seção 6), comprovar upload/checksum e **restauração em contexto limpo**; só então, se autorizado, provisionar bucket R2 staging com chave S3 escopada.
9. **Observabilidade:** habilitar logs do Render, agendar smoke diário e monitor de uptime externo free; opcionalmente Sentry/Grafana Free. Definir responsável por alertas e limite de retenção.
10. **Automações:** ajustar `META_BACKEND_URL` em `wrangler.staging.toml`; publicar segredo com `wrangler secret put META_CRON_SECRET --config infra/cloudflare-cron/wrangler.staging.toml`; fazer deploy do Worker staging (free) e testar tick sintético, idempotência, 401 sem segredo e Kill Switch.
11. **Integrações:** habilitar somente GitHub read-only e/ou Tavily se necessários; Calendar/Gmail/Drive/WhatsApp/MCP externo só com consentimento e escopo mínimo. Registrar as que ficarem deliberadamente desligadas.
12. **Fechar rotação:** confirmar que cada credencial nova está em uso e validada; revogar as antigas expostas; rodar `npm run security:secrets`; anexar evidência sem segredos.
13. **Homologação física e início dos 14 dias:** concluir pendências do Galaxy A16 e anexar evidências; só então iniciar o relógio de estabilidade (seção 9).

## 3. Dependências e bloqueios reais

- **Sem login nos consoles não é possível confirmar** se Neon/Render/Firebase/OAuth/Cloudflare já têm recursos; o plano manda verificar antes de criar.
- **Owner session não está pronta para produção** (documento do próprio repositório): não tratar a troca de `api_key` para `owner_session` como simples variável de ambiente.
- **Provedor de IA é decisão de arquitetura + jurídico/privacidade**, não apenas chave: o runtime atual só fala Gemini.
- **Transporte R2 está implementado**, mas bucket/credenciais e autorização financeira não existem; R2 pode exigir perfil de faturamento/assinatura.
- **Render Free (512 MB) não hospeda modelo local.** Modelo local exige host do proprietário ou máquina dedicada, com disponibilidade e segurança próprias.
- **Cold start do Render Free** pode gerar falhas de primeira requisição; o smoke e o monitor devem tolerar/medir isso sem mascarar erro real.

## 4. Rotação urgente de credenciais expostas (sem imprimir valores)

### Regra de execução

1. **Mapear consumidores** pelo nome da variável (tabela abaixo). Não colar valores em chat, issue, commit ou log.
2. **Emitir substituta** com escopo/ambiente mínimo (staging primeiro quando aplicável).
3. **Atualizar e validar** todos os consumidores que precisam continuar funcionando.
4. **Revogar a antiga** e registrar data/hora, serviço e responsável — nunca o valor.
5. Se houver comprometimento ativo, revogar imediatamente e aceitar indisponibilidade temporária; caso contrário, revogar somente após a substituta validada.

| Credencial / variável | Consumidores principais no código | Ação mínima | Ordem / risco |
|---|---|---|---|
| GitHub PAT antigo / `GITHUB_TOKEN` / `GITHUB_OTA_TOKEN` | `server.ts`, `server/orion/researchAgent.ts`, `serverIntegrations.ts`, `server/integrations/integrationHub.ts`, workflows OTA | Criar fine-grained token novo por finalidade (leitura de repo; OTA separado); atualizar Render/secrets; testar operação permitida; revogar antigo | Token de OTA não deve ser reutilizado em staging; não publicar OTA neste bootstrap |
| Neon `DATABASE_URL` antiga (`neondb`/`neondb_owner`) | `server.ts`, `server/persistence/v3Schema.ts`, `server/persistence/v3UnifiedApiBridge.ts`, `server/mcp/pgBackend.ts` | Criar role/banco staging novo; mapear se a URL antiga ainda atende produção; rotacionar senha no console, atualizar Render e cofre; validar health/sync | Não apagar banco/role antigo; produção só com autorização |
| `META_OWNER_DATABASE_URL` | `server.ts`, `server/auth/ownerSessionHttp.ts` | Gerar credencial dedicada de staging com TLS explícito; não reutilizar a URL antiga | Só faz sentido com owner_session; confirmar `sslmode` |
| `GEMINI_API_KEY` exposta | `server.ts`, `server/orion/modelClient.ts`, `server/orion/agentLoop.ts`, `scripts/p29-preflight.mjs` | Revogar a chave antiga no AI Studio; **não gerar substituta free para dados pessoais**; nova chave paga só com decisão/billing autorizado; ou manter IA desligada | Urgente se exposta; Orion fica `503` até decisão |
| `GOOGLE_OAUTH_CLIENT_SECRET` / `GOOGLE_OAUTH_SESSION_SECRET` | `server.ts`, serviços de Calendar, Render | Criar client staging novo; resetar secret do client antigo após mapear produção/Calendar; atualizar Render; testar login | Reset invalida sessões/consumidores atuais |
| `TAVILY_API_KEY` | `server/orion/researchAgent.ts`, `server/commandCenter/commandCenterEngine.ts`, `serverIntegrations.ts` | Revogar no dashboard; gerar nova só se pesquisa ao vivo for necessária em staging | Opcional; sem chave o app já mostra `search_provider_not_configured` |
| `META_API_KEY` / `API_SECRET_KEY` | `server.ts`, `server/middleware/security.ts`, clientes web/Android de QA | Identificar clientes ativos; gerar 32+ hex; atualizar Render e clientes; revogar antiga | Rotação invalida clientes instantaneamente; QA Android usa chave efêmera do run |
| `META_CRON_SECRET` | `infra/cloudflare-cron/worker.ts`, `server/middleware/security.ts`, Render | Gerar novo ≥32 hex; atualizar Render e Worker juntos; testar tick autenticado e recusa sem segredo | Se só um lado mudar, automação para com 401 |
| `CLOUDFLARE_R2_*` | `server/infrastructure/r2BackupAdapter.ts`, `r2S3Transport.ts` | Ainda não existem; quando autorizado, criar token S3 escopado ao bucket staging (não usar token genérico) | Não provisionar sem autorização |
| `META_OWNER_GOOGLE_SUB` / client IDs | Auth owner_session | Não são segredos; validar valores, não “rotacionar” | — |

> Evidência de rotação: registrar apenas “credencial X revogada em data Y; substituta em uso por Z; smoke PASS”. `npm run security:secrets` deve seguir em **0 vazamentos**.

## 5. Orion: alternativas de IA elegíveis (pesquisa oficial em 2026-12-31)

**Conclusão antecipada:** o runtime atual só integra Gemini. Para dados pessoais, **Gemini API não paga está fora**; a opção mais segura é **modelo local** no host do proprietário. Groq Free e Workers AI Free só são elegíveis para staging sintético/baixo volume e depois de revisão de dados + adaptador. Nenhum provedor externo deve ser ativado nesta rodada.

| Opção | Custo verificado | Limites/termos relevantes | Privacidade / elegibilidade | Ação necessária |
|---|---|---|---|---|
| **Gemini API — quota gratuita (Unpaid Services)** | $0 | Termos efetivos 23/03/2026: Google usa conteúdo e respostas para melhorar produtos; revisores humanos podem ler/processar entradas e saídas; “não envie informações sensíveis, confidenciais ou pessoais” | **Não elegível para dados pessoais do META** | Não usar chave free para Orion pessoal |
| **Gemini API — pago** | Por uso, conforme página oficial de preços; exige Cloud Billing ativo | Termos de Paid Services: prompts/respostas não usados para melhorar produtos; processamento conforme DPA | Elegível tecnicamente, mas exige autorização de billing e orçamento | Decisão do proprietário; já compatível com o código |
| **Groq Cloud — Free Plan** | $0 dentro da cota; sem cobrança automática; Developer plan é pago | 10 RPM, 100 RPD, 8K TPM, 200K TPD para `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `qwen/qwen3.8-27b`; 429 ao estourar. Página “Your Data”: inferência não é retida por padrão; ZDR configurável; metadata de uso sempre coletada | Potencialmente elegível para volume baixo; revisar termos e ativar ZDR; **não compatível sem adaptador** | Implementar driver OpenAI-compatible, orçamento e evals; não serve para uso diário intenso (100 req/dia) |
| **Cloudflare Workers AI — Free** | 10.000 Neurons/dia grátis; acima exige Workers Paid ($0,011/1.000 Neurons); alguns modelos exigem meio de pagamento | Modelos têm preço em Neurons por token; ex. `@cf/openai/gpt-oss-20b` e `@cf/qwen/qwen3-30b-a3b-fp8` consumem milhares de Neurons por milhão de tokens | Potencialmente elegível dentro do free; revisar política de dados/DPA e modelos; útil se Cloudflare já for usado para Cron | Adaptador Workers AI/REST; não usar modelo que exija billing; monitorar consumo diário |
| **OpenRouter — modelos `:free`** | $0 até 50 req/dia; 1.000/dia após comprar ≥10 créditos alguma vez (gasto não obrigatório, mas conta com crédito) | 20 RPM; limite diário por conta; políticas de retenção variam por provedor upstream | **Não elegível por padrão** para dados pessoais sem ZDR/contrato por modelo | Não selecionado; se avaliado, só dados sintéticos |
| **Mistral API** | Sem free tier de API confirmado de forma consistente; tratar como pago | Fontes secundárias divergem; não usar como base de decisão | Não selecionado | Ignorar até haver página oficial clara |
| **Modelo local (Ollama / llama.cpp / LM Studio)** | $0 de API/licença; custo é hardware e energia | Roda offline; qualidade/velocidade depende de RAM/VRAM; 8 GB RAM roda modelos 3B–4B quantizados com limitações; 16 GB+ é confortável para 7B–8B | **Melhor opção de privacidade**: dados não saem do host; não depende de termos de terceiros | Hospedar em máquina do proprietário (não no Render Free); expor só por túnel privado autenticado se precisar de acesso remoto; implementar adaptador; medir latência e qualidade antes de escolher modelo |

**Recomendação operacional:** manter Orion com IA desligada (`ORION_ENABLED=false`) até o proprietário escolher; priorizar **local-first** para dados reais; usar Groq/Workers AI apenas como fallback sintético/baixo volume; Gemini pago somente com billing explicitamente autorizado.

**Implementado (2026-12-31):** `ORION_ENABLED=false` é um desligamento explícito e fail-closed. O runtime não constrói cliente de provedor nem com chave presente, `/api/health` informa `orionEnabled=false`/`orionStatus=disabled`, as rotas de IA retornam `503` com `code=ORION_DISABLED`, e `p29-preflight` aceita `ORION_ENABLED=false` sem exigir chave ou placeholder. Valor inválido em `ORION_ENABLED` falha fechado (`orionStatus=invalid` / `ORION_CONFIG_INVALID`). Um provedor local/Groq/Workers AI ainda exige adaptador; o preflight continua exigindo `GEMINI_API_KEY` apenas quando `ORION_ENABLED` não está explicitamente desligado.

## 6. Backup remoto sem cobrança obrigatória

| Estratégia | Custo verificado | Prós/contras | Decisão recomendada |
|---|---|---|---|
| **Cópia offline do `.metabackup` criptografado para nuvem existente do proprietário** (Google Drive/OneDrive/WebDAV/SFTP via `rclone` ou upload manual) | $0 incremental dentro da cota já existente; nenhum novo billing | Zero código novo; usa criptografia AES-256-GCM já validada; RPO depende de disciplina/agendamento no host do proprietário; não é automático no app | **Baseline imediato** para staging/release sem billing |
| **Cópia manual/semanal para repositório privado GitHub** (Git LFS/release asset ou artifact de workflow) | GitHub Free: 500 MB de artifacts por conta, 2.000 min/mês em repo privado; repo público tem Actions grátis, mas artifacts ficam públicos — **não usar repo público para backup** | Ciphertext pequeno (~5 KB/backup) cabe facilmente; exige repo privado e token; retenção de artifact não é arquivo permanente; não é restore automático no app | Alternativa de contingência; não é o transporte principal |
| **Cloudflare R2 staging** | Free: 10 GB-mês, 1M Class A, 10M Class B, egress grátis. A partir de 01/01/2027, Standard PAYG novo: $0,0185/GB-mês acima do free; operações $4,50/M Class A e $0,36/M Class B. Ativar R2 exige assinatura/perfil de faturamento (pode exigir meio de pagamento) | **Código já pronto** (`r2S3Transport.ts` + adapter + testes); automatizável no app; precisa autorização e atenção a overage | Só provisionar **após autorização explícita**; não é pré-requisito do baseline |
| **Backblaze B2** | Primeiros 10 GB de armazenamento sempre grátis; $6,95/TB-mês acima; egress grátis até 3x o armazenado; chamadas A/B/C grátis; cadastro pede cartão/fatura | Preço bom, mas exigiria nova conta/credenciais e adaptação/validação de endpoint; não há adapter B2 dedicado | Não selecionado; R2 já tem transporte pronto |
| **Apenas armazenamento local** | $0 | Não é offsite; perde-se com o dispositivo | Insuficiente para release |

**Fluxo mínimo reproduzível (baseline):**

1. No META, gerar backup criptografado com senha forte + Recovery Key guardada separadamente; exportar o `.metabackup`.
2. Calcular SHA-256 do arquivo e registrar em `manifest.sha256` (nunca registrar senha/recovery key).
3. Copiar os dois arquivos para destino offsite escolhido (ex.: pasta privada no Google Drive via `rclone copy`), fora do repositório e sem exposição pública.
4. Periodicamente (e antes de qualquer release) baixar de volta para máquina limpa, validar SHA-256, abrir em perfil limpo, descriptografar e restaurar; comparar dados sintéticos antes/depois.
5. Só depois de autorização, habilitar R2 staging com credenciais S3 escopadas e repetir o teste de upload/restauração/tamper via rota autenticada.

## 7. Harnesses reproduzíveis no repositório

Os scripts de QA locais agora estão versionados em `scripts/qa/` e não dependem mais de `C:\Users\Gusta\meta-qa-web` nem de pacotes fora do repositório:

| Harness | Comando | Requisitos | Evidência |
|---|---|---|---|
| **Backup/recovery criptografado** | `npm run test:web:backup` | Backend QA local em loopback + `QA_API_KEY` ou `QA_ENV_FILE` | `artifacts/qa/backup-recovery/` (ou `QA_ARTIFACT_DIR`) |
| **PWA/Service Worker** | `npm run test:web:pwa` | `playwright-core` + Chrome/Chromium/Edge local | `artifacts/qa/pwa-sw/` (ou `QA_ARTIFACT_DIR`) |
| **Regressão web** | `npm run test:web:regression` | Backend QA local + `QA_API_KEY` | `artifacts/qa/` |
| **Smoke de staging** | `npm run smoke:staging -- --base-url https://<staging>` | Nenhum segredo; endpoints públicos | stdout/JSON opcional |

Variáveis aceitas pelos harnesses locais: `QA_BASE_URL`, `QA_API_KEY`, `QA_ENV_FILE` (JSON com `apiKey`), `QA_ARTIFACT_DIR`, `PLAYWRIGHT_CHROMIUM_EXECUTABLE`, `QA_PWA_PORT`. Os scripts recusam host não-loopback e nunca imprimem a chave.

**Execução portada verificada em 2026-12-31 (contra o backend local isolado):**

- Backup/recovery: **10/10 PASS** (envelope AES-256-GCM, export sem plaintext, SHA-256 externo, senha errada, arquivo adulterado, preview, restauração, comparação canônica em 14 domínios, reload, 0 erros).
- PWA/Service Worker: **14 PASS + 1 NOT APPLICABLE** (prompt nativo headless), incluindo offline, update v1→v2 com 2 abas, ativação após fechar todas, IndexedDB/localStorage preservados, reconexão e `/api` fora do CacheStorage.
- Smoke local: **12/12 PASS** (health, healthz, shell/manifest/sw, auth config, 401 sem credencial, CORS permitido/negado).
- Evidências atualizadas: `C:\Users\Gusta\meta-qa-web\artifacts\backup-recovery\`, `...\pwa-sw\`, `...\p29-smoke-local.json` (fora do Git).

## 8. Comandos de preflight e smoke para staging

```bash
# 1) Preflight estático (sem rede, sem imprimir segredos)
node scripts/p29-preflight.mjs --env staging --env-file ~/.meta-vault/.env.staging
node scripts/p29-preflight.mjs --env staging --env-file ~/.meta-vault/.env.staging --json > artifacts/qa/staging-preflight.json

# 2) Smoke público de staging (HTTPS, nunca produção)
node scripts/p29-smoke.mjs \
  --base-url https://<SEU-SERVICO-STAGING>.onrender.com \
  --origin https://<SEU-SERVICO-STAGING>.onrender.com \
  --expect-auth-mode owner_session \
  --json > artifacts/qa/staging-smoke.json

# 3) Validação local dos harnesses (backend QA em 127.0.0.1)
QA_ENV_FILE=/caminho/seguro/qa-env.json npm run test:web:backup
npm run test:web:pwa
```

**Leitura do preflight:** com `ORION_ENABLED=false`, nenhuma chave de IA é exigida e o preflight pode ficar verde sem chave fictícia. Se `ORION_ENABLED=true` (ou ausente), o runtime só integra Gemini e o preflight exige `GEMINI_API_KEY`; para local/Groq/Workers AI ainda é necessário implementar o adaptador. Valor inválido de `ORION_ENABLED` é reportado como `inválido` e falha o gate.

**Critério de sucesso do smoke:** `ok: true`; `/api/health` e `/healthz` 200; `v3PostgresStorage=postgres`; `authRequired=true`; shell/manifest/sw 200; `authMode` coerente; rota protegida 401 sem sessão; CORS permite origem de staging com credenciais e nega `https://cors-probe.invalid`.

## 9. Critérios objetivos para iniciar os 14 dias de estabilidade

**Status atual: 0/14 — NÃO INICIADO.** O relógio só começa quando **todos** os itens abaixo forem verdadeiros e evidenciados (dados sintéticos em staging, sem segredos em anexos):

1. `preflight:staging` sem `inválido` e sem `missingRequired` **ou** bloqueio de IA formalmente aceito com Orion desligado e preflight verde para os serviços ativos.
2. `smoke:staging` 100% PASS em duas execuções consecutivas separadas por ≥10 min (inclui cold start do Render Free).
3. Neon staging com migrações aplicadas, `v3PostgresStorage=postgres`, CRUD autenticado e isolamento entre duas contas sintéticas comprovados.
4. Firebase staging isolado confirmado no bundle (projectId diferente de produção).
5. Autenticação escolhida validada ponta a ponta (se `owner_session`: login Google real, PKCE Android, CSRF, logout/revogação; se `api_key`: rotação e clientes documentados) e modo de fallback registrado.
6. Backup criptografado remoto (ou baseline offsite aprovado) com pelo menos um ciclo upload → checksum → download → restauração em ambiente limpo → comparação antes/depois **PASS**, além de rejeição de senha errada e arquivo adulterado.
7. Rotação/revogação das credenciais expostas concluída; `npm run security:secrets` = 0 vazamentos.
8. Observabilidade ativa: logs do Render acessíveis, smoke diário agendado e monitor de uptime com alerta para o proprietário.
9. Cron staging autenticado com tick sintético PASS, idempotência e Kill Switch comprovados; nenhum segredo de produção no Worker staging.
10. Integrações necessárias ao escopo aprovadas; as não usadas formalmente desligadas (estado `unavailable` honesto).
11. Pendências físicas do Galaxy A16 concluídas e assinadas (biometria/Keystore, notificações, haptics, deep links, Health Connect, performance, OTA local assinada sem publicar).
12. Nenhum incidente aberto de severidade alta/crítica, nenhum dado real de produção em staging e orçamento de IA/tokens definido (mesmo que seja “IA desligada”).

**Critérios de manutenção diária (UTC) durante 14 dias consecutivos:**

- 1 execução diária de `p29-smoke` com `ok: true`; no máximo 1 dia isolado sem coleta, nunca 2 consecutivos; qualquer lacuna >24 h sem justificativa reinicia a contagem.
- Disponibilidade dos probes ≥99% e nenhuma indisponibilidade contínua >30 min; `5xx` <1% das requisições de API por dia.
- 0 perda de dados, 0 vazamento de segredo, 0 bypass de autenticação/isolamento entre contas, 0 uso de produção por staging.
- Backup diário com SHA-256 verificado; restauração completa bem-sucedida no início e no fim do período (e após qualquer migração/incidente relevante).
- Orion: 0 dias acima de 100% de `ORION_DAILY_TOKEN_BUDGET`; sem provedor configurado, 0 chamadas pagas.
- Kill Switch testado no início, no fim e após qualquer mudança de regra proativa.
- **Reinicia a contagem** qualquer: perda de dados, incidente crítico de segurança, vazamento de credencial, indisponibilidade >30 min, restauração falha, migração sem rollback ou descoberta de uso de produção.

## 10. Checklist único do proprietário (ordem correta)

- [ ] **1. Conferir consoles** (Neon, Render, Firebase, Google Cloud, Cloudflare, AI Studio/Groq) e anotar recursos já existentes; não criar duplicatas.
- [ ] **2. Aprovar o provedor de IA e a política de dados:** local-first (recomendado), Groq/Workers AI somente baixo volume, ou Gemini pago com billing; sem free Gemini para dados pessoais.
- [ ] **3. Aprovar o destino offsite de backup sem billing obrigatório** (nuvem existente do proprietário via rclone/upload manual ou repo privado GitHub) e o responsável pela cópia/restauração.
- [ ] **4. Autorizar e criar Neon staging** (projeto/branch/role, TLS, banco owner separado se usar owner_session).
- [ ] **5. Autorizar e criar Render staging Free** a partir de `render.staging.yaml`, fase `api_key`, com segredos novos; validar health/smoke.
- [ ] **6. Autorizar e criar Firebase staging Spark** isolado; configurar Auth/Firestore e build args; redeploy.
- [ ] **7. Autorizar Google OAuth staging** e configurar owner_session; testar E2E; só migrar se passar (ou manter api_key formalmente).
- [ ] **8. Configurar observabilidade** (logs Render + smoke diário + uptime free; opcional Sentry/Grafana Free).
- [ ] **9. Configurar backup remoto baseline** e executar restauração limpa; só depois autorizar R2 staging, se desejado.
- [ ] **10. Autorizar Cloudflare Worker Cron staging** e `META_CRON_SECRET`; testar tick e Kill Switch.
- [ ] **11. Ativar integrações mínimas** (GitHub/Tavily/Calendar conforme escopo) e registrar as desligadas.
- [ ] **12. Executar rotação/revogação** das credenciais antigas conforme seção 4, sem imprimir valores; rodar `npm run security:secrets`.
- [ ] **13. Concluir pendências físicas do Galaxy A16** (lista em `FINAL_RELIABILITY_GATE.md`), sem publicar OTA.
- [ ] **14. Declarar início dos 14 dias** somente com os 12 critérios da seção 9 atendidos; anexar evidências em `artifacts/qa/stability-day-00/`.

## 11. Custos e bloqueios resumidos

- **Custo recorrente obrigatório do plano:** $0, desde que todos os serviços permaneçam em free tier e nenhum billing seja ativado. Riscos de overage: R2 acima de 10 GB, Workers AI acima de 10k Neurons/dia, Render paid, Neon além do free, B2 além de 10 GB, Gemini paid.
- **Não fazer sem o proprietário:** criar contas, anexar cartão, ativar R2/billing, publicar Worker/Render, revogar credenciais produtivas, alterar produção, publicar OTA/Release.
- **Veredito:** o bootstrap operacional está **documentado e com scripts prontos**, mas **a release oficial continua bloqueada** por credenciais/contas externas, decisão de IA, owner_session, backup remoto validado, homologação física e 14 dias de estabilidade.

## 12. Adendo de ativação (2026-12-31)

Capacidades adicionadas e verificadas localmente nesta rodada (ainda sem provisionamento externo):

| Capacidade | Comando | Verificação local |
|---|---|---|
| Orion explicitamente desligado | `ORION_ENABLED=false` | 2 testes de runtime + 2 de preflight PASS; health `orionStatus=disabled`, rotas de IA `503 ORION_DISABLED`, sem chave/placeholder |
| Schema owner_session | `META_OWNER_DATABASE_URL='postgresql://...' npm run staging:owner-schema` | script aplica `meta_owner_sessions` e confirma existência; testado no PG16 local |
| E2E owner_session com PostgreSQL real | `PG_BACKUP_TEST_DATABASE_URL='postgresql://...' npm run staging:verify-owner-session` | 6/6 PASS: Origin cruzado 403, subject errado 401, cookie `__Host` HttpOnly/Secure/Strict, rota protegida 200, persistência após restart, revogação 401 |
| Proxy TLS do Render | `META_OWNER_TRUST_PROXY_HOPS=1` (ou `META_OWNER_TRUST_PROXY_IPS`) | teste de middleware com `X-Forwarded-Proto: https` PASS; sem configuração continua fail-closed 403 |
| Backup PG criptografado portátil | `node scripts/ops/pg-backup.mjs backup --out <file>` / `restore --in <file>` | roundtrip 7/7 PASS: 15 tabelas, 7 linhas, AES-256-GCM/PBKDF2, senha errada e arquivo adulterado rejeitados, restauração com digests idênticos, recusa em destino não vazio |
| Bundle offsite local + PG | `BACKUP_PASSPHRASE=... DATABASE_URL=... npm run staging:offsite-backup -- create --local-backup <file.metabackup> --out-dir <dir> [--require-offsite]` | bundle `META_OFFSITE_BUNDLE_V1` criado e verificado (`manifest.json` com SHA-256); sem `RCLONE_REMOTE` fica `local_only`; cópia Google Drive depende de `rclone config` do proprietário |
| Inventário local | `node scripts/qa/...`/CLIs | nenhum CLI de nuvem autenticado; sem sessão de navegador conectada -> provisionamento externo bloqueado até login humano |

### Lacunas de owner_session fechadas nesta rodada

- `META_OWNER_TRUST_PROXY_HOPS` adicionado para Render staging; antes, só IPs literais funcionavam e o middleware retornava 403 porque `req.secure` ficava falso atrás do proxy TLS.
- Pool do owner_session agora trata erros de conexão ociosa sem derrubar o processo e é encerrado no shutdown.
- `GET /api/auth/session/config` agora só declara `ownerSessionConfigured=true` com origem HTTPS válida (mesma regra do middleware).
- Script de migração da tabela de sessões e teste E2E com PostgreSQL real adicionados.
- Ainda pendente para produção: rate limit distribuído, gestão de dispositivos/sessões, migração do modo `api_key` com recuperação testada, E2E com Google OAuth real no Render e compatibilidade cross-origin/WebView.

### Evidências locais desta rodada (fora do Git)

- `C:\Users\Gusta\meta-qa-web\artifacts\pg-backup-roundtrip.log` e relatório JSON em `%TEMP%\meta-pgbackup-roundtrip-*`.
- `C:\Users\Gusta\meta-qa-web\artifacts\owner-session-e2e.log`.
- `C:\Users\Gusta\meta-qa-web\artifacts\offsite-bundle-local\` (bundle local verificado; cópia Google Drive ainda não realizada).
- Nenhuma conta, billing, deploy externo ou segredo de produção foi criado/alterado.
