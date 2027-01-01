# META (`MetaFocoAppPessoal`) — Agent Instructions

> **MANDATORY:** Before making any edits, creating branches, running commits, or opening pull requests in this repository, you **MUST** read and strictly obey [`docs/AGENT_RULES.md`](./docs/AGENT_RULES.md).

## Non-Negotiable Quick Summary
1. **GitHub Flow (100% English):** `Issue` → dedicated branch (`feat/...`, `fix/...`, `chore/...`, `docs/...`) → atomic Conventional Commits → `PR` (`Closes #<issue>`) → 100% green CI → **`Rebase and merge`** to `main` → delete branch. Never push directly to `main`; never use Squash or Merge commits.
2. **Exclusive Authorship:** `Guuh-dev <guzinpro1137@gmail.com>` only — **zero** `Co-authored-by:` trailers.
3. **Atomic Commits:** One complete, isolated, functional logical unit per commit (never one giant generic commit, never broken half-commits).
4. **OTA & Android Golden Rule:** Keep `META_APP_VERSION` frozen at `'2.0.0'` with **zero** edits in `android/` unless explicitly instructed; verify `ota-production` + Render `GET /healthz` after merge when applicable.
5. **Orion v2 Integrity:** In Frontend/UI tasks, make **zero** edits to `server/orion/`, `server.ts`, `ExecutionLedger`, `timeEngine`, or `planLinter`, and never break Undo, ExecutionReceipts, or the Google Calendar HITL modal.
6. **Validation Gate:** Run `npm run lint`, `npm run lint:rules`, `npm run test:unit`, `npm run test:security`, `npm run test:contracts`, `npm run build:prod`, and `npm run verify` before opening/merging a PR.
7. **Secrets:** Never commit `.env*` or keys; local secrets belong in `~/.meta-vault/.env.master` (`chmod 600`).

## Efficient execution and persistent project memory

- Do not use subagents or swarms by default. Use subagents only when the owner explicitly requests them, and at most two at a time when there is a concrete technical need.
- Inspect only files relevant to the task. Avoid unnecessary global audits, repeated reading of long files, redundant operations, and unproductive analysis or correction cycles.
- Reuse existing research, documentation, decisions, and verified work. Expand scope only when justified.
- Run focused tests during implementation and the full required gates at meaningful checkpoints. Preserve all necessary security checks.
- Prefer simple, robust, sustainable solutions. Use only skills and MCP tools relevant to the task. Never sacrifice quality, security, performance, architecture, reliability, or visual quality to save tokens.
- Work autonomously within the authorized scope and keep final responses concise.
- For META 3.0, consult `docs/v3/ROADMAP.md`, `ARCHITECTURE.md`, `PROGRESS.md`, `DECISIONS.md`, `AUDIT.md`, and `TESTING.md` as a compact entry point. Update the authoritative source linked by each document when evidence or status changes. Avoid duplicating long reports.

For V3, the owner's explicit instruction to consolidate into `develop/v3` overrides the default PR-to-main flow above. Main, production, APK and OTA publication remain subject to the owner's explicit approval.

## Full-Stack Definition of Done & Mandatory Visual QA Protocol (META 3.0+)

No feature is considered complete with only an engine, endpoint, registry, TypeScript contract, unit tests, or green build. When applicable, every feature must deliver:
1. Functional backend + real persistence (surviving reload/restart, isolated by `accountId`) + auth/authorization.
2. Usable frontend integrated with the backend (error handling, empty/loading states, responsive desktop `1440x900` & mobile `390x844`, accessible, preserving the 5 themes).
3. Automated tests (unit + HTTP/integration) + real local execution in Chromium with before/after or `NEW FEATURE` screenshots (never AI-generated mockups) and interaction evidence stored under `artifacts/qa/round-XX/` (not committed in bulk to production).
4. Honest status classification separating engine, backend, frontend, persistence, local E2E, visual evidence, and external integrations.
5. **Native Design System Reuse:** Always reuse existing META CSS tokens (`--bg-app`, `--bg-card`, `--bg-card-soft`, `--accent`, `--accent-fg`, `--font-editorial`, `--pastel-*`, `--glass-*`), `MotionPrimitives` (`META_EASE`, `SPRING_SNAPPY`, `SPRING_SHEET`), and contextual modals/drawers instead of permanent forms or generic admin panels. Never hardcode theme colors; validate across all 5 themes (`sage`, `obsidian`, `claude`, `terracotta`, `glass`) and respect `prefers-reduced-motion`. Figma is complementary only, never a substitute for working integrated code.
