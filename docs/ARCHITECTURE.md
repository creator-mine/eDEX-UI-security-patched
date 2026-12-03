# Architecture

This fork keeps the original eDEX-UI visual design but splits the application into three layers.

## Main process

- `src/_boot.js` — creates the Electron window, starts the main PTY, registers services, manages the extra TTY pool and application lifecycle.
- `src/services/ipc.service.js` — settings, filesystem, window, screen, shortcuts, update checker, netstat and GeoIP handlers.
- `src/services/plugins.service.js` — plugin discovery, installation, enable/disable and per-plugin settings.
- `src/services/gpu.service.js` — GPU metrics via `nvidia-smi`, with a `systeminformation` fallback.
- `src/_multithread.js` — worker-based `systeminformation` proxy.
- `src/classes/terminal.class.js` — server-side PTY/WebSocket implementation (the client half lives in the same file but only runs in the renderer).

## Preload

`src/preload.js` exposes a curated API as `window.edex` through `contextBridge`:

- `settings`, `themes`, `keyboards`, `fonts`, `assets`
- `fs`, `path`, `app`, `win`, `screen`, `clipboard`, `shell`
- `si` (system information), `terminal`, `theme`, `update`, `netstat`, `plugins`, `gpu`, `log`

The renderer never sees `require`, `ipcRenderer` or Electron internals.

## Renderer

- `src/_renderer.js` — boot sequence, theme loading, tabs, settings editor, shortcuts and global actions.
- `src/classes/*.class.js` — UI modules (clock, sysinfo, CPU, memory, processes, network, globe, filesystem, terminal client, modals, media player, etc.).
- `src/classes/moduleRegistry.class.js` — registers module definitions, normalizes the layout and mounts/unmounts modules.
- `src/modules/manifest.js` — built-in module definitions.
- `src/classes/pluginHost.class.js` — loads plugin scripts, injects CSS and exposes the permission-scoped plugin API.
- `src/classes/eventBus.class.js` — `window.edexEvents` pub/sub used by modules and plugins.
- `src/settings.schema.js` — settings metadata used by the editor.
- `src/i18n.js` + `src/assets/i18n/*.json` — localization.
- `src/vendor.entry.js` — esbuild entry for browser libraries without a usable UMD build (`color`, `pretty-bytes`, `mime` helper). Output: `src/vendor.bundle.js`.

## Data flow

```
renderer (window.edex)
  -> preload (contextBridge)
  -> ipcRenderer.invoke/send
  -> main service (ipcMain.handle)
  -> OS / filesystem / network / GPU
```

Terminal input/output uses a direct WebSocket between the renderer and the local PTY server (`ws://127.0.0.1:<port>`), while IPC is used for resize events, CWD/process updates and tab spawning.

## Modules and layout

A module definition looks like:

```js
{
  id: "gpuinfo",
  name: "GPU",
  slot: "right",
  order: 40,
  factory: ({ containerId }) => new GpuInfo(containerId)
}
```

The layout is stored in `settings.layout`:

```json
{
  "left": ["clock", "sysinfo", "..."],
  "right": ["netstat", "globe", "..."]
}
```

The registry mounts modules in layout order. Plugin widgets are registered dynamically and mounted immediately.

## Plugins

See [PLUGINS.md](PLUGINS.md) for the manifest and API reference. Plugins are loaded as classic scripts from the userData `plugins` directory, get a `PluginAPI` object and can register widgets/commands.

## Build

- `npm start` runs Electron from `src`.
- `src/package.json` has `build:vendor` for regenerating `vendor.bundle.js` with esbuild.
- `node-pty` 1.1.0 uses N-API prebuilds, so no native rebuild is required on Windows.
