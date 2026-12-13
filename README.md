# Decky Game Profiles

One profile per game and power state for [Decky Loader](https://github.com/SteamDeckHomebrew/decky-loader). A profile bundles:

- **TDP** and advanced CPU/GPU options, through [SimpleDeckyTDP](https://github.com/aarron-lee/SimpleDeckyTDP)
- **Frame generation**, through decky-lsfg-vk (Lossless Scaling)
- **Steam's FSR** scaling filter and sharpness
- **Steam's maximum game resolution**

It switches automatically by mode (**battery**, **plugged in**, **docked**) and by game, and measures power draw so you can compare profiles.

<p>
  <img src="docs/status.png" alt="Status: active profile, applied settings and battery runtime" width="280">
  <img src="docs/editor.png" alt="Profile editor" width="280">
  <img src="docs/power.png" alt="Power and FPS history" width="280">
</p>

## Features

- **Panel:** the home page shows what is applied, the profile in use and *Apply now*. Rows below open the other pages: *Edit profiles*, *This game in each mode* (with a game running), *Power and FPS*, *Shared profiles* and *Settings*. Each page has a back button, and B also goes back.
- **Modes:** docked (an external display is connected) takes precedence over plugged in (AC), which takes precedence over battery. Changes are debounced for 2 s.
- **Profiles:**
  - A profile is **global** (any game, and usable as a mode's default) or **exclusive** to one game.
  - Each game can pick its own profile for each mode; otherwise the mode's default is used.
- **Selected game:** while a game page is focused in Big Picture, a *Selected game* section appears on the home page: pin the profile this game will use, open that profile in the editor, clone it into a profile only for this game, and add or remove the `~/lsfg` launch option for Lossless Scaling.
- **Applying:** the plugin applies the profile when it loads, when the mode or the game changes, and when you press *Apply now*. *Apply automatically* in *Settings* turns off the automatic part.
- **Status:**
  - Chips show what was applied: green when applied, grey when a feature is off (dashed when skipped), red when a step failed.
  - Below them, the active profile's runtime: on a full charge, and with the charge left now.
- **Power and FPS:** the backend samples power every 10 s and adds it up per game and profile:
  - On battery it records the whole system's draw.
  - Plugged in it records the APU's draw.

  It also reads the frame rate that gamescope reports (its stats pipe, in Game Mode) while a game has the focus, and keeps per game and profile a time-weighted average and a low: the rate held 95 % of the time. Lossless Scaling frames count, since they are what is shown. The panel shows a chart, profiles compared by draw and by FPS, and estimated runtimes. *Log power and FPS* in *Settings* turns both off.
- **Anti-Lag (experimental):** a per-profile switch, off by default. When on, the plugin adds `ENABLE_LAYER_MESA_ANTI_LAG=1` to the game's launch options (and removes it when off), which turns on Mesa's Anti-Lag layer (`VK_AMD_anti_lag`, shipped off in SteamOS). It is synced when the profile is applied to the running game and when a game page is focused in Big Picture, and takes effect on the next launch. Only games that use AMD Anti-Lag 2 benefit, and Mesa's implementation can be unstable.
- **In-game settings:** each profile can note what was chosen in the game's own menu: graphics preset, upscaler (FSR, DLSS, XeSS…) and its mode, ray tracing, and a short free text. They are tags only; nothing applies them. They travel with the profile when it is shared, so its FPS come with context.
- **Expert mode:** GPU mode or clock range, CPU boost, SMT, EPP and governor (SimpleDeckyTDP); LSFG performance mode, base FPS cap, present mode, HDR, FP16, and lsfg-vk's workarounds (WSI, WOW64, Steam Deck mode, MangoHud, vkBasalt, Zink). Every option starts as *Unchanged*, so the other plugin keeps its own value until you set it.
- **Languages:** English and Spanish. The first run follows Steam's language.

## Sharing profiles

<img src="docs/import.png" alt="Import preview of a shared profile" width="560">

*Edit profiles → Manage → Share profile* exports a profile with:

- its settings;
- its game;
- the device it was tested on;
- the average battery draw measured with it;
- its average and low FPS, after at least a minute of play;
- its in-game settings tags;
- an optional note.

It contains no ids, user names or paths. Two formats carry the same content:

- **Code:** `GP1.…`, zlib-compressed JSON in base64url, about 400 characters, to paste in a chat.
- **File:** a readable `.json` in `~/game-profiles/`.

*Shared profiles* imports a pasted code or a file from that folder. The preview shows:

- the settings;
- the device it was tested on, and whether it is the same model as yours;
- the FPS, the in-game settings and the runtime estimates;
- warnings: a TDP outside your firmware's range, a different device, or LSFG on.

The backend validates everything imported, with the same bounds as your own profiles.

### Community catalog

The catalog lives in [`catalog/`](catalog/) as static files served from GitHub (cached up to 5 minutes), and the plugin keeps a copy for offline use.

- **With a game running:** the status section shows its best community profile. *Shared profiles* lists the rest, 5 at a time.
- **Ranking:** your device first, then the current mode, then the vote score, then the time measured.
- **Without a game:** the plugin lists your installed games that have profiles. A search box covers the whole catalog.
- **Size cap:** at most 20 profiles per game and device are published, the best ranked, so a popular game stays light.
- **Votes:** 👍 and 👎 reactions on a submission's issue; the score is 👍 minus 👎. With GitHub connected you vote from the import preview (one vote per person); otherwise it opens the issue. The workflow re-ranks the catalog every 6 hours.

*Publish to the catalog* submits the profile as a GitHub issue, in one of two ways:

- **From the device:** after signing in once in *Settings → GitHub*. You enter a short code at github.com/login/device on your phone. The sign-in can only create issues in this repository; see [`catalog/README.md`](catalog/README.md).
- **From the browser:** the plugin opens the form with the code filled in.

Either way, the `Catalog` workflow (`scripts/catalog.py review`) publishes it automatically when all of these hold:

- it names its game and device;
- it has at least 10 minutes measured on battery;
- its draw is plausible for its TDP: between 3 W and TDP × 1.3 + 10 W;
- its name and note contain no links or email addresses;
- the catalog has no profile with the same settings for that game and device;
- the GitHub account is at least 7 days old and has sent no more than 5 submissions in 24 h. Collaborators and authors with approved profiles skip this check.

Otherwise the workflow comments the problems and adds `catalog-needs-review`. Maintainers can use two labels:

- `catalog-approved` publishes a submission anyway.
- `catalog-remove` takes it out of the catalog.

## How it applies

| Part | How |
|---|---|
| TDP | SimpleDeckyTDP's public RPC through the loader: `get_settings`, then `persist_tdp(tdp, id)` with `id` = appid (`appid-ac-power` with its AC profiles). The value is sent as is: SimpleDeckyTDP fits it to the device. |
| LSFG | `get_lsfg_config`, then `update_profile_config` on decky-lsfg-vk's current profile, changing only the fields the profile sets. |
| FSR | gamescope's `GAMESCOPE_NEW_SCALING_FILTER` / `GAMESCOPE_FSR_SHARPNESS` atoms via `xprop`. |
| Resolution | `gamescope_game_resolution_global` via `SteamClient.Settings.SetSetting`. This setting is global, so it is re-applied when each game launches. |

Only the other plugins' public methods are used. If one of them is missing or answers with an unexpected API, that part is skipped and *Settings → Compatibility* explains why; the rest of the profile still applies.

| Component | Supported | Tested with |
|---|---|---|
| Decky Loader | 3.x | 3.3.1 |
| SimpleDeckyTDP | 1.x | 1.0.7 |
| decky-lsfg-vk | 0.12.x | 0.12.2 |

The version ranges live in `src/compat.ts`. Tested on a ROG Ally with SteamOS; it should also work on the Steam Deck.

## Install

Download `decky-game-profiles-vX.Y.Z.zip` from [Releases](https://github.com/Antonioescp/decky-game-profiles/releases). Then go to *Decky Loader → Settings → Developer → Install plugin from ZIP file*.

## Development

```bash
pnpm install
./scripts/check.sh                       # tsc, build, Python syntax, unit tests
./scripts/deploy.sh deck@<device-ip>     # build and copy over SSH
./scripts/pack.sh                        # out/decky-game-profiles.zip
ssh deck@<device-ip> 'bash -s' < scripts/diagnose.sh   # detected mode, displays, FSR atoms, logs
```

- **Data location:**
  - Settings and power stats: `~/homebrew/settings/decky-game-profiles/`.
  - Shared profile files: `~/game-profiles/`.
- **Releases:**
  1. Bump `version` in `package.json`.
  2. Push a matching tag: `git tag vX.Y.Z && git push origin vX.Y.Z`.

  `.github/workflows/release.yml` runs the tests, builds the zip and publishes the release. Run it by hand (*Actions → Release → Run workflow*) to only build the zip.

## License

BSD-3-Clause; see [LICENSE](LICENSE). Based on the [Decky plugin template](https://github.com/SteamDeckHomebrew/decky-plugin-template).
