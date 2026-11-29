"""Adapters that write the configuration files of the orchestrated plugins.

The frontend prefers each plugin's public RPC method when it is available;
these writers are the fallback and the source of truth for SimpleDeckyTDP,
whose public `poll_tdp` reads straight from its settings file.
"""

import json
import os
import tempfile

import decky

try:
    import tomllib
except ImportError:  # pragma: no cover - Python < 3.11
    tomllib = None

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


def write_tdp_profile(appid, tdp):
    """Write the selected TDP into both the normal and the SDTDP AC profile key.

    SimpleDeckyTDP switches to `<appid>-ac-power` when its own AC profiles are
    enabled. Writing both keys means our profile wins in either configuration
    without having to change the other plugin's advanced options.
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

        game_id = str(appid or "default")
        for key in (game_id, f"{game_id}-ac-power"):
            profile = profiles.get(key)
            if not isinstance(profile, dict):
                profile = {}
            profile["tdp"] = int(tdp)
            profiles[key] = profile

        data["tdpProfiles"] = profiles
        data["enableTdpProfiles"] = True
        _atomic_write(path, json.dumps(data, indent=2, ensure_ascii=False))
        return {"ok": True, "path": path, "gameId": game_id}
    except Exception as error:
        decky.logger.error(f"game-profiles: failed to write TDP profile: {error}")
        return {"ok": False, "error": str(error)}


def _lsfg_config_path():
    user_home = getattr(decky, "DECKY_USER_HOME", os.path.expanduser("~"))
    return os.path.join(user_home, ".config", "lsfg-vk", "conf.toml")


def _toml_string(value):
    return json.dumps(str(value))


def _active_in(profile):
    """Normalise `active_in`, which upstream accepts as string or list."""
    value = profile.get("active_in", [])
    if isinstance(value, str):
        return [value] if value else []
    if isinstance(value, list):
        return [str(item) for item in value if str(item)]
    return []


def _read_lsfg_profiles(path):
    """Return (profiles, global_config, readable).

    `readable` is False when an existing file could not be parsed. Callers must
    not overwrite it in that case, otherwise every other game profile would be
    lost.
    """
    defaults = {"dll": "", "no_fp16": False}
    if not os.path.isfile(path):
        return [], defaults, True
    if tomllib is None:
        return [], defaults, False
    try:
        with open(path, "rb") as handle:
            data = tomllib.load(handle)
    except Exception:
        return [], defaults, False
    if data.get("version") != 2:
        # Legacy formats are migrated by the plugin itself; do not overwrite.
        return [], defaults, False
    global_config = data.get("global", {}) if isinstance(data.get("global"), dict) else {}
    profiles = data.get("profile", []) if isinstance(data.get("profile"), list) else []
    return profiles, {
        "dll": str(global_config.get("dll", "") or ""),
        "no_fp16": not bool(global_config.get("allow_fp16", True)),
    }, True


def _write_lsfg_profiles(path, profiles, global_config):
    lines = ["version = 2", "", "[global]"]
    if global_config.get("dll"):
        lines.append(f"dll = {_toml_string(global_config['dll'])}")
    lines.append(f"allow_fp16 = {str(not bool(global_config.get('no_fp16'))).lower()}")
    for profile in profiles:
        lines.extend(["", "[[profile]]", f"name = {_toml_string(profile.get('name', ''))}"])
        active_in = _active_in(profile)
        if active_in:
            values = ", ".join(_toml_string(item) for item in active_in)
            lines.append(f"active_in = [ {values} ]")
        lines.extend([
            "pacing_mode = \"vsync\"",
            f"multiplier = {int(profile.get('multiplier', 2))}",
            f"flow_scale = {float(profile.get('flow_scale', 0.8))}",
            f"performance_mode = {str(bool(profile.get('performance_mode'))).lower()}",
            f"override_present_mode = {str(bool(profile.get('override_present_mode', True))).lower()}",
            f"preserve_swapchain_image_count = {str(bool(profile.get('preserve_swapchain_image_count'))).lower()}",
        ])
    _atomic_write(path, "\n".join(lines) + "\n")


def write_lsfg_profile(appid, game_name, config):
    """Fallback writer for lsfg-vk's v2 conf.toml."""
    path = _lsfg_config_path()
    profiles, global_config, readable = _read_lsfg_profiles(path)
    if not readable:
        return {"ok": False, "error": "could not parse existing lsfg conf.toml; refusing to overwrite"}
    appid = str(appid)
    profiles = [p for p in profiles if appid not in _active_in(p)]
    name = f"{game_name} ({appid})" if game_name else appid
    existing = next((p for p in profiles if str(p.get("name", "")) == name), {})
    profile = dict(existing)
    profile.update({
        "name": name,
        "active_in": [appid],
        "multiplier": int(config.get("multiplier", 2)),
        "flow_scale": float(config.get("flowScale", config.get("flow_scale", 0.8))),
        "performance_mode": bool(config.get("performanceMode", config.get("performance_mode", False))),
        "override_present_mode": True,
        "preserve_swapchain_image_count": False,
    })
    profiles.append(profile)
    try:
        _write_lsfg_profiles(path, profiles, global_config)
        return {"ok": True, "path": path, "profile": name}
    except Exception as error:
        decky.logger.error(f"game-profiles: failed to write lsfg profile: {error}")
        return {"ok": False, "error": str(error)}


def reset_lsfg_profile(appid):
    """Remove the lsfg-vk profile for a game (i.e. disable frame generation)."""
    path = _lsfg_config_path()
    profiles, global_config, readable = _read_lsfg_profiles(path)
    if not readable:
        return {"ok": False, "error": "could not parse existing lsfg conf.toml; refusing to overwrite"}
    appid = str(appid)
    profiles = [p for p in profiles if appid not in _active_in(p)]
    try:
        _write_lsfg_profiles(path, profiles, global_config)
        return {"ok": True, "path": path}
    except Exception as error:
        decky.logger.error(f"game-profiles: failed to reset lsfg profile: {error}")
        return {"ok": False, "error": str(error)}
