// Launches eDEX-Nova with WebView2 remote debugging enabled and runs the CDP
// suites against it.
// Usage: node tests/run-tests.js [exe] [--suite=all|functional|eva] [--keep]
const fs = require("fs");
const http = require("http");
const net = require("net");
const path = require("path");
const { spawn, spawnSync } = require("child_process");

const root = path.join(__dirname, "..");
const argv = process.argv.slice(2);
const suiteArg = (argv.find(arg => arg.startsWith("--suite=")) || "--suite=all").split("=")[1];
const keep = argv.includes("--keep");
const exeArg = argv.find(arg => !arg.startsWith("--"));
const exe = path.resolve(exeArg || path.join(root, "src-tauri", "target", "release", "eDEX-Nova.exe"));
const suites = suiteArg === "all"
    ? [["functional", "functional.js"], ["eva", "eva.js"]]
    : [[suiteArg, `${suiteArg}.js`]];

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function freePort() {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
            const port = server.address().port;
            server.close(() => resolve(port));
        });
    });
}

function getJson(url) {
    return new Promise((resolve, reject) => {
        const request = http.get(url, response => {
            let data = "";
            response.on("data", chunk => { data += chunk; });
            response.on("end", () => {
                try { resolve(JSON.parse(data)); } catch (error) { reject(error); }
            });
        });
        request.on("error", reject);
        request.setTimeout(1200, () => request.destroy(new Error("CDP HTTP timeout")));
    });
}

async function waitForPage(port, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    let lastError = null;
    while (Date.now() < deadline) {
        try {
            const targets = await getJson(`http://127.0.0.1:${port}/json/list`);
            const page = targets.find(target => target.type === "page" && /tauri\.localhost/.test(target.url || ""));
            if (page) return page;
            lastError = new Error(`page target not ready (${targets.length} targets)`);
        } catch (error) {
            lastError = error;
        }
        await sleep(300);
    }
    throw new Error(`WebView2 CDP endpoint did not become ready: ${lastError && lastError.message}`);
}

(async () => {
    if (!fs.existsSync(exe)) {
        console.error(`[run-tests] executable not found: ${exe}`);
        process.exit(2);
    }
    const port = await freePort();
    console.log(`[run-tests] launching ${exe} (CDP port ${port}, suites: ${suites.map(suite => suite[0]).join(", ")})`);
    const child = spawn(exe, ["--nointro"], {
        env: {
            ...process.env,
            WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: [
                `--remote-debugging-port=${port}`,
                "--disable-backgrounding-occluded-windows",
                "--disable-background-timer-throttling",
                "--disable-renderer-backgrounding"
            ].join(" ")
        },
        stdio: ["ignore", "pipe", "pipe"]
    });
    let stderr = "";
    child.stdout.on("data", () => {});
    child.stderr.on("data", chunk => { stderr += String(chunk); });
    let exitCode = 0;

    try {
        const page = await waitForPage(port, 30000);
        console.log(`[run-tests] target: ${page.url} (${page.title})`);
        await sleep(6000); // let the UI finish its boot animations before the first suite
        for (const [name, file] of suites) {
            console.log(`\n===== suite: ${name} =====`);
            const result = spawnSync(process.execPath, [path.join(__dirname, file)], {
                cwd: root,
                env: { ...process.env, CDP_PORT: String(port) },
                stdio: "inherit"
            });
            if (result.status !== 0) exitCode = 1;
        }
    } catch (error) {
        console.error(`[run-tests] FAILED: ${error && error.stack || error}`);
        exitCode = 1;
    } finally {
        if (!keep) {
            try { child.kill(); } catch (error) { /* ignore */ }
            await sleep(400);
        } else {
            console.log(`[run-tests] keeping app running (pid ${child.pid}, CDP port ${port})`);
        }
        const relevant = stderr.split(/\r?\n/).filter(line => line.startsWith("[eDEX-Nova]") || line.startsWith("[edexd]"));
        if (relevant.length) {
            console.log("\n--- shell/daemon log ---");
            for (const line of relevant.slice(-12)) console.log(line);
        }
    }
    process.exit(exitCode);
})().catch(error => {
    console.error(error && error.stack || error);
    process.exit(1);
});
