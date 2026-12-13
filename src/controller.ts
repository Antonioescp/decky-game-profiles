/**
 * Single controller: mode detection events, profile resolution and applying
 * profiles through the other plugins' public RPC methods.
 */
import { addEventListener, callable, fetchNoCors, removeEventListener, toaster } from "@decky/api";
import { Router } from "@decky/ui";
import * as steam from "./steamSetting";
import type {
  Page,
  ControllerState,
  GameEntry,
  Mode,
  ApplyNote,
  BatteryPoint,
  BatterySummary,
  FpsSummary,
  CatalogEntry,
  CatalogGame,
  CatalogResult,
  DeviceInfo,
  LsfgCheck,
  ModeState,
  Profile,
  ProfilesData,
  SdtdpSettings,
  SharedProfile,
  ShareResult,
  TdpCapabilities,
  TdpLimits,
  ViewMode,
} from "./types";
import { LSFG_FLAGS, MODES, MODE_LABELS, isGlobal, usableBy } from "./types";
import { DEFAULT_PROFILE_NAMES, setLanguage, systemLanguage, t, type Language } from "./i18n";
import { RULES, evaluate, usable, type CompatId, type CompatResult } from "./compat";
import { catalogUrl } from "./catalog";
import * as github from "./github";

const getData = callable<[], ProfilesData>("get_data");
const saveData = callable<[ProfilesData], ProfilesData>("save_data");
const getState = callable<[], ModeState>("get_state");
const getTdpLimits = callable<[], { min: number; max: number; device?: string; firmware?: TdpLimits["firmware"] }>(
  "get_tdp_limits",
);
const applyFsrBackend = callable<[{ enabled: boolean; sharpness: number }], any>("apply_fsr");

// `callable()` from @decky/api is bound to THIS plugin: a route like
// "loader/call_plugin_method" would be looked up as a method of our own
// backend. Loader routes and other plugins' methods go through the loader's
// websocket router instead, which spreads the arguments after the method name.
function deckyBackend(): { call: (route: string, ...args: any[]) => Promise<any> } {
  const backend = (window as any).DeckyBackend;
  if (!backend?.call) throw new Error("DeckyBackend no disponible");
  return backend;
}
const callPluginMethod = (pluginName: string, method: string, ...args: any[]) =>
  deckyBackend().call("loader/call_plugin_method", pluginName, method, ...args);
const getPlugins = (): Promise<Array<{ name: string; version?: string; disabled?: boolean }>> =>
  deckyBackend().call("loader/get_plugins");
const getLoaderVersion = callable<[], string | null>("get_loader_version");
const backendLog = callable<[string, string], void>("log");
const setBatteryContext = callable<[string, string, string, string], void>("set_battery_context");
const getBattery = callable<[string | null], BatterySummary | null>("get_battery");
const getBatteryHistory = callable<[number], BatteryPoint[]>("get_battery_history");
const resetBatteryStats = callable<[string | null], boolean>("reset_battery_stats");
const getFps = callable<[string | null], FpsSummary | null>("get_fps");
const resetFpsStats = callable<[string | null], boolean>("reset_fps_stats");
const exportProfileBackend = callable<
  [string, string | null, string | null, string],
  ShareResult<{ share: SharedProfile; code: string }>
>("export_profile");
const saveShareFileBackend = callable<[string, string | null, string | null, string], ShareResult<{ path: string }>>(
  "save_share_file",
);
const decodeShareBackend = callable<[string], ShareResult<{ share: SharedProfile }>>("decode_share");
const listShareFilesBackend = callable<
  [],
  { dir: string; files: Array<{ file: string; share?: SharedProfile; error?: string }> }
>("list_share_files");
const getDevice = callable<[], DeviceInfo>("get_device");
interface SavedGithubAuth {
  token: string;
  login: string;
  refreshToken: string | null;
  expiresAt: number | null;
  refreshExpiresAt: number | null;
}
const getGithubAuth = callable<[], SavedGithubAuth | null>("get_github_auth");
const setGithubAuth = callable<[string, string, string | null, number | null, number | null], { ok: boolean }>(
  "set_github_auth",
);
const saveGithubTokens = (tokens: github.TokenBundle, login: string) =>
  setGithubAuth(tokens.token, login, tokens.refreshToken, tokens.expiresAt, tokens.refreshExpiresAt);
// Renew a little before GitHub's expiry, not on the failed request.
const TOKEN_MARGIN_MS = 60 * 1000;
const clearGithubAuth = callable<[], boolean>("clear_github_auth");
const catalogParse = callable<[string, string], CatalogResult<{ games?: CatalogGame[]; profiles?: CatalogEntry[] }>>(
  "catalog_parse",
);
const catalogCached = callable<[string], CatalogResult<{ games?: CatalogGame[]; profiles?: CatalogEntry[] }>>(
  "catalog_cached",
);
const CATALOG_TIMEOUT_MS = 10000;
const CATALOG_CACHE_MS = 5 * 60 * 1000;

type ApplyReason = "load" | "mode" | "game" | "manual" | "settings";

// Result fragments are plain strings ("TDP 12W", "LSFG error: …"); the UI
// shows each as a chip, red when that step failed, yellow when it left the
// feature off.
function toNote(text: string): ApplyNote {
  // Notes arrive already translated, so match both languages.
  const failed = /error|no responde|no disponible|falló|not responding|unavailable|failed/i.test(text);
  const neutral = /sin cambios|unchanged/i.test(text);
  const off = !failed && /\boff\b/i.test(text);
  return { text, ok: failed ? false : neutral ? null : true, off };
}

// The decky-lsfg-vk launch wrapper, e.g. "~/lsfg %command%".
const LSFG_WRAPPER = "~/lsfg";
// SimpleDeckyTDP checks for a game change every 2 s and saves right away.
const TDP_GUARD_MS = 8000;
const TDP_PERSIST_ATTEMPTS = 2;
const TDP_CHECK_DELAYS_MS = [0, 500, 1500];
const LSFG_LAUNCH_RE = /(^|\s)(~|\/home\/[^/\s]+)\/lsfg\s+(.*\s)?%command%/;

/** Steam launch options of `appid`, or null when Steam does not answer. */
function readLaunchOptions(appid: string): Promise<string | null> {
  const id = Number(appid);
  const cached = (window as any).appDetailsStore?.GetAppDetails?.(id);
  if (cached && typeof cached.strLaunchOptions === "string") return Promise.resolve(cached.strLaunchOptions);
  return new Promise((resolve) => {
    let done = false;
    let registration: any = null;
    const finish = (value: string | null) => {
      if (done) return;
      done = true;
      // The callback can fire before RegisterForAppDetails returns.
      setTimeout(() => registration?.unregister?.(), 0);
      resolve(value);
    };
    setTimeout(() => finish(null), 3000);
    try {
      registration = (SteamClient as any).Apps.RegisterForAppDetails(id, (details: any) =>
        finish(typeof details?.strLaunchOptions === "string" ? details.strLaunchOptions : null),
      );
    } catch {
      finish(null);
    }
  });
}

/** Insert the lsfg wrapper in front of %command%, keeping any other options. */
function withLsfgWrapper(options: string): string {
  const trimmed = options.trim();
  if (!trimmed) return `${LSFG_WRAPPER} %command%`;
  // Already wrapped (single or doubled): keep as is, never insert a second copy.
  if (LSFG_LAUNCH_RE.test(trimmed)) return trimmed;
  if (trimmed.includes("%command%")) return trimmed.replace("%command%", `${LSFG_WRAPPER} %command%`);
  // Without %command% Steam appends the options as game arguments.
  return `${LSFG_WRAPPER} %command% ${trimmed}`;
}

