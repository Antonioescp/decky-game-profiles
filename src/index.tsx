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
  gamepadSliderClasses,
  showModal,
  staticClasses,
} from "@decky/ui";
import { definePlugin, toaster, useQuickAccessVisible } from "@decky/api";
import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import {
  FaArrowLeft,
  FaBatteryHalf,
  FaBolt,
  FaCheckCircle,
  FaChevronRight,
  FaClone,
  FaCog,
  FaExclamationTriangle,
  FaGamepad,
  FaMinusCircle,
  FaPlug,
  FaCommentAlt,
  FaRedoAlt,
  FaShareAlt,
  FaSlidersH,
  FaThumbsDown,
  FaThumbsUp,
  FaTimesCircle,
  FaTv,
  FaUsers,
} from "react-icons/fa";
import { BatteryChart } from "./BatteryChart";
import type { CompatResult } from "./compat";
import { issueUrl, submissionUrl } from "./catalog";
import { githubConfigured } from "./github";
import { controller } from "./controller";
import { LANGUAGES, t, type Language } from "./i18n";
import {
  LSFG_FLAGS,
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
  type LsfgFlag,
  type LsfgPresentMode,
  type LsfgSettings,
  type Mode,
  type Page,
  type Profile,
  type ProfilesData,
  type SdtdpSettings,
  type SharedProfile,
  type SharedProfileSettings,
  type Vote,
  type VoteState,
  type TdpLimits,
  type FpsSummary,
  GAME_SETTINGS_MAX_OTHER,
  type GamePreset,
  type GameSettings,
  type Upscaler,
  type UpscalerMode,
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

/**
 * A short, fixed list of options (2–4, never a list that grows) as a notched
 * slider: every option is visible at once and left/right steps through them,
 * where a dropdown needs a menu and two presses. Longer or dynamic lists
 * stay dropdowns.
 */
function ChoiceSlider<T>({
  label,
  description,
  options,
  value,
  onChange,
}: {
  label: ReactNode;
  description?: ReactNode;
  options: Array<{ label: string; data: T }>;
  value: T;
  onChange: (value: T) => void;
}) {
  const index = Math.max(
    0,
    options.findIndex((option) => option.data === value),
  );
  return (
    <div className="gp-choice-slider">
      <style>{CHOICE_SLIDER_CSS}</style>
      <SliderField
      label={label}
      description={description}
      min={0}
      max={options.length - 1}
      step={1}
      notchCount={options.length}
      notchLabels={options.map((option, notchIndex) => ({ notchIndex, label: option.label, value: notchIndex }))}
      notchTicksVisible
      value={index}
      onChange={(next) => {
        const option = options[next];
        if (option && option.data !== value) onChange(option.data);
      }}
      />
    </div>
  );
}

/**
 * Steam centres each notch label on its notch, so the first and last ones
 * stick out of the panel and get cut. Align those to the slider's edges.
 */
const CHOICE_SLIDER_CSS = (() => {
  const notch = `.gp-choice-slider .${gamepadSliderClasses.SliderNotch}`;
  const label = gamepadSliderClasses.SliderNotchLabel;
  return `
${notch}:first-child .${label} { transform: translateX(calc(50% - 12px)); text-align: left; }
${notch}:last-child .${label} { transform: translateX(calc(-50% + 12px)); text-align: right; }
`;
})();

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
      <FaRedoAlt size={8} /> {t("On launch")}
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

// A focusable Field spans 16px past the panel content on each side (measured
// in the QAM: field 48–348 vs content 64–332); inset its content to line up.
const FIELD_INSET = 16;

const PAGE_TITLES: Record<Exclude<Page, "home">, string> = {
  edit: "Edit profiles",
  game: "This game in each mode",
  power: "Power and FPS",
  shared: "Shared profiles",
  settings: "Settings",
};

const goHome = () => controller.setPage("home");

/** The nearest scrolling ancestor: the QAM's own scroll pane. */
function scrollParent(element: HTMLElement | null): HTMLElement | null {
  for (let node = element?.parentElement; node; node = node.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight) return node;
  }
  return null;
}

/** Decky's view of the open plugin: its title bar (with Decky's own back button) and this panel. */
function pluginView(element: HTMLElement | null): HTMLElement | null {
  for (let node = element?.parentElement; node; node = node.parentElement) {
    if (node.querySelector(`.${staticClasses.Title}`)) return node;
  }
  return null;
}

/**
 * Gamepad focus follows DOM focus in Steam's UI. Without this, the focused
 * row unmounts on a page change and nothing in the panel has focus.
 */
function useFocusOnMount(ref: { current: HTMLElement | null }, when: boolean, key: unknown) {
  useEffect(() => {
    if (!when) return;
    // After Steam's focus tree has registered the new elements.
    const timer = setTimeout(() => ref.current?.focus(), 0);
    return () => clearTimeout(timer);
  }, [when, key]);
}

/**
 * A page below home: a back button with the page title, then its content.
 * B goes back home; focus starts on the back button.
 */
