"""System power logging per game and profile.

Power draw is sampled every few seconds and integrated into energy used,
keyed by (game, profile, source). That answers "how much does this game draw
with this profile" without having to drain the battery in one sitting: any
time spent on a profile adds to its average.

Two sources, never mixed:
- "battery": while discharging, the battery's draw (the whole system).
- "apu": on external power the battery reports charge power instead, and no
  sensor sees the whole system; the APU's package power (amdgpu PPT, CPU +
  GPU) is used. It leaves out screen, Wi-Fi, etc.

Two files live in the plugin settings directory:
- battery_stats.json: the aggregates the UI shows.
- battery_log.csv: every sample, for analysing outside the device. It is
  rotated to battery_log.1.csv when it grows past MAX_LOG_BYTES.
"""

import collections
import csv
import glob
import json
import os
import threading
import time

import decky

SAMPLE_INTERVAL_S = 10.0
# Gaps longer than this (suspend, plugin restart) are not integrated.
MAX_GAP_S = SAMPLE_INTERVAL_S * 3
MAX_LOG_BYTES = 5 * 1024 * 1024
# Write the stats file every N samples; context changes always flush.
FLUSH_EVERY = 6
POWER_SUPPLY_GLOB = "/sys/class/power_supply/*"
HWMON_GLOB = "/sys/class/hwmon/hwmon*"
# In-memory history for the chart: 3 h at one sample every 10 s.
HISTORY_SECONDS = 3 * 3600
HISTORY_POINTS = 120  # max points returned to the UI per series
CSV_FIELDS = ["time", "appid", "game", "profile_id", "profile", "status", "capacity", "power_w", "energy_wh"]


def _settings_dir():
    directory = getattr(decky, "DECKY_PLUGIN_SETTINGS_DIR", None)
    if not directory:
        directory = os.path.join(getattr(decky, "DECKY_USER_HOME", os.path.expanduser("~")),
                                 ".config", "decky-game-profiles")
    return directory


def stats_path():
    return os.path.join(_settings_dir(), "battery_stats.json")


def log_path():
    return os.path.join(_settings_dir(), "battery_log.csv")


def _read_int(path):
    try:
        with open(path, "r", encoding="utf-8") as handle:
            return int(handle.read().strip())
    except (OSError, ValueError):
        return None


def _read_str(path):
    try:
        with open(path, "r", encoding="utf-8") as handle:
            return handle.read().strip()
    except OSError:
        return None


def read_battery(root_glob=POWER_SUPPLY_GLOB):
    """Snapshot of the first battery, or None when there is none.

    sysfs reports µW / µWh / µA / µV. Some firmwares only expose charge_*
    (µAh) and current_now; those are converted with voltage_now.
    """
    for supply in sorted(glob.glob(root_glob)):
        if _read_str(os.path.join(supply, "type")) != "Battery":
            continue
        voltage = _read_int(os.path.join(supply, "voltage_now"))
        power = _read_int(os.path.join(supply, "power_now"))
        if power is None:
            current = _read_int(os.path.join(supply, "current_now"))
            if current is not None and voltage:
                power = current * voltage // 1_000_000
        energy = _read_int(os.path.join(supply, "energy_now"))
        full = _read_int(os.path.join(supply, "energy_full"))
        if energy is None and voltage:
            charge = _read_int(os.path.join(supply, "charge_now"))
            charge_full = _read_int(os.path.join(supply, "charge_full"))
            energy = charge * voltage // 1_000_000 if charge is not None else None
            full = charge_full * voltage // 1_000_000 if charge_full is not None else None
        return {
            "status": _read_str(os.path.join(supply, "status")) or "Unknown",
            "capacity": _read_int(os.path.join(supply, "capacity")),
            "power_w": abs(power) / 1e6 if power is not None else None,
            "energy_wh": energy / 1e6 if energy is not None else None,
            "full_wh": full / 1e6 if full is not None else None,
        }
    return None


def read_apu_power(root_glob=HWMON_GLOB):
    """APU package power in W from amdgpu's hwmon, or None."""
    for hwmon in sorted(glob.glob(root_glob)):
        if _read_str(os.path.join(hwmon, "name")) != "amdgpu":
            continue
        for name in ("power1_input", "power1_average"):
            value = _read_int(os.path.join(hwmon, name))
            if value is not None and value > 0:
                return value / 1e6
    return None


def entry_key(appid, profile_id, source):
    # Battery keys keep the original format so existing stats stay valid.
    key = f"{appid}|{profile_id}"
    return key if source == "battery" else f"{key}|{source}"


def _empty_entry(context, source):
    return {
        "appid": context["appid"],
        "game": context["game"],
        "profileId": context["profileId"],
        "profile": context["profile"],
        "source": source,
        "seconds": 0.0,
        "energyWh": 0.0,
        "lastAt": None,
    }


