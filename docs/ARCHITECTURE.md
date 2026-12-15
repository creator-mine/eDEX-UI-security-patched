# Architecture (3.0)

Since 3.0 eDEX-UI is split into a **thin native window shell** and a **Rust backend daemon**.
The renderer (HTML/CSS/JS UI) talks to the daemon directly; Electron no longer owns any
business logic and is only the current shell implementation (a Tauri/WebView2 shell can
replace it later without touching `edexd` or the UI).

```
┌──────────────────────────── Electron main (shell) ────────────────────────────┐
│ src/_boot.js       spawn edexd, read handshake, create the window            │
│ src/services/ipc.service.js   window / screen / global shortcuts / clipboard  │
│                               shell.open*, folder dialog, lastWindowState    │
│ src/preload.js     window.edexShell: bootstrap {wsUrl, version, argv, paths}  │
│                               + read-only bundled assets + window primitives │
└───────────────────────────────────────────────────────────────────────────────┘
                                │ spawn (parent-pid watchdog) + handshake on stdout
                                ▼
┌──────────────────────────── edexd.exe (Rust, sidecar) ────────────────────────┐
│ WebSocket 127.0.0.1:<ephemeral>?token=<256-bit>                              │
│   /                    JSON-RPC + push notifications                          │
│   /terminal/<id>       binary PTY frames + \0-prefixed JSON control frames    │
│ telemetry (single sampler, per-topic cadence, performanceMode ×3)             │
│ term (ConPTY via portable-pty) · fsops · config/store · plugins               │
│ secrets (DPAPI) · net (fetch/stream/ping/external IP) · gpu (nvidia-smi)      │
│ update check · log                                                            │
└───────────────────────────────────────────────────────────────────────────────┘
                                ▲
                                │ ws://127.0.0.1:<port>/?token=...  (CSP: ws://127.0.0.1:*)
┌──────────────────────────── Renderer (src/) ──────────────────────────────────┐
│ backend/client.js  JSON-RPC client, caches, telemetry subscriptions,         │
│                    merges window.edexShell + domain API into window.edex      │
│ i18n.js + _renderer.js  (loaded by client.js after config.bootstrap)          │
│ classes/*.class.js  widgets, terminal client, filesystem, theme editor, …     │
└───────────────────────────────────────────────────────────────────────────────┘
```

## Processes and lifecycle

1. The shell generates a random 256-bit token, spawns `edexd --port 0 --token <t> --data-dir <userData> --assets-dir <assets> --version <v> --parent-pid <pid> [--examples-dir <dir>]`.
2. `edexd` binds `127.0.0.1:0`, prints `{"event":"ready","port":<n>}` on stdout and starts watching the parent process (it exits when the shell dies; the shell also kills it on quit).
3. The shell fetches `config.bootstrap` once (settings for window creation) and creates the window. `window.edexShell.bootstrap` carries the static shell data and the WebSocket URL; the renderer's `backend/client.js` then fetches a **fresh** `config.bootstrap` from `edexd` on every page load before loading `i18n.js` and `_renderer.js`. That is why "Reload UI" always sees the latest settings/themes/keyboards.
4. The WebSocket handshake rejects requests without the token (401). The daemon is a loopback-only child process; it is not a Windows service and never outlives the UI.

## Protocol

* **RPC request**: `{"id": 1, "method": "fs.readdir", "params": {"path": "C:\\"}}`
* **RPC response**: `{"id": 1, "result": [...]}` or `{"id": 1, "error": "message"}`
* **Notification** (no `id`): `{"method": "telemetry.setTopics", "params": {...}}`
* **Server push**: `{"method": "telemetry.snapshot", "params": {"ts": 1797..., "data": {"cpu": {...}, "mem": {...}}}}`

### Domains

| Domain | Methods / notifications |
| --- | --- |
| `config` | `config.bootstrap`, `settings.save`, `shortcuts.save`, `themes.list/read/save/remove`, `keyboard.getOverride/setOverride`, `theme.getOverride/setOverride` |
| `telemetry` | notification `telemetry.setTopics {topics}`; RPC `telemetry.snapshot {topics}`; server push `telemetry.snapshot` |
| `system` | `system.info` (OS, CPU, memory, GPUs, network interfaces, disks, chassis, battery) |
| `terminal` | `terminal.create {cols, rows, primary}` → `{id, wsUrl}`, `terminal.close {id}`; `/terminal/<id>` WebSocket |
| `fs` | `fs.readFile`, `fs.writeFile`, `fs.readdir`, `fs.stat`, `fs.lstat`; notifications `fs.watch {id, path}`, `fs.unwatch {id}`; push `fs.event {id, event, filename}` |
| `netstat` | `netstat.externalIP {localAddress}`, `netstat.ping {addr, port, localAddress}` (no GeoIP in 3.0) |
| `net` | `net.fetch {request}`; notifications `net.streamOpen {id, request}`, `net.streamAbort {id}`; pushes `net.chunk/end/error {id, ...}` |
| `gpu` | `gpu.info` |
| `secrets` | `secrets.get/set/delete {scope, key, value?}` |
| `plugins` | `plugins.list`, `setEnabled`, `folder`, `installFromFolder {source}`, `installBundled {name}`, `getSettings/setSettings`, `getData/setData` |
| `update` | `update.check` |
| `log` | notification `log.write {type, content}` |

`settings.save` scales the telemetry sampler (`performanceMode` ×3 cadences), updates the in-memory settings used for new terminals and persists a sanitized copy (duplicate layout ids removed, pre-3.0 settings migrated).

### Telemetry topics

`cpu`, `mem`, `processes`, `disks`, `net`, `connections`, `gpu`, `thermals`, `battery`.

