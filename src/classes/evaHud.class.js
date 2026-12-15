// EVA HUD: a "synchronization monitor" module for the Evangelion visual mode.
// Telemetry is real (systeminformation, same shared cache as the other widgets);
// the presentation is the vanilla port of EVA-UI's Sync Block parts in EvaUI.
class EvaHud {
    constructor(parentId) {
        if (!parentId) throw "Missing parameters";

        this.parent = document.getElementById(parentId);
        this.warnLoad = 35;
        this.alertLoad = 70;
        this.coreThreshold = 85;
        this.maxCores = 8;
        this.cpuInfo = null;
        this.cpuInfoPromise = null;
        this.failed = false;
        this.state = null;

        this.render();

        this.refreshCpuInfo();
        // Give the systeminformation workers a moment after startup, then poll.
        this.startupTimer = setTimeout(() => this.update(), 1500);
        this.timer = setInterval(() => this.update(), window.edexPoll(1000));
        this.update();
    }

    // eDEX-UI modules append themselves with `parent.innerHTML += ...`; every
    // later sibling therefore re-creates the column's DOM. Our component nodes
    // would go stale, so render() can be called again on the live container.
    render() {
        const t = (key, fallback, vars) => window.t("widget.evaHud." + key, fallback, vars);

        // Replace a stale clone left by a sibling's `innerHTML +=` in place (or append on first run).
        const stale = Array.from(this.parent.children).find(child => child.id === "mod_evaHud");
        const container = document.createElement("div");
        container.id = "mod_evaHud";
        if (stale) {
            stale.parentNode.replaceChild(container, stale);
        } else {
            this.parent.appendChild(container);
        }
        this.container = container;

        const root = document.createElement("div");
        root.className = "eu-sync eu-sync-hud";
        root.dataset.state = "lock";
        this.container.appendChild(root);
        this.root = root;

        const head = document.createElement("div");
        head.className = "eu-sync-head";

        const title = document.createElement("div");
        title.className = "eu-sync-title";
        const titleEn = document.createElement("span");
        titleEn.className = "eu-sync-title-en";
        titleEn.textContent = t("title", "СИНХРОНИЗАЦИЯ");
        const titleJp = document.createElement("span");
        titleJp.className = "eu-sync-title-jp";
        titleJp.textContent = "同期";
        title.appendChild(titleEn);
        title.appendChild(titleJp);
        head.appendChild(title);

        this.plate = window.EvaUI.statusPlate({ tone: "neutral", label: t("standby", "ОЖИДАНИЕ"), labelJp: "待機" });
        head.appendChild(this.plate);
        root.appendChild(head);

        const readouts = document.createElement("div");
        readouts.className = "eu-sync-readouts";
        this.syncTile = window.EvaUI.statTile({
            label: t("sync", "СИНХРО"),
            labelJp: "同期率",
            unit: "%",
            caption: "MAGI-01 · 中枢"
        });
        this.loadTile = window.EvaUI.statTile({
            label: t("load", "ЗАГРУЗКА"),
            labelJp: "負荷",
            unit: "%",
            caption: "CPU"
        });
        this.memTile = window.EvaUI.statTile({
            label: t("mem", "ПАМЯТЬ"),
            labelJp: "記憶",
            unit: "%",
            caption: "-- / -- GB"
        });
        readouts.appendChild(this.syncTile);
        readouts.appendChild(this.loadTile);
        readouts.appendChild(this.memTile);
        root.appendChild(readouts);

        const scopeWrap = document.createElement("div");
        scopeWrap.className = "eu-sync-scope-wrap";
        this.scope = window.EvaUI.scope({
            caption: t("scope", "ОСЦИЛЛОСКОП CPU"),
            captionJp: "負荷波形",
            unit: "REF 1.00 Hz",
            alarm: t("overload", "ПЕРЕГРУЗКА"),
            alarmJp: "警報",
            ariaLabel: t("scopeAria", "Осциллограф загрузки CPU")
        });
        scopeWrap.appendChild(this.scope);
        root.appendChild(scopeWrap);

        const barsWrap = document.createElement("div");
        barsWrap.className = "eu-sync-lb";
        this.levelBars = window.EvaUI.levelBars({
            label: t("cores", "ЯДРА"),
            threshold: this.coreThreshold,
            thresholdLabel: t("threshold", "ПОРОГ {value}%", { value: this.coreThreshold }),
            thresholdMode: "above",
            segments: 6,
            max: 100,
            columns: [{ key: "cpu", label: "CPU", value: 0 }],
            className: "eu-sync-part"
        });
        barsWrap.appendChild(this.levelBars);
        root.appendChild(barsWrap);

        if (this.state) this.apply(this.state);
    }

