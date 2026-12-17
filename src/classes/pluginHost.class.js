// Loads installed plugins in isolated sandboxed iframes and exposes the plugin API.
// Plugin code runs in an opaque-origin iframe (no access to window.edex, Tauri IPC,
// DOM or the backend WebSocket). It talks to the trusted host via postMessage; the
// host proxies API calls through a per-plugin backend capability session.

class PluginSession {
    constructor(url) {
        this.url = url;
        this.seq = 0;
        this.open = false;
        this.closed = false;
        this.pending = new Map();
        this.handlers = new Map();
        this.outbox = [];
        this.ws = null;
        this.reconnectTimer = null;
        this.openedOnce = false;
        this.onReconnect = null;
        this.ready = new Promise((resolve, reject) => {
            this._resolveReady = resolve;
            this._rejectReady = reject;
        });
        this.connect();
    }

    connect() {
        if (this.closed) return;
        let socket;
        try {
            socket = new WebSocket(this.url);
        } catch (error) {
            if (!this.openedOnce) this._rejectReady(error);
            else this.scheduleReconnect();
            return;
        }
        this.ws = socket;
        socket.onopen = () => {
            if (this.ws !== socket) return;
            this.open = true;
            const firstOpen = !this.openedOnce;
            this.openedOnce = true;
            while (this.outbox.length) {
                try {
                    socket.send(this.outbox.shift());
                } catch (error) {
                    break;
                }
            }
            if (firstOpen) {
                this._resolveReady(true);
            } else if (typeof this.onReconnect === "function") {
                try { this.onReconnect(); } catch (error) { console.error("[plugins] reconnect hook failed", error); }
            }
        };
        socket.onmessage = event => {
            if (this.ws !== socket) return;
            let message;
            try { message = JSON.parse(event.data); } catch (error) { return; }
            if (message.id !== undefined && message.id !== null && this.pending.has(message.id)) {
                const entry = this.pending.get(message.id);
                this.pending.delete(message.id);
                if (message.error !== undefined) {
                    entry.reject(new Error(typeof message.error === "string" ? message.error : JSON.stringify(message.error)));
                } else {
                    entry.resolve(message.result);
                }
                return;
            }
            if (message.method && message.params !== undefined) {
                const set = this.handlers.get(message.method);
                if (!set) return;
                for (const handler of Array.from(set)) {
                    try { handler(message.params); } catch (error) { console.error(`[plugins] notification handler failed (${message.method})`, error); }
                }
            }
        };
        socket.onclose = () => {
            if (this.ws !== socket) return;
            this.open = false;
            for (const entry of this.pending.values()) entry.reject(new Error("Plugin backend session closed"));
            this.pending.clear();
            if (!this.closed) {
                if (!this.openedOnce) this._rejectReady(new Error("Plugin backend session failed to connect"));
                else this.scheduleReconnect();
            }
        };
        socket.onerror = () => {
            // onclose handles state cleanup/reconnect.
        };
    }

    scheduleReconnect() {
        if (this.closed || this.reconnectTimer) return;
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            this.connect();
        }, 500);
    }

    rpc(method, params) {
        if (this.closed) return Promise.reject(new Error("Plugin backend session is closed"));
        const id = ++this.seq;
        return new Promise((resolve, reject) => {
            this.pending.set(id, { resolve, reject });
            this.send({ id, method, params: params || {} });
        });
    }

    notify(method, params) {
        if (this.closed) return;
        this.send({ method, params: params || {} });
    }

    send(object) {
        const text = JSON.stringify(object);
        if (this.open && this.ws && this.ws.readyState === WebSocket.OPEN) {
            try {
                this.ws.send(text);
                return;
            } catch (error) {
                // fall through to outbox
            }
        }
        this.outbox.push(text);
    }

    onNotification(method, handler) {
        if (!this.handlers.has(method)) this.handlers.set(method, new Set());
        this.handlers.get(method).add(handler);
        return () => {
            const set = this.handlers.get(method);
            if (set) set.delete(handler);
        };
    }

    close() {
        this.closed = true;
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
        for (const entry of this.pending.values()) entry.reject(new Error("Plugin backend session closed"));
        this.pending.clear();
        try {
            if (this.ws) this.ws.close();
        } catch (error) {}
    }
}

