# META 3.0 — Master Plan

Status: discovery in progress. Baseline: `fac344f9d3aefaf02f2ba958978a9381bc5d806e`, 2026-12-20. Issue: https://github.com/Guuh-dev/MetaFocoAppPessoal/issues/129

## Constraints

Keep 2.x and personal data safe; do not deploy to production, change critical infrastructure, introduce recurring costs, rotate production credentials or migrate/delete data without explicit authorization. Use isolated test data. Preserve existing capabilities and Android version. Do not report documented features as verified. Changes must be small, reversible, tested and documented.

## Phases and exit criteria

0. **Discovery:** inventory actual behavior, trust boundaries and storage; reproduce critical risks; benchmark representative workflows and Android; research current official documentation, quotas and realistic costs; publish evidence, risks and ADRs. Mark inaccessible checks explicitly.
1. **Security:** reject invalid MCP scopes by default with regression and compatibility tests; audit identity, authentication, sessions, tokens, OAuth, logs, HTTP, dependencies and supply chain. No known unmitigated critical vulnerabilities; credential rotation planned and authorized separately.
2. **Reliability:** define per-domain sources of truth; test corruption, concurrent writes and offline recovery. Verify backup and restoration before migrations; require dry run and rollback. No essential data solely in ephemeral storage.
3. **Engineering:** characterize behavior, then incrementally separate domains and reduce duplicated responsibilities without breaking contracts. Existing critical tests and new characterization tests pass.
4. **Performance:** profile startup, navigation, chat, data volume, sync and mobile; optimize measured bottlenecks; record reproducible before/after results and unmeasured targets.
5. **Orion:** preserve receipts, undo and authorization; evaluate tool execution, prompt injection, memory, providers and budget against repeatable intelligence tests. No action reported successful without evidence.
6. **Proactivity:** evaluate durable scheduling and notification options; implement safe retries, audit and controls if viable. Demonstrate restart recovery and idempotency.
7. **Integration hub:** audit MCP protocol, per-client permissions, revocation, approvals and cross-agent deduplication; use official APIs where viable. Contract tests cover permitted and denied actions.
8. **Design:** inventory screens and tokens, refine all four themes and accessibility using before/after comparisons; preserve useful motion and avoid gratuitous visual changes.
9. **RPG and personal modules:** strengthen sustainable progression and add optional modules only after core stability; verify progression and data integrity.
10. **Quality assurance:** test recovery, security, offline, performance, visual regression, Android and OTA in isolated environments; record failures and residual risks.
11. **Release candidate:** independent evidence-based review, approved costs, verified recovery and rollback, and at least 14 days of stable personal use before final production approval.

Each phase requires an issue, a focused branch and objective checks. Severe unresolved risks block dependent work, not unrelated discovery. The user explicitly requested a `develop/v3` integration branch and keeping `main` stable; this supersedes the repository's default PR-to-main flow for v3. Retain its English GitHub artifacts, atomic commits and validation suite.

## Immediate work

1. Complete environment inventory and baseline test diagnosis, including tests not included by `test:unit`.
2. Reproduce local-state corruption and MCP persistence failure with isolated fixtures before remediation.
3. Implement the MCP fail-closed fix in a separate issue/branch with explicit compatibility and no silent token revocation.
4. Research providers and platform constraints from dated official sources; create ADRs only after evidence is available.
5. Execute isolated app flows and Android/OTA tests when appropriate local network and emulator capabilities are available.
