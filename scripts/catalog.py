#!/usr/bin/env python3
"""Maintain the community catalog in catalog/.

    python3 scripts/catalog.py build              regenerate index.json and games/
    python3 scripts/catalog.py check              validate only; exit 1 on problems
    python3 scripts/catalog.py add [--issue N] < submission
                                                   store a share code / JSON from stdin
    python3 scripts/catalog.py review --issue N [--account-days D] [--recent R] [--trusted]
                                                   automatic review; adds the profile when it passes
    python3 scripts/catalog.py remove --issue N    delete the profiles added from issue N
    python3 scripts/catalog.py votes < lines        write votes.json from "<issue> <count>" lines

`add` and `review` read an issue body (or any text holding a GP1. code).
`review` prints {"ok", "problems", "path"} as JSON. Run `build` afterwards.
"""

import argparse
import json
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
    options = argparse.ArgumentParser(prog="catalog.py " + command)
    options.add_argument("--issue", type=int)
    options.add_argument("--account-days", type=int)
    options.add_argument("--recent", type=int, default=0)
    options.add_argument("--trusted", action="store_true")
    args = options.parse_args(argv[2:])
    if command == "add":
        try:
            path = catalog.add_submission(sys.stdin.read(), str(CATALOG), args.issue)
        except share.ShareError as error:
            print(f"error: {error}", file=sys.stderr)
            return 1
        print(os.path.relpath(path, ROOT))
        return 0
    if command == "review":
        text = sys.stdin.read()
        try:
            item = share.parse_text(text)
        except share.ShareError as error:
            print(json.dumps({"ok": False, "problems": [str(error)], "path": None}, ensure_ascii=False))
            return 0
        problems = catalog.review(item, str(CATALOG), args.account_days, args.recent, args.trusted)
        path = None if problems else os.path.relpath(catalog.add_submission(text, str(CATALOG), args.issue), ROOT)
        print(json.dumps({"ok": not problems, "problems": problems, "path": path}, ensure_ascii=False))
        return 0
    if command == "votes":
        votes = catalog.write_votes(str(CATALOG), sys.stdin.read().splitlines())
        print(f"{len(votes)} issues with votes")
        return 0
    if command == "remove":
        if args.issue is None:
            print("error: --issue is required", file=sys.stderr)
            return 2
        for path in catalog.remove_submission(str(CATALOG), args.issue):
            print(os.path.relpath(path, ROOT))
        return 0
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
