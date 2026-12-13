"""Persistent profile/game configuration for Decky Game Profiles.

Everything is stored in a single JSON file under DECKY_PLUGIN_SETTINGS_DIR.
The helpers here do not assume a running Steam session, so they can also be
used from unit tests on a desktop machine.
"""

import copy
import json
import os
import re
import threading

import decky

VERSION = 1
MODES = ("battery", "ac", "docked")
LANGUAGES = ("es", "en")
RESOLUTIONS = ("Native", "1280x720", "1280x800", "1600x900", "1920x1080", "2560x1600")

DEFAULT_PROFILES = [
    {
        "id": "battery-endurance",
        "name": "Battery · Endurance",
        "modes": ["battery"],
        "tdp": 10,
        "resolution": "1280x720",
        "fsr": {"enabled": True, "sharpness": 2},
        "lsfg": {"enabled": True, "multiplier": 2, "flowScale": 0.8},
    },
    {
        "id": "battery-performance",
        "name": "Battery · Performance",
        "modes": ["battery"],
        "tdp": 17,
        "resolution": "1920x1080",
        "fsr": {"enabled": False, "sharpness": 2},
        "lsfg": {"enabled": True, "multiplier": 2, "flowScale": 0.8},
    },
    {
        "id": "ac-performance",
        "name": "Plugged in · Performance",
        "modes": ["ac"],
        "tdp": 30,
        "resolution": "1920x1080",
        "fsr": {"enabled": False, "sharpness": 2},
        "lsfg": {"enabled": True, "multiplier": 2, "flowScale": 0.8},
    },
    {
        "id": "docked-1080p",
        "name": "Dock · 1080p",
        "modes": ["docked"],
        "tdp": 30,
        "resolution": "1920x1080",
        "fsr": {"enabled": True, "sharpness": 2},
        "lsfg": {"enabled": True, "multiplier": 2, "flowScale": 0.8},
    },
]

DEFAULT_DATA = {
    "version": VERSION,
    "defaults": {
        "battery": "battery-endurance",
        "ac": "ac-performance",
        "docked": "docked-1080p",
    },
    "profiles": DEFAULT_PROFILES,
    "games": {},
    "settings": {"autoApply": True, "batteryLog": True, "viewMode": "basic", "sections": {}},
    "state": {"lastApplied": None, "lastResult": "Not applied yet"},
}

_lock = threading.Lock()


def settings_dir():
    directory = getattr(decky, "DECKY_PLUGIN_SETTINGS_DIR", None)
    if not directory:
        directory = os.path.join(getattr(decky, "DECKY_USER_HOME", os.path.expanduser("~")),
                                 ".config", "decky-game-profiles")
    return directory


def settings_path():
    return os.path.join(settings_dir(), "profiles.json")


def _clamp(value, low, high, fallback):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return fallback
    return min(high, max(low, number))


GPU_MODES = ("BATTERY", "BALANCE", "PERFORMANCE", "FIXED", "RANGE")
_POWER_VALUE_CHARS = set("abcdefghijklmnopqrstuvwxyz_")


def _power_value(value):
    """EPP / governor names are short lowercase identifiers from sysfs."""
    if isinstance(value, str) and 0 < len(value) <= 40 and set(value) <= _POWER_VALUE_CHARS:
        return value
    return None


def normalize_sdtdp(raw):
    """Advanced SimpleDeckyTDP options. Only keys the user set are kept:
    a missing key means "leave SimpleDeckyTDP's own value alone"."""
    if not isinstance(raw, dict):
        return {}
    out = {}
    mode = raw.get("gpuMode")
    if mode in GPU_MODES:
        out["gpuMode"] = mode
        if mode == "FIXED":
            out["gpuFixed"] = int(_clamp(raw.get("gpuFixed", 1600), 200, 4000, 1600))
        if mode == "RANGE":
            low = int(_clamp(raw.get("gpuMin", 800), 200, 4000, 800))
            high = int(_clamp(raw.get("gpuMax", 2000), 200, 4000, 2000))
            out["gpuMin"], out["gpuMax"] = min(low, high), max(low, high)
            if out["gpuMin"] == out["gpuMax"]:
                out["gpuMax"] = out["gpuMin"] + 100
    for key in ("cpuBoost", "smt"):
        if isinstance(raw.get(key), bool):
            out[key] = raw[key]
    for key in ("epp", "governor"):
        value = _power_value(raw.get(key))
        if value:
            out[key] = value
    return out


FPS_CAPS = (0, 30, 40, 45, 60)
PRESENT_MODES = ("fifo", "mailbox")
# Expert on/off options of decky-lsfg-vk (src/types.ts LSFG_FLAGS), workarounds included.
LSFG_FLAGS = (
    "hdrMode",
    "noFp16",
    "enableWsi",
    "wow64",
    "disableSteamDeckMode",
    "mangohudWorkaround",
    "disableVkbasalt",
    "forceVkbasalt",
    "enableZink",
)


