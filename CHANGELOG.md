# Changelog

All notable web, Orion AI, backend, and DevOps changes to **META (`MetaFocoAppPessoal`)** are documented in this file.

## [2.4.8] - 2026-12-13
### Added
- **Floating Sliding Pill Bottom Bar (`BottomNav.tsx`, `MotionPrimitives.tsx`, `tabNavigationHelpers.ts`, `index.css`):** Replaced the legacy bottom bar with a centered, icon-only floating capsule using `--nav-dock-*` tokens across all four themes (`sage`, `claude`, `obsidian`, `terracotta`), subtle active-icon scale pop, dimmed inactive icons, mobile safe-area inset padding, `prefers-reduced-motion` support, and directional 240ms screen fade/slide transitions (`TAB_TRANSITION_TIMING`).
- **Asymmetric Dual-Spring Pill Physics:** Added `SLIDING_PILL_LEADING_SPRING` ($\omega \approx 19, \zeta \approx 0.55$) and `SLIDING_PILL_TRAILING_SPRING` ($\omega \approx 11, \zeta \approx 0.72$) with directional edge assignment (`resolvePillEdgeTransitions`) so the active pill stretches smoothly during tab hops and settles cleanly with subtle overshoot.

### Fixed
- **Zero Background 401 Errors on Boot (`apiClient.ts`, `App.tsx`, `ChatView.tsx`):** Added cached backend capability probing via `canAutoAccessProtectedBackend()` and `resetProtectedBackendAuthCache()` so passive boot/mount/polling calls (`syncWorkspaceWithMcp`, `fetchWhatsAppStatus`) do not trigger browser `401` errors when `META_API_KEY` is enforced without a configured local key.
- **Sliding Pill `ResizeObserver` Cancellation Fix (`BottomNav.tsx`):** Removed active-tab state dependencies from the `ResizeObserver` effect (keeping `[hidden]` only and using `activeTabRef` / `lastTrackWidthRef` + flight-direction ref) so tab switches never disconnect or cancel active Framer Motion pill springs.
- **Actionable Empty States (`HomeView.tsx`, `RpgShopView.tsx`):** Added direct `+ Criar hábito` and `+ Criar recompensa` action buttons inside empty habit and reward cards.
- **Web-only Release:** Advanced `META_WEB_VERSION` to `2.4.8` while keeping `META_APP_VERSION` frozen at `2.0.0` with zero edits in `android/`.

## [2.4.7] - 2026-12-11
### Added
- **Remote MCP Server (`/mcp`, Streamable HTTP + SHA-256 Bearer Auth, `#97` & `#99`):** Implemented a complete Model Context Protocol `2025-03-26` server over Streamable HTTP (`POST`/`GET` SSE/`DELETE` with `Mcp-Session-Id` and rate limiting), exposing 20 META tools (routine, missions, habits, RPG/focus/rewards, Google Calendar, memories, receipts, and Undo) and 6 read-only resources (`meta://today`, `meta://week`, `meta://rpg`, `meta://calendar/upcoming`, `meta://memories`, `meta://receipts/recent`), reusing `timeEngine`, `planLinter`, `conflictDetector`, and `ExecutionLedger`.
- **Per-Domain Permissions & HITL Approval Queue (`server/mcp/`):** Added atomic persisted store (`.meta-mcp-data/store.json`), one-time SHA-256 hashed Bearer tokens with scope validation and revocation, configurable domain policies (`allow` | `ask` | `deny`), dry-run diff previews with schedule-conflict warnings, 30-minute expiring HITL approvals, and reversible audit logs with 1-tap Undo.
- **Dedicated MCP App Tab (`McpView.tsx`, `#100`):** Added the **Servidor MCP** screen (accessible from the Orion sidebar, Profile Settings, and a live pending-approval banner) with endpoint URL + Muse AI JSON snippet, one-time token generator & revoker, live HITL approval queue with diff preview, domain permission matrix, call history with Undo, and bidirectional `/api/mcp/sync` workspace reconciliation.
- **Web-only Release:** Advanced `META_WEB_VERSION` to `2.4.7` while keeping `META_APP_VERSION` frozen at `2.0.0` with zero edits in `android/`.

