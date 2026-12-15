const signale = require("signale");
const {app, BrowserWindow, dialog, shell} = require("electron");

process.on("uncaughtException", e => {
    signale.fatal(e);
    dialog.showErrorBox("eDEX-UI crashed", e.message || "Cannot retrieve error message.");
    if (tty) {
        tty.close();
    }
    if (extraTtys) {
        Object.keys(extraTtys).forEach(key => {
            if (extraTtys[key] !== null) {
                extraTtys[key].close();
            }
        });
    }
    process.exit(1);
});

signale.start(`Starting eDEX-UI v${app.getVersion()}`);
signale.info(`With Node ${process.versions.node} and Electron ${process.versions.electron}`);
signale.info(`Renderer is Chrome ${process.versions.chrome}`);

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
    signale.fatal("Error: Another instance of eDEX is already running. Cannot proceed.");
    app.exit(1);
}

signale.time("Startup");

const electron = require("electron");
const ipc = electron.ipcMain;
const path = require("path");
const url = require("url");
const fs = require("fs");
const which = require("which");
const Terminal = require("./classes/terminal.class.js").Terminal;
const ipcService = require("./services/ipc.service.js");
const pluginsService = require("./services/plugins.service.js");
const gpuService = require("./services/gpu.service.js");
const netService = require("./services/net.service.js");
const secretsService = require("./services/secrets.service.js");

ipc.on("log", (e, type, content) => {
    signale[type](content);
});

var win, tty, extraTtys;
const settingsFile = path.join(electron.app.getPath("userData"), "settings.json");
const shortcutsFile = path.join(electron.app.getPath("userData"), "shortcuts.json");
const lastWindowStateFile = path.join(electron.app.getPath("userData"), "lastWindowState.json");
const themesDir = path.join(electron.app.getPath("userData"), "themes");
const innerThemesDir = path.join(__dirname, "assets/themes");
const kblayoutsDir = path.join(electron.app.getPath("userData"), "keyboards");
const innerKblayoutsDir = path.join(__dirname, "assets/kb_layouts");
const fontsDir = path.join(electron.app.getPath("userData"), "fonts");
const innerFontsDir = path.join(__dirname, "assets/fonts");

// Unset proxy env variables to avoid connection problems on the internal websockets
// See #222
if (process.env.http_proxy) delete process.env.http_proxy;
if (process.env.https_proxy) delete process.env.https_proxy;

// Bypass GPU acceleration blocklist, trading a bit of stability for a great deal of performance, mostly on Linux
app.commandLine.appendSwitch("ignore-gpu-blocklist");
app.commandLine.appendSwitch("enable-gpu-rasterization");
app.commandLine.appendSwitch("enable-video-decode");

// Fix userData folder not setup on Windows
try {
    fs.mkdirSync(electron.app.getPath("userData"));
    signale.info(`Created config dir at ${electron.app.getPath("userData")}`);
} catch(e) {
    signale.info(`Base config dir is ${electron.app.getPath("userData")}`);
}
// Create default settings file
if (!fs.existsSync(settingsFile)) {
    fs.writeFileSync(settingsFile, JSON.stringify({
        shell: (process.platform === "win32") ? "powershell.exe" : "bash",
        shellArgs: '',
        cwd: electron.app.getPath("userData"),
        keyboard: "en-US",
        autoKeyboardLayout: true,
        keyboardFollowsSystem: true,
        theme: "tron",
        language: "en",
        termFontSize: 15,
        audio: true,
        audioVolume: 1.0,
        disableFeedbackAudio: false,
        clockHours: 24,
        pingAddr: "1.1.1.1",
        port: 3000,
        nointro: false,
        nocursor: false,
        forceFullscreen: true,
        allowWindowed: false,
        excludeThreadsFromToplist: true,
        hideDotfiles: false,
        fsListView: false,
        layout: {
            left: ["clock", "sysinfo", "hardwareInspector", "cpuinfo", "ramwatcher", "toplist"],
            right: ["netstat", "globe", "conninfo", "gpuinfo", "diskusage", "thermals"]
        },
        experimentalGlobeFeatures: false,
        experimentalFeatures: false,
        performanceMode: false,
        globeMode: "live"
    }, "", 4));
    signale.info(`Default settings written to ${settingsFile}`);
}
// Create default shortcuts file
if (!fs.existsSync(shortcutsFile)) {
    fs.writeFileSync(shortcutsFile, JSON.stringify([
        { type: "app", trigger: "Ctrl+Shift+C", action: "COPY", enabled: true },
        { type: "app", trigger: "Ctrl+Shift+V", action: "PASTE", enabled: true },
        { type: "app", trigger: "Ctrl+Tab", action: "NEXT_TAB", enabled: true },
        { type: "app", trigger: "Ctrl+Shift+Tab", action: "PREVIOUS_TAB", enabled: true },
        { type: "app", trigger: "Ctrl+X", action: "TAB_X", enabled: true },
        { type: "app", trigger: "Ctrl+Shift+S", action: "SETTINGS", enabled: true },
        { type: "app", trigger: "Ctrl+Shift+K", action: "SHORTCUTS", enabled: true },
        { type: "app", trigger: "Ctrl+Shift+F", action: "FUZZY_SEARCH", enabled: true },
        { type: "app", trigger: "Ctrl+Shift+L", action: "FS_LIST_VIEW", enabled: true },
        { type: "app", trigger: "Ctrl+Shift+H", action: "FS_DOTFILES", enabled: true },
        { type: "app", trigger: "Ctrl+Shift+P", action: "KB_PASSMODE", enabled: true },
        { type: "app", trigger: "Ctrl+Shift+I", action: "DEV_DEBUG", enabled: false },
        { type: "app", trigger: "Ctrl+Shift+F5", action: "DEV_RELOAD", enabled: true },
        { type: "shell", trigger: "Ctrl+Shift+Alt+Space", action: "neofetch", linebreak: true, enabled: false }
    ], "", 4));
    signale.info(`Default keymap written to ${shortcutsFile}`);
}
//Create default window state file
if(!fs.existsSync(lastWindowStateFile)) {
    fs.writeFileSync(lastWindowStateFile, JSON.stringify({
        useFullscreen: true
    }, "", 4));
    signale.info(`Default last window state written to ${lastWindowStateFile}`);
}

