# eDEX-UI 3.0.0 — Rust backend (`edexd`), thin Electron shell, push telemetry

Major release: the backend was moved out of Electron into a native Rust daemon, the renderer
talks to it directly through a domain API, GeoIP is disabled and the network globe is off by
default.

## Architecture

- **`edexd.exe` (Rust, ≈4.7 MB)** is now the backend: one authenticated loopback WebSocket
  (`127.0.0.1:<ephemeral>` + random 256-bit token) serving JSON-RPC, push notifications and
  `/terminal/<id>` PTY streams. It owns telemetry, ConPTY terminals, filesystem, config/themes,
  plugin storage, DPAPI secrets, HTTP proxy, external IP / TCP ping, GPU (`nvidia-smi`),
  update checks and logs.
- **Electron is only a window shell**: `_boot.js` spawns `edexd`, reads the ready handshake and
  creates the window; `preload.js` exposes `window.edexShell` (window, screen, global
  shortcuts, clipboard, `shell.open*`, folder dialog, last window state, bundled assets).
  The daemon exits with the shell.
- **Renderer domain client (`backend/client.js`)** fetches a fresh `config.bootstrap` on every
  page load (so Reload UI picks up settings/themes), exposes `window.edex` and loads
  `i18n.js` + `_renderer.js`.
- **Push telemetry**: one sampler with per-topic cadences samples only subscribed topics
  (`cpu`, `mem`, `processes`, `disks`, `net`, `connections`, `gpu`, `thermals`, `battery`).
  Widgets subscribe instead of polling. `performanceMode` multiplies cadences by 3.
- The same daemon is the core for a future Tauri/WebView2 shell; only the shell adapter would
  be replaced.

## GeoIP disabled, globe off by default

- GeoLite2 download/lookup code was removed from the backend; `netstat.geoIP` no longer
  exists. `edexd` still provides external IP and TCP ping for the Netstat widget.
- The network globe is now opt-in: default `globeMode` is `"off"` and `globe` is not in the
  default layout, so the globe module is not mounted. Pre-3.0 settings are migrated once
  (`settingsVersion: 3`, `globeMode: "off"`, `globe` removed from `layout.right`).
- To re-enable the globe: **Settings → globeMode → `live` or `beauty`**, tick **globe** in
  **Panel layout**, save and reload. Location pins are unavailable (no GeoIP).

## Plugin API 3.0 (breaking)

- `api.systeminfo` / `window.si` are gone. Plugins with the `systeminfo` permission get:
  - `api.telemetry.subscribe(topics, callback)` — returns an unsubscribe function.
  - `api.telemetry.snapshot(topics)` — resolves to `{ topic: data }` immediately.
  - `api.system.info()` — static inventory (OS, CPU, memory, GPUs, interfaces, disks, chassis, battery).
- `api.netstat.geoIP` was removed; `externalIP` and `ping` remain.
- `api.secrets` is now encrypted by `edexd` with Windows DPAPI (existing Electron
  `safeStorage` secrets are not migrated; re-enter API keys).
- The bundled **AI assistant** example was migrated to `api.telemetry` / `api.system`.

## Fixed

- Modules no longer mount twice when `settings.layout` contains duplicate ids (deduplicated
  in the registry and in `edexd` on load/save).
- `conninfo` and `cpuinfo` no longer lose DOM references when a sibling module re-creates the
  column.
- New terminal tabs no longer hang on PowerShell startup: output written before the
  renderer attaches (including ConPTY's initial cursor query) is buffered and replayed.
- Netstat picks a physical adapter (Ethernet/Wi-Fi) before VPN/virtual/tunnel adapters.

## Removed from Node

`systeminformation`, `node-pty`, `maxmind`, `geolite2-redist`, `shell-env`, `username`,
`which`, `tail`, `@xterm/addon-attach`, `_multithread.js`, `window.si`, the main-process
services and the unauthenticated terminal servers on ports 3000+n.

## Verified on the installed 3.0.0 build

- **Functional suite: 32/32** (tron/RU boot, no `window.si`, domain API surface,
  11 built-in modules mounted once without globe, geoIP absent/disabled, primary terminal
  command execution, second tab creation/command/close, 3× telemetry cadence, on-demand
  snapshot, `system.info`, adapter ranking, live GPU, Netstat/Conninfo online state, all
  left/right widgets live, filesystem usage bar + block devices view, DPAPI secrets,
  `net.fetch`, `net.stream`, `update.check`, AI plugin load with new API, plugin storage,
  bundled plugin install, keyboard toggle and persistence, sanitized settings save, no
  runtime errors).
- **Evangelion suite: 28/28** (themes, tokens from JSON, HUD, overload path, editor live
  preview/save, custom palette reload, cleanup to `tron`).
- **Default state after update**: theme `tron`, language `ru`, keyboard `ru-RU`,
  `globeMode: "off"`, layout without `globe`, no `#mod_globe`, no `geoIPcache`, no GeoIP
  methods; settings migrated to `settingsVersion: 3`.
- **Performance** (installed build from the desktop shortcut, performanceMode on, 30 s
  sample, i7-3770 / GTX 1660 SUPER): 6 processes, total CPU 19.8 % of one core = **2.5 % of
  system**, `edexd` 0.7 % of one core and **25 MB** RSS, 494 MB total working set.
- **Installer**: `eDEX-UI-Windows-x64.exe` ≈100 MB (was ≈127 MB), ships
  `resources/edexd/edexd.exe`; installed silently, version `3.0.0`, desktop shortcut present.

## Install

Download `eDEX-UI-Windows-x64.exe` and run it. The installer is unsigned; Windows SmartScreen
may warn.

## SHA256

```
87D166EDB2C47A09881486C04395C9B1120521ACDFD1CD13417B316F6AB085B1  eDEX-UI-Windows-x64.exe
```

## Links

- Release: <https://github.com/creator-mine/eDEX-UI-security-patched/releases/tag/v3.0.0>
- Architecture and protocol: [ARCHITECTURE.md](ARCHITECTURE.md)
- Plugins API 3.0: [PLUGINS.md](PLUGINS.md)
- Performance: [PERFORMANCE.md](PERFORMANCE.md)
