const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const color = require("../src/node_modules/color");
const { Terminal, terminalPalette } = require("../src/classes/terminal.class");
const dir = path.join(__dirname, "../src/assets/themes");
const readTheme = name => JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));

test("all bundled themes resolve to a 16-color ANSI palette without mutation", () => {
    const names = fs.readdirSync(dir).filter(name => name.endsWith(".json"));
    assert.ok(names.length >= 24);
    for (const name of names) {
        const theme = readTheme(name);
        const snapshot = JSON.stringify(theme);
        const palette = terminalPalette(theme, color);
        const ansi = Object.keys(palette).filter(key => !["foreground", "background", "cursor", "cursorAccent", "selectionBackground"].includes(key));
        assert.equal(ansi.length, 16, name);
        for (const key of ansi) assert.doesNotThrow(() => color(palette[key]), name + ":" + key);
        assert.equal(JSON.stringify(theme), snapshot, name);
        assert.deepEqual(terminalPalette(theme, color), palette, name);
    }
});

test("supports a selection alias, applies ANSI overrides, and keeps RGB fallback", () => {
    const theme = readTheme("tron.json");
    theme.terminal.ansi = { black: "#123456", brightWhite: "#abcdef" };
    const palette = terminalPalette(theme, color);
    assert.equal(palette.selectionBackground, theme.terminal.selection);
    assert.equal(palette.black, "#123456");
    assert.equal(palette.brightWhite, "#abcdef");
    assert.equal(theme.colors.black, "#000000");
    assert.equal(palette.foreground, theme.terminal.foreground);
});

test("color filters are recomputed without retaining state from the previous theme", () => {
    const base = readTheme("tron.json"), filtered = readTheme("tron-colorfilter.json");
    assert.notEqual(terminalPalette(filtered, color).magenta, terminalPalette(base, color).magenta);
    assert.equal(typeof filtered.terminal.colorFilter[0], "string");
    filtered.terminal.colorFilter = ["mix(NaN)"];
    assert.deepEqual(terminalPalette(filtered, color), terminalPalette(base, color));
});

test("applyTheme updates the existing terminal without touching PTY identity", () => {
    const theme = readTheme("tron.json"), xterm = { options: {}, buffer: {} }, socket = {};
    const term = { term: xterm, sessionId: "test-session", socket };
    global.window = { color };
    try {
        Terminal.prototype.applyTheme.call(term, theme);
        assert.equal(term.term.options.theme.foreground, theme.terminal.foreground);
        assert.equal(term.term, xterm);
        assert.equal(term.socket, socket);
        assert.equal(term.sessionId, "test-session");
    } finally {
        delete global.window;
    }
});
