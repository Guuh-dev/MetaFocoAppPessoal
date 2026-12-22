# META 3.0 — Deep Technology Research, Architectural Decisions & P0–P29 Matrix

**Data da pesquisa e verificação de fontes:** 2026-12-21  
**Escopo:** Investigação técnica abrangente (P4) cobrindo Infraestrutura, Persistência & Dados, Segurança & Autenticação, Inteligência Artificial (Orion), Integrações Pessoais e Engenharia/Performance/Qualidade para o roadmap completo **P0–P29** do META 3.0 como sistema operacional pessoal profissional de proprietário único.  
**Transparência operacional:** Pesquisa conduzida com buscas web reais em documentação oficial e fontes atualizadas em 2026-12-21. Nenhum serviço externo foi provisionado, nenhuma conta foi alterada e nenhum faturamento foi ativado. A execução foi consolidada em frentes especializadas sequenciais/paralelas (sem simulação de subagentes inexistentes no runtime).

---

## 1. Resumo Executivo — Arquitetura Recomendada META 3.0

O META 3.0 adota uma arquitetura pragmática de **custo base US$ 0/mês (sem cartão obrigatório)**, **zero novo banco desnecessário**, **segurança fail-closed** e **caminho claro de escala** caso o proprietário autorize faturamento no futuro:

- **Backend / API:** **Manter Render Free** (já operacional) com migração opcional futura para **Google Cloud Run Always Free** (apenas se billing for autorizado e cold start do Render incomodar).
- **Proatividade com app fechado (sem burlar políticas):** **Cloudflare Workers Cron Triggers** (5 crons/conta, 100k req/dia grátis) disparando `POST /api/automations/tick` autenticado por `META_CRON_SECRET` dedicado + **Neon Serverless Postgres** para regras, leases distribuídos, histórico, notificações e Kill Switch.
- **Persistência Híbrida (2 bancos nuvem + 1 local, sem inflar a stack):**
  - **IndexedDB Transacional Nativo (`metaLocalDb.ts`)** — fonte local-first imediata + outbox atômico por conta + cofre local de backups criptografados.
  - **Firebase Firestore (Spark)** — sync em tempo real de conversas/memórias/estado do usuário + Firebase Auth + FCM Push gratuito ilimitado.
  - **Neon Serverless Postgres (Free + `pgvector`)** — plano de controle operacional (sessões HttpOnly, MCP store/dedup, orçamento Orion, automações/leases/notificações, registro de metadados de backup) e, a partir de P6, índice vetorial semântico via `pgvector`.
- **Backups & Disaster Recovery (P5):** Criptografia autenticada **AES-256-GCM + PBKDF2-SHA-256 (250k iterações) + Recovery Key de 256 bits** (independente do dispositivo), armazenamento local imediato + exportação `.metabackup` portátil + destino remoto frio recomendado **Cloudflare R2** (10 GB grátis, **$0 egress**) quando autorizado.
- **Orion Intelligence (P6–P9):** **Google Gemini API via `@google/genai` (Interactions API)** como motor principal com **Model Router 3-tier + Budget Gate** + `gemini-embedding-2` sobre `pgvector` + **custom TypeScript harness** (preservando ExecutionLedger, Receipts, Undo e HITL) + **Promptfoo** em CI para evals. **A assinatura pessoal Google AI Pro NÃO concede uso gratuito nem termos de privacidade pagos na Gemini API.**
- **Integrações Pessoais (P10–P11):** Google Auth Platform em **Personal Mode** (elimina limite de 100 usuários, expiração de 7 dias e auditoria CASA para uso pessoal de proprietário único), MCP **Streamable HTTP stateless + OAuth 2.1 (RFC 9728 / PKCE / RFC 8707)**, **FCM + Web Push VAPID + Telegram Bot API**, e **Health Connect** na fase nativa (P26).

---

## 2. Decisões Detalhadas por Domínio (Template Completo Obrigatório)

---

### Domínio 1 — Infraestrutura & Proatividade com App Fechado

#### Decisão 1A: Hospedagem do Backend + Despertador Proativo Durável

- **Problema que queremos resolver:** Manter o servidor Node/Express (Orion, MCP Streamable HTTP, OAuth bridge, webhooks) disponível com custo zero/mínimo e executar automações proativas (briefings, alertas, revisões) mesmo com o app fechado no celular/desktop, sem recorrer a pings artificiais que violam termos de serviço.
- **Soluções disponíveis:** Cloudflare Workers / Pages / Durable Objects / Workflows / Queues / Cron Triggers / R2; Google Cloud Run + Cloud Scheduler; Render; Railway; Vercel; Firebase Hosting/Functions; Supabase Edge Functions; GitHub Actions cron.
- **Fontes oficiais e datas (verificadas em 2026-12-21):**
  - Cloudflare Workers / Durable Objects / Workflows / Queues / Cron / R2 Pricing & Limits Docs (`developers.cloudflare.com`, 2026)
  - Render Pricing & Free Tier Docs (`render.com/pricing`, 2026)
  - Railway Plans & Free Tier Docs (`railway.com/pricing`, 2026)
  - Vercel Hobby/Pro Limits (`vercel.com/docs/limits`, 2026)
  - Google Cloud Run Always Free & Cloud Scheduler Pricing (`cloud.google.com/run/pricing`, `cloud.google.com/scheduler/pricing`, 2026)
  - GitHub Actions Billing Docs (`docs.github.com`, 2026)
- **Comparação técnica:**

