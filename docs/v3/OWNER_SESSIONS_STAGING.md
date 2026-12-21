# Owner sessions — staging preparation

**Experimental; not ready for production.** The frontend login flow, secure recovery, device management, multi-instance throttling, migration from legacy keys, HTTPS proxy configuration and end-to-end environment verification remain incomplete. Do not enable on production or change the owner's accounts as part of this preparation.

For an isolated test environment only, create a disposable PostgreSQL database and apply the statement exported as `OWNER_SESSION_SCHEMA` from `server/auth/ownerSessionRepository.ts`. The server does not apply it automatically. Database creation and service provisioning require prior authorization if they affect external resources or incur charges. Never point the following configuration to a production database while testing:

- `META_AUTH_MODE=owner_session`
- `META_OWNER_DATABASE_URL`: connection to the disposable database.
- `META_OWNER_GOOGLE_CLIENT_ID`: client ID used to issue test ID tokens.
- `META_OWNER_GOOGLE_SUB`: verified Google subject of the authorized test identity; do not use an email address as the subject.
- `META_OWNER_ORIGIN`: exact HTTPS frontend origin, no trailing slash.
- `META_OWNER_TRUST_PROXY_IPS`: optional comma-separated **literal IP addresses** of trusted reverse proxies. Configure only verified proxy addresses. A forwarded HTTPS header from other addresses is ignored. Missing or incorrect proxy configuration causes protected routes to fail closed.

POST `/api/auth/session` with a valid Google ID token in JSON and the exact Origin; a successful response sets a Secure, HttpOnly, SameSite=Strict, host-only cookie. Unsafe API methods require the exact Origin and the session cookie. DELETE the same path with both to revoke and clear the session. Never print or persist ID tokens, session cookies, or database URLs in logs or issue reports. Health and the existing OAuth callback stay public.

A test must use a test identity, TLS, and data created specifically for the test. Verify unauthorized subjects, expired and revoked sessions, missing Origin, cross-origin mutation, untrusted forwarded headers and database outages. The per-process login throttle is not shared across instances and is not a replacement for distributed rate limiting. The strict cookie policy and existing CORS configuration need separate compatibility testing for each intended frontend/backend origin and Android WebView. The repository passed issuance, restart, expiry and revocation tests on isolated PostgreSQL 16. The HTTP suite uses synthetic identity and network fixtures. A real Google sign-in and the intended staging proxy still need end-to-end testing. Legacy mode remains the default; do not disable or rotate the existing access method until an authorized, tested recovery and migration plan exists.
