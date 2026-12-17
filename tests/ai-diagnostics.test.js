const test = require("node:test");
const assert = require("node:assert/strict");
const { alerts, health, selectedText } = require("../src/classes/appDiagnostics.js");
const { Model } = require("../src/classes/evaTelemetry.js");

test("recent alerts exposes only bounded numeric data and shows missing samples", () => {
    const m = new Model();
    for (let second = 0; second <= 32; second++) {
        const gpu = second < 23 ? [{ name: "DEVICE NAME PRIVATE", temperature: 95 }] : [];
        m.record({ gpu: { gpus: gpu } }, second * 1000);
    }
    const result = alerts(m, "gpuTemp", 32000);
    assert.deepEqual(result.events.map(event => event.state), ["unknown", "alert"]);
    assert.ok(result.graph.samples.length <= 61 * 2);
    assert.equal(result.graph.currentValue, null);
    assert.deepEqual(Object.keys(result.events[0]), ["metric", "state", "secondsAgo", "value"]);
    assert.ok(!JSON.stringify(result).includes("PRIVATE"));
    assert.deepEqual(alerts(m, "not-a-metric", 32000), { available: false, reason: "unsupported_metric" });
    assert.equal(alerts(null, "cpu", 32000).reason, "live_magi_not_running");
});

test("series gaps get explicit null, zero remains zero", () => {
    const m = new Model();
    m.record({ cpu: {load: 19} }, 1000);
    m.record({ cpu: {load: 0} }, 6000);
    assert.deepEqual(alerts(m, "cpu", 6000).graph.samples, [
        { secondsAgo: 5, value: 19 }, { secondsAgo: 2.5, value: null }, { secondsAgo: 0, value: 0 }
    ]);
});

test("app health distinguishes stale, fresh and never observed without exposing raw errors", () => {
    const input = {
        connected: false, now: 10000, received: { cpu: 6500, gpu: 9900, "SECRET key": 9999 },
        pluginStatus: { discovery: "list_failed", loaded: 2, invalid: 3, loadFailed: 1, runtimeErrors: 1001, error: "PRIVATE" }
    };
    const summary = health(input);
    assert.equal(summary.backend, "disconnected");
    assert.equal(summary.telemetry.cpu.state, "stale");
    assert.equal(summary.telemetry.gpu.state, "fresh");
    assert.equal(summary.telemetry.mem.state, "not_observed");
    assert.equal(summary.plugins.runtimeErrors, 999);
    assert.ok(!/SECRET|PRIVATE/.test(JSON.stringify(summary)));
    assert.equal(health({ ...input, connected: true, performanceMode: true }).telemetry.cpu.state, "fresh");
});

test("terminal selection is bounded, plain text, and never expanded with adjacent output", () => {
    assert.deepEqual(selectedText("\u001b[31mfoo\r\nbar\u0000\u202e"), { text: "foo\nbar", truncated: false });
    assert.deepEqual(selectedText(undefined), { text: "", truncated: false });
    assert.equal(selectedText("x".repeat(9000)).text.length, 8000);
    assert.ok(selectedText("x".repeat(9000)).truncated);
});

test("host diagnostics require the built-in plugin ID and systeminfo permission", async () => {
    const vm = require("node:vm");
    const fs = require("node:fs");
    const path = require("node:path");
    const context = { window: {} };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../src/classes/pluginHost.class.js"), "utf8"), context);
    const handle = context.window.PluginHost.prototype._handleApiCall;
    for (const [id, permissions] of [["other-plugin", ["systeminfo"]], ["ai-assistant", []]]) {
        const record = { plugin: { id }, permissions: new Set(permissions) };
        await assert.rejects(() => handle.call({}, record, "diagnostics.recentAlerts", { metric: "cpu" }), /Missing diagnostics capability/);
        await assert.rejects(() => handle.call({}, record, "diagnostics.appHealth", {}), /Missing diagnostics capability/);
    }
    await assert.rejects(() => handle.call({}, { plugin: { id: "ai-assistant" }, permissions: new Set(["systeminfo", "terminal:write"]) },
        "terminal.readSelection", {}), /Unknown plugin API method/);
});
