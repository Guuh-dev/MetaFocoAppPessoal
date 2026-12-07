# META — Android 2.0.0

## Release metadata

- Native app version: `META_APP_VERSION = '2.0.0'`
- Web/OTA version: `META_WEB_VERSION = '2.0.0'`
- Android `versionCode`: `2`
- Application ID: `app.metafoco.android`
- Android package: Capacitor 8, Kotlin, minSdk 24

## Build locally

Install dependencies and generate the production web bundle before syncing Capacitor:

```bash
bun install --frozen-lockfile
npm run build
npx cap sync android
cd android
./gradlew --no-daemon :app:testDebugUnitTest :app:assembleDebug
```

The debug APK is written to `android/app/build/outputs/apk/debug/`.

## Official GitHub Release

The `META Release — Tag APK & Baseline OTA` workflow supports a `v2.0.0` tag push and manual dispatch from `main`. It validates the tag against the repository versions, builds and syncs the production web bundle, runs Android unit tests, assembles the signed release APK, and attaches `META-v2.0.0.apk` and the production OTA manifest/bundle to GitHub Releases.

Configure these repository Actions secrets before dispatching the official release:

- `ANDROID_KEYSTORE_BASE64`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`
- `GOOGLE_SERVICES_JSON_BASE64` (optional)

The release workflow refuses to publish a debug or unsigned APK if signing credentials are missing.

After the release PR is merged:

```bash
git switch main
git pull --ff-only origin main
git tag -a v2.0.0 -m "META Android v2.0.0"
git push origin v2.0.0
```

The tag starts the Android build and GitHub Release workflow. A manual run can also be started from GitHub Actions on `main` with `release_tag=v2.0.0`.

## OTA compatibility

The web version remains `2.0.0`; new web builds at the same semver are identified by their bundle hash/`bundleId`. OTA manifests keep `minNativeVersion` at `1.0.0` so existing Android installs remain eligible for compatible web updates.
