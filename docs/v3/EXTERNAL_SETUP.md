# META 3.0 — External Setup Guide (Staging, Zero Billing)

> **Purpose:** Authoritative setup guide for META 3.0 external integrations in **staging**.
> Local development and automated unit/contract tests do not require live external billing.
> **Never** point staging at production (`metafocoapppessoal.onrender.com` or the production Firebase project in `firebase-applet-config.json`).
>
> **Atualização 2026-12-31:** plano executável, inventário de rotação, pesquisa de IA/backup e checklist do proprietário: [`OPERATIONAL_BOOTSTRAP.md`](./OPERATIONAL_BOOTSTRAP.md). Em especial, **não usar Gemini Free para dados pessoais** (termos de Unpaid Services permitem uso do conteúdo para melhorar produtos e revisão humana); Orion fica desligado ou usa provedor elegível definido no bootstrap.

---

## Architecture Summary (META 3.0 Real Stack)

| Layer | Technology | Notes |
| --- | --- | --- |
| Backend API & MCP | **Express** (`server.ts` → `server.mjs`) | Hosted on Render (Web Service) |
| Relational DB | **PostgreSQL** via **`pg`** (Neon Free Tier) | Versioned SQL migrations; no Prisma |
| Frontend Web / PWA | **React + Vite + Tailwind** (`dist/`) | Env vars prefixed with `VITE_` only |
| Client Auth & Realtime | **Firebase** (`src/services/firebaseConfig.ts`) | Explicit `VITE_FIREBASE_ENV=staging` isolation |
| Scheduled Cron | **Cloudflare Workers Cron** (`infra/cloudflare-cron/wrangler.toml`) | Triggers backend with `META_CRON_SECRET` |
| Backup Object Storage | **Cloudflare R2** (S3-compatible via **`@aws-sdk/client-s3`**) | Requires S3 Access Key ID + Secret Access Key pair |
| AI / Orion Engine v2 | **`@google/genai`** (server-side only) | Never expose `GEMINI_API_KEY` with `VITE_` |

Use [`.env.staging.example`](../../.env.staging.example) as the variable template and validate locally without printing secrets:

```bash
node scripts/p29-preflight.mjs --env staging
```

States reported by preflight: `ausente` | `configurado` | `inválido` | `validado` | `indisponível`.

---

## Ordered Staging Setup Checklist (Zero Billing)

Follow this exact sequence. Before creating any new resource, **check existing projects/services first** to avoid duplicates or unintended billing.

### 1. Neon (PostgreSQL Staging)
- **Check existing first:** Inspect Neon Console for an existing staging project/branch.
- **Panel:** Neon Console → **Projects** → *Create project* (or create an isolated `staging` branch). Plan: **Free** (zero billing).
- **Exact operation:**
  1. Copy the pooled/direct Postgres connection string with TLS (`?sslmode=require`).
  2. Set in Render staging secrets:
     - `DATABASE_URL`
     - `DATABASE_SSL_REJECT_UNAUTHORIZED=true`
     - `META_OWNER_DATABASE_URL` (optional, only if separating owner/migration role from runtime role)
- **Validation:** `DATABASE_URL` uses `postgres://` or `postgresql://` with `sslmode=require` (or `verify-full`).

### 2. Render (Dedicated Staging Backend)
- **Check existing first:** Open Render Dashboard and verify you are **NOT** editing production (`metafocoapppessoal.onrender.com`).
- **Panel:** Render Dashboard → **New** → **Web Service** (Docker runtime, `./Dockerfile`, plan: **Free**). Health check path: `/api/health`.
- **Exact operation:**
  1. Name the service clearly for staging (e.g., `meta-foco-backend-staging`).
  2. Set environment variables matching `.env.staging.example`:
     - `NODE_ENV=production`, `PORT=3000`
     - `APP_URL=https://<YOUR_RENDER_STAGING_SERVICE>.onrender.com`
     - `CORS_ALLOWED_ORIGINS=https://<YOUR_RENDER_STAGING_SERVICE>.onrender.com`
     - `META_AUTH_MODE=owner_session`
     - `META_API_KEY` (generate random 32+ hex)
     - `META_OWNER_ORIGIN=https://<YOUR_RENDER_STAGING_SERVICE>.onrender.com`
     - `META_OWNER_COOKIE_SAMESITE=Strict`
     - `META_OWNER_TRUST_PROXY_IPS` (optional)
     - `MCP_ALLOWED_ORIGINS`, `MCP_DATA_DIR`, `MCP_STATIC_TOKEN_HASH` (64-char SHA-256 hex), `MCP_STATIC_TOKEN_SCOPES`, `MCP_STATIC_TOKEN_LABEL`