| Plataforma | Limites Gratuitos (2026) | Comportamento Idle / Cold Start | Limitações Técnicas Críticas | Custo Pago Inicial |
| :--- | :--- | :--- | :--- | :--- |
| **Render (Atual)** | 750 h/mês, 512 MB RAM, 5 GB egress, 500 min build | Spin-down após 15 min (~30–60s cold start) | Disco efêmero; **Render Postgres Free expira em 30 dias** | $7/mês (web) + workspace |
| **Google Cloud Run** | Always Free: 2M req/mês, 180k vCPU-s, 360k GiB-s, 1 GB egress (NA) | Scale-to-zero com wake rápido (~1–3s) | **Exige conta de faturamento/cartão** | Pay-as-you-go por 100ms |
| **Cloudflare Workers + Cron** | 100k req/dia, 10 ms CPU/inv, 128 MB RAM, **5 Cron Triggers/conta**, $0 egress | ~0 ms (edge) | Runtime V8 isolate (não roda Express completo/Baileys) | $5/mês (10M req, 30M CPU-ms) |
| **Cloudflare Workflows / Queues / DO** | Workflows: 3k steps/dia + 1 GB; Queues: 10k ops/dia (24h); DO (SQLite): 100k req/dia + 13k GB-s/dia | ~0 ms | Exigem arquitetura Workers nativa | $5/mês base + uso |
| **Cloudflare R2** | **10 GB/mês**, Class A/B incluídas, **$0 egress sempre** | N/A | Storage de objetos S3 compatível | $0.0185/GB-mês Standard ($0.01 IA) |
| **Railway** | $1–$5/mês de crédito free, 0.5 GB RAM, 1 vCPU, 1 projeto / 3 serviços | Dorme após 5–10 min | Crédito free pequeno acaba fácil com tráfego constante | $5/mês Hobby ($5 crédito) |
| **Vercel Hobby** | 100 GB transfer, 1M invocations, 4 CPU-h, timeout 300s | Serverless puro | **Somente uso não-comercial**; ruim para Express/MCP/Baileys | $20/seat/mês |
| **Google Cloud Scheduler** | 3 jobs grátis/mês | Gerenciado | **Exige conta de faturamento** | $0.10/job extra/mês |
| **GitHub Actions** | Ilimitado em repo público; 2.000 min/mês Linux em repo privado + 500 MB storage | Delay de cron 5–20 min sob carga | Não confiável para agendamento preciso minuto a minuto | $0.006/min Linux extra |

- **Limites gratuitos & Custos potenciais:** Stack Render Free + Cloudflare Workers Cron Free + R2 Free + GitHub Actions = **$0/mês**. Se no futuro migrar o backend para Cloud Run Always Free (com billing cap), o uso pessoal tende a ficar dentro de 2M req/180k vCPU-s (**$0–$2/mês**).
- **Segurança e privacidade:** O Cron Worker nunca carrega a chave genérica da API — usa `META_CRON_SECRET` dedicado com privilégio mínimo, restrito exclusivamente a `POST /api/automations/tick` sobre HTTPS. Nenhuma política de provedor é contornada: o Cron acorda o serviço apenas nos horários/intervalos legítimos de avaliação proativa, com `Idempotency-Key` lógica e leases SQL.
- **Complexidade & Manutenção:** Baixa. O Worker em `infra/cloudflare-cron/worker.ts` tem ~50 linhas sem dependências.
- **Compatibilidade com a arquitetura atual:** 100% compatível com Express + Neon + `DurableAutomationExecutor` já integrados em P2/P3.
- **Recomendação:** **Manter Render Free** para o backend agora + **Adotar Cloudflare Workers Cron Triggers** (P24 staging/prod) para proatividade com app fechado + **Adotar Cloudflare R2** (P5/P24) para backup remoto criptografado. Avaliar **Google Cloud Run Always Free** apenas se a latência de cold start do Render prejudicar o uso diário e o proprietário autorizar conta de faturamento.
- **Alternativas descartadas:** Render Postgres Free (deleta dados em 30 dias), Vercel para backend Express/MCP, Railway Free (crédito insuficiente), pings artificiais "keep-alive" (violam espírito/termos de uso), GitHub Actions como cron primário de briefings (atraso imprevisível).
- **Plano de implementação:** (1) `worker.ts` já endurecido com `META_CRON_SECRET` e `logicalTriggerId`; (2) em P24, publicar Worker + configurar `META_CRON_SECRET` e `META_BACKEND_URL` no Cloudflare e no backend de staging; (3) opcionalmente habilitar Cloudflare Pages para frontend estático + edge rate limiting.
- **Plano de rollback:** Desabilitar o Cron Trigger no Cloudflare ou ativar o Kill Switch no META (`POST /api/automations/kill-switch`); o app continua funcionando 100% normalmente com avaliação manual/sob demanda.

---

### Domínio 2 — Persistência, Sync Offline e Dados

#### Decisão 2A: Arquitetura de Dados Híbrida sem Novos Bancos Desnecessários

- **Problema que queremos resolver:** Garantir zero perda de dados offline/online, consistência transacional local, busca semântica futura para memória do Orion, persistência durável do plano de controle (MCP, sessões, automações, budget, backups) e evolução para módulos P12–P17 sem proliferar bancos redundantes.
- **Soluções disponíveis:** Neon Serverless Postgres + `pgvector`; Firebase Firestore; IndexedDB nativo vs Dexie.js; Capacitor SQLite (`@capacitor-community/sqlite`); Upstash Redis; Supabase Postgres.
- **Fontes oficiais e datas (verificadas em 2026-12-21):**
  - Neon Pricing, Free Plan & `pgvector` Docs (`neon.com/docs/introduction/plans`, 2026)
  - Firebase Firestore Spark Quotas (`firebase.google.com/docs/firestore/quotas`, 2026)
  - Upstash Redis Pricing (`upstash.com/pricing`, 2026)
  - Dexie.js & MDN IndexedDB Storage Quotas (2026)
  - `@capacitor-community/sqlite` MIT docs (2026)
