# eDEX-UI 2.3.9

Russian on-screen keyboard layout.

## Added

- `ru-RU` layout (ЙЦУКЕН) for the on-screen keyboard:
  - `Й Ц У К Е Н Г Ш Щ З Х Ъ`
  - `Ф Ы В А П Р О Л Д Ж Э`
  - `Я Ч С М И Т Ь Б Ю`
  - `ё/Ё`, `х/Х`, `ъ/Ъ`, `ж/Ж`, `э/Э`, `б/Б`, `ю/Ю`;
  - Russian shift symbols on the number row: `! " № ; % : ? * ( ) _ +`;
  - Ctrl/Alt/Fn mappings and F1–F12 retained.
- The layout is listed in **Settings → keyboard** as `ru-RU` and persists after saving/reloading.

## Verified

- The on-screen keyboard renders Cyrillic and sends Cyrillic to the terminal (`привет`).
- Shift produces uppercase (`П`), `ё/Ё` and punctuation pairs display correctly.
- The layout is saved in `settings.json` and restored after a UI reload.

## Switch layout

Settings → **keyboard** → `ru-RU` → **Save to Disk** → **Reload UI**.

## Install

Download `eDEX-UI-Windows-x64.exe` and run it. The installer is unsigned; Windows SmartScreen may warn.

## SHA256

```
374497EE7304FA1A7DC1E47C312A00D83CA607A826E245FF4AD3C41D739A491D  eDEX-UI-Windows-x64.exe
```
