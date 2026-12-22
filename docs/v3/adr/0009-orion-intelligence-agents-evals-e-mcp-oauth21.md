# ADR 0009 — Orion Intelligence, Memória Semântica (`pgvector`), Harness Próprio, Evals e MCP OAuth 2.1

- **Status:** Aceito (orienta Rodadas 4–6: P6–P10)
- **Data:** 2026-12-21
- **Contexto:** Precisamos evoluir o Orion para memória semântica/temporal, roteamento inteligente de custo/latência, agentes especializados paralelos, pesquisa com fontes e interoperabilidade MCP 3.0 com Muse, ChatGPT e Claude sem quebrar os 81 contratos Orion v2 nem multiplicar bancos ou custos.

## Decisão
1. **SDK e Superfície de Modelos:** Padronizar novas capacidades do Orion em **`@google/genai` via Interactions API (`ai.interactions.create`)** com `store: false` por padrão (0 retenção server-side), `thinking_level` por tier e `response_format` JSON Schema. Reconhecer explicitamente que **Google AI Pro não cobre a Gemini API**; respeitar termos do Free Tier com aviso ao usuário e preparar upgrade transparente ao Paid Tier (zero treinamento + Context Caching até 90% off + 5.000 buscas Search Grounding grátis/mês) apenas sob autorização.
2. **Memória Semântica & RAG (P6):** Usar **`gemini-embedding-2`** + extensão **`pgvector` nativa no Neon Postgres** já integrado em P2, combinando busca vetorial + busca lexical + decaimento temporal + detecção de contradições + isolamento por projeto. **Descartar** bancos vetoriais dedicados (Pinecone, Qdrant, Weaviate).
3. **Agent Harness (P8):** **Manter e evoluir o harness TypeScript próprio** (`server/orion/agentLoop.ts`, `ExecutionLedger`, `Receipts`, `Undo`, `timeEngine`, `planLinter`, HITL) em vez de migrar para LangGraph, Mastra ou CrewAI, preservando determinismo, auditoria e controle fino de concorrência.
4. **Avaliação Contínua (Evals — P6/P7):** Adotar **Promptfoo** em CI com corpus sintético cobrindo contexto, ferramentas, memória, prompt injection (`OWASP LLM01`) e ações não autorizadas (`OWASP LLM03`) antes de alterar modelos ou introduzir OpenAI/Anthropic como provedores secundários.
5. **MCP 3.0 (P10):** Evoluir `/mcp` para aderência total à especificação **Streamable HTTP stateless (`2026-07-28`) + OAuth 2.1 Resource Server + RFC 9728 Protected Resource Metadata + PKCE S256 + RFC 8707 Resource Indicators**, mantendo `McpPolicyEngine`, aprovação HITL e deduplicação persistente em Postgres.

## Alternativas Descartadas
- LangGraph / Mastra / CrewAI como orquestrador principal (overhead e perda de controle dos contratos v2).
- OpenRouter como gateway padrão (camada intermediária de privacidade + 5.5% taxa).
- Banco vetorial externo pago.

## Plano de Rollback
- Roteamento por feature-flag permite retornar instantaneamente para o pipeline Orion v2 preservado, continuamente validado por `npm run test:contracts`.
