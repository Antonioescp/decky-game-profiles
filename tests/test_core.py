"""Unit tests for the decky-independent backend logic.

Run with: python3 -m unittest discover -s tests -v
"""

import copy
import json
import os
import sys
import tempfile
import time
import types
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "py_modules"))

# Minimal decky stub: the modules under test only use these attributes.
decky_stub = types.ModuleType("decky")
decky_stub.logger = types.SimpleNamespace(info=lambda *a: None, warning=lambda *a: None, error=lambda *a: None)
decky_stub.DECKY_PLUGIN_SETTINGS_DIR = tempfile.mkdtemp(prefix="gp-settings-")
decky_stub.DECKY_HOME = tempfile.mkdtemp(prefix="gp-home-")
decky_stub.DECKY_USER_HOME = tempfile.mkdtemp(prefix="gp-user-")
sys.modules.setdefault("decky", decky_stub)

from game_profiles import battery, catalog, detect, fps, limits, share, store  # noqa: E402


class DetectionTests(unittest.TestCase):
    def test_connector_type(self):
        self.assertEqual(detect.connector_type("/sys/class/drm/card0-HDMI-A-1"), "HDMI-A")
        self.assertEqual(detect.connector_type("card1-eDP-1"), "eDP")

    def test_external_connectors(self):
        connectors = {
            "card0-eDP-1": "connected",
            "card0-HDMI-A-1": "connected",
            "card0-DP-1": "disconnected",
            "card0-Writeback-1": "connected",
        }
        self.assertEqual(detect.external_connectors(connectors), ["card0-HDMI-A-1"])

    def test_mode_priority(self):
        self.assertEqual(detect.mode_from(False, False), "battery")
        self.assertEqual(detect.mode_from(True, False), "ac")
        self.assertEqual(detect.mode_from(True, True), "docked")
        self.assertEqual(detect.mode_from(False, True), "docked")

    def test_ac_online_by_type(self):
        with tempfile.TemporaryDirectory() as directory:
            power = Path(directory)
            battery = power / "BAT0"
            battery.mkdir()
            (battery / "type").write_text("Battery")
            (battery / "online").write_text("1")
            self.assertFalse(detect.ac_online(str(power / "*")))

            mains = power / "ACAD"
            mains.mkdir()
            (mains / "type").write_text("Mains")
            (mains / "online").write_text("1")
            self.assertTrue(detect.ac_online(str(power / "*")))

    def test_watcher_debounces(self):
        with tempfile.TemporaryDirectory() as directory:
            drm = Path(directory) / "drm"
            drm.mkdir()
            connector = drm / "card0-HDMI-A-1"
            connector.mkdir()
            status = connector / "status"
            status.write_text("disconnected")
            power = Path(directory) / "power"
            power.mkdir()
            supply = power / "AC0"
            supply.mkdir()
            online = supply / "online"
            online.write_text("0")

            watcher = detect.ModeWatcher(str(drm / "card*-*"), str(power / "AC*"), debounce_s=1)
            self.assertEqual(watcher.snapshot()["mode"], "battery")

            status.write_text("connected")
            now = time.time()
            self.assertFalse(watcher.poll(now))
            self.assertFalse(watcher.poll(now + 0.5))
            self.assertTrue(watcher.poll(now + 1.5))
            self.assertEqual(watcher.snapshot()["mode"], "docked")


class StoreTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.directory.name, "profiles.json")
        self.original = store.settings_path
        store.settings_path = lambda: self.path

    def tearDown(self):
        store.settings_path = self.original
        self.directory.cleanup()

    def test_normalize_repairs_bad_input(self):
        data = store.normalize_data({
            "profiles": [
                {"id": "x", "tdp": 999, "resolution": "bad", "fsr": {"sharpness": 99}},
                None,
            ],
            "games": {"123": {"name": "Game", "byMode": {"battery": "x"}}},
        })
        profile = data["profiles"][0]
        self.assertEqual(profile["tdp"], 65)
        self.assertEqual(profile["resolution"], "Native")
        self.assertEqual(profile["fsr"]["sharpness"], 5)
        self.assertEqual(len(data["profiles"]), 1)

    def test_normalize_drops_assignments_outside_available_modes(self):
        raw = copy.deepcopy(store.DEFAULT_DATA)
        raw["profiles"][1]["modes"] = ["ac"]  # battery-performance: AC only now
        raw["defaults"]["battery"] = "battery-performance"
        raw["games"] = {"1": {"name": "G", "byMode": {"battery": "battery-performance", "ac": "battery-performance"}}}
        data = store.normalize_data(raw)
        self.assertEqual(data["games"]["1"]["byMode"], {"ac": "battery-performance"})
        self.assertEqual(data["defaults"]["battery"], "battery-endurance")

    def test_sdtdp_options_keep_only_valid_user_values(self):
        self.assertEqual(store.normalize_sdtdp(None), {})
        self.assertEqual(
            store.normalize_sdtdp({"gpuMode": "RANGE", "gpuMin": 2000, "gpuMax": 900, "cpuBoost": True,
                                   "smt": "yes", "epp": "balance_power", "governor": "rm -rf"}),
            {"gpuMode": "RANGE", "gpuMin": 900, "gpuMax": 2000, "cpuBoost": True, "epp": "balance_power"},
        )
        self.assertEqual(store.normalize_sdtdp({"gpuMode": "FIXED", "gpuFixed": 99999}),
                         {"gpuMode": "FIXED", "gpuFixed": 4000})
        self.assertEqual(store.normalize_sdtdp({"gpuMode": "TURBO"}), {})
        profile = store.normalize_profile({"id": "x", "sdtdp": {"smt": False}})
        self.assertEqual(profile["sdtdp"], {"smt": False})

    def test_lsfg_expert_options(self):
        lsfg = store.normalize_profile({"id": "x", "lsfg": {"enabled": True, "performanceMode": True, "fpsCap": 40}})["lsfg"]
        self.assertEqual((lsfg["performanceMode"], lsfg["fpsCap"]), (True, 40))
        lsfg = store.normalize_profile({"id": "x", "lsfg": {"performanceMode": "yes", "fpsCap": 37}})["lsfg"]
        self.assertNotIn("performanceMode", lsfg)
        self.assertNotIn("fpsCap", lsfg)

    def test_lsfg_advanced_options_and_workarounds(self):
        lsfg = store.normalize_profile(
            {
                "id": "x",
                "lsfg": {
                    "enabled": True,
                    "presentMode": "mailbox",
                    "hdrMode": True,
                    "noFp16": False,
                    "wow64": True,
                    "enableZink": False,
                    "mangohudWorkaround": True,
                },
            }
        )["lsfg"]
        self.assertEqual(lsfg["presentMode"], "mailbox")
        self.assertEqual((lsfg["hdrMode"], lsfg["noFp16"], lsfg["wow64"]), (True, False, True))
        self.assertEqual((lsfg["enableZink"], lsfg["mangohudWorkaround"]), (False, True))
        self.assertNotIn("enableWsi", lsfg)
        # Bad values are dropped, so lsfg-vk keeps its own.
        lsfg = store.normalize_profile({"id": "x", "lsfg": {"presentMode": "vsync", "hdrMode": "yes"}})["lsfg"]
        self.assertNotIn("presentMode", lsfg)
        self.assertNotIn("hdrMode", lsfg)
        # vkBasalt cannot be both disabled and forced.
        lsfg = store.normalize_profile({"id": "x", "lsfg": {"disableVkbasalt": True, "forceVkbasalt": True}})["lsfg"]
        self.assertTrue(lsfg["disableVkbasalt"])
        self.assertNotIn("forceVkbasalt", lsfg)

    def test_view_settings_are_validated(self):
        raw = copy.deepcopy(store.DEFAULT_DATA)
        raw["settings"] = {"viewMode": "expert", "sections": {"battery": True, "x": "nope"}}
        data = store.normalize_data(raw)
        self.assertEqual(data["settings"]["viewMode"], "expert")
        self.assertEqual(data["settings"]["sections"], {"battery": True})
        raw["settings"] = {"viewMode": "hacker"}
        self.assertEqual(store.normalize_data(raw)["settings"]["viewMode"], "basic")
        self.assertNotIn("language", store.normalize_data(raw)["settings"])
        raw["settings"] = {"language": "en"}
        self.assertEqual(store.normalize_data(raw)["settings"]["language"], "en")
        raw["settings"] = {"language": "klingon"}
        self.assertNotIn("language", store.normalize_data(raw)["settings"])

    def test_roundtrip(self):
        data = store.load()
        data["defaults"]["battery"] = "battery-performance"
        saved = store.save(data)
        self.assertEqual(store.load(), saved)

    def test_resolve_profile(self):
        data = store.load()
        per_game = store.resolve_profile(data, "battery", "123")
        self.assertEqual(per_game["id"], data["defaults"]["battery"])
        # A game assignment to a profile not available in the mode is skipped.
        data["games"]["123"] = {"name": "Game", "byMode": {"battery": "ac-performance"}}
        self.assertEqual(store.resolve_profile(data, "battery", "123")["id"], data["defaults"]["battery"])
        data["games"]["123"] = {"name": "Game", "byMode": {"battery": "battery-performance"}}
        self.assertEqual(store.resolve_profile(data, "battery", "123")["id"], "battery-performance")


    def test_game_profiles_are_scoped(self):
        raw = copy.deepcopy(store.DEFAULT_DATA)
        raw["profiles"].append({"id": "g", "name": "Solo 1", "modes": ["battery"], "gameId": 1})
        raw["defaults"]["battery"] = "g"  # defaults must be global
        raw["games"] = {
            "1": {"name": "A", "byMode": {"battery": "g"}},
            "2": {"name": "B", "byMode": {"battery": "g"}},  # another game's profile
        }
        data = store.normalize_data(raw)
        self.assertEqual(data["profiles"][-1]["gameId"], "1")
        self.assertEqual(data["defaults"]["battery"], "battery-endurance")
        self.assertEqual(data["games"]["1"]["byMode"], {"battery": "g"})
        self.assertEqual(data["games"]["2"]["byMode"], {})
        self.assertEqual(store.resolve_profile(data, "battery", "1")["id"], "g")
        data["games"]["2"]["byMode"]["battery"] = "g"
        self.assertEqual(store.resolve_profile(data, "battery", "2")["id"], "battery-endurance")
        self.assertNotIn("gameId", store.normalize_profile({"id": "x", "gameId": ""}))

    def test_keeps_one_global_profile(self):
        data = store.normalize_data({"profiles": [{"id": "a", "gameId": "1"}, {"id": "b", "gameId": "2"}]})
        self.assertNotIn("gameId", data["profiles"][0])
        self.assertEqual(data["defaults"]["battery"], "a")