/** Remove the lsfg wrapper, keeping %command% and any other options. */
function withoutLsfgWrapper(options: string): string {
  // The match swallows %command% (and options between the wrapper and it);
  // put them back, then tidy the whitespace left behind.
  return options.replace(LSFG_LAUNCH_RE, "$1$3%command%").replace(/\s{2,}/g, " ").trim();
}

// Mesa's Anti-Lag layer (VK_AMD_anti_lag) ships off; this variable turns it
// on for one game. Only games that use AMD Anti-Lag 2 call it.
const ANTI_LAG_ENV = "ENABLE_LAYER_MESA_ANTI_LAG=1";
const ANTI_LAG_RE = /(^|\s)ENABLE_LAYER_MESA_ANTI_LAG=1(?=\s|$)/g;

/** Put the Anti-Lag variable in front of the command, keeping everything else. */
export function withAntiLag(options: string): string {
  const trimmed = options.trim();
  if (trimmed.match(ANTI_LAG_RE)) return trimmed;
  if (!trimmed) return `${ANTI_LAG_ENV} %command%`;
  // An assignment at the start applies to the whole line, ~/lsfg included.
  if (trimmed.includes("%command%")) return `${ANTI_LAG_ENV} ${trimmed}`;
  // Without %command% Steam appends the options as game arguments.
  return `${ANTI_LAG_ENV} %command% ${trimmed}`;
}

/** Remove the Anti-Lag variable; a bare "%command%" left behind goes too. */
export function withoutAntiLag(options: string): string {
  const out = options.replace(ANTI_LAG_RE, "$1").replace(/\s{2,}/g, " ").trim();
  return out === "%command%" ? "" : out;
}

function makeId() {
  return `profile-${Date.now().toString(36)}-${Math.floor(Math.random() * 1000)}`;
}

class Controller {
  state: ControllerState = {
    data: null,
    mode: null,
    gameId: null,
    gameName: null,
    focusedGameId: null,
    focusedGameName: null,
    focusedLsfgCheck: null,
    activeProfileId: null,
    lastResult: "Loading…",
    lastNotes: [],
    lsfgCheck: null,
    editor: { profileId: null },
    page: "home",
    previousPage: null,
    chartSeconds: 3600,
    compat: [],
    busy: false,
    tdpLimits: { min: 4, max: 40, firmware: null },
    tdpCaps: null,
    github: { status: "off" },
  };

  private listeners = new Set<() => void>();
  private cleanups: Array<() => void> = [];
  private applying: Promise<void> = Promise.resolve();
  private lastKey = "";
  private pluginNames: string[] | null = null;
  private interval: ReturnType<typeof setInterval> | null = null;
  private settingsTimer: ReturnType<typeof setTimeout> | null = null;
  private tdpGuard: ReturnType<typeof setTimeout> | null = null;

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  setEditor(patch: Partial<ControllerState["editor"]>) {
    this.set({ editor: { ...this.state.editor, ...patch } });
  }

  /** Show a panel page; the editor opens on the active profile unless told otherwise. */
  setPage(page: Page, editProfileId?: string | null) {
    if (page === this.state.page && editProfileId === undefined) return;
    const editor = page === "edit" && editProfileId !== undefined ? { profileId: editProfileId } : this.state.editor;
    this.set({ page, previousPage: this.state.page, editor });
  }

