/**
 * Compatibility rules for what this plugin talks to.
 *
 * Each dependency has a supported version range and the exact version the
 * integration was tested with. On top of the version, an API probe (read-only
 * calls) confirms the shape this plugin relies on, so a fork or a breaking
 * release with an unexpected version number is still caught.
 *
 * Status meaning:
 * - ok: inside the supported range and the API probe passed.
 * - untested: newer than the supported range but the API probe passed; the
 *   integration still runs.
 * - incompatible: older than supported or the API probe failed; the
 *   integration is skipped so nothing is written in a format it would not read.
 * - missing: not installed or not answering; the integration still runs its
 *   own fallbacks (e.g. writing SimpleDeckyTDP's settings file).
 */

import { t } from "./i18n";

export type CompatId = "loader" | "tdp" | "lsfg";
export type CompatStatus = "ok" | "untested" | "incompatible" | "missing";

export interface CompatResult {
  id: CompatId;
  name: string;
  version: string | null;
  status: CompatStatus;
  message: string;
}

export interface CompatRule {
  id: CompatId;
  name: string;
  /** Inclusive lower bound. */
  min: string;
  /** Exclusive upper bound: versions from here on are "untested". */
  below: string;
  tested: string;
  /** What breaks below `min`, shown when the version is too old. */
  tooOld: string;
}

export const RULES: Record<CompatId, CompatRule> = {
  loader: {
    id: "loader",
    name: "Decky Loader",
    // 3.x: API v2 callables, ESM plugins via package.json, loader websocket router.
    min: "3.0.0",
    below: "4.0.0",
    tested: "3.3.1",
    tooOld: "necesita Decky Loader 3 (API v2 y router de websocket).",
  },
  tdp: {
    id: "tdp",
    name: "SimpleDeckyTDP",
    // persist_tdp / poll_tdp / get_settings with tdpProfiles + advanced.
    min: "1.0.0",
    below: "2.0.0",
    tested: "1.0.7",
    tooOld: "no tiene persist_tdp ni perfiles AC.",
  },
  lsfg: {
    id: "lsfg",
    name: "Decky LSFG-VK",
    // 0.12 introduced named profiles (get_profiles / update_profile_config).
    min: "0.12.0",
    below: "0.13.0",
    tested: "0.12.2",
    tooOld: "usa la API anterior a los perfiles con nombre (0.12).",
  },
};

/** "v3.3.1" / "1.0.7-beta" -> [3, 3, 1]; null when unparseable. */
export function parseVersion(version: string | null | undefined): number[] | null {
  const match = String(version ?? "").trim().match(/^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0)];
}

export function compareVersions(a: number[], b: number[]): number {
  for (let index = 0; index < 3; index++) {
    const diff = (a[index] ?? 0) - (b[index] ?? 0);
    if (diff) return diff < 0 ? -1 : 1;
  }
  return 0;
}

/**
 * Combine a version and the API probe into a status. `probe` is null when the
 * probe could not run (dependency not answering), otherwise the problem found
 * or "" when the API looks right.
 */
export function evaluate(rule: CompatRule, version: string | null, installed: boolean, probe: string | null): CompatResult {
  const base = { id: rule.id, name: rule.name, version };
  if (!installed) {
    return { ...base, status: "missing", message: t("No instalado: esta parte de los perfiles no tendrá efecto.") };
  }
  if (probe === null) {
    return { ...base, status: "missing", message: t("Instalado pero no responde.") };
  }
  if (probe) {
    return { ...base, status: "incompatible", message: t("API inesperada: {probe}", { probe }) };
  }
  const parsed = parseVersion(version);
  if (!parsed) {
    return { ...base, status: "untested", message: t("Versión desconocida; probado con {tested}.", { tested: rule.tested }) };
  }
  if (compareVersions(parsed, parseVersion(rule.min)!) < 0) {
    return {
      ...base,
      status: "incompatible",
      message: t("Versión {version} demasiado antigua: {reason} Actualiza a {min} o superior.", {
        version: version ?? "",
        reason: t(rule.tooOld),
        min: rule.min,
      }),
    };
  }
  if (compareVersions(parsed, parseVersion(rule.below)!) >= 0) {
    return {
      ...base,
      status: "untested",
      message: t(
        "Versión más nueva que las soportadas (probado con {tested}). Debería funcionar; si algo falla, avísalo.",
        { tested: rule.tested },
      ),
    };
  }
  return { ...base, status: "ok", message: t("Compatible (probado con {tested}).", { tested: rule.tested }) };
}

/** Integrations are skipped only when they could write data in the wrong format. */
export function usable(result: CompatResult | undefined): boolean {
  return result?.status !== "incompatible";
}
