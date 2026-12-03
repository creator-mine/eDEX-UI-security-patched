# eDEX-UI plugins

Plugins live in `%APPDATA%\eDEX-UI\plugins\<plugin-id>\` and are loaded at UI startup.

## Install

1. Open the plugin manager (`Ctrl+Shift+E`, or **Settings → Plugins**).
2. Click **Install from folder** and select a folder containing `plugin.json`.
3. The UI reloads and the plugin's widgets appear in the configured panel slot.

Plugins are trusted code: only install plugins you trust. The plugin manager shows the permissions a plugin requests.

## Manifest (`plugin.json`)

```json
{
    "id": "my-plugin",
    "name": "My plugin",
    "version": "1.0.0",
    "description": "What the plugin does",
    "author": "you",
    "main": "main.js",
    "styles": ["style.css"],
    "permissions": ["systeminfo", "terminal:write"],
    "apiVersion": 1
}
```

- `id` — lowercase identifier, no slashes or `..`.
- `main` — entry script relative to the plugin folder.
- `styles` — optional CSS files.
- `permissions` — subset of `systeminfo`, `fs:read`, `fs:write`, `terminal:write`, `network`, `settings`, `secrets`, `gpu`.

## Entry script

The entry script must call the global `registerEdexPlugin(factory)`:

```js
registerEdexPlugin(api => {
    api.registerWidget({
        id: "clock",
        name: "Clock",
        slot: "right",          // "left" or "right"
        order: 10,
        render: (container, api) => {
            container.textContent = "Hello";
            return {
                destroy: () => { /* cleanup timers/listeners */ }
            };
        }
    });

    api.registerCommand({
        id: "hello",
        name: "Say hello",
        run: () => api.terminal.run("echo hello")
    });
});
```

`render` receives a DOM container. Return an object with a `destroy()` method to clean up timers, listeners and DOM.

## API

- `api.id`, `api.manifest`, `api.permissions`
- `api.log(...args)`
- `api.on(event, callback)` / `api.emit(event, ...args)` — renderer event bus
- `api.registerWidget(definition)`
- `api.registerCommand(definition)`
- `api.getSettings()` / `api.setSettings(data)` — per-plugin JSON settings
- `api.systeminfo.*` — same API as `window.si` (permission `systeminfo`)
- `api.terminal.write(text)` / `api.terminal.run(command)` (permission `terminal:write`)
- `api.fs.readFile/readdir/stat` (permission `fs:read`), `api.fs.writeFile` (permission `fs:write`)
- `api.netstat.*` (permission `network`)
- `api.net.fetch({ url, method, headers, body, timeout })` — HTTP proxy through the main process (permission `network`, `http://` and `https://` only). Resolves to `{ ok, status, headers, body }`.
- `api.net.stream(request, { onChunk, onEnd, onError })` — streaming HTTP proxy (permission `network`). Returns a request id; `api.net.abort(id)` stops it.
- `api.secrets.get/set/delete(key)` — encrypted per-plugin storage for API keys (permission `secrets`, backed by Electron `safeStorage`).
- `api.data.get/set(data)` — per-plugin JSON storage for history and other non-secret data (permission `settings`).
- `api.gpu.info()` — GPU load/VRAM/temperature (permission `gpu`).
- `api.terminal.write(text)` / `api.terminal.run(command)` (permission `terminal:write`).

## Example: AI assistant

See `src/plugins/examples/ai-assistant/` for a complete chat plugin that uses `api.net.fetch`, `api.secrets` and `api.setSettings`. It supports OpenAI-compatible APIs, Ollama (`http://localhost:11434/v1`) and LM Studio (`http://localhost:1234/v1`).

## Example

See `src/plugins/examples/hello-world/` for a complete plugin with a widget, a command and CSS.
