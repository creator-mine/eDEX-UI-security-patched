# eDEX-UI 2.3.4

File manager navigation fix for Windows, found while testing folder clicks.

## Fixed

- **Clicking folders now works on Windows.** CWD tracking relies on `/proc` and `ps`, which are Unix-only. The terminal reported that tracking was disabled, but the Windows fallback mode was never activated, so the file manager stayed at its initial directory and clicks did nothing.
  - The terminal now enables the fallback path on Windows and reports a valid starting directory.
  - The file manager enters detached mode and navigates directly: open folders and nested folders, `Go up`, `Show disks`, and click a drive to browse it.
- **Startup race fixed.** If the terminal reported its cwd before the file manager attached its listener, the view could stay blank. The manager now applies the already-received cwd and retries once if the initial read was still in progress.
- **No raw fallback marker as a path.** `FALLBACK |-- …` is stripped before use, so the initial read can't fail with `EXECUTION FAILED`.
- **Disk labels.** Windows volume labels that arrive with replacement characters are no longer displayed as mojibake; the drive letter is shown instead.

The file manager header on Windows now reads `FILESYSTEM - DETACHED FROM TTY (WINDOWS)`, which reflects the supported mode.

## Tested

- 60 automated checks: the previous 50 plus 10 folder-navigation checks (enter folder, nested folder, Go up ×2, Show disks, open drive, detached mode, no runtime errors).

## Install

Download `eDEX-UI-Windows-x64.exe` and run it. The installer is unsigned; Windows SmartScreen may warn.

## SHA256

```
BDFBAEF3921215AE98C9C44CC32DD43A9D20B37BB48DBD58155F7622269C625B  eDEX-UI-Windows-x64.exe
```
