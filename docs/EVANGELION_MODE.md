# Evangelion visual mode

eDEX-Nova ships a special visual mode modelled after **EVA-UI** — the
React/shadcn component library at <https://www.ff.bio/ui/evangelion> (MIT,
by [@spaces_sc](https://x.com/spaces_sc)). The library itself cannot run in
eDEX-Nova (no React in the renderer), so its visual language and its telemetry
components were **ported to vanilla JavaScript + CSS** and integrated into
the existing eDEX-Nova shell and theme system.

The mode is **opt-in**: the default theme is `tron`. It is delivered as three
regular eDEX-Nova themes, so switching to or from it uses the same
**Settings → theme** mechanism as every other theme:

| Theme | EVA-UI counterpart | Palette | Type |
| --- | --- | --- | --- |
| `evangelion` | Original (amber) | warm black ground `#060405`, amber `#f08724`, vermilion alarms `#e31c18`, cel-mint `#5ee39b`, cyan-blue `#4c96ff` | Barlow Condensed, Share Tech Mono, League Gothic, United Sans (Cyrillic) |
| `evangelion-modern` | Modern | zinc `#09090b` / `#0f0f12` / `#18181b`, yellow-gold live data `#d5b465`, red `#e0361c`, muted blue `#5a69c4`, square flat cards, no halation | Geist, Geist Mono |
| `evangelion-mono` | Mono | zero-hue greys `#0a0a0a` … `#ffffff`; alarms are white, no glow | Geist, Geist Mono |

![Evangelion mode — Original](media/screenshot_evangelion.png)

| Modern (`evangelion-modern`) | Mono (`evangelion-mono`) |
| --- | --- |
| ![Evangelion mode — Modern](media/screenshot_evangelion_modern.png) | ![Evangelion mode — Mono](media/screenshot_evangelion_mono.png) |

All captions are Russian/English only: the mode uses **no CJK characters**
(no kanji, hiragana or katakana) and does not depend on Japanese fonts.

## Enabling it

1. `Ctrl+Shift+S` (Settings) → **theme** → choose `evangelion`,
   `evangelion-modern` or `evangelion-mono`.
2. **Save to Disk**, then **Reload UI** (or restart eDEX-Nova).
3. To go back, select any usual theme (`tron`, `blade`, …). Nothing of the
   mode stays loaded: EVA stylesheets, palette tokens and the EVA HUD module
   are only active while an `evangelion*` theme is selected.

Themes can also be hot-switched from the command palette (`Ctrl+Shift+O` →
theme names) or by clicking a JSON file in the file manager's themes folder.

## What changes in the UI

- **Ground**: warm-black/ zinc background with a HUD grid, faint scanlines,
  a vignette, and a hazard-tape stripe along the top edge.
- **Title strips**: tracked uppercase telop captions with an accent tick.
- **Side modules**: every panel becomes an instrument plate with an accent
  rail, a top-right corner bracket and a soft tint. Clock digits use League
  Gothic (Original) with halation. Memory dots and values keep the palette.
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

## EVA HUD: MAGI, scope, timeline and demo

In an EVA theme, the right-hand panel hosts the MAGI overview. Choose a MAGI
card to inspect its sources, then choose a metric to put it on the scope:

- **CASPER:** CPU load and RAM in use. The main readout shows current CPU and
  RAM plus the highest observed CPU sample in the last 60 seconds.
- **BALTHASAR:** maximum reported GPU load, hottest reported GPU and CPU
  temperature. GPU load is informational, not an alarm.
- **MELCHIOR:** fullest volume and local network-interface status. This uses
  what the existing daemon reports about non-loopback interfaces. It does not
  probe the internet or diagnose whether an internet connection works.

The scope uses the real timestamps of samples received by the renderer. The
x-axis is the last 60 seconds; y units belong to the selected metric. On the
network chart, 1 means no interface reported active and 0 means at least one
reported active. An unsupported, missing or expired value is **No data**, not
zero. A break in data leaves a gap. A subsystem can report **Partial data**
when only some of its metrics are available. Core bars show up to eight
logical CPU readings. A striped segment and an exclamation mark identify
a core above 85%, including in Mono.

**Timeline** shows sustained changes for CPU, RAM, temperatures, disk fill and
local interface status. An advisory threshold must be sustained for 15 seconds
to raise an event; de-escalation takes 8 seconds with a small hysteresis band.
A short spike still appears in the graph and can affect CPU peak without
becoming an alert. When an active alert loses its sensor, the timeline records
no data rather than a recovery. The thresholds are HUD heuristics, not
device-specific limits or commands to change the system:

| Signal | Warning | Critical |
| --- | ---: | ---: |
| CPU load | 70% | 90% |
| RAM used | 85% | 95% |
| CPU temperature | 85 °C | 95 °C |
| GPU temperature | 80 °C | 90 °C |
| Fullest volume | 85% | 95% |
| Local network | All reported non-loopback interfaces inactive | — |

Select a timeline entry to open its historical graph, with a dashed marker at
the event and the original timestamp. Use **Live** to return to the rolling
view. Timeline and sample storage are bounded and in memory only (up to
24 entries and roughly ten minutes of samples); selecting or replaying a
scenario does not write settings, run commands or change live telemetry.

**Demo** opens a local gallery using the same components. Switch among
Original, Modern and Mono, then select Nominal, Overheat or Sensor unavailable.
The slider replays the minute. In Overheat, move the slider from 38 s to 60 s
to see the sustained alarm clear. Escape closes the gallery. Its data and
palette are isolated from the main HUD and terminal.

### Port notes

The original React `EvaStatusPlate`, `EvaStatTile`, `EvaScope` and
`EvaLevelBars` are represented by plain DOM/SVG and CSS in eDEX-Nova.
The fixed reference sine and the derived synchronization percentage were
replaced by measured history. Segments and graph nodes stay mounted across
updates, and the screen-reader status region changes only on status
transitions. No React runtime, WebGPU layer, remote assets, flashing alarms,
new daemon API or per-widget polling was added. Existing CSS tokens and all
three palettes are preserved. Earlier screenshots below and above may show
the previous HUD.

### Checks

```sh
node --test tests/eva-model.test.js
npm run web:stage
CHROME_BIN=chromium node tests/eva-chromium.js /tmp/eva-screenshots
```

The Chromium test opens the staged application and xterm renderer with
simulated Tauri IPC and backend telemetry. For the actual WebView2 app use
`npm run test:eva -- "path/to/eDEX-Nova.exe"` on Windows with a disposable
profile and no other instance running. Browser fixtures do not verify
native sensor availability or OS display scaling.

## Changing the colours

The palette of an EVA theme lives in its JSON under **`evaTokens`**. There are
two supported ways to change it: the **theme editor** (live preview, no code)
or editing the JSON directly.

### In the theme editor

1. Open **Theme editor** (`Ctrl+Shift+T`) while an EVA theme is selected (or
   pick an EVA theme in the editor's **Тема** list).
2. Press **Дублировать** — a copy of the theme is created and saved, e.g.
   `evangelion-copy`; rename it in the **Имя** field if you like.
3. The first section is **EVA-палитра** (it replaces the plain Accent R/G/B
   fields for EVA themes). Change any colour or value — the UI previews it
   immediately:
   - `Фон`, `Панель`, `Панель 2` — page ground and the two surface tones;
   - `Акцент` — frame, titles, highlights. A `#rrggbb` accent also updates
     eDEX-Nova's own accent triple, so scanlines, scrollbars, selection and
     sliders stay in sync;
   - `Текст на акценте`, `Основной текст`, `Приглушённый текст`;
   - `Норма` — "ok" state (plates, HUD readouts, level bars), `Луч
     осциллографа` — the CPU trace, `Предупреждение` — warning plates;
   - `Тревога`, `Текст на тревоге` — alarm fills and their legible text;
   - `Второй ряд` — secondary series / Modern's reference colour;
   - `Погасшая ячейка` — unlit level-bar cells;
   - `Оттенок фона (rgba)`, `Сетка (rgba)`, `Яркая сетка (rgba)` — translucent
     layers; use `rgba(r, g, b, a)` strings;
   - `Свечение рамок`, `Свечение тревоги`, `Свечение текста` — complete CSS
     `box-shadow` / `text-shadow` values (e.g.
     `0 0 12px rgba(76, 150, 255, 0.5)`). Set them to `none` for a flat look.
4. **Сохранить**, then **Reload UI** to apply terminal colours too. The editor
   writes `evaTokens`, keeps `eva` and `css`, and stores `colors.r/g/b` derived
   from the accent colour.
5. Switch back at any time by choosing another theme in **Settings → theme**.

The theme editor's field list scrolls inside the dialog (its header, theme
selector and buttons stay visible), so the 20 EVA palette fields fit any screen.

![EVA palette in the theme editor](media/screenshot_evangelion_editor.png)

### In the theme JSON

EVA themes live in `%APPDATA%\eDEX-Nova\themes\*.json` on Windows (the `userData`
themes folder on other platforms). Built-in `evangelion*.json` files are
re-mirrored from `src/assets/themes/` on every start, so put custom palettes in
a **copy** with a new file name (or use **Дублировать** in the editor).

```json
{
    "eva": "original",
    "css": ["evangelion.css", "eva_hud.css"],
    "evaTokens": {
        "bg": "#04070d",
        "surface": "#08101c",
        "surface2": "#0d1828",
        "accent": "#4c96ff",
        "accentInk": "#04070d",
        "ink": "#e8f1ff",
        "muted": "rgba(232, 241, 255, 0.62)",
        "ok": "#7fe0ff",
        "lock": "#ffd166",
        "drift": "#4c96ff",
        "alert": "#ff3b30",
        "alertInk": "#2b0603",
        "blue": "#8f9bdc",
        "segOff": "#0b1626",
        "tint": "rgba(76, 150, 255, 0.10)",
        "grid": "rgba(76, 150, 255, 0.20)",
        "gridStrong": "rgba(76, 150, 255, 0.45)",
        "glow": "0 0 12px rgba(76, 150, 255, 0.45)",
        "alertGlow": "0 0 14px rgba(255, 59, 48, 0.55)",
        "textGlow": "0 0 10px rgba(76, 150, 255, 0.5)"
    },
    "colors": { "r": 76, "g": 150, "b": 255, "...": "..." }
}
```

(`colors.r/g/b` are derived from `evaTokens.accent` automatically when saving
from the editor; the `"..."` entry above only marks the rest of the usual
theme fields: `colors`, `cssvars`, `terminal`, `globe`.)

![Custom blue palette built from evaTokens](media/screenshot_evangelion_custom.png)

*Example: the `evangelion` theme with the blue `evaTokens` shown above (the
test machine was busy, hence the overload state in the HUD). Only the palette,
globe and terminal colours differ from Original — layout and components are
the same.*

| Token | CSS variable | What it paints | Original / Modern / Mono default |
| --- | --- | --- | --- |
| `bg` | `--eu-bg` | page ground, terminal-adjacent surfaces | `#060405` / `#09090b` / `#0a0a0a` |
| `surface` | `--eu-surface` | module plates, dialogs, HUD background | `#0b0607` / `#0f0f12` / `#0e0e0e` |
| `surface2` | `--eu-surface-2` | raised panels, tab strip, focused inputs | `#12090a` / `#18181b` / `#171717` |
| `accent` | `--eu-accent` | frames, titles, highlights (hex also drives `--color_r/g/b`) | `#f08724` / `#d5b465` / `#e9e9e9` |
| `accentInk` | `--eu-accent-ink` | text on accent fills | `#060405` / `#09090b` / `#0a0a0a` |
| `ink` | `--eu-ink` | primary text, scope reference wave | `#f4e8dc` / `#fafafa` / `#ffffff` |
| `muted` | `--eu-muted` | secondary text, captions, axis numbers | `rgba(244,232,220,.62)` / `#9f9fa9` / `#a1a1a1` |
| `ok` | `--eu-ok` | nominal state: "НОРМА" plates/values and level bars | `#5ee39b` / `#d5b465` / `#c8c8c8` |
| `lock` | `--eu-lock` | scope trace in the normal state | `#f3d76a` / `#8a733f` / `#b4b4b4` |
| `drift` | `--eu-drift` | warning state: plate and trace | `#f08724` / `#d5b465` / `#e9e9e9` |
| `alert` | `--eu-alert` | alarm state: plate, trace, overload banner, over-limit cells | `#e31c18` / `#e0361c` / `#ffffff` |
| `alertInk` | `--eu-alert-lift` | text on alarm fills | `#4a0700` / `#09090b` / `#0a0a0a` |
| `blue` | `--eu-blue` | secondary series / Modern reference colour | `#4c96ff` / `#5a69c4` / `#b4b4b4` |
| `segOff` | `--eu-seg-off` | unlit level-bar cells | `#1b0d08` / `#27272a` / `#262626` |
| `tint` | `--eu-tint` | header tint, hover frames, selection washes | `rgba(240,135,36,.10)` / `rgba(213,180,101,.07)` / `rgba(255,255,255,.05)` |
| `grid` | `--eu-grid` | scope grid lines | `rgba(240,135,36,.20)` / `rgba(255,255,255,.08)` / `rgba(255,255,255,.07)` |
| `gridStrong` | `--eu-grid-strong` | emphasised grid lines / outlines | `rgba(240,135,36,.45)` / `rgba(255,255,255,.2)` / `rgba(255,255,255,.18)` |
| `glow` | `--eu-glow` | box-shadow halo of accent frames | `0 0 12px rgba(240,135,36,.42)` / `none` / `none` |
| `alertGlow` | `--eu-alert-glow` | halo of alarm plates and limit line | `0 0 14px rgba(227,28,24,.55)` / `none` / `none` |
| `textGlow` | `--eu-text-glow` | text-shadow of titles and big numbers | `0 0 10px rgba(240,135,36,.5)` / `none` / `none` |

Notes:

- Tokens are applied by `_loadTheme()` as inline CSS custom properties on
  `<html>`; they override the per-variant defaults that remain in
  `assets/css/evangelion.css` as a fallback. Values are sanitised against
  `; { } < >`, so plain colours, `rgba(...)` and shadow lists are safe.
- Only `#rgb` / `#rrggbb` accents can be converted to the RGB triple; other
  formats still colour the EVA layer but do not update `--color_r/g/b`.
- Every token is optional. A theme without `evaTokens` (for example an older
  copy of `evangelion.json`) renders with the defaults of its `eva` variant.
- Terminal, globe and xterm colours are separate: they use the usual
  `terminal.*`, `globe.*` and `colors.*` fields, editable in the same dialog.

## Files

| File | Purpose |
| --- | --- |
| `src/assets/themes/evangelion.json` | Original (amber) theme: `evaTokens`, `"eva": "original"`, `"css": ["evangelion.css", "eva_hud.css"]` |
| `src/assets/themes/evangelion-modern.json` | Modern variant with its own `evaTokens` |
| `src/assets/themes/evangelion-mono.json` | Mono variant with its own `evaTokens` |
| `src/assets/css/evangelion.css` | Fallback tokens for the three variants and the full shell restyle (scoped to `html.eva-mode`) |
| `src/assets/css/eva_hud.css` | Styles for the ported EVA-UI components / HUD module |
| `src/classes/evaUi.class.js` | `window.EvaUI`: `statusPlate`, `statTile`, `levelBars`, `scope` |
| `src/classes/evaHud.class.js` | MAGI view, history, isolated gallery and renderer lifecycle |
| `src/classes/evaTelemetry.js` | Push sample reducer, freshness, thresholds and demo replay |
| `src/classes/themeEditor.class.js` | Theme editor; `evaPaletteSection()` adds the 20 EVA palette fields for themes with `eva`, `readForm()` syncs `colors.r/g/b` from the accent |
| `src/assets/css/theme_editor.css` | Scrollable field list inside the dialog; wider inputs for EVA token values |
| `src/assets/fonts/eva/*.woff2` | Barlow Condensed, Share Tech Mono, League Gothic, Geist, Geist Mono (OFL, see `OFL.txt`) |
| `src/_renderer.js` → `_loadTheme()` | Applies `theme.eva`, `theme.css` and `theme.evaTokens`; clears the tokens when leaving EVA; hides the HUD on live previews that leave EVA mode |
| `src/modules/manifest.js` | `evaHud` definition (`evaOnly: true`) |
| `src/assets/i18n/ru.json`, `en.json` | `widget.evaHud.*` and `themeEditor.evaPalette` / `themeEditor.field.evaTokens.*` strings |

### Theme JSON extension

Theme files may carry these optional fields (ignored by non-EVA themes):

```json
{
  "eva": "original",
  "css": ["evangelion.css", "eva_hud.css"],
  "evaTokens": { "accent": "#4c96ff" }
}
```

- `eva` sets `html.eva-mode` + `data-eva="<variant>"` and marks the mode as
  active. Without `evaTokens`, the variant's defaults from `evangelion.css`
  apply. Any `eva` value gets the stylesheet; extra variants can be added with
  another `html.eva-mode[data-eva="…"]` default block.
- `css` lists stylesheets from `assets/css/` added as
  `<link class="theming theming-asset">` and removed when another theme loads.
- `evaTokens` overrides the EVA palette (table above).
- Duplicating an EVA theme in the theme editor preserves `eva`, `css` and
  `evaTokens`.

### Module lifecycle note

eDEX-Nova modules append to their column with `innerHTML +=`, which re-creates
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
