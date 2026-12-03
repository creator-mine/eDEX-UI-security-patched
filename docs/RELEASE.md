# Release process

## Local build

```powershell
cd C:\progi\SPEDEX
npm install
npm run build-windows
```

Output: `dist/eDEX-UI-Windows-x64.exe` (NSIS installer).

The build:

1. Copies `src` to `prebuild-src` (excluding `node_modules`).
2. Minifies JS/CSS with `prebuild-minify.js`.
3. Installs production dependencies in `prebuild-src`.
4. Packages the app with electron-builder (`asar`, `node-pty` prebuilds and `plugins/examples` unpacked).
5. Writes the installer to `dist/`.

## Smoke checklist

- [ ] App starts and the terminal connects.
- [ ] Settings editor opens; layout checkboxes work.
- [ ] Plugins manager opens; **Install AI assistant** works.
- [ ] AI plugin opens, streams a response and stops.
- [ ] GPU/Disks/Thermals widgets show data.
- [ ] Dynamic tabs: create 6+, close one, rename.
- [ ] Command palette (`Ctrl+Shift+O`) runs Settings.
- [ ] Theme editor previews and saves a theme.
- [ ] Language switches to `ru` after Reload UI.

## GitHub release

```powershell
gh release create v2.3.0 dist/eDEX-UI-Windows-x64.exe `
  --title "eDEX-UI 2.3.0" `
  --notes-file docs/RELEASE_NOTES_2.3.0.md
```

Add the SHA256 checksum to the release notes:

```powershell
Get-FileHash dist/eDEX-UI-Windows-x64.exe -Algorithm SHA256
```

## CI

`.github/workflows/build-binaries.yaml` builds the Windows installer on `windows-latest` with Node 20 and uploads `dist/*.exe` as an artifact.
