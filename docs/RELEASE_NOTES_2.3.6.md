# eDEX-UI 2.3.6

Window state now survives restarts, including fullscreen and the monitor.

## Added

- **Persistent window state:** `lastWindowState.json` now stores:
  - `useFullscreen`;
  - `isMaximized`;
  - `bounds` (x, y, width, height);
  - `displayId` (the exact monitor).
- `getBounds()` / `setBounds()` in the preload window bridge.

## Fixed

- **Fullscreen is restored on startup.** Previously the value was read but the window was always created windowed.
- **Same monitor on restart.** The saved `displayId` is used first, then `settings.monitor`, then the primary display. A disconnected monitor falls back safely.
- **Windowed size and position are restored**, with a check that the saved bounds still intersect the selected display.
- **Leaving fullscreen** returns to the last windowed bounds instead of forcing 960×540.
- **State merging:** the renderer's fullscreen toggle merges into the existing state, so it can't wipe the saved bounds or display id.

## Verified on 3 monitors

- Fullscreen on monitor A → restart → fullscreen on monitor A.
- Windowed 1000×650 on monitor B → restart → same size and position on monitor B.
- Toggle fullscreen from monitor B → restart → fullscreen on monitor B.
- Windowed bounds are preserved for returning from fullscreen.

## Install

Download `eDEX-UI-Windows-x64.exe` and run it. The installer is unsigned; Windows SmartScreen may warn.

## SHA256

```
PENDING
```