    // si.cpu() can be slow on first start; never block the live readouts on it.
    refreshCpuInfo() {
        if (this.cpuInfo) return Promise.resolve(this.cpuInfo);
        if (!this.cpuInfoPromise) {
            this.cpuInfoPromise = window.si.cpu().then(info => {
                this.cpuInfo = { cores: info && info.cores ? info.cores : 0 };
                return this.cpuInfo;
            }).catch(() => {
                this.cpuInfoPromise = null;
                return { cores: 0 };
            });
        }
        return this.cpuInfoPromise;
    }

    apply(state) {
        const t = (key, fallback, vars) => window.t("widget.evaHud." + key, fallback, vars);

        this.root.dataset.state = state.phase;
        this.plate.setState({ tone: state.tone, label: state.plateLabel, labelJp: state.plateJp });
        this.syncTile.setValue({ value: state.syncValue.toFixed(1), unit: "%", tone: state.tone, caption: "MAGI-01 · 中枢" });
        this.loadTile.setValue({
            value: state.loadValue.toFixed(1),
            unit: "%",
            tone: state.tone,
            caption: state.cores ? t("coresCount", "{count} ЯДЕР", { count: state.cores }) : "CPU"
        });
        this.memTile.setValue({
            value: state.memPercent.toFixed(0),
            unit: "%",
            tone: state.memTone,
            caption: state.memCaption
        });
        this.levelBars.update(state.coreLoads);
        this.scope.setState({ load: state.loadValue, state: state.phase });
    }

    async update() {
        // A later sibling module may have re-created the column DOM (innerHTML +=).
        if (!this.container || !this.container.isConnected) this.render();

        const t = (key, fallback, vars) => window.t("widget.evaHud." + key, fallback, vars);

        try {
            this.refreshCpuInfo();
            const [load, mem] = await Promise.all([
                window.si.currentLoad(),
                window.si.mem()
            ]);

            if (!load || typeof load.currentLoad !== "number") return;

            // The column could have been re-rendered while we were waiting.
            if (!this.container || !this.container.isConnected) this.render();

            const cores = this.cpuInfo ? this.cpuInfo.cores : 0;
            const loadValue = Math.min(100, Math.max(0, load.currentLoad));
            const syncValue = Math.max(0, 100 - loadValue);
            const tone = loadValue > this.alertLoad ? "alert" : loadValue > this.warnLoad ? "warn" : "ok";
            const phase = tone === "alert" ? "out" : tone === "warn" ? "drift" : "lock";

            const plateText = tone === "alert"
                ? { label: t("alert", "КРИТИЧНО"), jp: "警報" }
                : tone === "warn"
                    ? { label: t("warn", "ВНИМАНИЕ"), jp: "注意" }
                    : { label: t("nominal", "НОРМА"), jp: "同期" };

            const memUsedBytes = (mem && (mem.active || mem.used)) || 0;
            const memPercent = mem && mem.total ? memUsedBytes / mem.total * 100 : 0;
            const memTone = memPercent >= 95 ? "alert" : memPercent >= 85 ? "warn" : "default";
            const memCaption = mem && mem.total
                ? `${(memUsedBytes / 1073741824).toFixed(1)} / ${(mem.total / 1073741824).toFixed(1)} GB`
                : "-- / -- GB";

            const coreLoads = Array.isArray(load.cpus) && load.cpus.length
                ? load.cpus.slice(0, this.maxCores).map((core, index) => ({
                    key: "core" + index,
                    label: String(index + 1),
                    value: typeof core.load === "number" ? core.load : 0
                }))
                : [{ key: "cpu", label: "CPU", value: loadValue }];

            this.failed = false;
            this.state = {
                loadValue, syncValue, tone, phase, cores, memPercent, memTone, memCaption, coreLoads,
                plateLabel: plateText.label, plateJp: plateText.jp
            };
            this.apply(this.state);
        } catch (error) {
            if (!this.failed) console.warn("EVA HUD telemetry error", error);
            this.failed = true;
            this.state = null;
            if (!this.container || !this.container.isConnected) this.render();
            this.root.dataset.state = "lock";
            this.plate.setState({ tone: "neutral", label: t("standby", "ОЖИДАНИЕ"), labelJp: "待機" });
            this.syncTile.setValue({ value: "--", unit: "%", tone: "neutral" });
            this.loadTile.setValue({ value: "--", unit: "%", tone: "neutral" });
            this.memTile.setValue({ value: "--", unit: "%", tone: "neutral" });
        }
    }

    destroy() {
        clearTimeout(this.startupTimer);
        clearInterval(this.timer);
        if (this.container && this.container.parentNode) this.container.parentNode.removeChild(this.container);
    }
}

module.exports = {
    EvaHud
};
