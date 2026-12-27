# META 3.0 — Mandatory Visual QA Protocol & Round 8 Evidence

## Protocol (Permanent)
- Baseline viewports: Desktop `1440x900` and Mobile `390x844`.
- All screenshots must come from the real locally executed application using synthetic data (never AI-generated mockups).
- Monitor console errors, page errors, horizontal overflow, auth fail-closed behavior, and persistence across reload.
- Store round evidence metadata in `artifacts/qa/round-XX/manifest.json` (binary screenshots kept in Antigravity artifacts / CI artifacts, not committed in bulk to Git).

## Round 8 Visual QA Summary (NEW FEATURE — Central META 3.0 `V3ModulesHub`)
- **Date:** 2026-12-26
- **Branch:** `recovery/v3-foundation-gate`
- **Local URL:** `http://127.0.0.1:4399/#v3-finance` (real production build `dist/` served by `server.mjs`)
- **Viewports verified:** Desktop `1440x900` and Mobile `390x844`
- **Verified interactions:**
  1. **Finance (P12):** Created `"Consultoria V3"` (`R$ 1.500,00`, income), verified consolidated total update, reloaded page and confirmed full persistence.
  2. **Study (P13):** Added subject `"Inteligência Artificial"`, revealed SM-2 flashcard answer, reviewed with quality `5`, verified deterministic interval update (`Repetições: 1 · Próximo intervalo: 1d · Ease: 2.6`).
  3. **Dev (P14):** Confirmed honest `"Indisponível"` GitHub status (zero simulated commits), created project `"META 3.0 Core"`.
  4. **Business (P15):** Added subscription (`Mensalidade R$ 1.200,00`, `Setup Fee R$ 2.500,00`), confirmed `MRR = R$ 1.200,00` (setup fee excluded), `ARR = R$ 14.400,00`, `Setup Fees = R$ 2.500,00`.
  5. **Integration Hub (P11):** Confirmed all 9 connectors rendered with honest non-connected statuses.
  6. **Mobile `390x844`:** Zero document-level horizontal overflow (`width: 390`), zero JS console/page errors.
- **Host-verified screenshot artifact:** `browser_evidence/de247747-4809-412f-aa14-f0940e7cee60/final_step_24.png`
