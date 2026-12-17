# Changelog

All notable changes to this fork will be documented in this file.

## [4.2.0] - 2026-12-17

### Added
- **Theme editor** with live terminal recoloring across all open tabs without reconnecting PTYs (HSV wheel/sliders, presets, gallery, recent/favorite colors, EyeDropper when available, `.palette.json` export/import, duplicate/reset), independent `uiColors.*` tokens via `visual_theme.css`, EVA `evaTokens.*` editing, alpha fields and corrected per-theme ANSI/colorFilter handling.
- **Isolated HARDWARE and SECURITY centers** (own WebViews, Tauri capabilities, CSP, navigation allowlist and window-label checks). HARDWARE: per-topic freshness envelopes, `hardware.inventory` RPC (memory, physical disks, fans), extended NVIDIA clocks/fan/power with base fallback, disk read/write rates, thermal components, 60 s/10 min/1 h/24 h/7 d gap-aware history, thresholds and opt-in audible alarm. SECURITY: read-only non-elevated PowerShell checks (Defender, firewall, pending Windows Update restart, BitLocker, Secure Boot, TPM, UAC, Authenticode status), bundled `edexd` SHA-256 build match, privacy overview, plugin permissions, bounded 500-entry event journal with JSON/CSV export. Shared window controls (display choice, layouts, fullscreen, always-on-top, zoom, restore on launch, peer switch).
- **Evangelion HUD upgrade:** three MAGI cards (CASPER/BALTHASAR/MELCHIOR), measured gap-aware history and time-based alert transitions/history, detail views, and an opt-in **Demo** with overheat/missing-sensor/recovery scenes, separate palette/model, keyboard scrubbing and Escape. Live HUD/theme/terminal stay untouched.
- **AI Assistant 1.2.2:** API key and encrypted chat history scoped to the exact normalized Base URL; unsaved URL edits isolate state; legacy unscoped chats remain local archive only and legacy keys are not reused; byte-bounded whole-turn history (48 KiB history / 64 KiB request budget); consent-gated read-only diagnostics (`get_recent_alerts`, `get_app_health`, aggregate `get_system_info`) with exact preview and one-time approval, excluded from durable history/replay; reviewed terminal-selection explanation via command palette (8,000 chars, ANSI/control stripping, no tools/history/storage); interface-language reply instruction; temperature `0` preserved and out-of-range/non-finite values rejected.
- **Tests and tooling:** `test:theme`, `test:dashboards`, `test:native-harness`, Chromium EVA/AI/hardware suites (`tests/eva-chromium.js`, `tests/hardware-chromium.js`, `tests/eva-model.test.js`, `tests/ai-diagnostics.test.js`), isolated Windows native runner (`tests/run-tests.js` with disposable APPDATA/WebView2 profile, verified data path, `--preview-profile`, `--keep`), local HTTP fixture, rustfmt checks in CI.

### Fixed
- `edexd` streamed HTTP preserves UTF-8 across arbitrary chunk boundaries (holds incomplete code points; lossy-replaces malformed sequences like whole-body decoding).
- Windows power status distinguishes unknown, no battery and real 0% charge; UI no longer invents 0%/plugged-in readings.
- Hardware topic freshness is tracked per source; stale temperatures/GPU data are not presented as live or used for history/alarms; history records each source packet once.
- Preview harness reliability: fixed Chromium static-server 404 crash, full-Chrome sandboxed-iframe (OOPIF) handling, native runner env verification, stderr pipe leak and disposable-profile cleanup, and EVA editor reopen race.

### Changed
- Manifests, Cargo packages and installer version bumped to 4.2.0; Rust workspaces formatted with rustfmt.
- `--preview-profile` (or compile-time `EDEX_ISOLATED_PREVIEW=1`) remains an explicit opt-in for the `%APPDATA%\eDEX-Nova-Preview` test profile; normal launches keep `%APPDATA%\eDEX-Nova`.

### Known limitations
- SEC-02 residual: `style-src 'unsafe-inline'` for legacy inline styles and xterm.
- SEC-04: installer and executables are unsigned (Authenticode requires a certificate/HSM and CI secret).
- GitHub Actions workflows were not executed as part of the local release run.
- TCP ping remains active/configurable; bounded `try_send` notification queues may drop under overload.

