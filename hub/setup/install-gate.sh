#!/usr/bin/env bash
# Gate: the installer passes shellcheck and --dry-run changes nothing.
set -euo pipefail
cd "$(dirname "$0")/.."
SC=${SHELLCHECK:-shellcheck}
"$SC" setup/install.sh setup/install-gate.sh scripts/doctor-gate.sh

home=$(mktemp -d)
trap 'rm -rf "$home"' EXIT
root=$(pwd)
before=$(git status --porcelain)
out=$(env -i PATH="$PATH" HOME="$home" bash setup/install.sh --dry-run)
for want in "claude.ai/install.sh" "would write: $home/.local/bin/hub" "$home/.config/systemd/user/brixo.service" "hub serve" "set up my Brixo" "127.0.0.1:8791/setup" ".env (HUB_FEATURES=none only, every optional feature off, mode 600)" "WorkingDirectory=$root" "Environment=\"PATH="; do
  grep -qF "$want" <<<"$out" || { echo "dry run does not mention: $want"; exit 1; }
done
# hub serve runs before the service is written and started (the Hub then starts with its address already saved)
serve_at=$(grep -nF 'would run: hub serve' <<<"$out" | head -1 | cut -d: -f1); unit_at=$(grep -nF 'would write: '"$home/.config/systemd/user/brixo.service" <<<"$out" | head -1 | cut -d: -f1)
if [ -z "$serve_at" ] || [ -z "$unit_at" ] || [ "$serve_at" -ge "$unit_at" ]; then echo "hub serve does not run before the service is written"; exit 1; fi
! grep -qF ".brixo" <<<"$out" || { echo "dry run mentions .brixo"; exit 1; }
[ -z "$(find "$home" -mindepth 1)" ] || { echo "dry run wrote into HOME"; exit 1; }
[ "$before" = "$(git status --porcelain)" ] || { echo "dry run changed the repo"; exit 1; }
# The no-user-services branch cannot run in a dry run: check the printed command in the source.
# shellcheck disable=SC2016 # searching for the literal text
grep -qF 'PATH="$HOME/.local/bin:$PATH" HUB_SETUP=1 npm start' setup/install.sh || { echo "the manual start command does not carry the PATH"; exit 1; }
echo INSTALL-OK
