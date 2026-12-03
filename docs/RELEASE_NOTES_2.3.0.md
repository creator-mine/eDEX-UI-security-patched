# eDEX-UI 2.3.0

This release modernizes the security-patched fork and adds a plugin system, new system widgets, dynamic terminal tabs, a command palette, a theme editor and an AI assistant plugin.

## Highlights

- **Secure renderer**: `contextIsolation: true`, `nodeIntegration: false`, a curated `preload` bridge and validated IPC services.
- **Plugin system**: `plugin.json` manifests, install from folder, enable/disable, permissions, widget/command API and a plugin manager (`Ctrl+Shift+E`).
- **AI assistant plugin**: OpenAI-compatible APIs, Ollama and LM Studio; streaming responses, Stop, model discovery, markdown, chat history, tool-calling (`get_system_info`, `run_command`) and encrypted API key storage.
- **New widgets**: GPU load/VRAM/temperature, disk usage and thermal overview.
- **Dynamic terminal tabs**: no 5-tab limit, dynamic ports, close/rename, `Ctrl+T`, `Ctrl+Shift+W`, `Ctrl+1..9`.
- **Command palette**: `Ctrl+Shift+O` for tabs, settings, themes, plugins and plugin commands.
- **Theme editor**: live preview, save/duplicate/delete (`Ctrl+Shift+T`).
- **RU localization**: English/Russian dictionaries and a `language` setting.
- **Build**: `node-pty` 1.1.0 N-API prebuilds, no native rebuild on Windows.

## Install

Download `eDEX-UI-Windows-x64.exe` and run it. The installer is unsigned; Windows SmartScreen may warn.

## Known limitations

- CPU temperature is often unavailable on Windows; GPU temperature works through `nvidia-smi`.
- Disk I/O rates depend on `systeminformation`; on some Windows systems only disk usage is available.
- Plugins are trusted code and are not sandboxed; permissions are advisory.

## Credits

Original eDEX-UI by Gabriel "Squared" Saillard. Security-patched fork by theelderemo. GPL-3.0.

## SHA256

```
6705A0F632AD369620B0D95F404FDAE13D4C057A68AAA57865A7854BF56445AE  eDEX-UI-Windows-x64.exe
```
