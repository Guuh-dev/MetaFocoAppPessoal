# META 3.0 — Disaster Recovery (P24)

## 1. Encryption & Portability Guarantees

- Backups are encrypted client-side before storage using P5 `META_ENCRYPTED_BACKUP_V2`:
  - **Cipher:** `AES-256-GCM` with per-backup random 256-bit DEK and 96-bit IV.
  - **Unlock Slots:** Passphrase (`PBKDF2-SHA-256`, 250k iterations) + independent 256-bit **Recovery Key**.
  - **Secret Sanitization:** Tokens, API keys, and credentials are stripped before encryption.
- Offsite R2 copies (when enabled) store **only** ciphertext envelopes plus SHA-256 manifest checksums.

## 2. Retention Policy

Default `applyRetentionPolicy` settings in `server/infrastructure/r2BackupAdapter.ts`:
- `maxSnapshots`: `10`
- `maxAgeDays`: `90`
- `minKeepPreRestore`: `2` (newest `pre_restore` snapshots are protected even if older than `maxAgeDays`).

## 3. Recovery Procedure

1. **Locate latest verified snapshot:**
   - Primary: Local IndexedDB vault (`meta_backup_vault_v1`) or portable `.metabackup` file.
   - Offsite (if provisioned): `adapter.getManifest(accountId)` → choose newest verified entry.
2. **Verify integrity before unlock:**
   - Run `adapter.downloadEncryptedBackup(accountId, backupId)` (verifies SHA-256 in constant time, envelope format, `algorithm === 'AES-256-GCM'`, and `accountId`/`backupId` match).
   - Abort immediately on `CHECKSUM_MISMATCH` or `ACCOUNT_MISMATCH`.
3. **Create a preventive backup:**
   - P5 Backup Center automatically captures a `pre_restore` snapshot before applying any restore.
4. **Unlock & restore:**
   - Unlock the verified `.metabackup` envelope with the owner passphrase or 256-bit Recovery Key.
   - Verify domain counts and `GET /healthz`.
   - If restoration fails mid-way, rely on P5's transactional rollback and the `pre_restore` snapshot.

## 4. Recovery Objectives (Zero-Cost Mode)

| Metric | Target | Notes |
| :--- | :--- | :--- |
| **Local vault recovery (RTO)** | < 5 min | Offline-capable with passphrase or Recovery Key |
| **Offsite R2 recovery (RTO)** | < 15 min | Applies once R2 is provisioned by owner |
| **Plaintext exposure risk** | Zero | Adapter refuses unencrypted payloads |
