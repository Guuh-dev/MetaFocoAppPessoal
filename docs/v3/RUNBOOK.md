# META 3.0 — Operations Runbook (P24)

## 1. Routine Checks

1. Verify API health: `GET /healthz` returns `200 OK`.
2. Check R2 adapter contract tests:
   ```bash
   npx tsx --test tests/unit/r2BackupAdapterP24.test.ts
   ```
3. Confirm backup adapter state (`ready` vs honest `unavailable`) and manifest freshness before major migrations.
4. Keep `META_APP_VERSION` frozen at `'2.0.0'` and `android/` untouched on web/backend-only changes.

## 2. Handling Common Incidents

| Incident | Diagnosis | Action |
| :--- | :--- | :--- |
| **R2 status is `unavailable`** | Missing `CLOUDFLARE_R2_*` env vars or transport not wired | Expected in zero-cost mode. Rely on local IndexedDB vault + `.metabackup` exports until owner provisions R2. |
| **Upload rejected (`PLAINTEXT_REJECTED`)** | Caller attempted to upload unencrypted JSON | Encrypt first with P5 `encryptedBackupCrypto.ts` (`META_ENCRYPTED_BACKUP_V2`, `AES-256-GCM`). Never bypass validation. |
| **Checksum mismatch (`CHECKSUM_MISMATCH`)** | Object corrupted or tampered in storage | Do **not** restore the object. Quarantine object key, inspect storage audit logs, and fall back to the previous verified snapshot or local vault. |
| **Quota approaching 10 GB (R2 Free)** | Too many retained snapshots | Run `pruneRetention(accountId, { maxSnapshots: 10, maxAgeDays: 90, minKeepPreRestore: 2 })`. |
| **Transient upload failure (`STORAGE_ERROR`)** | Network timeout or temporary R2 outage | Adapter retries up to `maxAttempts` (default `3`). Re-run with the same `idempotencyKey` to avoid duplicates. |

## 3. Escalation & Billing Safety

- Never enable paid plans, create cloud buckets, or attach payment methods automatically.
- Rotate R2 tokens immediately if leaked, revoke the old token in Cloudflare, and update backend `process.env`.