function SubPage({ page, children }: { page: Exclude<Page, "home">; children: ReactNode }) {
  const header = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scrollParent(header.current)?.scrollTo({ top: 0 });
  }, [page]);
  useFocusOnMount(back, true, page);

  // Decky wraps the plugin in a Focusable whose B closes it, and B reaches
  // that one first whenever focus sits outside this page (its title bar, or
  // nowhere after a page change). So B is caught on the way down, in the
  // capture phase, for anything inside Decky's plugin view.
  useEffect(() => {
    const view = pluginView(header.current);
    const doc = header.current?.ownerDocument;
    if (!view || !doc) return;
    const onCancel = (event: Event) => {
      if (!view.contains(event.target as Node)) return;
      event.stopPropagation();
      event.preventDefault();
      goHome();
    };
    doc.addEventListener("vgp_oncancel", onCancel, true);
    return () => doc.removeEventListener("vgp_oncancel", onCancel, true);
  }, []);

  return (
    <Focusable onCancelActionDescription={t("Back")}>
      <PanelSection>
        <PanelSectionRow>
          <div ref={header} style={{ display: "flex", alignItems: "center", gap: 12, paddingBottom: 4 }}>
            <DialogButton
              ref={back}
              onClick={goHome}
              onOKActionDescription={t("Back")}
              style={{
                width: 40,
                minWidth: 40,
                height: 32,
                padding: 0,
                flexShrink: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <FaArrowLeft />
            </DialogButton>
            <div
              style={{
                fontSize: 16,
                fontWeight: 700,
                color: "#fff",
                minWidth: 0,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {t(PAGE_TITLES[page])}
            </div>
          </div>
        </PanelSectionRow>
      </PanelSection>
      {children}
    </Focusable>
  );
}

/** A row on home that opens a page: icon, label, what is inside, chevron. */
function NavRow({
  page,
  icon,
  label,
  description,
  onOpen,
}: {
  page: Exclude<Page, "home">;
  icon: ReactNode;
  label: string;
  description?: string;
  onOpen?: () => void;
}) {
  const state = useController();
  const row = useRef<HTMLDivElement>(null);
  const open = onOpen || (() => controller.setPage(page));
  // Coming back from a page lands on the row that opened it.
  const cameBack = state.page === "home" && state.previousPage === page;
  useFocusOnMount(row, cameBack, state.page);
  return (
    <PanelSectionRow>
      <Field
        ref={row}
        label={
          <div style={{ display: "flex", alignItems: "center", gap: 12, paddingLeft: FIELD_INSET, minWidth: 0 }}>
            <span style={{ display: "flex", justifyContent: "center", width: 18, flexShrink: 0, opacity: 0.8 }}>{icon}</span>
            <span style={{ minWidth: 0 }}>
              <div style={{ fontSize: 15 }}>{label}</div>
              {description && <div style={{ ...hint, fontSize: 12 }}>{description}</div>}
            </span>
          </div>
        }
        focusable
        highlightOnFocus
        bottomSeparator="none"
        padding="compact"
        verticalAlignment="center"
        onActivate={open}
        onClick={open}
      >
        <span style={{ display: "flex", opacity: 0.6, paddingRight: FIELD_INSET }}>
          <FaChevronRight />
        </span>
      </Field>
    </PanelSectionRow>
  );
}

function NoteChip({ note }: { note: ApplyNote }) {
  // Off is a choice, not a problem: grey like skipped (dashed), never warning yellow.
  const color = note.ok === false ? "#ff6b6b" : note.ok === null || note.off ? "#9aa4b1" : "#59bf40";
  return (
    <span
      style={{
        display: "inline-block",
        padding: "2px 8px",
        margin: "0 4px 4px 0",
        borderRadius: 10,
        fontSize: 11,
        border: `1px ${note.ok === null ? "dashed" : "solid"} ${color}`,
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
    <PanelSection title={t("Compatibility")}>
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
    </PanelSection>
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
          best.share.device && (same ? t("{device}, like yours", { device: best.share.device.name }) : best.share.device.name),
          best.share.fps && `${Math.round(best.share.fps.average)} FPS`,
          total !== null && t("{time} in total", { time: formatDuration(total) }),
          entries.length > 1 && t("{count} more in Shared profiles", { count: entries.length - 1 }),
        ]
          .filter(Boolean)
          .join(" · ")}
        onClick={() => showImport(best.share, best.issue)}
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
    <PanelSection title={t("Profile in use")}>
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
        <ButtonItem
          layout="below"
          description={data.settings.autoApply ? undefined : t("Automatic apply is off: profiles apply only from here.")}
          onClick={() => controller.requestApply("manual")}
          disabled={state.busy}
        >
          {state.busy ? t("Applying…") : t("Apply now")}
        </ButtonItem>
      </PanelSectionRow>
      <CommunityMatch />
    </PanelSection>
  );
}

/** Home: what is applied now, the profile to use, and links to every other page. */
function Home({ data, mode }: { data: ProfilesData; mode: Mode }) {
  const state = useController();
  const inGame = Boolean(state.gameId && state.gameId !== "default");
  const settings = data.settings;
  return (
    <>
      <Status data={data} mode={mode} />
      <Browsing data={data} mode={mode} />
      <QuickSwitch data={data} mode={mode} />
      <PanelSection>
        <NavRow
          page="edit"
          icon={<FaSlidersH />}
          label={t("Edit profiles")}
          description={t("TDP, display, frame generation; create and share")}
          // From home the editor opens on the profile in use.
          onOpen={() => controller.setPage("edit", null)}
        />
        {inGame && (
          <NavRow
            page="game"
            icon={<FaGamepad />}
            label={t("This game in each mode")}
            description={t("Its profile on battery, plugged in and docked")}
          />
        )}
        {settings.batteryLog && (
          <NavRow
            page="power"
            icon={<FaBolt />}
            label={t("Power and FPS")}
            description={t("Live draw and frame rate, history, profiles compared")}
          />
        )}
        <NavRow
          page="shared"
          icon={<FaUsers />}
          label={t("Shared profiles")}
          description={t("Community catalog, codes and files")}
        />
        <NavRow
          page="settings"
          icon={<FaCog />}
          label={t("Settings")}
          description={[
            t(settings.autoApply ? "Applies automatically" : "Automatic apply off"),
            settings.viewMode === "expert" && t("Expert mode"),
          ]
            .filter(Boolean)
            .join(" · ")}
        />
      </PanelSection>
    </>
  );
}

const UNSET = "__unset__" as const;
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
// Unchanged sits in the middle of the slider: the neutral position between Off and On.
const TRI_STATE: Array<{ label: string; data: boolean | typeof UNSET }> = [
  { label: "Off", data: false },
  { label: "Unchanged", data: UNSET },
  { label: "On", data: true },
];
const PRESENT_MODE_OPTIONS: Array<{ label: string; data: string }> = [
  { label: "FIFO", data: "fifo" },
  { label: "Unchanged", data: UNSET },
  { label: "Mailbox", data: "mailbox" },
];

/** Labels for lsfg-vk's on/off options, from its own panel. */
const LSFG_FLAG_TEXT: Record<LsfgFlag["key"], { label: string; description: string }> = {
  hdrMode: { label: "HDR mode", description: "Only for games that support HDR." },
  noFp16: {
    label: "Disable FP16",
    description: "Full-precision math, for GPUs without FP16 support. Slower.",
  },
  enableWsi: { label: "Enable WSI", description: "Re-enables gamescope's WSI layer." },
  wow64: {
    label: "WOW64 for 32-bit games",
    description: "Sets PROTON_USE_WOW64=1. With Proton GE, fixes 32-bit games that crash.",
  },
  disableSteamDeckMode: {
    label: "Disable Steam Deck mode",
    description: "Unlocks settings some games hide on a Steam Deck.",
  },
  mangohudWorkaround: {
    label: "MangoHud workaround",
    description: "A transparent MangoHud overlay. Sometimes fixes x2 in game mode.",
  },
  disableVkbasalt: {
    label: "Disable vkBasalt",
    description: "It can conflict with LSFG (ReShade, some Decky plugins).",
  },
  forceVkbasalt: { label: "Force vkBasalt", description: "Can fix frame pacing in game mode." },
  enableZink: {
    label: "Zink for OpenGL games",
    description: "OpenGL over Vulkan. May crash or freeze some games.",
  },
};

/** LSFG options only the expert editor shows; any of them set marks the profile as advanced. */
const LSFG_EXPERT_KEYS: Array<keyof LsfgSettings> = [
  "performanceMode",
  "fpsCap",
  "presentMode",
  ...LSFG_FLAGS.map((flag) => flag.key),
];
const hasLsfgExpert = (lsfg: LsfgSettings) => LSFG_EXPERT_KEYS.some((key) => lsfg[key] !== undefined);

/** One lsfg-vk on/off option: Unchanged leaves lsfg-vk's own value. */
function LsfgFlagRow({
  profile,
  flag,
  isActive,
  patch,
}: {
  profile: Profile;
  flag: LsfgFlag;
  isActive: boolean;
  patch: (values: Partial<Profile>) => void;
}) {
  const text = LSFG_FLAG_TEXT[flag.key];
  const value = profile.lsfg[flag.key];
  return (
    <PanelSectionRow>
      <ChoiceSlider
        // Workarounds all apply on launch and their section says so; badge only the others.
        label={flag.onLaunch && !flag.workaround ? <RestartLabel>{t(text.label)}</RestartLabel> : t(text.label)}
        description={t(text.description)}
        options={translated(TRI_STATE)}
        value={value ?? UNSET}
        onChange={(data) => {
          const next: LsfgSettings = { ...profile.lsfg, [flag.key]: data === UNSET ? undefined : data };
          // As in lsfg-vk, vkBasalt cannot be disabled and forced at once.
          if (data === true && flag.key === "disableVkbasalt") next.forceVkbasalt = false;
          if (data === true && flag.key === "forceVkbasalt") next.disableVkbasalt = false;
          patch({ lsfg: next });
          if (isActive && flag.onLaunch && data !== UNSET && data !== value) notifyRestart(t(text.label));
        }}
      />
    </PanelSectionRow>
  );
}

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
          <ChoiceSlider
            label="CPU boost"
            options={translated(TRI_STATE)}
            value={sdtdp.cpuBoost ?? UNSET}
            onChange={(cpuBoost) => set({ cpuBoost: cpuBoost === UNSET ? undefined : cpuBoost })}
          />
        </PanelSectionRow>
      )}
      {caps.supportsSmt && (
        <PanelSectionRow>
          <ChoiceSlider
            label="SMT"
            description={t("Turning it off halves the threads: saves power in light games.")}
            options={translated(TRI_STATE)}
            value={sdtdp.smt ?? UNSET}
            onChange={(smt) => set({ smt: smt === UNSET ? undefined : smt })}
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
  // The profile asked for (e.g. from Selected game) is listed even when it belongs to another game.
  const editable = runningGame
    ? data.profiles.filter((item) => usableBy(item, runningGame) || item.id === editingId)
    : data.profiles;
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
    <>
      <PanelSection>
        <PanelSectionRow>
          <GuardedDropdownItem
            layout="below"
            label={t("Profile to edit")}
            description={[isActive && t("In use now: changes apply immediately."), profileUsage(data, profile.id)]
              .filter(Boolean)
              .join(" ")}
            rgOptions={editable.map((item) => {
              // Outside the profile's own game, name the game it belongs to.
              const base =
                item.gameId && item.gameId !== runningGame
                  ? `${item.name} · ${gameName(data, item.gameId)}`
                  : profileLabel(item);
              return { label: item.id === state.activeProfileId ? `${base} (${t("in use")})` : base, data: item.id };
            })}
            selectedOption={profile.id}
            onChange={({ data: id }) => setEditingId(id)}
          />
        </PanelSectionRow>
      </PanelSection>

      <PanelSection title={t("Performance")}>
        <PanelSectionRow>
          <ToggleField
            label={<RestartLabel>{t("Anti-Lag (experimental)")}</RestartLabel>}
            description={t(
              "Mesa's AMD Anti-Lag, added to the game's launch options. Only games with Anti-Lag 2 use it, and it can be unstable.",
            )}
            checked={Boolean(profile.antiLag)}
            onChange={(antiLag) => {
              patch({ antiLag: antiLag || undefined });
              if (isActive) notifyRestart("Anti-Lag");
            }}
          />
        </PanelSectionRow>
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
      </PanelSection>

      <PanelSection title={t("Display")}>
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
      </PanelSection>

      <PanelSection title={t("Frame generation")}>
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
              <ChoiceSlider
                label={t("Multiplier")}
                options={MULTIPLIERS}
                value={profile.lsfg.multiplier}
                onChange={(multiplier) => patch({ lsfg: { ...profile.lsfg, multiplier } })}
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
                  <ChoiceSlider
                    label={t("Performance mode")}
                    description={t("Lighter model: less GPU cost, slightly lower quality.")}
                    options={translated(TRI_STATE)}
                    value={profile.lsfg.performanceMode ?? UNSET}
                    onChange={(data) =>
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
                <PanelSectionRow>
                  <ChoiceSlider
                    label={t("Present mode")}
                    description={t("FIFO is VSync, lsfg-vk's default; Mailbox can run better in some games.")}
                    options={translated(PRESENT_MODE_OPTIONS)}
                    value={profile.lsfg.presentMode ?? UNSET}
                    onChange={(data) =>
                      patch({
                        lsfg: { ...profile.lsfg, presentMode: data === UNSET ? undefined : (data as LsfgPresentMode) },
                      })
                    }
                  />
                </PanelSectionRow>
                {LSFG_FLAGS.filter((flag) => !flag.workaround).map((flag) => (
                  <LsfgFlagRow key={flag.key} profile={profile} flag={flag} isActive={isActive} patch={patch} />
                ))}
              </>
            )}
            {!expert && hasLsfgExpert(profile.lsfg) && (
              <PanelSectionRow>
                <div style={hint}>{t("This profile also sets advanced LSFG options (edited in expert mode).")}</div>
              </PanelSectionRow>
            )}
          </>
        )}
      </PanelSection>

      {expert && profile.lsfg.enabled && (
        <PanelSection title={t("LSFG workarounds")}>
          <PanelSectionRow>
            <div style={hint}>
              {t("For games where LSFG misbehaves. lsfg-vk sets them when the game launches; leave them Unchanged otherwise.")}
            </div>
          </PanelSectionRow>
          {LSFG_FLAGS.filter((flag) => flag.workaround).map((flag) => (
            <LsfgFlagRow key={flag.key} profile={profile} flag={flag} isActive={isActive} patch={patch} />
          ))}
        </PanelSection>
      )}

      <GameSettingsSection key={profile.id} profile={profile} patch={patch} />

      <PanelSection title={t("Name and availability")}>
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
            <ChoiceSlider
              label={t("Scope")}
              // Short notch labels; the game's name goes in the description.
              description={
                profile.gameId
                  ? t("Only shows up in {game} and cannot be a mode's default.", { game: gameName(data, scopeGame) })
                  : t("Global: can be used in any game and as a default.")
              }
              options={[
                { label: t("Global"), data: "" },
                { label: t("This game only"), data: scopeGame },
              ]}
              value={profile.gameId || ""}
              onChange={(appid) => controller.setProfileScope(profile.id, appid || null)}
            />
          ) : (
            <div style={hint}>{t("Global. To make it exclusive to a game, edit it with that game running.")}</div>
          )}
        </PanelSectionRow>
        <PanelSectionRow>
          <div style={{ ...hint, paddingTop: 8 }}>
            {t("Modes it can be picked in. Turning one off clears its assignments there.")}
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
      </PanelSection>

      <PanelSection title={t("Manage")}>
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
            description={lastGlobal ? t("The last global profile cannot be deleted.") : undefined}
            onClick={confirmDelete}
            disabled={lastGlobal}
          >
            {t("Delete profile")}
          </ButtonItem>
        </PanelSectionRow>
      </PanelSection>
    </>
  );
}