## [4.1.1] - 2026-12-16

### Fixed
- `UpdateChecker` now compares SemVer major/minor/patch fields and prerelease identifiers correctly (no false update notice for `v4.0.10` on 4.1.0, notices for `4.9.10` → `v5.0.0`, correct prerelease ordering).
- Restored the missing closing brace in `src/assets/kb_layouts/en-WORKMAN.json`; all bundled keyboard layouts parse.
- `scripts/prebuild-web.js` now rewrites `node_modules/` → `vendor-runtime/` in `plugin-sandbox.html`, fixing the sandbox iframe's `augmented-ui.css` path in packaged builds.
- Added `scripts/test-release-ui.js` (`npm run test:release-ui`) with regression tests for layouts, update-checker version ordering and staged sandbox CSS.

## [4.1.0] - 2026-12-16

### Security
- Plugins execute in an opaque-origin sandboxed iframe (`allow-scripts allow-modals`, own CSP with no network/frames/workers) behind a postMessage API; parent DOM, `window.edex`, Tauri globals and `window.__EDEX_SHELL__` are unavailable. `edexd` issues per-plugin capability sessions and enforces method permissions, secret/settings/data scopes and plugin-directory-only `fs.*` on the server. Clipboard reading is not exposed to plugins.
- `edexd` token passed via stdin (removed from argv); WebSocket connections require an allowed `Origin`; missing/foreign origins are rejected.
- Network proxy policy: HTTPS required for remote hosts, DNS resolution checked against loopback/private/link-local/metadata ranges and pinned, redirects disabled; local HTTP AI providers only via explicit `localNetworkAllowlist`; AI plugin validates Base URL.
- Strict `script-src` without `'unsafe-inline'` (inline JS handlers/action strings removed); `dangerousDisableAssetCspModification` removed. `style-src 'unsafe-inline'` remains for xterm/inline styles (residual).
- `open_path` restricted to data-directory files with non-executable extension allowlist; directories open in Explorer only.
- Incomplete migration targets preserved as `eDEX-Nova.incomplete-<timestamp>` backups; migrated plugins disabled and marked `requiresConfirmation`.
- New plugins install disabled; atomic temp+rename install with symlink/reparse rejection and file/size/depth limits; secrets store uses mutex + atomic temp/fsync/rename and refuses corrupted stores; AI history moved to DPAPI secrets with one-time plaintext cleanup.
- Limits: RPC queue/semaphore, 8 MiB file/network/stream limits, WS message/frame limits, bounded connections/watchers/streams/terminals, timeout clamp and plugin-data limit.
- Privacy: `externalIPLookup` and `checkUpdates` default to `false` with settings UI entries; release build has no DevTools feature, capabilities narrowed to `core:event:default`.
- CI: pinned actions, SHA-256 checksum + build provenance attestation, dependency audit workflow (`npm audit` root+renderer, `cargo audit` both lockfiles).
- Tests: functional CDP 34/34, EVA 28/28, backend 10/10, src-tauri 15/15, clippy/fmt clean.

### Known limitations
- SEC-02 residual: `style-src 'unsafe-inline'` (inline style attributes and xterm dynamic `<style>`).
- SEC-04: Authenticode signing still requires a code-signing certificate/HSM and CI secret.
- Workflows not yet executed on GitHub Actions; installer not rebuilt/released for these changes.

## [4.0.0] - 2026-12-15

