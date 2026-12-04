# eDEX-UI 2.3.7

Follow-up to 2.3.6: the same monitor is now restored reliably across restarts.

## Why

Electron's `display.id` is not stable between application runs. On this machine the ids changed after every restart, so a saved id could point at a different monitor or not exist at all. The app then fell back to `settings.monitor` and could open fullscreen on the wrong screen.

## Fixed

- Window state now stores `displayBounds` (the monitor's x, y, width, height) in addition to `displayId`.
- On startup the monitor is resolved in this order:
  1. matching `displayId`;
  2. matching `displayBounds` (stable across restarts);
  3. `settings.monitor`;
  4. the display nearest the saved monitor center;
  5. the primary display.
- If the saved monitor is disconnected, the app falls back safely instead of opening off-screen.

## Verified on 3 monitors

- Fullscreen on the left monitor → restart → fullscreen on the left monitor.
- Windowed on the right monitor → restart → same bounds on the right monitor.
- Display ids changed between runs; geometry matching kept the correct screen.

## Install

Download `eDEX-UI-Windows-x64.exe` and run it. The installer is unsigned; Windows SmartScreen may warn.

## SHA256

```
1D3D12206BF60977D6037F9C19E07E0B93D3CE93D1AC84EBEA6650316520476B  eDEX-UI-Windows-x64.exe
```