## [2.4.6] - 2026-12-10
### Added
- **Orion Context Engineering & Persistent Memory (`#91`):** Added relevance ranking + contradiction superseding (`orionMemoryHelpers.ts`), native `save_user_memory` tool, `conversationId` thread isolation for staged proposals, compact chat/Calendar context trimming, and full profile/tiered memory/free-window/daily-load injection into `contextBuilder.ts`.
- **Smart Routing, Native Mission Editing & Conflict Pre-Flight (`#93`):** Refined `router.ts` tiers (edit/reschedule CRUD vs. single-day `MEDIUM` planning vs. weekly `HIGH` replanning), introduced native `update_meta_items` mapped 1:1 to `editar_missoes` and `ExecutionReceipts`, added cross-surface META ↔ Google Calendar schedule conflict detection (`conflictDetector.ts`), and parallelized contiguous read-only tool batches while preserving Gemini `functionCall.id`.
- **Structured Tool Self-Healing & Lean Proactivity (`#94`):** Added structured `INVALID_TOOL_ARGS` validation errors and fuzzy candidate recovery (`toolFeedback.ts`) across META, Calendar, Planning, and Research tools, plus active-day conflict alerts, final-step convergence directives, context-aware quick replies, and 11 automated Orion intelligence evals (`orionIntelligenceEvals.test.ts`).
- **Web-only Release:** Advanced `META_WEB_VERSION` to `2.4.6` while keeping `META_APP_VERSION` frozen at `2.0.0` with zero edits in `android/`.

## [2.4.5] - 2026-12-09
### Changed
- **Claude Mobile UI Parity:** Chat now occupies the full viewport without the bottom navigation, greets users with a time-aware editorial empty state, and moves composer shortcuts into a monochrome plus popover with a Mais bottom sheet.
- **Message Stream Cleanup:** Applied and undone META operations no longer duplicate legacy mission cards, and assistant replies honor the new Sans or Serif response font preference.
- **Profile Settings Redesign:** Account and appearance settings now use Claude-style grouped inset lists with three visual theme mini-previews, expandable theme variants, and the response font selector.
- **Web-only Release:** Advanced `META_WEB_VERSION` to `2.4.5` while keeping the Android app version frozen at `2.0.0`; no changes under `android/` or the backend.

## [2.4.0] - 2026-12-09
### Changed
- **Editorial Minimal UI:** Added the Inter + Newsreader typography system, refined warm-charcoal surfaces and terracotta accents, a centered Orion empty state, floating chat composer, message copy/regenerate controls, and responsive safe-area spacing.
- **Navigation & Appearance:** Refined the META sidebar with direct app navigation and added persistent Default, Editorial, and Compact font-style preferences in settings.
- **Web-only Release:** Advanced `META_WEB_VERSION` to `2.4.0` while keeping the Android app version frozen at `2.0.0`; chat actions, execution receipts, undo, and Calendar approval flows remain intact.

## [2.1.0] - 2026-12-07
### Added
- **Tavily & Exa Search Cascade + Read-Only GitHub Portfolio Connector (`serverIntegrations.ts`):** Parallel Tavily (`/search`) and Exa (`/search` with neural highlights) under a 2.5s latency budget with 15-min cache and transparent fallback to official docs/DDG/Wikipedia, plus real-time GitHub repo context injection (`GITHUB_USERNAME` / `GITHUB_TOKEN`).
- **2-Tier Model Router & Thinking (`server.ts`):** `selectOrionModelRoute` routes direct CRUD to `ORION_FAST_MODEL` (`gemini-3.6-flash`) and advisory/research/time-window turns to `ORION_THINKING_MODEL` (`gemini-4-hydrogen` with `ThinkingLevel.LOW` and automatic fallback on error/quota/incompatibility).
- **Mathematical Time-Slot Solver (`src/utils/timeSlotSolver.ts`):** `buildAvailableTimeSlots` slices explicit time windows (including midnight rollover such as `22:33 -> 02:00`) into gap-free 50/10 focus+break blocks while respecting existing missions and Calendar events.
- **3-Layer Structured Memory & Anti-Cliché Rubric:** Added backward-compatible `semantic`, `episodic`, and `procedural` cognitive layers (`OrionMemory.layer`, `formatMemoriesByLayer`) and strict consulting quality rules in `server.ts`.