### Changed
- **Renamed to eDEX-Nova and moved from Electron to Tauri 2 + WebView2.** New product name `eDEX-Nova`, executable `eDEX-Nova.exe`, shortcut `eDEX-Nova.lnk`, identifier `com.creatormine.edex-nova`, installer `dist/eDEX-Nova-Windows-x64.exe` (~11 MB instead of ~100 MB). The renderer runs in WebView2 with no Node.js runtime; the Windows-first Rust `edexd` sidecar, the domain API `window.edex`, plugin API 3.0, EVA mode, RU localization, Alt+Shift layout switching and GeoIP-disabled/globe-off defaults are preserved.
- **Rust shell `src-tauri/`**: one-time atomic data migration, `edexd` spawn/handshake/watchdog, `config.bootstrap`, physical-pixel monitor placement, window state persistence + `edex:win-event` payloads, `shell_*` commands, global shortcuts (`tauri-plugin-global-shortcut`), single-instance, `openPath`/`openExternal`, and a fallback `edex://` protocol with canonical-path whitelist.
- **Data directory `%APPDATA%\eDEX-Nova`** with allowlist migration from `%APPDATA%\eDEX-UI` (temp dir → marker → atomic rename, fallback to legacy on failure, legacy directory untouched, symlinks skipped, absolute paths such as `settings.cwd` rewritten). DPAPI secrets carry over.
- **Renderer adapter `src/shell/adapter-tauri.js` + `src/shell/path-win32.js`** replace the Electron preload bridge; `ui.html` loads compiled JSON globals (`file-icons`, `grid`) and the adapter; `backend/client.js` is unchanged. Plugin CSS/JS loads via the scoped Tauri asset protocol. CSP is set in `tauri.conf.json` with `withGlobalTauri: true` and `dangerousDisableAssetCspModification: ["style-src", "script-src"]`.
- **Build pipeline**: `scripts/prebuild-web.js` stages/minifies the renderer into `prebuild-web/` (runtime libraries under `vendor-runtime/`, no `node_modules` in the frontend), Tauri NSIS bundles `edexd.exe`, assets and `plugins/examples`, and `scripts/collect-artifact.js` writes `dist/eDEX-Nova-Windows-x64.exe`. Root `package.json`/`src/package.json` and `.github/workflows/build-binaries.yaml` updated; Electron, electron-builder, `_boot.js`, `preload.js`, `services/ipc.service.js` removed.

### Fixed
- F11/fullscreen exit restores the saved windowed outer bounds on the correct monitor (guarding against Tauri/Windows applying their own pre-fullscreen placement afterwards); `setSize`/`setBounds` use outer pixels like Electron.
- Window resize handling, clipboard paste, `screen.getAllDisplays()` and the terminal welcome line (`WebView2 <ver>`) work with async shell primitives; terminal copy falls back to the shell clipboard when `execCommand("copy")` is refused; WebGL renderer failures fall back to xterm's DOM renderer.
- Plugin loading works from the Tauri asset protocol (`convertFileSrc`), including the AI assistant and bundled `hello-world` install from packaged resources.

### Added (tests/docs)
- `tests/run-tests.js` + `tests/functional.js` (32 checks) + `tests/eva.js` (28 checks) driven over WebView2 CDP; `scripts/test-path-win32.js` (4 922 comparisons against Node `path.win32`); Rust unit tests (13).
- `docs/TAURI_SHELL_CONTRACT.md`, `docs/PHASE0_REPORT.md`, rewritten `docs/ARCHITECTURE.md`, `docs/PERFORMANCE.md`, `docs/RELEASE.md`, `docs/RELEASE_NOTES_4.0.0.md`, updated README/SECURITY/PLUGINS/AI_PLUGIN/EVANGELION_MODE/SHORTCUTS.

## [3.0.0] - 2026-12-15

