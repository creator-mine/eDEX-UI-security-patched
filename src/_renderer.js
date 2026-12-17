// Disable eval()
window.eval = function () {
    throw new Error("eval() is disabled for security reasons.");
};
// Security helper :)
window._escapeHtml = text => {
    let map = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#039;'
    };
    return text.replace(/[&<>"']/g, m => {return map[m];});
};
window._encodePathURI = uri => {
    return encodeURI(uri).replace(/#/g, "%23");
};
window._purifyCSS = str => {
    if (typeof str === "undefined") return "";
    if (typeof str !== "string") {
        str = str.toString();
    }
    return str.replace(/[<]/g, "");
};
window._delay = ms => {
    return new Promise((resolve, reject) => {
        setTimeout(resolve, ms);
    });
};

// Initiate basic error handling
window.onerror = (msg, path, line, col, error) => {
    document.getElementById("boot_screen").innerHTML += `${error} :  ${msg}<br/>==> at ${path}  ${line}:${col}`;
};

const DEBUG = window.edex.app.argv.includes("--debug");
const debugLog = (...args) => {
    if (DEBUG) console.log(...args);
};

const path = window.edex.path;
const settingsDir = window.edex.paths.userData;
const themesDir = window.edex.paths.themes;
const keyboardsDir = window.edex.paths.keyboards;
const settingsFile = window.edex.paths.settingsFile;
const shortcutsFile = window.edex.paths.shortcutsFile;

// Load config
window.settings = window.edex.settings.load();
if (window.settings.autoKeyboardLayout === undefined) window.settings.autoKeyboardLayout = true;
if (window.settings.keyboardFollowsSystem === undefined) window.settings.keyboardFollowsSystem = true;
window.shortcuts = window.edex.shortcuts.load();
window.lastWindowState = window.edex.lastWindowState.load();

if (!window.settings.layout) {
    window.settings.layout = window.BUILTIN_MODULES.reduce((layout, module) => {
        (layout[module.slot] = layout[module.slot] || []).push(module.id);
        return layout;
    }, {});
}

window.edexPoll = base => base * (window.settings.performanceMode === true ? 3 : 1);

// Load CLI parameters
if (window.edex.app.argv.includes("--nointro")) {
    window.settings.nointroOverride = true;
} else {
    window.settings.nointroOverride = false;
}
if (window.edex.app.argv.includes("--nocursor")) {
    window.settings.nocursorOverride = true;
} else {
    window.settings.nocursorOverride = false;
}

// Retrieve theme override (hotswitch)
window.edex.theme.getOverride().then(theme => {
    if (theme !== null) {
        window.settings.theme = theme;
        window.settings.nointroOverride = true;
    }
    window._loadTheme(window.edex.themes.read(window.settings.theme));
}).catch(() => {
    window._loadTheme(window.edex.themes.read(window.settings.theme));
});

// Same for keyboard override/hotswitch
window.edex.keyboards.getOverride().then(layout => {
    if (layout !== null) {
        window.settings.keyboard = layout;
        window.settings.nointroOverride = true;
    }
}).catch(() => {});

// EVA visual layer palette: optional "evaTokens" in an EVA theme JSON map to these
// CSS custom properties and are applied as inline variables on <html>, overriding
// the per-variant defaults in assets/css/evangelion.css. Edit them in the theme
// editor (section "EVA palette") or directly in the theme JSON.
const EVA_TOKEN_MAP = {
    bg: "--eu-bg",
    surface: "--eu-surface",
    surface2: "--eu-surface-2",
    accent: "--eu-accent",
    accentInk: "--eu-accent-ink",
    ink: "--eu-ink",
    muted: "--eu-muted",
    ok: "--eu-ok",
    lock: "--eu-lock",
    drift: "--eu-drift",
    alert: "--eu-alert",
    alertInk: "--eu-alert-lift",
    blue: "--eu-blue",
    tint: "--eu-tint",
    grid: "--eu-grid",
    gridStrong: "--eu-grid-strong",
    segOff: "--eu-seg-off",
    glow: "--eu-glow",
    alertGlow: "--eu-alert-glow",
    textGlow: "--eu-text-glow"
};
const EVA_INLINE_TOKENS = Object.values(EVA_TOKEN_MAP).concat(["--color_r", "--color_g", "--color_b"]);

function evaHexToRgb(value) {
    const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(value || "").trim());
    if (!match) return null;
    let hex = match[1];
    if (hex.length === 3) hex = hex.split("").map(c => c + c).join("");
    return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
}

const loadedThemeFonts = new Set();
function loadThemeFont(name) {
    if (!name || loadedThemeFonts.has(name)) return;
    loadedThemeFonts.add(name);
    const file = name.toLowerCase().replace(/ /g, "_") + ".woff2";
    const face = new FontFace(name, `url("${window.edex.fonts.url(file)}")`);
    document.fonts.add(face);
    face.load().catch(() => {
        document.fonts.delete(face);
        loadedThemeFonts.delete(name);
    });
}

const VISUAL_THEME_FIELDS = ["background", "panel", "border", "divider", "text", "heading", "keyboard", "notice", "warning", "chart"];
function applyVisualTheme(root, theme) {
    const active = [];
    for (const key of VISUAL_THEME_FIELDS) {
        const name = "--nova-ui-" + key;
        root.style.removeProperty(name);
        const value = theme.uiColors?.[key];
        if (typeof value !== "string" || !value.trim() || value.length > 100) continue;
        try {
            const color = window.color(value);
            root.style.setProperty(name, color.rgb().string());
            active.push(key);
            if (key === "keyboard") {
                const [r, g, b] = color.rgb().array();
                root.style.setProperty(name + "-r", String(r));
                root.style.setProperty(name + "-g", String(g));
                root.style.setProperty(name + "-b", String(b));
            }
        } catch { /* Leave invalid custom colors unset and use the original theme. */ }
    }
    if (active.length) root.dataset.novaUi = active.join(" ");
    else delete root.dataset.novaUi;
}

// Load UI theme
window._loadTheme = theme => {
    if (!theme) return;

    // "EVA mode": themes can request the Evangelion visual layer (see assets/css/evangelion.css).
    // The JSON only carries the palette and the mode name; the stylesheet is shared by all variants.
    const root = document.documentElement;
    applyVisualTheme(root, theme);
    const evaVariant = theme.eva ? String(theme.eva).replace(/[^a-z0-9-]/gi, "") : "";
    root.classList.toggle("eva-mode", Boolean(evaVariant));
    if (evaVariant) {
        root.dataset.eva = evaVariant;
    } else {
        delete root.dataset.eva;
    }

    // Apply (or clear) the optional EVA palette from the theme JSON.
    EVA_INLINE_TOKENS.forEach(property => root.style.removeProperty(property));
    const evaTokens = evaVariant && theme.evaTokens && typeof theme.evaTokens === "object" ? theme.evaTokens : {};
    Object.keys(EVA_TOKEN_MAP).forEach(key => {
        if (evaTokens[key] === undefined || evaTokens[key] === null) return;
        const value = String(evaTokens[key]).replace(/[;{}<>]/g, "").trim();
        if (value) root.style.setProperty(EVA_TOKEN_MAP[key], value);
    });
    // eDEX-UI's own accent triple (rgb(var(--color_r), ...)) follows the EVA accent.
    ["--color_r", "--color_g", "--color_b"].forEach(property => root.style.removeProperty(property));
    const evaAccentRgb = evaHexToRgb(evaTokens.accent);
    if (evaAccentRgb) {
        root.style.setProperty("--color_r", String(evaAccentRgb[0]));
        root.style.setProperty("--color_g", String(evaAccentRgb[1]));
        root.style.setProperty("--color_b", String(evaAccentRgb[2]));
    }
    // Live theme previews (theme editor) can leave EVA mode without a reload:
    // the HUD is only mounted at startup, so hide it while EVA styles are away.
    const evaHudNode = document.getElementById("mod_evaHud");
    if (evaHudNode) evaHudNode.style.display = evaVariant ? "" : "none";

    const cssFiles = (Array.isArray(theme.css) ? theme.css : [])
        .map(file => String(file).replace(/[^a-z0-9_.-]/gi, "")).filter(Boolean);
    const links = Array.from(document.querySelectorAll("link.theming-asset"));
    if (links.length !== cssFiles.length || links.some((link, i) => link.dataset.themeCss !== cssFiles[i])) {
        links.forEach(link => link.remove());
        cssFiles.forEach(file => {
            const link = document.createElement("link");
            link.rel = "stylesheet";
            link.className = "theming theming-asset";
            link.dataset.themeCss = file;
            link.href = `assets/css/${file}`;
            document.head.appendChild(link);
        });
    }

    // Load fonts
    [theme.cssvars.font_main, theme.cssvars.font_main_light, theme.terminal.fontFamily]
        .forEach(loadThemeFont);

    const stylesheet = document.querySelector("style.theming") || document.createElement("style");
    stylesheet.className = "theming";
    stylesheet.textContent = `
    :root {
        --font_main: "${window._purifyCSS(theme.cssvars.font_main)}";
        --font_main_light: "${window._purifyCSS(theme.cssvars.font_main_light)}";
        --font_mono: "${window._purifyCSS(theme.terminal.fontFamily)}";
        --color_r: ${window._purifyCSS(theme.colors.r)};
        --color_g: ${window._purifyCSS(theme.colors.g)};
        --color_b: ${window._purifyCSS(theme.colors.b)};
        --color_black: ${window._purifyCSS(theme.colors.black)};
        --color_light_black: ${window._purifyCSS(theme.colors.light_black)};
        --color_grey: ${window._purifyCSS(theme.colors.grey)};

        /* Used for error and warning modals */
        --color_red: ${window._purifyCSS(theme.colors.red) || "red"};
        --color_yellow: ${window._purifyCSS(theme.colors.yellow) || "yellow"};
    }

    body {
        font-family: var(--font_main), sans-serif;
        cursor: ${(window.settings.nocursorOverride || window.settings.nocursor) ? "none" : "default"} !important;
    }

    * {
   	   ${(window.settings.nocursorOverride || window.settings.nocursor) ? "cursor: none !important;" : ""}
	}

    ${window._purifyCSS(theme.injectCSS || "")}
    `;
    document.head.appendChild(stylesheet);

    window.theme = { ...theme };
    window.theme.r = evaAccentRgb ? evaAccentRgb[0] : theme.colors.r;
    window.theme.g = evaAccentRgb ? evaAccentRgb[1] : theme.colors.g;
    window.theme.b = evaAccentRgb ? evaAccentRgb[2] : theme.colors.b;
    Object.values(window.term || {}).forEach(terminal => terminal?.applyTheme?.(window.theme));
    window.dashboardBridge?.theme(window.theme);
};

function initGraphicalErrorHandling() {
    window.edexErrorsModals = [];
    window.onerror = (msg, path, line, col, error) => {
        let errorModal = new Modal({
            type: "error",
            title: error,
            message: `${msg}<br/>        at ${path}  ${line}:${col}`
        });
        window.edexErrorsModals.push(errorModal);

        window.edex.log.send("error", `${error}: ${msg}`);
        window.edex.log.send("debug", `at ${path} ${line}:${col}`);
    };
}

function waitForFonts() {
    return new Promise(resolve => {
        if (document.readyState !== "complete" || document.fonts.status !== "loaded") {
            document.addEventListener("readystatechange", () => {
                if (document.readyState === "complete") {
                    if (document.fonts.status === "loaded") {
                        resolve();
                    } else {
                        document.fonts.onloadingdone = () => {
                            if (document.fonts.status === "loaded") resolve();
                        };
                    }
                }
            });
        } else {
            resolve();
        }
    });
}

// Init audio
window.audioManager = new AudioManager();

// See #223
window.edex.app.focus();

let i = 0;
if (window.settings.nointro || window.settings.nointroOverride) {
    initGraphicalErrorHandling();
    document.getElementById("boot_screen").remove();
    document.body.setAttribute("class", "");
    waitForFonts().then(initUI);
} else {
    displayLine();
}

// Startup boot log
function displayLine() {
    let bootScreen = document.getElementById("boot_screen");
    let log = window.edex.assets.readText("misc/boot_log.txt").split('\n');

    function isArchUser() {
        return window.edex.app.isArchUserSync();
    }

    if (typeof log[i] === "undefined") {
        setTimeout(displayTitleScreen, 300);
        return;
    }

    if (log[i] === "Boot Complete") {
        window.audioManager.granted.play();
    } else {
        window.audioManager.stdout.play();
    }
    bootScreen.innerHTML += log[i]+"<br/>";
    i++;

    switch(true) {
        case i === 2:
            bootScreen.innerHTML += `eDEX-Nova Kernel version ${window.edex.app.version} boot at ${Date().toString()}; root:xnu-1699.22.73~1/RELEASE_X86_64`;
        case i === 4:
            setTimeout(displayLine, 500);
            break;
        case i > 4 && i < 25:
            setTimeout(displayLine, 30);
            break;
        case i === 25:
            setTimeout(displayLine, 400);
            break;
        case i === 42:
            setTimeout(displayLine, 300);
            break;
        case i > 42 && i < 82:
            setTimeout(displayLine, 25);
            break;
        case i === 83:
            if (isArchUser())
                bootScreen.innerHTML += "btw i use arch<br/>";
            setTimeout(displayLine, 25);
            break;
        case i >= log.length-2 && i < log.length:
            setTimeout(displayLine, 300);
            break;
        default:
            setTimeout(displayLine, Math.pow(1 - (i/1000), 3)*25);
    }
}

// Show "logo" and background grid
async function displayTitleScreen() {
    let bootScreen = document.getElementById("boot_screen");
    if (bootScreen === null) {
        bootScreen = document.createElement("section");
        bootScreen.setAttribute("id", "boot_screen");
        bootScreen.setAttribute("style", "z-index: 9999999");
        document.body.appendChild(bootScreen);
    }
    bootScreen.innerHTML = "";
    window.audioManager.theme.play();

    await _delay(400);

    document.body.setAttribute("class", "");
    bootScreen.setAttribute("class", "center");
    bootScreen.innerHTML = "<h1>eDEX-Nova</h1>";
    let title = document.querySelector("section > h1");

    await _delay(200);

    document.body.setAttribute("class", "solidBackground");

    await _delay(100);

    title.setAttribute("style", `background-color: rgb(${window.theme.r}, ${window.theme.g}, ${window.theme.b});border-bottom: 5px solid rgb(${window.theme.r}, ${window.theme.g}, ${window.theme.b});`);

    await _delay(300);

    title.setAttribute("style", `border: 5px solid rgb(${window.theme.r}, ${window.theme.g}, ${window.theme.b});`);

    await _delay(100);

    title.setAttribute("style", "");
    title.setAttribute("class", "glitch");

    await _delay(500);

    document.body.setAttribute("class", "");
    title.setAttribute("class", "");
    title.setAttribute("style", `border: 5px solid rgb(${window.theme.r}, ${window.theme.g}, ${window.theme.b});`);

    await _delay(1000);
    if (window.term) {
        bootScreen.remove();
        return true;
    }
    initGraphicalErrorHandling();
    waitForFonts().then(() => {
        bootScreen.remove();
        initUI();
    });
}

// Returns the user's desired display name
async function getDisplayName() {
    let user = settings.username || null;
    if (user)
        return user;

    try {
        user = await window.edex.app.username();
    } catch (e) {}

    return user;
}

// Create the UI's html structure and initialize the terminal client and the keyboard
async function initUI() {
    debugLog("[init] initUI start");
    document.body.innerHTML += `<section class="mod_column" id="mod_column_left">
        <h3 class="title"><p>${window.t("panel.label", "PANEL")}</p><p>${window.t("panel.system", "SYSTEM")}</p></h3>
    </section>
    <section id="main_shell" style="height:0%;width:0%;opacity:0;margin-bottom:30vh;" data-augmented-ui="bl-clip tr-clip exe">
        <h3 class="title" style="opacity:0;"><p>${window.t("panel.terminal", "TERMINAL")}</p><p>${window.t("panel.mainShell", "MAIN SHELL")}</p></h3>
        <h1 id="main_shell_greeting"></h1>
    </section>
    <section class="mod_column" id="mod_column_right">
        <h3 class="title"><p>${window.t("panel.label", "PANEL")}</p><p>${window.t("panel.network", "NETWORK")}</p></h3>
    </section>`;

    await _delay(10);

    window.audioManager.expand.play();
    document.getElementById("main_shell").setAttribute("style", "height:0%;margin-bottom:30vh;");

    await _delay(500);

    document.getElementById("main_shell").setAttribute("style", "margin-bottom: 30vh;");
    document.querySelector("#main_shell > h3.title").setAttribute("style", "");

    await _delay(700);

    document.getElementById("main_shell").setAttribute("style", "opacity: 0;");
    document.body.innerHTML += `
    <section id="filesystem" style="width: 0px;" class="${window.settings.hideDotfiles ? "hideDotfiles" : ""} ${window.settings.fsListView ? "list-view" : ""}">
    </section>
    <section id="keyboard" style="opacity:0;">
    </section>`;
    window.keyboard = new Keyboard({
        layoutData: window.edex.keyboards.read(settings.keyboard),
        container: "keyboard"
    });

    await _delay(10);

    document.getElementById("main_shell").setAttribute("style", "");

    await _delay(270);

    let greeter = document.getElementById("main_shell_greeting");

    getDisplayName().then(user => {
        if (user) {
            greeter.innerHTML += window.t("boot.welcomeUser", "Welcome back, <em>{user}</em>", { user });
        } else {
            greeter.innerHTML += window.t("boot.welcome", "Welcome back");
        }
    });

    greeter.setAttribute("style", "opacity: 1;");

    document.getElementById("filesystem").setAttribute("style", "");
    document.getElementById("keyboard").setAttribute("style", "");
    document.getElementById("keyboard").setAttribute("class", "animation_state_1");
    window.audioManager.keyboard.play();

    await _delay(100);

    document.getElementById("keyboard").setAttribute("class", "animation_state_1 animation_state_2");

    await _delay(1000);

    greeter.setAttribute("style", "opacity: 0;");

    await _delay(100);

    document.getElementById("keyboard").setAttribute("class", "");

    await _delay(400);

    greeter.remove();

    // Initialize modules through the registry
    debugLog("[init] modules start");
    window.moduleRegistry = new ModuleRegistry();
    const evaActive = document.documentElement.classList.contains("eva-mode");
    window.moduleRegistry.registerAll(window.BUILTIN_MODULES.filter(module => !module.evaOnly || evaActive));
    const mountContext = {
        settings: window.settings,
        layout: window.settings.layout,
        events: window.edexEvents
    };
    // The network globe is opt-in: when globeMode is "off" (the 3.0 default) it is not
    // mounted even if an older layout still lists it. Re-enable with globeMode "live" /
    // "beauty" and add the globe module in Settings -> Panel layout.
    if (mountContext.layout && (window.settings.globeMode || "off") === "off") {
        const withoutGlobe = slot => (mountContext.layout[slot] || []).filter(id => id !== "globe");
        mountContext.layout = { ...mountContext.layout, left: withoutGlobe("left"), right: withoutGlobe("right") };
    }
    if (evaActive && mountContext.layout && !mountContext.layout.right) mountContext.layout.right = [];
    if (evaActive && mountContext.layout && !mountContext.layout.right.includes("evaHud")) {
        mountContext.layout = { ...mountContext.layout, right: ["evaHud", ...mountContext.layout.right] };
    }
    window.mods = window.moduleRegistry.mountAll(mountContext);
    window.settings.layout = window.moduleRegistry.layout;
    debugLog("[init] modules done", Object.keys(window.mods).join(","));

    window.pluginHost = new PluginHost({
        registry: window.moduleRegistry,
        events: window.edexEvents,
        context: { settings: window.settings }
    });
    window.pluginHost.loadAll().then(count => {
        debugLog("[init] plugins loaded", count);
    }).catch(error => {
        console.error("[plugins] loadAll failed", error);
    });

    window.edex.system.info().then(info => {
        window._settingsIfacesCache = {
            time: Date.now(),
            ifaces: (info.networkInterfaces || []).map(net => net.iface)
        };
    }).catch(() => {});

    // Fade-in animations
    document.querySelectorAll(".mod_column").forEach(e => {
        e.setAttribute("class", "mod_column activated");
    });
    let i = 0;
    let left = document.querySelectorAll("#mod_column_left > div");
    let right = document.querySelectorAll("#mod_column_right > div");
    let x = setInterval(() => {
        if (!left[i] && !right[i]) {
            clearInterval(x);
        } else {
            window.audioManager.panels.play();
            if (left[i]) {
                left[i].setAttribute("style", "animation-play-state: running;");
            }
            if (right[i]) {
                right[i].setAttribute("style", "animation-play-state: running;");
            }
            i++;
        }
    }, 500);

    await _delay(100);

    // Initialize the terminal
    debugLog("[init] terminal start");
    let shellContainer = document.getElementById("main_shell");
    shellContainer.innerHTML += `
        <ul id="main_shell_tabs">
            <li id="shell_tab0" class="active"><p>${window.t("term.mainShell", "MAIN SHELL")}</p></li>
            <li id="shell_tab_new" class="tab-new" title="New tab">+</li>
            <li class="tab-theme"><button type="button" id="openThemesButton" title="Ctrl+Shift+T">${window.t("themeEditor.launch", "THEMES")}</button></li>
            <li class="tab-theme"><button type="button" id="openHardwareButton">${window.t("dashboard.hardware", "HARDWARE")}</button></li>
            <li class="tab-theme"><button type="button" id="openSecurityButton">${window.t("dashboard.security", "SECURITY")}</button></li>
        </ul>
        <div id="main_shell_innercontainer">
            <pre id="terminal0" class="active"></pre>
        </div>`;
    {
        const mainTab = document.getElementById("shell_tab0");
        if (mainTab) {
            mainTab.addEventListener("click", () => window.focusShellTab(0));
            mainTab.addEventListener("dblclick", () => window.renameTab(0));
        }
        const newTab = document.getElementById("shell_tab_new");
        if (newTab) newTab.addEventListener("click", () => window.createTab());
        document.getElementById("openThemesButton").addEventListener("click", () => window.openThemeEditor());
        document.getElementById("openHardwareButton").addEventListener("click", () => window.dashboardBridge.open("hardware"));
        document.getElementById("openSecurityButton").addEventListener("click", () => window.dashboardBridge.open("security"));
        window.dashboardBridge.start();
    }

    window.term = {};
    window.tabTitles = { 0: window.t("term.mainShell", "MAIN SHELL") };
    window.nextTabId = 1;
    window.currentTerm = 0;
    window.term[0] = new Terminal({
        role: "client",
        parentId: "terminal0",
        primary: true
    });
    window.term[0].onclose = () => window.edex.app.quit();
    debugLog("[init] terminal created");

    window.updateTabTitle = id => {
        const tab = document.getElementById(`shell_tab${id}`);
        if (!tab) return;
        const title = tab.querySelector("p");
        if (title) title.innerText = window.tabTitles[id] || `TAB ${id}`;
    };

    window.term[0].onprocesschange = p => {
        window.tabTitles[0] = `MAIN - ${p}`;
        window.updateTabTitle(0);
    };

    // Prevent losing hardware keyboard focus on the terminal when using touch keyboard
    window.onmouseup = e => {
        if (e.target.closest?.("#mod_evaHud, .eva-demo")) return;
        if (window.keyboard.linkedToTerm && window.term[window.currentTerm]) {
            window.term[window.currentTerm].term.focus();
        }
    };

    window.term[0].term.writeln("\033[1m"+window.t("boot.welcomeTo", "Welcome to eDEX-Nova")+` v${window.edex.app.version} - ${window.edex.app.runtimeLabel || "WebView2"}`+"\033[0m");

    await _delay(100);

    window.fsDisp = new FilesystemDisplay({
        parentId: "filesystem"
    });
    debugLog("[init] filesystem created");

    await _delay(200);

    document.getElementById("filesystem").setAttribute("style", "opacity: 1;");

    // Resend terminal CWD to fsDisp if we're hot reloading
    if (window.performance.navigation.type === 1) {
        window.term[window.currentTerm].resendCWD();
    }

    await _delay(200);

    if (window.settings.checkUpdates === true) {
        window.updateCheck = new UpdateChecker();
    }
    debugLog("[init] initUI done");
}

window.themeChanger = theme => {
    window.edex.theme.setOverride(theme);
    window.edexEvents.emit("theme:changed", theme);
    setTimeout(() => {
        window.location.reload(true);
    }, 100);
};

window.remakeKeyboard = layout => {
    document.getElementById("keyboard").innerHTML = "";
    window.keyboard = new Keyboard({
        layoutData: window.edex.keyboards.read(layout),
        container: "keyboard"
    });
    window.edex.keyboards.setOverride(layout);
    window.edexEvents.emit("keyboard:changed", layout);
};

window.switchKeyboardLayout = (layout, persist = true) => {
    const available = window.edex.keyboards.list();
    if (!Array.isArray(available) || !available.includes(layout)) return false;
    if (window.settings.keyboard === layout) return false;

    window.settings.keyboard = layout;
    window.remakeKeyboard(layout);
    if (persist) {
        window.edex.settings.save(window.settings).catch(() => {});
    }

    const field = document.getElementById("settingsEditor-keyboard");
    if (field && Array.from(field.options).some(option => option.value === layout)) {
        field.value = layout;
        field.dataset.auto = "true";
        delete field.dataset.manual;
    }

    return true;
};

window.toggleSystemKeyboardLayout = () => {
    if (window.settings.keyboardFollowsSystem !== true) return false;
    const current = window.settings.keyboard;
    if (current === "ru-RU") return window.switchKeyboardLayout("en-US");
    if (current === "en-US") return window.switchKeyboardLayout("ru-RU");
    return false;
};

window.correctKeyboardLayoutForCharacter = character => {
    if (window.settings.keyboardFollowsSystem !== true) return false;
    const key = String(character || "");
    if (key.length !== 1) return false;

    const current = window.settings.keyboard;
    if (current !== "en-US" && current !== "ru-RU") return false;

    if (/[а-яё]/i.test(key) && current !== "ru-RU") {
        return window.switchKeyboardLayout("ru-RU");
    }
    if (/[a-z]/i.test(key) && current !== "en-US") {
        return window.switchKeyboardLayout("en-US");
    }
    return false;
};

// The physical keyboard layout is controlled by Windows. Alt+Shift switches
// it, so mirror the change on the on-screen keyboard; the first typed letter
// corrects the pair if the system has more than two layouts.
window.__altShiftChord = false;
window.addEventListener("keydown", e => {
    if (window.settings.keyboardFollowsSystem !== true) return;

    if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey) {
        if (!window.__altShiftChord) {
            window.__altShiftChord = true;
            window.toggleSystemKeyboardLayout();
        }
        return;
    }

    if (e.ctrlKey || e.altKey || e.metaKey) return;
    window.correctKeyboardLayoutForCharacter(e.key);
}, true);

