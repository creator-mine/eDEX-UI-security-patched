// Sandboxed plugin runtime. Runs inside an opaque-origin iframe and talks to
// the trusted PluginHost only via postMessage. It has no access to the main
// window, window.edex, Tauri IPC, or the backend WebSocket token.
(function () {
    "use strict";

    // WebView2 injects Tauri's initialization scripts into subframes on Windows.
    // Remove shell/Tauri secrets and lock down IPC/network escape hatches before
    // any plugin code is loaded. Plugin networking must go through api.net.
    try { delete window.__EDEX_SHELL__; } catch (error) {}
    try { Object.defineProperty(window, "__EDEX_SHELL__", { value: undefined, writable: false, configurable: false }); } catch (error) {}
    try { delete window.edexShell; } catch (error) {}
    try { Object.defineProperty(window, "edexShell", { value: undefined, writable: false, configurable: false }); } catch (error) {}
    try { delete window.__TAURI__; } catch (error) {}
    try { Object.defineProperty(window, "__TAURI__", { value: undefined, writable: false, configurable: false }); } catch (error) {}
    // Never resolve IPC fetches: this prevents Tauri's invoke() from falling back
    // to the postMessage transport (whose handler captures the invoke key). The
    // sandbox CSP also sets connect-src 'none'.
    try {
        Object.defineProperty(window, "fetch", {
            value: function () { return new Promise(function () {}); },
            writable: false,
            configurable: false
        });
    } catch (error) {}
    try {
        Object.defineProperty(window, "XMLHttpRequest", {
            value: function () { throw new Error("Direct network access is disabled in the plugin sandbox"); },
            writable: false,
            configurable: false
        });
    } catch (error) {}
    try {
        Object.defineProperty(window, "WebSocket", {
            value: function () { throw new Error("Direct network access is disabled in the plugin sandbox"); },
            writable: false,
            configurable: false
        });
    } catch (error) {}
    try {
        Object.defineProperty(window, "ipc", {
            value: Object.freeze({ postMessage: function () {} }),
            writable: false,
            configurable: false
        });
    } catch (error) {}
    try {
        if (window.chrome && window.chrome.webview) {
            Object.defineProperty(window.chrome.webview, "postMessage", {
                value: function () {},
                writable: false,
                configurable: false
            });
        }
    } catch (error) {}

    const parentWindow = window.parent;
    let sessionId = null;
    let initialized = false;
    let api = null;
    let factory = null;
    const widgetDefs = new Map();
    const widgetMounts = new Map();
    const commandDefs = new Map();
    const pendingCalls = new Map();
    const telemetrySubs = new Map();
    const streams = new Map();
    const localEvents = new Map();
    let callSeq = 0;
    let streamSeq = 0;
    let lastWidgetRect = { left: 0, top: 0, width: 0 };

    function post(message) {
        if (!sessionId) return;
        parentWindow.postMessage({ __edexPluginSandbox: true, sessionId, ...message }, "*");
    }

    function escapeHtml(value) {
        return String(value === undefined || value === null ? "" : value)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    function installI18n(payload) {
        const language = payload.language || "en";
        const dictionaries = payload.dictionaries || {};
        document.documentElement.lang = Object.hasOwn(dictionaries, language) ? language : "en";
        window.t = (key, fallback, vars) => {
            const dictionary = dictionaries[language] || {};
            let text = dictionary[key] !== undefined ? dictionary[key] : (fallback !== undefined ? fallback : key);
            if (vars && typeof vars === "object") {
                Object.keys(vars).forEach(name => {
                    text = String(text).split("{" + name + "}").join(vars[name]);
                });
            }
            return text;
        };
        window._escapeHtml = escapeHtml;
    }

    function applyTheme(theme) {
        const vars = (theme && theme.vars) || {};
        Object.keys(vars).forEach(name => {
            document.documentElement.style.setProperty(name, vars[name]);
        });
        document.documentElement.style.setProperty("--plugin-text-color", (theme && theme.color) || "#dddddd");
        document.documentElement.style.setProperty("--plugin-font-main", (theme && theme.fontFamily) || '"Fira Mono", "Courier New", monospace');
        if (theme && theme.fontSize) document.documentElement.style.setProperty("--plugin-font-size", theme.fontSize);
    }

    function installLegacyShims() {
        window.currentTerm = 0;
        window.term = {
            0: {
                term: {
                    focus: () => post({ type: "focusTerminal" })
                }
            }
        };
        window.keyboard = {
            detach: () => post({ type: "keyboard", action: "detach" }),
            attach: () => post({ type: "keyboard", action: "attach" })
        };
        window.edex = {
            shell: {
                openExternal: url => post({ type: "shell.openExternal", url: String(url) })
            },
            clipboard: {
                // Plugins only receive write-only clipboard access; reading the
                // clipboard (SEC-07) is never exposed to sandboxed plugins.
                writeText: text => {
                    post({ type: "clipboard.writeText", text: String(text) });
                    return Promise.resolve();
                }
            }
        };
    }

    function applyWidgetRect(rect) {
        lastWidgetRect = {
            left: Number(rect && rect.left) || 0,
            top: Number(rect && rect.top) || 0,
            width: Number(rect && rect.width) || 0
        };
        const root = document.documentElement.style;
        root.setProperty("--plugin-widget-left", lastWidgetRect.left + "px");
        root.setProperty("--plugin-widget-top", lastWidgetRect.top + "px");
        root.setProperty("--plugin-widget-width", lastWidgetRect.width + "px");
    }

    class SandboxModal {
        constructor(options, onclose) {
            this.options = options || {};
            this.onclose = onclose;
            this.closed = false;
            const type = this.options.type || "info";
            const element = document.createElement("div");
            element.className = `modal_popup ${type}`;
            element.setAttribute("data-augmented-ui", "tr-clip bl-clip r-clip");
            const heading = document.createElement("h1");
            heading.textContent = this.options.title || window.t("modal.modalWindow", "Modal window");
            element.appendChild(heading);
            if (type === "custom") {
                const body = document.createElement("div");
                body.className = "modal_body";
                body.innerHTML = this.options.html || "";
                element.appendChild(body);
            } else {
                const message = document.createElement("h5");
                message.textContent = this.options.message || "";
                element.appendChild(message);
            }
            const buttons = document.createElement("div");
            buttons.className = "modal_buttons";
            const list = [];
            if (type === "custom") {
                (Array.isArray(this.options.buttons) ? this.options.buttons : []).forEach(button => list.push(button));
                list.push({ label: window.t("modal.close", "Close"), close: true });
            } else {
                list.push({ label: window.t("modal.ok", "OK"), close: true });
            }
            list.forEach(button => {
                if (!button) return;
                const node = document.createElement("button");
                node.type = "button";
                node.textContent = String(button.label || "OK");
                node.addEventListener("click", () => {
                    if (button.close || (typeof button.action === "string" && /\.close\(\)/.test(button.action))) {
                        this.close();
                        return;
                    }
                    if (typeof button.action === "function") {
                        try {
                            const result = button.action();
                            if (result && typeof result.catch === "function") result.catch(error => console.error("[plugin] modal button failed", error));
                        } catch (error) {
                            console.error("[plugin] modal button failed", error);
                        }
                    }
                });
                buttons.appendChild(node);
            });
            element.appendChild(buttons);
            this.element = element;
            document.body.appendChild(element);
            document.body.classList.add("modal-open");
            if (typeof window.ModalOpen === "function") {
                // no-op hook
            }
            post({ type: "modal.open" });
        }

        close() {
            if (this.closed) return;
            this.closed = true;
            if (this.element && this.element.parentNode) this.element.parentNode.removeChild(this.element);
            if (!document.querySelector(".modal_popup")) {
                document.body.classList.remove("modal-open");
                post({ type: "modal.close" });
            }
            if (typeof this.onclose === "function") {
                try {
                    this.onclose();
                } catch (error) {
                    console.error("[plugin] modal onclose failed", error);
                }
            }
        }
    }

    function bridgeCall(method, params) {
        const callId = ++callSeq;
        return new Promise((resolve, reject) => {
            pendingCalls.set(callId, { resolve, reject });
            post({ type: "api.call", callId, method, params: params || {} });
        });
    }

    function createApi(plugin, permissions, appDiagnostics) {
        const has = permission => permissions.has(permission);
        const localOn = (event, callback) => {
            if (!localEvents.has(event)) localEvents.set(event, new Set());
            localEvents.get(event).add(callback);
            return () => {
                const set = localEvents.get(event);
                if (set) set.delete(callback);
            };
        };
        return {
            id: plugin.id,
            manifest: plugin,
            permissions: Array.from(permissions),
            log: (...args) => console.log(`[plugin:${plugin.id}]`, ...args),
            on: localOn,
            emit: (event, ...args) => {
                const set = localEvents.get(event);
                if (set) {
                    for (const callback of Array.from(set)) {
                        try { callback(...args); } catch (error) { console.error(`[plugin:${plugin.id}] event handler failed`, error); }
                    }
                }
            },
            registerWidget: definition => {
                if (!definition || !definition.id || typeof definition.render !== "function") {
                    throw new Error("Invalid widget definition");
                }
                const id = String(definition.id);
                widgetDefs.set(id, definition);
                post({
                    type: "widget.register",
                    widget: {
                        id,
                        name: String(definition.name || id),
                        slot: definition.slot === "left" ? "left" : "right",
                        order: definition.order === undefined ? 1000 : Number(definition.order) || 1000
                    }
                });
            },
            registerCommand: definition => {
                if (!definition || !definition.id || typeof definition.run !== "function") {
                    throw new Error("Invalid command definition");
                }
                const id = String(definition.id);
                commandDefs.set(id, definition);
                post({
                    type: "command.register",
                    command: { id, name: String(definition.name || id) }
                });
                return `${plugin.id}.${id}`;
            },
            getSettings: () => bridgeCall("settings.get"),
            setSettings: data => bridgeCall("settings.set", { data }),
            data: has("settings") ? {
                get: () => bridgeCall("data.get"),
                set: data => bridgeCall("data.set", { data })
            } : undefined,
            telemetry: has("systeminfo") ? {
                snapshot: topics => bridgeCall("telemetry.snapshot", { topics: Array.isArray(topics) ? topics : [topics] }),
                subscribe: (topics, callback) => {
                    const subId = "sub-" + (++callSeq);
                    const list = (Array.isArray(topics) ? topics : [topics]).filter(Boolean);
                    telemetrySubs.set(subId, { topics: list, callback });
                    post({ type: "telemetry.subscribe", subId, topics: list });
                    return () => {
                        if (telemetrySubs.delete(subId)) {
                            post({ type: "telemetry.unsubscribe", subId });
                        }
                    };
                }
            } : undefined,
            diagnostics: appDiagnostics && plugin.id === "ai-assistant" && has("systeminfo") ? {
                recentAlerts: metric => bridgeCall("diagnostics.recentAlerts", { metric }),
                appHealth: () => bridgeCall("diagnostics.appHealth")
            } : undefined,
            system: has("systeminfo") ? {
                info: () => bridgeCall("system.info")
            } : undefined,
            netstat: has("network") ? {
                externalIP: localAddress => bridgeCall("netstat.externalIP", { localAddress: localAddress || null }),
                ping: (addr, port, localAddress) => bridgeCall("netstat.ping", { addr, port: port || 80, localAddress: localAddress || null })
            } : undefined,
            net: has("network") ? {
                fetch: request => bridgeCall("net.fetch", { request }),
                stream: (request, handlers) => {
                    const streamId = "s" + (++streamSeq);
                    streams.set(streamId, handlers || {});
                    post({ type: "net.open", streamId, request });
                    return streamId;
                },
                abort: streamId => {
                    if (streams.has(streamId)) {
                        streams.delete(streamId);
                        post({ type: "net.abort", streamId });
                    }
                }
            } : undefined,
            secrets: has("secrets") ? {
                get: key => bridgeCall("secrets.get", { key }),
                set: (key, value) => bridgeCall("secrets.set", { key, value: String(value) }),
                delete: key => bridgeCall("secrets.delete", { key })
            } : undefined,
            gpu: has("gpu") ? {
                info: () => bridgeCall("gpu.info")
            } : undefined,
            terminal: has("terminal:write") ? {
                write: text => bridgeCall("terminal.write", { text: String(text) }),
                run: command => bridgeCall("terminal.run", { command: String(command) })
            } : undefined,
            fs: has("fs:read") ? {
                readFile: path => bridgeCall("fs.readFile", { path }),
                readdir: path => bridgeCall("fs.readdir", { path }),
                stat: path => bridgeCall("fs.stat", { path }),
                lstat: path => bridgeCall("fs.lstat", { path }),
                writeFile: has("fs:write") ? (path, data) => bridgeCall("fs.writeFile", { path, data: String(data) }) : undefined
            } : undefined
        };
    }

    function reportHeight() {
        const container = document.querySelector(".plugin-sandbox-widget");
        if (!container) return;
        const height = Math.ceil(container.getBoundingClientRect().height);
        post({ type: "widget.height", height: Math.max(1, height) });
    }

    function mountWidget(widgetId) {
        if (widgetMounts.has(widgetId)) return;
        const definition = widgetDefs.get(widgetId);
        if (!definition) return;
        const container = document.createElement("div");
        container.className = "plugin-sandbox-widget";
        container.dataset.widget = widgetId;
        document.body.appendChild(container);
        let instance = null;
        try {
            instance = definition.render(container, api);
        } catch (error) {
            console.error(`[plugin] widget "${widgetId}" failed`, error);
            container.textContent = "Plugin widget error: " + String(error && error.message || error);
        }
        const observer = new ResizeObserver(() => reportHeight());
        observer.observe(container);
        widgetMounts.set(widgetId, { container, instance, observer });
        reportHeight();
    }

    function destroyWidget(widgetId) {
        const entry = widgetMounts.get(widgetId);
        if (!entry) return;
        try {
            if (entry.instance && typeof entry.instance.destroy === "function") entry.instance.destroy();
        } catch (error) {
            console.error(`[plugin] widget "${widgetId}" cleanup failed`, error);
        }
        entry.observer.disconnect();
        entry.container.remove();
        widgetMounts.delete(widgetId);
    }

    function handleParentMessage(message) {
        switch (message.type) {
            case "api.result": {
                const pending = pendingCalls.get(message.callId);
                if (!pending) return;
                pendingCalls.delete(message.callId);
                if (message.ok) pending.resolve(message.result);
                else pending.reject(new Error(message.error || "Plugin API call failed"));
                return;
            }
            case "telemetry.event": {
                const sub = telemetrySubs.get(message.subId);
                if (!sub || typeof sub.callback !== "function") return;
                try { sub.callback(message.data || {}); } catch (error) { console.error("[plugin] telemetry subscriber failed", error); }
                return;
            }
            case "stream.event": {
                const handlers = streams.get(message.streamId);
                if (!handlers) return;
                try {
                    if (message.kind === "chunk" && typeof handlers.onChunk === "function") handlers.onChunk(message.payload);
                    if (message.kind === "end") {
                        streams.delete(message.streamId);
                        if (typeof handlers.onEnd === "function") handlers.onEnd();
                    }
                    if (message.kind === "error") {
                        streams.delete(message.streamId);
                        if (typeof handlers.onError === "function") handlers.onError(message.payload);
                    }
                } catch (error) {
                    console.error("[plugin] stream handler failed", error);
                }
                return;
            }
            case "widget.mount":
                mountWidget(message.widgetId);
                return;
            case "widget.destroy":
                destroyWidget(message.widgetId);
                return;
            case "widget.rect":
                applyWidgetRect(message.rect);
                return;
            case "command.run": {
                const definition = commandDefs.get(message.commandId);
                if (!definition) {
                    post({ type: "command.result", requestId: message.requestId, ok: false, error: "Unknown command" });
                    return;
                }
                Promise.resolve()
                    .then(() => definition.run(message.context))
                    .then(result => post({ type: "command.result", requestId: message.requestId, ok: true, result }))
                    .catch(error => post({ type: "command.result", requestId: message.requestId, ok: false, error: String(error && error.message || error) }));
                return;
            }
            case "plugin.destroy":
                widgetMounts.forEach((_, widgetId) => destroyWidget(widgetId));
                return;
            default:
                return;
        }
    }

    window.addEventListener("message", event => {
        if (event.source !== parentWindow) return;
        const message = event.data;
        if (!message || message.__edexPluginParent !== true) return;
        if (sessionId && message.sessionId !== sessionId) return;
        if (message.type === "init") {
            if (initialized) return;
            initialized = true;
            sessionId = String(message.sessionId || "");
            const plugin = message.plugin || { id: "plugin" };
            const permissions = new Set(Array.isArray(message.permissions) ? message.permissions : []);
            installI18n(message.i18n || {});
            applyTheme(message.theme || {});
            installLegacyShims();
            const styles = Array.isArray(message.styles) ? message.styles : [];
            const styleLoads = styles.map(href => new Promise(resolve => {
                const link = document.createElement("link");
                link.rel = "stylesheet";
                link.href = href;
                link.onload = resolve;
                link.onerror = resolve;
                document.head.appendChild(link);
            }));
            api = createApi(plugin, permissions, message.appDiagnostics);
            window.registerEdexPlugin = value => {
                if (typeof value !== "function") throw new Error("registerEdexPlugin expects a function");
                factory = value;
            };
            window.addEventListener("error", event => {
                if (event && event.message) post({ type: "pluginError", error: String(event.message) });
            });
            Promise.all(styleLoads).then(() => {
                const script = document.createElement("script");
                script.src = message.mainUrl;
                script.onload = () => {
                    if (typeof factory !== "function") {
                        post({ type: "pluginError", error: "Plugin did not call registerEdexPlugin()" });
                        return;
                    }
                    Promise.resolve()
                        .then(() => factory(api))
                        .then(() => post({ type: "pluginReady" }))
                        .catch(error => post({ type: "pluginError", error: String(error && error.stack || error) }));
                };
                script.onerror = () => post({ type: "pluginError", error: "Failed to load plugin script" });
                document.head.appendChild(script);
            });
            return;
        }
        if (!initialized) return;
        handleParentMessage(message);
    });

    window.Modal = SandboxModal;
})();