- **Comparação técnica:**

| Tecnologia | Plano Gratuito (2026) | Comportamento / Pontos Fortes | Riscos / Limites | Classificação |
| :--- | :--- | :--- | :--- | :--- |
| **Neon Serverless Postgres + `pgvector`** | $0 sem cartão; 100 CU-h/mês/proj (até 2 CU / ~8 GB RAM), 1 GB/proj (20 GB conta), 100 proj, 10 branches | Acorda automaticamente em ms; SQL ACID, JSONB, leases, **`pgvector` incluso grátis** | Auto-suspend após 5 min (mitigado por `withNeonRetry` implementado nesta rodada) | **Adotar agora (já integrado em P2)** |
| **Firebase Firestore (Spark)** | 1 GiB, 50k reads/dia, 20k writes/dia, 20k deletes/dia, 10 GiB egress/mês | Sync real-time multi-dispositivo pronto; hard cap sem surpresa; integrado ao Firebase Auth | 1 MB/doc; sem JOINs/vetores nativos | **Manter solução existente** |
| **IndexedDB Nativo (`metaLocalDb.ts`)** | $0 (quota dinâmica do navegador/OS) | Zero dependência externa; já implementado com transação atômica `(snapshot + outbox)`, quarentena, isolamento por `accountId` e cofre de backups | API verbosa (já encapsulada em `metaLocalDb.ts`) | **Manter solução existente** |
| **Dexie.js** | $0 (Apache 2.0) | Wrapper ergonômico sobre IndexedDB | Redundante hoje porque `metaLocalDb.ts` já entrega transações atômicas + testes determinísticos sem adicionar peso ao bundle | **Descartar (por ora)** |
| **Capacitor SQLite** | $0 (MIT community) | SQL local nativo offline no Android | Exige mexer em `android/` (regra de ouro congelada até P26) + manter camada dual web/nativa | **Avaliar experimentalmente (apenas P26+ se volume offline justificar)** |
| **Upstash Redis** | 250 MB, 500k cmds/mês, 10 GB egress | Rate limit distribuído e cache sub-10ms | Introduziria um 3º banco na nuvem sem gargalo real para app de proprietário único | **Adotar posteriormente (apenas se houver gargalo medido em P21/P24)** |
| **Supabase Free** | 500 MB, 2 projetos | Postgres + Auth | **Pausa rígida após 7 dias sem uso** (exige reativação manual) — risco grave para app pessoal | **Descartar** |

- **Avaliação crítica da arquitetura recém-implementada (P0–P2) e melhorias aplicadas:**
  - *Ponto forte:* Fronteira clara de fontes de verdade (Firestore+IndexedDB = produtividade do usuário; Neon Postgres = plano de controle operacional). Nenhum conflito entre bancos.
  - *Lacunas reais corrigidas nesta rodada:* (1) migrações Postgres evoluídas de `IF NOT EXISTS` plano para **migrações versionadas** (`v3_schema_migrations` com `version`, `name`, `checksum`); (2) adicionado `withNeonRetry` + `ping()` para recuperar transparência após auto-suspend/queda de socket do Neon; (3) bug de cold-boot do IndexedDB corrigido e comprovado em Chromium.
  - *Melhoria planejada para P6/P12:* Usar o próprio **Neon Postgres** (via tabelas dedicadas por módulo + `pgvector`) para módulos relacionais futuros (Finance, Study, Dev, Business) e memória semântica, evitando introduzir qualquer banco extra.
- **Plano de rollback:** Todas as migrações são aditivas (`v3_schema_migrations`) e o servidor mantém degradação limpa em caso de indisponibilidade transitória.

---

### Domínio 3 — Segurança, Autenticação e Proteção de Agentes (Proprietário Único)

#### Decisão 3A: Identidade em Camadas + Defesa em Profundidade para LLM/MCP

- **Problema que queremos resolver:** Proteger dados pessoais sensíveis de um único proprietário na Web, PWA e Android contra sequestro de sessão, CSRF, abuso de credenciais locais, prompt injection indireto (`OWASP LLM01`) e excesso de agência/envenenamento de ferramentas MCP (`OWASP LLM03`).
- **Soluções disponíveis:** Google Identity Services (OIDC) + Sessões `HttpOnly` em Postgres; Passkeys/WebAuthn (`SimpleWebAuthn`); MFA/TOTP próprio vs MFA da Conta Google; Android Credential Manager + Keystore + BiometricPrompt; guardrails arquiteturais contra prompt injection.
- **Fontes oficiais e datas (verificadas em 2026-12-21):**
  - Google Identity Services OIDC Verification Docs (`developers.google.com/identity/gsi`, 2026)
  - SimpleWebAuthn Docs (`simplewebauthn.dev`, 2026)
  - Android Credential Manager & Keystore (`developer.android.com/identity/sign-in/credential-manager`, 2026)
  - OWASP Top 10 for LLM Applications (`LLM01 Prompt Injection`, `LLM03/LLM06 Excessive Agency`, `owasp.org`, 2025–2026)
