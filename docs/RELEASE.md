# Release process (eDEX-Nova 4.x)

## Local build

```powershell
cd C:\progi\SPEDEX
npm install
npm --prefix src install --omit=optional
npm run package:windows
```

`package:windows` runs:

1. `cargo build --release --manifest-path backend/Cargo.toml` → `backend/target/release/edexd.exe`.
2. Tauri `beforeBuildCommand`: `node scripts/prebuild-web.js` stages and minifies the renderer
   into `prebuild-web/` (Electron files excluded, runtime libraries under `vendor-runtime/`,
   large JSON assets compiled to JS globals, `node_modules/` references rewritten).
3. `tauri build` builds `src-tauri` in release, embeds `prebuild-web/`, maps the resources
   (`edexd/edexd.exe`, `assets/{themes,kb_layouts,fonts,i18n,misc/boot_log.txt}`,
   `plugins/examples`) and packages the NSIS installer
   (`src-tauri/target/release/bundle/nsis/eDEX-Nova_<version>_x64-setup.exe`).
4. `node scripts/collect-artifact.js` copies the installer to
   `dist/eDEX-Nova-Windows-x64.exe` and prints size + SHA256.

Output: `dist/eDEX-Nova-Windows-x64.exe`.

## Automated checks

Before publishing a release, run on the installed build:

```powershell
npm run test:shell          # 15 Rust unit tests (src-tauri) + 10 edexd unit tests (cargo test --manifest-path backend/Cargo.toml)
npm run test:path           # 4 922 comparisons against Node path.win32
npm run test:release-ui     # UI regression tests (keyboard layouts, update checker, staged sandbox CSS with -- --staged)
npm run test:e2e            # launches the built exe with WebView2 remote debugging: 34 functional + 28 EVA checks
```

`tests/run-tests.js` accepts an executable path:
`node tests/run-tests.js "$env:LOCALAPPDATA\eDEX-Nova\eDEX-Nova.exe" --suite=all`.
It expects a WebView2 Runtime and no other eDEX-Nova instance running (single-instance
plugin). The suites leave the profile on theme `tron`, language `ru`, keyboard `ru-RU` and
remove their test theme/plugin/secret.

Data-migration checks (fresh first start) require deleting the test-created
`%APPDATA%\eDEX-Nova` while leaving `%APPDATA%\eDEX-UI` untouched; then launch the installed
exe and verify settings, themes, keyboards, fonts, plugins, DPAPI secrets, `cwd` rewrite and
`.migrated.json`. Never delete the legacy directory in tests.

## Smoke checklist (manual)

- [ ] Install with `/S` (or interactively) → `%LOCALAPPDATA%\eDEX-Nova\eDEX-Nova.exe`,
      desktop and Start Menu `eDEX-Nova.lnk`.
- [ ] First start migrates `%APPDATA%\eDEX-UI` → `%APPDATA%\eDEX-Nova`; old profile untouched;
      second start does not migrate again.
- [ ] App starts fullscreen on the configured monitor; F11 toggles to restored windowed
      bounds (not fullscreen-sized, decorations present); F11 back to fullscreen.
- [ ] Terminal connects, accepts input, dynamic tabs work; Reload UI keeps the primary session.
- [ ] Fonts (including EVA/Geist), bundled audio, AI assistant plugin widget and bundled
      plugin install work from the packaged resources.
- [ ] Themes/theme editor/EVA mode; language + Alt+Shift keyboard switching.
- [ ] Windowed mode with `keepGeometry` keeps 16:9; `lastWindowState.json` updates.
- [ ] Single-instance: starting the exe again focuses the existing window.
- [ ] Uninstall removes the app and shortcuts; `%APPDATA%\eDEX-Nova` remains user data.

## GitHub release

```powershell
gh release create v4.1.1 dist/eDEX-Nova-Windows-x64.exe dist/eDEX-Nova-Windows-x64.exe.sha256 `
  --target master `
  --title "eDEX-Nova 4.1.1 — Tauri/WebView2 shell, Rust edexd backend" `
  --notes-file docs/RELEASE_NOTES_4.1.1.md
Get-FileHash dist/eDEX-Nova-Windows-x64.exe -Algorithm SHA256
```

Update `docs/RELEASE_NOTES_4.1.1.md` with the final SHA256/size before publishing. CI
(`.github/workflows/build-binaries.yaml`) runs `npm ci`, `npm ci --prefix src` and
`npm run package:windows` on `windows-latest` with Node 20 and Rust stable, then uploads
`dist/eDEX-Nova-Windows-x64.exe` as the `eDEX-Nova-Windows-x64` artifact.
