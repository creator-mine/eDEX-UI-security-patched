(function (root) {
    "use strict";
    const cadenceMs = Object.freeze({ cpu: 1000, mem: 1500, disks: 2000, gpu: 2000, thermals: 3000, battery: 3000 });
    const reading = value => typeof value === "number" && Number.isFinite(value) ? value : null;

    // Envelopes stay atomic through IPC; a newer CPU packet cannot refresh a GPU packet.
    function snapshot(hardware, now = Date.now()) {
        const current = {};
        const factor = hardware.performanceMode === true ? 3 : 1;
        for (const [topic, interval] of Object.entries(cadenceMs)) {
            const sample = hardware[topic];
            if (Number.isSafeInteger(sample?.at) && sample.at <= now && now - sample.at <= interval * factor * 2.5) {
                current[topic] = sample;
            }
        }
        const cpu = current.cpu?.value;
        const memory = current.mem?.value;
        const gpus = current.gpu?.value;
        const thermals = current.thermals?.value;
        const highest = key => {
            const values = (Array.isArray(gpus) ? gpus : []).map(gpu => reading(gpu?.[key])).filter(n => n !== null);
            return values.length ? Math.max(...values) : null;
        };
        const metrics = {
            cpu: reading(cpu?.load),
            ram: reading(memory?.used) !== null && reading(memory?.total) > 0 ? 100 * memory.used / memory.total : null,
            gpu: highest("utilization"),
            cpuTemp: reading(thermals?.cpuTemp),
            gpuTemp: highest("temperature")
        };
        return {
            fresh: Object.keys(current).length > 0,
            view: {
                cpu, memory, gpus, cpuTemp: thermals?.cpuTemp, components: thermals?.components,
                volumes: current.disks?.value, battery: current.battery?.value
            },
            metrics,
            samples: {
                cpu: { at: current.cpu?.at, value: metrics.cpu },
                ram: { at: current.mem?.at, value: metrics.ram },
                gpu: { at: current.gpu?.at, value: metrics.gpu },
                cpuTemp: { at: current.thermals?.at, value: metrics.cpuTemp },
                gpuTemp: { at: current.gpu?.at, value: metrics.gpuTemp }
            }
        };
    }

    const api = { snapshot };
    if (typeof module === "object" && module.exports) module.exports = api;
    else root.DashboardHardware = api;
})(globalThis);
