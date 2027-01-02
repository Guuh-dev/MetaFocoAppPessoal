# Auditoria de Contratos das Integrações (Fase 2 — Relay)

Inspeção estática baseada na branch `main` (`ff60bb9`) no worktree `r4-relay-orion-evals` (nenhuma chamada externa paga ou edição em `server/`/`src/`).

## Matriz de estado real

| Integração | Estado contratual | Evidência principal | Bugs / Lacunas reais (`arquivo:linha`) | Pendências live externas |
| --- | --- | --- | --- | --- |
| **Gmail** | Parcial (OAuth + contexto no Orion) | `server.ts:996-997` (`gmail.modify`, `gmail.send`), `server.ts:2638-2639,3539,3550` (`gmailConnected`, `gmailMessages`) | Não há rotas proxy `/api/gmail/*` server-side nesta branch (`main`); o Orion depende do snapshot enviado pelo cliente em `/api/ai/plan`. | Validar OAuth consent + escopos em staging HTTPS com conta real. |
| **WhatsApp** | **Baileys não oficial** (NÃO é Cloud API oficial) | `serverIntegrations.ts:9`, `server/integrations/whatsappSafety.ts:3-59`, `server.ts:2109-2158` | **INT-01 (Alta):** `server.ts:2144` passa `optInConfirmed: optInConfirmed !== false` — omitir o campo ignora o guard explícito de opt-in (deveria ser `=== true`).<br>**INT-02 (Média):** `server.ts:2128` mantém `whatsappOutboundTimestamps` apenas em memória (rate limit reseta no restart).<br>**INT-03 (Alta):** Cloud API oficial ainda não está em `main` (embora `.env.master` de staging já contenha `WHATSAPP_GRAPH_API_VERSION`, `WHATSAPP_MONTHLY_MESSAGE_BUDGET`, `WHATSAPP_ALLOW_TEMPLATE_SENDS`). | Definir alinhamento de branch (`recovery/v3-termux-qa` vs `main`) e credenciais oficiais da Meta Business Platform. |
| **Tavily** | Funcional (fallback gratuito se sem chave) | `serverIntegrations.ts:798,890-985` | **INT-04 (Alta):** `serverIntegrations.ts:890` lê `process.env.TAVILY_API_KEY`, mas `.env.master` de staging só contém `TAVILY_INTEGRATION_API_KEY`. | Alinhar nome da env ou configurar `TAVILY_API_KEY` no Render staging e validar quota. |
| **GitHub** | Funcional (portfólio + proxy OTA) | `serverIntegrations.ts:1168-1264`, `server.ts:899,956` | **INT-05 (Alta):** `serverIntegrations.ts:1204` lê `process.env.GITHUB_TOKEN`, mas `.env.master` de staging contém apenas `GITHUB_INTEGRATION_TOKEN` (`GITHUB_TOKEN` existe no Vault do OpenBot). | Alinhar nome da env em staging e confirmar escopos mínimos (leitura). |
| **Google Calendar (HITL)** | Funcional com HITL no Orion e MCP | `server.ts:994-995,2300-2378,3421-3456,4887` | **INT-06 (Baixa):** `server.ts:2310,2351` fixam `calendars/primary/events` no adapter MCP (sem suporte a agendas secundárias via MCP ainda). | Testar modal HITL + agendas secundárias em staging HTTPS real. |
| **MCP** | Funcional e bem protegido | `server/mcp/tokenService.ts:114-240`, `server/mcp/policyEngine.ts:125-182`, `server/mcp/dedup.ts:123-199` | `MCP_STATIC_TOKEN_SCOPES` existe em `.env.master`, mas `MCP_STATIC_TOKEN_HASH` não consta lá (se token estático for usado, autenticação rejeita fail-closed — comportamento seguro, porém exige config explícita). | Evolução para MCP 3.0 Streamable HTTP + OAuth 2.1 (Rodada 6). |
| **Automações / Proatividade** | Funcional com leases, kill switch e `META_CRON_SECRET` | `server/middleware/security.ts:56-68`, `server/auth/ownerSessionHttp.ts:110-112`, `server/proactivity/executor.ts:505-680`, `server.ts:1826-1935` | **INT-07 (Baixa):** `server/proactivity/executor.ts:514,555-560` mantém `recentLogicalTriggerIds` em `Set` em memória (500 itens); reinício limpa o dedup por trigger lógico (leases individuais por slot continuam duráveis no Postgres). | Deploy do Cloudflare Worker Cron com `META_CRON_SECRET` e canais push/Telegram. |

## Pendências críticas de variáveis para live P6/P7 (somente nomes)

- `GEMINI_API_KEY` (ausente em `.env.master`)
- `GEMINI_BILLING_TIER` (ausente em `.env.master`, ADR 0007)
- Alinhamento de nomes em staging: `TAVILY_API_KEY` vs `TAVILY_INTEGRATION_API_KEY`; `GITHUB_TOKEN` vs `GITHUB_INTEGRATION_TOKEN`.
