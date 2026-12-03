// Plugin manager modal.
window.openPlugins = async () => {
    if (document.getElementById("pluginManager")) return;

    const plugins = await window.edex.plugins.list();
    const rows = plugins.length === 0
        ? `<tr><td colspan="4">No plugins installed. Use "Install from folder" and pick a folder containing <code>plugin.json</code>.</td></tr>`
        : plugins.map(plugin => `<tr>
            <td><input type="checkbox" ${plugin.enabled ? "checked" : ""} ${plugin.invalid ? "disabled" : ""} onchange="window.togglePlugin('${plugin.id}', this.checked)"></td>
            <td><strong>${window._escapeHtml(plugin.name || plugin.id)}</strong><br><small>${window._escapeHtml(plugin.version || "")}${plugin.author ? " · " + window._escapeHtml(plugin.author) : ""}</small></td>
            <td>${plugin.invalid
                ? `<span style="color:var(--color_red)">${window._escapeHtml(plugin.error || "Invalid plugin")}</span>`
                : window._escapeHtml(plugin.description || "")}</td>
            <td>${(plugin.permissions || []).map(permission => `<code>${window._escapeHtml(permission)}</code>`).join(" ")}</td>
        </tr>`).join("");

    window.keyboard.detach();

    new Modal({
        type: "custom",
        title: "Plugins",
        html: `<div id="pluginManager">
            <p>Plugins are loaded from <code>${window._escapeHtml(window.edex.paths.userData + "\\plugins")}</code>.</p>
            <p>Only install plugins you trust: plugins run inside the UI and can use the permissions listed below.</p>
            <table class="shortcutsHelp">
                <tr><th>On</th><th>Plugin</th><th>Description</th><th>Permissions</th></tr>
                ${rows}
            </table>
        </div>`,
        buttons: [
            { label: "Install from folder", action: "window.installPluginFromFolder()" },
            { label: "Open plugins folder", action: "window.edex.plugins.openFolder()" },
            { label: "Reload UI", action: "window.location.reload(true);" }
        ]
    }, () => {
        window.keyboard.attach();
        window.term[window.currentTerm].term.focus();
    });
};

window.togglePlugin = async (id, enabled) => {
    await window.edex.plugins.setEnabled(id, enabled);
    window.location.reload(true);
};

window.installPluginFromFolder = async () => {
    const plugin = await window.edex.plugins.installFromFolder();
    if (plugin) window.location.reload(true);
};
