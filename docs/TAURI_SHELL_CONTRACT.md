# Tauri shell contract (Phase 0)

Snapshot of the `window.edexShell` surface shipped by the Electron 3.0
`src/preload.js`, and the rules for implementing the same surface with Tauri 2 /
WebView2. `src/backend/client.js` merges this object with the `edexd` WebSocket
domain into `window.edex`; the domain API (`settings` RPC, `themes`, `fs`,
`terminal`, `telemetry`, `plugins`, `net`, `secrets`, ...) does not change.

The prototype adapter lives in `src/shell/adapter-tauri.js` (Phase 1). Its
bootstrap data comes from an `initialization_script` that injects
`window.__EDEX_SHELL__` before any page script runs; every shell command is a
`#[tauri::command]` named `shell_*`.

## 1. Surface

| Group | Member | Electron 3.0 signature | Tauri 2 implementation | Sync/async in renderer |
|---|---|---|---|---|
| `bootstrap` | value | `{wsUrl, version, argv, platform, versions, paths, settings, shortcuts, themes, keyboards, fonts, overrides, username}` | Injected `window.__EDEX_SHELL__` from Rust (fresh daemon `config.bootstrap` + shell data) | Sync |
| `paths` | value | `{userData, themes, keyboards, fonts, plugins, settingsFile, shortcutsFile, lastWindowStateFile}` | Same keys, rooted at `%APPDATA%\eDEX-Nova` after migration | Sync |
| `settings` | `load()` | Deep clone of `bootstrap.settings` | Deep clone of injected `settings` | Sync |
| `lastWindowState` | `load()` | Sync read of `lastWindowState.json` | Sync read of the startup cache injected by Rust | Sync |
| `lastWindowState` | `save(obj)` | `Promise` via IPC | `invoke("shell_last_window_state_save")` + update cache | Promise (already awaited/called fire-and-forget) |
| `fonts` | `url(fileName)` | `file:///…/fonts/<fileName>` | Asset URL (`convertFileSrc`/`http://asset.localhost/...`) | Sync (URL construction) |
| `fonts` | `path(fileName)` | Absolute path in user data | `path.join(paths.fonts, fileName)` in adapter | Sync |
| `fonts` | `list()` | Array from bootstrap; client overrides with fresh `config.bootstrap.fonts` | Injected array; same override in `client.js` | Sync |
| `assets` | `readText(rel)` | Sync `fs.readFileSync` under bundled assets | Lookup in compiled asset map (`i18n/*.json`, `misc/boot_log.txt`) | Sync |
| `assets` | `readJSON(rel)` | Sync read + `JSON.parse` | Lookup in compiled JS globals (`i18n/*.json`, `icons/file-icons.js`, `misc/grid.js`) | Sync |
| `assets` | `path(rel)` | Bundled absolute path | Bundled resource path from bootstrap (`resources/assets/...`) | Sync |
| `assets` | `url(rel)` | `"assets/" + rel` | `"assets/" + rel` (same origin as frontend) | Sync |
| `path` | `join, resolve, basename, dirname, extname, normalize, isAbsolute, sep` | Node `path` | `src/shell/path-win32.js` matching Node `path.win32` | Sync |
| `app` | `version` | `"3.0.0"` | `"4.0.0"` | Sync |
| `app` | `argv` | Electron process argv | Shell argv passed to Rust (`--nointro`, `--nocursor`, `--debug` preserved) | Sync |
| `app` | `platform` | `"win32"` | `"win32"` | Sync |
| `app` | `versions` | `{electron, chrome, node}` | `{webview2, tauri}`; keep `electron` absent | Sync |
| `app` | `focus()` | IPC send | `invoke("shell_app_focus")` (window `set_focus`) | Fire-and-forget |
| `app` | `quit()` | IPC send | `invoke("shell_app_quit")` (`app.exit(0)` + kill `edexd`) | Fire-and-forget |
| `app` | `relaunch()` | IPC send | `invoke("shell_app_relaunch")` (`app.restart()` after daemon cleanup) | Fire-and-forget (followed by `quit()`) |
| `app` | `username()` | `Promise<string\|null>` | `Promise.resolve(injected username)` | Promise |
| `app` | `isArchUser()` / `isArchUserSync()` | `Promise<false>` / `false` | Same (Windows-first) | Sync / Promise |
| `app` | `uptime()` | `os.uptime()` | Sync computation from injected `uptimeSec` + elapsed monotonic time | Sync |
| `win` | `minimize()` | IPC send | `invoke("shell_win_minimize")` | Fire-and-forget |
| `win` | `isFullScreen()` | **Sync** boolean | `invoke("shell_win_is_fullscreen")` | **Promise → must await** |
| `win` | `setFullScreen(value)` | IPC send | `invoke("shell_win_set_fullscreen")` | Fire-and-forget |
| `win` | `isMaximized()` | **Sync** boolean | `invoke("shell_win_is_maximized")` | **Promise → must await** |
| `win` | `unmaximize()` | IPC send | `invoke("shell_win_unmaximize")` | Fire-and-forget |
| `win` | `getSize()` | **Sync** `[w, h]` | `invoke("shell_win_get_size")` (physical px) | **Promise → must await** |
| `win` | `setSize(width, height)` | IPC send | `invoke("shell_win_set_size")` (physical px) | Fire-and-forget |
| `win` | `getBounds()` | **Sync** `{x,y,width,height}` | `invoke("shell_win_get_bounds")` (physical px) | **Promise → must await when used** |
| `win` | `setBounds(bounds)` | IPC send | `invoke("shell_win_set_bounds")` | Fire-and-forget |
| `win` | `toggleDevTools()` | IPC send | `invoke("shell_win_toggle_devtools")`; no-op in release because `devtools` feature is opt-in (`--features devtools`) | Fire-and-forget |
| `win` | `setVisualZoomLevelLimits(min, max)` | Sync `webFrame` call | No-op / `zoom_hotkeys_enabled(false)` at window build; adapter keeps sync signature | Sync |
| `win` | `on(event, cb)` / `off(id)` | Subscribe to IPC event channel | `listen("edex:win-event", …)` filtered by `event.type`; payload `{type, size, bounds, isFullScreen, isMaximized}`; returns numeric sub id | Sync registration |
| `screen` | `getAllDisplays()` | **Sync** `[{id,bounds,workArea,size,scaleFactor,rotation}]` | `invoke("shell_get_displays")`; same normalized fields (physical px) | **Promise → must await** |
| `clipboard` | `readText()` | **Sync** string | `invoke("shell_clipboard_read_text")` (arboard) | **Promise → must await** |
| `clipboard` | `writeText(text)` | Sync `clipboard.writeText` | `invoke("shell_clipboard_write_text")` | Fire-and-forget |
| `shell` | `openPath(p)` | `Promise` | `invoke("shell_open_path")` (opener) | Promise |
| `shell` | `openExternal(url)` | `Promise` | `invoke("shell_open_external")`; only `http`/`https` allowed | Promise |
| `shortcuts` | `register(list)` | `Promise<boolean>` | `invoke("shell_shortcuts_register")`; `TAB_X` expands to `TAB_1..9` | Promise |
| `shortcuts` | `unregisterAll()` | `Promise<boolean>` | `invoke("shell_shortcuts_unregister_all")` | Promise |
| `shortcuts` | `onTrigger(cb)` / `offTrigger(id)` | Subscribe to `edex:shortcuts:trigger` | `listen("edex:shortcut-trigger", …)`; returns numeric sub id | Sync registration |
| `dialog` | `pickFolder(title)` | `Promise<string\|null>` | `invoke("shell_pick_folder")` (rfd) | Promise |