class PluginHost {
    constructor({ registry, events, context }) {
        this.registry = registry;
        this.events = events;
        this.context = context || {};
        this.plugins = new Map();
        this.commands = new Map();
        this._commandSeq = 0;
        this.pluginHealth = { discovery: "loading", invalid: 0, loadFailed: 0, runtimeErrors: 0 };
        this._frameResizeHandler = () => {
            for (const record of this.plugins.values()) this._syncFrame(record);
        };
        window.addEventListener("resize", this._frameResizeHandler);
    }

    _fileUrl(filePath) {
        if (window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.convertFileSrc === "function") {
            return window.__TAURI__.core.convertFileSrc(String(filePath), "asset");
        }
        return "file:///" + String(filePath).replace(/\\/g, "/");
    }

    _pluginWsUrl(token) {
        const master = (window.__EDEX_SHELL__ && window.__EDEX_SHELL__.wsUrl) || (window.edexShell && window.edexShell.wsUrl);
        if (!master) throw new Error("Backend WebSocket URL is not available");
        const url = new URL(master);
        url.searchParams.set("token", token);
        return url.toString();
    }

    _sanitizeManifest(plugin) {
        const copy = { ...plugin };
        delete copy.dir;
        delete copy.mainPath;
        delete copy.stylePaths;
        delete copy.enabled;
        delete copy.installedAt;
        delete copy.invalid;
        delete copy.error;
        return copy;
    }

    _collectTheme() {
        const vars = {};
        const rootStyle = document.documentElement.style;
        for (let index = 0; index < rootStyle.length; index++) {
            const name = rootStyle[index];
            if (name && name.startsWith("--")) vars[name] = rootStyle.getPropertyValue(name);
        }
        document.querySelectorAll("style.theming").forEach(style => {
            const text = style.textContent || "";
            const re = /(--[A-Za-z0-9_-]+)\s*:\s*([^;]+);/g;
            let match;
            while ((match = re.exec(text)) !== null) {
                if (!vars[match[1]]) vars[match[1]] = match[2].trim();
            }
        });
        const computed = getComputedStyle(document.documentElement);
        ["--color_r", "--color_g", "--color_b", "--color_light_black", "--color_red", "--color_yellow"].forEach(name => {
            if (!vars[name]) {
                const value = computed.getPropertyValue(name);
                if (value) vars[name] = value.trim();
            }
        });
        const bodyStyle = getComputedStyle(document.body);
        return {
            vars,
            color: bodyStyle.color || "#dddddd",
            fontFamily: bodyStyle.fontFamily || '"Fira Mono", "Courier New", monospace',
            fontSize: bodyStyle.fontSize || "15px"
        };
    }

    async loadAll() {
        let plugins = [];
        this.pluginHealth.discovery = "loading";
        this.pluginHealth.invalid = 0;
        this.pluginHealth.loadFailed = 0;
        try {
            plugins = await window.edex.plugins.list();
        } catch (error) {
            this.pluginHealth.discovery = "list_failed";
            console.error("[plugins] failed to list plugins", error);
            return 0;
        }
        for (const plugin of plugins) {
            if (plugin.invalid) {
                this.pluginHealth.invalid = Math.min(999, this.pluginHealth.invalid + 1);
                continue;
            }
            if (!plugin.enabled) continue;
            try {
                await this.load(plugin);
            } catch (error) {
                this.pluginHealth.loadFailed = Math.min(999, this.pluginHealth.loadFailed + 1);
                console.error(`[plugins] failed to load "${plugin.id}"`, error);
                this.events.emit("plugin:error", { plugin, error });
            }
        }
        this.pluginHealth.discovery = "ready";
        return this.plugins.size;
    }

    async load(plugin) {
        if (this.plugins.has(plugin.id)) return this.plugins.get(plugin.id);
        if (!plugin.mainPath) throw new Error("Plugin has no entry point");
        const capability = await window.edex.backend.rpc("plugins.issueCapability", { id: plugin.id });
        if (!capability || !capability.token) throw new Error("Could not obtain plugin capability");
        const session = new PluginSession(this._pluginWsUrl(capability.token));
        const record = {
            plugin,
            session,
            permissions: new Set(Array.isArray(capability.permissions) ? capability.permissions : (plugin.permissions || [])),
            widgets: new Map(),
            commands: new Map(),
            iframe: null,
            frameWindow: null,
            sessionId: null,
            frameHeight: 32,
            lastRect: { left: 0, top: 0, width: 0 },
            modalOpen: false,
            telemetrySubs: new Map(),
            serverStreams: new Map(),
            commandPending: new Map(),
            syncTimer: null,
            destroyed: false
        };
        this.plugins.set(plugin.id, record);
        try {
            await session.ready;
            this._wireSession(record);
            await this._mountSandbox(record);
            record.ready = true;
            this.events.emit("plugin:loaded", plugin);
            return record;
        } catch (error) {
            await this._destroyRecord(record);
            try { await window.edex.backend.rpc("plugins.revokeCapability", { id: plugin.id }); } catch (cleanupError) {}
            throw error;
        }
    }

