const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { History, windows } = require("../src/windows/history");
const { snapshot } = require("../src/windows/hardwareTelemetry");
const historySamples = (at, data) => Object.fromEntries(Object.entries(data).map(([key, value]) => [key, { at, value }]));
const root = path.join(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const store = () => {
    const m = new Map();
    return {getItem: key => m.get(key), setItem: (key, value) => m.set(key, value)};
};

test("history aggregates old samples and preserves explicit zero vs missing", () => {
    const cache = store();
    const start = 1_800_000_000_000;
    const history = new History(cache, start);
    history.push(historySamples(start, { cpu: 0, gpu: null }), start);
    history.push(historySamples(start + 1000, { cpu: 20, ram: 80 }), start + 1000);
    history.push(historySamples(start + 2000, { cpu: 40 }), start + 2000);
    assert.deepEqual(history.series("60s", "cpu", start + 2000), [[start, 0], [start + 1000, 20], [start + 2000, 40]]);
    assert.deepEqual(history.series("7d", "cpu", start + 2000), [[start, 20]]);
    assert.deepEqual(history.series("7d", "gpu", start + 2000), []);
    history.flush(start + 2500);
    const reloaded = new History(cache, start + 3000);
    assert.equal(reloaded.push(historySamples(start + 2000, {cpu: 100}), start + 3000), false);
    assert.deepEqual(reloaded.series("7d", "ram", start + 3000), [[start, 80]]);
});

test("history is time- and size-bounded, including after clock changes or bad storage", () => {
    const now = 1_800_000_000_000;
    const cache = store();
    cache.setItem("edex-nova-hardware-history-v1", "x".repeat(421000));
    const history = new History(cache, now);
    assert.deepEqual(history.series("60s", "cpu", now), []);
    for (let at = now; at < now + 9 * 86400_000; at += 300000) history.push(historySamples(at, {cpu: 33}), at);
    const end = now + 9 * 86400_000;
    assert.ok(history.series("7d", "cpu", end).length > 500);
    for (const w of windows) assert.ok(history.series(w.key, "cpu", end).length <= w.seconds * 1000 / w.width + 1);
    assert.equal(history.push(historySamples(now, {cpu: 10}), end), false);
    assert.equal(history.push(historySamples(end + 120000, {cpu: 10}), end), false);
    assert.equal(history.push(historySamples(end, {cpu: "invalid"}), end), false);
});

test("hardware bridge stamps only the topics present in each daemon packet", async () => {
    let now = 1_800_000_000_000;
    const firstAt = now;
    const timers = [];
    const published = [];
    let receive;
    const window = {
        edex: {
            dashboard: {
                presence: async () => ({ hardware: true }),
                publish: async (channel, delta) => published.push([channel, JSON.parse(JSON.stringify(delta))])
            },
            telemetry: { subscribe: (_, fn) => { receive = fn; return () => {}; } },
            system: { info: async () => ({ cpu: {} }) },
            backend: { rpc: async () => null }
        },
        settings: { performanceMode: true }
    };
    vm.runInNewContext(read("src/classes/dashboardBridge.class.js"), {
        window, Date: { now: () => now },
        setTimeout: (callback, delay) => timers.push([callback, delay]),
        console
    });
    window.dashboardBridge.start();
    await new Promise(resolve => setImmediate(resolve));
    receive({ gpu: { gpus: [{ temperature: 95 }] }, battery: { hasBattery: null, percent: null, acConnected: null } });
    now += 25;
    receive({ cpu: { load: 0 } });
    await timers.find(([, delay]) => delay === 150)[0]();
    const [channel, delta] = published.at(-1);
    assert.equal(channel, "hardware");
    assert.equal(delta.cpu.at, firstAt + 25);
    assert.equal(delta.gpu.at, firstAt);
    assert.equal(delta.battery.at, firstAt);
    assert.equal(delta.performanceMode, true);
    assert.deepEqual(delta.battery.value, { hasBattery: null, percent: null, isCharging: null, acOnline: null });
});

test("old temperatures are unavailable to live display, history and alarms when CPU is fresh", () => {
    const now = 1_800_000_012_000;
    const data = {
        cpu: {at: now - 100, value: {load: 0}},
        gpu: {at: now - 9000, value: [{utilization: 95, temperature: 92}]},
        thermals: {at: now - 8000, value: {cpuTemp: 104}},
        battery: {at: now - 4000, value: {hasBattery: true, percent: 0, isCharging: false, acOnline: null}}
    };
    const result = snapshot(data, now);
    assert.equal(result.fresh, true);
    assert.deepEqual(result.metrics, {cpu: 0, ram: null, gpu: null, gpuTemp: null, cpuTemp: null});
    assert.equal(result.view.gpus, undefined);
    assert.equal(result.view.cpuTemp, undefined);
    assert.equal(result.view.battery.percent, 0);
    assert.equal(result.view.battery.acOnline, null);
    assert.equal(result.samples.gpuTemp.at, undefined);
    assert.equal(snapshot({ ...data, performanceMode: true }, now).metrics.gpuTemp, 92);
    assert.equal(snapshot(data, now + 8000).fresh, false);
    assert.equal(snapshot({cpu: {at: now + 4000, value: {load: 100}}}, now).fresh, false);
});

test("history records each fresh topic once, even when observations arrive out of bucket order", () => {
    const start = 1_800_000_000_000;
    const cache = store();
    const history = new History(cache, start);
    const cpu = {at: start + 2000, value: {load: 9}};
    history.push(snapshot({cpu}, start + 2000).samples, start + 2000);
    const gpu = {at: start + 1000, value: [{temperature: 92}]};
    history.push(snapshot({cpu, gpu}, start + 3000).samples, start + 3000);
    assert.equal(history.push(snapshot({cpu, gpu}, start + 3500).samples, start + 3500), false);
    history.push(snapshot({cpu: {...cpu, at: start + 3000, value: {load: 15}}, gpu}, start + 4000).samples, start + 4000);
    assert.deepEqual(history.series("60s", "gpuTemp", start + 4000), [[start + 1000, 92]]);
    assert.deepEqual(history.series("7d", "cpu", start + 4000), [[start, 12]]);
    history.flush(start + 4500);
    const reloaded = new History(cache, start + 4500);
    assert.equal(reloaded.push(snapshot({gpu}, start + 4500).samples, start + 4500), false);
    assert.equal(reloaded.push(snapshot({gpu}, start + 7000).samples, start + 7000), false);
    assert.deepEqual(reloaded.series("60s", "gpuTemp", start + 7000), [[start + 1000, 92]]);
});

test("main terminal widget does not invent a charge level", () => {
    const indicator = {};
    const globals = {
        module: {},
        document: {querySelector: () => indicator},
        window: {t: (_, fallback) => fallback}
    };
    vm.runInNewContext(read("src/classes/sysinfo.class.js"), globals);
    const update = globals.module.exports.Sysinfo.prototype.updateBattery;
    update({hasBattery: null, percent: null, isCharging: null, acConnected: null});
    assert.equal(indicator.textContent, "—");
    update({hasBattery: true, percent: 0, isCharging: false, acConnected: false});
    assert.equal(indicator.textContent, "0%");
});

test("dashboard page CSP and capabilities do not load or grant main/daemon access", () => {
    for (const panel of ["hardware", "security"]) {
        const html = read("src/windows/" + panel + ".html");
        const acl = JSON.parse(read("src-tauri/capabilities/" + panel + ".json"));
        assert.deepEqual(acl.windows, [panel]);
        assert.match(html, /connect-src 'self' ipc: http:\/\/ipc\.localhost;/);
        assert.doesNotMatch(html, /backend\/client|adapter-tauri|__EDEX_SHELL__|\.class\.js/);
        assert.ok(acl.permissions.every(permission => [
            "allow-shell-dash-snapshot", "allow-shell-dash-window", "allow-shell-dash-configure",
            "allow-shell-dash-peer", ...(panel === "security" ? ["allow-shell-dash-security"] : [])
        ].includes(permission)));
    }
});

test("every registered native command has an explicit, per-window grant", () => {
    const declared = [...read("src-tauri/build.rs").matchAll(/"(shell_\w+)"/g)].map(entry => entry[1]);
    const registered = [...read("src-tauri/src/main.rs").matchAll(/(?:commands|dashboard)::(shell_\w+),/g)].map(entry => entry[1]);
    const grants = new Set(["default","hardware","security"].flatMap(file =>
        JSON.parse(read("src-tauri/capabilities/" + file + ".json")).permissions).filter(p => p.startsWith("allow-")));
    assert.deepEqual([...registered].sort(), [...declared].sort());
    assert.deepEqual([...grants].sort(), declared.map(n => "allow-" + n.replaceAll("_", "-")).sort());
});
