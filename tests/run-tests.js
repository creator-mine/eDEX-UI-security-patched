"use strict";
// Launches an installed Windows shell with an isolated APPDATA and WebView2.
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { spawn } = require("node:child_process");
const { connect, profileFor, profileMarker, ready, sleep } = require("./native-harness");

const root = path.join(__dirname, "..");
const argv = process.argv.slice(2);
const suite = (argv.find(arg => arg.startsWith("--suite=")) || "--suite=all").slice(8);
const keep = argv.includes("--keep");
const exeArg = argv.find(arg => !arg.startsWith("--"));
const exe = path.resolve(exeArg || path.join(root, "src-tauri", "target", "release", "eDEX-Nova.exe"));
const suites = suite === "all" ? ["functional", "eva"] : [suite];

function listen(server) {
    return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => resolve(server.address().port));
    });
}
async function freePort() {
    const holder = net.createServer();
    const port = await listen(holder);
    await new Promise(resolve => holder.close(resolve));
    return port;
}
async function removeProfile(root) {
    // WebView2 helper processes can hold profile files for a moment after the
    // shell exits; retry instead of leaving a locked temporary directory.
    for (let attempt = 0; attempt < 60; attempt++) {
        try {
            fs.rmSync(root, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 });
            return true;
        } catch (error) {
            if (attempt === 59) return false;
            await sleep(250);
        }
    }
    return false;
}