window.addEventListener("keyup", e => {
    if (e.key === "Alt" || e.key === "Shift") {
        if (!e.altKey || !e.shiftKey) window.__altShiftChord = false;
    }
}, true);

window.focusShellTab = number => {
    if (!window.term[number]) return;

    if (number === window.currentTerm) {
        window.term[number].fit();
        window.term[number].term.focus();
        return;
    }

    window.audioManager.folder.play();
    window.currentTerm = number;

    document.querySelectorAll("#main_shell_tabs > li").forEach(tab => tab.classList.remove("active"));
    const tab = document.getElementById(`shell_tab${number}`);
    if (tab) tab.classList.add("active");

    document.querySelectorAll("#main_shell_innercontainer > pre").forEach(pre => pre.classList.remove("active"));
    const terminal = document.getElementById(`terminal${number}`);
    if (terminal) terminal.classList.add("active");

    window.term[number].fit();
    window.term[number].term.focus();
    window.term[number].resendCWD();

    if (window.fsDisp) window.fsDisp.followTab();
};

window.createTab = async () => {
    const id = window.nextTabId++;
    const tab = document.createElement("li");
    tab.id = `shell_tab${id}`;
    tab.innerHTML = `<p>LOADING...</p><span class="tab-close">×</span>`;
    const closeButton = tab.querySelector(".tab-close");
    if (closeButton) {
        closeButton.addEventListener("click", event => {
            event.stopPropagation();
            window.closeTab(id);
        });
    }
    tab.addEventListener("click", () => window.focusShellTab(id));
    tab.addEventListener("dblclick", () => window.renameTab(id));

    const newTabButton = document.getElementById("shell_tab_new");
    newTabButton.parentNode.insertBefore(tab, newTabButton);

    const pre = document.createElement("pre");
    pre.id = `terminal${id}`;
    document.getElementById("main_shell_innercontainer").appendChild(pre);

    window.tabTitles[id] = `TAB ${id}`;
    window.term[id] = null;

    const spec = await window.edex.terminal.create({ cols: 80, rows: 24 }).catch(() => null);
    if (!document.getElementById(`shell_tab${id}`)) {
        if (spec && spec.id) {
            window.edex.terminal.close(spec.id).catch(() => {});
        }
        return;
    }

    if (!spec || !spec.id) {
        tab.querySelector("p").innerText = "ERROR";
        return;
    }

    const term = new Terminal({
        role: "client",
        parentId: `terminal${id}`,
        session: spec
    });
    window.term[id] = term;

    term.onclose = () => window.closeTab(id, true);
    term.onprocesschange = p => {
        window.tabTitles[id] = `#${id} - ${p}`;
        window.updateTabTitle(id);
    };

    window.updateTabTitle(id);
    window.focusShellTab(id);
};

