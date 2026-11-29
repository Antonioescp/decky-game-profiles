/**
 * UI translations. Spanish is the source language: every text is written in
 * Spanish at its call site and `t()` looks it up here for other languages,
 * falling back to the Spanish text when a translation is missing.
 *
 * Placeholders are written {name} and filled from `vars`.
 */

export type Language = "es" | "en";

export const LANGUAGES: { value: Language; label: string }[] = [
  { value: "es", label: "Español" },
  { value: "en", label: "English" },
];

let current: Language = "es";

export function setLanguage(language: Language) {
  current = language;
}

export function getLanguage(): Language {
  return current;
}

/** Steam's UI language mapped to a supported one: Spanish variants -> es, anything else -> en. */
export function systemLanguage(): Language {
  let locale = "";
  try {
    locale = (window as any).LocalizationManager?.m_rgLocalesToUse?.[0] || navigator.language || "";
  } catch {
    locale = "";
  }
  return String(locale).toLowerCase().startsWith("es") ? "es" : "en";
}

export function t(text: string, vars?: Record<string, string | number | null | undefined>): string {
  const translated = current === "es" ? text : (EN[text] ?? text);
  if (!vars) return translated;
  return translated.replace(/\{(\w+)\}/g, (match, key) => (key in vars ? String(vars[key] ?? "") : match));
}

/**
 * Names of the profiles the backend ships with. A profile still carrying one
 * of these names is renamed when the language changes; a renamed one is kept.
 */
export const DEFAULT_PROFILE_NAMES: Record<string, Record<Language, string>> = {
  "battery-endurance": { es: "Batería · Duración", en: "Battery · Endurance" },
  "battery-performance": { es: "Batería · Rendimiento", en: "Battery · Performance" },
  "ac-performance": { es: "Conectado · Rendimiento", en: "Plugged in · Performance" },
  "docked-1080p": { es: "Dock · 1080p", en: "Dock · 1080p" },
};

