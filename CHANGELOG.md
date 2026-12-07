# Changelog

All notable web, Orion AI, backend, and DevOps changes to **META (`MetaFocoAppPessoal`)** are documented in this file.

## [1.9.1] - 2026-12-07
### Fixed
- **Theme Persistence & Sidebar Label:** Preserved preferred dark (`claude` / `obsidian`) and light (`terracotta` / `sage`) variants when toggling mode (`resolveToggledThemeVariant`), and fixed inverted `"Modo claro"` + `Ativo` badge in `ChatSidebarDrawer`.
- **Overdue Multi-Intent & Truth Contract:** Resolved overdue mission deletions (`date < today && !completed`) alongside planning operations without false Truth Contract overwrites.
- **Canonical Date Guard:** Reinforced `todayDate` (`DD/MM/YYYY`) in `server.ts` and added `enforceCanonicalTodayDateInProse` to prevent hallucinated dates for `"hoje"`.
- **Chat Scroll-to-Bottom Button:** Bound scroll listener to the real scrollable container (`findRealScrollRoot`) and displayed `↓` above the composer when `distanceFromBottom > 180px`.

## [1.9.0] - 2026-12-06
### Added
- **Google Calendar Reverse-Delete on Undo:** Undoing a mirrored Orion routine card queues a Calendar reverse-delete confirmation modal (`buildCalendarReverseDeleteAction`).
- **Chat UX & Accessibility:** Floating scroll-to-bottom button (`↓`), rapid double-submit guard + `Ctrl/Cmd+Enter` submit, backend `/api/health` latency in ms, quick `"Planejar com Orion"` CTA for empty days in `WeekView`, and `aria-label` / `focus-visible` states.
- **Backend Hardening:** `X-Request-Id` and `X-Response-Time-Ms` headers, strict 400 payload/JSON validation on Orion endpoints, and safe structured startup diagnostics.
- **Project Docs:** Added `SECURITY.md`, `CONTRIBUTING.md`, and `CHANGELOG.md`.

### Fixed
- Capitalized and normalized extracted mission titles (`cleanMissionTitle`).
- Aligned fallback mission duration with the user's 50-minute focus preference (or saved memory preference).
- Polished Portuguese confirmation copy for compound and partial category actions.

## [1.8.0] - 2026-12-06
### Added
- Automated Render backend deploy workflow (`.github/workflows/render-deploy.yml`) and GitHub PR/Issue templates.
- Short backoff retry (`1.5s`) for transient OTA manifest errors, last-check timestamp persistence, and `"Forçar verificação agora"` button.
- Live `"Pesquisando fontes na web..."` indicator and one-tap `"Desfazer"` on applied Orion routine cards (`buildUndoAppOperations`).
- Compound create-and-mirror support, partial attribute/category deletes, and graceful offline/timeout fallback in `runFreeWebSearchWithStatus`.

## [1.7.0] - 2026-12-06
### Added
- **Orion Research Engine & Advisory Intent Separation:** 3-way intent classifier (`ADVISORY_SUGGESTION`, `READ_QUERY`, `MUTATION_ACTION`) preventing Truth Contract overwrites on study/advisory replies, structured `lastSuggestedItems` extraction, and curated multi-source web search.

## [1.6.2] - 2026-12-06
### Fixed
- Prioritized `lastSuggestedItems` on the latest assistant turn over stale history, replaced server no-action placeholders when client actions succeeded, mapped multi-time batch edits positionally (`16h e 17h`), and synced live `stateMissions` times to Google Calendar.

## [1.6.1] - 2026-12-06
### Fixed
- Added explicit 10s timeouts and 404 fallback handling to `fetchOtaManifest` so OTA checks never hang in `"Consultando..."`.

## [1.6.0] - 2026-12-06
### Added
- Universal scoped action engine, deterministic batch operations, and multi-turn context across 6 turns.

## [1.5.0] - 2026-12-06
### Added
- Orion Core v2: Truth Contract enforcement, immediate non-destructive execution vs. `OrionPermissionModal`, long-term Orion Memory, and notification snapshots.