window.closeTab = (id, fromPty) => {
    if (id === 0) return false;

    const term = window.term[id];
    if (term) {
        try {
            term.term.dispose();
        } catch (error) {
            // ignore
        }
        if (!fromPty) {
            window.edex.terminal.close(term.sessionId || term.port).catch(() => {});
        }
        delete window.term[id];
    }

    delete window.tabTitles[id];

    const tab = document.getElementById(`shell_tab${id}`);
    const pre = document.getElementById(`terminal${id}`);
    if (tab) tab.remove();
    if (pre) pre.remove();

    if (window.currentTerm === id) {
        const remaining = Object.keys(window.term)
            .map(Number)
            .filter(key => window.term[key])
            .sort((a, b) => a - b);
        if (remaining.length > 0) window.focusShellTab(remaining[0]);
    }

    return true;
};

window.renameTab = id => {
    const current = window.tabTitles[id] || `TAB ${id}`;
    const name = prompt("Tab name", current);
    if (name === null) return;
    window.tabTitles[id] = name.trim() || current;
    window.updateTabTitle(id);
};

// Settings editor
const languageKeyboardLayouts = { en: "en-US", ru: "ru-RU" };
function defaultKeyboardForLanguage(language) {
    return languageKeyboardLayouts[language] || null;
}

