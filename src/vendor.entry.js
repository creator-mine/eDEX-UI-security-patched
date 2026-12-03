// Browser-side vendor bundle: libraries without a usable UMD build.
const color = require("color");
const prettyBytes = require("pretty-bytes");

window.color = color;
window.prettyBytes = prettyBytes;

window.mime = {
    lookup: ext => {
        const e = String(ext).toLowerCase();
        if (e === "pdf") return "application/pdf";
        if (["txt", "md", "markdown", "json", "js", "mjs", "cjs", "ts", "tsx", "jsx", "css", "scss",
            "html", "htm", "xml", "yml", "yaml", "ini", "cfg", "conf", "log", "sh", "bat", "cmd",
            "ps1", "py", "c", "cpp", "h", "hpp", "cs", "java", "rs", "go", "rb", "php", "sql", "csv"].includes(e)) {
            return "text/plain";
        }
        return false;
    },
    charset: type => type === "text/plain" ? "UTF-8" : false
};
