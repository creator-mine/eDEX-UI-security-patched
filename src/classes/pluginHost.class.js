// Loads installed plugins and exposes the plugin API.
class PluginHost {
    constructor({ registry, events, context }) {
        this.registry = registry;
        this.events = events;
        this.context = context || {};
        this.plugins = new Map();
        this.commands = new Map();
        this._styles = new Map();
        this._installBootHook();
    }

    _installBootHook() {
        if (window.registerEdexPlugin) return;
        window.__edexPluginFactories = {};
        window.registerEdexPlugin = factory => {
            const id = window.__edexPluginLoadingId;
            if (!id) throw new Error("registerEdexPlugin() called outside of plugin loading");
            window.__edexPluginFactories[id] = factory;
        };
    }

    _fileUrl(filePath) {
        // Tauri/WebView2 has no file:// access; plugin files live under the
        // user-data plugins directory served by the scoped asset protocol.
        if (window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.convertFileSrc === "function") {
            return window.__TAURI__.core.convertFileSrc(String(filePath), "asset");
        }
        return "file:///" + String(filePath).replace(/\\/g, "/");
    }

    _injectStyles(plugin) {
        const links = [];
        (plugin.stylePaths || []).forEach(stylePath => {
            const link = document.createElement("link");
            link.rel = "stylesheet";
            link.href = this._fileUrl(stylePath);
            link.dataset.plugin = plugin.id;
            document.head.appendChild(link);
            links.push(link);
        });
        this._styles.set(plugin.id, links);
    }

    async loadAll() {
        let plugins = [];
        try {
            plugins = await window.edex.plugins.list();
        } catch (error) {
            console.error("[plugins] failed to list plugins", error);
            return 0;
        }

        for (const plugin of plugins) {
            if (!plugin.enabled || plugin.invalid) continue;
            try {
                await this.load(plugin);
            } catch (error) {
                console.error(`[plugins] failed to load "${plugin.id}"`, error);
                this.events.emit("plugin:error", { plugin, error });
            }
        }

        return this.plugins.size;
    }

    async load(plugin) {
        if (this.plugins.has(plugin.id)) return this.plugins.get(plugin.id);
        if (!plugin.mainPath) throw new Error("Plugin has no entry point");

        this._injectStyles(plugin);

        const api = this.createApi(plugin);
        const script = document.createElement("script");
        script.src = this._fileUrl(plugin.mainPath);
        script.dataset.plugin = plugin.id;

        const loaded = new Promise((resolve, reject) => {
            script.onload = resolve;
            script.onerror = () => reject(new Error(`Failed to load ${plugin.mainPath}`));
        });

        window.__edexPluginLoadingId = plugin.id;
        document.head.appendChild(script);

        try {
            await loaded;
        } finally {
            window.__edexPluginLoadingId = null;
        }

        const factory = window.__edexPluginFactories[plugin.id];
        if (typeof factory !== "function") {
            throw new Error("Plugin did not call registerEdexPlugin()");
        }

        await factory(api);
        const record = { plugin, api };
        this.plugins.set(plugin.id, record);
        this.events.emit("plugin:loaded", plugin);
        return record;
    }

