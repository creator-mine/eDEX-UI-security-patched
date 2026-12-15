class GpuInfo {
    constructor(parentId) {
        if (!parentId) throw "Missing parameters";

        this.parent = document.getElementById(parentId);
        this.parent.innerHTML += `<div id="mod_gpuinfo">
            <h1>${window.t("widget.gpu", "GPU")}<i id="mod_gpuinfo_name"></i></h1>
            <div class="gpu-row"><span>${window.t("widget.load", "LOAD")}</span><progress id="mod_gpuinfo_load" max="100" value="0"></progress><b id="mod_gpuinfo_load_text">--%</b></div>
            <div class="gpu-row"><span>${window.t("widget.vram", "VRAM")}</span><progress id="mod_gpuinfo_vram" max="100" value="0"></progress><b id="mod_gpuinfo_vram_text">--</b></div>
            <div class="gpu-row"><span>${window.t("widget.temp", "TEMP")}</span><h2 id="mod_gpuinfo_temp">--°C</h2></div>
        </div>`;

        // Push subscription for the `gpu` telemetry topic.
        this.unsubscribe = window.edex.telemetry.subscribe(["gpu"], snapshot => {
            if (snapshot.gpu) this.update(snapshot.gpu.gpus || []);
        });
    }

    update(gpus) {
        try {
            const gpu = gpus && gpus[0];
            if (!gpu) return;

            document.getElementById("mod_gpuinfo_name").innerText = gpu.name ? ` • ${gpu.name}` : "";

            const load = gpu.utilization == null ? 0 : gpu.utilization;
            document.getElementById("mod_gpuinfo_load").value = load;
            document.getElementById("mod_gpuinfo_load_text").innerText = gpu.utilization == null
                ? window.t("widget.na", "N/A")
                : `${Math.round(load)}%`;

            if (gpu.memoryTotal) {
                const used = gpu.memoryUsed || 0;
                const percent = Math.round((100 * used) / gpu.memoryTotal);
                document.getElementById("mod_gpuinfo_vram").value = percent;
                document.getElementById("mod_gpuinfo_vram_text").innerText =
                    `${(used / 1024).toFixed(1)}/${(gpu.memoryTotal / 1024).toFixed(1)} GB`;
            } else {
                document.getElementById("mod_gpuinfo_vram_text").innerText = window.t("widget.na", "N/A");
            }

            document.getElementById("mod_gpuinfo_temp").innerText = gpu.temperature == null
                ? "--°C"
                : `${Math.round(gpu.temperature)}°C`;
        } catch (error) {
            console.warn("GPU widget error", error);
        }
    }

    destroy() {
        if (this.unsubscribe) this.unsubscribe();
    }
}

module.exports = {
    GpuInfo
};
