import type { CompatResult } from "./compat";

export type Mode = "battery" | "ac" | "docked";
export type ViewMode = "basic" | "expert";

export const MODES: Mode[] = ["battery", "ac", "docked"];

export const MODE_LABELS: Record<Mode, string> = {
  battery: "Battery",
  ac: "Plugged in (AC)",
  docked: "Dock (HDMI/DP)",
};

export type GpuMode = "BATTERY" | "BALANCE" | "PERFORMANCE" | "FIXED" | "RANGE";

export interface SdtdpSettings {
  gpuMode?: GpuMode;
  gpuFixed?: number;
  gpuMin?: number;
  gpuMax?: number;
  cpuBoost?: boolean;
  smt?: boolean;
  epp?: string;
  governor?: string;
}

/** What SimpleDeckyTDP supports on this device (from get_settings + get_power_control_info). */
export interface TdpCapabilities {
  gpuMin: number;
  gpuMax: number;
  scalingDriver: string;
  eppOptions: string[];
  governorOptions: string[];
  supportsCpuBoost: boolean;
  supportsSmt: boolean;
}

export interface FsrSettings {
  enabled: boolean;
  sharpness: number;
}

export interface LsfgSettings {
  enabled: boolean;
  multiplier: number;
  flowScale: number;
  /** Expert: lighter frame-generation model; undefined leaves lsfg-vk's value. */
  performanceMode?: boolean;
  /** Expert: DXVK base FPS cap (0 = none), applied at game launch; undefined leaves it. */
  fpsCap?: number;
  /** Expert: lsfg-vk's present mode; undefined leaves it. */
  presentMode?: LsfgPresentMode;
  /** Expert on/off options (see LSFG_FLAGS); a missing key leaves lsfg-vk's value. */
  hdrMode?: boolean;
  noFp16?: boolean;
  /** Workarounds: environment for the game, applied when it launches. */
  wow64?: boolean;
  disableSteamDeckMode?: boolean;
  mangohudWorkaround?: boolean;
  disableVkbasalt?: boolean;
  forceVkbasalt?: boolean;
  enableWsi?: boolean;
  enableZink?: boolean;
}

export type LsfgPresentMode = "fifo" | "mailbox";

/** An on/off lsfg-vk option of a profile: its key here and its field in lsfg-vk's config. */
export interface LsfgFlag {
  key: keyof Pick<
    LsfgSettings,
    | "hdrMode"
    | "noFp16"
    | "wow64"
    | "disableSteamDeckMode"
    | "mangohudWorkaround"
    | "disableVkbasalt"
    | "forceVkbasalt"
    | "enableWsi"
    | "enableZink"
  >;
  field: string;
  /** Read by lsfg-vk's launch script, so it only takes effect when the game launches. */
  onLaunch: boolean;
  workaround: boolean;
}

export const LSFG_FLAGS: LsfgFlag[] = [
  { key: "hdrMode", field: "hdr_mode", onLaunch: false, workaround: false },
  { key: "noFp16", field: "no_fp16", onLaunch: false, workaround: false },
  { key: "enableWsi", field: "enable_wsi", onLaunch: true, workaround: true },
  { key: "wow64", field: "enable_wow64", onLaunch: true, workaround: true },
  { key: "disableSteamDeckMode", field: "disable_steamdeck_mode", onLaunch: true, workaround: true },
  { key: "mangohudWorkaround", field: "mangohud_workaround", onLaunch: true, workaround: true },
  { key: "disableVkbasalt", field: "disable_vkbasalt", onLaunch: true, workaround: true },
  { key: "forceVkbasalt", field: "force_enable_vkbasalt", onLaunch: true, workaround: true },
  { key: "enableZink", field: "enable_zink", onLaunch: true, workaround: true },
];

export interface Profile {
  id: string;
  name: string;
  modes: Mode[];
  tdp: number;
  resolution: string;
  fsr: FsrSettings;
  lsfg: LsfgSettings;
  /** Expert: advanced SimpleDeckyTDP options; a missing key leaves its value alone. */
  sdtdp?: SdtdpSettings;
  /** Scope: the appid this profile belongs to; absent for a global profile. */
  gameId?: string;
  /**
   * Mesa's Anti-Lag layer for the game, through its launch options
   * (ENABLE_LAYER_MESA_ANTI_LAG=1). Off when absent; takes effect next launch.
   */
  antiLag?: boolean;
  /** What the player set in the game's own menu with this profile. Notes only. */
  gameSettings?: GameSettings;
}

