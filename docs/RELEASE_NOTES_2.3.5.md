# eDEX-UI 2.3.5

Settings window layout fix.

## Fixed

- **The bottom of the Settings window no longer looks cut off.** The table used a block-layout `tbody` with its own scroll area, which clipped rows mid-height and broke the column layout. It is now a proper scroll container:
  - sticky table header;
  - visible scrollbar;
  - fixed column widths (24% / 48% / 28%);
  - padding below the footer so the buttons don't touch the window edge.
- **Panel layout section is aligned.** The generic `td input { width: 100% }` rule was stretching the layout checkboxes across the whole row. Checkboxes now keep their native size, with the label and up/down buttons in the right place.
- **Modal footer spacing.** The footer no longer overlaps the bottom frame.

## Screenshots

Before/after and the scrolled state are in the test output folder (`shots-settings` and `shots-settings2`).

## Install

Download `eDEX-UI-Windows-x64.exe` and run it. The installer is unsigned; Windows SmartScreen may warn.

## SHA256

```
15F34B200D1490E3536D9D4AEC39A6EA9CA7C9A03EE2A6FA28BECE50EC61836B  eDEX-UI-Windows-x64.exe
```
