# eDEX-Nova 4.2.0 — Theme editor, HARDWARE/SECURITY centers, EVA MAGI HUD and AI Assistant 1.2.2

Release date: 2026-12-17

eDEX-Nova is the Electron-free continuation of eDEX-UI-security-patched (a community fork of
eDEX-UI by Gabriel "Squared" Saillard). Version 4.2.0 is a feature release over 4.1.1: it
keeps the Tauri 2 / WebView2 shell, Rust `edexd` backend, plugin API 3.0, data directory and
4.1.x security hardening, and adds live theme editing, isolated HARDWARE and SECURITY
centers, an upgraded Evangelion HUD with MAGI and demo replay, and AI Assistant 1.2.2 with
audit fixes.

## Download

- **Installer:** `eDEX-Nova-Windows-x64.exe` (NSIS, Windows 10/11 x64)
- **SHA256:** `1F7267AB5920CE966B65FA688C32CEB74E7B01A258390804D2DB2E434F76AF61`
- **Size:** `11530717` bytes
- **Checksum file:** `eDEX-Nova-Windows-x64.exe.sha256`
- **License:** GPL-3.0 (original eDEX-UI attribution and copyright preserved)

The installer embeds the Microsoft Edge WebView2 bootstrapper and installs to
`%LOCALAPPDATA%\eDEX-Nova` as `eDEX-Nova.exe` with `eDEX-Nova.lnk` shortcuts. Existing
`%APPDATA%\eDEX-Nova` data and the legacy `%APPDATA%\eDEX-UI` backup directory are preserved.
The installer is not Authenticode-signed (see Known limitations).

## What is new in 4.2.0

### Theme editor with live preview

- **THEMES** in the terminal tab strip, **Theme editor** in Settings and `Ctrl+Shift+T` open a
  rebuilt editor: theme gallery, seven color presets, HSV wheel and keyboard-accessible
  sliders, recent/favorite colors, screen color picker (EyeDropper when exposed by WebView2),
  duplicate/reset/delete, and `.palette.json` export/import (color values only, versioned
  format, 64 KiB limit).
- UI and ANSI color edits recolor every open terminal immediately, including hidden tabs,
  without reconnecting PTYs, sockets or scrollback. Closing without saving restores the
  active theme. Font metrics and EVA-only widgets still depend on terminal/UI initialization.
- New independent UI color tokens (`uiColors.*`: page background, panels, border, divider,
  text, headings, virtual keyboard, notices, warning, history chart) and EVA token fields
  (`evaTokens.*`, 20 fields) can be edited and previewed. The terminal palette generator
  handles alpha fields, selection aliases, per-theme ANSI overrides and `colorFilter`
  (`mix`, `negate`, `grayscale`, etc.) without stale state between themes.

### HARDWARE and SECURITY centers

- Two dedicated WebView2 windows, opened from the main tab strip. Each has its own Tauri
  capability (`hardware.json` / `security.json`), page CSP, navigation allowlist and
  window-label checks; they receive no shell bootstrap (`window.__EDEX_SHELL__`), no
  `window.edex` domain client and no daemon credentials. Cross-window commands (`open`,
  `publish`, privileged `security`) are rejected by ACL/label checks.
- **HARDWARE:** live per-topic telemetry with independent freshness envelopes (a new CPU
  packet cannot extend stale GPU/temperature readings); new `hardware.inventory` RPC
  (memory modules, physical disks with health/temperature/wear where Windows reports them,
  fan inventory); extended NVIDIA metrics (core/memory clocks, fan, power draw) with
  fallback to the base query; disk read/write rates; thermal component sensors; local
  history for 60 s / 10 min / 1 h / 24 h / 7 d with gap-aware aggregation; per-metric
  thresholds and opt-in audible alarm. Unsupported or missing readings are shown as
  unavailable, not zero.
- **SECURITY:** fixed read-only PowerShell checks without elevation or machine changes
  (Defender, firewall profiles, pending Windows Update restart, BitLocker, Secure Boot, TPM,
  UAC, Authenticode status of the running executable). It also shows the SHA-256 match
  between the bundled `edexd.exe` and the hash embedded in this build (a build-integrity
  check, not publisher authentication), privacy settings (external IP lookup, update
  checks, local provider exceptions), declared plugin permissions, and a bounded application
  event journal (500 entries, 12 event kinds, category and time only; JSON/CSV export).
  Plugin removal/permission changes are detected while SECURITY is open.
