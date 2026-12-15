# eDEX-Nova 4.0.0 — Tauri 2 / WebView2 shell, Rust `edexd` backend

Release date: 2026-12-15

eDEX-Nova is the Electron-free continuation of eDEX-UI-security-patched (a community fork of
eDEX-UI by Gabriel “Squared” Saillard). Version 4.0.0 replaces the Electron window shell with
a native **Tauri 2 + WebView2** shell while keeping the Rust `edexd` backend, the domain API
`window.edex`, the plugin API 3.0 and the familiar interface.

## Download

- **Installer:** `eDEX-Nova-Windows-x64.exe` (NSIS, Windows 10/11 x64)
- **SHA256:** `3610F2EDC8F0EF0DDDA5D6B07982DC0360B3F667A67E8783A4B926A160BC48B6`
- **Size:** 11,459,123 bytes (10.93 MiB)
- **License:** GPL-3.0 (original eDEX-UI attribution and copyright preserved)

The installer embeds the Microsoft Edge WebView2 bootstrapper and installs to
`%LOCALAPPDATA%\eDEX-Nova` as `eDEX-Nova.exe` with `eDEX-Nova.lnk` shortcuts.

## Highlights

- **No Electron, no Node runtime.** The renderer runs in WebView2 and loads only bundled
  assets from `http://tauri.localhost`; the Rust shell lives in `src-tauri/`.
- **Much smaller install.** Installer ≈11 MB (was ≈100 MB), installed files ≈20 MB on disk
  (Electron 3.0: ≈344 MB), lower idle CPU in the 30 s measurement (≈1.25 % vs ≈2.5 % of
  system), and no Node.js runtime. WebView2 runs its own helper
  processes, so the total process tree and working set are not lower than Electron 3.0 (see
  `docs/PERFORMANCE.md` for the measured numbers).
- **`edexd` is unchanged in role.** Telemetry, ConPTY terminals, filesystem, config, plugins,
  DPAPI secrets, network proxy/diagnostics, GPU and update checks stay in the Rust sidecar,
  spawned and watched by the shell with the same runtime handshake and per-launch 256-bit
  WebSocket token.
- **Same UI and API.** `window.edex`, `window.edexShell` (reimplemented in
  `src/shell/adapter-tauri.js`), plugin API 3.0, EVA mode with editable tokens, Russian
  localization and `ru-RU` keyboard with Alt+Shift, dynamic terminal tabs, command palette and
  theme editor continue to work. GeoIP remains disabled and the network globe is off by
  default.
- **New data directory with atomic migration** (see below).
- **Hardened shell:** strict CSP, asset protocol scoped to `%APPDATA%\eDEX-Nova\{fonts,plugins}`,
  fallback `edex://` protocol with canonical-path whitelist, validated window arguments,
  `openExternal` limited to `http`/`https`.

## Data directory migration

On first start, eDEX-Nova migrates your eDEX-UI 3.0 profile:

- **From:** `%APPDATA%\eDEX-UI`
- **To:** `%APPDATA%\eDEX-Nova`

Migrated items: `settings.json` (absolute paths such as `cwd` are rewritten to the new
directory), `shortcuts.json`, `lastWindowState.json`, `plugins.json`,
`plugin-settings.json`, `plugin-data.json`, `secrets.json`, `versions_log.json`, and the
`themes/`, `keyboards/`, `fonts/`, `plugins/` directories.

The migration copies only this allowlist into a temporary directory, writes
`.migrated.json`, then atomically renames it to `%APPDATA%\eDEX-Nova`. Electron/Chromium
caches, `geoIPcache`, `Preferences` and logs are not copied. **The legacy `%APPDATA%\eDEX-UI`
directory is never modified or deleted** and can serve as a backup; Electron eDEX-UI 3.0 can
coexist with eDEX-Nova and be uninstalled manually after verification. If migration fails,
eDEX-Nova logs a warning and runs on the old directory for that launch, retrying next start.