// Copy default themes & keyboard layouts & fonts
signale.pending("Mirroring internal assets...");
try {
    fs.mkdirSync(themesDir);
} catch(e) {
    // Folder already exists
}
fs.readdirSync(innerThemesDir).forEach(e => {
    fs.writeFileSync(path.join(themesDir, e), fs.readFileSync(path.join(innerThemesDir, e), {encoding:"utf-8"}));
});
try {
    fs.mkdirSync(kblayoutsDir);
} catch(e) {
    // Folder already exists
}
fs.readdirSync(innerKblayoutsDir).forEach(e => {
    fs.writeFileSync(path.join(kblayoutsDir, e), fs.readFileSync(path.join(innerKblayoutsDir, e), {encoding:"utf-8"}));
});
try {
    fs.mkdirSync(fontsDir);
} catch(e) {
    // Folder already exists
}
fs.readdirSync(innerFontsDir).forEach(e => {
    const source = path.join(innerFontsDir, e);
    // Fonts may be grouped in subfolders (e.g. fonts/eva for the Evangelion mode):
    // mirror them recursively. The renderer loads the EVA fonts straight from the
    // app assets, so a missing mirror never breaks the visual mode.
    const target = path.join(fontsDir, e);
    if (fs.statSync(source).isDirectory()) {
        try {
            fs.mkdirSync(target, { recursive: true });
            fs.readdirSync(source).forEach(child => {
                const childSource = path.join(source, child);
                if (fs.statSync(childSource).isFile()) {
                    fs.writeFileSync(path.join(target, child), fs.readFileSync(childSource));
                }
            });
        } catch (e) {
            signale.warn(`Could not mirror font folder ${e}: ${e.message}`);
        }
        return;
    }
    fs.writeFileSync(target, fs.readFileSync(source));
});

// Version history logging
const versionHistoryPath = path.join(electron.app.getPath("userData"), "versions_log.json");
var versionHistory = fs.existsSync(versionHistoryPath) ? require(versionHistoryPath) : {};
var version = app.getVersion();
if (typeof versionHistory[version] === "undefined") {
	versionHistory[version] = {
		firstSeen: Date.now(),
		lastSeen: Date.now()
	};
} else {
	versionHistory[version].lastSeen = Date.now();
}
fs.writeFileSync(versionHistoryPath, JSON.stringify(versionHistory, 0, 2), {encoding:"utf-8"});

function createWindow(settings) {
    signale.info("Creating window...");

    let lastWindowState = {};
    try {
        lastWindowState = JSON.parse(fs.readFileSync(lastWindowStateFile, "utf-8"));
    } catch (e) {
        lastWindowState = {};
    }

    const displays = electron.screen.getAllDisplays();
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
        display = electron.screen.getDisplayNearestPoint({
            x: lastWindowState.displayBounds.x + Math.round(lastWindowState.displayBounds.width / 2),
            y: lastWindowState.displayBounds.y + Math.round(lastWindowState.displayBounds.height / 2)
        }) || null;
    }
    if (!display) display = electron.screen.getPrimaryDisplay();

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
        backgroundColor: '#000000',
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
        pathname: path.join(__dirname, 'ui.html'),
        protocol: 'file:',
        slashes: true
    }));

    ipcService.attachWindowEvents(win, lastWindowStateFile);

    // Renderer diagnostics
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

    signale.watch("Waiting for frontend connection...");
}

