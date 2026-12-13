"""Decky backend for Decky Game Profiles.

The backend owns persistence, power/display detection and the gamescope FSR
properties. Applying a profile is coordinated by the frontend, which can call
the public RPC methods of SimpleDeckyTDP and decky-lsfg-vk through Decky
Loader's `call_plugin_method` bridge.
"""

import asyncio
import os
import sys

import decky

# Decky restarts a plugin by re-running this file inside the same Python
# process, so `game_profiles` would stay cached in sys.modules and edits to
# py_modules would not take effect. Drop them so a reload picks up fresh code.
for _stale in [name for name in list(sys.modules) if name.startswith("game_profiles")]:
    del sys.modules[_stale]

from game_profiles import battery, catalog, detect, fps, fsr, github_auth, limits, share, store


class Plugin:
    watcher = None
    battery = None
    _task = None
    _battery_task = None
    fps = None

    # ---- data ---------------------------------------------------------

    async def get_data(self):
        return store.load()

    async def save_data(self, data):
        saved = store.save(data)
        if self.battery is not None:
            self.battery.enabled = bool(saved.get("settings", {}).get("batteryLog", True))
        if self.fps is not None:
            self.fps.enabled = bool(saved.get("settings", {}).get("batteryLog", True))
        return saved

    # ---- battery log --------------------------------------------------

    async def set_battery_context(self, appid, game, profile_id, profile_name):
        if self.battery is not None:
            self.battery.set_context(appid, game, profile_id, profile_name)
        if self.fps is not None:
            self.fps.set_context(appid, game, profile_id, profile_name)

    async def get_battery(self, appid=None):
        if self.battery is None:
            return None
        return self.battery.summary(appid)

    async def get_battery_history(self, seconds=3600):
        if self.battery is None:
            return []
        return self.battery.history_points(seconds)

    async def reset_battery_stats(self, appid=None):
        if self.battery is None:
            return False
        return self.battery.reset(appid)

    # ---- frame rate log -----------------------------------------------

    async def get_fps(self, appid=None):
        if self.fps is None:
            return None
        return self.fps.summary(appid)

    async def reset_fps_stats(self, appid=None):
        if self.fps is None:
            return False
        return self.fps.reset(appid)

    async def get_state(self):
        if self.watcher is None:
            self.watcher = detect.ModeWatcher()
        snapshot = self.watcher.snapshot()
        snapshot["profiles"] = store.load()
        return snapshot

    async def get_loader_version(self):
        """Decky Loader version, e.g. "v3.3.1"; None when unknown."""
        version = getattr(decky, "DECKY_VERSION", None)
        if version:
            return str(version)
        path = os.path.join(getattr(decky, "DECKY_HOME", ""), "services", ".loader.version")
        try:
            with open(path, "r", encoding="utf-8") as handle:
                return handle.read().strip() or None
        except OSError:
            return None

    async def get_tdp_limits(self):
        return limits.tdp_limits()

    # ---- shared profiles ----------------------------------------------

    def _build_share(self, profile_id, appid=None, game_name=None, notes=""):
        data = store.load()
        profile = next((item for item in data["profiles"] if item["id"] == profile_id), None)
        if profile is None:
            raise share.ShareError("The profile no longer exists.")
        # A game profile is shared with its game; a global one with the running game, if any.
        appid = profile.get("gameId") or (str(appid) if appid and str(appid).isdigit() else None)
        game = None
        if appid:
            game = {"appid": appid, "name": data["games"].get(appid, {}).get("name") or game_name or appid}
        battery_estimate = None
        if self.battery is not None:
            snapshot = self.battery.summary(appid).get("battery") or {}
            battery_estimate = share.battery_estimate(
                self.battery.battery_entries(profile_id, appid), snapshot.get("full_wh")
            )
        fps_estimate = None
        if self.fps is not None:
            fps_estimate = fps.share_estimate(self.fps.profile_entries(profile_id, appid))
        return share.build_share(
            profile,
            fps=fps_estimate,
            game=game,
            device=share.current_device(),
            battery=battery_estimate,
            notes=notes or "",
            plugin=getattr(decky, "DECKY_PLUGIN_VERSION", None),
        )

    async def export_profile(self, profile_id, appid=None, game_name=None, notes=""):
        """{ok, share, code} for one of our profiles, or {ok: False, error}."""
        try:
            built = self._build_share(profile_id, appid, game_name, notes)
            return {"ok": True, "share": built, "code": share.encode(built)}
        except share.ShareError as error:
            return {"ok": False, "error": str(error)}

    async def save_share_file(self, profile_id, appid=None, game_name=None, notes=""):
        try:
            built = self._build_share(profile_id, appid, game_name, notes)
            return {"ok": True, "path": share.save_file(built, share.share_dir())}
        except share.ShareError as error:
            return {"ok": False, "error": str(error)}
        except OSError as error:
            decky.logger.warning(f"game-profiles: could not save share file: {error}")
            return {"ok": False, "error": "Could not save the file."}

    async def decode_share(self, text):
        try:
            return {"ok": True, "share": share.parse_text(text)}
        except share.ShareError as error:
            return {"ok": False, "error": str(error)}

    async def list_share_files(self):
        directory = share.share_dir()
        return {"dir": directory, "files": share.list_files(directory)}

    # ---- community catalog ---------------------------------------------
    # The frontend downloads (fetchNoCors has the loader's certificates); the
    # backend validates, caches the last good copy and serves it offline.

    def _catalog_result(self, key, text):
        if key == "index":
            return {"ok": True, "games": catalog.parse_index(text)}
        return {"ok": True, "profiles": catalog.parse_game(text, key)}

    async def catalog_parse(self, key, text):
        try:
            result = self._catalog_result(str(key), text)
        except catalog.CatalogError as error:
            return {"ok": False, "error": str(error)}
        try:
            catalog.write_cache(store.settings_dir(), str(key), text)
        except OSError as error:
            decky.logger.warning(f"game-profiles: could not cache catalog {key}: {error}")
        return result

    async def catalog_cached(self, key):
        try:
            text, mtime = catalog.read_cache(store.settings_dir(), str(key))
            if text is None:
                return {"ok": False, "error": "Offline and no saved copy of the catalog."}
            return {**self._catalog_result(str(key), text), "age": catalog.age_seconds(mtime)}
        except catalog.CatalogError as error:
            return {"ok": False, "error": str(error)}

    # ---- GitHub sign-in (catalog publishing) ---------------------------

    async def get_github_auth(self):
        """The saved sign-in (token, refresh token, expiry) or None."""
        return github_auth.load()

    async def set_github_auth(self, token, login, refresh_token=None, expires_at=None, refresh_expires_at=None):
        try:
            saved = github_auth.save(token, login, None, refresh_token, expires_at, refresh_expires_at)
            return {"ok": True, **saved}
        except (ValueError, OSError) as error:
            decky.logger.warning(f"game-profiles: could not save the GitHub sign-in: {error}")
            return {"ok": False}

    async def clear_github_auth(self):
        return github_auth.clear()

    async def get_device(self):
        return share.current_device()

    # ---- adapters -----------------------------------------------------

    async def apply_fsr(self, settings):
        return fsr.apply_fsr(settings or {})

    async def read_fsr_state(self):
        return fsr.read_fsr_state()

    async def log(self, level, message):
        logger = decky.logger
        getattr(logger, level if level in ("info", "warning", "error") else "info")(
            f"[game-profiles] {message}"
        )

    # ---- lifecycle ----------------------------------------------------

    async def _watch(self):
        while True:
            try:
                if self.watcher is None:
                    self.watcher = detect.ModeWatcher()
                if self.watcher.poll():
                    snapshot = self.watcher.snapshot()
                    decky.logger.info(
                        f"game-profiles: mode -> {snapshot['mode']} "
                        f"(ac={snapshot['ac']}, external={snapshot['external']})"
                    )
                    await decky.emit("game_profiles_mode", snapshot)
            except Exception as error:
                decky.logger.error(f"game-profiles: watcher error: {error}")
            await asyncio.sleep(detect.POLL_INTERVAL_S)

    async def _sample_battery(self):
        while True:
            try:
                await asyncio.get_event_loop().run_in_executor(None, self.battery.sample)
            except Exception as error:
                decky.logger.error(f"game-profiles: battery sample error: {error}")
            await asyncio.sleep(battery.SAMPLE_INTERVAL_S)

    async def _main(self):
        self.watcher = detect.ModeWatcher()
        data = store.load()  # warm up defaults; the file is written on first save
        self.battery = battery.BatteryLogger()
        self.battery.enabled = bool(data.get("settings", {}).get("batteryLog", True))
        decky.logger.info(
            f"Game Profiles started: mode={self.watcher.snapshot()['mode']}"
        )
        self._task = asyncio.get_event_loop().create_task(self._watch())
        self._battery_task = asyncio.get_event_loop().create_task(self._sample_battery())
        # Frame rate shares the power logging switch: both measure how a profile does.
        self.fps = fps.FpsLogger()
        self.fps.enabled = self.battery.enabled
        self.fps.start()

    async def _unload(self):
        for task in (self._task, self._battery_task):
            if task:
                task.cancel()
        self._task = None
        self._battery_task = None
        if self.battery is not None:
            self.battery.flush()
        if self.fps is not None:
            self.fps.stop()
        decky.logger.info("Game Profiles unloaded")

    async def _uninstall(self):
        pass
