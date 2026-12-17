// Runs the staged application, including real xterm, in Chromium with local-only
// mock Tauri IPC and backend frames. No daemon, user profile or Windows required.
// npm run web:stage && CHROME_BIN=/path/to/chrome-headless-shell node tests/eva-chromium.js [output-dir]
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { WebSocket, WebSocketServer } = require("ws");
const root = path.join(__dirname, "..", "prebuild-web");
const target = path.resolve(process.argv[2] || path.join(os.tmpdir(), "eva-chromium-output"));
const read = file => fs.readFileSync(path.join(root, "assets", file), "utf8");
const json = file => JSON.parse(read(file));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const types = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json",
    ".css": "text/css", ".html": "text/html;charset=utf-8", ".woff2": "font/woff2",
    ".svg": "image/svg+xml", ".png": "image/png", ".wav": "audio/wav" };
const config = JSON.parse(fs.readFileSync(path.join(root, "..", "src-tauri", "tauri.conf.json")));
const csp = config.app.security.csp;
const themes = Object.fromEntries(fs.readdirSync(path.join(root, "assets", "themes"))
    .filter(name => name.endsWith(".json")).map(name => [name.slice(0, -5), json("themes/" + name)]));
const assetsData = Object.fromEntries(["i18n/en.json", "i18n/ru.json", "misc/boot_log.txt"].map(file => [file, read(file)]));
const fonts = fs.readdirSync(path.join(root, "assets", "fonts")).filter(name => name.endsWith(".woff2"));
const cwd = "C:\\Mock";
const paths = { userData: cwd, themes: cwd + "\\themes", keyboards: cwd + "\\keyboards",
    settingsFile: cwd + "\\settings.json", shortcutsFile: cwd + "\\shortcuts.json", fonts: cwd + "\\fonts" };