`paths.lastWindowStateFile` and `bootstrap.paths` are produced by `edexd`
(`config.bootstrap`); the shell must pass `--data-dir %APPDATA%\eDEX-Nova`.
`bootstrap.versions.electron` is intentionally not emulated: the Electron-only
welcome line is replaced by `window.edex.app.runtimeLabel` (see §3).

## 2. Synchronous call sites that change

| Renderer site | Current call | Required change |
|---|---|---|
| `src/_renderer.js:583` | `Electron v${window.edex.app.versions.electron}` in terminal welcome | Use `window.edex.app.runtimeLabel` (e.g. `WebView2 158.0.4370.61`) |
| `src/_renderer.js:901` (`buildSettingsHTML`) | `displays: window.edex.screen.getAllDisplays()` | `await window.edex.screen.getAllDisplays()` (function is already `async`) |
| `src/_renderer.js:1028-1029` (`toggleFullScreen`) | sync `isFullScreen()` + `setFullScreen()` | `const next = !(await window.edex.win.isFullScreen()); await window.edex.win.setFullScreen(next);` make handler async |
| `src/_renderer.js:1296-1313` (`win.on("resize")`) | inside timeout: sync `isFullScreen()`, `isMaximized()`, `getSize()` plus `unmaximize()`, `setFullScreen()`, `setSize()` | Use event payload `{size, isFullScreen, isMaximized}` from adapter; no sync shell getters |
| `src/classes/terminal.class.js:250` (`clipboard.paste`) | `this.write(window.edex.clipboard.readText())` | `window.edex.clipboard.readText().then(text => this.write(text))` |
| `src/classes/terminal.class.js:245` (`clipboard.copy`) | `document.execCommand("copy")` | Verify in WebView2 (Phase 0/2); fallback to `navigator.clipboard.writeText` of selection / Tauri write command |
| `src/main.js:634` | `navigator.clipboard.writeText(...)` (already async, has `.catch`) | Must be permitted by WebView2 clipboard policy |
| `src/_renderer.js:54` | `lastWindowState.load()` sync | Keeps sync via injected cache |
| `src/_renderer.js:280`, `src/i18n.js:14`, `filesystem.class.js:30`, `mediaPlayer.class.js:5`, `locationGlobe.class.js:5` | `assets.readText/readJSON` sync | Keeps sync via bootstrap asset map + compiled JS JSON globals |
| `src/_renderer.js:180-182` | `fonts.url(...)` sync | Keeps sync; URL points at asset protocol/custom protocol |
| `src/_renderer.js:265`, `957`, `962`, `1029`, `1111`, `1192`, `1222-1243`, `1277-1283` | `app.focus/quit/relaunch`, `win.minimize/setFullScreen/toggleDevTools/setVisualZoomLevelLimits`, `shortcuts.register/unregisterAll` | Fire-and-forget callers can stay unchanged; promises may be ignored |

