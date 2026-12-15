# eDEX-UI 2.5.0 — Evangelion visual mode

A special visual mode modelled after [EVA-UI](https://www.ff.bio/ui/evangelion)
(MIT, by spaces_sc). EVA-UI is a React library; it could not be dropped into
eDEX-UI as is, so its visual language and its telemetry components were
**ported to vanilla JavaScript + CSS** and built into the existing theme
system. No React was added to the renderer.

## Three themes

Pick one in **Settings → theme**, then **Save to Disk** → **Reload UI**:

| Theme | Look |
| --- | --- |
| `evangelion` | Original: warm black, amber `#f08724`, vermilion alarms `#e31c18`, cel-mint `#5ee39b`, Barlow Condensed + League Gothic + Share Tech Mono, halation |
| `evangelion-modern` | Zinc surfaces, yellow-gold live data `#d5b465`, red `#e0361c`, blue `#5a69c4`, Geist / Geist Mono, flat square cards, no glow |
| `evangelion-mono` | Zero-hue greys, white alarms, Geist, no glow, monochrome globe |

Going back is the same: select any usual theme (`tron`, `blade`, …). The EVA
stylesheets and the EVA HUD module are only loaded while an `evangelion*`
theme is active.

## What the mode restyles

- HUD-grid ground with faint scanlines, vignette and a hazard-tape top edge.
- Tracked uppercase title strips with amber ticks and kanji tags (`系統`, `通信`).
- Every side module becomes an instrument plate with an accent rail, corner
  bracket and tinted glass background; clock digits use display type with glow.
- GPU / VRAM / swap / disk / free-space bars become EVA-style segmented level cells.
- Terminal frame, solid amber tab with glow, no skewed tabs.
- On-screen keyboard: framed key caps, lit pressed keys with dark legends.
- Filesystem hover frames, dialogs, settings, command palette, theme editor and
  plugin manager in EVA-UI style; live theme previews keep working.
- Globe and terminal colours follow the theme (amber / gold-blue / monochrome).

## EVA HUD module (ported EVA-UI components)

Mounted at the top of the right column while an EVA theme is active (toggle or
move it in **Settings → Panel layout**). It is driven by real `systeminformation`
telemetry:

- **EvaStatusPlate** → `НОРМА 同期` (CPU ≤ 35%), `ВНИМАНИЕ 注意` (≤ 70%),
  `КРИТИЧНО 警報` (> 70%, stepped blink).
- **EvaStatTile** → `СИНХРО` = 100 − CPU load, `ЗАГРУЗКА` = CPU load, `ПАМЯТЬ` = active RAM.
- **EvaScope** → oscilloscope with a fixed 1 Hz reference sine behind a live CPU
  trace (amplitude, wobble and jitter follow the load); turns amber on drift,
  red with a blinking `ПЕРЕГРУЗКА 警報` plate above 70%.
- **EvaLevelBars** → per-core load columns (up to 8) with an 85% limit line;
  columns above the limit turn red, the rest stay mint/gold.

The vanilla port lives in `src/classes/evaUi.class.js` (`window.EvaUI`) with the
upstream class names and data-attributes; styles are in `src/assets/css/eva_hud.css`.
Upstream symbols: `EvaStatusPlate`, `EvaStatTile`, `EvaScope`, `EvaLevelBars`.

## Also in this release

- Theme JSON extension: optional `"eva"` variant and `"css"` asset list handled
  by `_loadTheme()`; the HUD is mounted only when EVA mode is active.
- Bundled OFL fonts (Barlow Condensed, Share Tech Mono, League Gothic, Geist,
  Geist Mono) so the mode works offline; Russian text stays on United Sans.
- `_boot.js` mirrors font subfolders recursively (fixes `EISDIR` on start-up
  when `assets/fonts` contains a directory).
- Russian and English HUD strings (`widget.evaHud.*`).
- Docs: `docs/EVANGELION_MODE.md`, attribution in `docs/licenses/EVA-UI-MIT.txt`
  and `src/assets/fonts/eva/OFL.txt`.

## Not ported

- EVA-UI's optional WebGPU post-processing layer (bloom / film grain): the
  Original theme uses CSS halation, Modern and Mono are flat.
- Only the telemetry set used by the HUD is ported (4 of EVA-UI's 42 components);
  the rest of the mode is CSS over eDEX-UI's own markup.
- Kanji captions are fixed decorative labels in the EVA-UI tradition; Russian
  strings go through the normal i18n dictionaries.

## Verified on the installed build

- All three themes activate from the theme setting and persist across restarts.
- Bundled fonts load (`Barlow Condensed`, `League Gothic`, `Share Tech Mono`,
  `Geist`, `Geist Mono`).
- HUD is live in every variant: three numeric readouts, 8 core columns, drawn
  scope trace, status plate matching the load thresholds.
- Overload path: forced >70% switches the plate to `КРИТИЧНО 警報`, the scope
  trace to red and shows the `ПЕРЕГРУЗКА 警報` alarm plate.
- Leaving EVA: no EVA stylesheets, no HUD module, no `eva-mode` class, the
  previous theme renders exactly as before.
- No runtime errors during the theme switches.
- Automated EVA suite: 30/30 checks on the packaged (minified) build.

## How to use

**Settings → theme → `evangelion`** (or `evangelion-modern`, `evangelion-mono`)
→ **Save to Disk** → **Reload UI**.  
To return: choose `tron` or any other theme and reload.

## Install

Download `eDEX-UI-Windows-x64.exe` and run it. The installer is unsigned;
Windows SmartScreen may warn.

## SHA256

```
0D23C7DFECA3E46ECA221B910E7416E908F80D8C6E1ECF901FAC72161DF8483E  eDEX-UI-Windows-x64.exe
```

## Links

- Release: <https://github.com/creator-mine/eDEX-UI-security-patched/releases/tag/v2.5.0>
- EVA-UI: <https://www.ff.bio/ui/evangelion> (MIT, by spaces_sc)
- Mode documentation: [docs/EVANGELION_MODE.md](EVANGELION_MODE.md)
