# eDEX-UI 2.3.1

Performance update for the 2.3.x fork.

## Highlights

- **performanceMode**: 3x slower system polling, 2 `systeminformation` workers instead of up to 7, background throttling.
- **globeMode**:
  - `live` — current live globe with network data.
  - `beauty` — bakes 72 frames at startup, then plays them in a 2D canvas at ~8 FPS; no network polling and no WebGL after the bake.
  - `off` — static placeholder, no globe.
- **GPU cache**: `nvidia-smi` results are cached for 2.5s, reducing duplicate process spawns.
- **Lower load on older CPUs**: measured system CPU average 78% → 42% and GPU 27% → 19% on an i7-3770 / RTX 3060 with the test workload.

## Enable

Settings (`Ctrl+Shift+S`) → set `performanceMode` and `globeMode` → **Save to Disk** → **Reload UI**.

## Install

Download `eDEX-UI-Windows-x64.exe` and run it. The installer is unsigned; Windows SmartScreen may warn.

## SHA256

```
82A2C2DFD6071AB0D77A360AC4B63666E167C9B47EF08C17DE87D51A24207BEC  eDEX-UI-Windows-x64.exe
```
