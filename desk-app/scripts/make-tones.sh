#!/usr/bin/env bash
# Makes the phone app's three short tones from sine waves, so their origin is this script.
# chime: wake word heard (two notes up). unmute: two notes up. mute: two notes down.
# Usage: desk-app/scripts/make-tones.sh   (needs ffmpeg with libvorbis)
set -euo pipefail
OUT="$(dirname "$0")/../app/src/main/res/raw"
tone() { # name, first Hz, second Hz, seconds
  local h=$(awk "BEGIN{print $4/2}")
  ffmpeg -v error -y -f lavfi -i "aevalsrc='0.35*sin(2*PI*if(lt(t,$h),$2,$3)*t)*min(1,t*200)*min(1,($4-t)*60)':s=48000:d=$4" \
    -ac 1 -c:a libvorbis -q:a 4 -map_metadata -1 -fflags +bitexact "$OUT/$1.ogg"
}
tone chime 880 1320 0.27
tone unmute 440 660 0.21
tone mute 660 440 0.21