async function main() {
    if (process.platform !== "win32") throw new Error("Native suites require Windows and the WebView2 Runtime. Use the Chromium harness on other systems.");
    if (!["all", "functional", "eva"].includes(suite)) throw new Error("Invalid --suite (use all, functional or eva).");
    if (!fs.statSync(exe, { throwIfNoEntry: false })?.isFile()) throw new Error("Executable not found: " + exe);

    const profileRoot = fs.mkdtempSync(path.join(os.tmpdir(), "edex-native-test-"));
    const token = randomUUID();
    let fixture, child, outcome, childDone, cdp, stderr = "";
    try {
        fs.writeFileSync(path.join(profileRoot, profileMarker), token, { flag: "wx" });
        const roaming = path.join(profileRoot, "appdata");
        fs.mkdirSync(roaming);
        // Keep HTTP fetch/stream coverage deterministic and offline.
        fixture = http.createServer((request, response) => {
            if (request.url === "/json") { response.setHeader("Content-Type", "application/json"); response.end(JSON.stringify({ fixture: token })); }
            else if (request.url === "/stream") {
                response.setHeader("Content-Type", "text/plain; charset=utf-8");
                response.write("eDEX fixture: ");
                response.end("Привет 🚀");
            } else { response.writeHead(404).end(); }
        });
        const fixtureUrl = "http://127.0.0.1:" + await listen(fixture);
        const fixtureSettings = { theme: "tron", language: "ru", keyboard: "ru-RU", keyboardFollowsSystem: true,
            performanceMode: true, externalIPLookup: false, checkUpdates: false, pingAddr: "127.0.0.1",
            shell: "powershell.exe", shellArgs: "-NoLogo -NoProfile", audio: false, forceFullscreen: false,
            allowWindowed: true, localNetworkAllowlist: fixtureUrl };
        // A preview can be selected at compile time. Seed both possible destinations inside the disposable
        // root before launch so even the initial PTY starts with the fixture settings.
        for (const folder of ["eDEX-Nova", "eDEX-Nova-Preview"]) {
            const profile = path.join(roaming, folder);
            fs.mkdirSync(profile);
            fs.writeFileSync(path.join(profile, "settings.json"), JSON.stringify({ ...fixtureSettings, cwd: profile }), { flag: "wx" });
        }
        const port = await freePort();
        const testEnv = { ...process.env, EDEX_NATIVE_TEST_ROOT: profileRoot, EDEX_NATIVE_TEST_TOKEN: token,
            EDEX_NATIVE_TEST_HTTP: fixtureUrl, CDP_PORT: String(port) };
        console.log(`[run-tests] launching ${exe} (CDP ${port}; ${suites.join(", ")})`);
        child = spawn(exe, ["--nointro", ...(argv.includes("--preview-profile") ? ["--preview-profile"] : [])], {
            env: { ...testEnv, APPDATA: roaming, WEBVIEW2_USER_DATA_FOLDER: path.join(profileRoot, "webview2"),
                WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: [
                    "--remote-debugging-address=127.0.0.1", `--remote-debugging-port=${port}`,
                    "--disable-backgrounding-occluded-windows", "--disable-background-timer-throttling",
                    "--disable-renderer-backgrounding"
                ].join(" ") },
            stdio: ["ignore", "ignore", "pipe"]
        });
        childDone = new Promise(resolve => {
            const done = error => { outcome = error; resolve(); };
            child.once("error", done);
            child.once("exit", (code, signal) => done(new Error("eDEX-Nova exited (" + (signal || code) + "). Close other instances before running the native suites.")));
        });
        child.stderr.setEncoding("utf8");
        child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-16000); });

        cdp = await connect(port, { childFailure: () => outcome });
        const actual = await profileFor(cdp, testEnv);
        console.log("[run-tests] verified temporary app profile:", path.basename(actual));
        const fixtureReady = ready + ' && window.settings.language === "ru" && window.settings.performanceMode === true';
        await cdp.waitFor(fixtureReady, 35_000, "native renderer, terminal and fixture configuration");
        if (suites.includes("functional")) {
            await cdp.ev(`(async () => {
                await window.edex.plugins.installBundled("ai-assistant");
                await window.edex.plugins.setEnabled("ai-assistant", true);
                return true;
            })()`);
            const beforeReload = await cdp.ev("performance.timeOrigin");
            await cdp.send("Page.reload");
            await cdp.waitFor(`performance.timeOrigin !== ${beforeReload} && (${fixtureReady})`, 35_000, "AI Assistant fixture reload");
        }
        let exitCode = 0;
        for (const name of suites) {
            console.log("\n===== suite: " + name + " =====");
            const status = await new Promise((resolve, reject) => {
                const runner = spawn(process.execPath, [path.join(__dirname, name + ".js")], { cwd: root, env: testEnv, stdio: "inherit" });
                const timer = setTimeout(() => runner.kill(), 240_000);
                runner.once("error", error => { clearTimeout(timer); reject(error); });
                runner.once("exit", code => { clearTimeout(timer); resolve(code); });
            });
            if (status !== 0) exitCode = 1;
        }
        process.exitCode = exitCode;
    } catch (error) {
        console.error("[run-tests] FAILED:", error.stack || error);
        process.exitCode = 1;
    } finally {
        if (child && !keep && !outcome) {
            if (cdp) await Promise.race([cdp.ev("window.edex?.app?.quit()").catch(() => {}), sleep(800)]);
            await Promise.race([childDone, sleep(1200)]);
            if (!outcome) child.kill();
            await Promise.race([childDone, sleep(1800)]);
        }
        cdp?.close();
        if (fixture?.listening) await new Promise(resolve => fixture.close(resolve));
        if (keep && child && !outcome) {
            console.log("[run-tests] keeping app and disposable profile:", profileRoot);
            child.stderr.destroy();
            child.unref();
        } else {
            if (!await removeProfile(profileRoot)) {
                console.warn("[run-tests] could not remove temporary profile:", profileRoot);
            }
            // Release the child's stderr pipe explicitly: its read end otherwise
            // keeps the runner's event loop alive after the shell has exited.
            child?.stderr?.destroy();
            child?.unref?.();
        }
        const relevant = stderr.split(/\r?\n/).filter(line => /^\[(eDEX-Nova|edexd)\]/.test(line));
        if (relevant.length) console.log("\n--- shell/daemon log ---\n" + relevant.slice(-12).join("\n"));
    }
}
main().catch(error => { console.error("[run-tests]", error.message); process.exitCode = 2; });