### Fixed
- **Phantom Card & Past-Tense META Lie Seal (`server.ts` / `orionAppActions.ts`):** Strips any claim of prepared app alerts, *"cartão abaixo"* / *"card abaixo"*, or past-tense app-applied lies (*"já organizei ... no app META"*, *"(Aplicada no META)"*) when `appliedActions` and `queuedModals` are empty, replacing them with a clean proposal invitation.
- **Real Gemini Model Validation, Zero-Thinking Fast Route & Trace Telemetry (`server.ts` / `ChatView.tsx`):** Validates configured models against `/v1beta/models` (30-min cache) with `gemini-2.5-pro`/`gemini-2.5-flash` GA fallbacks, enforces `thinkingBudget: 0` with zero web/GitHub calls on short CRUD edits, and exposes real `Modelo` + `ms` + `Busca` telemetry in the Orion Trace.
- **Surgical Tavily Queries & Anti-Junk Relevance Filter (`serverIntegrations.ts`):** Strips sleep/routine/skincare/hydration noise into 1–2 concise technical queries and filters Tavily/Exa results by relevance score (`>= 0.45`) and off-topic domain checks.
- **Structured `proposedBlocks` Anaphora & Focus-Only Calendar Mirroring (`server.ts` / `orionAppActions.ts` / `orionMemoryHelpers.ts`):** Replaces prose scraping with typed `proposedBlocks` carrying exact overnight `YYYY-MM-DD` dates, blocks analysis/section headings in fallback extraction, and filters Google Calendar mirrors to focus-only blocks when requested.
- **Overnight `00:00`–`05:59` Rollover & Single-Target Edit Guard (`timeSlotSolver.ts` / `orionAppActions.ts` / `orionMemoryHelpers.ts`):** Rolls early-morning times forward to `tomorrowIso` when local time `>= 20:00`, prevents duplicate mission creation on single-target edits, and suppresses spurious Calendar `Criar` actions on edit-only prompts.
- **Tool-vs-Topic Search Separation, Dynamic Schema Pruning & Concrete `proposedBlocks` (`serverIntegrations.ts` / `server.ts` / `orionAppActions.ts`):** Treats IDE/coding tools (*"usando Antigravity"*) as execution environment rather than research topic, prunes `/api/ai/chat` `responseSchema` by intent (ordering `proposedBlocks` before `resposta` on advisory turns), upgrades consulting to `ThinkingLevel.LOW` with anti-boilerplate product rubric, extracts all concrete schedule blocks (zero `"Bloco de foco 1"` leakage, `Projetos`/`Saúde` categories), fixes overnight break dates (`slot.breakAfter.date`) and strict per-mission Calendar date inheritance, strips passive-voice applied-in-META claims from bubble + `Resumo`, and balances broken `**` Markdown markers.
- **Past/Overdue Bulk Deletes, Chosen Option Title Injection & Thinking Fallback Cascade (`orionIntentHelpers.ts` / `orionAppActions.ts` / `server.ts`):** Supports *"dias passados"* / *"anteriores"* / *"atrasadas"* / *"tudo que está na tela Hoje"* bulk deletes across both META (`date < todayIso`) and editable Google Calendar events, injects the confirmed numbered option's real project title (e.g. `"Local-First RAG & Search CLI"`) into `proposedBlocks` for both META missions and mirrored Calendar focus events, and orders the `Thinking` fallback chain in descending intelligence order (`gemini-4-hydrogen` → `gemini-3.6-flash` → `gemini-3.5-flash` → `gemini-3.8-flash` → `flash-lite`).
- **Home UX Focus-Block Cap, Same-Day Overdue Deletes & Polish (`timeSlotSolver.ts` / `orionAppActions.ts` / `orionMemoryHelpers.ts` / `server.ts` / `serverIntegrations.ts`):** Caps default `proposedBlocks` to 2–3 well-spaced focus blocks per session (honoring explicit counts like *"monta 5 blocos"*), stops turning 10-minute breaks into repetitive META mission cards (at most 1 consolidated care reminder when explicitly requested), includes expired same-day pending missions (`startTime + durationMin <= currentTime`) in *"atrasadas"* bulk deletes, deduplicates project titles & strips parenthetical subtitles across META and Calendar, replaces `1970-01-01` Calendar delete labels with `"Eventos de dias passados"`, and strips conversational coding/time fragments (`"vou codar ate 2"`) from Tavily queries.

