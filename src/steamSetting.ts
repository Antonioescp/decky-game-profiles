/**
 * Steam's "Maximum Game Resolution" (gamescope_game_resolution_global).
 *
 * The value lives in CMsgClientSettings and is written by SteamClient.Settings
 * as a base64 protobuf message: field 21012, wire type 2 (string). This is the
 * same mechanism used by decky-resolution-changer. It is a GLOBAL setting;
 * per-game overrides take precedence but are not written by this MVP.
 */
import { findModuleExport } from "@decky/ui";

const FIELD_NUMBER = 21012;
const KEY = "gamescope_game_resolution_global";
const RES_PATTERN = /^\d{3,5}x\d{3,5}$/;

interface Located {
  store: any;
  settings: any;
}

let cached: Located | null | undefined;
let probeCache: { ok: boolean; reason: string; current?: unknown } | null = null;

function locate(): Located | null {
  if (cached !== undefined) return cached;
  cached = null;
  try {
    const w = window as any;
    if (w.settingsStore?.m_ClientSettings) {
      cached = { store: w.settingsStore, settings: w.settingsStore.m_ClientSettings };
      return cached;
    }
    const store = findModuleExport(
      (e: any) => e && typeof e === "object" && e.m_ClientSettings && typeof e.m_ClientSettings === "object",
    );
    if (store) cached = { store, settings: store.m_ClientSettings };
  } catch (error) {
    console.error("[game-profiles] could not locate Steam settings", error);
  }
  return cached;
}

function fieldKeys(obj: any): string[] {
  if (!obj) return [];
  const keys = new Set<string>(Object.keys(obj));
  const proto = Object.getPrototypeOf(obj);
  if (proto && proto !== Object.prototype) {
    Object.getOwnPropertyNames(proto).forEach((key) => keys.add(key));
  }
  return Array.from(keys).filter((key) => {
    try {
      const value = obj[key];
      return typeof value !== "function" || (value.length === 0 && !/^(set|clear|add|remove|merge|serialize|deserialize|clone|copy|constructor$)/i.test(key));
    } catch {
      return false;
    }
  });
}

function readValue(settings: any, key: string): unknown {
  const value = settings?.[key];
  if (typeof value !== "function") return value;
  return value.call(settings);
}

export function probe(force = false): { ok: boolean; reason: string; current?: unknown } {
  if (probeCache && !force) return probeCache;
  if (force) cached = undefined;
  const located = locate();
  if (!located) return (probeCache = { ok: false, reason: "Steam settings store not available yet" });
  if (!fieldKeys(located.settings).includes(KEY)) {
    return (probeCache = { ok: false, reason: "gamescope_game_resolution_global not found" });
  }
  const current = readValue(located.settings, KEY);
  if (typeof current !== "string") {
    return (probeCache = { ok: false, reason: `unexpected value type ${typeof current}`, current });
  }
  const setter = (SteamClient as any)?.Settings?.SetSetting;
  if (typeof setter !== "function") {
    return (probeCache = { ok: false, reason: "SteamClient.Settings.SetSetting not available", current });
  }
  return (probeCache = { ok: true, reason: "ok", current });
}

export function read(): string | undefined {
  const state = probe();
  if (!state.ok) return undefined;
  const located = locate();
  const value = located ? readValue(located.settings, KEY) : undefined;
  return typeof value === "string" ? value : undefined;
}

function varint(value: number): number[] {
  const bytes: number[] = [];
  let remaining = value;
  while (remaining > 0x7f) {
    bytes.push((remaining & 0x7f) | 0x80);
    remaining >>>= 7;
  }
  bytes.push(remaining);
  return bytes;
}

export function encodeStringField(field: number, value: string): string {
  const bytes = Array.from(new TextEncoder().encode(value));
  const all = [...varint((field << 3) | 2), ...varint(bytes.length), ...bytes];
  return btoa(String.fromCharCode(...all));
}

/** Write a value such as "1920x1080" or "Native". Never throws. */
export async function writeResolution(value: string): Promise<{ ok: boolean; reason: string }> {
  try {
    if (!RES_PATTERN.test(value) && value !== "Native" && value !== "Default") {
      return { ok: false, reason: `unexpected resolution ${value}` };
    }
    const state = probe(true);
    if (!state.ok) return { ok: false, reason: state.reason };
    if (read() === value) return { ok: true, reason: "already set" };

    const payload = encodeStringField(FIELD_NUMBER, value);
    await (SteamClient as any).Settings.SetSetting(payload);

    for (let attempt = 0; attempt < 10; attempt++) {
      if (read() === value) return { ok: true, reason: `set to ${value}` };
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return { ok: false, reason: `wrote ${value} but read back ${JSON.stringify(read())}` };
  } catch (error) {
    return { ok: false, reason: `setter threw: ${error}` };
  }
}
