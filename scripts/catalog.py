#!/usr/bin/env python3
"""Maintain the community catalog in catalog/.

    python3 scripts/catalog.py build              regenerate index.json and games/
    python3 scripts/catalog.py check              validate only; exit 1 on problems
    python3 scripts/catalog.py add < submission   store a share code / JSON from stdin

`add` reads an issue body (or any text holding a GP1. code) and writes one
file under catalog/profiles/<appid>/; run `build` afterwards.
"""

import os
import shutil
import sys
import tempfile
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "py_modules"))

# The modules only need decky for logging and the settings folder.
stub = types.ModuleType("decky")
stub.logger = types.SimpleNamespace(info=print, warning=print, error=print)
stub.DECKY_PLUGIN_SETTINGS_DIR = tempfile.gettempdir()
sys.modules.setdefault("decky", stub)

from game_profiles import catalog, share  # noqa: E402

CATALOG = ROOT / "catalog"


def main(argv):
    command = argv[1] if len(argv) > 1 else ""
    if command == "build":
        problems = catalog.build(str(CATALOG))
        for problem in problems:
            print(f"warning: {problem}", file=sys.stderr)
        print(f"catalog built in {CATALOG}")
        return 0
    if command == "check":
        scratch = tempfile.mkdtemp(prefix="catalog-check-")
        try:
            shutil.copytree(CATALOG / "profiles", Path(scratch) / "profiles", dirs_exist_ok=True)
            problems = catalog.build(scratch)
        finally:
            shutil.rmtree(scratch, ignore_errors=True)
        for problem in problems:
            print(f"error: {problem}", file=sys.stderr)
        return 1 if problems else 0
    if command == "add":
        try:
            path = catalog.add_submission(sys.stdin.read(), str(CATALOG))
        except share.ShareError as error:
            print(f"error: {error}", file=sys.stderr)
            return 1
        print(os.path.relpath(path, ROOT))
        return 0
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
