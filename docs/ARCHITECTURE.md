# Architecture (eDEX-Nova 4.0)

eDEX-Nova 4.0 is split into a **Tauri 2 / WebView2 shell**, a **Rust backend daemon
(`edexd`)** and a **browser-only renderer**. The renderer talks to `edexd` directly over an
authenticated loopback WebSocket; the shell only owns the window, OS integration, the
one-time data-dir migration and the process lifecycle. There is no Node.js runtime and no
Electron in the installed application.

```
┌──────────────────────── Tauri 2 shell (src-tauri/, Rust) ─────────────────────┐
│ main.rs             migration → spawn edexd → config.bootstrap → init script  │
│ data_migration.rs   %APPDATA%\eDEX-UI → %APPDATA%\eDEX-Nova (atomic, allowlist)│
│ daemon.rs           spawn/handshake/watchdog, one-shot config.bootstrap RPC   │
│ placement.rs        physical-pixel monitor choice + saved window bounds       │
│ window_state.rs     lastWindowState.json (350 ms debounce) + edex:win-event   │
│ commands.rs         shell_* commands invoked by the renderer adapter          │
│ shortcuts.rs        global shortcuts (tauri-plugin-global-shortcut)           │
│ open.rs             openPath / openExternal (http/https only)                 │
│ protocol.rs         fallback edex:// protocol (canonical path whitelist)      │
│ capabilities/       core:event:default for the main window; no plugin permissions   │
└───────────────────────────────────────────────────────────────────────────────┘
        │ initialization_script (top frame only): window.__EDEX_SHELL__ = { wsUrl, paths, settings,
        │   assetsData, lastWindowState, … }
        │ spawn --port 0 --data-dir --assets-dir --version  (token via stdin)
        │       --parent-pid <pid> [--examples-dir]
        ▼
┌──────────────────────── edexd.exe (Rust sidecar, 4.7 MB) ─────────────────────┐
│ WebSocket 127.0.0.1:<ephemeral>?token=<256-bit>                               │
│   /                    JSON-RPC + push notifications                          │
│   /terminal/<id>       binary PTY frames + \0-prefixed JSON control frames    │
│ telemetry (single sampler, per-topic cadence, performanceMode ×3)             │
│ term (ConPTY via portable-pty) · fsops · config/store · plugins               │
│ secrets (DPAPI) · net (fetch/stream/ping/external IP) · gpu (nvidia-smi)      │
│ update check · log                                                            │
└───────────────────────────────────────────────────────────────────────────────┘
        ▲
        │ ws://127.0.0.1:<port>/?token=…   (CSP connect-src ws://127.0.0.1:*)
┌──────────────────────── Renderer (WebView2, http://tauri.localhost) ──────────┐
│ shell/path-win32.js     Node-compatible Windows path helpers (sync)           │
│ shell/adapter-tauri.js  window.edexShell on top of __TAURI__.core + events    │
│ backend/client.js       JSON-RPC client, fresh config.bootstrap, window.edex  │
│ i18n.js + _renderer.js  loaded by client.js after window.edex is ready        │
│ classes/*.class.js      widgets, terminal, filesystem, theme editor, plugins  │
│ assets/*                bundled CSS/fonts/audio, compiled icons/grid globals  │
└───────────────────────────────────────────────────────────────────────────────┘
```

## Processes and lifecycle

1. `data_migration::prepare()` chooses the data directory before anything else runs:
   * `%APPDATA%\eDEX-Nova` if it already has `settings.json` or `.migrated.json`;
   * otherwise migrate `%APPDATA%\eDEX-UI` if that profile has `settings.json`;
   * otherwise create a fresh `%APPDATA%\eDEX-Nova`.
   The legacy directory is never modified or deleted. On any migration error the shell logs
   a warning and runs this session on `%APPDATA%\eDEX-UI`; migration is retried next start.
2. The shell generates a random 256-bit token and spawns
   `edexd --port 0 --data-dir <dir> --assets-dir <assets> --version 4.2.0 --parent-pid <pid> [--examples-dir <dir>]`; the 256-bit token is written to the child's stdin pipe and never passed in argv.
   The packaged layout is `<install dir>\edexd\edexd.exe`; a dev/standalone build uses
   `backend/target/release/edexd.exe` and the repository `src/assets`.
3. `edexd` binds `127.0.0.1:0`, prints `{"event":"ready","port":<n>}` on stdout and watches
   the parent process (it also exits when the shell is killed; the shell kills it on exit
   and before relaunch). The token is never written to logs.
