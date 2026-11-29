import {
  ButtonItem,
  Dropdown,
  Field,
  PanelSection,
  PanelSectionRow,
  SliderField,
  ToggleField,
  TextField,
} from "@decky/ui";
import { definePlugin } from "@decky/api";
import { useEffect, useState, useSyncExternalStore } from "react";
import { FaGamepad } from "react-icons/fa";
import { controller } from "./controller";
import { MODE_LABELS, MODES, type Mode, type Profile, type ProfilesData } from "./types";

const RESOLUTIONS = ["Native", "1280x720", "1280x800", "1600x900", "1920x1080", "2560x1600"];
const multiplicationOptions = [
  { label: "x2", data: 2 },
  { label: "x3", data: 3 },
  { label: "x4", data: 4 },
];

function profileOptions(profiles: Profile[], includeGlobal = false) {
  const options = profiles.map((profile) => ({ label: profile.name, data: profile.id }));
  if (includeGlobal) options.unshift({ label: "Predeterminado global", data: "" });
  return options;
}

function Status({ data, mode }: { data: ProfilesData; mode: string }) {
  const state = useSyncExternalStore(
    (listener) => controller.subscribe(listener),
    () => controller.state,
  );
  return (
    <PanelSection title="Estado">
      <PanelSectionRow>
        <Field label="Modo" childrenLayout="inline">
          {MODE_LABELS[mode as Mode] || mode}
        </Field>
      </PanelSectionRow>
      <PanelSectionRow>
        <Field label="Juego" childrenLayout="inline">
          {state.gameName || "—"}
        </Field>
      </PanelSectionRow>
      <PanelSectionRow>
        <Field label="Perfil activo" childrenLayout="inline">
          {data.profiles.find((profile) => profile.id === state.activeProfileId)?.name || "—"}
        </Field>
      </PanelSectionRow>
      <PanelSectionRow>
        <div style={{ opacity: 0.7, fontSize: 12 }}>{state.lastResult}</div>
      </PanelSectionRow>
    </PanelSection>
  );
}

function QuickSwitch({ data }: { data: ProfilesData }) {
  const state = useSyncExternalStore(
    (listener) => controller.subscribe(listener),
    () => controller.state,
  );
  const currentMode = state.mode?.mode || "battery";
  const available = data.profiles.filter((profile) => profile.modes.includes(currentMode));
  const list = available.length ? available : data.profiles;

  return (
    <PanelSection title="Cambiar perfil">
      <PanelSectionRow>
        <Dropdown
          rgOptions={profileOptions(list)}
          selectedOption={state.activeProfileId}
          onChange={async ({ data: id }) => {
            const appid = state.gameId || "default";
            if (appid !== "default") await controller.assignGame(appid, currentMode, id);
            else await controller.setDefault(currentMode, id);
            controller.requestApply("manual");
          }}
        />
      </PanelSectionRow>
      <PanelSectionRow>
        <ButtonItem layout="below" onClick={() => controller.requestApply("manual")} disabled={state.busy}>
          Aplicar ahora
        </ButtonItem>
      </PanelSectionRow>
      <PanelSectionRow>
        <ButtonItem layout="below" onClick={() => controller.saveCurrentGame()}>
          Guardar configuración de este juego
        </ButtonItem>
      </PanelSectionRow>
    </PanelSection>
  );
}

