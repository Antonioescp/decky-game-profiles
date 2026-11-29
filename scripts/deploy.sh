#!/usr/bin/env bash
# Deploy straight to a device over SSH (no zip, no store).
#
#   ./scripts/deploy.sh deck@192.168.1.50
#   ./scripts/deploy.sh deck@steamdeck.local ~/homebrew/plugins
#
# Day-to-day deploys need no sudo: Decky chowns the plugin's own files to the
# user when it loads it. Only the plugin *directory* stays root-owned, so top
# level files (main.py, plugin.json) are written in place instead of replaced.
# Run once with --chown if the files are not user-writable yet.
set -euo pipefail
cd "$(dirname "$0")/.."

CHOWN_FIRST=0
if [ "${1:-}" = "--chown" ]; then
  CHOWN_FIRST=1
  shift
fi

HOST="${1:?usage: deploy.sh [--chown] user@host [plugin_root]}"
PLUGIN_ROOT="${2:-}"
FOLDER="decky-game-profiles"
STAGING="/tmp/$FOLDER-staging"

pnpm run build >/dev/null
find dist py_modules -name '__pycache__' -type d -prune -exec rm -rf {} + 2>/dev/null || true

# Everything is resolved on the remote side: the remote user is not
# necessarily the local one (e.g. local `jp` deploying to `deck`).
REMOTE_HOME="$(ssh "$HOST" 'echo "$HOME"')"
REMOTE_USER="$(ssh "$HOST" 'echo "$(whoami)"')"
[ -n "$REMOTE_USER" ] || { echo "could not determine the remote user" >&2; exit 1; }
[ -n "$PLUGIN_ROOT" ] || PLUGIN_ROOT="$REMOTE_HOME/homebrew/plugins"
DEST="$PLUGIN_ROOT/$FOLDER"

if [ "$CHOWN_FIRST" = "1" ]; then
  echo "One-time ownership fix (needs your sudo password)…"
  ssh -t "$HOST" "
    sudo mkdir -p '$DEST'
    sudo chown -R '$REMOTE_USER:$REMOTE_USER' '$DEST'
    sudo chmod -R u+rwX,go+rX '$DEST'
  "
fi

ssh "$HOST" "test -d '$DEST' || mkdir -p '$DEST'"

# Scoped --delete per directory: a shared --delete against $DEST would wipe
# plugin.json, which is not part of these sources.
ssh "$HOST" "mkdir -p '$DEST/dist' '$DEST/py_modules'"
rsync -az --no-perms --no-owner --no-group --delete dist/ "$HOST:$DEST/dist/"
rsync -az --no-perms --no-owner --no-group --delete py_modules/ "$HOST:$DEST/py_modules/"

# In place (--inplace): the containing directory is root-owned, so rsync cannot
# create a temp file next to it.
#
# package.json is NOT optional: decky-loader only loads a bundle with import()
# when the installed folder has a package.json with `"type": "module"`. Without
# it the loader eval()s the file as a classic script and an ESM bundle dies with
# "SyntaxError: Unexpected token 'export'".
rsync -a --inplace --no-perms --no-owner --no-group \
  main.py plugin.json package.json "$HOST:$DEST/" 2>/dev/null || {
  echo "Could not write top level files in $DEST (the folder is root-owned)." >&2
  echo "Run once with sudo: $0 --chown $HOST $PLUGIN_ROOT" >&2
  exit 1
}

ssh "$HOST" "find '$DEST' -name '__pycache__' -type d -prune -exec rm -rf {} + ; touch '$DEST/main.py'"

echo "Deployed to $DEST on $HOST (as $REMOTE_USER)"
echo "Decky reloads the plugin automatically when main.py or dist/index.js changes."
echo "Logs: ssh $HOST 'journalctl -b0 -u plugin_loader.service -f'"
