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
  else CMD="curl -fsSL https://deb.nodesource.com/setup_$MIN_NODE.x | sudo -E bash - && sudo apt-get install -y nodejs"; fi
  echo "installing: $CMD"
  [ "$DRY" = 1 ] || bash -c "$CMD" || true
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
export PATH="$HOME/.local/bin:$PATH" # the Claude installer puts it here; the service below copies this PATH

say "Packages and the screen page"
run npm ci --prefix "$ROOT"
run npm ci --prefix "$ROOT/web"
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
if [ "$DRY" = 1 ]; then
  echo "would run: npm link (in $ROOT)"
elif ! (cd "$ROOT" && npm link) || ! hub help 2>/dev/null | grep -q "talk to the Hub"; then # another "hub" (GitHub's) may own the name
  HUB="cd $ROOT && npx hub"
  printf 'The "hub" command could not be added to your PATH. Use this instead:\n  %s <command>\n' "$HUB"
fi

say "Tailscale (lets your phone reach this computer privately)"
if [ "$DRY" = 1 ]; then
  echo "would run: hub serve (sets up 'tailscale serve' on a free HTTPS port, or prints the fix)"
else
  (cd "$ROOT" && HUB_INSTALLING=1 ./node_modules/.bin/tsx src/cli.ts serve) || echo "Tailscale check did not run. Run: $HUB doctor"
fi

say "Start the Hub at login"
run mkdir -p -m 700 "$ROOT/data" # private from the start: the hub command's socket and the pairing code live here
SERVICE_AT_LOGIN=1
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
  write "$UNIT" "[Unit]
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
  if [ "$DRY" = 1 ] || systemctl --user daemon-reload; then
    run systemctl --user enable brixo
    run systemctl --user restart brixo
  else
    SERVICE_AT_LOGIN=0
    # shellcheck disable=SC2016 # the $HOME and $PATH are meant to reach the screen unexpanded
    printf 'This system has no user services. Keep this running yourself:\n  cd %q && PATH="$HOME/.local/bin:$PATH" HUB_SETUP=1 npm start\n' "$ROOT"
  fi
fi

say "Done"
cat <<END
next: open this folder in your AI and say *set up my Brixo*
END
if [ "$OS" = Darwin ]; then
  echo "run: hub pair"
else
  echo "Setup page (on this computer only): http://127.0.0.1:${HUB_SETUP_PORT:-8791}/setup"
fi
if [ "$SERVICE_AT_LOGIN" = 1 ]; then
  echo "The Hub needs this computer awake and logged in. The service starts at login."
else
  echo "Keep the Hub terminal running while you use Brixo."
fi
