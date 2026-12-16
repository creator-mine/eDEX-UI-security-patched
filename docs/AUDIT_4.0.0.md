# Audit report — eDEX-Nova 4.0.0

Scope: the complete Electron → Tauri 2 / WebView2 migration and product rename (Phases 0–5 of
`TODO.md`), including the new Rust shell, the JS shell adapter, migration of the data
directory, packaging/CI, branding and documentation. Audit performed before publishing
v4.0.0; findings marked fixed were re-tested on the rebuilt installer.

## Findings and resolutions

| # | Severity | Finding | Resolution |
|---|---|---|---|
| 1 | **High** | `pdfjs-dist@3.11.174` carries GHSA-wgrm-67xf-hhpq (arbitrary JS execution when opening a malicious PDF); the renderer uses PDF.js for the document reader. | Upgraded to `pdfjs-dist@4.2.67` (fixed line). PDF.js 4 is ESM-only, so `scripts/prebuild-web.js` generates `vendor-runtime/pdfjs-dist/pdfjs-loader.mjs` (sets `window.pdfjsLib` and the `.mjs` worker) and `docReader.class.js` uses `window.pdfjsLib`. Verified the module and worker load in WebView2. |
| 2 | **Medium** | Tauri's CSP modification adds nonces/hashes to `style-src`/`script-src`, which makes WebView2 ignore `'unsafe-inline'`; this broke xterm's dynamic `<style>` nodes and the legacy UI's inline `onclick` handlers (dozens of CSP violations). | `app.security.dangerousDisableAssetCspModification: ["style-src", "script-src"]` with the literal origin-restricted policy in `tauri.conf.json`; zero CSP violations in the suites and production probe. Residual `'unsafe-inline'` requirement documented in `SECURITY.md`, `ARCHITECTURE.md` and the 4.0 release notes as a follow-up refactor. |
| 3 | **Medium** | Production setup initially did not grant the runtime asset-protocol scope, so user fonts and plugin CSS/JS returned 403 (fallback `edex://` was not used by the adapter). | Scope is granted at runtime to exactly `<data dir>\fonts` and `<data dir>\plugins` (recursive) in `main.rs`; verified fonts (including EVA/Geist), AI plugin widget and plugin CSS/JS load from `%APPDATA%\eDEX-Nova`. |
| 4 | **Medium** | Migrated Electron `settings.json` contains absolute data-dir paths (`cwd` defaulted to `%APPDATA%\eDEX-UI`), so the new terminal opened in the legacy directory. | `data_migration` rewrites string values (recursively) that start with the legacy path prefix to the new data dir before writing the marker. Prefix comparison is UTF-8-safe (no string slicing inside a multi-byte character). Covered by a Rust unit test and a real migration run. |
| 5 | **Medium** | Tauri's `set_size` changes the inner (webview) size while Electron's `getSize/setSize/getBounds` and `lastWindowState` use outer window pixels; leaving fullscreen also raced with Tauri/Windows restoring their own pre-fullscreen placement. | `placement::set_outer_size` / `apply_outer_bounds` subtract the current non-client frame delta; all window commands, placement and state persistence use outer pixels. A short pending-restore guard re-applies saved windowed bounds after the OS/Tauri transition; F11 round-trip verified at `1200×700` outer bounds and windowed startup does not drift. |
| 6 | **Medium** | Root dev dependency `terser` 5.44.0 had a moderate npm advisory (source-map `sourcesContent` leak); `npm audit` reported 1 moderate. | `npm audit fix` updated terser to 5.51.4 within the existing range; root `npm audit` now reports 0 vulnerabilities. |
| 7 | Low | `src` production audit pulled 5 advisories through the optional, Node-only `canvas` dependency of `pdfjs-dist` (`node-tar` chain). The browser renderer never uses `canvas`. | Renderer install/CI uses `--omit=optional`; `npm audit --prefix src --omit=dev --omit=optional` reports 0 vulnerabilities. The local `src/node_modules` was reinstalled with `--omit=optional`. |
| 8 | Low | `edexd` had 9 pre-existing clippy failures (unused imports/variables/dead helpers, `never_loop`, identical branches, `and_then` → `map`) and was not `rustfmt`-clean. | Cleaned up with no behaviour change; both `src-tauri` and `backend` pass `cargo fmt --check` and `cargo clippy -- -D warnings`. |
| 9 | Low | Release builds use the Windows GUI subsystem; a startup failure (missing `edexd`, handshake timeout) had no visible error for a user launching from a shortcut. | `main.rs` shows a native error dialog (`rfd::MessageDialog`) with the error text and still writes the log line to stderr; fallback compile-time path unchanged. |
| 10 | Low | A WebGL initialisation failure would leave the terminal without a renderer; terminal copy from a global shortcut can run without DOM user activation where `execCommand("copy")` is refused. | `terminal.class.js` wraps `WebglAddon`/`LigaturesAddon` in `try/catch` (xterm's DOM renderer remains active). Copy falls back to `clipboard.writeText` via `shell_clipboard_write_text` (arboard); clipboard round-trip verified. |
| 11 | Info | Tauri refuses a `frontendDist` containing `node_modules/`; Tauri also serves `index.html` by default while the renderer file is `ui.html`. | Staging copies only runtime browser files to `vendor-runtime/`, rewrites the two references, and writes both `ui.html` and `index.html`. |
| 12 | Info | `final-build` artifacts can go stale if source is edited while a build is running. | Final installer is rebuilt after the last source edit; hashes in release notes are computed from that artifact and the full suites are re-run on it. |

## Security checklist

- `src-tauri` runtime paths reviewed: `unwrap()/expect()` are limited to infallible or
  best-effort UI code; spawn/handshake/asset-scope/RPC errors are returned or logged, the
  daemon is stopped on every startup error path, and a monitor thread exits the app if
  `edexd` dies unexpectedly.
- `shell_*` commands validate inputs: window dimensions `1..100000`, coordinates
  `|v| <= 1_000_000`, finite numbers; `setBounds` falls back to current values for omitted
  fields; clipboard/title/list commands are bounded by Tauri IPC types.
- `open_external` parses the URL and accepts only `http`/`https`; `javascript:`, `file:`,
  `ms-settings:` and malformed URLs are rejected in unit tests and in the live probe
  (`openExternalJs` → rejected). `open_path` requires a non-empty existing path.
- Asset protocol scope is limited to the data dir's `fonts/` and `plugins/` subdirectories;
  fallback `edex://` canonicalizes targets, compares path components against the same roots,
  skips symlink escapes and returns 403 outside/traversal, 404 missing.
- CSP: origin allowlist for scripts/styles/fonts/media/connections; no remote script origins;
  `'unsafe-inline'` remains only because of legacy inline handlers/xterm styles and is
  recorded as a residual risk.
- WebSocket token: generated from 32 random bytes via `rand`, passed only in argv to
  `edexd` and in the injected `wsUrl`; never logged by shell or daemon; daemon binds
  loopback only and is additionally protected by `--parent-pid`.
- Migration: allowlist files/directories only; symlinks skipped; temp directory + marker +
  atomic rename; legacy directory never modified; error removes temp only and falls back to
  the legacy directory. Paths in `settings.json` rewritten only when they match the legacy
  prefix.
- Secrets: DPAPI ciphertext only in `secrets.json`; functional test verifies the test secret
  is absent from disk and round-trips after migration.
- Renderer: no Node APIs; `window.eval` disabled; no `window.si`; GeoIP removed.
- Leftover search for `electron`, `_boot.js`, `preload.js`, `ipcRenderer`, `app.asar`,
  `node-pty`, `systeminformation`, `window.si` in active code/config finds only historical
  comments, documentation attribution and the staging exclusion list. `src/_boot.js`,
  `src/preload.js`, `src/services/` and Electron packages are removed.

## Checks executed

| Check | Result |
|---|---|
| `cargo fmt --check` (`src-tauri`, `backend`) | pass |
| `cargo clippy -- -D warnings` (`src-tauri`, `backend`) | pass (0 warnings) |
| `cargo test --manifest-path src-tauri/Cargo.toml` | 13/13 pass |
| `node scripts/test-path-win32.js` | 4 922/4 922 match Node `path.win32` |
| `node --check` changed JS | pass |
| `npm audit` (root) | 0 vulnerabilities |
| `npm audit --prefix src --omit=dev --omit=optional` | 0 vulnerabilities |
| Functional CDP suite on installed build | **32/32** |
| Evangelion CDP suite on installed build | **28/28** |
| Fresh data migration from real `%APPDATA%\eDEX-UI` | pass; legacy `settings.json` SHA256 unchanged; `.migrated.json` present; `cwd` rewritten; second start reports existing dir |
| Window/F11 round-trip, windowed startup, `keepGeometry` | pass (`1200×700` saved bounds restored; windowed startup stable; 16:9 enforced) |
| Single-instance launch | pass — second `eDEX-Nova.exe` exited with code 0, one shell, one window handle, one `edexd` remained |
| PDF.js 4 module + worker in WebView2 | pass — `window.pdfjsLib.version = 4.2.67`, `getDocument` is a function, worker `.mjs` fetched with HTTP 200 `text/javascript` |
| `keepGeometry` via resize event payload | pass — `setSize(1200, 500)` was corrected to `1200×675` (16:9) |
| Clipboard + URL validation on installed build | pass — clipboard round-trip; `javascript:` and `file:` external URLs rejected |
| Fresh migration on the final installer | pass — marker lists allowlisted files only; legacy `settings.json` SHA256 `DF2C94…` unchanged; caches/`Preferences` absent in target; 24 themes, 14 fonts, AI plugin migrated |
| Installed build launched from `eDEX-Nova.lnk` | pass — fullscreen 1920×1080 on primary display, `eDEX-Nova v4.0.0 - WebView2 158.0.0.0`, AI plugin widget, 0 error modals |
| Performance (installed, perf mode, 30 s) | 9 app-core processes (14 incl. 3 conhost + PowerShell + nvidia-smi); 10.0 % of one core = 1.25 % of system; `edexd` 24.6 MB WS; app WS 483.8 MB; full tree WS 613.3 MB; installer 11,459,123 bytes (10.93 MiB) |

## Residual risks / follow-ups (not blocking 4.0.0)

- All three monitors on the test machine run at 100% scaling; mixed-DPI physical-pixel
  behavior is covered by design and unit tests, not by a physical mixed-DPI setup.
- Installer is unsigned; SmartScreen can warn.
- Plugins remain trusted in-renderer code (no sandbox); this is unchanged from 3.0.
- `'unsafe-inline'` in CSP for scripts/styles is still required by legacy inline handlers;
  a future refactor to external listeners/nonces would allow removing it.
- `.github/workflows/build-binaries.yaml` was updated for Tauri/Node 20/Rust and the
  `--omit=optional` renderer install, but was not executed on GitHub Actions during this
  local release run.

## Phase 8 — external audit remediation (4.1.0, 16.12.2026)

Second-round findings `SEC-01..SEC-27` from `eDEX_Nova_security_audit_RU.docx` were
re-verified against 4.0.0 (`acff66f`) and fixed in 4.1.0 (see `TODO.md` and
`SECURITY.md`):

- **Plugins:** sandboxed opaque-origin iframes (`sandbox="allow-scripts allow-modals"`,
  own CSP `connect-src 'none'`, `frame-src 'none'`, `worker-src 'none'`), postMessage API,
  no parent DOM/`window.edex`/Tauri IPC/`__EDEX_SHELL__` access; per-plugin `edexd`
  capability session enforces permissions, scopes secrets/settings/data to the plugin id
  and confines `fs.*` to the plugin directory; clipboard read not exposed. New/migrated
  plugins disabled by default; installs use temp+rename, symlink/reparse rejection and size
  limits.
- **Transport/network:** token via stdin (not argv), WebSocket Origin allowlist (missing/
  foreign rejected; native `rpc_once` sends the allowed origin), HTTPS-only remote HTTP
  policy with DNS validation/pinning of private/loopback/link-local/metadata ranges,
  redirects disabled, explicit local AI allowlist; update check release metadata sanitized
  and rendered as plain validated text; external-IP lookup and update checks are opt-in
  settings with RU/EN settings UI entries.
- **CSP/UI:** inline JS handlers/action strings removed, `ui.html` inline scripts moved to
  files, `script-src` has no `'unsafe-inline'`, `dangerousDisableAssetCspModification`
  removed. `style-src 'unsafe-inline'` remains for inline style attributes and xterm's
  dynamic `<style>` (residual).
- **Data/files/secrets:** incomplete migration targets preserved as backup and migrated
  plugins disabled; `open_path` data-dir + non-executable extension allowlist; `edex://`
  restricted CORS/Origin + 16 MiB limit + regular-file check; secrets under process mutex
  with atomic temp+fsync+rename and corrupt-store refusal; AI history moved to DPAPI secrets
  with one-time plaintext cleanup.
- **Resources/CI/supply chain:** bounded RPC queue/semaphore/files/network streams/WS
  frames/connections/watchers/terminals; Tauri `devtools` feature opt-in only (release has
  no DevTools), capabilities narrowed to `core:event:default`; SHA-256 checksums and GitHub
  build provenance attestation added to the pinned build workflow; dependency audit workflow
  added (`npm audit` root + renderer `--omit=optional`, `cargo audit 0.23.0` for both
  lockfiles).

### Verification (16.12.2026, isolated profile copy)

| Check | Result |
|---|---|
| `cargo test --manifest-path backend/Cargo.toml` | 10/10 pass |
| `cargo test --manifest-path src-tauri/Cargo.toml` | 15/15 pass |
| `cargo clippy -- -D warnings` (backend, src-tauri) | pass |
| `cargo fmt --check` (backend, src-tauri) | pass |
| `node --check` all JS | pass |
| `node scripts/test-path-win32.js` | 4922/4922 |
| Functional CDP suite (`tests/functional.js`) | **34/34 pass** |
| Evangelion CDP suite (`tests/eva.js`) | **28/28 pass** |
| Manual sandbox CDP probe | `__EDEX_SHELL__`/`__TAURI__` absent, parent DOM/localStorage blocked, Tauri IPC not executed, AI chat opens/closes in iframe |

### Remaining / blocked

- **SEC-04:** Authenticode signing is not configured (requires a code-signing
  certificate/HSM and CI secret); checksums + provenance attestation are prepared.
- **SEC-02 residual:** `style-src 'unsafe-inline'` due to inline style attributes and
  xterm's dynamic `<style>`; move to nonces/hashes in a follow-up.
- GitHub Actions workflows were updated/pinned but not executed on GitHub. The installer was
  rebuilt, verified, installed and released as `v4.1.0` (SHA256
  `C01459CBEADA40A9A6F3748DF9E7BCB1893718086C09C25C60F2D34C1EB24566`, 11,401,226 bytes).
