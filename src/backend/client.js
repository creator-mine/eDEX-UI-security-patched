// eDEX-UI renderer client for the Rust backend daemon (edexd).
// Connects directly to edexd over the authenticated loopback WebSocket handed
// over by the shell (window.edexShell.bootstrap) and exposes the domain API as
// `window.edex`: settings, themes, keyboards, fs, terminal, telemetry, system,
// gpu, netstat, net, secrets, plugins, update, log.
// Shell primitives (window, screen, shortcuts, clipboard, shell.open*, assets,
// fonts, last window state, path helpers) are merged in from window.edexShell.

(function () {
    const shell = window.edexShell;
    if (!shell) throw new Error("edexShell preload bridge is missing");
    const boot = shell.bootstrap;

    const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

    // --- state cached from the fresh daemon bootstrap (fetched per page load) --
    const state = {
        settings: {},
        themes: {},
        keyboards: {},
        shortcuts: []
    };

    // --- WebSocket JSON-RPC --------------------------------------------------
    let ws = null;
    let open = false;
    const journal = event => shell.dashboard?.record(event);
    function recorded(promise, event) {
        return promise.then(result => { journal(event); return result; });
    }
    let seq = 0;
    let reconnectTimer = null;
    const pending = new Map();
    const outbox = [];
    const notificationHandlers = new Map();
    const openWaiters = [];

    function notify(method, params) {
        const text = JSON.stringify({ method, params: params || {} });
        if (open && ws && ws.readyState === WebSocket.OPEN) ws.send(text);
        else outbox.push(text);
    }

    function rpc(method, params) {
        const id = ++seq;
        return new Promise((resolve, reject) => {
            pending.set(id, { resolve, reject });
            const text = JSON.stringify({ id, method, params: params || {} });
            if (open && ws && ws.readyState === WebSocket.OPEN) ws.send(text);
            else outbox.push(text);
        });
    }

    function onNotification(method, handler) {
        if (!notificationHandlers.has(method)) notificationHandlers.set(method, new Set());
        notificationHandlers.get(method).add(handler);
        return () => {
            const set = notificationHandlers.get(method);
            if (set) set.delete(handler);
        };
    }

    function dispatchNotification(method, params) {
        const set = notificationHandlers.get(method);
        if (!set) return;
        for (const handler of Array.from(set)) {
            try {
                handler(params);
            } catch (error) {
                console.error(`[backend] notification handler failed (${method})`, error);
            }
        }
    }

    function scheduleReconnect() {
        if (reconnectTimer) return;
        reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            connect();
        }, 400);
    }

    function failPending(error) {
        for (const entry of pending.values()) entry.reject(error);
        pending.clear();
    }

    function resendTopics() {
        notify("telemetry.setTopics", { topics: Array.from(activeTopics()) });
    }

    function connect() {
        open = false;
        try {
            ws = new WebSocket(boot.wsUrl);
        } catch (error) {
            scheduleReconnect();
            return;
        }
        ws.onopen = () => {
            open = true;
            journal("backend_connected");
            while (outbox.length) {
                try { ws.send(outbox.shift()); } catch (error) { break; }
            }
            resendTopics();
            while (openWaiters.length) openWaiters.shift()(true);
        };
        ws.onmessage = event => {
            let message;
            try { message = JSON.parse(event.data); } catch (error) { return; }
            if (message.id !== undefined && message.id !== null && pending.has(message.id)) {
                const entry = pending.get(message.id);
                pending.delete(message.id);
                if (message.error !== undefined) entry.reject(new Error(typeof message.error === "string" ? message.error : JSON.stringify(message.error)));
                else entry.resolve(message.result);
                return;
            }
            if (message.method && message.params !== undefined) dispatchNotification(message.method, message.params);
        };
        ws.onclose = () => {
            if (open) journal("backend_disconnected");
            open = false;
            failPending(new Error("Backend connection closed"));
            scheduleReconnect();
        };
        ws.onerror = () => {
            // onclose follows and schedules the reconnect
        };
    }

    connect();

    // --- telemetry subscriptions --------------------------------------------
    const telemetryRecords = new Set();
    const receivedAt = Object.create(null);

    function activeTopics() {
        const topics = new Set();
        for (const record of telemetryRecords) record.topics.forEach(topic => topics.add(topic));
        return topics;
    }

    onNotification("telemetry.snapshot", params => {
        if (!params || !params.data) return;
        const data = params.data;
        const now = Date.now();
        for (const topic of Object.keys(window.EDEX_APP_DIAGNOSTICS.periods)) {
            if (Object.hasOwn(data, topic)) receivedAt[topic] = now;
        }
        for (const record of Array.from(telemetryRecords)) {
            const subset = {};
            let any = false;
            record.topics.forEach(topic => {
                if (Object.prototype.hasOwnProperty.call(data, topic)) {
                    subset[topic] = data[topic];
                    any = true;
                }
            });
            if (!any) continue;
            try {
                record.cb(subset);
            } catch (error) {
                console.error("[backend] telemetry subscriber failed", error);
            }
        }
    });

    const telemetry = {
        freshness: () => ({ ...receivedAt }),
        subscribe(topics, callback) {
            const list = Array.isArray(topics) ? topics : [topics];
            const record = { topics: new Set(list.filter(Boolean)), cb: callback };
            telemetryRecords.add(record);
            resendTopics();
            return () => {
                if (telemetryRecords.delete(record)) resendTopics();
            };
        },
        snapshot(topics) {
            return rpc("telemetry.snapshot", { topics: Array.isArray(topics) ? topics : [topics] });
        }
    };

    // --- fs watchers ---------------------------------------------------------
    const watchers = new Map();
    let watchSeq = 0;
    onNotification("fs.event", params => {
        if (!params) return;
        const callback = watchers.get(params.id);
        if (typeof callback === "function") callback(params.event, params.filename === undefined ? null : params.filename);
    });

    const fs = {
        readFile: (p, encoding) => rpc("fs.readFile", { path: p, encoding: encoding || "utf-8" }),
        writeFile: (p, data, encoding) => rpc("fs.writeFile", { path: p, data: String(data), encoding: encoding || "utf-8" }),
        readdir: p => rpc("fs.readdir", { path: p }),
        stat: p => rpc("fs.stat", { path: p }),
        lstat: p => rpc("fs.lstat", { path: p }),
        watch: (p, callback) => {
            const id = "w" + (++watchSeq) + "_" + Date.now();
            watchers.set(id, callback);
            notify("fs.watch", { id, path: p });
            return id;
        },
        unwatch: id => {
            watchers.delete(id);
            notify("fs.unwatch", { id });
        }
    };

    // --- net streams ---------------------------------------------------------
    const streams = new Map();
    let streamSeq = 0;
    function finishStream(id, handlers, kind, payload) {
        streams.delete(id);
        if (!handlers) return;
        try {
            if (kind === "end" && typeof handlers.onEnd === "function") handlers.onEnd();
            if (kind === "error" && typeof handlers.onError === "function") handlers.onError(payload);
        } catch (error) {
            console.error("[backend] net stream handler failed", error);
        }
    }
    onNotification("net.chunk", params => {
        const handlers = params && streams.get(params.id);
        if (handlers && typeof handlers.onChunk === "function") {
            try { handlers.onChunk(params.chunk); } catch (error) { console.error("[backend] net stream onChunk failed", error); }
        }
    });
    onNotification("net.end", params => finishStream(params && params.id, streams.get(params && params.id), "end"));
    onNotification("net.error", params => finishStream(params && params.id, streams.get(params && params.id), "error", params && params.message));

    // --- terminal ------------------------------------------------------------
    const terminal = {
        create: options => rpc("terminal.create", {
            cols: (options && options.cols) || 80,
            rows: (options && options.rows) || 24,
            primary: !!(options && options.primary)
        }),
        close: id => rpc("terminal.close", { id: Number(id) })
    };

    // --- config domains ------------------------------------------------------
    const settings = {
        load: () => clone(state.settings),
        save: obj => {
            state.settings = clone(obj);
            return recorded(rpc("settings.save", { settings: obj }), "settings_saved");
        }
    };

    const themes = {
        list: () => Object.keys(state.themes).sort(),
        read: name => (Object.prototype.hasOwnProperty.call(state.themes, name) ? clone(state.themes[name]) : null),
        save: (name, data) => rpc("themes.save", { name, data }).then(result => {
            state.themes[name] = clone(data);
            journal("theme_saved");
            return result;
        }),
        remove: name => rpc("themes.remove", { name }).then(result => {
            delete state.themes[name];
            return result;
        })
    };

    const keyboards = {
        list: () => Object.keys(state.keyboards).sort(),
        read: name => (Object.prototype.hasOwnProperty.call(state.keyboards, name) ? clone(state.keyboards[name]) : null),
        getOverride: () => rpc("keyboard.getOverride"),
        setOverride: name => rpc("keyboard.setOverride", { name: name === undefined ? null : name })
    };

    const theme = {
        getOverride: () => rpc("theme.getOverride"),
        setOverride: name => rpc("theme.setOverride", { name: name === undefined ? null : name })
    };

    const shortcuts = {
        load: () => clone(state.shortcuts),
        save: list => {
            state.shortcuts = clone(list);
            return rpc("shortcuts.save", { shortcuts: list });
        },
        register: list => shell.shortcuts.register(list),
        unregisterAll: () => shell.shortcuts.unregisterAll(),
        onTrigger: cb => shell.shortcuts.onTrigger(cb),
        offTrigger: id => shell.shortcuts.offTrigger(id)
    };

    const plugins = {
        list: () => rpc("plugins.list"),
        setEnabled: (id, enabled) => recorded(rpc("plugins.setEnabled", { id, enabled: !!enabled }), enabled ? "plugin_enabled" : "plugin_disabled"),
        openFolder: id => rpc("plugins.folder", { id: id || null }).then(folder => shell.shell.openPath(folder)),
        installFromFolder: async () => {
            const title = (window.t && window.t("plugins.selectFolder", "Select a plugin folder")) || "Select a plugin folder";
            const source = await shell.dialog.pickFolder(title);
            if (!source) return null;
            return recorded(rpc("plugins.installFromFolder", { source }), "plugin_installed");
        },
        installBundled: name => recorded(rpc("plugins.installBundled", { name }), "plugin_installed"),
        getSettings: id => rpc("plugins.getSettings", { id }),
        setSettings: (id, data) => recorded(rpc("plugins.setSettings", { id, data }), "plugin_settings_changed"),
        getData: id => rpc("plugins.getData", { id }),
        setData: (id, data) => rpc("plugins.setData", { id, data })
    };

    // GeoIP is disabled in 3.0 (no GeoLite2 database, no lookups); netstat provides
    // external IP + TCP ping only.
    const netstat = {
        externalIP: localAddress => rpc("netstat.externalIP", { localAddress: localAddress || null }),
        ping: (addr, port, localAddress) => rpc("netstat.ping", { addr, port: port || 80, localAddress: localAddress || null })
    };

    const net = {
        fetch: request => rpc("net.fetch", { request }),
        stream: (request, handlers) => {
            const id = "s" + (++streamSeq) + "_" + Date.now();
            streams.set(id, handlers || {});
            notify("net.streamOpen", { id, request });
            return id;
        },
        abort: id => {
            if (streams.has(id)) notify("net.streamAbort", { id });
        }
    };

    const secrets = {
        get: (scope, key) => rpc("secrets.get", { scope, key }),
        set: (scope, key, value) => rpc("secrets.set", { scope, key, value: String(value) }),
        delete: (scope, key) => rpc("secrets.delete", { scope, key })
    };

    const log = {
        send: (type, content) => notify("log.write", { type: String(type || "info"), content: String(content === undefined ? "" : content) })
    };

    // --- public domain + shell API ------------------------------------------
    let systemInfoPromise = null;
    const domain = {
        settings,
        themes,
        keyboards,
        theme,
        shortcuts,
        fs,
        terminal,
        telemetry,
        system: {
            // Static hardware/system inventory: fetched once per page load.
            info: () => {
                if (!systemInfoPromise) {
                    systemInfoPromise = rpc("system.info").catch(error => {
                        systemInfoPromise = null;
                        throw error;
                    });
                }
                return systemInfoPromise;
            }
        },
        gpu: {
            info: () => rpc("gpu.info")
        },
        netstat,
        net,
        plugins,
        secrets,
        update: {
            check: () => rpc("update.check")
        },
        log,
        backend: {
            rpc,
            notify,
            isOpen: () => open,
            connected: () => new Promise(resolve => {
                if (open) return resolve(true);
                openWaiters.push(resolve);
            })
        }
    };

    function loadScript(src) {
        return new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = src;
            script.onload = () => resolve();
            script.onerror = () => reject(new Error("Failed to load " + src));
            document.body.appendChild(script);
        });
    }

    // Boot sequence: fetch a fresh config snapshot from edexd (so Reload UI and
    // theme/config changes are always reflected), expose window.edex, then load
    // the i18n layer and the renderer.
    (async () => {
        const configBootstrap = await rpc("config.bootstrap");
        state.settings = clone(configBootstrap.settings || {});
        state.themes = clone(configBootstrap.themes || {});
        state.keyboards = clone(configBootstrap.keyboards || {});
        state.shortcuts = clone(configBootstrap.shortcuts || []);
        const paths = configBootstrap.paths || shell.paths;
        const fonts = Object.assign({}, shell.fonts, {
            list: () => (configBootstrap.fonts || []).slice()
        });

        window.edex = Object.assign({}, domain, {
            paths,
            dashboard: shell.dashboard,
            path: shell.path,
            app: shell.app,
            win: shell.win,
            screen: shell.screen,
            clipboard: shell.clipboard,
            shell: shell.shell,
            lastWindowState: shell.lastWindowState,
            assets: shell.assets,
            fonts,
            dialog: shell.dialog
        });

        if (document.readyState === "loading") {
            await new Promise(resolve => document.addEventListener("DOMContentLoaded", resolve, { once: true }));
        }
        await loadScript("i18n.js");
        await loadScript("_renderer.js");
    })().catch(error => {
        console.error("[backend] renderer bootstrap failed", error);
        try {
            document.body.innerHTML = `<pre style="color:#f66;padding:2em;white-space:pre-wrap">eDEX-UI backend bootstrap failed:\n${String(error && error.stack || error)}</pre>`;
        } catch (e) {}
    });
})();
