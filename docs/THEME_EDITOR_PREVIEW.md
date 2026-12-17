# Visual theme editor

Included in eDEX-Nova 4.2.0. Open **THEMES** in the terminal tab strip, **Theme editor** in Settings, or
press **Ctrl+Shift+T**. Pick a bundled theme or a color preset. For a particular
field, use its color control, type a precise color, or pick a screen color when
WebView2 exposes EyeDropper. The HSV panel includes keyboard-accessible sliders
as well as the wheel. Recent and favorite colors stay in this profile.

**Reset edits** restores the selected palette. Closing without saving returns
to the active theme. **Duplicate** saves a distinct copy. UI and ANSI colors
apply to open tabs without reconnecting the terminal. Font metrics and the
presence of EVA-only widgets still depend on the terminal/UI initialization.

**Export palette** writes a versioned `.palette.json` file with color values
only. Import previews compatible fields in the current theme; it will not
import scripts, CSS, fonts, or plugin settings. Select an EVA theme before
importing an EVA palette if you want its EVA-specific fields applied.

## Checks

With the root and renderer dependencies installed:

```sh
npm run test:theme
npm run test:path
npm run web:stage
npm run test:release-ui -- --staged
```

On Windows, the existing `npm run test:functional` suite additionally checks
that editing and canceling a theme preserves both running PTYs, sockets, and
buffers. Verify the bundled picker, screen picker availability, palette export,
keyboard navigation and layout in packaged WebView2 before a release. The
isolated HARDWARE and SECURITY centers are documented separately in
`docs/INTEGRATION_PREVIEW_RU.md`.
