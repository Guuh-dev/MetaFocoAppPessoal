# META 3.0 — Release Candidate Checklist

**Target:** `develop/v3` → `release/v3-rc` → `main` (only after explicit approval)

## Automated Gates (Verified on `feat/v3-qa-and-rc`)
- [x] `npm run lint` (TypeScript) — PASS
- [x] `npm run lint:rules` (`firestore.rules`) — PASS
- [x] `npm run test:unit` — PASS
- [x] `npx tsx --test tests/unit/*.test.ts` — PASS
- [x] `npm run test:security` (including prompt-injection tests) — PASS
- [x] `npm run test:contracts` (Tier 1 + Tier 2 API) — PASS
- [x] `npm run build:prod` — PASS (`dist/` **1.87 MB**, `index-*.js` **584.9 KB**)
- [x] `npm run security:secrets` — 0 leaks
- [x] `npm run release:check` — PASS (`app v2.0.0`, `web v2.6.10`)
- [x] `git diff --name-only origin/main -- android/` — empty

## Manual / External Gates (Pending Gustavo)
- [ ] Rotate GitHub PAT previously embedded in local `.git/config` and switch to Git Credential Manager / SSH.
- [ ] Merge PRs (#140, #142, and QA/RC PR) into `develop/v3`.
- [ ] Provision Neon Serverless Postgres (`DATABASE_URL`) and run `V3PostgresRepository.migrate()`.
- [ ] Deploy `infra/cloudflare-cron/` with `META_API_KEY` secret.
- [ ] Run `maestro test maestro/smoke_flow.yaml` on physical Android device or emulator (after approved APK release if native plugins are added).
- [ ] Complete **14 consecutive days** of personal dogfooding on Release Candidate with zero critical bugs.
- [ ] Explicit final approval before merging `release/v3-rc` into `main` and deploying to production.
