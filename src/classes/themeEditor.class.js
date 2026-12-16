(function() {
    let currentName = null;
    let originalTheme = null;
    let previewTimer = null;
    let editorOpen = false;

    const PRESETS = [
        ["Cyber Blue", "#00BFFF", "#00FFFF", "#050D18"],
        ["Matrix", "#00FF41", "#008F11", "#020A04"],
        ["Evangelion", "#FF8800", "#FF3030", "#100806"],
        ["Neon Purple", "#BC13FE", "#FF00AA", "#0B0315"],
        ["Blood Red", "#FF2020", "#AA0000", "#100202"],
        ["Arctic", "#E0FFFF", "#88CCFF", "#101820"],
        ["Amber", "#FFBF00", "#FF7700", "#100C02"]
    ];
    const t = (id, fallback) => window.t("themeEditor." + id, fallback);
    const esc = value => window._escapeHtml(String(value ?? ""));

    function colorParts(value) {
        try {
            const parsed = window.color(value);
            return { hex: parsed.hex(), alpha: parsed.alpha() };
        } catch {
            return null;
        }
    }

    function themeField(path, label, value, type, fallback) {
        const name = esc(t("field." + path, label));
        const markup = `<input type="${type === "number" ? "number" : "text"}" aria-label="${name}"
            data-theme-path="${path}" value="${esc(value)}"${type === "number" ? ' step="any"' : ""}>`;
        if (type !== "color" && type !== "alpha") {
            return `<label class="theme-field"><span>${name}</span>${markup}</label>`;
        }
        const parsed = colorParts(value || fallback || "#000000") || { hex: "#000000", alpha: 1 };
        return `<div class="theme-field" data-color-field>
            <span>${name}</span>
            <input type="color" aria-label="${esc(t("picker", "Pick color"))}: ${name}" value="${parsed.hex}">
            ${markup}
            ${typeof window.EyeDropper === "function" ? `<button type="button" data-eyedropper
                title="${esc(t("eyedropper", "Pick a color from the screen"))}"
                aria-label="${esc(t("eyedropper", "Pick a color from the screen"))}: ${name}">⊙</button>` : ""}
            ${type === "alpha" ? `<input type="range" min="0" max="1" step="0.01"
                aria-label="${esc(t("opacity", "Opacity"))}: ${name}" value="${parsed.alpha}">` : ""}
        </div>`;
    }

    function accentValue(theme) {
        const { r, g, b } = theme.colors;
        return window.color.rgb(r, g, b).hex();
    }

    function gallery() {
        const themes = window.edex.themes.list().map(name => {
            const theme = window.edex.themes.read(name);
            if (!theme?.colors) return "";
            const swatches = [accentValue(theme), theme.terminal?.foreground, theme.terminal?.background]
                .map(value => value && colorParts(value)?.hex).filter(Boolean);
            return `<button type="button" data-theme-card="${esc(name)}"
                aria-pressed="${name === currentName}">${swatches.map(hex =>
                    `<i class="theme-swatch" style="background:${hex}"></i>`).join("")}
                ${esc(name)}</button>`;
        });
        return `<details class="theme-gallery"><summary>${t("gallery", "Installed themes")}</summary>
            <div class="theme-presets">${themes.join("")}</div></details>`;
    }

    const PALETTE_FORMAT = "edex-nova-colors";
    const COLOR_STORE = "edex-nova:theme-editor:";
    let activeColor = null;

    function savedColors(key) {
        try {
            const values = JSON.parse(localStorage.getItem(COLOR_STORE + key) || "[]");
            return Array.isArray(values) ? values.filter(hex => /^#[0-9a-f]{6}$/i.test(hex)).slice(0, 20) : [];
        } catch { return []; }
    }

    function rememberColor(key, hex, toggle = false) {
        const previous = savedColors(key);
        const next = previous.filter(value => value !== hex);
        if (!toggle || next.length === previous.length) next.unshift(hex);
        try {
            localStorage.setItem(COLOR_STORE + key, JSON.stringify(next.slice(0, 20)));
        } catch { /* The editor also works when local storage is unavailable. */ }
        renderColorLists();
    }

    function renderColorLists() {
        for (const key of ["recent", "favorites"]) {
            const list = document.getElementById("themeEditor-" + key);
            if (!list) continue;
            list.replaceChildren(...savedColors(key).map(hex => {
                const button = document.createElement("button");
                button.type = "button";
                button.title = hex;
                button.setAttribute("aria-label", hex);
                button.className = "theme-swatch";
                button.style.backgroundColor = hex;
                button.addEventListener("click", () => {
                    if (!activeColor?.isConnected) return;
                    activeColor.value = hex;
                    handleInput({ target: activeColor });
                    syncHsv();
                    rememberColor("recent", hex);
                });
                return button;
            }));
        }
    }

    function toolsSection() {
        return `<details class="theme-gallery">
            <summary>${t("advanced", "HSV, recent and favorite colors")}</summary>
            <div class="theme-color-tools">
                <label>${t("target", "Color to edit")}
                    <select id="themeEditor-colorTarget"></select>
                </label>
                <div id="themeEditor-wheel" title="${esc(t("wheel", "Hue and saturation wheel"))}"
                    aria-hidden="true"><i></i></div>
                <label>${t("hue", "Hue")} <input id="themeEditor-hue" type="range" min="0" max="359"></label>
                <label>${t("saturation", "Saturation")} <input id="themeEditor-saturation" type="range" min="0" max="100"></label>
                <label>${t("brightness", "Brightness")} <input id="themeEditor-brightness" type="range" min="0" max="100"></label>
                <button type="button" id="themeEditor-favorite">${t("favoriteToggle", "Toggle favorite")}</button>
                <div>${t("recent", "Recent colors")} <span id="themeEditor-recent" class="theme-presets"></span></div>
                <div>${t("favorites", "Favorites")} <span id="themeEditor-favorites" class="theme-presets"></span></div>
            </div>
        </details>`;
    }

    function sliders() {
        return ["hue", "saturation", "brightness"].map(key => document.getElementById("themeEditor-" + key));
    }

    function positionWheel(h, s) {
        const marker = document.querySelector("#themeEditor-wheel i");
        const angle = h * Math.PI / 180;
        marker.style.left = `${50 + Math.sin(angle) * s / 2}%`;
        marker.style.top = `${50 - Math.cos(angle) * s / 2}%`;
    }

    function syncHsv() {
        if (!activeColor) return;
        const [h, s, v] = window.color(activeColor.value).hsv().array();
        sliders().forEach((slider, index) => { slider.value = Math.min(index === 0 ? 359 : 100, Math.round([h, s, v][index])); });
        const target = document.getElementById("themeEditor-colorTarget");
        target.value = activeColor.closest("[data-color-field]").querySelector("[data-theme-path]").dataset.themePath;
        positionWheel(h, s);
    }

    function hsvInput() {
        if (!activeColor) return;
        const [h, s, v] = sliders().map(input => Number(input.value));
        activeColor.value = window.color.hsv(h, s, v).hex();
        handleInput({ target: activeColor });
        positionWheel(h, s);
    }

    function setActiveColor(picker, sync = true) {
        activeColor = picker;
        if (sync) syncHsv();
    }

    function wireColorTools() {
        const pickers = Array.from(document.querySelectorAll('#themeEditor input[type="color"]'));
        const target = document.getElementById("themeEditor-colorTarget");
        target.replaceChildren(...pickers.map(picker => {
            const input = picker.closest("[data-color-field]").querySelector("[data-theme-path]");
            return new Option(input.getAttribute("aria-label"), input.dataset.themePath);
        }));
        target.addEventListener("change", () => setActiveColor(pickers[target.selectedIndex]));
        setActiveColor(pickers[0]);
        for (const slider of sliders()) {
            slider.addEventListener("input", hsvInput);
            slider.addEventListener("change", () => rememberColor("recent", activeColor.value.toUpperCase()));
        }
        const wheel = document.getElementById("themeEditor-wheel");
        function pointerColor(event) {
            const bounds = wheel.getBoundingClientRect();
            const dx = (event.clientX - bounds.left) / bounds.width - 0.5;
            const dy = (event.clientY - bounds.top) / bounds.height - 0.5;
            const [hue, saturation] = sliders();
            hue.value = Math.floor((Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360);
            saturation.value = Math.min(100, Math.round(Math.hypot(dx, dy) * 200));
            hsvInput();
        }
        wheel.addEventListener("pointerdown", event => {
            if (event.button !== 0) return;
            wheel.setPointerCapture(event.pointerId);
            pointerColor(event);
        });
        wheel.addEventListener("pointermove", event => {
            if (wheel.hasPointerCapture(event.pointerId)) pointerColor(event);
        });
        wheel.addEventListener("pointerup", event => {
            if (!wheel.hasPointerCapture(event.pointerId)) return;
            pointerColor(event);
            rememberColor("recent", activeColor.value.toUpperCase());
        });
        document.getElementById("themeEditor-favorite").addEventListener("click", () =>
            rememberColor("favorites", activeColor.value.toUpperCase(), true));
        renderColorLists();
    }

    function paletteFields() {
        return new Map(Array.from(document.querySelectorAll("#themeEditor [data-color-field] [data-theme-path]"),
            input => [input.dataset.themePath, input]));
    }

    function exportPalette() {
        const colors = {};
        for (const [path, input] of paletteFields()) {
            const picker = input.closest("[data-color-field]").querySelector('input[type="color"]');
            const value = input.value.trim() || picker.value;
            const parsed = colorParts(value);
            if (parsed) colors[path] = parsed.alpha < 1 ? window.color(value).rgb().string() : parsed.hex;
        }
        const json = JSON.stringify({ format: PALETTE_FORMAT, version: 1, colors }, null, 2);
        const link = document.createElement("a");
        const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
        link.href = url;
        link.download = (currentName || "palette") + ".palette.json";
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    async function importPalette(file) {
        if (!file) return;
        const status = document.getElementById("themeEditorStatus");
        try {
            if (file.size > 65536) throw new Error();
            const palette = JSON.parse(await file.text());
            if (!editorOpen || !status.isConnected) return;
            if (palette?.format !== PALETTE_FORMAT || palette.version !== 1 || !palette.colors ||
                typeof palette.colors !== "object" || Array.isArray(palette.colors)) throw new Error();
            const fields = paletteFields();
            const edits = [];
            for (const [path, value] of Object.entries(palette.colors)) {
                if (typeof value !== "string" || value.length > 100 || !value.trim() || !colorParts(value)) throw new Error();
                if (fields.has(path)) edits.push([fields.get(path), value]);
            }
            if (!edits.length) throw new Error();
            for (const [input, value] of edits) {
                input.value = value;
                handleInput({ target: input });
            }
            preview();
            status.textContent = t("imported", "Palette loaded. Save to keep the changes.");
        } catch {
            if (status.isConnected) status.textContent = t("invalidPalette", "This is not a supported eDEX-Nova palette.");
        }
    }

    function presetButtons() {
        return section(t("presets", "Color presets"), [`<div class="theme-presets">${PRESETS.map(
            ([name, ...colors], index) => `<button type="button" data-theme-preset="${index}">
                ${colors.map(hex => `<i class="theme-swatch" style="background:${hex}"></i>`).join("")}
                ${name}</button>`
        ).join("")}</div>`]);
    }

    function section(title, fields) {
        return `<fieldset class="theme-section">
            <legend>${title}</legend>
            ${fields.join("")}
        </fieldset>`;
    }

    function hexToRgb(value) {
        const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(value || "").trim());
        if (!match) return null;
        let hex = match[1];
        if (hex.length === 3) hex = hex.split("").map(c => c + c).join("");
        return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
    }

    // EVA themes keep their palette in theme.evaTokens (applied by _loadTheme as
    // inline CSS variables). Editing it here is the supported way to recolour the
    // Evangelion mode: duplicate the theme, change the values, save.
    function evaPaletteSection(theme) {
        const eva = theme.evaTokens || {};
        const fields = [
            ["bg", "Background", "color"],
            ["surface", "Panel", "color"],
            ["surface2", "Panel 2", "color"],
            ["accent", "Accent", "color"],
            ["accentInk", "Text on accent", "color"],
            ["ink", "Main text", "color"],
            ["muted", "Muted text", "alpha"],
            ["ok", "Nominal", "color"],
            ["lock", "Scope trace", "color"],
            ["drift", "Warning", "color"],
            ["alert", "Alarm", "color"],
            ["alertInk", "Text on alarm", "color"],
            ["blue", "Second series", "color"],
            ["segOff", "Unlit cell", "color"],
            ["tint", "Tint (rgba)", "alpha"],
            ["grid", "Grid (rgba)", "alpha"],
            ["gridStrong", "Strong grid (rgba)", "alpha"],
            ["glow", "Glow (box-shadow, none = off)", "text"],
            ["alertGlow", "Alarm glow", "text"],
            ["textGlow", "Text glow", "text"]
        ];
        return section(window.t("themeEditor.evaPalette", "EVA palette"), fields.map(([key, label, type]) =>
            themeField(`evaTokens.${key}`, label, eva[key], type)
        ));
    }

    function buildForm(theme) {
        const colors = theme.colors || {};
        const terminal = theme.terminal || {};
        const globe = theme.globe || {};
        const cssvars = theme.cssvars || {};
        const ansi = terminalPalette(theme, window.color);
        const isEva = Boolean(theme.eva);
        const accentSection = isEva
            ? evaPaletteSection(theme)
            : section(window.t("themeEditor.accent", "Accent"), [
                themeField("accent", "Accent", accentValue(theme), "color")
            ]);

        return `<div class="theme-toolbar">
                <label>${window.t("themeEditor.theme", "Theme")}
                    <select id="themeEditor-select">
                        ${window.edex.themes.list().map(name => `<option ${name === currentName ? "selected" : ""}>${window._escapeHtml(name)}</option>`).join("")}
                    </select>
                </label>
                <label>${window.t("themeEditor.name", "Name")}
                    <input type="text" id="themeEditor-name" value="${window._escapeHtml(currentName || "")}">
                </label>
                <button type="button" id="themeEditor-import">${t("import", "Import palette")}</button>
                <input type="file" id="themeEditor-file" accept=".json,application/json" hidden>
                <button type="button" id="themeEditor-export">${t("export", "Export palette")}</button>
                <button type="button" id="themeEditor-reset">${t("reset", "Reset edits")}</button>
                <button type="button" id="themeEditor-duplicate">${window.t("themeEditor.duplicate", "Duplicate")}</button>
            </div>
            ${gallery()}
            ${presetButtons()}
            ${toolsSection()}
            ${accentSection}
            ${section(window.t("themeEditor.uiColors", "UI colors"), [
                themeField("colors.black", "Black", colors.black, "color"),
                themeField("colors.light_black", "Light black", colors.light_black, "color"),
                themeField("colors.grey", "Grey", colors.grey, "color"),
                themeField("colors.red", "Red", colors.red, "color"),
                themeField("colors.yellow", "Yellow", colors.yellow, "color")
            ])}
            ${section(t("independent", "Independent interface colors"), [
                ["background", "Page background", terminal.background, "color"],
                ["panel", "Panel color and opacity", colors.light_black, "alpha"],
                ["border", "Panel border", accentValue(theme), "alpha"],
                ["divider", "Dividers", accentValue(theme), "alpha"],
                ["text", "Interface text", terminal.foreground, "color"],
                ["heading", "Headings", accentValue(theme), "color"],
                ["keyboard", "Virtual keyboard", accentValue(theme), "color"],
                ["notice", "Information notice", accentValue(theme), "color"],
                ["warning", "Warning notice", colors.yellow || "#ffd078", "color"],
                ["chart", "Hardware history chart", accentValue(theme), "color"]
            ].map(([key, label, fallback, type]) =>
                themeField("uiColors." + key, label, theme.uiColors?.[key], type, fallback)
            ))}
            ${section(window.t("themeEditor.terminal", "Terminal"), [
                themeField("terminal.fontFamily", "Font", terminal.fontFamily),
                themeField("terminal.foreground", "Foreground", terminal.foreground, "color"),
                themeField("terminal.background", "Background", terminal.background, "color"),
                themeField("terminal.cursor", "Cursor", terminal.cursor, "color"),
                themeField("terminal.cursorAccent", "Cursor accent", terminal.cursorAccent, "color"),
                themeField("terminal.selection", "Selection", terminal.selectionBackground || terminal.selection, "alpha"),
                themeField("terminal.fontSize", "Font size", terminal.fontSize, "number"),
                themeField("terminal.lineHeight", "Line height", terminal.lineHeight, "number"),
                themeField("terminal.letterSpacing", "Letter spacing", terminal.letterSpacing, "number")
            ])}
            ${section(t("ansi", "ANSI terminal colors"), Object.keys(ANSI_COLORS).map(key =>
                themeField("terminal.ansi." + key, key, terminal.ansi?.[key], "color",
                    ansi[key])
            ))}
            ${section(window.t("themeEditor.fonts", "Fonts"), [
                themeField("cssvars.font_main", "Main font", cssvars.font_main),
                themeField("cssvars.font_main_light", "Light font", cssvars.font_main_light)
            ])}
            ${section(window.t("themeEditor.globe", "Globe"), [
                themeField("globe.base", "Base", globe.base, "color"),
                themeField("globe.marker", "Marker", globe.marker, "color"),
                themeField("globe.pin", "Pin", globe.pin, "color"),
                themeField("globe.satellite", "Satellite", globe.satellite, "color")
            ])}
            <p class="theme-hint">${window.t("themeEditor.hint", "UI and terminal colors preview live. Close to discard unsaved changes.")}</p>`;
    }

    function readForm() {
        const theme = JSON.parse(JSON.stringify(originalTheme || {}));

        document.querySelectorAll("#themeEditor [data-theme-path][data-edited]").forEach(input => {
            const path = input.dataset.themePath.split(".");
            const value = input.value.trim();
            if (path[0] === "accent") {
                const rgb = hexToRgb(colorParts(value)?.hex);
                if (rgb && value) [theme.colors.r, theme.colors.g, theme.colors.b] = rgb;
                return;
            }
            if (input.closest("[data-color-field]") && value && !colorParts(value)) return;
            if (input.type === "number" && (!value || !Number.isFinite(Number(value)))) return;
            // Keep unchanged and implicit values exactly as they were in the JSON.
            const key = path.pop();
            let target = theme;
            for (const part of path) target = target[part] ??= {};
            if (key === "selection") delete target.selectionBackground;
            if (value) target[key] = input.type === "number" ? Number(value) : value;
            else delete target[key];
        });

        // EVA themes derive their accent triple from evaTokens.accent, so the rest of
        // eDEX-UI (scanlines, scrollbars, selection) stays in sync in the saved JSON.
        if (theme.eva && theme.evaTokens) {
            const rgb = hexToRgb(colorParts(theme.evaTokens.accent)?.hex);
            if (rgb) {
                theme.colors = theme.colors || {};
                theme.colors.r = rgb[0];
                theme.colors.g = rgb[1];
                theme.colors.b = rgb[2];
            }
        }

        return theme;
    }

    function preview() {
        if (editorOpen && document.getElementById("themeEditor")) window._loadTheme(readForm());
    }

    function schedulePreview() {
        clearTimeout(previewTimer);
        previewTimer = setTimeout(preview, 120);
    }

    function handleInput(event) {
        const input = event.target;
        const field = input.closest("[data-color-field]");
        const value = field?.querySelector("[data-theme-path]") || input;
        if (!value.dataset.themePath) return;
        value.dataset.edited = "true";
        if (field) {
            const picker = field.querySelector('input[type="color"]');
            const alpha = field.querySelector('input[type="range"]');
            if (input !== value) {
                const opacity = alpha ? Number(alpha.value) : 1;
                value.value = opacity < 1 ? window.color(picker.value).alpha(opacity).rgb().string() : picker.value;
            } else {
                const parsed = value.value.trim() ? colorParts(value.value) : null;
                if (parsed) {
                    picker.value = parsed.hex;
                    if (alpha) alpha.value = parsed.alpha;
                }
            }
            if (activeColor === picker && input !== alpha && input !== picker) syncHsv();
        }
        schedulePreview();
    }

    function applyPreset([, primary, secondary, background]) {
        const values = {
            accent: primary, "colors.black": background, "colors.light_black": background,
            "terminal.foreground": primary, "terminal.cursor": secondary, "terminal.background": background,
            "evaTokens.accent": primary, "evaTokens.blue": secondary, "evaTokens.bg": background,
            "evaTokens.surface": background
        };
        for (const [path, value] of Object.entries(values)) {
            const input = document.querySelector(`#themeEditor [data-theme-path="${path}"]`);
            if (input) {
                input.value = value;
                handleInput({ target: input });
            }
        }
        clearTimeout(previewTimer);
        preview();
    }

    function bindEditorHeader() {
        wireColorTools();
        const fileInput = document.getElementById("themeEditor-file");
        document.getElementById("themeEditor-import").addEventListener("click", () => fileInput.click());
        fileInput.addEventListener("change", () => {
            const file = fileInput.files?.[0];
            fileInput.value = "";
            importPalette(file);
        });
        document.getElementById("themeEditor-export").addEventListener("click", exportPalette);
        const select = document.getElementById("themeEditor-select");
        if (select) select.addEventListener("change", () => window.themeEditorLoad());
        const duplicate = document.getElementById("themeEditor-duplicate");
        if (duplicate) duplicate.addEventListener("click", () => window.themeEditorDuplicate());
        document.getElementById("themeEditor-reset")?.addEventListener("click", () => renderEditor(originalTheme));
        document.querySelectorAll("#themeEditor [data-theme-card]").forEach(button => {
            button.addEventListener("click", () => {
                select.value = button.dataset.themeCard;
                window.themeEditorLoad();
                const gallery = document.querySelector("#themeEditor .theme-gallery");
                if (gallery) {
                    gallery.open = true;
                    gallery.querySelector('button[aria-pressed="true"]')?.focus();
                }
            });
        });
        document.querySelectorAll("#themeEditor [data-eyedropper]").forEach(button => {
            button.addEventListener("click", async () => {
                const field = button.closest("[data-color-field]");
                try {
                    const { sRGBHex } = await new window.EyeDropper().open();
                    if (!field.isConnected || !editorOpen) return;
                    const picker = field.querySelector('input[type="color"]');
                    picker.value = sRGBHex;
                    handleInput({ target: picker });
                    setActiveColor(picker);
                    rememberColor("recent", picker.value.toUpperCase());
                } catch { /* Dismissal or unsupported browser behavior. */ }
            });
        });
        document.querySelectorAll("#themeEditor [data-theme-preset]").forEach(button => {
            button.addEventListener("click", () => applyPreset(PRESETS[Number(button.dataset.themePreset)]));
        });
    }

    function renderEditor(theme) {
        const container = document.getElementById("themeEditor");
        if (!container) return;
        clearTimeout(previewTimer);
        container.innerHTML = buildForm(theme);
        bindEditorHeader();
        preview();
    }

    window.themeEditorLoad = () => {
        const select = document.getElementById("themeEditor-select");
        if (!select) return;
        const theme = window.edex.themes.read(select.value);
        if (!theme) return;

        currentName = select.value;
        originalTheme = theme;
        renderEditor(theme);
    };

    window.themeEditorDuplicate = () => {
        const nameInput = document.getElementById("themeEditor-name");
        if (!nameInput) return;
        const stem = `${nameInput.value.trim() || "theme"}-copy`;
        const names = new Set(window.edex.themes.list().map(name => name.toLowerCase()));
        let copy = stem;
        for (let n = 2; names.has(copy.toLowerCase()); n++) copy = `${stem}-${n}`;
        nameInput.value = copy;
        window.saveThemeEditor();
    };

    let saving = false;
    window.saveThemeEditor = async () => {
        const nameInput = document.getElementById("themeEditor-name");
        if (!nameInput) return;

        const name = nameInput.value.trim();
        if (!name || saving) return;
        const status = document.getElementById("themeEditorStatus");
        const invalid = Array.from(document.querySelectorAll("#themeEditor [data-color-field] [data-edited]"))
            .find(input => input.value.trim() && !colorParts(input.value));
        if (invalid) {
            status.textContent = t("invalidColor", "Enter a valid color or use the color picker.");
            invalid.focus();
            return;
        }
        const theme = readForm();
        saving = true;
        try {
            await window.edex.themes.save(name, theme);
            await window.edex.settings.save({ ...window.settings, theme: name });
            window.settings.theme = name;
            originalTheme = theme;
            currentName = name;
            if (editorOpen) renderEditor(theme);
            else window._loadTheme(theme);
            status.textContent = t("saved", "Saved:") + " " + name;
        } catch (error) {
            status.textContent = "Error: " + (error.message || error);
        } finally {
            saving = false;
        }
    };

    window.themeEditorDelete = async () => {
        const select = document.getElementById("themeEditor-select");
        if (!select || saving) return;

        const name = select.value;
        if (!name || window.edex.themes.list().length < 2 || !confirm(`${window.t("themeEditor.deleteConfirm", "Delete theme")} "${name}"?`)) return;

        try {
            await window.edex.themes.remove(name);
            const fallback = window.edex.themes.read(window.settings.theme) ? window.settings.theme
                : window.edex.themes.list()[0];
            if (fallback) {
                await window.edex.settings.save({ ...window.settings, theme: fallback });
                window.settings.theme = fallback;
                currentName = fallback;
                originalTheme = window.edex.themes.read(fallback);
                if (editorOpen) renderEditor(originalTheme);
                else window._loadTheme(originalTheme);
            }
        } catch (error) {
            const status = document.getElementById("themeEditorStatus");
            if (status) status.innerText = "Error: " + (error.message || error);
        }
    };

    window.openThemeEditor = () => {
        if (document.getElementById("themeEditor") || saving) return;

        editorOpen = true;
        currentName = window.settings.theme;
        originalTheme = window.edex.themes.read(currentName) || {};

        window.keyboard.detach();

        new Modal({
            type: "custom",
            title: window.t("themeEditor.title", "Theme editor"),
            html: `<div id="themeEditor">${buildForm(originalTheme)}</div>
                <h6 id="themeEditorStatus">${window.t("themeEditor.editing", "Editing")} "${window._escapeHtml(currentName)}"</h6>`,
            buttons: [
                { label: window.t("themeEditor.save", "Save"), action: () => window.saveThemeEditor() },
                { label: window.t("themeEditor.delete", "Delete"), action: () => window.themeEditorDelete() },
                { label: window.t("themeEditor.openFolder", "Open themes folder"), action: () => window.edex.shell.openPath(window.edex.paths.themes) }
            ]
        }, () => {
            editorOpen = false;
            clearTimeout(previewTimer);
            const saved = window.edex.themes.read(window.settings.theme);
            if (saved) window._loadTheme(saved);
            window.keyboard.attach();
            window.term?.[window.currentTerm]?.term.focus();
        });

        bindEditorHeader();
        const editor = document.getElementById("themeEditor");
        if (editor) {
            editor.addEventListener("input", handleInput);
            editor.addEventListener("focusin", event => {
                const picker = event.target.closest("[data-color-field]")?.querySelector('input[type="color"]');
                if (picker) setActiveColor(picker);
            });
            editor.addEventListener("change", event => {
                const field = event.target.closest("[data-color-field]");
                const picker = field?.querySelector('input[type="color"]');
                const value = field?.querySelector("[data-theme-path]").value;
                if (picker && value && colorParts(value)) {
                    setActiveColor(picker);
                    rememberColor("recent", picker.value.toUpperCase());
                }
            });
        }
    };
})();