No other renderer code calls `win.isFullScreen/isMaximized/getSize/getBounds`,
`screen.getAllDisplays`, or `clipboard.readText` synchronously. A final sweep
before Phase 2 completion must re-run this search.

## 3. Window event payload (Tauri → renderer)

`edex:win-event` carries one object:

```json
{
  "type": "resize",
  "size": [1920, 1080],
  "bounds": { "x": 0, "y": 0, "width": 1920, "height": 1080 },
  "isFullScreen": false,
  "isMaximized": false,
  "displayId": "…"
}
```

`type` is one of `resize`, `maximize`, `unmaximize`, `enter-full-screen`,
`leave-full-screen`, `focus`, `blur`. `win.on("resize", cb)` delivers the whole
payload (instead of the old Electron `[w, h]` array); other events keep their
names. Rust persists `lastWindowState.json` on a 350 ms debounce and on close.

## 4. Asset URL rules

| Asset kind | Source | URL strategy | Phase 0 check |
|---|---|---|---|
| CSS/JS/fonts/audio bundled with the app | `prebuild-web/` | Relative `assets/...` and `node_modules/...` URLs from the frontend origin (`http://tauri.localhost`) | bundled audio + xterm assets |
| i18n JSON, boot log | bundled, small | Inlined into bootstrap `assetsData` compiled JS map | contract only |
| `file-icons.json`, `grid.json` | bundled, large (3.25 MB / 0.96 MB) | Compiled to JS globals by `prebuild-web.js`; loaded via `<script>` before classes | contract only |
| User fonts | `%APPDATA%\eDEX-Nova\fonts` | Tauri asset protocol (`convertFileSrc`), scope allowed at runtime to `fonts/` | font check in Phase 0 |
| Plugin `main.js` / `style.css` | `%APPDATA%\eDEX-Nova\plugins` | Tauri asset protocol, scope allowed at runtime to `plugins/` | script/CSS checks in Phase 0 |
| Fallback for both user dirs | same | Custom protocol `http://edex.localhost/<encoded path>`; CORS `*`, canonical-path whitelist, 403 outside/traversal | fallback checks in Phase 0 |

