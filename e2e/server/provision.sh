#!/bin/bash
# Usage: provision.sh 1010|1011|12
# Sets up a server: wizard, users, API key, libraries, scan, BoxSet, playlists. Then saves a config snapshot (jf-reset.sh).
# Safe to run again: starts from the last snapshot, existing parts are skipped. The server must run (jf-use.sh).
# Writes credentials and ids to <v>/provision.json.
# Endpoints and DTOs checked against jellyfin release-10.10.z, release-10.11.z and release-12.z.
set -euo pipefail
cd "$(dirname "$0")"

v="${1:-}"
case "$v" in
  1010) port=8710 ;;
  1011) port=8711 ;;
  12)   port=8712 ;;
  *) echo "usage: $0 1010|1011|12" >&2; exit 1 ;;
esac
base="http://localhost:$port"

# Played state from test runs must not reach the new snapshot.
[ ! -f "snapshots/$v-config.tgz" ] || ./jf-reset.sh "$v"

# Test-only credentials. The servers hold no real data. e2e/lib/jellyfin.ts uses the same values.
user=dev
pass=dev
collection="Plugin Test Collection"
playlist="Plugin Test Playlist"
privatePlaylist="Private Test Playlist"
folderPlaylist="Folder Test Playlist"

auth='MediaBrowser Client="provision", Device="provision", DeviceId="jf-dev-provision", Version="1.0.0"'
token=""

api() { # <method> <path> [json body]
  local args=(-sS --fail-with-body -m "${timeout:-60}" -X "$1" -H "Authorization: $auth${token:+, Token=\"$token\"}")
  if [ $# -ge 3 ]; then
    args+=(-H 'Content-Type: application/json' -d "$3")
  fi
  curl "${args[@]}" "$base$2"
}

uri() { jq -rn --arg s "$1" '$s|@uri'; }

info=$(api GET /System/Info/Public)
echo "server $(jq -r .Version <<<"$info") on :$port"

# Other plugins, unpacked from their release zip. Jellyfin writes meta.json itself.
installed=""
install_zip() { # <plugin folder> <zip url>
  local dir="$v/config/plugins/$1" tmp
  [ -d "$dir" ] && return
  echo "installing $1"
  tmp=$(mktemp -d)
  curl -sSfL -o "$tmp/plugin.zip" "$2"
  python3 -m zipfile -e "$tmp/plugin.zip" "$dir"
  rm -rf "$tmp"
  installed=1
}
ft=https://github.com/IAmParadox27/jellyfin-plugin-file-transformation/releases/download/3.0.2.0
# Local Intros: with cinema mode on, every play from the start gets an intro first. The e2e fixture turns cinema mode off by default.
case "$v" in
  12)   install_zip FileTransformation_3.0.2.0 "$ft/Release-12.2.0.zip"
        install_zip LocalIntros_5.0.0.0 https://repo.jellyfin.org/files/plugin/local-intros/local-intros_5.0.0.0.zip ;;
  1011) install_zip FileTransformation_3.0.2.0 "$ft/Release-10.11.11.zip"
        install_zip LocalIntros_4.0.0.0 https://repo.jellyfin.org/files/plugin/local-intros/local-intros_4.0.0.0.zip ;;
  # 1010: no file-transformation, tests the direct index.html write. file-transformation 3.x has no 10.10 build anyway.
  1010) install_zip LocalIntros_3.0.0.0 https://repo.jellyfin.org/files/plugin/local-intros/local-intros_3.0.0.0.zip ;;
esac
# Plugins load at startup. Restart now, so they can be configured below.
[ -z "$installed" ] || ./jf-use.sh "$v"

if [ "$(jq -r .StartupWizardCompleted <<<"$info")" != true ]; then
  echo "running startup wizard"
  # ServerName is ignored by 10.10.
  api POST /Startup/Configuration "{\"ServerName\":\"jf-$v\",\"UICulture\":\"en-US\",\"MetadataCountryCode\":\"US\",\"PreferredMetadataLanguage\":\"en\"}"
  # GET creates the first user. POST only updates it.
  api GET /Startup/User >/dev/null
  api POST /Startup/User "{\"Name\":\"$user\",\"Password\":\"$pass\"}"
  api POST /Startup/RemoteAccess '{"EnableRemoteAccess":true,"EnableAutomaticPortMapping":false}'
  api POST /Startup/Complete
fi

login=$(api POST /Users/AuthenticateByName "{\"Username\":\"$user\",\"Pw\":\"$pass\"}")
token=$(jq -r .AccessToken <<<"$login")
userId=$(jq -r .User.Id <<<"$login")

keys() { api GET /Auth/Keys | jq -r '[.Items[] | select(.AppName == "e2e")][0].AccessToken // empty'; }
apiKey=$(keys)
if [ -z "$apiKey" ]; then
  api POST "/Auth/Keys?app=e2e"
  apiKey=$(keys)