- Shared window controls in every center: display selection, free/tiled/stack layouts,
  fullscreen, always-on-top, zoom 0.75–1.75, restore on next launch, peer switching and
  off-screen/removed-display correction. Closing a center does not close the terminal;
  only the main window exits the app. HARDWARE/SECURITY state is stored in
  `dashboardWindows.json` / `dashboardEvents.json` in the profile.

### Evangelion HUD: MAGI, measured history and demo replay

- The EVA HUD now shows three MAGI subsystem cards (CASPER, BALTHASAR, MELCHIOR), a live
  metric history graph with explicit gaps instead of synthetic points, and time-based
  status transitions (15 s dwell, 8 s recovery, hysteresis, bounded events and history).
  Original, Modern and Mono EVA themes are preserved and checked.
- **Demo** opens an explicit simulated-data panel: overheat, recovery and missing-sensor
  scenes, separate palette, playhead scrubbing with keyboard, historical event selection
  and Escape to close. The demo uses its own model and subscription; the live HUD, saved
  theme and main terminal stay intact. Live diagnostics never read demo data.

### AI Assistant 1.2.2

- **Per-destination credentials and history:** the API key and chat history are stored
  encrypted via DPAPI in a record scoped to the exact normalized Base URL (scheme, host,
  port, path). Editing the URL, even without saving, switches destination state and blocks
  sending/models/terminal explanation until the new empty destination loads; returning to
  an equivalent URL restores only that destination's data. Legacy unscoped keys are not
  used, and legacy unscoped conversations are available only in the local archive viewer.
- **Bounded context:** normal chat history is limited to whole recent turns (including
  paired tool calls/results) within a 48 KiB budget and 100 messages; the request budget
  includes the system prompt and current turn (64 KiB total). This is a byte budget, not a
  guarantee of a particular provider's token limit.
- **Consent-gated diagnostics:** read-only `get_recent_alerts` (live MAGI events and a
  60-second gap-aware graph), `get_app_health` (backend connection, per-topic freshness and
  aggregate plugin load/error counts) and `get_system_info` (aggregates only — no device or
  interface names, IP addresses or mount paths). Each tool result is shown exactly with its
  destination and requires one-time approval; denied results are not sent. Diagnostic
  turns are read-only, excluded from durable history and never replayed as context.
- **Explain selected terminal text:** a command-palette action takes only the active xterm
  selection, strips ANSI/control characters and bounds it to 8,000 characters, shows an
  editable review including destination, then sends only the reviewed text with no tools
  or chat history. It is not stored in history and there is no general terminal-read model
  tool.
- The interface language (Russian/English) is sent as an instruction inside the existing
  system message without overwriting the saved system prompt; terminal explanations use
  the interface language too. Temperature validation accepts `0` unchanged and rejects
  non-finite or out-of-range values on send and save. `run_command` still requires explicit
  confirmation.

### Backend, streaming, Windows details and tooling

- `edexd` streaming HTTP responses decode UTF-8 safely across arbitrary chunk boundaries
  (incomplete code points are held until the next chunk; malformed sequences are replaced
  like whole-body lossy decoding).
- Windows power readings distinguish "unknown", "no battery" and a real 0% charge instead of
  inventing 0%/plugged-in values; the main status widget shows `—` when unavailable.
- Rust workspaces are formatted (`cargo fmt --check` enforced in CI); the test harnesses
  were rebuilt: `npm run test:theme`, `test:dashboards`, `test:native-harness`,
  `web:stage` + staged `test:release-ui`, Chromium EVA/AI/hardware suites, and an isolated
  native Windows runner (`tests/run-tests.js`) that creates a disposable APPDATA and
  WebView2 profile, verifies the app's reported data path before any writes, and removes
  the profile afterwards. `--preview-profile` / `EDEX_ISOLATED_PREVIEW=1` remains available
  for an isolated `%APPDATA%\eDEX-Nova-Preview` profile; it is not used by a normal launch.