def _normalize_lsfg(lsfg, multiplier, flow_scale):
    out = {
        "enabled": bool(lsfg.get("enabled", False)),
        "multiplier": multiplier,
        "flowScale": flow_scale,
    }
    # Expert options: kept only when set, so lsfg-vk keeps its own value.
    if isinstance(lsfg.get("performanceMode"), bool):
        out["performanceMode"] = lsfg["performanceMode"]
    if lsfg.get("fpsCap") in FPS_CAPS and not isinstance(lsfg.get("fpsCap"), bool):
        out["fpsCap"] = int(lsfg["fpsCap"])
    if lsfg.get("presentMode") in PRESENT_MODES:
        out["presentMode"] = lsfg["presentMode"]
    for key in LSFG_FLAGS:
        if isinstance(lsfg.get(key), bool):
            out[key] = lsfg[key]
    # lsfg-vk treats these two as exclusive: disabling vkBasalt wins.
    if out.get("disableVkbasalt") and out.get("forceVkbasalt"):
        del out["forceVkbasalt"]
    return out


# In-game settings: what the player set in the game's own menu with this
# profile. Notes only: nothing applies them. Every key is optional.
GAME_PRESETS = ("very_low", "low", "medium", "high", "ultra", "custom")
UPSCALERS = ("off", "fsr", "dlss", "xess", "other")
UPSCALER_MODES = ("ultra_performance", "performance", "balanced", "quality", "native")
MAX_GAME_NOTE = 60


def normalize_game_settings(raw):
    """Known keys with valid values only; None when nothing is set."""
    if not isinstance(raw, dict):
        return None
    out = {}
    if raw.get("preset") in GAME_PRESETS:
        out["preset"] = raw["preset"]
    if raw.get("upscaler") in UPSCALERS:
        out["upscaler"] = raw["upscaler"]
    # A mode only means something with an upscaler on.
    if raw.get("upscalerMode") in UPSCALER_MODES and out.get("upscaler") not in (None, "off"):
        out["upscalerMode"] = raw["upscalerMode"]
    if isinstance(raw.get("rayTracing"), bool):
        out["rayTracing"] = raw["rayTracing"]
    note = raw.get("other")
    if isinstance(note, str):
        note = re.sub(r"[\x00-\x1f\x7f]+", " ", note).strip()[:MAX_GAME_NOTE]
        if note:
            out["other"] = note
    return out or None


def normalize_profile(raw):
    """Return a safe, complete profile dict (never raises on bad input)."""
    if not isinstance(raw, dict):
        return None
    profile_id = str(raw.get("id") or "").strip()
    if not profile_id:
        return None

    modes = raw.get("modes")
    if not isinstance(modes, list) or not modes:
        modes = ["battery", "ac", "docked"]
    modes = [mode for mode in modes if mode in MODES] or ["battery"]

    fsr = raw.get("fsr") if isinstance(raw.get("fsr"), dict) else {}
    lsfg = raw.get("lsfg") if isinstance(raw.get("lsfg"), dict) else {}
    resolution = str(raw.get("resolution") or "Native")
    if resolution not in RESOLUTIONS:
        resolution = "Native"

    # Only a sanity bound: device limits are SimpleDeckyTDP's business.
    tdp = _clamp(raw.get("tdp", 15), 1, 65, 15)
    sharpness = int(_clamp(fsr.get("sharpness", 2), 0, 5, 2))
    multiplier = int(_clamp(lsfg.get("multiplier", 2), 2, 4, 2))
    flow_scale = round(_clamp(lsfg.get("flowScale", 0.8), 0.25, 1.0, 0.8), 2)

    profile = {
        "id": profile_id,
        "name": str(raw.get("name") or profile_id),
        "modes": modes,
        "tdp": int(tdp),
        "resolution": resolution,
        "fsr": {"enabled": bool(fsr.get("enabled", False)), "sharpness": sharpness},
        "lsfg": _normalize_lsfg(lsfg, multiplier, flow_scale),
        "sdtdp": normalize_sdtdp(raw.get("sdtdp")),
    }
    # Anti-Lag is off unless set: kept only when on.
    if raw.get("antiLag") is True:
        profile["antiLag"] = True
    game_settings = normalize_game_settings(raw.get("gameSettings"))
    if game_settings:
        profile["gameSettings"] = game_settings
    # Scope: a profile with gameId belongs to that game only; without it, global.
    game_id = raw.get("gameId")
    if isinstance(game_id, (str, int)) and not isinstance(game_id, bool) and str(game_id).strip():
        profile["gameId"] = str(game_id).strip()
    return profile


def is_global(profile):
    return not profile.get("gameId")


