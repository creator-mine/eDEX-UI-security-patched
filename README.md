# eDEX-UI

A customizable science-fiction terminal emulator and system monitor (Windows in 3.0).

This repository is a community fork of [eDEX-UI](https://github.com/GitSquared/edex-ui), originally archived in October 2021. It keeps the original look and feel, applies security fixes and modernizes the stack for current Electron/Node versions.

## What is new in this fork

- **3.0 — Rust backend (`edexd`) + thin Electron shell**: the backend moved out of Electron into a native Rust daemon. Electron now only creates the window and exposes window-shell primitives; telemetry, ConPTY terminals, filesystem, configuration, plugins storage, DPAPI secrets, HTTP proxy, network diagnostics, GPU and updates live in `edexd.exe` (≈4.7 MB). The renderer talks to it directly over an authenticated loopback WebSocket with a **domain, push-based API** (`telemetry.subscribe`, `system.info`, …). See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
- **Telemetry is push-based**: one sampler in `edexd` samples only subscribed topics and pushes snapshots; widgets no longer poll `systeminformation` (`window.si`, `_multithread.js`, `node-pty`, `systeminformation` are gone from Node).
- **GeoIP disabled and globe off by default**: no GeoLite2 download, no `netstat.geoIP`; the network globe is opt-in (`globeMode: "live" | "beauty"` and add the `globe` module in Settings → Panel layout). Pre-3.0 settings are migrated automatically (`globeMode: "off"`).
- **Electron 37 + secure renderer**: `contextIsolation: true`, `nodeIntegration: false`, a minimal `preload` shell bridge and no direct Node access from the UI.
- **Module registry**: every panel is a module with an id, slot, order and settings; panels can be enabled/disabled and reordered from the settings editor.
- **Plugin system**: install plugins from a folder, enable/disable them, inspect permissions and register widgets/commands. Plugin API 3.0: `api.telemetry.subscribe/snapshot` + `api.system.info()` instead of `api.systeminfo`. See [docs/PLUGINS.md](docs/PLUGINS.md).
- **New system widgets**: GPU load/VRAM/temperature (NVIDIA via a persistent `nvidia-smi` stream in `edexd`), disk usage, thermal overview.
- **Dynamic terminal tabs**: no 5-tab limit, each tab is a ConPTY session in `edexd` with its own authenticated WebSocket, close/rename, `Ctrl+T`, `Ctrl+Shift+W`, `Ctrl+1..9`.
- **Command palette**: `Ctrl+Shift+O` — tabs, settings, themes, plugins and plugin commands.
- **Theme editor**: live preview, save/duplicate/delete themes, `Ctrl+Shift+T`.
- **Evangelion visual mode** (opt-in): three EVA-UI-inspired themes (`evangelion`, `evangelion-modern`, `evangelion-mono`) with editable palettes, a React-free port of EVA-UI telemetry components and a live `EVA HUD` module. See [docs/EVANGELION_MODE.md](docs/EVANGELION_MODE.md).
- **RU localization**: `language` setting with English/Russian dictionaries; Russian on-screen keyboard with Alt+Shift following.

## Screenshots

![eDEX-UI](media/screenshot_fork.png)
![eDEX-UI Blade](media/screenshot_blade.png)

## Download

Pre-built Windows installer: [latest release](https://github.com/creator-mine/eDEX-UI-security-patched/releases/latest).

## Installation

### Windows (from source)

Requirements:

- Node.js 20+ (Node 22/24 works)
- Rust stable with the MSVC toolchain (`rustup`, `x86_64-pc-windows-msvc` + Visual Studio Build Tools C++ linker) to build `edexd.exe`. No native Node modules are compiled: `node-pty` and `systeminformation` are no longer used.

```powershell
git clone https://github.com/creator-mine/eDEX-UI-security-patched.git
cd eDEX-UI-security-patched
npm install
cd src
npm install
cd ..
npm run build:backend   # cargo build --release --manifest-path backend/Cargo.toml
npm start
```

`npm start` runs Electron from `src` and spawns `backend/target/release/edexd.exe`. For a packaged build see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#build) and [docs/RELEASE.md](docs/RELEASE.md).

### Linux / macOS

3.0 is **Windows-first**: `edexd` currently implements Windows backends (ConPTY, DPAPI, `nvidia-smi`, `netstat.exe`, `GetSystemPowerStatus`). The protocol and renderer are portable, but Linux/macOS support requires a platform implementation of the daemon and is not available in this release.

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+Shift+S` | Settings |
| `Ctrl+Shift+E` | Plugins |
| `Ctrl+Shift+T` | Theme editor |
| `Ctrl+Shift+O` | Command palette |
| `Ctrl+Shift+F` | Fuzzy file search |
| `Ctrl+T` | New terminal tab |
| `Ctrl+Shift+W` | Close current tab |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next / previous tab |
| `Ctrl+1..9` | Switch to tab |
| `F11` | Toggle fullscreen (if windowed mode is allowed) |

See [docs/SHORTCUTS.md](docs/SHORTCUTS.md) for the full list.

## Performance

- **Single push-based sampler in Rust** (`edexd`): one task samples only the topics some widget subscribed to and pushes snapshots; there are no per-widget pollers and no Node `systeminformation` workers.
- **Settings → performanceMode** — multiplies every telemetry cadence by 3 (for example CPU 1000 → 3000 ms), plus Electron background throttling.
- **Settings → globeMode** — `off` by default (the globe module is not mounted, no GeoIP/connection polling); opt in with `live` (data) or `beauty` (baked low-FPS rotation) and add the `globe` module in Panel layout.
- **GeoIP disabled** — no GeoLite2 database download and no `geoIP` lookups; `edexd` only performs external-IP and TCP-ping probes for the Netstat widget.
- GPU metrics use one persistent `nvidia-smi --loop=2` stream in `edexd`.
- Measured on this machine (i7-3770, 8 threads, Windows 10, performanceMode on, tron, no globe): **6 processes, ≈2.5 % of system CPU (≈20 % of one core), edexd ≈0.7 % of one core and ≈25 MB RSS, ≈490 MB total working set**. See [docs/PERFORMANCE.md](docs/PERFORMANCE.md).

## Evangelion visual mode

The mode is opt-in (`tron` stays the default). Pick `evangelion`, `evangelion-modern` or `evangelion-mono` in **Settings → theme**, save and reload the UI. It restyles the whole interface after [EVA-UI](https://www.ff.bio/ui/evangelion) (amber/vermilion/cel-mint on warm black, instrument frames, hazard tape, halation; zinc/Geist Modern and flat Mono variants, Russian/English captions only) and mounts an **EVA HUD** module on top of the right column: a synchronization monitor built from vanilla ports of EVA-UI's `EvaStatusPlate`, `EvaStatTile`, `EvaScope` and `EvaLevelBars`, driven by real CPU/RAM telemetry. Other themes are unaffected.

Colours are adjustable: duplicate an EVA theme in the **theme editor** (`Ctrl+Shift+T`) and edit its **EVA-палитра** section with live preview, or set the `evaTokens` block in the theme JSON. Accent, alarm, nominal, surfaces, scanlines, glow and grid are all theme tokens.

[![Evangelion mode](media/screenshot_evangelion.png)](docs/EVANGELION_MODE.md)

Details, thresholds, the port mapping and licensing notes: [docs/EVANGELION_MODE.md](docs/EVANGELION_MODE.md).

## Plugins

Plugins live in `%APPDATA%\eDEX-UI\plugins\<id>\` (Windows) or the equivalent userData directory on Linux/macOS.
1. Open the plugin manager (`Ctrl+Shift+E`).
2. Click **Install from folder** and select a folder containing `plugin.json`.
3. The UI reloads and the plugin widgets appear.

An example plugin is available in [`src/plugins/examples/hello-world`](src/plugins/examples/hello-world). The plugin manager also includes **Install AI assistant** and **Install Hello World** buttons.

The AI assistant plugin supports OpenAI-compatible APIs, Ollama (`http://localhost:11434/v1`) and LM Studio (`http://localhost:1234/v1`). API keys are encrypted by `edexd` with Windows DPAPI and never written in plain text. See [docs/AI_PLUGIN.md](docs/AI_PLUGIN.md) for setup details.

**Plugin API 3.0** replaces the old polling `api.systeminfo` object: plugins with the `systeminfo` permission receive `api.telemetry` (`subscribe(topics, cb)` / `snapshot(topics)`) and `api.system.info()`; `api.netstat` no longer has `geoIP`. The full manifest/API reference is in [docs/PLUGINS.md](docs/PLUGINS.md).

> Plugins are trusted code. They run inside the UI and receive the permissions listed in their manifest. Only install plugins you trust. A true sandbox is not implemented yet.

## Configuration

Settings, themes, keyboard layouts and plugins are stored in the Electron `userData` directory:

- Windows: `%APPDATA%\eDEX-UI\`
- Linux: `~/.config/eDEX-UI/`
- macOS: `~/Library/Application Support/eDEX-UI/`

The settings editor is schema-driven (`src/settings.schema.js`). It includes a **Panel layout** section where modules can be enabled, disabled and reordered. Layout changes are applied after a UI reload. `settings.json` is owned by `edexd`: on startup it merges defaults, migrates pre-3.0 settings (globe off, `settingsVersion: 3`) and removes duplicate layout entries.

**GeoIP is disabled in 3.0** and the **network globe is off by default**: the default layout no longer contains `globe`, `globeMode` defaults to `"off"`, and pre-3.0 settings are migrated once (the `globe` entry is removed and `globeMode` set to `"off"`). To bring the globe back, set `globeMode` to `"live"` or `"beauty"` and add the `globe` module in **Settings → Panel layout**; location pins are not available because GeoIP lookups were removed.

## Architecture

3.0 splits the app into a thin Electron window shell and a Rust backend daemon (`edexd`):

- `backend/crates/edexd/` — Rust backend: authenticated loopback WebSocket RPC, push telemetry sampler, ConPTY terminals, filesystem, config/themes/plugins storage, DPAPI secrets, HTTP proxy, external IP/TCP ping, GPU and update checks.
- `backend/crates/edex-protocol/` — shared wire protocol constants/types.
- `src/_boot.js` — thin Electron main: spawns `edexd`, reads the ready handshake, creates the window.
- `src/services/ipc.service.js` — shell-only IPC (window, screens, global shortcuts, clipboard, `shell.open*`, folder dialog, last window state).
- `src/preload.js` — `contextBridge` API exposed as `window.edexShell` (bootstrap + window primitives + bundled read-only assets).
- `src/backend/client.js` — renderer domain client: JSON-RPC over WebSocket, fresh `config.bootstrap`, telemetry subscriptions, publishes `window.edex` and loads `i18n.js` + `_renderer.js`.
- `src/_renderer.js` — UI bootstrap, tabs, settings, shortcuts.
- `src/classes/*` — UI modules (clock, CPU, memory, network, filesystem, terminal client, theme editor, command palette); `evaUi.class.js` + `evaHud.class.js` are the vanilla port of EVA-UI's telemetry components and the EVA HUD module.
- `src/classes/moduleRegistry.class.js` + `src/modules/manifest.js` — panel registry.
- `src/classes/pluginHost.class.js` — plugin loader and permission-scoped API.
- `src/i18n.js` + `src/assets/i18n/*` — localization.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the protocol, data flow and plugin migration details.

## Security

- The renderer runs with `contextIsolation: true`, `nodeIntegration: false` and no Node APIs in UI code; `sandbox: false` only because the preload reads bundled read-only assets and bootstrap values.
- The backend is a per-user child process listening only on `127.0.0.1:<ephemeral>` with a random 256-bit token required on every WebSocket handshake; CSP restricts connections to `ws://127.0.0.1:*`. The old unauthenticated terminal ports (3000+n) are gone.
- Plugin secrets are encrypted with Windows DPAPI per user.
- Plugins are permission-scoped but are not sandboxed. Install only trusted plugins.

Please report vulnerabilities according to [SECURITY.md](SECURITY.md).

## Known limitations

- Windows only in 3.0: `edexd` currently implements Windows backends.
- CPU temperature is often unavailable on Windows (no sensor driver); GPU temperature works through `nvidia-smi`.
- Disk I/O rates are not reported by the `disks` telemetry topic (only usage); the disk widget shows usage bars.
- GeoIP is disabled and the globe is off by default (opt-in, without GeoIP location pins).
- Plugin UI is not sandboxed; permissions are advisory.

## Credits

- Original eDEX-UI by [Gabriel "Squared" Saillard](https://github.com/GitSquared).
- Security-patched fork by [theelderemo](https://github.com/theelderemo).
- Sound effects by [IceWolf](https://soundcloud.com/iamicewolf).
- Globe visualization by [Rob "Arscan" Scanlon](https://github.com/arscan).
- Evangelion visual mode after [EVA-UI](https://www.ff.bio/ui/evangelion) by [spaces_sc](https://x.com/spaces_sc) (MIT); bundled fonts Barlow Condensed, Share Tech Mono, League Gothic, Geist and Geist Mono (SIL OFL 1.1).

## License

GPL-3.0. See [LICENSE](LICENSE).
