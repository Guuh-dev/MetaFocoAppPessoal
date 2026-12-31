# META 3.0 — Cost, Quota & Billing Guardrail Report

> **Adendo 2026-12-31:** a linha de Gemini Free Tier abaixo trata apenas de custo. Pelos termos oficiais de Unpaid Services, a quota gratuita **não é elegível para dados pessoais** do META; ver [`OPERATIONAL_BOOTSTRAP.md`](./OPERATIONAL_BOOTSTRAP.md) §5 para alternativas (modelo local, Groq/Workers AI Free, Gemini pago) e custos atualizados. R2: transporte S3 já conectado; ativação continua sujeita a autorização explícita.

**Data de atualização:** 2026-12-21 (Rodada 3 — P4 + P5)  
**Regra inegociável:** Nenhum serviço pago foi ativado, nenhum cartão foi vinculado e nenhuma cobrança foi gerada. Custos **observados** são distinguidos explicitamente de **estimativas** baseadas em documentação oficial de 2026.

---

## 1. Tabela Consolidada de Custos & Quotas (Verificado em 2026-12-21)

| Serviço / Camada | Estado Atual | Custo Observado | Custo Estimado (META 3.0 Free) | Quotas Oficiais Gratuitas (2026) | Risco de Cobrança Acidental |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Render Web Service (Free)** | Em produção v2 | Não auditado em fatura | **$0,00 / mês** | 750 h/mês, 512 MB RAM, 5 GB egress, 500 min build (spin-down 15 min) | Nenhum no plano Free |
| **Neon Serverless Postgres (Free)** | Ativo no runtime local/staging (`v3PostgresStorage: "postgres"`) | $0,00 (sem cartão) | **$0,00 / mês** | 100 CU-h/mês/proj (até 2 CU / ~8 GB RAM), 1 GB/proj (20 GB conta), 10 branches, `pgvector` incluso | Nenhum no plano Free (pausa compute ao esgotar CU-h; preserva dados) |
| **Firebase Auth + Firestore + FCM (Spark)** | Em uso | $0,00 (Spark hard cap) | **$0,00 / mês** | 1 GiB Firestore, 50k reads/dia, 20k writes/dia, 20k deletes/dia, 10 GiB egress/mês, 50k Auth MAU, **FCM ilimitado** | Nenhum no plano Spark (bloqueia em cota) |
| **Cloudflare Workers + Cron + R2 (Free)** | Código pronto (`infra/cloudflare-cron/`); deploy/R2 pendentes de autorização | $0,00 (não provisionado) | **$0,00 / mês** | Workers: 100k req/dia, 10 ms CPU, 5 Crons/conta; **R2: 10 GB/mês + $0 egress** (overage $0.0185/GB-mês) | R2 pode exigir validação de conta; definir limite/alerta antes de usar acima de 10 GB |
| **Google Gemini API (`@google/genai`)** | Em uso via `GEMINI_API_KEY` | Não auditado em fatura | **$0,00** (Free Tier) ou **~$2–$10/mês** (Paid Tier opcional) | Free Tier: cota RPM/RPD sem cartão (atenção privacidade!). Paid Tier: 5.000 buscas Grounding grátis/mês, Context Caching até 90% off, Batch 50% off | Free Tier retorna `429` sem cobrar. **Google AI Pro NÃO cobre a Gemini API.** |
| **GitHub Actions + Releases + CodeQL** | Em uso (`Guuh-dev/MetaFocoAppPessoal`) | $0,00 | **$0,00 / mês** | Ilimitado em repo público (2.000 min/mês + 500 MB em repo privado) | Nenhum em repo público |
| **Telegram Bot API / Web Push VAPID** | Planejado (P11) | $0,00 | **$0,00 / mês** | Telegram: 1 msg/s chat, 30 msg/s global; Web Push: padrão W3C gratuito | Nenhum |
| **Sentry Developer Free (P25)** | Planejado (P25) | $0,00 | **$0,00 / mês** | 5k erros/mês, 5M spans, 5 GB logs, 50 replays, 1 cron + 1 uptime monitor | Hard stop sem cobrança extra |
| **Grafana Cloud Free (P25)** | Opcional (P25) | $0,00 | **$0,00 / mês** | 10k séries métricas, 50 GB logs/traces/profiles, 14 dias retenção | Hard stop sem cobrança extra |
| **Playwright, Maestro, Vitest, Axe, Promptfoo, OWASP ZAP** | Open Source | $0,00 | **$0,00 / mês** | 100% OSS (limitado apenas aos minutos de CI) | Nenhum |
| **TOTAL MENSAL ESTIMADO (MODO FREE)** | — | **Não auditado** | **$0,00 / mês** | — | **Controlado (sem billing ativo)** |

---

## 2. Serviços Que Exigem Cartão ou Autorização Explícita (Bloqueados Até Aprovação)

1. **Gemini API Paid Tier (`gemini-4-neon`, `gemini-4-carbon`, Deep Research, Context Caching):**
   - **Por que considerar no futuro:** Garantia contratual de **zero treinamento** sobre dados pessoais + 5.000 buscas Google Search Grounding grátis/mês + modelos de raciocínio profundo.
   - **Estimativa pessoal realista (1 usuário, com Model Router + Budget Gate):** ~$2 a $8/mês em uso diário intenso; com `ORION_DAILY_TOKEN_BUDGET` obrigatório.
2. **Google Cloud Run Always Free:**
   - 2M req/mês + 180k vCPU-s + 360k GiB-s gratuitos, porém **exige conta de faturamento GCP ativa**. Só avaliar se cold start de 30–60s do Render comprometer o uso.
3. **OpenAI / Anthropic / OpenRouter:**
   - Sem free tier durável (Anthropic Haiku 5.5 $0.10/$0.50, Sonnet 5.5 $2/$10; OpenAI GPT-6 Luna ~$0.10–$0.20/$0.50–$1.00; OpenRouter +5.5% taxa de crédito). Só considerar após evals em P6/P7 demonstrarem ganho real.
4. **WhatsApp Business Cloud API:**
   - 1.000 mensagens de serviço grátis/mês; templates Utility/Marketing cobrados por mensagem. Preferir FCM + Web Push + Telegram ($0).
5. **Google Play Developer (se publicar app nativo / Health Connect na loja):**
   - Taxa única de US$ 25 (não necessária para sideload/APK pessoal).

---

## 3. Controles de Custo Já Ativos no Código

- **Orçamento Orion persistido em PostgreSQL (`server/orion/budgetTracker.ts` + `server/orion/router.ts`):** contabiliza tokens diários por modelo em `orion_token_usage_daily` (sobrevive a reinícios) e degrada automaticamente `deep → balanced → fast → fallback` em 65% / 85% / 100% de `ORION_DAILY_TOKEN_BUDGET`.
- **Proteção contra loops proativos (`server/proactivity/executor.ts`):** `maxRunsPerTick`, leases distribuídos SQL, idempotência lógica (`logicalTriggerId` + `ruleId:dateKey:slotKey`), `quietHours` e **Kill Switch verificado imediatamente antes de cada execução e envio**.
- **Retenção de backups (`src/services/backup/backupCenterService.ts`):** política configurável de retenção local (padrão 10 snapshots) com remoção automática dos mais antigos (preservando sempre snapshots preventivos recentes) para não estourar cota de disco ou futura cota de 10 GB do R2.
