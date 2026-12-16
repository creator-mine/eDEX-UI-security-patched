class CommandPalette {
    constructor() {
        if (document.getElementById("commandPalette")) return;

        this.commands = this.collectCommands();
        this.filtered = this.commands;
        this.selected = 0;

        window.commandPalette = this;
        window.keyboard.detach();

        this.modal = new Modal({
            type: "custom",
            title: window.t("palette.title", "Command palette"),
            html: `<input type="search" id="commandPalette" placeholder="${window.t("palette.placeholder", "Type a command…")}" autocomplete="off">
                <ul id="commandPalette-results"></ul>`,
            buttons: []
        }, () => {
            window.keyboard.attach();
            if (window.term && window.term[window.currentTerm]) {
                window.term[window.currentTerm].term.focus();
            }
        });

        this.input = document.getElementById("commandPalette");
        this.results = document.getElementById("commandPalette-results");

        this.input.addEventListener("input", () => this.render());
        this.input.addEventListener("keydown", event => this.keydown(event));
        this.results.addEventListener("click", event => {
            const item = event.target.closest("li[data-command-index]");
            if (!item) return;
            this.run(Number(item.dataset.commandIndex));
        });
        this.render();

        setTimeout(() => this.input.focus(), 50);
    }

    collectCommands() {
        const commands = [
            { id: "tab.new", name: window.t("palette.newTab", "New tab"), run: () => window.createTab() },
            { id: "tab.close", name: window.t("palette.closeTab", "Close tab"), run: () => window.closeTab(window.currentTerm) },
            { id: "tab.next", name: window.t("palette.nextTab", "Next tab"), run: () => window.useAppShortcut("NEXT_TAB") },
            { id: "tab.prev", name: window.t("palette.prevTab", "Previous tab"), run: () => window.useAppShortcut("PREVIOUS_TAB") },
            { id: "settings", name: window.t("palette.settings", "Settings"), run: () => window.openSettings() },
            { id: "theme", name: window.t("palette.theme", "Theme editor"), run: () => window.openThemeEditor() },
            { id: "plugins", name: window.t("palette.plugins", "Plugins"), run: () => window.openPlugins() },
            { id: "files", name: window.t("palette.files", "Search files"), run: () => { window.activeFuzzyFinder = new FuzzyFinder(); } },
            { id: "fullscreen", name: window.t("palette.fullscreen", "Toggle fullscreen"), run: () => window.toggleFullScreen() },
            { id: "reload", name: window.t("palette.reload", "Reload UI"), run: () => window.location.reload(true) },
            { id: "restart", name: window.t("palette.restart", "Restart eDEX"), run: () => { window.edex.app.relaunch(); window.edex.app.quit(); } },
            { id: "dotfiles", name: window.t("palette.dotfiles", "Toggle dotfiles"), run: () => window.fsDisp.toggleHidedotfiles() },
            { id: "listview", name: window.t("palette.listview", "Toggle file list view"), run: () => window.fsDisp.toggleListview() }
        ];

        window.edex.themes.list().forEach(theme => {
            commands.push({
                id: `theme.${theme}`,
                name: `${window.t("palette.themePrefix", "Theme")}: ${theme}`,
                run: () => window.themeChanger(theme)
            });
        });

        if (window.edexCommands) {
            window.edexCommands.forEach(command => {
                commands.push({
                    id: command.id,
                    name: command.name || command.id,
                    run: command.run
                });
            });
        }

        return commands;
    }

    filter(query) {
        const needle = query.trim().toLowerCase();
        if (!needle) return this.commands;
        return this.commands.filter(command => command.name.toLowerCase().includes(needle));
    }

    render() {
        this.filtered = this.filter(this.input.value).slice(0, 60);
        this.selected = 0;

        this.results.innerHTML = this.filtered.length === 0
            ? `<li>${window.t("palette.noCommands", "No commands")}</li>`
            : this.filtered.map((command, index) => `<li class="${index === 0 ? "selected" : ""}" data-command-index="${index}">${window._escapeHtml(command.name)}</li>`).join("");
    }

    keydown(event) {
        if (event.key === "ArrowDown") {
            event.preventDefault();
            this.move(1);
        } else if (event.key === "ArrowUp") {
            event.preventDefault();
            this.move(-1);
        } else if (event.key === "Enter") {
            event.preventDefault();
            this.run(this.selected);
        } else if (event.key === "Escape") {
            event.preventDefault();
            this.modal.close();
        }
        event.stopPropagation();
    }

    move(delta) {
        if (this.filtered.length === 0) return;
        this.selected = (this.selected + delta + this.filtered.length) % this.filtered.length;

        [...this.results.children].forEach((element, index) => {
            element.classList.toggle("selected", index === this.selected);
        });

        const selected = this.results.children[this.selected];
        if (selected) selected.scrollIntoView({ block: "nearest" });
    }

    run(index) {
        const command = this.filtered[index];
        if (!command) return;

        this.modal.close();
        setTimeout(() => command.run(), 60);
    }
}

window.openCommandPalette = () => new CommandPalette();
