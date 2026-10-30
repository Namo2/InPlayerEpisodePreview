#!/bin/bash
# Usage: install-plugin.sh 1010|1011|12 <dll> <plugin version>
# Puts the DLL into that server, restarts it, checks the plugin loaded and its script got injected.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"

v="${1:-}"
dll="${2:-}"
version="${3:-}"
case "$v" in
  1010|1011|12) ;;
  *) echo "usage: $0 1010|1011|12 <dll> <plugin version>" >&2; exit 1 ;;
esac
[ -f "$dll" ] && [ -n "$version" ] || { echo "usage: $0 1010|1011|12 <dll> <plugin version>" >&2; exit 1; }
[ -f "$here/$v/provision.json" ] || { echo "no $v/provision.json, run provision.sh $v first" >&2; exit 1; }

# Fresh folder each time. A stale meta.json can keep the plugin disabled, e.g. "Malfunctioned" after a bad build.
plugins="$here/$v/config/plugins"
rm -rf "$plugins"/InPlayerEpisodePreview_*
mkdir -p "$plugins/InPlayerEpisodePreview_$version"
cp "$dll" "$plugins/InPlayerEpisodePreview_$version/"
echo "installed $(basename "$dll") $version into jf-$v"

cd "$here"
./jf-use.sh "$v"
port=$(jq -r .port "$v/provision.json")
key=$(jq -r .apiKey "$v/provision.json")
get() { curl -s -m 10 -H "Authorization: MediaBrowser Token=\"$key\"" "http://localhost:$port$1"; }

get /Plugins | jq -r '.[] | "plugin: \(.Name) \(.Version) \(.Status)"'
# /Plugins returns ids without dashes.
status=$(get /Plugins | jq -r '.[] | select(.Id == ("73833d5f-0bcb-45dc-ab8b-7ce668f4345d" | gsub("-"; ""))) | .Status')
[ "$status" = Active ] || { echo "InPlayerEpisodePreview not active: ${status:-missing}" >&2; exit 1; }

# The injection runs as a startup task, shortly after the server answers.
for ((i = 0; i < 30; i++)); do
  if get /web/ | grep -q '<script plugin="InPlayerEpisodePreview"'; then
    echo "index.html: script injected"
    exit 0
  fi
  sleep 1
done
echo "index.html: script NOT injected after 30s" >&2
docker logs "jf-$v" 2>&1 | grep -iE 'InPlayerEpisodePreview|FileTransformation' | tail -10 >&2
exit 1
