import {
  ButtonItem,
  ConfirmModal,
  DropdownItem,
  PanelSection,
  PanelSectionRow,
  SliderField,
  TextField,
  ToggleField,
  showModal,
} from "@decky/ui";
import { definePlugin } from "@decky/api";
import { useEffect, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { FaBatteryHalf, FaCheckCircle, FaExclamationTriangle, FaGamepad, FaPlug, FaTv } from "react-icons/fa";
import { BatteryChart } from "./BatteryChart";
import { controller } from "./controller";
import {
  MODE_LABELS,
  MODES,
  type ApplyNote,
  type BatteryEntry,
  type BatteryPoint,
  type BatterySummary,
  type Mode,
  type Profile,
  type ProfilesData,
} from "./types";

const RESOLUTIONS = ["Native", "1280x720", "1280x800", "1600x900", "1920x1080", "2560x1600"];
const MULTIPLIERS = [2, 3, 4].map((value) => ({ label: `x${value}`, data: value }));
const MODE_ICONS: Record<Mode, ReactNode> = {
  battery: <FaBatteryHalf />,
  ac: <FaPlug />,
  docked: <FaTv />,
};

const hint: CSSProperties = { opacity: 0.6, fontSize: 11, lineHeight: 1.4 };

function useController() {
  return useSyncExternalStore(
    (listener) => controller.subscribe(listener),
    () => controller.state,
  );
}

function resolutionLabel(value: string) {
  return value === "Native" ? "Nativa" : value.replace("x", " × ");
}

function profileName(data: ProfilesData, id: string | null | undefined) {
  return data.profiles.find((profile) => profile.id === id)?.name || "—";
}

/** "Predeterminado de Batería · 3 juegos" for the editor's description. */
function profileUsage(data: ProfilesData, id: string) {
  const defaults = MODES.filter((mode) => data.defaults[mode] === id).map((mode) => MODE_LABELS[mode]);
  const games = Object.values(data.games).filter((game) => Object.values(game.byMode).includes(id)).length;
  const parts: string[] = [];
  if (defaults.length) parts.push(`Predeterminado de ${defaults.join(", ")}`);
  if (games) parts.push(`${games} ${games === 1 ? "juego" : "juegos"}`);
  return parts.length ? `En uso: ${parts.join(" · ")}` : "Sin usar todavía";
}

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <PanelSectionRow>
      <div style={{ fontSize: 12, fontWeight: 600, textTransform: "uppercase", opacity: 0.7, paddingTop: 8 }}>
        {children}
      </div>
    </PanelSectionRow>
  );
}

function NoteChip({ note }: { note: ApplyNote }) {
  const color = note.ok === false ? "#ff6b6b" : note.ok === null ? "#9aa4b1" : "#59bf40";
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
        LSFG listo: lsfg-vk, Lossless.dll y la opción de lanzamiento están configurados.
      </Banner>
    ) : null;
  }
  return (
    <>
      <Banner tone="warn" icon={<FaExclamationTriangle />}>
        LSFG no funcionará: {check.problem}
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
            Añadir ~/lsfg a las opciones de lanzamiento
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

function Status({ data, mode }: { data: ProfilesData; mode: Mode }) {
  const state = useController();
  return (
    <PanelSection>
      <PanelSectionRow>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ fontSize: 22, display: "flex" }}>{MODE_ICONS[mode]}</div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600 }}>{MODE_LABELS[mode]}</div>
            <div style={{ ...hint, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {state.gameId && state.gameId !== "default" ? state.gameName : "Sin juego en ejecución"}
            </div>
          </div>
          <GameIcon appid={state.gameId} />
        </div>
      </PanelSectionRow>
      <PanelSectionRow>
        <div style={{ paddingTop: 6 }}>
          <div style={{ fontSize: 13, marginBottom: 4 }}>
            Perfil activo: <b>{profileName(data, state.activeProfileId)}</b>
            {state.busy && <span style={hint}> · aplicando…</span>}
          </div>
          {state.lastNotes.length ? (
            <div>{state.lastNotes.map((note, index) => <NoteChip key={index} note={note} />)}</div>
          ) : (
            <div style={hint}>{state.lastResult}</div>
          )}
        </div>
      </PanelSectionRow>
      {data.profiles.find((profile) => profile.id === state.activeProfileId)?.lsfg.enabled && <LsfgStatus />}
    </PanelSection>
  );
}

