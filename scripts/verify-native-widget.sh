#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

MANIFEST="$ROOT_DIR/android/app/src/main/AndroidManifest.xml"
PROVIDER="$ROOT_DIR/android/app/src/main/java/app/metafoco/android/MetaWidgetProvider.kt"
PLUGIN="$ROOT_DIR/android/app/src/main/java/app/metafoco/android/MetaNativePlugin.kt"
LAYOUT="$ROOT_DIR/android/app/src/main/res/layout/widget_meta_home.xml"
INFO="$ROOT_DIR/android/app/src/main/res/xml/meta_widget_info.xml"

for file in "$MANIFEST" "$PROVIDER" "$PLUGIN" "$LAYOUT" "$INFO"; do
  if [[ ! -f "$file" ]]; then
    echo "META widget check falhou: arquivo ausente $file" >&2
    exit 1
  fi
done

grep -q "MetaWidgetProvider" "$MANIFEST"
grep -q "APPWIDGET_UPDATE" "$MANIFEST"
grep -q "FLAG_IMMUTABLE" "$PROVIDER"
grep -q "meta_widget_prefs" "$PROVIDER"
grep -q "syncWidgetSnapshot" "$PLUGIN"
grep -q "appwidget-provider" "$INFO"

if grep -Eq "<(ConstraintLayout|CardView|RecyclerView|WebView|ScrollView|EditText)\\b" "$LAYOUT"; then
  echo "META widget check falhou: view incompatível com RemoteViews em $LAYOUT" >&2
  exit 1
fi

echo "META widget check aprovado."
