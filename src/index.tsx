import {
  ButtonItem,
  type DropdownItemProps,
  ConfirmModal,
  DialogButton,
  Field,
  DropdownItem,
  Focusable,
  ModalRoot,
  Navigation,
  PanelSection,
  PanelSectionRow,
  SliderField,
  TextField,
  ToggleField,
  showModal,
} from "@decky/ui";
import { definePlugin, toaster, useQuickAccessVisible } from "@decky/api";
import { useEffect, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import {
  FaBatteryHalf,
  FaCheckCircle,
  FaChevronDown,
  FaChevronRight,
  FaExclamationTriangle,
  FaGamepad,
  FaMinusCircle,
  FaPlug,
  FaCommentAlt,
  FaRedoAlt,
  FaShareAlt,
  FaTimesCircle,
  FaTv,
} from "react-icons/fa";
import { BatteryChart } from "./BatteryChart";
import type { CompatResult } from "./compat";
import { issueUrl, submissionUrl } from "./catalog";
import { githubConfigured } from "./github";
import { controller } from "./controller";
import { LANGUAGES, t, type Language } from "./i18n";
import {
  MODE_LABELS,
  MODES,
  type ApplyNote,
  type BatteryEntry,
  type BatteryPoint,
  type BatterySummary,
  type CatalogEntry,
  type CatalogGame,
  type CatalogResult,
  type DeviceInfo,
  type Mode,
  type Profile,
  type ProfilesData,
  type SdtdpSettings,
  type SharedProfile,
  type SharedProfileSettings,
  type Vote,
  type VoteState,
  type TdpLimits,
  isGlobal,
  usableBy,
} from "./types";

const RESOLUTIONS = ["Native", "1280x720", "1280x800", "1600x900", "1920x1080", "2560x1600"];
const MULTIPLIERS = [2, 3, 4].map((value) => ({ label: `x${value}`, data: value }));
const MODE_ICONS: Record<Mode, ReactNode> = {
  battery: <FaBatteryHalf />,
  ac: <FaPlug />,
  docked: <FaTv />,
};

/** Option lists keep their English labels as translation keys. */
const translated = <T extends { label: string }>(options: T[]) =>
  options.map((option) => ({ ...option, label: t(option.label) }));

const hint: CSSProperties = { opacity: 0.6, fontSize: 11, lineHeight: 1.4 };

/**
 * DropdownItem that does not reopen right after a selection.
 *
 * With a gamepad, Steam selects the menu option on A press, hides the menu and
 * hands focus back to the dropdown button (HideMenu -> m_elInput.focus()).
 * The same A then reaches that button and opens the menu again, ~100 ms later.
 * Steam's dropdown asks onMenuWillOpen before opening and skips it on
 * `false`, so opens within REOPEN_GUARD_MS of a selection are dropped.
 * Touch is unaffected (there is no button release to land on the dropdown).
 */
const REOPEN_GUARD_MS = 600;
let lastDropdownSelection = 0;

function GuardedDropdownItem({ onChange, onMenuWillOpen, ...props }: DropdownItemProps) {
  return (
    <DropdownItem
      {...props}
      onMenuWillOpen={(showMenu) => {
        if (Date.now() - lastDropdownSelection < REOPEN_GUARD_MS) return false as any;
        return onMenuWillOpen?.(showMenu);
      }}
      onChange={(option) => {
        lastDropdownSelection = Date.now();
        onChange?.(option);
      }}
    />
  );
}

function useController() {
  return useSyncExternalStore(
    (listener) => controller.subscribe(listener),
    () => controller.state,
  );
}

function resolutionLabel(value: string) {
  return value === "Native" ? t("Native") : value.replace("x", " × ");
}

function profileName(data: ProfilesData, id: string | null | undefined) {
  return data.profiles.find((profile) => profile.id === id)?.name || "—";
}

/** Global profiles plus the ones that belong to `appid`, optionally only those available in `mode`. */
function profilesFor(data: ProfilesData, appid: string | null, mode?: Mode) {
  return data.profiles.filter((profile) => usableBy(profile, appid) && (!mode || profile.modes.includes(mode)));
}

/** Dropdown label: per-game profiles are marked so they stand out from global ones. */
function profileLabel(profile: Profile) {
  return profile.gameId ? `${profile.name} · ${t("this game only")}` : profile.name;
}

function gameName(data: ProfilesData, appid: string) {
  return data.games[appid]?.name || appid;
}

/** "Battery default · 3 games" for the editor's description. */
function profileUsage(data: ProfilesData, id: string) {
  const own = data.profiles.find((profile) => profile.id === id)?.gameId;
  if (own) {
    const modes = MODES.filter((mode) => data.games[own]?.byMode?.[mode] === id).map((mode) => t(MODE_LABELS[mode]));
    const where = modes.length ? modes.join(", ") : t("not assigned");
    return `${t("Only for {game}", { game: gameName(data, own) })} · ${where}`;
  }
  const defaults = MODES.filter((mode) => data.defaults[mode] === id).map((mode) => t(MODE_LABELS[mode]));
  const games = Object.values(data.games).filter((game) => Object.values(game.byMode).includes(id)).length;
  const parts: string[] = [];
  if (defaults.length) parts.push(t("Default for {modes}", { modes: defaults.join(", ") }));
  if (games) parts.push(games === 1 ? t("1 game") : t("{n} games", { n: games }));
  return parts.length ? t("In use: {parts}", { parts: parts.join(" · ") }) : t("Not used yet");
}

/**
 * Marks an option that only takes effect when the game is (re)launched.
 * Icon + text, so it does not rely on colour.
 */
function RestartBadge() {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 3,
        marginLeft: 6,
        padding: "0 6px",
        borderRadius: 8,
        fontSize: 10,
        fontWeight: 600,
        verticalAlign: "middle",
        color: "#ffd54f",
        border: "1px solid rgba(255, 213, 79, 0.6)",
        whiteSpace: "nowrap",
      }}
    >
      <FaRedoAlt size={8} /> {t("Restart")}
    </span>
  );
}

function RestartLabel({ children }: { children: ReactNode }) {
  return (
    <span>
      {children}
      <RestartBadge />
    </span>
  );
}

/** Changing a launch-time option of the profile in use while a game runs. */
function notifyRestart(what: string) {
  const state = controller.state;
  if (!state.gameId || state.gameId === "default") return;
  toaster.toast({
    title: "Game Profiles",
    body: t("Restart {game} to apply {what}.", { game: state.gameName || t("the game"), what }),
  });
}

function useSectionOpen(id: string, defaultOpen: boolean): [boolean, () => void] {
  const state = useController();
  const open = state.data?.settings.sections?.[id] ?? defaultOpen;
  return [open, () => controller.setSectionOpen(id, !open)];
}

/** Focusable header with a chevron; A / tap toggles. */
// The header Field spans 16px past the panel content on each side (measured
// in the QAM: field 48–348 vs content 64–332); inset to line up with it.
const HEADER_INSET = 16;

function CollapseHeader({
  title,
  open,
  onToggle,
  small,
}: {
  title: ReactNode;
  open: boolean;
  onToggle: () => void;
  small?: boolean;
}) {
  const text: CSSProperties = small
    ? { fontSize: 12, fontWeight: 600, textTransform: "uppercase", opacity: 0.7 }
    : { fontSize: 14, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.5 };
  return (
    <PanelSectionRow>
      <Field
        // Inset from the panel edge; the focus highlight still spans the row.
        label={<span style={{ ...text, paddingLeft: HEADER_INSET }}>{title}</span>}
        focusable
        highlightOnFocus
        bottomSeparator="none"
        padding="compact"
        onActivate={onToggle}
        onClick={onToggle}
      >
        <span style={{ display: "flex", opacity: 0.7, paddingRight: HEADER_INSET }}>
          {open ? <FaChevronDown /> : <FaChevronRight />}
        </span>
      </Field>
    </PanelSectionRow>
  );
}

/** A collapsible panel section, remembering its state in settings.sections[id]. */
function Section({
  id,
  title,
  defaultOpen = true,
  children,
}: {
  id: string;
  title: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, toggle] = useSectionOpen(id, defaultOpen);
  return (
    <PanelSection>
      <CollapseHeader title={title} open={open} onToggle={toggle} />
      {open && children}
    </PanelSection>
  );
}

/** A labelled, collapsible group inside a section. */
function Group({
  id,
  title,
  defaultOpen = true,
  children,
}: {
  id: string;
  title: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, toggle] = useSectionOpen(id, defaultOpen);
  return (
    <>
      <CollapseHeader title={title} open={open} onToggle={toggle} small />
      {open && children}
    </>
  );
}

function NoteChip({ note }: { note: ApplyNote }) {
  const color =
    note.ok === false ? "#ff6b6b" : note.ok === null ? "#9aa4b1" : note.off ? "#ffc107" : "#59bf40";
  return (
    <span
      style={{
        display: "inline-block",
        padding: "2px 8px",
        margin: "0 4px 4px 0",
        borderRadius: 10,
        fontSize: 11,
        border: `1px solid ${color}`,
        color,
        whiteSpace: "nowrap",
        maxWidth: "100%",
        overflow: "hidden",
        textOverflow: "ellipsis",
      }}
    >
      {note.text}
    </span>
  );
}

function Banner({ tone, icon, children }: { tone: "ok" | "warn"; icon: ReactNode; children: ReactNode }) {
  const rgb = tone === "ok" ? "89, 191, 64" : "255, 193, 7";
  return (
    <PanelSectionRow>
      <div
        style={{
          display: "flex",
          gap: 8,
          padding: 8,
          margin: "4px 0",
          borderRadius: 4,
          fontSize: 12,
          lineHeight: 1.4,
          background: `rgba(${rgb}, 0.12)`,
          border: `1px solid rgba(${rgb}, 0.5)`,
          color: tone === "ok" ? "#8fdc7a" : "#ffd54f",
        }}
      >
        <div style={{ flexShrink: 0, marginTop: 2, display: "flex" }}>{icon}</div>
        <div>{children}</div>
      </div>
    </PanelSectionRow>
  );
}

/**
 * LSFG readiness for the running game, for profiles with LSFG on: a warning
 * with the problem (and a fix when possible), or a confirmation when every
 * check passed. Nothing while the state is unknown.
 */
