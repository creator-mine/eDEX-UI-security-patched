"use strict";

const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const WebSocket = require("ws");

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const profileMarker = ".edex-native-test";

function mainTarget(targets) {
    return Array.isArray(targets) && targets.find(target => {
        if (target.type !== "page" || !target.webSocketDebuggerUrl) return false;
        try {
            const url = new URL(target.url);
            const originOK = (["https:", "http:"].includes(url.protocol) && url.host === "tauri.localhost") ||
                (url.protocol === "tauri:" && url.host === "localhost");
            return originOK && ["/", "/index.html"].includes(url.pathname);
        } catch { return false; }
    });
}

function verifiedProfile(reported, root, token) {
    if (!root || !token || !reported || !path.isAbsolute(reported)) throw new Error("Missing isolated native test profile. Use tests/run-tests.js.");
    const realRoot = fs.realpathSync(root);
    if (fs.readFileSync(path.join(realRoot, profileMarker), "utf8") !== token) throw new Error("Invalid native test profile marker.");
    const actual = fs.realpathSync(reported);
    const relative = path.relative(fs.realpathSync(path.join(realRoot, "appdata")), actual);
    if (!relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
        throw new Error("Refusing to test outside the child application's isolated APPDATA.");
    }
    return actual;
}

async function targetsAt(port) {
    return new Promise((resolve, reject) => {
        const request = http.get({ host: "127.0.0.1", port, path: "/json/list" }, response => {
            if (response.statusCode !== 200) { response.resume(); reject(new Error("CDP HTTP " + response.statusCode)); return; }
            let data = "";
            response.setEncoding("utf8");
            response.on("data", chunk => {
                if (data.length + chunk.length > 1024 * 1024) request.destroy(new Error("CDP target list too large"));
                else data += chunk;
            });
            response.on("error", reject);
            response.on("end", () => { try { resolve(JSON.parse(data)); } catch (error) { reject(error); } });
        });
        request.on("error", reject);
        request.setTimeout(1500, () => request.destroy(new Error("CDP HTTP timeout")));
    });
}

async function connect(port, { onEvent = () => {}, childFailure = () => null, launchTimeoutMs = 30_000 } = {}) {
    if (!/^\d+$/.test(String(port)) || Number(port) < 1 || Number(port) > 65535) {
        throw new Error("Missing or invalid CDP_PORT. Use tests/run-tests.js.");
    }
    const until = Date.now() + launchTimeoutMs;
    let page, last;
    while (Date.now() < until) {
        const failure = childFailure();
        if (failure) throw failure;
        try { page = mainTarget(await targetsAt(port)); if (page) break; }
        catch (error) { last = error; }
        await sleep(250);
    }
    if (!page) throw new Error("Main eDEX-Nova WebView2 target not found" + (last ? ": " + last.message : ""));
    const socketUrl = new URL(page.webSocketDebuggerUrl);
    if (socketUrl.protocol !== "ws:" || socketUrl.port !== String(port) ||
        !["127.0.0.1", "localhost"].includes(socketUrl.hostname) || !socketUrl.pathname.startsWith("/devtools/page/")) {
        throw new Error("Unexpected WebView2 CDP socket address");
    }
    socketUrl.hostname = "127.0.0.1";
    const socket = new WebSocket(socketUrl, { handshakeTimeout: 5000, maxPayload: 16 * 1024 * 1024 });
    let sequence = 0;
    const pending = new Map();
    const settle = (id, error, result) => {
        const entry = pending.get(id);
        if (!entry) return;
        pending.delete(id);
        clearTimeout(entry.timer);
        if (error) entry.reject(error); else entry.resolve(result);
    };
    function failPending(error) { for (const id of pending.keys()) settle(id, error); }
    socket.on("message", raw => {
        let message;
        try { message = JSON.parse(raw); } catch { return; }
        if (message.id !== undefined) {
            settle(message.id, message.error ? new Error(message.error.message) : null, message.result);
        } else onEvent(message);
    });
    socket.on("error", failPending);
    socket.on("close", () => failPending(new Error("WebView2 CDP socket closed")));
    await new Promise((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); });

    function send(method, params = {}) {
        if (socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error("WebView2 CDP socket not open"));
        return new Promise((resolve, reject) => {
            const id = ++sequence;
            const timer = setTimeout(() => settle(id, new Error("CDP timed out: " + method)), 45_000);
            pending.set(id, { resolve, reject, timer });
            socket.send(JSON.stringify({ id, method, params }), error => { if (error) settle(id, error); });
        });
    }
    async function ev(expression) {
        const reply = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
        if (reply.exceptionDetails) throw new Error("eval failed: " + (reply.exceptionDetails.exception?.description || reply.exceptionDetails.text));
        return reply.result?.value;
    }
    async function waitFor(expression, timeoutMs = 30_000, label = expression) {
        const deadline = Date.now() + timeoutMs;
        let error;
        while (Date.now() < deadline) {
            try { const result = await ev(expression); if (result) return result; } catch (e) { error = e; }
            if (socket.readyState !== WebSocket.OPEN) break;
            await sleep(250);
        }
        throw new Error("Timeout waiting for " + label + (error ? ": " + error.message : ""));
    }
    try { await send("Runtime.enable"); await send("Page.enable"); }
    catch (error) { socket.terminate(); throw error; }
    return { send, ev, waitFor, close: () => socket.close() };
}

const ready = "!!(window.edex?.backend?.isOpen() && window.term?.[0]?.socket?.readyState === 1 && window.moduleRegistry && document.getElementById('mod_column_right'))";
async function profileFor(cdp, env = process.env) {
    const reported = await cdp.waitFor("window.edex?.paths?.userData", 30_000, "renderer data path");
    return verifiedProfile(reported, env.EDEX_NATIVE_TEST_ROOT, env.EDEX_NATIVE_TEST_TOKEN);
}

module.exports = { connect, mainTarget, profileFor, profileMarker, ready, sleep, verifiedProfile };
