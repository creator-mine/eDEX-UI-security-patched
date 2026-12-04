// eDEX-UI preload bridge
// Exposes a curated, context-isolated API to the renderer.
// The renderer never gets direct access to Node, Electron internals or ipcRenderer.

const { contextBridge, ipcRenderer, clipboard, webFrame } = require("electron");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const userData = ipcRenderer.sendSync("edex:app:getPathSync", "userData");
const appVersion = ipcRenderer.sendSync("edex:app:getVersionSync");
const appArgv = ipcRenderer.sendSync("edex:app:getArgvSync");

const paths = {
    userData,
    themes: path.join(userData, "themes"),
    keyboards: path.join(userData, "keyboards"),
    fonts: path.join(userData, "fonts"),
    settingsFile: path.join(userData, "settings.json"),
    shortcutsFile: path.join(userData, "shortcuts.json"),
    lastWindowStateFile: path.join(userData, "lastWindowState.json")
};

const assetsRoot = path.join(__dirname, "assets");

function readJSON(file, fallback) {
    try {
        return JSON.parse(fs.readFileSync(file, "utf-8"));
    } catch (e) {
        return fallback;
    }
}

function validName(name) {
    return typeof name === "string" && name.length > 0 &&
        !name.includes("..") && !name.includes("/") && !name.includes("\\");
}

function userFile(dir, name, ext) {
    if (!validName(name)) throw new Error("Invalid resource name");
    return path.join(dir, name + (ext || ""));
}

function listJSON(dir) {
    try {
        return fs.readdirSync(dir).filter(f => f.endsWith(".json")).map(f => f.slice(0, -5));
    } catch (e) {
        return [];
    }
}

// --- subscriptions ---------------------------------------------------------
let subSeq = 0;
const subs = new Map();

function subscribe(channel, cb) {
    const id = ++subSeq;
    const listener = (event, ...args) => cb(...args);
    subs.set(id, { channel, listener });
    ipcRenderer.on(channel, listener);
    return id;
}

function unsubscribe(id) {
    const sub = subs.get(id);
    if (!sub) return;
    ipcRenderer.removeListener(sub.channel, sub.listener);
    subs.delete(id);
}

// --- synchronous values ----------------------------------------------------
const settings = {
    load: () => readJSON(paths.settingsFile, {}),
    save: obj => ipcRenderer.invoke("edex:settings:save", obj)
};

const shortcuts = {
    load: () => readJSON(paths.shortcutsFile, []),
    save: list => ipcRenderer.invoke("edex:shortcuts:save", list),
    register: list => ipcRenderer.invoke("edex:shortcuts:register", list),
    unregisterAll: () => ipcRenderer.invoke("edex:shortcuts:unregisterAll"),
    onTrigger: cb => subscribe("edex:shortcuts:trigger", cb),
    offTrigger: unsubscribe
};

const lastWindowState = {
    load: () => readJSON(paths.lastWindowStateFile, { useFullscreen: true }),
    save: obj => ipcRenderer.invoke("edex:lastWindowState:save", obj)
};

const themes = {
    list: () => listJSON(paths.themes),
    read: name => readJSON(userFile(paths.themes, name, ".json"), null),
    save: (name, data) => ipcRenderer.invoke("edex:themes:save", name, data),
    remove: name => ipcRenderer.invoke("edex:themes:remove", name)
};

const keyboards = {
    list: () => listJSON(paths.keyboards),
    read: name => readJSON(userFile(paths.keyboards, name, ".json"), null),
    getOverride: () => ipcRenderer.invoke("edex:keyboard:getOverride"),
    setOverride: name => ipcRenderer.invoke("edex:keyboard:setOverride", name)
};

const fonts = {
    path: fileName => path.join(paths.fonts, fileName),
    url: fileName => "file:///" + path.join(paths.fonts, fileName).replace(/\\/g, "/"),
    list: () => {
        try {
            return fs.readdirSync(paths.fonts);
        } catch (e) {
            return [];
        }
    }
};

const assets = {
    readText: rel => fs.readFileSync(path.join(assetsRoot, rel), "utf-8"),
    readJSON: rel => JSON.parse(fs.readFileSync(path.join(assetsRoot, rel), "utf-8")),
    path: rel => path.join(assetsRoot, rel),
    url: rel => "assets/" + rel.replace(/\\/g, "/")
};

