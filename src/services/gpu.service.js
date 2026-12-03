// GPU metrics service (main process). Uses nvidia-smi when available,
// then falls back to systeminformation's static controller info.

const { execFile } = require("child_process");

function execFileAsync(file, args, timeout = 2500) {
    return new Promise(resolve => {
        execFile(file, args, { timeout, windowsHide: true }, (error, stdout) => {
            if (error) resolve(null);
            else resolve(String(stdout).trim());
        });
    });
}

async function queryNvidiaSmi() {
    const output = await execFileAsync("nvidia-smi", [
        "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu",
        "--format=csv,noheader,nounits"
    ]);

    if (!output) return null;

    return output.split(/\r?\n/).filter(Boolean).map(line => {
        const [name, utilization, memoryUsed, memoryTotal, temperature] = line.split(",").map(part => part.trim());
        return {
            vendor: "NVIDIA",
            name,
            utilization: Number.isFinite(Number(utilization)) ? Number(utilization) : null,
            memoryUsed: Number.isFinite(Number(memoryUsed)) ? Number(memoryUsed) : null,
            memoryTotal: Number.isFinite(Number(memoryTotal)) ? Number(memoryTotal) : null,
            temperature: Number.isFinite(Number(temperature)) ? Number(temperature) : null,
            source: "nvidia-smi"
        };
    });
}

async function querySystemInformation() {
    try {
        const si = require("systeminformation");
        const data = await si.graphics();
        return (data.controllers || []).map(controller => ({
            vendor: controller.vendor || null,
            name: controller.model || null,
            utilization: null,
            memoryUsed: null,
            memoryTotal: controller.vram || null,
            temperature: null,
            source: "systeminformation"
        }));
    } catch (error) {
        return [];
    }
}

function register({ ipcMain }) {
    let cache = { time: 0, data: null };

    ipcMain.handle("edex:gpu:info", async () => {
        if (cache.data && Date.now() - cache.time < 2500) {
            return cache.data;
        }

        const nvidia = await queryNvidiaSmi();
        const data = (nvidia && nvidia.length > 0) ? nvidia : await querySystemInformation();
        cache = { time: Date.now(), data };
        return data;
    });
}

module.exports = { register };
