# Decky Game Profiles

Orquestador de perfiles de rendimiento para Decky Loader. Unifica en **un solo perfil** la configuración de:

- **SimpleDeckyTDP** (TDP)
- **Lossless Scaling / LSFG** (`decky-lsfg-vk`)
- **FSR de Steam** (filtro de escalado de gamescope)
- **Resolución máxima de juego** de Steam

Los perfiles se eligen según el modo (**batería**, **enchufado/AC** o **dock**) y se pueden guardar **por juego**, para cambiar todo el setup de una vez.

## Modos

| Modo | Detección |
| --- | --- |
| `docked` | Conector externo conectado en `/sys/class/drm/card*-*` (HDMI, DP, USB-C; se excluyen eDP/DSI/LVDS). Tiene prioridad sobre los demás. |
| `ac` | Cualquier fuente de `/sys/class/power_supply/*` que no sea batería y tenga `online` a `1` (cubre `AC`, `ADP*`, `ACAD`, USB-C, etc.). |
| `battery` | Resto de casos. |

El cambio de modo tiene un *debounce* de 2 s para evitar conmutaciones por hotplug. Probado pensando en ROG Ally X con SteamOS; también funciona en Steam Deck.

## Perfiles y juegos

Cada perfil guarda `tdp`, `resolution`, `fsr.{enabled,sharpness}` y `lsfg.{enabled,multiplier,flowScale}`, además de los modos en los que tiene sentido. El archivo `profiles.json` (en `DECKY_PLUGIN_SETTINGS_DIR`) contiene:

```json
{
  "defaults": { "battery": "battery-endurance", "ac": "ac-performance", "docked": "docked-1080p" },
  "profiles": [
    {
      "id": "battery-endurance",
      "name": "Batería · Duración",
      "modes": ["battery"],
      "tdp": 10,
      "resolution": "1280x720",
      "fsr": { "enabled": true, "sharpness": 2 },
      "lsfg": { "enabled": true, "multiplier": 2, "flowScale": 0.8 }
    }
  ],
  "games": {
    "123456789": {
      "name": "Elden Ring",
      "byMode": { "battery": "battery-endurance", "docked": "docked-1080p" }
    }
  },
  "settings": { "autoApply": true }
}
```

La resolución de un perfil se aplica automáticamente cuando se lanza el juego, por lo que cada juego "recuerda" su resolución. Técnicamente el ajuste de Steam (`gamescope_game_resolution_global`) es **global**: si cambias de perfil manualmente dentro de un juego, el cambio afecta también a los demás hasta que se vuelva a aplicar su perfil.

## Cómo aplica

1. El backend detecta el modo y el juego en ejecución, y resuelve el perfil: **asignación del juego → predeterminado del modo → primer perfil compatible**.
2. **TDP**: llama a los métodos públicos de SimpleDeckyTDP a través del router del loader (`window.DeckyBackend.call("loader/call_plugin_method", plugin, método, ...args)`; el `callable()` de `@decky/api` solo llega al backend de este plugin). Lee `get_settings` y guarda con `persist_tdp(tdp, id)`, que fusiona esa clave y la aplica al momento. `id` es la clave que SimpleDeckyTDP sondea (cada 15 s por defecto): `appid`, o `appid-ac-power` si en AC tiene activada su opción *AC power profiles*; así los perfiles de batería y AC de un juego no se pisan. Solo usa sus métodos públicos: si SimpleDeckyTDP no responde, el TDP no se aplica y el indicador lo marca en rojo. Si guardas cambios desde la UI de SimpleDeckyTDP, su caché interna puede sobrescribirlo; vuelve a pulsar **Aplicar ahora**. Con *Always use Max TDP on AC power* activado, SimpleDeckyTDP fuerza el máximo en AC y el resultado lo indica. El valor se envía tal cual: es SimpleDeckyTDP quien lo ajusta al dispositivo. El slider usa el rango configurado en SimpleDeckyTDP, y el editor avisa si el valor queda fuera del rango que acepta el firmware.
3. **LSFG**: con decky-lsfg-vk 0.12+ la configuración es un conjunto de perfiles con nombre y el *wrapper* `~/lsfg %command%` usa el actual. Se lee `get_lsfg_config`, se cambian solo `multiplier` (1 = desactivado) y `flow_scale`, y se guarda la configuración completa con `update_profile_config(perfil_actual, …)`, para no restablecer la ruta de la DLL ni otras opciones. No hay escritura directa de `conf.toml`: si decky-lsfg-vk no responde, el resultado lo indica.
4. **FSR**: escribe los *atoms* de gamescope `GAMESCOPE_NEW_SCALING_FILTER` y `GAMESCOPE_FSR_SHARPNESS` por `xprop`, igual que Sharp Filter Selector.
5. **Resolución**: escribe `gamescope_game_resolution_global` vía `SteamClient.Settings.SetSetting` (protobuf base64, campo 21012).

