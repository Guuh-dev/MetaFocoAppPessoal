# META 3.0 — Observability & Logging Contract (P24)

## 1. Structured Logging (`server/observability/structuredLogger.ts`)

All server logs are emitted as single-line JSON via `formatStructuredLog(level, event, meta, nowIso)`:

- **Fields:** `ts` (ISO-8601), `level` (`info` | `warn` | `error`), `event`, plus redacted metadata.
- **Automatic redaction (`SENSITIVE_KEY_RE` + `SECRET_VALUE_RE`):** masks `authorization`, `api_key`, `meta_api_key`, `token`, `access_token`, `refresh_token`, `secret`, `password`, `passphrase`, `cookie`, `set-cookie`, `email`, `client_secret`, GitHub PATs, Google AI keys, `meta_mcp_*` tokens, `Bearer ...`, and email addresses.
- **Never log:** backup plaintext, passphrases, recovery keys, R2 credentials, or raw request headers.

## 2. Health & Operational Signals

| Signal | Source | Expected Healthy State |
| :--- | :--- | :--- |
| **API Liveness** | `GET /healthz` | HTTP `200 OK` |
| **Backup Adapter Status** | `R2BackupAdapter.getStatus()` | `ready` (when provisioned) or honest `unavailable` (when unconfigured) |
| **Backup Integrity** | `R2BackupAdapter.verifyObjectIntegrity()` | `verified` (matching SHA-256) |
| **Backup Registry** | Neon `backup_snapshots_meta` | `integrity_status = 'verified'` |
| **Orion Budget** | `orion_token_usage_daily` | Below `ORION_DAILY_TOKEN_BUDGET` |

## 3. Optional External Monitoring (Not Enabled by Default)

- **Sentry Developer Free** (P25, optional): 5k errors/mo hard cap.
- **Grafana Cloud Free** (P25, optional): 10k metrics / 50 GB logs, 14-day retention.
- Keep free-tier hard caps enabled; do not attach billing cards without explicit owner approval.
