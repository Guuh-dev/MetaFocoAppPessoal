# Orion v2.3.0 — Brain Overhaul Architecture & Migration Plan

## 1. Executive Summary

Orion v2.3.0 replaces the monolithic single-shot JSON `responseSchema` (~480 lines in `server.ts`) and regex/prose-scraping fallbacks across `server.ts`, `serverIntegrations.ts`, `src/utils/orionIntentHelpers.ts`, `src/utils/orionAppActions.ts`, and `src/utils/textHelpers.ts` with a deterministic **Agent Harness (`server/orion/`) powered by Gemini Native Tool Calling (`@google/genai`)**.

This architecture eliminates the 8 chronic regression classes (`R1`–`R8`):
- **R1 (Execution Hallucination):** Resolved by the `ExecutionLedger` and post-execution response synthesis (`ExecutionReceipt` + `RenderReceipt`).
- **R2 (Compound Scope Collisions):** Resolved by multi-scope array inputs (`scopes: ["today", "overdue"]` and `scopes: ["today", "past"]`) in `delete_meta_items` and `delete_calendar_events`.
- **R3 (Short Confirmation Crash):** Resolved by decoupling tool execution from the ~480-line schema and introducing `stage_plan_options` + `commit_staged_plan`.
- **R4 (Fragile Anaphora & Title Corruption):** Resolved by `planStore.ts` (`activeProposal` structured memory) and `planLinter.ts` (anti-placeholder rules and `1:1` title parity between META and Google Calendar).
- **R5 (Home Planning Spam):** Resolved by `planLinter.ts` macro-block coalescing (sessions `>= 90 min` or consecutive `< 45 min` focus blocks coalesce into 1 macro-block) and habit deduplication (e.g., `"Hidratação & Pausas Ativas"`).
- **R6 (Dirty Web Search & Cliché Recommendations):** Resolved by `researchAgent.ts` (`fetch_github_portfolio` with `ETag` / `304 Not Modified` 10-minute cache + clean semantic Tavily queries separating user tools like `"Antigravity"` from research topics).
- **R7 (Midnight Rollover, Timezone Drift & Technical Leak):** Resolved by `timeEngine.ts` (`America/Sao_Paulo` IANA timezone + deterministic `D+1` overnight rollover) and `receipts.ts` (human-friendly summaries in Portuguese without `"1970-01-01"` or internal keys).
- **R8 (Fragile Routing, High Latency & Silent Downgrade):** Resolved by `router.ts` (`fast_crud`, `plan_schedule`, `research_recommend`, `chat_qa`) and `circuitBreaker.ts` (60s cooldown after 2 consecutive `503/429` errors, strictly forbidding `flash-lite` downgrade on planning/research lanes).

---

## 2. Module Topology (`server/orion/`)

```text
server/orion/
  types.ts              # Shared types, ExecutionReceipt, RenderReceipt, ActiveProposal, LLMDriver
  router.ts             # Hybrid lane classifier (fast_crud | plan_schedule | research_recommend | chat_qa)
  circuitBreaker.ts     # Per-model circuit breaker (2x 503/429 -> 60s open; no flash-lite on complex lanes)
  modelClient.ts        # @google/genai wrapper with Native Tool Calling & thought signature preservation
  contextBuilder.ts     # Compact deterministic snapshot builder (America/Sao_Paulo)
  timeEngine.ts         # IANA timezone & overnight rollover engine (23:04 -> 01:30 = D+1)
  planLinter.ts         # Macro-block coalescer, habit deduplicator, and canonical title validator
  planStore.ts          # Structured ActiveProposal state for anaphora resolution
  researchAgent.ts      # Conditional GitHub portfolio cache (ETag/304) + clean Tavily search query builder
  executionLedger.ts    # Per-request transactional ledger of all tool calls and mutations
  receipts.ts           # Deterministic ExecutionReceipt & human Portuguese RenderReceipt generator
  agentLoop.ts          # Bounded multi-step tool loop (max 4 steps, 25s budget) + post-execution synthesis
  tools/
    schemas.ts          # Zod schemas + @google/genai FunctionDeclarations for all 11 atomic tools
    metaTools.ts        # list_meta_items, create_meta_items, complete_meta_items, delete_meta_items
    calendarTools.ts    # list_calendar_events, create_calendar_events, delete_calendar_events
    planningTools.ts    # stage_plan_options, commit_staged_plan
    researchTools.ts    # fetch_github_portfolio, search_web_tavily
```

---

## 3. Versioning & Release Gate (`2.3.0`)

- `src/constants/release.ts`: `META_APP_VERSION = '2.0.0'` (unchanged), `META_WEB_VERSION = '2.3.0'`.
- `scripts/release-check.mjs`: `expectedAppVersion = '2.0.0'`, `expectedWebVersion = '2.3.0'`.
- `package.json`: `"version": "2.0.0"` (unchanged).
- Zero modifications inside `android/` (`web-only` OTA classification preserved).
