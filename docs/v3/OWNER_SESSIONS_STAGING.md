# Owner sessions — staging preparation

**Staging-only; not ready for production.** The core flow exists and passed local PostgreSQL 16 tests (issuance, cookie transport, restart persistence, expiry/revocation, CSRF/Origin checks, cross-account denial), but production hardening remains incomplete: distributed rate limiting across instances, device/session management UI, migration from legacy API-key mode with a tested recovery path, secret rotation, and real Google OAuth + Render proxy E2E validation.

### Legacy `api_key` limitation

The legacy static API-key mode is a single-owner compatibility mode, not multi-tenant authentication. When no verified `owner_session` is attached, the account resolver accepts a caller-supplied `accountId` for compatibility; a shared API key does not cryptographically bind requests to one account. Do not expose this mode to untrusted clients or use it to claim cross-account isolation. Prefer `owner_session` for staging owner flows; keep the legacy key server-side and rotate it through the documented owner process. Existing API-key clients should use one fixed account only until a separately tested migration removes this compatibility path.

For an isolated test environment only:

1. Use a disposable staging database/branch and apply the owner table schema (the server does not apply it automatically):

   ```bash
   META_OWNER_DATABASE_URL='postgresql://...' npm run staging:owner-schema
   ```

2. Configure only isolated staging values (never print them):

   - `META_AUTH_MODE=owner_session`
   - `META_OWNER_DATABASE_URL`: connection to the disposable database (TLS required remotely; explicit `sslmode=require`/`verify-full` or `DATABASE_SSL_REJECT_UNAUTHORIZED=true`).
   - `META_OWNER_GOOGLE_CLIENT_ID`: OAuth Web Client ID used to issue ID tokens.
   - `META_OWNER_GOOGLE_SUB`: verified numeric Google subject of the authorized owner; never an email.
   - `META_OWNER_ORIGIN`: exact HTTPS frontend origin, no trailing slash.
   - `META_OWNER_TRUST_PROXY_HOPS=1` on Render staging (one TLS-terminating proxy hop), **or** `META_OWNER_TRUST_PROXY_IPS`: comma-separated literal trusted proxy IPs. Without one of these, `req.secure` stays false and protected routes fail closed with HTTP 403. Do not set a hop count on a directly exposed server.

3. Frontend: `PrivacySessionSection` (Perfil e Configurações → Sessão Segura & Privacidade) loads Google Identity Services (GIS), exchanges the OIDC ID token at `POST /api/auth/session`, and uses `credentials: 'include'`; the session token stays in the `__Host-meta_session` HttpOnly/Secure/SameSite=Strict cookie, never localStorage. The staging-only manual OIDC diagnostic is hidden on production hosts.

4. Security properties enforced by the middleware:
   - Exact HTTPS Origin on unsafe methods; `Sec-Fetch-Site: cross-site` blocked in Strict mode.
   - Cookie issued only after Google signature/claims verification and owner-subject match.
   - Only a SHA-256 token digest is stored in PostgreSQL; revocation is owner-scoped.
   - Login throttle is per-process (not distributed); rely on the platform/edge rate limit for multi-instance staging.
   - Owner-session DB pool errors are handled without crashing the process and the pool is closed on shutdown.

## Validation

```bash
# Focused security tests (synthetic identity/store)
node node_modules/tsx/dist/cli.mjs --test tests/security/ownerSessionHttp.test.ts tests/security/ownerSessionClient.test.ts tests/security/ownerSessionRepository.test.ts

# Local E2E against a disposable loopback PostgreSQL DB:
# invalid Origin, non-owner subject, cookie flags, protected route, persistence across restart, revocation.
PG_BACKUP_TEST_DATABASE_URL='postgresql://...loopback...' npm run staging:verify-owner-session
```

**Not yet proven (requires real staging):** Google consent screen consent, real ID token audience/claims, Render TLS/proxy headers end to end, browser third-party-cookie behavior with `SameSite=None; Partitioned` if using a cross-origin frontend, Android WebView/Custom Tabs, and database outage behavior. Do not switch production from API key to owner_session until these are validated and the legacy recovery path is documented.
