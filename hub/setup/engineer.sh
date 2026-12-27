#!/usr/bin/env bash
# Install the free tools Brixo Engineer needs (Linux: Ubuntu 24.04+, Debian 13+). Usually run as: hub install engineer
# --dry-run prints every step and changes nothing. Safe to run again.
set -euo pipefail

PE_URL=https://github.com/SignalEngine/print-engineer.git
PE_TAG=v0.7.4
# The git tree, not the commit: it names the files themselves, so it survives a reworded commit message.
PE_TREE=271ef65275696d2f37fffb0cb30e6fac789c5285
# 2.4.2, not newer: 2.5.0 and up pack their profiles, and Print Engineer 0.7.4 then needs three extra commands.
ORCA_BASE=https://github.com/OrcaSlicer/OrcaSlicer/releases/download/v2.4.2
PACKAGES=(python3 python3-venv git curl ca-certificates bubblewrap socat libwebkit2gtk-4.1-0 libgstreamer-plugins-base1.0-0 libopengl0 libgl1 libegl1 libglx-mesa0 libgl1-mesa-dri libsecret-1-0 libmspack0t64 libglu1-mesa xvfb xauth f3d ffmpeg)

AGAIN='hub install engineer'
REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)
PYTHON=${PYTHON:-/usr/bin/python3}
export PATH="$HOME/.local/bin:$PATH"
SHARE="$HOME/.local/share"
PE_DIR="$SHARE/print-engineer"
ORCA_DIR="$SHARE/orca-slicer"
PE_LINK="$HOME/.local/bin/print-engineer"
ORCA_LINK="$HOME/.local/bin/orca-slicer"

# Every exit that is not 0 ends in plain words: a cause, then the next step.
DRY=0
TMP=''
ENDING=1
CAUSE='The install stopped.'
NEXT="Wait 5 minutes, then type this again: $AGAIN"
ending() {
  local rc=$?
  [ -z "$TMP" ] || rm -rf "$TMP"
  if [ "$rc" = 0 ] || [ "$rc" = 3 ] || [ "$DRY" = 1 ] || [ "$ENDING" = 0 ]; then return 0; fi
  {
    [ -z "$CAUSE" ] || printf '%s\n' "$CAUSE"
    printf '%s\n' "$NEXT"
    printf 'Still stuck? Type: cd %q && claude   Then type: the designer does not install\n' "$REPO"
  } >&2
}
trap ending EXIT

