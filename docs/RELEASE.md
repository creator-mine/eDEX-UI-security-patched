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

Before publishing:

```powershell
cargo fmt --manifest-path backend/Cargo.toml --all -- --check
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo test --locked --manifest-path backend/Cargo.toml
npm run test:shell
npm run test:path
npm run test:release-ui -- --staged
npm run test:native-harness
```

### Windows native smoke suites

Close other eDEX-Nova windows first (the native app enforces a single instance).
Install the WebView2 Runtime, then use the installed executable, or one in a
build directory with all bundled resources:

```powershell
node tests/run-tests.js "C:\path\to\eDEX-Nova.exe" --suite=all
node tests/run-tests.js "C:\path\to\eDEX-Nova.exe" --suite=all --preview-profile
```

`--preview-profile` explicitly requests preview mode; a binary compiled for
preview already defaults to it. `--suite=eva` or `--suite=functional` runs one
suite. The runner gives the child process disposable APPDATA and WebView2 data
folders. The suites verify the actual data path reported by the running app
before changing anything, and the runner removes the disposable folders when
done. `--keep` retains the test app and profile for inspection. Network fetch
and stream tests use an explicitly allowlisted loopback fixture; installed
adapter names and NVIDIA/temperature/battery availability are not prerequisites.
Do not connect these suites directly to a personal profile. Test migration only
with a disposable copy of a legacy profile.

After building the installer, also run the native suite against the installed
`%LOCALAPPDATA%\eDEX-Nova\eDEX-Nova.exe` with `--suite=all` (isolated temporary profile) and
verify the installed `FileVersion`/`ProductVersion` match the release version.

### Staged renderer on Chromium

```powershell
npm run web:stage
$env:CHROME_BIN = "C:\path\to\chrome-headless-shell.exe" # Chromium or Chrome for Testing
node tests/eva-chromium.js
node tests/hardware-chromium.js prebuild-web
$env:EDEX_CHROMIUM_AI = "1"
$env:EDEX_TEST_AI_LANGUAGE = "ru"
node tests/eva-chromium.js
$env:EDEX_TEST_AI_LANGUAGE = "en"
node tests/eva-chromium.js
Remove-Item Env:EDEX_CHROMIUM_AI
$env:EDEX_CHROMIUM_NATIVE_EVA = "1"
node tests/eva-chromium.js
Remove-Item Env:EDEX_CHROMIUM_NATIVE_EVA
```

The last variant runs the same EVA checks as the native suite, but with simulated
IPC and telemetry. A Chromium pass does not replace a Windows WebView2 run.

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
gh release create v4.2.0 dist/eDEX-Nova-Windows-x64.exe dist/eDEX-Nova-Windows-x64.exe.sha256 `
  --target master `
  --title "eDEX-Nova 4.2.0 — Theme editor, HARDWARE/SECURITY centers, EVA MAGI HUD and AI Assistant 1.2.2" `
  --notes-file docs/RELEASE_NOTES_4.2.0.md
Get-FileHash dist/eDEX-Nova-Windows-x64.exe -Algorithm SHA256
```

Update `docs/RELEASE_NOTES_4.2.0.md` with the final SHA256/size before publishing. CI
(`.github/workflows/build-binaries.yaml`) runs `npm ci`, `npm ci --prefix src` and
`npm run package:windows` on `windows-latest` with Node 20 and Rust stable, then uploads
`dist/eDEX-Nova-Windows-x64.exe` as the `eDEX-Nova-Windows-x64` artifact.
