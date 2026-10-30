#!/bin/bash
# Usage: jf-reset.sh 1010|1011|12
# Restores the config snapshot from provision.sh, keeps the deployed plugin DLL, then starts that server.
set -euo pipefail
shopt -s nullglob
cd "$(dirname "$0")"

case "${1:-}" in
  1010|1011|12) ;;
  *) echo "usage: $0 1010|1011|12" >&2; exit 1 ;;
esac
snap="snapshots/$1-config.tgz"
[ -f "$snap" ] || { echo "no $snap, run provision.sh $1 first" >&2; exit 1; }

docker compose --profile 1010 --profile 1011 --profile 12 stop

keep=$(mktemp -d)
for p in "$1"/config/plugins/InPlayerEpisodePreview_*; do mv "$p" "$keep/"; done
rm -rf "$1/config"
tar -xzf "$snap" -C "$1"
mkdir -p "$1/config/plugins"
for p in "$keep"/*; do mv "$p" "$1/config/plugins/"; done
rmdir "$keep"
# 1010 only: drops the injected index.html, jf-use.sh extracts a clean one.
rm -f "$1/index.html"

exec ./jf-use.sh "$1"