    async _destroyRecord(record) {
        if (record.destroyed) return;
        record.destroyed = true;
        if (record.syncTimer) clearInterval(record.syncTimer);
        if (record.messageHandler) window.removeEventListener("message", record.messageHandler);
        if (record.iframe) {
            try { record.post({ type: "plugin.destroy" }); } catch (error) {}
            record.iframe.remove();
            record.iframe = null;
        }
        if (record.session) record.session.close();
        this.plugins.delete(record.plugin.id);
    }

    _wireSession(record) {
        record.session.onReconnect = () => this._updateTelemetryTopics(record);
        record.session.onNotification("telemetry.snapshot", params => {
            const data = (params && params.data) || {};
            for (const [subId, sub] of record.telemetrySubs) {
                const subset = {};
                let any = false;
                for (const topic of sub.topics) {
                    if (Object.prototype.hasOwnProperty.call(data, topic)) {
                        subset[topic] = data[topic];
                        any = true;
                    }
                }
                if (any) record.post({ type: "telemetry.event", subId, data: subset });
            }
        });
        const streamEvent = (kind, params) => {
            const serverId = params && params.id;
            const localId = record.serverStreams.get(serverId);
            if (!localId) return;
            if (kind === "end" || kind === "error") record.serverStreams.delete(serverId);
            record.post({
                type: "stream.event",
                streamId: localId,
                kind,
                payload: kind === "chunk" ? params.chunk : params.message
            });
        };
        record.session.onNotification("net.chunk", params => streamEvent("chunk", params));
        record.session.onNotification("net.end", params => streamEvent("end", params));
        record.session.onNotification("net.error", params => streamEvent("error", params));
    }

    _updateTelemetryTopics(record) {
        const topics = new Set();
        for (const sub of record.telemetrySubs.values()) sub.topics.forEach(topic => topics.add(topic));
        record.session.notify("telemetry.setTopics", { topics: Array.from(topics) });
    }