app.on('ready', async () => {
    signale.pending(`Loading settings file...`);
    let settings = require(settingsFile);
    signale.pending(`Resolving shell path...`);
    settings.shell = await which(settings.shell).catch(e => { throw(e) });
    signale.info(`Shell found at ${settings.shell}`);
    signale.success(`Settings loaded!`);

    if (!require("fs").existsSync(settings.cwd)) throw new Error("Configured cwd path does not exist.");

    // See #366
    let cleanEnv = await require("shell-env")(settings.shell).catch(e => { throw e; });

    Object.assign(cleanEnv, {
        TERM: "xterm-256color",
        COLORTERM: "truecolor",
        TERM_PROGRAM: "eDEX-UI",
        TERM_PROGRAM_VERSION: app.getVersion()
    }, settings.env);

    signale.pending(`Creating new terminal process on port ${settings.port || '3000'}`);
    tty = new Terminal({
        role: "server",
        shell: settings.shell,
        params: settings.shellArgs || '',
        cwd: settings.cwd,
        env: cleanEnv,
        port: settings.port || 3000
    });
    signale.success(`Terminal back-end initialized!`);
    tty.onclosed = (code, signal) => {
        tty.ondisconnected = () => {};
        signale.complete("Terminal exited", code, signal);
        app.quit();
    };
    tty.onopened = () => {
        signale.success("Connected to frontend!");
        signale.timeEnd("Startup");
    };
    tty.onresized = (cols, rows) => {
        signale.info("Resized TTY to ", cols, rows);
    };
    tty.ondisconnected = () => {
        signale.error("Lost connection to frontend");
        signale.watch("Waiting for frontend connection...");
    };

    // Support for multithreaded systeminformation calls
    process.env.EDEX_PERFORMANCE = settings.performanceMode === true ? "1" : "0";
    signale.pending("Starting multithreaded calls controller...");
    require("./_multithread.js");

    ipcService.register({
        userData: electron.app.getPath("userData"),
        appDir: __dirname
    });

    pluginsService.register({
        ipcMain: ipc,
        userData: electron.app.getPath("userData"),
        appDir: __dirname
    });

    gpuService.register({ ipcMain: ipc });
    netService.register({ ipcMain: ipc });
    secretsService.register({
        ipcMain: ipc,
        userData: electron.app.getPath("userData")
    });

    createWindow(settings);

    // Dynamic TTY allocation: tabs are no longer limited to four extra shells.
    extraTtys = {};
    const basePort = Number(settings.port || 3000) + 2;

    function allocatePort() {
        let port = basePort;
        while (extraTtys[port]) port++;
        return port;
    }

    ipc.on("ttyspawn", (e, arg) => {
        const port = allocatePort();
        signale.pending(`Creating new TTY process on port ${port}`);

        let term;
        try {
            term = new Terminal({
                role: "server",
                shell: settings.shell,
                params: settings.shellArgs || '',
                cwd: tty.tty._cwd || settings.cwd,
                env: cleanEnv,
                port: port
            });
        } catch (error) {
            signale.error(`Failed to create TTY on port ${port}`, error);
            e.sender.send("ttyspawn-reply", "ERROR: " + (error.message || error));
            return;
        }
        signale.success(`New terminal back-end initialized at ${port}`);

        term.onclosed = (code, signal) => {
            term.ondisconnected = () => {};
            term.wss.close();
            signale.complete(`TTY exited at ${port}`, code, signal);
            extraTtys[term.port] = null;
            term = null;
        };
        term.onopened = pid => {
            signale.success(`TTY ${port} connected to frontend (process PID ${pid})`);
        };
        term.onresized = () => {};
        term.ondisconnected = () => {
            term.onclosed = () => {};
            term.close();
            term.wss.close();
            extraTtys[term.port] = null;
            term = null;
        };

        extraTtys[port] = term;
        e.sender.send("ttyspawn-reply", "SUCCESS: " + port);
    });

    ipc.handle("edex:terminal:close", (e, port) => {
        const term = extraTtys[port];
        if (!term) return false;

        try {
            term.onclosed = () => {};
            term.close();
            term.wss.close();
        } catch (error) {
            signale.error(`Failed to close TTY at ${port}`, error);
        }

        extraTtys[port] = null;
        return true;
    });

    // Backend support for theme and keyboard hotswitch lives in services/ipc.service.js.
});

app.on('web-contents-created', (e, contents) => {
    // Prevent creating more than one window
    contents.on('new-window', (e, url) => {
        e.preventDefault();
        shell.openExternal(url);
    });

    // Prevent loading something else than the UI
    contents.on('will-navigate', (e, url) => {
        if (url !== contents.getURL()) e.preventDefault();
    });
});

app.on('window-all-closed', () => {
    signale.info("All windows closed");
    app.quit();
});

app.on('before-quit', () => {
    tty.close();
    Object.keys(extraTtys).forEach(key => {
        if (extraTtys[key] !== null) {
            extraTtys[key].close();
        }
    });
    signale.complete("Shutting down...");
});