CSP is set in `src-tauri/tauri.conf.json` (`app.security.csp`) rather than in a
`ui.html` meta tag, because Tauri injects its own IPC allowances/hashes and
sends the policy as a response header (see `docs/PHASE0_REPORT.md`). The
prototype policy (verified with zero violations):

```
default-src 'self';
img-src 'self' data: blob: http://asset.localhost http://edex.localhost;
media-src 'self' data: blob: http://asset.localhost http://edex.localhost;
font-src 'self' data: http://asset.localhost http://edex.localhost;
script-src 'self' 'unsafe-inline' http://asset.localhost http://edex.localhost;
style-src 'self' 'unsafe-inline' http://asset.localhost http://edex.localhost;
connect-src 'self' ipc: http://ipc.localhost http://asset.localhost http://edex.localhost ws://127.0.0.1:*;
worker-src 'self' blob:
```

Two required Tauri 2 settings discovered in Phase 0:

* `app.withGlobalTauri: true` — top-level `withGlobalTauri` is ignored and
  `window.__TAURI__` stays undefined.
* `app.security.dangerousDisableAssetCspModification: ["style-src", "script-src"]` —
  Tauri otherwise adds a nonce to `style-src` and hashes to `script-src`, which
  makes WebView2 ignore `'unsafe-inline'`. That blocks the `<style>` elements
  xterm.js creates at runtime and the legacy UI's inline event handlers
  (`onclick="..."`). Disabling modification for those two directives keeps the
  literal, origin-restricted policy below (still including `'unsafe-inline'`,
  which the existing renderer requires); the production UI was verified with
  zero CSP violations. A future cleanup could replace inline handlers and drop
  `'unsafe-inline'` from `script-src`.

### Phase 8 update (2026-12-16)

The renderer now loads with `script-src 'self' http://tauri.localhost
http://asset.localhost http://edex.localhost` (no `'unsafe-inline'`),
`dangerousDisableAssetCspModification` removed, and `object-src 'none'; base-uri 'self';
frame-src 'self' http://tauri.localhost` added. `style-src` still needs `'unsafe-inline'`
for inline style attributes and xterm's dynamic `<style>` element (residual). The shell
bootstrap initialization script is wrapped in `if (window.top === window)` so sandboxed
plugin iframes never receive `__EDEX_SHELL__`/ws token; plugin iframes have their own CSP
(`connect-src 'none'`, `frame-src 'none'`, `worker-src 'none'`). `edexd` receives its token
via stdin instead of argv.

The asset protocol must be enabled at compile time
(`tauri = { features = ["protocol-asset"] }`) and its runtime scope is
restricted in Rust with `asset_protocol_scope().allow_directory(&fonts, true)`
and `allow_directory(&plugins, true)`. `assets.*` and `fonts.*` therefore stay
synchronous in the adapter; only the table in §2 changes signature.

Remote debugging for automation/parity tests: launch with
`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<port>` and
connect to the `http://tauri.localhost/` page target through the CDP endpoint.
`scripts/phase0-test.js` is the reference launcher.

## 5. Identity / packaging contract (checked in Phase 0)

| Item | Value |
|---|---|
| Product name | `eDEX-Nova` |
| Binary | `eDEX-Nova.exe` |
| Installer artifact | `dist/eDEX-Nova-Windows-x64.exe` |
| Shortcut | `eDEX-Nova.lnk` |
| Identifier | `com.creatormine.edex-nova` |
| Data dir | `%APPDATA%\eDEX-Nova` (migration in Phase 1) |
| `window.edex.app.runtimeLabel` | `WebView2 <version>` |
