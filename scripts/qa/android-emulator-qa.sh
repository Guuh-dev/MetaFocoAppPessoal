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
STATUS=0

has_device() {
  timeout 15 adb get-state >/dev/null 2>&1
}

note_fail() {
  echo "[qa] FAIL: $*" | tee -a "$ART/qa-script.log"
  STATUS=1
}

safe_shot() {
  local name="$1"
  if has_device; then
    if ! timeout 30 adb exec-out screencap -p > "$ART/$name.png"; then
      rm -f "$ART/$name.png"
      echo "[qa] screenshot failed: $name" >> "$ART/qa-script.log"
    fi
  fi
}

echo "== Device =="
if ! has_device; then
  note_fail "emulator is not online before tests"
  echo "device-state=missing" > "$ART/device-state.txt"
  exit 1
fi
adb devices -l | tee "$ART/adb-devices.txt"
adb shell getprop ro.build.version.release | tee "$ART/android-release.txt"
adb shell wm size | tee "$ART/wm-size.txt"
adb shell wm density | tee "$ART/wm-density.txt"

# Emulator localhost:4406 -> runner backend (loopback only, no public exposure).
adb reverse tcp:4406 tcp:4406 || note_fail "adb reverse failed"

echo "== Install QA APK =="
if ! adb install -r "$APK" 2>&1 | tee "$ART/install.log"; then
  note_fail "APK install failed"
else
  # Pre-grant only the QA app's notification permission so Android's system
  # permission dialog does not cover onboarding. No other permission is granted.
  adb shell pm grant "$APP_ID" android.permission.POST_NOTIFICATIONS >/dev/null 2>&1 || true
  adb shell am start -W -n "$ACTIVITY" 2>&1 | tee "$ART/launch.log"
  sleep 8
  safe_shot "00-launch"
fi

export PATH="$HOME/.maestro/bin:$PATH"

if [[ "$RUN_MAESTRO" == "1" ]] && has_device; then
  echo "== Maestro: onboarding (fresh state) =="
  maestro test maestro/qa/00-onboarding.yaml \
    --format junit --output "$ART/maestro-00-onboarding.xml" \
    --test-output-dir "$ART/maestro-00-onboarding" || note_fail "Maestro onboarding failed"
  safe_shot "01-after-onboarding"
fi

if has_device; then
  echo "== Configure QA backend credential via CDP =="
  if ! node scripts/qa/emulator-configure.mjs 2>&1 | tee "$ART/configure.log"; then
    note_fail "CDP backend configuration failed"
  fi
else
  echo "== Configure skipped: emulator offline ==" | tee -a "$ART/qa-script.log"
  note_fail "emulator offline before CDP configuration"
fi

if [[ "$RUN_MAESTRO" == "1" ]]; then
  # Input-heavy workspace/persistence journeys run in emulator-functional.mjs:
  # the API 34 system WebView does not expose input placeholders to Maestro.
  for name in 01-navigation 02-orion 05-keyboard; do
    flow="maestro/qa/$name.yaml"
    if ! has_device; then
      note_fail "emulator offline before Maestro $flow"
      break
    fi
    echo "== Maestro: $name =="
    maestro test "$flow" \
      --format junit --output "$ART/maestro-$name.xml" \
      --test-output-dir "$ART/maestro-$name" || note_fail "Maestro $name failed"
  done
fi

if has_device; then
  echo "== Functional journeys (raw CDP) =="
  if ! node scripts/qa/emulator-functional.mjs 2>&1 | tee "$ART/functional.log"; then
    note_fail "functional journeys failed"
  fi
fi

if has_device; then
  echo "== Native checks (safe areas, keyboard, lifecycle, themes) =="
  if ! node scripts/qa/emulator-native-checks.mjs 2>&1 | tee "$ART/native-checks.log"; then
    note_fail "native checks failed"
  fi
fi

echo "== Collect device evidence =="
if has_device; then
  echo "device-state=online" > "$ART/device-state.txt"
  safe_shot "99-final"
  timeout 25 adb shell dumpsys window > "$ART/dumpsys-window.txt" 2>&1 || true
  timeout 25 adb shell dumpsys activity activities > "$ART/dumpsys-activities.txt" 2>&1 || true
  timeout 25 adb shell dumpsys meminfo "$APP_ID" > "$ART/dumpsys-meminfo.txt" 2>&1 || true
  timeout 25 adb shell dumpsys gfxinfo "$APP_ID" > "$ART/dumpsys-gfxinfo.txt" 2>&1 || true
  timeout 30 adb logcat -d -v threadtime > "$ART/logcat-raw.txt" 2>&1 || true
  if [[ -s "$ART/logcat-raw.txt" ]]; then
    # Sanitized logcat: strip credential-bearing lines before uploading artifacts.
    grep -viE 'Authorization|Bearer |api[_-]?key|password|token|secret' "$ART/logcat-raw.txt" > "$ART/logcat-sanitized.txt" || true
  else
    echo "(logcat unavailable)" > "$ART/logcat-sanitized.txt"
  fi
  rm -f "$ART/logcat-raw.txt"
else
  echo "device-state=lost" > "$ART/device-state.txt"
  note_fail "emulator offline before evidence collection"
fi

echo "== Emulator QA finished with status $STATUS =="
exit "$STATUS"
