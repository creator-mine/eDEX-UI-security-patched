# eDEX-Nova

A customizable science-fiction terminal emulator and system monitor for Windows — a
**Tauri 2 / WebView2** window shell on top of a **Rust `edexd` backend**, with **no Electron
and no Node.js runtime**.

**eDEX-Nova 4.2.0** is the Electron-free continuation of
[creator-mine/eDEX-UI-security-patched](https://github.com/creator-mine/eDEX-UI-security-patched),
a community fork of [eDEX-UI](https://github.com/GitSquared/edex-ui) originally created by
Gabriel “Squared” Saillard (archived upstream in October 2021). The original look and feel,
the GPLv3 license and attribution are preserved; the UI is the familiar eDEX terminal
dashboard, now in a much smaller native shell.

## What is new in 4.2.0

- **Theme editor with live preview:** recolor open terminals without reconnecting PTYs, plus presets, gallery, HSV controls, recent/favorite colors, EyeDropper support, palette JSON import/export, independent UI colors and EVA palette fields. See [docs/RELEASE_NOTES_4.2.0.md](docs/RELEASE_NOTES_4.2.0.md).
- **HARDWARE and SECURITY centers:** isolated WebView2 windows with their own capabilities and CSP. HARDWARE adds live per-topic freshness, hardware inventory, extended NVIDIA metrics, disk rates, gap-aware history and alerts; SECURITY adds read-only Windows protection checks, bundled `edexd` hash verification, privacy/plugin overview and a bounded exportable event journal. See [docs/INTEGRATION_PREVIEW_RU.md](docs/INTEGRATION_PREVIEW_RU.md).
- **Evangelion HUD:** three MAGI cards, measured history with gaps, time-based alerts and an opt-in simulated Demo (overheat/missing/recovery) isolated from live data.
- **AI Assistant 1.2.2:** per-Base-URL encrypted key and history (legacy unscoped data stays local), consent-gated read-only diagnostics with exact preview and one-time approval, reviewed terminal-selection explanation, interface-language replies, bounded history and temperature validation. See [docs/AI_PLUGIN.md](docs/AI_PLUGIN.md).
- **Backend fixes:** chunk-safe UTF-8 streaming in `edexd`, per-source hardware freshness and accurate unknown/no-battery/0% power states; formatted Rust workspaces and isolated native/Chromium test harnesses.

## What is new in 4.1.1

- Patch release over 4.1.0: fixed SemVer comparison in the update checker (no false update notices for older releases, prerelease versions ordered correctly), restored the valid `en-WORKMAN.json` keyboard layout, and fixed the sandbox iframe's `augmented-ui.css` path in staged/packaged builds. Added `npm run test:release-ui` regression tests. See [docs/RELEASE_NOTES_4.1.1.md](docs/RELEASE_NOTES_4.1.1.md).

## What is new in 4.1

- **Security hardening release** addressing the external audit findings: sandboxed plugin iframes with server-side per-plugin capability sessions, clipboard isolation, strict `script-src` without `'unsafe-inline'`, token via stdin and WebSocket Origin allowlist, HTTPS-only remote proxy with DNS pinning/private-range blocking and explicit local AI allowlist, opt-in external IP/update lookups, safer `open_path`, backup/disable behavior for migration, atomic plugin installs and DPAPI secrets, bounded RPC/stream resources, and CI audit/attestation workflows. See [docs/RELEASE_NOTES_4.1.0.md](docs/RELEASE_NOTES_4.1.0.md).
- **Plugin and privacy behavior changes:** new/migrated plugins are disabled until explicitly enabled; remote AI providers require HTTPS (local HTTP only via `localNetworkAllowlist`); external IP lookup and update checks are off until enabled in Settings.

## What is new in 4.0

- **Electron replaced by Tauri 2 + WebView2.** The installed app is ~20 MB, the NSIS installer
  is ~11 MB instead of ~100 MB, the executable is `eDEX-Nova.exe`, the shortcut is
  `eDEX-Nova.lnk`, and the renderer has no Node.js access at all.
- **The Rust `edexd` backend is kept**: telemetry, ConPTY terminals, filesystem, config,
  plugins, DPAPI secrets, network proxy/diagnostics, GPU and update checks are unchanged
  (authenticated loopback WebSocket with a random 256-bit token).
- **Same domain API**: `window.edex` and the plugin API 3.0 are unchanged. The Electron
  `preload.js` bridge (`window.edexShell`) is reimplemented as a thin JS adapter
  (`src/shell/adapter-tauri.js`) over Tauri commands/events; `path.*` is a Node-compatible
  `path.win32` implementation tested against Node.
- **New data directory with one-time migration**: `%APPDATA%\eDEX-Nova` is created by
  atomically migrating settings, themes, keyboards, fonts, plugins, DPAPI secrets and window
  state from `%APPDATA%\eDEX-UI`. The old directory is left untouched as a backup, Electron
  3.0 can coexist with eDEX-Nova, and a failed migration falls back to the old directory for
  that run.
- **Hardened shell**: CSP with explicit origins, asset protocol scoped to the user
  `fonts/` and `plugins/` directories, a fallback `edex://` protocol with canonical-path
  whitelist, validated window arguments, and `openExternal` limited to `http`/`https`.
- **Everything from 3.0 stays**: push-based telemetry (`telemetry.subscribe/snapshot`,
  `system.info`), opt-in Evangelion mode with editable palettes and a live EVA HUD,
  Russian localization and `ru-RU` keyboard with Alt+Shift layout following, dynamic
  terminal tabs, command palette, theme editor, GPU/disk/thermal widgets, AI assistant
  plugin, and **GeoIP disabled with the network globe off by default**.
- **Electron 3.0.0 is still available** on the
  [v3.0.0 release](https://github.com/creator-mine/eDEX-UI-security-patched/releases/tag/v3.0.0)
  if you need to roll back.

## Screenshots

![eDEX-Nova 4.0.0](media/screenshot_v4.png)
![eDEX-UI Blade](media/screenshot_blade.png)

## Download

Windows 10/11 x64 installer:
[latest release](https://github.com/creator-mine/eDEX-UI-security-patched/releases/latest)
(`eDEX-Nova-Windows-x64.exe`).

## Installation

### Windows (end user)

1. Run `eDEX-Nova-Windows-x64.exe`.
2. If Microsoft Edge WebView2 Runtime is missing, the installer bootstraps it automatically
   (Windows 11 and up-to-date Windows 10 already have it).
3. Launch **eDEX-Nova** from the desktop or Start Menu shortcut.

On first start eDEX-Nova migrates your eDEX-UI 3.0 profile from `%APPDATA%\eDEX-UI` to
`%APPDATA%\eDEX-Nova`. The old directory is not modified or deleted; after checking that
themes, plugins and secrets arrived, you may uninstall Electron eDEX-UI manually. If the
migration fails, eDEX-Nova logs a warning and runs on the old directory this time.

The installer is not code-signed, so Windows SmartScreen may ask for confirmation.

### Windows (from source)

Requirements:

- Windows 10/11 x64 with WebView2 Runtime (present on Windows 11).
- Rust stable with the MSVC toolchain (`rustup`, `x86_64-pc-windows-msvc` + Visual Studio
  Build Tools C++ linker) to build `edexd.exe` and the Tauri shell.
- Node.js 20+ **only for build tooling** (staging, minification, `@tauri-apps/cli`). Node is
  not shipped or required at runtime. NSIS is downloaded automatically by Tauri.

```powershell
git clone https://github.com/creator-mine/eDEX-UI-security-patched.git
cd eDEX-UI-security-patched
npm install
npm --prefix src install --omit=optional
npm run package:windows   # backend + renderer staging + Tauri NSIS build + dist/eDEX-Nova-Windows-x64.exe
```

Useful scripts:

| Script | Purpose |
|---|---|
| `npm run build:backend` | `cargo build --release --manifest-path backend/Cargo.toml` |
| `npm run web:stage` | stage/minify the renderer into `prebuild-web/` |
| `npm run shell:build` | backend + `tauri build` (leaves the installer under `src-tauri/target/release/bundle/nsis/`) |
| `npm run package:windows` | `shell:build` + copy the NSIS installer to `dist/eDEX-Nova-Windows-x64.exe` |
| `npm run test:shell` | Rust unit tests (migration, placement, protocol, open validation) |
| `npm run test:path` | `path-win32.js` differential test against Node `path.win32` (4 922 cases) |
| `npm run test:theme` / `test:dashboards` | theme palette and hardware/dashboard/harness unit checks |
| `npm run test:native-harness` | native runner/profile/CDP harness unit checks |
| `npm run test:functional` / `test:eva` / `test:e2e` | launch the built exe through the isolated native runner and run the WebView2 suites (functional 34 + EVA 19 checks) |
| `npm run test:release-ui -- --staged` | keyboard layouts, update checker and staged sandbox CSS checks |

The app is **Windows-first**: `edexd` implements Windows backends (ConPTY, DPAPI,
`nvidia-smi`, `netstat.exe`, `GetSystemPowerStatus`). The protocol and renderer are portable,
but Linux/macOS are not part of the 4.0 release.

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
| `F11` | Toggle fullscreen (if windowed mode is allowed in Settings) |

Global shortcuts are registered by the Rust shell; see [docs/SHORTCUTS.md](docs/SHORTCUTS.md).

## Performance

- **Single push-based sampler in Rust** (`edexd`): one task samples only the topics some
  widget subscribed to and pushes snapshots; there are no per-widget pollers and no Node
  `systeminformation` workers.
- **`performanceMode`** multiplies every telemetry cadence by 3 (for example CPU 1000 → 3000
  ms).
- **`globeMode`** is `off` by default (the globe module is not mounted, no GeoIP lookups);
  opt in with `live` (data) or `beauty` (baked low-FPS rotation) and add the `globe` module
  in Panel layout.
- **GeoIP disabled** — no GeoLite2 database download, no `netstat.geoIP`; only external-IP
  and TCP-ping probes remain for the Netstat widget.
- **Tauri/WebView2 shell** removes Electron from the installer and runtime and roughly
  halves idle CPU in the 30 s measurement; WebView2 still runs several helper processes
  and the working set is comparable to the Electron 3.0 build (see
  [docs/PERFORMANCE.md](docs/PERFORMANCE.md)).

Measured numbers for 4.0.0 on this machine are in [docs/PERFORMANCE.md](docs/PERFORMANCE.md).

## Evangelion visual mode

The mode is opt-in (`tron` stays the default). Pick `evangelion`, `evangelion-modern` or
`evangelion-mono` in **Settings → theme**, save and reload the UI. It restyles the whole
interface after [EVA-UI](https://www.ff.bio/ui/evangelion) (amber/vermilion/cel-mint on warm
black, instrument frames, hazard tape, halation; zinc/Geist Modern and flat Mono variants,
Russian/English captions only) and mounts an **EVA HUD** module on top of the right column:
a MAGI overview, rolling 60-second scope and event timeline driven by push telemetry.
It uses vanilla DOM/SVG ports of EVA-UI components and includes a local, isolated demo
for all three palettes.

Colours are adjustable: duplicate an EVA theme in the **theme editor** (`Ctrl+Shift+T`) and
edit its **EVA-палитра** section with live preview, or set the `evaTokens` block in the theme
JSON. Accent, alarm, nominal, surfaces, scanlines, glow and grid are all theme tokens.
Details: [docs/EVANGELION_MODE.md](docs/EVANGELION_MODE.md).

## Plugins

Plugins live in `%APPDATA%\eDEX-Nova\plugins\<id>\` (migrated from `%APPDATA%\eDEX-UI`)
and are loaded as trusted in-renderer code via the scoped asset protocol.

1. Open the plugin manager (`Ctrl+Shift+E`).
2. Click **Install from folder** and select a folder containing `plugin.json`.
3. The UI reloads and the plugin widgets appear.

Examples are in [`src/plugins/examples/hello-world`](src/plugins/examples/hello-world) and
[`src/plugins/examples/ai-assistant`](src/plugins/examples/ai-assistant); the plugin manager
also has **Install AI assistant** and **Install Hello World** buttons. API keys are encrypted
by `edexd` with Windows DPAPI and never written in plain text. See
[docs/AI_PLUGIN.md](docs/AI_PLUGIN.md) and [docs/PLUGINS.md](docs/PLUGINS.md).

**Plugin API 3.0** (unchanged in 4.0): plugins with the `systeminfo` permission receive
`api.telemetry.subscribe/snapshot` and `api.system.info()`; `api.systeminfo` and
`api.netstat.geoIP` no longer exist; `window.si` is not available.

> Plugins run in an opaque-origin sandboxed iframe with a narrow postMessage API and a
> per-plugin backend capability. Only install plugins you trust: permissions listed in a
> manifest are enforced server-side, but a plugin still executes its own code.

## Configuration

Settings, themes, keyboard layouts, plugins, fonts and secrets are stored in the eDEX-Nova
data directory:

- Windows: `%APPDATA%\eDEX-Nova\`
- Migrated once from `%APPDATA%\eDEX-UI\` (legacy directory untouched; see
  [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#data-directory-and-migration))

The settings editor is schema-driven (`src/settings.schema.js`) and includes a **Panel
layout** section where modules can be enabled, disabled and reordered (applied after UI
reload). `settings.json` is owned by `edexd`: on startup it merges defaults, migrates
pre-3.0 settings (globe off, `settingsVersion: 3`) and removes duplicate layout entries.

**GeoIP is disabled and the network globe is off by default**: the default layout does not
contain `globe`, `globeMode` defaults to `"off"`, and old settings are migrated once. To
bring the globe back, set `globeMode` to `"live"` or `"beauty"` and add the `globe` module in
**Settings → Panel layout**; location pins are unavailable because GeoIP was removed.

## Architecture

eDEX-Nova 4.0 is a thin Tauri 2 / WebView2 shell, a Rust `edexd` daemon, and a browser-only
renderer:

- `src-tauri/src/` — Rust shell: one-time data migration, `edexd` spawn/handshake/watchdog,
  physical-pixel monitor placement and window state, `shell_*` commands, global shortcuts,
  `openPath`/`openExternal`, fallback `edex://` protocol.
- `src/shell/adapter-tauri.js` — `window.edexShell` adapter using `window.__TAURI__` and the
  bootstrap object injected by Rust; `src/shell/path-win32.js` — Windows path helpers.
- `backend/crates/edexd/` — Rust backend: authenticated loopback WebSocket RPC, push
  telemetry sampler, ConPTY terminals, filesystem, config/themes/plugins storage, DPAPI
  secrets, HTTP proxy, external IP/TCP ping, GPU and update checks.
- `backend/crates/edex-protocol/` — shared wire protocol constants/types.
- `src/backend/client.js` — renderer domain client: JSON-RPC over WebSocket, fresh
  `config.bootstrap`, telemetry subscriptions, publishes `window.edex` and loads `i18n.js` +
  `_renderer.js`.
- `src/_renderer.js`, `src/classes/*`, `src/modules/manifest.js` — UI bootstrap, widgets,
  terminal client, filesystem, command palette, theme editor, EVA components, plugin host.
- `scripts/prebuild-web.js` — stages/minifies the renderer, compiles large JSON assets to JS
  globals, copies only runtime browser libraries under `vendor-runtime/`.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for lifecycle, protocol, shell commands,
migration details, security model and build layout;
[docs/TAURI_SHELL_CONTRACT.md](docs/TAURI_SHELL_CONTRACT.md) documents the shell API.

## Security

- No Node.js runtime in the renderer; WebView2 loads only bundled assets from
  `http://tauri.localhost`.
- CSP is injected by Tauri (`src-tauri/tauri.conf.json`) and restricts scripts, styles,
  fonts, media and connections to the frontend, asset protocol origins and `ws://127.0.0.1:*`.
- User fonts and plugin files are served only from the scoped user data subdirectories;
  fallback `edex://` rejects traversal and files outside them.
- `openExternal` accepts only `http://` and `https://`; window bounds/dimensions are
  validated before use.
- Plugin secrets are encrypted with Windows DPAPI per user; the daemon WebSocket requires a
  random 256-bit token and listens on loopback only.
- Plugins run in a sandboxed iframe (no DOM/window.edex/Tauri IPC access) with server-side
  capability checks, scoped secrets and plugin-directory-only filesystem access; clipboard
  reading is not exposed to plugins. New plugins are installed disabled until enabled.
- Privacy defaults: external IP lookup and update checks are opt-in settings; local AI
  providers are restricted to an explicit allowlist with HTTPS required for remote hosts.

Report security issues as described in [SECURITY.md](SECURITY.md).

## Credits and license

- Original eDEX-UI by **Gabriel “Squared” Saillard** — https://github.com/GitSquared/edex-ui
- Community fork lineage: `creator-mine/eDEX-UI-security-patched` (3.0.0 added the Rust
  `edexd` backend; 4.0.0 replaced Electron with Tauri 2 / WebView2)
- EVA visual mode is inspired by [EVA-UI](https://www.ff.bio/ui/evangelion); see
  [docs/EVANGELION_MODE.md](docs/EVANGELION_MODE.md) for attribution.

Licensed under **GPL-3.0** (see [LICENSE](LICENSE)); copyright and attribution notices are
preserved.