def usable_by(profile, appid):
    """A global profile, or one that belongs to `appid`."""
    return is_global(profile) or profile.get("gameId") == str(appid)


def normalize_data(raw):
    """Normalise a whole settings document, filling in missing defaults."""
    source = raw if isinstance(raw, dict) else {}
    data = copy.deepcopy(DEFAULT_DATA)

    defaults = source.get("defaults") if isinstance(source.get("defaults"), dict) else {}
    for mode in MODES:
        value = defaults.get(mode)
        if isinstance(value, str) and value:
            data["defaults"][mode] = value

    profiles = source.get("profiles")
    if isinstance(profiles, list):
        normalized = []
        seen = set()
        for item in profiles:
            profile = normalize_profile(item)
            if profile and profile["id"] not in seen:
                seen.add(profile["id"])
                normalized.append(profile)
        if normalized:
            # At least one global profile, so every mode can have a default.
            if not any(is_global(profile) for profile in normalized):
                normalized[0].pop("gameId", None)
            data["profiles"] = normalized

    games = source.get("games")
    if isinstance(games, dict):
        for appid, game in games.items():
            if not isinstance(game, dict):
                continue
            by_mode = game.get("byMode") if isinstance(game.get("byMode"), dict) else {}
            entry = {"name": str(game.get("name") or appid), "byMode": {}}
            for mode in MODES:
                value = by_mode.get(mode)
                if isinstance(value, str) and value:
                    entry["byMode"][mode] = value
            data["games"][str(appid)] = entry

    # Respect each profile's "available in" modes and scope: drop game
    # assignments to a profile in a mode it is not available in or that
    # belongs to another game, and point a mode's default at an available
    # global profile (when there is one).
    by_id = {profile["id"]: profile for profile in data["profiles"]}
    for appid, entry in data["games"].items():
        for mode in list(entry["byMode"]):
            profile = by_id.get(entry["byMode"][mode])
            if not profile or mode not in profile["modes"] or not usable_by(profile, appid):
                del entry["byMode"][mode]
    for mode in MODES:
        current = by_id.get(data["defaults"][mode])
        if not current or mode not in current["modes"] or not is_global(current):
            replacement = next(
                (p["id"] for p in data["profiles"] if mode in p["modes"] and is_global(p)),
                next((p["id"] for p in data["profiles"] if is_global(p)), None),
            )
            if replacement:
                data["defaults"][mode] = replacement

    settings = source.get("settings") if isinstance(source.get("settings"), dict) else {}
    for key in ("autoApply", "batteryLog"):
        if isinstance(settings.get(key), bool):
            data["settings"][key] = settings[key]
    if settings.get("viewMode") in ("basic", "expert"):
        data["settings"]["viewMode"] = settings["viewMode"]
    # Unset until the frontend picks the system language on first run.
    if settings.get("language") in LANGUAGES:
        data["settings"]["language"] = settings["language"]
    sections = settings.get("sections")
    if isinstance(sections, dict):
        data["settings"]["sections"] = {
            str(key)[:40]: value for key, value in list(sections.items())[:50] if isinstance(value, bool)
        }

    state = source.get("state") if isinstance(source.get("state"), dict) else {}
    for key in ("lastApplied", "lastResult"):
        if isinstance(state.get(key), str):
            data["state"][key] = state[key]

    data["version"] = VERSION
    return data


def load():
    with _lock:
        try:
            with open(settings_path(), "r", encoding="utf-8") as handle:
                return normalize_data(json.load(handle))
        except FileNotFoundError:
            return copy.deepcopy(DEFAULT_DATA)
        except Exception as error:
            decky.logger.warning(f"game-profiles: could not read settings: {error}")
            return copy.deepcopy(DEFAULT_DATA)


def save(data):
    normalized = normalize_data(data)
    path = settings_path()
    with _lock:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        temporary = f"{path}.tmp"
        with open(temporary, "w", encoding="utf-8") as handle:
            json.dump(normalized, handle, indent=2, ensure_ascii=False)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
    return normalized


def resolve_profile(data, mode, appid=None):
    """Pick the profile for a mode: per-game assignment -> global default.

    Assignments to a profile not available in `mode` (or belonging to another
    game) are skipped, matching the frontend's resolveProfile.
    """
    candidates = []
    if appid:
        game = data.get("games", {}).get(str(appid), {})
        candidates.append(game.get("byMode", {}).get(mode))
    candidates.append(data.get("defaults", {}).get(mode))
    for profile_id in candidates:
        for profile in data.get("profiles", []):
            if (
                profile_id
                and profile["id"] == profile_id
                and mode in profile["modes"]
                and usable_by(profile, appid)
            ):
                return profile
    # Fall back to any global profile that declares support for this mode.
    for profile in data.get("profiles", []):
        if mode in profile["modes"] and is_global(profile):
            return profile
    return data["profiles"][0] if data.get("profiles") else None