- **Comparação técnica e recomendações:**
  1. **Web / PWA (Adotar agora — P1 já implementado e endurecido nesta rodada):**
     - **Google Identity Services (GIS)** emitindo ID Token OIDC → troca via HTTPS `POST /api/auth/session` validando assinatura criptográfica, `iss` (`accounts.google.com`), `aud` exato, `exp`, `iat`, `email_verified` e `sub === META_OWNER_GOOGLE_SUB`.
     - Cookie `__Host-meta_session` com `HttpOnly; Secure; SameSite=Strict` (ou `SameSite=None; Partitioned` via `META_OWNER_COOKIE_SAMESITE=none` quando frontend e backend estiverem em origens diferentes) + proteção CSRF por `Origin` estrito + `Sec-Fetch-Site` + `Cache-Control: no-store`.
     - **MFA:** Herdar o **MFA/Passkey oficial da Conta Google** (mais seguro e sem custo de SMS) em vez de construir um TOTP próprio redundante na fase web. TOTP próprio fica **descartado** em favor de Passkeys/WebAuthn + MFA Google.
  2. **Passkeys / WebAuthn + Android Nativo (Adotar posteriormente — P26):**
     - Web: **SimpleWebAuthn** (`@simplewebauthn/server` + `@simplewebauthn/browser`) com `residentKey: 'required'` e `userVerification: 'required'`.
     - Android: **Android Credential Manager** (`androidx.credentials`) + **Android Keystore (TEE/StrongBox)** + `BiometricPrompt` + `.well-known/assetlinks.json`. Evitar `EncryptedSharedPreferences` (deprecado).
  3. **Criptografia de Backups (Adotar agora — P5):**
     - **AES-256-GCM** (confidencialidade + autenticidade/integridade) com **PBKDF2-SHA-256 (250.000 iterações)** + salt 128-bit + IV 96-bit aleatórios por snapshot + **Chave de Recuperação (Recovery Key de 256 bits)** imprimível/guardável em cofre de senhas externo, garantindo recuperação mesmo após perda total do aparelho.
  4. **Segurança de Agentes & MCP (`OWASP LLM01` / `LLM03`) — Manter e expandir (P6/P8/P10):**
     - Separação rígida entre *instruções do sistema* e *dados externos não confiáveis* (emails, web, eventos, outputs MCP) com delimitadores e sanitização.
     - **Autorização sempre em código** (`McpPolicyEngine`, escopos mínimos, aprovação HITL obrigatória em mutações externas, `ExecutionLedger`, `AgentActionDeduplicator` persistido em Postgres, Kill Switch verificado imediatamente antes de cada ação).
- **Alternativas descartadas:** Tokens de sessão permanentes em `localStorage` (em processo de aposentadoria em favor de `owner_session`), SMS MFA (caro e vulnerável a SIM swap), TOTP manual paralelo ao Google MFA, filtros puramente por regex como única defesa contra prompt injection.
- **Plano de rollback:** Modo `META_AUTH_MODE=owner_session` é opt-in e reversível por variável de ambiente durante a janela de migração em staging; fallback legado permanece funcional até validação completa em HTTPS staging.

---

### Domínio 4 — Inteligência Artificial (Pesquisa Profunda — Orion 3.0)

> **Regra de ouro financeira e de privacidade (verificada em 2026-12-21):**
> A assinatura pessoal **Google AI Pro** (Gemini web/app) **NÃO** inclui cota gratuita nem isenção de cobrança na **Gemini API** (`ai.google.dev` / Google AI Studio), e **NÃO** altera os termos do Gemini API Free Tier. No **Gemini API Free Tier**, prompts e respostas fora do EEE/UK/Suíça (incluindo Brasil) **podem ser usados pelo Google para melhorar produtos e revisão humana**. Somente o **Gemini API Paid Tier** (pay-as-you-go mediante autorização explícita) garante contratualmente **zero treinamento** sobre os dados enviados.

#### Comparativo de Provedores, APIs, Custos e Privacidade (2026-12-21)

| Provedor / Superfície | Modelos / Recursos (2026) | Preço de Referência (por 1M tokens) | Cache de Contexto / Batch | Privacidade API | Veredito META |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Gemini API Free Tier (`@google/genai`)** | `gemini-3.5-flash-lite`, `gemini-helium`, `gemini-4-hydrogen` (sujeito a cota RPM/RPD) | **$0** | Limitado / sem SLA | **Atenção:** dados podem melhorar produtos (fora EEE). Usar `store: false` + minimização estrita | **Manter solução existente** para uso atual $0 com aviso na Central de Privacidade |
| **Gemini API Paid Tier + Interactions API** | `gemini-helium`, `gemini-4-hydrogen`, `gemini-4-neon`, `gemini-4-carbon`, `gemini-embedding-2`, `gemini-decision-2`, `gemini-4-live`, `deep-research-preview-04-2026` | Pay-as-you-go por MTok (pensamento/reasoning conta como output); Google Search Grounding: **5.000 buscas grátis/mês** no paid tier (depois ~$14/1k) | **Context Caching até 90% desconto** em leitura + **Batch API 50% desconto** | **Zero treinamento** em prompts/respostas; `store: false` = 0 dias de retenção | **Adotar agora a arquitetura (Interactions + Router)**; ativar Paid Tier **somente sob autorização** |
| **OpenAI API** | GPT-6 Luna (~$0.10–$0.20 in / $0.50–$1.00 out), GPT-6.2 Sol (~$2 in / $10 out), GPT-6.2/6.3 Astra (~$8–$10 in / $40–$50 out) | Médio–Alto (reasoning tokens cobrados como output) | Prompt caching automático até 90–95% off (30m / 12h) | Zero treinamento via API | **Adotar posteriormente** apenas como provedor secundário se evals comprovarem necessidade |
| **Anthropic Claude API** | Haiku 5.5 ($0.10/$0.50), Sonnet 5.5 ($2/$10), Opus 5.5 ($4/$20), Fable 5.2 ($8–$10/$40–$50) | Excelente em código/agentes; pago desde o 1º token (sem free tier) | Prompt caching explícito/auto **90%–97.5% desconto**; Batch 50% | Zero treinamento via API | **Adotar posteriormente** (candidato forte para Orion Dev/Deep Thinking caso billing multi-provedor seja aprovado) |
| **OpenRouter** | Gateway unificado multi-provedor + Provider Sticky Routing para cache | Pass-through + taxa de crédito (~5.5% Standard) | Preserva cache do provedor + Response Caching | Intermediário adicional (terceiro na cadeia de dados) | **Avaliar experimentalmente** apenas para fallback opcional; evitar como padrão por privacidade |
| **Modelos Locais (Ollama / WebLLM)** | Llama / Qwen / Gemma open-weights local | **$0 API** (custo de hardware/bateria) | Local | **Privacidade máxima (100% local)** | **Avaliar experimentalmente** (Ollama para dev desktop; WebLLM inviável como motor principal no celular por RAM/bateria) |

