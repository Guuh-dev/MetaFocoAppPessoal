# META 3.0 — Handoff / Recovery Checkpoint

## Current session state

- **Date:** 2026-12-21
- **Working branch (local only):** `recovery/v3-foundation-gate`
- **Remote base:** `origin/develop/v3` at `affa775484e04d2d5a1a92373cef15ded6d87100` (`fix(ci): pin Bun 1.4.0 for lockfile compatibility`)
- **Local commits on top of base:**
  - `02669be` — `merge(v3): integrate QA/RC branch into foundation recovery`
  - `13fa3b2` — `fix(orion): enforce daily token budget in agent loop`
  - `1f28496` — `chore(test): add test:v3 script`
  - `f9f5c54` — `docs(v3): add recovery handoff checkpoint`
  - `aeb7eac` — `docs(v3): record recovered verification and remaining gaps`
  - `70b5537` — `feat(v3): reconcile AI Studio Round 3 runtime and tests`
  - `e99b13a` — `docs(v3): integrate Round 3 research, ADRs and checkpoints`
- **Not pushed. No PR opened. No deploy. `main`, production, billing and `android/` untouched.**

## AI Studio export reconciliation

- The correct latest app was opened at `https://ai.studio/apps/dd02e1d2-7dcf-46b6-9703-b42b63156a80` and downloaded as `metafocoapppessoal.zip` (Standard project archive).
- The app identifies itself as **Rodada 3** (`Gemini Neon`, 24 min 19 s): P0–P3 hardening + P4 Deep Research + P5 encrypted backups. It is **not** the missing Round 4/P6–P7 export.
- The archive was extracted locally under the approved temp area and compared against this branch with normalized LF hashes:
  - 37 missing files copied (runtime modules, components, services, tests, ADRs and 10 QA screenshots).
  - 24 divergent files replaced with the newer AI Studio version (runtime, security, MCP, Orion, persistence, scheduler, worker and docs).
  - Excluded `.aistudio/` artifacts and `public/assets/aistudio/` (unreferenced by docs and potentially sensitive); no old/insecure snapshot diff was imported.
- Preserved intentionally from this branch: `package.json` (including `test:v3`, emulator script and local dependency pin), `bun.lock`, both CI/security workflows (Bun 1.4.0 + emulator job), `.env.example` ordering and the untracked `infra/cloudflare-cron/wrangler.toml`.
- Preserved the local P7 fix on top of the newer Orion code: `OrionBudgetExceededError` (HTTP 429) plus the pre-execution gate in `runOrionAgentLoop`, while keeping the AI Studio budget-aware router/hydration and its HTTP error mapping in `server.ts`.

## Changes made in this recovery branch

1. Merged the cumulative QA/RC branch on top of `origin/develop/v3` so both histories are preserved.
2. Integrated the AI Studio Round 3 source of truth: transactional IndexedDB/outbox, owner-session/OIDC privacy UI, versioned Postgres migrations, durable automation executor/leases/kill switch, MCP durable idempotency, AES-256-GCM backup center/recovery, router budget thresholds and P4 research/ADRs 0004–0010.
3. Fixed P7 budget integration:
   - `OrionBudgetTracker` is instantiated in `server.ts`, hydrated/persisted through PostgreSQL and passed to `runOrionAgentLoop` / `GeminiNativeLLMDriver` (which records API `usageMetadata`).
   - Fail-closed pre-execution gate: when daily tokens >= budget the agent loop throws `OrionBudgetExceededError` (HTTP 429), handled by `/api/ai/chat`.
   - Regression test in `tests/unit/orionBudgetTracker.test.ts` retained alongside the imported tests.
4. Added real `test:v3` script in `package.json`.

## Verification executed locally (Node v26.15.0 on Windows, no Bun in PATH)

| Command | Result |
| --- | --- |
| `npm run lint` | PASS (0 errors) after installing missing `@firebase/rules-unit-testing@6.0.0` with `--no-save --package-lock=false` |
| `npm run lint:rules` | PASS |
| `npm run test:unit` | PASS — 262 passed, 0 failed |
| `npm run test:mcp` | PASS — 28 passed, 0 failed, 2 skipped (real PostgreSQL tests require an isolated `DATABASE_URL`; production must not be used) |
| `npm run test:security` | PASS — 30 passed, 0 failed |
| `npm run test:contracts` | PASS — 81 passed, 0 failed |
| `npm run test:v3` | PASS — 76 passed, 0 failed, 2 skipped (78 total) |
| `npm run build:prod` | PASS — exit 0 (Vite + esbuild; chunk-size warning only) |
| `npm run security:secrets` | PASS — 0 leaks |
| `npm run release:check` | PASS — app v2.0.0, web v2.6.10 |
| `npm run verify` | PASS — exit 0 |
| `git diff --name-only origin/main -- android/` | empty |

Not executed / blocked locally: real PostgreSQL tests (no isolated test DB), Firestore emulator tests (Firebase CLI not installed in `tools/firestore-emulator`, Java 17 available while workflow expects Java 21), real Google OAuth/HTTPS staging, Cloudflare Cron deploy, R2 backup replica, visual/axe QA, Android/Maestro. The imported Chromium screenshots are evidence from the AI Studio checkpoint, not a re-run in this session.

## P0–P7 status summary (evidence-based)

- **P0 Persistence:** implemented locally — transactional IndexedDB bridge/outbox and strict account isolation with imported unit tests; stricter Firestore rules restored. Historical chat-race analysis remains documented; no real Firestore emulator re-run here.
- **P1 Security/Auth:** implemented locally — rigid Google ID-token claims, HttpOnly owner session, CORS/CSRF hardening, privacy session UI and Google identity service. Real HTTPS staging login/logout still pending.
- **P2 PostgreSQL/MCP:** implemented locally — versioned migrations, persistent Orion budget and MCP idempotency adapters. Real isolated PostgreSQL tests remain skipped.
- **P3 Proactivity:** implemented locally — durable executor, leases, stored rules, notifications, kill switch and Cloudflare Worker template. Live Cloudflare Cron deploy/push channels remain pending.
- **P4 Research/ADRs:** integrated — `TECH_RESEARCH_DEEP.md`, `COST_REPORT.md`, `ARCHITECTURE.md` and ADRs 0004–0010 from the Round 3 checkpoint; external price/quota claims were not re-verified in this session.
- **P5 Backups:** implemented locally — AES-256-GCM with dual key slots, recovery key, sanitization, backup vault/UI and P5 test suite. R2 remote replica remains pending (no billing/credentials touched).
- **P6 Orion Intelligence/Memory:** partial — ExecutionLedger, receipts, undo, memory helpers and profile memory UI exist; the reported Round 4 standalone Memory Center / pgvector hybrid memory was not present in this export and remains unproven.
- **P7 Model Router/Cost Governor:** implemented at foundation level — 3-tier budget-aware router, persistent daily usage and hard 429 budget gate are wired and tested. Per-provider cost telemetry, multi-provider adapters and reproducible evals remain pending.

## Next concrete actions

1. Provide an isolated PostgreSQL test database (never production) and Java 21 + Firebase CLI emulator setup, then run the skipped Postgres and Firestore emulator suites.
2. Validate owner-session login/logout in isolated HTTPS staging with a real OAuth client; validate Cloudflare Cron Worker in staging; prepare R2 backup replica with least-privilege credentials (no billing).
3. If P6/P7 expansion beyond the current foundation is required, obtain the actual Round 4 export; do not reconstruct pgvector/embeddings or new paid providers from assumptions.
4. Freeze docs after evidence and stop before P8/P9. Ask for explicit approval before any push, PR, deploy, publish or production change.
