#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIST_DIR="${1:-$ROOT_DIR/dist}"

if [[ ! -d "$DIST_DIR" ]]; then
  echo "META post-build check falhou: diretório $DIST_DIR ausente." >&2
  exit 1
fi

if [[ ! -f "$DIST_DIR/index.html" ]]; then
  echo "META post-build check falhou: $DIST_DIR/index.html ausente." >&2
  exit 1
fi

node "$ROOT_DIR/scripts/scan-secrets.mjs" --root "$ROOT_DIR" --dist
echo "META post-build check aprovado ($DIST_DIR)."
