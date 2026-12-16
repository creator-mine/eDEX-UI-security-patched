
# Security Policy
This document outlines the security policy for the eDEX-Nova (creator-mine/eDEX-UI-security-patched) fork.

### Security model (4.0 — Tauri 2 / WebView2)
- The renderer runs in WebView2 with no Node.js runtime and no Node integration. It loads only bundled assets from `http://tauri.localhost`.
- Privileged shell operations are exposed as validated Rust `shell_*` Tauri commands behind `window.edexShell` (`src/shell/adapter-tauri.js`). `openExternal` accepts only `http://` and `https://`; window bounds and dimensions are validated; `openPath` requires an existing path.
- CSP is set in `src-tauri/tauri.conf.json`; inline JS handlers are gone and `script-src` has no `'unsafe-inline'`, with `dangerousDisableAssetCspModification` removed. `style-src 'unsafe-inline'` remains for inline style attributes and xterm's dynamic `<style>` element (residual).
- User fonts and plugin files are served only from the scoped `%APPDATA%\eDEX-Nova\fonts` and `...\plugins` directories via Tauri's asset protocol; a fallback `edex://` protocol canonicalizes paths and returns 403 for outside files and traversal.
- The Rust `edexd` daemon listens only on `127.0.0.1` with an ephemeral port and requires a random 256-bit token (passed via stdin, never argv) for RPC and terminal WebSockets, plus an allowed browser `Origin`. The old fixed unauthenticated terminal ports are gone. The daemon is a child process with a parent-pid watchdog and bounded RPC/file/stream resources.
- Plugins run in an opaque-origin sandboxed iframe (`sandbox="allow-scripts allow-modals"`, own CSP with `connect-src 'none'`, `frame-src 'none'`, `worker-src 'none'`) behind a postMessage API. Tauri globals and `window.__EDEX_SHELL__` are hidden/blocked in the sandbox; parent DOM/localStorage are unreachable. `edexd` issues a per-plugin capability token (`plugins.issueCapability`) and enforces permissions server-side, forces secret/settings/data scope to the plugin id and confines `fs.*` to the plugin directory. Plugins cannot read the clipboard. Plugin secrets are encrypted with Windows DPAPI (`secrets.json` contains only ciphertext, written atomically); corrupted stores are never overwritten. New plugins are disabled by default and migrated plugins are disabled on migration.
- GeoIP is disabled in 3.0/4.0: no GeoLite2 database is downloaded and `netstat.geoIP` does not exist. Network fetches, external-IP/TCP-ping probes and update checks are executed by `edexd`, not in the renderer. Remote HTTP is rejected, DNS results are checked against private/loopback/link-local/metadata ranges and pinned, redirects are disabled, and local HTTP AI providers require an explicit `localNetworkAllowlist` entry. External IP lookup and update checks are opt-in settings (`externalIPLookup`, `checkUpdates`, default false); TCP ping remains (configurable `pingAddr`).
- Data migration from `%APPDATA%\eDEX-UI` to `%APPDATA%\eDEX-Nova` copies an allowlist of user data into a temp directory, writes a marker, then atomically renames it; symlinks are not followed, the legacy directory is never modified, failures fall back to the legacy directory for that run, incomplete targets are preserved as `eDEX-Nova.incomplete-<timestamp>` backups, and migrated plugins are disabled pending confirmation.

### Supported Versions
This is a community-maintained fork of an archived project. Security patches and support are provided on a best-effort basis for the latest version on the main branch of this repository. The original, archived versions of eDEX-UI are not supported and contain known vulnerabilities.
|Version|Supported|
|--|--|
|Latest Main Commit  | :white_check_mark: |
|Original Releases| :x: |

### Reporting a Vulnerability
I take all security reports seriously. If you discover a security vulnerability, please use one of the following methods to report it:

GitHub Private Vulnerability Reporting: The preferred method is to privately report the vulnerability directly on this GitHub repository. This ensures the issue is disclosed responsibly. Click on the "Security" tab and then "Report a vulnerability."

Create a GitHub Issue: If you are unable to report privately, you can open an issue in the repository. Please do not include sensitive details, proof-of-concept exploits, or any information that could be used to harm others in a public issue. Describe the nature of the vulnerability, and I will create a private channel to discuss the details.

When reporting, please include as much information as possible, such as:

A description of the vulnerability and its potential impact.

Steps to reproduce the issue.

The version of the software you are using.

You can expect an acknowledgment of your report within 48 hours. I am committed to working with you to understand and resolve the issue in a timely manner.

### Phase 8 hardening notes (16.12.2026)

Security audit findings SEC-01..SEC-27 were addressed in 4.1.0; see
`docs/AUDIT_4.0.0.md` and `TODO.md`. Residual items: strict `style-src` (xterm dynamic
styles/inline style attributes) and Authenticode signing (certificate/HSM + CI secret).
GitHub CI workflows were updated/pinned but not yet executed on GitHub Actions.