const BATTERY_POLL_MS = 5000;
const FPS_POLL_MS = 2000;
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

// ---- In-game settings ------------------------------------------------------

const GAME_PRESET_OPTIONS: Array<{ label: string; data: GamePreset | typeof UNSET }> = [
  { label: "Not noted", data: UNSET },
  { label: "Very low", data: "very_low" },
  { label: "Low", data: "low" },
  { label: "Medium", data: "medium" },
  { label: "High", data: "high" },
  { label: "Ultra", data: "ultra" },
  { label: "Custom", data: "custom" },
];
const UPSCALER_OPTIONS: Array<{ label: string; data: Upscaler | typeof UNSET }> = [
  { label: "Not noted", data: UNSET },
  { label: "Off", data: "off" },
  { label: "FSR", data: "fsr" },
  { label: "DLSS", data: "dlss" },
  { label: "XeSS", data: "xess" },
  { label: "Other", data: "other" },
];
const UPSCALER_MODE_OPTIONS: Array<{ label: string; data: UpscalerMode | typeof UNSET }> = [
  { label: "Not noted", data: UNSET },
  { label: "Ultra performance", data: "ultra_performance" },
  { label: "Performance", data: "performance" },
  { label: "Balanced", data: "balanced" },
  { label: "Quality", data: "quality" },
  { label: "Native (AA)", data: "native" },
];
// Like TRI_STATE, but nothing is changed here: the middle means "not noted".
const NOTED_TRI_STATE: Array<{ label: string; data: boolean | typeof UNSET }> = [
  { label: "Off", data: false },
  { label: "Not noted", data: UNSET },
  { label: "On", data: true },
];

