// Shell-only IPC: everything here belongs to the thin window shell (Electron now,
// Tauri later). Business logic lives in the Rust `edexd` daemon and is reached
// directly from the renderer through `window.edex` (see backend/client.js).

const { app, BrowserWindow, screen, shell, globalShortcut, ipcMain, dialog } = require("electron");
const fs = require("fs");
const path = require("path");

function winOf(event) {
    return BrowserWindow.fromWebContents(event.sender);
}

function register({ bootstrap, lastWindowStateFile }) {
    const readState = () => {
        try {
            return JSON.parse(fs.readFileSync(lastWindowStateFile, "utf-8"));
        } catch (e) {
            return {};
        }
    };
    const writeState = state => {
        try {
            fs.writeFileSync(lastWindowStateFile, JSON.stringify(state, null, 4), "utf-8");
        } catch (e) {
            // Window state persistence is best-effort.
        }
    };

    // --- bootstrap / app -----------------------------------------------------
    ipcMain.on("edex:shell:bootstrap", event => {
        event.returnValue = bootstrap;
    });
    ipcMain.on("edex:app:focus", () => app.focus({ steal: true }));
    ipcMain.on("edex:app:quit", () => app.quit());
    ipcMain.on("edex:app:relaunch", () => {
        app.relaunch();
        app.quit();
    });

    // --- last window state ---------------------------------------------------
    ipcMain.on("edex:shell:lastWindowState:load", event => {
        event.returnValue = readState();
    });
    ipcMain.handle("edex:shell:lastWindowState:save", async (event, obj) => {
        const existing = readState();
        const next = { ...existing, ...(obj && typeof obj === "object" ? obj : {}) };
        writeState(next);
        return true;
    });

    // --- filesystem dialog (plugins) ----------------------------------------
    ipcMain.handle("edex:shell:dialog:pickFolder", async (event, title) => {
        const window = winOf(event);
        const result = await dialog.showOpenDialog(window, {
            title: typeof title === "string" && title ? title : "Select a folder",
            properties: ["openDirectory"]
        });
        if (result.canceled || !result.filePaths[0]) return null;
        return result.filePaths[0];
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
    ipcMain.on("edex:shell:screen:getAllDisplays", event => {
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
    ipcMain.handle("edex:shell:shortcuts:register", (event, list) => {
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
    ipcMain.handle("edex:shell:shortcuts:unregisterAll", () => {
        globalShortcut.unregisterAll();
        return true;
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