window.onLanguageFieldChange = language => {
    const auto = document.getElementById("settingsEditor-autoKeyboardLayout");
    if (auto && auto.value === "false") return;

    const keyboard = document.getElementById("settingsEditor-keyboard");
    const mapped = defaultKeyboardForLanguage(language);
    if (!keyboard || !mapped) return;

    if (Array.from(keyboard.options).some(option => option.value === mapped)) {
        keyboard.value = mapped;
        keyboard.dataset.auto = "true";
        delete keyboard.dataset.manual;
        const status = document.getElementById("settingsEditorStatus");
        if (status) status.innerText = window.t("settings.autoKeyboardApplied", "Keyboard layout switched to {layout}.", { layout: mapped });
    }
};

function buildSettingsField(field, context) {
    const value = window.settings[field.key];
    const id = `settingsEditor-${field.key}`;

    switch (field.type) {
        case "number":
            return `<input type="number" id="${id}" value="${value ?? ""}">`;
        case "boolean":
            return `<select id="${id}">
                <option value="true" ${value ? "selected" : ""}>${window.t("common.true", "true")}</option>
                <option value="false" ${!value ? "selected" : ""}>${window.t("common.false", "false")}</option>
            </select>`;
        case "select":
            return `<select id="${id}">${field.options.map(option => `<option ${String(option) === String(value) ? "selected" : ""}>${option}</option>`).join("")}</select>`;
        case "theme":
            return `<select id="${id}"><option>${value}</option>${context.themes.filter(theme => theme !== value).map(theme => `<option>${theme}</option>`).join("")}</select>`;
        case "keyboard":
            return `<select id="${id}"><option>${value}</option>${context.keyboards.filter(keyboard => keyboard !== value).map(keyboard => `<option>${keyboard}</option>`).join("")}</select>`;
        case "monitor":
            return `<select id="${id}">${typeof value !== "undefined" ? `<option>${value}</option>` : ""}${context.displays.map((display, index) => index !== value ? `<option>${index}</option>` : "").join("")}</select>`;
        case "iface":
            return `<select id="${id}"><option>${window.mods?.netstat?.iface || ""}</option>${context.ifaces.map(iface => `<option>${iface}</option>`).join("")}</select>`;
        default:
            return `<input type="text" id="${id}" value="${value ?? ""}">`;
    }
}

