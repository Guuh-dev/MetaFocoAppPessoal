# META 3.0 — Design Research & Workspace Reference Patterns

**Last Updated:** 2026-12-27  
**Scope:** UX/visual reference analysis adapted to META 3.0 across all 8 workspace surfaces.  
**Design System Anchor:** `docs/v3/DESIGN_SYSTEM.md` & `src/index.css` (70% minimalism / 20% personality / 10% gamification — zero AI slop).  
**Native Stack:** `Newsreader` (`--font-editorial`) + `Inter` (`--font-interface`) · 5 Themes (`claude`, `obsidian`, `sage`, `terracotta`, `glass`) · `src/components/MotionPrimitives.tsx`.

---

## Methodology & Honesty Note

This document synthesizes **publicly observable product patterns** from official websites, public documentation, release notes, App Store / design showcase material, and established interaction conventions of each reference product. It makes **no claim** of having logged into private dashboards, paid subscriptions, or gated customer accounts.

All adaptations are filtered through META 3.0's core constraints:
- **Single-owner, local-first OS:** Every screen reads from a single authoritative source of truth (`IndexedDB` / `PostgreSQL` / `Firestore`) — no multi-tenant SaaS bloat.
- **Max 2 font families:** `Inter` for controls, tables, dense metrics, and navigation; `Newsreader` for editorial greetings, reflections, and Orion narrative responses.
- **Theme-agnostic semantic tokens:** Surface/accent/pastel tokens (`--bg-app`, `--bg-card`, `--bg-card-soft`, `--accent`, `--pastel-*`) across all 5 themes (`claude`, `obsidian`, `sage`, `terracotta`, `glass`), WCAG 2.1 AA (`>= 4.5:1`).
- **GPU-composited motion:** Only `transform`/`opacity` using `MotionPrimitives.tsx` constants under `MotionConfig reducedMotion="user"`. Never animate `backdrop-filter`.
- **Single clear primary CTA per section** and minimum `44px` mobile touch targets.

---

## Shared META 3.0 Design System Primitives

| Layer | META 3.0 Native Primitive | Role Across Workspaces |
| :--- | :--- | :--- |
| **Typography** | `--font-interface` (`Inter`) / `--font-editorial` (`Newsreader`) | `Inter` for tabular numbers (`tabular-nums`), dense lists, badges, controls; `Newsreader` for greetings, strategic summaries, and Orion prose. |
| **Color & Surfaces** | 5 Themes (`sage`, `terracotta`, `claude`, `obsidian`, `glass`) | Soft surface hierarchy (`--bg-outer` → `--bg-app` → `--bg-card` → `--bg-card-soft`) with semantic pastels (`sage`, `amber`, `rose`, `lavender`, `slate`). |
| **Motion** | `META_EASE`, `SPRING_SNAPPY`, `SPRING_SHEET`, `SPRING_GENTLE`, `ORION_CMD_PALETTE`, `ORION_SHEET_DRAWER`, `ORION_SPRING_DOCK_PILL`, `ORION_SPRING_SEGMENTED`, `ORION_TOKEN_RISE`, `BottomSheetModal`, `SmoothCollapse` | Fast tactile selection (`160ms` / `SPRING_SNAPPY`), smooth sheets (`BottomSheetModal` / `SPRING_SHEET`), restrained reveals (`ORION_REVEAL_RESTRAINED`), and reduced-motion respect. |
| **Navigation Shell** | `BottomNav.tsx` + `V3CommandOverlay.tsx` + `CommandPalette.tsx` | Mobile-first bottom dock with sliding pill indicator paired with keyboard-first command overlay (`Cmd/Ctrl+K`). |

---

## 1. Finance Workspace

**References & Official URLs:**
- **Copilot Money** — <https://copilot.money/>
- **Monarch Money** — <https://www.monarchmoney.com/>
- **YNAB (You Need A Budget)** — <https://www.ynab.com/>

