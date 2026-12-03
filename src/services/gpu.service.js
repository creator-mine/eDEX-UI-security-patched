// GPU metrics service (main process).
// Keeps a single long-running `nvidia-smi --loop` process and shares its
// latest sample with every widget. Falls back to a one-shot query or
// systeminformation if the stream is unavailable.

const { execFile, spawn } = require("child_process");
const { app } = require("electron");

function parseNvidiaOutput(output) {
    return output
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(line => line && !/utilization/i.test(line))
        .map(line => {
            const [name, utilization, memoryUsed, memoryTotal, temperature] = line.split(",").map(part => part.trim());
            return {
                vendor: "NVIDIA",
                name,
                utilization: Number.isFinite(Number(utilization)) ? Number(utilization) : null,
                memoryUsed: Number.isFinite(Number(memoryUsed)) ? Number(memoryUsed) : null,
                memoryTotal: Number.isFinite(Number(memoryTotal)) ? Number(memoryTotal) : null,
                temperature: Number.isFinite(Number(temperature)) ? Number(temperature) : null,
                source: "nvidia-smi-stream"
            };
        });
}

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

    return parseNvidiaOutput(output).map(gpu => ({ ...gpu, source: "nvidia-smi" }));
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
    let stream = null;
    let streamBuffer = "";
    let streamData = null;
    let restartTimer = null;
    let streamDisabled = false;
    let streamHadData = false;
    let quitting = false;

    function startStream() {
        if (stream || streamDisabled || quitting) return;

        try {
            stream = spawn("nvidia-smi", [
                "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu",
                "--format=csv,noheader,nounits",
                "--loop=2"
            ], { windowsHide: true });

            stream.stdout.setEncoding("utf8");
            stream.stdout.on("data", chunk => {
                streamBuffer += chunk;
                const lines = streamBuffer.split(/\r?\n/);
                streamBuffer = lines.pop() || "";

                for (const line of lines) {
                    if (!line.trim()) continue;
                    const gpus = parseNvidiaOutput(line);
                    if (gpus.length > 0) {
                        streamHadData = true;
                        streamData = gpus;
                        cache = { time: Date.now(), data: gpus };
                    }
                }
            });

            stream.on("error", () => {
                stream = null;
                streamDisabled = true;
            });

            stream.on("exit", () => {
                stream = null;
                if (quitting) return;
                if (!streamHadData) {
                    streamDisabled = true;
                    return;
                }
                if (!restartTimer) {
                    restartTimer = setTimeout(() => {
                        restartTimer = null;
                        startStream();
                    }, 10000);
                }
            });
        } catch (error) {
            stream = null;
            streamDisabled = true;
        }
    }

    startStream();

    app.on("before-quit", () => {
        quitting = true;
        if (restartTimer) clearTimeout(restartTimer);
        if (stream) {
            try {
                stream.kill();
            } catch (error) {
                // ignore
            }
            stream = null;
        }
    });

    ipcMain.handle("edex:gpu:info", async () => {
        if (streamData && Date.now() - cache.time < 10000) {
            return streamData;
        }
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