DPAPI-encrypted plugin secrets are user-scoped and continue to work after the move.

## Fixes and refinements

- Windowed mode restores the saved outer window bounds when leaving fullscreen (F11) and uses
  physical pixels consistently across monitor placement, window commands and
  `lastWindowState.json`.
- Window state is persisted with a 350 ms debounce and on close; `keepGeometry` keeps the
  16:9 aspect ratio from the new window event payload.
- `window.edex.win.on("resize")` now receives `{type, size, bounds, isFullScreen,
  isMaximized, displayId}`; async shell getters and clipboard paste were updated accordingly.
- Terminal copy falls back to the shell clipboard when WebView2 refuses `execCommand("copy")`
  without DOM user activation; WebGL renderer failures fall back to xterm's DOM renderer.
- `Alt+Shift` keyboard switching, `ru-RU`/`en-US` persistence, EVA themes/HUD/theme editor and
  the AI assistant plugin were re-verified on WebView2.

## Verification

Performed on this machine with the installed build:

- **Rust unit tests:** 13/13 (`data_migration`, `placement`, `open`, `protocol`).
- **`path-win32.js` vs Node `path.win32`:** 4 922/4 922 comparisons matched.
- **Functional CDP suite:** 32/32 passed on WebView2.
- **Evangelion CDP suite:** 28/28 passed on WebView2.
- **Fresh migration:** `%APPDATA%\eDEX-UI` → `%APPDATA%\eDEX-Nova`; old directory hash
  unchanged; `settings.cwd` rewritten; second start uses existing data without re-migrating.
- **Window/F11/clipboard/shortcut checks:** fullscreen ↔ windowed `1200×700` on the correct
  monitor, windowed startup stable, `keepGeometry` `1200×500` → `1200×675`, clipboard
  round-trip, shortcuts registered, invalid `javascript:`/`file:` external URLs rejected,
  single-instance launch focuses the existing window (second process exits 0).
- **PDF.js 4.2.67** ESM module and worker load under the Tauri CSP (worker HTTP 200
  `text/javascript`).
- **Performance (installed, 30 s):** 9 app-core processes, 1.25 % of system CPU, `edexd`
  24.6 MB WS, app working set 483.8 MB (full tree with console/PowerShell/`nvidia-smi`
  613.3 MB); see `docs/PERFORMANCE.md`.
- **Coexistence:** Electron eDEX-UI 3.0 in `%LOCALAPPDATA%\Programs\eDEX-UI` and its
  `%APPDATA%\eDEX-UI` profile are untouched.

## Known limitations

- Windows 10/11 x64 only (the daemon uses ConPTY, DPAPI, `nvidia-smi`, `netstat.exe` and
  `GetSystemPowerStatus`). Linux/macOS are not supported in 4.0.
- The installer is not code-signed; Windows SmartScreen may show a warning.
- Plugins remain trusted in-renderer code with advisory permissions and are not sandboxed.
- Multi-monitor mixed-DPI scaling was not physically tested on this machine (all monitors
  ran at 100%); geometry is handled in physical pixels and the display fallback order is
  covered by unit tests.
- The existing renderer still relies on `'unsafe-inline'` (inline `onclick` handlers and
  xterm's dynamic `<style>` elements); CSP is origin-restricted but keeps that allowance.
  Removing it is planned as a follow-up.

## Credits and license

- Original eDEX-UI by Gabriel “Squared” Saillard — https://github.com/GitSquared/edex-ui
- Fork lineage: `creator-mine/eDEX-UI-security-patched` (3.0.0: Rust `edexd` backend with
  thin Electron shell; 4.0.0: Tauri 2 / WebView2 shell, eDEX-Nova)
- EVA visual mode inspiration and attribution: see `docs/EVANGELION_MODE.md`
- Licensed under GPL-3.0; see `LICENSE`.