function optionLabel<T>(options: Array<{ label: string; data: T }>, value: T | undefined) {
  return t(options.find((option) => option.data === value)?.label ?? "");
}

/** The in-game settings as short tags, in reading order ("High preset", "FSR Balanced", …). */
function gameSettingsTags(settings: GameSettings | undefined): string[] {
  if (!settings) return [];
  const tags: string[] = [];
  if (settings.preset) tags.push(t("{preset} preset", { preset: optionLabel(GAME_PRESET_OPTIONS, settings.preset) }));
  if (settings.upscaler === "off") tags.push(t("No upscaling"));
  else if (settings.upscaler) {
    const mode = settings.upscalerMode ? optionLabel(UPSCALER_MODE_OPTIONS, settings.upscalerMode) : "";
    tags.push([optionLabel(UPSCALER_OPTIONS, settings.upscaler), mode].filter(Boolean).join(" "));
  }
  if (settings.rayTracing !== undefined) tags.push(t(settings.rayTracing ? "Ray tracing on" : "Ray tracing off"));
  if (settings.other) tags.push(settings.other);
  return tags;
}

function TagList({ tags }: { tags: string[] }) {
  if (!tags.length) return null;
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
      {tags.map((tag, index) => (
        <span
          key={index}
          style={{
            fontSize: 11,
            lineHeight: "16px",
            padding: "1px 6px",
            borderRadius: 3,
            background: "rgba(255,255,255,0.08)",
            border: "1px solid rgba(255,255,255,0.14)",
            overflowWrap: "anywhere",
          }}
        >
          {tag}
        </span>
      ))}
    </div>
  );
}