function buildLayoutHTML() {
    const layout = (window.moduleRegistry && window.moduleRegistry.layout) || window.settings.layout || {};
    const slots = (window.moduleRegistry && window.moduleRegistry.slots) || { left: "mod_column_left", right: "mod_column_right" };

    return Object.keys(slots).map(slot => {
        const modules = window.moduleRegistry ? window.moduleRegistry.list(slot) : [];
        return `<fieldset class="settingsLayoutSlot">
            <legend>${slot}</legend>
            ${modules.map(module => `<div class="layout-item">
                <input type="checkbox" data-layout-slot="${slot}" data-layout-id="${module.id}" ${(layout[slot] || []).includes(module.id) ? "checked" : ""}>
                <span>${window._escapeHtml(module.name)}</span>
                <button type="button" data-layout-move="-1" data-layout-slot="${slot}" data-layout-id="${module.id}">↑</button>
                <button type="button" data-layout-move="1" data-layout-slot="${slot}" data-layout-id="${module.id}">↓</button>
            </div>`).join("")}
        </fieldset>`;
    }).join("");
}

window.moveLayoutItem = (slot, id, direction) => {
    const checkbox = document.querySelector(`[data-layout-slot="${slot}"][data-layout-id="${id}"]`);
    if (!checkbox) return;

    const item = checkbox.closest(".layout-item");
    if (!item) return;

    if (direction < 0 && item.previousElementSibling) {
        item.parentNode.insertBefore(item, item.previousElementSibling);
    } else if (direction > 0 && item.nextElementSibling) {
        item.parentNode.insertBefore(item.nextElementSibling, item);
    }
};