const EN: Record<string, string> = {
  // Modes
  Batería: "Battery",
  "Enchufado (AC)": "Plugged in (AC)",
  "Dock (HDMI/DP)": "Dock (HDMI/DP)",

  // Status
  "Sin juego en ejecución": "No game running",
  Escritorio: "Desktop",
  "Perfil activo:": "Active profile:",
  "aplicando…": "applying…",
  "Sin aplicar todavía": "Not applied yet",
  "No hay perfiles configurados": "No profiles configured",
  "aplicación automática desactivada": "automatic apply turned off",
  "Error al aplicar: {error}": "Could not apply: {error}",
  "Error al cargar: {error}": "Could not load: {error}",
  "LSFG listo: lsfg-vk, Lossless.dll y la opción de lanzamiento están configurados.":
    "LSFG ready: lsfg-vk, Lossless.dll and the launch option are set up.",
  "LSFG no funcionará: {problem}": "LSFG will not work: {problem}",
  "Añadir ~/lsfg a las opciones de lanzamiento": "Add ~/lsfg to the launch options",
  "{names} no es compatible: esa parte de los perfiles no se aplica. Detalles en Ajustes → Compatibilidad.":
    "{names} is not compatible: that part of the profiles is not applied. Details in Settings → Compatibility.",
  "{names} no son compatibles: esa parte de los perfiles no se aplica. Detalles en Ajustes → Compatibilidad.":
    "{names} are not compatible: that part of the profiles is not applied. Details in Settings → Compatibility.",

  // Apply notes and toasts
  "FSR sin cambios (perfil sin TDP)": "FSR unchanged (profile without TDP)",
  "{tdp} W está fuera del rango que acepta el firmware ({min}–{max} W): SimpleDeckyTDP aplicará el valor permitido más cercano.":
    "{tdp} W is outside the range the firmware accepts ({min}–{max} W): SimpleDeckyTDP will apply the closest allowed value.",
  "SimpleDeckyTDP fuerza el máximo en AC": "SimpleDeckyTDP forces the maximum on AC",
  avanzado: "advanced",
  "SimpleDeckyTDP no responde": "SimpleDeckyTDP is not responding",
  "SimpleDeckyTDP no guardó el TDP": "SimpleDeckyTDP did not keep the TDP",
  "SimpleDeckyTDP {error} falló": "SimpleDeckyTDP {error} failed",
  "{label} omitido: {name} no compatible": "{label} skipped: {name} not compatible",
  "no se pudo guardar": "could not save",
  "decky-lsfg-vk no responde": "decky-lsfg-vk is not responding",
  "decky-lsfg-vk no está instalado o no responde.": "decky-lsfg-vk is not installed or not responding.",
  "lsfg-vk no está instalado. Instálalo desde el plugin Decky LSFG-VK.":
    "lsfg-vk is not installed. Install it from the Decky LSFG-VK plugin.",
  "No se encuentra Lossless.dll. Instala Lossless Scaling desde Steam.":
    "Lossless.dll not found. Install Lossless Scaling from Steam.",
  "Este juego no tiene ~/lsfg %command% en sus opciones de lanzamiento.":
    "This game does not have ~/lsfg %command% in its launch options.",
  "No se pudieron leer las opciones de lanzamiento": "Could not read the launch options",
  "No se pudieron guardar las opciones de lanzamiento": "Could not save the launch options",
  "Opción añadida. Reinicia el juego para activar LSFG.": "Option added. Restart the game to enable LSFG.",
  "Reinicia {game} para aplicar {what}.": "Restart {game} to apply {what}.",
  "el juego": "the game",
  "la resolución": "the resolution",
  "el límite de FPS": "the FPS limit",
  "Es el único perfil global disponible en {mode}: crea o habilita otro antes de quitarlo.":
    "It is the only global profile available in {mode}: create or enable another before removing it.",
  "Es el único perfil global: crea otro antes de hacerlo exclusivo.":
    "It is the only global profile: create another before making it exclusive.",

  // Profile switch
  Perfil: "Profile",
  "Predeterminado ({name})": "Default ({name})",
  "Para este juego en {mode}": "For this game in {mode}",
  "Predeterminado en {mode}": "Default in {mode}",
  "Asignado a este juego. Se recuerda la próxima vez.": "Assigned to this game. Remembered next time.",
  "Usa el predeterminado del modo. Elige uno para fijarlo a este juego.":
    "Uses the mode's default. Pick one to pin it to this game.",
  "Se usa en juegos sin perfil propio para este modo.": "Used by games without their own profile for this mode.",
  "Aplicando…": "Applying…",
  "Aplicar ahora": "Apply now",
  "Este juego por modo": "This game per mode",
  "Modo actual": "Current mode",

  // Profile editor
  "Editar perfil": "Edit profile",
  "Activo ahora: los cambios se aplican al momento.": "Active now: changes apply immediately.",
  activo: "active",
  "solo este juego": "this game only",
  "Solo para {game}": "Only for {game}",
  "sin asignar": "not assigned",
  "Predeterminado de {modes}": "Default for {modes}",
  "1 juego": "1 game",
  "{n} juegos": "{n} games",
  "En uso: {parts}": "In use: {parts}",
  "Sin usar todavía": "Not used yet",
  Reinicio: "Restart",
  "Las opciones con": "Options marked",
  "solo se aplican al lanzar el juego.": "only apply when the game launches.",
  Nombre: "Name",
  Ámbito: "Scope",
  "Solo aparece en este juego y no puede ser predeterminado de un modo.":
    "Only shows up in this game and cannot be a mode's default.",
  "Global: se puede usar en cualquier juego y como predeterminado.":
    "Global: can be used in any game and as a default.",
  "Global · todos los juegos": "Global · all games",
  "Solo {game}": "Only {game}",
  "Global. Para hacerlo exclusivo de un juego, edítalo con ese juego abierto.":
    "Global. To make it exclusive to a game, edit it with that game running.",
  Rendimiento: "Performance",
  "Rango configurado en SimpleDeckyTDP: {min}–{max} W.": "Range set in SimpleDeckyTDP: {min}–{max} W.",
  "Este perfil también ajusta GPU/CPU de SimpleDeckyTDP (se edita en modo experto).":
    "This profile also sets SimpleDeckyTDP GPU/CPU options (edited in expert mode).",
  Pantalla: "Display",
  Resolución: "Resolution",
  Nativa: "Native",
  "Resolución máxima de Steam. Se aplica al lanzar el juego.":
    "Steam's maximum game resolution. Applied when the game launches.",
  "Filtro FSR": "FSR filter",
  "Recupera nitidez al jugar por debajo de la resolución nativa.":
    "Restores sharpness when playing below native resolution.",
  "Nitidez FSR": "FSR sharpness",
  "0 = máxima nitidez, 5 = más suave.": "0 = sharpest, 5 = softest.",
  "Requiere ~/lsfg %command% en las opciones de lanzamiento del juego.":
    "Requires ~/lsfg %command% in the game's launch options.",
  Multiplicador: "Multiplier",
  "Más bajo = menos coste de GPU, menos precisión.": "Lower = less GPU cost, less accuracy.",
  "Modo rendimiento": "Performance mode",
  "Modelo más ligero: menos coste de GPU, algo menos de calidad.":
    "Lighter model: less GPU cost, slightly lower quality.",
  "Límite de FPS base": "Base FPS limit",
  "Antes del multiplicador. Solo juegos DirectX; se aplica al lanzar el juego.":
    "Before the multiplier. DirectX games only; applied when the game launches.",
  "Disponible en": "Available in",
  "Solo se puede asignar en estos modos. Al quitar un modo se borran sus asignaciones en él.":
    "Can only be assigned in these modes. Removing a mode clears its assignments there.",
  Gestionar: "Manage",
  "Duplicar perfil": "Duplicate profile",
  "Nuevo perfil global para {mode}": "New global profile for {mode}",
  "Copia del perfil que usa ahora, asignado a este juego en el modo actual.":
    "A copy of the profile it uses now, assigned to this game in the current mode.",
  "Nuevo perfil solo para este juego": "New profile for this game only",
  "Eliminar perfil": "Delete profile",
  'Eliminar "{name}"': 'Delete "{name}"',
  "Los juegos y modos que lo usaban pasarán a su perfil predeterminado. No se puede deshacer.":
    "Games and modes that used it will switch to their default profile. This cannot be undone.",
  Eliminar: "Delete",
  Cancelar: "Cancel",
  copia: "copy",
  "Nuevo perfil {mode}": "New {mode} profile",

  // SimpleDeckyTDP options
  "SimpleDeckyTDP no responde: no se pueden leer sus opciones avanzadas.":
    "SimpleDeckyTDP is not responding: its advanced options cannot be read.",
  "Rango del dispositivo: {min}–{max} MHz.": "Device range: {min}–{max} MHz.",
  "Sin cambiar": "Unchanged",
  "Batería (mínima)": "Battery (minimum)",
  Equilibrado: "Balanced",
  "Rendimiento (máxima)": "Performance (maximum)",
  "Frecuencia fija": "Fixed frequency",
  Rango: "Range",
  "Sin límite": "No limit",
  Activado: "On",
  Desactivado: "Off",
  "Frecuencia GPU": "GPU frequency",
  "GPU mínima": "Minimum GPU",
  "GPU máxima": "Maximum GPU",
  "Desactivarlo deja la mitad de hilos: ahorra en juegos poco exigentes.":
    "Turning it off halves the threads: saves power in light games.",
  "Preferencia de energía (EPP)": "Energy preference (EPP)",
  Ahorro: "Power saving",
  "Equilibrado (ahorro)": "Balanced (power)",
  "Equilibrado (rendimiento)": "Balanced (performance)",
  "Governor de CPU": "CPU governor",
  "Ahorro (powersave)": "Power saving (powersave)",

  // System power
  "Consumo del sistema": "System power",
  "No se encontró ningún sensor de consumo.": "No power sensor found.",
  "Leyendo consumo…": "Reading power…",
  Consumo: "Power",
  "solo APU": "APU only",
  sistema: "system",
  Restante: "Remaining",
  Carga: "Charge",
  "Con cargador solo se puede medir el APU (CPU + GPU); pantalla y resto no se incluyen.":
    "On the charger only the APU (CPU + GPU) can be measured; screen and the rest are not included.",
  "Con cargador y sin sensor del APU: no se puede medir el consumo.":
    "On the charger and without an APU sensor: power cannot be measured.",
  "Sesión con {profile}: {watts} W de media en {time}": "Session with {profile}: {watts} W average over {time}",
  "Midiendo… (una muestra cada 10 s)": "Measuring… (one sample every 10 s)",
  Historial: "History",
  "Comparar perfiles · batería": "Compare profiles · battery",
  "Comparar perfiles · cargador (APU)": "Compare profiles · charger (APU)",
  "Juega al menos un minuto con cargador con un perfil para verlo aquí.":
    "Play at least a minute on the charger with a profile to see it here.",
  "Juega al menos un minuto en batería con un perfil para verlo aquí.":
    "Play at least a minute on battery with a profile to see it here.",
  "≈ {time} con carga completa": "≈ {time} on a full charge",
  "{time} medidos": "{time} measured",
  "pocos datos": "little data",
  "Registro CSV:": "CSV log:",
  "Borrar mediciones de este juego": "Clear this game's measurements",
  "Borrar mediciones": "Clear measurements",
  "Se borrarán las mediciones de consumo de {where}. El CSV no se modifica.":
    "The power measurements for {where} will be cleared. The CSV is not changed.",
  Borrar: "Clear",
  "fuera de juego": "outside games",
  "Batería (%)": "Battery (%)",
  "Consumo (W)": "Power (W)",
  "Batería (sistema)": "Battery (system)",
  "Cargador (solo APU)": "Charger (APU only)",
  "hace {time}": "{time} ago",
  ahora: "now",
  "Aún no hay suficientes muestras para el gráfico.": "Not enough samples for the chart yet.",

  // Settings
  Ajustes: "Settings",
  Idioma: "Language",
  "Modo experto": "Expert mode",
  "Opciones avanzadas de SimpleDeckyTDP y LSFG.": "Advanced SimpleDeckyTDP and LSFG options.",
  "Aplicar automáticamente": "Apply automatically",
  "Al cambiar de modo (batería, AC, dock) o de juego.": "When the mode (battery, AC, dock) or the game changes.",
  "Registrar consumo": "Log power",
  "Mide el consumo por juego y perfil, en batería y con cargador, para compararlos.":
    "Measures power per game and profile, on battery and on the charger, to compare them.",
  "Cargando…": "Loading…",

  // Compatibility
  Compatibilidad: "Compatibility",
  "Comprobando…": "Checking…",
  "Volver a comprobar": "Check again",
  Compatible: "Compatible",
  "No probada": "Untested",
  Incompatible: "Incompatible",
  "No disponible": "Not available",
  "No instalado: esta parte de los perfiles no tendrá efecto.":
    "Not installed: this part of the profiles will have no effect.",
  "Instalado pero no responde.": "Installed but not responding.",
  "API inesperada: {probe}": "Unexpected API: {probe}",
  "Versión desconocida; probado con {tested}.": "Unknown version; tested with {tested}.",
  "Versión {version} demasiado antigua: {reason} Actualiza a {min} o superior.":
    "Version {version} is too old: {reason} Update to {min} or later.",
  "Versión más nueva que las soportadas (probado con {tested}). Debería funcionar; si algo falla, avísalo.":
    "Newer than the supported versions (tested with {tested}). It should work; report it if something fails.",
  "Compatible (probado con {tested}).": "Compatible (tested with {tested}).",
  "necesita Decky Loader 3 (API v2 y router de websocket).": "needs Decky Loader 3 (API v2 and websocket router).",
  "no tiene persist_tdp ni perfiles AC.": "has no persist_tdp nor AC profiles.",
  "usa la API anterior a los perfiles con nombre (0.12).": "uses the API from before named profiles (0.12).",
  "loader/get_plugins falló ({error})": "loader/get_plugins failed ({error})",
  "falta window.DeckyBackend": "window.DeckyBackend is missing",
  "get_settings no devuelve ajustes": "get_settings returns no settings",
  "tdpProfiles tiene otro formato": "tdpProfiles has a different format",
  "sin perfiles con nombre (get_profiles)": "no named profiles (get_profiles)",
  "get_lsfg_config sin multiplier / flow_scale": "get_lsfg_config without multiplier / flow_scale",

  // Shared profiles
  apagado: "off",
  "Sin juego concreto": "No specific game",
  "Probado en": "Tested on",
  Desconocido: "Unknown",
  "Igual que el tuyo": "Same as yours",
  "Otro dispositivo": "Another device",
  "Consumo medio": "Average draw",
  "Duración total": "Total runtime",
  "con carga completa ({wh} Wh)": "on a full charge ({wh} Wh)",
  "Queda ahora": "Left now",
  "Duración: aún sin mediciones con batería de este perfil en este juego.":
    "Runtime: no battery measurements of this profile in this game yet.",
  "al desconectar, con {capacity} %": "once unplugged, at {capacity} %",
  "{time} en total": "{time} in total",
  "quedan {time}": "{time} left",
  "con tu {capacity} % actual": "with your current {capacity} %",
  "Sin mediciones con batería": "No battery measurements",
  "Código copiado": "Code copied",
  "No se pudo copiar el código": "Could not copy the code",
  "Compartir perfil": "Share profile",
  "Nota (opcional)": "Note (optional)",
  "Por ejemplo: con qué ajustes gráficos lo probaste.": "For example: which graphics settings you tested it with.",
  Código: "Code",
  "Quien lo reciba puede pegarlo en Perfiles compartidos. No incluye datos personales.":
    "Whoever gets it can paste it in Shared profiles. It contains no personal data.",
  "Guardado en {path}": "Saved to {path}",
  "Copiar código": "Copy code",
  "Guardar archivo": "Save file",
  "Preparando…": "Preparing…",
  "Se probó en otro dispositivo: el consumo y el rendimiento pueden ser distintos.":
    "Tested on another device: power draw and performance may differ.",
  "Usa LSFG: el juego necesita ~/lsfg %command% en sus opciones de lanzamiento.":
    "Uses LSFG: the game needs ~/lsfg %command% in its launch options.",
  '"{name}" importado': '"{name}" imported',
  "Importar perfil": "Import profile",
  "Usar en {game}": "Use in {game}",
  "Lo asigna a ese juego en: {modes}.": "Assigns it to that game in: {modes}.",
  Importar: "Import",
  "No se pudo leer el portapapeles: pega el código en el campo.":
    "Could not read the clipboard: paste the code in the field.",
  "Perfiles compartidos": "Shared profiles",
  "Importar código": "Import code",
  "Empieza por GP1.": "Starts with GP1.",
  "Ver perfil": "View profile",
  "Pegar del portapapeles": "Paste from clipboard",
  Archivos: "Files",
  "No hay perfiles en {dir}. Copia ahí archivos .json compartidos.":
    "No profiles in {dir}. Copy shared .json files there.",
  "Actualizar lista": "Refresh list",
  "Código o archivo con sus ajustes, el dispositivo y el consumo medido.":
    "A code or file with its settings, the device and the measured power draw.",
  "Publicar en el catálogo": "Publish to the catalog",
  "Sin conexión: copia guardada de hace {time}.": "Offline: saved copy from {time} ago.",
  "Catálogo comunitario": "Community catalog",
  "Todos los juegos": "All games",
  "Perfiles para {game}": "Profiles for {game}",
  "Todavía no hay perfiles para este juego. ¡Comparte el tuyo!": "No profiles for this game yet. Share yours!",
  "1 perfil": "1 profile",
  "{count} perfiles": "{count} profiles",
  "El catálogo está vacío por ahora.": "The catalog is empty for now.",
  "Actualizar catálogo": "Refresh catalog",
  "Para el catálogo comunitario hace falta una cuenta de GitHub; se revisa antes de publicarse.":
    "The community catalog needs a GitHub account; submissions are reviewed before they go live.",
  "Para publicarlo en el catálogo, compártelo con el juego abierto.":
    "To publish it to the catalog, share it with the game running.",
  // Backend messages (share.py, main.py)
  "No es un perfil compartido.": "This is not a shared profile.",
  "Perfil creado con una versión más nueva del plugin: actualízalo para importarlo.":
    "Profile made with a newer version of the plugin: update it to import this one.",
  "El perfil compartido no tiene ajustes.": "The shared profile has no settings.",
  "El código es demasiado largo.": "The code is too long.",
  "No se encontró un código de perfil (empieza por GP1.).": "No profile code found (it starts with GP1.).",
  "El código está incompleto o dañado.": "The code is incomplete or damaged.",
  "El archivo es demasiado grande.": "The file is too large.",
  "El archivo no es JSON válido.": "The file is not valid JSON.",
  "No se pudo leer el archivo.": "Could not read the file.",
  "El perfil ya no existe.": "The profile no longer exists.",
  "No se pudo guardar el archivo.": "Could not save the file.",
  "El catálogo es demasiado grande.": "The catalog is too large.",
  "El catálogo no es JSON válido.": "The catalog is not valid JSON.",
  "El catálogo no tiene el formato esperado.": "The catalog does not have the expected format.",
  "El catálogo usa un formato más nuevo: actualiza el plugin.": "The catalog uses a newer format: update the plugin.",
  "Juego no válido.": "Invalid game.",
  "Sin conexión y sin copia guardada del catálogo.": "Offline and no saved copy of the catalog.",
};