### Added
- **Rust backend daemon (`backend/`, `edexd.exe`)** as a sidecar owned by the window shell: authenticated loopback WebSocket (`127.0.0.1:<ephemeral>`, 256-bit per-launch token), JSON-RPC + server push, `\0`-prefixed JSON control frames on terminal sockets, parent-process watchdog. Sources: `backend/crates/edexd` (rpc, telemetry, term, config, fsops, plugins, secrets, net, gpu, win) and `backend/crates/edex-protocol`.
- **Push-based telemetry**: one sampler (`cpu`, `mem`, `processes`, `disks`, `net`, `connections`, `gpu`, `thermals`, `battery`) with per-topic cadences, sampled only while subscribed; `performanceMode` multiplies cadences by 3; `telemetry.subscribe` / `telemetry.snapshot` client API.
- **Domain renderer client** (`src/backend/client.js`): fetches a fresh `config.bootstrap` on every page load, exposes `window.edex` (`telemetry`, `system`, `gpu`, `netstat`, `net`, `fs`, `terminal`, `settings`, `themes`, `keyboards`, `plugins`, `secrets`, `update`, `log`, `backend`) merged with `window.edexShell` primitives, then loads `i18n.js` and `_renderer.js`.
- **ConPTY sessions in Rust** (`portable-pty`): one session per tab, primary session reused across UI reloads, per-session backlog replayed on attach (fixes missed ConPTY `ESC[6n` handshake), exit events over the terminal WebSocket.
- **DPAPI secrets** (`CryptProtectData`) in `edexd`; **HTTP proxy + streaming**, external IP, TCP ping, GitHub update check, GPU (`nvidia-smi --loop=2` + fallbacks), battery (`GetSystemPowerStatus`), plugin storage/installation in Rust.
- **Docs**: rewritten `docs/ARCHITECTURE.md`, `docs/PLUGINS.md` API 3.0 and migration notes, `docs/PERFORMANCE.md` 3.0 section, `docs/RELEASE_NOTES_3.0.0.md`, new `media/screenshot_v3.png` and refreshed EVA screenshots.

### Changed
- **Electron is now only a window shell**: `src/_boot.js` spawns `edexd`, reads the ready handshake and creates the window; `src/preload.js` exposes `window.edexShell` (window, screen, global shortcuts, clipboard, `shell.open*`, folder dialog, last window state, bundled assets, path helpers); `src/services/ipc.service.js` is shell-only.
- **Widgets render from pushed snapshots** (`cpuinfo`, `ramwatcher`, `sysinfo`, `diskusage`, `thermals`, `gpuinfo`, `hardwareInspector`, `conninfo`, `netstat`, `toplist`, `evaHud`, `locationGlobe`).
- **Plugin API 3.0**: `api.systeminfo` replaced by `api.telemetry.subscribe/snapshot` + `api.system.info()`; `api.netstat` has no `geoIP`. Example AI assistant migrated.
- `settings.save` is owned by `edexd`: defaults merged, duplicate layout ids removed, pre-3.0 settings migrated (`settingsVersion: 3`).
- Network interfaces are ranked so physical adapters are chosen before VPN/virtual adapters in Netstat.
- Installer is lighter (≈100 MB vs ≈127 MB): Node `node-pty`, `systeminformation`, `maxmind`, `geolite2-redist`, `shell-env`, `username`, `which`, `tail`, `addon-attach` removed; `edexd.exe` (≈4.7 MB) shipped in `resources/edexd/`.

### Removed
- `window.si` proxy, `src/_multithread.js`, `src/services/{net,plugins,gpu,secrets}.service.js`, Node terminal server (`ws` on fixed ports 3000+n), `systeminformation` and `node-pty` dependencies.
- **GeoIP disabled**: no GeoLite2 download, no `netstat.geoIP` RPC/client method, no `geoIPcache`.

### Fixed
- Panels no longer mount twice when `settings.layout` contains duplicate ids (deduplicated in the registry and on save/migration).
- `conninfo` / `cpuinfo` stale DOM references after sibling `parent.innerHTML += ...` re-renders.
- Fresh installs and pre-3.0 settings now start with the **network globe off by default** (`globeMode: "off"`, `globe` removed from the default layout).

## [2.6.0] - 2026-12-15

### Changed
- **Evangelion visual mode is opt-in**: `tron` is the saved theme again (and remains the built-in default for new installs). EVA stylesheets, palette tokens and the `EVA HUD` module are only active while an `evangelion*` theme is selected.
- **No Japanese characters in EVA mode**: removed the kanji captions from title strips (`系統`, `通信`, `主殻`) and from the EVA HUD (header, status plate, stat tiles, scope caption, overload plate, `MAGI-01 · 中枢` → `MAGI-01`). All captions are Russian/English; Japanese fonts are no longer referenced.
- EVA HUD "ok" state now uses the `ok` palette token consistently for plates, readouts and level bars.

