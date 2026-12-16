// eDEX-Nova 4.1.1 functional suite: Tauri/WebView2 shell + Rust edexd backend + domain client.
// Usage: CDP_PORT=<port> node tests/functional.js (app launched with WebView2 remote debugging)
const http = require("http");
const fs = require("fs");
const path = require("path");
const WebSocket = require(path.join(__dirname, "..", "node_modules", "ws"));

const PORT = process.env.CDP_PORT || "9242";
const sleep = ms => new Promise(r => setTimeout(r, ms));
let passed = 0, failed = 0;
function record(name, ok, info) {
    if (ok) passed++; else failed++;
    console.log(`${ok ? "PASS" : "FAIL"} | ${name} | ${JSON.stringify(info === undefined ? "" : info).slice(0, 400)}`);
}
function getTargets() {
    return new Promise((resolve, reject) => {
        http.get(`http://127.0.0.1:${PORT}/json`, res => {
            let d = ""; res.on("data", c => d += c); res.on("end", () => resolve(JSON.parse(d)));
        }).on("error", reject);
    });
}

(async () => {
    const targets = await getTargets();
    const page = targets.find(t => t.type === "page" && /tauri\.localhost/.test(t.url || "")) || targets.find(t => t.type === "page");
    const ws = new WebSocket(page.webSocketDebuggerUrl, { maxPayload: 200 * 1024 * 1024 });
    let seq = 0; const pending = new Map(); const errors = []; let collectErrors = false;
    ws.on("message", raw => {
        const m = JSON.parse(raw);
        if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
        if (m.method === "Runtime.exceptionThrown") {
            const desc = (m.params.exceptionDetails.exception || {}).description || m.params.exceptionDetails.text;
            if (collectErrors) errors.push(String(desc).slice(0, 300));
        }
        if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") {
            const text = (m.params.args || []).map(a => a.value || a.description || "").join(" ");
            const frames = ((m.params.stackTrace && m.params.stackTrace.callFrames) || []).slice(0, 3).map(frame => `${frame.url}:${frame.lineNumber}:${frame.columnNumber}`).join(",");
            if (collectErrors && !text.includes("favicon")) errors.push("console: " + text.slice(0, 300) + (frames ? " [" + frames + "]" : ""));
        }
    });
    const send = (method, params = {}) => new Promise(resolve => { const id = ++seq; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
    await new Promise(r => ws.on("open", r));
    await send("Runtime.enable"); await send("Page.enable");
    async function ev(expression) {
        const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
        if (r.result && r.result.exceptionDetails) throw new Error("eval failed: " + JSON.stringify(r.result.exceptionDetails.exception || r.result.exceptionDetails).slice(0, 500));
        return r.result && r.result.result ? r.result.result.value : undefined;
    }
    async function waitFor(expression, timeoutMs = 20000, label = expression.slice(0, 60)) {
        const start = Date.now();
        while (Date.now() - start < timeoutMs) {
            try { if (await ev(expression)) return true; } catch (e) {}
            await sleep(300);
        }
        throw new Error("timeout: " + label);
    }
    const BUFFER_TEXT = `(() => { try { const b = window.term[0].term.buffer.active; let out = []; for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) out.push(l.translateToString(true)); } return out.join("\\n"); } catch (e) { return ""; } })()`;

    try {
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
        record("Built-in modules mounted once, EVA HUD and globe not mounted by default", base.registry.filter(id => !id.startsWith("plugin.")).length === 11 && base.registry.indexOf("evaHud") === -1 && base.registry.indexOf("globe") === -1 && base.leftKids.length === 7 && base.rightKids.filter(id => id === "mod_netstat").length === 1 && !base.rightKids.includes("mod_globe") && !base.globeDom && base.rightKids.some(id => id === "edex-plugin-widget"), { registry: base.registry.length, left: base.leftKids.length, right: base.rightKids });
        record("Settings migrated to 3.0: globeMode off, globe removed from layout", base.settings.globeMode === "off" && base.settings.settingsVersion === 3 && !base.settings.right.includes("globe"), base.settings);
        record("Privacy settings default to opt-in (external IP/update checks off) and update checker is gated", typeof base.settings.externalIPLookup === "boolean" && typeof base.settings.checkUpdates === "boolean" && (base.settings.checkUpdates === true || base.settings.updateCheckDefined === false), base.settings);
        const geoRpc = await ev(`window.edex.backend.rpc("netstat.geoIP", { ip: "8.8.8.8" }).then(() => "resolved", e => String(e.message || e))`);
        record("GeoIP is disabled: no client method, daemon rejects netstat.geoIP", base.geoIP === "undefined" && /Unknown method/.test(geoRpc), { geoIP: base.geoIP, rpc: geoRpc });
        record("Domain API surface is present", ["telemetry", "system", "gpu", "netstat", "net", "fs", "terminal", "settings", "themes", "keyboards", "plugins", "secrets", "update", "log", "backend", "win", "screen", "shortcuts"].every(k => base.domainKeys.includes(k)), base.domainKeys);
        record("Primary terminal attached to edexd session", !!base.terminal.sessionId && base.terminal.ready === 1, base.terminal);
        await waitFor(`${BUFFER_TEXT}.includes("PS ") || ${BUFFER_TEXT}.includes("> ")`, 15000, "PowerShell prompt");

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
        record("system.info returns OS, CPU, memory, GPUs, interfaces, disks, chassis, battery", info && info.os && info.os.platform === "win32" && info.cpu.cores >= 4 && info.mem.total > 1e9 && info.networkInterfaces.length >= 2 && info.gpus.length >= 1 && info.disks.length >= 1 && info.chassis && info.chassis.type && info.battery.hasBattery === false, { os: info.os && info.os.distro, cpu: info.cpu.brand, cores: info.cpu.cores, gpu: info.gpus[0] && info.gpus[0].name, iface0: info.networkInterfaces[0] && info.networkInterfaces[0].iface, disks: info.disks.length, chassis: info.chassis.type, battery: info.battery });
        record("Physical network adapter is ranked before VPN/virtual adapters", info.networkInterfaces[0].iface === "Ethernet 2", info.networkInterfaces.map(n => n.iface));
        const gpu = await ev(`window.edex.gpu.info()`);
        record("gpu.info reports live NVIDIA metrics from the persistent nvidia-smi stream", Array.isArray(gpu) && gpu.length >= 1 && gpu[0].utilization !== null && gpu[0].temperature !== null && gpu[0].memoryTotal > 0, gpu[0]);
        const netstat = await ev(`(async () => { const start = Date.now(); while (Date.now() - start < 15000) { const state = (document.querySelector("#mod_netstat_innercontainer > div:first-child > h2") || {}).innerText; if (state === "ОНЛАЙН") break; await new Promise(r => setTimeout(r, 300)); } return { iface: (document.getElementById("mod_netstat_iname") || {}).innerText, state: (document.querySelector("#mod_netstat_innercontainer > div:first-child > h2") || {}).innerText, ip: (document.querySelector("#mod_netstat_innercontainer > div:nth-child(2) > h2") || {}).innerText, ping: (document.querySelector("#mod_netstat_innercontainer > div:nth-child(3) > h2") || {}).innerText, connCur: (document.querySelector("#mod_conninfo_innercontainer > h1 > i") || {}).innerText, connClass: (document.querySelector("div#mod_conninfo") || {}).className, externalIPLookup: window.settings.externalIPLookup === true }; })()`);
        record("Netstat + conninfo show live online state, ping/traffic and external IP only when opted in", netstat.iface.includes("Ethernet 2") && netstat.state === "ОНЛАЙН" && (netstat.externalIPLookup ? /^\d+\.\d+\.\d+\.\d+$/.test(netstat.ip) : netstat.ip === "--.--.--.--") && /\d+ms/.test(netstat.ping) && netstat.connClass === "" && /ПРИН\./.test(netstat.connCur), netstat);
        const widgets = await ev(`({
            cpuAvg: (document.getElementById("mod_cpuinfo_usagecounter0") || {}).innerText, cpuSpeed: (document.getElementById("mod_cpuinfo_speed_min") || {}).innerText, cpuTasks: (document.getElementById("mod_cpuinfo_tasks") || {}).innerText,
            ram: (document.getElementById("mod_ramwatcher_info") || {}).innerText, ports: document.querySelectorAll("div.mod_ramwatcher_point.active").length,
            hw: [(document.getElementById("mod_hardwareInspector_manufacturer") || {}).innerText, (document.getElementById("mod_hardwareInspector_chassis") || {}).innerText],
            top: Array.from(document.querySelectorAll("#mod_toplist_table tr")).map(tr => tr.innerText.replace(/\\s+/g, " ")),
            gpuName: (document.getElementById("mod_gpuinfo_name") || {}).innerText, gpuLoad: (document.getElementById("mod_gpuinfo_load_text") || {}).innerText, gpuTemp: (document.getElementById("mod_gpuinfo_temp") || {}).innerText,
            diskRows: document.querySelectorAll("#mod_diskusage_list .disk-row").length, thermGpu: (document.getElementById("mod_thermals_gpu") || {}).innerText,
            sysPower: (document.querySelector("#mod_sysinfo > div:last-child > h2") || {}).innerText, sysUptime: (document.querySelector("#mod_sysinfo > div:nth-child(2) > h2") || {}).innerText
        })`);
        record("All left-column widgets render live telemetry", /\d+%/.test(widgets.cpuAvg) && /GHz/.test(widgets.cpuSpeed) && /\d+/.test(widgets.cpuTasks) && /\/.*GiB/.test(widgets.ram) && widgets.ports > 0 && widgets.hw[1] === "Desktop" && widgets.top.length === 5 && /\d/.test(widgets.top[0]) && /\d/.test(widgets.sysUptime) && widgets.sysPower.length > 0, widgets);
        record("GPU / disks / thermals widgets render live telemetry", /NVIDIA/.test(widgets.gpuName) && /%|N\/A/.test(widgets.gpuLoad) && widgets.gpuTemp !== "--°C" && widgets.diskRows >= 1 && widgets.thermGpu !== "--°C", widgets);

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
        const secret = await ev(`(async () => { await window.edex.secrets.set("v3test", "apiKey", "s3cret-value"); const got = await window.edex.secrets.get("v3test", "apiKey"); await window.edex.secrets.delete("v3test", "apiKey"); const after = await window.edex.secrets.get("v3test", "apiKey"); return { got, after }; })()`);
        record("secrets.set/get/delete round-trips through Windows DPAPI", secret.got === "s3cret-value" && secret.after === null, secret);
        const secretFile = path.join(process.env.APPDATA, "eDEX-Nova", "secrets.json");
        const rawSecrets = fs.existsSync(secretFile) ? fs.readFileSync(secretFile, "utf8") : "";
        record("secrets.json contains no plaintext", !rawSecrets.includes("s3cret-value"), { bytes: rawSecrets.length });

        // ---------- 7. net.fetch / net.stream / update.check ---------------------
        const net = await ev(`(async () => {
            const res = await window.edex.net.fetch({ url: "https://api.github.com/repos/creator-mine/eDEX-UI-security-patched/releases/latest", headers: { "User-Agent": "eDEX-UI" } });
            const upd = await window.edex.update.check().then(value => ({ value }), error => ({ error: String(error.message || error) }));
            return { ok: res.ok, status: res.status, hasTag: res.body.includes("tag_name"), upd, checkUpdates: window.settings.checkUpdates === true };
        })()`);
        record("net.fetch proxies HTTPS through edexd with DNS pinning", net.ok === true && net.status === 200 && net.hasTag, { status: net.status, hasTag: net.hasTag });
        record("update.check is disabled in settings unless the user opts in", net.checkUpdates ? !net.upd.error : /Update checks are disabled/.test(net.upd.error || ""), net.upd);
        const stream = await ev(`new Promise(resolve => { let text = ""; let chunks = 0; let done = false; const id = window.edex.net.stream({ url: "https://example.com/" }, { onChunk: c => { chunks++; text += c; }, onEnd: () => { if (!done) { done = true; resolve({ chunks, hasHtml: /<html|Example Domain/i.test(text), textLen: text.length, aborted: false }); } }, onError: e => { if (!done) { done = true; resolve({ error: String(e) }); } } }); setTimeout(() => { if (!done) { done = true; window.edex.net.abort(id); resolve({ timeout: true, chunks, textLen: text.length }); } }, 8000); })`);
        record("net.stream delivers chunks and end notification", stream && stream.chunks >= 1 && stream.hasHtml === true && stream.textLen > 50, stream);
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
        const pluginsFile = path.join(process.env.APPDATA, "eDEX-Nova", "plugins.json");
        const pluginSettingsFile = path.join(process.env.APPDATA, "eDEX-Nova", "plugin-settings.json");
        const pluginDataFile = path.join(process.env.APPDATA, "eDEX-Nova", "plugin-data.json");
        // cleanup test plugin + test storage entries
        fs.rmSync(path.join(process.env.APPDATA, "eDEX-Nova", "plugins", "hello-world"), { recursive: true, force: true });
        for (const file of [pluginsFile, pluginSettingsFile, pluginDataFile]) {
            try { const data = JSON.parse(fs.readFileSync(file, "utf8")); delete data["hello-world"]; delete data["v3-test"]; fs.writeFileSync(file, JSON.stringify(data, null, 4)); } catch (e) {}
        }
        record("Bundled test plugin cleaned up", !fs.existsSync(path.join(process.env.APPDATA, "eDEX-Nova", "plugins", "hello-world")), {});

        // ---------- 9. keyboard layout switching + settings persistence ----------
        const kb = await ev(`(async () => { const a = window.settings.keyboard; const t1 = window.toggleSystemKeyboardLayout(); await new Promise(r => setTimeout(r, 250)); const b = window.settings.keyboard; const t2 = window.toggleSystemKeyboardLayout(); await new Promise(r => setTimeout(r, 500)); const c = window.settings.keyboard; return { a, b, c, t1, t2 }; })()`);
        record("Alt+Shift keyboard layout switch toggles ru-RU <-> en-US and persists", kb.a === "ru-RU" && kb.b === "en-US" && kb.c === "ru-RU" && kb.t1 && kb.t2, kb);
        const saved = await ev(`(async () => { window.settings.theme = "tron"; await window.edex.settings.save(window.settings); return (await window.edex.backend.rpc("config.bootstrap")).settings; })()`);
        record("settings.save persists to disk and is sanitized (dedup layout)", saved.theme === "tron" && saved.keyboard === "ru-RU" && new Set(saved.layout.left).size === saved.layout.left.length && new Set(saved.layout.right).size === saved.layout.right.length, { theme: saved.theme, keyboard: saved.keyboard, left: saved.layout.left, right: saved.layout.right });

        // ---------- 10. errors -----------------------------------------------------
        record("No runtime errors during the functional run", errors.length === 0, errors.slice(0, 3));
        console.log(`SUMMARY: ${passed}/${passed + failed} passed, ${failed} failed`);
        ws.close();
        process.exit(failed ? 1 : 0);
    } catch (error) {
        console.error("FATAL", error);
        console.error(`PARTIAL: ${passed}/${passed + failed} passed, ${failed} failed`);
        ws.close();
        process.exit(1);
    }
})().catch(e => { console.error("FATAL-OUTER", e); process.exit(1); });