fi

# No metadata fetchers: nothing comes from the internet, titles and plots come from the nfo files.
# Only offline image fetchers, so videos still get thumbnails.
library() { # <name> <collectionType> <path> <item types...>
  if api GET /Library/VirtualFolders | jq -e --arg n "$1" 'any(.[]; .Name == $n)' >/dev/null; then
    return
  fi
  echo "adding library $1"
  local types body
  types=$(printf '%s\n' "${@:4}" | jq -R '{
    Type: .,
    MetadataFetchers: [], MetadataFetcherOrder: [],
    ImageFetchers: ["Embedded Image Extractor", "Screen Grabber"],
    ImageFetcherOrder: ["Embedded Image Extractor", "Screen Grabber"]
  }' | jq -s .)
  # Trickplay is off: its scheduled task would eat the CPU every night.
  body=$(jq -n --argjson t "$types" '{LibraryOptions: {
    EnableRealtimeMonitor: false,
    EnableTrickplayImageExtraction: false,
    SaveLocalMetadata: false,
    TypeOptions: $t
  }}')
  api POST "/Library/VirtualFolders?name=$(uri "$1")&collectionType=$2&paths=$(uri "$3")&refreshLibrary=false" "$body"
}
library "Shows" tvshows /media/shows Series Season Episode
library "Movies" movies /media/movies Movie
library "Home Videos" homevideos /media/homevideos Video
library "Folder Videos" homevideos /media/folders Video
library "Bulk Videos" homevideos /media/bulk Video

# POST /Library/Refresh only queues the scan task. Done = idle again with a new end time.
scan_task() { api GET /ScheduledTasks | jq -c '.[] | select(.Key == "RefreshLibrary") | {State, End: .LastExecutionResult.EndTimeUtc, Status: .LastExecutionResult.Status}'; }
echo "scanning libraries"
before=$(scan_task | jq -r .End)
api POST /Library/Refresh
for ((i = 0; ; i += 5)); do
  sleep 5
  t=$(scan_task)
  if [ "$(jq -r .State <<<"$t")" = Idle ] && [ "$(jq -r .End <<<"$t")" != "$before" ]; then
    [ "$(jq -r .Status <<<"$t")" = Completed ] || { echo "scan failed: $t" >&2; exit 1; }
    break
  fi
  [ "$i" -lt 1800 ] || { echo "scan not done after 1800s" >&2; exit 1; }
done

items=$(api GET "/Items?userId=$userId&recursive=true&includeItemTypes=Movie,Episode,Video&fields=Path&limit=1000")
id_of() { # <path below /media>
  local id
  id=$(jq -r --arg p "/media/$1" '.Items[] | select(.Path == $p) | .Id' <<<"$items")
  [ -n "$id" ] || { echo "item not found: /media/$1" >&2; exit 1; }
  echo "$id"
}
existing() { # <item type> <name>
  api GET "/Items?userId=$userId&recursive=true&includeItemTypes=$1" | jq -r --arg n "$2" '[.Items[] | select(.Name == $n)][0].Id // empty'
}

# isLocked: no TMDb lookup by collection name.
collectionId=$(existing BoxSet "$collection")
if [ -z "$collectionId" ]; then
  echo "creating collection"
  ids="$(id_of "movies/Collection Movie A (2010)/Collection Movie A (2010).webm"),$(id_of "movies/Collection Movie B (2011)/Collection Movie B (2011).webm"),$(id_of "movies/Collection Movie C (2012)/Collection Movie C (2012).webm")"
  collectionId=$(api POST "/Collections?name=$(uri "$collection")&ids=$ids&isLocked=true" | jq -r .Id)
fi

# Mixed item types on purpose.
playlistId=$(existing Playlist "$playlist")
if [ -z "$playlistId" ]; then
  echo "creating playlist"
  ids=$(printf '%s\n' \
    "$(id_of "movies/Collection Movie C (2012)/Collection Movie C (2012).webm")" \
    "$(id_of "shows/Test Show (2020)/Season 01/Test Show S01E02.webm")" \
    "$(id_of "shows/Test Show (2020)/Season 02/Test Show S02E01.webm")" \
    "$(id_of "homevideos/Clip 1.webm")" | jq -R . | jq -s .)
  playlistId=$(api POST /Playlists "$(jq -n --arg n "$playlist" --arg u "$userId" --argjson ids "$ids" \
    '{Name: $n, Ids: $ids, UserId: $u, MediaType: "Video"}')" | jq -r .Id)
fi

