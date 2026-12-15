# Performance

eDEX-Nova is a live dashboard, so idle cost matters. 4.0 keeps the 3.0 architecture — a
single Rust telemetry sampler inside `edexd` feeding push snapshots — and replaces the
Electron/Chromium shell with Tauri 2 + the system WebView2 runtime.

## 4.0 design

- **One sampler, push only.** `edexd` samples a telemetry topic only while at least one
  renderer connection is subscribed to it and pushes snapshots (`telemetry.snapshot`).
  Widgets render from the pushed object; there are no `setInterval` pollers in UI classes.
- **Per-topic cadences** (normal / `performanceMode`): cpu 1000/3000 ms, mem 1500/4500,
  net 1000/3000, processes 2000/6000, gpu 2000/6000, thermals 3000/9000, battery 3000/9000,
  disks 5000/15000, connections 3000/9000.
- **`performanceMode`** multiplies every cadence by 3 immediately on `settings.save`.
- **GeoIP disabled, globe off by default.** No GeoLite2 database is downloaded or loaded,
  `netstat.geoIP` does not exist, and the globe module is not mounted while `globeMode` is
  `"off"`. The Netstat widget still probes external IP and TCP ping; connection enumeration
  only runs when something subscribes to the `connections` topic.
- **GPU**: one persistent `nvidia-smi --loop=2` process in `edexd`; GPU and Thermals widgets
  read the same cached sample. Fallback: one-shot `nvidia-smi`, then a cached WMI query.
- **Static inventory** (`system.info`: CPU model, chassis, disks, interfaces) is fetched once
  per page load and cached in the renderer client.
- **Tauri 2 / WebView2 shell (4.0)**: no Electron main/renderer/GPU/utility bundle. One
  `eDEX-Nova.exe` shell, one `edexd.exe` sidecar (≈4.7 MB) and the system WebView2 processes.
  User fonts/plugins and the two large bundled JSON assets are served from local scoped
  protocols/compiled JS globals, not by a Node HTTP server. CSP is origin-restricted;
  diagnostic pages do not run in the background.
- **Smaller install**: the NSIS installer is ≈11 MB (down from ≈100 MB) and the installed
  app occupies ≈20 MB on disk; Node.js is not required at runtime.

## Measured on this machine (Windows 10, i7-3770 4c/8t, 16 GB RAM, GTX 1660 SUPER, 3 displays at 100%)

Installed 4.0.0 (`%LOCALAPPDATA%\eDEX-Nova\eDEX-Nova.exe`), launched from the desktop
shortcut, `performanceMode: true`, `tron`, RU UI, default layout (no globe, no EVA), sampled
for 30 s after startup settled:

| Metric | 3.0.0 (Electron 37) | 4.0.0 (Tauri 2 / WebView2) |
|---|---|---|
| Installer size | 99,962,527 bytes (≈95.3 MiB) | 11,459,123 bytes (≈10.93 MiB) |
| Installed size on disk | 343.9 MB (`%LOCALAPPDATA%\Programs\eDEX-UI`) | 20.45 MB (`%LOCALAPPDATA%\eDEX-Nova`) |
| Processes (app core: shell + WebView2 + `edexd`) | 6 (5 Electron + `edexd`) | 9 (1 `eDEX-Nova` + 7 WebView2 + `edexd`) |
| Processes including helpers (`conhost` ×3, `powershell`, `nvidia-smi`) | n/a | 14 total in the measured tree |
| Total CPU (sum of app processes) | 19.8 % of one core = 2.5 % of system | 10.0 % of one core = 1.25 % of system |
| `edexd` CPU | 0.7 % of one core | below the 0.3 s/30 s sample resolution (0.0 % displayed) |
| `edexd` working set | 25 MB | 24.6 MB |
| App working set (shell + WebView2 + `edexd`) | 494 MB (all Electron processes) | 483.8 MB |
| Full process tree working set | n/a | 613.3 MB (incl. 3 `conhost`, PowerShell terminal shell, `nvidia-smi`) |

Per-process breakdown of the 30 s sample (4.0.0, MB working set / % of one core):

| Process | WS | CPU (one core) |
|---|---|---|
| `eDEX-Nova.exe` (Tauri shell) | 24.9 MB | 0.0 % |
| `edexd.exe` (backend) | 24.6 MB | 0.0 % |
| `msedgewebview2.exe` renderer (largest) | 153.1 MB | 6.67 % |
| `msedgewebview2.exe` GPU/utility (second busiest) | 77.7 MB | 3.33 % |
| 5 other `msedgewebview2.exe` helpers | 18.9 + 23.3 + 34.8 + 111.9 + 14.6 MB | 0.0 % |
| 3 `conhost.exe` (ConPTY consoles) | 11.2 + 11.2 + 6.6 MB | 0.0 % |
| `powershell.exe` (interactive terminal child) | 72.6 MB | 0.0 % |
| `nvidia-smi.exe` (persistent GPU stream) | 27.9 MB | 0.0 % |

Compared with 3.0.0, the installer shrinks by ~89 %, idle CPU roughly halves, and `edexd`
stays at ~25 MB, while the WebView2 runtime replaces Electron's Chromium bundle with a
similar total working set. Process count is higher because WebView2 splits the renderer,
GPU, network and utility work into separate helpers. The Electron 3.0 row is from the
3.0.0 release measurement on the same machine (performanceMode on, tron, RU, no globe).

Cold start is dominated by WebView2 initialisation and the PowerShell/ConPTY terminal
handshake; the shell logs `[eDEX-Nova] shell ready` before the window is shown. The
release binary is built with `opt-level = "s"` only for the shell's own code; `edexd`
keeps the backend release profile (`opt-level = 3`, thin LTO, stripped, ≈4.7 MB).

For comparison, the 2.x Node main process ran 2–7 `systeminformation` cluster workers and
polled from every widget:

| Metric | 2.2 default | 2.3.1 performanceMode + beauty | 2.3.2 + shared metrics |
| --- | --- | --- | --- |
| System CPU average (app running) | 78 % | 39–42 % | ~25 % |
| eDEX-UI CPU (sum of processes) | ~10 % of system | ~4.2 % of system | ~2.9 % of system |
| `nvidia-smi` processes | repeated spawns | repeated spawns | 1 persistent stream |

Numbers depend on the workload and on other running applications. With the globe enabled
(`globeMode: "live"`), expect the WebGL globe to add CPU/GPU load; `"beauty"` bakes frames
once and then plays them from a 2D canvas.

## Telemetry snapshot shapes (unchanged since 3.0)

- `cpu`: `{ load, cpus: [{ load }], cores, speedGhz, speedMaxGhz, processCount }`
- `mem`: `{ total, used, active, available, free, swaptotal, swapused }`
- `processes`: `{ all, list: [{ pid, name, cpu, mem, user, state, runtimeMs }] }`
- `disks`: `{ fsSize: [{ fs, mount, size, used, use }], fsStats: null }`
- `net`: `{ interfaces: [{ iface, ip4, ip6, mac, internal, operstate, type }], stats: { <iface>: { tx_sec, rx_sec, tx_bytes, rx_bytes } } }`
- `gpu`: `{ gpus: [{ vendor, name, utilization, memoryUsed, memoryTotal, temperature, source }] }`
- `thermals`: `{ cpu: { main, max, cores } | null, gpuTemp }`
- `battery`: `{ hasBattery, percent, isCharging, acConnected }`
- `connections`: `{ list: [{ localaddress, localport, peeraddress, peerport, state, protocol, pid }] }`
