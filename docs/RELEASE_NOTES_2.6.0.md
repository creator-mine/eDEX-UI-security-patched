# eDEX-UI 2.6.0 — Evangelion mode without kanji, editable colours, tron by default

Follow-up to 2.5.0 with the three changes requested after trying the mode.

## 1. No Japanese characters

- Title strips no longer show `系統` / `通信` / `主殻`.
- EVA HUD no longer shows `同期`, `待機`, `注意`, `警報`, `同期率`, `負荷`, `記憶`,
  `負荷波形`, `中枢`; captions are now plain Russian/English:
  `СИНХРОНИЗАЦИЯ`, `НОРМА` / `ВНИМАНИЕ` / `КРИТИЧНО` / `ОЖИДАНИЕ`,
  `ПЕРЕГРУЗКА`, `СИНХРО`, `ЗАГРУЗКА`, `ПАМЯТЬ`, `ЯДРА`, `ПОРОГ 85%`,
  `ОСЦИЛЛОСКОП CPU`, `MAGI-01`.
- Japanese fonts are no longer referenced at all.

## 2. `tron` is the default again

- The Evangelion mode is opt-in: select `evangelion`, `evangelion-modern` or
  `evangelion-mono` in **Settings → theme** to enable it.
- Fresh installs already default to `tron`; the installed app on this PC was
  switched back to `tron`, so after updating no EVA styles, palette tokens or
  HUD module are loaded until an EVA theme is chosen again.

## 3. Colours are editable: theme editor + JSON

Every EVA theme now stores its palette in an optional `evaTokens` block:

`bg`, `surface`, `surface2`, `accent`, `accentInk`, `ink`, `muted`, `ok`,
`lock`, `drift`, `alert`, `alertInk`, `blue`, `segOff`, `tint`, `grid`,
`gridStrong`, `glow`, `alertGlow`, `textGlow`.

- **Theme editor** (`Ctrl+Shift+T`): for EVA themes the plain Accent R/G/B
  section is replaced by **«EVA-палитра»** with all 20 tokens and live preview.
  Workflow: pick an EVA theme → **Дублировать** → change colours/glow → **Сохранить**.
  You get your own recoloured theme (e.g. `evangelion-blue`); `eva`, `css` and
  `evaTokens` are kept, and `colors.r/g/b` are derived from the accent.
- **JSON**: set `evaTokens` directly in a copy of an EVA theme in
  `%APPDATA%\eDEX-UI\themes\`. `glow`, `alertGlow`, `textGlow` accept any CSS
  shadow list or `none`; translucent layers accept `rgba(...)`.
- A hex `accent` also updates eDEX-UI's own accent triple, so scanlines,
  scrollbars, selection and sliders follow the new colour.
- Older custom themes without `evaTokens` keep working with the built-in
  defaults of their variant (`original`, `modern`, `mono`).
- The theme editor's field list now scrolls inside the dialog (title, theme
  selector and buttons always visible) and EVA inputs are wide enough for full
  shadow/`rgba` values.

Example — blue "MAGI" recolour:

```json
"evaTokens": {
  "bg": "#04070d", "accent": "#4c96ff", "ink": "#e8f1ff",
  "ok": "#7fe0ff", "alert": "#ff3b30",
  "glow": "0 0 12px rgba(76, 150, 255, 0.5)"
}
```

## Verified on the installed build

- Default state after update: theme `tron`, no `eva-mode` class, no EVA
  stylesheets, no `evangelion.css` inline tokens, no `EVA HUD` module in the
  registry or DOM — the UI matches the pre-2.5.0 look.
- All three EVA themes load their palette from `evaTokens`
  (`#f08724` / `#d5b465` / `#e9e9e9`), with live HUD telemetry and bundled fonts.
- No CJK characters in the whole visible UI (body text and title pseudo-elements)
  in any of the three variants.
- Theme editor: 20 EVA fields, live preview changes accent/background/RGB
  immediately, closing without saving restores the theme.
- Custom theme saved from the editor (`evangelion-blue-test`: accent `#4c96ff`,
  bg `#04070d`, ok `#7fe0ff`) reloads as EVA with the new palette, HUD and no
  kanji; test theme removed and `tron` restored afterwards.
- No runtime errors during the whole run.
- Automated EVA suite: 28/28 checks on the packaged (minified) build.

## How to use

- Enable: **Settings → theme → `evangelion`** (or `evangelion-modern`,
  `evangelion-mono`) → **Save to Disk** → **Reload UI**.
- Recolour: **Ctrl+Shift+T** → EVA theme → **Дублировать** → **EVA-палитра** →
  **Сохранить** → **Reload UI**.
- Disable: choose `tron` or any other usual theme and reload.

## Install

Download `eDEX-UI-Windows-x64.exe` and run it. The installer is unsigned;
Windows SmartScreen may warn.

## SHA256

```
2A7BD179C1CBF8E3AE31D93486BAF48255AB0F1F9AC4DDB40D0419704EAC1DBE  eDEX-UI-Windows-x64.exe
```

## Links

- Release: <https://github.com/creator-mine/eDEX-UI-security-patched/releases/tag/v2.6.0>
- Mode documentation: [docs/EVANGELION_MODE.md](EVANGELION_MODE.md)
- EVA-UI: <https://www.ff.bio/ui/evangelion> (MIT, by spaces_sc)
