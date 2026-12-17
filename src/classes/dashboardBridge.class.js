// Main window only. Child WebViews never get the daemon URL or domain client.
(function () {
    const bridge = () => window.edex.dashboard;
    const topicNames = ["cpu", "mem", "disks", "gpu", "thermals", "battery"];
    let stop = null, pending = {}, timer = null, publishing = false;
    let securityAt = 0, hardwareAt = 0, started = false, previousPlugins = null;

    const first = (items, cap) => Array.isArray(items) ? items.slice(0, cap) : [];
    const size = value => typeof value === "number" && Number.isFinite(value) ? value : null;
    const brief = value => typeof value === "string" ? value.slice(0, 100) : null;
    const report = async (channel, data) => {
        try { await bridge().publish(channel, data); }
        catch (error) { console.warn("[dashboard]", channel, error); }
    };

    function takeSample(data) {
        const at = Date.now();
        const bool = value => typeof value === "boolean" ? value : null;
        const record = (topic, value) => {
            pending[topic] = { at, value };
        };
        if (Object.hasOwn(data, "cpu")) {
            const cpu = data.cpu || {};
            record("cpu", {
                load: size(cpu.load), speed: size(cpu.speedGhz), cores: size(cpu.cores),
                processes: size(cpu.processCount), threads: size(cpu.threadCount),
                loads: first(cpu.cpus, 256).map(c => size(c.load))
            });
        }
        if (Object.hasOwn(data, "mem")) record("mem", Object.fromEntries(
            ["total", "used", "available", "swaptotal", "swapused"].map(key => [key, size(data.mem?.[key])])));
        if (Object.hasOwn(data, "gpu")) record("gpu", first(data.gpu?.gpus, 32).map(gpu => ({
            name: brief(gpu.name), vendor: brief(gpu.vendor), source: brief(gpu.source),
            utilization: size(gpu.utilization), memoryUsed: size(gpu.memoryUsed), memoryTotal: size(gpu.memoryTotal),
            temperature: size(gpu.temperature), hotspot: size(gpu.hotspot), graphicsClock: size(gpu.graphicsClock),
            memoryClock: size(gpu.memoryClock), fanPercent: size(gpu.fanPercent), powerWatts: size(gpu.powerWatts)
        })));
        if (Object.hasOwn(data, "disks")) record("disks", first(data.disks?.fsSize, 64).map(d => ({
            fs: brief(d.fs), mount: brief(d.mount), size: size(d.size), used: size(d.used),
            readPerSec: size(d.readPerSec), writePerSec: size(d.writePerSec)
        })));
        if (Object.hasOwn(data, "thermals")) {
            record("thermals", {
                cpuTemp: size(data.thermals?.cpu?.max),
                components: first(data.thermals?.components, 64).map(c => ({ label: brief(c.label), temperature: size(c.temperature) }))
            });
        }
        if (Object.hasOwn(data, "battery")) {
            const b = data.battery || {};
            record("battery", { hasBattery: bool(b.hasBattery), percent: size(b.percent),
                isCharging: bool(b.isCharging), acOnline: bool(b.acConnected) });
        }
        pending.performanceMode = window.settings?.performanceMode === true;
        if (!timer) timer = setTimeout(flush, 150);
    }
    async function flush() {
        timer = null;
        if (!stop || publishing) return;
        const data = pending;
        pending = {};
        publishing = true;
        await report("hardware", data);
        publishing = false;
        if (stop && Object.keys(pending).length && !timer) timer = setTimeout(flush, 150);
    }
    async function inventory() {
        try {
            const [sys, extra] = await Promise.all([window.edex.system.info(), window.edex.backend.rpc("hardware.inventory").catch(() => null)]);
            if (!stop) return;
            await report("hardware", {
                cpuName: brief(sys.cpu?.brand), physicalCores: size(sys.cpu?.physicalCores),
                inventory: extra && {
                    memory: first(extra.memory, 64).map(m => ({ name: brief(m.name), capacity: size(m.capacity), speed: size(m.speed), type: size(m.type) })),
                    disks: first(extra.disks, 64).map(d => ({ name: brief(d.name), model: brief(d.model),
                        media: brief(d.media), size: size(d.size), health: brief(d.health),
                        temperature: size(d.temperature), wear: size(d.wear) })),
                    fans: first(extra.fans, 32).map(f => ({ name: brief(f.name), rpm: size(f.rpm) })),
                    state: brief(extra.state)
                }
            });
        } catch { /* Keep live samples independent of static inventory. */ }
    }
    async function securityOverview() {
        let plugins = null;
        try {
            const raw = await window.edex.plugins.list();
            if (Array.isArray(raw)) plugins = first(raw, 100).map(plugin => ({
                id: brief(plugin.id), name: brief(plugin.name), enabled: plugin.enabled === true,
                permissions: first(plugin.permissions, 32).filter(p => typeof p === "string").map(brief)
            }));
        } catch { /* Show an unavailable list, never an empty/healthy list on failure. */ }
        if (plugins) {
            const fingerprint = new Map(plugins.filter(p => p.id).map(p => [p.id, [...p.permissions].sort().join(",")]));
            if (previousPlugins) {
                if ([...previousPlugins.keys()].some(id => !fingerprint.has(id))) bridge().record("plugin_removed");
                if ([...fingerprint].some(([id, perms]) => previousPlugins.has(id) && previousPlugins.get(id) !== perms)) {
                    bridge().record("plugin_permissions_changed");
                }
            }
            previousPlugins = fingerprint;
        }
        const cfg = window.settings;
        const privacy = {
            externalIp: cfg.externalIPLookup === true, updates: cfg.checkUpdates === true,
            localProviderExceptions: typeof cfg.localNetworkAllowlist === "string"
                ? cfg.localNetworkAllowlist.split(",").filter(value => value.trim()).length
                : Array.isArray(cfg.localNetworkAllowlist) ? cfg.localNetworkAllowlist.length : 0
        };
        await report("security", { plugins, privacy, at: Date.now() });
    }

    async function sync() {
        try {
            const open = await bridge().presence();
            if (open.hardware) {
                if (!stop) {
                    stop = window.edex.telemetry.subscribe(topicNames, takeSample);
                    hardwareAt = 0;
                }
                if (Date.now() - hardwareAt >= 300_000) {
                    hardwareAt = Date.now();
                    inventory();
                }
            } else if (stop) {
                stop();
                stop = null;
                pending = {};
                clearTimeout(timer);
                timer = null;
            }
            if (open.security && Date.now() - securityAt >= 30_000) {
                securityAt = Date.now();
                securityOverview();
            }
        } catch { /* The main terminal must remain usable without a dashboard. */ }
        finally { setTimeout(sync, 2000); }
    }

    window.dashboardBridge = {
        start() {
            if (started || !bridge()) return;
            started = true;
            sync();
        },
        async open(panel) {
            if (!bridge()) return;
            try {
                await bridge().open(panel);
                if (panel === "security") {
                    securityAt = Date.now();
                    securityOverview();
                }
            } catch (error) {
                new Modal({ type: "warning", title: window.t("dashboard.openError", "Could not open dashboard"),
                    message: window._escapeHtml(String(error)) });
            }
        },
        theme(theme) {
            if (!bridge() || !window.color) return;
            const hex = (value, fallback) => {
                if (typeof value !== "string" || !value) return fallback;
                try { return window.color(value).hex(); } catch { return fallback; }
            };
            const rgb = window.color.rgb(theme.r, theme.g, theme.b).hex();
            report("theme", {
                accent: hex(theme.evaTokens?.accent, rgb),
                surface: hex(theme.uiColors?.panel || theme.evaTokens?.surface || theme.colors.light_black, "#0b1118"),
                background: hex(theme.uiColors?.background || theme.evaTokens?.bg || theme.terminal.background, "#080d13"),
                text: hex(theme.uiColors?.text || theme.evaTokens?.ink || theme.terminal.foreground, "#e1ecf3"),
                chart: hex(theme.uiColors?.chart, rgb),
                language: window.settings.language === "ru" ? "ru" : "en"
            });
        }
    };
})();
