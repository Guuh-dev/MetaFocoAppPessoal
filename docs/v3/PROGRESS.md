# Progress

[CURRENT_STATUS.md](CURRENT_STATUS.md) is the authoritative checkpoint and contains evidence, known limitations and the next executable tasks. [FOUNDATION_MATRIX.md](FOUNDATION_MATRIX.md) tracks individual requirements.

At this checkpoint PRs #145 and #146 were integrated into `develop/v3`; the latter reached commit `4359110` after green CI. A local follow-up on `fix/v3-mcp-approval-retention` contains uncommitted MCP approval-retention and immutable Firestore-message changes plus a status update. Preserve and review these changes before continuing. A separate local prototype exists on `feat/v3-chat-outbox-draft` at `e1aec99`; its atomicity, browser compatibility and retry guarantees remain incomplete.

The foundation and release candidate remain incomplete. Validate Git refs and working-tree state at the beginning of a new session, since this checkpoint can become stale.

## 2026-12-21 recovery checkpoint

Local branch recovery/v3-foundation-gate reconciled feat/v3-qa-and-rc onto origin/develop/v3 at affa775 via merge 02669be; P7 daily budget enforcement is wired and covered by a regression test; test:v3 was added. Exact results and blocked/unlocated items are in HANDOFF.md. Still not pushed or deployed.
