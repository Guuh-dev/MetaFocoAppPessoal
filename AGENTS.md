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
