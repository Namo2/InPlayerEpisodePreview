#!/bin/bash
# Usage: gen-media.sh
# Generates the test media under media/. Safe to run again: clips encode once, unchanged nfo files stay untouched.
# Media files are hardlinks to a few clips in clips/, so the library costs almost no disk space.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p clips media

# testsrc shows a running counter, useful to check the playback position in screenshots.
# VP9/Opus direct-plays in Chromium, so no transcoding.
encode() { # <seconds> <out>
  [ -f "$2" ] && return
  echo "encoding $2"
  ffmpeg -nostdin -loglevel error \
    -f lavfi -i "testsrc=size=640x360:rate=24:duration=$1" \
    -f lavfi -i "sine=frequency=440:duration=$1" \
    -c:v libvpx-vp9 -b:v 300k -deadline realtime -cpu-used 5 -row-mt 1 \
    -c:a libopus -b:a 64k -y "$2.tmp.webm"
  mv "$2.tmp.webm" "$2"
}
encode 10 clips/clip10.webm
encode 60 clips/clip60.webm
encode 90 clips/clip90.webm

place() { # <clip> <media path>
  mkdir -p "media/$(dirname "$2")"
  ln -f "clips/$1.webm" "media/$2"
}

# Writes only on change. A new mtime makes Jellyfin re-read the nfo on the next scan.
write() { # <media path> <content>
  mkdir -p "media/$(dirname "$1")"
  if ! cmp -s <(printf '%s' "$2") "media/$1"; then
    printf '%s' "$2" > "media/$1"
  fi
}

xml='<?xml version="1.0" encoding="utf-8" standalone="yes"?>'

# No <lockdata>: locked items skip the Screen Grabber during scans, so they get no thumbnails.
# Online metadata stays off via the library TypeOptions (provision.sh).

tvshow() { # <dir> <title> <year>
  write "$1/tvshow.nfo" "$xml
<tvshow>
  <title>$2</title>
  <year>$3</year>
  <plot>$2 plot.</plot>
</tvshow>
"
}

episode() { # <clip> <path without extension> <season> <episode> [extra xml]
  local code
  code=$(printf '%dx%02d' "$3" "$4")
  place "$1" "$2.webm"
  write "$2.nfo" "$xml
<episodedetails>
  <title>Episode $code</title>
  <season>$3</season>
  <episode>$4</episode>
  <plot>Plot of episode $code. Long enough to check the spoiler blur and the expanded description in the episode list.</plot>
${5:-}</episodedetails>
"
}

movie() { # <clip> <media path> <nfo path> <title> <year> [plot]
  place "$1" "$2"
  write "$3" "$xml
<movie>
  <title>$4</title>
  <year>$5</year>
  <plot>${6:-$4 plot.}</plot>
</movie>
"
}

# Season folders + specials. S00E01 airs inside season 1, S00E02 before season 2.
d="shows/Test Show (2020)"
tvshow "$d" "Test Show" 2020
episode clip60 "$d/Season 00/Test Show S00E01" 0 1 "  <airsbefore_season>1</airsbefore_season>
  <airsbefore_episode>4</airsbefore_episode>
"
episode clip60 "$d/Season 00/Test Show S00E02" 0 2 "  <airsbefore_season>2</airsbefore_season>
  <airsbefore_episode>1</airsbefore_episode>
"
for e in $(seq 1 8); do episode clip60 "$d/Season 01/Test Show S01E$(printf %02d "$e")" 1 "$e"; done
for e in $(seq 1 5); do episode clip60 "$d/Season 02/Test Show S02E$(printf %02d "$e")" 2 "$e"; done

# No season folders. Seasons get no path, but are real (IsVirtualItem filter).
d="shows/Flat Show (2021)"
tvshow "$d" "Flat Show" 2021
for s in 1 2; do
  for e in $(seq 1 4); do episode clip60 "$d/Flat Show S$(printf %02d "$s")E$(printf %02d "$e")" "$s" "$e"; done
done

# More episodes than one page (EpisodePageSize default 10).
d="shows/Long Show (2019)"
tvshow "$d" "Long Show" 2019
for e in $(seq 1 25); do episode clip60 "$d/Season 01/Long Show S01E$(printf %02d "$e")" 1 "$e"; done

# Alternate versions with different runtimes. Each version has its own nfo, the plots differ on purpose.
d="movies/Version Movie (2020)"
movie clip60 "$d/Version Movie (2020) - 1080p.webm" "$d/Version Movie (2020) - 1080p.nfo" "Version Movie" 2020 "Version Movie plot (1080p version)."
movie clip90 "$d/Version Movie (2020) - 4K.webm" "$d/Version Movie (2020) - 4K.nfo" "Version Movie" 2020 "Version Movie plot (4K version, own metadata)."

# Stacked parts, one item with an additional part.
d="movies/Part Movie (2021)"
movie clip60 "$d/Part Movie (2021)-part1.webm" "$d/movie.nfo" "Part Movie" 2021
place clip60 "$d/Part Movie (2021)-part2.webm"

# Members of the BoxSet and the playlist (provision.sh).
for x in "A 2010" "B 2011" "C 2012"; do
  set -- $x
  d="movies/Collection Movie $1 ($2)"
  movie clip60 "$d/Collection Movie $1 ($2).webm" "$d/movie.nfo" "Collection Movie $1" "$2"
done

# Several movies in one folder (DisplayMovieFolderSiblings).
for x in "One 2015" "Two 2016" "Three 2017"; do
  set -- $x
  f="movies/Shared Folder/Shared Movie $1 ($2)"
  movie clip60 "$f.webm" "$f.nfo" "Shared Movie $1" "$2"
done

# Bare Video items, single-item group.
place clip60 "homevideos/Clip 1.webm"
place clip90 "homevideos/Clip 2.webm"

# Folder library (provision.sh "Folder Videos"). Own library: subfolders in homevideos would change its root tests.
# File names don't start with their folder name, so no file counts as another one's version.
place clip60 "folders/Loose Clip.webm"
mkdir -p "media/folders/Empty Folder"
place clip60 "folders/Trip A/Beach.webm"
place clip60 "folders/Trip A/Hike.webm"
place clip60 "folders/Trip B/Arrival.webm"
place clip60 "folders/Trip B/Day 1/Morning.webm"
place clip60 "folders/Trip B/Day 2/Evening.webm"
place clip60 "folders/Stacked/Concert-part1.webm"
place clip60 "folders/Stacked/Concert-part2.webm"
place clip60 "folders/Stacked/Encore.webm"
for n in $(seq 1 12); do place clip60 "folders/Long Trip/Stop $(printf %02d "$n").webm"; done

# Library "Bulk Videos" (provision.sh): more entries than jellyfin-web loads for one PlayNow (300 by id).
# Names don't start with the folder name, so no file counts as a version of another.
for n in $(seq 1 320); do place clip60 "bulk/Entry $(printf %03d "$n").webm"; done

# Source folder for the Local Intros plugin.
place clip10 "intros/intro1.webm"

echo "media: $(find media -name '*.webm' | wc -l) videos, $(find media -name '*.nfo' | wc -l) nfo files, $(du -sh clips | cut -f1) on disk"
