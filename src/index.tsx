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
  FaRedoAlt,
  FaShareAlt,
  FaTimesCircle,
  FaTv,
} from "react-icons/fa";
import { BatteryChart } from "./BatteryChart";
import type { CompatResult } from "./compat";
import { submissionUrl } from "./catalog";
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

/** Option lists keep Spanish labels as translation keys. */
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
  return value === "Native" ? t("Nativa") : value.replace("x", " × ");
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
  return profile.gameId ? `${profile.name} · ${t("solo este juego")}` : profile.name;
}

function gameName(data: ProfilesData, appid: string) {
  return data.games[appid]?.name || appid;
}

/** "Predeterminado de Batería · 3 juegos" for the editor's description. */
function profileUsage(data: ProfilesData, id: string) {
  const own = data.profiles.find((profile) => profile.id === id)?.gameId;
  if (own) {
    const modes = MODES.filter((mode) => data.games[own]?.byMode?.[mode] === id).map((mode) => t(MODE_LABELS[mode]));
    const where = modes.length ? modes.join(", ") : t("sin asignar");
    return `${t("Solo para {game}", { game: gameName(data, own) })} · ${where}`;
  }
  const defaults = MODES.filter((mode) => data.defaults[mode] === id).map((mode) => t(MODE_LABELS[mode]));
  const games = Object.values(data.games).filter((game) => Object.values(game.byMode).includes(id)).length;
  const parts: string[] = [];
  if (defaults.length) parts.push(t("Predeterminado de {modes}", { modes: defaults.join(", ") }));
  if (games) parts.push(games === 1 ? t("1 juego") : t("{n} juegos", { n: games }));
  return parts.length ? t("En uso: {parts}", { parts: parts.join(" · ") }) : t("Sin usar todavía");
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
      <FaRedoAlt size={8} /> {t("Reinicio")}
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
    body: t("Reinicia {game} para aplicar {what}.", { game: state.gameName || t("el juego"), what }),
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
  const check = state.lsfgCheck;
  if (!check || check.appid !== (state.gameId || "default")) return null;
  if (!check.problem) {
    return check.ready ? (
      <Banner tone="ok" icon={<FaCheckCircle />}>
        {t("LSFG listo: lsfg-vk, Lossless.dll y la opción de lanzamiento están configurados.")}
      </Banner>
    ) : null;
  }
  return (
    <>
      <Banner tone="warn" icon={<FaExclamationTriangle />}>
        {t("LSFG no funcionará: {problem}", { problem: check.problem })}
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
            {t("Añadir ~/lsfg a las opciones de lanzamiento")}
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
  untested: { icon: <FaExclamationTriangle />, color: "#ffc107", label: "No probada" },
  incompatible: { icon: <FaTimesCircle />, color: "#ff6b6b", label: "Incompatible" },
  missing: { icon: <FaMinusCircle />, color: "#9aa4b1", label: "No disponible" },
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
    <Group id="compat" title={t("Compatibilidad")} defaultOpen={false}>
      {state.compat.length ? (
        state.compat.map((result) => <CompatRow key={result.id} result={result} />)
      ) : (
        <PanelSectionRow>
          <div style={hint}>{t("Comprobando…")}</div>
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
          {checking ? t("Comprobando…") : t("Volver a comprobar")}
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
          ? "{names} no es compatible: esa parte de los perfiles no se aplica. Detalles en Ajustes → Compatibilidad."
          : "{names} no son compatibles: esa parte de los perfiles no se aplica. Detalles en Ajustes → Compatibilidad.",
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
              {state.gameId && state.gameId !== "default" ? state.gameName : t("Sin juego en ejecución")}
            </div>
          </div>
          <GameIcon appid={state.gameId} />
        </div>
      </PanelSectionRow>
      <PanelSectionRow>
        <div style={{ paddingTop: 6 }}>
          <div style={{ fontSize: 13, marginBottom: 4 }}>
            {t("Perfil activo:")} <b>{profileName(data, state.activeProfileId)}</b>
            {state.busy && <span style={hint}> · {t("aplicando…")}</span>}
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
          {t("Duración: aún sin mediciones con batería de este perfil en este juego.")}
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
          label={t("Duración total")}
          value={total !== null ? `≈ ${formatDuration(total)}` : "—"}
          // Average draw and how long it was measured; the tile is too narrow for more.
          sub={[`${watts.toFixed(1)} W`, few ? t("pocos datos") : formatDuration(seconds)].join(" · ")}
        />
        <StatTile
          label={t("Queda ahora")}
          value={left !== null ? `≈ ${formatDuration(left)}` : "—"}
          sub={
            charging
              ? t("al desconectar, con {capacity} %", { capacity: battery.capacity ?? "—" })
              : t("con tu {capacity} % actual", { capacity: battery.capacity ?? "—" })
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
  if (inGame) options.unshift({ label: t("Predeterminado ({name})", { name: defaultName }), data: "" });

  const assigned = data.games[appid]?.byMode?.[mode];
  const selected = inGame ? assigned || "" : data.defaults[mode];

  return (
    <Section id="profile" title={t("Perfil")}>
      <PanelSectionRow>
        <GuardedDropdownItem
          layout="below"
          label={t(inGame ? "Para este juego en {mode}" : "Predeterminado en {mode}", { mode: t(MODE_LABELS[mode]) })}
          description={t(
            inGame
              ? assigned
                ? "Asignado a este juego. Se recuerda la próxima vez."
                : "Usa el predeterminado del modo. Elige uno para fijarlo a este juego."
              : "Se usa en juegos sin perfil propio para este modo.",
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
          {state.busy ? t("Aplicando…") : t("Aplicar ahora")}
        </ButtonItem>
      </PanelSectionRow>
    </Section>
  );
}

const UNSET = "__unset__";
const EPP_LABELS: Record<string, string> = {
  power: "Ahorro",
  balance_power: "Equilibrado (ahorro)",
  balance_performance: "Equilibrado (rendimiento)",
  performance: "Rendimiento",
};
const GOVERNOR_LABELS: Record<string, string> = { powersave: "Ahorro (powersave)", performance: "Rendimiento" };
const GPU_MODE_OPTIONS = [
  { label: "Sin cambiar", data: UNSET },
  { label: "Batería (mínima)", data: "BATTERY" },
  { label: "Equilibrado", data: "BALANCE" },
  { label: "Rendimiento (máxima)", data: "PERFORMANCE" },
  { label: "Frecuencia fija", data: "FIXED" },
  { label: "Rango", data: "RANGE" },
];
const FPS_CAP_OPTIONS = [
  { label: "Sin cambiar", data: UNSET },
  { label: "Sin límite", data: 0 },
  ...[30, 40, 45, 60].map((fps) => ({ label: `${fps} FPS`, data: fps })),
];
const TRI_STATE = [
  { label: "Sin cambiar", data: UNSET },
  { label: "Activado", data: true },
  { label: "Desactivado", data: false },
];

/**
 * Expert: SimpleDeckyTDP's GPU / CPU options for this profile. "Sin cambiar"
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
        <div style={hint}>{t("SimpleDeckyTDP no responde: no se pueden leer sus opciones avanzadas.")}</div>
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
            caps.gpuMax ? t("Rango del dispositivo: {min}–{max} MHz.", { min: gpuLow, max: gpuHigh }) : undefined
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
            label={t("Frecuencia GPU")}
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
              label={t("GPU mínima")}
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
              label={t("GPU máxima")}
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
            description={t("Desactivarlo deja la mitad de hilos: ahorra en juegos poco exigentes.")}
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
            label={t("Preferencia de energía (EPP)")}
            rgOptions={[
              { label: t("Sin cambiar"), data: UNSET },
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
            label={t("Governor de CPU")}
            rgOptions={[
              { label: t("Sin cambiar"), data: UNSET },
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
        strTitle={t('Eliminar "{name}"', { name: profile.name })}
        strDescription={t("Los juegos y modos que lo usaban pasarán a su perfil predeterminado. No se puede deshacer.")}
        strOKButtonText={t("Eliminar")}
        strCancelButtonText={t("Cancelar")}
        bDestructiveWarning
        onOK={async () => {
          await controller.deleteProfile(profile.id);
          setEditingId(null);
        }}
      />,
    );

  return (
    <Section id="editor" title={t("Editar perfil")} defaultOpen={false}>
      <PanelSectionRow>
        <GuardedDropdownItem
          layout="below"
          label={t("Perfil")}
          description={[isActive && t("Activo ahora: los cambios se aplican al momento."), profileUsage(data, profile.id)]
            .filter(Boolean)
            .join(" ")}
          rgOptions={editable
            .map((item) => {
              // Outside the profile's own game, name the game it belongs to.
              const base =
                item.gameId && item.gameId !== runningGame
                  ? `${item.name} · ${gameName(data, item.gameId)}`
                  : profileLabel(item);
              return { label: item.id === state.activeProfileId ? `${base} (${t("activo")})` : base, data: item.id };
            })}
          selectedOption={profile.id}
          onChange={({ data: id }) => setEditingId(id)}
        />
      </PanelSectionRow>
      <PanelSectionRow>
        <div style={hint}>
          {t("Las opciones con")} <RestartBadge /> {t("solo se aplican al lanzar el juego.")}
        </div>
      </PanelSectionRow>
      <PanelSectionRow>
        <TextField
          label={t("Nombre")}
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
            label={t("Ámbito")}
            description={t(
              profile.gameId
                ? "Solo aparece en este juego y no puede ser predeterminado de un modo."
                : "Global: se puede usar en cualquier juego y como predeterminado.",
            )}
            rgOptions={[
              { label: t("Global · todos los juegos"), data: "" },
              { label: t("Solo {game}", { game: gameName(data, scopeGame) }), data: scopeGame },
            ]}
            selectedOption={profile.gameId || ""}
            onChange={({ data: appid }) => controller.setProfileScope(profile.id, appid || null)}
          />
        ) : (
          <div style={hint}>{t("Global. Para hacerlo exclusivo de un juego, edítalo con ese juego abierto.")}</div>
        )}
      </PanelSectionRow>

      <Group id="editor.performance" title={t("Rendimiento")}>
        <PanelSectionRow>
          <SliderField
            label="TDP"
            description={t("Rango configurado en SimpleDeckyTDP: {min}–{max} W.", {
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
              "{tdp} W está fuera del rango que acepta el firmware ({min}–{max} W): SimpleDeckyTDP aplicará el valor permitido más cercano.",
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
                {t("Este perfil también ajusta GPU/CPU de SimpleDeckyTDP (se edita en modo experto).")}
              </div>
            </PanelSectionRow>
          )
        )}
      </Group>

      <Group id="editor.display" title={t("Pantalla")}>
        <PanelSectionRow>
          <GuardedDropdownItem
            layout="below"
            label={<RestartLabel>{t("Resolución")}</RestartLabel>}
            description={t("Resolución máxima de Steam. Se aplica al lanzar el juego.")}
            rgOptions={RESOLUTIONS.map((value) => ({ label: resolutionLabel(value), data: value }))}
            selectedOption={profile.resolution}
            onChange={({ data: resolution }) => {
              patch({ resolution });
              if (isActive && resolution !== profile.resolution) notifyRestart(t("la resolución"));
            }}
          />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField
            label={t("Filtro FSR")}
            description={t("Recupera nitidez al jugar por debajo de la resolución nativa.")}
            checked={profile.fsr.enabled}
            onChange={(enabled) => patch({ fsr: { ...profile.fsr, enabled } })}
          />
        </PanelSectionRow>
        {profile.fsr.enabled && (
          <PanelSectionRow>
            <SliderField
              label={t("Nitidez FSR")}
              description={t("0 = máxima nitidez, 5 = más suave.")}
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
            description={t("Requiere ~/lsfg %command% en las opciones de lanzamiento del juego.")}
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
                label={t("Multiplicador")}
                rgOptions={MULTIPLIERS}
                selectedOption={profile.lsfg.multiplier}
                onChange={({ data: multiplier }) => patch({ lsfg: { ...profile.lsfg, multiplier } })}
              />
            </PanelSectionRow>
            <PanelSectionRow>
              <SliderField
                label="Flow scale"
                description={t("Más bajo = menos coste de GPU, menos precisión.")}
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
                    label={t("Modo rendimiento")}
                    description={t("Modelo más ligero: menos coste de GPU, algo menos de calidad.")}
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
                    label={<RestartLabel>{t("Límite de FPS base")}</RestartLabel>}
                    description={t("Antes del multiplicador. Solo juegos DirectX; se aplica al lanzar el juego.")}
                    rgOptions={translated(FPS_CAP_OPTIONS)}
                    selectedOption={profile.lsfg.fpsCap ?? UNSET}
                    onChange={({ data }) => {
                      const fpsCap = data === UNSET ? undefined : data;
                      patch({ lsfg: { ...profile.lsfg, fpsCap } });
                      if (isActive && fpsCap !== undefined && fpsCap !== profile.lsfg.fpsCap) {
                        notifyRestart(t("el límite de FPS"));
                      }
                    }}
                  />
                </PanelSectionRow>
              </>
            )}
          </>
        )}
      </Group>

      <Group id="editor.modes" title={t("Disponible en")} defaultOpen={false}>
        <PanelSectionRow>
          <div style={hint}>
            {t("Solo se puede asignar en estos modos. Al quitar un modo se borran sus asignaciones en él.")}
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

      <Group id="editor.manage" title={t("Gestionar")} defaultOpen={false}>
        <PanelSectionRow>
          <ButtonItem
            layout="below"
            onClick={async () => {
              const id = await controller.createProfile(mode, profile.id);
              if (id) setEditingId(id);
            }}
          >
            {t("Duplicar perfil")}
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
            {t("Nuevo perfil global para {mode}", { mode: t(MODE_LABELS[mode]) })}
          </ButtonItem>
        </PanelSectionRow>
        {inGame && (
          <PanelSectionRow>
            <ButtonItem
              layout="below"
              description={t("Copia del perfil que usa ahora, asignado a este juego en el modo actual.")}
              onClick={async () => {
                const id = await controller.createGameProfile(state.gameId!, mode);
                if (id) setEditingId(id);
                controller.requestApply("manual");
              }}
            >
              {t("Nuevo perfil solo para este juego")}
            </ButtonItem>
          </PanelSectionRow>
        )}
        <PanelSectionRow>
          <ButtonItem
            layout="below"
            description={t("Código o archivo con sus ajustes, el dispositivo y el consumo medido.")}
            onClick={() => showModal(<ShareModal profileId={profile.id} />)}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <FaShareAlt /> {t("Compartir perfil")}
            </span>
          </ButtonItem>
        </PanelSectionRow>
        <PanelSectionRow>
          <ButtonItem layout="below" onClick={confirmDelete} disabled={lastGlobal}>
            {t("Eliminar perfil")}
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
          {runtime !== null && t("≈ {time} con carga completa", { time: formatDuration(runtime) })}
          {perHour !== null && ` · ${perHour.toFixed(0)} %/h`}
          {` · ${t("{time} medidos", { time: formatDuration(entry.seconds) })}`}
          {few && ` · ${t("pocos datos")}`}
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
      <Section id="battery" title={t("Consumo del sistema")} defaultOpen={false}>
        <PanelSectionRow>
          <div style={hint}>{summary ? t("No se encontró ningún sensor de consumo.") : t("Leyendo consumo…")}</div>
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
  const where = appid === "default" ? t("fuera de juego") : state.gameName || appid;

  const confirmReset = () =>
    showModal(
      <ConfirmModal
        strTitle={t("Borrar mediciones")}
        strDescription={t("Se borrarán las mediciones de consumo de {where}. El CSV no se modifica.", { where })}
        strOKButtonText={t("Borrar")}
        strCancelButtonText={t("Cancelar")}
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
    <Section id="battery" title={t("Consumo del sistema")} defaultOpen={false}>
      {/* 1. Now: three tiles, then what the current session averages. */}
      <PanelSectionRow>
        <div style={{ display: "flex", gap: 6 }}>
          <StatTile
            label={t("Consumo")}
            value={battery.system_w !== null ? `${battery.system_w.toFixed(1)} W` : "—"}
            sub={source ? t(onApu ? "solo APU" : "sistema") : undefined}
          />
          <StatTile label={t("Restante")} value={remaining !== null ? formatDuration(remaining) : "—"} />
          <StatTile label={t("Carga")} value={battery.capacity !== null ? `${battery.capacity} %` : "—"} />
        </div>
      </PanelSectionRow>
      <PanelSectionRow>
        <div style={{ ...hint, paddingTop: 4 }}>
          {onApu && (
            <div style={{ paddingBottom: 2 }}>
              {t("Con cargador solo se puede medir el APU (CPU + GPU); pantalla y resto no se incluyen.")}
            </div>
          )}
          {!source
            ? t("Con cargador y sin sensor del APU: no se puede medir el consumo.")
            : session && session.seconds > 0
              ? t("Sesión con {profile}: {watts} W de media en {time}", {
                  profile: session.profile,
                  watts: sessionWatts.toFixed(1),
                  time: formatDuration(session.seconds),
                })
              : t("Midiendo… (una muestra cada 10 s)")}
        </div>
      </PanelSectionRow>

      {/* 2. Over time. */}
      <Group id="battery.chart" title={t("Historial")}>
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
        title={t(onApu ? "Comparar perfiles · cargador (APU)" : "Comparar perfiles · batería")}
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
                  ? "Juega al menos un minuto con cargador con un perfil para verlo aquí."
                  : "Juega al menos un minuto en batería con un perfil para verlo aquí.",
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
            description={<span style={{ wordBreak: "break-all" }}>{t("Registro CSV:")} {summary.logPath}</span>}
          >
            {t("Borrar mediciones de este juego")}
          </ButtonItem>
        </PanelSectionRow>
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
    <Section id="game" title={t("Este juego por modo")}>
      {MODES.map((target) => (
        <PanelSectionRow key={target}>
          <GuardedDropdownItem
            layout="below"
            label={t(MODE_LABELS[target])}
            icon={MODE_ICONS[target]}
            description={target === mode ? t("Modo actual") : undefined}
            rgOptions={[
              { label: t("Predeterminado ({name})", { name: profileName(data, data.defaults[target]) }), data: "" },
              // Only profiles available in this mode ("Disponible en"): global or this game's.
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
      : { text: `FSR ${t("apagado")}`, ok: true, off: true },
    profile.lsfg.enabled
      ? { text: `LSFG x${profile.lsfg.multiplier} · ${Math.round(profile.lsfg.flowScale * 100)} %`, ok: true }
      : { text: `LSFG ${t("apagado")}`, ok: true, off: true },
  ];
  if (profile.sdtdp && Object.keys(profile.sdtdp).length) notes.push({ text: t("avanzado"), ok: null });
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
              {share.game ? share.game.name : t("Sin juego concreto")}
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
      <div style={{ marginTop: 6 }}>
        {settingsNotes(profile).map((note, index) => (
          <NoteChip key={index} note={note} />
        ))}
      </div>
      <div style={{ display: "flex", gap: 6, marginTop: 2 }}>
        <StatTile
          label={t("Probado en")}
          value={share.device?.name || t("Desconocido")}
          sub={share.device ? (same ? t("Igual que el tuyo") : t("Otro dispositivo")) : undefined}
        />
        <StatTile
          label={t("Consumo medio")}
          value={battery ? `${battery.watts.toFixed(1)} W` : "—"}
          sub={
            battery
              ? [t("{time} medidos", { time: formatDuration(battery.minutes * 60) }), few && t("pocos datos")]
                  .filter(Boolean)
                  .join(" · ")
              : t("Sin mediciones con batería")
          }
        />
      </div>
      {battery && (
        <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
          <StatTile
            label={t("Duración total")}
            value={runtime !== null ? `≈ ${formatDuration(runtime)}` : "—"}
            sub={battery.fullWh ? t("con carga completa ({wh} Wh)", { wh: battery.fullWh }) : undefined}
          />
          <StatTile
            label={t("Queda ahora")}
            value={left !== null ? `≈ ${formatDuration(left)}` : "—"}
            sub={
              now?.capacity !== null && now?.capacity !== undefined
                ? t("con tu {capacity} % actual", { capacity: now.capacity })
                : undefined
            }
          />
        </div>
      )}
      {share.notes && <div style={{ ...hint, marginTop: 6, fontStyle: "italic" }}>“{share.notes}”</div>}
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
  const device = useDevice();
  const [notes, setNotes] = useState("");
  const [result, setResult] = useState<{ share: SharedProfile; code: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);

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

  const copy = async () => {
    if (!result) return;
    const copied = await copyText(result.code);
    toaster.toast({ title: "Game Profiles", body: t(copied ? "Código copiado" : "No se pudo copiar el código") });
  };
  const save = async () => {
    const answer = await controller.saveShareFile(profileId, notes);
    if (answer.ok) setSavedPath(answer.path);
    else setError(answer.error);
  };

  return (
    <ModalRoot closeModal={closeModal} onCancel={closeModal}>
      <div style={{ fontSize: 20, fontWeight: 600, marginBottom: 8 }}>{t("Compartir perfil")}</div>
      {error && <div style={{ color: "#ff6b6b", marginBottom: 8 }}>{t(error)}</div>}
      {result ? (
        <>
          <ShareCard share={result.share} device={device} />
          <TextField
            label={t("Nota (opcional)")}
            description={t("Por ejemplo: con qué ajustes gráficos lo probaste.")}
            value={notes}
            onChange={(event) => setNotes(event.currentTarget.value)}
            onBlur={() => build(notes)}
          />
          <TextField label={t("Código")} value={result.code} onChange={() => undefined} />
          <div style={{ ...hint, margin: "4px 0 8px" }}>
            {t("Quien lo reciba puede pegarlo en Perfiles compartidos. No incluye datos personales.")}{" "}
            {result.share.game
              ? t("Para el catálogo comunitario hace falta una cuenta de GitHub; se revisa antes de publicarse.")
              : t("Para publicarlo en el catálogo, compártelo con el juego abierto.")}
          </div>
          {savedPath && (
            <div style={{ ...hint, color: "#8fdc7a", opacity: 1, marginBottom: 8 }}>
              {t("Guardado en {path}", { path: savedPath })}
            </div>
          )}
          <Focusable style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <DialogButton style={{ flex: 1, minWidth: 140 }} onClick={copy}>
              {t("Copiar código")}
            </DialogButton>
            <DialogButton style={{ flex: 1, minWidth: 140 }} onClick={save}>
              {t("Guardar archivo")}
            </DialogButton>
            <CatalogPublishButton share={result.share} code={result.code} onDone={closeModal} />
          </Focusable>
        </>
      ) : (
        !error && <div style={hint}>{t("Preparando…")}</div>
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
      t("{tdp} W está fuera del rango que acepta el firmware ({min}–{max} W): SimpleDeckyTDP aplicará el valor permitido más cercano.", {
        tdp,
        min: firmware.min,
        max: firmware.max,
      }),
    );
  }
  if (device && share.device && device.model && share.device.model && device.model !== share.device.model) {
    warnings.push(t("Se probó en otro dispositivo: el consumo y el rendimiento pueden ser distintos."));
  }
  if (share.profile.lsfg.enabled) {
    warnings.push(t("Usa LSFG: el juego necesita ~/lsfg %command% en sus opciones de lanzamiento."));
  }
  return warnings;
}

function ImportModal({ share, closeModal }: { share: SharedProfile; closeModal?: () => void }) {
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
    toaster.toast({ title: "Game Profiles", body: t('"{name}" importado', { name: share.profile.name }) });
    closeModal?.();
  };

  return (
    <ModalRoot closeModal={closeModal} onCancel={closeModal}>
      <div style={{ fontSize: 20, fontWeight: 600, marginBottom: 8 }}>{t("Importar perfil")}</div>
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
            label={t("Ámbito")}
            rgOptions={[
              { label: t("Global · todos los juegos"), data: "" },
              { label: t("Solo {game}", { game: String(targetName) }), data: target },
            ]}
            selectedOption={scope}
            onChange={({ data }) => setScope(data)}
          />
          <ToggleField
            label={t("Usar en {game}", { game: String(targetName) })}
            description={t("Lo asigna a ese juego en: {modes}.", { modes })}
            checked={assign}
            onChange={setAssign}
          />
        </>
      )}
      <Focusable style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <DialogButton style={{ flex: 1 }} onClick={closeModal}>
          {t("Cancelar")}
        </DialogButton>
        <DialogButton style={{ flex: 1 }} disabled={busy} onClick={confirm}>
          {t("Importar")}
        </DialogButton>
      </Focusable>
    </ModalRoot>
  );
}

const showImport = (share: SharedProfile) => showModal(<ImportModal share={share} />);

/** One row per shared profile in a list (files, catalog): opens the import preview. */
function ShareRow({
  share,
  device,
  nowWh,
  extra,
}: {
  share: SharedProfile;
  device: DeviceInfo | null;
  nowWh?: number | null;
  extra?: string;
}) {
  const same = Boolean(device && share.device && device.model === share.device.model);
  const watts = share.battery?.watts;
  const runtime = watts && share.battery?.fullWh ? (share.battery.fullWh / watts) * 3600 : null;
  const left = watts && nowWh ? (nowWh / watts) * 3600 : null;
  const description = [
    share.game?.name,
    share.device && (same ? `${share.device.name} ✓` : share.device.name),
    watts && `${watts.toFixed(1)} W`,
    runtime !== null && t("{time} en total", { time: formatDuration(runtime) }),
    left !== null && t("quedan {time}", { time: formatDuration(left) }),
    extra,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <PanelSectionRow>
      <ButtonItem layout="below" description={description} onClick={() => showImport(share)}>
        {share.profile.name} · {`TDP\u00a0${share.profile.tdp}\u00a0W`}
      </ButtonItem>
    </PanelSectionRow>
  );
}

/** Opens a GitHub issue with the code filled in; a maintainer reviews it. */
function CatalogPublishButton({ share, code, onDone }: { share: SharedProfile; code: string; onDone?: () => void }) {
  const title = [share.game?.name, share.profile.name, share.device?.name].filter(Boolean).join(" · ");
  return (
    <DialogButton
      style={{ flex: 1, minWidth: 140 }}
      disabled={!share.game}
      onClick={() => {
        Navigation.NavigateToExternalWeb(submissionUrl(code, title, share.notes));
        onDone?.();
      }}
    >
      {t("Publicar en el catálogo")}
    </DialogButton>
  );
}

function catalogAge(age?: number) {
  if (age === undefined) return null;
  return t("Sin conexión: copia guardada de hace {time}.", { time: formatDuration(Math.max(60, age)) });
}

/**
 * The community catalog: the running game's profiles (same device first) or,
 * outside a game, the games that have profiles, to pick one.
 */
function CatalogGroup({ device, nowWh }: { device: DeviceInfo | null; nowWh: number | null }) {
  const state = useController();
  const running = state.gameId && state.gameId !== "default" ? state.gameId : null;
  const [picked, setPicked] = useState<CatalogGame | null>(null);
  const [games, setGames] = useState<CatalogResult<{ games: CatalogGame[] }> | null>(null);
  const [profiles, setProfiles] = useState<CatalogResult<{ profiles: CatalogEntry[] }> | null>(null);
  const [loading, setLoading] = useState(false);
  const [open] = useSectionOpen("shared.catalog", true);
  const appid = running || picked?.appid || null;

  const load = async () => {
    setLoading(true);
    try {
      if (appid) setProfiles(await controller.catalogProfiles(appid));
      else setGames(await controller.catalogGames());
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    setProfiles(null);
    if (open) load();
  }, [open, appid]);

  const sameFirst = (entries: CatalogEntry[]) =>
    [...entries].sort(
      (a, b) =>
        Number(b.share.device?.model === device?.model) - Number(a.share.device?.model === device?.model),
    );
  const result = appid ? profiles : games;

  return (
    <Group id="shared.catalog" title={t("Catálogo comunitario")}>
      {picked && !running && (
        <PanelSectionRow>
          <ButtonItem layout="below" onClick={() => setPicked(null)}>
            ← {t("Todos los juegos")}
          </ButtonItem>
        </PanelSectionRow>
      )}
      {appid && (
        <PanelSectionRow>
          <div style={hint}>
            {t("Perfiles para {game}", {
              game: picked?.name || state.gameName || appid,
            })}
          </div>
        </PanelSectionRow>
      )}
      {loading && !result && (
        <PanelSectionRow>
          <div style={hint}>{t("Cargando…")}</div>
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
      {appid && profiles?.ok &&
        (profiles.profiles.length ? (
          sameFirst(profiles.profiles).map((entry) => <ShareRow key={entry.id} share={entry.share} device={device} nowWh={nowWh} />)
        ) : (
          <PanelSectionRow>
            <div style={hint}>{t("Todavía no hay perfiles para este juego. ¡Comparte el tuyo!")}</div>
          </PanelSectionRow>
        ))}
      {!appid && games?.ok &&
        (games.games.length ? (
          games.games.map((game) => (
            <PanelSectionRow key={game.appid}>
              <ButtonItem
                layout="below"
                description={t(game.count === 1 ? "1 perfil" : "{count} perfiles", { count: game.count })}
                onClick={() => setPicked(game)}
              >
                {game.name}
              </ButtonItem>
            </PanelSectionRow>
          ))
        ) : (
          <PanelSectionRow>
            <div style={hint}>{t("El catálogo está vacío por ahora.")}</div>
          </PanelSectionRow>
        ))}
      <PanelSectionRow>
        <ButtonItem layout="below" disabled={loading} onClick={load}>
          {t("Actualizar catálogo")}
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
      setError(t("No se pudo leer el portapapeles: pega el código en el campo."));
    }
  };

  return (
    <Section id="shared" title={t("Perfiles compartidos")} defaultOpen={false}>
      <CatalogGroup device={device} nowWh={nowWh} />
      <Group id="shared.code" title={t("Importar código")}>
        <PanelSectionRow>
          <TextField
            label={t("Código")}
            description={t("Empieza por GP1.")}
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
            {t("Ver perfil")}
          </ButtonItem>
        </PanelSectionRow>
        <PanelSectionRow>
          <ButtonItem layout="below" onClick={paste}>
            {t("Pegar del portapapeles")}
          </ButtonItem>
        </PanelSectionRow>
      </Group>
      <Group id="shared.files" title={t("Archivos")} defaultOpen={false}>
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
            <div style={hint}>{t("No hay perfiles en {dir}. Copia ahí archivos .json compartidos.", { dir: files?.dir || "~/game-profiles" })}</div>
          </PanelSectionRow>
        )}
        <PanelSectionRow>
          <ButtonItem layout="below" onClick={refreshFiles}>
            {t("Actualizar lista")}
          </ButtonItem>
        </PanelSectionRow>
      </Group>
    </Section>
  );
}

function Content() {
  const state = useController();
  if (!state.data || !state.mode) {
    return (
      <PanelSection>
        <PanelSectionRow>
          <div style={hint}>{t("Cargando…")}</div>
        </PanelSectionRow>
      </PanelSection>
    );
  }
  const mode = state.mode.mode;

  return (
    <>
      <Status data={state.data} mode={mode} />
      <QuickSwitch data={state.data} mode={mode} />
      <GameAssignments data={state.data} mode={mode} />
      <ProfileEditor data={state.data} mode={mode} />
      <BatterySection data={state.data} />
      <SharedSection />
      <Section id="settings" title={t("Ajustes")} defaultOpen={false}>
        <PanelSectionRow>
          <GuardedDropdownItem
            label={t("Idioma")}
            rgOptions={LANGUAGES.map((language) => ({ label: language.label, data: language.value }))}
            selectedOption={state.data.settings.language}
            onChange={({ data: language }) => controller.setLanguage(language as Language)}
          />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField
            label={t("Modo experto")}
            description={t("Opciones avanzadas de SimpleDeckyTDP y LSFG.")}
            checked={state.data.settings.viewMode === "expert"}
            onChange={(enabled) => controller.setViewMode(enabled ? "expert" : "basic")}
          />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField
            label={t("Aplicar automáticamente")}
            description={t("Al cambiar de modo (batería, AC, dock) o de juego.")}
            checked={state.data.settings.autoApply}
            onChange={(enabled) => controller.setAutoApply(enabled)}
          />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField
            label={t("Registrar consumo")}
            description={t("Mide el consumo por juego y perfil, en batería y con cargador, para compararlos.")}
            checked={state.data.settings.batteryLog}
            onChange={(enabled) => controller.setBatteryLog(enabled)}
          />
        </PanelSectionRow>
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
