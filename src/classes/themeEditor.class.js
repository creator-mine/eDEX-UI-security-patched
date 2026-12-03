(function() {
    let currentName = null;
    let originalTheme = null;
    let previewTimer = null;

    function themeField(path, label, value, type) {
        const id = `themeEditor-${path.replace(/\./g, "-")}`;
        const inputType = type === "number" ? "number" : "text";
        const swatch = type === "color"
            ? `<i class="theme-swatch" style="background:${value || "transparent"}"></i>`
            : "";
        return `<label class="theme-field">
            <span>${window.t("themeEditor.field." + path, label)}</span>
            <input type="${inputType}" id="${id}" data-theme-path="${path}" value="${value ?? ""}">
            ${swatch}
        </label>`;
    }

    function section(title, fields) {
        return `<fieldset class="theme-section">
            <legend>${title}</legend>
            ${fields.join("")}
        </fieldset>`;
    }

    function buildForm(theme) {
        const colors = theme.colors || {};
        const terminal = theme.terminal || {};
        const globe = theme.globe || {};
        const cssvars = theme.cssvars || {};

        return `<div class="theme-toolbar">
                <label>${window.t("themeEditor.theme", "Theme")}
                    <select id="themeEditor-select" onchange="window.themeEditorLoad()">
                        ${window.edex.themes.list().map(name => `<option ${name === currentName ? "selected" : ""}>${window._escapeHtml(name)}</option>`).join("")}
                    </select>
                </label>
                <label>${window.t("themeEditor.name", "Name")}
                    <input type="text" id="themeEditor-name" value="${window._escapeHtml(currentName || "")}">
                </label>
                <button type="button" onclick="window.themeEditorDuplicate()">${window.t("themeEditor.duplicate", "Duplicate")}</button>
            </div>
            ${section(window.t("themeEditor.accent", "Accent"), [
                themeField("colors.r", "R", colors.r, "number"),
                themeField("colors.g", "G", colors.g, "number"),
                themeField("colors.b", "B", colors.b, "number")
            ])}
            ${section(window.t("themeEditor.uiColors", "UI colors"), [
                themeField("colors.black", "Black", colors.black, "color"),
                themeField("colors.light_black", "Light black", colors.light_black, "color"),
                themeField("colors.grey", "Grey", colors.grey, "color"),
                themeField("colors.red", "Red", colors.red, "color"),
                themeField("colors.yellow", "Yellow", colors.yellow, "color")
            ])}
            ${section(window.t("themeEditor.terminal", "Terminal"), [
                themeField("terminal.fontFamily", "Font", terminal.fontFamily),
                themeField("terminal.foreground", "Foreground", terminal.foreground, "color"),
                themeField("terminal.background", "Background", terminal.background, "color"),
                themeField("terminal.cursor", "Cursor", terminal.cursor, "color"),
                themeField("terminal.cursorAccent", "Cursor accent", terminal.cursorAccent, "color"),
                themeField("terminal.selection", "Selection", terminal.selection),
                themeField("terminal.fontSize", "Font size", terminal.fontSize, "number"),
                themeField("terminal.lineHeight", "Line height", terminal.lineHeight, "number"),
                themeField("terminal.letterSpacing", "Letter spacing", terminal.letterSpacing, "number")
            ])}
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
            <p class="theme-hint">${window.t("themeEditor.hint", "UI colors and fonts preview live. Terminal colors apply after a UI reload.")}</p>`;
    }

    function readForm() {
        const theme = JSON.parse(JSON.stringify(originalTheme || {}));

        document.querySelectorAll("#themeEditor [data-theme-path]").forEach(input => {
            const path = input.dataset.themePath.split(".");
            let target = theme;

            for (let i = 0; i < path.length - 1; i++) {
                target[path[i]] = target[path[i]] || {};
                target = target[path[i]];
            }

            target[path[path.length - 1]] = input.type === "number" ? Number(input.value) : input.value;
        });

        return theme;
    }

    function preview() {
        const theme = readForm();
        window._loadTheme(theme);

        document.querySelectorAll("#themeEditor .theme-swatch").forEach(swatch => {
            const input = swatch.previousElementSibling;
            if (input) swatch.style.background = input.value;
        });
    }

    function schedulePreview() {
        clearTimeout(previewTimer);
        previewTimer = setTimeout(preview, 120);
    }

    function renderEditor(theme) {
        const container = document.getElementById("themeEditor");
        if (!container) return;
        container.innerHTML = buildForm(theme);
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
        currentName = `${nameInput.value.trim() || "theme"}-copy`;
        nameInput.value = currentName;
        window.saveThemeEditor();
    };

    window.saveThemeEditor = () => {
        const nameInput = document.getElementById("themeEditor-name");
        if (!nameInput) return;

        const name = nameInput.value.trim();
        if (!name) return;

        const theme = readForm();
        window.edex.themes.save(name, theme).then(() => {
            originalTheme = theme;
            currentName = name;
            window.settings.theme = name;
            window.edex.settings.save(window.settings);
            window._loadTheme(theme);

            const container = document.getElementById("themeEditor");
            if (container) container.innerHTML = buildForm(theme);

            const status = document.getElementById("themeEditorStatus");
            if (status) status.innerText = window.t("themeEditor.saved", "Saved. Reload the UI to apply terminal colors.") + " " + name;
        }).catch(error => {
            const status = document.getElementById("themeEditorStatus");
            if (status) status.innerText = "Error: " + (error.message || error);
        });
    };

    window.themeEditorDelete = async () => {
        const select = document.getElementById("themeEditor-select");
        if (!select) return;

        const name = select.value;
        if (!name || !confirm(`${window.t("themeEditor.deleteConfirm", "Delete theme")} "${name}"?`)) return;

        try {
            await window.edex.themes.remove(name);
            window.location.reload(true);
        } catch (error) {
            const status = document.getElementById("themeEditorStatus");
            if (status) status.innerText = "Error: " + (error.message || error);
        }
    };

    window.openThemeEditor = () => {
        if (document.getElementById("themeEditor")) return;

        currentName = window.settings.theme;
        originalTheme = window.edex.themes.read(currentName) || {};

        window.keyboard.detach();

        new Modal({
            type: "custom",
            title: window.t("themeEditor.title", "Theme editor"),
            html: `<div id="themeEditor">${buildForm(originalTheme)}</div>
                <h6 id="themeEditorStatus">${window.t("themeEditor.editing", "Editing")} "${window._escapeHtml(currentName)}"</h6>`,
            buttons: [
                { label: window.t("themeEditor.save", "Save"), action: "window.saveThemeEditor()" },
                { label: window.t("themeEditor.delete", "Delete"), action: "window.themeEditorDelete()" },
                { label: window.t("themeEditor.openFolder", "Open themes folder"), action: "window.edex.shell.openPath(window.edex.paths.themes)" }
            ]
        }, () => {
            const saved = window.edex.themes.read(window.settings.theme);
            if (saved) window._loadTheme(saved);
            window.keyboard.attach();
            window.term[window.currentTerm].term.focus();
        });

        const editor = document.getElementById("themeEditor");
        if (editor) editor.addEventListener("input", schedulePreview);
    };
})();
