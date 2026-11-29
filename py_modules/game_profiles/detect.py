"""Power supply and external-display detection.

Kept free of decky imports so the logic can be unit tested on any machine.
"""

import glob
import os
import time

DRM_GLOB = "/sys/class/drm/card*-*"
POWER_SUPPLY_GLOB = "/sys/class/power_supply/*"
POLL_INTERVAL_S = 1.0
DEBOUNCE_S = 2.0

INTERNAL_PREFIXES = ("eDP", "DSI", "LVDS")
IGNORED_PREFIXES = ("Writeback",)
IGNORED_SUPPLY_TYPES = ("Battery", "Wireless")


def connector_type(path):
    """'/sys/class/drm/card0-HDMI-A-1' -> 'HDMI-A'."""
    name = os.path.basename(path)
    _, _, rest = name.partition("-")
    kind, _, _ = rest.rpartition("-")
    return kind or rest


def scan_connectors(drm_glob=DRM_GLOB):
    result = {}
    for path in sorted(glob.glob(drm_glob)):
        try:
            with open(os.path.join(path, "status"), "r", encoding="utf-8") as handle:
                result[os.path.basename(path)] = handle.read().strip()
        except OSError:
            continue
    return result


def external_connectors(connectors):
    external = []
    for name, status in connectors.items():
        if status != "connected":
            continue
        kind = connector_type(name)
        if kind.startswith(INTERNAL_PREFIXES) or kind.startswith(IGNORED_PREFIXES):
            continue
        external.append(name)
    return external


def ac_online(supply_glob=POWER_SUPPLY_GLOB):
    """True when any mains/USB supply reports `online=1`.

    Matching by the `type` attribute (instead of the `AC*`/`ADP*` names) covers
    the different names used by Steam Deck and ROG Ally X. Batteries are
    ignored even if they expose an `online` file.
    """
    for path in sorted(glob.glob(supply_glob)):
        try:
            with open(os.path.join(path, "type"), "r", encoding="utf-8") as handle:
                kind = handle.read().strip()
        except OSError:
            kind = ""
        if kind in IGNORED_SUPPLY_TYPES:
            continue
        try:
            with open(os.path.join(path, "online"), "r", encoding="utf-8") as handle:
                if handle.read().strip() == "1":
                    return True
        except OSError:
            continue
    return False


def mode_from(ac, docked):
    """Docked has priority: an external display defines its own mode."""
    if docked:
        return "docked"
    return "ac" if ac else "battery"


class ModeWatcher:
    """Debounced docked/handheld state machine."""

    def __init__(self, drm_glob=DRM_GLOB, supply_glob=POWER_SUPPLY_GLOB, debounce_s=DEBOUNCE_S):
        self.drm_glob = drm_glob
        self.supply_glob = supply_glob
        self.debounce_s = debounce_s
        connectors = scan_connectors(drm_glob)
        external = external_connectors(connectors)
        self.connectors = connectors
        self.external = external
        self.docked = bool(external)
        self.ac = ac_online(supply_glob)
        self.changed_at = time.time()
        self._pending = None

    def poll(self, now=None):
        """Return True exactly once per confirmed mode change."""
        now = time.time() if now is None else now
        connectors = scan_connectors(self.drm_glob)
        external = external_connectors(connectors)
        ac = ac_online(self.supply_glob)
        raw_docked = bool(external)
        raw_mode = mode_from(ac, raw_docked)
        current_mode = mode_from(self.ac, self.docked)
        self.connectors = connectors
        self.external = external

        if raw_mode == current_mode:
            self._pending = None
            self.ac = ac
            return False

        if self._pending is None or self._pending[0] != raw_mode:
            self._pending = (raw_mode, now)
            return False

        if now - self._pending[1] >= self.debounce_s:
            self.ac = ac
            self.docked = raw_docked
            self.changed_at = now
            self._pending = None
            return True
        return False

    def snapshot(self):
        return {
            "mode": mode_from(self.ac, self.docked),
            "docked": self.docked,
            "ac": self.ac,
            "external": list(self.external),
            "connectors": dict(self.connectors),
            "changedAt": self.changed_at,
        }