/**
 * Tags for the graphics options used in the game itself. Nothing applies
 * them: they tell whoever gets the profile what its FPS came from.
 */
function GameSettingsSection({ profile, patch }: { profile: Profile; patch: (values: Partial<Profile>) => void }) {
  const settings = profile.gameSettings ?? {};
  const [otherDraft, setOtherDraft] = useState<string | null>(null);
  const set = (values: Partial<GameSettings>) => {
    const next: GameSettings = { ...settings, ...values };
    if (!next.upscaler || next.upscaler === "off") delete next.upscalerMode;
    (Object.keys(next) as Array<keyof GameSettings>).forEach((key) => {
      if (next[key] === undefined) delete next[key];
    });
    patch({ gameSettings: Object.keys(next).length ? next : undefined });
  };
  const upscalerOn = Boolean(settings.upscaler && settings.upscaler !== "off");
  return (
    <PanelSection title={t("In-game settings")}>
      <PanelSectionRow>
        <div style={hint}>
          {t(
            "What you chose in the game's own menu with this profile. Nothing is applied: they go with the profile when you share it, next to its FPS.",
          )}
        </div>
      </PanelSectionRow>
      <PanelSectionRow>
        <GuardedDropdownItem
          label={t("Graphics preset")}
          rgOptions={translated(GAME_PRESET_OPTIONS)}
          selectedOption={settings.preset ?? UNSET}
          onChange={({ data }) => set({ preset: data === UNSET ? undefined : data })}
        />
      </PanelSectionRow>
      <PanelSectionRow>
        <GuardedDropdownItem
          label={t("Upscaling")}
          description={t("The game's own: FSR, DLSS, XeSS…")}
          rgOptions={translated(UPSCALER_OPTIONS)}
          selectedOption={settings.upscaler ?? UNSET}
          onChange={({ data }) => set({ upscaler: data === UNSET ? undefined : data })}
        />
      </PanelSectionRow>
      {upscalerOn && (
        <PanelSectionRow>
          <GuardedDropdownItem
            label={t("Upscaling mode")}
            rgOptions={translated(UPSCALER_MODE_OPTIONS)}
            selectedOption={settings.upscalerMode ?? UNSET}
            onChange={({ data }) => set({ upscalerMode: data === UNSET ? undefined : data })}
          />
        </PanelSectionRow>
      )}
      <PanelSectionRow>
        <ChoiceSlider
          label={t("Ray tracing")}
          options={translated(NOTED_TRI_STATE)}
          value={settings.rayTracing ?? UNSET}
          onChange={(data) => set({ rayTracing: data === UNSET ? undefined : data })}
        />
      </PanelSectionRow>
      <PanelSectionRow>
        <TextField
          label={t("Other settings")}
          description={t("Short, e.g. “shadows low, textures high”.")}
          value={otherDraft ?? settings.other ?? ""}
          onChange={(event) => setOtherDraft(event.currentTarget.value.slice(0, GAME_SETTINGS_MAX_OTHER))}
          onBlur={() => {
            if (otherDraft === null) return;
            const other = otherDraft.trim();
            setOtherDraft(null);
            if (other !== (settings.other ?? "")) set({ other: other || undefined });
          }}
        />
      </PanelSectionRow>
    </PanelSection>
  );
}

