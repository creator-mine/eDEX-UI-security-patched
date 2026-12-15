# eDEX-UI

A cross-platform, customizable science-fiction terminal emulator and system monitor.

This repository is a community fork of [eDEX-UI](https://github.com/GitSquared/edex-ui), originally archived in October 2021. It keeps the original look and feel, applies security fixes and modernizes the stack for current Electron/Node versions.

## What is new in this fork

- **Electron 37 + secure renderer**: `contextIsolation: true`, `nodeIntegration: false`, a curated `preload` bridge and no direct Node access from the UI.
- **Module registry**: every panel is a module with an id, slot, order and settings; panels can be enabled/disabled and reordered from the settings editor.
- **Plugin system**: install plugins from a folder, enable/disable them, inspect permissions and register widgets/commands. See [docs/PLUGINS.md](docs/PLUGINS.md).
- **New system widgets**: GPU load/VRAM/temperature (NVIDIA via `nvidia-smi`), disk usage, thermal overview.
- **Dynamic terminal tabs**: no 5-tab limit, dynamic port allocation, close/rename, `Ctrl+T`, `Ctrl+Shift+W`, `Ctrl+1..9`.
- **Command palette**: `Ctrl+Shift+O` — tabs, settings, themes, plugins and plugin commands.
- **Theme editor**: live preview, save/duplicate/delete themes, `Ctrl+Shift+T`.
- **Evangelion visual mode** (opt-in): three EVA-UI-inspired themes (`evangelion`, `evangelion-modern`, `evangelion-mono`) with editable palettes, a React-free port of EVA-UI telemetry components and a live `EVA HUD` module. See [docs/EVANGELION_MODE.md](docs/EVANGELION_MODE.md).
- **RU localization**: `language` setting with English/Russian dictionaries.
- **node-pty 1.1.0**: N-API prebuilds, so Windows builds no longer need to compile `node-pty`.

## Screenshots

![eDEX-UI](media/screenshot_fork.png)
![eDEX-UI Blade](media/screenshot_blade.png)

## Download

Pre-built Windows installer: [latest release](https://github.com/creator-mine/eDEX-UI-security-patched/releases/latest).

## Installation

### Windows (from source)

Requirements:

- Node.js 20+ (Node 22/24 works)
- Python 3.12+ (only needed if a native module has to be rebuilt)
- Visual Studio Build Tools 2022 with the C++ workload **only if** a native rebuild is required. This fork uses `node-pty` 1.1.0 N-API prebuilds, so a normal install does not compile anything.

```powershell
git clone https://github.com/creator-mine/eDEX-UI-security-patched.git
cd eDEX-UI-security-patched
npm install
cd src
npm install
cd ..
npm start
```

If you ever need to rebuild native modules, install the **Desktop development with C++** workload plus the **Spectre-mitigated libraries** component, then run `npx @electron/rebuild -f -w node-pty` from `src`.

### Linux / macOS (from source)

```bash
git clone https://github.com/creator-mine/eDEX-UI-security-patched.git
cd eDEX-UI-security-patched
npm run install-linux   # or npm run install-darwin
npm start
```

Build installers with `npm run build-windows`, `npm run build-linux` or `npm run build-darwin`. See [docs/RELEASE.md](docs/RELEASE.md) for the packaging and release checklist.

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

- **Settings → performanceMode** — 3x slower polling, 2 `systeminformation` workers, background throttling.
- **Settings → globeMode** — `live` (data), `beauty` (baked low-FPS rotation), `off`.
- GPU metrics use one persistent `nvidia-smi` stream; `systeminformation` calls are cached and shared.
- See [docs/PERFORMANCE.md](docs/PERFORMANCE.md) for measured numbers and details.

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

The AI assistant plugin supports OpenAI-compatible APIs, Ollama (`http://localhost:11434/v1`) and LM Studio (`http://localhost:1234/v1`). API keys are stored with Electron `safeStorage` and never written in plain text. See [docs/AI_PLUGIN.md](docs/AI_PLUGIN.md) for setup details.

The full manifest/API reference is in [docs/PLUGINS.md](docs/PLUGINS.md).

> Plugins are trusted code. They run inside the UI and receive the permissions listed in their manifest. Only install plugins you trust. A true sandbox is not implemented yet.

## Configuration

Settings, themes, keyboard layouts and plugins are stored in the Electron `userData` directory:

- Windows: `%APPDATA%\eDEX-UI\`
- Linux: `~/.config/eDEX-UI/`
- macOS: `~/Library/Application Support/eDEX-UI/`

The settings editor is schema-driven (`src/settings.schema.js`). It includes a **Panel layout** section where modules can be enabled, disabled and reordered. Layout changes are applied after a UI reload.

## Architecture

A short overview:

- `src/_boot.js` — Electron main process, window creation, terminal backend, service registration.
- `src/preload.js` — `contextBridge` API exposed to the renderer as `window.edex`.
- `src/services/*` — main-process services (settings, filesystem, netstat, GPU, plugins, updates).
- `src/_renderer.js` — UI bootstrap, tabs, settings, shortcuts.
- `src/classes/*` — UI modules (clock, CPU, memory, network, globe, filesystem, terminal, theme editor, command palette); `evaUi.class.js` + `evaHud.class.js` are the vanilla port of EVA-UI's telemetry components and the EVA HUD module.
- `src/classes/moduleRegistry.class.js` + `src/modules/manifest.js` — panel registry.
- `src/classes/pluginHost.class.js` — plugin loader and permission-scoped API.
- `src/i18n.js` + `src/assets/i18n/*` — localization.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for details.

## Security

- The renderer runs with `contextIsolation: true`, `nodeIntegration: false` and `sandbox: false` (the preload needs Node to read local files).
- All privileged operations go through the preload bridge and validated IPC handlers.
- WebSocket terminal connections keep the origin validation introduced by the security-patched fork.
- Plugins are permission-scoped but are not sandboxed. Install only trusted plugins.

Please report vulnerabilities according to [SECURITY.md](SECURITY.md).

## Known limitations

- CPU temperature is often unavailable on Windows (no sensor driver); GPU temperature works through `nvidia-smi`.
- Disk I/O rates depend on `systeminformation`; on some Windows systems only disk usage is available.
- Plugin UI is not sandboxed; permissions are advisory.

## Credits

- Original eDEX-UI by [Gabriel "Squared" Saillard](https://github.com/GitSquared).
- Security-patched fork by [theelderemo](https://github.com/theelderemo).
- Sound effects by [IceWolf](https://soundcloud.com/iamicewolf).
- Globe visualization by [Rob "Arscan" Scanlon](https://github.com/arscan).
- Evangelion visual mode after [EVA-UI](https://www.ff.bio/ui/evangelion) by [spaces_sc](https://x.com/spaces_sc) (MIT); bundled fonts Barlow Condensed, Share Tech Mono, League Gothic, Geist and Geist Mono (SIL OFL 1.1).

## License

GPL-3.0. See [LICENSE](LICENSE).