class TdpLimitsTest(unittest.TestCase):
    def test_steam_deck_capped_at_20(self):
        for name in ("Jupiter", "Galileo"):
            self.assertEqual(limits.tdp_limits(name, firmware=False)["max"], 20)

    def test_other_handheld_allows_40(self):
        result = limits.tdp_limits("ROG ALLY X", firmware=False)
        self.assertEqual(result["max"], 40)
        self.assertEqual(result["min"], 4)

    def test_firmware_range_is_reported(self):
        # Reported apart: the slider range is not narrowed.
        result = limits.tdp_limits("RC71L", firmware=(7, 30))
        self.assertEqual((result["min"], result["max"], result["firmware"]), (4, 40, {"min": 7, "max": 30}))
        with tempfile.TemporaryDirectory() as directory:
            attribute = Path(directory) / "asus-armoury" / "attributes" / "ppt_pl1_spl"
            attribute.mkdir(parents=True)
            (attribute / "min_value").write_text("7\n")
            (attribute / "max_value").write_text("30\n")
            self.assertEqual(limits.firmware_limits(f"{directory}/*/attributes/ppt_pl1_spl"), (7, 30))
            self.assertIsNone(limits.firmware_limits(f"{directory}/none/*"))


class BatteryTests(unittest.TestCase):
    def setUp(self):
        for name in ("battery_stats.json", "battery_log.csv"):
            path = Path(decky_stub.DECKY_PLUGIN_SETTINGS_DIR) / name
            if path.exists():
                path.unlink()

    def _supply(self, directory, **values):
        supply = Path(directory) / "BAT0"
        supply.mkdir(exist_ok=True)
        for key, value in {"type": "Battery", **values}.items():
            (supply / key).write_text(f"{value}\n")
        return str(Path(directory) / "*")

    def test_read_battery_power_and_charge_fallback(self):
        with tempfile.TemporaryDirectory() as directory:
            root = self._supply(directory, status="Discharging", capacity=50, power_now=18000000,
                                energy_now=7125000, energy_full=31301000, voltage_now=14500000)
            snapshot = battery.read_battery(root)
            self.assertEqual(snapshot["power_w"], 18.0)
            self.assertAlmostEqual(snapshot["energy_wh"], 7.125)
        with tempfile.TemporaryDirectory() as directory:
            # No power_now / energy_now: derive from current and charge.
            root = self._supply(directory, status="Discharging", capacity=50, current_now=1000000,
                                voltage_now=15000000, charge_now=2000000, charge_full=4000000)
            snapshot = battery.read_battery(root)
            self.assertEqual(snapshot["power_w"], 15.0)
            self.assertEqual(snapshot["full_wh"], 60.0)

    def test_integrates_only_while_discharging(self):
        readings = []
        clock = [1000.0]
        apu = [None]
        logger = battery.BatteryLogger(reader=lambda: readings[-1], clock=lambda: clock[0], apu_reader=lambda: apu[0])
        logger.set_context("123", "Game", "p1", "Perfil 1")
        for power in (10.0, 20.0):
            readings.append({"status": "Discharging", "capacity": 80, "power_w": power,
                             "energy_wh": 40.0, "full_wh": 50.0})
            logger.sample()
            clock[0] += 10
        entry = logger.stats["entries"]["123|p1"]
        self.assertEqual(entry["seconds"], 10)
        self.assertAlmostEqual(entry["energyWh"], 15 * 10 / 3600)

        # Charging without an APU reading and long gaps (suspend) add nothing.
        readings.append({"status": "Charging", "capacity": 80, "power_w": 30.0, "energy_wh": 40.0, "full_wh": 50.0})
        logger.sample()
        clock[0] += 10
        readings.append({"status": "Discharging", "capacity": 80, "power_w": 10.0, "energy_wh": 40.0, "full_wh": 50.0})
        logger.sample()
        clock[0] += battery.MAX_GAP_S + 1
        logger.sample()
        self.assertEqual(logger.stats["entries"]["123|p1"]["seconds"], 10)

        # A new profile starts its own entry and session.
        logger.set_context("123", "Game", "p2", "Perfil 2")
        logger.sample()
        clock[0] += 10
        logger.sample()
        self.assertEqual(logger.stats["entries"]["123|p2"]["seconds"], 10)
        summary = logger.summary("123")
        self.assertEqual(len(summary["entries"]), 2)
        self.assertEqual(summary["session"]["profileId"], "p2")

        # On external power the APU's draw goes to a separate entry.
        apu[0] = 8.0
        readings.append({"status": "Charging", "capacity": 80, "power_w": 30.0, "energy_wh": 40.0, "full_wh": 50.0})
        logger.sample()
        self.assertEqual(logger.history[-1]["power"], 8.0)
        self.assertEqual(logger.history[-1]["source"], "apu")
        self.assertEqual(logger.summary("123")["session"]["source"], "apu")
        clock[0] += 10
        logger.sample()
        entry = logger.stats["entries"]["123|p2|apu"]
        self.assertEqual((entry["seconds"], entry["source"]), (10, "apu"))
        self.assertAlmostEqual(entry["energyWh"], 8 * 10 / 3600)
        self.assertEqual(logger.stats["entries"]["123|p2"]["seconds"], 10)
        summary = logger.summary("123")
        self.assertEqual((summary["battery"]["system_w"], summary["battery"]["source"]), (8.0, "apu"))
        self.assertEqual(len(summary["entries"]), 3)

        logger.reset("123")
        self.assertEqual(logger.summary("123")["entries"], [])

    def test_read_apu_power(self):
        with tempfile.TemporaryDirectory() as directory:
            for name, files in (("hwmon0", {"name": "BAT0", "power1_input": "37000000"}),
                                ("hwmon1", {"name": "amdgpu", "power1_input": "12280000"})):
                path = Path(directory) / name
                path.mkdir()
                for file, value in files.items():
                    (path / file).write_text(value)
            self.assertAlmostEqual(battery.read_apu_power(f"{directory}/hwmon*"), 12.28)
            self.assertIsNone(battery.read_apu_power(f"{directory}/none*"))

    def test_history_downsamples_and_keeps_profile_switches(self):
        clock = [10_000.0]
        reading = {"status": "Discharging", "capacity": 90, "power_w": 15.0, "energy_wh": 40.0, "full_wh": 50.0}
        logger = battery.BatteryLogger(reader=lambda: reading, clock=lambda: clock[0], apu_reader=lambda: None)
        logger.history.clear()
        logger.set_context("1", "G", "a", "A")
        for index in range(300):
            if index == 200:
                logger.set_context("1", "G", "b", "B")
            logger.sample()
            clock[0] += 10
        points = logger.history_points(3600, max_points=50)
        self.assertEqual(len(points), 50)
        self.assertEqual(points[0]["profileId"], "a")
        self.assertEqual(points[-1]["profileId"], "b")
        # Charging samples without an APU reading carry no draw.
        reading = {**reading, "status": "Charging"}
        logger.sample()
        self.assertIsNone(logger.history[-1]["power"])
        self.assertTrue(logger.history[-1]["charging"])


