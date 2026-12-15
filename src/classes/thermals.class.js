class Thermals {
    constructor(parentId) {
        if (!parentId) throw "Missing parameters";

        this.parent = document.getElementById(parentId);
        this.parent.innerHTML += `<div id="mod_thermals">
            <h1>${window.t("widget.thermals", "THERMALS")}</h1>
            <div class="thermal-row"><span>CPU</span><h2 id="mod_thermals_cpu">--°C</h2></div>
            <div class="thermal-row"><span>GPU</span><h2 id="mod_thermals_gpu">--°C</h2></div>
        </div>`;

        // Push subscription for the `thermals` telemetry topic.
        this.unsubscribe = window.edex.telemetry.subscribe(["thermals"], snapshot => {
            if (snapshot.thermals) this.update(snapshot.thermals);
        });
    }

    update(data) {
        try {
            const cpu = data.cpu;
            const cpuTemp = cpu
                ? (cpu.main ?? (Array.isArray(cpu.cores) && cpu.cores.length ? Math.max(...cpu.cores) : null))
                : null;
            document.getElementById("mod_thermals_cpu").innerText = cpuTemp == null
                ? "N/A"
                : `${Math.round(cpuTemp)}°C`;

            const gpuTemp = data.gpuTemp;
            document.getElementById("mod_thermals_gpu").innerText = gpuTemp == null
                ? "N/A"
                : `${Math.round(gpuTemp)}°C`;
        } catch (error) {
            console.warn("Thermals widget error", error);
        }
    }

    destroy() {
        if (this.unsubscribe) this.unsubscribe();
    }
}

module.exports = {
    Thermals
};
