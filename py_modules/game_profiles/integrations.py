"""Fallback writer for SimpleDeckyTDP's settings file.

The frontend talks to SimpleDeckyTDP and decky-lsfg-vk through their public
RPC methods. This writer is only used when SimpleDeckyTDP does not answer;
its `poll_tdp` reads straight from this file, so the value still applies on
its next poll.
"""

import json
import os
import tempfile

import decky

_tdp_settings_path = None


def _decky_home():
    home = getattr(decky, "DECKY_HOME", None)
    if home:
        return home
    return os.path.join(getattr(decky, "DECKY_USER_HOME", os.path.expanduser("~")), "homebrew")


def _atomic_write(path, content):
    directory = os.path.dirname(path)
    os.makedirs(directory, exist_ok=True)
    handle = tempfile.NamedTemporaryFile(
        mode="w", encoding="utf-8", dir=directory, prefix=f".{os.path.basename(path)}.",
        delete=False,
    )
    temporary = handle.name
    try:
        handle.write(content)
        handle.flush()
        os.fsync(handle.fileno())
        handle.close()
        os.chmod(temporary, 0o644)
        os.replace(temporary, path)
    except Exception:
        try:
            os.unlink(temporary)
        except OSError:
            pass
        raise


def find_tdp_settings_path():
    """Locate SimpleDeckyTDP's settings.json by its contents, not its folder name."""
    global _tdp_settings_path
    if _tdp_settings_path and os.path.isfile(_tdp_settings_path):
        return _tdp_settings_path

    root = os.path.join(_decky_home(), "settings")
    try:
        entries = sorted(os.listdir(root))
    except OSError:
        return None

    for entry in entries:
        candidate = os.path.join(root, entry, "settings.json")
        if not os.path.isfile(candidate):
            continue
        try:
            with open(candidate, "r", encoding="utf-8") as handle:
                data = json.load(handle)
        except (OSError, ValueError):
            continue
        if isinstance(data, dict) and ("tdpProfiles" in data or "enableTdpProfiles" in data):
            _tdp_settings_path = candidate
            return candidate
    return None


def write_tdp_profile(appid, tdp, ac=False):
    """Write the TDP into the profile key SimpleDeckyTDP will poll.

    With its "AC power profiles" option on and the device on AC, SimpleDeckyTDP
    uses `<appid>-ac-power`; otherwise plain `<appid>`. Only that key is
    written, so the battery and AC profiles of a game stay independent.
    """
    path = find_tdp_settings_path()
    if not path:
        return {"ok": False, "error": "SimpleDeckyTDP settings.json not found"}

    try:
        with open(path, "r", encoding="utf-8") as handle:
            data = json.load(handle)
        if not isinstance(data, dict):
            raise ValueError("unexpected settings format")

        profiles = data.get("tdpProfiles")
        if not isinstance(profiles, dict):
            profiles = {}

        advanced = data.get("advanced")
        ac_profiles = bool(ac) and isinstance(advanced, dict) and bool(advanced.get("acPowerProfiles"))
        game_id = str(appid or "default")
        if ac_profiles:
            game_id = f"{game_id}-ac-power"
        profile = profiles.get(game_id)
        if not isinstance(profile, dict):
            profile = {}
        profile["tdp"] = int(tdp)
        profiles[game_id] = profile

        data["tdpProfiles"] = profiles
        data["enableTdpProfiles"] = True
        _atomic_write(path, json.dumps(data, indent=2, ensure_ascii=False))
        return {"ok": True, "path": path, "gameId": game_id}
    except Exception as error:
        decky.logger.error(f"game-profiles: failed to write TDP profile: {error}")
        return {"ok": False, "error": str(error)}
