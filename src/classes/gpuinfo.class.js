class GpuInfo {
    constructor(parentId) {
        if (!parentId) throw "Missing parameters";

        this.parent = document.getElementById(parentId);
        this.parent.innerHTML += `<div id="mod_gpuinfo">
            <h1>GPU<i id="mod_gpuinfo_name"></i></h1>
            <div class="gpu-row"><span>LOAD</span><progress id="mod_gpuinfo_load" max="100" value="0"></progress><b id="mod_gpuinfo_load_text">--%</b></div>
            <div class="gpu-row"><span>VRAM</span><progress id="mod_gpuinfo_vram" max="100" value="0"></progress><b id="mod_gpuinfo_vram_text">--</b></div>
            <div class="gpu-row"><span>TEMP</span><h2 id="mod_gpuinfo_temp">--°C</h2></div>
        </div>`;

        this.update();
        this.updater = setInterval(() => this.update(), window.edexPoll(2000));
    }

    async update() {
        try {
            const gpus = await window.edex.gpu.info();
            const gpu = gpus && gpus[0];
            if (!gpu) return;

            document.getElementById("mod_gpuinfo_name").innerText = gpu.name ? ` · ${gpu.name}` : "";

            const load = gpu.utilization == null ? 0 : gpu.utilization;
            document.getElementById("mod_gpuinfo_load").value = load;
            document.getElementById("mod_gpuinfo_load_text").innerText = gpu.utilization == null
                ? "N/A"
                : `${Math.round(load)}%`;

            if (gpu.memoryTotal) {
                const used = gpu.memoryUsed || 0;
                const percent = Math.round((100 * used) / gpu.memoryTotal);
                document.getElementById("mod_gpuinfo_vram").value = percent;
                document.getElementById("mod_gpuinfo_vram_text").innerText =
                    `${(used / 1024).toFixed(1)}/${(gpu.memoryTotal / 1024).toFixed(1)} GB`;
            } else {
                document.getElementById("mod_gpuinfo_vram_text").innerText = "N/A";
            }

            document.getElementById("mod_gpuinfo_temp").innerText = gpu.temperature == null
                ? "--°C"
                : `${Math.round(gpu.temperature)}°C`;
        } catch (error) {
            console.warn("GPU widget error", error);
        }
    }

    destroy() {
        clearInterval(this.updater);
    }
}

module.exports = {
    GpuInfo
};
