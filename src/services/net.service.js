// Generic HTTP proxy for trusted plugins with the "network" permission.
// Requests go through the main process so the renderer CSP and API keys stay out of the page.

const { ipcMain } = require("electron");

const ALLOWED_PROTOCOLS = new Set(["http:", "https:"]);

function register({ ipcMain }) {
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
}

module.exports = { register };
