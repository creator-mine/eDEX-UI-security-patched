// Stages the production renderer for the Tauri shell in `prebuild-web/`.
// Copies the renderer sources without the Electron shell files, copies only the
// runtime browser dependencies referenced by ui.html, compiles the two large
// bundled JSON assets into JS globals (no synchronous XHR in WebView2) and
// leaves the small i18n/boot-log assets for the shell to inject at startup.
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.join(__dirname, "..");
const src = path.join(root, "src");
const out = path.join(root, "prebuild-web");

const excludedTopLevel = new Set([
    "_boot.js",
    "preload.js",
    "services",
    "node_modules",
    "package.json",
    "package-lock.json",
    "vendor.entry.js",
    "plugins" // plugin examples ship as Tauri resources, not as part of the frontend
]);

// Tauri refuses a frontendDist containing a `node_modules` directory, so the
// browser-only runtime libraries are staged under `vendor-runtime/` and the
// staged HTML/JS references are rewritten accordingly.
const runtimeDir = "vendor-runtime";
const runtimePackages = [
    ["@xterm/xterm", ["lib", "css", "package.json"]],
    ["@xterm/addon-fit", ["lib", "package.json"]],
    ["@xterm/addon-ligatures", ["lib", "package.json"]],
    ["@xterm/addon-webgl", ["lib", "package.json"]],
    ["augmented-ui", ["augmented-ui.css", "package.json"]],
    ["howler", ["dist/howler.js", "package.json"]],
    ["pdfjs-dist", ["build/pdf.min.mjs", "build/pdf.worker.min.mjs", "package.json"]],
    ["smoothie", ["smoothie.js", "package.json"]]
];

function copyFileChecked(from, to) {
    if (!fs.existsSync(from)) {
        throw new Error(`missing file or directory: ${path.relative(root, from)}`);
    }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    if (fs.statSync(from).isDirectory()) {
        fs.cpSync(from, to, { recursive: true });
    } else {
        fs.copyFileSync(from, to);
    }
}

function compileJsonGlobal(jsonFile, globalName, target) {
    const full = path.join(src, "assets", jsonFile);
    if (!fs.existsSync(full)) throw new Error(`missing asset: ${path.relative(root, full)}`);
    const value = JSON.parse(fs.readFileSync(full, "utf-8"));
    fs.mkdirSync(path.dirname(path.join(out, "assets", target)), { recursive: true });
    fs.writeFileSync(
        path.join(out, "assets", target),
        `window.${globalName}=${JSON.stringify(value)};\n`,
        "utf-8"
    );
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

// 1. Renderer sources (keeps CSS, fonts, audio, classes, modules, vendor bundle...).
for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (excludedTopLevel.has(entry.name)) continue;
    fs.cpSync(path.join(src, entry.name), path.join(out, entry.name), { recursive: true });
}
fs.mkdirSync(path.join(out, "shell"), { recursive: true });
copyFileChecked(path.join(src, "shell", "path-win32.js"), path.join(out, "shell", "path-win32.js"));
copyFileChecked(path.join(src, "shell", "adapter-tauri.js"), path.join(out, "shell", "adapter-tauri.js"));

// 2. Runtime browser libraries referenced directly from ui.html / classes.
for (const [pkg, entries] of runtimePackages) {
    for (const entry of entries) {
        copyFileChecked(
            path.join(src, "node_modules", pkg, entry),
            path.join(out, runtimeDir, pkg, entry)
        );
    }
}

// PDF.js 4 ships ESM-only; expose its namespace as window.pdfjsLib for the
// classic renderer scripts and point the worker at the staged module worker.
fs.writeFileSync(
    path.join(out, runtimeDir, "pdfjs-dist", "pdfjs-loader.mjs"),
    [
        'import * as pdfjsLib from "./build/pdf.min.mjs";',
        'pdfjsLib.GlobalWorkerOptions.workerSrc = "./vendor-runtime/pdfjs-dist/build/pdf.worker.min.mjs";',
        "window.pdfjsLib = pdfjsLib;",
        ""
    ].join("\n"),
    "utf-8"
);

// Rewrite references to dependencies in both HTML entry points and the reader.
for (const rel of ["ui.html", "plugin-sandbox.html", "classes/docReader.class.js"]) {
    const file = path.join(out, rel);
    const text = fs.readFileSync(file, "utf-8");
    fs.writeFileSync(file, text.replace(/node_modules\//g, `${runtimeDir}/`), "utf-8");
}
// Tauri serves the webview entry point as index.html.
fs.copyFileSync(path.join(out, "ui.html"), path.join(out, "index.html"));

// 3. Large JSON assets -> synchronous JS globals.
compileJsonGlobal("icons/file-icons.json", "__EDEX_FILE_ICONS__", "icons/file-icons.js");
compileJsonGlobal("misc/grid.json", "__EDEX_GRID__", "misc/grid.js");

// The original multi-megabyte JSON files are no longer needed by the renderer.
fs.rmSync(path.join(out, "assets", "icons", "file-icons.json"), { force: true });
fs.rmSync(path.join(out, "assets", "misc", "grid.json"), { force: true });

// 4. Minify the renderer sources/CSS with the shared minifier.
if (!process.env.EDEX_SKIP_MINIFY) {
    const result = spawnSync(process.execPath, [path.join(root, "prebuild-minify.js"), "prebuild-web"], {
        cwd: root,
        stdio: "inherit"
    });
    if (result.status !== 0) {
        console.error("[prebuild-web] minification failed");
        process.exit(result.status || 1);
    }
}

const count = fs.readdirSync(out, { recursive: true }).length;
console.log(`[prebuild-web] staged renderer into ${path.relative(root, out)} (${count} entries)`);
