// Fixed-shape read-only diagnostics for the built-in AI assistant.
// Never serialize raw telemetry packets, plugin errors or device/interface names.
(function () {
    "use strict";
    const periods = Object.freeze({ cpu: 1000, mem: 1500, gpu: 2000, thermals: 3000, disks: 2000, net: 1000 });
    const selectionLimit = 8000;
    const knownMetric = key => ["cpu", "ram", "gpu", "gpuTemp", "cpuTemp", "disk", "link"].includes(key);
    const validValue = (key, value) => Number.isFinite(value) && value >= 0 &&
        value <= (key === "link" ? 1 : key === "gpuTemp" || key === "cpuTemp" ? 150 : 100);
    const rounded = value => Math.round(value * 10) / 10;
    function alerts(model, metric, now) {
        if (!knownMetric(metric)) return { available: false, reason: "unsupported_metric" };
        if (!model) return { available: false, reason: "live_magi_not_running" };
        model.expire(now);
        const unit = { link: "1=no active local interface; 0=active", cpuTemp: "°C", gpuTemp: "°C" }[metric] || "%";
        const events = model.events.filter(event => knownMetric(event.key) &&
            ["ok", "warn", "alert", "unknown"].includes(event.level) &&
            Number.isFinite(event.time) && now - event.time >= 0 && now - event.time <= 9 * 60_000)
            .slice(0, 12).map(event => ({
                metric: event.key, state: event.level, secondsAgo: rounded((now - event.time) / 1000),
                value: validValue(event.key, event.value) ? rounded(event.value) : null
            }));
        const recent = model.series(metric, now).filter(point => Number.isFinite(point.time) &&
            now - point.time >= 0 && now - point.time <= 60_000).slice(-61);
        const samples = [];
        const gapSeconds = rounded(model.maxGap(metric) / 1000);
        let last = null;
        for (const point of recent) {
            // Explicit null readings and missing time spans are not zeros.
            if (last !== null && point.time - last > model.maxGap(metric)) {
                samples.push({ secondsAgo: rounded((now - last) / 1000 - gapSeconds), value: null });
            }
            samples.push({ secondsAgo: rounded((now - point.time) / 1000),
                value: validValue(metric, point.value) ? rounded(point.value) : null });
            last = point.time;
        }
        const reading = model.status(metric, now);
        return {
            available: true, source: "live_magi", eventWindowSeconds: 540, historyWindowSeconds: 60,
            events, graph: { metric, unit, currentValue: validValue(metric, reading.value) ? rounded(reading.value) : null,
                maximumGapSeconds: gapSeconds, samples }
        };
    }
    function health({ connected, received, performanceMode, pluginStatus, now }) {
        const cadence = performanceMode ? 3 : 1;
        return {
            backend: connected ? "connected" : "disconnected",
            telemetry: Object.fromEntries(Object.entries(periods).map(([key, period]) => {
                const time = received?.[key];
                if (!Number.isFinite(time)) return [key, { state: "not_observed", secondsAgo: null }];
                const age = Math.max(0, now - time);
                return [key, { state: age <= period * cadence * 2.5 ? "fresh" : "stale", secondsAgo: rounded(age / 1000) }];
            })),
            plugins: {
                discovery: ["loading", "ready", "list_failed"].includes(pluginStatus?.discovery) ? pluginStatus.discovery : "loading",
                loaded: boundedCount(pluginStatus?.loaded),
                invalid: boundedCount(pluginStatus?.invalid),
                loadFailed: boundedCount(pluginStatus?.loadFailed),
                runtimeErrors: boundedCount(pluginStatus?.runtimeErrors)
            }
        };
    }
    function boundedCount(value) {
        return Number.isInteger(value) ? Math.min(999, Math.max(0, value)) : 0;
    }
    function selectedText(value) {
        const raw = typeof value === "string" ? value : "";
        // Bound before parsing, keeping only the portion the user can review.
        const text = raw.slice(0, selectionLimit).replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
            .replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "");
        return { text, truncated: raw.length > selectionLimit };
    }
    const api = { periods, alerts, health, selectedText, selectionLimit };
    if (typeof window !== "undefined") window.EDEX_APP_DIAGNOSTICS = api;
    if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
