# eDEX-UI 2.4.1

Instant on-screen keyboard switch with Alt+Shift.

## Added

- **Settings → keyboardFollowsSystem** (default: on):
  - **Alt+Shift** switches the on-screen keyboard between `en-US` and `ru-RU` immediately;
  - the Windows layout switch is not intercepted;
  - the first typed letter corrects the pair if the system has more than two layouts or the app starts out of sync;
  - the layout is persisted in `settings.json`;
  - custom layouts (`en-GB`, Dvorak, etc.) are preserved;
  - setting it to `нет` disables both behaviors.

## Verified on the installed build

- Real Alt+Shift: `ru-RU` → `en-US` → `ru-RU`, with the keyboard DOM updating each time.
- Settings saved: `keyboard: ru-RU`, `keyboardFollowsSystem: true`.
- First-letter correction: Cyrillic → `ru-RU`, Latin → `en-US`.
- Disabled setting: Alt+Shift does nothing.
- Custom `en-GB` layout is not overwritten.
- `keyboardFollowsSystem` row is translated and shows `да` / `нет`.

## How to use

**Settings → Смена раскладки по Alt+Shift** → `да`.  
Then press Alt+Shift as usual; the on-screen keyboard follows.

## Install

Download `eDEX-UI-Windows-x64.exe` and run it. The installer is unsigned; Windows SmartScreen may warn.

## SHA256

```
3AB025DF2C6A2ED7FBBFCC377CF618BAE5ADECE39C5006FD1A665E1D950A78A2  eDEX-UI-Windows-x64.exe
```
