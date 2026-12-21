# META 3.0 — Deep Technology Research Matrix

**Date:** 2026-12-20  
**Caution:** Historical research; prices, limits, provider terms and recommendations below have not been verified for the actual accounts. See COST_REPORT.md.
**Criteria:** Zero/minimal cost, security, durability, portability, official API compliance, and compatibility with React 19 + Vite 8 + Capacitor 8 + Express + Postgres + Firebase.

---

## 1. Backend Hosting & Serverless Compute

| Platform | Free Tier | Spin-Down / Cold Start | Persistence | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| **Render (current)** | 750 hrs/mo, 512 MB RAM, 5 GB egress | Spins down after 15 min idle (~30–50s wake) | Ephemeral disk | Keep during 3.0 dev; keep API stateless |
| **Railway** | $5/mo credit (no card), 1 project / 3 services, 1 vCPU / 0.5 GB RAM | Sleeps after 5–10 min idle | Persistent DB volume (sleeps) | Good alternative if single-platform DB+API desired |
| **Google Cloud Run** | Always Free: 2M req/mo, 180k vCPU-s, 360k GiB-s, 1 GB egress (NA) | Scales to zero (fast wake) | Stateless container | **Best long-term $0 container host** if Render cold start becomes painful (requires card on file) |
| **Vercel (Hobby)** | 100 GB transfer, 1M req/mo (non-commercial) | Serverless timeouts (10–60s) | No built-in DB | Great for static/Next.js frontend, **not** for Express monolith/MCP/Baileys |
| **Cloudflare Workers + D1** | 100k req/day, 10 ms CPU/inv, 3 Cron Triggers/Worker (5/acct); D1: 5 GB / 500 MB DB | Near-zero | D1 SQLite | **Recommended for proactive Cron Triggers** calling `/api/automations/tick` |

## 2. Durable Databases

| Provider | Free Tier | Storage | Inactivity Behavior | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| **Neon Serverless Postgres** | Up to 100 projects, 100 CU-hrs/mo | 1 GB/project (20 GB pooled) | Scale-to-zero after 5 min, auto-wakes in ms | Candidate for evaluation; ADR 0001 remains a proposal and does not approve a provider or migration |
| **Supabase** | 2 active projects, 50k Auth MAU | 500 MB/project | **Hard pause after 7 days idle** (manual dashboard restore) | Risky for unattended personal app |
| **Render Postgres** | Free | 1 GB | **Deleted after 30 days** | **Reject** for durable data |

## 3. Offline-First Client Storage (React + Capacitor)

| Option | Query Model | React Ergonomics | OS Eviction Risk | Native Build Friction | Verdict |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Dexie.js (IndexedDB)** | JS index queries | Best (`useLiveQuery`) | Low with persistent storage grant; works identically on Web/PWA/WebView | **Zero** | **Recommended first step** for cross-platform offline queue/cache |
| **Capacitor SQLite** | Full SQL (`JOIN`, transactions) | Manual hooks | Lowest (sandboxed native DB) | Requires native plugin + `cap sync` | Consider only if heavy relational queries / massive local datasets demand it |

## 4. Mobile Security: Passkeys, Keystore & Biometrics

| Layer | Recommended Standard / Plugin | Security Property |
| :--- | :--- | :--- |
| **Passkeys / WebAuthn** | Android Credential Manager via `@capawesome/capacitor-passkeys` or `@capgo/capacitor-passkey` + `.well-known/assetlinks.json` | Phishing-resistant passwordless auth |
| **Secure Token Storage** | Android Keystore (TEE/StrongBox) AES-256-GCM via `@capgo/capacitor-secure-storage` *(note: avoid deprecated `EncryptedSharedPreferences`)* | Hardware-backed encryption for `META_API_KEY`/tokens |
| **Biometric Gate** | Android `BiometricPrompt` via `@capgo/capacitor-native-biometric` | Gates local token read & sensitive actions |

*Note:* All native plugin additions modify `android/` and therefore require explicit approval and a native APK release per `AGENT_RULES.md`.

## 5. WhatsApp Integration: Baileys vs Official Cloud API

| Metric | Baileys (current, unofficial) | WhatsApp Business Cloud API (official) |
| :--- | :--- | :--- |
| **Cost** | $0 (open-source) | Meta has no monthly fee; **1,000 free service messages/mo**; templates billed per delivered message |
| **Ban Risk** | **High to Extreme** — violates ToS; permanent bans possible without warning | **Zero** for compliant usage |
| **Stability** | Fragile when Meta updates Web protocol | Enterprise cloud stability |
| **Recommendation** | **Keep opt-in only & warn user**; never send bulk/cold outbound messages. Prefer Telegram Bot API (free, official) or official Cloud API for automated personal alerts. |

## 6. AI Model Providers & Observability & QA

| Domain | Recommendation | Why |
| :--- | :--- | :--- |
| **Primary AI** | **Google Gemini** (`@google/genai`) + `OrionBudgetTracker` | Free tier + context caching + already wired |
| **Fallback AI** | Optional **OpenRouter** adapter (gated by env var) | Single OpenAI-compatible key for multi-provider fallback without lock-in |
| **Error Tracking** | **Sentry Developer Free** (5k errors/mo, 5M spans/mo, 1 cron + 1 uptime monitor, 30d retention) | Hard cap, zero surprise bills |
| **Deep Metrics/Logs** | **Grafana Cloud Free** (10k series, 50 GB logs/traces, 500 k6 VU hrs, 14d retention) | Optional when OTel/k6 profiling is needed |
| **Web/PWA E2E** | **Playwright** | Fast CI testing of desktop + mobile viewports & offline flows |
| **Android APK E2E** | **Maestro** (YAML flows) | Tests real compiled APK including WebView, back button, permissions & native widget |

## 7. Security & Prompt-Injection Defense Summary

- External inputs (web search, emails, calendar descriptions, MCP tool outputs) are **untrusted data**, never instructions.
- Enforce tool argument validation (Zod schemas), fail-closed scopes (`sanitizeScopes`), explicit HITL modal for Google Calendar writes, and `ExecutionReceipts` as factual ground truth.
- Rotate any credential previously stored in plaintext (`.git/config`, localStorage).