async function buildSettingsHTML() {
    const context = {
        themes: window.edex.themes.list(),
        keyboards: window.edex.keyboards.list(),
        displays: await window.edex.screen.getAllDisplays(),
        ifaces: []
    };

    try {
        const now = Date.now();
        if (!window._settingsIfacesCache || now - window._settingsIfacesCache.time > 30000) {
            const info = await window.edex.system.info();
            window._settingsIfacesCache = {
                time: now,
                ifaces: (info.networkInterfaces || []).map(net => net.iface)
            };
        }
        context.ifaces = window._settingsIfacesCache.ifaces.filter(iface => iface !== window.mods?.netstat?.iface);
    } catch (e) {
        context.ifaces = [];
    }

    const rows = window.SETTINGS_SCHEMA.map(field => `<tr>
        <td>${window.t(`settings.${field.key}.label`, field.label)}</td>
        <td>${window.t(`settings.${field.key}.description`, field.description)}</td>
        <td>${buildSettingsField(field, context)}</td>
    </tr>`).join("");

    return `<div class="settings-scroll">
        <table id="settingsEditor">
            <thead>
                <tr><th>${window.t("settings.key", "Key")}</th><th>${window.t("settings.description", "Description")}</th><th>${window.t("settings.value", "Value")}</th></tr>
            </thead>
            <tbody>
                ${rows}
                <tr>
                    <td colspan="3">
                        <h4>${window.t("settings.layout", "Panel layout")}</h4>
                        <p>${window.t("settings.layoutHint", "Uncheck a module to hide it. Reload the UI to apply layout changes.")}</p>
                        ${buildLayoutHTML()}
                    </td>
                </tr>
            </tbody>
        </table>
    </div>`;
}

window.openSettings = async () => {
    if (document.getElementById("settingsEditor")) return;

    // Unlink the tactile keyboard from the terminal emulator to allow filling in the settings fields
    window.keyboard.detach();

    const html = await buildSettingsHTML();

    new Modal({
        type: "custom",
        title: `${window.t("settings.title", "Settings")} <i>(v${window.edex.app.version})</i>`,
        html: `${html}<h6 id="settingsEditorStatus">${window.t("settings.loaded", "Loaded values from memory")}</h6><br>`,
        buttons: [
            {label: window.t("settings.openExternal", "Open in External Editor"), action: () => { window.edex.shell.openPath(settingsFile); window.edex.win.minimize(); }},
            {label: window.t("settings.plugins", "Plugins"), action: () => window.openPlugins()},
            {label: window.t("settings.themeEditor", "Theme editor"), action: () => window.openThemeEditor()},
            {label: window.t("settings.save", "Save to Disk"), action: () => window.writeSettingsFile()},
            {label: window.t("settings.reload", "Reload UI"), action: () => window.location.reload(true)},
            {label: window.t("settings.restart", "Restart eDEX"), action: () => { window.edex.app.relaunch(); window.edex.app.quit(); }}
        ]
    }, () => {
        // Link the keyboard back to the terminal
        window.keyboard.attach();

        // Focus back on the term
        window.term[window.currentTerm].term.focus();
    });

    const languageSelect = document.getElementById("settingsEditor-language");
    if (languageSelect) {
        languageSelect.addEventListener("change", () => window.onLanguageFieldChange(languageSelect.value));
    }
    const keyboardSelect = document.getElementById("settingsEditor-keyboard");
    if (keyboardSelect) {
        keyboardSelect.addEventListener("change", () => {
            keyboardSelect.dataset.manual = "true";
        });
    }
    const editorTable = document.getElementById("settingsEditor");
    if (editorTable) {
        editorTable.addEventListener("click", event => {
            const button = event.target.closest("button[data-layout-move]");
            if (!button) return;
            window.moveLayoutItem(button.dataset.layoutSlot, button.dataset.layoutId, Number(button.dataset.layoutMove));
        });
    }
};

window.writeFile = (path) => {
    window.edex.fs.writeFile(path, document.getElementById("fileEdit").value, "utf-8").then(() => {
        document.getElementById("fedit-status").innerHTML = "<i>File saved.</i>";
    });
};

