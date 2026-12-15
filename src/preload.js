// eDEX-UI preload — shell bridge only.
// Exposes the native window-shell primitives (window, screen, global shortcuts,
// clipboard, shell.open*, last window state, bundled read-only assets and the
// daemon bootstrap) as `window.edexShell`. The renderer's `window.edex` domain
// client (backend/client.js) merges these with the WebSocket API of edexd.

const { contextBridge, ipcRenderer, clipboard, webFrame } = require("electron");
const fs = require("fs");
const path = require("path");
const os = require("os");

const bootstrap = ipcRenderer.sendSync("edex:shell:bootstrap");
const paths = bootstrap.paths;
const assetsRoot = path.join(__dirname, "assets");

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

const settings = {
    load: () => JSON.parse(JSON.stringify(bootstrap.settings || {}))
};

const lastWindowState = {
    load: () => ipcRenderer.sendSync("edex:shell:lastWindowState:load"),
    save: obj => ipcRenderer.invoke("edex:shell:lastWindowState:save", obj)
};

const fonts = {
    url: fileName => "file:///" + path.join(paths.fonts, fileName).replace(/\\/g, "/"),
    path: fileName => path.join(paths.fonts, fileName),
    list: () => (bootstrap.fonts || []).slice()
};

const assets = {
    readText: rel => fs.readFileSync(path.join(assetsRoot, rel), "utf-8"),
    readJSON: rel => JSON.parse(fs.readFileSync(path.join(assetsRoot, rel), "utf-8")),
    path: rel => path.join(assetsRoot, rel),
    url: rel => "assets/" + rel.replace(/\\/g, "/")
};

const appApi = {
    version: bootstrap.version,
    argv: bootstrap.argv,
    platform: bootstrap.platform,
    versions: bootstrap.versions,
    focus: () => ipcRenderer.send("edex:app:focus"),
    quit: () => ipcRenderer.send("edex:app:quit"),
    relaunch: () => ipcRenderer.send("edex:app:relaunch"),
    username: () => Promise.resolve(bootstrap.username || null),
    isArchUser: () => Promise.resolve(false),
    isArchUserSync: () => false,
    uptime: () => os.uptime()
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
    getAllDisplays: () => ipcRenderer.sendSync("edex:shell:screen:getAllDisplays")
};

const clipboardApi = {
    readText: () => clipboard.readText(),
    writeText: text => clipboard.writeText(text)
};

const shellApi = {
    openPath: p => ipcRenderer.invoke("edex:shell:openPath", p),
    openExternal: url => ipcRenderer.invoke("edex:shell:openExternal", url)
};

const shortcutsApi = {
    register: list => ipcRenderer.invoke("edex:shell:shortcuts:register", list),
    unregisterAll: () => ipcRenderer.invoke("edex:shell:shortcuts:unregisterAll"),
    onTrigger: cb => subscribe("edex:shortcuts:trigger", cb),
    offTrigger: unsubscribe
};

const dialogApi = {
    pickFolder: title => ipcRenderer.invoke("edex:shell:dialog:pickFolder", title)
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

const api = {
    bootstrap: {
        wsUrl: bootstrap.wsUrl,
        version: bootstrap.version,
        argv: bootstrap.argv,
        platform: bootstrap.platform,
        versions: bootstrap.versions,
        paths,
        settings: bootstrap.settings,
        shortcuts: bootstrap.shortcuts,
        themes: bootstrap.themes,
        keyboards: bootstrap.keyboards,
        fonts: bootstrap.fonts,
        overrides: bootstrap.overrides,
        username: bootstrap.username
    },
    paths,
    settings,
    lastWindowState,
    fonts,
    assets,
    path: pathApi,
    app: appApi,
    win: winApi,
    screen: screenApi,
    clipboard: clipboardApi,
    shell: shellApi,
    shortcuts: shortcutsApi,
    dialog: dialogApi
};

if (process.contextIsolated) {
    contextBridge.exposeInMainWorld("edexShell", api);
} else {
    window.edexShell = api;
}
