const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { History, windows } = require("../src/windows/history");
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
    history.push(start, { cpu: 0, gpu: null }, start);
    history.push(start + 1000, { cpu: 20, ram: 80 }, start + 1000);
    history.push(start + 2000, { cpu: 40 }, start + 2000);
    assert.deepEqual(history.series("60s", "cpu", start + 2000), [[start, 0], [start + 1000, 20], [start + 2000, 40]]);
    assert.deepEqual(history.series("7d", "cpu", start + 2000), [[start, 20]]);
    assert.deepEqual(history.series("7d", "gpu", start + 2000), []);
    history.flush(start + 2500);
    const reloaded = new History(cache, start + 3000);
    assert.equal(reloaded.push(start + 2000, {cpu: 100}, start + 3000), false);
    assert.deepEqual(reloaded.series("7d", "ram", start + 3000), [[start, 80]]);
});

test("history is time- and size-bounded, including after clock changes or bad storage", () => {
    const now = 1_800_000_000_000;
    const cache = store();
    cache.setItem("edex-nova-hardware-history-v1", "x".repeat(421000));
    const history = new History(cache, now);
    assert.deepEqual(history.series("60s", "cpu", now), []);
    for (let at = now; at < now + 9 * 86400_000; at += 300000) history.push(at, {cpu: 33}, at);
    const end = now + 9 * 86400_000;
    assert.ok(history.series("7d", "cpu", end).length > 500);
    for (const w of windows) assert.ok(history.series(w.key, "cpu", end).length <= w.seconds * 1000 / w.width + 1);
    assert.equal(history.push(now, {cpu: 10}, end), false);
    assert.equal(history.push(end + 120000, {cpu: 10}, end), false);
    assert.equal(history.push(end, {cpu: "invalid"}, end), false);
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