const testAI = process.env.EDEX_CHROMIUM_AI === "1";
const testNativeEvaContract = process.env.EDEX_CHROMIUM_NATIVE_EVA === "1";
let testSavedSettings = null, testThemeOverride = null;
const aiLanguage = process.env.EDEX_TEST_AI_LANGUAGE === "en" ? "en" : "ru";
const pluginRoot = path.join(root, "..", "src", "plugins", "examples", "ai-assistant");
const manifest = JSON.parse(fs.readFileSync(path.join(pluginRoot, "plugin.json")));
const modelRequests = [];
const savedHistory = [];
let terminalWrites = 0;
const provider = "https://provider.test/v1";
const otherProvider = "https://provider.test/other/v1";
const longProvider = "https://provider.test/long/v1";
const scopedKey = destination => "destination-v2." + Buffer.from(destination).toString("hex");
const longHistory = Array.from({ length: 60 }, (_, i) => [
    { role: "user", content: "OLD_TURN_" + i + " " + "x".repeat(1400) },
    { role: "assistant", content: "", tool_calls: [{ id: "c" + i, type: "function", function: { name: "test", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "c" + i, content: "SYNTHETIC_RESULT_" + i },
    { role: "assistant", content: "Done." }
]).flat();
longHistory.unshift({ role: "tool", tool_call_id: "unpaired", content: "ORPHAN_HEAD" });
longHistory.push({ role: "user", content: "INCOMPLETE_TURN" }, { role: "assistant", content: "", tool_calls: [{ id: "unfinished" }] });
const secrets = new Map([
    ["apiKey", "OLD_UNSCOPED_KEY"],
    ["history", JSON.stringify({ messages: [{ role: "user", content: "OLD_UNSCOPED_HISTORY" }] })],
    [scopedKey(longProvider), JSON.stringify({ history: longHistory })]
]);
const dev = http.createServer((req, res) => {
    const route = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    if (testAI && ["/mock-ai/main.js", "/mock-ai/style.css"].includes(route)) {
        res.writeHead(200, { "Content-Type": types[path.extname(route)] });
        return res.end(fs.readFileSync(path.join(pluginRoot, path.basename(route))));
    }
    const requested = path.resolve(root, "." + route);
    if (!requested.startsWith(root + path.sep)) return res.writeHead(404).end();
    try {
        const body = fs.readFileSync(requested);
        res.writeHead(200, {
            "Content-Type": types[path.extname(requested)] || "application/octet-stream",
            "Content-Security-Policy": csp
        });
        res.end(body);
    } catch { res.writeHead(404).end(); }
});
const wss = new WebSocketServer({ server: dev });
const peers = new Set();
const calls = [];
let theme = "evangelion", language = testAI ? aiLanguage : "ru", address, chrome, cdp;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "eva-chrome-"));
fs.mkdirSync(target, { recursive: true });

function packet(index) {
    const load = 39 + Math.round(21 * Math.sin(index / 4));
    return {
        cpu: { load, cores: 8, cpus: Array.from({ length: 8 }, (_, i) => ({ load: load + i * 4 })), speedGhz: 3.2 },
        mem: { total: 32e9, used: 12e9, active: 12e9, available: 20e9, free: 20e9, swaptotal: 0, swapused: 0 },
        thermals: { cpu: { main: 54, max: 58, cores: [54, 58] }, gpuTemp: 60, components: [] },
        gpu: { gpus: [{ name: "TEST GPU", utilization: 39, temperature: 60, memoryUsed: 1000, memoryTotal: 8192 }] },
        disks: { fsSize: [{ mount: "C:", fs: "C:", type: "NTFS", size: 100e9, used: 62e9, use: 62 }] },
        net: { interfaces: [{ iface: "TEST LAN", ip4: "192.0.2.10", mac: "02:00:00:00:00:01", internal: false, operstate: "up" }],
            stats: { "TEST LAN": { rx_sec: 1000, tx_sec: 250, rx_bytes: 42000, tx_bytes: 4000 } } },
        connections: { list: [] }
    };
}

wss.on("connection", (peer, req) => {
    if (req.url === "/pty") {
        peer.send(JSON.stringify({ type: "cwd", cwd }));
        peer.send(Buffer.from("EVA renderer harness\r\nC:\\Mock>"), { binary: true });
        peer.on("message", bytes => { if (!bytes.toString().startsWith("\u0000")) terminalWrites++; });
        return;
    }
    const session = { peer, topics: [] };
    peers.add(session);
    peer.on("close", () => peers.delete(session));
    peer.on("message", bytes => {
        const { method, params, id } = JSON.parse(bytes.toString());
        calls.push({ method, params });
        let result = null;
        switch (method) {
        case "config.bootstrap":
            result = { paths, fonts, shortcuts: [], themes, keyboards: { "en-US": json("kb_layouts/en-US.json") },
                settings: { theme, language, keyboard: "en-US", cwd, nointro: true, audio: false, disableFeedbackAudio: true,
                    port: 3000, globeMode: "off", checkUpdates: false,
                    layout: { left: ["clock"], right: testNativeEvaContract ? ["gpuinfo", "diskusage", "thermals"] : ["evaHud", "gpuinfo", "diskusage", "thermals"] },
                    ...(testSavedSettings || {}) } };
            break;
        case "theme.getOverride": result = testThemeOverride; break;
        case "theme.setOverride": testThemeOverride = params.name; result = true; break;
        case "settings.save": testSavedSettings = params.settings; result = true; break;
        case "themes.save": themes[params.name] = params.data; result = true; break;
        case "themes.remove": delete themes[params.name]; result = true; break;
        case "telemetry.setTopics": session.topics = params.topics; break;
        case "telemetry.snapshot": result = packet(0); break;
        case "system.info": result = { cpu: { cores: 8, manufacturer: "Demo", brand: "Mock" }, networkInterfaces: [{ iface: "fixture-private-network", ip4: "192.0.2.10" }] }; break;
        case "terminal.create": result = { id: 1, wsUrl: "ws://" + address + "/pty" }; break;
        case "fs.readdir": result = []; break;
        case "plugins.list":
            result = testAI ? [{ ...manifest, enabled: true, mainPath: "C:\\Mock\\ai-assistant\\main.js",
                stylePaths: ["C:\\Mock\\ai-assistant\\style.css"] },
                { id: "fixture-private-plugin-name", invalid: true, error: "fixture-private-path" }] : [];
            break;
        case "plugins.issueCapability": result = { token: "fixture-only-capability", permissions: manifest.permissions }; break;
        case "plugins.getSettings": result = { provider: "custom", baseUrl: provider, model: "fixture", systemPrompt: "Keep my custom prompt." }; break;
        case "plugins.setSettings": result = true; break;
        case "secrets.get": result = secrets.get(params.key) || null; break;
        case "secrets.set":
            secrets.set(params.key, params.value);
            if (params.key.startsWith("destination-v2.")) savedHistory.push(JSON.parse(params.value).history);
            result = true;
            break;
        case "net.streamOpen": {
            const body = JSON.parse(params.request.body);
            modelRequests.push({ url: params.request.url, headers: params.request.headers, body });
            const last = body.messages.at(-1);
            let delta = { content: last.role === "tool" ? "The reviewed diagnostic result was handled." : "Ordinary chat." };
            if (last.role === "user" && body.tools?.length && /health|recent|network stats/i.test(last.content)) {
                const recent = /recent/i.test(last.content), network = /network stats/i.test(last.content);
                delta = { tool_calls: [{ index: 0, id: "fixture-tool", type: "function", function: {
                    name: recent ? "get_recent_alerts" : network ? "get_system_info" : "get_app_health",
                    arguments: recent ? '{"metric":"cpu"}' : network ? '{"topic":"network"}' : "{}"
                } }] };
            }
            setTimeout(() => {
                if (peer.readyState !== WebSocket.OPEN) return;
                peer.send(JSON.stringify({ method: "net.chunk", params: { id: params.id,
                    chunk: "data: " + JSON.stringify({ choices: [{ delta }] }) + "\n\n" } }));
                peer.send(JSON.stringify({ method: "net.end", params: { id: params.id } }));
            }, 45);
            break;
        }
        case "net.fetch":
            if (testAI) {
                const request = params.request;
                modelRequests.push({ url: request.url, headers: request.headers, body: request.body ? JSON.parse(request.body) : null });
                result = { ok: true, status: 200, body: JSON.stringify(request.url.endsWith("/models")
                    ? { data: [{ id: "mock-model" }] }
                    : { choices: [{ message: { content: "Fixture explanation of the edited terminal text." } }] }) };
            }
            break;
        default: break;
        }
        if (id !== undefined) peer.send(JSON.stringify({ id, result }));
    });
});

function push(snapshot) {
    for (const { peer, topics } of peers) {
        const data = Object.fromEntries(Object.entries(snapshot).filter(([name]) => topics.includes(name)));
        if (peer.readyState === WebSocket.OPEN) peer.send(JSON.stringify({ method: "telemetry.snapshot", params: { data } }));
    }
}
const checking = [];
function check(label, actual) {
    assert.ok(actual, label + ": " + JSON.stringify(actual));
    checking.push(label);
    console.log("PASS | " + label);
}
let command, ev, shot;
async function waitFor(expression, ms = 15000) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
        const ready = await ev(expression).catch(() => false);
        if (ready) return ready;
        await sleep(100);
    }
    throw new Error("Timeout: " + expression);
}
const hud = "#mod_evaHud";
const dialog = "#eva-demo-panel";
const dom = (selector, suffix = "") => "document.querySelector(" + JSON.stringify(selector + suffix) + ")";
async function click(selector) {
    const point = await ev(`(() => {
        const el = ${dom(selector)}; if (!el) return null;
        el.scrollIntoView({block:"nearest", inline:"nearest"});
        const r = el.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
        const hit = document.elementFromPoint(x, y);
        return { x, y, hit: el === hit || el.contains(hit), covering: hit?.className };
    })()`);
    assert.ok(point?.hit, "Control is covered: " + selector + " " + JSON.stringify(point));
    const { x, y } = point;
    for (const type of ["mousePressed", "mouseReleased"]) {
        await command("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    }
}
async function clipCheck(selector) {
    return ev(`(() => {
        const parent = ${dom(selector)};
        return [...parent.querySelectorAll(".eva-magi-card,.eva-magi-code,.eva-magi-status,.eva-action,.eva-magi-metric,.eva-event,.eu-sync-head")]
            .filter(e => e.getBoundingClientRect().width > 0 && e.scrollWidth > e.clientWidth + 2)
            .map(e => [e.className,e.textContent,e.scrollWidth,e.clientWidth]);
    })()`);
}

async function main() {
    await new Promise(resolve => dev.listen(0, "127.0.0.1", resolve));
    address = "127.0.0.1:" + dev.address().port;
    const binary = process.env.CHROME_BIN || "chromium";
    let startupError, stderr = "";
    chrome = spawn(binary, ["--headless", "--no-sandbox", "--disable-dev-shm-usage",
        "--no-first-run", "--disable-background-networking", "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
        // Full Chrome builds may place the sandboxed plugin iframe in an OOPIF
        // target that the page's Page.getFrameTree does not list. Keep it in
        // the parent process so the harness can drive it; sandbox/CSP semantics
        // are still enforced by the renderer.
        "--disable-features=IsolateSandboxedIframes,OriginKeyedProcessesForLocalhost",
        "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0",
        "--user-data-dir=" + profile, "about:blank"], {
        stdio: ["ignore", "ignore", "pipe"],
        env: { ...process.env, XDG_CONFIG_HOME: profile }
    });
    chrome.on("error", error => { startupError = error; });
    chrome.stderr.on("data", data => { stderr = (stderr + data).slice(-6000); });
    const running = () => chrome.exitCode === null && chrome.signalCode === null && !startupError;
    const until = Date.now() + 15000;
    let page;
    while (running() && Date.now() < until) {
        try {
            const port = Number(fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]);
            if (Number.isInteger(port) && port > 0 && port <= 65535) {
                const response = await fetch("http://127.0.0.1:" + port + "/json/list", { signal: AbortSignal.timeout(1000) });
                if (response.ok) page = (await response.json()).find(entry => entry.type === "page" && entry.webSocketDebuggerUrl);
                if (page) break;
            }
        } catch { /* The browser and its first page may not be ready yet. */ }
        await sleep(100);
    }
    if (!page) {
        throw new Error(`Could not start Chromium (${binary}): ${startupError?.message || chrome.signalCode || chrome.exitCode || "DevTools did not become ready"}. Set CHROME_BIN to an installed Chrome or Chrome for Testing headless shell.\n${stderr.trim()}`);
    }
    const debuggerUrl = new URL(page.webSocketDebuggerUrl);
    assert.ok(debuggerUrl.protocol === "ws:" && debuggerUrl.hostname === "127.0.0.1", "DevTools must be on loopback");
    // The local Node client does not send an Origin header; keep Chromium's
    // normal Origin policy instead of setting --remote-allow-origins=*.
    cdp = new WebSocket(debuggerUrl, { handshakeTimeout: 5000 });
    await new Promise((resolve, reject) => { cdp.once("open", resolve); cdp.once("error", reject); });
    const errors = [];
    const isolatedContexts = new Map();
    let seq = 0;
    const pending = new Map();
    cdp.on("message", raw => {
        const msg = JSON.parse(raw);
        if (msg.id && pending.has(msg.id)) {
            const { resolve, reject, timer } = pending.get(msg.id);
            pending.delete(msg.id);
            clearTimeout(timer);
            if (msg.error) reject(new Error(JSON.stringify(msg.error)));
            else resolve(msg.result);
        }
        if (msg.method === "Runtime.executionContextCreated" && msg.params.context.auxData?.isDefault) {
            isolatedContexts.set(msg.params.context.auxData.frameId, msg.params.context.id);
        }
        if (msg.method === "Runtime.exceptionThrown") {
            const detail = msg.params.exceptionDetails;
            errors.push(detail.exception?.description || detail.text);
        }
    });
    command = (method, params = {}) => new Promise((resolve, reject) => {
        const id = ++seq;
        const timer = setTimeout(() => { pending.delete(id); reject(new Error("CDP timeout: " + method)); }, 15000);
        pending.set(id, { resolve, reject, timer });
        cdp.send(JSON.stringify({ id, method, params }));
    });
    ev = async expression => {
        const response = await command("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
        if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
        return response.result.value;
    };
    shot = async name => {
        const image = await command("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync(path.join(target, name + ".png"), Buffer.from(image.data, "base64"));
    };
    const browserVersion = await command("Browser.getVersion");
    fs.writeFileSync(path.join(target, "browser.json"), JSON.stringify(browserVersion, null, 2));
    await command("Page.enable");
    await command("Runtime.enable");
    await command("Page.addScriptToEvaluateOnNewDocument", { source: `
        window.__EDEX_SHELL__ = ${JSON.stringify({ version: "4.1.1-eva-preview", platform: "win32",
            username: "Preview", paths, assetsData, argv: ["--nointro"], wsUrl: "ws://" + address + "/rpc" })};
        window.__TAURI__ = { core: {
            invoke: async command => command === "shell_dash_presence" ? { hardware: false, security: false } :
                command === "shell_get_displays" ? [] : null,
            convertFileSrc: value => value.includes("ai-assistant") ?
                "/mock-ai/" + value.split("\\\\").pop() : "assets/fonts/" + value.split("\\\\").pop()
        }, event: { listen: async () => () => {} } };
    ` });

    if (testAI) {
        await runAi(isolatedContexts);
        assert.deepEqual(errors, [], "uncaught page exceptions");
        check("no uncaught renderer or sandbox exceptions", true);
        fs.writeFileSync(path.join(target, "checks.json"), JSON.stringify(checking, null, 2));
        return;
    }

    if (testNativeEvaContract) {
        const { runEva } = require("./eva");
        theme = "tron";
        await command("Page.navigate", { url: "http://" + address + "/index.html?native-eva-contract" });
        const feed = setInterval(() => push(packet(1)), 750);
        try {
            const ok = await runEva({ ev, send: command, waitFor: (expr, timeout) => waitFor(expr, timeout) }, "chromium");
            assert.ok(ok, "native EVA suite contract failed in the staged renderer fixture");
            assert.deepEqual(errors, [], "uncaught page exceptions");
        } finally { clearInterval(feed); }
        return;
    }

    const sizes = [
        ["original", "evangelion", 1440, 900, 1, "ru"],
        ["modern", "evangelion-modern", 1280, 800, 1.25, "en"],
        ["mono", "evangelion-mono", 1024, 768, 1, "ru"]
    ];
    for (const [mode, selected, width, height, dpr, lang] of sizes) {
        theme = selected;
        language = lang;
        await command("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: dpr, mobile: false });
        await command("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: mode === "mono" ? "reduce" : "no-preference" }] });
        await command("Page.navigate", { url: "http://" + address + "/index.html?" + mode });
        await waitFor(`document.documentElement.dataset.eva === "${mode}" && !!window.mods?.evaHud && !!window.term?.[0]?.term`);
        assert.ok(peers.size > 0);
        const snapshot = packet(0);
        push(snapshot);
        await waitFor(dom(hud, ' [data-status="ok"]') + " !== null");
        check(mode + ": real renderer, right column, xterm and three MAGI cards", await ev(`document.querySelectorAll("${hud} .eva-magi-card").length === 3 && ${dom(hud)}.parentElement.id === "mod_column_right" && !!document.querySelector(".xterm")`));
        check(mode + ": relevant daemon topics subscribed", peers.size && [...peers].some(s => ["cpu", "mem", "gpu", "thermals", "disks", "net"].every(topic => s.topics.includes(topic))));
        // Seed chronological samples into the existing live model for deterministic screenshot and gap assertions.
        await ev(`(() => {
            const hud = window.mods.evaHud, m = hud.model = new window.EvaTelemetry.Model(), now = Date.now();
            const p = ${JSON.stringify(snapshot)};
            for (let s = 0; s <= 57; s++) {
                p.cpu.load = s >= 20 && s <= 40 ? 95 : 35 + Math.round(13*Math.sin(s / 3));
                p.cpu.cpus = p.cpu.cpus.map((_, i) => ({load: Math.min(100,p.cpu.load+i*4)}));
                if (s >= 8 && s <= 12) m.record({cpu:null}, now - (57-s)*1000);
                else m.record(p, now - (57-s)*1000);
            }
            hud.draw();
            window.__evaMeter = document.querySelector("${hud} .eu-life-segs[role=meter]");
            window.__evaOriginalTerm = window.term[0];
            window.__evaLiveModel = hud.model;
        })()`);
        check(mode + ": time graph has a visible telemetry gap and no synthetic reference", await ev(`(${dom(hud, ' [data-sync-scope]')}.getAttribute("d").match(/M/g) || []).length === 2 && !${dom(hud, ' .eu-sync-ref')}`));
        push(snapshot);
        await sleep(160);
        check(mode + ": meter DOM stays mounted", await ev(`window.__evaMeter === ${dom(hud, ' .eu-life-segs[role=meter]')}`));
        assert.deepEqual(await clipCheck(hud), [], mode + " HUD clipped");
        check(mode + ": all MAGI names remain on one line", await ev(`[...document.querySelectorAll("${hud} .eva-magi-code")].every(e => e.getBoundingClientRect().height <= parseFloat(getComputedStyle(e).lineHeight) + 1)`));
        await ev("document.fonts.ready.then(() => true)");
        await sleep(900);
        await shot(mode + "-live");
        await click(hud + " .eva-magi-card:nth-child(2)");
        check(mode + ": MAGI detail opens and exposes sensor values", await ev(`!${dom(hud, ' .eva-magi-detail')}.hidden && ${dom(hud, ' .eva-magi-metric:not([hidden]):nth-child(4)')}.textContent.includes("60")`));
        await click(hud + " .eva-magi-metric:nth-child(4)");
        check(mode + ": metric changes chart", await ev(`${dom(hud, ' .eu-sync-unit')}.textContent.includes("°C")`));
        await click(hud + " .eva-foot .eva-action:first-child");
        await click(hud + " .eva-event");
        check(mode + ": selecting an event shows historical graph and marker", await ev(`${dom(hud, ' .eva-scope-marker')}.getAttribute("visibility") === "visible" && !${dom(hud, ' .eva-scope-meta button')}.hidden`));
        await shot(mode + "-history");
        await click(hud + " .eva-scope-meta button");
        check(mode + ": returns to live chart", await ev(`${dom(hud, ' .eva-scope-marker')}.getAttribute("visibility") === "hidden"`));
        await click(hud + " .eva-foot .eva-action:last-child");
        await waitFor("document.querySelector('dialog.eva-demo')?.open");
        await click(dialog + ' [data-option="heat"]');
        check(mode + ": demo overheat raises real model warnings and alarms", await ev(`${dom(dialog, ' .eva-magi-card[data-status="alert"]')} && ${dom(dialog, ' .eva-event[data-status="alert"]')} !== null`));
        assert.deepEqual(await clipCheck(dialog), [], mode + " gallery clipped");
        check(mode + ": critical status has a static text indicator", await ev(`${dom(dialog, ' .eu-sync-plate')}.textContent.trim().length > 0 && getComputedStyle(${dom(dialog, ' .eu-sync-plate')}).animationName === "none"`));
        await shot(mode + "-demo-heat");
        await click(dialog + ' [data-option="missing"]');
        check(mode + ": missing GPU sensor shows no data, not zero or a nominal sensor", await ev(`${dom(dialog, ' .eva-magi-metric:nth-child(4)')}.dataset.status === "unknown" && ${dom(dialog, ' .eva-magi-card:nth-child(2)')}.dataset.status === "partial"`));
        await shot(mode + "-demo-missing");
        const next = mode === "original" ? "mono" : "original";
        await click(dialog + ' [data-option="' + next + '"]');
        check(mode + ": switching demo palette leaves main theme unchanged", await ev(`${dom(dialog)}.dataset.eva === "${next}" && document.documentElement.dataset.eva === "${mode}" && getComputedStyle(${dom(dialog)}).getPropertyValue("--eu-accent").trim() !== getComputedStyle(document.documentElement).getPropertyValue("--eu-accent").trim()`));
        await ev(`${dom(dialog, ' input[type="range"]')}.focus()`);
        for (const type of ["keyDown", "keyUp"]) await command("Input.dispatchKeyEvent", { type, key: "Home", code: "Home", windowsVirtualKeyCode: 36 });
        check(mode + ": keyboard scrubs demo", await ev(`${dom(dialog, ' output')}.textContent .startsWith("0 / 60 ")`));
        for (const type of ["keyDown", "keyUp"]) await command("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
        await waitFor("!document.querySelector('dialog.eva-demo')");
        check(mode + ": Escape closes demo; live model and original xterm stay mounted", await ev("window.term[0] === window.__evaOriginalTerm && window.mods.evaHud.model === window.__evaLiveModel"));
        await ev("window._loadTheme(window.edex.themes.read('tron'))");
        await waitFor(`getComputedStyle(${dom(hud)}).display === "none"`);
        check(mode + ": exits EVA cleanly without reinitializing terminal", await ev("window.term[0] === window.__evaOriginalTerm"));
    }
    const snapshots = calls.filter(call => call.method === "telemetry.snapshot");
    assert.ok(snapshots.every(call => JSON.stringify(call.params.topics) === '["disks"]'),
        "Only the established filesystem disk snapshot is expected");
    check("no new snapshot polling; filesystem disk snapshot remains intact", snapshots.length > 0);
    assert.deepEqual(errors, [], "uncaught page exceptions");
    check("no uncaught renderer exceptions", true);
    fs.writeFileSync(path.join(target, "checks.json"), JSON.stringify(checking, null, 2));
}
async function runAi(contexts) {
    await command("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await command("Page.navigate", { url: "http://" + address + "/index.html?ai" });
    await waitFor('window.edexCommands?.has("ai-assistant.explain-selection") && !!window.term?.[0]?.term');
    check("AI " + manifest.version + " loaded through the real iframe, capability and command registry",
        await ev('document.querySelector("iframe.plugin-sandbox-frame").sandbox.value === "allow-scripts allow-modals"'));
    const frames = (await command("Page.getFrameTree")).frameTree.childFrames;
    const frame = frames.find(node => node.frame.url.endsWith("/plugin-sandbox.html"));
    assert.ok(frame, "sandbox frame exists");
    const contextId = contexts.get(frame.frame.id);
    assert.ok(contextId, "sandbox CDP context");
    const frameEval = async expression => {
        const response = await command("Runtime.evaluate", { expression, contextId, returnByValue: true, awaitPromise: true });
        if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
        return response.result.value;
    };
    async function waitFrame(expression) {
        const until = Date.now() + 10000;
        while (Date.now() < until) {
            const result = await frameEval(expression);
            if (result) return result;
            await sleep(60);
        }
        throw new Error("Sandbox timeout: " + expression);
    }
    async function clickInFrame(selector) {
        const point = await frameEval(`(() => {
            const el = document.querySelector(${JSON.stringify(selector)});
            el.scrollIntoView({block:"nearest"});
            const r = el.getBoundingClientRect();
            const x = r.x + r.width / 2, y = r.y + r.height / 2;
            return {x,y,ok:el.contains(document.elementFromPoint(x,y))};
        })()`);
        assert.ok(point.ok, selector + " is not visible/clickable");
        const origin = await ev('(() => {const r=document.querySelector("iframe.plugin-sandbox-frame").getBoundingClientRect();return {x:r.x,y:r.y};})()');
        for (const type of ["mousePressed", "mouseReleased"]) {
            await command("Input.dispatchMouseEvent", { type, x: point.x + origin.x, y: point.y + origin.y, button: "left", clickCount: 1 });
        }
    }
    async function setField(selector, value) {
        await frameEval(`(() => {
            const field = document.querySelector(${JSON.stringify(selector)});
            field.value = ${JSON.stringify(value)};
            field.dispatchEvent(new Event("input", { bubbles: true }));
        })()`);
    }
    const ready = () => waitFrame('document.querySelector("#ai-send")?.disabled === false');
    const changeDestination = async target => { await setField("#ai-base-url", target); await ready(); };
    async function submit(prompt) {
        await ready();
        await frameEval(`document.querySelector("#ai-input").value = ${JSON.stringify(prompt)}`);
        await clickInFrame("#ai-send");
    }
    await ev('window.edexCommands.get("ai-assistant.open").run()');
    await waitFrame('!!document.querySelector("#ai-assistant")');
    const testPacket = packet(0);
    testPacket.gpu.gpus[0].name = "fixture-private-device";
    push(testPacket);
    await waitFor("window.edex.telemetry.freshness().cpu > 0");
    await ev(`(() => {
        const hud = window.mods.evaHud, m = hud.model = new window.EvaTelemetry.Model(), now = Date.now();
        const p = ${JSON.stringify(testPacket)};
        for (let second=0; second<=40; second++) {
            p.cpu.load = second >= 5 && second <= 28 ? 97 : 38;
            m.record(p, now - (40-second)*1000);
        }
        hud.draw();
    })()`);
    await submit("recent alerts");
    await waitFrame('document.querySelector("#ai-tool-review")?.hidden === false');
    const responseLanguage = language === "ru" ? "Russian (ru)" : "English (en)";
    const chatSystem = modelRequests[0].body.messages[0].content;
    check(language + ": normal chat sends interface language without replacing custom prompt",
        chatSystem.startsWith("Keep my custom prompt.\n\n") &&
        chatSystem.includes("Interface language: " + responseLanguage) &&
        chatSystem.includes("unless the user explicitly requests another response language"));
    const shown = await frameEval('document.querySelector("#ai-review-data").textContent');
    const alertData = JSON.parse(shown);
    check("MAGI exact preview is live, with sustained events and a bounded graph",
        alertData.source === "live_magi" && alertData.events.some(e => e.state === "alert") && alertData.graph.samples.length > 10);
    check("no diagnostic data is sent before approval, and no raw identifiers are shown",
        modelRequests.length === 1 && !shown.includes("fixture-private") && !JSON.stringify(modelRequests[0]).includes("secondsAgo"));
    check("preview names exact configured destination", (await frameEval('document.querySelector("#ai-review-target").textContent')).includes(provider));
    await shot("AI-MAGI-review");
    await clickInFrame("#ai-review-send");
    await waitFrame('document.querySelector("#ai-send")?.disabled === false');
    check("approval sends exactly the displayed JSON through the capability",
        modelRequests.length === 2 && modelRequests[1].body.messages.at(-1).content === shown &&
        modelRequests[1].body.tools.every(tool => tool.function.name.startsWith("get_")));
    check("diagnostic turns are not written into durable history", !JSON.stringify(savedHistory).includes("live_magi"));

    await submit("app health");
    await waitFrame('document.querySelector("#ai-tool-review")?.hidden === false');
    const health = JSON.parse(await frameEval('document.querySelector("#ai-review-data").textContent'));
    check("health preview shows connection, freshness and only aggregate plugin errors",
        health.backend === "connected" && health.telemetry.cpu.secondsAgo >= 0 && health.plugins.invalid === 1 &&
        !JSON.stringify(health).includes("fixture-private"));
    await clickInFrame("#ai-review-deny");
    await waitFrame('document.querySelector("#ai-send")?.disabled === false');
    check("denied health stays local, and a fresh question does not resend MAGI context",
        !JSON.stringify(modelRequests[2]).includes("live_magi") && !JSON.stringify(modelRequests[3]).includes("secondsAgo") &&
        modelRequests[3].body.messages.at(-1).content.includes("declined"));

    await submit("app health again");
    await waitFrame('document.querySelector("#ai-tool-review")?.hidden === false');
    await clickInFrame("#ai-stop");
    await waitFrame('document.querySelector("#ai-tool-review")?.hidden === true');
    await sleep(120);
    check("Stop cancels approval without a follow-up request", modelRequests.length === 5);
    await clickInFrame(".modal_buttons button:last-child");
    await waitFrame('!document.querySelector("#ai-assistant")');

    await ev(`(async () => {
        const terminal = window.term[0].term;
        await new Promise(done => terminal.write(${JSON.stringify("\r\nERROR FIXTURE_SECRET_SAMPLE\r\n")}, done));
        terminal.select(0, terminal.buffer.active.cursorY - 1, "ERROR FIXTURE_SECRET_SAMPLE".length);
        window.openCommandPalette();
        const query = document.getElementById("commandPalette");
        query.value = " ${language === "ru" ? "объяснить выделенное" : "explain selected"}".trim();
        query.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await click("#commandPalette-results li[data-command-index]");
    await waitFrame('document.querySelector("#ai-selection-review")?.hidden === false');
    check("the real command palette passes only the selected xterm text without sending it",
        (await frameEval('document.querySelector("#ai-selection-text").value')) === "ERROR FIXTURE_SECRET_SAMPLE" && modelRequests.length === 5);
    await frameEval(`(() => {
        const text = document.querySelector("#ai-selection-text");
        text.value = text.value.replace("FIXTURE_SECRET_SAMPLE","[removed]");
        text.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await shot("AI-selection-review");
    await clickInFrame("#ai-selection-send");
    await waitFrame('document.querySelector("#ai-selection-answer").textContent.includes("Fixture explanation")');
    const explanation = modelRequests.at(-1);
    check("only edited text reaches the named provider, with no tool access or chat history",
        modelRequests.length === 6 && explanation.url === provider + "/chat/completions" &&
        explanation.body.messages.length === 2 && !explanation.body.tools &&
        explanation.body.messages[1].content.includes("ERROR [removed]") && !JSON.stringify(explanation).includes("FIXTURE_SECRET_SAMPLE"));
    check(language + ": terminal explanation uses the same interface language without chat prompt",
        explanation.body.messages[0].content.includes("Interface language: " + responseLanguage) &&
        !explanation.body.messages[0].content.includes("Keep my custom prompt.") &&
        !explanation.body.messages[0].content.includes("explicitly requests another"));
    check("terminal is untouched and selected content is not written to history",
        terminalWrites === 0 && !JSON.stringify(savedHistory).includes("FIXTURE_SECRET_SAMPLE"));
    check("legacy key and history were not used", !JSON.stringify(modelRequests).includes("OLD_UNSCOPED_"));
    await frameEval('document.querySelector("#ai-legacy").open = true');
    await waitFrame('document.querySelector("#ai-legacy-text").textContent.includes("OLD_UNSCOPED_HISTORY")');
    check("legacy archive is local only", !JSON.stringify(modelRequests).includes("OLD_UNSCOPED_HISTORY"));
    await frameEval('document.querySelector("#ai-legacy").open = false');

    await submit("network stats");
    await waitFrame('document.querySelector("#ai-tool-review")?.hidden === false');
    const aggregate = await frameEval('document.querySelector("#ai-review-data").textContent');
    check("system info is aggregated and waits for approval",
        JSON.parse(aggregate).interfaceCount === 1 && JSON.parse(aggregate).interfacesWithIpv4 === 1 &&
        !/192\.0\.2|fixture-private/.test(aggregate) && modelRequests.at(-1).body.messages.at(-1).role === "user");
    await clickInFrame("#ai-review-send");
    await ready();
    check("system info sends only the exact approved result; it is not saved",
        modelRequests.at(-1).body.messages.at(-1).content === aggregate && !JSON.stringify(savedHistory).includes("interfacesWithIpv4"));

    await setField("#ai-api-key", "KEY_FOR_A_ONLY");
    await setField("#ai-temperature", "0");
    await clickInFrame("#ai-save");
    await ready();
    await submit("FIRST_ADDRESS_ONLY");
    await ready();
    check("0 temperature is sent unchanged, and the scoped key is used at A",
        modelRequests.at(-1).body.temperature === 0 && modelRequests.at(-1).headers.Authorization === "Bearer KEY_FOR_A_ONLY");
    const countBeforeInvalid = modelRequests.length;
    await setField("#ai-temperature", "2.5");
    await submit("INVALID_TEMP");
    check("out-of-range temperature prevents a request", modelRequests.length === countBeforeInvalid);
    await setField("#ai-temperature", "0");

    // Same host, different unsaved base path: every path of sending must use B without A's key or history.
    await changeDestination(otherProvider);
    await clickInFrame("#ai-models-btn");
    await waitFrame('document.querySelector("#ai-models-list option, #ai-models option")?.value === "mock-model"');
    check("unsaved destination edit isolates the key for /models",
        modelRequests.at(-1).url === otherProvider + "/models" && !modelRequests.at(-1).headers.Authorization);
    await clickInFrame("#ai-selection-send");
    await ready();
    check("unsaved destination edit isolates terminal explanations", modelRequests.at(-1).url === otherProvider + "/chat/completions" &&
        !modelRequests.at(-1).headers.Authorization && !JSON.stringify(modelRequests.at(-1)).includes("FIRST_ADDRESS_ONLY"));
    await submit("SECOND_ADDRESS_ONLY");
    await ready();
    check("unsaved destination edit isolates ordinary chat", modelRequests.at(-1).url === otherProvider + "/chat/completions" &&
        !modelRequests.at(-1).headers.Authorization && modelRequests.at(-1).body.messages.length === 2);
    await changeDestination("https://PROVIDER.test:443/v1/");
    await submit("RETURN_TO_FIRST_ADDRESS");
    await ready();
    check("normalized equivalent URL restores only A's history and key", modelRequests.at(-1).url === provider + "/chat/completions" &&
        modelRequests.at(-1).headers.Authorization === "Bearer KEY_FOR_A_ONLY" &&
        JSON.stringify(modelRequests.at(-1)).includes("FIRST_ADDRESS_ONLY") &&
        !/SECOND_ADDRESS_ONLY|interfacesWithIpv4/.test(JSON.stringify(modelRequests.at(-1))));

    await changeDestination(longProvider);
    await submit("AFTER_LONG_HISTORY");
    await ready();
    const bounded = modelRequests.at(-1).body.messages;
    const serialized = JSON.stringify(bounded);
    check("long history is bounded and retains whole tool exchanges",
        bounded.length <= 102 && Buffer.byteLength(serialized) < 51000 && !/ORPHAN_HEAD|INCOMPLETE_TURN|OLD_TURN_0 /.test(serialized) &&
        bounded.filter(m => m.role === "tool").length > 0 &&
        bounded.filter(m => m.role === "tool").every((m) =>
            bounded[bounded.indexOf(m) - 1]?.tool_calls?.[0]?.id === m.tool_call_id));

}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
    cdp?.close();
    if (chrome?.pid && chrome.exitCode === null && chrome.signalCode === null) {
        const exit = new Promise(resolve => chrome.once("exit", resolve));
        chrome.kill();
        await exit;
    }
    for (const client of wss.clients) client.terminate();
    wss.close();
    dev.close();
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
});
