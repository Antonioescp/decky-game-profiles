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
2. **TDP**: usa primero los métodos públicos de SimpleDeckyTDP (`get_settings` + `set_setting` para `tdpProfiles` y `enableTdpProfiles`, y después `poll_tdp`), porque su backend corre como root y su `settings.json` puede no ser escribible por este plugin. Si el RPC no está disponible, escribe el archivo directamente como *fallback*. En ambos casos actualiza `tdpProfiles[appid]` y `tdpProfiles[appid + "-ac-power"]` para evitar conflictos con los perfiles AC propios de SimpleDeckyTDP. Si guardas cambios desde la UI de SimpleDeckyTDP, su caché interna puede sobrescribir el archivo; vuelve a pulsar **Aplicar ahora**. El valor se limita al rango seguro del dispositivo (20 W en Steam Deck, 40 W en el resto; SimpleDeckyTDP puede reportar un rango más ajustado en dispositivos Intel/Lenovo), y el slider de la UI usa ese mismo rango.
3. **LSFG**: llama a `update_game_config` / `reset_game_config` de `decky-lsfg-vk` mediante `loader/call_plugin_method`. Si el plugin no responde, escribe directamente `~/.config/lsfg-vk/conf.toml` (v2).
4. **FSR**: escribe los *atoms* de gamescope `GAMESCOPE_NEW_SCALING_FILTER` y `GAMESCOPE_FSR_SHARPNESS` por `xprop`, igual que Sharp Filter Selector.
5. **Resolución**: escribe `gamescope_game_resolution_global` vía `SteamClient.Settings.SetSetting` (protobuf base64, campo 21012).

La aplicación se dispara al iniciar el plugin, al cambiar de modo, al lanzar un juego y mediante el botón **Aplicar ahora**. El interruptor **Aplicar automáticamente** desactiva los disparos por modo/juego (el botón manual sigue funcionando). Las llamadas se serializan para que no se solapen. Los cambios en los sliders se aplican con *debounce* (~400 ms) para no escribir en cada tick.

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
5. TDP: abrir SimpleDeckyTDP y comprobar que aparece un perfil para el `appid` con el vatio del perfil (recortado al máximo del dispositivo).
6. LSFG: revisar `~/.config/lsfg-vk/conf.toml` o la UI de LSFG.
7. FSR: en el menú rápido de Steam (Compatibilidad/Rendimiento) comprobar que el filtro de escalado cambió.
8. Lanzar un juego, asignarle un perfil con **Guardar configuración del juego**, salir y volver a lanzarlo: debe aplicarse solo.

## Limitaciones conocidas

- La resolución de Steam es global (no se escribe el override por juego del VDF).
- El filtro FSR se aplica a la sesión de gamescope activa; si gamescope se reinicia, vuelve a aplicarse en el siguiente evento (o con **Aplicar ahora**).
- Si SimpleDeckyTDP cambia el formato de su `settings.json`, puede ser necesario actualizar `py_modules/game_profiles/integrations.py`.