- **Validation:** `GET https://<YOUR_RENDER_STAGING_SERVICE>.onrender.com/api/health` returns `200 OK`.

### 3. Google OAuth (Google Cloud Console)
- **Check existing first:** Google Cloud Console → **APIs & Services** → **Credentials** (reuse existing staging project if present; do not activate Cloud Billing).
- **Panel:** **APIs & Services** → **OAuth consent screen** + **Credentials** → **OAuth 2.0 Client ID (Web application)**.
- **Exact operation:**
  1. Add Authorized JavaScript Origin: `https://<YOUR_RENDER_STAGING_SERVICE>.onrender.com`.
  2. Add Authorized Redirect URI: `https://<YOUR_RENDER_STAGING_SERVICE>.onrender.com/api/auth/callback/google` (confirm exact callback route before saving).
  3. Set in Render staging secrets:
     - `META_OWNER_GOOGLE_CLIENT_ID`
     - `META_OWNER_GOOGLE_SUB`
     - `GOOGLE_OAUTH_CLIENT_ID`
     - `GOOGLE_OAUTH_CLIENT_SECRET`
     - `GOOGLE_OAUTH_SESSION_SECRET` (random 32+ hex)
- **Cost:** Free.

### 4. Orion AI (decisão de provedor — não ativar Gemini Free para dados pessoais)
- **Check existing first:** não criar chave até o proprietário escolher o provedor. O runtime atual só integra Gemini (`@google/genai`).
- **Restrição verificada (termos oficiais de 2026-03-23):** a quota gratuita do Gemini API é Unpaid Service; o conteúdo e as respostas podem ser usados para melhorar produtos e revisados por humanos, com orientação explícita para não enviar informações sensíveis, confidenciais ou pessoais. Portanto, **não usar Gemini Free para o Orion pessoal**.
- **Opções:** modelo local no host do proprietário (recomendado para privacidade, exige adaptador e hardware); Groq Free (10 RPM/100 RPD, ZDR disponível) ou Cloudflare Workers AI Free (10.000 Neurons/dia) para baixo volume após revisão de dados e adaptador; Gemini pago somente com Cloud Billing explicitamente autorizado.
- **Sem provedor:** manter Orion desligado (o backend responde `503`/estado indisponível honesto). O preflight continua exigindo `GEMINI_API_KEY` enquanto o runtime não tiver outro adaptador.
- **Validation:** `npm run security:secrets` passa sem chave no bundle do cliente; nunca prefixar segredo com `VITE_`.

### 5. Tavily (Optional Web Research)
- **Check existing first:** Tavily Dashboard → **API Keys** (free tier).
- **Panel:** Tavily Dashboard → **Overview** → copy key.
- **Exact operation:** Set `TAVILY_API_KEY` in Render staging secrets (optional).
- **Cost:** Free tier.

