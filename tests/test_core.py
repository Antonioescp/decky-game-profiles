"""Unit tests for the decky-independent backend logic.

Run with: python3 -m unittest discover -s tests -v
"""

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

from game_profiles import detect, integrations, limits, store  # noqa: E402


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

    def test_roundtrip(self):
        data = store.load()
        data["defaults"]["battery"] = "battery-performance"
        saved = store.save(data)
        self.assertEqual(store.load(), saved)

    def test_resolve_profile(self):
        data = store.load()
        per_game = store.resolve_profile(data, "battery", "123")
        self.assertEqual(per_game["id"], data["defaults"]["battery"])
        data["games"]["123"] = {"name": "Game", "byMode": {"battery": "ac-performance"}}
        self.assertEqual(store.resolve_profile(data, "battery", "123")["id"], "ac-performance")


class IntegrationTests(unittest.TestCase):
    def test_write_tdp_preserves_other_settings(self):
        with tempfile.TemporaryDirectory() as directory:
            settings_dir = Path(directory) / "settings" / "SimpleDeckyTDP"
            settings_dir.mkdir(parents=True)
            target = settings_dir / "settings.json"
            target.write_text(json.dumps({"advanced": {"foo": 1}, "tdpProfiles": {"default": {"tdp": 15}}}))

            original = integrations._decky_home
            integrations._decky_home = lambda: directory
            integrations._tdp_settings_path = None
            try:
                result = integrations.write_tdp_profile("123", 10)
                self.assertTrue(result["ok"])
                written = json.loads(target.read_text())
                self.assertEqual(written["advanced"], {"foo": 1})
                self.assertEqual(written["tdpProfiles"]["123"]["tdp"], 10)
                self.assertEqual(written["tdpProfiles"]["123-ac-power"]["tdp"], 10)
                self.assertTrue(written["enableTdpProfiles"])
            finally:
                integrations._decky_home = original
                integrations._tdp_settings_path = None

    def test_lsfg_roundtrip(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "conf.toml"
            original = integrations._lsfg_config_path
            integrations._lsfg_config_path = lambda: str(target)
            try:
                result = integrations.write_lsfg_profile("123", "Game", {"multiplier": 3, "flowScale": 0.6})
                self.assertTrue(result["ok"])
                content = target.read_text()
                self.assertIn("version = 2", content)
                self.assertIn("multiplier = 3", content)
                self.assertIn("flow_scale = 0.6", content)

                integrations.reset_lsfg_profile("123")
                self.assertNotIn("active_in", target.read_text())
            finally:
                integrations._lsfg_config_path = original

    def test_lsfg_refuses_to_overwrite_unparseable_config(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "conf.toml"
            original_text = "this is not valid toml = ["
            target.write_text(original_text)
            original = integrations._lsfg_config_path
            integrations._lsfg_config_path = lambda: str(target)
            try:
                result = integrations.write_lsfg_profile("123", "Game", {"multiplier": 2})
                self.assertFalse(result["ok"])
                self.assertEqual(target.read_text(), original_text)
            finally:
                integrations._lsfg_config_path = original


class TdpLimitsTest(unittest.TestCase):
    def test_steam_deck_capped_at_20(self):
        for name in ("Jupiter", "Galileo"):
            self.assertEqual(limits.tdp_limits(name)["max"], 20)

    def test_other_handheld_allows_40(self):
        result = limits.tdp_limits("ROG ALLY X")
        self.assertEqual(result["max"], 40)
        self.assertEqual(result["min"], 4)


if __name__ == "__main__":
    unittest.main()
