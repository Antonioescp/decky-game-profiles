"""Per-device TDP limits used by the UI and to clamp profiles.

SimpleDeckyTDP's own frontend uses 20 W for Steam Deck and 40 W for most PC
handhelds. Mirroring that here avoids writing unsafe values (e.g. 65 W on a
Steam Deck) while still letting SimpleDeckyTDP report a tighter range for
Intel/Lenovo devices.
"""

import os

DMI_PATHS = (
    "/sys/class/dmi/id/product_name",
    "/sys/devices/virtual/dmi/id/product_name",
)
STEAM_DECK_NAMES = ("Jupiter", "Galileo")

DEFAULT_MIN_TDP = 4
DEFAULT_MAX_TDP = 40
STEAM_DECK_MAX_TDP = 20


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


def tdp_limits(name=None):
    """Return {'min', 'max', 'device'} for the current handheld."""
    name = device_name() if name is None else name
    if any(deck in name for deck in STEAM_DECK_NAMES):
        return {"min": DEFAULT_MIN_TDP, "max": STEAM_DECK_MAX_TDP, "device": name}
    return {"min": DEFAULT_MIN_TDP, "max": DEFAULT_MAX_TDP, "device": name}
