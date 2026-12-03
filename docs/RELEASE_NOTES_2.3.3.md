# eDEX-UI 2.3.3

Bug-fix release found during a full feature test on Windows 10.

## Fixed

- **augmented-ui styling restored.** The UI was using the v1 attribute (`augmented-ui`) while the dependency is v2, which expects `data-augmented-ui`. The stylesheet path was also wrong (`augmented.css` → `augmented-ui.css`). Clipped panel and modal borders now render as intended.
- **PDF preview works again.** `pdfjs-dist` was on v4, which ships only ESM builds, while the document reader expects the v3 UMD `build/pdf.js`. Pinned to `pdfjs-dist@^3.11.174`.
- **AI assistant errors are visible.** When the provider is unreachable, the chat now shows a red error message such as `Network request to http://localhost:11434 failed: ECONNREFUSED` instead of a permanent “…” bubble.
- **File manager no longer stays blank after “Reload UI”.** It now falls back to the configured working directory when the terminal has not reported its cwd yet.

## Changed

- Bundled AI assistant plugin is now **1.1.0**. If you already installed it, use **Plugins → Install AI assistant** to update the copy in `%APPDATA%\eDEX-UI\plugins\ai-assistant`.

## Full test run

Verified on the installed build: 50 automated checks across modules, terminal, tabs, settings, theme editor, plugins, AI chat, command palette, shortcuts, fuzzy finder, filesystem navigation, text/PDF preview, RU localization, themes, and all three globe modes.

## Install

Download `eDEX-UI-Windows-x64.exe` and run it. The installer is unsigned; Windows SmartScreen may warn.

## SHA256

```
A97EC3C0640931FF0E15EED94B2B944A4313AF998B7DF2CCD9B0D528F2B6334E  eDEX-UI-Windows-x64.exe
```