function QuickSwitch({ data, mode }: { data: ProfilesData; mode: Mode }) {
  const state = useController();
  const appid = state.gameId || "default";
  const inGame = appid !== "default";
  const available = data.profiles.filter((profile) => profile.modes.includes(mode));
  const list = available.length ? available : data.profiles;
  const options = list.map((profile) => ({ label: profile.name, data: profile.id }));
  const defaultName = profileName(data, data.defaults[mode]);
  if (inGame) options.unshift({ label: `Predeterminado (${defaultName})`, data: "" });

  const assigned = data.games[appid]?.byMode?.[mode];
  const selected = inGame ? assigned || "" : data.defaults[mode];

  return (
    <PanelSection title="Perfil">
      <PanelSectionRow>
        <DropdownItem
          layout="below"
          label={inGame ? `Para este juego en ${MODE_LABELS[mode]}` : `Predeterminado en ${MODE_LABELS[mode]}`}
          description={
            inGame
              ? assigned
                ? "Asignado a este juego. Se recuerda la próxima vez."
                : "Usa el predeterminado del modo. Elige uno para fijarlo a este juego."
              : "Se usa en juegos sin perfil propio para este modo."
          }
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
          {state.busy ? "Aplicando…" : "Aplicar ahora"}
        </ButtonItem>
      </PanelSectionRow>
    </PanelSection>
  );
}

