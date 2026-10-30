#!/bin/bash
# Usage: e2e/run.sh 1010|1011|12 [playwright test args]
# Resets that server to its snapshot, then runs the tests. The server must run on this machine.
# Deploy the plugin first (deploy.sh), the reset keeps the deployed DLL.
# Examples: e2e/run.sh 12 -g "season"   e2e/run.sh 12 --headed   e2e/run.sh 12 --ui   e2e/run.sh 12 --debug
set -euo pipefail
cd "$(dirname "$0")"

v="${1:-}"
case "$v" in
  1010|1011|12) ;;
  *) echo "usage: $0 1010|1011|12 [playwright test args]" >&2; exit 1 ;;
esac
shift

# Same start state every run: progress and played state from earlier runs are gone. Also starts this server and stops the others.
server/jf-reset.sh "$v" | grep -v '^ Container '

if [ ! -d node_modules ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  npm ci --no-audit --no-fund
fi
# No-op once installed.
npx playwright install chromium

exec npx playwright test --project="$v" "$@"
