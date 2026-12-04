# eDEX-UI 2.4.0

Automatic on-screen keyboard layout when the interface language changes.

## Added

- **Settings → autoKeyboardLayout** (default: on):
  - switching the interface language to Russian selects `ru-RU`;
  - switching to English selects `en-US`;
  - the keyboard field in the settings form updates immediately;
  - a layout chosen manually after the language change is kept on save;
  - if the mapped layout is missing, the current layout is left unchanged.
- Boolean settings now show `да` / `нет` in Russian.

## Verified

- `ru` → save/reload → `ru-RU`, Cyrillic keyboard.
- `en` → save/reload → `en-US`.
- Manual `ru-RU` with English UI → kept after save/reload.
- `autoKeyboardLayout = false` → language change does not touch the layout.
- Missing layout → no change.

## How to use

**Settings → Автосмена раскладки** — leave `да` for automatic switching, or set `нет` to choose the on-screen layout manually.

## Install

Download `eDEX-UI-Windows-x64.exe` and run it. The installer is unsigned; Windows SmartScreen may warn.

## SHA256

```
CC2E04D0F667ED58E8BEB2EF6109152DF25CF9141E5CCD512B512C45DEBA3256  eDEX-UI-Windows-x64.exe
```
