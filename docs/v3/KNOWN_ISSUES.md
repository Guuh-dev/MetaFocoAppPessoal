# Initial risk register

Static inspection at commit `fac344f`; impact and production configuration remain to be verified. The list is incomplete.

| Priority | Evidence | Risk and next check |
| --- | --- | --- |
| High | `server/mcp/tokenService.ts:39`, `server/mcp/adminRouter.ts:89` | Invalid or empty scope requests can grant every MCP scope. See `SECURITY_AUDIT.md`; fix and regression tests are in PR #131, integrated into `develop/v3`, not deployed. |
| High | `src/App.tsx:155`, `:469` | Corrupt current local state falls back to a new state, which the persistence effect can write; the legacy key is removed before validation and quota errors are ignored. Reproduce with fixtures and design recovery that preserves original bytes. |
| High | `server/mcp/store.ts:153`, `:196`; `render.yaml` | Without `DATABASE_URL` or an explicit directory, MCP uses a temporary directory. The tracked Render config alone does not establish durable storage; actual deployment configuration is unknown. |
| High | `server/mcp/store.ts:304-322`; `server/mcp/pgBackend.ts` | PostgreSQL snapshot failures are caught in the write chain, so `flush()` may resolve after failure. Full snapshots also warrant concurrency and stale-writer tests. |
| Medium | `src/services/orionCloudService.ts:225-245` | Cloud persistence limits message length; verify recovery fidelity for longer messages. |
| Medium | `src/services/otaService.ts:127-163`; `android/app/src/main/java/app/metafoco/android/MetaOtaPlugin.kt` | Manifest HTTPS and bundle hash checks exist; the inspected path does not establish a signature rooted in the app. Verify threat model and actual Android rollback behavior on an emulator before changing native code. |
| Medium | `package.json` | `test:unit` runs `src/utils/*.test.ts` and omits `tests/unit/mcp*.test.ts`; assess and add explicit gate coverage. |

No production data, credentials, live configuration or Android device behavior was examined.
