"""Control SteamOS/gamescope's FSR scaling filter through X properties.

Gamescope exposes the Quick Access Menu's "Scaling Filter" as X11 atoms on the
root window of each Xwayland display. Writing them is the same mechanism used
by established Decky plugins such as Sharp Filter Selector.

Session discovery is done in three ways, because reading another process's
environment is not always permitted:

1. ``/proc/<pid>/cmdline`` of Xwayland: world readable and contains both the
   display (``:0``) and ``-auth <file>``.
2. ``/proc/<pid>/environ`` of the gamescope session, when accessible.
3. ``/tmp/.X11-unix/X*`` sockets plus any X authority file we can guess.

Each candidate is probed with ``xprop`` and the first one that answers is used.
"""

import glob
import os
import re
import shutil
import subprocess
from pathlib import Path

DISPLAY_RE = re.compile(r"^:[0-9]+(?:\.[0-9]+)?$")
XPROP = "/usr/bin/xprop" if os.path.exists("/usr/bin/xprop") else (shutil.which("xprop") or "xprop")

FILTER_PROPERTY = "GAMESCOPE_NEW_SCALING_FILTER"
LEGACY_FILTER_PROPERTY = "GAMESCOPE_SHARP_FILTER"
SHARPNESS_PROPERTY = "GAMESCOPE_FSR_SHARPNESS"
GENERIC_SHARPNESS_PROPERTY = "GAMESCOPE_SHARPNESS"

FILTER_LINEAR = 0
FILTER_FSR = 2

CONNECT_ERRORS = ("cannot open display", "authorization required", "unable to open x display")


def _read_pid_dirs():
    try:
        return [entry for entry in Path("/proc").iterdir() if entry.name.isdigit()]
    except OSError:
        return []


def _read_bytes(path):
    try:
        return path.read_bytes()
    except (FileNotFoundError, PermissionError, ProcessLookupError, OSError):
        return b""


def _decode_arguments(raw):
    return [entry.decode("utf-8", "ignore") for entry in raw.split(b"\0") if entry]


def _parse_environment(raw):
    environment = {}
    for entry in raw.split(b"\0"):
        if b"=" not in entry:
            continue
        key, value = entry.split(b"=", 1)
        environment[key.decode("ascii", "ignore")] = value.decode("utf-8", "ignore")
    return environment


def _owner(path):
    try:
        stat = path.stat()
        return stat.st_uid, stat.st_gid
    except OSError:
        return None


def _display_and_auth(arguments):
    """Pull the display and the -auth file out of an Xwayland command line."""
    display = None
    authority = None
    for index, argument in enumerate(arguments):
        if display is None and DISPLAY_RE.fullmatch(argument):
            display = argument
        if argument == "-auth" and index + 1 < len(arguments):
            authority = arguments[index + 1]
        if argument.startswith("-auth="):
            authority = argument.split("=", 1)[1]
    return display, authority


def _from_cmdlines():
    """Xwayland command lines are readable without ptrace privileges."""
    found = {}
    for entry in _read_pid_dirs():
        arguments = _decode_arguments(_read_bytes(entry / "cmdline"))
        if not arguments:
            continue
        executable = os.path.basename(arguments[0]).lower()
        if not executable.startswith("xwayland"):
            continue
        display, authority = _display_and_auth(arguments)
        owner = _owner(entry)
        if not display or not owner:
            continue
        environment = {"DISPLAY": display}
        if authority:
            environment["XAUTHORITY"] = authority
        found.setdefault(display, (owner[0], owner[1], environment))
    return found


def _from_environ():
    """The gamescope session's own environment, when we are allowed to read it."""
    found = {}
    for entry in _read_pid_dirs():
        environment = _parse_environment(_read_bytes(entry / "environ"))
        if not environment:
            continue
        desktop = environment.get("XDG_CURRENT_DESKTOP", "").lower()
        if "gamescope" not in desktop and not environment.get("GAMESCOPE_WAYLAND_DISPLAY"):
            continue
        display = environment.get("DISPLAY", "")
        if not DISPLAY_RE.fullmatch(display):
            continue
        owner = _owner(entry)
        if not owner:
            continue
        found.setdefault(
            display,
            (owner[0], owner[1], {"DISPLAY": display, **({"XAUTHORITY": environment["XAUTHORITY"]} if environment.get("XAUTHORITY") else {})}),
        )
    return found


def _socket_displays():
    displays = []
    for path in glob.glob("/tmp/.X11-unix/X*"):
        display = ":" + os.path.basename(path)[1:]
        if DISPLAY_RE.fullmatch(display):
            displays.append(display)
    return sorted(displays, key=lambda value: int(value[1:].split(".", 1)[0]))


def _guessed_authorities():
    candidates = []
    home = os.path.expanduser("~")
    candidates.append(os.path.join(home, ".Xauthority"))
    runtime = os.environ.get("XDG_RUNTIME_DIR") or f"/run/user/{os.getuid()}"
    candidates.extend(sorted(glob.glob(os.path.join(runtime, "*auth*"))))
    candidates.extend(sorted(glob.glob("/tmp/xauth_*"), key=os.path.getmtime, reverse=True))
    return [path for path in candidates if os.path.isfile(path)]