### 6. Firebase (Isolated Staging Project)
- **Check existing first:** Firebase Console → **Your projects**. Verify the staging project ID differs from `firebase-applet-config.json`.
- **Panel:** Firebase Console → **Add project** (Spark Free plan, **no billing**) → **Project Settings** → **General** → **Your apps (Web)**.
- **Exact operation:**
  1. Enable Auth (Google provider) and Firestore database in the staging project.
  2. Configure Vite staging build env vars:
     - `VITE_FIREBASE_ENV=staging` (enforces fail-closed isolation in `src/services/firebaseConfig.ts`)
     - `VITE_FIREBASE_PROJECT_ID` (must differ from production `projectId`)
     - `VITE_FIREBASE_API_KEY`
     - `VITE_FIREBASE_AUTH_DOMAIN`
     - `VITE_FIREBASE_APP_ID`
     - `VITE_FIREBASE_FIRESTORE_DATABASE_ID` (e.g. `(default)`)
     - `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_MEASUREMENT_ID` (optional)
     - `VITE_API_BASE_URL=https://<YOUR_RENDER_STAGING_SERVICE>.onrender.com`
- **Guardrail:** With `VITE_FIREBASE_ENV=staging`, missing required variables throw `FIREBASE_STAGING_CONFIG_MISSING`, and reusing the production `projectId` throws `FIREBASE_STAGING_MUST_BE_ISOLATED`. `firebase-applet-config.json` remains untouched for production.

### 7. GitHub (Integration & OTA Releases)
- **Check existing first:** GitHub → **Settings** → **Developer settings** → **Fine-grained tokens**.
- **Panel:** Fine-grained personal access tokens scoped strictly to the target repository with minimum required permissions.
- **Exact operation:**
  1. Set in Render staging secrets:
     - `GITHUB_TOKEN` (optional if repo integration not used in staging)
     - `GITHUB_USERNAME`
     - `GITHUB_OTA_TOKEN` (optional; staging should not publish to production `ota-production`)
     - `GITHUB_OTA_REPO`
- **Guardrail:** Keep `META_APP_VERSION` frozen at `'2.0.0'` and never publish OTA/APK from staging validation.

### 8. Cloudflare (Workers Cron + R2 Backup Storage)
- **Check existing first:** Cloudflare Dashboard → **Workers & Pages** and **R2 Object Storage**.
- **Panel A — Workers Cron (`infra/cloudflare-cron/wrangler.toml`):**
  1. Deploy the staging cron worker without enabling paid plans (Workers Free tier).
  2. Set Worker secrets & vars:
     - `META_CRON_SECRET` (same 16+ char secret configured on Render staging)
     - `META_BACKEND_URL=https://<YOUR_RENDER_STAGING_SERVICE>.onrender.com`
- **Panel B — R2 Object Storage (S3-compatible via `@aws-sdk/client-s3`):**
  1. Create bucket `meta-backups-staging` (within R2 free allowance).
  2. Under **R2** → **Manage R2 API Tokens**, create an **Object Read & Write** token scoped to `meta-backups-staging` and copy the **S3 credential pair**:
     - `CLOUDFLARE_R2_ACCOUNT_ID`
     - `CLOUDFLARE_R2_BUCKET=meta-backups-staging`
     - `CLOUDFLARE_R2_ACCESS_KEY_ID`
     - `CLOUDFLARE_R2_SECRET_ACCESS_KEY`
     - `CLOUDFLARE_R2_ENDPOINT=https://<CLOUDFLARE_ACCOUNT_ID>.r2.cloudflarestorage.com`
  3. **Important:** Do **not** use a generic Cloudflare API bearer token in place of the S3 `ACCESS_KEY_ID` + `SECRET_ACCESS_KEY` pair.

---

## Verification & Rollback

1. Run local preflight (zero secrets printed):
   ```bash
   node scripts/p29-preflight.mjs --env staging
   ```
2. Run focused isolation & preflight unit tests:
   ```bash
   node node_modules/tsx/dist/cli.mjs --test tests/unit/firebaseEnvIsolation.test.ts tests/unit/p29Preflight.test.ts
   ```
3. **Rollback:** Delete or pause the staging Render service, remove staging env vars from `~/.meta-vault/.env.master`, disable the Cloudflare staging cron trigger, and revoke staging tokens in Google/GitHub/Cloudflare. Production resources remain unaffected.