function ProfileEditor({ data }: { data: ProfilesData }) {
  const state = useSyncExternalStore(
    (listener) => controller.subscribe(listener),
    () => controller.state,
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [tdpDraft, setTdpDraft] = useState<number | null>(null);
  const profile = data.profiles.find((item) => item.id === (editingId || state.activeProfileId)) || data.profiles[0];
  const mode = state.mode?.mode || "battery";

  useEffect(() => {
    setNameDraft(profile?.name || null);
    setTdpDraft(null);
  }, [profile?.id, profile?.name]);

  if (!profile) return null;
  const patch = (values: Partial<Profile>) => controller.updateProfile(profile.id, values);

  return (
    <PanelSection title="Editar perfil">
      <PanelSectionRow>
        <Dropdown
          rgOptions={profileOptions(data.profiles)}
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
            if (nameDraft && nameDraft !== profile.name) patch({ name: nameDraft });
          }}
        />
      </PanelSectionRow>
      <PanelSectionRow>
        <SliderField
          label="TDP (W)"
          min={state.tdpLimits.min}
          max={state.tdpLimits.max}
          step={1}
          value={tdpDraft ?? profile.tdp}
          showValue
          onChange={(tdp) => {
            setTdpDraft(tdp);
            patch({ tdp });
          }}
        />
      </PanelSectionRow>
      <PanelSectionRow>
        <div style={{ opacity: 0.6, fontSize: 11 }}>
          Límites de tu dispositivo: {state.tdpLimits.min}–{state.tdpLimits.max} W. Se guarda por juego en SimpleDeckyTDP.
        </div>
      </PanelSectionRow>
      <PanelSectionRow>
        <Dropdown
          menuLabel="Resolución"
          rgOptions={RESOLUTIONS.map((value) => ({ label: value, data: value }))}
          selectedOption={profile.resolution}
          onChange={({ data: resolution }) => patch({ resolution })}
        />
      </PanelSectionRow>
      <PanelSectionRow>
        <div style={{ opacity: 0.6, fontSize: 11 }}>
          Resolución máxima de Steam: es global y Steam solo la aplica al lanzar el juego.
        </div>
      </PanelSectionRow>
      <PanelSectionRow>
        <ToggleField label="FSR de Steam" checked={profile.fsr.enabled} onChange={(enabled) => patch({ fsr: { ...profile.fsr, enabled } })} />
      </PanelSectionRow>
      <PanelSectionRow>
        <SliderField
          label="Nitidez FSR"
          min={0}
          max={5}
          step={1}
          value={profile.fsr.sharpness}
          disabled={!profile.fsr.enabled}
          showValue
          onChange={(sharpness) => patch({ fsr: { ...profile.fsr, sharpness } })}
        />
      </PanelSectionRow>
      <PanelSectionRow>
        <div style={{ opacity: 0.6, fontSize: 11 }}>
          El filtro FSR es global de la sesión y solo se aplica en perfiles que definen TDP.
        </div>
      </PanelSectionRow>
      <PanelSectionRow>
        <ToggleField label="Lossless Scaling (LSFG)" checked={profile.lsfg.enabled} onChange={(enabled) => patch({ lsfg: { ...profile.lsfg, enabled } })} />
      </PanelSectionRow>
      <PanelSectionRow>
        <Dropdown
          menuLabel="Multiplicador LSFG"
          rgOptions={multiplicationOptions}
          selectedOption={profile.lsfg.multiplier}
          disabled={!profile.lsfg.enabled}
          onChange={({ data: multiplier }) => patch({ lsfg: { ...profile.lsfg, multiplier } })}
        />
      </PanelSectionRow>
      <PanelSectionRow>
        <SliderField
          label="Flow scale"
          min={0.25}
          max={1}
          step={0.05}
          value={profile.lsfg.flowScale}
          disabled={!profile.lsfg.enabled}
          showValue
          onChange={(flowScale) => patch({ lsfg: { ...profile.lsfg, flowScale } })}
        />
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
        <ButtonItem layout="below" onClick={() => controller.deleteProfile(profile.id)} disabled={data.profiles.length <= 1}>
          Eliminar perfil
        </ButtonItem>
      </PanelSectionRow>
    </PanelSection>
  );
}

function GameAssignments({ data }: { data: ProfilesData }) {
  const state = useSyncExternalStore(
    (listener) => controller.subscribe(listener),
    () => controller.state,
  );
  const appid = state.gameId || "default";
  if (appid === "default") {
    return (
      <PanelSection title="Perfiles por juego">
        <PanelSectionRow>
          <div style={{ opacity: 0.7 }}>Inicia un juego para asignarle perfiles por modo.</div>
        </PanelSectionRow>
      </PanelSection>
    );
  }
  const game = data.games[appid];
  return (
    <PanelSection title={`Perfiles de ${game?.name || state.gameName || appid}`}>
      {MODES.map((mode) => (
        <PanelSectionRow key={mode}>
          <Dropdown
            menuLabel={MODE_LABELS[mode]}
            rgOptions={profileOptions(data.profiles, true)}
            selectedOption={game?.byMode?.[mode] || ""}
            onChange={({ data: id }) => controller.assignGame(appid, mode, id || null)}
          />
        </PanelSectionRow>
      ))}
    </PanelSection>
  );
}

function Content() {
  const state = useSyncExternalStore(
    (listener) => controller.subscribe(listener),
    () => controller.state,
  );
  if (!state.data || !state.mode) {
    return <PanelSection title="Game Profiles"><div>Cargando…</div></PanelSection>;
  }

  return (
    <>
      <Status data={state.data} mode={state.mode.mode} />
      <QuickSwitch data={state.data} />
      <ProfileEditor data={state.data} />
      <GameAssignments data={state.data} />
      <PanelSection title="Ajustes">
        <PanelSectionRow>
          <ToggleField
            label="Aplicar automáticamente"
            checked={state.data.settings.autoApply}
            onChange={(enabled) => controller.setAutoApply(enabled)}
          />
        </PanelSectionRow>
        <PanelSectionRow>
          <div style={{ opacity: 0.6, fontSize: 11 }}>
            Resolución máxima de Steam: global (se aplica al lanzar el juego).
          </div>
        </PanelSectionRow>
      </PanelSection>
    </>
  );
}

export default definePlugin(() => {
  console.log("Game Profiles initializing");
  controller.init();
  return {
    name: "Decky Game Profiles",
    titleView: <>Game Profiles</>,
    content: <Content />,
    icon: <FaGamepad />,
    onDismount() {
      controller.dispose();
    },
  };
});