// --- filesystem ------------------------------------------------------------
const fsApi = {
    readFile: (p, encoding) => ipcRenderer.invoke("edex:fs:readFile", p, encoding),
    writeFile: (p, data, encoding) => ipcRenderer.invoke("edex:fs:writeFile", p, data, encoding),
    readFileSync: (p, encoding) => fs.readFileSync(p, encoding || "utf-8"),
    writeFileSync: (p, data, encoding) => fs.writeFileSync(p, data, encoding || "utf-8"),
    readdirSync: p => fs.readdirSync(p),
    existsSync: p => fs.existsSync(p),
    readdir: p => ipcRenderer.invoke("edex:fs:readdir", p),
    lstat: p => ipcRenderer.invoke("edex:fs:lstat", p),
    stat: p => ipcRenderer.invoke("edex:fs:stat", p),
    exists: p => {
        try {
            return fs.existsSync(p);
        } catch (e) {
            return false;
        }
    },
    watch: (p, cb) => {
        const id = crypto.randomUUID();
        ipcRenderer.on("edex:fs:watch-event-" + id, (event, ev, fileName) => cb(ev, fileName));
        ipcRenderer.send("edex:fs:watch", id, p);
        return id;
    },
    unwatch: id => {
        ipcRenderer.send("edex:fs:unwatch", id);
        ipcRenderer.removeAllListeners("edex:fs:watch-event-" + id);
    }
};

const pathApi = {
    join: (...parts) => path.join(...parts),
    resolve: (...parts) => path.resolve(...parts),
    basename: (p, ext) => path.basename(p, ext),
    dirname: p => path.dirname(p),
    extname: p => path.extname(p),
    normalize: p => path.normalize(p),
    isAbsolute: p => path.isAbsolute(p),
    sep: path.sep
};

// --- application / window --------------------------------------------------
const appApi = {
    version: appVersion,
    argv: appArgv,
    platform: process.platform,
    versions: {
        electron: process.versions.electron,
        chrome: process.versions.chrome,
        node: process.versions.node
    },
    focus: () => ipcRenderer.send("edex:app:focus"),
    quit: () => ipcRenderer.send("edex:app:quit"),
    relaunch: () => ipcRenderer.send("edex:app:relaunch"),
    username: () => ipcRenderer.invoke("edex:app:username"),
    isArchUser: () => ipcRenderer.invoke("edex:app:isArchUser"),
    isArchUserSync: () => {
        try {
            return process.platform === "linux" &&
                fs.readFileSync("/etc/os-release", "utf-8").toLowerCase().includes("arch");
        } catch (e) {
            return false;
        }
    },
    uptime: () => require("os").uptime()
};

const winApi = {
    minimize: () => ipcRenderer.send("edex:win:minimize"),
    isFullScreen: () => ipcRenderer.sendSync("edex:win:isFullScreen"),
    setFullScreen: value => ipcRenderer.send("edex:win:setFullScreen", value),
    isMaximized: () => ipcRenderer.sendSync("edex:win:isMaximized"),
    unmaximize: () => ipcRenderer.send("edex:win:unmaximize"),
    getSize: () => ipcRenderer.sendSync("edex:win:getSize"),
    setSize: (width, height) => ipcRenderer.send("edex:win:setSize", width, height),
    getBounds: () => ipcRenderer.sendSync("edex:win:getBounds"),
    setBounds: bounds => ipcRenderer.send("edex:win:setBounds", bounds),
    toggleDevTools: () => ipcRenderer.send("edex:win:toggleDevTools"),
    setVisualZoomLevelLimits: (min, max) => {
        try {
            webFrame.setVisualZoomLevelLimits(min, max);
        } catch (e) {
            // not fatal
        }
    },
    on: (event, cb) => subscribe("edex:win:event:" + event, cb),
    off: unsubscribe
};

const screenApi = {
    getAllDisplays: () => ipcRenderer.sendSync("edex:screen:getAllDisplays")
};

const clipboardApi = {
    readText: () => clipboard.readText(),
    writeText: text => clipboard.writeText(text)
};

const shellApi = {
    openPath: p => ipcRenderer.invoke("edex:shell:openPath", p),
    openExternal: url => ipcRenderer.invoke("edex:shell:openExternal", url)
};

// --- system information ----------------------------------------------------
const si = {
    call: (prop, ...args) => new Promise(resolve => {
        const id = crypto.randomUUID();
        ipcRenderer.once("systeminformation-reply-" + id, (event, result) => resolve(result));
        ipcRenderer.send("systeminformation-call", prop, id, ...args);
    })
};

