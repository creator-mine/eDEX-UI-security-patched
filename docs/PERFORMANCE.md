# Performance

eDEX-UI is a live dashboard, so idle cost matters. 3.0 moved all sampling into a single Rust
sampler inside `edexd`; widgets no longer poll the backend, and there are no Node
`systeminformation` workers.

## 3.0 design

- **One sampler, push only.** `edexd` samples a telemetry topic only while at least one
  renderer connection is subscribed to it and pushes snapshots (`telemetry.snapshot`).
  Widgets render from the pushed object; there are no `setInterval` pollers in UI classes.
- **Per-topic cadences** (normal / `performanceMode`): cpu 1000/3000 ms, mem 1500/4500,
  net 1000/3000, processes 2000/6000, gpu 2000/6000, thermals 3000/9000, battery 3000/9000,
  disks 5000/15000, connections 3000/9000.
- **`performanceMode`** multiplies every cadence by 3 immediately on `settings.save`
  (no reload needed for the sampler) and keeps Electron background throttling enabled.
- **GeoIP disabled, globe off by default.** No GeoLite2 database is downloaded or loaded,
  `netstat.geoIP` does not exist, and the globe module is not mounted while
  `globeMode` is `"off"`. The Netstat widget still probes external IP and TCP ping
  (throttled to 2 s / 6 s in performance mode); connection enumeration only runs when
  something subscribes to the `connections` topic.
- **GPU**: one persistent `nvidia-smi --loop=2` process in `edexd`; GPU and Thermals widgets
  read the same cached sample. Fallback: one-shot `nvidia-smi`, then a cached WMI query.
- **Static inventory** (`system.info`: CPU model, chassis, disks, interfaces) is fetched once
  per page load and cached in the renderer client.

## Measured on i7-3770 / GTX 1660 SUPER (Windows 10, 8 logical cores)

Installed 3.0.0, launched from the desktop shortcut, `performanceMode: true`, `tron`, RU UI,
default layout (no globe, no EVA), 30 s sampling window:

| Metric | Value |
| --- | --- |
| Processes (Electron shell + `edexd`) | 6 |
| Total CPU (sum of processes) | 19.8 % of one core = **2.5 % of system** |
| `edexd` CPU | **0.7 % of one core** |
| `edexd` working set | **25 MB** |
| Total working set | 494 MB (Electron/Chromium renderer, GPU and utility processes included) |

For comparison, the 2.x Node main process ran 2–7 `systeminformation` cluster workers and
polled from every widget. Earlier fork measurements (same class of machine):

| Metric | 2.2 default | 2.3.1 performanceMode + beauty | 2.3.2 + shared metrics |
| --- | --- | --- | --- |
| System CPU average (app running) | 78 % | 39–42 % | ~25 % |
| eDEX-UI CPU (sum of processes) | ~10 % of system | ~4.2 % of system | ~2.9 % of system |
| `nvidia-smi` processes | repeated spawns | repeated spawns | 1 persistent stream |

Numbers depend on the workload and on other running applications. With the globe enabled
(`globeMode: "live"`), expect the WebGL globe process to add CPU/GPU load; `"beauty"` bakes
frames once and then plays them from a 2D canvas.

## Telemetry snapshot shapes (3.0)

- `cpu`: `{ load, cpus: [{ load }], cores, speedGhz, speedMaxGhz, processCount }`
- `mem`: `{ total, used, active, available, free, swaptotal, swapused }`
- `processes`: `{ all, list: [{ pid, name, cpu, mem, user, state, runtimeMs }] }`
- `disks`: `{ fsSize: [{ fs, mount, size, used, use }], fsStats: null }`
- `net`: `{ interfaces: [{ iface, ip4, ip6, mac, internal, operstate, type }], stats: { <iface>: { tx_sec, rx_sec, tx_bytes, rx_bytes } } }`
- `gpu`: `{ gpus: [{ vendor, name, utilization, memoryUsed, memoryTotal, temperature, source }] }`
- `thermals`: `{ cpu: { main, max, cores } | null, gpuTemp }`
- `battery`: `{ hasBattery, percent, isCharging, acConnected }`
- `connections`: `{ list: [{ localaddress, localport, peeraddress, peerport, state, protocol, pid }] }`
