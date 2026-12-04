// Main-process IPC services backing the context-isolated preload bridge.

const { app, BrowserWindow, screen, shell, globalShortcut, ipcMain } = require("electron");
const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const net = require("net");
const https = require("https");

function winOf(event) {
    return BrowserWindow.fromWebContents(event.sender);
}

function validName(name) {
    return typeof name === "string" && name.length > 0 &&
        !name.includes("..") && !name.includes("/") && !name.includes("\\");
}

function register({ userData, appDir }) {
    const settingsFile = path.join(userData, "settings.json");
    const shortcutsFile = path.join(userData, "shortcuts.json");
    const lastWindowStateFile = path.join(userData, "lastWindowState.json");
    const themesDir = path.join(userData, "themes");
    const keyboardsDir = path.join(userData, "keyboards");

    let themeOverride = null;
    let kbOverride = null;

    // --- app ---------------------------------------------------------------
    ipcMain.on("edex:app:getPathSync", (event, name) => {
        event.returnValue = app.getPath(name);
    });
    ipcMain.on("edex:app:getVersionSync", event => {
        event.returnValue = app.getVersion();
    });
    ipcMain.on("edex:app:getArgvSync", event => {
        event.returnValue = process.argv;
    });
    ipcMain.on("edex:app:focus", () => app.focus({ steal: true }));
    ipcMain.on("edex:app:quit", () => app.quit());
    ipcMain.on("edex:app:relaunch", () => {
        app.relaunch();
        app.quit();
    });
    ipcMain.handle("edex:app:username", async () => {
        try {
            return await require("username")();
        } catch (e) {
            return null;
        }
    });
    ipcMain.handle("edex:app:isArchUser", async () => {
        try {
            if (process.platform !== "linux") return false;
            return fs.readFileSync("/etc/os-release", "utf-8").toLowerCase().includes("arch");
        } catch (e) {
            return false;
        }
    });

    // --- settings ----------------------------------------------------------
    ipcMain.handle("edex:settings:save", async (event, obj) => {
        await fsp.writeFile(settingsFile, JSON.stringify(obj, null, 4), "utf-8");
        return true;
    });
    ipcMain.handle("edex:shortcuts:save", async (event, list) => {
        await fsp.writeFile(shortcutsFile, JSON.stringify(list, null, 4), "utf-8");
        return true;
    });
    ipcMain.handle("edex:lastWindowState:save", async (event, obj) => {
        let existing = {};
        try {
            existing = JSON.parse(await fsp.readFile(lastWindowStateFile, "utf-8"));
        } catch (e) {
            existing = {};
        }
        const next = { ...existing, ...(obj && typeof obj === "object" ? obj : {}) };
        await fsp.writeFile(lastWindowStateFile, JSON.stringify(next, null, 4), "utf-8");
        return true;
    });

    // --- themes / keyboards -------------------------------------------------
    ipcMain.handle("edex:themes:save", async (event, name, data) => {
        if (!validName(name)) throw new Error("Invalid theme name");
        await fsp.writeFile(path.join(themesDir, name + ".json"), JSON.stringify(data, null, 4), "utf-8");
        return true;
    });
    ipcMain.handle("edex:themes:remove", async (event, name) => {
        if (!validName(name)) throw new Error("Invalid theme name");
        await fsp.unlink(path.join(themesDir, name + ".json"));
        return true;
    });
    ipcMain.handle("edex:keyboard:getOverride", () => kbOverride);
    ipcMain.handle("edex:keyboard:setOverride", (event, name) => {
        kbOverride = name;
        return true;
    });
    ipcMain.handle("edex:theme:getOverride", () => themeOverride);
    ipcMain.handle("edex:theme:setOverride", (event, name) => {
        themeOverride = name;
        return true;
    });

    // --- filesystem ---------------------------------------------------------
    ipcMain.handle("edex:fs:readFile", (event, p, encoding) => fsp.readFile(p, encoding || "utf-8"));
    ipcMain.handle("edex:fs:writeFile", (event, p, data, encoding) => fsp.writeFile(p, data, encoding || "utf-8"));
    ipcMain.handle("edex:fs:readdir", (event, p) => fsp.readdir(p));
    ipcMain.handle("edex:fs:stat", async (event, p) => {
        const s = await fsp.stat(p);
        return {
            size: s.size,
            mtime: s.mtimeMs,
            atime: s.atimeMs,
            mode: s.mode,
            isDirectory: s.isDirectory(),
            isFile: s.isFile(),
            isSymbolicLink: s.isSymbolicLink()
        };
    });
    ipcMain.handle("edex:fs:lstat", async (event, p) => {
        const s = await fsp.lstat(p);
        return {
            size: s.size,
            mtime: s.mtimeMs,
            atime: s.atimeMs,
            mode: s.mode,
            isDirectory: s.isDirectory(),
            isFile: s.isFile(),
            isSymbolicLink: s.isSymbolicLink()
        };
    });

    const watchers = new Map();
    ipcMain.on("edex:fs:watch", (event, id, p) => {
        try {
            const watcher = fs.watch(p, (ev, fileName) => {
                if (!event.sender.isDestroyed()) {
                    event.sender.send("edex:fs:watch-event-" + id, ev, fileName);
                }
            });
            watchers.set(id, watcher);
        } catch (e) {
            if (!event.sender.isDestroyed()) {
                event.sender.send("edex:fs:watch-event-" + id, "error", String(e));
            }
        }
    });
    ipcMain.on("edex:fs:unwatch", (event, id) => {
        const watcher = watchers.get(id);
        if (watcher) {
            watcher.close();
            watchers.delete(id);
        }
    });

    // --- shell --------------------------------------------------------------
    ipcMain.handle("edex:shell:openPath", (event, p) => shell.openPath(p));
    ipcMain.handle("edex:shell:openExternal", (event, url) => shell.openExternal(url));

    // --- window -------------------------------------------------------------
    ipcMain.on("edex:win:minimize", event => winOf(event)?.minimize());
    ipcMain.on("edex:win:isFullScreen", event => {
        event.returnValue = !!winOf(event)?.isFullScreen();
    });
    ipcMain.on("edex:win:setFullScreen", (event, value) => winOf(event)?.setFullScreen(!!value));
    ipcMain.on("edex:win:isMaximized", event => {
        event.returnValue = !!winOf(event)?.isMaximized();
    });
    ipcMain.on("edex:win:unmaximize", event => winOf(event)?.unmaximize());
    ipcMain.on("edex:win:getSize", event => {
        event.returnValue = winOf(event)?.getSize() || [0, 0];
    });
    ipcMain.on("edex:win:setSize", (event, width, height) => {
        winOf(event)?.setSize(Number(width), Number(height));
    });
    ipcMain.on("edex:win:getBounds", event => {
        event.returnValue = winOf(event)?.getBounds() || { x: 0, y: 0, width: 0, height: 0 };
    });
    ipcMain.on("edex:win:setBounds", (event, bounds) => {
        const win = winOf(event);
        if (!win || !bounds || typeof bounds !== "object") return;
        const current = win.getBounds();
        win.setBounds({
            x: Number.isFinite(bounds.x) ? bounds.x : current.x,
            y: Number.isFinite(bounds.y) ? bounds.y : current.y,
            width: Number.isFinite(bounds.width) && bounds.width > 0 ? bounds.width : current.width,
            height: Number.isFinite(bounds.height) && bounds.height > 0 ? bounds.height : current.height
        });
    });
    ipcMain.on("edex:win:toggleDevTools", event => winOf(event)?.webContents.toggleDevTools());

    // --- screen -------------------------------------------------------------
    ipcMain.on("edex:screen:getAllDisplays", event => {
        event.returnValue = screen.getAllDisplays().map(d => ({
            id: d.id,
            bounds: d.bounds,
            workArea: d.workArea,
            size: d.size,
            scaleFactor: d.scaleFactor,
            rotation: d.rotation
        }));
    });

    // --- global shortcuts ---------------------------------------------------
    ipcMain.handle("edex:shortcuts:register", (event, list) => {
        globalShortcut.unregisterAll();
        if (!Array.isArray(list)) return false;

        list.forEach(cut => {
            if (!cut || !cut.enabled || !cut.trigger) return;

            const send = () => {
                if (!event.sender.isDestroyed()) {
                    event.sender.send("edex:shortcuts:trigger", cut);
                }
            };

            try {
                if (cut.type === "app" && cut.action === "TAB_X") {
                    for (let i = 1; i <= 9; i++) {
                        globalShortcut.register(cut.trigger.replace("X", i), () => {
                            if (!event.sender.isDestroyed()) {
                                event.sender.send("edex:shortcuts:trigger", { ...cut, action: `TAB_${i}` });
                            }
                        });
                    }
                } else {
                    globalShortcut.register(cut.trigger, send);
                }
            } catch (e) {
                // Invalid accelerator, ignore
            }
        });

        return true;
    });
    ipcMain.handle("edex:shortcuts:unregisterAll", () => {
        globalShortcut.unregisterAll();
        return true;
    });

    // --- update checker -----------------------------------------------------
    ipcMain.handle("edex:update:check", async () => {
        const current = app.getVersion();
        const repo = "creator-mine/eDEX-UI-security-patched";
        try {
            const response = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
                headers: { "User-Agent": "eDEX-UI" }
            });
            if (!response.ok) {
                return { current, error: response.status === 404 ? "no-releases" : `HTTP ${response.status}` };
            }
            const release = await response.json();
            return {
                current,
                latest: release.tag_name,
                name: release.name,
                url: release.html_url,
                body: release.body,
                publishedAt: release.published_at
            };
        } catch (e) {
            return { current, error: String(e) };
        }
    });

    // --- netstat ------------------------------------------------------------
    ipcMain.handle("edex:netstat:externalIP", (event, localAddress) => {
        return new Promise(resolve => {
            const options = {
                host: "myexternalip.com",
                port: 443,
                path: "/json",
                method: "GET"
            };
            if (localAddress) options.localAddress = localAddress;

            const req = https.get(options, res => {
                let body = "";
                res.on("data", chunk => { body += chunk; });
                res.on("end", () => {
                    try {
                        resolve(JSON.parse(body).ip || null);
                    } catch (e) {
                        resolve(null);
                    }
                });
            });
            req.on("error", () => resolve(null));
            req.setTimeout(5000, () => {
                req.destroy();
                resolve(null);
            });
        });
    });

    ipcMain.handle("edex:netstat:ping", (event, addr, port, localAddress) => {
        return new Promise(resolve => {
            const started = Date.now();
            const socket = new net.Socket();
            let done = false;

            const finish = result => {
                if (done) return;
                done = true;
                socket.destroy();
                resolve(result);
            };

            socket.setTimeout(2000);
            socket.once("connect", () => finish(Date.now() - started));
            socket.once("timeout", () => finish(null));
            socket.once("error", () => finish(null));

            try {
                socket.connect({
                    host: addr,
                    port: port || 80,
                    localAddress: localAddress || undefined
                });
            } catch (e) {
                finish(null);
            }
        });
    });

    // GeoIP is loaded lazily in the main process so the renderer never touches
    // maxmind/geolite2 native-ish code.
    let geoLookup = null;
    let geoLoading = null;
    const geoCacheDir = path.join(userData, "geoIPcache");

    async function getGeoLookup() {
        if (geoLookup) return geoLookup;
        if (!geoLoading) {
            geoLoading = (async () => {
                try {
                    const geolite2 = require("geolite2-redist");
                    const maxmind = require("maxmind");
                    await geolite2.downloadDbs(geoCacheDir);
                    geoLookup = await geolite2.open("GeoLite2-City", dbPath => maxmind.open(dbPath));
                    return geoLookup;
                } catch (e) {
                    geoLoading = null;
                    throw e;
                }
            })();
        }
        return geoLoading;
    }

    ipcMain.handle("edex:netstat:geoIP", async (event, ip) => {
        try {
            const lookup = await getGeoLookup();
            const result = lookup.get(ip);
            if (!result) return null;
            return {
                country: result.country?.names?.en || null,
                city: result.city?.names?.en || null,
                latitude: result.location?.latitude ?? null,
                longitude: result.location?.longitude ?? null
            };
        } catch (e) {
            return null;
        }
    });
}

