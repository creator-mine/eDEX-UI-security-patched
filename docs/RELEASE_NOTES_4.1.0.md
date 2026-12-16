# eDEX-Nova 4.1.0 — security hardening release

Release date: 2026-12-16

eDEX-Nova is the Electron-free continuation of eDEX-UI-security-patched (a community fork of
eDEX-UI by Gabriel "Squared" Saillard). Version 4.1.0 is the external-audit remediation
release for the Tauri 2 / WebView2 4.0 line: it keeps the same UI, plugin API 3.0, Rust
`edexd` backend, data directory and GPLv3 attribution, and hardens plugins, networking,
files, secrets and the shell.

## Download

- **Installer:** `eDEX-Nova-Windows-x64.exe` (NSIS, Windows 10/11 x64)
- **SHA256:** `C01459CBEADA40A9A6F3748DF9E7BCB1893718086C09C25C60F2D34C1EB24566`
- **Size:** `11401226` bytes
- **Checksum file:** `eDEX-Nova-Windows-x64.exe.sha256`
- **License:** GPL-3.0 (original eDEX-UI attribution and copyright preserved)

The installer embeds the Microsoft Edge WebView2 bootstrapper and installs to
`%LOCALAPPDATA%\eDEX-Nova` as `eDEX-Nova.exe` with `eDEX-Nova.lnk` shortcuts. Existing
`%APPDATA%\eDEX-Nova` data and the legacy `%APPDATA%\eDEX-UI` backup directory are preserved.

## Highlights

- **Sandboxed plugins.** Plugins now execute in an opaque-origin iframe
  (`sandbox="allow-scripts allow-modals"`, own CSP with `connect-src 'none'`,
  `frame-src 'none'`, `worker-src 'none'`) behind a postMessage API. They have no access to
  the parent DOM, `window.edex`, Tauri IPC, the master backend token, nested frames, workers
  or direct network APIs. `edexd` issues a per-plugin capability token and enforces method
  permissions, secret/settings/data scopes and plugin-directory-only `fs.*` on the server.
  Clipboard read is not exposed to plugins. The AI assistant and Hello World plugins run in
  the sandbox; the AI chat opens/closes inside the isolated iframe.
- **Hardened shell/transport.** The `edexd` token is passed via stdin instead of argv;
  WebSocket connections require an allowed `Origin`; the shell bootstrap (`__EDEX_SHELL__`)
  is exposed only to the top-level window and removed/blocked in sandboxed frames. The
  Tauri `devtools` feature is opt-in for debug builds only and capabilities are narrowed to
  `core:event:default`.
- **Network policy.** Remote HTTP is rejected (HTTPS required); DNS results are checked
  against loopback/private/link-local/metadata ranges and pinned; redirects are disabled.
  Local HTTP AI providers (Ollama/LM Studio presets) require an entry in the explicit
  `localNetworkAllowlist` setting, and the AI plugin validates Base URLs before save/request.
- **CSP hardening.** Inline JS handlers/action strings were removed, inline scripts moved to
  files, `'unsafe-inline'` removed from `script-src`, and
  `dangerousDisableAssetCspModification` removed.
- **Files, migration and secrets.** `open_path` opens files only inside
  `%APPDATA%\eDEX-Nova` and only with a non-executable extension allowlist (directories open
  in Explorer only). Incomplete migration targets are preserved as
  `eDEX-Nova.incomplete-<timestamp>` backups (never deleted), and migrated plugins are
  disabled pending confirmation. New plugin installs use a temp directory + atomic rename,
  reject symlinks/junctions/reparse points and enforce file/size/depth limits. The DPAPI
  secrets store uses a mutex, atomic temp+fsync+rename writes and refuses to overwrite a
  corrupted store. AI chat history is stored through DPAPI secrets with one-time migration
  and cleanup of the old plaintext `plugin-data.json` entry.
- **Privacy opt-ins.** External IP lookup (`myexternalip.com`) and startup update checks are
  disabled by default and exposed as settings (`externalIPLookup`, `checkUpdates`). Enable
  them explicitly in the settings editor. TCP connectivity ping remains (configurable
  `pingAddr`).
