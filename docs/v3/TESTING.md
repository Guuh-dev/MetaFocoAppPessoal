# Testing

Run targeted regression tests while changing code. Before a PR or merge, the repository gate in [../AGENT_RULES.md](../AGENT_RULES.md) requires `npm run lint`, `npm run lint:rules`, `npm run test:unit`, `npm run test:security`, `npm run test:contracts`, `npm run build:prod`, and `npm run verify`. Check CI on the actual consolidated commit.

The CI workflow also runs the backend unit suite with an isolated PostgreSQL service. `tests/unit/mcpPostgresReal.test.ts` requires `MCP_TEST_DATABASE_URL` pointing to a localhost database named `meta_mcp_test`; without it the real-database cases are skipped. Use only disposable synthetic data.

[CURRENT_STATUS.md](CURRENT_STATUS.md) records observed results. [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md) records outstanding end-to-end, visual, accessibility, Android, backup and staging checks. A simulated test must not be represented as a live integration test.
