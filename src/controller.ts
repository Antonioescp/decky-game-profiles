/**
 * Single controller: mode detection events, profile resolution and applying
 * profiles through the other plugins' public RPC methods.
 */
import { addEventListener, callable, removeEventListener, toaster } from "@decky/api";
import { Router } from "@decky/ui";
import * as steam from "./steamSetting";
import type {
  ControllerState,
  GameEntry,
  Mode,
  ModeState,
  Profile,
  ProfilesData,
} from "./types";

const getData = callable<[], ProfilesData>("get_data");
const saveData = callable<[ProfilesData], ProfilesData>("save_data");
const getState = callable<[], ModeState>("get_state");
const getTdpLimits = callable<[], { min: number; max: number; device?: string }>("get_tdp_limits");
const applyFsrBackend = callable<[{ enabled: boolean; sharpness: number }], any>("apply_fsr");
const writeTdpBackend = callable<[string, number], any>("write_tdp");
const writeLsfgBackend = callable<[string, string, any], any>("write_lsfg");
const resetLsfgBackend = callable<[string], any>("reset_lsfg");
const callPluginMethod = callable<[pluginName: string, method: string, ...args: any[]], any>(
  "loader/call_plugin_method",
);
const getPlugins = callable<[], Array<{ name: string }>>("loader/get_plugins");
const backendLog = callable<[string, string], void>("log");

type ApplyReason = "load" | "mode" | "game" | "manual" | "settings";

function makeId() {
  return `profile-${Date.now().toString(36)}-${Math.floor(Math.random() * 1000)}`;
}

class Controller {
  state: ControllerState = {
    data: null,
    mode: null,
    gameId: null,
    gameName: null,
    activeProfileId: null,
    lastResult: "Cargando…",
    busy: false,
    tdpLimits: { min: 4, max: 40 },
  };

