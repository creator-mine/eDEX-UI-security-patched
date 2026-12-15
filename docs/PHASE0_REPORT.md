# Phase 0 report — Tauri 2 / WebView2 prototype

Status: **complete**. The prototype is `src-tauri/` and is not the production
shell yet (no `edexd` spawn, migration or window-state persistence — those are
Phases 1–2). Everything below was measured on this machine with the built
release binary and again with the installed NSIS build.

## Environment

| Component | Version / value |
|---|---|
| OS | Windows x64, 1920×1080 desktop, NVIDIA GeForce GTX 1660 SUPER |
| WebView2 Runtime | 158.0.0.0 |
| Tauri crate / CLI | 2.13.1 (tauri-utils 2.11.1, wry 0.58.2, tao 0.38.0) |
| Rust | 1.100.1 (stable-x86_64-pc-windows-msvc) |
| Node / npm | 24.19.0 / 11.17.0 |
| Tauri identifier | `com.creatormine.edex-nova` |
| Frontend origin | `http://tauri.localhost` |
| Asset origin | `http://asset.localhost` |
| Custom fallback origin | `http://edex.localhost` |

## Automated probe result

Command: `node scripts/phase0-test.js --json <file>`.
It installs a test-only font + plugin fixture under `%APPDATA%\eDEX-Nova`
(copies the real Fira Code `.woff2`, creates `plugins/phase0-probe/{style.css,main.js}`),
starts `eDEX-Nova.exe` with `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<free port>`,
waits for `window.__PHASE0_READY__` over CDP and removes the fixture afterwards.

**Release binary: 15/15 checks passed, 0 CSP violations, 0 page errors.**
**Installed binary (NSIS): 15/15 checks passed, 0 CSP violations, 0 page errors.**

| # | Check | Result |
|---|---|---|
| 1 | Runtime | `http://tauri.localhost`, WebView2 158.0.0.0, CSP header present, global Tauri API (`core`, `event`, `window`, `webview`, `path`, …) |
| 2 | IPC invoke `proto_info` | `eDEX-Nova` 4.0.0, identifier `com.creatormine.edex-nova`, data dir `%APPDATA%\eDEX-Nova` |
| 3 | WebGL context | WebGL 2.0 (OpenGL ES 3.0 Chromium), ANGLE NVIDIA D3D11 |
| 4 | Font via asset protocol | `phase0_probe.woff2` loaded via `FontFace`, `document.fonts.check = true`, HTTP 200 |
| 5 | Font via `edex://` fallback | same file loaded via `http://edex.localhost/...`, HTTP 200 |
| 6 | xterm WebGL renderer | `WebglAddon` loaded without error, 2 canvases created |
| 7 | xterm ligatures addon | `LigaturesAddon` loaded, terminal buffer contains probe text, character joiner returns 2 ranges on line 0 |
| 8 | Plugin CSS via asset protocol | `<link>` applied (`rgb(17, 34, 51)`) |
| 9 | Plugin CSS via `edex://` fallback | `<link>` applied (`rgb(68, 85, 102)`) |
| 10 | Plugin script via asset protocol | `<script>` executed, 1 load |
| 11 | Plugin script via `edex://` fallback | `<script>` executed, 1 load |
| 12 | Bundled audio | `assets/audio/stdout.wav` fetched (7 644 bytes), decoded 0.021 s, Howler loaded 0.021 s, AudioContext state `running` |
| 13 | Asset protocol scope | outside file `%APPDATA%\eDEX-UI\settings.json` rejected with HTTP 403 |
| 14 | `edex://` whitelist | outside file → 403, traversal `..%2F..%2F..%2FWindows%2Fwin.ini` → 403, missing → 404, CSS → 200 `text/css; charset=utf-8` |
| 15 | CSP / console cleanliness | 0 violations, 0 page errors, 0 console warnings |

Fixture files are test-prefixed and cleaned; `%APPDATA%\eDEX-UI` was not
modified, and `%APPDATA%\eDEX-Nova` is removed when empty.

## Findings that change the plan

