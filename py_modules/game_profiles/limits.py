"""Per-device TDP limits used by the UI and to clamp profiles.

SimpleDeckyTDP's own frontend uses 20 W for Steam Deck and 40 W for most PC
handhelds. Mirroring that here avoids writing unsafe values (e.g. 65 W on a
Steam Deck) while still letting SimpleDeckyTDP report a tighter range for
Intel/Lenovo devices.

The firmware's own range (asus-armoury on ROG Ally and other ASUS handhelds)
is reported separately, only to warn about profiles outside it: clamping is
left to SimpleDeckyTDP, e.g. on the Ally it raises anything below 7 W.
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

    min/max are the fallback slider range when SimpleDeckyTDP reports none;
    `firmware` is {'min', 'max'} accepted by the firmware, or None. Pass
    `firmware` (a (min, max) tuple or False) to skip reading sysfs.
    """
    name = device_name() if name is None else name
    high = STEAM_DECK_MAX_TDP if any(deck in name for deck in STEAM_DECK_NAMES) else DEFAULT_MAX_TDP
    firmware = firmware_limits() if firmware is None else firmware
    return {
        "min": DEFAULT_MIN_TDP,
        "max": high,
        "device": name,
        "firmware": {"min": firmware[0], "max": firmware[1]} if firmware else None,
    }
