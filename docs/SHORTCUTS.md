# Keyboard shortcuts

## Application

| Shortcut | Action |
| --- | --- |
| `Ctrl+Shift+S` | Settings |
| `Ctrl+Shift+E` | Plugins |
| `Ctrl+Shift+T` | Theme editor |
| `Ctrl+Shift+O` | Command palette |
| `Ctrl+Shift+F` | Fuzzy file search |
| `Ctrl+Shift+L` | Toggle file list view |
| `Ctrl+Shift+H` | Toggle dotfiles |
| `Ctrl+Shift+K` | Shortcuts help |
| `Ctrl+Shift+P` | Toggle on-screen keyboard password mode |
| `Ctrl+Shift+I` | DevTools (disabled by default) |
| `Ctrl+Shift+F5` | Reload UI |
| `F11` | Toggle fullscreen (when windowed mode is allowed) |

## Terminal tabs

| Shortcut | Action |
| --- | --- |
| `Ctrl+T` | New tab |
| `Ctrl+Shift+W` | Close current tab |
| `Ctrl+Tab` | Next tab |
| `Ctrl+Shift+Tab` | Previous tab |
| `Ctrl+1..9` | Switch to tab by position |

## Terminal

| Shortcut | Action |
| --- | --- |
| `Ctrl+Shift+C` | Copy selection |
| `Ctrl+Shift+V` | Paste clipboard |

## Customization

Shortcuts are stored in `%APPDATA%\eDEX-Nova\shortcuts.json` on Windows (or the equivalent userData directory). Entries with `"type": "app"` call application actions; `"type": "shell"` entries write a command to the active terminal.

The command palette (`Ctrl+Shift+O`) also exposes tabs, settings, themes, plugins and plugin commands.
