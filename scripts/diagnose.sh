#!/usr/bin/env bash
# Run ON the device (SSH in first). Prints what the plugin can currently see.
#
#   ssh deck@steamdeck.local 'bash -s' < scripts/diagnose.sh
set -uo pipefail

PLUGIN_DIR="${PLUGIN_DIR:-$HOME/homebrew/plugins/decky-game-profiles}"

echo "== plugin folders =="
ls -1 "$HOME/homebrew/plugins" 2>/dev/null
echo "settings:"
ls -1 "$HOME/homebrew/settings" 2>/dev/null

echo
echo "== how Decky will load the bundle =="
echo "plugin dir: $PLUGIN_DIR"
python3 - "$PLUGIN_DIR" <<'PY'
import json
import os
import sys

path = os.path.join(sys.argv[1], "package.json")
if not os.path.isfile(path):
    print("package.json MISSING -> decky uses eval() (legacy), an ESM bundle fails")
    raise SystemExit(0)
data = json.load(open(path, encoding="utf-8"))
kind = data.get("type")
version = data.get("version")
if kind == "module":
    print(f"ESMODULE_V1 (import), version {version}")
else:
    print(f"LEGACY_EVAL_IIFE (type={kind!r}) -> ESM bundles break with Unexpected token 'export'")
PY


echo
echo "== power supplies (AC detection) =="
for dir in /sys/class/power_supply/*; do
  name="$(basename "$dir")"
  type="$(cat "$dir/type" 2>/dev/null)"
  online="$(cat "$dir/online" 2>/dev/null)"
  status="$(cat "$dir/status" 2>/dev/null)"
  printf '%-16s type=%-10s online=%-2s status=%s\n' "$name" "$type" "$online" "$status"
done

echo
echo "== displays (dock detection) =="
for card in /sys/class/drm/card*-*; do
  connector="$(basename "$card")"
  printf '%-28s connected=%s\n' "$connector" "$(cat "$card/status" 2>/dev/null)"
done

echo
echo "== device / TDP limits =="
cat /sys/class/dmi/id/product_name 2>/dev/null

echo
echo "== gamescope X servers and FSR atoms =="
PLUGIN_DIR="${PLUGIN_DIR:-$HOME/homebrew/plugins/decky-game-profiles}"
echo "plugin dir: $PLUGIN_DIR"
python3 - "$PLUGIN_DIR" <<'PY'
import sys
sys.path.insert(0, sys.argv[1] + "/py_modules")
from game_profiles import fsr, limits

print("device:", limits.device_name() or "(unknown)", limits.tdp_limits())
displays = fsr.gamescope_displays()
if not displays:
    print("no gamescope Xwayland session found")
for state in fsr.read_fsr_state():
    print(state)
PY

echo
echo "== lsfg-vk config =="
cat "$HOME/.config/lsfg-vk/conf.toml" 2>/dev/null || echo "(no ~/.config/lsfg-vk/conf.toml)"

echo
echo "== SimpleDeckyTDP settings (needs read permission) =="
ls -1 "$HOME/homebrew/settings" 2>/dev/null | grep -i tdp || echo "(no SimpleDeckyTDP settings dir; try with sudo)"

echo
echo "== plugin logs (last 40 lines) =="
journalctl -b0 -u plugin_loader.service --no-pager 2>/dev/null | tail -40 || \
  journalctl -b0 -u decky-loader.service --no-pager 2>/dev/null | tail -40
