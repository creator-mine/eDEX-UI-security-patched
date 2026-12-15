// Copies the NSIS installer produced by `tauri build` to the release artifact
// name `dist/eDEX-Nova-Windows-x64.exe` and prints its size + SHA256.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const bundleDir = path.join(root, "src-tauri", "target", "release", "bundle", "nsis");
const distDir = path.join(root, "dist");
const target = path.join(distDir, "eDEX-Nova-Windows-x64.exe");

if (!fs.existsSync(bundleDir)) {
    console.error(`[collect-artifact] bundle directory not found: ${bundleDir}`);
    process.exit(1);
}
const candidates = fs.readdirSync(bundleDir)
    .filter(name => /^eDEX-Nova_.*_x64-setup\.exe$/.test(name))
    .map(name => {
        const file = path.join(bundleDir, name);
        return { file, time: fs.statSync(file).mtimeMs };
    })
    .sort((a, b) => b.time - a.time);
if (candidates.length === 0) {
    console.error(`[collect-artifact] no NSIS installer found in ${bundleDir}`);
    process.exit(1);
}
fs.mkdirSync(distDir, { recursive: true });
fs.copyFileSync(candidates[0].file, target);
const data = fs.readFileSync(target);
const sha256 = crypto.createHash("sha256").update(data).digest("hex");
console.log(`[collect-artifact] ${path.relative(root, candidates[0].file)} -> ${path.relative(root, target)}`);
console.log(`[collect-artifact] ${data.length} bytes, sha256 ${sha256.toUpperCase()}`);
