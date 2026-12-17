"use strict";
// Native EVA suite. The runner must verify an isolated profile before any writes.
const { connect, profileFor, ready } = require("./native-harness");

const hudReady = `(() => {
    const hud = window.mods?.evaHud, node = document.getElementById("mod_evaHud");
    return !!(hud && node?.isConnected && hud.container === node && !node.hidden &&
        node.querySelectorAll(".eva-magi-card").length === 3 && node.querySelector(".eu-life-segs[role=meter]") &&
        node.querySelector("[data-sync-scope]"));
})()`;
const state = `(() => {
    const root = document.documentElement, css = getComputedStyle(root);
    const node = document.getElementById("mod_evaHud");
    return {
        theme: window.settings.theme, eva: root.dataset.eva ?? null, enabled: root.classList.contains("eva-mode"),
        accent: css.getPropertyValue("--eu-accent").trim(), bg: css.getPropertyValue("--eu-bg").trim(),
        styles: [...document.querySelectorAll("link.theming-asset")].map(link => link.getAttribute("href")),
        cards: [...(node?.querySelectorAll(".eva-magi-code") ?? [])].map(card => card.textContent),
        plate: node?.querySelector(".eu-sync-plate")?.dataset.tone ?? null,
        correctColumn: node?.parentElement.id === "mod_column_right", terminal: !!document.querySelector(".xterm")
    };
})()`;