function ProfileEditor({ data, mode }: { data: ProfilesData; mode: Mode }) {
  const state = useController();
  const { open, profileId: editingId } = state.editor;
  const setOpen = (value: boolean) => controller.setEditor({ open: value });
  const setEditingId = (id: string | null) => controller.setEditor({ profileId: id });
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [tdpDraft, setTdpDraft] = useState<number | null>(null);
  const profile =
    data.profiles.find((item) => item.id === (editingId || state.activeProfileId)) || data.profiles[0];

  useEffect(() => {
    setNameDraft(profile?.name || null);
    setTdpDraft(null);
  }, [profile?.id, profile?.name]);

  if (!profile) return null;
  const patch = (values: Partial<Profile>) => controller.updateProfile(profile.id, values);
  const isActive = profile.id === state.activeProfileId;

  if (!open) {
    return (
      <PanelSection title="Perfiles">
        <PanelSectionRow>
          <ButtonItem layout="below" onClick={() => setOpen(true)}>
            Editar perfiles…
          </ButtonItem>
        </PanelSectionRow>
      </PanelSection>
    );
  }

  const toggleMode = (target: Mode, enabled: boolean) => {
    const modes = enabled ? [...new Set([...profile.modes, target])] : profile.modes.filter((m) => m !== target);
    if (modes.length) patch({ modes: MODES.filter((m) => modes.includes(m)) });
  };

  const confirmDelete = () =>
    showModal(
      <ConfirmModal
        strTitle={`Eliminar "${profile.name}"`}
        strDescription="Los juegos y modos que lo usaban pasarán a su perfil predeterminado. No se puede deshacer."
        strOKButtonText="Eliminar"
        strCancelButtonText="Cancelar"
        bDestructiveWarning
        onOK={async () => {
          await controller.deleteProfile(profile.id);
          setEditingId(null);
        }}
      />,
    );

  return (
    <PanelSection title="Editar perfil">
      <PanelSectionRow>
        <DropdownItem
          layout="below"
          label="Perfil"
          description={`${isActive ? "Activo ahora: los cambios se aplican al momento. " : ""}${profileUsage(data, profile.id)}`}
          rgOptions={data.profiles.map((item) => ({
            label: item.id === state.activeProfileId ? `${item.name} (activo)` : item.name,
            data: item.id,
          }))}
          selectedOption={profile.id}
          onChange={({ data: id }) => setEditingId(id)}
        />
      </PanelSectionRow>
      <PanelSectionRow>
        <TextField
          label="Nombre"
          value={nameDraft ?? profile.name}
          onChange={(event) => setNameDraft(event.currentTarget.value)}
          onBlur={() => {
            const name = nameDraft?.trim();
            if (name && name !== profile.name) patch({ name });
          }}
        />
      </PanelSectionRow>

      <SectionLabel>Rendimiento</SectionLabel>
      <PanelSectionRow>
        <SliderField
          label="TDP"
          description={`Rango del dispositivo: ${state.tdpLimits.min}–${state.tdpLimits.max} W. Lo aplica SimpleDeckyTDP.`}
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

      <SectionLabel>Pantalla</SectionLabel>
      <PanelSectionRow>
        <DropdownItem
          layout="below"
          label="Resolución"
          description="Resolución máxima de Steam. Se aplica al lanzar el juego."
          rgOptions={RESOLUTIONS.map((value) => ({ label: resolutionLabel(value), data: value }))}
          selectedOption={profile.resolution}
          onChange={({ data: resolution }) => patch({ resolution })}
        />
      </PanelSectionRow>
      <PanelSectionRow>
        <ToggleField
          label="Filtro FSR"
          description="Recupera nitidez al jugar por debajo de la resolución nativa."
          checked={profile.fsr.enabled}
          onChange={(enabled) => patch({ fsr: { ...profile.fsr, enabled } })}
        />
      </PanelSectionRow>
      {profile.fsr.enabled && (
        <PanelSectionRow>
          <SliderField
            label="Nitidez FSR"
            description="0 = máxima nitidez, 5 = más suave."
            min={0}
            max={5}
            step={1}
            value={profile.fsr.sharpness}
            showValue
            onChange={(sharpness) => patch({ fsr: { ...profile.fsr, sharpness } })}
          />
        </PanelSectionRow>
      )}

      <SectionLabel>Frame generation</SectionLabel>
      <PanelSectionRow>
        <ToggleField
          label="Lossless Scaling (LSFG)"
          description="Requiere ~/lsfg %command% en las opciones de lanzamiento del juego."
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
            <DropdownItem
              label="Multiplicador"
              rgOptions={MULTIPLIERS}
              selectedOption={profile.lsfg.multiplier}
              onChange={({ data: multiplier }) => patch({ lsfg: { ...profile.lsfg, multiplier } })}
            />
          </PanelSectionRow>
          <PanelSectionRow>
            <SliderField
              label="Flow scale"
              description="Más bajo = menos coste de GPU, menos precisión."
              min={0.25}
              max={1}
              step={0.05}
              value={profile.lsfg.flowScale}
              showValue
              onChange={(flowScale) => patch({ lsfg: { ...profile.lsfg, flowScale } })}
            />
          </PanelSectionRow>
        </>
      )}

      <SectionLabel>Disponible en</SectionLabel>
      {MODES.map((target) => (
        <PanelSectionRow key={target}>
          <ToggleField
            label={MODE_LABELS[target]}
            icon={MODE_ICONS[target]}
            checked={profile.modes.includes(target)}
            disabled={profile.modes.length === 1 && profile.modes.includes(target)}
            onChange={(enabled) => toggleMode(target, enabled)}
          />
        </PanelSectionRow>
      ))}

      <SectionLabel>Gestionar</SectionLabel>
      <PanelSectionRow>
        <ButtonItem
          layout="below"
          onClick={async () => {
            const id = await controller.createProfile(mode, profile.id);
            if (id) setEditingId(id);
          }}
        >
          Duplicar perfil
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
          Nuevo perfil para {MODE_LABELS[mode]}
        </ButtonItem>
      </PanelSectionRow>
      <PanelSectionRow>
        <ButtonItem layout="below" onClick={confirmDelete} disabled={data.profiles.length <= 1}>
          Eliminar perfil
        </ButtonItem>
      </PanelSectionRow>
      <PanelSectionRow>
        <ButtonItem layout="below" onClick={() => setOpen(false)}>
          Cerrar editor
        </ButtonItem>
      </PanelSectionRow>
    </PanelSection>
  );
}