function LsfgStatus() {
  const state = useController();
  const [fixing, setFixing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const check = state.lsfgCheck;
  if (!check || check.appid !== (state.gameId || "default")) return null;
  if (!check.problem) {
    if (!check.ready) return null;
    return (
      <>
        <Banner tone="ok" icon={<FaCheckCircle />}>
          {t("LSFG ready: lsfg-vk, Lossless.dll and the launch option are set up.")}
        </Banner>
        <PanelSectionRow>
          <ButtonItem
            layout="below"
            disabled={removing}
            onClick={async () => {
              setRemoving(true);
              try {
                await controller.removeLsfgLaunchOptions();
              } finally {
                setRemoving(false);
              }
            }}
          >
            {t("Remove ~/lsfg from the launch options")}
          </ButtonItem>
        </PanelSectionRow>
      </>
    );
  }
  return (
    <>
      <Banner tone="warn" icon={<FaExclamationTriangle />}>
        {t("LSFG will not work: {problem}", { problem: check.problem })}
      </Banner>
      {check.fixable && (
        <PanelSectionRow>
          <ButtonItem
            layout="below"
            disabled={fixing}
            onClick={async () => {
              setFixing(true);
              try {
                await controller.fixLsfgLaunchOptions();
              } finally {
                setFixing(false);
              }
            }}
          >
            {t("Add ~/lsfg to the launch options")}
          </ButtonItem>
        </PanelSectionRow>
      )}
    </>
  );
}

/** Steam's icon for a game; null for shortcuts without one or on any error. */
function gameIconUrl(appid: string | null): string | null {
  if (!appid || appid === "default") return null;
  try {
    const store = (window as any).appStore;
    const overview = store?.GetAppOverviewByAppID?.(Number(appid));
    return (overview && store.GetIconURLForApp?.(overview)) || null;
  } catch {
    return null;
  }
}

function GameIcon({ appid }: { appid: string | null }) {
  const url = gameIconUrl(appid);
  const [failed, setFailed] = useState<string | null>(null);
  if (!url || failed === url) return null;
  return (
    <img
      src={url}
      alt=""
      onError={() => setFailed(url)}
      style={{ width: 36, height: 36, borderRadius: 4, flexShrink: 0, marginLeft: "auto", objectFit: "cover" }}
    />
  );
}

const COMPAT_LOOK: Record<CompatResult["status"], { icon: ReactNode; color: string; label: string }> = {
  ok: { icon: <FaCheckCircle />, color: "#59bf40", label: "Compatible" },
  untested: { icon: <FaExclamationTriangle />, color: "#ffc107", label: "Untested" },
  incompatible: { icon: <FaTimesCircle />, color: "#ff6b6b", label: "Incompatible" },
  missing: { icon: <FaMinusCircle />, color: "#9aa4b1", label: "Not available" },
};

/** One dependency: icon + label carry the status (never colour alone). */
function CompatRow({ result }: { result: CompatResult }) {
  const look = COMPAT_LOOK[result.status];
  return (
    <PanelSectionRow>
      <div style={{ display: "flex", gap: 8, padding: "6px 0" }}>
        <div style={{ color: look.color, display: "flex", paddingTop: 2, flexShrink: 0 }}>{look.icon}</div>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 13 }}>
            {result.name}
            {result.version && <span style={hint}> · {result.version}</span>}
            <span style={{ ...hint, color: look.color, opacity: 1 }}> · {t(look.label)}</span>
          </div>
          <div style={hint}>{result.message}</div>
        </div>
      </div>
    </PanelSectionRow>
  );
}

function CompatSection() {
  const state = useController();
  const [checking, setChecking] = useState(false);
  return (
    <Group id="compat" title={t("Compatibility")} defaultOpen={false}>
      {state.compat.length ? (
        state.compat.map((result) => <CompatRow key={result.id} result={result} />)
      ) : (
        <PanelSectionRow>
          <div style={hint}>{t("Checking…")}</div>
        </PanelSectionRow>
      )}
      <PanelSectionRow>
        <ButtonItem
          layout="below"
          disabled={checking}
          onClick={async () => {
            setChecking(true);
            try {
              await controller.refreshCompat();
            } finally {
              setChecking(false);
            }
          }}
        >
          {checking ? t("Checking…") : t("Check again")}
        </ButtonItem>
      </PanelSectionRow>
    </Group>
  );
}

/** Top-of-panel warning when an integration is skipped for compatibility. */
function CompatAlert() {
  const state = useController();
  const broken = state.compat.filter((result) => result.status === "incompatible");
  if (!broken.length) return null;
  return (
    <Banner tone="warn" icon={<FaExclamationTriangle />}>
      {t(
        broken.length === 1
          ? "{names} is not compatible: that part of the profiles is not applied. Details in Settings → Compatibility."
          : "{names} are not compatible: that part of the profiles is not applied. Details in Settings → Compatibility.",
        { names: broken.map((result) => `${result.name} ${result.version ?? ""}`.trim()).join(", ") },
      )}
    </Banner>
  );
}

function Status({ data, mode }: { data: ProfilesData; mode: Mode }) {
  const state = useController();
  return (
    <PanelSection>
      <PanelSectionRow>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ fontSize: 22, display: "flex" }}>{MODE_ICONS[mode]}</div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600 }}>{t(MODE_LABELS[mode])}</div>
            <div style={{ ...hint, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {state.gameId && state.gameId !== "default" ? state.gameName : t("No game running")}
            </div>
          </div>
          <GameIcon appid={state.gameId} />
        </div>
      </PanelSectionRow>
      <PanelSectionRow>
        <div style={{ paddingTop: 6 }}>
          <div style={{ fontSize: 13, marginBottom: 4 }}>
            {t("Active profile:")} <b>{profileName(data, state.activeProfileId)}</b>
            {state.busy && <span style={hint}> · {t("applying…")}</span>}
          </div>
          {state.lastNotes.length ? (
            <div>
              {state.lastNotes.map((note, index) => (
                <NoteChip key={index} note={note} />
              ))}
            </div>
          ) : (
            <div style={hint}>{t(state.lastResult)}</div>
          )}
        </div>
      </PanelSectionRow>
      <ActiveRuntime data={data} />
      <CommunityMatch />
      {data.profiles.find((profile) => profile.id === state.activeProfileId)?.lsfg.enabled && <LsfgStatus />}
      <CompatAlert />
    </PanelSection>
  );
}

const RUNTIME_POLL_MS = 15000;

/**
 * With a game running, its best community profile for this player, if the
 * catalog has any: opens the import preview. The rest are in Shared profiles.
 */
function CommunityMatch() {
  const state = useController();
  const visible = useQuickAccessVisible();
  const device = useDevice();
  const appid = state.gameId && state.gameId !== "default" ? state.gameId : null;
  const [entries, setEntries] = useState<CatalogEntry[]>([]);

  useEffect(() => {
    setEntries([]);
    if (!visible || !appid) return;
    let alive = true;
    controller.catalogProfiles(appid).then((result) => alive && setEntries(result.ok ? result.profiles : []));
    return () => {
      alive = false;
    };
  }, [appid, visible]);

  if (!appid || !entries.length) return null;
  const best = rankCatalog(entries, device, state.mode?.mode ?? null)[0];
  const same = Boolean(device?.model && best.share.device?.model === device.model);
  const watts = best.share.battery?.watts;
  const total = watts && best.share.battery?.fullWh ? (best.share.battery.fullWh / watts) * 3600 : null;
  return (
    <PanelSectionRow>
      <ButtonItem
        layout="below"
        description={[
          best.share.profile.name,
          best.share.device && (same ? `${best.share.device.name} ✓` : best.share.device.name),
          total !== null && t("{time} in total", { time: formatDuration(total) }),
          entries.length > 1 && t("{count} more in Shared profiles", { count: entries.length - 1 }),
        ]
          .filter(Boolean)
          .join(" · ")}
        onClick={() => {
          controller.setSectionOpen("shared", true);
          showImport(best.share, best.issue);
        }}
      >
        {t(entries.length === 1 ? "1 community profile for this game" : "{count} community profiles for this game", {
          count: entries.length,
        })}
      </ButtonItem>
    </PanelSectionRow>
  );
}

/**
 * Battery runtime of the active profile in this game, from its measured
 * average on battery: on a full charge and with the charge left now.
 */