window.writeSettingsFile = () => {
    const next = { ...window.settings };
    const previousLanguage = window.settings.language;

    window.SETTINGS_SCHEMA.forEach(field => {
        const element = document.getElementById(`settingsEditor-${field.key}`);
        if (!element) return;

        switch (field.type) {
            case "boolean":
                next[field.key] = element.value === "true";
                break;
            case "number":
                next[field.key] = Number(element.value);
                break;
            default:
                next[field.key] = element.value;
        }
    });

    const layout = {};
    document.querySelectorAll("[data-layout-slot]").forEach(element => {
        const slot = element.dataset.layoutSlot;
        layout[slot] = layout[slot] || [];
        if (element.checked) layout[slot].push(element.dataset.layoutId);
    });
    next.layout = layout;

    if (next.autoKeyboardLayout === true && next.language !== previousLanguage) {
        const keyboardField = document.getElementById("settingsEditor-keyboard");
        const mapped = defaultKeyboardForLanguage(next.language);
        const manuallyChanged = keyboardField && keyboardField.dataset.manual === "true";
        const available = Array.isArray(window.edex.keyboards.list()) && window.edex.keyboards.list().includes(mapped);
        if (mapped && !manuallyChanged && available) {
            next.keyboard = mapped;
        }
    }

    Object.keys(next).forEach(key => {
        if (next[key] === "undefined") delete next[key];
    });

    window.settings = next;
    window.edex.settings.save(next);
    window.edexEvents.emit("settings:changed", next);
    document.getElementById("settingsEditorStatus").innerText = window.t("settings.saved", "New values written to settings.json file at ") + new Date().toTimeString();
};

window.toggleFullScreen = async () => {
    const useFullscreen = !(await window.edex.win.isFullScreen());
    await window.edex.win.setFullScreen(useFullscreen);

    //Update settings
    window.lastWindowState["useFullscreen"] = useFullscreen;

    await window.edex.lastWindowState.save(window.lastWindowState);
};

// Display available keyboard shortcuts and custom shortcuts helper
window.openShortcutsHelp = () => {
    if (document.getElementById("settingsEditor")) return;

    const shortcutsDefinition = {
        "COPY": window.t("shortcuts.copy", "Copy selected buffer from the terminal."),
        "PASTE": window.t("shortcuts.paste", "Paste system clipboard to the terminal."),
        "NEXT_TAB": window.t("shortcuts.nextTab", "Switch to the next opened terminal tab (left to right order)."),
        "PREVIOUS_TAB": window.t("shortcuts.prevTab", "Switch to the previous opened terminal tab (right to left order)."),
        "TAB_X": window.t("shortcuts.tabX", "Switch to terminal tab <strong>X</strong>, or create it if it hasn't been opened yet."),
        "SETTINGS": window.t("shortcuts.settings", "Open the settings editor."),
        "SHORTCUTS": window.t("shortcuts.shortcuts", "List and edit available keyboard shortcuts."),
        "FUZZY_SEARCH": window.t("shortcuts.fuzzySearch", "Search for entries in the current working directory."),
        "FS_LIST_VIEW": window.t("shortcuts.fsListView", "Toggle between list and grid view in the file browser."),
        "FS_DOTFILES": window.t("shortcuts.fsDotfiles", "Toggle hidden files and directories in the file browser."),
        "KB_PASSMODE": window.t("shortcuts.kbPassmode", "Toggle the on-screen keyboard's \"Password Mode\", which allows you to safely<br>type sensitive information even if your screen might be recorded (disable visual input feedback)."),
        "DEV_DEBUG": window.t("shortcuts.devDebug", "Open Chromium Dev Tools, for debugging purposes."),
        "DEV_RELOAD": window.t("shortcuts.devReload", "Trigger front-end hot reload.")
    };

    let appList = "";
    window.shortcuts.filter(e => e.type === "app").forEach(cut => {
        let action = (cut.action.startsWith("TAB_")) ? "TAB_X" : cut.action;

        appList += `<tr>
                        <td>${(cut.enabled) ? window.t("shortcuts.yes", "YES") : window.t("shortcuts.no", "NO")}</td>
                        <td><input disabled type="text" maxlength=25 value="${cut.trigger}"></td>
                        <td>${shortcutsDefinition[action]}</td>
                    </tr>`;
    });

    let customList = "";
    window.shortcuts.filter(e => e.type === "shell").forEach(cut => {
        customList += `<tr>
                            <td>${(cut.enabled) ? window.t("shortcuts.yes", "YES") : window.t("shortcuts.no", "NO")}</td>
                            <td><input disabled type="text" maxlength=25 value="${cut.trigger}"></td>
                            <td>
                                <input disabled type="text" placeholder="Run terminal command..." value="${cut.action}">
                                <input disabled type="checkbox" name="shortcutsHelpNew_Enter" ${(cut.linebreak) ? 'checked' : ''}>
                                <label for="shortcutsHelpNew_Enter">Enter</label>
                            </td>
                        </tr>`;
    });

    window.keyboard.detach();
    new Modal({
        type: "custom",
        title: `${window.t("shortcuts.title", "Available Keyboard Shortcuts")} <i>(v${window.edex.app.version})</i>`,
        html: `<h5>${window.t("shortcuts.using", "Using either the on-screen or a physical keyboard, you can use the following shortcuts:")}</h5>
                <details open id="shortcutsHelpAccordeon1">
                    <summary>${window.t("shortcuts.emulator", "Emulator shortcuts")}</summary>
                    <table class="shortcutsHelp">
                        <tr>
                            <th>${window.t("shortcuts.enabled", "Enabled")}</th>
                            <th>${window.t("shortcuts.trigger", "Trigger")}</th>
                            <th>${window.t("shortcuts.action", "Action")}</th>
                        </tr>
                        ${appList}
                    </table>
                </details>
                <br>
                <details id="shortcutsHelpAccordeon2">
                    <summary>${window.t("shortcuts.custom", "Custom command shortcuts")}</summary>
                    <table class="shortcutsHelp">
                        <tr>
                            <th>${window.t("shortcuts.enabled", "Enabled")}</th>
                            <th>${window.t("shortcuts.trigger", "Trigger")}</th>
                            <th>${window.t("shortcuts.command", "Command")}</th>
                        <tr>
                       ${customList}
                    </table>
                </details>
                <br>`,
        buttons: [
            {label: window.t("shortcuts.openFile", "Open Shortcuts File"), action: () => { window.edex.shell.openPath(shortcutsFile); window.edex.win.minimize(); }},
            {label: window.t("shortcuts.reloadUI", "Reload UI"), action: () => window.location.reload(true)},
        ]
    }, () => {
        window.keyboard.attach();
        window.term[window.currentTerm].term.focus();
    });

    let wrap1 = document.getElementById('shortcutsHelpAccordeon1');
    let wrap2 = document.getElementById('shortcutsHelpAccordeon2');

    wrap1.addEventListener('toggle', e => {
        wrap2.open = !wrap1.open;
    });

    wrap2.addEventListener('toggle', e => {
        wrap1.open = !wrap2.open;
    });
};

