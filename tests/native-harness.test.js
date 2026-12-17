"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const test = require("node:test");
const { connect, mainTarget, profileFor, profileMarker, verifiedProfile } = require("./native-harness");

test("native profile resolves both stock and preview paths and rejects external paths", t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "edex-profile-contract-"));
    t.after(() => fs.rmSync(root, { force: true, recursive: true }));
    const token = "local-contract-token";
    fs.writeFileSync(path.join(root, profileMarker), token);
    const roaming = path.join(root, "appdata");
    const regular = path.join(roaming, "eDEX-Nova"), preview = path.join(roaming, "eDEX-Nova-Preview");
    const unrelated = path.join(root, "unrelated");
    for (const dir of [regular, preview, unrelated]) fs.mkdirSync(dir, { recursive: true });
    for (const dir of [regular, preview]) {
        assert.equal(verifiedProfile(dir, root, token), fs.realpathSync(dir));
    }
    for (const dir of [unrelated, roaming]) assert.throws(() => verifiedProfile(dir, root, token), /outside/);
    const link = path.join(roaming, "redirect");
    fs.symlinkSync(unrelated, link, process.platform === "win32" ? "junction" : "dir");
    assert.throws(() => verifiedProfile(link, root, token), /outside/);
    assert.throws(() => verifiedProfile(regular, root, "other-run"), /marker/);
});

test("DevTools selects the main application, not HARDWARE, extensions or deceptive URLs", () => {
    const page = (url, type = "page") => ({ type, url, webSocketDebuggerUrl: "ws://127.0.0.1:42/devtools/page/fixture" });
    const main = page("http://tauri.localhost/index.html");
    assert.equal(mainTarget([page("http://tauri.localhost/windows/hardware.html"), page("https://tauri.localhost.example.org/index.html"),
        page("https://tauri.localhost/index.html", "iframe"), main]), main);
    assert.equal(mainTarget([page("tauri://localhost/index.html")]).url, "tauri://localhost/index.html");
    assert.equal(mainTarget([page("file:///C:/index.html"), page("about:blank")]), undefined);
});

test("the native CDP helper does not fall back to another debugging port", async () => {
    await assert.rejects(connect(undefined), /CDP_PORT/);
    await assert.rejects(connect("70000"), /CDP_PORT/);
});

test("native CDP connection round-trips commands and surfaces a protocol error", async t => {
    const http = require("node:http");
    const { WebSocketServer } = require("ws");
    const server = http.createServer((request, response) => {
        response.setHeader("Content-Type", "application/json");
        response.end(JSON.stringify([{ type: "page", url: "http://tauri.localhost/index.html",
            webSocketDebuggerUrl: `ws://127.0.0.1:${server.address().port}/devtools/page/main` }]));
    });
    const sockets = new WebSocketServer({ server });
    sockets.on("connection", peer => peer.on("message", data => {
        const { id, method } = JSON.parse(data);
        peer.send(JSON.stringify(method === "Fake.failure" ? { id, error: { message: "Expected fixture failure" } } :
            { id, result: method === "Runtime.evaluate" ? { result: { value: 42 } } : {} }));
    }));
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    t.after(async () => {
        for (const peer of sockets.clients) peer.terminate();
        sockets.close();
        await new Promise(resolve => server.close(resolve));
    });
    const cdp = await connect(server.address().port, { launchTimeoutMs: 2000 });
    assert.equal(await cdp.ev("value"), 42);
    await assert.rejects(cdp.send("Fake.failure"), /Expected fixture failure/);
    cdp.close();
});

test("profileFor reads the explicit test environment supplied by the runner", async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "edex-profile-env-"));
    t.after(() => fs.rmSync(root, { force: true, recursive: true }));
    const token = "local-env-token";
    fs.writeFileSync(path.join(root, profileMarker), token);
    const reported = path.join(root, "appdata", "eDEX-Nova-Preview");
    fs.mkdirSync(reported, { recursive: true });
    const fakeCdp = { waitFor: async () => reported };
    const env = { EDEX_NATIVE_TEST_ROOT: root, EDEX_NATIVE_TEST_TOKEN: token };
    assert.equal(await profileFor(fakeCdp, env), fs.realpathSync(reported));
    await assert.rejects(profileFor(fakeCdp, {}), /Missing isolated native test profile/);
    await assert.rejects(profileFor(fakeCdp), /Missing isolated native test profile/);
});
