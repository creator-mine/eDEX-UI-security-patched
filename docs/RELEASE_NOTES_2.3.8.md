# eDEX-UI 2.3.8

Full Russian localization.

## Added

- Translated the entire visible interface:
  - dashboard widgets: CPU, memory, top processes, network status/traffic, globe, GPU, disks, thermals, hardware inspector;
  - file manager: buttons, titles, file-type labels, mount usage;
  - modal windows: titles, `OK` / `Close` / `PANIC` / `RELOAD`;
  - keyboard-shortcut help, theme editor, plugin manager, update dialog;
  - fuzzy finder, command palette, boot greeting and terminal title;
  - AI assistant: labels, buttons, placeholders, statuses, tool confirmations.
- Bundled plugins can provide `nameRu` and `descriptionRu`; the AI assistant and Hello World include them.

## Fixed

- Long Russian labels no longer overlap in narrow panels:
  - `АПТАЙМ`, `СЕТЬ`, `ТРАФИК`, `ПРОЦЕССЫ`, `ЗАГР.`, `VRAM`, `ТЕМП.`;
  - memory shows `9 / 16 GiB`;
  - the network header shows just the interface name.
- File manager items keep their CSS classes while showing translated type labels (`папка`, `файл`, `тема eDEX-UI`, …).
- `window.t()` supports `{placeholder}` interpolation for dynamic messages.

## Switch language

Settings → **Язык** → `ru` → **Сохранить на диск** → **Перезагрузить UI**.

## Install

Download `eDEX-UI-Windows-x64.exe` and run it. The installer is unsigned; Windows SmartScreen may warn.

## SHA256

```
B5B9E0F1A180DBAF1392A411D34CFD36CADE15EAC0C8A614876F13D553729FAA  eDEX-UI-Windows-x64.exe
```