1. **`withGlobalTauri` is an `app` field.** Placing it at the top level of
   `tauri.conf.json` silently leaves `window.__TAURI__` undefined. It must be
   `app.withGlobalTauri: true`. The adapter therefore can use
   `window.__TAURI__.core.invoke` / `convertFileSrc` directly without the
   `@tauri-apps/api` JS bundle.
2. **Tauri's CSP nonce breaks xterm's runtime `<style>` elements.** Tauri
   injects the CSP as a response header and appends a nonce to `style-src`;
   with a nonce present WebView2 ignores `'unsafe-inline'` and blocks the four
   `<style>` nodes xterm.js creates. The fix is
   `app.security.dangerousDisableAssetCspModification: ["style-src"]` (Phase 1
   additionally added `"script-src"` because the legacy UI uses inline
   `onclick="..."` handlers that were blocked by Tauri's script hashes).
   `'unsafe-inline'` then works for inline styles/scripts and the origin
   allowlist stays in force. No CSP violations remain after the change.
3. **Asset protocol works and is sufficient as the primary path.**
   * `tauri = { features = ["protocol-asset"] }`, `app.security.assetProtocol.enable: true`, `scope: []`.
   * Scope is granted at runtime in Rust: `app.asset_protocol_scope().allow_directory(&fonts, true)` and the same for `plugins`.
   * `convertFileSrc(path, "asset")` yields `http://asset.localhost/C%3A%5C...` on Windows.
   * User fonts, plugin CSS and plugin JS load from `%APPDATA%\eDEX-Nova` with CORS handled by WebView2; files outside the two directories return 403.
   * The `Access-Control-Allow-Origin` header is not visible in `fetch().headers` for either asset or custom protocol on WebView2, although cross-origin loads/fetches succeed. Do not assert on that header in tests.
4. **Custom `edex://` fallback works as a drop-in backup.** Registered with
   `register_uri_scheme_protocol("edex", …)`; on Windows the URL is
   `http://edex.localhost/<urlencoded absolute path>`. The handler canonicalizes
   the path and only serves files below the `fonts/` and `plugins/` roots
   (403 outside/traversal, 404 missing, CORS + `Cross-Origin-Resource-Policy`
   headers). Keep it in `src-tauri` for Phase 1 as a ready fallback; the adapter
   can switch protocols with one URL helper.
5. **xterm WebGL and ligatures work in WebView2.** WebGL2 runs on hardware
   ANGLE/D3D11. Because the WebGL renderer paints to canvas, the probe checks
   `term.buffer.active` and the character joiner instead of `.xterm-rows`;
   parity tests in Phase 4 must do the same. Keep the planned `try/catch`
   fallback around `WebglAddon` for GPUs/drivers without WebGL.
6. **Bundled audio works without extra plugins.** `fetch` + `decodeAudioData`
   and Howler both succeed, and `Howler.ctx` is already `running` in the
   prototype.
7. **Remote debugging works with existing CDP tooling.**
   `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<port>`
   exposes `/json/list`; the page target is `http://tauri.localhost/`.
   `scripts/phase0-test.js` is reusable for later parity runs.
8. **Contract refinements.** `assets.*` and `fonts.*` do **not** need to become
   async: `assets` are served from the inlined bootstrap map / compiled JS
   globals, `fonts.url` is a synchronous `convertFileSrc` call, and
   `lastWindowState.load` uses the startup cache injected by Rust. The actual
   sync→async changes remain `win.isFullScreen/isMaximized/getSize/getBounds`,
   `screen.getAllDisplays`, and `clipboard.readText` (see
   `docs/TAURI_SHELL_CONTRACT.md` §2). `lastWindowState.save`, `open*`,
   `shortcuts.register`, `pickFolder`, `username` were already Promise-based.

## Identity, build and installer verification

| Item | Verified value |
|---|---|
| Cargo package / bin | `edex-nova` / `[[bin]] name = "eDEX-Nova"` |
| `productName` / `mainBinaryName` | `eDEX-Nova` / `eDEX-Nova` |
| Release binary | `src-tauri\target\release\eDEX-Nova.exe` — 9 378 304 bytes, SHA256 `B90683C474619E40F72DFB13EDB52358F2869424C7B5AD42E844CFA115810C4F` |
| NSIS installer | `src-tauri\target\release\bundle\nsis\eDEX-Nova_4.0.0_x64-setup.exe` — 4 024 167 bytes (3.84 MiB), SHA256 `FBF7CB1998FFD7EB15A99C246E1FE4F75C884F37C44FF359F2AA1F58761CD07B` |
| Installer artifact naming | Tauri 2.13.1 emits `<productName>_<version>_<arch>-setup.exe`; final packaging copies/renames it to `dist/eDEX-Nova-Windows-x64.exe` (the temporary Phase 0 copy was removed from `dist/` after verification) |
| Silent install (`/S`) | exit 0; installs to `%LOCALAPPDATA%\eDEX-Nova\eDEX-Nova.exe` + `uninstall.exe` |
| Desktop shortcut | `eDEX-Nova.lnk` → `%LOCALAPPDATA%\eDEX-Nova\eDEX-Nova.exe`, working dir `%LOCALAPPDATA%\eDEX-Nova` |
| Start Menu shortcut | `%APPDATA%\Microsoft\Windows\Start Menu\Programs\eDEX-Nova.lnk` → same target |
| Installed build probe | 15/15 passed |
| Silent uninstall | exit 0; install dir and both shortcuts removed |
| Electron 3.0 coexistence | `%LOCALAPPDATA%\Programs\eDEX-UI\eDEX-UI.exe` and `%APPDATA%\eDEX-UI` untouched |
| WebView2 cache | stored outside the data dir under `%LOCALAPPDATA%\com.creatormine.edex-nova` (~15 MB after the probe run) |

Hashes above are from the final `cargo fmt`-clean rebuild. The install/uninstall/shortcut
verification above ran on the same sources right before formatting (formatting-only
difference). After the final test the prototype's WebView2 cache directory was removed;
`%APPDATA%\eDEX-Nova` does not exist, ready for the Phase 1 migration test.

The Tauri NSIS config used: `bundle.targets: ["nsis"]`,
`bundle.windows.installMode: "currentUser"` (under `nsis`),
`bundle.windows.webviewInstallMode: { "type": "embedBootstrapper" }`.
`tauri.conf.json` keeps `bundle.resources` empty in Phase 0; shipping
`edexd.exe`, `assets` and `plugins/examples` is Phase 3.

## How to reproduce Phase 0

```powershell
# stage the probe frontend (also runs automatically as beforeBuildCommand)
node scripts/prebuild-phase0.js

# build release exe + NSIS installer (incremental: ~1 min; clean: ~4–5 min)
$env:Path="$env:USERPROFILE\.cargo\bin;$env:Path"
npx --yes @tauri-apps/cli@2.13.1 build --ci

# run the WebView2/CDP probe (sets up and removes its fixture)
node scripts/phase0-test.js --json "$env:LOCALAPPDATA\Temp\opencode\phase0-result.json"
```

Files added in Phase 0:

* `src-tauri/` — prototype crate, config, icon, probe page (`proto/`).
* `scripts/prebuild-phase0.js` — stages `prebuild-proto/` (gitignored).
* `scripts/phase0-fixture.js` — creates/removes test-only fixture files in `%APPDATA%\eDEX-Nova`.
* `scripts/phase0-test.js` — launch + CDP evaluator with pass/fail exit code.
* `docs/TAURI_SHELL_CONTRACT.md` — API contract and sync→async map.
* `docs/PHASE0_REPORT.md` — this report.

> The Phase 0 probe crate/page and staging scripts were replaced by the production shell in
> Phase 1 and removed in Phase 3; this report is kept as the historical record of the prototype.

Next: Phase 1 — production Rust shell (`src-tauri/src/{main,daemon,placement,window_state,commands,shortcuts,open,data_migration}.rs`) and JS adapter.