// --- terminal --------------------------------------------------------------
const terminal = {
    spawn: () => new Promise(resolve => {
        ipcRenderer.once("ttyspawn-reply", (event, reply) => resolve(reply));
        ipcRenderer.send("ttyspawn", "true");
    }),
    close: port => ipcRenderer.invoke("edex:terminal:close", port),
    send: (port, ...args) => ipcRenderer.send("terminal_channel-" + port, ...args),
    on: (port, cb) => subscribe("terminal_channel-" + port, cb),
    off: unsubscribe
};

const themeApi = {
    getOverride: () => ipcRenderer.invoke("edex:theme:getOverride"),
    setOverride: name => ipcRenderer.invoke("edex:theme:setOverride", name)
};

const updateApi = {
    check: () => ipcRenderer.invoke("edex:update:check")
};

const netstatApi = {
    externalIP: localAddress => ipcRenderer.invoke("edex:netstat:externalIP", localAddress),
    geoIP: ip => ipcRenderer.invoke("edex:netstat:geoIP", ip),
    ping: (addr, port, localAddress) => ipcRenderer.invoke("edex:netstat:ping", addr, port, localAddress)
};

const pluginsApi = {
    list: () => ipcRenderer.invoke("edex:plugins:list"),
    setEnabled: (id, enabled) => ipcRenderer.invoke("edex:plugins:setEnabled", id, enabled),
    openFolder: id => ipcRenderer.invoke("edex:plugins:openFolder", id),
    installFromFolder: () => ipcRenderer.invoke("edex:plugins:installFromFolder"),
    installBundled: name => ipcRenderer.invoke("edex:plugins:installBundled", name),
    getSettings: id => ipcRenderer.invoke("edex:plugins:getSettings", id),
    setSettings: (id, data) => ipcRenderer.invoke("edex:plugins:setSettings", id, data),
    getData: id => ipcRenderer.invoke("edex:plugins:getData", id),
    setData: (id, data) => ipcRenderer.invoke("edex:plugins:setData", id, data)
};

const gpuApi = {
    info: () => ipcRenderer.invoke("edex:gpu:info")
};

const netApi = {
    fetch: request => ipcRenderer.invoke("edex:net:fetch", request),
    stream: (request, handlers) => {
        const id = crypto.randomUUID();
        const cleanup = () => {
            ipcRenderer.removeAllListeners(`edex:net:stream-chunk-${id}`);
            ipcRenderer.removeAllListeners(`edex:net:stream-end-${id}`);
            ipcRenderer.removeAllListeners(`edex:net:stream-error-${id}`);
        };

        ipcRenderer.on(`edex:net:stream-chunk-${id}`, (event, chunk) => {
            if (handlers && handlers.onChunk) handlers.onChunk(chunk);
        });
        ipcRenderer.on(`edex:net:stream-end-${id}`, () => {
            cleanup();
            if (handlers && handlers.onEnd) handlers.onEnd();
        });
        ipcRenderer.on(`edex:net:stream-error-${id}`, (event, message) => {
            cleanup();
            if (handlers && handlers.onError) handlers.onError(message);
        });

        ipcRenderer.send("edex:net:stream", id, request);
        return id;
    },
    abort: id => ipcRenderer.send("edex:net:stream-abort", id)
};

const secretsApi = {
    get: (scope, key) => ipcRenderer.invoke("edex:secrets:get", scope, key),
    set: (scope, key, value) => ipcRenderer.invoke("edex:secrets:set", scope, key, value),
    delete: (scope, key) => ipcRenderer.invoke("edex:secrets:delete", scope, key)
};

const logApi = {
    send: (type, content) => ipcRenderer.send("log", type, content)
};

const api = {
    paths,
    settings,
    shortcuts,
    lastWindowState,
    themes,
    keyboards,
    fonts,
    assets,
    fs: fsApi,
    path: pathApi,
    app: appApi,
    win: winApi,
    screen: screenApi,
    clipboard: clipboardApi,
    shell: shellApi,
    si,
    terminal,
    theme: themeApi,
    update: updateApi,
    netstat: netstatApi,
    plugins: pluginsApi,
    gpu: gpuApi,
    net: netApi,
    secrets: secretsApi,
    log: logApi
};

if (process.contextIsolated) {
    contextBridge.exposeInMainWorld("edex", api);
} else {
    window.edex = api;
}