    createApi(plugin) {
        const permissions = new Set(plugin.permissions || []);

        return {
            id: plugin.id,
            manifest: plugin,
            permissions: [...permissions],
            log: (...args) => console.log(`[plugin:${plugin.id}]`, ...args),
            on: (event, callback) => this.events.on(event, callback),
            emit: (event, ...args) => this.events.emit(`plugin:${plugin.id}:${event}`, ...args),
            registerWidget: definition => this.registerWidget(plugin, definition),
            registerCommand: definition => this.registerCommand(plugin, definition),
            getSettings: () => window.edex.plugins.getSettings(plugin.id),
            setSettings: data => window.edex.plugins.setSettings(plugin.id, data),
            // Domain API 3.0: plugins no longer poll systeminformation directly.
            // They subscribe to telemetry topics and fetch static system info.
            telemetry: permissions.has("systeminfo") ? {
                snapshot: topics => window.edex.telemetry.snapshot(topics),
                subscribe: (topics, callback) => window.edex.telemetry.subscribe(topics, callback)
            } : undefined,
            system: permissions.has("systeminfo") ? {
                info: () => window.edex.system.info()
            } : undefined,
            netstat: permissions.has("network") ? window.edex.netstat : undefined,
            net: permissions.has("network") ? {
                fetch: request => window.edex.net.fetch(request),
                stream: (request, handlers) => window.edex.net.stream(request, handlers),
                abort: id => window.edex.net.abort(id)
            } : undefined,
            secrets: permissions.has("secrets") ? {
                get: key => window.edex.secrets.get(plugin.id, key),
                set: (key, value) => window.edex.secrets.set(plugin.id, key, value),
                delete: key => window.edex.secrets.delete(plugin.id, key)
            } : undefined,
            data: permissions.has("settings") ? {
                get: () => window.edex.plugins.getData(plugin.id),
                set: data => window.edex.plugins.setData(plugin.id, data)
            } : undefined,
            gpu: permissions.has("gpu") ? window.edex.gpu : undefined,
            terminal: permissions.has("terminal:write") ? {
                write: text => {
                    const term = window.term && window.term[window.currentTerm];
                    if (term) term.write(text);
                },
                run: command => {
                    const term = window.term && window.term[window.currentTerm];
                    if (term) term.writelr(command);
                }
            } : undefined,
            fs: permissions.has("fs:read") ? {
                readFile: (...args) => window.edex.fs.readFile(...args),
                readdir: (...args) => window.edex.fs.readdir(...args),
                stat: (...args) => window.edex.fs.stat(...args),
                writeFile: permissions.has("fs:write")
                    ? (...args) => window.edex.fs.writeFile(...args)
                    : undefined
            } : undefined
        };
    }

    registerWidget(plugin, definition) {
        if (!definition || !definition.id || typeof definition.render !== "function") {
            throw new Error("Invalid widget definition");
        }

        const widgetId = `plugin.${plugin.id}.${definition.id}`;
        const slot = definition.slot === "left" ? "left" : "right";

        this.registry.register({
            id: widgetId,
            name: definition.name || definition.id,
            slot,
            order: definition.order === undefined ? 1000 : definition.order,
            pluginId: plugin.id,
            factory: ({ containerId }) => {
                const container = document.getElementById(containerId);
                if (!container) throw new Error("Widget container is not available");

                const wrapper = document.createElement("div");
                wrapper.className = "edex-plugin-widget";
                wrapper.dataset.plugin = plugin.id;
                wrapper.dataset.widget = definition.id;
                container.appendChild(wrapper);

                let instance = null;
                try {
                    instance = definition.render(wrapper, this.createApi(plugin));
                } catch (error) {
                    console.error(`[plugin:${plugin.id}] widget "${definition.id}" failed`, error);
                    wrapper.innerHTML = `<div class="edex-plugin-error">Plugin widget error: ${window._escapeHtml(String(error))}</div>`;
                }

                return {
                    destroy: () => {
                        try {
                            if (instance && typeof instance.destroy === "function") instance.destroy();
                        } catch (error) {
                            console.error(`[plugin:${plugin.id}] widget cleanup failed`, error);
                        }
                        wrapper.remove();
                    }
                };
            }
        });

        const instance = this.registry.mount(widgetId, this.context);
        this.events.emit("plugin:widget", { plugin, widgetId, instance });
        return instance;
    }

    registerCommand(plugin, definition) {
        if (!definition || !definition.id || typeof definition.run !== "function") {
            throw new Error("Invalid command definition");
        }

        const id = `${plugin.id}.${definition.id}`;
        this.commands.set(id, {
            ...definition,
            id,
            pluginId: plugin.id
        });
        window.edexCommands = this.commands;
        this.events.emit("command:registered", { id, pluginId: plugin.id });
        return id;
    }
}

window.PluginHost = PluginHost;