#### Arquitetura de Capacidades do Ecossistema Orion (P6–P9)

| Papel no Orion | Tecnologia / Modelo Recomendado | Justificativa Técnica, Latência, Confiabilidade & Custo | Classificação |
| :--- | :--- | :--- | :--- |
| **Orion Fast** | `gemini-3.5-flash-lite` / `gemini-helium` (`thinking_level: "minimal"` / `"low"`) via `ai.interactions.create` | Latência mínima, CRUD rápido, classificação de intenção, custo $0 no free tier / centavos no paid tier | **Adotar agora (P7)** |
| **Orion Balanced** | `gemini-helium` (`thinking_level: "medium"`) ou `gemini-4-hydrogen` | Melhor equilíbrio entre planejamento de agenda diária, tool calling e Structured Outputs (`response_format` JSON Schema) | **Adotar agora (P7)** |
| **Orion Deep Thinking** | `gemini-4-neon` (`thinking_level: "high"`/`"xhigh"`) ou `gemini-4-carbon` (somente Paid Tier autorizado) | Planejamento semanal complexo, arquitetura, auditoria e debugging profundo; sempre protegido pelo Budget Gate (`budgetTracker.ts`) | **Adotar posteriormente (com autorização Paid Tier)** |
| **Orion Fallback** | Cadeia determinística de downgrade (`deep → balanced → fast → gemini-3.5-flash-lite`) + Circuit Breaker + respostas determinísticas locais quando offline/429 | Zero falha silenciosa, zero custo surpresa, degradação previsível em 65%/85%/100% do orçamento diário | **Manter e refinar (P7)** |
| **Orion Research** | **Gemini Search Grounding** (`google_search` + citações reais) + **URL Context** (`url_context`) + busca web gratuita atual (`runFreeWebSearch`) + **Gemini Deep Research Agent** (`deep-research-preview-04-2026`, paid) | Citações verificáveis; 5.000 buscas grounding grátis/mês no paid tier; Deep Research assíncrono (`background: true`) para relatórios profundos | **Adotar agora (grounding/URL em P9); Deep Research quando Paid Tier autorizado** |
| **Orion Agents (Harness)** | **Harness TypeScript próprio evoluído** (`server/orion/agentLoop.ts` + `ExecutionLedger` + `Receipts` + `Undo` + HITL) em vez de LangGraph/Mastra | Evita lock-in e overhead de tokens de frameworks pesados; preserva 100% dos 81 contratos Orion v2 e dá controle total de paralelismo seguro e cancelamento | **Manter solução existente evoluída (P8)** |
| **Orion Memory & RAG** | **`gemini-embedding-2`** (`ai.models.embedContent`) + **Neon `pgvector`** (busca híbrida BM25/FTS + cosseno + recência temporal + detecção de contradições + isolamento por projeto) | Zero banco vetorial extra (usa o Neon já integrado em P2); evita Pinecone/Qdrant/Weaviate desnecessários | **Adotar agora (P6)** |
| **Orion Proactivity** | `DurableAutomationExecutor` + Neon Postgres + Cloudflare Cron + modelos Fast (`gemini-helium` / `gemini-3.5-flash-lite`) somente sob demanda + Kill Switch | Execução determinística de custo quase zero; modelo só é chamado quando há dados reais para sintetizar | **Adotar agora (já ativo em P3; enriquecer em P8/P19)** |
| **Orion Multimodal & Voz** | `ai.interactions.create` multimodal (PDF, imagem, áudio) + `gemini-3.5-transcribe` (transcrição) + `gemini-3.8-flash-lite-tts` + **Gemini Live API** (`gemini-4-live`) para voz em tempo real | Suporte nativo no mesmo SDK `@google/genai` sem múltiplos SDKs de áudio/visão | **Adotar posteriormente (P9)** |
| **Orion Routing Calibrado & Evals** | **`Promptfoo`** em CI (evals de contexto, ferramentas, prompt injection, regressão) + avaliar **`gemini-decision-2`** (Decisions API, zero output tokens) para roteamento/políticas | Medição objetiva antes de trocar modelos ou adicionar provedores pagos | **Adotar agora: Promptfoo (P6/P7); Avaliar experimentalmente: Decisions API** |