## Verification

Performed on this Windows machine against the 4.2.0 source/build:

- Node: `tests/ai-diagnostics.test.js` + `tests/eva-model.test.js` + `tests/native-harness.test.js`
  **16/16**, `test:theme` **4/4**, `test:dashboards` **8/8**, `test:release-ui -- --staged`
  **3/3**; `test:path` **4 922/4 922** comparisons with Node `path.win32`.
- Chromium, installed full Google Chrome 159.0.8154.107 on Windows: hardware **6/6**,
  EVA **50/50**, native-EVA contract **19/19** (repeated 3×), AI RU **26/26**, AI EN
  **26/26**.
- Rust: `cargo fmt --check` (backend and src-tauri) pass; `cargo test --locked` backend
  **15/15**, src-tauri **19/19**.
- Fresh preview build on Windows (EDEX_ISOLATED_PREVIEW=1 + `tauri.preview.conf.json`):
  native WebView2 suites via `tests/run-tests.js <exe> --suite=all --preview-profile`
  **exit 0**, functional **34/34**, EVA **19/19** (53 PASS, 0 FAIL), disposable profile
  verified and removed, no leftover app/daemon processes.
- Release installer built with `npm run package:windows`: installer resource/version
  metadata **4.2.0**, SHA-256 and size recorded above; native suite on the installed
  4.2.0 executable: functional **34/34**, EVA **19/19** with isolated profile.
- `npm audit` (root and renderer `--omit=optional`): **0 vulnerabilities**; `cargo audit`:
  backend **0 vulnerabilities**, src-tauri **0 vulnerabilities** with 3 pre-existing
  `unmaintained` warnings (RUSTSEC-2026-0370/0371/0372, no fixed upgrade). The unsigned
  local installer and unexecuted GitHub Actions workflows remain as documented limitations.

## Upgrade notes

- Data directory, one-time migration from `%APPDATA%\eDEX-UI`, plugin sandbox, opt-in
  external IP lookup / update checks, HTTPS-only remote providers and `localNetworkAllowlist`
  behavior are unchanged from 4.1.x.
- **AI Assistant upgrade:** if an older `ai-assistant` plugin is already installed in your
  profile (`%APPDATA%\eDEX-Nova\plugins\ai-assistant`), close the app, move that folder
  outside `plugins` as a backup, start 4.2.0, install the bundled **AI Assistant 1.2.2** in
  the plugin manager and enable it. After upgrading, re-enter the API key once for your
  intended provider (legacy unscoped keys/history are intentionally not reused); old
  conversations remain viewable in the local archive.
- New themes and HARDWARE/SECURITY windows require no configuration; dashboards open from
  the main tab strip. Hardware sensors depend on Windows, drivers and permissions (NVIDIA
  live metrics; AMD/Intel inventory support; BitLocker/TPM/SMART may require privileges or
  hardware support).
- The preview profile (`%APPDATA%\eDEX-Nova-Preview`) is only used with an explicit
  `--preview-profile` argument or a preview-configured build; normal installs keep using
  `%APPDATA%\eDEX-Nova`.

## Known limitations

- **Authenticode signing (SEC-04):** the installer and executables are unsigned and may
  trigger SmartScreen; signing requires a code-signing certificate/HSM and CI secret.
- **CSP style-src (SEC-02 residual):** `script-src` has no `'unsafe-inline'`, but
  `style-src 'unsafe-inline'` remains for legacy inline style attributes and xterm's dynamic
  `<style>` element.
- **GitHub Actions:** workflows were not executed as part of this local release run; the
  published asset is a local build without CI provenance attestation.
- **Hardware coverage:** hotspot readings, system fan RPM, CPU power and per-thread CPU
  metrics are not measured by this code; SMART/temperature/wear availability depends on the
  controller and Windows permissions. EVA HUD demo data is simulated and isolated.
- **Residual IPC/privacy items:** notification queues still use bounded `try_send` (may drop
  under overload); TCP ping to `pingAddr` remains configurable; external IP lookup and
  update checks stay off by default.