function attachWindowEvents(win, lastWindowStateFile) {
    const send = (event, ...args) => {
        if (!win.isDestroyed()) {
            win.webContents.send("edex:win:event:" + event, ...args);
        }
    };

    const readState = () => {
        if (!lastWindowStateFile) return {};
        try {
            return JSON.parse(fs.readFileSync(lastWindowStateFile, "utf-8"));
        } catch (e) {
            return {};
        }
    };
    const writeState = state => {
        if (!lastWindowStateFile) return;
        try {
            fs.writeFileSync(lastWindowStateFile, JSON.stringify(state, null, 4), "utf-8");
        } catch (e) {
            // Window state persistence is best-effort.
        }
    };
    const currentDisplay = () => {
        try {
            return screen.getDisplayMatching(win.getBounds());
        } catch (e) {
            return null;
        }
    };
    const intersects = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

    let saveTimer = null;
    const persist = () => {
        if (win.isDestroyed()) return;
        const state = readState();
        const fullscreen = win.isFullScreen();
        const display = currentDisplay();
        state.useFullscreen = fullscreen;
        state.displayId = display ? String(display.id) : null;
        if (display) {
            state.displayBounds = {
                x: display.bounds.x,
                y: display.bounds.y,
                width: display.bounds.width,
                height: display.bounds.height
            };
        }
        state.isMaximized = win.isMaximized();
        if (!fullscreen) {
            const bounds = win.getBounds();
            state.bounds = { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
        }
        writeState(state);
    };
    const schedulePersist = () => {
        clearTimeout(saveTimer);
        saveTimer = setTimeout(persist, 350);
    };

    win.on("resize", () => {
        send("resize", win.getSize());
        schedulePersist();
    });
    win.on("move", () => schedulePersist());
    win.on("maximize", () => {
        send("maximize");
        schedulePersist();
    });
    win.on("unmaximize", () => {
        send("unmaximize");
        schedulePersist();
    });
    win.on("enter-full-screen", () => {
        send("enter-full-screen");
        persist();
    });
    win.on("leave-full-screen", () => {
        const state = readState();
        const saved = state.bounds;
        try {
            if (saved && saved.width > 0 && saved.height > 0 && intersects(saved, screen.getDisplayMatching(saved).bounds)) {
                win.setBounds(saved);
            } else {
                win.setSize(960, 540);
            }
        } catch (e) {
            // Keep the Electron default bounds.
        }
        send("leave-full-screen");
        schedulePersist();
    });
    win.on("focus", () => send("focus"));
    win.on("blur", () => send("blur"));
    win.on("close", () => {
        clearTimeout(saveTimer);
        persist();
    });
    win.on("closed", () => clearTimeout(saveTimer));

    // Record the resolved startup state (display, fullscreen, bounds).
    setTimeout(persist, 1500);
}

module.exports = {
    register,
    attachWindowEvents
};
