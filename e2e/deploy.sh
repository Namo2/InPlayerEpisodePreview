#!/bin/bash
# Usage: e2e/deploy.sh 1010|1011|12
# Builds the plugin for that Jellyfin version and installs it into that server. The server must run on this machine.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"

v="${1:-}"
case "$v" in
  1010) jf=10.10.7 ;;
  1011) jf=10.11.0 ;;
  12)   jf=12.0.0 ;;
  *) echo "usage: $0 1010|1011|12" >&2; exit 1 ;;
esac

cd "$root/Namo.Plugin.InPlayerEpisodePreview"
proj=Namo.Plugin.InPlayerEpisodePreview.csproj
# -p overrides <JellyfinVersion> from the csproj. Another target than the csproj one re-restores obj/. The IDE restores it back on its next build.
dotnet build "$proj" -c Release -p:JellyfinVersion="$jf" -nologo -v q
props=$(dotnet msbuild "$proj" -p:Configuration=Release -p:JellyfinVersion="$jf" -getProperty:TargetPath -getProperty:AssemblyVersion)
dll=$(jq -r .Properties.TargetPath <<<"$props")
version=$(jq -r .Properties.AssemblyVersion <<<"$props")
[ "$(tr -cd . <<<"$version" | wc -c)" -ge 3 ] || version="$version.0"

"$root/e2e/server/install-plugin.sh" "$v" "$dll" "$version"
