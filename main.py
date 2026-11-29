"""Decky backend for Decky Game Profiles.

The backend owns persistence, power/display detection and the gamescope FSR
properties. Applying a profile is coordinated by the frontend, which can call
the public RPC methods of SimpleDeckyTDP and decky-lsfg-vk through Decky
Loader's `call_plugin_method` bridge.
"""

import asyncio
import sys

import decky

# Decky restarts a plugin by re-running this file inside the same Python
# process, so `game_profiles` would stay cached in sys.modules and edits to
# py_modules would not take effect. Drop them so a reload picks up fresh code.
for _stale in [name for name in list(sys.modules) if name.startswith("game_profiles")]:
    del sys.modules[_stale]

from game_profiles import detect, fsr, integrations, limits, store


class Plugin:
    watcher = None
    _task = None

    # ---- data ---------------------------------------------------------

    async def get_data(self):
        return store.load()

    async def save_data(self, data):
        return store.save(data)

    async def get_state(self):
        if self.watcher is None:
            self.watcher = detect.ModeWatcher()
        snapshot = self.watcher.snapshot()
        snapshot["profiles"] = store.load()
        return snapshot

    async def get_tdp_limits(self):
        return limits.tdp_limits()

    # ---- adapters -----------------------------------------------------

    async def apply_fsr(self, settings):
        return fsr.apply_fsr(settings or {})

    async def read_fsr_state(self):
        return fsr.read_fsr_state()

    async def write_tdp(self, appid, tdp):
        return integrations.write_tdp_profile(appid, tdp)

    async def write_lsfg(self, appid, game_name, config):
        return integrations.write_lsfg_profile(appid, game_name, config or {})

    async def reset_lsfg(self, appid):
        return integrations.reset_lsfg_profile(appid)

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

    async def _main(self):
        self.watcher = detect.ModeWatcher()
        store.load()  # warm up defaults; the file is written on first save
        decky.logger.info(
            f"Game Profiles started: mode={self.watcher.snapshot()['mode']}"
        )
        self._task = asyncio.get_event_loop().create_task(self._watch())

    async def _unload(self):
        if self._task:
            self._task.cancel()
            self._task = None
        decky.logger.info("Game Profiles unloaded")

    async def _uninstall(self):
        pass
