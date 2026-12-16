// eDEX-Nova — Tauri 2 shell adapter.
// Exposes the same `window.edexShell` surface as the Electron 3.0 preload
// (`src/preload.js`), backed by Tauri commands/events and the bootstrap object
// injected by src-tauri as `window.__EDEX_SHELL__`.
(function () {
    "use strict";

    const boot = window.__EDEX_SHELL__;
    if (!boot) throw new Error("edexShell bootstrap is missing (window.__EDEX_SHELL__)");
    const tauri = window.__TAURI__;
    if (!tauri || !tauri.core || typeof tauri.core.invoke !== "function") {
        throw new Error("Tauri global API is not available (window.__TAURI__.core.invoke)");
    }
    const path = window.edexPathWin32;
    if (!path) throw new Error("edexPathWin32 helpers are missing");

    const invoke = (command, args) => tauri.core.invoke(command, args || {});
    const convertFileSrc = (filePath, protocol) => tauri.core.convertFileSrc(String(filePath), protocol || "asset");
    const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
    const logError = (label, error) => console.error(`[edexShell] ${label} failed`, error);

    const paths = boot.paths || {};
    const settings = boot.settings || {};
    path.setCwd(paths.userData || "C:\\");

    // --- event subscriptions ------------------------------------------------
    let subSeq = 0;
    const subs = new Map();

    function subscribe(channel, callback, mapPayload) {
        const id = ++subSeq;
        const entry = { active: true, unlisten: null };
        subs.set(id, entry);
        Promise.resolve(tauri.event.listen(channel, event => {
            if (!entry.active) return;
            const args = mapPayload ? mapPayload(event.payload) : [event.payload];
            if (args === null) return;
            try {
                callback(...args);
            } catch (error) {
                logError(`event ${channel}`, error);
            }
        })).then(unlisten => {
            if (entry.active) entry.unlisten = unlisten;
            else {
                try { unlisten(); } catch (error) { /* ignore */ }
            }
        }).catch(error => logError(`listen ${channel}`, error));
        return id;
    }

    function unsubscribe(id) {
        const entry = subs.get(id);
        if (!entry) return;
        entry.active = false;
        if (typeof entry.unlisten === "function") {
            try { entry.unlisten(); } catch (error) { /* ignore */ }
        }
        subs.delete(id);
    }

    // --- runtime / bootstrap -------------------------------------------------
    const userAgent = navigator.userAgent || "";
    const edgeMatch = /Edg\/([\d.]+)/.exec(userAgent);
    const chromeMatch = /Chrome\/([\d.]+)/.exec(userAgent);
    const webview2Version = edgeMatch ? edgeMatch[1] : null;
    const runtimeLabel = webview2Version ? `WebView2 ${webview2Version}` : "WebView2";
    const injectedVersions = boot.versions && typeof boot.versions === "object" ? boot.versions : {};
    const versions = Object.assign({}, injectedVersions, {
        tauri: injectedVersions.tauri || "2",
        webview2: webview2Version,
        chrome: chromeMatch ? chromeMatch[1] : null
    });
    delete versions.electron;
    delete versions.node;

    const bootstrap = {
        wsUrl: boot.wsUrl,
        version: boot.version,
        argv: Array.isArray(boot.argv) ? boot.argv.slice() : [],
        platform: boot.platform || "win32",
        versions,
        paths: clone(paths),
        settings: clone(settings),
        shortcuts: clone(boot.shortcuts || []),
        themes: clone(boot.themes || {}),
        keyboards: clone(boot.keyboards || {}),
        fonts: (boot.fonts || []).slice(),
        overrides: clone(boot.overrides || {}),
        username: boot.username || null
    };

    const settingsApi = {
        load: () => clone(bootstrap.settings || {})
    };

    // --- last window state (sync load from injected cache, async save) ------
    let lastWindowStateCache = clone(boot.lastWindowState || {});
    const lastWindowState = {
        load: () => clone(lastWindowStateCache),
        save: obj => {
            const next = obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
            lastWindowStateCache = Object.assign({}, lastWindowStateCache, clone(next));
            return invoke("shell_last_window_state_save", { state: next }).catch(error => {
                logError("lastWindowState.save", error);
                return false;
            });
        }
    };

    // --- bundled assets + user fonts ----------------------------------------
    const assetData = boot.assetsData && typeof boot.assetsData === "object" ? boot.assetsData : {};
    const assetGlobals = {
        "icons/file-icons.json": () => window.__EDEX_FILE_ICONS__,
        "misc/grid.json": () => window.__EDEX_GRID__
    };
    const assetKey = rel => String(rel).replace(/\\/g, "/").replace(/^\/+/, "");

    const fonts = {
        url: fileName => convertFileSrc(path.join(paths.fonts || "", fileName), "asset"),
        path: fileName => path.join(paths.fonts || "", fileName),
        list: () => (bootstrap.fonts || []).slice()
    };

    const assets = {
        readText: rel => {
            const key = assetKey(rel);
            if (Object.prototype.hasOwnProperty.call(assetData, key)) return assetData[key];
            throw new Error(`Bundled asset is not available: ${rel}`);
        },
        readJSON: rel => {
            const key = assetKey(rel);
            if (Object.prototype.hasOwnProperty.call(assetGlobals, key)) {
                const value = assetGlobals[key]();
                if (value !== undefined) return value;
            }
            return JSON.parse(assets.readText(key));
        },
        path: rel => path.join(boot.assetsPath || "", rel),
        url: rel => "assets/" + String(rel).replace(/\\/g, "/")
    };

    // --- app ----------------------------------------------------------------
    const loadedAt = Date.now();
    const appApi = {
        version: bootstrap.version,
        argv: bootstrap.argv,
        platform: bootstrap.platform,
        versions: bootstrap.versions,
        runtimeLabel,
        focus: () => invoke("shell_app_focus").catch(error => logError("app.focus", error)),
        quit: () => invoke("shell_app_quit").catch(error => logError("app.quit", error)),
        relaunch: () => invoke("shell_app_relaunch").catch(error => logError("app.relaunch", error)),
        username: () => Promise.resolve(bootstrap.username || null),
        isArchUser: () => Promise.resolve(false),
        isArchUserSync: () => false,
        uptime: () => Math.max(0, Math.floor((Number(boot.uptimeSec) || 0) + (Date.now() - loadedAt) / 1000))
    };

    // --- window -------------------------------------------------------------
    const fire = (command, args, label) => invoke(command, args).catch(error => logError(label, error));

    const winApi = {
        minimize: () => fire("shell_win_minimize", {}, "win.minimize"),
        isFullScreen: () => invoke("shell_win_is_fullscreen"),
        setFullScreen: value => fire("shell_win_set_fullscreen", { value: !!value }, "win.setFullScreen"),
        isMaximized: () => invoke("shell_win_is_maximized"),
        unmaximize: () => fire("shell_win_unmaximize", {}, "win.unmaximize"),
        getSize: () => invoke("shell_win_get_size"),
        setSize: (width, height) => fire("shell_win_set_size", { width: Number(width), height: Number(height) }, "win.setSize"),
        getBounds: () => invoke("shell_win_get_bounds"),
        setBounds: bounds => fire("shell_win_set_bounds", { bounds: bounds || {} }, "win.setBounds"),
        toggleDevTools: () => fire("shell_win_toggle_devtools", {}, "win.toggleDevTools"),
        // Zoom is disabled at window creation (zoom_hotkeys_enabled(false)); keep
        // the Electron signature synchronous so callers need no change.
        setVisualZoomLevelLimits: () => {},
        on: (event, callback) => subscribe("edex:win-event", callback, payload => {
            if (!payload || payload.type !== event) return null;
            return [payload];
        }),
        off: unsubscribe
    };

    // --- screen -------------------------------------------------------------
    const screenApi = {
        getAllDisplays: () => invoke("shell_get_displays")
    };

    // --- clipboard ----------------------------------------------------------
    const clipboardApi = {
        readText: () => invoke("shell_clipboard_read_text"),
        writeText: text => fire("shell_clipboard_write_text", { text: String(text) }, "clipboard.writeText")
    };

    // --- shell.open* / dialog ----------------------------------------------
    const shellApi = {
        openPath: p => invoke("shell_open_path", { path: String(p) }),
        openExternal: url => invoke("shell_open_external", { url: String(url) })
    };

    const dialogApi = {
        pickFolder: title => invoke("shell_pick_folder", { title: typeof title === "string" ? title : "" })
    };

    // --- global shortcuts ---------------------------------------------------
    const shortcutsApi = {
        register: list => invoke("shell_shortcuts_register", { list: Array.isArray(list) ? list : [] })
            .catch(error => { logError("shortcuts.register", error); return false; }),
        unregisterAll: () => invoke("shell_shortcuts_unregister_all")
            .catch(error => { logError("shortcuts.unregisterAll", error); return false; }),
        onTrigger: callback => subscribe("edex:shortcut-trigger", callback, payload => [payload]),
        offTrigger: unsubscribe
    };

    const api = {
        bootstrap,
        paths: bootstrap.paths,
        settings: settingsApi,
        lastWindowState,
        fonts,
        assets,
        path,
        app: appApi,
        win: winApi,
        screen: screenApi,
        clipboard: clipboardApi,
        shell: shellApi,
        shortcuts: shortcutsApi,
        dialog: dialogApi,
        dashboard: {
            open: panel => invoke("shell_dash_open", { panel }),
            presence: () => invoke("shell_dash_presence"),
            publish: (channel, data) => invoke("shell_dash_publish", { channel, data }),
            record: event => invoke("shell_dash_record", { event }).catch(() => {})
        }
    };

    window.edexShell = api;
})();