### Added
- **Editable EVA palette (`evaTokens`)**: the palette of an EVA theme lives in its JSON (`bg`, `surface`, `surface2`, `accent`, `accentInk`, `ink`, `muted`, `ok`, `lock`, `drift`, `alert`, `alertInk`, `blue`, `segOff`, `tint`, `grid`, `gridStrong`, `glow`, `alertGlow`, `textGlow`). `_loadTheme()` applies them as inline CSS variables on `<html>` and clears them when leaving EVA mode; a hex `accent` also drives `--color_r/g/b` so scanlines, scrollbars, selection and sliders stay in sync. Bundled `evangelion*.json` themes ship their current palettes in `evaTokens`; older copies without it fall back to the CSS defaults.
- **“EVA-палитра” section in the theme editor**: for themes with `eva` it replaces the plain Accent R/G/B fields and exposes all 20 palette tokens with live preview. **Дублировать → изменить цвета → Сохранить** creates a custom recoloured EVA theme; saving keeps `eva`/`css`, keeps `evaTokens` and writes `colors.r/g/b` derived from the accent.
- The theme editor's field list now scrolls inside the dialog (header, theme selector and buttons stay visible) and EVA token inputs are wider, so 20 fields and long `box-shadow`/`rgba(...)` values fit any screen.
- Russian translations for the new editor section and fields (`themeEditor.evaPalette`, `themeEditor.field.evaTokens.*`).

### Fixed
- Theme editor no longer clips its title and first fields when the form is taller than the screen (internal scrolling container instead of an over-tall dialog).
- `evaUi.class.js` no longer ships Japanese default captions.

### Documentation
- `docs/EVANGELION_MODE.md`: palette token table, theme-editor and JSON instructions, updated file list and screenshots without kanji.

## [2.5.0] - 2026-12-15

