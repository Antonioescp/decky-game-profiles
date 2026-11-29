#!/usr/bin/env bash
# Build a ZIP you can install on the device with Decky Loader -> Settings ->
# Developer -> "Install a plugin from a local ZIP file".
#
# Decky expects a single "<folder>/plugin.json" at depth 1 in the archive, so
# everything lives under one top-level directory.
set -euo pipefail
cd "$(dirname "$0")/.."

FOLDER="decky-game-profiles"
OUT="out"
STAGE="$OUT/$FOLDER"

pnpm run build >/dev/null

rm -rf "$STAGE"
mkdir -p "$STAGE"
# LICENSE must ship with the plugin (Decky store rule); README is recommended.
cp plugin.json main.py package.json LICENSE README.md "$STAGE/"
cp -r dist py_modules "$STAGE/"
find "$STAGE" -name '__pycache__' -type d -prune -exec rm -rf {} +

rm -f "$OUT/$FOLDER.zip"
python3 - "$OUT" "$FOLDER" <<'PY'
import pathlib
import sys
import zipfile

out, folder = sys.argv[1], sys.argv[2]
root = pathlib.Path(out, folder)
with zipfile.ZipFile(pathlib.Path(out, folder + ".zip"), "w", zipfile.ZIP_DEFLATED) as archive:
    for path in sorted(root.rglob("*")):
        if path.is_dir():
            continue
        archive.write(path, path.relative_to(pathlib.Path(out)))
PY
rm -rf "$STAGE"

echo "Created $OUT/$FOLDER.zip"
echo "Copy it to the device and install it from Decky Loader > Ajustes > Desarrollador."
