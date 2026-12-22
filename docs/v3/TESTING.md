# Testing

Run targeted regression tests while changing code. Before a PR or merge, the repository gate in [../AGENT_RULES.md](../AGENT_RULES.md) requires `npm run lint`, `npm run lint:rules`, `npm run test:unit`, `npm run test:security`, `npm run test:contracts`, `npm run build:prod`, and `npm run verify`. Check CI on the actual consolidated commit.

The CI workflow also runs the backend unit suite with an isolated PostgreSQL service. `tests/unit/mcpPostgresReal.test.ts` requires `MCP_TEST_DATABASE_URL` pointing to a localhost database named `meta_mcp_test`; without it the real-database cases are skipped. Use only disposable synthetic data.

[CURRENT_STATUS.md](CURRENT_STATUS.md) records observed results. [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md) records outstanding end-to-end, visual, accessibility, Android, backup and staging checks. A simulated test must not be represented as a live integration test.

## Recovery verification - 2026-12-21 (local)

On recovery/v3-foundation-gate (base affa775 + QA merge 02669be) with Node v26.15.0 on Windows: lint PASS; lint:rules PASS; test:unit 262 passed; test:mcp 27 passed / 2 skipped (real PostgreSQL requires MCP_TEST_DATABASE_URL); test:security 20 passed; test:contracts 81 passed; test:v3 45 passed / 2 skipped; build:prod PASS; security:secrets 0 leaks; release:check PASS; verify PASS. Firestore emulator tests, real PostgreSQL, real Google OAuth/staging, Cloudflare Cron, R2, visual QA and Android/Maestro were not executed locally. See HANDOFF.md.