window.useAppShortcut = action => {
    switch(action) {
        case "COPY":
            window.term[window.currentTerm].clipboard.copy();
            return true;
        case "PASTE":
            window.term[window.currentTerm].clipboard.paste();
            return true;
        case "NEXT_TAB": {
            const ids = Object.keys(window.term).map(Number).filter(id => window.term[id]).sort((a, b) => a - b);
            if (ids.length === 0) return true;
            const index = ids.indexOf(window.currentTerm);
            window.focusShellTab(ids[(index + 1) % ids.length]);
            return true;
        }
        case "PREVIOUS_TAB": {
            const ids = Object.keys(window.term).map(Number).filter(id => window.term[id]).sort((a, b) => a - b);
            if (ids.length === 0) return true;
            const index = ids.indexOf(window.currentTerm);
            window.focusShellTab(ids[(index - 1 + ids.length) % ids.length]);
            return true;
        }
        case "NEW_TAB":
            window.createTab();
            return true;
        case "CLOSE_TAB":
            window.closeTab(window.currentTerm);
            return true;
        case "TAB_1":
        case "TAB_2":
        case "TAB_3":
        case "TAB_4":
        case "TAB_5":
        case "TAB_6":
        case "TAB_7":
        case "TAB_8":
        case "TAB_9": {
            const position = Number(action.split("_")[1]) - 1;
            const ids = Object.keys(window.term).map(Number).filter(id => window.term[id]).sort((a, b) => a - b);
            if (ids[position] !== undefined) window.focusShellTab(ids[position]);
            return true;
        }
        case "SETTINGS":
            window.openSettings();
            return true;
        case "SHORTCUTS":
            window.openShortcutsHelp();
            return true;
        case "FUZZY_SEARCH":
            window.activeFuzzyFinder = new FuzzyFinder();
            return true;
        case "FS_LIST_VIEW":
            window.fsDisp.toggleListview();
            return true;
        case "FS_DOTFILES":
            window.fsDisp.toggleHidedotfiles();
            return true;
        case "KB_PASSMODE":
            window.keyboard.togglePasswordMode();
            return true;
        case "DEV_DEBUG":
            window.edex.win.toggleDevTools();
            return true;
        case "DEV_RELOAD":
            window.location.reload(true);
            return true;
        default:
            console.warn(`Unknown "${action}" app shortcut action`);
            return false;
    }
};

// Terminal tab shortcuts (capture phase so xterm doesn't swallow them)
window.addEventListener("keydown", e => {
    if (e.ctrlKey && !e.shiftKey && !e.altKey && e.code === "KeyT") {
        e.preventDefault();
        e.stopPropagation();
        window.createTab();
    } else if (e.ctrlKey && e.shiftKey && !e.altKey && e.code === "KeyW") {
        e.preventDefault();
        e.stopPropagation();
        window.closeTab(window.currentTerm);
    } else if (e.ctrlKey && e.shiftKey && !e.altKey && e.code === "KeyO") {
        e.preventDefault();
        e.stopPropagation();
        window.openCommandPalette();
    }
}, true);

// Global keyboard shortcuts (registered in the main process)
window.registerKeyboardShortcuts = () => {
    window.edex.shortcuts.register(window.shortcuts);
};
window.registerKeyboardShortcuts();

window.edex.shortcuts.onTrigger(cut => {
    if (cut.type === "app") {
        window.useAppShortcut(cut.action);
    } else if (cut.type === "shell") {
        const fn = cut.linebreak ? "writelr" : "write";
        if (window.term[window.currentTerm]) {
            window.term[window.currentTerm][fn](cut.action);
        }
    }
});

// See #361
window.addEventListener("focus", () => {
    window.registerKeyboardShortcuts();
});

window.addEventListener("blur", () => {
    window.edex.shortcuts.unregisterAll();
});

// Prevent showing menu, exiting fullscreen or app with keyboard shortcuts
document.addEventListener("keydown", e => {
    if (e.ctrlKey && e.shiftKey && e.code === "KeyE") {
        e.preventDefault();
        window.openPlugins();
        return;
    }
    if (e.ctrlKey && e.shiftKey && e.code === "KeyT") {
        e.preventDefault();
        window.openThemeEditor();
        return;
    }
    if (e.key === "Alt") {
        e.preventDefault();
    }
    if (e.code.startsWith("Alt") && e.ctrlKey && e.shiftKey) {
        e.preventDefault();
    }
    if (e.key === "F11" && !settings.allowWindowed) {
        e.preventDefault();
    }
    if (e.code === "KeyD" && e.ctrlKey) {
        e.preventDefault();
    }
    if (e.code === "KeyA" && e.ctrlKey) {
        e.preventDefault();
    }
});

// Fix #265
window.addEventListener("keyup", e => {
    if (window.edex.app.platform === "win32" && e.key === "F4" && e.altKey === true) {
        window.edex.app.quit();
    }
});

// Fix double-tap zoom on touchscreens
window.edex.win.setVisualZoomLevelLimits(1, 1);

// Resize terminal with window
window.onresize = () => {
    if (typeof window.currentTerm !== "undefined") {
        if (typeof window.term[window.currentTerm] !== "undefined") {
            window.term[window.currentTerm].fit();
        }
    }
};

// See #413
window.resizeTimeout = null;
window.edex.win.on("resize", payload => {
    if (settings.keepGeometry === false) return;
    clearTimeout(window.resizeTimeout);
    window.resizeTimeout = setTimeout(async () => {
        // Tauri delivers window state in the event payload; fall back to async
        // queries when an event doesn't carry it.
        const isFullScreen = payload && typeof payload.isFullScreen === "boolean"
            ? payload.isFullScreen : await window.edex.win.isFullScreen();
        if (isFullScreen) return false;
        const isMaximized = payload && typeof payload.isMaximized === "boolean"
            ? payload.isMaximized : await window.edex.win.isMaximized();
        if (isMaximized) {
            await window.edex.win.unmaximize();
            await window.edex.win.setFullScreen(true);
            return false;
        }

        const size = payload && Array.isArray(payload.size) ? payload.size : await window.edex.win.getSize();

        if (size[0] >= size[1]) {
            await window.edex.win.setSize(size[0], parseInt(size[0] * 9 / 16));
        } else {
            await window.edex.win.setSize(size[1], parseInt(size[1] * 9 / 16));
        }
    }, 100);
});
