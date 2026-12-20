# META 3.0 — Current Status

Updated: 2026-12-20 UTC. Discovery is **in progress**, not complete. Source checkout and verified remote `main` both resolve to `fac344f9d3aefaf02f2ba958978a9381bc5d806e`; the checkout's local `origin/main` ref was stale. Created remote `develop/v3` at that commit and an isolated local checkout on `docs/v3-discovery`. Discovery issue: https://github.com/Guuh-dev/MetaFocoAppPessoal/issues/129.

## Completed

- Read project agent rules and inspected scripts, recent history, MCP token creation and selected persistence/OTA code.
- Recorded initial static findings in `SECURITY_AUDIT.md` and `KNOWN_ISSUES.md`, plus measured build and check results in `PERFORMANCE_BASELINE.md`.
- The full `npm run verify` gate passed with local socket access.
- Implemented and independently reviewed fail-closed MCP scope validation on `fix/v3-mcp-scopes`, commit `73cb7db`; [PR #131](https://github.com/Guuh-dev/MetaFocoAppPessoal/pull/131) targets `develop/v3`. The regression failed against the baseline and passes after the fix. Existing tokens are unchanged. The PR passed GitHub CI and security workflows and was merged into `develop/v3`; it has not been deployed to production.
- Confirmed access to GitHub through the connector. Terminal Git access failed because the configured proxy was unreachable. No personal credentials were present in the environment status.

- Privacy fix [PR #134](https://github.com/Guuh-dev/MetaFocoAppPessoal/pull/134) was merged into `develop/v3` after local validation, independent review and CI. Firestore diagnostics now omit identity, document paths and raw provider messages. It has not been deployed to production.

## In progress / next

- Finish the full feature and trust-boundary inventory, inspect all workflows and relevant commit history, and test actual behavior with isolated data. Initial OAuth review identified multi-account selection and session recovery concerns; [issue #135](https://github.com/Guuh-dev/MetaFocoAppPessoal/issues/135) tracks the first fix. A synthetic regression test reproduces incorrect account fallback; implementation and full suite remain pending.
- Isolated Chromium completed onboarding and opened the five main areas with synthetic data and external requests blocked; screenshots and limits are in `DESIGN_SYSTEM.md`. Continue testing app flows and test Android/OTA on an emulator or device. The official unit, security and contract suites passed with local socket access; visual and device checks remain outstanding.
- Initial dated official-source research, comparison and conditional cost scenario are recorded in `TECH_RESEARCH.md`, `COST_REPORT.md` and proposed ADRs 0001–0003. Research is not exhaustive and no provider, migration, recurring cost or production configuration has been approved. Verify the Gemini account/region/tier and applicable privacy terms before sending personal content under an unpaid modality; production settings are unknown.
- Audit already-issued MCP tokens and the full-scope static fallback separately; do not silently revoke credentials. Production rollout requires final authorization.
- Local review identified state recovery/truncation and backup coverage concerns. Synthetic MCP tests confirmed that `flush()` can resolve after persistence failure, token creation can report success, and a synthetic external action can run before claim durability; [issue #137](https://github.com/Guuh-dev/MetaFocoAppPessoal/issues/137) tracks the work. These tests are not yet committed or fixed. Design and test recovery, concurrent writes and external-action uncertainty before changing behavior; production configuration remains unknown.

## Files changed in this cycle

`docs/v3/MASTER_PLAN.md`, `docs/v3/CURRENT_STATUS.md`, `docs/v3/SECURITY_AUDIT.md`, `docs/v3/KNOWN_ISSUES.md`, `docs/v3/PERFORMANCE_BASELINE.md`, `docs/v3/TECH_RESEARCH.md`, `docs/v3/COST_REPORT.md`, `docs/v3/DESIGN_SYSTEM.md`, `docs/v3/screenshots/` and `docs/v3/adr/0001`–`0003`.

## Blockers and risks

- The sandbox blocks `tsx` IPC and localhost sockets (`EPERM`). Official unit, security and contract suites passed when run with local socket access outside that restriction; see baseline.
- After explicit owner authorization for public disclosure, issue #130 was created. PR #131 is merged into `develop/v3` but has not been deployed; production remains exposed to the original behavior unless independently mitigated.
- Git over HTTPS initially failed inside the sandbox; pushing the isolated fix branch succeeded with approved network access. GitHub connector access is available.
- No Android device/emulator, authenticated test services, current provider quotas or production settings have been verified. No production data was accessed or changed.
- Research tool billing caveat: Firecrawl was used before the no-charge instruction reached two research agents; daily aggregate shows 16 scrape and 32 search credits, not attributable to individual calls. Monetary cost is unknown. See `COST_REPORT.md`.
- Detailed OAuth and data reliability working notes are kept locally outside the public repository pending remediation and disclosure review. They contain no production data.
- Documentation, discovery and research are incomplete. Do not treat the initial review as a complete security audit.
