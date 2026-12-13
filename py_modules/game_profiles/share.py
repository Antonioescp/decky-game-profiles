"""Shared profiles: a portable description of one profile and how it did.

A share holds the profile's settings plus context for whoever receives it:
the game it was tuned for, the device it was tested on, and the battery draw
and frame rate measured with it. Nothing personal goes in: no profile ids, user names,
paths or serial numbers.

Two forms, same content:
- JSON (files in ~/game-profiles and the community catalog), readable.
- A share code, "GP1." + base64url(zlib(JSON)), short enough for a chat.

Everything that comes from outside goes through normalize_share(), which
rebuilds the share from known fields with the same bounds as store.py.
"""

import base64
import json
import os
import re
import unicodedata
import zlib

import decky

from . import limits, store

FORMAT = 1
PREFIX = "GP1."
CODE_PATTERN = re.compile(r"GP1\.[A-Za-z0-9_-]+")
MAX_CODE_CHARS = 8000
MAX_JSON_BYTES = 16 * 1024
MAX_FILE_BYTES = 64 * 1024
MAX_FILES = 100
MAX_NAME = 60
MAX_GAME_NAME = 80
MAX_NOTES = 280
MAX_DEVICE = 60
# Below this the average is noise; the UI still flags short measurements.
MIN_BATTERY_SECONDS = 60
SHARE_DIR_NAME = "game-profiles"

# DMI product names that are codes rather than names.
DEVICE_NAMES = (
    ("Jupiter", "Steam Deck LCD"),
    ("Galileo", "Steam Deck OLED"),
    ("RC72L", "ROG Ally X"),
    ("RC71L", "ROG Ally"),
    ("83E1", "Legion Go"),
    ("83L3", "Legion Go S"),
    ("83N6", "Legion Go S"),
    ("83Q2", "Legion Go S"),
    ("83Q3", "Legion Go S"),
)


class ShareError(ValueError):
    """The share could not be read; the message is for the user."""


# ---- helpers ------------------------------------------------------------------


def _text(value, limit):
    if not isinstance(value, (str, int, float)) or isinstance(value, bool):
        return ""
    # Control characters have no place in a name and could break layouts.
    text = re.sub(r"[\x00-\x1f\x7f]+", " ", str(value)).strip()
    return text[:limit]


def _number(value, low, high):
    if isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number or number < low or number > high:  # NaN or out of range
        return None
    return number


def device_label(model):
    """Readable name for a DMI product name ("RC71L_RC71L" -> "ROG Ally")."""
    model = _text(model, MAX_DEVICE)
    for code, name in DEVICE_NAMES:
        if code in model:
            return name
    # Some firmwares repeat the name: "Foo_Foo" -> "Foo".
    parts = model.split("_")
    if len(parts) == 2 and parts[0] == parts[1]:
        return parts[0]
    return model


def current_device():
    model = limits.device_name()
    firmware = limits.firmware_limits()
    return {
        "model": _text(model, MAX_DEVICE),
        "name": device_label(model),
        "firmware": list(firmware) if firmware else None,
    }