**Publicly Observed Patterns:**
- **Copilot Money:** High-contrast calm dark/light card hierarchy, tight category budget progress bars, recurring-charge visibility, and immediate monthly cashflow clarity without spreadsheet clutter.
- **Monarch Money:** Modular overview dashboard balancing net worth, cash flow, and goals; clear positive/negative semantic color coding; structured transaction categorization with merchant cleanup.
- **YNAB:** Zero-based "assign every dollar" clarity, explicit envelope/category health states (underfunded, on track, overspent), and honest separation between *available* money and *future/expected* income.

**What We Adapt to META 3.0:**
- Single headline net-cashflow / available balance figure rendered in `Inter` with `tabular-nums`, paired with an optional editorial `Newsreader` one-line monthly takeaway from Orion.
- Flat category envelope rows on `--bg-card` with hairline dividers (`--border-subtle`) and semantic pastel status pills (`--pastel-sage-*` on track, `--pastel-amber-*` tight, `--pastel-rose-*` over limit).
- Quick transaction entry and recurring-bill review inside `BottomSheetModal` (`SPRING_SHEET`) with `44px` touch targets.
- Tabular switching between *Overview*, *Categories*, and *Transactions* using `ORION_SPRING_SEGMENTED`.

**What We Explicitly Do NOT Copy:**
- Bank-aggregator upsell banners, multi-bank Plaid sync marketing prompts, or advisor/partner cross-sells.
- Hyper-saturated neon chart gradients or stock-ticker style blinking numbers.
- Multi-column desktop-only ledger tables that break on `390px` mobile viewports.

**Fit with Non-Generic Architecture:**
- Reads strictly from the owner's `finance` domain persistence (local-first + PostgreSQL 16 isolated by `account_id`) with honest empty states when unconfigured — never injects mock balances or fabricated transactions.
- Financial figures never leak into unredacted logs (`observabilityEngine.ts`) and encrypt cleanly inside `.metabackup` AES-256-GCM envelopes.

---

## 2. Study Workspace

**References & Official URLs:**
- **StudySmarter** — <https://www.studysmarter.co.uk/>
- **RemNote** — <https://www.remnote.com/>
- **Anki** — <https://apps.ankiweb.net/>
- **Things 3** — <https://culturedcode.com/things/>

**Publicly Observed Patterns:**
- **StudySmarter:** Clear subject/course grouping, visual study progress rings, and guided session entry ("continue where you left off").
- **RemNote:** Outliner-style knowledge notes tightly linked to flashcards, inline concept hierarchy, and low-friction note-to-review transitions.
- **Anki:** Distraction-free spaced-repetition review card with explicit recall rating buttons (Again / Hard / Good / Easy) and next-interval labels.
- **Things 3:** Calm whitespace, tactile checkbox completion, understated section headings, and clear distinction between *Today*, *Upcoming*, and long-term areas.

**What We Adapt to META 3.0:**
- Calm, single-column spaced-repetition review stage: front/back card on `--bg-card` with `Newsreader` for long-form concept prompts and `Inter` for recall ratings and interval labels (`ORION_SPRING_DETENT` press feedback, `SmoothCollapse` for hint/source reveal).
- Course/deck overview styled with Things 3 restraint: generous padding, thin hairline dividers, and a single subtle progress track (`--ring-track` + `--accent`).
- Frictionless "Next Review" primary CTA per deck with honest due counts (`0` shown plainly, no artificial guilt streaks).

**What We Explicitly Do NOT Copy:**
- Exam-prep ad slots, social study-group leaderboards, or gamified cartoon mascots competing with focus.
- Overly dense Anki desktop configuration dialogs packed with raw SM-2 tuning knobs on the main review screen.
- Nested visual borders around every bullet point.

**Fit with Non-Generic Architecture:**
- Keeps the 70% minimalism balance: study focus sessions connect natively to META's `timeEngine` and `study` domain persistence, turning review completion into real `ExecutionReceipts` instead of disconnected points.

---

## 3. Dev Workspace

**References & Official URLs:**
- **Linear** — <https://linear.app/>
- **GitHub** — <https://github.com/>
- **Vercel** — <https://vercel.com/>
- **WakaTime** — <https://wakatime.com/>

