// eDEX-UI — thin Electron shell.
// The window, monitor selection, window state persistence, global shortcuts,
// clipboard, dialogs and shell.open* live here. Everything else (telemetry,
// terminals, filesystem, config, plugins, secrets, network) is owned by the
// Rust daemon `edexd`, which the renderer talks to directly over an
// authenticated loopback WebSocket. The same daemon is the core for a future
// Tauri/WebView2 shell.

const signale = require("signale");
const { app, BrowserWindow, dialog } = require("electron");
const path = require("path");
const url = require("url");
const fs = require("fs");
const crypto = require("crypto");
const { spawn } = require("child_process");
const readline = require("readline");
const WebSocket = require("ws");
const ipcService = require("./services/ipc.service.js");

let win = null;
let daemon = null;
let quitting = false;

function crash(message) {
    signale.fatal(message);
    try {
        dialog.showErrorBox("eDEX-UI crashed", String(message));
    } catch (e) {
        // dialog may be unavailable before app ready
    }
    if (daemon && daemon.child && !daemon.child.killed) {
        try { daemon.child.kill(); } catch (e) {}
    }
    process.exit(1);
}

process.on("uncaughtException", e => crash(e && e.stack ? e.stack : e));

signale.start(`Starting eDEX-UI v${app.getVersion()}`);
signale.info(`With Electron ${process.versions.electron} and Chrome ${process.versions.chrome}`);

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
    signale.fatal("Error: Another instance of eDEX is already running. Cannot proceed.");
    app.exit(1);
}

signale.time("Startup");

const userData = app.getPath("userData");
const lastWindowStateFile = path.join(userData, "lastWindowState.json");

// Unset proxy env variables to avoid connection problems on the internal websockets
if (process.env.http_proxy) delete process.env.http_proxy;
if (process.env.https_proxy) delete process.env.https_proxy;

// Bypass GPU acceleration blocklist, trading a bit of stability for a great deal of performance
app.commandLine.appendSwitch("ignore-gpu-blocklist");
app.commandLine.appendSwitch("enable-gpu-rasterization");
app.commandLine.appendSwitch("enable-video-decode");

try {
    fs.mkdirSync(userData);
    signale.info(`Created config dir at ${userData}`);
} catch (e) {
    signale.info(`Base config dir is ${userData}`);
}

function daemonPath() {
    const exe = process.platform === "win32" ? "edexd.exe" : "edexd";
    if (app.isPackaged) {
        return path.join(process.resourcesPath, "edexd", exe);
    }
    return path.join(__dirname, "..", "backend", "target", "release", exe);
}

function examplesDir() {
    if (app.isPackaged) {
        return path.join(process.resourcesPath, "app.asar.unpacked", "plugins", "examples");
    }
    return path.join(__dirname, "plugins", "examples");
}

// Starts the Rust backend and resolves with the handshake { port, token }.
function startDaemon() {
    return new Promise((resolve, reject) => {
        const token = crypto.randomBytes(32).toString("hex");
        const exe = daemonPath();
        const args = [
            "--port", "0",
            "--token", token,
            "--data-dir", userData,
            "--assets-dir", path.join(__dirname, "assets"),
            "--version", app.getVersion(),
            "--parent-pid", String(process.pid)
        ];
        const examples = examplesDir();
        if (fs.existsSync(examples)) args.push("--examples-dir", examples);

        signale.pending("Starting edexd backend...");
        let child;
        try {
            child = spawn(exe, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
        } catch (e) {
            return reject(new Error(`Could not start backend (${exe}): ${e.message}`));
        }

        let settled = false;
        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            try { child.kill(); } catch (e) {}
            reject(new Error("The eDEX-UI backend did not start in time."));
        }, 15000);

        const rl = readline.createInterface({ input: child.stdout });
        rl.on("line", line => {
            if (!settled) {
                try {
                    const msg = JSON.parse(line);
                    if (msg && msg.event === "ready" && msg.port) {
                        settled = true;
                        clearTimeout(timer);
                        resolve({ child, port: msg.port, token, exe });
                        return;
                    }
                } catch (e) {
                    // not the handshake line
                }
            }
            signale.info(`[edexd] ${line}`);
        });
        child.stderr.on("data", chunk => {
            String(chunk).split(/\r?\n/).filter(Boolean).forEach(line => signale.info(line));
        });
        child.on("error", err => {
            if (!settled) {
                settled = true;
                clearTimeout(timer);
                reject(new Error(`Could not start backend (${exe}): ${err.message}`));
            }
        });
        child.on("exit", (code, signal) => {
            signale.error(`Backend exited (code ${code}, signal ${signal})`);
            if (quitting) return;
            if (!settled) {
                settled = true;
                clearTimeout(timer);
                reject(new Error(`The eDEX-UI backend exited during startup (code ${code}).`));
                return;
            }
            daemon = null;
            app.quit();
        });
    });
}