export type GamePreset = "very_low" | "low" | "medium" | "high" | "ultra" | "custom";
export type Upscaler = "off" | "fsr" | "dlss" | "xess" | "other";
export type UpscalerMode = "ultra_performance" | "performance" | "balanced" | "quality" | "native";

/** In-game graphics options, as tags; every key optional. See store.normalize_game_settings. */
export interface GameSettings {
  preset?: GamePreset;
  upscaler?: Upscaler;
  /** Only with an upscaler on. */
  upscalerMode?: UpscalerMode;
  rayTracing?: boolean;
  /** Anything else, short ("shadows low, textures high"). */
  other?: string;
}

export const GAME_SETTINGS_MAX_OTHER = 60;

export const isGlobal = (profile: Profile) => !profile.gameId;

/** A global profile, or one that belongs to `appid`. */
export const usableBy = (profile: Profile, appid: string | null | undefined) =>
  !profile.gameId || profile.gameId === appid;

export interface GameEntry {
  name: string;
  byMode: Partial<Record<Mode, string>>;
}

export interface ProfilesData {
  version: number;
  defaults: Record<Mode, string>;
  profiles: Profile[];
  games: Record<string, GameEntry>;
  settings: {
    autoApply: boolean;
    batteryLog: boolean;
    /** "expert" adds the advanced SimpleDeckyTDP and LSFG options to the editor. */
    viewMode: ViewMode;
    /** UI language; unset until the first run picks Steam's. */
    language?: "es" | "en";
    /** Open/closed state of the old collapsible sections; kept so saved data still validates. */
    sections: Record<string, boolean>;
  };
  state: { lastApplied: string | null; lastResult: string };
}

export interface ModeState {
  mode: Mode;
  docked: boolean;
  ac: boolean;
  external: string[];
  connectors: Record<string, string>;
  changedAt: number;
}

/** One step of the last apply: ok=true done, false failed, null skipped. */
export interface ApplyNote {
  text: string;
  ok: boolean | null;
  /** The step applied fine but left the feature turned off ("FSR off"). */
  off?: boolean;
}

export interface ApplyResult {
  ok: boolean;
  message: string;
}

export interface TdpLimits {
  min: number;
  max: number;
  /** What the firmware accepts (e.g. asus-armoury); only used to warn. */
  firmware: { min: number; max: number } | null;
}

/** The panel's pages: home (status + quick switch) and the sub-pages it links to. */
export type Page = "home" | "edit" | "game" | "power" | "shared" | "settings";

export interface ControllerState {
  data: ProfilesData | null;
  mode: ModeState | null;
  gameId: string | null;
  gameName: string | null;
  /** Appid of the game page focused in Big Picture, read from the window route pathname. */
  focusedGameId: string | null;
  focusedGameName: string | null;
  /** Lossless Scaling readiness for the focused game (not the running one). */
  focusedLsfgCheck: LsfgCheck | null;
  activeProfileId: string | null;
  lastResult: string;
  lastNotes: ApplyNote[];
  busy: boolean;
  tdpLimits: TdpLimits;
  tdpCaps: TdpCapabilities | null;
  lsfgCheck: LsfgCheck | null;
  editor: EditorState;
  /**
   * Panel page shown, and the one it came back from (to focus its link).
   * Kept here for the same reason as the editor: the panel remounts.
   */
  page: Page;
  previousPage: Page | null;
  /** Time window of the battery chart, in seconds. */
  chartSeconds: number;
  /** Last compatibility check of Decky Loader and the integrated plugins. */
  compat: CompatResult[];
  github: GithubState;
}

/** GitHub sign-in for publishing to the catalog; the token stays in the backend. */
export type GithubState =
  | { status: "off"; error?: string }
  | { status: "pending"; userCode: string; uri: string; expiresAt: number }
  | { status: "connected"; login: string };

/**
 * Profile editor UI state. Kept in the controller, not in the component:
 * Decky unmounts the panel content while a dropdown menu is open, which
 * would otherwise close the editor after every selection.
 */