La aplicación se dispara al iniciar el plugin, al cambiar de modo, al lanzar un juego y mediante el botón **Aplicar ahora**. El interruptor **Aplicar automáticamente** desactiva los disparos por modo/juego (el botón manual sigue funcionando). Las llamadas se serializan para que no se solapen. Los cambios en los sliders se aplican con *debounce* (~400 ms) para no escribir en cada tick.

## Modo básico y modo experto

En **Ajustes → Modo experto**:

- **Básico**: el panel de siempre, con todas las secciones abiertas.
- **Experto**: secciones y grupos plegables (recuerdan si estaban abiertos) y opciones avanzadas en el editor de perfiles:
  - *Rendimiento* (SimpleDeckyTDP): modo de GPU (batería / equilibrado / rendimiento / frecuencia fija / rango en MHz), CPU boost, SMT, preferencia de energía (EPP) y governor. Solo se ofrecen las que el dispositivo soporta, y se escriben en la misma clave de perfil que el TDP.
  - *Frame generation* (decky-lsfg-vk): modo rendimiento y límite de FPS base (`dxvk_frame_rate`, solo DirectX, se aplica al lanzar el juego).

Cada opción avanzada empieza en **Sin cambiar**: el perfil solo la toca si la configuras, y si no, el otro plugin conserva su valor. Volver al modo básico no las borra; el editor avisa cuando un perfil las tiene.

## Registro de batería

Con **Registrar consumo de batería** activado (por defecto), el backend lee `/sys/class/power_supply/BAT*` cada 10 s mientras el dispositivo se descarga e integra la potencia en energía consumida, acumulada por **juego y perfil**. Así se pueden comparar perfiles sin vaciar la batería de una vez: cada rato jugado con un perfil suma a su media. No se cuenta el tiempo cargando ni los huecos de más de 30 s (suspensión).

El panel muestra el consumo actual, el tiempo restante estimado, la sesión en curso y, para el juego abierto, cada perfil con su consumo medio (W), % de batería por hora y autonomía estimada con carga completa. Las medias con menos de 10 minutos medidos se marcan como "pocos datos".

El gráfico **Descarga** muestra, para los últimos 30 min, 1 h o 3 h, el % de batería y el consumo en W como dos gráficos apilados con el mismo eje de tiempo. Los cambios de perfil aparecen como líneas discontinuas con el nombre del perfil, y los tramos cargando dejan un hueco en el consumo. El backend guarda en memoria hasta 3 h de muestras (y las recupera del CSV al reiniciarse) y envía como máximo 120 puntos por serie.

En el directorio de ajustes del plugin:
- `battery_stats.json`: los acumulados que muestra el panel.
- `battery_log.csv`: cada muestra (hora, juego, perfil, estado, %, W, Wh) para analizarla fuera; rota a `battery_log.1.csv` al pasar de 5 MB.

## Perfiles compartidos