### Added
- **Evangelion visual mode** after [EVA-UI](https://www.ff.bio/ui/evangelion) (MIT), ported to vanilla JS/CSS:
  - three themes selectable in **Settings → theme**: `evangelion` (Original: amber / vermilion / cel-mint with halation), `evangelion-modern` (zinc + Geist, flat square cards) and `evangelion-mono` (zero-hue greys, no glow);
  - full-shell restyle: HUD grid ground, scanlines, vignette, hazard-tape top edge, kanji title tags, instrument-plate modules, display clock, segmented progress bars, EVA terminal frame and tabs, framed key caps, EVA dialogs / settings / command palette / theme editor / plugin manager;
  - bundled OFL fonts (Barlow Condensed, Share Tech Mono, League Gothic, Geist, Geist Mono) for offline use; Russian text stays on the bundled United Sans.
- **EVA HUD module** (`EVA HUD (Evangelion)` in Panel layout, mounted only in EVA themes at the top of the right column):
  - vanilla ports of EVA-UI's `EvaStatusPlate`, `EvaStatTile`, `EvaScope` and `EvaLevelBars` (`window.EvaUI`);
  - real telemetry: sync ratio = 100 − CPU load, CPU load, active memory, per-core level bars with an 85% limit line, oscilloscope trace driven by the live load and a stepped-blink overload alarm above 70%.
- Theme JSON extension: optional `"eva"` variant name and `"css"` asset list applied by `_loadTheme()`; the EVA stylesheets and HUD are not loaded for other themes.
- `eva` font folder mirroring: `_boot.js` now mirrors subfolders in `assets/fonts` recursively (instead of crashing with `EISDIR`).
- Russian and English strings for the HUD (`widget.evaHud.*`), docs in `docs/EVANGELION_MODE.md`, attribution in `docs/licenses/EVA-UI-MIT.txt` and `src/assets/fonts/eva/OFL.txt`.

## [2.4.1] - 2026-12-04

### Added
- **`keyboardFollowsSystem` setting** (default `true`):
  - pressing **Alt+Shift** instantly switches the on-screen keyboard between `en-US` and `ru-RU`;
  - the first typed letter corrects the pair if Windows has more than two layouts or the app started out of sync;
  - the chosen layout is saved to `settings.json`;
  - custom layouts (`en-GB`, Dvorak, etc.) are left untouched;
  - setting it to `нет` disables both the hotkey switch and the letter correction.

### Fixed
- Real Alt+Shift events are detected without intercepting the Windows layout switch.

## [2.4.0] - 2026-12-04

### Added
- **`autoKeyboardLayout` setting** (default `true`): when the interface language changes, the on-screen keyboard automatically switches to the standard layout for that language:
  - `ru` → `ru-RU`
  - `en` → `en-US`
- The keyboard select updates immediately in the settings form. A manual layout choice made after changing the language is preserved on save.
- If the mapped layout is not installed, the current layout stays unchanged.
- Boolean settings now display `да` / `нет` in Russian instead of `true` / `false`.

## [2.3.9] - 2026-12-04

### Added
- **Russian on-screen keyboard layout `ru-RU`** (ЙЦУКЕН):
  - Cyrillic letters with Shift/CapsLock uppercase;
  - `ё/Ё`, `х/Х`, `ъ/Ъ`, `ж/Ж`, `э/Э`, `б/Б`, `ю/Ю`;
  - Russian number-row shift symbols (`"`, `№`, `;`, `%`, `:`, `?`, `*`, `(`, `)`);
  - preserved Ctrl/Alt/Fn mappings and function keys.
- The layout appears in **Settings → keyboard** and can be saved and restored across restarts.

## [2.3.8] - 2026-12-04

### Added
- **Full Russian localization.** Translated the dashboard widgets (CPU, memory, processes, network, globe, GPU, disks, thermals, hardware), the file manager, modal buttons and titles, keyboard-shortcut help, theme editor, plugin manager, update dialog, fuzzy finder, command palette, boot greeting, and the AI assistant (labels, buttons, statuses, tool confirmations).
- Russian plugin names/descriptions for bundled plugins (`nameRu` / `descriptionRu`).
- `window.t()` now supports `{placeholder}` interpolation.

### Fixed
- Shortened long Russian labels to prevent overlap in narrow widgets (uptime, network header, globe, traffic, GPU rows, memory usage).
- Memory usage is shown as `9 / 16 GiB` in Russian; the network header shows just the interface name.
- The file manager keeps its CSS type classes while displaying translated type labels.

## [2.3.7] - 2026-12-04

### Fixed
- **Same monitor is now restored reliably.** Electron's `display.id` changes between application restarts, so matching by id alone can land on the wrong monitor. Window state now also stores the monitor geometry (`displayBounds`) and matches it first, falling back to `settings.monitor` and then the primary display.
- Added a nearest-point fallback for the case where a monitor's resolution changed but it is still connected.

## [2.3.6] - 2026-12-03

### Added
- **Window state persistence.** Fullscreen, maximized state, window bounds, and the monitor (`displayId`) are saved and restored across restarts.
- `getBounds()` / `setBounds()` in the preload window bridge.

### Fixed
- Fullscreen is now actually restored on startup. Previously `useFullscreen` was read but the window was created windowed and never switched.
- The app returns to the same monitor. If that monitor is disconnected, it falls back to `settings.monitor` and then to the primary display.
- Leaving fullscreen restores the previous windowed bounds instead of always forcing 960×540.
- `lastWindowState` saves are merged, so the renderer's fullscreen toggle no longer overwrites the saved bounds/displayId.

## [2.3.5] - 2026-12-03

### Fixed
- **Settings window bottom no longer looks cut off.** The settings table used `tbody { display: block }` with an inner scroll area, which cut rows mid-height and broke column alignment. It now uses a proper scroll container with a sticky header, a visible scrollbar, aligned columns, and padding below the buttons.
- Panel-layout checkboxes keep their native size; the generic `td input { width: 100% }` rule no longer stretches them across the row.
- The modal footer no longer sits flush against the bottom edge, so the window frame stays visible.

## [2.3.4] - 2026-12-03

### Fixed
- **Windows file manager navigation.** CWD tracking is Unix-only, but the Windows fallback mode was never activated, so the file manager stayed stuck and clicking folders did nothing. It now enters detached mode with a valid starting path: clicking folders and nested folders, `Go up`, `Show disks`, and opening a drive all work.
- The filesystem attaches reliably even when the terminal reports its cwd before the widget subscribes, and no longer passes the raw `FALLBACK |-- …` marker as a path.
- Disk view no longer shows garbled Windows volume labels; it falls back to the drive letter when the label contains replacement characters.

## [2.3.3] - 2026-12-03

### Fixed
- Restored `augmented-ui` styling: migrated to the v2 `data-augmented-ui` attribute and the correct `augmented-ui.css` path. Clipped borders now render again.
- Fixed the PDF preview: pinned `pdfjs-dist` to the 3.x UMD build (`build/pdf.js`) expected by the document reader.
- The AI assistant now shows provider/network errors in the chat instead of a permanent “…” bubble, including the failing URL and error code.
- The file manager now falls back to the configured working directory after a UI reload, instead of staying blank until the shell reports its cwd.

### Changed
- Bundled AI assistant plugin bumped to 1.1.0. Reinstall it from **Plugins → Install AI assistant** to update an existing installation.

## [2.3.2] - 2026-12-03

### Changed
- GPU metrics come from a single persistent `nvidia-smi --loop=2` process shared by the GPU and Thermals widgets; no repeated spawns.
- Added a shared `systeminformation` cache (2s, 5s in performance mode) to deduplicate WMI calls across widgets.
- The GPU stream is disabled automatically on systems without NVIDIA and falls back to `systeminformation`.

### Performance
- eDEX-UI CPU sum: ~4.2% → ~2.9% of system in the test sample; one persistent `nvidia-smi` instead of repeated spawns.

## [2.3.1] - 2026-12-03

### Added
- Performance mode: 3x slower polling, 2 `systeminformation` workers, background throttling.
- Globe modes: `live`, `beauty` (baked 72-frame rotation at ~8 FPS) and `off`.

### Changed
- GPU metrics are cached for 2.5s to avoid duplicate `nvidia-smi` calls.
- Lower CPU/GPU usage on older hardware (measured system CPU average 78% → 42%, GPU 27% → 19%).

## [2.3.0] - 2026-12-03

### Added
- Module registry with slots, ordering and a schema-driven settings editor.
- Panel layout editor with enable/disable and reordering.
- Plugin system: `plugin.json`, install from folder, enable/disable, permissions, widget/command API and manager (`Ctrl+Shift+E`).
- Example plugin (`src/plugins/examples/hello-world`) and plugin documentation.
- GPU, disk usage and thermal widgets (NVIDIA via `nvidia-smi`).
- Dynamic terminal tabs with no hard limit, close/rename and dynamic port allocation.
- Command palette (`Ctrl+Shift+O`) with core actions, themes and plugin commands.
- Theme editor with live preview (`Ctrl+Shift+T`).
- English/Russian localization (`language` setting).
- Event bus for modules and plugins.
- AI assistant example plugin (OpenAI-compatible, Ollama, LM Studio) with encrypted API key storage.
- Plugin network proxy (`api.net.fetch`) and encrypted secrets API (`api.secrets`).
- AI streaming responses, Stop button, model discovery and one-click terminal command execution with confirmation.
- AI chat history, markdown rendering and tool-calling (`get_system_info`, `run_command`).
- Plugin data API (`api.data`) and GPU permission (`api.gpu`).

### Changed
- Renderer migrated to `contextIsolation: true`, `nodeIntegration: false` and a `preload` bridge; `@electron/remote`, `nanoid` and `mime-types` removed.
- `node-pty` upgraded to 1.1.0 with N-API prebuilds; Windows installs no longer compile `node-pty`.
- Browser dependencies are loaded as UMD bundles or via the small esbuild vendor bundle.
- Terminal tabs, settings editor and command palette use the new registry/bridge.

### Fixed
- Electron 37 boot: `electron.remote` API usage and xterm `allowProposedApi`.
- RAM watcher failing on Windows memory values.
- Windows CWD/process tracking log noise.
- GeoIP moved to the main process so the renderer no longer crashes on `maxmind`/`geolite2`.
- Update checker handles repositories without releases gracefully.

## [Unreleased] - 2025-10-05

### Updated Dependencies

#### Major Updates
- **Electron**: v12.1.0 → v37.6.0 (latest stable)
  - Includes all security patches and performance improvements from 25 major versions
  - Updated Chrome rendering engine to v138
  - Updated Node.js to v22.19.0
- **electron-builder**: v22.14.5 → v26.0.12
  - Better support for modern packaging formats
  - Improved build performance
- **@electron/rebuild**: v3.7.4 (added as recommended package)
  - Replaces deprecated electron-rebuild for native module compilation

#### Frontend Dependencies
- **@xterm/xterm**: v5.5.0 (migrated from deprecated xterm package)
- **@xterm/addon-attach**: v0.11.0 (from xterm-addon-attach v0.6.0)
- **@xterm/addon-fit**: v0.10.0 (from xterm-addon-fit v0.5.0)
- **@xterm/addon-ligatures**: v0.9.0 (from xterm-addon-ligatures v0.5.1)
- **@xterm/addon-webgl**: v0.18.0 (from xterm-addon-webgl v0.11.2)
- **@electron/remote**: v2.1.3 (from v1.2.2)
- **systeminformation**: v5.27.11 (from v5.23.8)
- **ws**: v8.18.3 (from v7.5.10)
- **node-pty**: v1.0.0 (from v0.10.1)
- **pdfjs-dist**: v4.9.296 (from v4.2.67)
- **augmented-ui**: v2.0.0 (from v1.1.2)
- **color**: v4.2.3 (from v3.2.1)
- **geolite2-redist**: v3.0.3 (from v2.0.4)
- **howler**: v2.2.4 (from v2.2.3)
- **maxmind**: v4.3.29 (from v4.3.2)
- **smoothie**: v1.36.1 (from v1.35.0)
- **tail**: v2.2.6 (from v2.2.4)
- **which**: v5.0.0 (from v2.0.2)

#### Build Tool Updates
- **clean-css**: v5.3.3 (from v5.2.1)
- **terser**: v5.44.0 (from v5.9.0)
- **node-abi**: v3.77.0 (from v2.30.1)
- **node-json-minify**: v3.0.0 (from v1.0.0)

### Changed

#### API Compatibility
- Removed deprecated `enableRemoteModule` webPreference (deprecated in Electron 14+)
- Added proper `@electron/remote` initialization with `enable()` call for window
- Updated to use modern Electron IPC patterns

#### Build Requirements
- **Node.js**: Now requires v20.x LTS (previously v16)
- **Python**: Now requires Python 3.8+ (previously locked to 3.10)
- Build scripts no longer require specific Python version path

#### Code Changes
- Migrated all xterm imports to use @xterm/* namespace
- Fixed CommonJS/ESM compatibility issues in dependencies
- Updated import statements in `src/classes/terminal.class.js`

### Fixed
- Zero security vulnerabilities in all dependencies (previously had multiple)
- Electron ASAR integrity bypass vulnerability (CVE in Electron <35.7.5)
- Deprecated package warnings for xterm ecosystem
- Network request vulnerabilities in outdated ws package
- Compatibility with modern Node.js and build tools

### Security
- **Critical**: Updated from Electron 12 (May 2021, end-of-life) to Electron 37 (October 2025)
- **High**: Updated ws from 7.5.10 to 8.18.3 (multiple security fixes)
- **Moderate**: Various dependency security patches

### Documentation
- Updated README with new Node.js v20.x requirement
- Updated README with simplified Python installation (any modern version)
- Added troubleshooting section for build issues
- Added changelog section documenting recent updates
- Simplified installation instructions (removed Python version pinning)

### Developer Experience
- Faster dependency installation (removed legacy version constraints)
- Better compatibility with modern development environments
- Clearer error messages from updated dependencies
- Updated to use @electron/rebuild (recommended by Electron team)

## [2.2.8] - Previous Release

### Security
- Fixed critical WebSocket hijacking vulnerability
- Added origin validation for WebSocket connections
- Rejected unauthorized connection attempts are now logged

---

**Note**: This fork maintains compatibility with the original eDEX-UI while incorporating critical security fixes and modernizing the dependency stack. All changes are designed to be minimal and focused on security, stability, and maintainability.