  private listeners = new Set<() => void>();
  private cleanups: Array<() => void> = [];
  private applying: Promise<void> = Promise.resolve();
  private lastKey = "";
  private pluginNames: string[] | null = null;
  private interval: ReturnType<typeof setInterval> | null = null;
  private settingsTimer: ReturnType<typeof setTimeout> | null = null;

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private set(patch: Partial<ControllerState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  private log(message: string, level: "info" | "warning" | "error" = "info") {
    backendLog(level, message).catch(() => {});
  }

  async init() {
    const modeListener = addEventListener<[ModeState]>("game_profiles_mode", (mode) => {
      this.set({ mode });
      this.requestApply("mode");
    });
    this.cleanups.push(() => removeEventListener("game_profiles_mode", modeListener));

    try {
      const registration = (SteamClient as any)?.GameSessions?.RegisterForAppLifetimeNotifications?.(
        (notification: any) => {
          if (notification?.bRunning) this.requestApply("game");
        },
      );
      if (registration?.unregister) this.cleanups.push(() => registration.unregister());
    } catch (error) {
      this.log(`could not subscribe to game lifetime: ${error}`, "warning");
    }

    try {
      const [data, mode] = await Promise.all([getData(), getState()]);
      this.set({ data, mode, gameId: this.currentGameId(), gameName: this.currentGameName() });
      await this.refreshTdpLimits();
      this.requestApply("load");
    } catch (error) {
      this.set({ lastResult: `Error al cargar: ${error}` });
    }

    // Fallback: lifetime notifications are not always delivered on SteamOS.
    this.interval = setInterval(() => {
      const id = this.currentGameId();
      if (id !== this.state.gameId) {
        this.set({ gameId: id, gameName: this.currentGameName() });
        this.requestApply("game");
      }
    }, 2000);
  }

  dispose() {
    if (this.interval) clearInterval(this.interval);
    if (this.settingsTimer) clearTimeout(this.settingsTimer);
    this.interval = null;
    this.settingsTimer = null;
    this.cleanups.forEach((cleanup) => cleanup());
    this.cleanups = [];
  }

  private currentGameId(): string {
    try {
      const app = (Router as any).MainRunningApp;
      return app ? String(app.appid) : "default";
    } catch {
      return "default";
    }
  }

  private currentGameName(): string {
    try {
      const app = (Router as any).MainRunningApp;
      return app?.display_name || (app ? String(app.appid) : "Escritorio");
    } catch {
      return "Escritorio";
    }
  }

  private async refreshTdpLimits() {
    let min = 4;
    let max = 40;
    try {
      const limits = await getTdpLimits();
      if (limits && Number.isFinite(limits.min) && Number.isFinite(limits.max) && limits.max >= limits.min) {
        min = Math.max(1, Math.round(limits.min));
        max = Math.round(limits.max);
      }
    } catch (error) {
      this.log(`could not read device TDP limits: ${error}`, "warning");
    }

    // Intel/Lenovo devices expose a tighter range from SimpleDeckyTDP.
    const settings = await this.callOther(["tdp"], "get_settings");
    if (settings.ok && settings.result && typeof settings.result === "object") {
      const remoteMin = Number((settings.result as any).minTdp);
      const remoteMax = Number((settings.result as any).maxTdp);
      if (Number.isFinite(remoteMin) && remoteMin > 0) min = Math.max(min, Math.round(remoteMin));
      if (Number.isFinite(remoteMax) && remoteMax > 0) max = Math.min(max, Math.round(remoteMax));
    }
    if (max < min) max = min;
    this.set({ tdpLimits: { min, max } });
  }

  private scheduleApply(reason: ApplyReason, delay = 400) {
    if (this.settingsTimer) clearTimeout(this.settingsTimer);
    this.settingsTimer = setTimeout(() => {
      this.settingsTimer = null;
      this.requestApply(reason);
    }, delay);
  }

  private async otherPluginNames(): Promise<string[]> {
    if (this.pluginNames) return this.pluginNames;
    // Real plugin.json names plus the repository slug as a fallback.
    const names = ["SimpleDeckyTDP", "Decky LSFG-VK", "decky-lsfg-vk"];
    try {
      const installed = await getPlugins();
      for (const plugin of installed || []) {
        const name = String(plugin.name || "");
        const lower = name.toLowerCase();
        if (lower.includes("tdp") && !names.includes(name)) names.unshift(name);
        if ((lower.includes("lsfg") || lower.includes("lossless")) && !names.includes(name)) {
          names.push(name);
        }
      }
    } catch (error) {
      this.log(`plugin discovery failed: ${error}`, "warning");
    }
    this.pluginNames = names;
    return names;
  }

  private async callOther(prefixes: string[], method: string, ...args: any[]): Promise<{ ok: boolean; result?: any }> {
    const names = await this.otherPluginNames();
    const candidates = names.filter((name) => {
      const lower = name.toLowerCase();
      return prefixes.some((prefix) => lower.includes(prefix));
    });
    for (const name of candidates) {
      try {
        const result = await callPluginMethod(name, method, ...args);
        return { ok: true, result };
      } catch (error) {
        this.log(`${name}.${method} failed: ${error}`, "warning");
      }
    }
    return { ok: false };
  }

  requestApply(reason: ApplyReason): Promise<void> {
    this.applying = this.applying
      .then(() => this.apply(reason))
      .catch((error) => this.log(`apply failed: ${error}`, "error"));
    return this.applying;
  }

  resolveProfile(data: ProfilesData, mode: Mode, appid: string): Profile | null {
    const game = data.games?.[appid];
    const id = game?.byMode?.[mode] || data.defaults?.[mode];
    const byId = data.profiles.find((profile) => profile.id === id);
    if (byId) return byId;
    return data.profiles.find((profile) => profile.modes.includes(mode)) || data.profiles[0] || null;
  }

  private async apply(reason: ApplyReason) {
    const { data, mode } = this.state;
    if (!data || !mode) return;

    const appid = this.currentGameId();
    const profile = this.resolveProfile(data, mode.mode, appid);
    if (!profile) {
      this.set({ lastResult: "No hay perfiles configurados" });
      return;
    }

    // Auto-apply can be disabled; manual and settings changes still apply.
    if (!data.settings.autoApply && reason !== "manual" && reason !== "settings") {
      this.set({
        activeProfileId: profile.id,
        gameId: appid,
        gameName: this.currentGameName(),
        lastResult: `${profile.name} · aplicación automática desactivada`,
      });
      return;
    }

    const key = `${mode.mode}|${appid}|${profile.id}`;
    if (key === this.lastKey && reason !== "manual" && reason !== "load" && reason !== "settings") return;
    this.lastKey = key;
    this.set({ busy: true, activeProfileId: profile.id, gameId: appid, gameName: this.currentGameName() });

    const notes: string[] = [];
    try {
      // 1. TDP: prefer SimpleDeckyTDP's RPC, fall back to its settings file.
      try {
        notes.push(await this.applyTdp(appid, profile.tdp));
      } catch (error) {
        notes.push(`TDP error: ${error}`);
      }

      // 2. Lossless Scaling: enable/disable this game's lsfg-vk profile.
      if (appid !== "default") {
        try {
          if (profile.lsfg.enabled) {
            const payload = {
              multiplier: profile.lsfg.multiplier,
              flow_scale: profile.lsfg.flowScale,
              performance_mode: false,
              pacing_mode: "vsync",
              override_present_mode: true,
              preserve_swapchain_image_count: false,
            };
            const called = await this.callOther(["lsfg", "lossless"], "update_game_config", appid, this.currentGameName(), payload);
            if (!called.ok) {
              await writeLsfgBackend(appid, this.currentGameName(), payload);
            }
            notes.push(`LSFG x${profile.lsfg.multiplier}`);
          } else {
            const called = await this.callOther(["lsfg", "lossless"], "reset_game_config", appid);
            if (!called.ok) await resetLsfgBackend(appid);
            notes.push("LSFG off");
          }
        } catch (error) {
          notes.push(`LSFG error: ${error}`);
        }
      }

      // 3. Steam FSR filter (gamescope atoms). Only for profiles that also lower
      //    the TDP: this filter exists to recover sharpness after rendering at a
      //    lower resolution, so profiles that tune nothing must not fight with
      //    whatever the user picked in the QAM.
      if (profile.tdp !== undefined && profile.tdp !== null) {
        try {
          const fsrResult = await applyFsrBackend({
            enabled: profile.fsr.enabled,
            sharpness: profile.fsr.sharpness,
          });
          notes.push(fsrResult?.ok ? `FSR ${profile.fsr.enabled ? "on" : "off"}` : `FSR error: ${fsrResult?.error || "?"}`);
        } catch (error) {
          notes.push(`FSR error: ${error}`);
        }
      } else {
        notes.push("FSR sin cambios (perfil sin TDP)");
      }

      // 4. Resolution (global Steam maximum). "Native" must also be written,
      // otherwise switching to a Native profile keeps the previous resolution.
      try {
        const resolution = profile.resolution || "Native";
        const result = await steam.writeResolution(resolution);
        notes.push(result.ok ? resolution : `Res error: ${result.reason}`);
      } catch (error) {
        notes.push(`Res error: ${error}`);
      }

      const message = `${profile.name} · ${notes.join(" · ")}`;
      this.set({ lastResult: message });
      try {
        // Re-read before saving so a profile edit made while applying is kept.
        const fresh = await getData();
        const saved = await saveData({ ...fresh, state: { lastApplied: key, lastResult: message } });
        this.set({ data: saved });
      } catch (error) {
        this.log(`could not persist apply state: ${error}`, "warning");
      }
      if (reason === "manual") {
        toaster.toast({ title: "Game Profiles", body: message });
      }
    } catch (error) {
      // Allow the next mode/game event to retry the same profile.
      this.lastKey = "";
      this.set({ lastResult: `Error al aplicar: ${error}` });
      throw error;
    } finally {
      this.set({ busy: false });
    }
  }

  private async applyTdp(appid: string, tdp: number): Promise<string> {
    const { min, max } = this.state.tdpLimits;
    const safeTdp = Math.min(max, Math.max(min, Math.round(tdp)));
    const limited = safeTdp !== tdp ? ` (límite ${max}W)` : "";

    // SimpleDeckyTDP runs as root, so writing its settings file directly may
    // fail on device. Its public RPC is the primary path; the file writer is
    // the fallback when the plugin is not installed or lacks these methods.
    const settings = await this.callOther(["tdp"], "get_settings");
    if (settings.ok && settings.result && typeof settings.result === "object") {
      const current = (settings.result as any).tdpProfiles;
      const profiles: Record<string, any> = current && typeof current === "object" ? { ...current } : {};
      for (const key of [appid, `${appid}-ac-power`]) {
        const profile = profiles[key];
        profiles[key] = { ...(profile && typeof profile === "object" ? profile : {}), tdp: safeTdp };
      }
      const savedProfiles = await this.callOther(["tdp"], "set_setting", "tdpProfiles", profiles);
      const savedEnabled = await this.callOther(["tdp"], "set_setting", "enableTdpProfiles", true);
      if (savedProfiles.ok && savedEnabled.ok) {
        const check = await this.callOther(["tdp"], "get_settings");
        const data = check.ok && check.result && typeof check.result === "object" ? (check.result as any) : null;
        const verified = data?.tdpProfiles?.[appid]?.tdp === safeTdp && data?.enableTdpProfiles === true;
        if (verified) {
          const polled = await this.callOther(["tdp"], "poll_tdp", appid);
          return polled.ok ? `TDP ${safeTdp}W${limited}` : `TDP ${safeTdp}W${limited} (sin repoll)`;
        }
      }
    }

    const written = await writeTdpBackend(appid, safeTdp);
    if (!written?.ok) {
      return `TDP error: ${written?.error || "desconocido"}`;
    }
    const polled = await this.callOther(["tdp"], "poll_tdp", appid);
    return polled.ok ? `TDP ${safeTdp}W${limited}` : `TDP ${safeTdp}W${limited} (sin repoll)`;
  }

  // ---- mutations -----------------------------------------------------

  private async commit(data: ProfilesData) {
    const saved = await saveData(data);
    this.set({ data: saved });
    return saved;
  }

  async setAutoApply(enabled: boolean) {
    if (!this.state.data) return;
    await this.commit({ ...this.state.data, settings: { autoApply: enabled } });
    if (enabled) this.requestApply("settings");
  }

  async updateProfile(id: string, patch: Partial<Profile>) {
    if (!this.state.data) return;
    const profiles = this.state.data.profiles.map((profile) =>
      profile.id === id ? { ...profile, ...patch } : profile,
    );
    await this.commit({ ...this.state.data, profiles });
    this.lastKey = "";
    // Sliders fire on every tick: debounce the (expensive) apply.
    if (this.state.data.settings.autoApply) this.scheduleApply("settings");
  }

  async createProfile(mode: Mode) {
    if (!this.state.data) return;
    const base = this.state.data.profiles[0];
    const profile: Profile = {
      ...base,
      id: makeId(),
      name: `Nuevo perfil ${mode}`,
      modes: [mode],
    };
    await this.commit({ ...this.state.data, profiles: [...this.state.data.profiles, profile] });
    return profile.id;
  }

  async deleteProfile(id: string) {
    const data = this.state.data;
    if (!data || data.profiles.length <= 1) return;
    const defaults = { ...data.defaults };
    for (const mode of ["battery", "ac", "docked"] as Mode[]) {
      if (defaults[mode] === id) {
        const replacement = data.profiles.find((profile) => profile.id !== id && profile.modes.includes(mode));
        if (replacement) defaults[mode] = replacement.id;
      }
    }
    const games: Record<string, GameEntry> = {};
    for (const [appid, game] of Object.entries(data.games)) {
      const byMode = { ...game.byMode };
      for (const mode of ["battery", "ac", "docked"] as Mode[]) {
        if (byMode[mode] === id) delete byMode[mode];
      }
      games[appid] = { ...game, byMode };
    }
    await this.commit({ ...data, profiles: data.profiles.filter((profile) => profile.id !== id), defaults, games });
    this.lastKey = "";
  }

  async setDefault(mode: Mode, id: string) {
    if (!this.state.data) return;
    await this.commit({ ...this.state.data, defaults: { ...this.state.data.defaults, [mode]: id } });
    this.lastKey = "";
  }

  async assignGame(appid: string, mode: Mode, id: string | null, apply = false) {
    if (!this.state.data) return;
    const games = { ...this.state.data.games };
    const existing = games[appid] || { name: this.currentGameName(), byMode: {} };
    const byMode = { ...existing.byMode };
    if (id) byMode[mode] = id;
    else delete byMode[mode];
    games[appid] = { ...existing, name: existing.name || this.currentGameName(), byMode };
    await this.commit({ ...this.state.data, games });
    this.lastKey = "";
    if (apply) this.requestApply("settings");
  }

  async saveCurrentGame() {
    const appid = this.currentGameId();
    if (appid === "default") {
      this.set({ lastResult: "Inicia un juego para guardar su configuración" });
      return;
    }
    const profileId = this.state.activeProfileId;
    if (!profileId || !this.state.mode) return;
    await this.assignGame(appid, this.state.mode.mode, profileId, false);
    this.set({ lastResult: `Configuración guardada para ${this.currentGameName()}` });
  }
}

export const controller = new Controller();
