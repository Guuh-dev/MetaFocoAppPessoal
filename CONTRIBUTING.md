# Contributing to META (`MetaFocoAppPessoal`)

## GitHub Flow (Strictly in English)

All repository artifacts—Issues, branch names, commit messages, PR titles/descriptions, and labels—must be written **strictly in English**.

1. **Sync `main`:**
   ```bash
   git fetch --all && git pull --ff-only
   ```
2. **Open an Issue** describing the bug or feature using the structured templates in `.github/ISSUE_TEMPLATE/`.
3. **Create a semantic branch** from `main`: `feat/...`, `fix/...`, `chore/...`, or `docs/...`. Never commit directly to `main`.
4. **Make clean Conventional Commits** with sole authorship (`Guuh-dev <guzinpro1137@gmail.com>`), without `Co-authored-by:` trailers.
5. **Run the full local validation gate** before opening a PR:
   ```bash
   npm run lint && npm run lint:rules && npm run test:unit && npm run test:security && npm run test:contracts && npm run build:prod && npm run verify && bash scripts/post-build-check.sh dist
   ```
6. **Open a Pull Request** linking `Closes #<issue>` and wait for all CI checks to pass.
7. **Merge & Clean Up:** Integrate via **Squash and merge** (or **Rebase and merge** when preserving atomic commits) and delete the branch locally and remotely.

## Deploy & OTA Rules

- **Web changes (`src/`):** Increment `META_WEB_VERSION` in `src/constants/release.ts` (keep the current `META_APP_VERSION` unchanged for web-only OTA changes) and publish to `ota-production` (`gh workflow run ota-production.yml --ref main -f confirm=PRODUCTION`).
- **Native Android release:** update `package.json`, `META_APP_VERSION`, Android `versionName`, and increment `versionCode` together; publish the signed APK through `.github/workflows/release.yml` from a version tag on `main` or manual dispatch on `main`.
- **Backend changes (`server.ts`, `serverIntegrations.ts`):** Triggered automatically on Render when `RENDER_DEPLOY_HOOK_URL` is set in GitHub Actions Secrets (or via manual Render deploy).
- **Native changes (`android/`):** Requires a native APK build via `android-build.yml` or `release.yml`.