Cualquier perfil se puede compartir desde **Editar perfil → Gestionar → Compartir perfil**. Lo que se comparte:
- Los ajustes: TDP, resolución, FSR, LSFG y las opciones avanzadas de SimpleDeckyTDP.
- El juego: el del perfil si es exclusivo, o el que está abierto.
- El dispositivo donde se probó: modelo DMI y nombre legible, más el rango de TDP del firmware.
- El consumo medio con batería y los minutos medidos, junto con la capacidad de la batería, para estimar la duración.
- Una nota opcional.

No incluye ids de perfil, nombres de usuario, rutas ni números de serie.

Hay dos formas de pasarlo:
- **Código** `GP1.…` (JSON comprimido con zlib, en base64url) para pegar en un chat.
- **Archivo** `.json` legible, guardado en `~/game-profiles/`.

En **Perfiles compartidos** se pega un código o se elige uno de los archivos de `~/game-profiles/`. La vista previa muestra:
- Los indicadores de los ajustes.
- El dispositivo, marcando si es el mismo modelo.
- La duración estimada.
- Avisos: TDP fuera del rango del firmware, dispositivo distinto, o LSFG activo (requiere la opción de lanzamiento).

Al importar se elige si el perfil es global o exclusivo del juego, y si se asigna a ese juego en sus modos. Todo lo que llega de fuera se valida en el backend (`share.py`) con los mismos límites que los perfiles propios, y se aplica un tamaño máximo al código descomprimido.

### Catálogo comunitario

**Perfiles compartidos → Catálogo comunitario** lista los perfiles publicados para el juego abierto, con los del mismo dispositivo primero. Fuera de un juego, lista los juegos que tienen perfiles.

El catálogo son archivos estáticos en `catalog/` de este repositorio, servidos desde `raw.githubusercontent.com`. El repo y la rama están en `src/catalog.ts`.
- El frontend los descarga con `fetchNoCors`.
- El backend (`catalog.py`) los valida perfil por perfil y guarda la última copia buena, que se usa sin conexión.

Para publicar, **Compartir perfil → Publicar en el catálogo** abre un issue con el formulario `profile.yml` y el código ya rellenado. Hace falta una cuenta de GitHub. El workflow `.github/workflows/catalog.yml` lo revisa solo (`scripts/catalog.py review`):
- **Calidad:** el perfil tiene juego y dispositivo, al menos 10 minutos medidos con batería, y un consumo coherente con el TDP (entre 3 W y TDP × 1,3 + 10 W).
- **Texto:** el nombre y la nota pueden decir cualquier cosa, salvo enlaces o correos.
- **Duplicados:** no hay ya un perfil con los mismos ajustes para el mismo juego y dispositivo.
- **Cuenta:** tiene al menos 7 días y no más de 5 envíos en 24 h. No se aplica a colaboradores ni a quien ya tiene perfiles aprobados.

Si pasa, el workflow añade el perfil en `catalog/profiles/<appid>/<issue>-….json`, regenera `index.json` y `games/` y cierra el issue. Si no, comenta los problemas y le pone `catalog-needs-review`. Al editar el issue se revisa de nuevo.

Las etiquetas de mantenedor:
- `catalog-approved` publica el perfil aunque no haya pasado la revisión.
- `catalog-remove` lo retira del catálogo.

También se aceptan PR, que el workflow valida con `scripts/catalog.py check`. Detalles en `catalog/README.md`.

## Compatibilidad

Al cargar (y con **Ajustes → Compatibilidad → Volver a comprobar**) el plugin revisa Decky Loader, SimpleDeckyTDP y decky-lsfg-vk: la versión frente al rango soportado y, además, llamadas de solo lectura que confirman la API que usa (`get_settings`; `get_profiles` + `get_lsfg_config`). Así también detecta un fork o una versión con cambios incompatibles aunque el número parezca bueno.

| Componente | Soportado | Probado con |
|---|---|---|
| Decky Loader | 3.x | 3.3.1 |
| SimpleDeckyTDP | 1.x | 1.0.7 |
| decky-lsfg-vk | 0.12.x (perfiles con nombre) | 0.12.2 |

