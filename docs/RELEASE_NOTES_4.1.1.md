# eDEX-Nova 4.1.1 — UI bug-fix patch

Release date: 2026-12-16

eDEX-Nova is the Electron-free continuation of eDEX-UI-security-patched (a community fork of
eDEX-UI by Gabriel "Squared" Saillard). Version 4.1.1 is a small patch release over 4.1.0:
it keeps the same Tauri 2 / WebView2 shell, Rust `edexd` backend, plugin API 3.0, data
directory and security hardening, and fixes three UI/packaging bugs found in 4.1.0.

## Download

- **Installer:** `eDEX-Nova-Windows-x64.exe` (NSIS, Windows 10/11 x64)
- **SHA256:** `5A677FCE986D070AC5FD2A0AD1384BBFF59645EEB1E61827DF25E7CE1BB74ECF`
- **Size:** `11399266` bytes
- **Checksum file:** `eDEX-Nova-Windows-x64.exe.sha256`
- **License:** GPL-3.0 (original eDEX-UI attribution and copyright preserved)

The installer embeds the Microsoft Edge WebView2 bootstrapper and installs to
`%LOCALAPPDATA%\eDEX-Nova` as `eDEX-Nova.exe` with `eDEX-Nova.lnk` shortcuts. Existing
`%APPDATA%\eDEX-Nova` data and the legacy `%APPDATA%\eDEX-UI` backup directory are preserved.

## Fixes in 4.1.1

- **Update checker version comparison.** `UpdateChecker` now compares `major.minor.patch`
  fields separately using `BigInt` and compares prerelease identifiers per SemVer instead
  of stripping dots and using `Number(...)`. This prevents false update notifications for
  older releases (for example `v4.0.10` while running `4.1.0`), restores notifications for
  newer versions (for example `4.9.10` → `v5.0.0`) and orders prerelease versions correctly
  (`v4.1.0-rc.2`, `v4.1.0-rc.10`, `4.1.0-beta`, etc.).
- **Workman keyboard layout.** Restored the missing closing brace in
  `src/assets/kb_layouts/en-WORKMAN.json`; all 20 bundled keyboard layouts now parse as valid
  JSON and Workman is available to the on-screen keyboard.
- **Sandbox iframe stylesheet in packaged builds.** `scripts/prebuild-web.js` now rewrites
  `node_modules/` paths in `plugin-sandbox.html` to `vendor-runtime/` as it already did for
  `ui.html` and `docreader`. The packaged sandbox iframe now loads
  `vendor-runtime/augmented-ui/augmented-ui.css` instead of requesting a missing
  `node_modules/...` path.
- **Regression tests.** Added `scripts/test-release-ui.js` (also available as
  `npm run test:release-ui`): validates all bundled keyboard layouts, 14 version-comparison
  notification cases, and (with `--staged`) the packaged sandbox stylesheet path.

## Verification

Performed on this machine against the 4.1.1 release build with an isolated copy of the
profile:

- `node scripts/test-release-ui.js --staged`: **3/3** tests pass (layouts, update checker,
  staged sandbox CSS)
- Functional CDP suite: **34/34**; Evangelion CDP suite: **28/28**
- Rust unit tests: `edexd` **10/10**, `src-tauri` **15/15**
- `cargo clippy -- -D warnings` (backend, src-tauri), `cargo fmt --check`, `node --check`
  all JS: pass
- `scripts/test-path-win32.js`: **4 922/4 922** comparisons against Node `path.win32`
- `npm audit` (root and renderer `--omit=optional`): 0 vulnerabilities; `cargo audit`:
  `backend` 0 vulnerabilities, `src-tauri` 0 vulnerabilities (3 pre-existing `unmaintained`
  warnings with no fix: RUSTSEC-2026-0370/0371/0372)

## Upgrade notes

- Data directory and migration behavior are unchanged from 4.1.0 (`%APPDATA%\eDEX-Nova`,
  legacy `%APPDATA%\eDEX-UI` untouched).
- Plugin behavior and privacy defaults are unchanged from 4.1.0: new/migrated plugins are
  disabled until explicitly enabled; external IP lookup and update checks are opt-in;
  remote AI providers require HTTPS and local HTTP providers use `localNetworkAllowlist`.
- Security hardening and residual items from 4.1.0 are unchanged; see
  `docs/RELEASE_NOTES_4.1.0.md` and `docs/AUDIT_4.0.0.md`.

## Known limitations

- **Authenticode signing (SEC-04):** the installer is unsigned and may trigger SmartScreen;
  signing requires a code-signing certificate/HSM and CI secret. The repository build
  workflow produces SHA-256 checksums and GitHub attestation for CI builds; this locally built
  release asset is not Authenticode-signed.
- **CSP style-src (SEC-02 residual):** `script-src` has no `'unsafe-inline'`, but
  `style-src 'unsafe-inline'` remains for legacy inline style attributes and xterm's dynamic
  `<style>` element.
- **TCP ping:** the connectivity probe to `pingAddr` remains active and configurable.
- **CI workflows:** GitHub Actions workflows were not executed as part of this local release
  run; CI artifacts and attestations are separate from this local asset.