die() { CAUSE=$1; exit 1; }
download_failed() { NEXT="Check your internet connection and the free disk space, then run it again: $AGAIN"; exit 1; }
wrong_file() { CAUSE=''; NEXT="The download is not the expected file. Try again later: $AGAIN"; exit 1; }
foreign() { CAUSE="$1 was not made by this install, and it does not work."; NEXT="Move $1 away, then run it again: $AGAIN"; exit 1; }
# ours <link> <folder>: a link this script made, safe to replace
ours() { [ -L "$1" ] && case "$(readlink "$1")" in "$2"/*) true ;; *) false ;; esac; }
present() { [ -e "$1" ] || [ -L "$1" ]; }

# The designer reads words and photos, so it only works behind a lock (bubblewrap). Ubuntu 24.04+ refuses that lock to a normal user.
# Then this makes a copy that only this user's group can start, and allows that copy alone. The normal bwrap stays refused.
LOCK_COPY=/usr/local/lib/brixo/bwrap
LOCK_RULE=/etc/apparmor.d/brixo-bwrap
lock_works() { # the same walls as hub/src/partRunner.ts
  local proc=(--unshare-pid --proc /proc)
  [ "$(id -u)" != 0 ] || proc=(--dev-bind /proc /proc)
  "$1" --ro-bind / / --dev /dev "${proc[@]}" -- bwrap --ro-bind / / --unshare-user --unshare-net --unshare-pid --proc /proc --dev /dev -- true >/dev/null 2>&1
}

SUDO=()
need_root() { # <the line to show when nobody can type a password>
  [ "$(id -u)" != 0 ] || return 0
  if sudo -n true >/dev/null 2>&1; then
    echo "$ASKS"
  elif [ ! -t 0 ]; then
    printf '%s\n' "$1"
    exit 3
  else
    echo "$ASKS"
    sudo -v || die 'The password was not accepted.'
  fi
  SUDO=(sudo)
}
ASKS='It may ask for the password you use to log in to this computer. Nothing shows while you type it. That is normal. Type it and press Enter.'

case "$#:${1:-}" in
  0:) ;;
  1:--dry-run) DRY=1 ;;
  *) echo 'Usage: engineer.sh [--dry-run]' >&2; exit 2 ;;
esac
# With sudo everything would go to root's folders, where Brixo does not look.
if [ "$(id -u)" = 0 ] && [ ! -O "$REPO" ]; then ENDING=0; echo "Run this without sudo: $AGAIN" >&2; exit 1; fi

[ "$DRY" = 1 ] || echo 'This installs the designer: the free programs Brixo needs to design 3D prints. It downloads about 800 MB and takes 5 to 20 minutes. A lot of text will scroll. That is normal. Keep this window open.'

# ---- the computer, before anything else ----
supported() {
  local os libc
  os=$(uname -s) && [ "$os" = Linux ] || return 1
  command -v apt-get >/dev/null && command -v dpkg-query >/dev/null || return 1
  libc=$(getconf GNU_LIBC_VERSION 2>/dev/null) || return 1
  [[ $libc =~ ([0-9]+)\.([0-9]+) ]] || return 1
  (( BASH_REMATCH[1] > 2 || (BASH_REMATCH[1] == 2 && BASH_REMATCH[2] >= 39) )) || return 1
  [ ! -e "$PYTHON" ] || "$PYTHON" -c 'import sys; sys.exit(sys.version_info < (3, 12))' >/dev/null 2>&1
}
if ! supported; then
  # shellcheck disable=SC1091 # read only for the name
  name=$( (. /etc/os-release && printf '%s' "${PRETTY_NAME:-}") 2>/dev/null) || name=''
  printf 'This computer has %s. Brixo Engineer needs Ubuntu 24.04 or newer, or Debian 13 or newer. Nothing was downloaded or changed.\nThe rest of Brixo works without it.\n' "${name:-$(uname -s)}" >&2
  ENDING=0
  exit 1
fi
if [ "$(uname -m)" != x86_64 ]; then
  printf 'This computer has an %s processor. Brixo Engineer needs an Intel or AMD one (x86_64), because one of its free programs is not made for others. Nothing was downloaded or changed.\nThe rest of Brixo works without it.\n' "$(uname -m)" >&2
  ENDING=0
  exit 1
fi

ORCA_FILE=OrcaSlicer_Linux_AppImage_Ubuntu2404_V2.4.2.AppImage
ORCA_SHA=d12fb8c8eac1aecd2dfb6377acd48f994f8fa439ed5292fa532dd82880f029fd

if [ "$DRY" = 1 ]; then
  cat <<END
Step 1 of 4: free system programs
would run: sudo apt-get update && sudo apt-get install -y --no-install-recommends ${PACKAGES[*]}
Step 2 of 4: Print Engineer, which draws the parts
would run: git clone --depth 1 --branch $PE_TAG $PE_URL $PE_DIR
would check: the git tree is $PE_TREE
would run: PYTHON=$PYTHON ./install.sh
would link: $PE_LINK -> $PE_DIR/.venv/bin/print-engineer
Step 3 of 4: OrcaSlicer, which makes the print file
would download: $ORCA_BASE/$ORCA_FILE
would check: sha256 $ORCA_SHA
would unpack into: $ORCA_DIR
would link: $ORCA_LINK -> $ORCA_DIR/AppRun
Step 4 of 4: a last check
would run: print-engineer doctor
would check: the safety lock (bubblewrap) works
only if this computer refuses the lock: would copy bwrap to $LOCK_COPY and allow that copy in $LOCK_RULE (sudo)
END
  exit 0
fi

# ---- what is already there ----
# 0 = a working print-engineer: one that is not ours, or ours with the pinned files.
pe_new_enough() { # 0.7 or newer: older ones lack what a job needs
  local v; v=$("$1" --version 2>/dev/null) || return 1
  [[ $v =~ ([0-9]+)\.([0-9]+) ]] && (( BASH_REMATCH[1] > 0 || BASH_REMATCH[2] >= 7 ))
}
pe_keep() { # a print-engineer that is not our link and works
  local found
  if present "$PE_LINK"; then
    ours "$PE_LINK" "$PE_DIR" && return 1
    pe_new_enough "$PE_LINK" && return 0
    foreign "$PE_LINK"
  fi
  found=$(command -v print-engineer) && pe_new_enough "$found"
}
pe_current() { [ -d "$PE_DIR" ] && [ "$(git -C "$PE_DIR" rev-parse 'HEAD^{tree}' 2>/dev/null)" = "$PE_TREE" ] && ours "$PE_LINK" "$PE_DIR" && "$PE_LINK" --version >/dev/null 2>&1; }
doctor_rows() { print-engineer doctor 2>/dev/null || true; }
orca_found() { local rows; rows=$(doctor_rows); [[ $'\n'$rows == *$'\n''found   OrcaSlicer'* ]]; }

PE=install
if pe_keep; then PE=keep; elif pe_current; then PE=current; fi

# 3 GB only when something has to be downloaded.
if [ "$PE" = install ] || ! orca_found; then
  free=$(df -Pk "$HOME" 2>/dev/null | { read -r _; read -r _ _ _ avail _ && printf '%s' "$avail"; }) || free=''
  if [[ $free =~ ^[0-9]+$ ]] && (( free < 3 * 1024 * 1024 )); then
    NEXT="Type this again: $AGAIN"
    die 'This needs 3 GB of free space on this computer. Delete some files first.'
  fi
fi

# ---- 1. system programs ----
echo 'Step 1 of 4: free system programs'
missing=()
for p in "${PACKAGES[@]}"; do
  # shellcheck disable=SC2016 # ${Status} is dpkg-query's own field
  # one line per CPU type: a computer with 32-bit libraries has two
  grep -qx 'install ok installed' <<<"$(dpkg-query -W -f='${Status}\n' "$p" 2>/dev/null)" || missing+=("$p")
done
if [ ${#missing[@]} -gt 0 ]; then
  need_root "sudo apt-get update && sudo apt-get install -y --no-install-recommends ${missing[*]}
Run this line in a terminal, then run: $AGAIN"
  APT_FAILED='The free system programs did not install. The computer may be busy with updates.'
  "${SUDO[@]}" apt-get update || die "$APT_FAILED"
  "${SUDO[@]}" apt-get install -y --no-install-recommends "${missing[@]}" || die "$APT_FAILED"
fi

# ---- 2. Print Engineer ----
echo 'Step 2 of 4: Print Engineer, which draws the parts'
if [ "$PE" = keep ]; then
  echo 'Print Engineer is already on this computer. It is kept as it is.'
elif [ "$PE" = install ]; then
  if present "$PE_DIR"; then
    origin=$(git -C "$PE_DIR" remote get-url origin 2>/dev/null) || origin=''
    [ "${origin%.git}" = "${PE_URL%.git}" ] || foreign "$PE_DIR"
    git -C "$PE_DIR" fetch --force --depth 1 origin tag "$PE_TAG" || download_failed
    git -C "$PE_DIR" checkout -q "$PE_TAG" || exit 1 # local changes: git has said why
  else
    mkdir -p "$SHARE"
    git clone --depth 1 --branch "$PE_TAG" "$PE_URL" "$PE_DIR" || download_failed
  fi
  [ "$(git -C "$PE_DIR" rev-parse 'HEAD^{tree}')" = "$PE_TREE" ] || wrong_file
  (cd "$PE_DIR" && PYTHON="$PYTHON" ./install.sh) || die 'Print Engineer did not finish its setup.'
  mkdir -p "$HOME/.local/bin"
  ln -sfn "$PE_DIR/.venv/bin/print-engineer" "$PE_LINK"
fi

# ---- 3. OrcaSlicer ----
echo 'Step 3 of 4: OrcaSlicer, which makes the print file'
if ! orca_found; then
  if present "$ORCA_LINK" && ! ours "$ORCA_LINK" "$ORCA_DIR"; then foreign "$ORCA_LINK"; fi
  if present "$ORCA_DIR" && ! ours "$ORCA_LINK" "$ORCA_DIR"; then foreign "$ORCA_DIR"; fi
  mkdir -p "$SHARE" "$HOME/.local/bin"
  TMP=$(mktemp -d "$SHARE/brixo-orca.XXXXXX")
  curl -fL --retry 3 -o "$TMP/$ORCA_FILE" "$ORCA_BASE/$ORCA_FILE" || download_failed
  echo "$ORCA_SHA  $TMP/$ORCA_FILE" | sha256sum -c - >/dev/null || wrong_file
  chmod +x "$TMP/$ORCA_FILE"
  (cd "$TMP" && "./$ORCA_FILE" --appimage-extract >/dev/null)
  # A symlink, never a wrapper script: a wrapper hides the profiles from Print Engineer.
  # Made first: it marks the folder as ours if the move below is cut off.
  ln -sfn "$ORCA_DIR/AppRun" "$ORCA_LINK"
  rm -rf "$ORCA_DIR"
  mv "$TMP/squashfs-root" "$ORCA_DIR"
fi

# ---- 4. prove it ----
echo 'Step 4 of 4: a last check'
rows=$(doctor_rows)
lacking=()
for row in 'Python 3.12 and packages' OrcaSlicer xvfb-run f3d ffmpeg; do
  [[ $'\n'$rows == *$'\n'"found   $row:"* ]] || lacking+=("$row")
done
if [ ${#lacking[@]} -gt 0 ]; then
  grep '^missing' <<<"$rows" >&2 || true
  names=$(printf '%s, ' "${lacking[@]}")
  die "Some free programs did not install: ${names%, }."
fi
lock=bwrap
[ ! -e "$LOCK_COPY" ] || lock=$LOCK_COPY
if ! lock_works "$lock" || { [ "$lock" = "$LOCK_COPY" ] && ! cmp -s "$(command -v bwrap)" "$LOCK_COPY"; }; then # an updated bwrap: the copy follows
  [ -d /etc/apparmor.d ] || die 'This computer refuses the safety lock (bubblewrap) that the designer needs.'
  echo "This computer refuses the safety lock that the designer works behind. Next, a copy of the lock program goes to $LOCK_COPY, and a rule in $LOCK_RULE allows that copy for you only."
  need_root "Open a terminal on this computer and run: $AGAIN"
  LOCK_FAILED='The safety lock could not be set up.'
  "${SUDO[@]}" install -D -o root -g "$(id -gn)" -m 750 "$(command -v bwrap)" "$LOCK_COPY" || die "$LOCK_FAILED"
  printf 'abi <abi/4.0>,\ninclude <tunables/global>\n\nprofile brixo-bwrap %s flags=(unconfined) {\n  userns,\n}\n' "$LOCK_COPY" | "${SUDO[@]}" tee "$LOCK_RULE" >/dev/null || die "$LOCK_FAILED"
  "${SUDO[@]}" apparmor_parser -r "$LOCK_RULE" || die "$LOCK_FAILED"
  lock_works "$LOCK_COPY" || die 'This computer still refuses the safety lock (bubblewrap) that the designer needs.'
fi
echo 'The designer is ready.'
echo 'Go back to Brixo on your phone. The message there goes away within a minute. You can close this window.'