- **Alternativas descartadas:** LangGraph / CrewAI / AutoGen (overhead alto e choque com `ExecutionLedger` v2), Pinecone/Qdrant/Milvus (banco vetorial redundante frente a Neon `pgvector`), presumir cota gratuita via Google AI Pro.
- **Plano de implementação:** P6 (memória semântica `pgvector` + isolamento por projeto + Promptfoo evals) → P7 (migração gradual para Interactions API + Model Router completo + Context Caching + telemetria de custo) → P8 (agentes especializados paralelos sobre o harness próprio) → P9 (Research com `google_search` + `url_context` + multimodal/voz).
- **Plano de rollback:** Flag de roteamento mantém rotas v2 (`generateContent` / fallback determinístico) 100% intactas e protegidas pela suíte `test:contracts` (81/81).

---

### Domínio 5 — Integrações Pessoais & Ecossistema MCP 3.0

#### Decisão 5A: Estratégia Oficial de Integrações sem Bloqueios OAuth e Risco de Banimento

- **Problema que queremos resolver:** Integrar Google Workspace, GitHub, notificações push, mensageria, saúde, casa inteligente e assistentes externos (Muse, ChatGPT, Claude) respeitando termos oficiais, limites de OAuth e custo zero.
- **Fontes oficiais e datas (verificadas em 2026-12-21):**
  - Google Auth Platform / OAuth Verification, Personal Mode & Restricted Scopes (`developers.google.com`, 2026)
  - Model Context Protocol Spec `2026-07-28` — Streamable HTTP & OAuth 2.1 / RFC 9728 / RFC 8707 (`modelcontextprotocol.io`, 2026)
  - Firebase Cloud Messaging HTTP v1 Quotas (`firebase.google.com/docs/cloud-messaging`, 2026)
  - Telegram Bot API Limits (`core.telegram.org/bots/api`, 2026)
  - WhatsApp Business Cloud API Pricing (per-message model, 2026)
  - Android Health Connect & Google Fit Sunset (`developer.android.com/health-and-fitness/guides/health-connect`, 2026)
  - Home Assistant REST & WebSocket API (`developers.home-assistant.io`, 2026)
- **Análise por Integração:**

| Integração | API / Protocolo Oficial | Limites, Requisitos & Custos (2026) | Riscos / Restrições Reais | Veredito |
| :--- | :--- | :--- | :--- | :--- |
| **Google Calendar, Tasks, Docs, Sheets, Drive, Gmail, Classroom** | Google Workspace REST APIs via OAuth 2.0 | **Descoberta crítica:** Apps em modo **External Testing** têm refresh token expirando a cada **7 dias** e limite cumulativo de 100 usuários; publicar com escopos restritos (Gmail/Drive) exige **auditoria CASA paga**. Porém o **Google Auth Platform Personal Mode** (ou app Internal em Workspace) **isenta verificação, elimina expiração de 7 dias e dispensa CASA** para uso exclusivo do proprietário! | Nunca pedir escopos amplos sem uso visível; usar escopos incrementais (`drive.file` em vez de `drive` total sempre que possível) | **Adotar agora (P11) configurando Personal Mode + escopos incrementais** |
| **GitHub** | REST + GraphQL API v4 (GitHub App ou Fine-grained PAT) | 5.000 req/h autenticado; **$0** | Preferir Fine-grained PAT / GitHub App com escopos mínimos por repositório | **Manter e expandir (P11/P14)** |
| **FCM (Firebase Cloud Messaging)** | HTTP v1 API | **$0 ilimitado** (Spark/Blaze); 600k msg/min projeto, 240 msg/min por device | Requer Play Services no Android | **Adotar agora para push mobile/web (P11/P24/P26)** |
| **Web Push API (VAPID)** | Padrão W3C (`web-push`) | **$0**, sem vendor lock-in | No iOS exige PWA adicionado à tela inicial | **Adotar agora como complemento Desktop/PWA (P11/P24)** |
| **Telegram Bot API** | Bot API HTTPS / Webhook | **$0** (1 msg/s chat, 30 msg/s global, 50 MB upload) | Usuário precisa enviar `/start` primeiro; ótimo para briefings e aprovações remotas HITL | **Adotar agora (P11)** |
| **WhatsApp** | Baileys (atual, não oficial) vs Business Cloud API (oficial) | Cloud API: **1.000 respostas de serviço grátis/mês**, templates pagos por mensagem; Baileys: $0 mas **risco real de banimento de conta** | Nunca usar Baileys em automações proativas sem confirmação explícita; manter `whatsappSafety.ts` | **Manter Baileys estritamente opt-in; descartar automação proativa via Baileys; avaliar Cloud API só se houver demanda comercial** |
| **Android Health Connect** | Jetpack `androidx.health.connect` (substitui Google Fit que encerra fim de 2026) | **$0** (biblioteca nativa Android) | Requer código nativo (`android/`, P26); distribuição na Play Store exige declaração de saúde | **Adotar posteriormente na fase nativa (P16 + P26)** |
| **Home Assistant** | REST (`/api/`, porta 8123) + WebSocket API + Long-Lived Token | **$0** (self-hosted local/Tailscale/Nabu Casa) | Exige rede segura (HTTPS / túnel VPN) para acesso remoto | **Avaliar experimentalmente (P11/P19 opcional)** |
| **MCP 3.0 (Muse, ChatGPT, Claude)** | **Streamable HTTP stateless** + **OAuth 2.1 Resource Server** + RFC 9728 + PKCE S256 + RFC 8707 | Spec `2026-07-28` eliminou SSE legado e `Mcp-Session-Id` sticky; ChatGPT e Claude exigem HTTPS + discovery RFC 9728 para conectores remotos | Proteger contra tool poisoning; manter `McpPolicyEngine`, HITL e `AgentActionDeduplicator` em Postgres | **Adotar agora (evoluir `/mcp` atual em P10 para OAuth 2.1 + RFC 9728)** |