class FpsTests(unittest.TestCase):
    def setUp(self):
        self.now = [100.0]
        self.logger = fps.FpsLogger(clock=lambda: self.now[0], wall=lambda: 0.0)
        self.logger._flush = lambda: None

    def play(self, rate, seconds, focus="1245620", step=0.25):
        self.logger.feed("focus", focus)
        for _ in range(int(seconds / step)):
            self.now[0] += step
            self.logger.feed("fps", rate)

    def test_parse_line(self):
        self.assertEqual(fps.parse_line("fps=59.94\n"), ("fps", 59.94))
        self.assertEqual(fps.parse_line("focus=steam"), ("focus", "steam"))
        self.assertIsNone(fps.parse_line("fps=abc"))
        self.assertIsNone(fps.parse_line("other=1"))

    def test_time_weighted_average_and_low(self):
        self.logger.set_context("1245620", "Elden Ring", "p1", "Balanced")
        self.play(60, 95)
        self.play(30, 5)
        entry = self.logger.summary("1245620")["entries"][0]
        self.assertAlmostEqual(entry["average"], 58.5, delta=0.3)
        self.assertEqual(entry["low"], 30.0)
        self.assertAlmostEqual(entry["seconds"], 100, delta=1)

    def test_only_games_with_focus_count(self):
        self.logger.set_context("1245620", "Elden Ring", "p1", "Balanced")
        self.play(120, 30, focus="steam")
        self.assertEqual(self.logger.summary("1245620")["entries"], [])
        self.logger.set_context("default", "", "p1", "Balanced")
        self.play(60, 30)
        self.assertEqual(self.logger.summary()["entries"], [])
        self.logger.enabled = False
        self.logger.set_context("1245620", "Elden Ring", "p1", "Balanced")
        self.play(60, 30)
        self.assertEqual(self.logger.summary("1245620")["entries"], [])

    def test_gaps_are_not_counted(self):
        self.logger.set_context("1245620", "Elden Ring", "p1", "Balanced")
        self.play(60, 10)
        self.now[0] += 600  # suspended
        self.play(60, 10)
        entry = self.logger.summary("1245620")["entries"][0]
        self.assertLess(entry["seconds"], 21)

    def test_share_estimate_needs_a_minute(self):
        self.logger.set_context("1245620", "Elden Ring", "p1", "Balanced")
        self.play(45, 30)
        self.assertIsNone(fps.share_estimate(self.logger.profile_entries("p1", "1245620")))
        self.play(45, 60)
        estimate = fps.share_estimate(self.logger.profile_entries("p1", "1245620"))
        self.assertEqual(estimate["average"], 45.0)
        self.assertEqual(estimate["minutes"], 1)

    def test_share_carries_fps_and_game_settings(self):
        profile = store.normalize_profile({
            "id": "x", "name": "Elden",
            "gameSettings": {"preset": "high", "upscaler": "fsr", "upscalerMode": "balanced",
                             "rayTracing": False, "other": "shadows low\x00", "bogus": 1},
        })
        built = share.build_share(profile, fps={"average": 58.4, "low": 44, "minutes": 32})
        self.assertEqual(built["profile"]["gameSettings"], {
            "preset": "high", "upscaler": "fsr", "upscalerMode": "balanced",
            "rayTracing": False, "other": "shadows low",
        })
        self.assertEqual(built["fps"], {"average": 58.4, "low": 44.0, "minutes": 32})
        self.assertEqual(share.decode(share.encode(built)), built)
        # A low above the average is nonsense; an upscaler mode without an upscaler too.
        self.assertNotIn("low", share.normalize_share({**built, "fps": {"average": 30, "low": 50, "minutes": 2}})["fps"])
        off = store.normalize_profile({"id": "y", "gameSettings": {"upscaler": "off", "upscalerMode": "quality"}})
        self.assertEqual(off["gameSettings"], {"upscaler": "off"})
        self.assertNotIn("gameSettings", store.normalize_profile({"id": "z", "gameSettings": {"preset": "max"}}))

    def test_anti_lag_is_off_unless_set(self):
        self.assertNotIn("antiLag", store.normalize_profile({"id": "a"}))
        self.assertNotIn("antiLag", store.normalize_profile({"id": "a", "antiLag": "yes"}))
        on = store.normalize_profile({"id": "a", "antiLag": True})
        self.assertTrue(on["antiLag"])
        self.assertTrue(share.build_share(on)["profile"]["antiLag"])
        self.assertNotIn("antiLag", share.build_share(store.normalize_profile({"id": "b"}))["profile"])