- **Compatible**: dentro del rango y la API responde como se espera.
- **No probada**: versión más nueva que el rango, pero la API responde bien; se sigue aplicando.
- **Incompatible**: versión más antigua o API inesperada. Esa parte del perfil **se omite** (para no escribir en un formato que no entiende) y aparece un aviso arriba del panel.
- **No disponible**: no instalado o no responde; se aplica el resto del perfil.

Los rangos están en `src/compat.ts`.

## Requisitos

- Decky Loader con API v1.
- SimpleDeckyTDP instalado (para TDP).
- `decky-lsfg-vk` instalado (para Lossless Scaling).
- SteamOS/gamescope para el filtro FSR y la resolución.

Los plugins faltantes no rompen el funcionamiento: se registran avisos en el log y el resto de ajustes se aplican igual.

## Desarrollo local

```bash
pnpm install
./scripts/check.sh          # tsc + build + sintaxis Python + tests
```

## Releases

1. Sube la versión en `package.json`.
2. Crea el tag con esa versión y súbelo: `git tag v0.24.1 && git push origin v0.24.1`.

El workflow `.github/workflows/release.yml` comprueba que el tag coincide con `package.json`, pasa los tests y genera el zip con `scripts/pack.sh`. Después publica la release en GitHub con el zip `decky-game-profiles-vX.Y.Z.zip`. Ese zip se instala desde **Decky Loader → Ajustes → Desarrollador → instalar desde ZIP**.

## Probar en la consola

Necesitas Decky Loader instalado y, para el despliegue por SSH, el **Modo desarrollador** con SSH habilitado (Steam > Ajustes > Sistema).

**Opción A — ZIP (sin SSH):**

```bash
./scripts/pack.sh                 # genera out/decky-game-profiles.zip
```

Copia el ZIP a la consola y en Decky Loader ve a **Ajustes > Desarrollador > Instalar un plugin desde un archivo ZIP local**.

**Opción B — SSH directo:**

```bash
./scripts/deploy.sh deck@192.168.1.50    # construye, copia y reinicia Decky
```

Instalado a mano, el plugin vive en `~/homebrew/plugins/decky-game-profiles/` (con `plugin.json`, `main.py`, `py_modules/` y `dist/index.js`). Si copias los archivos a mano, reinicia Decky con `sudo systemctl restart plugin_loader` y actívalo en **Ajustes > Complementos**.

**Comprobar en el dispositivo:**

```bash
ssh deck@steamdeck.local 'bash -s' < scripts/diagnose.sh   # modo detectado, displays, átomos FSR, logs
journalctl -b0 -u plugin_loader.service -f                 # log del backend en vivo
cat ~/homebrew/settings/decky-game-profiles/profiles.json  # perfiles guardados
```

Lista de pruebas sugerida:

1. Abrir el plugin en el menú rápido: debe mostrar el modo actual y un perfil activo.
2. Desconectar/poner el cargador → la etiqueta de modo cambia en ~2-3 s (debounce) y, si **Aplicar automáticamente** está activo, se aplica el perfil del nuevo modo.
3. Conectar el dock/monitor → el modo pasa a `docked` y se aplica su perfil.
4. Pulsar **Aplicar ahora** y revisar el mensaje de resultado: debe reportar TDP, LSFG, FSR y resolución, con un aviso por cada pieza que falte.
5. TDP: abrir SimpleDeckyTDP y comprobar que aparece un perfil para el `appid` con el vatio del perfil.
6. LSFG: revisar `~/.config/lsfg-vk/conf.toml` o la UI de LSFG.
7. FSR: en el menú rápido de Steam (Compatibilidad/Rendimiento) comprobar que el filtro de escalado cambió.
8. Lanzar un juego, asignarle un perfil con **Guardar configuración del juego**, salir y volver a lanzarlo: debe aplicarse solo.

## Limitaciones conocidas

- La resolución de Steam es global (no se escribe el override por juego del VDF).
- El filtro FSR se aplica a la sesión de gamescope activa; si gamescope se reinicia, vuelve a aplicarse en el siguiente evento (o con **Aplicar ahora**).