---

### Domínio 6 — Engenharia, Performance, Observabilidade e Qualidade

#### Decisão 6A: Stack de Qualidade, Profiling, Segurança e Monitoramento a $0/mês

- **Problema que queremos resolver:** Garantir performance fluida (bundle enxuto, 60fps), acessibilidade real nos 5 temas, zero regressões visuais/funcionais, varredura contínua de segurança e observabilidade real sem pagar licenças caras.
- **Fontes oficiais e datas (verificadas em 2026-12-21):**
  - Sentry Developer Free Plan (`sentry.io/pricing`, 2026)
  - Grafana Cloud Free (`grafana.com/pricing`, 2026)
  - OpenTelemetry (`opentelemetry.io`, Apache 2.0), Lighthouse CI, `axe-core`, Playwright, Maestro, Vitest, Testing Library, GitHub CodeQL, OWASP ZAP (todos Open Source $0).
- **Comparação e recomendações:**

| Necessidade | Ferramenta Recomendada | Limite Gratuito (2026) | Papel no META 3.0 | Classificação |
| :--- | :--- | :--- | :--- | :--- |
| **Testes Unitários / Backend** | **`node:test`** (atual) + **Vitest + React Testing Library** (para componentes React complexos em P20/P28) | $0 OSS | Preservar os 430+ testes `node:test` atuais sem reescrita destrutiva; adicionar Vitest+RTL somente para testes de componente React | **Manter `node:test` + Adotar Vitest/RTL posteriormente (P20/P28)** |
| **E2E Web & Regressão Visual** | **Playwright** + **`@axe-core/playwright`** | $0 OSS | Fluxos críticos, offline/IndexedDB, 5 temas desktop/mobile, acessibilidade automatizada | **Adotar agora (P22/P23/P28)** |
| **E2E Android Nativo** | **Maestro** (`maestro/smoke_flow.yaml` já existe) | $0 OSS local/CI | Validação de fluxo real em emulador/dispositivo na fase nativa | **Adotar posteriormente (P26/P28)** |
| **Performance Web & Bundle** | **React DevTools Profiler** + **Vite/Rolldown visualizer** + **Lighthouse CI** | $0 OSS | Reduzir chunks > 500 kB (`index`, `vendor-firebase`), medir TTI/LCP/INP/memória em P21 | **Adotar agora (P21/P24)** |
| **Segurança SAST / DAST** | **GitHub CodeQL** + **`scripts/scan-secrets.mjs`** + **OWASP ZAP Baseline** (CI contra staging) | $0 em repo público | Varredura estática em PRs + scan dinâmico contra staging em P24/P28 | **Adotar agora (P24/P28)** |
| **Error Tracking & Uptime** | **Sentry Developer Free** | **5k erros/mês, 5M spans, 5 GB logs, 50 replays, 1 cron + 1 uptime monitor** (hard stop sem cobrança) | Captura de exceções web/backend com scrubbing estrito de PII/tokens | **Adotar posteriormente (P25)** |
| **Métricas, Logs & Traces** | **Structured Logger (`structuredLogger.ts`)** + **OpenTelemetry** → **Grafana Cloud Free** (opcional) | **10k métricas, 50 GB logs/traces/profiles, 14d retenção** (hard stop) | Integrar logger redigido primeiro (P20/P25); exportar OTel para Grafana Cloud se necessário em P25 | **Adotar agora: structuredLogger; Adotar posteriormente: OTel + Grafana Cloud (P25)** |
| **Android OTA Seguro** | **Assinatura assimétrica Ed25519** no manifesto OTA + verificação no `MetaOtaPlugin.kt` + `OtaBootGuard` | $0 (WebCrypto / Java Security) | Substituir verificação apenas por SHA-256 por assinatura criptográfica + anti-downgrade em P26/P27 | **Adotar posteriormente (P26/P27 — exige autorização nativa)** |

---

## 3. Matriz Completa de Tecnologias Recomendadas (P0–P29)