if __name__ == "__main__":
    unittest.main()


class ShareTests(unittest.TestCase):
    PROFILE = {
        "id": "profile-x",
        "name": "Elden Ring · Batería",
        "modes": ["battery"],
        "tdp": 12,
        "resolution": "1280x800",
        "fsr": {"enabled": True, "sharpness": 3},
        "lsfg": {"enabled": True, "multiplier": 2, "flowScale": 0.7},
        "gameId": "1245620",
    }

    def build(self, **extra):
        return share.build_share(
            self.PROFILE,
            game={"appid": "1245620", "name": "ELDEN RING"},
            device={"model": "RC71L_RC71L", "name": "ROG Ally", "firmware": [7, 30]},
            battery={"watts": 14.2, "minutes": 95, "fullWh": 40},
            **extra,
        )

    def test_code_roundtrip_without_private_fields(self):
        built = self.build(notes="Medium graphics", plugin="0.21.0")
        code = share.encode(built)
        self.assertTrue(code.startswith("GP1."))
        self.assertLess(len(code), 600)
        decoded = share.decode(f"Check my profile: {code} cheers")
        # A chat may wrap a long code over several lines.
        self.assertEqual(share.decode(f"Mine:\n{code[:200]}\n{code[200:]}\nbye"), built)
        self.assertEqual(decoded, built)
        self.assertNotIn("id", decoded["profile"])
        self.assertNotIn("gameId", decoded["profile"])
        self.assertEqual(decoded["profile"]["tdp"], 12)

    def test_untrusted_values_are_bounded(self):
        raw = {
            "format": 1,
            "profile": {"name": "x" * 500, "tdp": 999, "resolution": "8K", "modes": ["moon"]},
            "game": {"appid": "../../etc", "name": "a"},
            "device": {"model": "Foo\x00Bar", "firmware": [30, 7]},
            "battery": {"watts": -3, "minutes": 10},
            "notes": "n" * 1000,
        }
        clean = share.normalize_share(raw)
        self.assertEqual(len(clean["profile"]["name"]), share.MAX_NAME)
        self.assertEqual(clean["profile"]["tdp"], 65)
        self.assertEqual(clean["profile"]["resolution"], "Native")
        self.assertEqual(clean["profile"]["modes"], ["battery"])
        self.assertIsNone(clean["game"])
        self.assertEqual(clean["device"]["model"], "Foo Bar")
        self.assertIsNone(clean["device"]["firmware"])
        self.assertIsNone(clean["battery"])
        self.assertEqual(len(clean["notes"]), share.MAX_NOTES)

    def test_rejects_bad_codes(self):
        for text in ("hola", "GP1.!!!!", "GP1.abcd", {"no": "str"}):
            with self.assertRaises(share.ShareError):
                share.decode(text)
        with self.assertRaises(share.ShareError):
            share.normalize_share({"format": 99, "profile": {}})
        bomb = share.PREFIX + __import__("base64").urlsafe_b64encode(
            __import__("zlib").compress(b"{" + b" " * 100000 + b"}")
        ).decode().rstrip("=")
        with self.assertRaises(share.ShareError):
            share.decode(bomb)

    def test_device_labels(self):
        self.assertEqual(share.device_label("RC71L_RC71L"), "ROG Ally")
        self.assertEqual(share.device_label("RC72LA_RC72LA"), "ROG Ally X")
        self.assertEqual(share.device_label("Galileo"), "Steam Deck OLED")
        self.assertEqual(share.device_label("Claw_Claw"), "Claw")

    def test_battery_estimate(self):
        entries = [{"seconds": 1800, "energyWh": 7}, {"seconds": 1800, "energyWh": 7.2}]
        estimate = share.battery_estimate(entries, 40.0)
        self.assertEqual(estimate, {"watts": 14.2, "minutes": 60, "fullWh": 40.0})
        self.assertIsNone(share.battery_estimate([{"seconds": 30, "energyWh": 1}], 40))

    def test_files(self):
        directory = tempfile.mkdtemp(prefix="gp-share-")
        first = share.save_file(self.build(), directory)
        second = share.save_file(self.build(), directory)
        self.assertNotEqual(first, second)
        Path(directory, "broken.json").write_text("{nope", encoding="utf-8")
        Path(directory, "code.json").write_text(share.encode(self.build()), encoding="utf-8")
        listed = share.list_files(directory)
        self.assertEqual(len(listed), 4)
        self.assertEqual(sum(1 for item in listed if "share" in item), 3)
        self.assertIn("error", next(item for item in listed if item["file"] == "broken.json"))


