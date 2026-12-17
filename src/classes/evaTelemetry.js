// Device-independent EVA HUD model. The same reducer serves pushed backend
// samples and the opt-in demo. Timestamps are local receipt times, not sensor clocks.
(function () {
    "use strict";

    const groups = [
        { id: "casper", keys: ["cpu", "ram"] },
        { id: "balthasar", keys: ["gpu", "gpuTemp", "cpuTemp"] },
        { id: "melchior", keys: ["disk", "link"] }
    ];
    const metrics = {
        cpu:     { topic: "cpu",      period: 1000, warn: 70, critical: 90,  unit: "%",  max: 100 },
        ram:     { topic: "mem",      period: 1500, warn: 85, critical: 95,  unit: "%",  max: 100 },
        gpu:     { topic: "gpu",      period: 2000, unit: "%",   max: 100 },
        gpuTemp: { topic: "gpu",      period: 2000, warn: 80, critical: 90,  unit: "°C", max: 120 },
        cpuTemp: { topic: "thermals", period: 3000, warn: 85, critical: 95,  unit: "°C", max: 120 },
        disk:    { topic: "disks",    period: 2000, warn: 85, critical: 95,  unit: "%",  max: 100 },
        link:    { topic: "net",      period: 1000, warn: 1, deadband: 0, unit: "", max: 1 }
    };
    const topics = [...new Set(Object.values(metrics).map(metric => metric.topic))];
    const HISTORY = 10 * 60_000;
    const WINDOW = 60_000;
    const ALERT_HOLD = 15_000;
    const RECOVERY_HOLD = 8_000;
    const severity = { unknown: -1, ok: 0, warn: 1, alert: 2 };
    const array = value => Array.isArray(value) ? value : [];
    const percent = value => Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
    const temp = value => Number.isFinite(value) && value > 0 && value <= 120 ? value : null;
    const item = (value, source = "") => ({ value, source });
    function largest(list, measure, identify) {
        let winner = item(null);
        for (const row of array(list)) {
            if (!row) continue;
            const value = measure(row);
            if (value !== null && (winner.value === null || value > winner.value)) winner = item(value, identify(row));
        }
        // The series is the maximum across the available set, not one fixed device.
        return winner;
    }
    function reading(key, packet) {
        switch (key) {
        case "cpu": return item(percent(packet?.load));
        case "ram": {
            const used = packet?.active ?? packet?.used;
            return item(percent(Number.isFinite(used) && packet?.total > 0 ? 100 * used / packet.total : null));
        }
        case "gpu": return largest(packet?.gpus, gpu => percent(gpu.utilization), gpu => gpu.name);
        case "gpuTemp": return largest(packet?.gpus, gpu => temp(gpu.temperature), gpu => gpu.name);
        case "cpuTemp": return item(temp(packet?.cpu?.max));
        case "disk": return largest(packet?.fsSize, disk => disk.size > 0
            ? percent(disk.use ?? (100 * disk.used / disk.size)) : null, disk => disk.mount || disk.fs);
        case "link": {
            const list = array(packet?.interfaces).filter(row => row?.internal === false);
            const up = list.find(row => row.operstate === "up");
            if (up) return item(0, up.iface);
            return item(list.length && list.every(row => row.operstate === "down") ? 1 : null);
        }
        default: return item(null);
        }
    }

    class Model {
        constructor({ cadence = 1 } = {}) {
            this.cadence = cadence;
            this.channels = Object.fromEntries(Object.keys(metrics).map(key => [key, {
                time: null, reading: item(null), level: "ok", pending: null, points: []
            }]));
            this.cores = [];
            this.coreCount = 0;
            this.events = [];
            this.sequence = 0;
        }
        maxGap(key) {
            return metrics[key].period * this.cadence * 2.5;
        }
        record(snapshot, now) {
            for (const [key, metric] of Object.entries(metrics)) {
                if (!Object.hasOwn(snapshot, metric.topic)) continue;
                const channel = this.channels[key];
                if (channel.time !== null && now <= channel.time) continue;
                const pre = channel.time;
                const oldLevel = channel.level;
                const next = reading(key, snapshot[metric.topic]);
                const interrupted = pre !== null && now - pre > this.maxGap(key);
                channel.reading = next;
                channel.time = now;
                if (interrupted || next.value === null) {
                    channel.pending = null;
                    channel.level = "ok";
                }
                if (next.value !== null) {
                    const buffer = metric.deadband ?? (metric.unit === "°C" ? 3 : 5);
                    const critical = metric.critical !== undefined && next.value >= metric.critical - (channel.level === "alert" ? buffer : 0);
                    const warning = metric.warn !== undefined && next.value >= metric.warn - (channel.level !== "ok" ? buffer : 0);
                    const target = critical ? "alert" : warning ? "warn" : "ok";
                    if (target === channel.level) channel.pending = null;
                    else {
                        if (channel.pending?.target !== target) channel.pending = { target, since: now };
                        const hold = severity[target] > severity[channel.level] ? ALERT_HOLD : RECOVERY_HOLD;
                        if (now - channel.pending.since >= hold) {
                            channel.level = target;
                            channel.pending = null;
                            this.events.push({ id: ++this.sequence, key, time: now, level: target, value: next.value, source: next.source });
                        }
                    }
                }
                if (oldLevel !== "ok" && (interrupted || next.value === null)) {
                    const time = interrupted ? pre + this.maxGap(key) : now;
                    this.events.push({ id: ++this.sequence, key, time, level: "unknown", value: null, source: "" });
                }
                channel.points.push({ time: now, value: next.value });
                while (channel.points.length > 720 || channel.points[0]?.time < now - HISTORY) channel.points.shift();
            }
            if (Object.hasOwn(snapshot, "cpu")) {
                const cpu = snapshot.cpu;
                const cores = array(cpu?.cpus);
                this.cores = cores.slice(0, 8).map((core, index) => ({
                    key: "core" + index, label: String(index + 1), value: percent(core?.load)
                }));
                this.coreCount = Number.isInteger(cpu?.cores) && cpu.cores > 0 ? cpu.cores : cores.length;
            }
            this.expire(now);
        }
        expire(now) {
            for (const [key, channel] of Object.entries(this.channels)) {
                if (channel.reading.value === null || now - channel.time <= this.maxGap(key)) continue;
                if (channel.level !== "ok") {
                    this.events.push({ id: ++this.sequence, key, time: channel.time + this.maxGap(key), level: "unknown", value: null, source: "" });
                }
                channel.reading = item(null);
                channel.level = "ok";
                channel.pending = null;
            }
            this.events.sort((a, b) => b.time - a.time || b.id - a.id);
            this.events = this.events.filter(event => event.time >= now - HISTORY + WINDOW).slice(0, 24);
        }
        status(key, now) {
            const channel = this.channels[key];
            return channel.time !== null && now - channel.time <= this.maxGap(key) && channel.reading.value !== null
                ? { ...channel.reading, level: channel.level }
                : { value: null, source: "", level: "unknown" };
        }
        series(key, end) {
            return this.channels[key].points.filter(point => point.time >= end - WINDOW && point.time <= end);
        }
        group(group, now) {
            const entries = group.keys.map(key => ({ key, ...this.status(key, now) }));
            const worst = entries.reduce((a, b) => severity[b.level] > severity[a.level] ? b : a);
            const missing = entries.filter(entry => entry.level === "unknown").length;
            return { entries, worst, missing, level: worst.level === "ok" && missing ? "partial" : worst.level };
        }
    }

    // One deterministic local replay; deliberately no browser, backend or settings access.
    function demo(model, scenario, now, step = 60) {
        for (let second = 0; second <= step; second++) {
            const hot = scenario === "heat" && second >= 17 && second <= 43;
            const lost = scenario === "missing" && second >= 33;
            const cpu = hot ? 93 + Math.sin(second * 0.6) * 3 : 34 + Math.sin(second * 0.41) * 11;
            model.record({
                cpu: { load: cpu, cores: 8, cpus: Array.from({ length: 8 }, (_, i) => ({ load: Math.max(0, Math.min(100, cpu + Math.sin(i + second * 0.53) * 18)) })) },
                mem: { active: 12, total: 32 },
                gpu: lost ? { gpus: [] } : { gpus: [{ name: "DEMO GPU", temperature: hot ? 96 : 56, utilization: hot ? 98 : 43 }] },
                thermals: { cpu: { max: hot ? 98 : 58 } },
                disks: { fsSize: [{ mount: "C:", size: 100, used: 63 }] },
                net: { interfaces: [{ iface: "DEMO", internal: false, operstate: "up" }] }
            }, now - (60 - second) * 1000);
        }
    }

    const api = { Model, metrics, topics, groups, WINDOW, ALERT_HOLD, RECOVERY_HOLD, demo };
    if (typeof window !== "undefined") window.EvaTelemetry = api;
    if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
