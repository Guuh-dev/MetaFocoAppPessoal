# META 3.0 — Design system and visual baseline

## Evidence collected

On 20/12/2026, an isolated local server and headless Chromium at 390 × 844 CSS pixels were used with a synthetic profile, a temporary data directory, service workers blocked and all non-local browser requests aborted. The existing onboarding helper completed the fresh onboarding flow; navigation then opened Home, RPG, Semana, Insights and Chat. Images below are captures of those states, not evidence that every action or integration works. The code corresponds to the v3 baseline after PR #134; it is not an Android device or production capture.

- [Onboarding](screenshots/onboarding.png) · [Home](screenshots/home.png) · [RPG](screenshots/rpg.png) · [Semana](screenshots/semana.png) · [Insights](screenshots/insights.png) · [Chat](screenshots/chat.png)
- The captured light Home has a long goal wrapped into a narrow text column alongside the CTA. This is a candidate for responsive layout review, not yet a measured usability defect. The startup toast appears in the early captures; its timing and impact need testing before drawing conclusions.
- The RPG view already expresses ranks, attributes and progression. The chat has its own navigation and input surface. Preserve identity and verify existing interactions before redesigning either.

## Existing foundation and outstanding work

The repository has four named palettes, theme helpers, shared CSS and motion primitives. A complete token/component inventory, all four themes, contrast and focus measurements, screen-reader behavior, keyboard and safe areas, reduced motion, visual regression, tablet widths and Android WebView remain unverified. Onboarding, navigation and screenshots are only a baseline; capture comparable states after changes. Never infer 60 FPS, accessibility conformance or offline recovery from these images.
