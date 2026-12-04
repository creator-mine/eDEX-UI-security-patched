class Thermals {
    constructor(parentId) {
        if (!parentId) throw "Missing parameters";

        this.parent = document.getElementById(parentId);
        this.parent.innerHTML += `<div id="mod_thermals">
            <h1>${window.t("widget.thermals", "THERMALS")}</h1>
            <div class="thermal-row"><span>CPU</span><h2 id="mod_thermals_cpu">--°C</h2></div>
            <div class="thermal-row"><span>GPU</span><h2 id="mod_thermals_gpu">--°C</h2></div>
        </div>`;

        this.update();
        this.updater = setInterval(() => this.update(), window.edexPoll(3000));
    }

    async update() {
        try {
            const [cpu, gpus] = await Promise.all([
                window.si.cpuTemperature().catch(() => null),
                window.edex.gpu.info().catch(() => null)
            ]);

            const cpuTemp = cpu
                ? (cpu.main ?? (Array.isArray(cpu.cores) && cpu.cores.length ? Math.max(...cpu.cores) : null))
                : null;
            document.getElementById("mod_thermals_cpu").innerText = cpuTemp == null
                ? "N/A"
                : `${Math.round(cpuTemp)}°C`;

            const gpuTemp = gpus && gpus[0] ? gpus[0].temperature : null;
            document.getElementById("mod_thermals_gpu").innerText = gpuTemp == null
                ? "N/A"
                : `${Math.round(gpuTemp)}°C`;
        } catch (error) {
            console.warn("Thermals widget error", error);
        }
    }

    destroy() {
        clearInterval(this.updater);
    }
}

module.exports = {
    Thermals
};