def candidate_sessions():
    """Return [(display, uid, gid, environment)] worth trying, best first."""
    merged = {}
    merged.update(_from_environ())
    merged.update(_from_cmdlines())

    sessions = [
        (display, uid, gid, environment)
        for display, (uid, gid, environment) in sorted(
            merged.items(), key=lambda item: int(item[0][1:].split(".", 1)[0])
        )
    ]

    known = {display for display, _, _, _ in sessions}
    for display in _socket_displays():
        if display in known:
            continue
        sessions.append((display, os.getuid(), os.getgid(), {"DISPLAY": display}))
        for authority in _guessed_authorities():
            sessions.append((display, os.getuid(), os.getgid(), {"DISPLAY": display, "XAUTHORITY": authority}))
    return sessions


def gamescope_displays():
    """Backwards-compatible helper: sessions that actually answer xprop."""
    working = []
    for display, uid, gid, environment in candidate_sessions():
        ok, _error = read_property(display, uid, gid, environment, FILTER_PROPERTY)
        if ok:
            working.append((display, uid, gid, environment))
    return working


def _xenv(environment):
    result = {"DISPLAY": environment.get("DISPLAY", "")}
    if environment.get("XAUTHORITY"):
        result["XAUTHORITY"] = environment["XAUTHORITY"]
    return result


def _drop_privileges(uid, gid):
    def drop():
        if os.geteuid() == 0:
            os.setgroups([])
            os.setgid(gid)
            os.setuid(uid)
    return drop


def _xprop(display, uid, gid, environment, arguments):
    try:
        completed = subprocess.run(
            [XPROP, "-display", display, "-root", *arguments],
            check=False,
            capture_output=True,
            text=True,
            timeout=3,
            env=_xenv(environment),
            preexec_fn=_drop_privileges(uid, gid),
        )
    except (FileNotFoundError, subprocess.TimeoutExpired, OSError) as error:
        return False, str(error)
    message = (completed.stderr or completed.stdout).strip()
    if completed.returncode != 0:
        return False, message
    return True, message


def write_property(display, uid, gid, environment, name, value):
    return _xprop(
        display, uid, gid, environment,
        ["-f", name, "32c", "-set", name, str(value)],
    )


def read_property(display, uid, gid, environment, name):
    ok, output = _xprop(display, uid, gid, environment, [name])
    if not ok:
        return None, output
    match = re.search(r"=\s*(-?\d+)\s*$", output)
    return (int(match.group(1)) if match else None), output


def _usable(error):
    """A missing atom is fine; an unreachable display is not."""
    return not any(marker in error.lower() for marker in CONNECT_ERRORS)


def apply_fsr(settings):
    """Apply the FSR filter. `settings` = {'enabled': bool, 'sharpness': 0..5}."""
    enabled = bool(settings.get("enabled", False))
    sharpness = max(0, min(5, int(settings.get("sharpness", 2))))

    sessions = candidate_sessions()
    if not sessions:
        return {"ok": False, "error": "No X display found", "candidates": []}

    applied = []
    errors = []
    for display, uid, gid, environment in sessions:
        probe, error = read_property(display, uid, gid, environment, FILTER_PROPERTY)
        if not _usable(error):
            errors.append(f"{display}: {error or 'unreachable'}")
            continue

        properties = [(FILTER_PROPERTY, FILTER_FSR if enabled else FILTER_LINEAR)]
        if enabled:
            # Gamescope's sharpness is inverted: level 0 -> 20, level 5 -> 0.
            raw = 20 - sharpness * 4
            properties.extend([
                (SHARPNESS_PROPERTY, raw),
                (GENERIC_SHARPNESS_PROPERTY, raw),
                (LEGACY_FILTER_PROPERTY, 0),
            ])
        display_errors = []
        for name, value in properties:
            ok, write_error = write_property(display, uid, gid, environment, name, value)
            if not ok:
                display_errors.append(f"{name}: {write_error}")
        if display_errors:
            errors.append(f"{display}: " + "; ".join(display_errors))
        else:
            applied.append(display)
            break  # one gamescope session per display; the first reachable one wins

    return {
        "ok": bool(applied),
        "enabled": enabled,
        "sharpness": sharpness,
        "applied": applied,
        "errors": errors,
        "candidates": [display for display, _, _, _ in sessions],
    }


def read_fsr_state():
    state = []
    seen = set()
    for display, uid, gid, environment in candidate_sessions():
        if display in seen:
            continue
        seen.add(display)
        value, error = read_property(display, uid, gid, environment, FILTER_PROPERTY)
        state.append({"display": display, "filter": value, "reachable": _usable(error), "error": error or None})
    return state


def probe():
    """Diagnostic helper: what would we try, and does each attempt work?"""
    return read_fsr_state()
