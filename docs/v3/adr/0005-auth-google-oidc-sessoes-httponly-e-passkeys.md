# ADR 0005 — Autenticação Google OIDC, Sessões HttpOnly e Roteiro de Passkeys

- **Status:** Aceita (camada Web/Backend implementada; plugins nativos Android adiados para Fase 12)
- **Data:** 2026-12-21

## Contexto
No META 2.x, a autenticação de backend usava `META_API_KEY` estática armazenada em `localStorage`, o que expõe a credencial a XSS e não oferece revogação por dispositivo nem vínculo criptográfico com a identidade do proprietário.

## Decisão
1. **Identidade do Proprietário:** Autenticar via Google OIDC oficial (herdando o MFA nativo da conta Google sem interceptar códigos) e validar `idToken` no backend com `google-auth-library` verificando assinatura, `aud` (`META_OWNER_GOOGLE_CLIENT_ID`) e `sub` estável (`META_OWNER_GOOGLE_SUB`).
2. **Sessões Web Seguras:** Utilizar `server/auth/ownerSessionHttp.ts` + `ownerSessionRepository.ts` emitindo cookie `HttpOnly; Secure; SameSite=Strict` (sem gravação de sessão em `localStorage`) e integrando `src/services/apiClient.ts` com `credentials: 'include'`, `createOwnerSession`, `fetchOwnerSessionStatus` e `revokeOwnerSession`.
3. **CORS Credenciado Restritivo:** Emitir `Access-Control-Allow-Credentials: true` somente quando a origem estiver explicitamente na allowlist (nunca wildcard `*`) e validar `Origin` em mutações.
4. **Fase Nativa (Fase 12 — sem alterar `android/` agora):** Adotar `@simplewebauthn/server` + `@capgo/capacitor-passkey` (Android Credential Manager + `.well-known/assetlinks.json`) e Android Keystore (`@capgo/capacitor-secure-storage` + `BiometricPrompt`), evitando o deprecado `EncryptedSharedPreferences`.

## Riscos e Rollback
- **Risco:** Fluxo de cookie cross-origin entre preview/domínios distintos exige HTTPS e `META_OWNER_ORIGIN` configurado corretamente.
- **Rollback:** Modo `META_AUTH_MODE=owner_session` permanece opt-in via variável de ambiente; fallback controlado para `META_API_KEY` em produção mantém fail-closed sem perda de acesso durante validação em staging.