class BatteryLogger:
    """Accumulates energy per (appid, profileId, source). Thread-safe."""

    def __init__(self, reader=read_battery, clock=time.time, apu_reader=read_apu_power):
        self._reader = reader
        self._apu_reader = apu_reader
        self._clock = clock
        self._lock = threading.Lock()
        self._context = None
        self._last = None  # (time, power_w, source) of the previous sample
        self._session = None
        self._pending = 0
        self.enabled = True
        self.stats = self._load()
        self.history = collections.deque(maxlen=int(HISTORY_SECONDS / SAMPLE_INTERVAL_S) + 10)
        self._backfill_history()

    # ---- persistence ----------------------------------------------------

    def _load(self):
        try:
            with open(stats_path(), "r", encoding="utf-8") as handle:
                data = json.load(handle)
            if isinstance(data, dict) and isinstance(data.get("entries"), dict):
                return data
        except (OSError, ValueError):
            pass
        return {"version": 1, "entries": {}}

    def _backfill_history(self):
        """Seed the chart from the CSV tail so a plugin reload keeps it."""
        path = log_path()
        cutoff = self._clock() - HISTORY_SECONDS
        try:
            with open(path, "r", encoding="utf-8", newline="") as handle:
                rows = list(csv.DictReader(handle))[-self.history.maxlen:]
        except (OSError, csv.Error):
            return
        for row in rows:
            try:
                moment = time.mktime(time.strptime(row["time"], "%Y-%m-%dT%H:%M:%S"))
                if moment < cutoff:
                    continue
                self.history.append({
                    "t": moment,
                    "capacity": int(row["capacity"]) if row.get("capacity") else None,
                    "power": float(row["power_w"]) if row.get("power_w") else None,
                    "charging": row.get("status") != "Discharging",
                    "source": "battery",
                    "profileId": row.get("profile_id", ""),
                    "profile": row.get("profile", ""),
                })
            except (KeyError, ValueError, OverflowError):
                continue

    def _flush(self):
        self._pending = 0
        path = stats_path()
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            temporary = f"{path}.tmp"
            with open(temporary, "w", encoding="utf-8") as handle:
                json.dump(self.stats, handle, indent=2, ensure_ascii=False)
            os.replace(temporary, path)
        except OSError as error:
            decky.logger.error(f"game-profiles: could not save battery stats: {error}")

    def _append_csv(self, now, snapshot):
        path = log_path()
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            if os.path.exists(path) and os.path.getsize(path) > MAX_LOG_BYTES:
                os.replace(path, os.path.join(os.path.dirname(path), "battery_log.1.csv"))
            new_file = not os.path.exists(path)
            with open(path, "a", encoding="utf-8", newline="") as handle:
                writer = csv.writer(handle)
                if new_file:
                    writer.writerow(CSV_FIELDS)
                context = self._context or {}
                writer.writerow([
                    time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(now)),
                    context.get("appid", ""),
                    context.get("game", ""),
                    context.get("profileId", ""),
                    context.get("profile", ""),
                    snapshot["status"],
                    snapshot["capacity"] if snapshot["capacity"] is not None else "",
                    f"{snapshot['power_w']:.2f}" if snapshot["power_w"] is not None else "",
                    f"{snapshot['energy_wh']:.3f}" if snapshot["energy_wh"] is not None else "",
                ])
        except OSError as error:
            decky.logger.error(f"game-profiles: could not append battery log: {error}")

    # ---- context ----------------------------------------------------------

    def set_context(self, appid, game, profile_id, profile_name):
        context = {
            "appid": str(appid or "default"),
            "game": str(game or ""),
            "profileId": str(profile_id or ""),
            "profile": str(profile_name or ""),
        }
        with self._lock:
            if self._context and all(self._context[k] == context[k] for k in ("appid", "profileId")):
                # Same game and profile: only refresh display names.
                self._context.update(context)
                return
            self._context = context
            self._last = None  # do not attribute the gap to the new context
            self._session = {"appid": context["appid"], "profileId": context["profileId"],
                             "profile": context["profile"], "startedAt": self._clock(),
                             "source": None, "seconds": 0.0, "energyWh": 0.0}
            if self._pending:
                self._flush()

    # ---- sampling -----------------------------------------------------------

    def _snapshot(self):
        """Battery snapshot plus the system draw and where it comes from."""
        snapshot = self._reader()
        apu = self._apu_reader()
        if snapshot is None:
            if apu is None:
                return None
            snapshot = {"status": "Unknown", "capacity": None, "power_w": None, "energy_wh": None, "full_wh": None}
        discharging = snapshot["status"] == "Discharging" and snapshot["power_w"] is not None
        # The battery's draw while charging is charge power, not consumption.
        if discharging:
            system, source = snapshot["power_w"], "battery"
        elif apu is not None:
            system, source = apu, "apu"
        else:
            system, source = None, None
        return {**snapshot, "apu_w": apu, "system_w": system, "source": source}

    def sample(self):
        """Take one sample; returns the snapshot (or None)."""
        snapshot = self._snapshot()
        now = self._clock()
        with self._lock:
            if not snapshot or not self.enabled or not self._context:
                self._last = None
                return snapshot
            source = snapshot["source"]
            power = snapshot["system_w"]
            self.history.append({
                "t": now,
                "capacity": snapshot["capacity"],
                "power": power,
                "charging": snapshot["status"] != "Discharging",
                "source": source,
                "profileId": self._context["profileId"],
                "profile": self._context["profile"],
            })
            if power is None:
                self._last = None
                return snapshot
            if source == "battery":
                self._append_csv(now, snapshot)
            if self._session and self._session.get("source") != source:
                # A session average only makes sense for one source.
                self._session.update({"startedAt": now, "source": source, "seconds": 0.0, "energyWh": 0.0})
            if self._last is not None and self._last[2] == source:
                elapsed = now - self._last[0]
                if 0 < elapsed <= MAX_GAP_S:
                    # Trapezoid between the two samples.
                    energy = (self._last[1] + power) / 2 * elapsed / 3600
                    key = entry_key(self._context["appid"], self._context["profileId"], source)
                    entry = self.stats["entries"].get(key) or _empty_entry(self._context, source)
                    entry.update({"game": self._context["game"], "profile": self._context["profile"], "source": source})
                    entry["seconds"] += elapsed
                    entry["energyWh"] += energy
                    entry["lastAt"] = now
                    self.stats["entries"][key] = entry
                    if self._session:
                        self._session["seconds"] += elapsed
                        self._session["energyWh"] += energy
                    self._pending += 1
                    if self._pending >= FLUSH_EVERY:
                        self._flush()
            self._last = (now, power, source)
            return snapshot

    def flush(self):
        with self._lock:
            if self._pending:
                self._flush()

    # ---- queries --------------------------------------------------------------

    def summary(self, appid=None):
        """Live reading, current session and the entries for `appid`."""
        snapshot = self._snapshot()
        with self._lock:
            appid = str(appid) if appid is not None else (self._context or {}).get("appid")
            entries = [
                {"source": "battery", **entry} for entry in self.stats["entries"].values()
                if appid is None or entry.get("appid") == appid
            ]
            session = dict(self._session) if self._session else None
            return {
                "enabled": self.enabled,
                "battery": snapshot,
                "session": session,
                "entries": entries,
                "logPath": log_path(),
            }

    def battery_entries(self, profile_id, appid=None):
        """Battery-source entries of one profile, for one game or all of them."""
        with self._lock:
            return [
                dict(entry) for entry in self.stats["entries"].values()
                if entry.get("profileId") == profile_id
                and entry.get("source", "battery") == "battery"
                and (appid is None or entry.get("appid") == str(appid))
            ]

    def history_points(self, seconds=3600, max_points=HISTORY_POINTS):
        """Samples from the last `seconds`, averaged into at most `max_points`.

        Each bucket keeps the profile of its last sample, so profile switches
        still show up after downsampling.
        """
        with self._lock:
            cutoff = self._clock() - max(60, float(seconds))
            points = [dict(point) for point in self.history if point["t"] >= cutoff]
        if len(points) <= max_points:
            return points
        size = len(points) / max_points
        buckets = []
        for index in range(max_points):
            chunk = points[int(index * size):int((index + 1) * size)] or [points[-1]]
            # Average only the samples of the bucket's last source.
            source = chunk[-1].get("source")
            powers = [p["power"] for p in chunk if p["power"] is not None and p.get("source") == source]
            capacities = [p["capacity"] for p in chunk if p["capacity"] is not None]
            last = chunk[-1]
            buckets.append({
                "t": last["t"],
                "capacity": round(sum(capacities) / len(capacities)) if capacities else None,
                "power": sum(powers) / len(powers) if powers else None,
                "charging": all(p["charging"] for p in chunk),
                "source": source,
                "profileId": last["profileId"],
                "profile": last["profile"],
            })
        return buckets

    def reset(self, appid=None):
        with self._lock:
            if appid is None:
                self.stats["entries"] = {}
            else:
                self.stats["entries"] = {
                    key: entry for key, entry in self.stats["entries"].items()
                    if entry.get("appid") != str(appid)
                }
            if self._session and (appid is None or self._session["appid"] == str(appid)):
                self._session.update({"startedAt": self._clock(), "seconds": 0.0, "energyWh": 0.0})
            self._flush()
            return True
