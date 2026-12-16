(function (root) {
    "use strict";
    const windows = [
        { key: "60s", width: 1000, seconds: 60 },
        { key: "10m", width: 5000, seconds: 600 },
        { key: "1h", width: 60000, seconds: 3600 },
        { key: "24h", width: 300000, seconds: 86400 },
        { key: "7d", width: 900000, seconds: 604800 }
    ];
    const keys = ["cpu", "ram", "gpu", "cpuTemp", "gpuTemp"];
    const number = value => typeof value === "number" && Number.isFinite(value) && value >= -80 && value <= 250;
    const metric = value => number(value) ? Number(value.toFixed(2)) : null;
    const MAX_JSON = 420000;
    function parse(raw, now) {
        try {
            if (typeof raw !== "string" || raw.length > MAX_JSON) return {};
            const parsed = JSON.parse(raw);
            return Object.fromEntries(windows.map(({key, width, seconds}) => {
                const rows = Array.isArray(parsed[key]) ? parsed[key].slice(-(seconds * 1000 / width + 1)) : [];
                return [key, rows.filter(row => Array.isArray(row) && row.length === 1 + keys.length * 2 &&
                    Number.isSafeInteger(row[0]) && row[0] <= now && row[0] % width === 0 &&
                    row[0] >= now - seconds * 1000 - width &&
                    keys.every((_, i) => number(row[2 * i + 1]) &&
                        Number.isSafeInteger(row[2 * i + 2]) && row[2 * i + 2] >= 0 && row[2 * i + 2] <= 900))];
            }));
        } catch { return {}; }
    }
    class History {
        constructor(storage, now = Date.now()) {
            this.storage = storage;
            let stored;
            try { stored = storage.getItem("edex-nova-hardware-history-v1"); } catch { /* optional */ }
            this.rows = parse(stored, now);
            try { this.last = Math.min(now, Number(storage.getItem("edex-nova-hardware-history-last")) || 0); }
            catch { this.last = 0; }
            this.lastWrite = 0;
        }
        push(at, data, now = Date.now()) {
            if (!Number.isSafeInteger(at) || at <= this.last || at > now + 1000 || at < now - 60_000) return false;
            const metrics = keys.map(key => metric(data[key]));
            if (metrics.every(value => value === null)) return false;
            this.last = at;
            for (const {key, width, seconds} of windows) {
                const cut = now - seconds * 1000 - width;
                const point = Math.floor(at / width) * width;
                let rows = this.rows[key] || [];
                const last = rows.at(-1);
                if (last && last[0] > point) continue;
                let row = last?.[0] === point ? last : null;
                if (!row) {
                    row = [point, ...keys.flatMap(() => [0, 0])];
                    rows.push(row);
                }
                for (const [i, value] of metrics.entries()) {
                    if (value === null) continue;
                    const j = 1 + 2 * i;
                    const count = Math.min(row[j + 1] + 1, 900);
                    row[j] += (value - row[j]) / count;
                    row[j + 1] = count;
                }
                rows = rows.filter(r => r[0] >= cut).slice(-(seconds * 1000 / width + 1));
                this.rows[key] = rows;
            }
            if (now - this.lastWrite >= 10000) this.flush(now);
            return true;
        }
        flush(now = Date.now()) {
            this.lastWrite = now;
            try {
                this.storage.setItem("edex-nova-hardware-history-v1", JSON.stringify(this.rows));
                this.storage.setItem("edex-nova-hardware-history-last", String(this.last));
            }
            catch { /* Keep current session history even if storage is unavailable. */ }
        }
        series(range, key, now = Date.now()) {
            const window = windows.find(w => w.key === range) || windows[0];
            const index = keys.indexOf(key);
            if (index < 0) return [];
            const start = now - window.seconds * 1000;
            return (this.rows[window.key] || []).filter(r => r[0] >= start - window.width && r[0] <= now && r[2 + 2 * index] > 0)
                .map(r => [r[0], r[1 + 2 * index]]);
        }
    }
    const api = { History, windows, keys };
    if (typeof module === "object" && module.exports) module.exports = api;
    else root.DashboardHistory = api;
})(globalThis);