4. The shell performs one `config.bootstrap` RPC over the WebSocket, builds the injected
   bootstrap object, creates a hidden window with an `initialization_script`
   (`window.__EDEX_SHELL__ = …`), applies the physical-pixel placement and shows it.
5. The renderer adapter is ready synchronously. `backend/client.js` then opens its own
   WebSocket and fetches a **fresh** `config.bootstrap` on every page load before injecting
   `i18n.js` and `_renderer.js`; Reload UI therefore always sees current settings/themes.
6. The primary terminal session is reused across UI reloads (see Terminal wire format).
   Closing the window exits the shell, which stops `edexd`. An unexpected `edexd` exit makes
   the shell exit with code 0 and is logged.

## Data directory and migration

| Item | Value |
|---|---|
| User data | `%APPDATA%\eDEX-Nova\` |
| Legacy data (Electron 3.0) | `%APPDATA%\eDEX-UI\` (untouched, acts as backup) |
| WebView2 cache | `%LOCALAPPDATA%\com.creatormine.edex-nova\` (Tauri/WebView2 owned) |
| Migration marker | `%APPDATA%\eDEX-Nova\.migrated.json` (`from`, `at`, `appVersion`, `files`) |

Migration copies only user data, into `%APPDATA%\eDEX-Nova.migrating-<pid>` first, writes
the marker, then atomically renames the temp directory to `%APPDATA%\eDEX-Nova`:

* files: `settings.json`, `shortcuts.json`, `lastWindowState.json`, `plugins.json`,
  `plugin-settings.json`, `plugin-data.json`, `secrets.json`, `versions_log.json`;
* directories (recursively): `themes/`, `keyboards/`, `fonts/`, `plugins/`;
* symlinks/junctions are skipped and never followed;
* Electron/Chromium caches, `geoIPcache`, `Preferences`, `edex.log` and other logs are not
  copied;
* absolute path values inside `settings.json` that point into the legacy directory (for
  example `cwd`) are rewritten to the new directory;
* an incomplete target (no `settings.json` and no marker) is preserved as `eDEX-Nova.incomplete-<timestamp>` and never deleted; migrated `plugins.json` entries are disabled (`enabled:false`, `requiresConfirmation:true`);
* on error the temp directory is removed and the shell falls back to the legacy directory.

DPAPI secrets are user-scoped, not path-scoped, so `secrets.json` works after the move.
`lastWindowState.json` from Electron stores DIP coordinates; Tauri stores physical pixels.
At 100% scaling they are identical; otherwise display matching falls back to
`displayBounds`/`settings.monitor`/primary display. Tauri's own WebView2 cache is unrelated
to the data directory.

## Protocol

Unchanged from 3.0 (see `docs/TAURI_SHELL_CONTRACT.md` for the shell boundary and
`docs/PLUGINS.md` for the plugin API):

* **RPC request**: `{"id": 1, "method": "fs.readdir", "params": {"path": "C:\\"}}`
* **RPC response**: `{"id": 1, "result": [...]}` or `{"id": 1, "error": "message"}`
* **Notification** (no `id`): `{"method": "telemetry.setTopics", "params": {...}}`
* **Server push**: `{"method": "telemetry.snapshot", "params": {"ts": 1797..., "data": {"cpu": {...}}}}`

### Domains

| Domain | Methods / notifications |
| --- | --- |
| `config` | `config.bootstrap`, `settings.save`, `shortcuts.save`, `themes.list/read/save/remove`, `keyboard.getOverride/setOverride`, `theme.getOverride/setOverride` |
| `telemetry` | notification `telemetry.setTopics {topics}`; RPC `telemetry.snapshot {topics}`; server push `telemetry.snapshot` |
| `system` | `system.info` (OS, CPU, memory, GPUs, network interfaces, disks, chassis, battery) |
| `terminal` | `terminal.create {cols, rows, primary}` → `{id, wsUrl}`, `terminal.close {id}`; `/terminal/<id>` WebSocket |
| `fs` | `fs.readFile`, `fs.writeFile`, `fs.readdir`, `fs.stat`, `fs.lstat`; notifications `fs.watch {id, path}`, `fs.unwatch {id}`; push `fs.event {id, event, filename}` |
| `netstat` | `netstat.externalIP {localAddress}`, `netstat.ping {addr, port, localAddress}` (no GeoIP) |
| `net` | `net.fetch {request}`; notifications `net.streamOpen {id, request}`, `net.streamAbort {id}`; pushes `net.chunk/end/error {id, ...}` |
| `gpu` | `gpu.info` |
| `secrets` | `secrets.get/set/delete {scope, key, value?}` |
| `plugins` | `plugins.list`, `setEnabled`, `folder`, `installFromFolder {source}`, `installBundled {name}`, `getSettings/setSettings`, `getData/setData` |
| `update` | `update.check` |
| `log` | notification `log.write {type, content}` |

`settings.save` scales the telemetry sampler (`performanceMode` ×3 cadences), updates the
in-memory settings used for new terminals and persists a sanitized copy. Pre-3.0 settings
are migrated once (`globeMode: "off"`, `globe` removed from layout, `settingsVersion: 3`,
duplicate layout ids removed).

### Telemetry topics

`cpu`, `mem`, `processes`, `disks`, `net`, `connections`, `gpu`, `thermals`, `battery`.
Topics are sampled only while at least one renderer connection is subscribed. Cadences
(normal / `performanceMode`): cpu 1000/3000 ms, mem 1500/4500, net 1000/3000, processes
2000/6000, gpu 2000/6000, thermals 3000/9000, battery 3000/9000, disks 5000/15000,
connections 3000/9000. The single sampler owns `sysinfo::System`, `Networks`, `Disks`,
`Components`, `Users`; widgets subscribe via `window.edex.telemetry.subscribe(topics, cb)`.
`net.interfaces` ranks physical adapters before VPN/virtual ones. Windows backends:
`sysinfo`, persistent `nvidia-smi --loop=2` (with one-shot `nvidia-smi` and WMI PowerShell
fallback), `GetSystemPowerStatus` (battery), `netstat.exe -ano -p tcp` (connections, only
when subscribed).

### Terminal wire format

* Server → client: **binary** frames = raw ConPTY output; **text** frames = JSON control:
  `{"type":"cwd","cwd":...,"fallback":true}`, `{"type":"exit","code":N}`.
* Client → server: text/binary frames = raw keyboard input; text frames starting with a
  NUL `\u0000` byte = JSON control, currently `{"type":"resize","cols":C,"rows":R}`.
* Output produced while no WebSocket client is attached is kept in a 256 KB backlog per
  session and replayed on attach (required because ConPTY sends an initial `ESC[6n` cursor
  query and blocks until the terminal answers).
* The primary session (`terminal.create {primary:true}`) is reused across UI reloads.
  Exiting it emits `exit` and the renderer quits the app; extra tabs are independent
  sessions closed with `terminal.close`.

## Renderer wiring and shell boundary

The complete `window.edexShell` surface, its Tauri command/event mapping and the sync→async
changes are documented in `docs/TAURI_SHELL_CONTRACT.md`. Summary:

* `window.__EDEX_SHELL__` is injected by Rust before any page script: `wsUrl`, `version`,
  `argv`, `platform`, `versions`, `paths`, `settings`, `shortcuts`, `themes`, `keyboards`,
  `fonts`, `overrides`, `username`, `uptimeSec`, `assetsPath`, `assetsData` (i18n
  dictionaries + boot log) and `lastWindowState`.
* `src/shell/path-win32.js` reimplements the Node `path.win32` subset synchronously and is
  differentially tested against Node (`scripts/test-path-win32.js`, 4 922 cases).
* `src/shell/adapter-tauri.js` builds `window.edexShell` using the global Tauri API
  (`window.__TAURI__.core.invoke` / `convertFileSrc`, `window.__TAURI__.event.listen`), so
  no `@tauri-apps/api` JavaScript bundle is shipped. `win.on("resize", cb)` receives the
  payload `{type, size, bounds, isFullScreen, isMaximized, displayId}`.
* Tauri commands: `shell_win_*` (minimize/fullscreen/maximize/size/bounds/devtools),
  `shell_get_displays`, `shell_clipboard_read_text/write_text`, `shell_open_path`,
  `shell_open_external`, `shell_pick_folder`, `shell_shortcuts_register/unregister_all`,
  `shell_last_window_state_save`, `shell_app_focus/quit/relaunch`. Window events are emitted
  as `edex:win-event`; shortcut triggers as `edex:shortcut-trigger`.
* Renderer edits made for Tauri: `toggleFullScreen` is async, the resize handler uses the
  event payload, clipboard paste awaits `clipboard.readText`, settings await
  `screen.getAllDisplays()`, the welcome line uses `app.runtimeLabel` (`WebView2 <ver>`),
  plugin CSS/JS URLs go through `convertFileSrc(..., "asset")`, and the copy command falls
  back to the shell clipboard when `document.execCommand("copy")` is refused.
* Bundled assets stay on the frontend origin (`assets/...`, `vendor-runtime/...`).
  `icons/file-icons.json` (3.25 MB) and `misc/grid.json` (0.96 MB) are compiled by
  `scripts/prebuild-web.js` into classic JS globals (`__EDEX_FILE_ICONS__`,
  `__EDEX_GRID__`); `backend/client.js` is unchanged. `scripts/prebuild-web.js` stages the
  renderer into `prebuild-web/` (gitignored), rewrites the two `node_modules/` references to
  `vendor-runtime/`, creates `index.html` from `ui.html`, and minifies JS/CSS with
  `prebuild-minify.js`.
* **Asset protocol**: Tauri's asset protocol serves user fonts and plugins. The scope is
  granted at runtime in Rust to exactly `%APPDATA%\eDEX-Nova\fonts` and `...\plugins`
  (recursive), never the whole data directory. A fallback custom protocol `edex://`
  (`http://edex.localhost/<encoded path>` on Windows) is also registered; it canonicalizes
  paths, serves only files below the same two roots and returns 403 for outside files and
  traversal.

## Window placement and state

* Placement works in physical pixels: display selection order is saved `displayId` →
  matching `displayBounds` → `settings.monitor` index → nearest display to saved display
  center → primary display. Fullscreen is forced unless `allowWindowed` is true;
  `forceFullscreen` overrides it; otherwise saved `useFullscreen !== false` wins.
* Windowed bounds are reused when they intersect the chosen display, otherwise the display
  bounds are used. Maximized windowed state is restored after showing.
* `set_size` in Tauri changes the inner size, while Electron's window bounds are outer
  pixels; `placement::set_outer_size` subtracts the non-client frame delta so all shell
  commands, placement and `lastWindowState` use outer pixels consistently.
* `window_state.rs` listens to resize/move/focus/scale events, restores saved windowed
  bounds when leaving fullscreen (with a short guard against Windows/Tauri restoring their
  own pre-fullscreen placement), emits `edex:win-event` and persists
  `lastWindowState.json` with a 350 ms debounce and an atomic write; closing flushes
  immediately. `settings.keepGeometry` continues to enforce 16:9 in windowed mode through
  the renderer's resize handler.

## Security model

* No Node.js runtime in the renderer. WebView2 loads only `http://tauri.localhost` assets;
  Tauri commands are app-defined `shell_*` functions with validated arguments.
* CSP is set in `src-tauri/tauri.conf.json` and sent as a response header. It restricts
  scripts/styles/fonts/media/connections to the frontend origin, `http://asset.localhost`,
  `http://edex.localhost`, `ipc:`/`http://ipc.localhost` and `ws://127.0.0.1:*`.
  Inline JS handlers/action strings were moved to `addEventListener`/delegation; `script-src`
  no longer contains `'unsafe-inline'` and `dangerousDisableAssetCspModification` was removed.
  `style-src 'unsafe-inline'` remains for inline style attributes and xterm's dynamic `<style>`
  element (documented residual).
* Path/URL inputs to commands are validated: window dimensions/coordinates are finite and
  bounded; `openExternal` accepts only `http`/`https` (`file:`, `javascript:`, custom
  schemes are rejected); `openPath` opens files only inside `%APPDATA%\eDEX-Nova` with a
  non-executable extension allowlist (`json,txt,log,md,pdf,png,jpg,jpeg,gif,bmp,webp`) and
  directories only in Explorer. Clipboard, folder dialog, shortcuts and `open*` are
  implemented in Rust.
* The WebSocket token is required for RPC and terminal endpoints, is passed to `edexd` via
  stdin (not argv), is not logged, and browser connections must send an allowed `Origin`
  (`http://tauri.localhost`, `https://tauri.localhost`, `tauri://localhost`; `rpc_once`
  sends the first). The old fixed unauthenticated terminal ports (3000+n) are gone; the
  daemon listens on loopback only, caps connections (32) and is watched by `--parent-pid`
  plus the shell watchdog.
* Plugin secrets are encrypted with Windows DPAPI (`CryptProtectData`) per user;
  `secrets.json` stores base64 ciphertext only, with a process mutex and atomic
  temp+fsync+rename writes; a corrupted store is reported and never overwritten. Plugins run
  in an opaque-origin sandboxed iframe (`sandbox="allow-scripts allow-modals"`, own CSP with
  `connect-src 'none'`, `frame-src 'none'`, `worker-src 'none'`) behind a postMessage API.
  Tauri globals and `window.__EDEX_SHELL__` are removed/blocked in the sandbox (bootstrap is
  also guarded by `window.top === window`); parent DOM/localStorage are unreachable. Every
  plugin gets a per-plugin capability token (`plugins.issueCapability`); `edexd` enforces
  method permissions, forces secret/settings/data scopes to the plugin id and confines
  `fs.*` to the plugin directory. Clipboard read is not exposed to plugins. New plugins are
  installed disabled; migrated plugins are disabled pending confirmation.
* Single instance is enforced by `tauri-plugin-single-instance`; launching the exe again
  focuses the existing window.

## Source layout

```
src-tauri/
  Cargo.toml, build.rs, tauri.conf.json, capabilities/default.json, icons/icon.ico
  src/{main,data_migration,daemon,placement,window_state,commands,shortcuts,open,protocol}.rs
src/
  shell/{adapter-tauri.js,path-win32.js}
  backend/client.js, i18n.js, _renderer.js, ui.html, settings.schema.js
  classes/*, modules/*, assets/*, plugins/examples/*
scripts/
  prebuild-web.js, prebuild-minify.js, collect-artifact.js, test-path-win32.js
tests/
  run-tests.js + native-harness.js (isolated Windows runner), functional.js (34 checks), eva.js (19 checks)
backend/
  crates/edex-protocol, crates/edexd/{main,rpc,telemetry,term,config,fsops,plugins,secrets,net,gpu,win}.rs
```

## Build

* Backend: `npm run build:backend` (`cargo build --release --manifest-path backend/Cargo.toml`).
* Frontend staging: `npm run web:stage` (`node scripts/prebuild-web.js`, also runs as
  Tauri `beforeBuildCommand`). Requires `src/node_modules` (`npm --prefix src install --omit=optional`;
  the optional `canvas` dependency of `pdfjs-dist` is Node-only and unused by the renderer).
* Release build: `npm run package:windows` = `npm run build:backend && tauri build` followed
  by `scripts/collect-artifact.js` (Tauri NSIS bundle → `dist/eDEX-Nova-Windows-x64.exe`).
* Tauri resources (mapped in `tauri.conf.json`): `edexd/edexd.exe`, `assets/themes`,
  `assets/kb_layouts`, `assets/fonts`, `assets/i18n`, `assets/misc/boot_log.txt`,
  `plugins/examples`. The installed app at `%LOCALAPPDATA%\eDEX-Nova` is ~20 MB on disk;
  the NSIS installer is ~11 MB (downloads the WebView2 bootstrapper only when the runtime is
  missing).
* CI (`.github/workflows/build-binaries.yaml`): Node 20, Rust stable, `npm ci`,
  `npm ci --prefix src --omit=optional`, `npm run package:windows`, uploads
  `dist/eDEX-Nova-Windows-x64.exe`.
* Vendor bundle (only when changing `src/vendor.entry.js`): `cd src && npm run build:vendor`.
* Tests: `cargo test` backend (15) and src-tauri (19), `npm run test:path` (4 922 path
  comparisons), `npm run test:theme` / `test:dashboards` / `test:native-harness` and the
  Chromium suites (`node tests/eva-chromium.js`, `node tests/hardware-chromium.js prebuild-web`);
  `npm run test:functional` / `test:eva` / `test:e2e` drive the built exe over CDP in a
  disposable Windows profile.

## Phase 8 hardening (4.1.0)

The external audit findings (SEC-01..SEC-27) were addressed in 4.1.0; see
`docs/AUDIT_4.0.0.md` and `TODO.md` for the detailed status and residual items.
Security-relevant changes: stdin token, strict WebSocket Origin allowlist, network policy
(HTTPS-only remote, DNS pin/private-range blocking, explicit local AI allowlist, no
redirects), sandboxed plugin iframes with server-side capability sessions and scoped
secrets/fs, clipboard isolation, strict `script-src` without `'unsafe-inline'`,
hidden-by-default update/external-IP lookups with settings-UI toggles, bounded RPC/streams/
files/terminals, atomic secrets/plugin install, preservation/backup of incomplete migration
targets, plugin disabling on migration, safer `open_path`, and CI audit/attestation
workflows. Signature (Authenticode) and strict `style-src` remain open.
