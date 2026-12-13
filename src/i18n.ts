/**
 * UI translations. English is the source language: every text is written in
 * English at its call site and `t()` looks it up here for other languages,
 * falling back to the English text when a translation is missing.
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
  const translated = current === "en" ? text : (ES[text] ?? text);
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

const ES: Record<string, string> = {
  // Modes
  Battery: "Batería",
  "Plugged in (AC)": "Enchufado (AC)",
  "Dock (HDMI/DP)": "Dock (HDMI/DP)",

  // Status
  "No game running": "Sin juego en ejecución",
  Desktop: "Escritorio",
  "Active profile:": "Perfil activo:",
  "applying…": "aplicando…",
  "Not applied yet": "Sin aplicar todavía",
  "No profiles configured": "No hay perfiles configurados",
  "automatic apply turned off": "aplicación automática desactivada",
  "Could not apply: {error}": "Error al aplicar: {error}",
  "Could not load: {error}": "Error al cargar: {error}",
  "LSFG ready: lsfg-vk, Lossless.dll and the launch option are set up.":
    "LSFG listo: lsfg-vk, Lossless.dll y la opción de lanzamiento están configurados.",
  "LSFG will not work: {problem}": "LSFG no funcionará: {problem}",
  "Add ~/lsfg to the launch options": "Añadir ~/lsfg a las opciones de lanzamiento",
  "Remove ~/lsfg from the launch options": "Quitar ~/lsfg de las opciones de lanzamiento",
  "{names} is not compatible: that part of the profiles is not applied. Details in Settings → Compatibility.":
    "{names} no es compatible: esa parte de los perfiles no se aplica. Detalles en Ajustes → Compatibilidad.",
  "{names} are not compatible: that part of the profiles is not applied. Details in Settings → Compatibility.":
    "{names} no son compatibles: esa parte de los perfiles no se aplica. Detalles en Ajustes → Compatibilidad.",

  // Browsing (focused game page)
  "Not launched yet: set up its profile before playing.":
    "Aún no se ha iniciado: prepara su perfil antes de jugar.",
  "Assigned to this game. Takes effect when it launches.":
    "Asignado a este juego. Se aplica al lanzarlo.",
  "LSFG ready for this game: the launch option is set up.":
    "LSFG listo para este juego: la opción de lanzamiento está configurada.",

  // Apply notes and toasts
  "FSR unchanged (profile without TDP)": "FSR sin cambios (perfil sin TDP)",
  "{tdp} W is outside the range the firmware accepts ({min}–{max} W): SimpleDeckyTDP will apply the closest allowed value.":
    "{tdp} W está fuera del rango que acepta el firmware ({min}–{max} W): SimpleDeckyTDP aplicará el valor permitido más cercano.",
  "SimpleDeckyTDP forces the maximum on AC": "SimpleDeckyTDP fuerza el máximo en AC",
  advanced: "avanzado",
  "SimpleDeckyTDP is not responding": "SimpleDeckyTDP no responde",
  "SimpleDeckyTDP did not keep the TDP": "SimpleDeckyTDP no guardó el TDP",
  "SimpleDeckyTDP {error} failed": "SimpleDeckyTDP {error} falló",
  "{label} skipped: {name} not compatible": "{label} omitido: {name} no compatible",
  "could not save": "no se pudo guardar",
  "decky-lsfg-vk is not responding": "decky-lsfg-vk no responde",
  "decky-lsfg-vk is not installed or not responding.": "decky-lsfg-vk no está instalado o no responde.",
  "lsfg-vk is not installed. Install it from the Decky LSFG-VK plugin.":
    "lsfg-vk no está instalado. Instálalo desde el plugin Decky LSFG-VK.",
  "Lossless.dll not found. Install Lossless Scaling from Steam.":
    "No se encuentra Lossless.dll. Instala Lossless Scaling desde Steam.",
  "This game does not have ~/lsfg %command% in its launch options.":
    "Este juego no tiene ~/lsfg %command% en sus opciones de lanzamiento.",
  "Could not read the launch options": "No se pudieron leer las opciones de lanzamiento",
  "Could not save the launch options": "No se pudieron guardar las opciones de lanzamiento",
  "Option added. Restart the game to enable LSFG.": "Opción añadida. Reinicia el juego para activar LSFG.",
  "Option removed. Restart the game to disable LSFG.": "Opción eliminada. Reinicia el juego para desactivar LSFG.",
  "Restart {game} to apply {what}.": "Reinicia {game} para aplicar {what}.",
  "the game": "el juego",
  "the resolution": "la resolución",
  "the FPS limit": "el límite de FPS",
  "It is the only global profile available in {mode}: create or enable another before removing it.":
    "Es el único perfil global disponible en {mode}: crea o habilita otro antes de quitarlo.",
  "It is the only global profile: create another before making it exclusive.":
    "Es el único perfil global: crea otro antes de hacerlo exclusivo.",

  // Profile switch
  "Default ({name})": "Predeterminado ({name})",
  "For this game in {mode}": "Para este juego en {mode}",
  "Default in {mode}": "Predeterminado en {mode}",
  "Assigned to this game. Remembered next time.": "Asignado a este juego. Se recuerda la próxima vez.",
  "Uses the mode's default. Pick one to pin it to this game.":
    "Usa el predeterminado del modo. Elige uno para fijarlo a este juego.",
  "Used by games without their own profile for this mode.": "Se usa en juegos sin perfil propio para este modo.",
  "Applying…": "Aplicando…",
  "Apply now": "Aplicar ahora",
  "Current mode": "Modo actual",

  // Profile editor
  "this game only": "solo este juego",
  "Only for {game}": "Solo para {game}",
  "not assigned": "sin asignar",
  "Default for {modes}": "Predeterminado de {modes}",
  "1 game": "1 juego",
  "{n} games": "{n} juegos",
  "In use: {parts}": "En uso: {parts}",
  "Not used yet": "Sin usar todavía",
  Restart: "Reinicio",
  Name: "Nombre",
  Scope: "Ámbito",
  "Global: can be used in any game and as a default.":
    "Global: se puede usar en cualquier juego y como predeterminado.",
  "Global. To make it exclusive to a game, edit it with that game running.":
    "Global. Para hacerlo exclusivo de un juego, edítalo con ese juego abierto.",
  Performance: "Rendimiento",
  "Range set in SimpleDeckyTDP: {min}–{max} W.": "Rango configurado en SimpleDeckyTDP: {min}–{max} W.",
  "This profile also sets SimpleDeckyTDP GPU/CPU options (edited in expert mode).":
    "Este perfil también ajusta GPU/CPU de SimpleDeckyTDP (se edita en modo experto).",
  Display: "Pantalla",
  Resolution: "Resolución",
  Native: "Nativa",
  "Steam's maximum game resolution. Applied when the game launches.":
    "Resolución máxima de Steam. Se aplica al lanzar el juego.",
  "FSR filter": "Filtro FSR",
  "Restores sharpness when playing below native resolution.":
    "Recupera nitidez al jugar por debajo de la resolución nativa.",
  "FSR sharpness": "Nitidez FSR",
  "0 = sharpest, 5 = softest.": "0 = máxima nitidez, 5 = más suave.",
  "Requires ~/lsfg %command% in the game's launch options.":
    "Requiere ~/lsfg %command% en las opciones de lanzamiento del juego.",
  Multiplier: "Multiplicador",
  "Lower = less GPU cost, less accuracy.": "Más bajo = menos coste de GPU, menos precisión.",
  "Performance mode": "Modo rendimiento",
  "Lighter model: less GPU cost, slightly lower quality.":
    "Modelo más ligero: menos coste de GPU, algo menos de calidad.",
  "Base FPS limit": "Límite de FPS base",
  "Before the multiplier. DirectX games only; applied when the game launches.":
    "Antes del multiplicador. Solo juegos DirectX; se aplica al lanzar el juego.",
  Manage: "Gestionar",
  "Duplicate profile": "Duplicar perfil",
  "New global profile for {mode}": "Nuevo perfil global para {mode}",
  "A copy of the profile it uses now, assigned to this game in the current mode.":
    "Copia del perfil que usa ahora, asignado a este juego en el modo actual.",
  "New profile for this game only": "Nuevo perfil solo para este juego",
  "Delete profile": "Eliminar perfil",
  "Delete \"{name}\"": "Eliminar \"{name}\"",
  "Games and modes that used it will switch to their default profile. This cannot be undone.":
    "Los juegos y modos que lo usaban pasarán a su perfil predeterminado. No se puede deshacer.",
  Delete: "Eliminar",
  Cancel: "Cancelar",
  copy: "copia",
  "New {mode} profile": "Nuevo perfil {mode}",

  // SimpleDeckyTDP options
  "SimpleDeckyTDP is not responding: its advanced options cannot be read.":
    "SimpleDeckyTDP no responde: no se pueden leer sus opciones avanzadas.",
  "Device range: {min}–{max} MHz.": "Rango del dispositivo: {min}–{max} MHz.",
  Unchanged: "Sin cambiar",
  "Battery (minimum)": "Batería (mínima)",
  Balanced: "Equilibrado",
  "Performance (maximum)": "Rendimiento (máxima)",
  "Fixed frequency": "Frecuencia fija",
  Range: "Rango",
  "No limit": "Sin límite",
  On: "Activado",
  Off: "Desactivado",
  "GPU frequency": "Frecuencia GPU",
  "Minimum GPU": "GPU mínima",
  "Maximum GPU": "GPU máxima",
  "Turning it off halves the threads: saves power in light games.":
    "Desactivarlo deja la mitad de hilos: ahorra en juegos poco exigentes.",
  "Energy preference (EPP)": "Preferencia de energía (EPP)",
  "Power saving": "Ahorro",
  "Balanced (power)": "Equilibrado (ahorro)",
  "Balanced (performance)": "Equilibrado (rendimiento)",
  "CPU governor": "Governor de CPU",
  "Power saving (powersave)": "Ahorro (powersave)",

  // System power
  "No power sensor found.": "No se encontró ningún sensor de consumo.",
  "Reading power…": "Leyendo consumo…",
  Power: "Consumo",
  "APU only": "solo APU",
  system: "sistema",
  Remaining: "Restante",
  Charge: "Carga",
  "On the charger only the APU (CPU + GPU) can be measured; screen and the rest are not included.":
    "Con cargador solo se puede medir el APU (CPU + GPU); pantalla y resto no se incluyen.",
  "On the charger and without an APU sensor: power cannot be measured.":
    "Con cargador y sin sensor del APU: no se puede medir el consumo.",
  "Session with {profile}: {watts} W average over {time}": "Sesión con {profile}: {watts} W de media en {time}",
  "Measuring… (one sample every 10 s)": "Midiendo… (una muestra cada 10 s)",
  History: "Historial",
  "Compare profiles · battery": "Comparar perfiles · batería",
  "Compare profiles · charger (APU)": "Comparar perfiles · cargador (APU)",
  "Play at least a minute on the charger with a profile to see it here.":
    "Juega al menos un minuto con cargador con un perfil para verlo aquí.",
  "Play at least a minute on battery with a profile to see it here.":
    "Juega al menos un minuto en batería con un perfil para verlo aquí.",
  "≈ {time} on a full charge": "≈ {time} con carga completa",
  "{time} measured": "{time} medidos",
  "little data": "pocos datos",
  "CSV log:": "Registro CSV:",
  "Clear this game's measurements": "Borrar mediciones de este juego",
  "Clear measurements": "Borrar mediciones",
  Clear: "Borrar",
  "outside games": "fuera de juego",
  "Battery (%)": "Batería (%)",
  "Power (W)": "Consumo (W)",
  "Battery (system)": "Batería (sistema)",
  "Charger (APU only)": "Cargador (solo APU)",
  "{time} ago": "hace {time}",
  now: "ahora",
  "Not enough samples for the chart yet.": "Aún no hay suficientes muestras para el gráfico.",

  // Settings
  Settings: "Ajustes",
  Language: "Idioma",
  "Expert mode": "Modo experto",
  "Apply automatically": "Aplicar automáticamente",
  "When the mode (battery, AC, dock) or the game changes.": "Al cambiar de modo (batería, AC, dock) o de juego.",
  "Loading…": "Cargando…",

  // Compatibility
  Compatibility: "Compatibilidad",
  "Checking…": "Comprobando…",
  "Check again": "Volver a comprobar",
  Compatible: "Compatible",
  Untested: "No probada",
  Incompatible: "Incompatible",
  "Not available": "No disponible",
  "Not installed: this part of the profiles will have no effect.":
    "No instalado: esta parte de los perfiles no tendrá efecto.",
  "Installed but not responding.": "Instalado pero no responde.",
  "Unexpected API: {probe}": "API inesperada: {probe}",
  "Unknown version; tested with {tested}.": "Versión desconocida; probado con {tested}.",
  "Version {version} is too old: {reason} Update to {min} or later.":
    "Versión {version} demasiado antigua: {reason} Actualiza a {min} o superior.",
  "Newer than the supported versions (tested with {tested}). It should work; report it if something fails.":
    "Versión más nueva que las soportadas (probado con {tested}). Debería funcionar; si algo falla, avísalo.",
  "Compatible (tested with {tested}).": "Compatible (probado con {tested}).",
  "needs Decky Loader 3 (API v2 and websocket router).": "necesita Decky Loader 3 (API v2 y router de websocket).",
  "has no persist_tdp nor AC profiles.": "no tiene persist_tdp ni perfiles AC.",
  "uses the API from before named profiles (0.12).": "usa la API anterior a los perfiles con nombre (0.12).",
  "loader/get_plugins failed ({error})": "loader/get_plugins falló ({error})",
  "window.DeckyBackend is missing": "falta window.DeckyBackend",
  "get_settings returns no settings": "get_settings no devuelve ajustes",
  "tdpProfiles has a different format": "tdpProfiles tiene otro formato",
  "no named profiles (get_profiles)": "sin perfiles con nombre (get_profiles)",
  "get_lsfg_config without multiplier / flow_scale": "get_lsfg_config sin multiplier / flow_scale",

  // Shared profiles
  off: "apagado",
  "No specific game": "Sin juego concreto",
  "Tested on": "Probado en",
  Unknown: "Desconocido",
  "Same as yours": "Igual que el tuyo",
  "Another device": "Otro dispositivo",
  "Average draw": "Consumo medio",
  "Total runtime": "Duración total",
  "on a full charge ({wh} Wh)": "con carga completa ({wh} Wh)",
  "Left now": "Queda ahora",
  "Runtime: no battery measurements of this profile in this game yet.":
    "Duración: aún sin mediciones con batería de este perfil en este juego.",
  "once unplugged, at {capacity} %": "al desconectar, con {capacity} %",
  "{time} in total": "{time} en total",
  "{time} left": "quedan {time}",
  "with your current {capacity} %": "con tu {capacity} % actual",
  "No battery measurements": "Sin mediciones con batería",
  "Code copied": "Código copiado",
  "Could not copy the code": "No se pudo copiar el código",
  "Share profile": "Compartir perfil",
  "Note (optional)": "Nota (opcional)",
  "For example: which graphics settings you tested it with.": "Por ejemplo: con qué ajustes gráficos lo probaste.",
  Code: "Código",
  "Whoever gets it can paste it in Shared profiles. It contains no personal data.":
    "Quien lo reciba puede pegarlo en Perfiles compartidos. No incluye datos personales.",
  "Saved to {path}": "Guardado en {path}",
  "Copy code": "Copiar código",
  "Save file": "Guardar archivo",
  "Preparing…": "Preparando…",
  "Tested on another device: power draw and performance may differ.":
    "Se probó en otro dispositivo: el consumo y el rendimiento pueden ser distintos.",
  "Uses LSFG: the game needs ~/lsfg %command% in its launch options.":
    "Usa LSFG: el juego necesita ~/lsfg %command% en sus opciones de lanzamiento.",
  "\"{name}\" imported": "\"{name}\" importado",
  "Import profile": "Importar perfil",
  "Use in {game}": "Usar en {game}",
  "Assigns it to that game in: {modes}.": "Lo asigna a ese juego en: {modes}.",
  Import: "Importar",
  "Could not read the clipboard: paste the code in the field.":
    "No se pudo leer el portapapeles: pega el código en el campo.",
  "Shared profiles": "Perfiles compartidos",
  "Starts with GP1.": "Empieza por GP1.",
  "View profile": "Ver perfil",
  "Paste from clipboard": "Pegar del portapapeles",
  Files: "Archivos",
  "No profiles in {dir}. Copy shared .json files there.":
    "No hay perfiles en {dir}. Copia ahí archivos .json compartidos.",
  "Refresh list": "Actualizar lista",
  "A code or file with its settings, the device and the measured power draw.":
    "Código o archivo con sus ajustes, el dispositivo y el consumo medido.",
  "Publish to the catalog": "Publicar en el catálogo",
  "Offline: saved copy from {time} ago.": "Sin conexión: copia guardada de hace {time}.",
  "Community catalog": "Catálogo comunitario",
  "All games": "Todos los juegos",
  "Profiles for {game}": "Perfiles para {game}",
  "No profiles for this game yet. Share yours!": "Todavía no hay perfiles para este juego. ¡Comparte el tuyo!",
  "1 profile": "1 perfil",
  "{count} profiles": "{count} perfiles",
  "The catalog is empty for now.": "El catálogo está vacío por ahora.",
  "Refresh catalog": "Actualizar catálogo",
  "some for your device": "algunos para tu dispositivo",
  "Show more ({count} left)": "Ver más (quedan {count})",
  "Search games": "Buscar juegos",
  "No games match.": "Ningún juego coincide.",
  "None of your installed games has profiles yet. Search for others above.":
    "Ninguno de tus juegos instalados tiene perfiles todavía. Busca otros arriba.",
  "Your installed games with profiles. Search to see others.":
    "Tus juegos instalados con perfiles. Busca para ver otros.",
  "Vote on GitHub": "Votar en GitHub",
  "Could not vote": "No se pudo votar",
  "Publishing…": "Publicando…",
  "Published in the catalog (#{issue}). It shows up within 5 minutes.":
    "Publicado en el catálogo (#{issue}). Aparecerá en menos de 5 minutos.",
  "Submitted (#{issue}), but it needs a maintainer's review:":
    "Enviado (#{issue}), pero necesita la revisión de un mantenedor:",
  "Submitted (#{issue}). Waiting for the automatic review…": "Enviado (#{issue}). Esperando la revisión automática…",
  "Publishing as @{login}; submissions are reviewed automatically.":
    "Publicas como @{login}; los envíos se revisan automáticamente.",
  "Connect GitHub in Settings to publish from here, or publish through the browser.":
    "Conecta GitHub en Ajustes para publicar desde aquí, o publica desde el navegador.",
  "Signed in as @{login}. Profiles are published to the community catalog under this account.":
    "Conectado como @{login}. Los perfiles se publican en el catálogo comunitario con esta cuenta.",
  "Disconnect GitHub": "Desconectar GitHub",
  "On your phone or PC, open": "En tu móvil o PC, abre",
  "and enter this code:": "e introduce este código:",
  "Waiting for GitHub…": "Esperando a GitHub…",
  "Open it on this device": "Abrirlo en este dispositivo",
  "To publish profiles to the community catalog from here. The sign-in can only create issues in the catalog's repository.":
    "Para publicar perfiles en el catálogo comunitario desde aquí. La sesión solo puede crear issues en el repositorio del catálogo.",
  "Connect GitHub": "Conectar GitHub",
  "Could not reach GitHub: {error}": "No se pudo conectar con GitHub: {error}",
  "Could not save the sign-in.": "No se pudo guardar la sesión.",
  "The code expired. Try again.": "El código caducó. Inténtalo de nuevo.",
  "Sign-in was cancelled on GitHub.": "Se canceló el inicio de sesión en GitHub.",
  "GitHub did not answer.": "GitHub no respondió.",
  "Connect GitHub in Settings first.": "Primero conecta GitHub en Ajustes.",
  "The GitHub sign-in expired: connect again.": "La sesión de GitHub caducó: vuelve a conectar.",
  "GitHub refused the submission: the app may not be installed on the catalog.":
    "GitHub rechazó el envío: puede que la app no esté instalada en el catálogo.",
  "{count} more in Shared profiles": "{count} más en Perfiles compartidos",
  "1 community profile for this game": "1 perfil de la comunidad para este juego",
  "{count} community profiles for this game": "{count} perfiles de la comunidad para este juego",
  "The community catalog needs a GitHub account; submissions are reviewed before they go live.":
    "Para el catálogo comunitario hace falta una cuenta de GitHub; se revisa antes de publicarse.",
  "To publish it to the catalog, share it with the game running.":
    "Para publicarlo en el catálogo, compártelo con el juego abierto.",

  // Backend messages (share.py, main.py)
  "This is not a shared profile.": "No es un perfil compartido.",
  "Profile made with a newer version of the plugin: update it to import this one.":
    "Perfil creado con una versión más nueva del plugin: actualízalo para importarlo.",
  "The shared profile has no settings.": "El perfil compartido no tiene ajustes.",
  "The code is too long.": "El código es demasiado largo.",
  "No profile code found (it starts with GP1.).": "No se encontró un código de perfil (empieza por GP1.).",
  "The code is incomplete or damaged.": "El código está incompleto o dañado.",
  "The file is too large.": "El archivo es demasiado grande.",
  "The file is not valid JSON.": "El archivo no es JSON válido.",
  "Could not read the file.": "No se pudo leer el archivo.",
  "The profile no longer exists.": "El perfil ya no existe.",
  "Could not save the file.": "No se pudo guardar el archivo.",
  "The catalog is too large.": "El catálogo es demasiado grande.",
  "The catalog is not valid JSON.": "El catálogo no es JSON válido.",
  "The catalog does not have the expected format.": "El catálogo no tiene el formato esperado.",
  "The catalog uses a newer format: update the plugin.": "El catálogo usa un formato más nuevo: actualiza el plugin.",
  "Invalid game.": "Juego no válido.",
  "Offline and no saved copy of the catalog.": "Sin conexión y sin copia guardada del catálogo.",
  "Edit profile": "Editar perfil",
  "Clone profile for this game": "Clonar perfil para este juego",
  "Opens “{name}” in the editor.": "Abre «{name}» en el editor.",
  "Opens “{name}” in the editor. It is global: changes reach every game that uses it.": "Abre «{name}» en el editor. Es global: los cambios llegan a todos los juegos que lo usan.",
  "A copy of “{name}” only for {game}, used by it in {mode}. Opens in the editor.": "Una copia de «{name}» solo para {game}, que la usará en {mode}. Se abre en el editor.",
  // LSFG advanced options and workarounds.
  "Mailbox": "Mailbox",
  "Present mode": "Modo de presentación",
  "FIFO is VSync, lsfg-vk's default; Mailbox can run better in some games.": "FIFO es VSync, lo predeterminado de lsfg-vk; Mailbox puede rendir mejor en algunos juegos.",
  "HDR mode": "Modo HDR",
  "Only for games that support HDR.": "Solo para juegos compatibles con HDR.",
  "Disable FP16": "Desactivar FP16",
  "Full-precision math, for GPUs without FP16 support. Slower.": "Cálculo de precisión completa, para GPU sin soporte FP16. Más lento.",
  "Enable WSI": "Activar WSI",
  "Re-enables gamescope's WSI layer.": "Vuelve a activar la capa WSI de gamescope.",
  "WOW64 for 32-bit games": "WOW64 para juegos de 32 bits",
  "Sets PROTON_USE_WOW64=1. With Proton GE, fixes 32-bit games that crash.": "Activa PROTON_USE_WOW64=1. Con Proton GE, arregla juegos de 32 bits que se cierran.",
  "Disable Steam Deck mode": "Desactivar el modo Steam Deck",
  "Unlocks settings some games hide on a Steam Deck.": "Desbloquea ajustes que algunos juegos ocultan en una Steam Deck.",
  "MangoHud workaround": "Workaround de MangoHud",
  "A transparent MangoHud overlay. Sometimes fixes x2 in game mode.": "Una capa transparente de MangoHud. A veces arregla x2 en el modo juego.",
  "Disable vkBasalt": "Desactivar vkBasalt",
  "It can conflict with LSFG (ReShade, some Decky plugins).": "Puede chocar con LSFG (ReShade, algunos plugins de Decky).",
  "Force vkBasalt": "Forzar vkBasalt",
  "Can fix frame pacing in game mode.": "Puede arreglar el ritmo de fotogramas en el modo juego.",
  "Zink for OpenGL games": "Zink para juegos OpenGL",
  "OpenGL over Vulkan. May crash or freeze some games.": "OpenGL sobre Vulkan. Puede cerrar o congelar algunos juegos.",
  "LSFG workarounds": "Workarounds de LSFG",
  "For games where LSFG misbehaves. lsfg-vk sets them when the game launches; leave them Unchanged otherwise.": "Para juegos en los que LSFG falla. lsfg-vk los aplica al iniciar el juego; si no hacen falta, déjalos en Sin cambios.",
  "This profile also sets advanced LSFG options (edited in expert mode).": "Este perfil también fija opciones avanzadas de LSFG (se editan en modo experto).",
  "Global": "Global",
  "This game only": "Solo este juego",
  "Only shows up in {game} and cannot be a mode's default.": "Solo aparece en {game} y no puede ser el predeterminado de un modo.",
  "Only shows up in {game}.": "Solo aparece en {game}.",
  // Frame rate and in-game settings.
  "Power and FPS": "Energía y FPS",
  "Live draw and frame rate, history, profiles compared": "Consumo y FPS en vivo, historial, perfiles comparados",
  "Log power and FPS": "Registrar energía y FPS",
  "Measures power and frame rate per game and profile, to compare them and to share them.": "Mide el consumo y los FPS por juego y perfil, para compararlos y compartirlos.",
  "Logging is off. Turn on Log power and FPS in Settings to measure.": "El registro está desactivado. Activa Registrar energía y FPS en Ajustes para medir.",
  "The power and FPS measurements for {where} will be cleared. The CSV is not changed.": "Se borrarán las mediciones de energía y FPS de {where}. El CSV no cambia.",
  "Frame rate": "FPS",
  "Now": "Ahora",
  "Session": "Sesión",
  "Low (5 %)": "Mínimo (5 %)",
  "held 95 % of the time": "sostenido el 95 % del tiempo",
  "low {fps}": "mínimo {fps}",
  "Average FPS": "FPS promedio",
  "Counts what is shown, Lossless Scaling frames included.": "Cuenta lo que se muestra, incluidos los fotogramas de Lossless Scaling.",
  "Paused: the game does not have the focus.": "En pausa: el juego no tiene el foco.",
  "Measured while a game is running, for each profile.": "Se mide mientras un juego está en marcha, para cada perfil.",
  "Play at least a minute with a profile to compare it here.": "Juega al menos un minuto con un perfil para compararlo aquí.",
  "gamescope's statistics were not found: FPS can only be measured in Game Mode.": "No se encontraron las estadísticas de gamescope: los FPS solo se miden en el Modo Juego.",
  "In-game settings": "Ajustes en el juego",
  "What you chose in the game's own menu with this profile. Nothing is applied: they go with the profile when you share it, next to its FPS.": "Lo que elegiste en el menú del propio juego con este perfil. No se aplica nada: acompañan al perfil cuando lo compartes, junto a sus FPS.",
  "Graphics preset": "Preset gráfico",
  "Not noted": "Sin anotar",
  "Very low": "Muy bajo",
  "Low": "Bajo",
  "Medium": "Medio",
  "High": "Alto",
  "Ultra": "Ultra",
  "Custom": "Personalizado",
  "Upscaling": "Reescalado",
  "The game's own: FSR, DLSS, XeSS…": "El del juego: FSR, DLSS, XeSS…",
  "Other": "Otro",
  "Upscaling mode": "Modo de reescalado",
  "Ultra performance": "Ultra rendimiento",
  "Quality": "Calidad",
  "Native (AA)": "Nativo (AA)",
  "Ray tracing": "Trazado de rayos",
  "Other settings": "Otros ajustes",
  "Short, e.g. “shadows low, textures high”.": "Breve, p. ej. «sombras bajas, texturas altas».",
  "{preset} preset": "Preset {preset}",
  "No upscaling": "Sin reescalado",
  "Ray tracing on": "Trazado de rayos activado",
  "Ray tracing off": "Trazado de rayos desactivado",
  "Anti-Lag (experimental)": "Anti-Lag (experimental)",
  "Mesa's AMD Anti-Lag, added to the game's launch options. Only games with Anti-Lag 2 use it, and it can be unstable.": "El AMD Anti-Lag de Mesa, añadido a las opciones de lanzamiento del juego. Solo lo usan los juegos con Anti-Lag 2 y puede ser inestable.",
  "next launch": "al reiniciar el juego",
  // Panel pages and navigation.
  "Adds advanced SimpleDeckyTDP and LSFG options to the editor.": "Añade al editor las opciones avanzadas de SimpleDeckyTDP y LSFG.",
  "Automatic apply is off: profiles apply only from here.": "La aplicación automática está desactivada: los perfiles solo se aplican desde aquí.",
  "Applies automatically": "Se aplica automáticamente",
  "Automatic apply off": "Aplicación automática desactivada",
  "Back": "Atrás",
  "Community catalog, codes and files": "Catálogo de la comunidad, códigos y archivos",
  "Edit profiles": "Editar perfiles",
  "Frame generation": "Generación de fotogramas",
  "General": "General",
  "Import a code": "Importar un código",
  "In use now: changes apply immediately.": "En uso ahora: los cambios se aplican al instante.",
  "Its profile on battery, plugged in and docked": "Su perfil con batería, conectado y en dock",
  "Modes it can be picked in. Turning one off clears its assignments there.": "Modos en los que se puede elegir. Desactivar uno quita sus asignaciones en ese modo.",
  "Name and availability": "Nombre y disponibilidad",
  "No game running. Start one to pick its profile for each mode.": "No hay ningún juego en marcha. Inicia uno para elegir su perfil en cada modo.",
  "Now · {where}": "Ahora · {where}",
  "On launch": "Al iniciar",
  "Profile in use": "Perfil en uso",
  "Profile to edit": "Perfil a editar",
  "Selected game": "Juego seleccionado",
  "TDP, display, frame generation; create and share": "TDP, pantalla y generación de fotogramas; crear y compartir",
  "The last global profile cannot be deleted.": "No se puede borrar el último perfil global.",
  "This game in each mode": "Este juego en cada modo",
  "in use": "en uso",
  "score {score}": "puntuación {score}",
  "{device}, like yours": "{device}, como el tuyo",
};