class CatalogTests(unittest.TestCase):
    def submission(self, appid="1245620", name="ELDEN RING", profile="Batería", model="RC71L_RC71L"):
        built = share.build_share(
            {**ShareTests.PROFILE, "name": profile},
            game={"appid": appid, "name": name},
            device={"model": model},
            battery={"watts": 12, "minutes": 30},
        )
        return f"### Profile code\n\n```text\n{share.encode(built)}\n```\n"

    def test_submissions_build_the_index(self):
        root = tempfile.mkdtemp(prefix="gp-catalog-")
        first = catalog.add_submission(self.submission(), root)
        second = catalog.add_submission(self.submission(), root)
        catalog.add_submission(self.submission(appid="570", name="Dota 2", model="Galileo"), root)
        self.assertTrue(first.endswith("profiles/1245620/rog-ally-bateria.json"))
        self.assertNotEqual(first, second)
        Path(root, "profiles", "570", "Bad Name.json").write_text("{}", encoding="utf-8")
        problems = catalog.build(root)
        self.assertEqual(len(problems), 1)

        games = catalog.parse_index(Path(root, "index.json").read_text(encoding="utf-8"))
        self.assertEqual([(g["appid"], g["count"]) for g in games], [("570", 1), ("1245620", 2)])
        entries = catalog.parse_game(Path(root, "games", "1245620.json").read_text(encoding="utf-8"), "1245620")
        self.assertEqual(len(entries), 2)
        self.assertEqual(entries[0]["share"]["device"]["name"], "ROG Ally")

        # A removed game loses its generated file.
        for name in os.listdir(Path(root, "profiles", "570")):
            os.remove(Path(root, "profiles", "570", name))
        catalog.build(root)
        self.assertFalse(Path(root, "games", "570.json").exists())

    def test_submission_needs_a_game(self):
        built = share.build_share(ShareTests.PROFILE)
        with self.assertRaises(share.ShareError):
            catalog.add_submission(share.encode(built), tempfile.mkdtemp())

    def test_game_file_drops_bad_entries(self):
        good = share.build_share(ShareTests.PROFILE, game={"appid": "1", "name": "A"})
        document = {
            "format": 1,
            "appid": "1",
            "profiles": [
                {"id": "1/ok", "share": good},
                {"id": "../x", "share": good},
                {"id": "1/other-game", "share": {**good, "game": {"appid": "2", "name": "B"}}},
                {"id": "1/broken", "share": {"format": 1}},
            ],
        }
        entries = catalog.parse_game(json.dumps(document), "1")
        self.assertEqual([entry["id"] for entry in entries], ["1/ok"])
        with self.assertRaises(catalog.CatalogError):
            catalog.parse_game(json.dumps(document), "2")
        with self.assertRaises(catalog.CatalogError):
            catalog.parse_index(json.dumps({"format": 9, "games": {}}))

    def test_cache(self):
        directory = tempfile.mkdtemp()
        self.assertEqual(catalog.read_cache(directory, "index"), (None, None))
        catalog.write_cache(directory, "index", "{}")
        text, mtime = catalog.read_cache(directory, "index")
        self.assertEqual(text, "{}")
        with self.assertRaises(catalog.CatalogError):
            catalog.write_cache(directory, "../evil", "x")


