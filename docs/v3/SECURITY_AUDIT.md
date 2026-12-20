# Security audit — initial static findings

Reviewed at `fac344f9d3aefaf02f2ba958978a9381bc5d806e` on 2026-12-20. This is not a complete security audit. Severity is preliminary and depends on deployment configuration and exposure.

## High — MCP scope grant defaults to all scopes

`server/mcp/tokenService.ts:39` returns all scopes when input is absent, not an array, empty or contains no valid items; mixed valid/invalid lists silently discard invalid entries. `server/mcp/adminRouter.ts:89` converts non-array input to `undefined` before creating a token. Access to token creation depends on API authentication; `server.ts:791` passes requests through when no API key is configured, but the production configuration is unknown. Do not infer public exploitability without verifying deployment.

Status: implemented in [PR #131](https://github.com/Guuh-dev/MetaFocoAppPessoal/pull/131), merged into `develop/v3` after CI passed; not deployed to production. Existing issued tokens are unchanged.

Remediation: require a nonempty explicit list of recognized scopes, reject malformed or mixed-invalid input without persisting, and deduplicate valid scopes. Test the HTTP contract, all invalid input forms, explicit valid scopes and no persistence on rejection. Review affected clients and fixtures; do not silently change existing tokens. Separately audit the full-scope static token fallback in `tokenService.ts`.

## Follow-up

Audit API key storage, backend identity verification, OAuth permissions, request origins, logging, Firebase rules, secrets, dependency chain, OTA trust, prompt injection and token revocation. Treat credentials previously shared in conversation as compromised; plan rotation without publishing values or interrupting production without authorization. No claim of complete coverage is made here.

## Privacy — Gemini tier and personal context

The [Gemini terms for unpaid services](https://ai.google.dev/gemini-api/terms#data-use-unpaid) state not to submit sensitive, confidential or personal information and describe potential human review. Applicability depends on service, account, billing and region. Production settings have not been checked; do not infer a current violation. Verify applicable terms and use a suitable authorized modality before transmitting personal context. Track separately from the MCP scope fix.

## Privacy — Firestore error details

At the baseline, `src/services/firebaseClient.ts` serialized the UID, email, provider details, Firestore path and raw error in logs and thrown errors. [PR #134](https://github.com/Guuh-dev/MetaFocoAppPessoal/pull/134) replaced these with the operation and an allowlisted error code; unknown codes are generic. Tests use synthetic data. It is integrated into `develop/v3`, not deployed to production. No assessment of downstream historical logs has been made.

## OAuth follow-up

A static review identified account selection and session recovery concerns requiring isolated regression tests. [Issue #135](https://github.com/Guuh-dev/MetaFocoAppPessoal/issues/135) tracks the first unit. No production account, credentials or MFA flow was accessed. Detailed working notes remain local pending remediation and disclosure review.