| Etapa | Escopo | Tecnologias Principais | Classificação |
| :--- | :--- | :--- | :--- |
| **P0** | Persistência transacional, IndexedDB, fila offline | IndexedDB nativo (`metaLocalDb.ts`), BroadcastChannel, Firestore sync | **Manter solução existente** (Dexie: **Descartar**) |
| **P1** | Segurança, autenticação, sessões, privacidade | Google Identity Services (OIDC), Cookie `__Host-meta_session` HttpOnly, Neon `OwnerSessionRepository`, CORS allowlist | **Adotar agora** (TOTP manual/SMS MFA: **Descartar**) |
| **P2** | PostgreSQL runtime, MCP, idempotência, budget Orion | Neon Serverless Postgres (`pg` pool `max: 3`, `v3_schema_migrations`, `withNeonRetry`) | **Adotar agora** (Render Free Postgres / Supabase Free: **Descartar**) |
| **P3** | Orion Proactivity, executor durável, Kill Switch | `DurableAutomationExecutor`, leases SQL Neon, Cloudflare Workers Cron + `META_CRON_SECRET` | **Adotar agora** (pings keep-alive / cron em memória: **Descartar**) |
| **P4** | Deep Research, custos, quotas e ADRs | Documentação viva + ADRs `0001–0010` + verificação oficial periódica | **Adotar agora** |
| **P5** | Backups criptografados & Disaster Recovery | WebCrypto **AES-256-GCM + PBKDF2-SHA-256 (250k)** + Recovery Key 256-bit + IndexedDB vault + `.metabackup` + Neon metadata + **Cloudflare R2** (opcional) | **Adotar agora** (R2 upload externo: **Adotar posteriormente** após autorização; backup plaintext exclusivo: **Descartar**) |
| **P6** | Orion Intelligence, memória semântica/temporal, evals | **`gemini-embedding-2` + Neon `pgvector`**, hybrid FTS+vector, **Promptfoo** evals | **Adotar agora (na Rodada 4)** (Pinecone/Qdrant/Weaviate: **Descartar**) |
| **P7** | Model Router 3-tier/fallback, budget e custos | `@google/genai` **Interactions API**, `thinking_level`, Context Caching (Paid), `OrionBudgetTracker` persistido | **Adotar agora (na Rodada 4)** (OpenAI/Anthropic: **Adotar posteriormente**; OpenRouter/Decisions API: **Avaliar experimentalmente**) |
| **P8** | Orion Agents & execução paralela segura | Harness TypeScript próprio (`agentLoop.ts` + `ExecutionLedger` + HITL + Undo) | **Manter solução existente evoluída** (LangGraph/CrewAI/Mastra: **Descartar**) |
| **P9** | Orion Research, web search, docs, imagens e voz | Gemini `google_search` + `url_context` + multimodal Interactions + `gemini-3.5-transcribe` + `gemini-4-live` (Live API) | **Adotar posteriormente (Rodada 5)** (`deep-research-preview`: somente com Paid Tier autorizado) |
| **P10** | MCP 3.0 (Muse, ChatGPT, Claude) | Streamable HTTP stateless + **OAuth 2.1 Resource Server** + RFC 9728 + PKCE + RFC 8707 | **Adotar posteriormente (Rodada 6)** (HTTP+SSE legado: **Descartar**) |
| **P11** | Integration Hub (Workspace, GitHub, Telegram, Push) | Google Auth **Personal Mode** (Calendar/Gmail/Drive/Tasks/Docs/Sheets/Classroom), GitHub API, **Telegram Bot API**, **FCM + Web Push VAPID** | **Adotar posteriormente (Rodada 6)** (Home Assistant: **Avaliar experimentalmente**; Baileys proativo: **Descartar**) |
| **P12–P15** | META Finance, Study, Dev, Business | Tabelas relacionais isoladas no **Neon Postgres** + cache local IndexedDB + UI modular React | **Adotar posteriormente (Rodadas 7–8)** (bancos adicionais por módulo: **Descartar**) |
| **P16** | META Health & Health Connect | **Android Health Connect** (`androidx.health.connect`) + armazenamento privado | **Adotar posteriormente (Rodada 9 + P26)** (Google Fit legado: **Descartar**) |
| **P17–P19** | META Objectives, RPG 3.0, Command Center | Motor determinístico TypeScript + Neon/Firestore + briefings proativos P3 | **Manter e evoluir (Rodadas 9–10)** |
| **P20** | Refatoração profunda & modularização | Extração incremental de `server.ts`, `App.tsx`, `ChatView`, Vitest + RTL | **Adotar posteriormente (Rodada 11)** |
| **P21** | Performance extrema & bundles | React DevTools Profiler, Vite/Rolldown code splitting, Lighthouse CI | **Adotar posteriormente (Rodada 11)** (Upstash Redis: **Avaliar experimentalmente** apenas se houver gargalo real) |
| **P22–P23** | Reforma visual 5 temas, acessibilidade & responsividade | Design tokens CSS (`--glass-*`), Playwright visual regression, **`axe-core`** | **Adotar posteriormente (Rodada 12)** |
| **P24** | Infraestrutura, staging, CI/CD & DevOps | GitHub Actions, staging isolado Render/Neon branch, Cloudflare Cron + R2 + Edge WAF/rate limit, CodeQL | **Adotar posteriormente (Rodada 13)** (Cloud Run: **Avaliar experimentalmente** com billing autorizado) |
| **P25** | Observabilidade, alertas & custos | `structuredLogger.ts` integrado, **Sentry Developer Free**, **OpenTelemetry + Grafana Cloud Free** | **Adotar posteriormente (Rodada 13)** |
| **P26** | Android nativo, Keystore, biometria, Passkeys, widgets | **Android Credential Manager**, **Android Keystore (TEE/StrongBox)**, `BiometricPrompt`, **SimpleWebAuthn**, `@capgo/capacitor-passkey`, **Maestro** | **Adotar posteriormente (Rodada 14 — bloqueado até aprovação nativa)** (`EncryptedSharedPreferences`: **Descartar**) |
| **P27** | PWA, offline & segurança criptográfica OTA | Workbox PWA + **assinatura Ed25519** em `ota-manifest.json` + anti-downgrade + `OtaBootGuard` | **Adotar posteriormente (Rodada 14)** |
| **P28–P29** | QA completo, auditoria, RC & 14 dias reais | Playwright + `axe-core` + OWASP ZAP + Promptfoo + drill real de backup/restore + runbook rollback | **Adotar posteriormente (Rodada 15)** |