class ReviewTests(unittest.TestCase):
    def item(self, **changes):
        raw = {
            "format": 1,
            "profile": {**ShareTests.PROFILE, "tdp": 12},
            "game": {"appid": "1245620", "name": "ELDEN RING"},
            "device": {"model": "RC71L_RC71L"},
            "battery": {"watts": 14, "minutes": 30, "fullWh": 40},
            "notes": "Medium graphics, steady 40 FPS",
        }
        raw.update(changes)
        return share.normalize_share(raw)

    def test_good_submission_passes_and_is_found_again(self):
        root = tempfile.mkdtemp(prefix="gp-review-")
        self.assertEqual(catalog.review(self.item(), root, account_days=400, recent=1), [])
        path = catalog.add_submission(share.encode(self.item()), root, issue=12)
        self.assertTrue(os.path.basename(path).startswith("12-"))
        # The same settings again are a duplicate, whatever the name.
        renamed = self.item(profile={**ShareTests.PROFILE, "tdp": 12, "name": "Otro nombre"})
        self.assertEqual(len(catalog.review(renamed, root)), 1)
        self.assertEqual(catalog.remove_submission(root, 12), [path])
        self.assertEqual(catalog.review(renamed, root), [])

    def test_quality_checks(self):
        root = tempfile.mkdtemp()
        self.assertEqual(len(catalog.review(self.item(battery=None), root)), 1)
        self.assertEqual(len(catalog.review(self.item(battery={"watts": 14, "minutes": 5}), root)), 1)
        # 12 W TDP cannot explain 40 W of system draw, nor 1 W.
        self.assertEqual(len(catalog.review(self.item(battery={"watts": 40, "minutes": 30}), root)), 1)
        self.assertEqual(len(catalog.review(self.item(battery={"watts": 1, "minutes": 30}), root)), 1)
        self.assertEqual(len(catalog.review(self.item(device=None), root)), 1)
        self.assertEqual(len(catalog.review(self.item(game=None), root)), 1)

    def test_text_allows_anything_but_links(self):
        root = tempfile.mkdtemp()
        self.assertEqual(catalog.review(self.item(notes="FSR 2.0, v1.2, 1080p, carajo"), root), [])
        for notes in ("compra en https://x.y", "www.spam.example", "visita spam.com", "escribe a a@b.cd"):
            self.assertEqual(len(catalog.review(self.item(notes=notes), root)), 1, notes)

    def test_account_checks_skip_trusted_authors(self):
        root = tempfile.mkdtemp()
        self.assertEqual(len(catalog.review(self.item(), root, account_days=2, recent=9)), 2)
        self.assertEqual(catalog.review(self.item(), root, account_days=2, recent=9, trusted=True), [])