async function runEva(cdp, testLabel) {
    const { ev, waitFor, send } = cdp;
    const testTheme = "evangelion-native-" + testLabel;
    let passed = 0, failed = 0;
    const check = (name, pass, detail) => {
        if (pass) passed++; else failed++;
        console.log(`${pass ? "PASS" : "FAIL"} | ${name}${detail ? " | " + JSON.stringify(detail).slice(0, 360) : ""}`);
    };
    const modeReady = mode => hudReady + " && document.documentElement.dataset.eva === " + JSON.stringify(mode);
    const closeEditor = `(() => {
        const modal = document.getElementById("themeEditor")?.closest(".modal_popup");
        if (modal) window.modals[modal.id.slice(6)].close();
        return true;
    })()`;
    async function reload(condition, label) {
        const before = await ev("performance.timeOrigin");
        await send("Page.reload");
        await waitFor(`performance.timeOrigin !== ${before} && (${ready}) && (${condition})`, 35_000, label);
    }
    const selectTheme = async (name, mode) => {
        await ev(`window.edex.theme.setOverride(${JSON.stringify(name)})`);
        await reload(mode ? modeReady(mode) : 'window.settings.theme === "tron" && !document.getElementById("mod_evaHud")',
            name + " renderer");
    };
    const css = key => `getComputedStyle(document.documentElement).getPropertyValue(${JSON.stringify(key)}).trim()`;
    try {
        await waitFor(ready, 35_000, "native renderer and terminal");
        await selectTheme("tron", null);
        const initial = await ev(state);
        check("Tron has no EVA HUD or EVA stylesheets", initial.theme === "tron" && !initial.enabled && !initial.eva &&
            initial.cards.length === 0 && !initial.styles.some(url => /evangelion\.css|eva_hud\.css/.test(url)), initial);
        for (const [mode, name, accent, bg, font] of [
            ["original", "evangelion", "#f08724", "#060405", "Barlow Condensed"],
            ["modern", "evangelion-modern", "#d5b465", "#09090b", "Geist"],
            ["mono", "evangelion-mono", "#e9e9e9", "#0a0a0a", "Geist Mono"]
        ]) {
            await selectTheme(name, mode);
            const view = await ev(state);
            check(mode + ": theme tokens, styles and connected HUD", view.enabled && view.eva === mode &&
                view.accent === accent && view.bg === bg && view.correctColumn && view.terminal &&
                ["evangelion.css", "eva_hud.css"].every(file => view.styles.some(url => url.endsWith("/" + file))), view);
            check(mode + ": MAGI subsystems and status plate", view.cards.join(",") === "CASPER,BALTHASAR,MELCHIOR" &&
                ["ok", "warn", "alert", "neutral"].includes(view.plate), view);
            const loaded = await ev(`(async () => {
                const loaded = await document.fonts.load(${JSON.stringify("400 12px " + JSON.stringify(font))});
                return loaded.length > 0 && loaded.every(font => font.status === "loaded");
            })()`);
            check(mode + ": bundled font loads", loaded);
            await waitFor(`Number.isFinite(window.mods.evaHud.model.status("cpu", Date.now()).value) &&
                document.querySelector("#mod_evaHud [data-sync-scope]")?.getAttribute("d")`, 15_000, mode + " CPU telemetry graph");
            check(mode + ": live CPU telemetry drives the graph (other sensors optional)", true);

            if (mode === "original") {
                const demo = await ev(`(async () => {
                    const hud = window.mods.evaHud, model = hud.model, term = window.term[0];
                    hud.openDemo();
                    const panel = document.getElementById("eva-demo-panel"), dialog = panel.closest("dialog");
                    panel.querySelector('[data-option="heat"]').click();
                    const entry = panel.querySelector('.eva-event[data-status="alert"]');
                    const heat = panel.querySelector(".eu-sync-plate").dataset.tone === "alert" && Boolean(entry);
                    entry?.click();
                    const history = entry?.getAttribute("aria-pressed") === "true";
                    panel.querySelector('[data-option="missing"]').click();
                    const gap = Boolean(panel.querySelector('.eva-magi-metric:not([hidden])[data-status="unknown"]'));
                    panel.querySelector('[data-option="mono"]').click();
                    const separatePalette = panel.dataset.eva === "mono" && document.documentElement.dataset.eva === "original";
                    dialog.close();
                    return { heat, history, gap, separatePalette, separateModel: hud.model === model, terminalIntact: window.term[0] === term };
                })()`);
                check("Gallery: overheat, historical event, missing sensor and independent demo state",
                    Object.values(demo).every(Boolean), demo);
                await waitFor('!document.getElementById("eva-demo-panel")', 3000, "gallery cleanup");
            }
        }

        // Make the test theme the saved setting so a page reload exercises persistence.
        await ev(`(async () => {
            await window.edex.settings.save({ ...window.settings, theme: "evangelion" });
            await window.edex.theme.setOverride(null);
        })()`);
        await reload(modeReady("original"), "Original selected from saved settings");
        const edit = `(() => {
            window.openThemeEditor();
            const input = document.querySelector('#themeEditor [data-theme-path="evaTokens.accent"]');
            if (!input) return false;
            const picker = input.closest("[data-color-field]")?.querySelector('input[type=color]');
            if (!picker) return false;
            picker.value = "#4c96ff";
            picker.dispatchEvent(new Event("input", { bubbles: true }));
            return true;
        })()`;
        check("Theme editor exposes EVA accent and a color picker", await ev(edit));
        await waitFor(css("--eu-accent") + ' === "#4c96ff"', 5000, "EVA live palette preview");
        await ev(closeEditor);
        // Modal.close clears editorOpen synchronously but removes its DOM after
        // a 100 ms animation tick; wait for it before opening a new editor.
        await waitFor('!document.getElementById("themeEditor")', 5000, "theme editor closed");
        await waitFor(css("--eu-accent") + ' === "#f08724"', 5000, "EVA palette restored on close");
        check("Theme preview applies and cancel restores the original palette", true);
        if (!await ev(edit)) throw new Error("Cannot reopen EVA theme editor.");
        await ev(`(async () => {
            document.getElementById("themeEditor-name").value = ${JSON.stringify(testTheme)};
            await window.saveThemeEditor();
        })()`);
        const savedTheme = await ev(`window.edex.themes.read(${JSON.stringify(testTheme)})`);
        check("Theme editor saves a new EVA theme with edited token", savedTheme?.eva === "original" &&
            savedTheme.evaTokens?.accent === "#4c96ff");
        await ev(closeEditor);
        await reload(modeReady("original") + " && window.settings.theme === " + JSON.stringify(testTheme), "saved custom EVA theme");
        check("Saved theme reloads with selected palette and HUD", await ev(css("--eu-accent")) === "#4c96ff");
    } catch (error) {
        failed++;
        console.error("EVA suite error:", error.stack || error);
    } finally {
        try {
            await ev(closeEditor);
            await ev(`(async () => {
                await window.edex.settings.save({ ...window.settings, theme: "tron" });
                await window.edex.theme.setOverride(null);
                if (window.edex.themes.read(${JSON.stringify(testTheme)}))
                    await window.edex.themes.remove(${JSON.stringify(testTheme)});
            })()`);
            await reload('window.settings.theme === "tron" && !document.getElementById("mod_evaHud")', "restored Tron");
            const after = await ev(state);
            check("Cleanup restores Tron without any EVA assets or test theme", !after.enabled && !after.eva &&
                !after.styles.some(url => /evangelion\.css|eva_hud\.css/.test(url)) &&
                await ev(`!window.edex.themes.read(${JSON.stringify(testTheme)})`));
        } catch (error) { failed++; console.error("EVA cleanup error:", error.message); }
    }
    console.log(`SUMMARY: ${passed}/${passed + failed} passed, ${failed} failed`);
    return failed === 0;
}

async function nativeMain() {
    const errors = [];
    const cdp = await connect(process.env.CDP_PORT, { onEvent(message) {
        if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
    } });
    try {
        await profileFor(cdp);
        const ok = await runEva(cdp, process.env.EDEX_NATIVE_TEST_TOKEN.slice(0, 8));
        if (errors.length) console.error("Unexpected renderer exceptions:", errors);
        process.exitCode = ok && !errors.length ? 0 : 1;
    } finally { cdp.close(); }
}

if (require.main === module) nativeMain().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
module.exports = { runEva };
