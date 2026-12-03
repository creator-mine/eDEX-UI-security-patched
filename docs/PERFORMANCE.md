# Performance

eDEX-UI polls a lot of system information. On older CPUs (for example a 4-core/8-thread i7-3770) the default profile can push the system close to 100% when other applications are open.

## Modes

### performanceMode

`Settings → performanceMode` (boolean):

- 3x slower polling for CPU, memory, processes, network, disks, GPU and thermals.
- `systeminformation` worker count is reduced from up to 7 to 2.
- Background throttling is enabled.
- Applies after **Reload UI**.

### globeMode

`Settings → globeMode`:

- `live` — current behavior: live network data, 30 FPS WebGL globe, network polling every 1–3 seconds.
- `beauty` — bakes 72 frames after the intro, then plays them in a 2D canvas at ~8 FPS. No network polling and no WebGL rendering after the bake. The globe keeps rotating as an idle animation.
- `off` — static “GLOBE OFF” placeholder, no globe process at all.

Applies after **Reload UI**. The bake takes a few seconds at startup.

## Shared metrics

- **GPU**: one persistent `nvidia-smi --loop=2` process; the GPU and Thermals widgets read its latest sample. If `nvidia-smi` is unavailable, the service falls back to a one-shot query and then to `systeminformation`.
- **`systeminformation`**: the main process caches each method/argument pair for 2s (5s in performance mode), so multiple widgets share one WMI query instead of repeating it.

## Measured on i7-3770 / RTX 3060 (Windows 10)

| Metric | Default | performanceMode + beauty (2.3.1) | + shared metrics (2.3.2) |
| --- | --- | --- | --- |
| System CPU average (app running) | 78% | 39–42% | ~25% |
| System CPU average (app closed) | — | 19% | 19% |
| GPU utilization | 27% | 19–24% | ~20% |
| `systeminformation` workers | 7 | 2 | 2 |
| eDEX-UI CPU (sum of processes) | ~10% of system | ~4.2% of system | ~2.9% of system |
| `nvidia-smi` processes | 2 (repeated spawns) | 2 (repeated spawns) | 1 (persistent stream) |

Numbers depend on the workload and on other running applications. The largest single win is `globeMode: beauty`, followed by `performanceMode`.