- **Resource limits.** Bounded RPC queue and concurrency, 8 MiB file/network/stream limits,
  WebSocket message/frame limits, limited connections/watchers/streams/terminals, capped
  plugin data and timeout clamps.
- **Supply chain / CI.** Actions are pinned by commit SHA, the build workflow generates a
  SHA-256 checksum and a GitHub build-provenance attestation (for CI builds), and a dependency
  audit workflow runs `npm audit` (root and renderer with `--omit=optional`) plus
  `cargo audit` for both lockfiles.

## Behavior changes and upgrade notes

- **Plugins:** new installs are disabled until enabled in the Plugin Manager; plugins
  migrated from `%APPDATA%\eDEX-UI` are disabled and require confirmation. Plugin manifests
  and API 3.0 are unchanged, but plugin code runs inside the sandbox iframe (no direct
  parent-window globals; use the documented `api.*` bridge).
- **AI provider HTTP:** `http://` is accepted only for loopback hosts and only for origins in
  `localNetworkAllowlist` (defaults cover Ollama `:11434` and LM Studio `:1234`). Remote
  providers require `https://`; update the Base URL if you used a remote `http://` endpoint.
- **Privacy:** external IP display and update notifications are off until enabled in
  Settings (`externalIPLookup`, `checkUpdates`).
- **`edexd` launch:** the token is no longer accepted via `--token` argv; external tooling
  spawning `edexd` directly must write the 64-hex token to stdin.
- **Data directory:** unchanged (`%APPDATA%\eDEX-Nova`); legacy `%APPDATA%\eDEX-UI` remains
  untouched as a backup. An incomplete target is now preserved as a backup rather than
  removed.

## Verification

Performed on this machine against the 4.1.0 release build with an isolated copy of the
profile:

- Functional CDP suite: **34/34** (includes sandbox isolation, capability/permission, privacy
  defaults and disabled-until-enabled plugin install checks)
- Evangelion CDP suite: **28/28**
- Rust unit tests: `edexd` **10/10**, `src-tauri` **15/15**
- `cargo clippy -- -D warnings` (backend, src-tauri), `cargo fmt --check`, `node --check` all JS:
  pass
- `scripts/test-path-win32.js`: **4 922/4 922** comparisons against Node `path.win32`
- `npm audit` (root, and renderer `--omit=dev --omit=optional`): 0 vulnerabilities
- `cargo audit`: `backend/Cargo.lock` 0 vulnerabilities; `src-tauri/Cargo.lock` 0
  vulnerabilities (3 pre-existing `unmaintained` warnings with no fix: RUSTSEC-2026-0370,
  RUSTSEC-2026-0371, RUSTSEC-2026-0372)
- Manual sandbox probe: `__EDEX_SHELL__`/`__TAURI__` absent inside the plugin iframe, parent
  DOM/localStorage unreachable, Tauri IPC not executed, AI chat opens and closes in the
  sandbox iframe.

## Known limitations

- **Authenticode signing (SEC-04):** the installer is currently unsigned and may trigger
  SmartScreen; signing requires a code-signing certificate/HSM and CI secret. The repository
  build workflow now produces SHA-256 checksums and GitHub attestation for CI builds; this
  locally built release asset is not Authenticode-signed.
- **CSP style-src (SEC-02 residual):** `script-src` no longer allows `'unsafe-inline'`, but
  `style-src 'unsafe-inline'` remains because of legacy inline style attributes and xterm's
  dynamic `<style>` element. A nonce/hash refactor is planned separately.
- **TCP ping:** the connectivity probe to `pingAddr` remains active and configurable; only
  external IP lookup and update checks are opt-in.
- **CI workflows:** the audit/build workflows were validated statically and the repository was
  prepared for them, but GitHub Actions runs are outside this local release run; CI artifacts
  and attestations are separate from this local asset.

## Data and attribution

- User data: `%APPDATA%\eDEX-Nova`
- Legacy backup: `%APPDATA%\eDEX-UI` (untouched, usable as backup)
- License: GPL-3.0; original eDEX-UI by Gabriel "Squared" Saillard and all fork attribution
  remain in `LICENSE`, `README.md` and source headers.
