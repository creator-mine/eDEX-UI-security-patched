const test = require("node:test");
const assert = require("node:assert/strict");
const { Model, groups, topics, demo } = require("../src/classes/evaTelemetry.js");
const cpu = load => ({ cpu: { load } });

test("records only CPU pushes in CPU series, including a real zero", () => {
    const m = new Model();
    m.record(cpu(0), 0);
    m.record({ mem: { active: 0, used: 5, total: 10 } }, 500);
    m.record(cpu(25), 1000);
    m.record(cpu(NaN), 2000);
    assert.deepEqual(m.series("cpu", 2000), [
        { time: 0, value: 0 }, { time: 1000, value: 25 }, { time: 2000, value: null }
    ]);
    assert.equal(m.status("ram", 2000).value, 0);
    assert.equal(m.status("cpu", 2000).level, "unknown");
});

test("15-second dwell, 8-second recovery, distinct hysteresis and no duplicate events", () => {
    const m = new Model();
    for (let s = 0; s <= 14; s++) m.record(cpu(96), s * 1000);
    assert.equal(m.events.length, 0);
    m.record(cpu(96), 15000);
    for (let s = 16; s < 20; s++) m.record(cpu(88), s * 1000);
    assert.equal(m.status("cpu", 19000).level, "alert");
    assert.equal(m.events.length, 1);
    for (let s = 20; s <= 27; s++) m.record(cpu(62), s * 1000);
    assert.equal(m.status("cpu", 27000).level, "alert");
    m.record(cpu(62), 28000);
    assert.deepEqual(m.events.map(e => e.level), ["ok", "alert"]);
});

test("silence is not recovery; slow cadence and bounded history", () => {
    const m = new Model({ cadence: 3 });
    for (let s = 0; s <= 15; s += 3) m.record(cpu(97), s * 1000);
    assert.equal(m.status("cpu", 22000).level, "alert");
    m.expire(22501);
    m.expire(23000);
    assert.equal(m.status("cpu", 23000).level, "unknown");
    assert.deepEqual(m.events.map(e => e.level), ["unknown", "alert"]);
    assert.equal(m.events[0].time, 22500);
    m.record(cpu(97), 30000);
    assert.equal(m.status("cpu", 30000).level, "ok");
    for (let s = 31; s < 800; s++) m.record(cpu(20), s * 1000);
    assert.ok(m.channels.cpu.points.length <= 601);
    assert.ok(m.events.length <= 24);
    assert.ok(m.series("cpu", 799000).length <= 61);
});

test("a gap cancels the alert candidate, even without an intervening render", () => {
    const m = new Model();
    for (let s = 0; s <= 9; s++) m.record(cpu(98), s * 1000);
    m.record(cpu(98), 15000);
    assert.equal(m.events.length, 0);
    assert.equal(m.channels.cpu.pending.since, 15000);
});

test("MAGI picks the hottest reported adapter and leaves null / missing channels unknown", () => {
    const m = new Model();
    m.record({
        mem: { active: 4, total: 8 }, cpu: { load: 12, cores: 2, cpus: [{ load: null }, { load: 0 }] },
        gpu: { gpus: [{ name: "no sensor", utilization: null, temperature: null }, { name: "GPU A", temperature: 60 },
            { name: "GPU B", utilization: 0, temperature: 81 }] },
        disks: { fsSize: [{ use: 99, size: 0 }, { use: 69, size: 100, mount: "C:" }] },
        net: { interfaces: [{ internal: true, operstate: "up" }, { internal: false, operstate: "unknown" }] }
    }, 1000);
    assert.equal(m.status("gpuTemp", 1000).source, "GPU B");
    assert.equal(m.status("gpu", 1000).value, 0);
    assert.equal(m.status("disk", 1000).value, 69);
    assert.equal(m.status("link", 1000).level, "unknown");
    assert.equal(m.group(groups[1], 1000).level, "partial");
    assert.equal(m.group(groups[2], 1000).level, "partial");
    assert.deepEqual(m.cores.map(core => core.value), [null, 0]);
    assert.deepEqual(topics.slice().sort(), ["cpu", "disks", "gpu", "mem", "net", "thermals"]);
});

test("separate reproducible demo scenes actually yield overheat, recovery, and missing sensor", () => {
    const live = new Model(), heat = new Model(), recovered = new Model(), missing = new Model(), nominal = new Model();
    const base = 100000;
    demo(heat, "heat", base, 38);
    demo(recovered, "heat", base);
    demo(missing, "missing", base);
    demo(nominal, "normal", base);
    assert.equal(heat.status("gpuTemp", base - 22000).level, "alert");
    assert.ok(recovered.events.some(event => event.key === "gpuTemp" && event.level === "ok"));
    assert.equal(missing.status("gpuTemp", base).level, "unknown");
    assert.equal(nominal.status("gpuTemp", base).level, "ok");
    assert.equal(live.channels.cpu.points.length, 0);
});