def battery_estimate(entries, full_wh):
    """Average draw over battery-source entries, or None with too little data."""
    seconds = sum(float(entry.get("seconds") or 0) for entry in entries)
    energy = sum(float(entry.get("energyWh") or 0) for entry in entries)
    if seconds < MIN_BATTERY_SECONDS or energy <= 0:
        return None
    out = {"watts": round(energy * 3600 / seconds, 2), "minutes": int(seconds // 60)}
    if full_wh:
        out["fullWh"] = round(float(full_wh), 1)
    return out


# ---- building -----------------------------------------------------------------


def _portable_profile(profile):
    """The profile's settings without what only makes sense on this device."""
    normalized = store.normalize_profile({**(profile or {}), "id": "shared"}) or {}
    out = {key: normalized[key] for key in ("name", "modes", "tdp", "resolution", "fsr", "lsfg")}
    out["name"] = _text(out["name"], MAX_NAME) or "Profile"
    if normalized.get("sdtdp"):
        out["sdtdp"] = normalized["sdtdp"]
    if normalized.get("gameSettings"):
        out["gameSettings"] = normalized["gameSettings"]
    if normalized.get("antiLag"):
        out["antiLag"] = True
    return out


def build_share(profile, game=None, device=None, battery=None, notes="", plugin=None, fps=None):
    raw = {
        "format": FORMAT,
        "profile": _portable_profile(profile),
        "game": game,
        "device": device,
        "battery": battery,
        "fps": fps,
        "notes": notes,
        "plugin": plugin,
    }
    return normalize_share(raw)


# ---- validation ---------------------------------------------------------------


def _normalize_game(raw):
    if not isinstance(raw, dict):
        return None
    appid = _text(raw.get("appid"), 20)
    if not appid.isdigit():
        return None
    return {"appid": appid, "name": _text(raw.get("name"), MAX_GAME_NAME) or appid}


def _normalize_device(raw):
    if not isinstance(raw, dict):
        return None
    model = _text(raw.get("model"), MAX_DEVICE)
    name = _text(raw.get("name"), MAX_DEVICE) or device_label(model)
    if not model and not name:
        return None
    out = {"model": model, "name": name, "firmware": None}
    firmware = raw.get("firmware")
    if isinstance(firmware, list) and len(firmware) == 2:
        low, high = (_number(value, 1, 200) for value in firmware)
        if low is not None and high is not None and low <= high:
            out["firmware"] = [int(low), int(high)]
    return out


def _normalize_battery(raw):
    if not isinstance(raw, dict):
        return None
    watts = _number(raw.get("watts"), 0.5, 200)
    minutes = _number(raw.get("minutes"), 1, 100000)
    if watts is None or minutes is None:
        return None
    out = {"watts": round(watts, 2), "minutes": int(minutes)}
    full = _number(raw.get("fullWh"), 1, 500)
    if full is not None:
        out["fullWh"] = round(full, 1)
    return out


def _normalize_fps(raw):
    if not isinstance(raw, dict):
        return None
    average = _number(raw.get("average"), 1, 1000)
    minutes = _number(raw.get("minutes"), 1, 100000)
    if average is None or minutes is None:
        return None
    out = {"average": round(average, 1), "minutes": int(minutes)}
    low = _number(raw.get("low"), 0, 1000)
    if low is not None and low <= average:
        out["low"] = round(low, 1)
    return out


def normalize_share(raw):
    """A clean share from untrusted input; raises ShareError when unusable."""
    if not isinstance(raw, dict):
        raise ShareError("This is not a shared profile.")
    version = raw.get("format")
    if not isinstance(version, int) or isinstance(version, bool):
        raise ShareError("This is not a shared profile.")
    if version > FORMAT:
        raise ShareError("Profile made with a newer version of the plugin: update it to import this one.")
    if not isinstance(raw.get("profile"), dict):
        raise ShareError("The shared profile has no settings.")
    plugin = _text(raw.get("plugin"), 20)
    return {
        "format": FORMAT,
        "profile": _portable_profile(raw["profile"]),
        "game": _normalize_game(raw.get("game")),
        "device": _normalize_device(raw.get("device")),
        "battery": _normalize_battery(raw.get("battery")),
        "fps": _normalize_fps(raw.get("fps")),
        "notes": _text(raw.get("notes"), MAX_NOTES),
        "plugin": plugin or None,
    }


# ---- codes --------------------------------------------------------------------


def encode(share):
    payload = json.dumps(normalize_share(share), separators=(",", ":"), ensure_ascii=False, sort_keys=True)
    packed = zlib.compress(payload.encode("utf-8"), 9)
    return PREFIX + base64.urlsafe_b64encode(packed).decode("ascii").rstrip("=")


def _decode_code(code):
    body = code[len(PREFIX):]
    # One stray character glued at the end cannot be base64; drop it. Longer
    # leftovers decode to bytes after the zlib stream, which are ignored.
    if len(body) % 4 == 1:
        body = body[:-1]
    if len(body) > MAX_CODE_CHARS:
        raise ShareError("The code is too long.")
    try:
        packed = base64.urlsafe_b64decode(body + "=" * (-len(body) % 4))
        inflater = zlib.decompressobj()
        payload = inflater.decompress(packed, MAX_JSON_BYTES)
        if inflater.unconsumed_tail:
            raise ShareError("The code is too long.")
        raw = json.loads(payload.decode("utf-8"))
    except ShareError:
        raise
    except Exception:
        raise ShareError("The code is incomplete or damaged.")
    return normalize_share(raw)


def decode(text):
    """The share in a code. The code may come with text around it.

    The code is read as written first; only if that fails are the lines
    joined, for a code a chat wrapped. Joining first would glue the next
    word onto the code.
    """
    if not isinstance(text, str) or len(text) > MAX_CODE_CHARS * 2:
        raise ShareError("The code is too long.")
    error = ShareError("No profile code found (it starts with GP1.).")
    joined = re.sub(r"\s*\n\s*", "", text)
    for candidate in dict.fromkeys((text, joined)):
        match = CODE_PATTERN.search(candidate)
        if not match:
            continue
        try:
            return _decode_code(match.group(0))
        except ShareError as problem:
            error = problem
    raise error


def parse_text(text):
    """A share from a code or from a JSON document (a file's content)."""
    if isinstance(text, str) and text.lstrip().startswith("{"):
        if len(text.encode("utf-8")) > MAX_FILE_BYTES:
            raise ShareError("The file is too large.")
        try:
            raw = json.loads(text)
        except ValueError:
            raise ShareError("The file is not valid JSON.")
        return normalize_share(raw)
    return decode(text)


# ---- files --------------------------------------------------------------------


def share_dir(home=None):
    home = home or getattr(decky, "DECKY_USER_HOME", None) or os.path.expanduser("~")
    return os.path.join(home, SHARE_DIR_NAME)


def slug(text):
    # "Battery" -> "bateria": drop accents before dropping everything else.
    plain = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii")
    value = re.sub(r"[^a-z0-9]+", "-", plain.lower()).strip("-")
    return value[:50] or "profile"


def save_file(share, directory):
    share = normalize_share(share)
    game = share["game"]["name"] if share["game"] else ""
    base = slug(f"{game} {share['profile']['name']}")
    os.makedirs(directory, exist_ok=True)
    path = os.path.join(directory, f"{base}.json")
    counter = 2
    while os.path.exists(path):
        path = os.path.join(directory, f"{base}-{counter}.json")
        counter += 1
    temporary = f"{path}.tmp"
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump(share, handle, indent=2, ensure_ascii=False)
    os.replace(temporary, path)
    return path


def list_files(directory):
    """[{file, share} or {file, error}] for the .json files in `directory`."""
    try:
        names = sorted(name for name in os.listdir(directory) if name.lower().endswith(".json"))
    except OSError:
        return []
    out = []
    for name in names[:MAX_FILES]:
        path = os.path.join(directory, name)
        try:
            if os.path.getsize(path) > MAX_FILE_BYTES:
                raise ShareError("The file is too large.")
            with open(path, "r", encoding="utf-8") as handle:
                out.append({"file": name, "share": parse_text(handle.read())})
        except ShareError as error:
            out.append({"file": name, "error": str(error)})
        except (OSError, UnicodeDecodeError):
            out.append({"file": name, "error": "Could not read the file."})
    return out
