// Plugin manager modal.
window.openPlugins = async () => {
    if (document.getElementById("pluginManager")) return;

    let plugins;
    try {
        plugins = await window.edex.plugins.list();
    } catch (error) {
        new Modal({
            type: "error",
            title: window.t("plugins.title", "Plugins"),
            message: window._escapeHtml(String(error.message || error))
        });
        return;
    }
    const rows = plugins.length === 0
        ? `<tr><td colspan="4">${window.t("plugins.empty", "No plugins installed. Use \"Install from folder\" and pick a folder containing plugin.json.")}</td></tr>`
        : plugins.map(plugin => `<tr>
            <td><input type="checkbox" data-plugin-toggle="${window._escapeHtml(plugin.id)}" ${plugin.enabled ? "checked" : ""} ${plugin.invalid ? "disabled" : ""}></td>
            <td><strong>${window._escapeHtml((window.i18n.language === "ru" && plugin.nameRu) ? plugin.nameRu : (plugin.name || plugin.id))}</strong><br><small>${window._escapeHtml(plugin.version || "")}${plugin.author ? " · " + window._escapeHtml(plugin.author) : ""}</small></td>
            <td>${plugin.invalid
                ? `<span style="color:var(--color_red)">${window._escapeHtml(plugin.error || window.t("plugins.invalid", "Invalid plugin"))}</span>`
                : window._escapeHtml((window.i18n.language === "ru" && plugin.descriptionRu) ? plugin.descriptionRu : (plugin.description || ""))}</td>
            <td>${(plugin.permissions || []).map(permission => `<code>${window._escapeHtml(permission)}</code>`).join(" ")}</td>
        </tr>`).join("");

    window.keyboard.detach();

    new Modal({
        type: "custom",
        title: window.t("plugins.title", "Plugins"),
        html: `<div id="pluginManager">
            <p>${window.t("plugins.folder", "Plugins are loaded from")} <code>${window._escapeHtml(window.edex.paths.userData + "\\plugins")}</code>.</p>
            <p>${window.t("plugins.trust", "Only install plugins you trust: plugins run inside the UI and can use the permissions listed below.")}</p>
            <p>${window.t("plugins.disabledHint", "New plugins are installed disabled. Enable only fully trusted plugins: they run in an isolated sandbox and can use the permissions listed below.")}</p>
            <table class="shortcutsHelp">
                <tr><th>${window.t("plugins.on", "On")}</th><th>${window.t("plugins.plugin", "Plugin")}</th><th>${window.t("plugins.description", "Description")}</th><th>${window.t("plugins.permissions", "Permissions")}</th></tr>
                ${rows}
            </table>
        </div>`,
        buttons: [
            { label: window.t("plugins.install", "Install from folder"), action: () => window.installPluginFromFolder() },
            { label: window.t("plugins.installAi", "Install AI assistant"), action: () => window.installBundledPlugin("ai-assistant") },
            { label: window.t("plugins.installHello", "Install Hello World"), action: () => window.installBundledPlugin("hello-world") },
            { label: window.t("plugins.openFolder", "Open plugins folder"), action: () => window.edex.plugins.openFolder() },
            { label: window.t("plugins.reload", "Reload UI"), action: () => window.location.reload(true) }
        ]
    }, () => {
        window.keyboard.attach();
        window.term[window.currentTerm].term.focus();
    });
    document.querySelectorAll("#pluginManager input[data-plugin-toggle]").forEach(input => {
        input.addEventListener("change", () => window.togglePlugin(input.dataset.pluginToggle, input.checked));
    });
};

window.togglePlugin = async (id, enabled) => {
    try {
        await window.edex.plugins.setEnabled(id, enabled);
        window.location.reload(true);
    } catch (error) {
        new Modal({
            type: "error",
            title: window.t("plugins.title", "Plugins"),
            message: window._escapeHtml(String(error.message || error))
        });
    }
};

window.installPluginFromFolder = async () => {
    try {
        const plugin = await window.edex.plugins.installFromFolder();
        if (plugin) window.location.reload(true);
    } catch (error) {
        new Modal({
            type: "error",
            title: window.t("plugins.install", "Install plugin"),
            message: window._escapeHtml(String(error.message || error))
        });
    }
};

window.installBundledPlugin = async (name) => {
    try {
        const plugin = await window.edex.plugins.installBundled(name);
        if (plugin) window.location.reload(true);
    } catch (error) {
        new Modal({
            type: "error",
            title: window.t("plugins.install", "Install plugin"),
            message: window._escapeHtml(String(error.message || error))
        });
    }
};
