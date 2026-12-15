# Evangelion visual mode

eDEX-UI now ships a special visual mode modelled after **EVA-UI** — the
React/shacn component library at <https://www.ff.bio/ui/evangelion> (MIT,
by [@spaces_sc](https://x.com/spaces_sc)). The library itself cannot run in
eDEX-UI (no React in the renderer), so its visual language and its telemetry
components were **ported to vanilla JavaScript + CSS** and integrated into
the existing eDEX-UI shell and theme system.

The mode is delivered as three regular eDEX-UI themes, so switching to or from
it uses the same **Settings → theme** mechanism as every other theme:

| Theme | EVA-UI counterpart | Palette | Type |
| --- | --- | --- | --- |
| `evangelion` | Original (amber) | warm black ground `#060405`, amber `#f08724`, vermilion alarms `#e31c18`, cel-mint `#5ee39b`, cyan-blue `#4c96ff` | Barlow Condensed, Share Tech Mono, League Gothic, United Sans (Cyrillic) |
| `evangelion-modern` | Modern | zinc `#09090b` / `#0f0f12` / `#18181b`, yellow-gold live data `#d5b465`, red `#e0361c`, muted blue `#5a69c4`, square flat cards, no halation | Geist, Geist Mono |
| `evangelion-mono` | Mono | zero-hue greys `#0a0a0a` … `#ffffff`; alarms are white, no glow | Geist, Geist Mono |

![Evangelion mode — Original](media/screenshot_evangelion.png)

| Modern (`evangelion-modern`) | Mono (`evangelion-mono`) |
| --- | --- |
| ![Evangelion mode — Modern](media/screenshot_evangelion_modern.png) | ![Evangelion mode — Mono](media/screenshot_evangelion_mono.png) |

## Enabling it

1. `Ctrl+Shift+S` (Settings) → **theme** → choose `evangelion`,
   `evangelion-modern` or `evangelion-mono`.
2. **Save to Disk**, then **Reload UI** (or restart eDEX-UI).
3. To go back, select any usual theme (`tron`, `blade`, …). Nothing of the
   mode stays loaded: EVA stylesheets and the EVA HUD module are only mounted
   while an `evangelion*` theme is active.

Themes can also be hot-switched from the command palette (`Ctrl+Shift+O` →
theme names) or by clicking a JSON file in the file manager's themes folder.

## What changes in the UI

- **Ground**: warm-black/ zinc background with a HUD grid, faint scanlines,
  a vignette, and a hazard-tape stripe along the top edge.
- **Title strips**: tracked uppercase telop captions with an amber tick and
  small kanji tags (`系統`, `通信`, …).
- **Side modules**: every panel becomes an instrument plate with an accent
  rail, a top-right corner bracket and a soft tint. Clock digits use League
  Gothic (Original) with halation. Memory dots, toasts and right-aligned
  values keep the palette.
- **Segmented bars**: GPU/VRAM, swap, disk usage and file-manager free space
  bars render as EVA-style segmented level cells.
- **Main shell**: 2px frame, chamfered chassis, solid amber tab with glow, no
  skewed parallelogram tabs. The tab strip replaces the shell title strip.
- **On-screen keyboard**: rectangular key caps with subtle borders; pressed
  keys light up in the accent colour with halation and dark legends.
- **Filesystem**: hover frames, sharper disk plate, station-style captions.
- **Dialogs** (settings, plug-ins, hotkeys, command palette, theme editor):
  EVA-UI frames, tracked uppercase titles, amber table headers, mono inputs,
  outlined uppercase buttons with solid hover, accent selection in the
  command palette. Live theme-editor previews work too: leaving EVA mode hides
  the HUD until the next reload.
- **Globe / terminal**: colours come from the theme JSON (amber sphere for
  Original, gold/blue for Modern, white/grey for Mono).

## EVA HUD module (ported EVA-UI components)

While an EVA theme is active a new module, **EVA HUD (Evangelion)**, is mounted
at the top of the right column (it can be hidden or reordered in
**Settings → Panel layout**; when returning to other themes it simply is not
mounted).

It shows real `systeminformation` telemetry through components rewritten from
EVA-UI:

| Component (upstream) | Vanilla port | In the HUD |
| --- | --- | --- |
| `EvaStatusPlate` | `EvaUI.statusPlate()` | state plate: `НОРМА 同期` (CPU ≤ 35%), `ВНИМАНИЕ 注意` (≤ 70%), `КРИТИЧНО 警報` (> 70%, stepped blink) |
| `EvaStatTile` | `EvaUI.statTile()` | `СИНХРО` = 100 − CPU load, `ЗАГРУЗКА` = CPU load, `ПАМЯТЬ` = active RAM |
| `EvaScope` | `EvaUI.scope()` | oscilloscope: fixed 1 Hz reference sine behind a live CPU trace whose amplitude, phase wobble and jitter follow the load; state colours and the `ПЕРЕГРУЗКА 警報` alarm plate |
| `EvaLevelBars` | `EvaUI.levelBars()` | per-core load columns (up to 8, 6 cells each) with a limit line at 85%; columns above the limit turn red |

![EVA HUD](media/screenshot_evangelion_hud.png)

Original upstream files used as reference: `evangelion.css`,
`evangelion-themes.css`, `evangelion-sync.css`, `evangelion-meter.css`,
`sync/status-plate.tsx`, `sync/stat-tile.tsx`, `sync/scope.tsx`,
`meter.tsx`, `level-bars.tsx`.

### Differences from upstream

- React hooks / `@ui-sdk/react` primitives are replaced by plain DOM calls in
  `src/classes/evaUi.class.js`; the class names, `data-*` attributes and
  markup structure are kept so the CSS stays close to the original.
- `EvaLevelBars` keeps upstream's default rule "below the threshold turns
  red" and adds `thresholdMode: "above"` for CPU loads (high is bad).
- The scope plots CPU load instead of multi-channel phase synchronisation; the
  reference wave, grid, tick labels, alarm plate and stepped blink are the
  upstream drawing.
- The WebGPU post-processing layer (bloom / film grain) of EVA-UI Modern/Mono
  is **not** ported; the CSS halation of Original and flat Modern/Mono
  finishes are used instead.
- Kanji captions are fixed decorative labels in the EVA-UI tradition; Russian
  UI strings go through the normal i18n dictionaries (`widget.evaHud.*`).

## Files

| File | Purpose |
| --- | --- |
| `src/assets/themes/evangelion.json` | Original (amber) theme + `"eva": "original"`, `"css": ["evangelion.css", "eva_hud.css"]` |
| `src/assets/themes/evangelion-modern.json` | Modern variant |
| `src/assets/themes/evangelion-mono.json` | Mono variant |
| `src/assets/css/evangelion.css` | Tokens for the three variants and the full shell restyle (scoped to `html.eva-mode`) |
| `src/assets/css/eva_hud.css` | Styles for the ported EVA-UI components / HUD module |
| `src/classes/evaUi.class.js` | `window.EvaUI`: `statusPlate`, `statTile`, `levelBars`, `scope` |
| `src/classes/evaHud.class.js` | `EvaHud` module (telemetry + DOM lifecycle) |
| `src/assets/fonts/eva/*.woff2` | Barlow Condensed, Share Tech Mono, League Gothic, Geist, Geist Mono (OFL, see `OFL.txt`) |
| `src/_renderer.js` → `_loadTheme()` | Applies `theme.eva` and loads `theme.css` assets; hides the HUD on live previews that leave EVA mode |
| `src/modules/manifest.js` | `evaHud` definition (`evaOnly: true`) |
| `src/assets/i18n/ru.json`, `en.json` | `widget.evaHud.*` strings |

### Theme JSON extension

Theme files may carry two optional fields (ignored by other themes):

```json
{
  "eva": "original",
  "css": ["evangelion.css", "eva_hud.css"]
}
```

- `eva` sets `html.eva-mode` + `data-eva="<variant>"` and marks the mode as
  active. `_loadTheme()` adds the stylesheets listed in `css` from
  `assets/css/` as `<link class="theming theming-asset">` and removes them when
  another theme is loaded.
- A custom theme can reuse the EVA layer by adding `"eva": "original"` and
  the same `css` array (or just one of the files) to its own JSON. A theme
  with its own `eva` value gets the same stylesheet; extra variants can be
  added with another `html.eva-mode[data-eva="…"]` token block.
- Duplicating an EVA theme in the theme editor preserves both fields.

### Module lifecycle note

eDEX-UI modules append to their column with `innerHTML +=`, which re-creates
the column DOM. `EvaHud` therefore checks `container.isConnected` on every
update and re-renders itself in place if a later sibling replaced it; the
module is exempt from the staggered fade-in so it never stays at `opacity: 0`.

## Credits and licenses

- **EVA-UI / Evangelion UI** by spaces_sc — <https://www.ff.bio/ui/evangelion>,
  MIT License. See [licenses/EVA-UI-MIT.txt](licenses/EVA-UI-MIT.txt).
- Fonts: Barlow Condensed, Share Tech Mono, League Gothic, Geist, Geist Mono —
  SIL Open Font License 1.1. See `src/assets/fonts/eva/OFL.txt`.
- Everything remains under the project's GPL-3.0 license; the MIT/OFL parts
  are compatible and keep their own notices.