**Publicly Observed Patterns:**
- **Linear:** Razor-sharp density control, keyboard-first triage, single-line issue rows with crisp status icons, priority indicators, and near-instant view transitions.
- **GitHub:** Structured repository/PR status summaries, clear semantic check badges (passing/failing/pending), and legible monospace metadata paired with readable prose.
- **Vercel:** Calm deployment timeline rows showing status, branch, timestamp, and duration at a glance without noisy telemetry walls.
- **WakaTime:** Clean time-by-project and language breakdown bars emphasizing real logged coding duration over vanity commit counts.

**What We Adapt to META 3.0:**
- Compact single-line work-item rows (`Inter`, crisp `1px` `--border-subtle` dividers) showing status dot, title, project pill, and time estimate — filterable via `V3CommandOverlay` / keyboard shortcuts.
- Deployment/build and PR health summarized as quiet status pills (`--pastel-sage-*`, `--pastel-amber-*`, `--pastel-rose-*`, `--pastel-slate-*`) inside `--bg-card-soft`.
- Focus/coding duration bars using `--accent` and `--chart-bar-muted`, always distinguishing *observed* logged time from estimates.
- Micro-transitions tuned to `ORION_FAST_TRANSITION` / `SPRING_SNAPPY` to preserve Linear-like snappiness without flash.

**What We Explicitly Do NOT Copy:**
- Team sprint velocity charts, burndown theater, or enterprise seat/RBAC configuration chrome.
- Fake real-time coding heartbeats or synthetic "AI coding score" metrics.
- Permanent dark-only neon themes — every Dev view must look native in `sage` and `terracotta` light themes as well as `claude`, `obsidian`, and `glass`.

**Fit with Non-Generic Architecture:**
- Designed for a solo builder: links active projects, focus logs, and verified delivery milestones directly into the `dev` domain and existing `ExecutionLedger` / `Undo` safety model.

---

## 4. Business Workspace

**References & Official URLs:**
- **Attio** — <https://attio.com/>
- **Stripe Dashboard** — <https://stripe.com/dashboard>
- **ChartMogul** — <https://chartmogul.com/>
- **Pipedrive** — <https://www.pipedrive.com/>

**Publicly Observed Patterns:**
- **Attio:** Flexible, ultra-clean record lists and relationship views with crisp attribute chips and minimal visual noise.
- **Stripe Dashboard:** Uncluttered executive KPIs, clean date-range selectors, tabular monetary alignment, and unmistakable status badges (succeeded, pending, refunded, failed).
- **ChartMogul:** Disciplined SaaS/revenue metric cards pairing primary metric, delta vs. previous period, and calm single-series trend charts.
- **Pipedrive:** Clear sequential deal pipeline stages with straightforward next-action prompts and immediate visibility into stalled deals.

**What We Adapt to META 3.0:**
- Executive metric header with `tabular-nums` in `Inter`, semantic delta chips, and a clean single-series trend bar/line using `--accent` and `--chart-bar-muted`.
- Simple stage-grouped client/lead cards (list on mobile, compact columns on wide desktop) with explicit *Next action* line and `BottomSheetModal` detail drawer.
- Relationship notes rendered comfortably in `Newsreader` when viewing a client/lead brief, keeping data attributes in `Inter`.

**What We Explicitly Do NOT Copy:**
- Multi-user CRM permission matrices, team quota leaderboards, or complex enterprise forecast modeling widgets.
- Confetti bursts on deal stage changes or aggressive red countdown banners.
- Overloaded multi-axis charts cramming 5 metrics into one canvas.

**Fit with Non-Generic Architecture:**
- Strictly single-owner `business` domain storage with real PostgreSQL persistence and sanitized logs. Empty pipelines show honest onboarding CTAs rather than placeholder revenue or invented clients.

---

## 5. Health Workspace

**References & Official URLs:**
- **Hevy** — <https://www.hevyapp.com/>
- **Apple Fitness** — <https://www.apple.com/apple-fitness-plus/>
- **Gentler Streak** — <https://gentler.app/>