const BATTERY_POLL_MS = 5000;
const CHART_RANGES = [
  { label: "30 min", data: 1800 },
  { label: "1 hora", data: 3600 },
  { label: "3 horas", data: 10800 },
];
// Averages over less than this are shown but flagged as unreliable.
const RELIABLE_SECONDS = 10 * 60;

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

function BatteryRow({ entry, fullWh, active }: { entry: BatteryEntry; fullWh: number | null; active: boolean }) {
  const watts = averageWatts(entry);
  const perHour = fullWh ? (watts / fullWh) * 100 : null;
  const runtime = fullWh && watts > 0 ? (fullWh / watts) * 3600 : null;
  return (
    <PanelSectionRow>
      <div style={{ padding: "6px 0", borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 13 }}>
          <span style={{ fontWeight: active ? 700 : 400, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {entry.profile || entry.profileId}
            {active && " (activo)"}
          </span>
          <span style={{ whiteSpace: "nowrap" }}>{watts.toFixed(1)} W</span>
        </div>
        <div style={hint}>
          {perHour !== null && `${perHour.toFixed(0)} %/h · `}
          {runtime !== null && `≈ ${formatDuration(runtime)} con carga completa · `}
          medido {formatDuration(entry.seconds)}
          {entry.seconds < RELIABLE_SECONDS && " (pocos datos)"}
        </div>
      </div>
    </PanelSectionRow>
  );
}

function BatterySection({ data }: { data: ProfilesData }) {
  const state = useController();
  const appid = state.gameId || "default";
  const [summary, setSummary] = useState<BatterySummary | null>(null);
  const [history, setHistory] = useState<BatteryPoint[]>([]);
  const chartSeconds = state.chartSeconds;

  useEffect(() => {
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
  }, [appid, chartSeconds, data.settings.batteryLog]);

  if (!data.settings.batteryLog) return null;
  const battery = summary?.battery;
  if (!summary || !battery) {
    return (
      <PanelSection title="Batería">
        <PanelSectionRow>
          <div style={hint}>{summary ? "No se encontró batería." : "Leyendo batería…"}</div>
        </PanelSectionRow>
      </PanelSection>
    );
  }

  const discharging = battery.status === "Discharging";
  const session = summary.session && summary.session.appid === appid ? summary.session : null;
  // Remaining time from the session average once it is meaningful, else live draw.
  const drawForEstimate =
    session && session.seconds >= 120 ? averageWatts(session) : battery.power_w || 0;
  const remaining =
    discharging && battery.energy_wh && drawForEstimate > 0 ? (battery.energy_wh / drawForEstimate) * 3600 : null;
  const entries = summary.entries
    .filter((entry) => entry.seconds >= 60)
    .sort((a, b) => averageWatts(a) - averageWatts(b));

  const confirmReset = () =>
    showModal(
      <ConfirmModal
        strTitle="Borrar mediciones"
        strDescription={`Se borrarán las mediciones de consumo de ${appid === "default" ? "fuera de juego" : state.gameName || appid}. El CSV no se modifica.`}
        strOKButtonText="Borrar"
        strCancelButtonText="Cancelar"
        bDestructiveWarning
        onOK={() => controller.resetBattery(appid).then(() => controller.batterySummary(appid)).then(setSummary)}
      />,
    );

  return (
    <PanelSection title="Batería">
      <PanelSectionRow>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
          <span style={{ fontSize: 20, fontWeight: 600 }}>
            {discharging && battery.power_w !== null ? `${battery.power_w.toFixed(1)} W` : "—"}
          </span>
          <span style={hint}>
            {battery.capacity !== null ? `${battery.capacity} %` : ""}
            {remaining !== null ? ` · ≈ ${formatDuration(remaining)} restantes` : ""}
          </span>
        </div>
      </PanelSectionRow>
      <PanelSectionRow>
        <div style={hint}>
          {!discharging
            ? "Conectado a la corriente: no se registra consumo."
            : session && session.seconds > 0
              ? `Sesión con ${session.profile}: ${formatDuration(session.seconds)} · ${averageWatts(session).toFixed(1)} W de media`
              : "Midiendo… (una muestra cada 10 s)"}
        </div>
      </PanelSectionRow>

      <SectionLabel>Descarga</SectionLabel>
      <PanelSectionRow>
        <DropdownItem
          label="Periodo"
          rgOptions={CHART_RANGES}
          selectedOption={chartSeconds}
          onChange={({ data: seconds }) => controller.setChartSeconds(seconds)}
        />
      </PanelSectionRow>
      <PanelSectionRow>
        <BatteryChart points={history} seconds={chartSeconds} />
      </PanelSectionRow>

      {entries.length > 0 && (
        <>
          <SectionLabel>{appid === "default" ? "Fuera de juego" : "Perfiles en este juego"}</SectionLabel>
          {entries.map((entry) => (
            <BatteryRow
              key={entry.profileId}
              entry={entry}
              fullWh={battery.full_wh}
              active={entry.profileId === state.activeProfileId}
            />
          ))}
          <PanelSectionRow>
            <ButtonItem layout="below" onClick={confirmReset}>
              Borrar mediciones de este juego
            </ButtonItem>
          </PanelSectionRow>
        </>
      )}
      <PanelSectionRow>
        <div style={{ ...hint, wordBreak: "break-all" }}>Registro detallado: {summary.logPath}</div>
      </PanelSectionRow>
    </PanelSection>
  );
}

function GameAssignments({ data, mode }: { data: ProfilesData; mode: Mode }) {
  const state = useController();
  const appid = state.gameId || "default";
  if (appid === "default") return null;
  const game = data.games[appid];

  return (
    <PanelSection title="Este juego por modo">
      {MODES.map((target) => (
        <PanelSectionRow key={target}>
          <DropdownItem
            layout="below"
            label={MODE_LABELS[target]}
            icon={MODE_ICONS[target]}
            description={target === mode ? "Modo actual" : undefined}
            rgOptions={[
              { label: `Predeterminado (${profileName(data, data.defaults[target])})`, data: "" },
              ...data.profiles.map((profile) => ({ label: profile.name, data: profile.id })),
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

function Content() {
  const state = useController();
  if (!state.data || !state.mode) {
    return (
      <PanelSection>
        <PanelSectionRow>
          <div style={hint}>Cargando…</div>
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
      <BatterySection data={state.data} />
      <ProfileEditor data={state.data} mode={mode} />
      <PanelSection title="Ajustes">
        <PanelSectionRow>
          <ToggleField
            label="Aplicar automáticamente"
            description="Al cambiar de modo (batería, AC, dock) o de juego."
            checked={state.data.settings.autoApply}
            onChange={(enabled) => controller.setAutoApply(enabled)}
          />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField
            label="Registrar consumo de batería"
            description="Mide el consumo en batería por juego y perfil para compararlos."
            checked={state.data.settings.batteryLog}
            onChange={(enabled) => controller.setBatteryLog(enabled)}
          />
        </PanelSectionRow>
      </PanelSection>
    </>
  );
}

export default definePlugin(() => {
  controller.init();
  return {
    name: "Decky Game Profiles",
    titleView: <div>Game Profiles</div>,
    content: <Content />,
    icon: <FaGamepad />,
    onDismount() {
      controller.dispose();
    },
  };
});