* Topics are sampled **only while at least one renderer connection is subscribed**.
* Cadences (normal / performanceMode): cpu 1000/3000 ms, mem 1500/4500, net 1000/3000, processes 2000/6000, gpu 2000/6000, thermals 3000/9000, battery 3000/9000, disks 5000/15000, connections 3000/9000.
* The sampler is a single task that owns `sysinfo::System`, `Networks`, `Disks`, `Components`, `Users`. Widgets subscribe via `window.edex.telemetry.subscribe(topics, cb)` and re-render from pushed snapshots — there is no per-widget polling.
* `net.interfaces` is sorted so physical adapters come before VPN/virtual/tunnel adapters; the Netstat widget auto-selects the first `up` external IPv4 interface with a MAC.
* Windows backends: `sysinfo` (CPU, memory, processes, disks, network, components), persistent `nvidia-smi --loop=2` (with one-shot `nvidia-smi` and WMI PowerShell fallback), `GetSystemPowerStatus` (battery), `netstat.exe -ano -p tcp` (connections, only when subscribed).

### Terminal wire format

* Server → client: **binary** frames = raw ConPTY output; **text** frames = JSON control: `{"type":"cwd","cwd":...,"fallback":true}`, `{"type":"exit","code":N}`.
* Client → server: text/binary frames = raw keyboard input; text frames starting with a NUL `\u0000` byte = JSON control, currently `{"type":"resize","cols":C,"rows":R}`.
* Output produced while no WebSocket client is attached is kept in a 256 KB backlog per session and replayed on attach. This is required because ConPTY sends an initial `ESC[6n` cursor query and blocks the shell until the terminal responds.
* The primary session (`terminal.create {primary:true}`) is reused across UI reloads. Exiting it emits `exit`, and the renderer quits the app; extra tabs are independent sessions closed with `terminal.close`.

## Renderer wiring

* `src/backend/client.js` connects immediately, implements JSON-RPC + reconnect + queued requests, seeds the in-memory caches (`settings`, `themes`, `keyboards`, `shortcuts`) from `config.bootstrap`, then sets `window.edex` (domain API merged with shell primitives from `window.edexShell`) and only then injects `i18n.js` and `_renderer.js`.
* Synchronous APIs (`settings.load`, `themes.list/read`, `keyboards.list/read`, `shortcuts.load`) read the fresh local cache; mutations go through RPC and update the cache (`themes.save`, `themes.remove`, `settings.save`, `shortcuts.save`).
* `window.edex.netstat`, `window.edex.fs`, `window.edex.plugins`, `window.edex.secrets`, `window.edex.gpu`, `window.edex.net` keep their familiar shapes for plugin authors, except `systeminfo` (removed, see below) and `netstat.geoIP` (removed).

## Shell boundary (`window.edexShell`)

`src/preload.js` exposes only window-shell primitives and read-only bundled assets:
`bootstrap` (wsUrl, version, argv, platform, versions, paths, username), `paths`, `app`, `win`, `screen`, `shortcuts`, `clipboard`, `shell`, `lastWindowState`, `dialog.pickFolder`, `assets` (bundled icons/i18n/audio read synchronously), `fonts`, `path` (pure string helpers).
Window bounds/fullscreen/maximized/display persistence and native global shortcuts stay in the shell; everything else is in `edexd`.

For a future Tauri shell only `_boot.js`, `preload.js`, `services/ipc.service.js` and the `window.edexShell` adapter need equivalents; `edexd` and the renderer stay unchanged.

## Security model

* Renderer: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: false` (the preload reads bundled assets only), no Node APIs in UI code.
* CSP: `connect-src ws://127.0.0.1:* file:`; WebSocket token is required for RPC and terminal endpoints.
* The old fixed terminal ports (3000+n, unauthenticated WebSocket servers) are gone.
* Plugin secrets are encrypted with Windows DPAPI (`CryptProtectData`) per user; `secrets.json` stores base64 ciphertext only.
* Plugins are still trusted in-process code with advisory permissions (see `PLUGINS.md`).

## Backend source layout

```
backend/
  Cargo.toml                     workspace
  crates/edex-protocol/          envelope types, topic names, notification names
  crates/edexd/src/
    main.rs                      args, AppState, listener, ready handshake
    rpc.rs                       auth handshake, RPC dispatch, notifications, terminal WS
    telemetry.rs                 hub, sampler, topics, system.info, interface ranking
    term.rs                      ConPTY sessions, broadcast + backlog, exit handling
    config.rs                    defaults, migrations, sanitising, asset mirroring
    fsops.rs                     stat/read/write/readdir
    plugins.rs                   manifest validation, install, storage
    secrets.rs                   DPAPI secret store
    net.rs                       fetch, streaming, external IP, TCP ping, update check
    gpu.rs                       nvidia-smi stream + fallback
    win.rs                       raw FFI: DPAPI, battery, parent watchdog
```

Dependencies: `tokio`, `tokio-tungstenite`, `futures-util`, `serde`, `serde_json`, `sysinfo`,
`portable-pty`, `reqwest`, `notify`, `base64`. No `systeminformation`, `node-pty`, `maxminddb`
or `ws` on the Node side anymore (the shell only uses `ws` for the one-shot bootstrap RPC).

## Build

* Dev backend: `cargo build --release --manifest-path backend/Cargo.toml` (Rust stable + MSVC toolchain on Windows).
* Dev app: `npm start` (Electron loads `src`, spawns `backend/target/release/edexd.exe`).
* Vendor bundle: `cd src && npm run build:vendor` (esbuild).
* Installer: `npm run build:backend`, `npm run prebuild-windows`, `npm run build-windows` (electron-builder packages `prebuild-src` and copies `backend/target/release/edexd.exe` to `resources/edexd/edexd.exe` via `build.extraResources`).
