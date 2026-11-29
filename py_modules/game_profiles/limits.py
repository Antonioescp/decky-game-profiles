"""Per-device TDP limits used by the UI and to clamp profiles.

SimpleDeckyTDP's own frontend uses 20 W for Steam Deck and 40 W for most PC
handhelds. Mirroring that here avoids writing unsafe values (e.g. 65 W on a
Steam Deck) while still letting SimpleDeckyTDP report a tighter range for
Intel/Lenovo devices.

Where the firmware publishes its own range (asus-armoury on ROG Ally and
other ASUS handhelds), that range wins: values outside it are clamped by the
firmware anyway, e.g. the Ally does not go below 7 W sustained.
"""

import glob
import os

DMI_PATHS = (
    "/sys/class/dmi/id/product_name",
    "/sys/devices/virtual/dmi/id/product_name",
)
STEAM_DECK_NAMES = ("Jupiter", "Galileo")

DEFAULT_MIN_TDP = 4
DEFAULT_MAX_TDP = 40
STEAM_DECK_MAX_TDP = 20
FIRMWARE_PPT_GLOB = "/sys/class/firmware-attributes/*/attributes/ppt_pl1_spl"


def _read_number(path):
    try:
        with open(path, "r", encoding="utf-8") as handle:
            return int(handle.read().strip())
    except (OSError, ValueError):
        return None


def firmware_limits(root_glob=FIRMWARE_PPT_GLOB):
    """(min, max) W of the sustained power limit the firmware accepts, or None."""
    for attribute in sorted(glob.glob(root_glob)):
        low = _read_number(os.path.join(attribute, "min_value"))
        high = _read_number(os.path.join(attribute, "max_value"))
        if low is not None and high is not None and 0 < low <= high:
            return low, high
    return None


def device_name():
    for path in DMI_PATHS:
        try:
            with open(path, "r", encoding="utf-8") as handle:
                value = handle.read().strip()
        except OSError:
            continue
        if value:
            return value
    return ""


def tdp_limits(name=None, firmware=None):
    """Return {'min', 'max', 'device', 'firmware'} for the current handheld.

    `firmware` is the (min, max) firmware range; read from sysfs when None.
    """
    name = device_name() if name is None else name
    high = STEAM_DECK_MAX_TDP if any(deck in name for deck in STEAM_DECK_NAMES) else DEFAULT_MAX_TDP
    low = DEFAULT_MIN_TDP
    firmware = firmware_limits() if firmware is None else firmware
    if firmware:
        low, high = max(low, firmware[0]), min(high, firmware[1])
        if low > high:
            low, high = firmware
    return {"min": low, "max": high, "device": name, "firmware": bool(firmware)}
