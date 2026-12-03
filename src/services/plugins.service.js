// Plugin discovery/installation service (main process).

const { app, BrowserWindow, dialog, shell } = require("electron");
const fs = require("fs/promises");
const path = require("path");

const KNOWN_PERMISSIONS = new Set([
    "systeminfo",
    "fs:read",
    "fs:write",
    "terminal:write",
    "network",
    "settings",
    "secrets",
    "gpu"
]);

function validId(id) {
    return typeof id === "string" && /^[a-z0-9][a-z0-9._-]*$/i.test(id) && !id.includes("..");
}

function validateManifest(manifest) {
    if (!manifest || typeof manifest !== "object") throw new Error("plugin.json must be an object");
    if (!validId(manifest.id)) throw new Error("Invalid or missing plugin id");
    if (typeof manifest.name !== "string" || !manifest.name.trim()) throw new Error("Missing plugin name");
    if (typeof manifest.main !== "string" || manifest.main.includes("..") || path.isAbsolute(manifest.main)) {
        throw new Error("Invalid plugin entry point");
    }
    if (manifest.permissions !== undefined) {
        if (!Array.isArray(manifest.permissions)) throw new Error("permissions must be an array");
        const unknown = manifest.permissions.filter(permission => !KNOWN_PERMISSIONS.has(permission));
        if (unknown.length > 0) throw new Error(`Unknown permissions: ${unknown.join(", ")}`);
    }
    if (manifest.styles !== undefined) {
        if (!Array.isArray(manifest.styles)) throw new Error("styles must be an array");
        if (manifest.styles.some(style => typeof style !== "string" || style.includes("..") || path.isAbsolute(style))) {
            throw new Error("Invalid style path");
        }
    }
    return manifest;
}

function register({ ipcMain, userData, appDir }) {
    const pluginsDir = path.join(userData, "plugins");
    const stateFile = path.join(userData, "plugins.json");
    const settingsFile = path.join(userData, "plugin-settings.json");
    const dataFile = path.join(userData, "plugin-data.json");

    async function ensureDir() {
        await fs.mkdir(pluginsDir, { recursive: true });
    }

    async function readJSON(file, fallback) {
        try {
            return JSON.parse(await fs.readFile(file, "utf-8"));
        } catch (e) {
            return fallback;
        }
    }

    async function writeJSON(file, data) {
        await fs.writeFile(file, JSON.stringify(data, null, 4), "utf-8");
    }

    async function readManifest(dir) {
        const manifest = JSON.parse(await fs.readFile(path.join(dir, "plugin.json"), "utf-8"));
        return validateManifest(manifest);
    }

    ipcMain.handle("edex:plugins:list", async () => {
        await ensureDir();
        const state = await readJSON(stateFile, {});
        const entries = await fs.readdir(pluginsDir, { withFileTypes: true });
        const plugins = [];

        for (const entry of entries) {
            if (!entry.isDirectory()) continue;
            const dir = path.join(pluginsDir, entry.name);

            try {
                const manifest = await readManifest(dir);
                plugins.push({
                    ...manifest,
                    dir,
                    mainPath: path.join(dir, manifest.main),
                    stylePaths: (manifest.styles || []).map(style => path.join(dir, style)),
                    enabled: state[manifest.id] ? state[manifest.id].enabled !== false : true,
                    installedAt: state[manifest.id] ? state[manifest.id].installedAt : null
                });
            } catch (error) {
                plugins.push({
                    id: entry.name,
                    name: entry.name,
                    dir,
                    enabled: false,
                    invalid: true,
                    error: String(error)
                });
            }
        }

        return plugins;
    });

    ipcMain.handle("edex:plugins:setEnabled", async (event, id, enabled) => {
        if (!validId(id)) throw new Error("Invalid plugin id");
        const state = await readJSON(stateFile, {});
        state[id] = { ...(state[id] || {}), enabled: !!enabled };
        await writeJSON(stateFile, state);
        return true;
    });

    ipcMain.handle("edex:plugins:openFolder", async (event, id) => {
        await ensureDir();
        return shell.openPath(id ? path.join(pluginsDir, id) : pluginsDir);
    });

    ipcMain.handle("edex:plugins:installFromFolder", async (event) => {
        const window = BrowserWindow.fromWebContents(event.sender);
        const result = await dialog.showOpenDialog(window, {
            title: "Select a plugin folder",
            properties: ["openDirectory"]
        });

        if (result.canceled || !result.filePaths[0]) return null;

        const source = result.filePaths[0];
        const manifest = await readManifest(source);
        await ensureDir();

        const destination = path.join(pluginsDir, manifest.id);
        await fs.rm(destination, { recursive: true, force: true });
        await fs.cp(source, destination, { recursive: true });

        const state = await readJSON(stateFile, {});
        state[manifest.id] = { enabled: true, installedAt: Date.now() };
        await writeJSON(stateFile, state);

        return { ...manifest, dir: destination, enabled: true };
    });

    ipcMain.handle("edex:plugins:installBundled", async (event, name) => {
        if (!validId(name)) throw new Error("Invalid example name");

        const bundledRoot = app.isPackaged
            ? path.join(process.resourcesPath, "app.asar.unpacked", "plugins", "examples")
            : path.join(appDir, "plugins", "examples");
        const source = path.join(bundledRoot, name);
        const manifest = await readManifest(source);
        await ensureDir();

        const destination = path.join(pluginsDir, manifest.id);
        await fs.rm(destination, { recursive: true, force: true });
        await fs.cp(source, destination, { recursive: true });

        const state = await readJSON(stateFile, {});
        state[manifest.id] = { enabled: true, installedAt: Date.now() };
        await writeJSON(stateFile, state);

        return { ...manifest, dir: destination, enabled: true };
    });

    ipcMain.handle("edex:plugins:getSettings", async (event, id) => {
        if (!validId(id)) throw new Error("Invalid plugin id");
        const all = await readJSON(settingsFile, {});
        return all[id] || {};
    });

    ipcMain.handle("edex:plugins:setSettings", async (event, id, data) => {
        if (!validId(id)) throw new Error("Invalid plugin id");
        const all = await readJSON(settingsFile, {});
        all[id] = data;
        await writeJSON(settingsFile, all);
        return true;
    });

    ipcMain.handle("edex:plugins:getData", async (event, id) => {
        if (!validId(id)) throw new Error("Invalid plugin id");
        const all = await readJSON(dataFile, {});
        return all[id] || {};
    });

    ipcMain.handle("edex:plugins:setData", async (event, id, data) => {
        if (!validId(id)) throw new Error("Invalid plugin id");
        const all = await readJSON(dataFile, {});
        all[id] = data;
        await writeJSON(dataFile, all);
        return true;
    });
}

module.exports = {
    register,
    KNOWN_PERMISSIONS
};
