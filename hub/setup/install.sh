#!/usr/bin/env bash
# Install the Hub on this computer (Mac or Linux). Run it from anywhere: ./setup/install.sh [--dry-run]
# --dry-run prints every step and changes nothing.
set -euo pipefail

DRY=0
case "${1:-}" in
  --dry-run) DRY=1 ;;
  "") ;;
  *) echo "Usage: install.sh [--dry-run]"; exit 2 ;;
esac

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)
MIN_NODE=24 # the same number as MIN_NODE in src/doctor.ts
OS=$(uname -s)

say() { printf '\n== %s\n' "$1"; }
run() { if [ "$DRY" = 1 ]; then printf 'would run: %s\n' "$*"; else "$@"; fi; }
write() { # write <file> <content>
  if [ "$DRY" = 1 ]; then printf 'would write: %s\n%s\n' "$1" "$2"; else mkdir -p "$(dirname "$1")"; printf '%s\n' "$2" >"$1"; fi
}
node_ok() { command -v node >/dev/null && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge "$MIN_NODE" ]; }

say "Node $MIN_NODE or newer"
if node_ok; then
  echo "found $(node --version)"
else
  if [ "$OS" = Darwin ]; then CMD="brew install node"
  else CMD="curl -fsSL https://deb.nodesource.com/setup_$MIN_NODE.x | sudo -E DEBIAN_FRONTEND=noninteractive bash - && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y nodejs"; fi
  if [ "$DRY" = 1 ]; then echo "would run: $CMD"; else echo "installing: $CMD"; bash -c "$CMD" || true; fi
  if [ "$DRY" != 1 ] && ! node_ok; then
    printf 'Node could not be installed from here. Run this yourself, then run the installer again:\n  %s\n' "$CMD"
    exit 1
  fi
fi

say "Claude Code"
CLAUDE_CMD="curl -fsSL https://claude.ai/install.sh | bash"
if [ "$DRY" = 1 ]; then
  echo "would run: $CLAUDE_CMD"
elif command -v claude >/dev/null || [ -x "$HOME/.local/bin/claude" ]; then
  echo "found claude"
else
  echo "installing: $CLAUDE_CMD"
  bash -c "$CLAUDE_CMD" || true
  command -v claude >/dev/null || [ -x "$HOME/.local/bin/claude" ] || printf 'Claude Code could not be installed from here. Run this yourself:\n  %s\n' "$CLAUDE_CMD"
fi
USER_PATH=$PATH # the PATH the user started with
export PATH="$HOME/.local/bin:$PATH" # the Claude installer puts it here; the service below copies this PATH

say "Packages and the screen page"
run npm ci --no-audit --no-fund --prefix "$ROOT"
run npm ci --no-audit --no-fund --prefix "$ROOT/web"
run npm run build --prefix "$ROOT/web"

say "Settings file"
if [ -e "$ROOT/.env" ]; then
  echo "found $ROOT/.env (kept as it is)"
elif [ "$DRY" = 1 ]; then
  echo "would write: $ROOT/.env (HUB_FEATURES=none only, every optional feature off, mode 600)"
else
  (umask 077 && echo "HUB_FEATURES=none" >"$ROOT/.env") && chmod 600 "$ROOT/.env"
fi

