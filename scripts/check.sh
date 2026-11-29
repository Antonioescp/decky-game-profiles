#!/usr/bin/env bash
# Local checks: types, frontend build, backend syntax and unit tests.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "==> tsc --noEmit"
pnpm exec tsc --noEmit

echo "==> pnpm run build"
pnpm run build >/dev/null

echo "==> python syntax"
python3 -m py_compile main.py py_modules/game_profiles/*.py

echo "==> python tests"
python3 -m unittest discover -s tests -v

echo "OK"