**Publicly Observed Patterns:**
- **Hevy:** Fast, thumb-friendly workout logging rows (set / weight / reps / previous-best hint), clear rest timer feedback, and clean exercise history summaries.
- **Apple Fitness:** Immediately legible circular progress rings (`--ring-track` + semantic stroke) with effortless glanceability and zero paragraph clutter.
- **Gentler Streak:** Compassionate, non-punitive readiness framing that respects rest days, recovery, and sustainable consistency over toxic "never break the streak" pressure.

**What We Adapt to META 3.0:**
- Calm readiness/consistency indicator built on Gentler Streak's philosophy: `--pastel-sage-*` for steady momentum, `--pastel-slate-*` for rest/recovery, `--pastel-amber-*` for high-load caution — paired with an understated `Newsreader` daily check-in line.
- Glanceable circular rings using `--ring-track` and `--accent` for daily habits/movement targets.
- Thumb-friendly workout/habit logging rows with `44px+` touch targets, `tabular-nums` inputs, and `ORION_SPRING_DETENT` completion feedback.

**What We Explicitly Do NOT Copy:**
- Social feed comparisons, public gym leaderboards, or body-shaming/aggressive streak-loss warnings.
- Clinical/medical diagnosis claims or fabricated biometric readings when no wearable is connected.
- Loud neon ring glows that clash with `sage` / `terracotta` / `claude` palettes.

**Fit with Non-Generic Architecture:**
- Honors honest data provenance: displays only user-logged entries or connected sources, never invents sleep/HRV figures, and keeps private health records strictly redacted from telemetry and diagnostics.

---

## 6. Objectives Workspace

**References & Official URLs:**
- **Things 3** — <https://culturedcode.com/things/>
- **TickTick** — <https://ticktick.com/>
- **Notion** — <https://www.notion.so/>

**Publicly Observed Patterns:**
- **Things 3:** Progressive disclosure of goals into *Areas → Projects → Checklists*, gentle progress pie icons, and quiet typographic hierarchy.
- **TickTick:** Practical time-horizon views (Today / Week / Calendar / Eisenhower-style priority tags) that connect long-term goals to immediate execution.
- **Notion:** Modular document-like pages for narrative context, milestones, and linked structured views without rigid form chrome.

**What We Adapt to META 3.0:**
- Narrative objective headers in `Newsreader` (the *why*) paired with structured milestone rows and due dates in `Inter` (the *what/when*).
- Progressive disclosure via `SmoothCollapse` so each objective card stays scannable at a glance and expands only when inspecting sub-tasks or linked habits.
- Single primary action per objective ("Advance next milestone" or "Add task") with subtle progress ring/bar (`--ring-track` + `--accent`).

**What We Explicitly Do NOT Copy:**
- Notion's infinite block-editor complexity, slash-command sprawl inside every field, or database-formula overhead.
- Cluttered TickTick badge walls or competing multi-color priority flags on every line.
- Deeply nested sub-cards that reduce readable width on mobile.

**Fit with Non-Generic Architecture:**
- Objectives tie directly to META's core execution layer (`planLinter`, `timeEngine`, `ExecutionLedger`, `Undo`), ensuring every goal breaks down into concrete, verifiable actions rather than passive wish lists.

---

## 7. Orion / Discovery Workspace

**References & Official URLs:**
- **Claude** — <https://claude.ai/>
- **ChatGPT** — <https://chatgpt.com/>
- **Perplexity** — <https://www.perplexity.ai/>
- **NotebookLM** — <https://notebooklm.google.com/>

**Publicly Observed Patterns:**
- **Claude:** Warm editorial typography (`Newsreader`-class serif for long-form answers), generous reading measure, restrained charcoal/cream surfaces, and clear composer capsule anchored at the bottom.
- **ChatGPT:** Fast streaming legibility, clean conversation thread switching, and unambiguous tool/action state cues.
- **Perplexity:** Inline source citations and compact source chips so factual claims remain auditable without breaking reading flow.
- **NotebookLM:** Grounded source-panel model separating *your curated sources/memories* from generated synthesis, reducing hallucination ambiguity.

