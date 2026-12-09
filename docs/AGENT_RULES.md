# META (`MetaFocoAppPessoal`) — Official Agent & Engineering Rules

> **Scope:** Mandatory, non-negotiable engineering rules for **every** AI coding agent or CLI/IDE assistant (Antigravity CLI, GitHub Copilot, Gemini CLI, Google AI Studio, or any automated contributor) operating on `Guuh-dev/MetaFocoAppPessoal`.
> Read this entire document **before** creating branches, editing files, running commits, or opening pull requests.

---

## 1. Mandatory GitHub Flow (100% in English)

Every change — `feat`, `fix`, `refactor`, `test`, `chore`, or `docs` — **MUST** follow this exact sequence:

1. **Sync `main`:** `git fetch --all && git checkout main && git pull --ff-only origin main`.
2. **Open a GitHub Issue** in English describing the objective, scope, and acceptance criteria.
3. **Create a dedicated branch** from `main` using a clear prefix:
   - `feat/...` | `fix/...` | `refactor/...` | `chore/...` | `docs/...`
4. **Make atomic commits** (see Section 2) with exclusive `Guuh-dev` authorship (see Section 3).
5. **Run the full validation suite** locally (see Section 6) before pushing.
6. **Open a Pull Request** targeting `main` in English, linking the issue with `Closes #<issue>` and including a verification checklist.
7. **Wait for 100% green CI checks** on the PR.
8. **Merge using `Rebase and merge`** (`gh pr merge <pr> --rebase --delete-branch`).
9. **Delete the feature branch** both remotely and locally, then sync local `main`.

### Strictly Prohibited
- **NEVER** commit or push directly to `main`.
- **NEVER** use `Squash and merge` or `Merge commit` — **always** use **`Rebase and merge`**.
- **NEVER** write Issues, branch names, commit messages, PR titles, PR descriptions, or labels in any language other than **English** (user chat replies remain in Portuguese pt-BR when conversing with Gustavo).

---

## 2. Atomic Commits Standard (Organized History)

- **Never** dump an entire feature or multi-file fix into one giant generic commit.
- **Never** create broken half-finished commits that fail `npm run lint` (TypeScript) or break the build.
- Every commit **MUST** represent **one complete, isolated, functional logical unit** so any single part can be audited or reverted cleanly without breaking the rest of the codebase:
  - Example: 1 commit for design tokens/CSS, 1 commit for component/module A, 1 commit for module B, 1 commit for regression tests, 1 commit for version bump/docs.
- All commit messages **MUST** follow **Conventional Commits** in English:
  - `feat(<scope>): ...`
  - `fix(<scope>): ...`
  - `refactor(<scope>): ...`
  - `test(<scope>): ...`
  - `docs(<scope>): ...`
  - `chore(<scope>): ...`

---

## 3. Exclusive Authorship & Clean Git History

- Every commit **MUST** be authored and committed exclusively as:
  - **Name:** `Guuh-dev`
  - **Email:** `guzinpro1137@gmail.com`
- **ZERO `Co-authored-by:` trailers** and **ZERO** AI/bot credits in commit messages or PR descriptions.
- Before pushing, verify with `git log -n 10 --format="%h %an <%ae> %s%n%b"` that no `Co-authored-by:` trailer exists.

---

## 4. Versioning, OTA & Android Golden Rule

- **Strict separation of Web vs. Native versions** in `src/constants/release.ts`:
  - **`META_WEB_VERSION`**: Incremented for Web/UI/Orion OTA releases and published to the `ota-production` channel.
  - **`META_APP_VERSION`**: Native Android binary version — **FROZEN at `'2.0.0'`** (`package.json` `version: "2.0.0"`, `android/app/build.gradle` `versionCode = 2`) unless Gustavo explicitly orders a native APK release.
- **Android Golden Rule:** In Web, UI, or Backend (OTA) tasks, make **ZERO changes inside `android/`** (and do not touch `capacitor.config.ts` or native icon assets). Verify with `git diff --name-only origin/main -- android/`.
- **Post-Merge Deploy Verification (Mandatory):**
  1. Confirm all GitHub Actions workflows on `main` finish green.
  2. When `src/` or web assets changed, trigger/verify **`ota-production.yml`** (`confirm=PRODUCTION`) and confirm the new `bundleId` in `ota-manifest.json` on the `ota-production` release.
  3. When backend files (`server.ts`, `serverIntegrations.ts`, `server/**`) changed, confirm **`render-deploy.yml`** succeeded and verify `GET /healthz` on Render returns HTTP 200 OK.

---

## 5. Orion v2 Integrity & Protected Contracts

- **Frontend / UI-only tasks:** Make **ZERO changes** to `server/orion/`, `server.ts`, `ExecutionLedger`, `timeEngine`, or `planLinter`.
- **Protected User-Facing Contracts (never break):**
  - The **Undo (`Desfazer`)** button and snapshot/token restoration in META batch mutations.
  - **Orion v2 ExecutionReceipts** (`executionAudit.renderedReceipt`) as the factual source of truth (never hallucinate unexecuted mutations or leak `1970-01-01`).
  - **Google Calendar HITL Approval Modal**: every Calendar write/update/delete requires explicit user confirmation in the frontend modal.

---

## 6. Mandatory Validation Suite (Before Any PR or Merge)

Every PR must pass **100%** of the following commands locally with zero errors or leaks before opening/merging:

```bash
npm run lint
npm run lint:rules
npm run test:unit
npm run test:security
npm run test:contracts
npm run build:prod
npm run verify
```

---

## 7. Security & Secrets

- **NEVER** commit `.env`, `.env.*`, API keys, OAuth secrets, GitHub PATs, or Android keystores.
- In local environments, keep sensitive environment variables isolated inside the user vault **`~/.meta-vault/.env.master`** with permissions **`chmod 600`**.
- Never log, print, or expose secrets in server responses, error messages, or the `dist/` web bundle (`npm run security:secrets`).
