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
                        Number.isSafeInteger(row[2 * i + 2]) && row[2 * i + 2] >= 0 && row[2 * i + 2] <= 900)).sort((a, b) => a[0] - b[0])];
            }));
        } catch { return {}; }
    }
    class History {
        constructor(storage, now = Date.now()) {
            this.storage = storage;
            let stored;
            try { stored = storage.getItem("edex-nova-hardware-history-v1"); } catch { /* optional */ }
            this.rows = parse(stored, now);
            let saved = null;
            try { saved = JSON.parse(storage.getItem("edex-nova-hardware-history-last")); } catch { /* optional */ }
            // Older versions saved a single last CPU batch timestamp. Retain the
            // existing chart, then track the newest sample of each metric separately.
            this.last = Object.fromEntries(keys.map(key => {
                const at = saved?.[key] ?? saved;
                return [key, Number.isSafeInteger(at) && at <= now && at >= 0 ? at : 0];
            }));
            this.lastWrite = 0;
        }
        push(samples, now = Date.now()) {
            const updates = [];
            for (const [i, key] of keys.entries()) {
                const { at, value } = samples[key] || {};
                if (!Number.isSafeInteger(at) || at <= this.last[key] || at > now || at < now - 60_000) continue;
                // Take each packet at most once, even when it reports unavailable.
                this.last[key] = at;
                const measured = metric(value);
                if (measured !== null) updates.push({ at, column: 1 + 2 * i, value: measured });
            }
            if (!updates.length) return false;
            for (const {key, width, seconds} of windows) {
                const cut = now - seconds * 1000 - width;
                const rows = this.rows[key] || [];
                for (const { at, column, value } of updates) {
                    const point = Math.floor(at / width) * width;
                    if (point < cut) continue;
                    // Independent streams can be observed in a different order
                    // across refreshes. Insert into the matching earlier bucket.
                    const index = rows.findLastIndex(row => row[0] <= point);
                    let row = index >= 0 && rows[index][0] === point ? rows[index] : null;
                    if (!row) {
                        row = [point, ...keys.flatMap(() => [0, 0])];
                        rows.splice(index + 1, 0, row);
                    }
                    const count = Math.min(row[column + 1] + 1, 900);
                    row[column] += (value - row[column]) / count;
                    row[column + 1] = count;
                }
                this.rows[key] = rows.filter(r => r[0] >= cut).slice(-(seconds * 1000 / width + 1));
            }
            if (now - this.lastWrite >= 10000) this.flush(now);
            return true;
        }
        flush(now = Date.now()) {
            this.lastWrite = now;
            try {
                this.storage.setItem("edex-nova-hardware-history-v1", JSON.stringify(this.rows));
                this.storage.setItem("edex-nova-hardware-history-last", JSON.stringify(this.last));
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
