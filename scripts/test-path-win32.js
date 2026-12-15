// Compares src/shell/path-win32.js with Node's path.win32 across a corpus and a
// deterministic generated set of paths. Usage: node scripts/test-path-win32.js
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const nodePath = require("path").win32;

const source = fs.readFileSync(path.join(__dirname, "..", "src", "shell", "path-win32.js"), "utf-8");
const context = { window: {} };
vm.createContext(context);
vm.runInContext(source, context);
const browserPath = context.window.edexPathWin32;
const originalCwd = process.cwd();
browserPath.setCwd(originalCwd);

let checks = 0;
let failures = 0;
function same(actual, expected) {
    return JSON.stringify(actual) === JSON.stringify(expected);
}
function check(label, actual, expected) {
    checks++;
    if (!same(actual, expected)) {
        failures++;
        if (failures <= 40) {
            console.log(`FAIL ${label}\n  browser: ${JSON.stringify(actual)}\n  node:    ${JSON.stringify(expected)}`);
        }
    }
}

const unary = ["normalize", "basename", "dirname", "extname", "isAbsolute"];
const fixedPaths = [
    "", ".", "..", "/", "\\", "//", "\\\\", "C:", "C:/", "C:\\", "c:\\", "C:foo", "C:foo\\..\\bar",
    "C:/foo/../bar", "C:\\foo\\bar\\", "C:\\foo//bar\\baz", "/foo/bar/", "\\foo\\bar", "foo", "foo/bar",
    "foo//bar", "foo/./bar", "foo/../../bar", "a/b/../../../c", "C:\\..\\..\\foo", "C:/./",
    "\\\\server\\share", "\\\\server\\share\\", "\\\\server\\share\\dir\\..\\x", "//server/share/dir",
    "\\\\?\\C:\\foo\\..\\bar", "\\\\.\\PHYSICALDRIVE0", "CON", "NUL:", "C:\\foo\\CON", "foo:bar",
    "C:\\a\\b\\file.txt", "C:\\a\\b\\file.tar.gz", "C:\\a\\.bashrc", "C:\\a\\..foo", "C:\\a\\foo.",
    "C:\\a\\..", "C:\\a\\...", "C:\\a\\b\\", "C:\\a\\b", "C:\\a\\b\\file.txt\\", "a/b/c.txt",
    "\\\\server\\share\\file.txt", "\\\\?\\UNC\\server\\share\\file", "\\\\.\\pipe\\name"
];

for (const p of fixedPaths) {
    check(`normalize(${JSON.stringify(p)})`, browserPath.normalize(p), nodePath.normalize(p));
    check(`basename(${JSON.stringify(p)})`, browserPath.basename(p), nodePath.basename(p));
    check(`basename(${JSON.stringify(p)}, ".txt")`, browserPath.basename(p, ".txt"), nodePath.basename(p, ".txt"));
    check(`dirname(${JSON.stringify(p)})`, browserPath.dirname(p), nodePath.dirname(p));
    check(`extname(${JSON.stringify(p)})`, browserPath.extname(p), nodePath.extname(p));
    check(`isAbsolute(${JSON.stringify(p)})`, browserPath.isAbsolute(p), nodePath.isAbsolute(p));
}

const joinCases = [
    ["C:\\foo", "bar", "baz"], ["C:\\foo", "..", "bar"], ["C:/foo/", "/bar/", "baz"],
    ["foo", "bar", "..", "baz"], ["", "foo", "", "bar"], [], ["//server", "share", "dir"],
    ["\\\\server\\share", "dir"], ["C:", "foo"], ["C:", "\\foo"], ["\\foo", "bar"], ["foo", "/bar"],
    ["C:\\foo\\", "\\bar"], ["a", "b", "c", "d"], ["C:\\foo", "", "bar"]
];
for (const parts of joinCases) {
    check(`join(${JSON.stringify(parts)})`, browserPath.join(...parts), nodePath.join(...parts));
}

const resolveCases = [
    ["C:\\foo", "bar", "..\\baz"], ["C:/foo", "/bar"], ["\\\\server\\share", "x"], ["C:\\", "a"],
    ["D:\\a", ".."], ["foo", "bar"], ["\\foo", "bar"], ["C:\\foo", "D:\\bar", "baz"],
    ["C:\\foo", "D:bar"], ["\\foo", "\\bar"], ["C:\\foo\\bar", ".."], ["."], [""], []
];
for (const parts of resolveCases) {
    check(`resolve(${JSON.stringify(parts)})`, browserPath.resolve(...parts), nodePath.resolve(...parts));
}

// Deterministic corpus of realistic paths.
let seed = 0x12345678;
function random() {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
}
const atoms = ["foo", "bar", "baz", ".", "..", "", "file.txt", "a.b.c", "CON", ".hidden", "space name", "x"];
const roots = ["C:\\", "C:/", "D:\\", "\\\\server\\share\\", "\\\\server\\share", "\\", "", "foo\\", "C:"];
const separators = ["\\", "/", "\\\\", "/\\"];
const corpus = [];
for (let i = 0; i < 700; i++) {
    let value = roots[Math.floor(random() * roots.length)];
    const count = 1 + Math.floor(random() * 5);
    for (let j = 0; j < count; j++) {
        value += atoms[Math.floor(random() * atoms.length)];
        if (j < count - 1) value += separators[Math.floor(random() * separators.length)];
    }
    if (random() < 0.2) value += separators[Math.floor(random() * separators.length)];
    corpus.push(value);
}
for (const p of corpus) {
    for (const fn of unary) {
        check(`${fn}(${JSON.stringify(p)})`, browserPath[fn](p), nodePath[fn](p));
    }
    check(`basename(${JSON.stringify(p)}, ".txt")`, browserPath.basename(p, ".txt"), nodePath.basename(p, ".txt"));
}
for (let i = 0; i < 250; i++) {
    const parts = [];
    const n = 1 + Math.floor(random() * 4);
    for (let j = 0; j < n; j++) parts.push(corpus[Math.floor(random() * corpus.length)]);
    check(`join(${JSON.stringify(parts)})`, browserPath.join(...parts), nodePath.join(...parts));
    // Node's resolve with a different drive prefix or drive-relative path can
    // consult per-drive cwd env vars; restrict the differential corpus to
    // absolute/relative inputs without a second drive letter.
    if (parts.every(p => !/^[A-Za-z]:(?![\\/])/.test(p) && !/^[D-Zd-z]:/.test(p))) {
        check(`resolve(${JSON.stringify(parts)})`, browserPath.resolve(...parts), nodePath.resolve(...parts));
    }
}

console.log(`path-win32: ${checks - failures}/${checks} comparisons matched Node path.win32`);
process.exit(failures ? 1 : 0);
