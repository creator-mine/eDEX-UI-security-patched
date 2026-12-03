// Generic HTTP proxy for trusted plugins with the "network" permission.
// Requests go through the main process so the renderer CSP and API keys stay out of the page.

const { ipcMain } = require("electron");

const ALLOWED_PROTOCOLS = new Set(["http:", "https:"]);

function register({ ipcMain }) {
    const streamControllers = new Map();

    ipcMain.handle("edex:net:fetch", async (event, request) => {
        if (!request || typeof request.url !== "string") {
            throw new Error("Invalid network request");
        }

        let url;
        try {
            url = new URL(request.url);
        } catch (error) {
            throw new Error("Invalid URL");
        }

        if (!ALLOWED_PROTOCOLS.has(url.protocol)) {
            throw new Error("Only http:// and https:// requests are allowed");
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), Number(request.timeout) || 120000);

        try {
            const response = await fetch(url, {
                method: request.method || "GET",
                headers: request.headers && typeof request.headers === "object" ? request.headers : {},
                body: request.body,
                signal: controller.signal
            });

            const body = await response.text();

            return {
                ok: response.ok,
                status: response.status,
                headers: Object.fromEntries(response.headers.entries()),
                body
            };
        } catch (error) {
            const cause = error && error.cause && error.cause.message ? error.cause.message : null;
            throw new Error(`Network request to ${url.origin} failed: ${cause || (error && error.message) || error}`);
        } finally {
            clearTimeout(timeout);
        }
    });

    ipcMain.on("edex:net:stream", async (event, id, request) => {
        if (typeof id !== "string" || !request || typeof request.url !== "string") return;

        let url;
        try {
            url = new URL(request.url);
        } catch (error) {
            if (!event.sender.isDestroyed()) event.sender.send(`edex:net:stream-error-${id}`, "Invalid URL");
            return;
        }

        if (!ALLOWED_PROTOCOLS.has(url.protocol)) {
            if (!event.sender.isDestroyed()) event.sender.send(`edex:net:stream-error-${id}`, "Only http:// and https:// requests are allowed");
            return;
        }

        const controller = new AbortController();
        streamControllers.set(id, controller);
        let finished = false;

        const finish = (channel, payload) => {
            if (finished) return;
            finished = true;
            streamControllers.delete(id);
            if (!event.sender.isDestroyed()) event.sender.send(channel, payload);
        };

        try {
            const response = await fetch(url, {
                method: request.method || "GET",
                headers: request.headers && typeof request.headers === "object" ? request.headers : {},
                body: request.body,
                signal: controller.signal
            });

            if (!response.ok) {
                const body = await response.text();
                finish(`edex:net:stream-error-${id}`, `HTTP ${response.status}: ${body.slice(0, 300)}`);
                return;
            }

            if (!response.body) {
                finish(`edex:net:stream-end-${id}`);
                return;
            }

            const reader = response.body.getReader();
            const decoder = new TextDecoder();

            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                if (event.sender.isDestroyed()) {
                    controller.abort();
                    break;
                }
                if (value) {
                    event.sender.send(`edex:net:stream-chunk-${id}`, decoder.decode(value, { stream: true }));
                }
            }

            finish(`edex:net:stream-end-${id}`);
        } catch (error) {
            if (controller.signal.aborted) {
                finish(`edex:net:stream-error-${id}`, "Aborted");
            } else {
                const cause = error && error.cause;
                const detail = cause
                    ? [cause.code, cause.message].filter(Boolean).join(" ")
                    : (error && error.message) || String(error);
                finish(`edex:net:stream-error-${id}`, `Network request to ${url.origin} failed: ${detail || "unknown error"}`);
            }
        }
    });

    ipcMain.on("edex:net:stream-abort", (event, id) => {
        const controller = streamControllers.get(id);
        if (controller) controller.abort();
    });
}

module.exports = { register };
