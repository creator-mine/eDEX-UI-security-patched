"use strict";

// Run with CHROME_BIN=/path/to/chrome-headless-shell node tests/hardware-chromium.js [prebuild-web].
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");

function fixture() {
    const start = 1_800_000_000_000;
    let now = start;
    Date.now = () => now;
    const hardware = {
        cpu: { at: start, value: {load: 10} },
        gpu: { at: start, value: [{ name: "Fixture GPU", temperature: 92 }] },
        thermals: { at: start, value: {cpuTemp: 97} },
        battery: { at: start, value: { hasBattery: null, percent: null, isCharging: null, acOnline: null } }
    };
    window.__TAURI__ = { core: { invoke: async command =>
        command === "shell_dash_window" ? { displays: [], preferences: {}, minimized: false }
            : command === "shell_dash_snapshot" ? {hardware, theme: {language: "en"}} : null
    }};
    localStorage.setItem("edex-nova-hardware-alarms-v1", JSON.stringify({enabled: true}));
    const checks = [];
    function check(label, actual) { checks.push([label, Boolean(actual)]); }
    function row(name) {
        const node = [...document.querySelectorAll(".grid .row")].find(el => el.firstChild.textContent === name);
        return node?.lastChild.textContent;
    }
    function alerts() { return document.getElementById("hardware-alerts")?.textContent || ""; }
    setTimeout(() => {
        check("fresh GPU and CPU temperatures raise visible alarms", /GPU temperature/.test(alerts()) && /CPU temperature/.test(alerts()));
        check("unknown power and percentage render unavailable, not zero", row("Battery") === "Unavailable" && row("AC power") === "Unavailable");
        now = start + 1000;
        hardware.battery = { at: now, value: { hasBattery: false, percent: null, isCharging: null, acOnline: true } };
    }, 350);
    setTimeout(() => {
        check("no battery is shown separately from unavailable", row("Battery") === "Not installed" && row("Charging") === "Not applicable");
        now = start + 8000;
        hardware.cpu = { at: now, value: {load: 0} };
        hardware.battery = { at: now, value: { hasBattery: true, percent: 0, isCharging: false, acOnline: false } };
    }, 1350);
    setTimeout(() => {
        check("new CPU alone cannot keep either temperature visible or alarming", row("CPU load") === "0 %" &&
            row("CPU temperature") === "Unavailable" && !document.querySelector(".grid").textContent.includes("Fixture GPU") && alerts() === "");
        check("real zero percent remains visible", row("Battery") === "0 %" && row("AC power") === "Disconnected");
        window.dispatchEvent(new Event("pagehide"));
        const saved = JSON.parse(localStorage.getItem("edex-nova-hardware-history-v1"));
        check("history records both actual CPU packets but not duplicate or expired temperature readings",
            saved?.["7d"]?.[0]?.[2] === 2 && saved["7d"][0][8] === 1 && saved["7d"][0][10] === 1);
        const result = document.createElement("pre");
        result.id = "hardware-test-results";
        result.textContent = JSON.stringify(checks);
        document.body.append(result);
    }, 2350);
}

async function main() {
    const input = path.resolve(process.argv[2] || path.join(__dirname, "..", "src"), "windows");
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), "edex-hardware-browser-"));
    const server = http.createServer((request, response) => {
        const url = new URL(request.url, "http://localhost");
        const filename = url.pathname.substring(1);
        if (!/^(?:test-fixture\.js|hardware\.html|hardwareTelemetry\.js|dashboard\.(?:css|js)|history\.js)$/.test(filename)) {
            response.writeHead(404).end();
            return;
        }
        try {
            const type = filename.endsWith(".html") ? "text/html" : filename.endsWith(".css") ? "text/css" : "text/javascript";
            let body = filename === "test-fixture.js" ? `(${fixture})();` : fs.readFileSync(path.join(input, filename), "utf8");
            if (filename === "hardware.html") body = body.replace("</head>", '<script src="test-fixture.js"></script></head>');
            response.writeHead(200, {"Content-Type": type + "; charset=utf-8"}).end(body);
        } catch { response.writeHead(500).end(); }
    });
    try {
        await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
        const address = `http://127.0.0.1:${server.address().port}/hardware.html`;
        const binary = process.env.CHROME_BIN || "chromium";
        let result;
        try {
            result = await promisify(execFile)(binary, ["--headless", "--no-sandbox", "--disable-dev-shm-usage",
                "--no-first-run", "--disable-background-networking", "--virtual-time-budget=4200", "--dump-dom",
                "--user-data-dir=" + profile, address], {timeout: 20000, env: { ...process.env, XDG_CONFIG_HOME: profile }});
        } catch (error) {
            const detail = error.stderr?.trim().split("\n").slice(0, 5).join("\n") || error.code || error.message;
            throw new Error(`Could not run Chromium (${binary}). Set CHROME_BIN to an installed Chrome or Chrome for Testing headless shell.\n${detail}`);
        }
        const data = result.stdout.match(/<pre id="hardware-test-results">([^<]+)<\/pre>/);
        assert.ok(data, "browser did not reach the hardware assertions");
        const checks = JSON.parse(data[1]);
        assert.equal(checks.length, 6);
        for (const [label, passed] of checks) {
            assert.ok(passed, label);
            console.log("PASS | " + label);
        }
    } finally {
        server.close();
        fs.rmSync(profile, {recursive: true, force: true});
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