class CatalogScaleTests(unittest.TestCase):
    def add(self, root, issue, minutes, model="RC71L_RC71L", tdp=10):
        built = share.build_share(
            {**ShareTests.PROFILE, "tdp": tdp, "name": f"P{issue}"},
            game={"appid": "570", "name": "Dota 2"},
            device={"model": model},
            battery={"watts": 12, "minutes": minutes},
        )
        return catalog.add_submission(share.encode(built), root, issue=issue)

    def test_keeps_the_best_per_device_and_ranks_by_votes(self):
        root = tempfile.mkdtemp(prefix="gp-scale-")
        for issue in range(1, catalog.MAX_PER_DEVICE + 6):
            self.add(root, issue, minutes=issue)
        self.add(root, 900, minutes=15, model="Galileo")
        catalog.write_votes(root, ["3 9 2", "900 2", "4 0 3", "junk", "5 x", "6 -1"])
        catalog.build(root)

        entries = catalog.parse_game(Path(root, "games", "570.json").read_text(encoding="utf-8"), "570")
        ally = [entry for entry in entries if entry["share"]["device"]["model"] == "RC71L_RC71L"]
        self.assertEqual(len(ally), catalog.MAX_PER_DEVICE)
        # Most votes first, then the longest measurements.
        self.assertEqual(entries[0]["issue"], 3)
        self.assertEqual(entries[0]["votes"], 7)
        self.assertEqual(entries[1]["issue"], 900)
        self.assertEqual(entries[2]["share"]["battery"]["minutes"], catalog.MAX_PER_DEVICE + 5)
        # Scores are 👍 minus 👎; a disliked profile sinks below unvoted ones and is
        # the first to be cut, as are the shortest measurements.
        self.assertEqual(catalog.read_votes(root), {3: 7, 900: 2, 4: -3})
        kept = [entry["issue"] for entry in ally]
        self.assertNotIn(4, kept)
        self.assertNotIn(1, kept)

        games = catalog.parse_index(Path(root, "index.json").read_text(encoding="utf-8"))
        self.assertEqual(games[0]["count"], catalog.MAX_PER_DEVICE + 1)
        self.assertEqual(games[0]["devices"], ["RC71L_RC71L", "Galileo"])

    def test_votes_and_issue_are_validated(self):
        good = share.build_share(ShareTests.PROFILE, game={"appid": "1", "name": "A"})
        document = {"format": 1, "appid": "1", "profiles": [
            {"id": "1/12-x", "share": good, "votes": -4.5},
            {"id": "1/by-pr", "share": good, "votes": True},
        ]}
        entries = catalog.parse_game(json.dumps(document), "1")
        self.assertEqual([(e["issue"], e["votes"]) for e in entries], [(12, 0), (None, 0)])


class GithubAuthTests(unittest.TestCase):
    def test_token_is_stored_owner_only_and_validated(self):
        from game_profiles import github_auth

        directory = tempfile.mkdtemp(prefix="gp-gh-")
        self.assertIsNone(github_auth.load(directory))
        github_auth.save("ghu_" + "a" * 36, "some-user", directory)
        path = os.path.join(directory, github_auth.FILE_NAME)
        self.assertEqual(os.stat(path).st_mode & 0o777, 0o600)
        self.assertEqual(github_auth.load(directory)["login"], "some-user")
        self.assertIsNone(github_auth.load(directory)["refreshToken"])
        github_auth.save("ghu_" + "a" * 36, "some-user", directory, "ghr_" + "b" * 60, 1700000000000, True)
        saved = github_auth.load(directory)
        self.assertEqual(saved["refreshToken"], "ghr_" + "b" * 60)
        self.assertEqual(saved["expiresAt"], 1700000000000)
        self.assertIsNone(saved["refreshExpiresAt"])
        for token, login in (("short", "user"), ("ghu_" + "a" * 36, "bad login!"), ("x y" * 10, "user")):
            with self.assertRaises(ValueError):
                github_auth.save(token, login, directory)
        Path(path).write_text('{"token": "../../etc", "login": "u"}', encoding="utf-8")
        self.assertIsNone(github_auth.load(directory))
        github_auth.clear(directory)
        github_auth.clear(directory)
        self.assertFalse(os.path.exists(path))