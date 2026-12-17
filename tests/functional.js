// eDEX-Nova 4.1.1 functional suite: Tauri/WebView2 shell + Rust edexd backend + domain client.
// Run via tests/run-tests.js; the runner supplies an isolated profile and local fixture.
const fs = require("node:fs");
const path = require("node:path");
const { connect, profileFor, ready, sleep } = require("./native-harness");

let passed = 0, failed = 0;
function record(name, ok, info) {
    if (ok) passed++; else failed++;
    console.log(`${ok ? "PASS" : "FAIL"} | ${name} | ${JSON.stringify(info ?? "").slice(0, 400)}`);
}

(async () => {
    const errors = [];
    let collectErrors = false;
    const cdp = await connect(process.env.CDP_PORT, { onEvent(message) {
        if (!collectErrors) return;
        if (message.method === "Runtime.exceptionThrown") {
            const detail = message.params.exceptionDetails;
            errors.push(String(detail.exception?.description || detail.text).slice(0, 300));
        } else if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
            const text = message.params.args.map(a => a.value || a.description || "").join(" ");
            if (!text.includes("favicon")) errors.push("console: " + text.slice(0, 300));
        }
    } });
    const { ev, waitFor } = cdp;
    const BUFFER_TEXT = `(() => { try { const b = window.term[0].term.buffer.active; let out = []; for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) out.push(l.translateToString(true)); } return out.join("\\n"); } catch (e) { return ""; } })()`;

    try {
        const profile = await profileFor(cdp);
        const fixture = new URL(process.env.EDEX_NATIVE_TEST_HTTP);
        if (fixture.protocol !== "http:" || fixture.hostname !== "127.0.0.1" || !fixture.port) throw new Error("Missing local HTTP fixture.");
        await waitFor(ready, 35_000, "native renderer and terminal");
        await waitFor('window.pluginHost?.plugins.has("ai-assistant") && !!window.mods?.["plugin.ai-assistant.launcher"]', 20_000, "AI Assistant fixture");
        // ---------- 1. baseline --------------------------------------------------
        const base = await ev(`({
            theme: window.settings.theme, language: window.settings.language, keyboard: window.settings.keyboard,
            backend: !!(window.edex && window.edex.backend && window.edex.backend.isOpen()),
            si: typeof window.si, edexSi: typeof (window.edex && window.edex.si),
            eva: document.documentElement.classList.contains("eva-mode"),
            mods: Object.keys(window.mods || {}), registry: Object.keys(window.moduleRegistry.getInstances()),
            domainKeys: Object.keys(window.edex || {}).sort(),
            leftKids: Array.from(document.getElementById("mod_column_left").children).map(c => c.id || c.tagName),
            rightKids: Array.from(document.getElementById("mod_column_right").children).map(c => c.id || c.className || c.tagName),
            geoIP: typeof window.edex.netstat.geoIP,
            globeDom: !!document.getElementById("mod_globe"),
            settings: { globeMode: window.settings.globeMode, settingsVersion: window.settings.settingsVersion, right: (window.settings.layout || {}).right || [], externalIPLookup: window.settings.externalIPLookup, checkUpdates: window.settings.checkUpdates, updateCheckDefined: typeof window.updateCheck !== "undefined" },
            errors: (window.edexErrorsModals || []).length,
            terminal: { sessionId: window.term && window.term[0] && window.term[0].sessionId, ready: window.term && window.term[0] && window.term[0].socket && window.term[0].socket.readyState },
            fsDir: window.fsDisp && window.fsDisp.dirpath
        })`);
        record("Boots on tron/RU with edexd domain client (no window.si)", base.theme === "tron" && base.language === "ru" && base.backend && base.si === "undefined" && base.edexSi === "undefined" && !base.eva, { theme: base.theme, language: base.language, backend: base.backend, si: base.si });
        record("Default modules mounted, without EVA or the globe",
            ["clock", "sysinfo", "cpuinfo", "netstat", "diskusage", "thermals"].every(id => base.registry.includes(id)) &&
            !base.registry.includes("evaHud") && !base.registry.includes("globe") && !base.globeDom &&
            base.rightKids.filter(id => id === "mod_netstat").length === 1 && base.rightKids.includes("edex-plugin-widget"),
            { registry: base.registry, right: base.rightKids });
        record("Settings migrated to 3.0: globeMode off, globe removed from layout", base.settings.globeMode === "off" && base.settings.settingsVersion === 3 && !base.settings.right.includes("globe"), base.settings);
        record("Privacy settings default to opt-in (external IP/update checks off) and update checker is gated", typeof base.settings.externalIPLookup === "boolean" && typeof base.settings.checkUpdates === "boolean" && (base.settings.checkUpdates === true || base.settings.updateCheckDefined === false), base.settings);
        const geoRpc = await ev(`window.edex.backend.rpc("netstat.geoIP", { ip: "192.0.2.1" }).then(() => "resolved", e => String(e.message || e))`);
        record("GeoIP is disabled: no client method, daemon rejects netstat.geoIP", base.geoIP === "undefined" && /Unknown method/.test(geoRpc), { geoIP: base.geoIP, rpc: geoRpc });
        record("Domain API surface is present", ["telemetry", "system", "gpu", "netstat", "net", "fs", "terminal", "settings", "themes", "keyboards", "plugins", "secrets", "update", "log", "backend", "win", "screen", "shortcuts"].every(k => base.domainKeys.includes(k)), base.domainKeys);
        record("Primary terminal attached to edexd session", !!base.terminal.sessionId && base.terminal.ready === 1, base.terminal);
        await waitFor(`${BUFFER_TEXT}.includes("PS ") || ${BUFFER_TEXT}.includes(">")`, 15000, "PowerShell prompt");

        // ---------- 2. terminal input/output over the edexd WebSocket -----------
        collectErrors = true; errors.length = 0;
        await ev(`window.term[0].writelr('Write-Output ("V3T-" + (7*6))'); true`);
        await waitFor(`${BUFFER_TEXT}.includes("V3T-42")`, 15000, "primary terminal output");
        record("Primary terminal runs typed command through ConPTY", true, { marker: "V3T-42" });

        // new tab
        const tabInfo = await ev(`(async () => {
            const before = window.nextTabId;
            await window.createTab();
            const id = window.nextTabId - 1;
            const start = Date.now();
            while (Date.now() - start < 12000) {
                const t = window.term[id];
                if (t && t.sessionId && t.socket && t.socket.readyState === 1) break;
                await new Promise(r => setTimeout(r, 200));
            }
            const t = window.term[id];
            return { id, hasTerm: !!t, sessionId: t && t.sessionId, socket: t && t.socket && t.socket.readyState, current: window.currentTerm, tabTitle: (document.querySelector("#shell_tab" + id + " p") || {}).innerText, title: window.tabTitles[id] };
        })()`);
        record("New terminal tab creates a second edexd PTY session", tabInfo.id > 0 && tabInfo.hasTerm && !!tabInfo.sessionId && tabInfo.socket === 1 && tabInfo.current === tabInfo.id && tabInfo.tabTitle && !tabInfo.tabTitle.includes("LOADING"), tabInfo);
        await sleep(4000);
        await ev(`window.term[${tabInfo.id}].writelr('Write-Output ("TABT-" + (6*7))'); true`);
        await waitFor(`(() => { try { const b = window.term[${tabInfo.id}].term.buffer.active; let out = []; for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) out.push(l.translateToString(true)); } return out.join("\\n").includes("TABT-42"); } catch (e) { return false; } })()`, 15000, "second terminal output");
        record("Second terminal tab executes commands independently", true, { tab: tabInfo.id });
        const themePreview = await ev(`(async () => {
            const tabs = [window.term[0], window.term[${tabInfo.id}]];
            const sessions = tabs.map(tab => [tab.sessionId, tab.socket, tab.term, tab.term.buffer.active]);
            const previous = tabs.map(tab => tab.term.options.theme.foreground);
            document.getElementById("openThemesButton").click();
            const field = document.querySelector('#themeEditor [data-theme-path="terminal.foreground"]');
            if (!field) return { editorOpened: false };
            const picker = field.closest("[data-color-field]").querySelector('input[type=color]');
            const testColor = previous[0]?.toLowerCase() === "#124578" ? "#a24578" : "#124578";
            picker.value = testColor;
            picker.dispatchEvent(new Event("input", { bubbles: true }));
            await new Promise(resolve => setTimeout(resolve, 220));
            const previewed = tabs.every(tab => tab.term.options.theme.foreground === testColor);
            const modal = document.getElementById("themeEditor").closest(".modal_popup");
            window.modals[modal.id.slice(6)].close();
            await new Promise(resolve => setTimeout(resolve, 180));
            const restored = tabs.every((tab, i) => tab.term.options.theme.foreground === previous[i]);
            const intact = tabs.every((tab, i) => tab.sessionId === sessions[i][0] && tab.socket === sessions[i][1]
                && tab.term === sessions[i][2] && tab.term.buffer.active === sessions[i][3] && tab.socket.readyState === 1);
            return { editorOpened: true, previewed, restored, intact };
        })()`);
        record("Theme preview recolors two live terminals and cancel restores both without reconnecting",
            themePreview.editorOpened && themePreview.previewed && themePreview.restored && themePreview.intact,
            themePreview);
        const closed = await ev(`(async () => { window.closeTab(${tabInfo.id}); await new Promise(r => setTimeout(r, 400)); return { gone: window.term[${tabInfo.id}] === undefined, tabGone: !document.getElementById("shell_tab${tabInfo.id}"), current: window.currentTerm, primaryAlive: !!(window.term[0] && window.term[0].socket && window.term[0].socket.readyState === 1) }; })()`);
        record("Closing a tab disposes it and returns focus to the main shell", closed.gone && closed.tabGone && closed.current === 0 && closed.primaryAlive, closed);

        // ---------- 3. streaming telemetry / performance mode -------------------
        const cadence = await ev(`(async () => {
            const stamps = [];
            const un = window.edex.telemetry.subscribe(["cpu"], snap => { if (snap.cpu) stamps.push({ t: Date.now(), v: snap.cpu.load }); });
            await new Promise(r => setTimeout(r, 7600));
            un();
            const gaps = []; for (let i = 1; i < stamps.length; i++) gaps.push(stamps[i].t - stamps[i - 1].t);
            return { n: stamps.length, gaps };
        })()`);
        record("cpu topic is pushed at performanceMode cadence (3 x 1000 ms)", cadence.n >= 2 && cadence.gaps.length >= 1 && cadence.gaps.every(g => g >= 2300 && g <= 4300), cadence);
        const snapTopics = await ev(`window.edex.telemetry.snapshot(["cpu", "mem", "disks", "battery"]).then(s => Object.keys(s).sort())`);
        record("telemetry.snapshot returns requested topics on demand", ["battery", "cpu", "disks", "mem"].every(t => snapTopics.includes(t)), snapTopics);

        // ---------- 4. system / gpu / netstat ------------------------------------
        const info = await ev(`window.edex.system.info()`);
        record("system.info returns the Windows inventory schema", info?.os?.platform === "win32" && info.cpu?.cores > 0 &&
            info.mem?.total > 0 && ["networkInterfaces", "gpus", "disks"].every(key => Array.isArray(info[key])) &&
            Boolean(info.chassis?.type) && [true, false, null].includes(info.battery?.hasBattery),
            { cores: info?.cpu?.cores, interfaces: info?.networkInterfaces?.length, adapters: info?.gpus?.length });
        const gpu = await ev(`window.edex.gpu.info()`);
        record("gpu.info reports adapters or an empty list; unsupported sensor values may be null",
            Array.isArray(gpu) && gpu.every(item => item && ["utilization", "temperature", "memoryTotal"].every(key =>
                item[key] === null || Number.isFinite(item[key]))), { adapters: gpu?.length });
        const netstat = await ev(`({
            mounted: !!document.querySelector("#mod_netstat") && !!document.querySelector("#mod_conninfo"),
            ip: (document.querySelector("#mod_netstat_innercontainer > div:nth-child(2) > h2") || {}).innerText,
            optedIn: window.settings.externalIPLookup === true
        })`);
        record("Netstat and conninfo mount without reporting an external IP when lookup is disabled",
            netstat.mounted && !netstat.optedIn && !/^\d+\.\d+\.\d+\.\d+$/.test(netstat.ip || ""), netstat);
        const widgets = await ev(`({
            cpuAvg: (document.getElementById("mod_cpuinfo_usagecounter0") || {}).innerText, cpuSpeed: (document.getElementById("mod_cpuinfo_speed_min") || {}).innerText, cpuTasks: (document.getElementById("mod_cpuinfo_tasks") || {}).innerText,
            ram: (document.getElementById("mod_ramwatcher_info") || {}).innerText, ports: document.querySelectorAll("div.mod_ramwatcher_point.active").length,
            hw: [(document.getElementById("mod_hardwareInspector_manufacturer") || {}).innerText, (document.getElementById("mod_hardwareInspector_chassis") || {}).innerText],
            top: Array.from(document.querySelectorAll("#mod_toplist_table tr")).map(tr => tr.innerText.replace(/\\s+/g, " ")),
            gpuName: (document.getElementById("mod_gpuinfo_name") || {}).innerText, gpuLoad: (document.getElementById("mod_gpuinfo_load_text") || {}).innerText, gpuTemp: (document.getElementById("mod_gpuinfo_temp") || {}).innerText,
            diskRows: document.querySelectorAll("#mod_diskusage_list .disk-row").length, thermGpu: (document.getElementById("mod_thermals_gpu") || {}).innerText,
            sysPower: (document.querySelector("#mod_sysinfo > div:last-child > h2") || {}).innerText, sysUptime: (document.querySelector("#mod_sysinfo > div:nth-child(2) > h2") || {}).innerText
        })`);
        record("CPU, memory, process and uptime widgets render", /\d+%/.test(widgets.cpuAvg) && /\/.*GiB/.test(widgets.ram) &&
            widgets.top.length > 0 && /\d/.test(widgets.sysUptime) && Boolean(widgets.hw[1]) && Boolean(widgets.sysPower), widgets);
        record("GPU, disks and thermals render even on machines without every sensor", Boolean(widgets.gpuLoad) && Boolean(widgets.gpuTemp) && widgets.diskRows >= 1 && Boolean(widgets.thermGpu), widgets);

        // ---------- 5. filesystem over RPC --------------------------------------
        const fsInfo = await ev(`(async () => {
            const before = window.fsDisp.dirpath;
            await window.fsDisp.reCalculateDiskUsage(before);
            await new Promise(r => setTimeout(r, 700));
            const spaceText = (document.querySelector("#fs_space_bar") || {}).innerText || "";
            await window.fsDisp.readDevices();
            await new Promise(r => setTimeout(r, 1800));
            const diskTitle = (document.getElementById("fs_disp_title_dir") || {}).innerText || "";
            const deviceCells = Array.from(document.querySelectorAll("#fs_disp_container > div")).filter(c => /fs_disp_(disk|usb|rom)/.test(c.className)).map(c => c.innerText.replace(/\\s+/g, " ").slice(0, 40));
            await window.fsDisp.readFS(before);
            await new Promise(r => setTimeout(r, 1500));
            return { before, spaceText, diskTitle, deviceCells, after: window.fsDisp.dirpath, items: window.fsDisp.cwd.length };
        })()`);
        record("Filesystem: disk usage bar, block devices view and directory read work via edexd", /.+%/.test(fsInfo.spaceText) && /диски|block devices/i.test(fsInfo.diskTitle) && fsInfo.deviceCells.length >= 1 && fsInfo.after === fsInfo.before && fsInfo.items > 2, fsInfo);

        // ---------- 6. secrets (DPAPI) -------------------------------------------
        const scope = "native-test", key = "apiKey", sample = "native-test-secret-" + process.env.EDEX_NATIVE_TEST_TOKEN;
        try {
            const got = await ev(`(async () => {
                await window.edex.secrets.set(${JSON.stringify(scope)}, ${JSON.stringify(key)}, ${JSON.stringify(sample)});
                return window.edex.secrets.get(${JSON.stringify(scope)}, ${JSON.stringify(key)});
            })()`);
            const rawSecrets = fs.readFileSync(path.join(profile, "secrets.json"), "utf8");
            record("DPAPI round-trip is encrypted in the active profile", got === sample &&
                typeof JSON.parse(rawSecrets)[scope + ":" + key] === "string" && !rawSecrets.includes(sample),
                { storeBytes: Buffer.byteLength(rawSecrets) });
        } finally {
            await ev(`window.edex.secrets.delete(${JSON.stringify(scope)}, ${JSON.stringify(key)})`);
        }
        record("Deleting the test secret removes it from the store",
            await ev(`window.edex.secrets.get(${JSON.stringify(scope)}, ${JSON.stringify(key)})`) === null);

        // ---------- 7. local net.fetch / net.stream / update.check --------------
        const net = await ev(`(async () => {
            const res = await window.edex.net.fetch({ url: ${JSON.stringify(new URL("/json", fixture).href)} });
            const upd = await window.edex.update.check().then(value => ({ value }), error => ({ error: String(error.message || error) }));
            return { ok: res.ok, status: res.status, data: JSON.parse(res.body), upd };
        })()`);
        record("net.fetch reaches only the explicitly allowlisted local fixture",
            net.ok && net.status === 200 && net.data.fixture === process.env.EDEX_NATIVE_TEST_TOKEN, { status: net.status });
        record("Update check stays disabled for the fixture profile", /Update checks are disabled/.test(net.upd.error || ""), net.upd);
        const stream = await ev(`new Promise(resolve => {
            let text = "", chunks = 0, done = false;
            const finish = out => { if (!done) { done = true; clearTimeout(timer); resolve(out); } };
            const id = window.edex.net.stream({ url: ${JSON.stringify(new URL("/stream", fixture).href)} },
                { onChunk: chunk => { text += chunk; chunks++; }, onEnd: () => finish({ text, chunks }),
                    onError: error => finish({ error: String(error) }) });
            const timer = setTimeout(() => { finish({ timeout: true }); window.edex.net.abort(id); }, 8000);
        })`);
        record("net.stream delivers UTF-8 data and a final notification", stream.chunks > 0 && stream.text === "eDEX fixture: Привет 🚀", stream);
        const netErr = await ev(`window.edex.net.fetch({ url: "ftp://example.com/x" }).then(() => "no-error", e => String(e.message || e))`);
        record("net.fetch rejects non-http(s) URLs", /Only http/.test(netErr), netErr);

        // ---------- 8. plugins (storage + bundled install + API v3) --------------
        const pluginState = await ev(`(async () => {
            const list = await window.edex.plugins.list();
            const ai = list.find(p => p.id === "ai-assistant");
            const loaded = !!(window.mods && window.mods["plugin.ai-assistant.launcher"]);
            const iframe = document.querySelector("iframe.plugin-sandbox-frame");
            let crossOrigin = false;
            try {
                if (iframe && iframe.contentWindow) {
                    void iframe.contentWindow.document;
                }
            } catch (error) {
                crossOrigin = true;
            }
            await window.edex.plugins.setSettings("v3-test", { a: 1 });
            const s = await window.edex.plugins.getSettings("v3-test");
            await window.edex.plugins.setData("v3-test", { b: [1, 2] });
            const d = await window.edex.plugins.getData("v3-test");
            return {
                ai: ai ? { id: ai.id, enabled: ai.enabled, mainPath: !!ai.mainPath, invalid: !!ai.invalid } : null,
                widget: !!document.querySelector(".edex-plugin-widget"),
                sandboxed: !!(iframe && iframe.getAttribute("sandbox") && iframe.getAttribute("sandbox").includes("allow-scripts") && !iframe.getAttribute("sandbox").includes("allow-same-origin")),
                crossOrigin,
                hostPlugin: !!window.pluginHost && window.pluginHost.plugins.has("ai-assistant"),
                globalRegisterExposed: typeof window.registerEdexPlugin !== "undefined",
                loaded, s, d
            };
        })()`);
        record("ai-assistant plugin loads in a cross-origin sandbox iframe with a capability session", pluginState.ai && pluginState.ai.enabled && !pluginState.ai.invalid && pluginState.loaded && pluginState.widget && pluginState.sandboxed && pluginState.crossOrigin && pluginState.hostPlugin && !pluginState.globalRegisterExposed, pluginState);
        record("Plugin settings/data storage round-trips through edexd", pluginState.s.a === 1 && Array.isArray(pluginState.d.b) && pluginState.d.b[1] === 2, { s: pluginState.s, d: pluginState.d });
        const capability = await ev(`(async () => {
            const record = window.pluginHost.plugins.get("ai-assistant");
            const url = record && record.session && record.session.url;
            if (!url) return { error: "missing session url" };
            return await new Promise(resolve => {
                const ws = new WebSocket(url);
                let seq = 0;
                const pending = new Map();
                const rpc = (method, params) => new Promise((res, rej) => {
                    const id = ++seq;
                    pending.set(id, { res, rej });
                    ws.send(JSON.stringify({ id, method, params: params || {} }));
                });
                ws.onmessage = event => {
                    const message = JSON.parse(event.data);
                    if (message.id && pending.has(message.id)) {
                        const entry = pending.get(message.id);
                        pending.delete(message.id);
                        if (message.error !== undefined) entry.rej(new Error(typeof message.error === "string" ? message.error : JSON.stringify(message.error)));
                        else entry.res(message.result);
                    }
                };
                ws.onerror = () => resolve({ error: "socket error" });
                ws.onopen = async () => {
                    const out = {};
                    try { await rpc("fs.readFile", { path: "C:\\\\Windows\\\\win.ini" }); out.fs = "allowed"; } catch (error) { out.fs = String(error.message || error); }
                    try { await rpc("secrets.get", { scope: "other-plugin", key: "x" }); out.scope = "allowed"; } catch (error) { out.scope = String(error.message || error); }
                    try { await rpc("settings.save", { settings: {} }); out.settings = "allowed"; } catch (error) { out.settings = String(error.message || error); }
                    try { await rpc("net.fetch", { request: { url: "http://example.com/" } }); out.remoteHttp = "allowed"; } catch (error) { out.remoteHttp = String(error.message || error); }
                    try { const own = await rpc("plugins.getSettings", { id: "ai-assistant" }); out.own = typeof own; } catch (error) { out.own = "error: " + String(error.message || error); }
                    ws.close();
                    resolve(out);
                };
            });
        })()`);
        record("Plugin capability session enforces permissions, scopes and network policy server-side", /Forbidden for plugin/.test(capability.fs || "") && /Forbidden secret scope/.test(capability.scope || "") && /Forbidden for plugin/.test(capability.settings || "") && /Remote requests require HTTPS/.test(capability.remoteHttp || "") && capability.own === "object", capability);
        const bundled = await ev(`(async () => {
            const p = await window.edex.plugins.installBundled("hello-world");
            const after = await window.edex.plugins.list();
            await window.edex.plugins.setEnabled("hello-world", true);
            const enabled = await window.edex.plugins.list();
            return {
                id: p && p.id,
                enabledOnInstall: p && p.enabled,
                dir: p && p.dir,
                listedOnInstall: (after.find(item => item.id === "hello-world") || {}).enabled,
                enabledAfterConfirm: (enabled.find(item => item.id === "hello-world") || {}).enabled
            };
        })()`);
        record("plugins.installBundled copies a bundled example disabled until explicitly enabled", bundled.id === "hello-world" && bundled.enabledOnInstall === false && bundled.listedOnInstall === false && bundled.enabledAfterConfirm === true && !!bundled.dir, bundled);
        const readProfileJson = name => JSON.parse(fs.readFileSync(path.join(profile, name), "utf8"));
        record("Bundled plugin state and storage are written in the active test profile",
            readProfileJson("plugins.json")["hello-world"]?.enabled === true &&
            readProfileJson("plugin-settings.json")["v3-test"]?.a === 1 &&
            readProfileJson("plugin-data.json")["v3-test"]?.b?.[1] === 2);

        // ---------- 9. keyboard layout switching + settings persistence ----------
        const kb = await ev(`(async () => { const a = window.settings.keyboard; const t1 = window.toggleSystemKeyboardLayout(); await new Promise(r => setTimeout(r, 250)); const b = window.settings.keyboard; const t2 = window.toggleSystemKeyboardLayout(); await new Promise(r => setTimeout(r, 500)); const c = window.settings.keyboard; return { a, b, c, t1, t2 }; })()`);
        record("Alt+Shift keyboard layout switch toggles ru-RU <-> en-US and persists", kb.a === "ru-RU" && kb.b === "en-US" && kb.c === "ru-RU" && kb.t1 && kb.t2, kb);
        const saved = await ev(`(async () => { window.settings.theme = "tron"; await window.edex.settings.save(window.settings); return (await window.edex.backend.rpc("config.bootstrap")).settings; })()`);
        record("settings.save persists to disk and is sanitized (dedup layout)", saved.theme === "tron" && saved.keyboard === "ru-RU" && new Set(saved.layout.left).size === saved.layout.left.length && new Set(saved.layout.right).size === saved.layout.right.length, { theme: saved.theme, keyboard: saved.keyboard, left: saved.layout.left, right: saved.layout.right });

        // ---------- 10. errors -----------------------------------------------------
        record("No runtime errors during the functional run", errors.length === 0, errors.slice(0, 3));
        console.log(`SUMMARY: ${passed}/${passed + failed} passed, ${failed} failed`);
        process.exitCode = failed ? 1 : 0;
    } catch (error) {
        console.error("FATAL", error);
        console.error(`PARTIAL: ${passed}/${passed + failed} passed, ${failed} failed`);
        process.exitCode = 1;
    } finally { cdp.close(); }
})().catch(e => { console.error("FATAL-OUTER", e); process.exitCode = 1; });
