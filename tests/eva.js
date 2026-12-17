// eDEX-Nova 4.1.1 Evangelion mode suite: EVA themes, evaTokens, theme editor, cleanup.
// Usage: CDP_PORT=<port> node tests/eva.js (leaves the app on theme tron with overrides cleared).
const http = require("http");
const path = require("path");
const WebSocket = require(path.join(__dirname, "..", "node_modules", "ws"));

function getTargets() {
    return new Promise((resolve, reject) => {
        http.get(`http://127.0.0.1:${process.env.CDP_PORT || "9240"}/json`, res => {
            let d = "";
            res.on("data", c => d += c);
            res.on("end", () => resolve(JSON.parse(d)));
        }).on("error", reject);
    });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
    const targets = await getTargets();
    const page = targets.find(t => t.type === "page" && /tauri\.localhost/.test(t.url || "")) || targets.find(t => t.type === "page");
    const ws = new WebSocket(page.webSocketDebuggerUrl, { maxPayload: 200 * 1024 * 1024 });
    let seq = 0;
    const pending = new Map();
    const runtimeErrors = [];
    let collectErrors = false;

    ws.on("message", raw => {
        const m = JSON.parse(raw);
        if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
        if (!collectErrors) return;
        if (m.method === "Runtime.exceptionThrown") {
            const d = m.params.exceptionDetails;
            runtimeErrors.push("exception: " + ((d.exception && (d.exception.description || d.exception.value)) || d.text));
        } else if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") {
            runtimeErrors.push("console.error: " + m.params.args.map(a => a.value || a.description || "").join(" ").slice(0, 300));
        }
    });

    const send = (method, params = {}) => new Promise(resolve => {
        const id = ++seq;
        pending.set(id, resolve);
        ws.send(JSON.stringify({ id, method, params }));
    });
    await new Promise(r => ws.on("open", r));
    await send("Runtime.enable");
    await send("Page.enable");

    async function ev(expression) {
        const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
        if (r.result && r.result.exceptionDetails) {
            throw new Error("eval failed: " + JSON.stringify(r.result.exceptionDetails.exception || r.result.exceptionDetails).slice(0, 700));
        }
        return r.result && r.result.result ? r.result.result.value : undefined;
    }

    async function waitFor(expression, timeoutMs = 35000, label = expression) {
        const start = Date.now();
        let last;
        while (Date.now() - start < timeoutMs) {
            try {
                last = await ev(expression);
                if (last) return last;
            } catch (e) { /* context destroyed during reload */ }
            await sleep(400);
        }
        throw new Error("timeout waiting for " + label + " (last=" + JSON.stringify(last) + ")");
    }

    let passed = 0, failed = 0;
    function record(name, pass, details) {
        if (pass) passed++; else failed++;
        console.log((pass ? "PASS" : "FAIL") + " | " + name + (details !== undefined ? " | " + JSON.stringify(details).slice(0, 300) : ""));
    }

    async function reload() {
        await send("Page.reload", { ignoreCache: false });
        await sleep(1200);
    }

    const HUD_LIVE = `(() => { const h = window.mods && window.mods.evaHud; const d = document.getElementById('mod_evaHud'); return !!(h && d && h.container === d && d.isConnected && document.querySelectorAll('#mod_evaHud .eu-life-segs').length >= 2 && /\\d/.test((d.querySelector('.eu-sync-ro-v b') || {}).textContent || '') && getComputedStyle(d).opacity === '1'); })()`;
    const UI_READY = `!!(window.mods && window.mods.netstat && window.mods.evaHud === undefined && document.querySelectorAll('#mod_column_right > div').length >= 3)`;

    async function setTheme(theme) {
        await ev(`window.edex.theme.setOverride(${JSON.stringify(theme)})`);
        await reload();
        if (theme && theme.startsWith("evangelion")) {
            return waitFor(HUD_LIVE, 35000, "EVA HUD live");
        }
        return waitFor(UI_READY, 30000, "UI ready");
    }

    const STATE = `(() => {
        const root = document.documentElement;
        const hud = window.mods && window.mods.evaHud;
        const dom = document.getElementById('mod_evaHud');
        const cs = getComputedStyle(root);
        const css = getComputedStyle(document.querySelector('#mod_column_left > h3.title'));
        const plate = dom && dom.querySelector('.eu-sync-plate');
        const values = dom ? Array.from(dom.querySelectorAll('.eu-sync-ro-v b')).map(b => b.textContent) : [];
        const CJK = /[\\u3000-\\u30FF\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uF900-\\uFAFF\\uFF66-\\uFF9D]/;
        const cjk = [];
        const text = document.body.innerText || '';
        const m = text.match(new RegExp(CJK.source, 'g'));
        if (m) cjk.push('text:' + m.join(''));
        document.querySelectorAll('section > h3.title').forEach(t => {
            [t, ...t.querySelectorAll('p')].forEach(el => {
                ['::before', '::after'].forEach(pseudo => {
                    const c = getComputedStyle(el, pseudo).content;
                    if (c && c !== 'none' && c !== 'normal' && CJK.test(c)) cjk.push('pseudo:' + c);
                });
            });
        });
        return {
            theme: window.settings.theme,
            evaMode: root.classList.contains('eva-mode'),
            eva: root.dataset.eva || null,
            accent: cs.getPropertyValue('--eu-accent').trim(),
            bg: cs.getPropertyValue('--eu-bg').trim(),
            bodyBg: getComputedStyle(document.body).backgroundColor,
            ok: cs.getPropertyValue('--eu-ok').trim(),
            inlineAccent: root.style.getPropertyValue('--eu-accent').trim(),
            inlineR: root.style.getPropertyValue('--color_r').trim(),
            colorR: cs.getPropertyValue('--color_r').trim(),
            assets: Array.from(document.querySelectorAll('link.theming-asset')).map(l => l.getAttribute('href')),
            themes: window.edex.themes.list ? window.edex.themes.list().filter(n => n.indexOf('evangelion') === 0) : [],
            hudPresent: !!dom,
            hudInRegistry: !!(window.moduleRegistry && (window.moduleRegistry.layout.right || []).includes('evaHud')),
            hudFirst: !!(dom && dom.parentNode && dom.parentNode.children[1] === dom),
            hudConnected: !!(hud && dom && hud.container === dom && dom.isConnected),
            hudOpacity: dom ? getComputedStyle(dom).opacity : null,
            plateText: plate ? plate.textContent.trim() : null,
            plateTone: plate ? plate.dataset.tone : null,
            hudState: dom && dom.querySelector('.eu-sync') ? dom.querySelector('.eu-sync').dataset.state : null,
            values,
            bars: dom ? dom.querySelectorAll('.eu-life-segs').length : 0,
            traceLen: dom && dom.querySelector('.eu-sync-trace') ? dom.querySelector('.eu-sync-trace').getAttribute('d').length : 0,
            cjk,
            titleColor: css.color,
            titleTransform: css.textTransform,
            titleAfter: getComputedStyle(document.querySelector('#mod_column_left > h3.title > p:first-child'), '::after').content,
            fonts: {
                barlow: document.fonts.check('700 12px "Barlow Condensed"'),
                league: document.fonts.check('400 12px "League Gothic"'),
                share: document.fonts.check('400 12px "Share Tech Mono"'),
                geist: document.fonts.check('600 12px "Geist"'),
                geistMono: document.fonts.check('400 12px "Geist Mono"')
            }
        };
    })()`;

    const CLOSE_MODALS = `(() => { Object.keys(window.modals || {}).forEach(id => { try { window.modals[id].close(); } catch (e) {} }); return true; })()`;

    try {
        // ---------- 0. baseline (saved theme tron, override cleared) ----------
        await setTheme(null);
        let base = await ev(STATE);
        console.log("BASELINE:", JSON.stringify({ theme: base.theme, evaMode: base.evaMode, assets: base.assets, hud: base.hudPresent, themes: base.themes, colorR: base.colorR, inlineAccent: base.inlineAccent }));
        record("Baseline is the saved theme tron (no EVA)", base.theme === "tron" && base.evaMode === false && base.eva === null && base.assets.length === 0 && base.hudPresent === false && base.hudInRegistry === false && base.inlineAccent === "", { theme: base.theme, eva: base.eva, assets: base.assets });
        record("Three evangelion themes are listed", ["evangelion", "evangelion-modern", "evangelion-mono"].every(n => base.themes.includes(n)), base.themes);

        // ---------- 1. evangelion (Original) -----------------------------------
        runtimeErrors.length = 0; collectErrors = true;
        await setTheme("evangelion");
        let s = await ev(STATE);
        record("Original: eva-mode + data-eva=original", s.evaMode === true && s.eva === "original", s.eva);
        record("Original: palette tokens applied from JSON", s.accent === "#f08724" && s.bg === "#060405" && s.ok === "#5ee39b" && s.inlineAccent === "#f08724" && s.inlineR === "240" && s.colorR === "240" && s.bodyBg === "rgb(6, 4, 5)", { accent: s.accent, bg: s.bg, ok: s.ok, inlineR: s.inlineR, colorR: s.colorR });
        record("Original: both EVA stylesheets loaded", s.assets.length === 2 && s.assets.includes("assets/css/evangelion.css") && s.assets.includes("assets/css/eva_hud.css"), s.assets);
        record("Original: bundled fonts available", s.fonts.barlow && s.fonts.league && s.fonts.share, s.fonts);
        record("HUD mounted at top of right column", s.hudPresent && s.hudInRegistry && s.hudFirst && s.hudConnected && s.hudOpacity === "1", { present: s.hudPresent, first: s.hudFirst, connected: s.hudConnected, opacity: s.hudOpacity });
        record("HUD shows live telemetry", s.values.length === 3 && s.values.every(v => /\d/.test(v)) && s.bars >= 2 && s.traceLen > 0, { values: s.values, bars: s.bars, traceLen: s.traceLen });
        record("HUD plate has Russian text and a valid tone", ["ok", "warn", "alert", "neutral"].includes(s.plateTone) && ["НОРМА", "ВНИМАНИЕ", "КРИТИЧНО", "НЕПОЛНЫЕ ДАННЫЕ", "НЕТ ДАННЫХ"].includes(s.plateText.toUpperCase()), { plate: s.plateText, tone: s.plateTone });
        record("No CJK characters in the UI or HUD (Original)", s.cjk.length === 0, s.cjk);
        record("Original: title strips restyled without kanji pseudo-content", s.titleColor === "rgb(240, 135, 36)" && s.titleTransform === "uppercase" && (s.titleAfter === "none" || s.titleAfter === "normal"), { titleColor: s.titleColor, titleAfter: s.titleAfter });

        // A demo overheat exercises the live view component without changing real hardware state.
        const alert = await ev(`(() => {
            const hud = window.mods.evaHud;
            hud.openDemo();
            const demo = document.querySelector("#eva-demo-panel");
            demo.querySelector('[data-option="heat"]').click();
            const plate = demo.querySelector(".eu-sync-plate");
            const out = { tone: plate.dataset.tone, state: demo.querySelector(".eu-sync").dataset.state,
                alerts: demo.querySelectorAll('.eva-event[data-status="alert"]').length };
            demo.closest("dialog").close();
            return out;
        })()`);
        record("EVA demo overload: sustained critical state and timeline entries", alert.tone === "alert" && alert.state === "out" && alert.alerts > 0, alert);

        // Theme editor: EVA palette section + live preview
        const preview = await ev(`(async () => {
            window.settings.theme = 'evangelion';
            window.openThemeEditor();
            await new Promise(r => setTimeout(r, 800));
            const editor = document.getElementById('themeEditor');
            const fields = editor ? Array.from(editor.querySelectorAll('[data-theme-path^="evaTokens."]')).map(i => i.dataset.themePath) : [];
            const accentInput = document.getElementById('themeEditor-evaTokens-accent');
            const bgInput = document.getElementById('themeEditor-evaTokens-bg');
            const out = { open: !!editor, fieldCount: fields.length, hasAccent: fields.includes('evaTokens.accent'), hasGlow: fields.includes('evaTokens.glow'), accentValue: accentInput ? accentInput.value : null, hasLegacyR: !!document.getElementById('themeEditor-colors-r') };
            if (accentInput && bgInput) {
                accentInput.value = '#4c96ff';
                bgInput.value = '#04070d';
                accentInput.dispatchEvent(new Event('input', { bubbles: true }));
                await new Promise(r => setTimeout(r, 700));
            }
            const root = document.documentElement;
            const cs = getComputedStyle(root);
            out.liveAccent = cs.getPropertyValue('--eu-accent').trim();
            out.liveBg = cs.getPropertyValue('--eu-bg').trim();
            out.liveR = cs.getPropertyValue('--color_r').trim();
            out.liveBodyBg = getComputedStyle(document.body).backgroundColor;
            return out;
        })()`);
        record("Theme editor: EVA palette section replaces R/G/B", preview.open && preview.fieldCount === 20 && preview.hasAccent && preview.hasGlow && preview.accentValue === "#f08724" && preview.hasLegacyR === false, preview);
        record("Theme editor: live palette preview applies tokens", preview.liveAccent === "#4c96ff" && preview.liveBg === "#04070d" && preview.liveR === "76" && preview.liveBodyBg === "rgb(4, 7, 13)", { accent: preview.liveAccent, bg: preview.liveBg, r: preview.liveR, bodyBg: preview.liveBodyBg });
        await ev(CLOSE_MODALS);
        await sleep(900);
        const reverted = await ev(`(() => { const cs = getComputedStyle(document.documentElement); window.settings.theme = 'tron'; return { accent: cs.getPropertyValue('--eu-accent').trim(), bg: cs.getPropertyValue('--eu-bg').trim() }; })()`);
        record("Theme editor: closing without saving restores the theme", reverted.accent === "#f08724" && reverted.bg === "#060405", reverted);
        record("No runtime errors in Original", runtimeErrors.length === 0, runtimeErrors.slice(0, 4));

        // ---------- 2. evangelion-modern ----------------------------------------
        runtimeErrors.length = 0;
        await setTheme("evangelion-modern");
        s = await ev(STATE);
        record("Modern: eva-mode + tokens from JSON", s.eva === "modern" && s.accent === "#d5b465" && s.bg === "#09090b" && s.bodyBg === "rgb(9, 9, 11)" && s.ok === "#d5b465", { eva: s.eva, accent: s.accent, bg: s.bg, ok: s.ok });
        record("Modern: Geist fonts + live HUD", s.fonts.geist && s.fonts.geistMono && s.hudConnected && s.values.every(v => /\d/.test(v)) && s.bars >= 2, { values: s.values, plate: s.plateText });
        record("No CJK characters in the UI or HUD (Modern)", s.cjk.length === 0, s.cjk);
        record("Modern: no runtime errors", runtimeErrors.length === 0, runtimeErrors.slice(0, 4));

        // ---------- 3. evangelion-mono ------------------------------------------
        runtimeErrors.length = 0;
        await setTheme("evangelion-mono");
        s = await ev(STATE);
        const monoGlobe = await ev("window.theme.globe");
        record("Mono: eva-mode + zero-hue tokens from JSON", s.eva === "mono" && s.accent === "#e9e9e9" && s.bg === "#0a0a0a" && s.bodyBg === "rgb(10, 10, 10)" && s.ok === "#c8c8c8", { eva: s.eva, accent: s.accent, bg: s.bg, ok: s.ok });
        record("Mono: live HUD + monochrome globe config", s.hudConnected && s.values.every(v => /\d/.test(v)) && s.bars >= 2 && monoGlobe.base === "#000000" && monoGlobe.marker === "#ffffff", { values: s.values, globe: monoGlobe });
        record("No CJK characters in the UI or HUD (Mono)", s.cjk.length === 0, s.cjk);
        record("Mono: no runtime errors", runtimeErrors.length === 0, runtimeErrors.slice(0, 4));

        // ---------- 4. custom palette: save from the theme editor, reload --------
        runtimeErrors.length = 0;
        await ev("(async () => { window.settings.theme = 'evangelion'; await window.edex.settings.save(window.settings); await window.edex.theme.setOverride(null); return true; })()");
        await reload();
        await waitFor(HUD_LIVE, 35000, "EVA HUD live (settings theme)");
        const savedForm = await ev(`(async () => {
            window.openThemeEditor();
            await new Promise(r => setTimeout(r, 800));
            const set = (path, value) => { const el = document.getElementById('themeEditor-' + path.replace(/\\./g, '-')); el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); };
            document.getElementById('themeEditor-name').value = 'evangelion-blue-test';
            set('evaTokens.accent', '#4c96ff');
            set('evaTokens.bg', '#04070d');
            set('evaTokens.ok', '#7fe0ff');
            set('evaTokens.glow', '0 0 12px rgba(76, 150, 255, 0.5)');
            await new Promise(r => setTimeout(r, 400));
            window.saveThemeEditor();
            await new Promise(r => setTimeout(r, 900));
            const theme = window.edex.themes.read('evangelion-blue-test');
            const cs = getComputedStyle(document.documentElement);
            return {
                status: (document.getElementById('themeEditorStatus') || {}).textContent || '',
                settingsTheme: window.settings.theme,
                liveAccent: cs.getPropertyValue('--eu-accent').trim(),
                saved: theme ? { eva: theme.eva, css: theme.css, accent: theme.evaTokens && theme.evaTokens.accent, bg: theme.evaTokens && theme.evaTokens.bg, ok: theme.evaTokens && theme.evaTokens.ok, glow: theme.evaTokens && theme.evaTokens.glow, r: theme.colors && theme.colors.r, g: theme.colors && theme.colors.g, b: theme.colors && theme.colors.b } : null
            };
        })()`);
        record("Theme editor: Save writes the custom EVA theme", savedForm.settingsTheme === "evangelion-blue-test" && savedForm.liveAccent === "#4c96ff" && savedForm.saved && savedForm.saved.eva === "original" && Array.isArray(savedForm.saved.css) && savedForm.saved.css.length === 2 && savedForm.saved.accent === "#4c96ff" && savedForm.saved.bg === "#04070d" && savedForm.saved.ok === "#7fe0ff" && savedForm.saved.glow === "0 0 12px rgba(76, 150, 255, 0.5)" && savedForm.saved.r === 76 && savedForm.saved.g === 150 && savedForm.saved.b === 255, savedForm);
        await ev(CLOSE_MODALS);
        await sleep(700);
        await reload();
        await waitFor(HUD_LIVE, 35000, "EVA HUD live (custom theme)");
        s = await ev(STATE);
        record("Custom theme reloads as EVA with the new palette", s.theme === "evangelion-blue-test" && s.evaMode && s.eva === "original" && s.accent === "#4c96ff" && s.bg === "#04070d" && s.ok === "#7fe0ff" && s.inlineR === "76" && s.colorR === "76" && s.bodyBg === "rgb(4, 7, 13)" && s.assets.length === 2, { theme: s.theme, eva: s.eva, accent: s.accent, bg: s.bg, ok: s.ok, r: s.colorR, bodyBg: s.bodyBg });
        record("Custom theme: HUD live, no CJK", s.hudConnected && s.values.every(v => /\d/.test(v)) && s.bars >= 2 && s.cjk.length === 0, { values: s.values, bars: s.bars, cjk: s.cjk });

        // ---------- 5. cleanup: remove test theme, restore tron ------------------
        await ev("(async () => { await window.edex.themes.remove('evangelion-blue-test'); window.settings.theme = 'tron'; await window.edex.settings.save(window.settings); await window.edex.theme.setOverride(null); return true; })()");
        await reload();
        await waitFor(UI_READY, 30000, "UI ready after cleanup");
        base = await ev(STATE);
        const disk = await ev("window.edex.settings.load()");
        record("Cleanup: saved theme is tron again, test theme removed", base.theme === "tron" && disk.theme === "tron" && !base.evaMode && base.assets.length === 0 && base.hudPresent === false && base.inlineAccent === "" && base.colorR !== "76" && !base.themes.includes("evangelion-blue-test"), { theme: base.theme, diskTheme: disk.theme, eva: base.eva, assets: base.assets, themes: base.themes, colorR: base.colorR, inlineAccent: base.inlineAccent });

        console.log(`SUMMARY: ${passed}/${passed + failed} passed, ${failed} failed`);
        ws.close();
        process.exit(failed ? 1 : 0);
    } catch (error) {
        console.error("FATAL", error);
        console.error(`PARTIAL: ${passed}/${passed + failed} passed, ${failed} failed`);
        try {
            // best-effort cleanup so a failed run does not leave the test theme active
            await ev("(async () => { try { await window.edex.themes.remove('evangelion-blue-test'); } catch (e) {} window.settings.theme = 'tron'; await window.edex.settings.save(window.settings); await window.edex.theme.setOverride(null); return true; })()");
        } catch (e) {}
        ws.close();
        process.exit(1);
    }
})().catch(e => { console.error("FATAL-OUTER", e); process.exit(1); });