    async _mountSandbox(record) {
        const plugin = record.plugin;
        const iframe = document.createElement("iframe");
        iframe.className = "plugin-sandbox-frame";
        iframe.setAttribute("sandbox", "allow-scripts allow-modals");
        iframe.setAttribute("title", `Plugin sandbox: ${plugin.id}`);
        iframe.src = "plugin-sandbox.html";
        iframe.style.left = "-10000px";
        iframe.style.top = "0px";
        iframe.style.width = "1px";
        iframe.style.height = "1px";
        document.body.appendChild(iframe);
        record.iframe = iframe;

        await new Promise((resolve, reject) => {
            let settled = false;
            const timer = setTimeout(() => {
                if (settled) return;
                settled = true;
                reject(new Error("Plugin sandbox did not load in time"));
            }, 15000);
            iframe.addEventListener("load", () => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve();
            }, { once: true });
            iframe.addEventListener("error", () => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                reject(new Error("Plugin sandbox failed to load"));
            }, { once: true });
        });
        record.frameWindow = iframe.contentWindow;
        record.sessionId = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2));
        record.post = message => {
            try {
                if (record.frameWindow) {
                    record.frameWindow.postMessage({ __edexPluginParent: true, sessionId: record.sessionId, ...message }, "*");
                }
            } catch (error) {}
        };
        let readyResolve, readyReject;
        const ready = new Promise((resolve, reject) => {
            readyResolve = resolve;
            readyReject = reject;
        });
        record._readyResolve = readyResolve;
        record._readyReject = readyReject;
        record.messageHandler = event => {
            if (event.source !== record.frameWindow) return;
            const message = event.data;
            if (!message || message.__edexPluginSandbox !== true || message.sessionId !== record.sessionId) return;
            this._handleSandboxMessage(record, message).catch(error => {
                console.error(`[plugins] sandbox message failed (${plugin.id})`, error);
            });
        };
        window.addEventListener("message", record.messageHandler);

        const timeout = setTimeout(() => {
            record._readyReject(new Error("Plugin did not initialize in time"));
        }, 15000);
        record._readyTimeout = timeout;

        record.post({
            type: "init",
            sessionId: record.sessionId,
            plugin: this._sanitizeManifest(plugin),
            permissions: Array.from(record.permissions),
            appDiagnostics: plugin.id === "ai-assistant" && record.permissions.has("systeminfo"),
            i18n: {
                language: (window.i18n && window.i18n.language) || (window.settings && window.settings.language) || "en",
                dictionaries: (window.i18n && window.i18n.dictionaries) || {}
            },
            theme: this._collectTheme(),
            styles: (plugin.stylePaths || []).map(stylePath => this._fileUrl(stylePath)),
            mainUrl: this._fileUrl(plugin.mainPath)
        });
        try {
            await ready;
        } finally {
            clearTimeout(timeout);
            record._readyResolve = null;
            record._readyReject = null;
        }
        record.syncTimer = setInterval(() => this._syncFrame(record), 500);
    }

    async _handleSandboxMessage(record, message) {
        switch (message.type) {
            case "pluginReady": {
                if (record._readyResolve) record._readyResolve(true);
                return;
            }
            case "pluginError": {
                const error = new Error(String(message.error || "Plugin failed"));
                if (record._readyReject) record._readyReject(error);
                else {
                    this.pluginHealth.runtimeErrors = Math.min(999, this.pluginHealth.runtimeErrors + 1);
                    this.events.emit("plugin:error", { plugin: record.plugin, error });
                }
                return;
            }
            case "api.call": {
                const callId = message.callId;
                try {
                    const result = await this._handleApiCall(record, message.method, message.params || {});
                    record.post({ type: "api.result", callId, ok: true, result });
                } catch (error) {
                    record.post({ type: "api.result", callId, ok: false, error: String(error && error.message || error) });
                }
                return;
            }
            case "widget.register":
                this._registerSandboxWidget(record, message.widget || {});
                return;
            case "command.register":
                this._registerSandboxCommand(record, message.command || {});
                return;
            case "telemetry.subscribe": {
                const topics = Array.isArray(message.topics) ? message.topics.filter(topic => typeof topic === "string") : [];
                record.telemetrySubs.set(message.subId, { topics });
                this._updateTelemetryTopics(record);
                return;
            }
            case "telemetry.unsubscribe": {
                record.telemetrySubs.delete(message.subId);
                this._updateTelemetryTopics(record);
                return;
            }
            case "net.open": {
                const localId = String(message.streamId || "");
                if (!localId) return;
                const serverId = `${record.plugin.id}:${localId}`;
                record.serverStreams.set(serverId, localId);
                record.session.notify("net.streamOpen", { id: serverId, request: message.request });
                return;
            }
            case "net.abort": {
                const localId = String(message.streamId || "");
                const serverId = `${record.plugin.id}:${localId}`;
                record.serverStreams.delete(serverId);
                record.session.notify("net.streamAbort", { id: serverId });
                return;
            }
            case "modal.open": {
                record.modalOpen = true;
                if (record.iframe) record.iframe.classList.add("plugin-sandbox-modal-open");
                record.post({ type: "widget.rect", rect: record.lastRect });
                return;
            }
            case "modal.close": {
                record.modalOpen = false;
                if (record.iframe) record.iframe.classList.remove("plugin-sandbox-modal-open");
                this._syncFrame(record);
                return;
            }
            case "widget.height": {
                const height = Math.max(1, Math.ceil(Number(message.height) || 1));
                record.frameHeight = height;
                for (const widget of record.widgets.values()) {
                    widget.wrapper.style.height = height + "px";
                    widget.wrapper.style.minHeight = height + "px";
                }
                if (!record.modalOpen) this._syncFrame(record);
                return;
            }
            case "shell.openExternal": {
                try {
                    await window.edex.shell.openExternal(String(message.url || ""));
                } catch (error) {}
                return;
            }
            case "clipboard.writeText": {
                try {
                    await window.edex.clipboard.writeText(String(message.text || ""));
                } catch (error) {}
                return;
            }
            case "keyboard": {
                if (window.keyboard) {
                    if (message.action === "detach" && typeof window.keyboard.detach === "function") window.keyboard.detach();
                    if (message.action === "attach" && typeof window.keyboard.attach === "function") window.keyboard.attach();
                }
                return;
            }
            case "focusTerminal": {
                const term = window.term && window.term[window.currentTerm];
                if (term && term.term && typeof term.term.focus === "function") term.term.focus();
                return;
            }
            case "command.result": {
                const pending = record.commandPending.get(message.requestId);
                if (!pending) return;
                record.commandPending.delete(message.requestId);
                if (message.ok) pending.resolve(message.result);
                else pending.reject(new Error(message.error || "Plugin command failed"));
                return;
            }
            default:
                return;
        }
    }

    async _handleApiCall(record, method, params) {
        const plugin = record.plugin;
        const session = record.session;
        const has = permission => record.permissions.has(permission);
        switch (method) {
            case "settings.get":
                return session.rpc("plugins.getSettings", { id: plugin.id });
            case "settings.set":
                return session.rpc("plugins.setSettings", { id: plugin.id, data: params.data });
            case "data.get":
                if (!has("settings")) throw new Error("Missing settings permission");
                return session.rpc("plugins.getData", { id: plugin.id });
            case "data.set":
                if (!has("settings")) throw new Error("Missing settings permission");
                return session.rpc("plugins.setData", { id: plugin.id, data: params.data });
            case "secrets.get":
                if (!has("secrets")) throw new Error("Missing secrets permission");
                return session.rpc("secrets.get", { scope: plugin.id, key: params.key });
            case "secrets.set":
                if (!has("secrets")) throw new Error("Missing secrets permission");
                return session.rpc("secrets.set", { scope: plugin.id, key: params.key, value: params.value });
            case "secrets.delete":
                if (!has("secrets")) throw new Error("Missing secrets permission");
                return session.rpc("secrets.delete", { scope: plugin.id, key: params.key });
            case "telemetry.snapshot":
                if (!has("systeminfo")) throw new Error("Missing systeminfo permission");
                return session.rpc("telemetry.snapshot", { topics: params.topics });
            case "diagnostics.recentAlerts": {
                if (plugin.id !== "ai-assistant" || !has("systeminfo")) throw new Error("Missing diagnostics capability");
                const hud = document.documentElement.classList.contains("eva-mode") ? window.mods?.evaHud : null;
                return window.EDEX_APP_DIAGNOSTICS.alerts(hud?.model, params.metric, Date.now());
            }
            case "diagnostics.appHealth":
                if (plugin.id !== "ai-assistant" || !has("systeminfo")) throw new Error("Missing diagnostics capability");
                return window.EDEX_APP_DIAGNOSTICS.health({
                    connected: window.edex.backend.isOpen(), received: window.edex.telemetry.freshness(),
                    performanceMode: window.settings?.performanceMode === true,
                    pluginStatus: { ...this.pluginHealth, loaded: [...this.plugins.values()].filter(item => item.ready).length }, now: Date.now()
                });
            case "system.info":
                if (!has("systeminfo")) throw new Error("Missing systeminfo permission");
                return session.rpc("system.info");
            case "gpu.info":
                if (!has("gpu")) throw new Error("Missing gpu permission");
                return session.rpc("gpu.info");
            case "netstat.externalIP":
                if (!has("network")) throw new Error("Missing network permission");
                return session.rpc("netstat.externalIP", { localAddress: params.localAddress || null });
            case "netstat.ping":
                if (!has("network")) throw new Error("Missing network permission");
                return session.rpc("netstat.ping", { addr: params.addr, port: params.port || 80, localAddress: params.localAddress || null });
            case "net.fetch":
                if (!has("network")) throw new Error("Missing network permission");
                return session.rpc("net.fetch", { request: params.request });
            case "fs.readFile":
                if (!has("fs:read")) throw new Error("Missing fs:read permission");
                return session.rpc("fs.readFile", { path: params.path });
            case "fs.readdir":
                if (!has("fs:read")) throw new Error("Missing fs:read permission");
                return session.rpc("fs.readdir", { path: params.path });
            case "fs.stat":
                if (!has("fs:read")) throw new Error("Missing fs:read permission");
                return session.rpc("fs.stat", { path: params.path });
            case "fs.lstat":
                if (!has("fs:read")) throw new Error("Missing fs:read permission");
                return session.rpc("fs.lstat", { path: params.path });
            case "fs.writeFile":
                if (!has("fs:write")) throw new Error("Missing fs:write permission");
                return session.rpc("fs.writeFile", { path: params.path, data: params.data });
            case "terminal.write": {
                if (!has("terminal:write")) throw new Error("Missing terminal:write permission");
                const term = window.term && window.term[window.currentTerm];
                if (term && typeof term.write === "function") term.write(String(params.text || ""));
                return true;
            }
            case "terminal.run": {
                if (!has("terminal:write")) throw new Error("Missing terminal:write permission");
                const term = window.term && window.term[window.currentTerm];
                if (term && typeof term.writelr === "function") term.writelr(String(params.command || ""));
                return true;
            }
            default:
                throw new Error("Unknown plugin API method: " + method);
        }
    }

    _registerSandboxWidget(record, meta) {
        const plugin = record.plugin;
        if (!meta || !meta.id) throw new Error("Invalid widget metadata");
        const widgetId = `plugin.${plugin.id}.${meta.id}`;
        const slot = meta.slot === "left" ? "left" : "right";
        this.registry.register({
            id: widgetId,
            name: meta.name || meta.id,
            slot,
            order: Number.isFinite(meta.order) ? meta.order : 1000,
            pluginId: plugin.id,
            factory: ({ containerId }) => {
                const container = document.getElementById(containerId);
                if (!container) throw new Error("Widget container is not available");
                const wrapper = document.createElement("div");
                wrapper.className = "edex-plugin-widget";
                wrapper.dataset.plugin = plugin.id;
                wrapper.dataset.widget = meta.id;
                wrapper.style.height = record.frameHeight + "px";
                wrapper.style.minHeight = record.frameHeight + "px";
                container.appendChild(wrapper);
                record.widgets.set(meta.id, { wrapper });
                if (record.iframe) record.iframe.classList.add("plugin-sandbox-ready");
                setTimeout(() => {
                    record.post({ type: "widget.mount", widgetId: meta.id });
                    this._syncFrame(record);
                }, 0);
                return {
                    destroy: () => {
                        record.post({ type: "widget.destroy", widgetId: meta.id });
                        wrapper.remove();
                        record.widgets.delete(meta.id);
                        this._syncFrame(record);
                    }
                };
            }
        });
        const instance = this.registry.mount(widgetId, this.context);
        this.events.emit("plugin:widget", { plugin, widgetId, instance });
        return instance;
    }

    _registerSandboxCommand(record, meta) {
        const plugin = record.plugin;
        if (!meta || !meta.id) throw new Error("Invalid command metadata");
        const id = `${plugin.id}.${meta.id}`;
        this.commands.set(id, {
            id,
            pluginId: plugin.id,
            name: meta.name || meta.id,
            run: () => new Promise((resolve, reject) => {
                const requestId = "cmd-" + (++this._commandSeq);
                const timer = setTimeout(() => {
                    if (record.commandPending.delete(requestId)) reject(new Error("Plugin command timed out"));
                }, 15000);
                record.commandPending.set(requestId, {
                    resolve: value => { clearTimeout(timer); resolve(value); },
                    reject: error => { clearTimeout(timer); reject(error); }
                });
                // This is a core command-palette action, not an iframe RPC.
                // Never offer shell-buffer or selection reads to model tools.
                let context;
                if (id === "ai-assistant.explain-selection") {
                    const xterm = window.term?.[window.currentTerm]?.term;
                    context = window.EDEX_APP_DIAGNOSTICS.selectedText(xterm?.getSelection?.());
                }
                record.post({ type: "command.run", commandId: meta.id, requestId, context });
            })
        });
        window.edexCommands = this.commands;
        this.events.emit("command:registered", { id, pluginId: plugin.id });
        return id;
    }

    _syncFrame(record) {
        if (!record || !record.iframe || !record.frameWindow || record.modalOpen) return;
        const widget = record.widgets.values().next().value;
        if (!widget) return;
        const rect = widget.wrapper.getBoundingClientRect();
        if (!rect.width && !rect.height) return;
        const left = Math.max(0, Math.round(rect.left));
        const top = Math.max(0, Math.round(rect.top));
        const width = Math.max(1, Math.round(rect.width));
        record.lastRect = { left, top, width };
        record.iframe.style.left = left + "px";
        record.iframe.style.top = top + "px";
        record.iframe.style.width = width + "px";
        record.iframe.style.height = Math.max(1, record.frameHeight) + "px";
        record.post({ type: "widget.rect", rect: record.lastRect });
    }
}

window.PluginHost = PluginHost;