// ---- Frame rate -------------------------------------------------------------

/**
 * Live and averaged frame rate of the running game, per profile. Read from
 * gamescope; only counted while a game has the focus.
 */
function FpsSection({ appid }: { appid: string }) {
  const state = useController();
  const visible = useQuickAccessVisible();
  const [summary, setSummary] = useState<FpsSummary | null>(null);

  useEffect(() => {
    if (!visible) return;
    let alive = true;
    const refresh = () => controller.fpsSummary(appid).then((result) => alive && setSummary(result));
    refresh();
    const timer = setInterval(refresh, FPS_POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [appid, visible]);

  if (!summary) return null;
  const inGame = appid !== "default";
  const session = summary.session && summary.session.appid === appid ? summary.session : null;
  const entries = summary.entries.filter((entry) => entry.seconds >= 60).sort((a, b) => b.average - a.average);
  const maxFps = Math.max(0, ...entries.map((entry) => entry.average));
  const fpsText = (value: number | null | undefined) => (value ? `${Math.round(value)}` : "—");
  return (
    <PanelSection title={t("Frame rate")}>
      {!summary.available ? (
        <PanelSectionRow>
          <div style={hint}>{t("gamescope's statistics were not found: FPS can only be measured in Game Mode.")}</div>
        </PanelSectionRow>
      ) : !inGame ? (
        <PanelSectionRow>
          <div style={hint}>{t("Measured while a game is running, for each profile.")}</div>
        </PanelSectionRow>
      ) : (
        <>
          <PanelSectionRow>
            <div style={{ display: "flex", gap: 6 }}>
              <StatTile label={t("Now")} value={fpsText(summary.now)} sub="FPS" />
              <StatTile
                label={t("Session")}
                value={fpsText(session?.average)}
                sub={session ? formatDuration(session.seconds) : undefined}
              />
              <StatTile label={t("Low (5 %)")} value={fpsText(session?.low)} sub={t("held 95 % of the time")} />
            </div>
          </PanelSectionRow>
          <PanelSectionRow>
            <div style={{ ...hint, paddingTop: 4 }}>
              {summary.measuring
                ? t("Counts what is shown, Lossless Scaling frames included.")
                : t("Paused: the game does not have the focus.")}
            </div>
          </PanelSectionRow>
          {entries.map((entry) => {
            const active = entry.profileId === state.activeProfileId;
            const few = entry.seconds < RELIABLE_SECONDS;
            return (
              <PanelSectionRow key={entry.profileId}>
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
                    <span style={{ fontSize: 13, fontWeight: 600, whiteSpace: "nowrap" }}>
                      {Math.round(entry.average)} FPS
                    </span>
                  </div>
                  <div style={{ height: 4, borderRadius: 2, background: "rgba(255,255,255,0.08)", margin: "4px 0" }}>
                    <div
                      style={{
                        width: `${maxFps > 0 ? Math.max(4, (entry.average / maxFps) * 100) : 0}%`,
                        height: "100%",
                        borderRadius: 2,
                        background: BAR,
                        opacity: few ? 0.5 : 1,
                      }}
                    />
                  </div>
                  <div style={{ ...hint, fontSize: 10 }}>
                    {[
                      entry.low !== null && t("low {fps}", { fps: Math.round(entry.low) }),
                      t("{time} measured", { time: formatDuration(entry.seconds) }),
                      few && t("little data"),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                </div>
              </PanelSectionRow>
            );
          })}
          {!entries.length && (
            <PanelSectionRow>
              <div style={hint}>{t("Play at least a minute with a profile to compare it here.")}</div>
            </PanelSectionRow>
          )}
        </>
      )}
    </PanelSection>
  );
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
  // The panel stays mounted (alwaysRender), so only poll while it is shown;
  // this page is only mounted while it is the one open.
  const visible = useQuickAccessVisible();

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

  const battery = summary?.battery;
  if (!data.settings.batteryLog || !summary || !battery) {
    return (
      <>
      <PanelSection>
        <PanelSectionRow>
          <div style={hint}>
            {!data.settings.batteryLog
              ? t("Logging is off. Turn on Log power and FPS in Settings to measure.")
              : summary
                ? t("No power sensor found.")
                : t("Reading power…")}
          </div>
        </PanelSectionRow>
      </PanelSection>
      {data.settings.batteryLog && <FpsSection appid={appid} />}
      </>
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
        strDescription={t("The power and FPS measurements for {where} will be cleared. The CSV is not changed.", { where })}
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
    <>
      {/* 1. Now: three tiles, then what the current session averages. */}
      <PanelSection title={t("Now · {where}", { where })}>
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

      </PanelSection>

      <FpsSection appid={appid} />

      {/* 2. Over time. */}
      <PanelSection title={t("History")}>
        <PanelSectionRow>
          <RangeSelector value={chartSeconds} onChange={(seconds) => controller.setChartSeconds(seconds)} />
        </PanelSectionRow>
        <PanelSectionRow>
          <div style={{ paddingTop: 6 }}>
            <BatteryChart points={history} seconds={chartSeconds} />
          </div>
        </PanelSectionRow>
      </PanelSection>

      {/* 3. Compare profiles for this game, lowest draw first. */}
      <PanelSection title={t(onApu ? "Compare profiles · charger (APU)" : "Compare profiles · battery")}>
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
      </PanelSection>
    </>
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
  const options = [
    // Always offered, so a pinned profile can be unpinned again.
    { label: t("Default ({name})", { name: profileName(data, data.defaults[mode]) }), data: "" },
    ...available.map((profile) => ({ label: profileLabel(profile), data: profile.id })),
  ];
  // What the game will use: the pinned profile, or the mode's default.
  const profile = controller.resolveProfile(data, mode, appid);

  const check = state.focusedLsfgCheck;
  const fixable = check?.fixable;
  const problem = check?.problem;

  return (
    <PanelSection title={t("Selected game")}>
      <PanelSectionRow>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <GameIcon appid={appid} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600 }}>{name}</div>
            <div style={{ ...hint, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {t("Not launched yet: set up its profile before playing.")}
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
          onChange={({ data: id }) => controller.assignGame(appid, mode, id || null)}
        />
      </PanelSectionRow>
      {profile && (
        <>
          <PanelSectionRow>
            <ButtonItem
              layout="below"
              description={t(
                profile.gameId
                  ? "Opens “{name}” in the editor."
                  : "Opens “{name}” in the editor. It is global: changes reach every game that uses it.",
                { name: profile.name },
              )}
              onClick={() => controller.setPage("edit", profile.id)}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <FaSlidersH /> {t("Edit profile")}
              </span>
            </ButtonItem>
          </PanelSectionRow>
          <PanelSectionRow>
            <ButtonItem
              layout="below"
              description={t("A copy of “{name}” only for {game}, used by it in {mode}. Opens in the editor.", {
                name: profile.name,
                game: name,
                mode: t(MODE_LABELS[mode]),
              })}
              onClick={() => controller.cloneForGame(appid, mode)}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <FaClone /> {t("Clone profile for this game")}
              </span>
            </ButtonItem>
          </PanelSectionRow>
        </>
      )}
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
    </PanelSection>
  );
}

function GameAssignments({ data, mode }: { data: ProfilesData; mode: Mode }) {
  const state = useController();
  const appid = state.gameId || "default";
  if (appid === "default") {
    return (
      <PanelSection>
        <PanelSectionRow>
          <div style={hint}>{t("No game running. Start one to pick its profile for each mode.")}</div>
        </PanelSectionRow>
      </PanelSection>
    );
  }
  const game = data.games[appid];

  return (
    <PanelSection title={state.gameName || appid}>
      {MODES.map((target) => (
        <PanelSectionRow key={target}>
          <GuardedDropdownItem
            layout="below"
            label={t(MODE_LABELS[target])}
            icon={MODE_ICONS[target]}
            description={target === mode ? t("Current mode") : undefined}
            rgOptions={[
              { label: t("Default ({name})", { name: profileName(data, data.defaults[target]) }), data: "" },
              // Only profiles available in this mode ("Name and availability"): global or this game's.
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
    </PanelSection>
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
  if (profile.antiLag) notes.push({ text: "Anti-Lag", ok: true });
  if ((profile.sdtdp && Object.keys(profile.sdtdp).length) || hasLsfgExpert(profile.lsfg)) {
    notes.push({ text: t("advanced"), ok: null });
  }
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
        border: "1px solid rgba(26, 159, 255, 0.45)",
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
      {gameSettingsTags(profile.gameSettings).length > 0 && (
        <div style={{ margin: "6px 0" }}>
          <div style={{ ...hint, marginBottom: 3 }}>{t("In-game settings")}</div>
          <TagList tags={gameSettingsTags(profile.gameSettings)} />
        </div>
      )}
      {share.fps && (
        <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
          <StatTile
            label={t("Average FPS")}
            value={`${Math.round(share.fps.average)}`}
            sub={[
              t("{time} measured", { time: formatDuration(share.fps.minutes * 60) }),
              share.fps.minutes * 60 < RELIABLE_SECONDS && t("little data"),
            ]
              .filter(Boolean)
              .join(" · ")}
          />
          <StatTile
            label={t("Low (5 %)")}
            value={share.fps.low !== undefined ? `${Math.round(share.fps.low)}` : "—"}
            sub={t("held 95 % of the time")}
          />
        </div>
      )}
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
          <ChoiceSlider
            label={t("Scope")}
            description={
              scope
                ? t("Only shows up in {game}.", { game: String(targetName) })
                : t("Global: can be used in any game and as a default.")
            }
            options={[
              { label: t("Global"), data: "" },
              { label: t("This game only"), data: target },
            ]}
            value={scope}
            onChange={setScope}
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
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          {t("Vote on GitHub")}
          {votes && (
            <>
              <FaThumbsUp size={12} /> {votes.up} <FaThumbsDown size={12} /> {votes.down}
            </>
          )}
        </span>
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
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <FaThumbsUp /> {votes.up}
        </span>
      </DialogButton>
      <DialogButton style={{ flex: 1, ...chosen("-1") }} disabled={busy} onClick={() => cast("-1")}>
        {failed ? (
          t("Could not vote")
        ) : (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <FaThumbsDown /> {votes.down}
          </span>
        )}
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
    Boolean(votes) && t("score {score}", { score: votes! > 0 ? `+${votes}` : `−${-votes!}` }),
    share.device && (same ? t("{device}, like yours", { device: share.device.name }) : share.device.name),
    share.fps && `${Math.round(share.fps.average)} FPS`,
    share.profile.gameSettings?.preset &&
      t("{preset} preset", { preset: optionLabel(GAME_PRESET_OPTIONS, share.profile.gameSettings.preset) }),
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
    load();
  }, [appid]);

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
    <PanelSection title={t("Community catalog")}>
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
    </PanelSection>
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

  const refreshFiles = () => controller.listShareFiles().then(setFiles).catch(() => setFiles(null));
  useEffect(() => {
    if (visible) refreshFiles();
  }, [visible]);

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
    <>
      <CatalogGroup device={device} nowWh={nowWh} />
      <PanelSection title={t("Import a code")}>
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
      </PanelSection>
      <PanelSection title={t("Files")}>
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
      </PanelSection>
    </>
  );
}

/** Sign in to GitHub once, to publish profiles to the catalog from the device. */
function GithubSettings() {
  const state = useController();
  if (!githubConfigured()) return null;
  const auth = state.github;
  return (
    <PanelSection title="GitHub">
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
    </PanelSection>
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
  const data = state.data;

  switch (state.page) {
    case "edit":
      return (
        <SubPage page="edit">
          <ProfileEditor data={data} mode={mode} />
        </SubPage>
      );
    case "game":
      return (
        <SubPage page="game">
          <GameAssignments data={data} mode={mode} />
        </SubPage>
      );
    case "power":
      return (
        <SubPage page="power">
          <BatterySection data={data} />
        </SubPage>
      );
    case "shared":
      return (
        <SubPage page="shared">
          <SharedSection />
        </SubPage>
      );
    case "settings":
      return (
        <SubPage page="settings">
          <SettingsPage data={data} />
        </SubPage>
      );
    default:
      return <Home data={data} mode={mode} />;
  }
}

function SettingsPage({ data }: { data: ProfilesData }) {
  return (
    <>
      <PanelSection title={t("General")}>
        <PanelSectionRow>
          <ChoiceSlider
            label={t("Language")}
            options={LANGUAGES.map((language) => ({ label: language.label, data: language.value }))}
            value={data.settings.language as Language}
            onChange={(language) => controller.setLanguage(language)}
          />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField
            label={t("Apply automatically")}
            description={t("When the mode (battery, AC, dock) or the game changes.")}
            checked={data.settings.autoApply}
            onChange={(enabled) => controller.setAutoApply(enabled)}
          />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField
            label={t("Log power and FPS")}
            description={t("Measures power and frame rate per game and profile, to compare them and to share them.")}
            checked={data.settings.batteryLog}
            onChange={(enabled) => controller.setBatteryLog(enabled)}
          />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField
            label={t("Expert mode")}
            description={t("Adds advanced SimpleDeckyTDP and LSFG options to the editor.")}
            checked={data.settings.viewMode === "expert"}
            onChange={(enabled) => controller.setViewMode(enabled ? "expert" : "basic")}
          />
        </PanelSectionRow>
      </PanelSection>
      <GithubSettings />
      <CompatSection />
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
