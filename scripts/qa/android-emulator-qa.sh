#!/usr/bin/env bash
# Runs inside reactivecircus/android-emulator-runner once the emulator is booted.
# Everything here is isolated QA: synthetic backend, synthetic data and the
# v3debug APK. It never talks to production, renders OTA or publishes releases.
set -uo pipefail

RUN_MAESTRO=1
if [[ "${1:-}" == "--no-maestro" ]]; then
  RUN_MAESTRO=0
fi

ART="${GITHUB_WORKSPACE:-$PWD}/emulator-artifacts"
mkdir -p "$ART"
APK="qa-apk/META-QA-v3debug-2.0.0.apk"
APP_ID="app.metafoco.android.v3debug"
ACTIVITY="$APP_ID/app.metafoco.android.MainActivity"

echo "== Device =="
adb devices -l | tee "$ART/adb-devices.txt"
adb shell getprop ro.build.version.release | tee "$ART/android-release.txt"
adb shell wm size | tee "$ART/wm-size.txt"
adb shell wm density | tee "$ART/wm-density.txt"

# Emulator localhost:4406 -> runner backend (loopback only, no public exposure).
adb reverse tcp:4406 tcp:4406

echo "== Install QA APK =="
adb install -r "$APK" 2>&1 | tee "$ART/install.log"
INSTALL_STATUS=${PIPESTATUS[0]}
if [[ "$INSTALL_STATUS" -ne 0 ]]; then
  echo "APK install failed" >&2
  exit "$INSTALL_STATUS"
fi

adb shell am start -W -n "$ACTIVITY" 2>&1 | tee "$ART/launch.log"
sleep 10
adb exec-out screencap -p > "$ART/00-launch.png" || true

export PATH="$HOME/.maestro/bin:$PATH"
MAESTRO_EXIT=0

if [[ "$RUN_MAESTRO" == "1" ]]; then
  echo "== Maestro: onboarding (fresh state) =="
  maestro test maestro/qa/00-onboarding.yaml \
    --format junit --output "$ART/maestro-00-onboarding.xml" \
    --test-output-dir "$ART/maestro-00-onboarding" || MAESTRO_EXIT=$?
fi

echo "== Configure QA backend credential via CDP =="
node scripts/qa/emulator-configure.mjs 2>&1 | tee "$ART/configure.log" || MAESTRO_EXIT=$?

if [[ "$RUN_MAESTRO" == "1" ]]; then
  for flow in maestro/qa/0[1-9]-*.yaml; do
    name="$(basename "$flow" .yaml)"
    echo "== Maestro: $name =="
    maestro test "$flow" \
      --format junit --output "$ART/maestro-$name.xml" \
      --test-output-dir "$ART/maestro-$name" || MAESTRO_EXIT=$?
  done
fi

echo "== Native checks (safe areas, keyboard, lifecycle, themes) =="
node scripts/qa/emulator-native-checks.mjs 2>&1 | tee "$ART/native-checks.log" || MAESTRO_EXIT=$?

echo "== Collect device evidence =="
adb exec-out screencap -p > "$ART/99-final.png" || true
adb shell dumpsys window > "$ART/dumpsys-window.txt" 2>&1 || true
adb shell dumpsys activity activities > "$ART/dumpsys-activities.txt" 2>&1 || true
adb shell dumpsys meminfo "$APP_ID" > "$ART/dumpsys-meminfo.txt" 2>&1 || true
adb shell dumpsys gfxinfo "$APP_ID" > "$ART/dumpsys-gfxinfo.txt" 2>&1 || true
adb logcat -d -v threadtime > "$ART/logcat-raw.txt" 2>&1 || true
# Sanitized logcat: strip credential-bearing lines before uploading artifacts.
grep -viE 'Authorization|Bearer |api[_-]?key|password|token|secret' "$ART/logcat-raw.txt" > "$ART/logcat-sanitized.txt" || true
rm -f "$ART/logcat-raw.txt"

echo "== Emulator QA finished with status $MAESTRO_EXIT =="
exit "$MAESTRO_EXIT"
