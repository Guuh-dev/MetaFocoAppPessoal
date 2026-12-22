# Security Policy

## Supported Versions

| Component | Version | Supported |
| :--- | :--- | :--- |
| Native Android APK (`app.metafoco.android`) | `1.0.0` | Yes |
| Web / OTA Bundle (`ota-production`) | `1.9.x` | Yes |
| Backend API (`server.ts` on Render) | `1.x` | Yes |

## API Key & Credential Hygiene

1. **Never store server API keys inside `AppState` or Firestore.** `META_API_KEY` is isolated in local connection storage (`meta_server_connection_v1`) and sent only via `X-Meta-Api-Key` / `Authorization: Bearer` headers.
2. **Never commit secrets or session directories.** `.env`, `.whatsapp-auth/`, `local.properties`, keystores, and `dist/` artifacts are excluded from version control and scanned via `npm run security:secrets` (`scripts/scan-secrets.mjs`).
3. **OTA Integrity & Anti-Tampering:** Every OTA bundle is verified against its `SHA-256` hash, enforces `minNativeVersion >= 1.0.0`, uses HTTPS URLs, and blocks path traversal (`ZipSlip`) in `MetaOtaPlugin.kt`.
4. **OAuth PKCE & Origin Allowlist:** Google OAuth uses PKCE S256 with single-use handoff tokens, and CORS runs before API key authentication with strict origin allowlists.

## MCP token scopes

`POST /api/mcp/tokens` requires an explicit, nonempty array of recognized scopes. Missing, malformed, unknown, or mixed valid and invalid scopes are rejected with HTTP 400; duplicate valid entries are deduplicated. Clients must explicitly request only the scopes they need. Existing tokens keep their existing permissions and should be reviewed and revoked separately if overprivileged. The `MCP_STATIC_TOKEN_HASH` fallback continues to have all scopes and must be treated as a privileged credential.

## Reporting a Vulnerability

If you discover a security issue, please report it privately to the maintainer (`Guuh-dev`) via GitHub Security Advisories or private issue without posting credentials, tokens, or reproduction secrets publicly.