**What We Adapt to META 3.0:**
- Orion responses rendered in `Newsreader` (when user selects editorial/serif mode) or `Inter` with generous `1.6` line-height, restrained `ORION_TOKEN_RISE` reveal, and `--bg-user-message` distinguishing owner prompts cleanly from Orion replies.
- Anchored bottom composer capsule using `ORION_COMPOSER_CAPSULE` / `CLAUDE_SPRING_COMPOSER` with clear send/stop state and transparent tool-execution status pills (`ORION_STATUS_PILL`).
- Discovery & Memory panel (`V3CommandOverlay` `discovery` tab) grounded in NotebookLM's transparency: owner-controlled saved memories (`preference`, `technical`, `user_fact`) with explicit inspect/delete actions and cited source notes.
- Approval/HITL cards with crisp `1px` `--border-strong` boundaries before any sensitive or state-changing action.

**What We Explicitly Do NOT Copy:**
- Full-screen animated AI sparkles, pulsing rainbow gradients, or theatrical "thinking for 12s..." spinners designed to mimic depth.
- Opaque auto-saved memories that the user cannot view, edit, or delete.
- Uncited synthesized claims presented as verified fact.

**Fit with Non-Generic Architecture:**
- Matches META's `claude` theme tokens (`--claude-coral`, `--claude-composer-bg`, `--bg-app`), enforces strict HITL + Kill Switch gates, and separates Discovery/Memory curation from ephemeral chat threads backed by Firestore + local outbox.

---

## 8. Global Navigation & Command Layer

**References & Official URLs:**
- **Linear** — <https://linear.app/>
- **Raycast** — <https://www.raycast.com/>
- **Apple Spotlight** — <https://support.apple.com/guide/mac-help/search-with-spotlight-mchlp1008/mac>

**Publicly Observed Patterns:**
- **Linear:** Predictable keyboard shortcuts, instant cross-workspace switching, and clear active-context framing without sidebar bloat.
- **Raycast:** Focused centered command palette with instant fuzzy filtering, grouped result sections, clear keyboard hint pills (`Enter`, `Esc`, `↑↓`), and zero visual clutter.
- **Apple Spotlight:** Calm translucent floating bar, fast single-input intent matching (navigate, create, search), and graceful dismissal on `Esc` or outside click.

**What We Adapt to META 3.0:**
- Centered `V3CommandOverlay` / `CommandPalette` animated with `ORION_CMD_PALETTE` (`transform`/`opacity` only, zero animated `backdrop-filter`).
- Instant search across all registered modules (`META_MODULE_REGISTRY`), Discovery memories, quick captures, and navigation hashes with crisp keyboard focus rings.
- Mobile-first `BottomNav.tsx` floating dock keeping the 5 core destinations (`Home`, `Chat`, `RPG`, `Semana`, `Insights`) within thumb reach, with GPU-composited sliding pill (`TAB_PILL_TRANSITION` / `ORION_SPRING_DOCK_PILL`) and `>= 4.5:1` inactive icon contrast across all 5 themes.

**What We Explicitly Do NOT Copy:**
- Third-party extension marketplaces, store badges, or bloated plugin browsers inside the command palette.
- Deep 4-level cascading sidebars that hide core destinations on laptops (`1280x800`) or phones (`390x844`).
- Heavy animated blur filters that drop frames on mobile GPUs or `glass` theme devices.

**Fit with Non-Generic Architecture:**
- Bridges mobile touch navigation (`BottomNav`) and desktop power-user speed (`Cmd/Ctrl+K` → `V3CommandOverlay`) over one unified module registry — keeping the shell calm (10% gamification, zero clutter) while making every workspace reachable in one gesture or keystroke.

---

## Cross-Workspace Visual Checklist

Before accepting any new META 3.0 workspace screen:
1. Uses **only** `Inter` and `Newsreader` (no 3rd font family).
2. Passes **WCAG 2.1 AA (`>= 4.5:1`)** across all 5 themes (`claude`, `obsidian`, `sage`, `terracotta`, `glass`).
3. Animates **only** `transform`/`opacity` using `MotionPrimitives.tsx` and respects `prefers-reduced-motion`.
4. Has **one** clear primary CTA per section and `>= 44px` mobile touch targets (`390x844` verified without horizontal clip).
5. Uses **honest empty/unconfigured states** — never fabricates metrics, reviews, balances, or connected-service statuses.