// One-shot RPC to the daemon before the window exists (currently the window-local
// copy of the renderer creates its own WebSocket through backend/client.js).
function rpcOnce(port, token, method, params) {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/?token=${token}`);
        const timer = setTimeout(() => {
            try { ws.terminate(); } catch (e) {}
            reject(new Error(`Backend request timed out: ${method}`));
        }, 8000);
        ws.on("open", () => {
            ws.send(JSON.stringify({ id: 1, method, params: params || {} }));
        });
        ws.on("message", raw => {
            let msg;
            try { msg = JSON.parse(raw.toString()); } catch (e) { return; }
            if (msg.id !== 1) return;
            clearTimeout(timer);
            ws.close();
            if (msg.error) reject(new Error(`Backend error: ${msg.error}`));
            else resolve(msg.result);
        });
        ws.on("error", err => {
            clearTimeout(timer);
            reject(new Error(`Backend connection failed: ${err.message}`));
        });
    });
}

function createWindow(settings, bootstrap) {
    signale.info("Creating window...");

    let lastWindowState = {};
    try {
        lastWindowState = JSON.parse(fs.readFileSync(lastWindowStateFile, "utf-8"));
    } catch (e) {
        lastWindowState = {};
    }

    const displays = require("electron").screen.getAllDisplays();
    const sameBounds = (a, b) => a && b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
    let display = null;
    if (lastWindowState.displayId !== undefined && lastWindowState.displayId !== null) {
        display = displays.find(d => String(d.id) === String(lastWindowState.displayId)) || null;
    }
    // Electron display ids are not stable across restarts; match the saved
    // monitor geometry as a stable fallback.
    if (!display && lastWindowState.displayBounds) {
        display = displays.find(d => sameBounds(d.bounds, lastWindowState.displayBounds)) || null;
    }
    if (!display && !isNaN(settings.monitor)) {
        display = displays[settings.monitor] || null;
    }
    if (!display && lastWindowState.displayBounds) {
        display = require("electron").screen.getDisplayNearestPoint({
            x: lastWindowState.displayBounds.x + Math.round(lastWindowState.displayBounds.width / 2),
            y: lastWindowState.displayBounds.y + Math.round(lastWindowState.displayBounds.height / 2)
        }) || null;
    }
    if (!display) display = require("electron").screen.getPrimaryDisplay();

    const allowWindowed = settings.allowWindowed === true;
    const wantFullscreen = settings.forceFullscreen === true || !allowWindowed || lastWindowState.useFullscreen !== false;

    const intersects = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
    const savedBounds = lastWindowState.bounds;
    const bounds = (!wantFullscreen && savedBounds && savedBounds.width > 0 && savedBounds.height > 0 && intersects(savedBounds, display.bounds))
        ? savedBounds
        : display.bounds;

    win = new BrowserWindow({
        title: "eDEX-UI",
        x: bounds.x,
        y: bounds.y,
        width: bounds.width + (wantFullscreen ? 1 : 0),
        height: bounds.height + (wantFullscreen ? 1 : 0),
        show: false,
        resizable: true,
        movable: settings.allowWindowed || false,
        fullscreen: wantFullscreen,
        autoHideMenuBar: true,
        frame: settings.allowWindowed || false,
        backgroundColor: "#000000",
        webPreferences: {
            devTools: true,
            preload: path.join(__dirname, "preload.js"),
            contextIsolation: true,
            sandbox: false,
            backgroundThrottling: true,
            webSecurity: true,
            nodeIntegration: false,
            nodeIntegrationInSubFrames: false,
            allowRunningInsecureContent: false,
            experimentalFeatures: settings.experimentalFeatures || false
        }
    });

    win.loadURL(url.format({
        pathname: path.join(__dirname, "ui.html"),
        protocol: "file:",
        slashes: true
    }));

    ipcService.attachWindowEvents(win, lastWindowStateFile);

    win.webContents.on("did-fail-load", (event, code, description, validatedURL) => {
        signale.error(`[renderer] did-fail-load ${code} ${description} ${validatedURL}`);
    });
    win.webContents.on("render-process-gone", (event, details) => {
        signale.error(`[renderer] process gone: ${JSON.stringify(details)}`);
    });
    win.webContents.on("preload-error", (event, preloadPath, error) => {
        signale.error(`[preload] ${preloadPath}: ${error}`);
    });
    win.webContents.on("did-finish-load", () => {
        signale.info("[renderer] did-finish-load");
    });

    signale.complete("Frontend window created!");
    win.show();
    if (!settings.allowWindowed) {
        win.setResizable(false);
    }
    if (wantFullscreen && !win.isFullScreen()) {
        win.setFullScreen(true);
    } else if (!wantFullscreen && win.isFullScreen()) {
        win.setFullScreen(false);
    }
    if (!wantFullscreen && lastWindowState.isMaximized) {
        win.maximize();
    }
}

app.on("ready", async () => {
    try {
        const started = await startDaemon();
        daemon = { child: started.child };
        const wsUrl = `ws://127.0.0.1:${started.port}/?token=${started.token}`;
        signale.success("Backend daemon is ready");
        const configBootstrap = await rpcOnce(started.port, started.token, "config.bootstrap");
        const settings = configBootstrap.settings || {};
        const bootstrap = {
            wsUrl,
            version: app.getVersion(),
            argv: process.argv,
            platform: process.platform,
            versions: {
                electron: process.versions.electron,
                chrome: process.versions.chrome,
                node: process.versions.node
            },
            paths: configBootstrap.paths,
            settings,
            shortcuts: configBootstrap.shortcuts || [],
            themes: configBootstrap.themes || {},
            keyboards: configBootstrap.keyboards || {},
            fonts: configBootstrap.fonts || [],
            overrides: configBootstrap.overrides || {},
            username: (() => { try { return require("os").userInfo().username; } catch (e) { return null; } })()
        };
        signale.success("Settings loaded from edexd");
        ipcService.register({ bootstrap, lastWindowStateFile });
        createWindow(settings, bootstrap);
        signale.timeEnd("Startup");
    } catch (e) {
        crash(e && e.message ? e.message : e);
    }
});

app.on("will-quit", () => {
    quitting = true;
    if (daemon && daemon.child && !daemon.child.killed) {
        try { daemon.child.kill(); } catch (e) {}
    }
    daemon = null;
});

app.on("window-all-closed", () => {
    app.quit();
});
