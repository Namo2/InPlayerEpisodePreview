#!/bin/bash
# Usage: jf-use.sh 1010|1011|12
# Stops all servers, starts only the given one, waits until it answers.
# Called for the running version, it restarts that server (loads a new plugin DLL).
set -euo pipefail
cd "$(dirname "$0")"

case "${1:-}" in
  1010) port=8710 ;;
  1011) port=8711 ;;
  12)   port=8712 ;;
  *) echo "usage: $0 1010|1011|12" >&2; exit 1 ;;
esac

# Docker creates missing bind mount sources as root. Jellyfin runs as the calling user and can't write those.
mkdir -p "$1/config" "$1/cache" media snapshots

docker compose --profile 1010 --profile 1011 --profile 12 stop

# Clean copy of the image's index.html for the direct-write server (compose.yaml). A missing file would become a root-owned directory.
if [ "$1" = 1010 ] && [ ! -f 1010/index.html ]; then
  # Plain docker run: "compose run" would apply the bind mounts and create that directory.
  image=$(docker compose --profile 1010 config --images)
  docker run --rm --entrypoint cat "$image" /jellyfin/jellyfin-web/index.html > 1010/index.html.tmp
  mv 1010/index.html.tmp 1010/index.html
fi
# Runs the server as the calling user (compose.yaml).
JF_UID=$(id -u) JF_GID=$(id -g) docker compose --profile "$1" up -d

# First start runs DB setup/migrations. Slow on 1 vCPU.
# 10.11+ first runs a temporary startup server. It answers /System/Info/Public with 200 and /health with "Degraded".
# Only the real server answers /health with "Healthy".
timeout=300
for ((i = 0; i < timeout; i += 2)); do
  if [ "$(curl -s -m 2 "http://localhost:$port/health")" = "Healthy" ]; then
    echo "jf-$1 running on :$port"
    exit 0
  fi
  sleep 2
done
echo "jf-$1 not answering on :$port after ${timeout}s, see: docker logs jf-$1" >&2
exit 1