# Only its owner dev may see it. Holds movie A: no test of dev's groups lists containing playlists of that movie.
privatePlaylistId=$(existing Playlist "$privatePlaylist")
if [ -z "$privatePlaylistId" ]; then
  echo "creating private playlist"
  ids=$(id_of "movies/Collection Movie A (2010)/Collection Movie A (2010).webm" | jq -R . | jq -s .)
  privatePlaylistId=$(api POST /Playlists "$(jq -n --arg n "$privatePlaylist" --arg u "$userId" --argjson ids "$ids" \
    '{Name: $n, Ids: $ids, UserId: $u, MediaType: "Video", IsPublic: false}')" | jq -r .Id)
fi

# Holds Shared Movie Three: a movie with folder siblings in a playlist (DisplayMovieFolderSiblings).
# Not One: a test counts the groups of a playlist with One.
folderPlaylistId=$(existing Playlist "$folderPlaylist")
if [ -z "$folderPlaylistId" ]; then
  echo "creating folder playlist"
  ids=$(id_of "movies/Shared Folder/Shared Movie Three (2017).webm" | jq -R . | jq -s .)
  folderPlaylistId=$(api POST /Playlists "$(jq -n --arg n "$folderPlaylist" --arg u "$userId" --argjson ids "$ids" \
    '{Name: $n, Ids: $ids, UserId: $u, MediaType: "Video"}')" | jq -r .Id)
fi

# Non-admin users, password = name. viewer: all libraries. restricted: only Movies.
add_user() { # <name>
  local id
  id=$(api GET /Users | jq -r --arg n "$1" '[.[] | select(.Name == $n)][0].Id // empty')
  if [ -z "$id" ]; then
    echo "creating user $1" >&2
    id=$(api POST /Users/New "$(jq -n --arg n "$1" '{Name: $n, Password: $n}')" | jq -r .Id)
  fi
  echo "$id"
}
viewerId=$(add_user viewer)
restrictedId=$(add_user restricted)
moviesId=$(api GET /Library/VirtualFolders | jq -r '[.[] | select(.Name == "Movies")][0].ItemId')
# Whole policy from the server: it has required fields.
api POST "/Users/$restrictedId/Policy" "$(api GET "/Users/$restrictedId" | jq --arg m "$moviesId" '.Policy | .EnableAllFolders = false | .EnabledFolders = [$m]')"

# Local Intros: intro videos come from /media/intros. LoadIntros creates one Video per file (provider id "prerolls.video")
# and makes the first one the default intro. Safe to run again, known paths are kept.
intros=07d86795-01f2-4d22-b174-cdc6056c3e7c
if api GET /Plugins | jq -e --arg id "${intros//-/}" 'any(.[]; .Id == $id)' >/dev/null; then
  config=$(api GET "/Plugins/$intros/Configuration")
  if [ "$(jq -r .Local <<<"$config")" != /media/intros ]; then
    echo "configuring Local Intros"
    api POST "/Plugins/$intros/Configuration" "$(jq '.Local = "/media/intros"' <<<"$config")"
  fi
  api POST /LocalIntros/LoadIntros >/dev/null
fi

jq -n --arg port "$port" --arg user "$user" --arg pass "$pass" --arg userId "$userId" --arg apiKey "$apiKey" \
  --arg collectionId "$collectionId" --arg playlistId "$playlistId" --arg privatePlaylistId "$privatePlaylistId" \
  --arg folderPlaylistId "$folderPlaylistId" --arg viewerId "$viewerId" --arg restrictedId "$restrictedId" \
  '{port: ($port|tonumber), user: $user, password: $pass, userId: $userId, apiKey: $apiKey,
    collectionId: $collectionId, playlistId: $playlistId, privatePlaylistId: $privatePlaylistId,
    folderPlaylistId: $folderPlaylistId, viewerId: $viewerId, restrictedId: $restrictedId}' > "$v/provision.json"

echo "items:"
jq -r '.Items | group_by(.Type)[] | "  \(.[0].Type): \(length)"' <<<"$items"
echo "  with thumbnail: $(api GET "/Items?userId=$userId&recursive=true&includeItemTypes=Movie,Episode,Video&imageTypes=Primary&limit=0" | jq .TotalRecordCount) of $(jq '.Items | length' <<<"$items")"

# Collections, playlists and Local Intros can start more library tasks. Stopping mid-task cancels it, the snapshot would hold a half-done state.
for ((i = 0; ; i += 2)); do
  running=$(api GET /ScheduledTasks | jq -r '[.[] | select(.State != "Idle") | .Name] | join(", ")')
  [ -n "$running" ] || break
  [ "$i" -lt 600 ] || { echo "tasks still running after 600s: $running" >&2; exit 1; }
  sleep 2
done

# Stopped server, so the SQLite files are consistent. The plugin DLL stays out, jf-reset.sh keeps the deployed one.
echo "saving snapshot"
docker compose --profile "$v" stop
tar -czf "snapshots/$v-config.tgz" --exclude='config/plugins/InPlayerEpisodePreview_*' --exclude='config/log' -C "$v" config
./jf-use.sh "$v"