## [2.0.0] - 2026-12-07
### Added
- **Orion Core v3 (Agentic Multi-Intent Engine):** Explicit sub-intent decomposition (`decomposeOrionSubIntents`), coverage verification (`verifyOrionIntentCoverage`), a 1-pass silent reflection repair loop in `server.ts`, parallel client fallback synthesis (`synthesizeMissingMultiIntentCreates`) for simultaneous overdue deletions + focus blocks with notifications + conflict-free hydration reminders, and granular ledger-grounded Truth Contract verification (`ledgerOperations`).
- **Smooth Sequential Permission Modal Transitions:** Added `AnimatePresence mode="wait"` card transitions on a stable backdrop with cubic-bezier `[0.22, 1, 0.36, 1]` easing and a subtle `Etapa X de Y` progress bar in `OrionPermissionModal` for multi-connector permission queues.
- **Android v2.0.0 Release:** Synchronized `package.json`, `META_APP_VERSION`, and Android `versionName` to `2.0.0` (`versionCode = 2`); the release workflow builds the production web app, syncs Capacitor, requires release signing, and publishes `META-v2.0.0.apk` plus the OTA baseline to GitHub Releases.

### Fixed
- **Floating Chat Scroll-to-Bottom Button:** Moved the `↓` button to purely floating `absolute bottom-full` positioning (0px layout bar height, no clipping of chat chips) and added `forceScrollToBottomNow` with `scrollIntoView` + direct `scrollTop` fallback for reliable Android WebView scrolling.
- **Backend Bulk-Delete Preservation:** Fixed `server.ts` bulk-delete post-processing so non-delete operations (`adicionar_missoes`, `editar_missoes`) are preserved alongside `excluir_missoes` in multi-intent turns.
- **Orion Research & Advisory Stability:** Cleaned conversational noise from technical search queries, used an immediate official-documentation fast path, capped parallel DDG/Wikipedia requests at 1.5s, and added a 15-minute in-memory result cache. The exact clean query appears in the trace; advisory plans bypass reflection repairs and remain intact through the Truth Contract.
- **Compound Mission Operations:** Applied deletions against the pre-turn state before creates/edits, suppressed empty-delete noise from compound summaries, and kept action-card details and Google Calendar mirrors aligned with the actual operation results.
- **Compound Google Calendar Cleanup:** Same-day META cleanup + creation confirmations now include editable Calendar event deletions before the replacement creates. Official technical documentation is served immediately without waiting on external search providers, external search is capped at 1.5s, and trace labels use the exact clean query sent to search.
- **Permission Toast Layering:** Suppressed intermediate App META action toasts when a subsequent Orion permission modal is queued, keeping the next modal's controls unobstructed without relocating normal toasts.
- **One-Tap Chat Scrolling:** Unified the measured and scrolled container, forced an absolute-bottom correction across animation frames, and only resurfaced the floating button after intentional upward scrolling beyond 180px.
- **Same-Version OTA Refreshes:** Detect OTA updates by active `bundleId` as well as semver, allowing rebuilt bundles to install while `META_WEB_VERSION` remains `2.0.0`; older semver-only comparisons retain their fallback.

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
