// Runs the staged application, including real xterm, in Chromium with local-only
// mock Tauri IPC and backend frames. No daemon, user profile or Windows required.
// npm run web:stage && CHROME_BIN=chromium node tests/eva-chromium.js [output-dir]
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
const dev = http.createServer((req, res) => {
    const requested = path.resolve(root, "." + decodeURIComponent(new URL(req.url, "http://localhost").pathname));
    if (!requested.startsWith(root + path.sep)) return res.writeHead(404).end();
    try {
        res.writeHead(200, {
            "Content-Type": types[path.extname(requested)] || "application/octet-stream",
            "Content-Security-Policy": csp
        });
        res.end(fs.readFileSync(requested));
    } catch { res.writeHead(404).end(); }
});
const wss = new WebSocketServer({ server: dev });
const peers = new Set();
const calls = [];
let theme = "evangelion", language = "ru", address, chrome, cdp;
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
                    layout: { left: ["clock"], right: ["evaHud", "gpuinfo", "diskusage", "thermals"] } } };
            break;
        case "telemetry.setTopics": session.topics = params.topics; break;
        case "telemetry.snapshot": result = packet(0); break;
        case "system.info": result = { cpu: { cores: 8, manufacturer: "Demo", brand: "Mock" }, networkInterfaces: [] }; break;
        case "terminal.create": result = { id: 1, wsUrl: "ws://" + address + "/pty" }; break;
        case "fs.readdir": case "plugins.list": result = []; break;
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
    chrome = spawn(process.env.CHROME_BIN || "chromium", ["--headless", "--no-sandbox", "--disable-dev-shm-usage",
        "--no-first-run", "--disable-background-networking", "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
        "--remote-debugging-port=0", "--user-data-dir=" + profile, "about:blank"], { stdio: "ignore" });
    let debugPort;
    for (let i = 0; i < 80 && !debugPort; i++) {
        await sleep(100);
        try { debugPort = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch {}
        if (chrome.exitCode !== null) throw new Error("Chromium exited " + chrome.exitCode);
    }
    assert.ok(debugPort, "Chromium DevTools port");
    const page = (await (await fetch("http://127.0.0.1:" + debugPort + "/json/list")).json()).find(entry => entry.type === "page");
    cdp = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { cdp.once("open", resolve); cdp.once("error", reject); });
    const errors = [];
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
    await command("Page.enable");
    await command("Runtime.enable");
    await command("Page.addScriptToEvaluateOnNewDocument", { source: `
        window.__EDEX_SHELL__ = ${JSON.stringify({ version: "4.1.1-eva-preview", platform: "win32",
            username: "Preview", paths, assetsData, argv: ["--nointro"], wsUrl: "ws://" + address + "/rpc" })};
        window.__TAURI__ = { core: {
            invoke: async command => command === "shell_dash_presence" ? { hardware: false, security: false } :
                command === "shell_get_displays" ? [] : null,
            convertFileSrc: value => "assets/fonts/" + value.split("\\\\").pop()
        }, event: { listen: async () => () => {} } };
    ` });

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
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
    cdp?.close();
    if (chrome && chrome.exitCode === null) {
        const exit = new Promise(resolve => chrome.once("exit", resolve));
        chrome.kill();
        await exit;
    }
    for (const client of wss.clients) client.terminate();
    wss.close();
    dev.close();
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
});
