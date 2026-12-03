#!/usr/bin/env bash
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
cd "${REPO_ROOT}"

echo "=== [1/2] Running Tier 1 & Tier 2 Node/TypeScript E2E Suites ==="
npx tsx --test tests/e2e/*.test.ts
TS_STATUS=$?

echo ""
echo "=== [2/2] Running Tier 2b, Tier 3 & Tier 4 Headless Chromium E2E Suites ==="
python3 -m unittest discover -s tests/e2e -p "test_*.py" -v
PY_STATUS=$?

echo ""
echo "=== E2E Summary ==="
echo "Node/TS exit status:   ${TS_STATUS}"
echo "Python/PW exit status: ${PY_STATUS}"

if [[ ${TS_STATUS} -ne 0 || ${PY_STATUS} -ne 0 ]]; then
  exit 1
fi

exit 0