  private set(patch: Partial<ControllerState>) {
    // Text is translated while rendering, so switch before listeners run.
    if (patch.data) setLanguage(patch.data.settings.language || systemLanguage());
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  private log(message: string, level: "info" | "warning" | "error" = "info") {
    backendLog(level, message).catch(() => {});
  }

  async init() {
    const modeListener = addEventListener<[ModeState]>("game_profiles_mode", (mode) => {
      this.set({ mode });
      // The firmware's TDP range can depend on the power source.
      this.refreshTdpLimits().finally(() => this.requestApply("mode"));
    });
    this.cleanups.push(() => removeEventListener("game_profiles_mode", modeListener));

    try {
      const registration = (SteamClient as any)?.GameSessions?.RegisterForAppLifetimeNotifications?.(
        (notification: any) => {
          if (notification?.bRunning) {
            this.requestApply("game");
            this.refreshLsfgCheck();
          }
        },
      );
      if (registration?.unregister) this.cleanups.push(() => registration.unregister());
    } catch (error) {
      this.log(`could not subscribe to game lifetime: ${error}`, "warning");
    }

    try {
      if (github.githubConfigured()) {
        getGithubAuth()
          .then((saved) => saved && this.set({ github: { status: "connected", login: saved.login } }))
          .catch(() => undefined);
      }
      const [data, mode] = await Promise.all([getData(), getState()]);
      this.set({
        data,
        mode,
        gameId: this.currentGameId(),
        gameName: this.currentGameName(),
        focusedGameId: this.focusedGameId(),
        focusedGameName: this.focusedGameName(),
      });
      // First run: follow Steam's language, then it is a normal setting.
      if (!data.settings.language) await this.setLanguage(systemLanguage(), false);
      await this.refreshTdpLimits();
      // Before the first apply, so an incompatible integration is skipped.
      await this.refreshCompat();
      this.requestApply("load");
      this.refreshLsfgCheck();
      this.refreshFocusedLsfgCheck();
    } catch (error) {
      this.set({ lastResult: t("Could not load: {error}", { error: String(error) }) });
    }

    // Fallback: lifetime notifications are not always delivered on SteamOS.
    this.interval = setInterval(() => {
      const id = this.currentGameId();
      if (id !== this.state.gameId) {
        this.set({ gameId: id, gameName: this.currentGameName() });
        this.requestApply("game");
        this.refreshLsfgCheck();
      }
      const focusedId = this.focusedGameId();
      if (focusedId !== this.state.focusedGameId) {
        this.set({ focusedGameId: focusedId, focusedGameName: this.focusedGameName() });
        this.refreshFocusedLsfgCheck();
        this.syncFocusedAntiLag();
      }
    }, 2000);
  }

  dispose() {
    if (this.interval) clearInterval(this.interval);
    if (this.settingsTimer) clearTimeout(this.settingsTimer);
    if (this.tdpGuard) clearTimeout(this.tdpGuard);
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

  /**
   * Display name for `appid`: the one saved, else the focused game page's
   * or the running game's when it is one of those, else the appid.
   */
  private nameForGame(appid: string): string {
    const saved = this.state.data?.games[appid]?.name;
    if (saved) return saved;
    if (appid === this.state.focusedGameId && this.state.focusedGameName) return this.state.focusedGameName;
    if (appid === this.state.gameId) return this.currentGameName();
    return appid;
  }

  private currentGameName(): string {
    try {
      const app = (Router as any).MainRunningApp;
      return app?.display_name || (app ? String(app.appid) : t("Desktop"));
    } catch {
      return "Desktop";
    }
  }

  /**
   * Appid of the game page focused in Big Picture. Steam keeps the current
   * route on the focused window instance as `m_locationPathname`; game pages
   * use `/library/app/<appid>` (or `/store/app/<appid>`). The library home
   * `/library/home` carries no appid, so this returns null there.
   */
  private focusedGameId(): string | null {
    try {
      const win =
        (window as any).SteamUIStore?.GetFocusedWindowInstance?.() ??
        (Router as any).WindowStore?.GamepadUIMainWindowInstance;
      if (!win) return null;
      const pathname = String(win.m_locationPathname ?? "");
      const match = pathname.match(/\/(?:library|store)\/app\/(\d+)/);
      return match ? match[1] : null;
    } catch {
      return null;
    }
  }

  private focusedGameName(): string | null {
    const appid = this.focusedGameId();
    if (!appid) return null;
    try {
      const overview = (window as any).appStore?.GetAppOverviewByAppID?.(Number(appid));
      return overview?.display_name || appid;
    } catch {
      return appid;
    }
  }

  private async refreshTdpLimits() {
    let min = 4;
    let max = 40;
    let firmware: TdpLimits["firmware"] = null;
    try {
      const limits = await getTdpLimits();
      if (limits && Number.isFinite(limits.min) && Number.isFinite(limits.max) && limits.max >= limits.min) {
        min = Math.max(1, Math.round(limits.min));
        max = Math.round(limits.max);
      }
      const range = (limits as any)?.firmware;
      if (range && Number.isFinite(range.min) && Number.isFinite(range.max)) firmware = range;
    } catch (error) {
      this.log(`could not read device TDP limits: ${error}`, "warning");
    }

    // The slider uses the range set in SimpleDeckyTDP; the defaults above are
    // only a fallback when it does not answer.
    const settings = await this.callOther(["tdp"], "get_settings");
    if (settings.ok && settings.result && typeof settings.result === "object") {
      const remoteMin = Number((settings.result as any).minTdp);
      const remoteMax = Number((settings.result as any).maxTdp);
      if (Number.isFinite(remoteMin) && remoteMin > 0) min = Math.round(remoteMin);
      if (Number.isFinite(remoteMax) && remoteMax > 0) max = Math.round(remoteMax);
    }
    if (max < min) max = min;
    this.set({ tdpLimits: { min, max, firmware } });
    await this.refreshTdpCaps(settings.ok ? (settings.result as any) : null);
  }

  /** GPU range, EPP / governor options and CPU features, for the expert editor. */
  private async refreshTdpCaps(settings: any) {
    if (!settings || typeof settings !== "object") return;
    const info = await this.callOther(["tdp"], "get_power_control_info");
    const power = info.ok && info.result && typeof info.result === "object" ? (info.result as any) : {};
    const caps: TdpCapabilities = {
      gpuMin: Number(settings.minGpuFrequency) || 0,
      gpuMax: Number(settings.maxGpuFrequency) || 0,
      scalingDriver: String(power.scalingDriver || ""),
      eppOptions: Array.isArray(power.eppOptions) ? power.eppOptions.filter((o: any) => o !== "custom") : [],
      governorOptions: Array.isArray(power.powerGovernorOptions) ? power.powerGovernorOptions : [],
      supportsCpuBoost: Boolean(power.supportsCpuBoost),
      supportsSmt: Boolean(power.supportsSmt),
    };
    this.set({ tdpCaps: caps });
  }

  /**
   * Push the profile's advanced SimpleDeckyTDP options into the same profile
   * key the TDP went to. Only options the profile sets are touched, and only
   * when SimpleDeckyTDP's stored value differs (SMT toggling is not free).
   * Returns the number of options written, or an error message.
   */
  private async applySdtdpExtras(
    sdtdp: SdtdpSettings | undefined,
    profileId: string,
    current: any,
  ): Promise<number | string> {
    if (!sdtdp || !Object.keys(sdtdp).length) return 0;
    const caps = this.state.tdpCaps;
    const stored = current && typeof current === "object" ? current : {};
    let written = 0;
    const call = async (method: string, ...args: any[]) => {
      const result = await this.callOther(["tdp"], method, ...args);
      if (!result.ok) throw new Error(method);
      written++;
    };
    try {
      if (sdtdp.gpuMode) {
        const [min, max] =
          sdtdp.gpuMode === "BATTERY"
            ? [-1, -1]
            : sdtdp.gpuMode === "BALANCE"
              ? [0, 0]
              : sdtdp.gpuMode === "PERFORMANCE"
                ? [-1, 0]
                : sdtdp.gpuMode === "FIXED"
                  ? [sdtdp.gpuFixed!, sdtdp.gpuFixed!]
                  : [sdtdp.gpuMin!, sdtdp.gpuMax!];
        const same =
          stored.gpuMode === sdtdp.gpuMode &&
          (sdtdp.gpuMode !== "FIXED" || stored.fixedGpuFrequency === sdtdp.gpuFixed) &&
          (sdtdp.gpuMode !== "RANGE" ||
            (stored.minGpuFrequency === sdtdp.gpuMin && stored.maxGpuFrequency === sdtdp.gpuMax));
        if (!same) await call("persist_gpu", min, max, profileId);
      }
      if (sdtdp.cpuBoost !== undefined && caps?.supportsCpuBoost !== false && stored.cpuBoost !== sdtdp.cpuBoost) {
        await call("persist_cpu_boost", sdtdp.cpuBoost, profileId);
      }
      if (sdtdp.smt !== undefined && caps?.supportsSmt !== false && stored.smt !== sdtdp.smt) {
        await call("persist_smt", sdtdp.smt, profileId);
      }
      const driver = caps?.scalingDriver;
      const controls = driver ? stored.powerControls?.[driver] || {} : {};
      if (sdtdp.governor && driver && controls.powerGovernor !== sdtdp.governor) {
        await call("set_power_governor", { scalingDriver: driver, powerGovernor: sdtdp.governor }, profileId);
      }
      if (sdtdp.epp && driver && controls.epp !== sdtdp.epp) {
        await call("set_epp", { scalingDriver: driver, epp: sdtdp.epp }, profileId);
      }
    } catch (error) {
      return t("SimpleDeckyTDP {error} failed", { error: String(error instanceof Error ? error.message : error) });
    }
    return written;
  }

  private scheduleApply(reason: ApplyReason, delay = 400) {
    if (this.settingsTimer) clearTimeout(this.settingsTimer);
    this.settingsTimer = setTimeout(() => {
      this.settingsTimer = null;
      this.requestApply(reason);
    }, delay);
  }

  // ---- compatibility ----------------------------------------------------

  private compatible(id: CompatId) {
    return usable(this.state.compat.find((result) => result.id === id));
  }

  private skipped(id: CompatId, label: string) {
    const result = this.state.compat.find((item) => item.id === id);
    const name = `${result?.name ?? ""} ${result?.version ?? ""}`.trim();
    return t("{label} skipped: {name} not compatible", { label, name });
  }

  /**
   * Check Decky Loader, SimpleDeckyTDP and decky-lsfg-vk: version against
   * the supported range, plus read-only API probes. Never throws.
   */
  async refreshCompat(): Promise<CompatResult[]> {
    const results: CompatResult[] = [];

    // Decky Loader: the router this plugin needs, and its version.
    let plugins: Array<{ name: string; version?: string; disabled?: boolean }> = [];
    let loaderProbe: string | null = "";
    try {
      plugins = (await getPlugins()) || [];
    } catch (error) {
      loaderProbe = t("loader/get_plugins failed ({error})", { error: String(error) });
    }
    if (!(window as any).DeckyBackend?.call) loaderProbe = t("window.DeckyBackend is missing");
    let loaderVersion: string | null = null;
    try {
      loaderVersion = await getLoaderVersion();
    } catch {
      loaderVersion = null;
    }
    results.push(evaluate(RULES.loader, loaderVersion, true, loaderProbe));

    const find = (match: (lower: string) => boolean) =>
      plugins.find((plugin) => !plugin.disabled && match(String(plugin.name || "").toLowerCase()));

    // SimpleDeckyTDP: get_settings must return its settings object.
    const tdp = find((name) => name.includes("simpledeckytdp") || name === "simple decky tdp");
    let tdpProbe: string | null = null;
    if (tdp) {
      const settings = await this.callOther(["tdp"], "get_settings");
      const value = settings.result as any;
      if (!settings.ok) tdpProbe = null;
      else if (!value || typeof value !== "object") tdpProbe = t("get_settings returns no settings");
      else if (
        value.tdpProfiles !== undefined &&
        (typeof value.tdpProfiles !== "object" || value.tdpProfiles === null)
      ) {
        tdpProbe = t("tdpProfiles has a different format");
      } else tdpProbe = "";
    }
    results.push(evaluate(RULES.tdp, tdp?.version ?? null, Boolean(tdp), tdpProbe));

    // decky-lsfg-vk: named profiles and a config with the fields we write.
    const lsfg = find((name) => name.includes("lsfg") || name.includes("lossless"));
    let lsfgProbe: string | null = null;
    if (lsfg) {
      const [profiles, config] = await Promise.all([
        this.callOther(["lsfg", "lossless"], "get_profiles"),
        this.callOther(["lsfg", "lossless"], "get_lsfg_config"),
      ]);
      const profilesValue = profiles.result as any;
      const configValue = (config.result as any)?.config;
      if (!profiles.ok && !config.ok) lsfgProbe = null;
      else if (!profiles.ok || !profilesValue?.success || typeof profilesValue.current_profile !== "string") {
        lsfgProbe = t("no named profiles (get_profiles)");
      } else if (
        !config.ok ||
        typeof configValue?.multiplier !== "number" ||
        typeof configValue?.flow_scale !== "number"
      ) {
        lsfgProbe = t("get_lsfg_config without multiplier / flow_scale");
      } else lsfgProbe = "";
    }
    results.push(evaluate(RULES.lsfg, lsfg?.version ?? null, Boolean(lsfg), lsfgProbe));

    for (const result of results) {
      if (result.status === "incompatible") this.log(`${result.name} ${result.version}: ${result.message}`, "warning");
    }
    this.set({ compat: results });
    return results;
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

  /**
   * Game assignment -> mode default -> any global profile available in the
   * mode. An assignment or default pointing at a profile not available in
   * `mode` ("Name and availability") or belonging to another game is skipped.
   */
  resolveProfile(data: ProfilesData, mode: Mode, appid: string): Profile | null {
    const available = (id: string | undefined) =>
      data.profiles.find((profile) => profile.id === id && profile.modes.includes(mode) && usableBy(profile, appid));
    return (
      available(data.games?.[appid]?.byMode?.[mode]) ||
      available(data.defaults?.[mode]) ||
      data.profiles.find((profile) => profile.modes.includes(mode) && isGlobal(profile)) ||
      data.profiles[0] ||
      null
    );
  }

  private async apply(reason: ApplyReason) {
    const { data, mode } = this.state;
    if (!data || !mode) return;

    const appid = this.currentGameId();
    const profile = this.resolveProfile(data, mode.mode, appid);
    if (!profile) {
      this.set({ lastResult: t("No profiles configured") });
      return;
    }

    // Battery drain is attributed to the profile in effect for this game and
    // mode, whether or not it is applied automatically.
    setBatteryContext(appid, this.currentGameName(), profile.id, profile.name).catch(() => {});

    // Auto-apply can be disabled; manual and settings changes still apply.
    if (!data.settings.autoApply && reason !== "manual" && reason !== "settings") {
      this.set({
        activeProfileId: profile.id,
        gameId: appid,
        gameName: this.currentGameName(),
        lastResult: `${profile.name} · ${t("automatic apply turned off")}`,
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
        notes.push(
          this.compatible("tdp")
            ? await this.applyTdp(appid, profile.tdp, mode.ac, profile.sdtdp)
            : this.skipped("tdp", "TDP"),
        );
      } catch (error) {
        notes.push(`TDP error: ${error}`);
      }

      // 2. Lossless Scaling through decky-lsfg-vk (0.12+). Its config is a
      //    set of named profiles; only the current one is used by the
      //    `~/lsfg %command%` launch wrapper, so the running game's settings
      //    are written there. Multiplier 1 means frame generation off.
      try {
        notes.push(this.compatible("lsfg") ? await this.applyLsfg(profile) : this.skipped("lsfg", "LSFG"));
      } catch (error) {
        notes.push(`LSFG error: ${error}`);
      }

      // 2b. Anti-Lag: a launch-time variable, so it takes effect next launch.
      if (appid !== "default") {
        try {
          const changed = await this.syncAntiLag(appid, Boolean(profile.antiLag));
          if (profile.antiLag || changed) {
            notes.push(
              `Anti-Lag ${profile.antiLag ? "on" : "off"}${changed ? ` · ${t("next launch")}` : ""}`,
            );
          }
        } catch (error) {
          notes.push(`Anti-Lag error: ${error}`);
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
          notes.push(
            fsrResult?.ok ? `FSR ${profile.fsr.enabled ? "on" : "off"}` : `FSR error: ${fsrResult?.error || "?"}`,
          );
        } catch (error) {
          notes.push(`FSR error: ${error}`);
        }
      } else {
        notes.push(t("FSR unchanged (profile without TDP)"));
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
      this.set({ lastResult: message, lastNotes: notes.map(toNote) });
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
      this.set({ lastResult: t("Could not apply: {error}", { error: String(error) }) });
      throw error;
    } finally {
      this.set({ busy: false });
    }
  }

  /**
   * SimpleDeckyTDP keeps its own copy of the TDP profiles in memory and, when
   * it notices a game change (every 2 s), saves that copy and applies it. A
   * stale copy can overwrite what was just applied, so look again after the
   * dust settles and re-apply once if it did. Skipped when another apply
   * started meanwhile.
   */
  private guardTdp(profileId: string, tdp: number, reapply: () => Promise<unknown>) {
    if (this.tdpGuard) clearTimeout(this.tdpGuard);
    const key = this.lastKey;
    this.tdpGuard = setTimeout(async () => {
      this.tdpGuard = null;
      if (!key || this.lastKey !== key || this.state.busy) return;
      const check = await this.callOther(["tdp"], "get_settings");
      const stored = (check.result as any)?.tdpProfiles?.[profileId];
      if (!check.ok || !stored || stored.tdp === tdp) return;
      this.log(`SimpleDeckyTDP overwrote ${profileId}: TDP ${stored.tdp} instead of ${tdp}; re-applying`, "warning");
      await reapply();
    }, TDP_GUARD_MS);
  }

  private async applyTdp(
    appid: string,
    tdp: number,
    ac: boolean,
    sdtdp?: SdtdpSettings,
    guard = true,
  ): Promise<string> {
    // Sent as is: SimpleDeckyTDP fits it to what the device accepts.
    const safeTdp = Math.round(tdp);
    const done = (extra = "") => `TDP ${safeTdp}W${extra}`;

    // SimpleDeckyTDP re-applies the profile of its active game id every poll
    // (15 s by default), so the TDP must land in the key it polls: with its
    // "AC power profiles" option on and the device on AC that is
    // `<appid>-ac-power`. persist_tdp merges that one key and applies it now.
    const settings = await this.callOther(["tdp"], "get_settings");
    const remote =
      settings.ok && settings.result && typeof settings.result === "object" ? (settings.result as any) : null;
    if (remote) {
      const advanced = remote.advanced && typeof remote.advanced === "object" ? remote.advanced : {};
      const acProfiles = ac && Boolean(advanced.acPowerProfiles);
      const profileId = acProfiles ? `${appid}-ac-power` : appid;
      const forcedMax =
        acProfiles && Boolean(advanced.maxTdpOnAcPower) ? ` (${t("SimpleDeckyTDP forces the maximum on AC")})` : "";

      const enabling = remote.enableTdpProfiles !== true;
      if (enabling) await this.callOther(["tdp"], "set_setting", "enableTdpProfiles", true);
      // SimpleDeckyTDP saves asynchronously, and its 2 s game poll can write a
      // stale copy over ours: look a few times, and persist once more if the
      // value still did not stick.
      let stored: any = null;
      for (let attempt = 0; attempt < TDP_PERSIST_ATTEMPTS && stored?.tdp !== safeTdp; attempt++) {
        const persisted = await this.callOther(["tdp"], "persist_tdp", safeTdp, profileId);
        if (!persisted.ok) break;
        for (const wait of TDP_CHECK_DELAYS_MS) {
          if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
          const check = await this.callOther(["tdp"], "get_settings");
          stored = (check.result as any)?.tdpProfiles?.[profileId];
          if (stored?.tdp === safeTdp) break;
        }
      }
      if (stored?.tdp === safeTdp) {
        const extras = await this.applySdtdpExtras(sdtdp, profileId, stored);
        const after = await this.callOther(["tdp"], "get_settings");
        const profiles = (after.result as any)?.tdpProfiles;
        if (after.ok && profiles && typeof profiles === "object") this.syncSdtdpPanel(profiles, enabling);
        // With "max TDP on AC" SimpleDeckyTDP changes the TDP on purpose: leave it.
        if (guard && !forcedMax) this.guardTdp(profileId, safeTdp, () => this.applyTdp(appid, tdp, ac, sdtdp, false));
        const extraNote =
          typeof extras === "string" ? ` · ${extras}` : Object.keys(sdtdp || {}).length ? ` + ${t("advanced")}` : "";
        return done(forcedMax + extraNote);
      }
      this.log(`SimpleDeckyTDP did not keep TDP ${safeTdp} for ${profileId} (has ${stored?.tdp})`, "warning");
      return `TDP error: ${t("SimpleDeckyTDP did not keep the TDP")}`;
    }
    // Only SimpleDeckyTDP's public RPC is used: its files are its own business.
    return `TDP error: ${t("SimpleDeckyTDP is not responding")}`;
  }

  /**
   * Check that Lossless Scaling can work for the running game: decky-lsfg-vk
   * answers, lsfg-vk and Lossless.dll are installed, and the game launches
   * through the `~/lsfg` wrapper. Never throws.
   */
  async refreshLsfgCheck(): Promise<LsfgCheck> {
    const appid = this.currentGameId();
    const result = (problem: string | null, fixable = false, ready = false): LsfgCheck => {
      const check = { appid, problem, fixable, ready };
      if (this.currentGameId() === appid) this.set({ lsfgCheck: check });
      return check;
    };
    try {
      const installed = await this.callOther(["lsfg", "lossless"], "check_lsfg_vk_installed");
      if (!installed.ok) return result(t("decky-lsfg-vk is not installed or not responding."));
      if (!(installed.result as any)?.installed) {
        return result(t("lsfg-vk is not installed. Install it from the Decky LSFG-VK plugin."));
      }
      const dll = await this.callOther(["lsfg", "lossless"], "check_lossless_scaling_dll");
      if (dll.ok && !(dll.result as any)?.detected) {
        return result(t("Lossless.dll not found. Install Lossless Scaling from Steam."));
      }
      if (appid === "default") return result(null);
      const options = await readLaunchOptions(appid);
      if (options === null) return result(null); // unknown: do not warn
      if (!LSFG_LAUNCH_RE.test(options)) {
        return result(t("This game does not have ~/lsfg %command% in its launch options."), true);
      }
      return result(null, false, true);
    } catch (error) {
      this.log(`lsfg check failed: ${error}`, "warning");
      return result(null);
    }
  }

  /**
   * Lossless Scaling readiness for the game page focused in Big Picture, not
   * the running game. Same checks as refreshLsfgCheck, scoped to the focused
   * appid; null when no game is focused. Never throws.
   */
  async refreshFocusedLsfgCheck(): Promise<LsfgCheck | null> {
    const appid = this.focusedGameId();
    if (!appid) {
      this.set({ focusedLsfgCheck: null });
      return null;
    }
    const result = (problem: string | null, fixable = false, ready = false): LsfgCheck => {
      const check = { appid, problem, fixable, ready };
      if (this.focusedGameId() === appid) this.set({ focusedLsfgCheck: check });
      return check;
    };
    try {
      const installed = await this.callOther(["lsfg", "lossless"], "check_lsfg_vk_installed");
      if (!installed.ok) return result(t("decky-lsfg-vk is not installed or not responding."));
      if (!(installed.result as any)?.installed) {
        return result(t("lsfg-vk is not installed. Install it from the Decky LSFG-VK plugin."));
      }
      const dll = await this.callOther(["lsfg", "lossless"], "check_lossless_scaling_dll");
      if (dll.ok && !(dll.result as any)?.detected) {
        return result(t("Lossless.dll not found. Install Lossless Scaling from Steam."));
      }
      const options = await readLaunchOptions(appid);
      if (options === null) return result(null); // unknown: do not warn
      if (!LSFG_LAUNCH_RE.test(options)) {
        return result(t("This game does not have ~/lsfg %command% in its launch options."), true);
      }
      return result(null, false, true);
    } catch (error) {
      this.log(`focused lsfg check failed: ${error}`, "warning");
      return result(null);
    }
  }

  /**
   * Make `appid`'s launch options match the profile's Anti-Lag switch.
   * Returns true when they were changed (the game picks it up next launch).
   */
  async syncAntiLag(appid: string, enabled: boolean): Promise<boolean> {
    if (!appid || appid === "default") return false;
    const options = await readLaunchOptions(appid);
    if (options === null) return false;
    const next = enabled ? withAntiLag(options) : withoutAntiLag(options);
    if (next === options.trim()) return false;
    (SteamClient as any).Apps.SetAppLaunchOptions(Number(appid), next);
    this.log(`anti-lag ${enabled ? "on" : "off"} for ${appid}`, "info");
    return true;
  }

  /**
   * The game page focused in Big Picture launches with the profile it
   * resolves to now: set its Anti-Lag before Play is pressed. Never throws.
   */
  async syncFocusedAntiLag(): Promise<void> {
    const appid = this.focusedGameId();
    const { data, mode } = this.state;
    if (!appid || !data || !mode || appid === this.currentGameId()) return;
    try {
      const profile = this.resolveProfile(data, mode.mode, appid);
      if (profile) await this.syncAntiLag(appid, Boolean(profile.antiLag));
    } catch (error) {
      this.log(`anti-lag sync failed: ${error}`, "warning");
    }
  }

  /** Add the lsfg wrapper to a game's launch options; defaults to the running game. */
  async fixLsfgLaunchOptions(targetAppid?: string): Promise<boolean> {
    const appid = targetAppid || this.currentGameId();
    if (appid === "default") return false;
    const options = await readLaunchOptions(appid);
    if (options === null) {
      toaster.toast({ title: "Game Profiles", body: t("Could not read the launch options") });
      return false;
    }
    try {
      (SteamClient as any).Apps.SetAppLaunchOptions(Number(appid), withLsfgWrapper(options));
    } catch (error) {
      this.log(`could not set launch options: ${error}`, "error");
      toaster.toast({ title: "Game Profiles", body: t("Could not save the launch options") });
      return false;
    }
    // Steam updates appDetailsStore asynchronously.
    await new Promise((resolve) => setTimeout(resolve, 500));
    // Re-check the launch options for the game we just edited (running or focused).
    await this.refreshLsfgCheck();
    if (appid === this.focusedGameId()) await this.refreshFocusedLsfgCheck();
    toaster.toast({ title: "Game Profiles", body: t("Option added. Restart the game to enable LSFG.") });
    return true;
  }

  /** Remove the lsfg wrapper from a game's launch options; defaults to the running game. */
  async removeLsfgLaunchOptions(targetAppid?: string): Promise<boolean> {
    const appid = targetAppid || this.currentGameId();
    if (appid === "default") return false;
    const options = await readLaunchOptions(appid);
    if (options === null) {
      toaster.toast({ title: "Game Profiles", body: t("Could not read the launch options") });
      return false;
    }
    if (!LSFG_LAUNCH_RE.test(options)) return false; // the game does not have the wrapper
    try {
      (SteamClient as any).Apps.SetAppLaunchOptions(Number(appid), withoutLsfgWrapper(options));
    } catch (error) {
      this.log(`could not set launch options: ${error}`, "error");
      toaster.toast({ title: "Game Profiles", body: t("Could not save the launch options") });
      return false;
    }
    // Steam updates appDetailsStore asynchronously.
    await new Promise((resolve) => setTimeout(resolve, 500));
    // Re-check the launch options for the game we just edited (running or focused).
    await this.refreshLsfgCheck();
    if (appid === this.focusedGameId()) await this.refreshFocusedLsfgCheck();
    toaster.toast({ title: "Game Profiles", body: t("Option removed. Restart the game to disable LSFG.") });
    return true;
  }

  private async applyLsfg(profile: Profile): Promise<string> {
    const current = await this.callOther(["lsfg", "lossless"], "get_lsfg_config");
    const config = (current.result as any)?.config;
    if (!current.ok || !(current.result as any)?.success || !config || typeof config !== "object") {
      return `LSFG: ${t("decky-lsfg-vk is not responding")}`;
    }

    const multiplier = profile.lsfg.enabled ? Math.max(2, Math.round(profile.lsfg.multiplier)) : 1;
    const flowScale = Math.min(1, Math.max(0.25, Number(profile.lsfg.flowScale) || 1));
    const label = profile.lsfg.enabled ? `LSFG x${multiplier}` : "LSFG off";

    // Expert options only while LSFG is on, and only the ones the profile sets.
    const extras: Record<string, any> = {};
    if (profile.lsfg.enabled) {
      extras.flow_scale = flowScale;
      if (typeof profile.lsfg.performanceMode === "boolean") extras.performance_mode = profile.lsfg.performanceMode;
      if (typeof profile.lsfg.fpsCap === "number") extras.dxvk_frame_rate = profile.lsfg.fpsCap;
      if (profile.lsfg.presentMode) extras.experimental_present_mode = profile.lsfg.presentMode;
      // HDR, FP16 and the workarounds, only where lsfg-vk has the field.
      for (const flag of LSFG_FLAGS) {
        const value = profile.lsfg[flag.key];
        if (typeof value === "boolean" && flag.field in config) extras[flag.field] = value;
      }
    }
    const unchanged =
      config.multiplier === multiplier && Object.entries(extras).every(([key, value]) => config[key] === value);
    if (unchanged) return label;

    // update_profile_config replaces the whole profile with schema defaults
    // for missing keys, so send the full current config with only our fields.
    const next = { ...config, multiplier, ...extras };
    const profiles = await this.callOther(["lsfg", "lossless"], "get_profiles");
    const currentProfile = (profiles.result as any)?.current_profile;
    const saved = currentProfile
      ? await this.callOther(["lsfg", "lossless"], "update_profile_config", currentProfile, next)
      : await this.callOther(["lsfg", "lossless"], "update_lsfg_config", next);
    if (!saved.ok || !(saved.result as any)?.success) {
      return `LSFG error: ${(saved.result as any)?.error || t("could not save")}`;
    }
    this.reloadFrontend(/lsfg|lossless/i);
    return label;
  }

  /**
   * SimpleDeckyTDP loads its settings into a module-level Redux store when it
   * starts. The refresh it does on opening its panel throws (it spreads an
   * object as arguments), so the panel keeps showing the values from when
   * Steam started, and it saves that stale copy back on every game change.
   * Reloading its frontend is not an option: a fresh instance does not know
   * it is on AC until Steam reports a battery change, and applies its battery
   * profile meanwhile. Instead, hand its store the profiles from its own
   * settings file. Its root component is `<Provider store={store}>` with no
   * hooks, so calling it yields the store.
   *
   * The action makes SimpleDeckyTDP save the (now fresh) profiles and apply
   * its active one, i.e. what was just persisted. Every profile is sent, not
   * only the one changed, so that save cannot write stale values back.
   */
  private syncSdtdpPanel(profiles: Record<string, unknown>, enabledProfiles: boolean) {
    try {
      const loader = (window as any).DeckyPluginLoader;
      const plugin = loader?.plugins?.find((item: any) => /simpledeckytdp|simple decky tdp/i.test(String(item?.name)));
      const root = plugin?.content;
      const rendered = typeof root?.type === "function" ? root.type(root.props ?? {}) : null;
      const store = rendered?.props?.store;
      if (typeof store?.dispatch !== "function" || !store.getState?.()?.settings?.tdpProfiles) {
        this.log("SimpleDeckyTDP store not found: its panel may show old values", "warning");
        return;
      }
      store.dispatch({ type: "settings/updateTdpProfiles", payload: profiles });
      if (enabledProfiles) store.dispatch({ type: "settings/setEnableTdpProfiles", payload: true });
    } catch (error) {
      this.log(`could not sync SimpleDeckyTDP's panel: ${error}`, "warning");
    }
  }

  /**
   * Re-import another plugin's frontend so its panel reads its settings
   * again; its backend is not touched. Decky imports with a cache-busting
   * query, so the plugin starts with fresh module state. decky-lsfg-vk needs
   * it: it renders once (alwaysRender) and reads its config only on mount,
   * then saves that stale copy back with the next change made there.
   * Returns whether a reload was started.
   */
  private reloadFrontend(name: RegExp): boolean {
    try {
      const loader = (window as any).DeckyPluginLoader;
      const plugin = loader?.plugins?.find((item: any) => name.test(String(item?.name)));
      if (!plugin || typeof loader.importPlugin !== "function") return false;
      loader.unloadPlugin?.(plugin.name);
      Promise.resolve(loader.importPlugin(plugin.name, plugin.version)).catch((error: unknown) =>
        this.log(`could not reload ${plugin.name}: ${error}`, "warning"),
      );
      return true;
    } catch (error) {
      this.log(`could not reload a plugin frontend: ${error}`, "warning");
      return false;
    }
  }

  // ---- mutations -----------------------------------------------------

  private async commit(data: ProfilesData) {
    const saved = await saveData(data);
    this.set({ data: saved });
    return saved;
  }

  async setAutoApply(enabled: boolean) {
    if (!this.state.data) return;
    await this.commit({ ...this.state.data, settings: { ...this.state.data.settings, autoApply: enabled } });
    if (enabled) this.requestApply("settings");
  }

  async setViewMode(viewMode: ViewMode) {
    if (!this.state.data) return;
    await this.commit({ ...this.state.data, settings: { ...this.state.data.settings, viewMode } });
  }

  /**
   * Switch the UI language. Default profiles still named as shipped are
   * renamed too; texts computed earlier (compatibility, LSFG check) are
   * refreshed. `refresh` is false on first run, before those exist.
   */
  async setLanguage(language: Language, refresh = true) {
    if (!this.state.data) return;
    const profiles = this.state.data.profiles.map((profile) => {
      const names = DEFAULT_PROFILE_NAMES[profile.id];
      return names && Object.values(names).includes(profile.name) ? { ...profile, name: names[language] } : profile;
    });
    await this.commit({ ...this.state.data, profiles, settings: { ...this.state.data.settings, language } });
    if (!refresh) return;
    await this.refreshCompat();
    this.refreshLsfgCheck();
  }


  async setBatteryLog(enabled: boolean) {
    if (!this.state.data) return;
    await this.commit({ ...this.state.data, settings: { ...this.state.data.settings, batteryLog: enabled } });
  }

  async batterySummary(appid: string | null): Promise<BatterySummary | null> {
    try {
      return await getBattery(appid);
    } catch (error) {
      this.log(`battery summary failed: ${error}`, "warning");
      return null;
    }
  }

  setChartSeconds(seconds: number) {
    this.set({ chartSeconds: seconds });
  }

  async batteryHistory(seconds: number): Promise<BatteryPoint[]> {
    try {
      return (await getBatteryHistory(seconds)) || [];
    } catch (error) {
      this.log(`battery history failed: ${error}`, "warning");
      return [];
    }
  }

  async fpsSummary(appid: string | null): Promise<FpsSummary | null> {
    try {
      return await getFps(appid);
    } catch (error) {
      this.log(`fps summary failed: ${error}`, "warning");
      return null;
    }
  }

  /** Clears a game's measurements: power and frame rate go together. */
  async resetBattery(appid: string | null) {
    await Promise.all([resetBatteryStats(appid), resetFpsStats(appid).catch(() => false)]);
  }

  async updateProfile(id: string, patch: Partial<Profile>) {
    if (!this.state.data) return;
    let data = this.state.data;
    const profiles = data.profiles.map((profile) => (profile.id === id ? { ...profile, ...patch } : profile));

    // Modes removed from "Name and availability": drop this profile's game assignments
    // in those modes and hand their defaults to another profile available there.
    const before = data.profiles.find((profile) => profile.id === id);
    const removed = patch.modes && before ? before.modes.filter((mode) => !patch.modes!.includes(mode)) : [];
    if (removed.length) {
      const defaults = { ...data.defaults };
      for (const mode of removed) {
        if (defaults[mode] !== id) continue;
        const replacement = profiles.find(
          (profile) => profile.id !== id && profile.modes.includes(mode) && isGlobal(profile),
        );
        if (!replacement) {
          toaster.toast({
            title: "Game Profiles",
            body: t("It is the only global profile available in {mode}: create or enable another before removing it.", {
              mode: t(MODE_LABELS[mode]),
            }),
          });
          return;
        }
        defaults[mode] = replacement.id;
      }
      const games: Record<string, GameEntry> = {};
      for (const [appid, game] of Object.entries(data.games)) {
        const byMode = { ...game.byMode };
        for (const mode of removed) if (byMode[mode] === id) delete byMode[mode];
        games[appid] = { ...game, byMode };
      }
      data = { ...data, defaults, games };
    }

    await this.commit({ ...data, profiles });
    this.lastKey = "";
    if ("antiLag" in patch) this.syncFocusedAntiLag();
    // Sliders fire on every tick: debounce the (expensive) apply.
    if (this.state.data.settings.autoApply) this.scheduleApply("settings");
  }

  /** New global profile for `mode`, or a copy of `sourceId` (same scope) when given. */
  // ---- shared profiles ------------------------------------------------

  private device: Promise<DeviceInfo | null> | null = null;

  /** This handheld, as a share names it; fetched once. */
  deviceInfo(): Promise<DeviceInfo | null> {
    if (!this.device) this.device = getDevice().catch(() => (this.device = null));
    return this.device;
  }

  /** The running game's appid, or null outside a game. */
  private runningGame() {
    const appid = this.state.gameId;
    return appid && appid !== "default" ? appid : null;
  }

  exportProfile(profileId: string, notes = "") {
    return exportProfileBackend(profileId, this.runningGame(), this.state.gameName, notes);
  }

  saveShareFile(profileId: string, notes = "") {
    return saveShareFileBackend(profileId, this.runningGame(), this.state.gameName, notes);
  }

  decodeShare(text: string) {
    return decodeShareBackend(text);
  }

  listShareFiles() {
    return listShareFilesBackend();
  }

  /**
   * Download one catalog file ("index" or an appid) and have the backend
   * validate it. Offline, or when GitHub fails, the last good copy is used.
   */
  private async catalog(key: string) {
    try {
      const response = await Promise.race([
        fetchNoCors(catalogUrl(key), { method: "GET" }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), CATALOG_TIMEOUT_MS)),
      ]);
      // Not published yet: an empty catalog, or a game without profiles.
      if (response.status === 404) return { ok: true as const, games: [], profiles: [] };
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await catalogParse(key, await response.text());
    } catch (error) {
      this.log(`catalog ${key}: ${error}; using the saved copy`, "warning");
      return catalogCached(key);
    }
  }

  // GitHub's CDN caches these files for 5 minutes anyway: reuse an answer
  // for that long unless the user asks to refresh.
  private catalogCache = new Map<string, { at: number; result: Promise<any> }>();

  private cachedCatalog(key: string, refresh: boolean) {
    const hit = this.catalogCache.get(key);
    if (!refresh && hit && Date.now() - hit.at < CATALOG_CACHE_MS) return hit.result;
    const result = this.catalog(key);
    this.catalogCache.set(key, { at: Date.now(), result });
    return result;
  }

  async catalogGames(refresh = false): Promise<CatalogResult<{ games: CatalogGame[] }>> {
    const result = await this.cachedCatalog("index", refresh);
    return result.ok ? { ...result, games: result.games || [] } : result;
  }

  async catalogProfiles(appid: string, refresh = false): Promise<CatalogResult<{ profiles: CatalogEntry[] }>> {
    const result = await this.cachedCatalog(appid, refresh);
    return result.ok ? { ...result, profiles: result.profiles || [] } : result;
  }

  // ---- GitHub sign-in and catalog publishing ----------------------------

  private githubFlow = 0;

  /** Start GitHub's device flow; the UI shows the code until it completes. */
  async githubConnect() {
    const flow = ++this.githubFlow;
    let code: github.DeviceCode;
    try {
      code = await github.startDeviceFlow();
    } catch (error) {
      this.set({ github: { status: "off", error: t("Could not reach GitHub: {error}", { error: String(error) }) } });
      return;
    }
    this.set({ github: { status: "pending", userCode: code.userCode, uri: code.uri, expiresAt: code.expiresAt } });
    let interval = code.interval;
    while (flow === this.githubFlow && Date.now() < code.expiresAt) {
      await new Promise((resolve) => setTimeout(resolve, interval * 1000));
      if (flow !== this.githubFlow) return;
      let result: github.PollResult;
      try {
        result = await github.pollDeviceFlow(code.deviceCode);
      } catch {
        continue; // a network blip: keep polling until the code expires
      }
      if (result.status === "pending") continue;
      if (result.status === "slow_down") {
        interval += 5;
        continue;
      }
      if (result.status === "failed") {
        this.set({ github: { status: "off", error: t(result.error) } });
        return;
      }
      const login = await github.getLogin(result.tokens.token).catch(() => null);
      const saved = login ? await saveGithubTokens(result.tokens, login).catch(() => ({ ok: false })) : { ok: false };
      this.set({
        github: saved.ok && login ? { status: "connected", login } : { status: "off", error: t("Could not save the sign-in.") },
      });
      return;
    }
    if (flow === this.githubFlow) this.set({ github: { status: "off", error: t("The code expired. Try again.") } });
  }

  githubCancel() {
    this.githubFlow++;
    this.set({ github: { status: "off" } });
  }

  async githubDisconnect() {
    this.githubFlow++;
    await clearGithubAuth().catch(() => undefined);
    this.set({ github: { status: "off" } });
  }

  /**
   * The saved token, renewed first when it is about to expire. Null when
   * there is no sign-in or it can no longer be renewed (then signed out).
   */
  private async githubToken(): Promise<string | null> {
    const saved = await getGithubAuth().catch(() => null);
    if (!saved) return null;
    if (!saved.expiresAt || Date.now() < saved.expiresAt - TOKEN_MARGIN_MS) return saved.token;
    const usable = saved.refreshToken && (!saved.refreshExpiresAt || Date.now() < saved.refreshExpiresAt);
    const renewed = usable ? await github.refreshTokens(saved.refreshToken!).catch(() => null) : null;
    if (!renewed) {
      await this.githubDisconnect();
      this.set({ github: { status: "off", error: t("The GitHub sign-in expired: connect again.") } });
      return null;
    }
    await saveGithubTokens(renewed, saved.login).catch(() => undefined);
    return renewed.token;
  }

  /** Create the catalog submission as the signed-in user. */
  async publishToCatalog(code: string, title: string, details: string): Promise<github.SubmitResult> {
    const token = await this.githubToken();
    if (!token) {
      this.set({ github: { status: "off" } });
      return { ok: false, error: t("Connect GitHub in Settings first."), signedOut: true };
    }
    const result = await github
      .createSubmission(token, title, github.submissionBody(code, details))
      .catch((error) => ({ ok: false as const, error: String(error) }));
    if (!result.ok && "signedOut" in result && result.signedOut) await this.githubDisconnect();
    return result.ok ? result : { ...result, error: t(result.error) };
  }

  /** Live 👍 count of a catalog submission, and the signed-in user's vote. */
  async votes(issue: number) {
    const token = await this.githubToken().catch(() => null);
    const login = this.state.github.status === "connected" ? this.state.github.login : null;
    return github.getVotes(token, issue, token ? login : null).catch(() => null);
  }

  /**
   * Vote `vote` on a submission, one vote per user: the same vote again takes
   * it back, the other one replaces it. Returns the new state, or null.
   */
  async castVote(issue: number, current: github.VoteState, vote: github.Vote): Promise<github.VoteState | null> {
    const token = await this.githubToken();
    if (!token) return null;
    const next = { ...current };
    const count = (which: github.Vote, delta: number) => {
      if (which === "+1") next.up = Math.max(0, next.up + delta);
      else next.down = Math.max(0, next.down + delta);
    };
    if (current.mine) {
      const removed = await github.removeVote(token, issue, current.mine.id).catch(() => false);
      if (!removed) return null;
      count(current.mine.vote, -1);
      next.mine = null;
      if (current.mine.vote === vote) return next;
    }
    const id = await github.addVote(token, issue, vote).catch(() => null);
    if (!id) return next.mine === current.mine ? null : next;
    count(vote, 1);
    next.mine = { vote, id };
    return next;
  }

  async submissionStatus(issue: number) {
    const token = await this.githubToken().catch(() => null);
    return github.submissionStatus(token, issue).catch(() => ({ state: "unknown" as const }));
  }

  /**
   * Add a shared profile. `scope` makes it exclusive to that game (null:
   * global); `assignTo` also uses it for that game in the modes it declares.
   */
  async importShare(share: SharedProfile, scope: string | null, assignTo: string | null) {
    const data = this.state.data;
    if (!data) return null;
    const profile: Profile = { ...structuredClone(share.profile), id: makeId() };
    if (scope) profile.gameId = scope;
    const games = { ...data.games };
    for (const appid of new Set([scope, assignTo].filter(Boolean) as string[])) {
      const name = (share.game?.appid === appid && share.game.name) || (appid === this.runningGame() && this.state.gameName) || appid;
      const existing: GameEntry = games[appid] || { name, byMode: {} };
      const byMode = { ...existing.byMode };
      if (appid === assignTo) for (const mode of profile.modes) byMode[mode] = profile.id;
      games[appid] = { ...existing, name: existing.name || name, byMode };
    }
    await this.commit({ ...data, profiles: [...data.profiles, profile], games });
    if (assignTo && assignTo === this.runningGame()) {
      this.lastKey = "";
      this.requestApply("manual");
    }
    return profile.id;
  }

  async createProfile(mode: Mode, sourceId?: string) {
    if (!this.state.data) return;
    const source = sourceId ? this.state.data.profiles.find((profile) => profile.id === sourceId) : undefined;
    const base = source || this.state.data.profiles.find(isGlobal) || this.state.data.profiles[0];
    const profile: Profile = {
      ...structuredClone(base),
      id: makeId(),
      name: source
        ? `${source.name} (${t("copy")})`
        : t("New {mode} profile", { mode: t(MODE_LABELS[mode]) }),
      modes: source ? [...source.modes] : [mode],
    };
    if (!source) delete profile.gameId;
    await this.commit({ ...this.state.data, profiles: [...this.state.data.profiles, profile] });
    return profile.id;
  }

  /**
   * New profile for `appid` only, starting from the profile it uses now in
   * `mode`, and assigned to it in that mode.
   */
  async createGameProfile(appid: string, mode: Mode) {
    const data = this.state.data;
    if (!data) return;
    const base = this.resolveProfile(data, mode, appid) || data.profiles[0];
    const gameName = this.nameForGame(appid);
    const profile: Profile = {
      ...structuredClone(base),
      id: makeId(),
      name: `${gameName} · ${t(MODE_LABELS[mode])}`,
      modes: [mode],
      gameId: appid,
    };
    const games = { ...data.games };
    const existing = games[appid] || { name: gameName, byMode: {} };
    games[appid] = { ...existing, name: existing.name || gameName, byMode: { ...existing.byMode, [mode]: profile.id } };
    await this.commit({ ...data, profiles: [...data.profiles, profile], games });
    this.lastKey = "";
    return profile.id;
  }

  /**
   * Make `id` global (appid null) or exclusive to `appid`. Going exclusive,
   * other games stop using it and mode defaults move to another global
   * profile; `appid` keeps it in the modes where it uses it now.
   */
  async setProfileScope(id: string, appid: string | null) {
    const data = this.state.data;
    const target = data?.profiles.find((profile) => profile.id === id);
    if (!data || !target) return;
    if (!appid) {
      const profiles = data.profiles.map((profile) => {
        if (profile.id !== id) return profile;
        const { gameId: _drop, ...rest } = profile;
        return rest;
      });
      await this.commit({ ...data, profiles });
      return;
    }

    const others = data.profiles.filter((profile) => profile.id !== id && isGlobal(profile));
    if (!others.length) {
      toaster.toast({ title: "Game Profiles", body: t("It is the only global profile: create another before making it exclusive.") });
      return;
    }
    const defaults = { ...data.defaults };
    for (const mode of MODES) {
      if (defaults[mode] !== id) continue;
      defaults[mode] = (others.find((profile) => profile.modes.includes(mode)) || others[0]).id;
    }
    const games: Record<string, GameEntry> = {};
    for (const [gameId, game] of Object.entries(data.games)) {
      const byMode = { ...game.byMode };
      for (const mode of MODES) if (byMode[mode] === id) delete byMode[mode];
      games[gameId] = { ...game, byMode };
    }
    // Keep it where this game used it, also through the mode default.
    const own = games[appid] || { name: this.currentGameName() || appid, byMode: {} };
    const byMode = { ...own.byMode };
    for (const mode of target.modes) {
      if (this.resolveProfile(data, mode, appid)?.id === id) byMode[mode] = id;
    }
    games[appid] = { ...own, byMode };
    const profiles = data.profiles.map((profile) => (profile.id === id ? { ...profile, gameId: appid } : profile));
    await this.commit({ ...data, profiles, defaults, games });
    this.lastKey = "";
  }

  async deleteProfile(id: string) {
    const data = this.state.data;
    const target = data?.profiles.find((profile) => profile.id === id);
    if (!data || !target) return;
    // Keep at least one global profile for the mode defaults.
    if (isGlobal(target) && data.profiles.filter(isGlobal).length <= 1) return;
    const defaults = { ...data.defaults };
    for (const mode of ["battery", "ac", "docked"] as Mode[]) {
      if (defaults[mode] === id) {
        const replacement = data.profiles.find(
          (profile) => profile.id !== id && profile.modes.includes(mode) && isGlobal(profile),
        );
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
    const name = this.nameForGame(appid);
    const existing = games[appid] || { name, byMode: {} };
    const byMode = { ...existing.byMode };
    if (id) byMode[mode] = id;
    else delete byMode[mode];
    games[appid] = { ...existing, name: existing.name || name, byMode };
    await this.commit({ ...this.state.data, games });
    this.lastKey = "";
    if (apply) this.requestApply("settings");
  }

  /**
   * For the game page focused in Big Picture: a copy of the profile it would
   * use in `mode`, only for that game and assigned to it there, opened in the
   * editor. No apply here: the game is not running yet.
   */
  async cloneForGame(appid: string, mode: Mode) {
    const id = await this.createGameProfile(appid, mode);
    if (id) this.setPage("edit", id);
  }
}

export const controller = new Controller();