say "The hub command"
HUB=hub
LAUNCHER="$HOME/.local/bin/hub"
MARK='# brixo-hub-launcher'
CODE=$(printf '#!/usr/bin/env bash\n%s\nexec %q %q "$@"' "$MARK" "$ROOT/node_modules/.bin/tsx" "$ROOT/src/cli.ts")
ours() { # ours <file>: our launcher, or the link an older install made with npm
  grep -qF "$MARK" "$1" 2>/dev/null && return 0
  case "$(node -e 'process.stdout.write(require("fs").realpathSync(process.argv[1]))' "$1" 2>/dev/null)" in "$ROOT"/*) return 0 ;; esac
  return 1
}
# Is ~/.local/bin in the PATH the user started with, and does another "hub" come before it?
IN_PATH=0; OTHER=0; SHADOWED=0
IFS=: read -ra DIRS <<<"$USER_PATH"
for d in "${DIRS[@]}"; do
  if [ "${d%/}" = "$HOME/.local/bin" ]; then IN_PATH=1; SHADOWED=$OTHER; break; fi
  if [ -x "$d/hub" ] && ! ours "$d/hub"; then OTHER=1; fi
done
# shellcheck disable=SC2088 # printed for the user to type, never run here
[ "$IN_PATH" = 1 ] || HUB='~/.local/bin/hub' # this window does not have it on PATH yet
if [ "$DRY" = 1 ]; then
  printf 'would write: %s\n%s\n' "$LAUNCHER" "$CODE"
elif { [ -e "$LAUNCHER" ] || [ -L "$LAUNCHER" ]; } && ! ours "$LAUNCHER"; then # another "hub" (GitHub's) may own the name
  HUB="cd $(printf %q "$ROOT") && npx hub"
  printf 'The "hub" command could not be added to your PATH. Use this instead:\n  %s <command>\n' "$HUB"
# rm first: never write through an old link
elif ! { mkdir -p "$HOME/.local/bin" && rm -f "$LAUNCHER" && printf '%s\n' "$CODE" >"$LAUNCHER" && chmod 755 "$LAUNCHER"; }; then
  HUB="cd $(printf %q "$ROOT") && npx hub"
  printf 'The "hub" command could not be written. Use this instead:\n  %s <command>\n' "$HUB"
else
  if [ "$SHADOWED" = 1 ]; then
    # shellcheck disable=SC2088 # printed for the user to type, never run here
    HUB='~/.local/bin/hub'
    printf 'Another "hub" command comes first in your PATH. Use this instead:\n  %s <command>\n' "$HUB"
  fi
fi
if [ "$IN_PATH" = 0 ]; then
  # shellcheck disable=SC2016 # $HOME and $PATH are written to the file unexpanded
  LINE='export PATH="$HOME/.local/bin:$PATH"'
  case "${SHELL:-}" in
    *zsh) RC="$HOME/.zshrc" ;;
    *fish)
      RC="$HOME/.config/fish/conf.d/brixo.fish"
      # shellcheck disable=SC2016
      LINE='fish_add_path "$HOME/.local/bin"' ;;
    *)
      if [ "$OS" != Darwin ]; then RC="$HOME/.bashrc"
      else # a login bash reads only the first of these that exists
        RC="$HOME/.bash_profile"
        for f in .bash_profile .bash_login .profile; do
          if [ -e "$HOME/$f" ]; then RC="$HOME/$f"; break; fi
        done
      fi ;;
  esac
  if [ "$DRY" = 1 ]; then
    echo "would add ~/.local/bin to PATH in $RC"
  elif ! grep -qF '# brixo-path' "$RC" 2>/dev/null; then
    if ! { mkdir -p "$(dirname "$RC")" && printf '\n# brixo-path\n%s\n' "$LINE" >>"$RC"; }; then
      printf 'Could not write %s. Add this line to it yourself:\n  %s\n' "$RC" "$LINE"
    fi
  fi
fi

say "Tailscale (lets your phone reach this computer privately)"
PHONE_GAP='' # what is left for the phone, repeated at the end
if [ "$DRY" = 1 ]; then
  echo "would run: hub serve (sets up 'tailscale serve' on a free HTTPS port, or prints the fix)"
else
  if SERVE=$(cd "$ROOT" && HUB_INSTALLING=1 ./node_modules/.bin/tsx src/cli.ts serve); then
    SERVE=${SERVE//run: hub /run: "$HUB" } # quoted: an & in $HUB would stand for the match
    printf '%s\n' "$SERVE"
    # "Then run:" is the last line of hub serve's answer when the phone cannot reach the Hub (src/tailscaleState.ts)
    case "$SERVE" in *"Then run: "*) PHONE_GAP=$SERVE ;; esac
  else
    PHONE_GAP="Tailscale check did not run. Run: $HUB doctor"
    echo "$PHONE_GAP"
  fi
fi

say "Start the Hub at login"
UNREACHED=0
run mkdir -p -m 700 "$ROOT/data" # private from the start: the hub command's socket and the pairing code live here
SERVICE_AT_LOGIN=1
# The start command for a computer with no user services. src/configKeys.ts manualStart() prints the same one (a test compares them).
# shellcheck disable=SC2016 # the $HOME and $PATH are meant to reach the screen unexpanded
MANUAL=$(printf 'cd %q && PATH="$HOME/.local/bin:$PATH" HUB_SETUP=1 npm start' "$ROOT")
TSX="$ROOT/node_modules/.bin/tsx"
if [ "$OS" = Darwin ]; then
  PLIST="$HOME/Library/LaunchAgents/app.brixo.hub.plist"
  xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g'; }
  write "$PLIST" "<?xml version=\"1.0\" encoding=\"UTF-8\"?>
<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">
<plist version=\"1.0\"><dict>
  <key>Label</key><string>app.brixo.hub</string>
  <key>ProgramArguments</key><array><string>$(xml "$TSX")</string><string>--env-file=.env</string><string>src/server.ts</string></array>
  <key>WorkingDirectory</key><string>$(xml "$ROOT")</string>
  <key>EnvironmentVariables</key><dict>
    <key>PATH</key><string>$(xml "$PATH")</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$(xml "$ROOT/data/hub.log")</string>
  <key>StandardErrorPath</key><string>$(xml "$ROOT/data/hub.log")</string>
</dict></plist>"
  [ "$DRY" = 1 ] || launchctl bootout "gui/$(id -u)/app.brixo.hub" 2>/dev/null || true
  run launchctl bootstrap "gui/$(id -u)" "$PLIST" || run launchctl kickstart -k "gui/$(id -u)/app.brixo.hub" # a rerun: bootout may not have finished
else
  UNIT="$HOME/.config/systemd/user/brixo.service"
  UNIT_TEXT="[Unit]
Description=Hub
After=network-online.target

[Service]
WorkingDirectory=$ROOT
Environment=\"HUB_SETUP=1\"
Environment=\"PATH=$PATH\"
ExecStart=\"$TSX\" --env-file=.env src/server.ts
Restart=on-failure

[Install]
WantedBy=default.target"
  # Ask first: a service file that nothing runs would make hub doctor and the restart line name a service.
  if [ "$DRY" = 1 ] || { command -v systemctl >/dev/null && systemctl --user daemon-reload; }; then
    write "$UNIT" "$UNIT_TEXT"
    [ "$DRY" = 1 ] || systemctl --user daemon-reload # read the new file
    run systemctl --user enable brixo
    run systemctl --user restart brixo
  elif grep -qxF "WorkingDirectory=$ROOT" "$UNIT" 2>/dev/null; then # ours: this shell (su, cron) may only lack the way to reach it
    UNREACHED=1
  else
    SERVICE_AT_LOGIN=0
    printf 'This system has no user services. Keep this running yourself:\n  %s\n' "$MANUAL"
  fi
fi

say "Installed"
# What is still to do, from checks. The keys line is always last.
if [ "$DRY" = 1 ]; then
  echo "would check: Tailscale, Claude Code, the service"
else
  if [ -n "$PHONE_GAP" ]; then printf '%s\n' "$PHONE_GAP"; fi
  if ! command -v claude >/dev/null; then
    echo "Claude Code: not installed. Run: $CLAUDE_CMD"
  elif ! grep -qE '^[[:space:]]*(export[[:space:]]+)?ANTHROPIC_API_KEY[[:space:]]*=[[:space:]]*[^[:space:]]' "$ROOT/.env" 2>/dev/null; then
    SIGNED=2 # unknown: the subcommand is not there, or gave no answer in 10 seconds
    if command -v timeout >/dev/null; then SIGNED=0; timeout 10 claude auth status >/dev/null 2>&1 </dev/null || SIGNED=$?; fi
    if [ "$SIGNED" = 1 ]; then echo "Claude Code: not signed in. Run claude once and sign in."
    elif [ "$SIGNED" != 0 ]; then echo "Run claude once and sign in, if you have not."; fi
  fi
  if [ "$OS" = Darwin ]; then
    launchctl print "gui/$(id -u)/app.brixo.hub" >/dev/null 2>&1 || echo "The Hub is not running. Start it by hand: $MANUAL"
  elif [ "$SERVICE_AT_LOGIN" = 0 ]; then
    echo "Start the Hub by hand: $MANUAL"
  elif [ "$UNREACHED" = 1 ]; then
    echo "This window cannot reach the Hub's service, so it still runs the old version. Log in as usual, then run: systemctl --user restart brixo"
  elif ! systemctl --user is-active brixo >/dev/null 2>&1; then
    echo "The Hub is not running. Run: systemctl --user restart brixo"
  fi
fi
REPO=$(dirname "$ROOT")
cat <<END
Your keys and extras: open this folder in your AI and say set up my Brixo

1. Close this window and open a new Terminal.
2. Paste: cd $(printf %q "$REPO") && claude
3. Type: set up my Brixo

To add keys or extras another day, open Claude the same way (cd $(printf %q "$REPO") && claude) and type: continue setting up my Brixo.
END
if [ "$OS" = Darwin ]; then
  echo "run: $HUB pair"
else
  echo "Setup page (on this computer only): http://127.0.0.1:${HUB_SETUP_PORT:-8791}/setup"
fi
if [ "$SERVICE_AT_LOGIN" = 1 ]; then
  echo "The Hub needs this computer awake and logged in. The service starts at login."
else
  echo "Keep the Hub terminal running while you use Brixo."
fi
