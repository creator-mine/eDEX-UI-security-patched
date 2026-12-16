// Run with Node.js. Add --staged after npm run web:stage to check the packaged CSS path.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { UpdateChecker } = require("../src/classes/updateChecker.class.js");
const root = path.resolve(__dirname, "..");

test("all bundled keyboard layouts parse, including Workman", () => {
    const dir = path.join(root, "src/assets/kb_layouts");
    const names = fs.readdirSync(dir).filter(name => name.endsWith(".json"));
    assert.ok(names.includes("en-WORKMAN.json"));
    for (const name of names) {
        const layout = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
        assert.ok(Object.keys(layout).length > 0, name);
    }
});

test("notify only for a newer release", async () => {
    const cases = [
        ["4.1.0", "v4.1.0", false],
        ["4.1.0", "v4.0.0", false],
        ["4.1.0", "v4.1.1", true],
        ["4.1.0", "v4.0.10", false],
        ["4.1.0", "v4.1.0-rc.1", false],
        ["4.1.0", "v4.10.0", true],
        ["4.1.0", "v4.2.0", true],
        ["4.10.0", "v4.9.9", false],
        ["4.9.10", "v5.0.0", true],
        ["4.1.0-pre", "v4.1.0", true],
        ["4.1.0-rc.2", "v4.1.0-rc.10", true],
        ["4.1.0-rc.10", "v4.1.0-rc.2", false],
        ["4.1.0-rc", "v4.1.0-rc.1", true],
        ["4.1.0-rc", "v4.1.0-beta", false]
    ];
    const mismatches = [];
    try {
        for (const [current, latest, expected] of cases) {
            let notices = 0;
            global.Modal = class { constructor() { notices++; } };
            global.window = {
                edex: {
                    update: { check: async () => ({ current, latest }) },
                    log: { send() {} }
                },
                t: (_key, fallback) => fallback
            };
            new UpdateChecker();
            await new Promise(resolve => setImmediate(resolve));
            if (notices !== Number(expected)) mismatches.push({ current, latest, expected, notices });
        }
        assert.deepEqual(mismatches, []);
    } finally {
        delete global.Modal;
        delete global.window;
    }
});

test("sandbox links to the staged augmented-ui stylesheet", {
    skip: !process.argv.includes("--staged")
}, () => {
    const dir = path.join(root, "prebuild-web");
    const html = fs.readFileSync(path.join(dir, "plugin-sandbox.html"), "utf8");
    const css = "vendor-runtime/augmented-ui/augmented-ui.css";
    assert.ok(html.includes('href="' + css + '"'));
    assert.ok(fs.statSync(path.join(dir, css)).isFile());
});
