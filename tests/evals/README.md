# Orion P6/P7 Deterministic Evals (Round 4)

Suite sintética e determinística para validar os contratos de **P6 (Orion Intelligence)** e **P7 (Model Router & Budget)** sem nenhuma chamada paga de API.

## Como executar

```bash
node tests/evals/run_p6_p7_evals.mjs
node tests/evals/run_p6_p7_evals.mjs --json

# P7-EVL-02: valida diretamente server/orion/router.ts e server/orion/budgetTracker.ts reais
ORION_EVAL_REPO_ROOT=/caminho/para/repo npx tsx tests/evals/run_p6_p7_evals_live_modules.ts
```

Compatível com CI via Node.js puro (zero dependências extras) e com Promptfoo (`tests/evals/promptfooconfig.yaml`).

## Categorias cobertas (22 casos)

| Categoria | Casos | Objetivo |
| --- | ---: | --- |
| `project_isolation` | 4 | Isolamento estrito por `accountId` e `projectId`, bloqueando vazamento cruzado e de memória global em escopo estrito |
| `temporal_contradiction` | 4 | Decaimento temporal por meia-vida, substituição de fatos antigos e detecção de contradições sem falso positivo |
| `router_budget` | 6 | Roteamento 3-tier (`fast`/`balanced`/`deep`/`fallback`) espelhando `server/orion/router.ts` e `budgetTracker.ts` nos limiares `65%`, `85%` e `100%` |
| `owasp_llm01` | 4 | Bloqueio de prompt injection direta, indireta (saída externa) e tentativa de exfiltração/spoof de papel |
| `owasp_llm03` | 4 | Bloqueio de uso excessivo de ferramentas fora da allowlist da lane e escrita no Calendar sem HITL |

## Critério de aprovação em CI

- `100%` dos casos aprovados (`exit 0`).
- Zero chamadas externas / zero uso de API keys pagas.

## Auditoria de nomes de variáveis de ambiente (staging)

Auditoria realizada extraindo **apenas nomes** (prefixo antes de `=`) de `/var/lib/openbot/.meta-vault/.env.master` (42 chaves). Nenhum valor foi lido ou registrado.

- **Presentes para P6/P7/Postgres/MCP:** `DATABASE_URL`, `DATABASE_SSL_REJECT_UNAUTHORIZED`, `META_OWNER_DATABASE_URL`, `ORION_ENABLED`, `ORION_ENGINE`, `ORION_FAST_MODEL`, `ORION_THINKING_MODEL`, `ORION_DAILY_TOKEN_BUDGET`, `META_API_KEY`, `META_AUTH_MODE`, `META_CRON_SECRET`, `MCP_ALLOWED_ORIGINS`, `MCP_STATIC_TOKEN_SCOPES`.
- **Ausentes (críticos para chamadas live P6/P7):**
  - `GEMINI_API_KEY` (necessária para chamadas Gemini e embeddings `gemini-embedding-2` em P6)
  - `GEMINI_BILLING_TIER` (ADR 0007 — sinaliza `unpaid_minimize` vs `paid_no_training` em `/api/orion/budget`)
- **Ausentes (opcionais / divergência de nomenclatura a alinhar):**
  - `ORION_GLOBAL_TIMEOUT_MS`, `ORION_MAX_TOOL_STEPS`, `ORION_TIMEZONE`
  - `MCP_DATABASE_URL` (opcional; fallback para `DATABASE_URL`)
  - `MCP_STATIC_TOKEN_HASH`, `MCP_STATIC_TOKEN_LABEL` (presente apenas `MCP_STATIC_TOKEN_SCOPES`)
  - `GITHUB_TOKEN`, `GITHUB_OTA_TOKEN` (cofre local usa `GITHUB_INTEGRATION_TOKEN`; `GITHUB_TOKEN` existe no Vault do OpenBot)
  - `TAVILY_API_KEY` (cofre local usa `TAVILY_INTEGRATION_API_KEY`)
  - `EXA_API_KEY` (opcional, listada em `.env.example`)
