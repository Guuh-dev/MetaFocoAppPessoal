# META 3.0 — Infrastructure & Cost Guardrails (P24)

## 1. Runtime Topology (Zero-Cost Default)

| Layer | Service | Current State | Hard Cost Guardrail |
| :--- | :--- | :--- | :--- |
| **Backend API** | Render Web Service (Free) | Production v2 | Free tier (spin-down after 15 min idle) |
| **Relational Control Plane** | Neon Serverless Postgres (Free) | Active (local/staging) | Pauses compute on quota exhaustion; no billing card |
| **Auth / Mobile Push** | Firebase Auth + Firestore + FCM (Spark) | Active | Spark hard cap |
| **Scheduled Cron** | Cloudflare Workers Cron | Code ready (`infra/cloudflare-cron/`); deploy pending | Free tier (5 crons/account) |
| **Offsite Encrypted Backups** | Cloudflare R2 | **Adapter ready (`unavailable` until provisioned)** | Free tier (10 GB/mo, $0 egress); never auto-enables billing |

## 2. Encrypted Backup Adapter (`server/infrastructure/r2BackupAdapter.ts`)

- Accepts **only** already-encrypted `META_ENCRYPTED_BACKUP_V2` (`AES-256-GCM`) envelopes. Plaintext payloads are rejected (`PLAINTEXT_REJECTED`).
- Verifies SHA-256 checksums on upload, download, and integrity checks using `timingSafeEqual`.
- Object layout:
  - `accounts/<accountId>/backups/<backupId>.metabackup.json`
  - `accounts/<accountId>/manifest.json`
- Idempotency key defaults to `<accountId>:<backupId>:<objectSha256>`.
- Transient upload failures retry up to `retryPolicy.maxAttempts` (default `3`) and record `retryAttempts` in the manifest.
- Missing R2 credentials produce an honest `unavailable` status (`billingAutoEnable: false`, `plaintextAllowed: false`).

## 3. Environment Variables (Never Commit)

| Variable | Purpose | Required for R2 |
| :--- | :--- | :--- |
| `CLOUDFLARE_R2_ACCOUNT_ID` | Cloudflare account identifier | Yes |
| `CLOUDFLARE_R2_BUCKET` | Private R2 bucket name | Yes |
| `CLOUDFLARE_R2_API_TOKEN` | Scoped bucket read/write token | One of token or S3 pair |
| `CLOUDFLARE_R2_ACCESS_KEY_ID` / `CLOUDFLARE_R2_SECRET_ACCESS_KEY` | S3-compatible R2 keys | Alternative to API token |
| `CLOUDFLARE_R2_ENDPOINT` | Optional custom endpoint override | No |

All secrets live exclusively in backend `process.env` or `~/.meta-vault/.env.master` (`chmod 600`).