export interface EditorState {
  profileId: string | null;
}

/**
 * Whether Lossless Scaling can work for the running game. `problem` is null
 * when nothing is known to be wrong; `fixable` means the launch option is
 * missing and the plugin can add it; `ready` means every check passed for a
 * running game, launch option included.
 */
export interface LsfgCheck {
  appid: string;
  problem: string | null;
  fixable: boolean;
  ready: boolean;
}

export interface BatterySnapshot {
  status: string;
  capacity: number | null;
  power_w: number | null;
  energy_wh: number | null;
  full_wh: number | null;
  /** APU package power (amdgpu PPT), in any power state. */
  apu_w: number | null;
  /** What the panel shows as consumption: battery draw, or APU on external power. */
  system_w: number | null;
  source: PowerSource | null;
}

/** "battery": whole system while discharging; "apu": CPU+GPU only, on external power. */
export type PowerSource = "battery" | "apu";

/** Energy accumulated for one (game, profile, source). */
export interface BatteryEntry {
  appid: string;
  source: PowerSource;
  game: string;
  profileId: string;
  profile: string;
  seconds: number;
  energyWh: number;
  lastAt: number | null;
}

export interface BatterySummary {
  enabled: boolean;
  battery: BatterySnapshot | null;
  session: {
    appid: string;
    profileId: string;
    profile: string;
    startedAt: number;
    source: PowerSource | null;
    seconds: number;
    energyWh: number;
  } | null;
  entries: BatteryEntry[];
  logPath: string;
}

/** Frame rate of one game with one profile; see py_modules/game_profiles/fps.py. */
export interface FpsEntry {
  appid: string;
  game: string;
  profileId: string;
  profile: string;
  average: number;
  low: number | null;
  seconds: number;
  lastAt: number | null;
}

export interface FpsSummary {
  /** gamescope's stats pipe was found and is being read. */
  available: boolean;
  enabled: boolean;
  /** A game has the focus and its frames are being counted. */
  measuring: boolean;
  /** Average of the last 3 s, while measuring. */
  now: number | null;
  session: { appid: string; profileId: string; profile: string; average: number; low: number | null; seconds: number } | null;
  entries: FpsEntry[];
}

/** One (possibly averaged) battery sample for the chart. */
export interface BatteryPoint {
  t: number;
  capacity: number | null;
  /** Draw in W (see source); null when nothing could be measured. */
  power: number | null;
  charging: boolean;
  source?: PowerSource | null;
  profileId: string;
  profile: string;
}

/** The settings part of a shared profile (no id or scope). */
export type SharedProfileSettings = Pick<
  Profile,
  "name" | "modes" | "tdp" | "resolution" | "fsr" | "lsfg" | "sdtdp" | "gameSettings" | "antiLag"
>;

/** A profile shared between users; see py_modules/game_profiles/share.py. */
export interface SharedProfile {
  format: number;
  profile: SharedProfileSettings;
  game: { appid: string; name: string } | null;
  device: { model: string; name: string; firmware: [number, number] | null } | null;
  /** Average draw on battery with this profile; fullWh is the sender's battery. */
  battery: { watts: number; minutes: number; fullWh?: number } | null;
  /** Frame rate measured with this profile; low = the rate held 95 % of the time. */
  fps?: { average: number; low?: number; minutes: number } | null;
  notes: string;
  plugin: string | null;
}

export interface DeviceInfo {
  model: string;
  name: string;
  firmware: [number, number] | null;
}

export type ShareResult<T> = ({ ok: true } & T) | { ok: false; error: string };

export type { Vote, VoteState } from "./github";

export interface CatalogGame {
  appid: string;
  name: string;
  count: number;
  /** Device models with profiles for this game, most profiles first. */
  devices: string[];
}

export interface CatalogEntry {
  id: string;
  share: SharedProfile;
  /** 👍 reactions on the submission issue. */
  votes: number;
  /** Submission issue, to vote on; null for profiles added by PR. */
  issue: number | null;
}

/** A catalog answer; `age` (seconds) is set when it came from the offline copy. */
export type CatalogResult<T> = ({ ok: true; age?: number } & T) | { ok: false; error: string };