function ActiveRuntime({ data }: { data: ProfilesData }) {
  const state = useController();
  const visible = useQuickAccessVisible();
  const appid = state.gameId || "default";
  const profileId = state.activeProfileId;
  const [summary, setSummary] = useState<BatterySummary | null>(null);

  useEffect(() => {
    if (!visible || !data.settings.batteryLog) return;
    let alive = true;
    const refresh = () => controller.batterySummary(appid).then((result) => alive && setSummary(result));
    refresh();
    const timer = setInterval(refresh, RUNTIME_POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [appid, visible, data.settings.batteryLog]);

  const battery = summary?.battery;
  if (!data.settings.batteryLog || !battery || !profileId) return null;
  const measured = summary.entries.filter((entry) => entry.profileId === profileId && entry.source === "battery");
  const seconds = measured.reduce((total, entry) => total + entry.seconds, 0);
  const watts = averageWatts({ seconds, energyWh: measured.reduce((total, entry) => total + entry.energyWh, 0) });
  if (seconds < 60 || watts <= 0) {
    return (
      <PanelSectionRow>
        <div style={{ ...hint, marginTop: 4 }}>
          {t("Runtime: no battery measurements of this profile in this game yet.")}
        </div>
      </PanelSectionRow>
    );
  }
  const total = battery.full_wh ? (battery.full_wh / watts) * 3600 : null;
  const charging = battery.status !== "Discharging";
  const left = battery.energy_wh ? (battery.energy_wh / watts) * 3600 : null;
  const few = seconds < RELIABLE_SECONDS;
  return (
    <PanelSectionRow>
      <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
        <StatTile
          label={t("Total runtime")}
          value={total !== null ? `≈ ${formatDuration(total)}` : "—"}
          // Average draw and how long it was measured; the tile is too narrow for more.
          sub={[`${watts.toFixed(1)} W`, few ? t("little data") : formatDuration(seconds)].join(" · ")}
        />
        <StatTile
          label={t("Left now")}
          value={left !== null ? `≈ ${formatDuration(left)}` : "—"}
          sub={
            charging
              ? t("once unplugged, at {capacity} %", { capacity: battery.capacity ?? "—" })
              : t("with your current {capacity} %", { capacity: battery.capacity ?? "—" })
          }
        />
      </div>
    </PanelSectionRow>
  );
}

function QuickSwitch({ data, mode }: { data: ProfilesData; mode: Mode }) {
  const state = useController();
  const appid = state.gameId || "default";
  const inGame = appid !== "default";
  // Mode defaults are always global; in a game, also its own profiles.
  const available = profilesFor(data, inGame ? appid : null, mode);
  const list = available.length ? available : data.profiles.filter(isGlobal);
  const options = list.map((profile) => ({ label: profileLabel(profile), data: profile.id }));
  const defaultName = profileName(data, data.defaults[mode]);
  if (inGame) options.unshift({ label: t("Default ({name})", { name: defaultName }), data: "" });

  const assigned = data.games[appid]?.byMode?.[mode];
  const selected = inGame ? assigned || "" : data.defaults[mode];

  return (
    <Section id="profile" title={t("Profile")}>
      <PanelSectionRow>
        <GuardedDropdownItem
          layout="below"
          label={t(inGame ? "For this game in {mode}" : "Default in {mode}", { mode: t(MODE_LABELS[mode]) })}
          description={t(
            inGame
              ? assigned
                ? "Assigned to this game. Remembered next time."
                : "Uses the mode's default. Pick one to pin it to this game."
              : "Used by games without their own profile for this mode.",
          )}
          rgOptions={options}
          selectedOption={selected}
          onChange={async ({ data: id }) => {
            if (inGame) await controller.assignGame(appid, mode, id || null);
            else await controller.setDefault(mode, id);
            controller.requestApply("manual");
          }}
        />
      </PanelSectionRow>
      <PanelSectionRow>
        <ButtonItem layout="below" onClick={() => controller.requestApply("manual")} disabled={state.busy}>
          {state.busy ? t("Applying…") : t("Apply now")}
        </ButtonItem>
      </PanelSectionRow>
    </Section>
  );
}

const UNSET = "__unset__";
const EPP_LABELS: Record<string, string> = {
  power: "Power saving",
  balance_power: "Balanced (power)",
  balance_performance: "Balanced (performance)",
  performance: "Performance",
};
const GOVERNOR_LABELS: Record<string, string> = { powersave: "Power saving (powersave)", performance: "Performance" };
const GPU_MODE_OPTIONS = [
  { label: "Unchanged", data: UNSET },
  { label: "Battery (minimum)", data: "BATTERY" },
  { label: "Balanced", data: "BALANCE" },
  { label: "Performance (maximum)", data: "PERFORMANCE" },
  { label: "Fixed frequency", data: "FIXED" },
  { label: "Range", data: "RANGE" },
];
const FPS_CAP_OPTIONS = [
  { label: "Unchanged", data: UNSET },
  { label: "No limit", data: 0 },
  ...[30, 40, 45, 60].map((fps) => ({ label: `${fps} FPS`, data: fps })),
];
const TRI_STATE = [
  { label: "Unchanged", data: UNSET },
  { label: "On", data: true },
  { label: "Off", data: false },
];

/**
 * Expert: SimpleDeckyTDP's GPU / CPU options for this profile. "Unchanged"
 * removes the key, so SimpleDeckyTDP keeps whatever it has.
 */
function SdtdpOptions({ profile, patch }: { profile: Profile; patch: (values: Partial<Profile>) => void }) {
  const caps = useController().tdpCaps;
  const sdtdp = profile.sdtdp || {};
  const set = (values: Partial<SdtdpSettings>) => {
    const next: Record<string, any> = { ...sdtdp, ...values };
    for (const key of Object.keys(next)) if (next[key] === undefined || next[key] === UNSET) delete next[key];
    patch({ sdtdp: next as SdtdpSettings });
  };
  if (!caps) {
    return (
      <PanelSectionRow>
        <div style={hint}>{t("SimpleDeckyTDP is not responding: its advanced options cannot be read.")}</div>
      </PanelSectionRow>
    );
  }
  const gpuLow = caps.gpuMin || 200;
  const gpuHigh = caps.gpuMax || 3000;
  const clampGpu = (value: number | undefined, fallback: number) =>
    Math.min(gpuHigh, Math.max(gpuLow, Math.round((value ?? fallback) / 50) * 50));

  return (
    <>
      <PanelSectionRow>
        <GuardedDropdownItem
          label="GPU"
          description={
            caps.gpuMax ? t("Device range: {min}–{max} MHz.", { min: gpuLow, max: gpuHigh }) : undefined
          }
          rgOptions={translated(GPU_MODE_OPTIONS)}
          selectedOption={sdtdp.gpuMode ?? UNSET}
          onChange={({ data: gpuMode }) =>
            set(
              gpuMode === UNSET
                ? { gpuMode: undefined, gpuFixed: undefined, gpuMin: undefined, gpuMax: undefined }
                : {
                    gpuMode,
                    gpuFixed: gpuMode === "FIXED" ? clampGpu(sdtdp.gpuFixed, (gpuLow + gpuHigh) / 2) : undefined,
                    gpuMin: gpuMode === "RANGE" ? clampGpu(sdtdp.gpuMin, gpuLow) : undefined,
                    gpuMax: gpuMode === "RANGE" ? clampGpu(sdtdp.gpuMax, gpuHigh) : undefined,
                  },
            )
          }
        />
      </PanelSectionRow>
      {sdtdp.gpuMode === "FIXED" && (
        <PanelSectionRow>
          <SliderField
            label={t("GPU frequency")}
            min={gpuLow}
            max={gpuHigh}
            step={50}
            value={clampGpu(sdtdp.gpuFixed, (gpuLow + gpuHigh) / 2)}
            showValue
            valueSuffix=" MHz"
            onChange={(gpuFixed) => set({ gpuFixed })}
          />
        </PanelSectionRow>
      )}
      {sdtdp.gpuMode === "RANGE" && (
        <>
          <PanelSectionRow>
            <SliderField
              label={t("Minimum GPU")}
              min={gpuLow}
              max={gpuHigh - 50}
              step={50}
              value={clampGpu(sdtdp.gpuMin, gpuLow)}
              showValue
              valueSuffix=" MHz"
              onChange={(gpuMin) => set({ gpuMin, gpuMax: Math.max(sdtdp.gpuMax ?? gpuHigh, gpuMin + 50) })}
            />
          </PanelSectionRow>
          <PanelSectionRow>
            <SliderField
              label={t("Maximum GPU")}
              min={gpuLow + 50}
              max={gpuHigh}
              step={50}
              value={clampGpu(sdtdp.gpuMax, gpuHigh)}
              showValue
              valueSuffix=" MHz"
              onChange={(gpuMax) => set({ gpuMax, gpuMin: Math.min(sdtdp.gpuMin ?? gpuLow, gpuMax - 50) })}
            />
          </PanelSectionRow>
        </>
      )}
      {caps.supportsCpuBoost && (
        <PanelSectionRow>
          <GuardedDropdownItem
            label="CPU boost"
            rgOptions={translated(TRI_STATE)}
            selectedOption={sdtdp.cpuBoost ?? UNSET}
            onChange={({ data: cpuBoost }) => set({ cpuBoost })}
          />
        </PanelSectionRow>
      )}
      {caps.supportsSmt && (
        <PanelSectionRow>
          <GuardedDropdownItem
            label="SMT"
            description={t("Turning it off halves the threads: saves power in light games.")}
            rgOptions={translated(TRI_STATE)}
            selectedOption={sdtdp.smt ?? UNSET}
            onChange={({ data: smt }) => set({ smt })}
          />
        </PanelSectionRow>
      )}
      {caps.eppOptions.length > 0 && (
        <PanelSectionRow>
          <GuardedDropdownItem
            layout="below"
            label={t("Energy preference (EPP)")}
            rgOptions={[
              { label: t("Unchanged"), data: UNSET },
              ...caps.eppOptions.map((value) => ({ label: EPP_LABELS[value] ? t(EPP_LABELS[value]) : value, data: value })),
            ]}
            selectedOption={sdtdp.epp ?? UNSET}
            onChange={({ data: epp }) => set({ epp })}
          />
        </PanelSectionRow>
      )}
      {caps.governorOptions.length > 0 && (
        <PanelSectionRow>
          <GuardedDropdownItem
            layout="below"
            label={t("CPU governor")}
            rgOptions={[
              { label: t("Unchanged"), data: UNSET },
              ...caps.governorOptions.map((value) => ({
                label: GOVERNOR_LABELS[value] ? t(GOVERNOR_LABELS[value]) : value,
                data: value,
              })),
            ]}
            selectedOption={sdtdp.governor ?? UNSET}
            onChange={({ data: governor }) => set({ governor })}
          />
        </PanelSectionRow>
      )}
    </>
  );
}

function ProfileEditor({ data, mode }: { data: ProfilesData; mode: Mode }) {
  const state = useController();
  const editingId = state.editor.profileId;
  const setEditingId = (id: string | null) => controller.setEditor({ profileId: id });
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [tdpDraft, setTdpDraft] = useState<number | null>(null);
  // Outside a game every profile can be edited; in a game, the global ones and its own.
  const runningGame = state.gameId && state.gameId !== "default" ? state.gameId : null;
  const editable = runningGame ? data.profiles.filter((item) => usableBy(item, runningGame)) : data.profiles;
  const profile =
    editable.find((item) => item.id === editingId) ||
    editable.find((item) => item.id === state.activeProfileId) ||
    editable[0];

  useEffect(() => {
    setNameDraft(profile?.name || null);
    setTdpDraft(null);
  }, [profile?.id, profile?.name]);

  if (!profile) return null;
  const patch = (values: Partial<Profile>) => controller.updateProfile(profile.id, values);
  const isActive = profile.id === state.activeProfileId;
  const expert = state.data?.settings.viewMode === "expert";
  const inGame = Boolean(runningGame);
  // The game a scope change can point at: the profile's own, or the running one.
  const scopeGame = profile.gameId || runningGame;
  const lastGlobal = isGlobal(profile) && data.profiles.filter(isGlobal).length <= 1;
  const firmware = state.tdpLimits.firmware;

  const toggleMode = (target: Mode, enabled: boolean) => {
    const modes = enabled ? [...new Set([...profile.modes, target])] : profile.modes.filter((m) => m !== target);
    if (modes.length) patch({ modes: MODES.filter((m) => modes.includes(m)) });
  };

  const confirmDelete = () =>
    showModal(
      <ConfirmModal
        strTitle={t('Delete "{name}"', { name: profile.name })}
        strDescription={t("Games and modes that used it will switch to their default profile. This cannot be undone.")}
        strOKButtonText={t("Delete")}
        strCancelButtonText={t("Cancel")}
        bDestructiveWarning
        onOK={async () => {
          await controller.deleteProfile(profile.id);
          setEditingId(null);
        }}
      />,
    );

  return (
    <Section id="editor" title={t("Edit profile")} defaultOpen={false}>
      <PanelSectionRow>
        <GuardedDropdownItem
          layout="below"
          label={t("Profile")}
          description={[isActive && t("Active now: changes apply immediately."), profileUsage(data, profile.id)]
            .filter(Boolean)
            .join(" ")}
          rgOptions={editable
            .map((item) => {
              // Outside the profile's own game, name the game it belongs to.
              const base =
                item.gameId && item.gameId !== runningGame
                  ? `${item.name} · ${gameName(data, item.gameId)}`
                  : profileLabel(item);
              return { label: item.id === state.activeProfileId ? `${base} (${t("active")})` : base, data: item.id };
            })}
          selectedOption={profile.id}
          onChange={({ data: id }) => setEditingId(id)}
        />
      </PanelSectionRow>
      <PanelSectionRow>
        <div style={hint}>
          {t("Options marked")} <RestartBadge /> {t("only apply when the game launches.")}
        </div>
      </PanelSectionRow>
      <PanelSectionRow>
        <TextField
          label={t("Name")}
          value={nameDraft ?? profile.name}
          onChange={(event) => setNameDraft(event.currentTarget.value)}
          onBlur={() => {
            const name = nameDraft?.trim();
            if (name && name !== profile.name) patch({ name });
          }}
        />
      </PanelSectionRow>
      <PanelSectionRow>
        {scopeGame ? (
          <GuardedDropdownItem
            layout="below"
            label={t("Scope")}
            description={t(
              profile.gameId
                ? "Only shows up in this game and cannot be a mode's default."
                : "Global: can be used in any game and as a default.",
            )}
            rgOptions={[
              { label: t("Global · all games"), data: "" },
              { label: t("Only {game}", { game: gameName(data, scopeGame) }), data: scopeGame },
            ]}
            selectedOption={profile.gameId || ""}
            onChange={({ data: appid }) => controller.setProfileScope(profile.id, appid || null)}
          />
        ) : (
          <div style={hint}>{t("Global. To make it exclusive to a game, edit it with that game running.")}</div>
        )}
      </PanelSectionRow>

      <Group id="editor.performance" title={t("Performance")}>
        <PanelSectionRow>
          <SliderField
            label="TDP"
            description={t("Range set in SimpleDeckyTDP: {min}–{max} W.", {
              min: state.tdpLimits.min,
              max: state.tdpLimits.max,
            })}
            min={state.tdpLimits.min}
            max={state.tdpLimits.max}
            step={1}
            value={tdpDraft ?? profile.tdp}
            showValue
            valueSuffix=" W"
            onChange={(tdp) => {
              setTdpDraft(tdp);
              patch({ tdp });
            }}
          />
        </PanelSectionRow>
        {firmware && (profile.tdp < firmware.min || profile.tdp > firmware.max) && (
          <Banner tone="warn" icon={<FaExclamationTriangle />}>
            {t(
              "{tdp} W is outside the range the firmware accepts ({min}–{max} W): SimpleDeckyTDP will apply the closest allowed value.",
              { tdp: tdpDraft ?? profile.tdp, ...firmware },
            )}
          </Banner>
        )}
        {expert ? (
          <SdtdpOptions profile={profile} patch={patch} />
        ) : (
          Object.keys(profile.sdtdp || {}).length > 0 && (
            <PanelSectionRow>
              <div style={hint}>
                {t("This profile also sets SimpleDeckyTDP GPU/CPU options (edited in expert mode).")}
              </div>
            </PanelSectionRow>
          )
        )}
      </Group>

      <Group id="editor.display" title={t("Display")}>
        <PanelSectionRow>
          <GuardedDropdownItem
            layout="below"
            label={<RestartLabel>{t("Resolution")}</RestartLabel>}
            description={t("Steam's maximum game resolution. Applied when the game launches.")}
            rgOptions={RESOLUTIONS.map((value) => ({ label: resolutionLabel(value), data: value }))}
            selectedOption={profile.resolution}
            onChange={({ data: resolution }) => {
              patch({ resolution });
              if (isActive && resolution !== profile.resolution) notifyRestart(t("the resolution"));
            }}
          />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField
            label={t("FSR filter")}
            description={t("Restores sharpness when playing below native resolution.")}
            checked={profile.fsr.enabled}
            onChange={(enabled) => patch({ fsr: { ...profile.fsr, enabled } })}
          />
        </PanelSectionRow>
        {profile.fsr.enabled && (
          <PanelSectionRow>
            <SliderField
              label={t("FSR sharpness")}
              description={t("0 = sharpest, 5 = softest.")}
              min={0}
              max={5}
              step={1}
              value={profile.fsr.sharpness}
              showValue
              onChange={(sharpness) => patch({ fsr: { ...profile.fsr, sharpness } })}
            />
          </PanelSectionRow>
        )}
      </Group>

      <Group id="editor.framegen" title="Frame generation">
        <PanelSectionRow>
          <ToggleField
            label="Lossless Scaling (LSFG)"
            description={t("Requires ~/lsfg %command% in the game's launch options.")}
            checked={profile.lsfg.enabled}
            onChange={(enabled) => {
              patch({ lsfg: { ...profile.lsfg, enabled } });
              if (enabled) controller.refreshLsfgCheck();
            }}
          />
        </PanelSectionRow>
        {profile.lsfg.enabled && (
          <>
            {!isActive && <LsfgStatus />}
            <PanelSectionRow>
              <GuardedDropdownItem
                label={t("Multiplier")}
                rgOptions={MULTIPLIERS}
                selectedOption={profile.lsfg.multiplier}
                onChange={({ data: multiplier }) => patch({ lsfg: { ...profile.lsfg, multiplier } })}
              />
            </PanelSectionRow>
            <PanelSectionRow>
              <SliderField
                label="Flow scale"
                description={t("Lower = less GPU cost, less accuracy.")}
                min={0.25}
                max={1}
                step={0.05}
                value={profile.lsfg.flowScale}
                showValue
                onChange={(flowScale) => patch({ lsfg: { ...profile.lsfg, flowScale } })}
              />
            </PanelSectionRow>
            {expert && (
              <>
                <PanelSectionRow>
                  <GuardedDropdownItem
                    label={t("Performance mode")}
                    description={t("Lighter model: less GPU cost, slightly lower quality.")}
                    rgOptions={translated(TRI_STATE)}
                    selectedOption={profile.lsfg.performanceMode ?? UNSET}
                    onChange={({ data }) =>
                      patch({ lsfg: { ...profile.lsfg, performanceMode: data === UNSET ? undefined : data } })
                    }
                  />
                </PanelSectionRow>
                <PanelSectionRow>
                  <GuardedDropdownItem
                    layout="below"
                    label={<RestartLabel>{t("Base FPS limit")}</RestartLabel>}
                    description={t("Before the multiplier. DirectX games only; applied when the game launches.")}
                    rgOptions={translated(FPS_CAP_OPTIONS)}
                    selectedOption={profile.lsfg.fpsCap ?? UNSET}
                    onChange={({ data }) => {
                      const fpsCap = data === UNSET ? undefined : data;
                      patch({ lsfg: { ...profile.lsfg, fpsCap } });
                      if (isActive && fpsCap !== undefined && fpsCap !== profile.lsfg.fpsCap) {
                        notifyRestart(t("the FPS limit"));
                      }
                    }}
                  />
                </PanelSectionRow>
              </>
            )}
          </>
        )}
      </Group>

      <Group id="editor.modes" title={t("Available in")} defaultOpen={false}>
        <PanelSectionRow>
          <div style={hint}>
            {t("Can only be assigned in these modes. Removing a mode clears its assignments there.")}
          </div>
        </PanelSectionRow>
        {MODES.map((target) => (
          <PanelSectionRow key={target}>
            <ToggleField
              label={t(MODE_LABELS[target])}
              icon={MODE_ICONS[target]}
              checked={profile.modes.includes(target)}
              disabled={profile.modes.length === 1 && profile.modes.includes(target)}
              onChange={(enabled) => toggleMode(target, enabled)}
            />
          </PanelSectionRow>
        ))}
      </Group>

      <Group id="editor.manage" title={t("Manage")} defaultOpen={false}>
        <PanelSectionRow>
          <ButtonItem
            layout="below"
            onClick={async () => {
              const id = await controller.createProfile(mode, profile.id);
              if (id) setEditingId(id);
            }}
          >
            {t("Duplicate profile")}
          </ButtonItem>
        </PanelSectionRow>
        <PanelSectionRow>
          <ButtonItem
            layout="below"
            onClick={async () => {
              const id = await controller.createProfile(mode);
              if (id) setEditingId(id);
            }}
          >
            {t("New global profile for {mode}", { mode: t(MODE_LABELS[mode]) })}
          </ButtonItem>
        </PanelSectionRow>
        {inGame && (
          <PanelSectionRow>
            <ButtonItem
              layout="below"
              description={t("A copy of the profile it uses now, assigned to this game in the current mode.")}
              onClick={async () => {
                const id = await controller.createGameProfile(state.gameId!, mode);
                if (id) setEditingId(id);
                controller.requestApply("manual");
              }}
            >
              {t("New profile for this game only")}
            </ButtonItem>
          </PanelSectionRow>
        )}
        <PanelSectionRow>
          <ButtonItem
            layout="below"
            description={t("A code or file with its settings, the device and the measured power draw.")}
            onClick={() => showModal(<ShareModal profileId={profile.id} />)}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <FaShareAlt /> {t("Share profile")}
            </span>
          </ButtonItem>
        </PanelSectionRow>
        <PanelSectionRow>
          <ButtonItem layout="below" onClick={confirmDelete} disabled={lastGlobal}>
            {t("Delete profile")}
          </ButtonItem>
        </PanelSectionRow>
      </Group>
    </Section>
  );
}

const BATTERY_POLL_MS = 5000;
const CHART_RANGES = [
  { label: "30 min", seconds: 1800 },
  { label: "1 h", seconds: 3600 },
  { label: "3 h", seconds: 10800 },
];
// Averages over less than this are shown but flagged as unreliable.
const RELIABLE_SECONDS = 10 * 60;
const BAR = "#1a9fff";

function formatDuration(seconds: number) {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

function averageWatts(entry: { seconds: number; energyWh: number }) {
  return entry.seconds > 0 ? (entry.energyWh * 3600) / entry.seconds : 0;
}

/** Small label over a big number; three of these make the header row. */
function StatTile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div style={{ flex: 1, minWidth: 0, padding: "6px 8px", borderRadius: 4, background: "rgba(255,255,255,0.05)" }}>
      <div style={{ ...hint, whiteSpace: "nowrap" }}>{label}</div>
      <div
        style={{ fontSize: 18, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}
      >
        {value}
      </div>
      {sub && (
        <div style={{ ...hint, fontSize: 10, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          {sub}
        </div>
      )}
    </div>
  );
}

/** One profile's average for this game, with a bar relative to the hungriest. */
function BatteryRow({
  entry,
  fullWh,
  active,
  maxWatts,
}: {
  entry: BatteryEntry;
  fullWh: number | null;
  active: boolean;
  maxWatts: number;
}) {
  const watts = averageWatts(entry);
  const perHour = fullWh ? (watts / fullWh) * 100 : null;
  const runtime = fullWh && watts > 0 ? (fullWh / watts) * 3600 : null;
  const few = entry.seconds < RELIABLE_SECONDS;
  return (
    <PanelSectionRow>
      <div style={{ padding: "6px 0" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
          <span
            style={{
              fontSize: 13,
              fontWeight: active ? 700 : 400,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {active && <span style={{ color: BAR }}>● </span>}
            {entry.profile || entry.profileId}
          </span>
          <span style={{ fontSize: 13, fontWeight: 600, whiteSpace: "nowrap" }}>{watts.toFixed(1)} W</span>
        </div>
        <div style={{ height: 4, borderRadius: 2, background: "rgba(255,255,255,0.08)", margin: "4px 0" }}>
          <div
            style={{
              width: `${maxWatts > 0 ? Math.max(4, (watts / maxWatts) * 100) : 0}%`,
              height: "100%",
              borderRadius: 2,
              background: BAR,
              opacity: few ? 0.5 : 1,
            }}
          />
        </div>
        <div style={{ ...hint, fontSize: 10 }}>
          {runtime !== null && t("≈ {time} on a full charge", { time: formatDuration(runtime) })}
          {perHour !== null && ` · ${perHour.toFixed(0)} %/h`}
          {` · ${t("{time} measured", { time: formatDuration(entry.seconds) })}`}
          {few && ` · ${t("little data")}`}
        </div>
      </div>
    </PanelSectionRow>
  );
}

/** Period selector as a compact segmented control (gamepad-focusable). */
function RangeSelector({ value, onChange }: { value: number; onChange: (seconds: number) => void }) {
  return (
    <Focusable style={{ display: "flex", gap: 4 }} flow-children="horizontal">
      {CHART_RANGES.map((range) => {
        const selected = range.seconds === value;
        return (
          <DialogButton
            key={range.seconds}
            onClick={() => onChange(range.seconds)}
            style={{
              flex: 1,
              minWidth: 0,
              padding: "4px 0",
              fontSize: 12,
              height: 28,
              background: selected ? BAR : undefined,
              color: selected ? "#fff" : undefined,
            }}
          >
            {range.label}
          </DialogButton>
        );
      })}
    </Focusable>
  );
}

function BatterySection({ data }: { data: ProfilesData }) {
  const state = useController();
  const appid = state.gameId || "default";
  const [summary, setSummary] = useState<BatterySummary | null>(null);
  const [history, setHistory] = useState<BatteryPoint[]>([]);
  const chartSeconds = state.chartSeconds;
  // The panel stays mounted (alwaysRender), so only poll while it is shown,
  // and not while the section is collapsed.
  const quickAccessVisible = useQuickAccessVisible();
  const collapsed = !(data.settings.sections?.battery ?? false);
  const visible = quickAccessVisible && !collapsed;

  useEffect(() => {
    if (!visible) return;
    let alive = true;
    const refresh = () =>
      Promise.all([controller.batterySummary(appid), controller.batteryHistory(chartSeconds)]).then(
        ([result, points]) => {
          if (!alive) return;
          setSummary(result);
          setHistory(points);
        },
      );
    refresh();
    const timer = setInterval(refresh, BATTERY_POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [appid, chartSeconds, data.settings.batteryLog, visible]);

  if (!data.settings.batteryLog) return null;
  const battery = summary?.battery;
  if (!summary || !battery) {
    return (
      <Section id="battery" title={t("System power")} defaultOpen={false}>
        <PanelSectionRow>
          <div style={hint}>{summary ? t("No power sensor found.") : t("Reading power…")}</div>
        </PanelSectionRow>
      </Section>
    );
  }

  const discharging = battery.status === "Discharging";
  // Battery draw is the whole system; on external power only the APU is measurable.
  const source = battery.source;
  const onApu = source === "apu";
  const session =
    summary.session && summary.session.appid === appid && summary.session.source === source ? summary.session : null;
  const sessionWatts = session ? averageWatts(session) : 0;
  // Remaining time from the session average once it is meaningful, else live draw.
  const drawForEstimate = session && session.seconds >= 120 ? sessionWatts : battery.system_w || 0;
  const remaining =
    discharging && battery.energy_wh && drawForEstimate > 0 ? (battery.energy_wh / drawForEstimate) * 3600 : null;
  // Compare like with like: entries measured the same way as right now.
  const entries = summary.entries
    .filter((entry) => entry.seconds >= 60 && entry.source === (source || "battery"))
    .sort((a, b) => averageWatts(a) - averageWatts(b));
  const maxWatts = Math.max(0, ...entries.map(averageWatts));
  const where = appid === "default" ? t("outside games") : state.gameName || appid;

  const confirmReset = () =>
    showModal(
      <ConfirmModal
        strTitle={t("Clear measurements")}
        strDescription={t("The power measurements for {where} will be cleared. The CSV is not changed.", { where })}
        strOKButtonText={t("Clear")}
        strCancelButtonText={t("Cancel")}
        bDestructiveWarning
        onOK={() =>
          controller
            .resetBattery(appid)
            .then(() => controller.batterySummary(appid))
            .then(setSummary)
        }
      />,
    );

  return (
    <Section id="battery" title={t("System power")} defaultOpen={false}>
      {/* 1. Now: three tiles, then what the current session averages. */}
      <PanelSectionRow>
        <div style={{ display: "flex", gap: 6 }}>
          <StatTile
            label={t("Power")}
            value={battery.system_w !== null ? `${battery.system_w.toFixed(1)} W` : "—"}
            sub={source ? t(onApu ? "APU only" : "system") : undefined}
          />
          <StatTile label={t("Remaining")} value={remaining !== null ? formatDuration(remaining) : "—"} />
          <StatTile label={t("Charge")} value={battery.capacity !== null ? `${battery.capacity} %` : "—"} />
        </div>
      </PanelSectionRow>
      <PanelSectionRow>
        <div style={{ ...hint, paddingTop: 4 }}>
          {onApu && (
            <div style={{ paddingBottom: 2 }}>
              {t("On the charger only the APU (CPU + GPU) can be measured; screen and the rest are not included.")}
            </div>
          )}
          {!source
            ? t("On the charger and without an APU sensor: power cannot be measured.")
            : session && session.seconds > 0
              ? t("Session with {profile}: {watts} W average over {time}", {
                  profile: session.profile,
                  watts: sessionWatts.toFixed(1),
                  time: formatDuration(session.seconds),
                })
              : t("Measuring… (one sample every 10 s)")}
        </div>
      </PanelSectionRow>

      {/* 2. Over time. */}
      <Group id="battery.chart" title={t("History")}>
        <PanelSectionRow>
          <RangeSelector value={chartSeconds} onChange={(seconds) => controller.setChartSeconds(seconds)} />
        </PanelSectionRow>
        <PanelSectionRow>
          <div style={{ paddingTop: 6 }}>
            <BatteryChart points={history} seconds={chartSeconds} />
          </div>
        </PanelSectionRow>
      </Group>

      {/* 3. Compare profiles for this game, lowest draw first. */}
      <Group
        id="battery.compare"
        title={t(onApu ? "Compare profiles · charger (APU)" : "Compare profiles · battery")}
      >
        {entries.length ? (
          entries.map((entry) => (
            <BatteryRow
              key={entry.profileId}
              entry={entry}
              fullWh={onApu ? null : battery.full_wh}
              active={entry.profileId === state.activeProfileId}
              maxWatts={maxWatts}
            />
          ))
        ) : (
          <PanelSectionRow>
            <div style={hint}>
              {t(
                onApu
                  ? "Play at least a minute on the charger with a profile to see it here."
                  : "Play at least a minute on battery with a profile to see it here.",
              )}
            </div>
          </PanelSectionRow>
        )}
      </Group>

      {/* 4. Housekeeping. */}
      {entries.length > 0 && (
        <PanelSectionRow>
          <ButtonItem
            layout="below"
            onClick={confirmReset}
            description={<span style={{ wordBreak: "break-all" }}>{t("CSV log:")} {summary.logPath}</span>}
          >
            {t("Clear this game's measurements")}
          </ButtonItem>
        </PanelSectionRow>
      )}
    </Section>
  );
}

/**
 * The game page focused in Big Picture before launching it: the game being
 * browsed, its profile for the current mode, and buttons to tune it (assign
 * an existing profile + open its editor) and add the ~/lsfg launch prefix.
 */
function Browsing({ data, mode }: { data: ProfilesData; mode: Mode }) {
  const state = useController();
  const [fixing, setFixing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const appid = state.focusedGameId;
  if (!appid) return null;
  const name = state.focusedGameName || appid;
  const assigned = data.games[appid]?.byMode?.[mode];
  // Global profiles plus the ones that belong to this focused game.
  const available = profilesFor(data, appid, mode);
  const options = available.map((profile) => ({ label: profileLabel(profile), data: profile.id }));
  const defaultName = profileName(data, data.defaults[mode]);
  if (!assigned) options.unshift({ label: t("Default ({name})", { name: defaultName }), data: "" });

  const check = state.focusedLsfgCheck;
  const fixable = check?.fixable;
  const problem = check?.problem;

  return (
    <Section id="browsing" title={t("Browsing")} defaultOpen={false}>
      <PanelSectionRow>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <GameIcon appid={appid} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600 }}>{name}</div>
            <div style={{ ...hint, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {t("Not launched yet. Tune it before launching.")}
            </div>
          </div>
        </div>
      </PanelSectionRow>
      <PanelSectionRow>
        <GuardedDropdownItem
          layout="below"
          label={t("For this game in {mode}", { mode: t(MODE_LABELS[mode]) })}
          description={t(
            assigned
              ? "Assigned to this game. Takes effect when it launches."
              : "Uses the mode's default. Pick one to pin it to this game.",
          )}
          rgOptions={options}
          selectedOption={assigned || ""}
          onChange={async ({ data: id }) => {
            await controller.tuneGame(appid, mode, id || null);
          }}
        />
      </PanelSectionRow>
      <PanelSectionRow>
        <ButtonItem
          layout="below"
          description={t("Assigns the profile this game would use, and opens its editor.")}
          onClick={async () => {
            const profile = controller.resolveProfile(data, mode, appid);
            if (profile) await controller.tuneGame(appid, mode, profile.id);
          }}
        >
          {t("Tune")}
        </ButtonItem>
      </PanelSectionRow>
      {fixable && (
        <PanelSectionRow>
          <ButtonItem
            layout="below"
            disabled={state.busy || fixing}
            onClick={async () => {
              setFixing(true);
              try {
                await controller.fixLsfgLaunchOptions(appid);
              } finally {
                setFixing(false);
              }
            }}
          >
            {t("Add ~/lsfg to the launch options")}
          </ButtonItem>
        </PanelSectionRow>
      )}
      {problem && (
        <Banner tone="warn" icon={<FaExclamationTriangle />}>
          {t("LSFG will not work: {problem}", { problem })}
        </Banner>
      )}
      {check && !problem && check.ready && (
        <>
          <Banner tone="ok" icon={<FaCheckCircle />}>
            {t("LSFG ready for this game: the launch option is set up.")}
          </Banner>
          <PanelSectionRow>
            <ButtonItem
              layout="below"
              disabled={state.busy || removing}
              onClick={async () => {
                setRemoving(true);
                try {
                  await controller.removeLsfgLaunchOptions(appid);
                } finally {
                  setRemoving(false);
                }
              }}
            >
              {t("Remove ~/lsfg from the launch options")}
            </ButtonItem>
          </PanelSectionRow>
        </>
      )}
    </Section>
  );
}

function GameAssignments({ data, mode }: { data: ProfilesData; mode: Mode }) {
  const state = useController();
  const appid = state.gameId || "default";
  if (appid === "default") return null;
  const game = data.games[appid];

  return (
    <Section id="game" title={t("This game per mode")}>
      {MODES.map((target) => (
        <PanelSectionRow key={target}>
          <GuardedDropdownItem
            layout="below"
            label={t(MODE_LABELS[target])}
            icon={MODE_ICONS[target]}
            description={target === mode ? t("Current mode") : undefined}
            rgOptions={[
              { label: t("Default ({name})", { name: profileName(data, data.defaults[target]) }), data: "" },
              // Only profiles available in this mode ("Available in"): global or this game's.
              ...profilesFor(data, appid, target).map((profile) => ({ label: profileLabel(profile), data: profile.id })),
            ]}
            selectedOption={game?.byMode?.[target] || ""}
            onChange={async ({ data: id }) => {
              await controller.assignGame(appid, target, id || null);
              if (target === mode) controller.requestApply("manual");
            }}
          />
        </PanelSectionRow>
      ))}
    </Section>
  );
}

// ---- shared profiles ---------------------------------------------------------

/** Chips for a profile's settings, with the same colours as the status chips. */
function settingsNotes(profile: SharedProfileSettings): ApplyNote[] {
  const notes: ApplyNote[] = [
    { text: `TDP ${profile.tdp} W`, ok: true },
    { text: resolutionLabel(profile.resolution), ok: true },
    profile.fsr.enabled
      ? { text: `FSR ${profile.fsr.sharpness}`, ok: true }
      : { text: `FSR ${t("off")}`, ok: true, off: true },
    profile.lsfg.enabled
      ? { text: `LSFG x${profile.lsfg.multiplier} · ${Math.round(profile.lsfg.flowScale * 100)} %`, ok: true }
      : { text: `LSFG ${t("off")}`, ok: true, off: true },
  ];
  if (profile.sdtdp && Object.keys(profile.sdtdp).length) notes.push({ text: t("advanced"), ok: null });
  return notes;
}

function useDevice() {
  const [device, setDevice] = useState<DeviceInfo | null>(null);
  useEffect(() => {
    controller.deviceInfo().then(setDevice);
  }, []);
  return device;
}

/** This device's battery right now, read once. */
function useBatteryNow() {
  const [battery, setBattery] = useState<BatterySummary["battery"]>(null);
  useEffect(() => {
    controller.batterySummary(null).then((summary) => setBattery(summary?.battery ?? null));
  }, []);
  return battery;
}

/** The author's note on a shared profile, set apart so it is not missed. */
function ShareNote({ text }: { text: string }) {
  return (
    <div
      style={{
        display: "flex",
        gap: 8,
        marginTop: 8,
        padding: "8px 10px",
        borderRadius: 4,
        borderLeft: "3px solid #1a9fff",
        background: "rgba(26, 159, 255, 0.10)",
        fontSize: 14,
        lineHeight: 1.4,
        overflowWrap: "anywhere",
      }}
    >
      <FaCommentAlt style={{ flexShrink: 0, marginTop: 3, color: "#1a9fff" }} />
      <span>{text}</span>
    </div>
  );
}

/** Name, game, settings, test device and battery estimate of a shared profile. */
function ShareCard({ share, device }: { share: SharedProfile; device: DeviceInfo | null }) {
  const { profile, battery } = share;
  const now = useBatteryNow();
  const same = Boolean(device && share.device && device.model && device.model === share.device.model);
  // Total: a full charge of the battery it was measured on. Left: this device's charge now.
  const runtime = battery?.fullWh ? (battery.fullWh / battery.watts) * 3600 : null;
  const left = battery && now?.energy_wh ? (now.energy_wh / battery.watts) * 3600 : null;
  const few = battery ? battery.minutes * 60 < RELIABLE_SECONDS : false;
  return (
    <div style={{ padding: "6px 0" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {profile.name}
          </div>
          <div style={{ ...hint, display: "flex", gap: 6, alignItems: "center" }}>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {share.game ? share.game.name : t("No specific game")}
            </span>
            <span style={{ display: "flex", gap: 4 }}>
              {profile.modes.map((mode) => (
                <span key={mode} title={t(MODE_LABELS[mode])} style={{ display: "flex" }}>
                  {MODE_ICONS[mode]}
                </span>
              ))}
            </span>
          </div>
        </div>
      </div>
      {share.notes && <ShareNote text={share.notes} />}
      <div style={{ marginTop: 6 }}>
        {settingsNotes(profile).map((note, index) => (
          <NoteChip key={index} note={note} />
        ))}
      </div>
      <div style={{ display: "flex", gap: 6, marginTop: 2 }}>
        <StatTile
          label={t("Tested on")}
          value={share.device?.name || t("Unknown")}
          sub={share.device ? (same ? t("Same as yours") : t("Another device")) : undefined}
        />
        <StatTile
          label={t("Average draw")}
          value={battery ? `${battery.watts.toFixed(1)} W` : "—"}
          sub={
            battery
              ? [t("{time} measured", { time: formatDuration(battery.minutes * 60) }), few && t("little data")]
                  .filter(Boolean)
                  .join(" · ")
              : t("No battery measurements")
          }
        />
      </div>
      {battery && (
        <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
          <StatTile
            label={t("Total runtime")}
            value={runtime !== null ? `≈ ${formatDuration(runtime)}` : "—"}
            sub={battery.fullWh ? t("on a full charge ({wh} Wh)", { wh: battery.fullWh }) : undefined}
          />
          <StatTile
            label={t("Left now")}
            value={left !== null ? `≈ ${formatDuration(left)}` : "—"}
            sub={
              now?.capacity !== null && now?.capacity !== undefined
                ? t("with your current {capacity} %", { capacity: now.capacity })
                : undefined
            }
          />
        </div>
      )}
    </div>
  );
}

/** Best effort: Steam's CEF may refuse the async clipboard API outside a user gesture. */
async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    return copied;
  }
}

function ShareModal({ profileId, closeModal }: { profileId: string; closeModal?: () => void }) {
  const state = useController();
  const device = useDevice();
  const [notes, setNotes] = useState("");
  const [result, setResult] = useState<{ share: SharedProfile; code: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [submission, setSubmission] = useState<{ issue: number } | { error: string } | null>(null);

  const build = (text: string) =>
    controller.exportProfile(profileId, text).then((answer) => {
      if (answer.ok) {
        setResult({ share: answer.share, code: answer.code });
        setError(null);
      } else setError(answer.error);
    });
  useEffect(() => {
    build("");
  }, [profileId]);

  /**
   * The code with the note as typed now. The note field only rebuilds the
   * code on blur, and Steam's on-screen keyboard may not blur it before a
   * button is pressed, so actions rebuild it first.
   */
  const current = async () => {
    const answer = await controller.exportProfile(profileId, notes);
    if (!answer.ok) {
      setError(answer.error);
      return null;
    }
    const fresh = { share: answer.share, code: answer.code };
    setResult(fresh);
    return fresh;
  };

  const copy = async () => {
    const fresh = await current();
    if (!fresh) return;
    const copied = await copyText(fresh.code);
    toaster.toast({ title: "Game Profiles", body: t(copied ? "Code copied" : "Could not copy the code") });
  };
  const save = async () => {
    const answer = await controller.saveShareFile(profileId, notes);
    if (answer.ok) setSavedPath(answer.path);
    else setError(answer.error);
  };

  return (
    <ModalRoot closeModal={closeModal} onCancel={closeModal}>
      <div style={{ fontSize: 20, fontWeight: 600, marginBottom: 8 }}>{t("Share profile")}</div>
      {error && <div style={{ color: "#ff6b6b", marginBottom: 8 }}>{t(error)}</div>}
      {result ? (
        <>
          <ShareCard share={result.share} device={device} />
          <TextField
            label={t("Note (optional)")}
            description={t("For example: which graphics settings you tested it with.")}
            value={notes}
            onChange={(event) => setNotes(event.currentTarget.value)}
            onBlur={() => build(notes)}
          />
          <TextField label={t("Code")} value={result.code} onChange={() => undefined} />
          <div style={{ ...hint, margin: "4px 0 8px" }}>
            {t("Whoever gets it can paste it in Shared profiles. It contains no personal data.")}{" "}
            {!result.share.game
              ? t("To publish it to the catalog, share it with the game running.")
              : state.github.status === "connected"
                ? t("Publishing as @{login}; submissions are reviewed automatically.", { login: state.github.login })
                : githubConfigured()
                  ? t("Connect GitHub in Settings to publish from here, or publish through the browser.")
                  : t("The community catalog needs a GitHub account; submissions are reviewed before they go live.")}
          </div>
          {savedPath && (
            <div style={{ ...hint, color: "#8fdc7a", opacity: 1, marginBottom: 8 }}>
              {t("Saved to {path}", { path: savedPath })}
            </div>
          )}
          <Focusable style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <DialogButton style={{ flex: 1, minWidth: 140 }} onClick={copy}>
              {t("Copy code")}
            </DialogButton>
            <DialogButton style={{ flex: 1, minWidth: 140 }} onClick={save}>
              {t("Save file")}
            </DialogButton>
            <CatalogPublishButton
              share={result.share}
              current={current}
              onDone={closeModal}
              onSubmitted={setSubmission}
            />
          </Focusable>
          {submission && "issue" in submission && <SubmissionStatus issue={submission.issue} />}
          {submission && "error" in submission && (
            <div style={{ ...hint, opacity: 1, color: "#ff6b6b", marginTop: 8 }}>{submission.error}</div>
          )}
        </>
      ) : (
        !error && <div style={hint}>{t("Preparing…")}</div>
      )}
    </ModalRoot>
  );
}

/** What may not carry over from the sender's device to this one. */
function importWarnings(share: SharedProfile, device: DeviceInfo | null, firmware: TdpLimits["firmware"]) {
  const warnings: string[] = [];
  const tdp = share.profile.tdp;
  if (firmware && (tdp < firmware.min || tdp > firmware.max)) {
    warnings.push(
      t("{tdp} W is outside the range the firmware accepts ({min}–{max} W): SimpleDeckyTDP will apply the closest allowed value.", {
        tdp,
        min: firmware.min,
        max: firmware.max,
      }),
    );
  }
  if (device && share.device && device.model && share.device.model && device.model !== share.device.model) {
    warnings.push(t("Tested on another device: power draw and performance may differ."));
  }
  if (share.profile.lsfg.enabled) {
    warnings.push(t("Uses LSFG: the game needs ~/lsfg %command% in its launch options."));
  }
  return warnings;
}

function ImportModal({
  share,
  issue,
  closeModal,
}: {
  share: SharedProfile;
  /** Catalog submission issue, to vote on. */
  issue?: number | null;
  closeModal?: () => void;
}) {
  const state = useController();
  const device = useDevice();
  const running = state.gameId && state.gameId !== "default" ? state.gameId : null;
  // The game it was made for, or the running one for a profile without a game.
  const target = share.game?.appid || running;
  const targetName =
    (share.game && share.game.appid === target && share.game.name) ||
    (target && (state.data?.games[target]?.name || (target === running ? state.gameName : null))) ||
    target;
  const [scope, setScope] = useState<string>(target && share.game ? target : "");
  const [assign, setAssign] = useState(Boolean(target));
  const [busy, setBusy] = useState(false);
  const warnings = importWarnings(share, device, state.tdpLimits.firmware);
  const modes = share.profile.modes.map((mode) => t(MODE_LABELS[mode])).join(", ");

  const confirm = async () => {
    setBusy(true);
    const id = await controller.importShare(share, scope || null, assign && target ? target : null);
    setBusy(false);
    if (!id) return;
    controller.setEditor({ profileId: id });
    toaster.toast({ title: "Game Profiles", body: t('"{name}" imported', { name: share.profile.name }) });
    closeModal?.();
  };

  return (
    <ModalRoot closeModal={closeModal} onCancel={closeModal}>
      <div style={{ fontSize: 20, fontWeight: 600, marginBottom: 8 }}>{t("Import profile")}</div>
      <ShareCard share={share} device={device} />
      {warnings.map((warning) => (
        <div
          key={warning}
          style={{ display: "flex", gap: 6, color: "#ffd54f", fontSize: 12, lineHeight: 1.4, margin: "4px 0" }}
        >
          <FaExclamationTriangle style={{ flexShrink: 0, marginTop: 2 }} />
          <span>{warning}</span>
        </div>
      ))}
      {target && (
        <>
          <GuardedDropdownItem
            label={t("Scope")}
            rgOptions={[
              { label: t("Global · all games"), data: "" },
              { label: t("Only {game}", { game: String(targetName) }), data: target },
            ]}
            selectedOption={scope}
            onChange={({ data }) => setScope(data)}
          />
          <ToggleField
            label={t("Use in {game}", { game: String(targetName) })}
            description={t("Assigns it to that game in: {modes}.", { modes })}
            checked={assign}
            onChange={setAssign}
          />
        </>
      )}
      {issue ? (
        // Its own row: four buttons do not fit next to Cancel and Import.
        <Focusable style={{ display: "flex", gap: 8, marginTop: 12 }}>
          <VoteButtons issue={issue} onLeave={closeModal} />
        </Focusable>
      ) : null}
      <Focusable style={{ display: "flex", gap: 8, marginTop: 8 }}>
        <DialogButton style={{ flex: 1 }} onClick={closeModal}>
          {t("Cancel")}
        </DialogButton>
        <DialogButton style={{ flex: 1 }} disabled={busy} onClick={confirm}>
          {t("Import")}
        </DialogButton>
      </Focusable>
    </ModalRoot>
  );
}

/**
 * Vote for a catalog profile: a 👍 or 👎 on its submission issue. Signed in
 * to GitHub, it votes from here; otherwise it opens the issue.
 */
function VoteButtons({ issue, onLeave }: { issue: number; onLeave?: () => void }) {
  const state = useController();
  const connected = state.github.status === "connected";
  const [votes, setVotes] = useState<VoteState | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    controller.votes(issue).then((result) => alive && setVotes(result));
    return () => {
      alive = false;
    };
  }, [issue, connected]);

  if (!connected || !votes) {
    return (
      <DialogButton
        style={{ flex: 1 }}
        onClick={() => {
          Navigation.NavigateToExternalWeb(issueUrl(issue));
          onLeave?.();
        }}
      >
        {votes ? `${t("Vote on GitHub")} (👍 ${votes.up} · 👎 ${votes.down})` : t("Vote on GitHub")}
      </DialogButton>
    );
  }
  const cast = async (vote: Vote) => {
    setBusy(true);
    const next = await controller.castVote(issue, votes, vote);
    setBusy(false);
    setFailed(!next);
    if (next) setVotes(next);
  };
  // Highlighted like a pressed button when it is the user's vote.
  const chosen = (vote: Vote) => (votes.mine?.vote === vote ? { background: "#1a9fff", color: "white" } : {});
  return (
    <>
      <DialogButton style={{ flex: 1, ...chosen("+1") }} disabled={busy} onClick={() => cast("+1")}>
        👍 {votes.up}
      </DialogButton>
      <DialogButton style={{ flex: 1, ...chosen("-1") }} disabled={busy} onClick={() => cast("-1")}>
        {failed ? t("Could not vote") : `👎 ${votes.down}`}
      </DialogButton>
    </>
  );
}

const showImport = (share: SharedProfile, issue?: number | null) =>
  showModal(<ImportModal share={share} issue={issue} />);

/** One row per shared profile in a list (files, catalog): opens the import preview. */
function ShareRow({
  share,
  device,
  nowWh,
  extra,
  hideGame,
  votes,
  onOpen,
}: {
  share: SharedProfile;
  device: DeviceInfo | null;
  nowWh?: number | null;
  extra?: string;
  /** In a list of one game's profiles the game name would only repeat. */
  hideGame?: boolean;
  votes?: number;
  onOpen?: () => void;
}) {
  const same = Boolean(device && share.device && device.model === share.device.model);
  const watts = share.battery?.watts;
  const runtime = watts && share.battery?.fullWh ? (share.battery.fullWh / watts) * 3600 : null;
  const left = watts && nowWh ? (nowWh / watts) * 3600 : null;
  const description = [
    share.notes && `“${share.notes.length > 60 ? `${share.notes.slice(0, 57)}…` : share.notes}”`,
    !hideGame && share.game?.name,
    Boolean(votes) && (votes! > 0 ? `👍 ${votes}` : `👎 ${-votes!}`),
    share.device && (same ? `${share.device.name} ✓` : share.device.name),
    watts && `${watts.toFixed(1)} W`,
    runtime !== null && t("{time} in total", { time: formatDuration(runtime) }),
    left !== null && t("{time} left", { time: formatDuration(left) }),
    extra,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <PanelSectionRow>
      <ButtonItem layout="below" description={description} onClick={onOpen || (() => showImport(share))}>
        {share.profile.name} · {`TDP\u00a0${share.profile.tdp}\u00a0W`}
      </ButtonItem>
    </PanelSectionRow>
  );
}

/** Opens a GitHub issue with the code filled in; a maintainer reviews it. */
function submissionTitle(share: SharedProfile) {
  // Game profiles are usually named after their game already: do not repeat it.
  const game = share.game && !share.profile.name.includes(share.game.name) ? share.game.name : null;
  return [game, share.profile.name, share.device?.name].filter(Boolean).join(" · ");
}

/**
 * Signed in to GitHub: submits from here. Otherwise opens the web form with
 * the code filled in (needs a GitHub account in the browser).
 */
function CatalogPublishButton({
  share,
  current,
  onDone,
  onSubmitted,
}: {
  share: SharedProfile;
  /** Rebuilds the code with the current note; null when that failed. */
  current: () => Promise<{ share: SharedProfile; code: string } | null>;
  onDone?: () => void;
  onSubmitted: (result: { issue: number } | { error: string }) => void;
}) {
  const state = useController();
  const [busy, setBusy] = useState(false);
  const connected = state.github.status === "connected";
  return (
    <DialogButton
      style={{ flex: 1, minWidth: 140 }}
      disabled={!share.game || busy}
      onClick={async () => {
        setBusy(true);
        const fresh = await current();
        if (!fresh) {
          setBusy(false);
          return;
        }
        if (!connected) {
          setBusy(false);
          Navigation.NavigateToExternalWeb(submissionUrl(fresh.code, submissionTitle(fresh.share), fresh.share.notes));
          onDone?.();
          return;
        }
        const result = await controller.publishToCatalog(
          fresh.code,
          `[profile] ${submissionTitle(fresh.share)}`,
          fresh.share.notes,
        );
        setBusy(false);
        onSubmitted(result.ok ? { issue: result.number } : { error: result.error });
      }}
    >
      {busy ? t("Publishing…") : t("Publish to the catalog")}
    </DialogButton>
  );
}

const SUBMISSION_POLL_MS = 10000;
const SUBMISSION_POLL_LIMIT_MS = 3 * 60 * 1000;

/** Follows a submission until the workflow has reviewed it. */
function SubmissionStatus({ issue }: { issue: number }) {
  const [status, setStatus] = useState<Awaited<ReturnType<typeof controller.submissionStatus>>>({ state: "reviewing" });
  useEffect(() => {
    let alive = true;
    const started = Date.now();
    const poll = async () => {
      const next = await controller.submissionStatus(issue);
      if (!alive) return;
      if (next.state !== "unknown") setStatus(next);
      const done = next.state === "published" || next.state === "needs_review";
      if (!done && Date.now() - started < SUBMISSION_POLL_LIMIT_MS) setTimeout(poll, SUBMISSION_POLL_MS);
    };
    setTimeout(poll, SUBMISSION_POLL_MS);
    return () => {
      alive = false;
    };
  }, [issue]);

  const color = status.state === "published" ? "#8fdc7a" : status.state === "needs_review" ? "#ffd54f" : undefined;
  return (
    <div style={{ ...hint, opacity: 1, color, marginTop: 8 }}>
      {status.state === "published" && t("Published in the catalog (#{issue}). It shows up within 5 minutes.", { issue })}
      {status.state === "needs_review" && (
        <>
          <div>{t("Submitted (#{issue}), but it needs a maintainer's review:", { issue })}</div>
          {status.problems.map((problem) => (
            <div key={problem}>• {problem}</div>
          ))}
        </>
      )}
      {(status.state === "reviewing" || status.state === "unknown") &&
        t("Submitted (#{issue}). Waiting for the automatic review…", { issue })}
    </div>
  );
}

function catalogAge(age?: number) {
  if (age === undefined) return null;
  return t("Offline: saved copy from {time} ago.", { time: formatDuration(Math.max(60, age)) });
}

const CATALOG_FIRST_PAGE = 5;
const CATALOG_PAGE = 10;
const CATALOG_SEARCH_RESULTS = 20;

/** Best first for this player: same device, current mode, votes, time measured. */
function rankCatalog(entries: CatalogEntry[], device: DeviceInfo | null, mode: Mode | null) {
  const score = (entry: CatalogEntry) => [
    Number(Boolean(device?.model) && entry.share.device?.model === device?.model),
    Number(Boolean(mode) && entry.share.profile.modes.includes(mode as Mode)),
    entry.votes,
    entry.share.battery?.minutes ?? 0,
  ];
  return [...entries].sort((a, b) => {
    const left = score(a);
    const right = score(b);
    for (let index = 0; index < left.length; index++) {
      if (left[index] !== right[index]) return right[index] - left[index];
    }
    return 0;
  });
}

/** Installed on this device, according to Steam. */
function isInstalled(appid: string) {
  try {
    return Boolean((window as any).appStore?.GetAppOverviewByAppID(Number(appid))?.installed);
  } catch {
    return false;
  }
}

/**
 * The community catalog. With a game running (or one picked), its profiles,
 * best first, a page at a time. Otherwise the installed games that have
 * profiles, and a search over the whole catalog.
 */
function CatalogGroup({ device, nowWh }: { device: DeviceInfo | null; nowWh: number | null }) {
  const state = useController();
  const running = state.gameId && state.gameId !== "default" ? state.gameId : null;
  const [picked, setPicked] = useState<CatalogGame | null>(null);
  const [games, setGames] = useState<CatalogResult<{ games: CatalogGame[] }> | null>(null);
  const [profiles, setProfiles] = useState<CatalogResult<{ profiles: CatalogEntry[] }> | null>(null);
  const [loading, setLoading] = useState(false);
  const [shown, setShown] = useState(CATALOG_FIRST_PAGE);
  const [query, setQuery] = useState("");
  const [open] = useSectionOpen("shared.catalog", true);
  const appid = running || picked?.appid || null;

  const load = async (refresh = false) => {
    setLoading(true);
    try {
      if (appid) setProfiles(await controller.catalogProfiles(appid, refresh));
      else setGames(await controller.catalogGames(refresh));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    setProfiles(null);
    setShown(CATALOG_FIRST_PAGE);
    if (open) load();
  }, [open, appid]);

  const result = appid ? profiles : games;
  const ranked = profiles?.ok ? rankCatalog(profiles.profiles, device, state.mode?.mode ?? null) : [];
  const needle = query.trim().toLowerCase();
  const gameList = !games?.ok
    ? []
    : needle
      ? games.games.filter((game) => game.name.toLowerCase().includes(needle)).slice(0, CATALOG_SEARCH_RESULTS)
      : games.games.filter((game) => isInstalled(game.appid));
  const gameRow = (game: CatalogGame) => (
    <PanelSectionRow key={game.appid}>
      <ButtonItem
        layout="below"
        description={[
          t(game.count === 1 ? "1 profile" : "{count} profiles", { count: game.count }),
          device?.model && game.devices.includes(device.model) && t("some for your device"),
        ]
          .filter(Boolean)
          .join(" · ")}
        onClick={() => setPicked(game)}
      >
        {game.name}
      </ButtonItem>
    </PanelSectionRow>
  );

  return (
    <Group id="shared.catalog" title={t("Community catalog")}>
      {picked && !running && (
        <PanelSectionRow>
          <ButtonItem layout="below" onClick={() => setPicked(null)}>
            ← {t("All games")}
          </ButtonItem>
        </PanelSectionRow>
      )}
      {appid && (
        <PanelSectionRow>
          <div style={hint}>
            {t("Profiles for {game}", {
              game: picked?.name || state.gameName || appid,
            })}
          </div>
        </PanelSectionRow>
      )}
      {loading && !result && (
        <PanelSectionRow>
          <div style={hint}>{t("Loading…")}</div>
        </PanelSectionRow>
      )}
      {result && !result.ok && (
        <PanelSectionRow>
          <div style={{ ...hint, color: "#ff6b6b", opacity: 1 }}>{t(result.error)}</div>
        </PanelSectionRow>
      )}
      {result?.ok && catalogAge(result.age) && (
        <PanelSectionRow>
          <div style={{ ...hint, color: "#ffd54f", opacity: 1 }}>{catalogAge(result.age)}</div>
        </PanelSectionRow>
      )}
      {appid && profiles?.ok && (
        <>
          {ranked.length ? (
            ranked
              .slice(0, shown)
              .map((entry) => (
                <ShareRow
                  key={entry.id}
                  share={entry.share}
                  device={device}
                  nowWh={nowWh}
                  votes={entry.votes}
                  onOpen={() => showImport(entry.share, entry.issue)}
                  hideGame
                />
              ))
          ) : (
            <PanelSectionRow>
              <div style={hint}>{t("No profiles for this game yet. Share yours!")}</div>
            </PanelSectionRow>
          )}
          {ranked.length > shown && (
            <PanelSectionRow>
              <ButtonItem layout="below" onClick={() => setShown(shown + CATALOG_PAGE)}>
                {t("Show more ({count} left)", { count: ranked.length - shown })}
              </ButtonItem>
            </PanelSectionRow>
          )}
        </>
      )}
      {!appid && games?.ok && (
        <>
          <PanelSectionRow>
            <TextField
              label={t("Search games")}
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
          </PanelSectionRow>
          {gameList.map(gameRow)}
          {!gameList.length && (
            <PanelSectionRow>
              <div style={hint}>
                {t(
                  !games.games.length
                    ? "The catalog is empty for now."
                    : needle
                      ? "No games match."
                      : "None of your installed games has profiles yet. Search for others above.",
                )}
              </div>
            </PanelSectionRow>
          )}
          {!needle && gameList.length > 0 && (
            <PanelSectionRow>
              <div style={hint}>{t("Your installed games with profiles. Search to see others.")}</div>
            </PanelSectionRow>
          )}
        </>
      )}
      <PanelSectionRow>
        <ButtonItem layout="below" disabled={loading} onClick={() => load(true)}>
          {t("Refresh catalog")}
        </ButtonItem>
      </PanelSectionRow>
    </Group>
  );
}

function SharedSection() {
  const device = useDevice();
  const nowWh = useBatteryNow()?.energy_wh ?? null;
  const visible = useQuickAccessVisible();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [files, setFiles] = useState<{ dir: string; files: Array<{ file: string; share?: SharedProfile; error?: string }> } | null>(
    null,
  );
  const [open] = useSectionOpen("shared", false);

  const refreshFiles = () => controller.listShareFiles().then(setFiles).catch(() => setFiles(null));
  useEffect(() => {
    if (open && visible) refreshFiles();
  }, [open, visible]);

  const preview = async (text: string) => {
    const answer = await controller.decodeShare(text);
    if (!answer.ok) return setError(answer.error);
    setError(null);
    setCode("");
    showImport(answer.share);
  };
  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setCode(text);
        await preview(text);
      }
    } catch {
      setError(t("Could not read the clipboard: paste the code in the field."));
    }
  };

  return (
    <Section id="shared" title={t("Shared profiles")} defaultOpen={false}>
      <CatalogGroup device={device} nowWh={nowWh} />
      <Group id="shared.code" title={t("Import code")}>
        <PanelSectionRow>
          <TextField
            label={t("Code")}
            description={t("Starts with GP1.")}
            value={code}
            onChange={(event) => setCode(event.currentTarget.value)}
          />
        </PanelSectionRow>
        {error && (
          <PanelSectionRow>
            <div style={{ ...hint, color: "#ff6b6b", opacity: 1 }}>{t(error)}</div>
          </PanelSectionRow>
        )}
        <PanelSectionRow>
          <ButtonItem layout="below" disabled={!code.trim()} onClick={() => preview(code)}>
            {t("View profile")}
          </ButtonItem>
        </PanelSectionRow>
        <PanelSectionRow>
          <ButtonItem layout="below" onClick={paste}>
            {t("Paste from clipboard")}
          </ButtonItem>
        </PanelSectionRow>
      </Group>
      <Group id="shared.files" title={t("Files")} defaultOpen={false}>
        {files?.files.length ? (
          files.files.map((entry) =>
            entry.share ? (
              <ShareRow key={entry.file} share={entry.share} device={device} nowWh={nowWh} extra={entry.file} />
            ) : (
              <PanelSectionRow key={entry.file}>
                <div style={hint}>
                  {entry.file}: {t(entry.error || "")}
                </div>
              </PanelSectionRow>
            ),
          )
        ) : (
          <PanelSectionRow>
            <div style={hint}>{t("No profiles in {dir}. Copy shared .json files there.", { dir: files?.dir || "~/game-profiles" })}</div>
          </PanelSectionRow>
        )}
        <PanelSectionRow>
          <ButtonItem layout="below" onClick={refreshFiles}>
            {t("Refresh list")}
          </ButtonItem>
        </PanelSectionRow>
      </Group>
    </Section>
  );
}

/** Sign in to GitHub once, to publish profiles to the catalog from the device. */
function GithubSettings() {
  const state = useController();
  if (!githubConfigured()) return null;
  const auth = state.github;
  return (
    <Group id="settings.github" title="GitHub" defaultOpen={false}>
      {auth.status === "connected" && (
        <PanelSectionRow>
          <ButtonItem
            layout="below"
            description={t("Signed in as @{login}. Profiles are published to the community catalog under this account.", {
              login: auth.login,
            })}
            onClick={() => controller.githubDisconnect()}
          >
            {t("Disconnect GitHub")}
          </ButtonItem>
        </PanelSectionRow>
      )}
      {auth.status === "pending" && (
        <>
          <PanelSectionRow>
            <div style={{ textAlign: "center", padding: "6px 0" }}>
              <div style={hint}>{t("On your phone or PC, open")}</div>
              <div style={{ fontWeight: 600 }}>{auth.uri.replace(/^https:\/\//, "")}</div>
              <div style={{ ...hint, marginTop: 6 }}>{t("and enter this code:")}</div>
              <div style={{ fontSize: 28, fontWeight: 700, letterSpacing: 3, margin: "4px 0" }}>{auth.userCode}</div>
              <div style={hint}>{t("Waiting for GitHub…")}</div>
            </div>
          </PanelSectionRow>
          <PanelSectionRow>
            <ButtonItem layout="below" onClick={() => Navigation.NavigateToExternalWeb(auth.uri)}>
              {t("Open it on this device")}
            </ButtonItem>
          </PanelSectionRow>
          <PanelSectionRow>
            <ButtonItem layout="below" onClick={() => controller.githubCancel()}>
              {t("Cancel")}
            </ButtonItem>
          </PanelSectionRow>
        </>
      )}
      {auth.status === "off" && (
        <>
          {auth.error && (
            <PanelSectionRow>
              <div style={{ ...hint, color: "#ff6b6b", opacity: 1 }}>{auth.error}</div>
            </PanelSectionRow>
          )}
          <PanelSectionRow>
            <ButtonItem
              layout="below"
              description={t(
                "To publish profiles to the community catalog from here. The sign-in can only create issues in the catalog's repository.",
              )}
              onClick={() => controller.githubConnect()}
            >
              {t("Connect GitHub")}
            </ButtonItem>
          </PanelSectionRow>
        </>
      )}
    </Group>
  );
}

function Content() {
  const state = useController();
  if (!state.data || !state.mode) {
    return (
      <PanelSection>
        <PanelSectionRow>
          <div style={hint}>{t("Loading…")}</div>
        </PanelSectionRow>
      </PanelSection>
    );
  }
  const mode = state.mode.mode;

  return (
    <>
      <Status data={state.data} mode={mode} />
      <Browsing data={state.data} mode={mode} />
      <QuickSwitch data={state.data} mode={mode} />
      <GameAssignments data={state.data} mode={mode} />
      <ProfileEditor data={state.data} mode={mode} />
      <BatterySection data={state.data} />
      <SharedSection />
      <Section id="settings" title={t("Settings")} defaultOpen={false}>
        <PanelSectionRow>
          <GuardedDropdownItem
            label={t("Language")}
            rgOptions={LANGUAGES.map((language) => ({ label: language.label, data: language.value }))}
            selectedOption={state.data.settings.language}
            onChange={({ data: language }) => controller.setLanguage(language as Language)}
          />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField
            label={t("Expert mode")}
            description={t("Advanced SimpleDeckyTDP and LSFG options.")}
            checked={state.data.settings.viewMode === "expert"}
            onChange={(enabled) => controller.setViewMode(enabled ? "expert" : "basic")}
          />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField
            label={t("Apply automatically")}
            description={t("When the mode (battery, AC, dock) or the game changes.")}
            checked={state.data.settings.autoApply}
            onChange={(enabled) => controller.setAutoApply(enabled)}
          />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField
            label={t("Log power")}
            description={t("Measures power per game and profile, on battery and on the charger, to compare them.")}
            checked={state.data.settings.batteryLog}
            onChange={(enabled) => controller.setBatteryLog(enabled)}
          />
        </PanelSectionRow>
        <GithubSettings />
        <CompatSection />
      </Section>
    </>
  );
}

export default definePlugin(() => {
  controller.init();
  return {
    name: "Decky Game Profiles",
    // Decky only renders plugin content while the QAM is "visible", and a
    // dropdown's menu takes that away: without this the whole panel unmounts
    // on every dropdown and the user is thrown out of the plugin.
    alwaysRender: true,
    titleView: <div>Game Profiles</div>,
    content: <Content />,
    icon: <FaGamepad />,
    onDismount() {
      controller.dispose();
    },
  };
});
