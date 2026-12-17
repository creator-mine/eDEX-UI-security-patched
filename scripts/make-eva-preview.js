// Exports the actual in-app demo as one offline review file. No dependencies
// beyond Node and no Tauri or simulated live hardware. Run after web:stage.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const root = path.join(__dirname, "..", "prebuild-web");
const build = file => fs.readFileSync(path.join(root, file), "utf8");
const out = path.resolve(process.argv[2] || "EVA-Gallery.html");
const dictionaries = Object.fromEntries(["en", "ru"].map(lang => [
    lang, Object.fromEntries(Object.entries(JSON.parse(build("assets/i18n/" + lang + ".json")))
        .filter(([key]) => key.startsWith("widget.evaHud.")))
]));
function css(file) {
    return build("assets/css/" + file).replace(/url\(\s*["']?\.\.\/fonts\/([^)'"]+)["']?\s*\)/g, (_, name) => {
        const font = fs.readFileSync(path.join(root, "assets/fonts", name)).toString("base64");
        return "url(data:font/woff2;base64," + font + ")";
    });
}
const program = ([
    "classes/evaUi.class.js", "classes/evaTelemetry.js", "classes/evaHud.class.js"
].map(build).join(";\n") + `
(() => {
    const dictionaries = ${JSON.stringify(dictionaries)};
    let language = "ru";
    window.i18n = { language };
    window.t = (key, fallback, vars) => {
        let value = dictionaries[language][key] ?? fallback ?? key;
        for (const [name, replacement] of Object.entries(vars || {})) {
            value = String(value).split("{" + name + "}").join(replacement);
        }
        return value;
    };
    const gallery = {};
    const open = () => window.EvaHud.prototype.openDemo.call(gallery);
    document.querySelector("#open-preview").addEventListener("click", open);
    document.querySelector("#preview-language").addEventListener("change", event => {
        language = event.currentTarget.value;
        window.i18n.language = document.documentElement.lang = language;
        open();
    });
    open();
})();
`).replace(/<\/script/gi, "<\\/script");
const hash = crypto.createHash("sha256").update(program.replace(/\r\n?/g, "\n")).digest("base64");
const cssText = [
    css("evangelion.css"), css("eva_hud.css"),
    `
    body { font: 16px system-ui, sans-serif; color: #eee; background: #0a0a0a; margin: 0; }
    main { padding: 24px; max-width: 720px; margin: auto; }
    main button, main select { padding: 7px 12px; }
    dialog.eva-demo { margin: auto; }
    `
].join("\n").replace(/<\/style/gi, "<\\/style");
fs.writeFileSync(out, `<!doctype html>
<html lang="ru" class="eva-mode" data-eva="original">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; font-src data:">
<title>eDEX-Nova / EVA HUD Gallery</title>
<style>${cssText}</style>
</head>
<body>
<main><h1>eDEX-Nova / EVA HUD</h1>
<p>Локальная витрина / Offline gallery. Только демо-данные / Simulated data only.</p>
<button id="open-preview" type="button">Открыть демо / Open demo</button>
<label>Language <select id="preview-language"><option value="ru">Русский</option><option value="en">English</option></select></label>
</main>
<script>${program}</script>
</body>
</html>`);
console.log(out);
