// EVA HUD view and lifecycle. Live and demo never share a model or subscription.
(function () {
    "use strict";

    const { Model, groups, metrics, topics, demo } = window.EvaTelemetry;
    const prefix = "widget.evaHud.";
    const t = (id, fallback, vars) => typeof window.t === "function" ? window.t(prefix + id, fallback, vars) : fallback;
    const text = (node, value) => { if (node.textContent !== value) node.textContent = value; };
    function element(tag, cls, label) {
        const node = document.createElement(tag);
        if (cls) node.className = cls;
        if (label) node.textContent = label;
        return node;
    }
    function button(cls, label, action) {
        const node = element("button", cls, label);
        node.type = "button";
        node.addEventListener("click", action);
        return node;
    }
    function pressed(node, state) {
        const value = String(state);
        if (node.getAttribute("aria-pressed") !== value) node.setAttribute("aria-pressed", value);
    }
    const groupLabels = {
        casper: () => t("compute", "Compute"),
        balthasar: () => t("thermals", "Thermals"),
        melchior: () => t("storageNet", "Disk / net")
    };
    const metricName = key => t("metric." + key, ({
        cpu: "CPU", ram: "RAM", gpu: "GPU load", gpuTemp: "GPU temp.",
        cpuTemp: "CPU temp.", disk: "Fullest volume", link: "Local network"
    })[key]);
    const statusName = level => ({
        ok: () => t("nominal", "Nominal"), warn: () => t("warn", "Warning"),
        alert: () => t("alert", "Critical"), unknown: () => t("noData", "No data"),
        partial: () => t("partial", "Partial data")
    })[level]();
    const phaseOf = level => level === "alert" ? "out" : level === "warn" ? "drift" : "lock";
    const iconOf = level => ({ ok: "◆", warn: "▲", alert: "!", unknown: "—", partial: "◐" })[level];
    const format = (key, value) => value === null ? "—" : key === "link"
        ? (value ? t("linkMissing", "No active interface") : t("linkUp", "Interface active"))
        : Math.round(value) + (metrics[key].unit === "°C" ? " " : "") + metrics[key].unit;
    function timeLabel(time) {
        return new Date(time).toLocaleTimeString(window.i18n?.language || document.documentElement.lang || undefined, {
            hour: "2-digit", minute: "2-digit", second: "2-digit"
        });
    }

    class View {
        constructor(parent, { demoTrigger, id } = {}) {
            this.selected = "casper";
            this.metric = "cpu";
            this.timelineOpen = false;
            this.detailOpen = false;
            this.eventId = null;
            this.groupNodes = new Map();
            this.metricNodes = new Map();
            this.eventNodes = new Map();

            const root = element("div", "eu-sync eu-sync-hud");
            for (const type of ["keydown", "keyup"]) root.addEventListener(type, event => event.stopPropagation());
            this.root = root;
            const head = element("div", "eu-sync-head");
            head.appendChild(element("div", "eu-sync-title", t("magi", "MAGI // EVA HUD")));
            this.plate = window.EvaUI.statusPlate({ tone: "neutral", label: statusName("unknown") });
            head.append(this.plate);
            root.append(head);

            const bank = element("div", "eva-magi-bank");
            bank.setAttribute("role", "group");
            bank.setAttribute("aria-label", t("subsystems", "MAGI subsystems"));
            for (const group of groups) {
                const card = button("eva-magi-card", "", () => {
                    this.detailOpen = this.selected !== group.id || !this.detailOpen;
                    this.selected = group.id;
                    this.eventId = null;
                    this.metric = group.keys[0];
                    this.paint();
                });
                card.setAttribute("aria-controls", id + "-details");
                const code = element("strong", "eva-magi-code", group.id.toUpperCase());
                const symbol = element("span", "eva-magi-symbol");
                symbol.setAttribute("aria-hidden", "true");
                const role = element("span", "eva-magi-role", groupLabels[group.id]());
                const status = element("span", "eva-magi-status");
                card.append(code, symbol, role, status);
                bank.append(card);
                this.groupNodes.set(group.id, { card, symbol, status });
            }
            root.append(bank);

            this.details = element("div", "eva-magi-detail");
            this.details.id = id + "-details";
            for (const group of groups) {
                for (const key of group.keys) {
                    const row = button("eva-magi-metric", "", () => {
                        this.metric = key;
                        this.eventId = null;
                        this.paint();
                    });
                    row.setAttribute("aria-controls", id + "-scope");
                    const name = element("strong", "", metricName(key));
                    const value = element("span", "eva-metric-value");
                    const status = element("small", "eva-metric-status");
                    row.append(name, value, status);
                    this.details.append(row);
                    this.metricNodes.set(key, { row, value, status, group: group.id });
                }
            }
            root.append(this.details);

            const readouts = element("div", "eu-sync-readouts");
            this.peak = window.EvaUI.statTile({ label: t("peak", "CPU peak"), caption: "60 " + t("seconds", "s"), unit: "%" });
            this.cpu = window.EvaUI.statTile({ label: "CPU", unit: "%" });
            this.ram = window.EvaUI.statTile({ label: "RAM", unit: "%" });
            readouts.append(this.peak, this.cpu, this.ram);
            root.append(readouts);

            const scopeWrap = element("div", "eu-sync-scope-wrap");
            scopeWrap.id = id + "-scope";
            const scopeHead = element("div", "eva-scope-meta");
            this.scopeLabel = element("strong");
            this.scopeTime = element("span");
            this.live = button("eva-action", t("goLive", "Live"), () => {
                this.eventId = null;
                this.paint();
                this.scopeLabel.focus();
            });
            this.scopeLabel.tabIndex = -1;
            scopeHead.append(this.scopeLabel, this.scopeTime, this.live);
            this.scope = window.EvaUI.scope({ missing: t("noData", "No data"), seconds: t("seconds", "s") });
            scopeWrap.append(scopeHead, this.scope);
            root.append(scopeWrap);

            const barsWrap = element("div", "eu-sync-lb");
            this.bars = window.EvaUI.levelBars({
                label: t("cores", "Cores"), threshold: 85, thresholdMode: "above", segments: 6,
                missing: t("noData", "No data"), limitAria: t("aboveLimit", "Above limit"),
                thresholdLabel: t("threshold", "LIMIT 85%", { value: 85 }), className: "eu-sync-part"
            });
            barsWrap.append(this.bars);
            root.append(barsWrap);

            const foot = element("div", "eva-foot");
            this.timelineButton = button("eva-action", t("timeline", "Timeline"), () => {
                this.timelineOpen = !this.timelineOpen;
                this.paint();
            });
            this.timelineButton.setAttribute("aria-controls", id + "-events");
            foot.append(this.timelineButton);
            if (demoTrigger) foot.append(button("eva-action", t("demo", "Demo"), demoTrigger));
            root.append(foot);

            this.timeline = element("div", "eva-timeline");
            this.timeline.id = id + "-events";
            this.eventList = element("ol", "eva-timeline-list");
            this.timelineEmpty = element("p", "eva-timeline-empty", t("noEvents", "No sustained events yet."));
            this.timeline.append(this.timelineEmpty, this.eventList);
            root.append(this.timeline);
            parent.append(root);
        }
        show(model, now) {
            this.model = model;
            this.now = now;
            this.paint();
        }
        paint() {
            if (!this.model) return;
            const model = this.model, now = this.now;
            const overall = [];
            for (const group of groups) {
                const state = model.group(group, now);
                overall.push(state.level);
                const { card, symbol, status } = this.groupNodes.get(group.id);
                card.dataset.status = state.level;
                card.setAttribute("aria-expanded", String(this.detailOpen && this.selected === group.id));
                text(symbol, iconOf(state.level));
                text(status, statusName(state.level));
                for (const metric of state.entries) {
                    const { row, value, status: stateNode } = this.metricNodes.get(metric.key);
                    row.hidden = !this.detailOpen || this.selected !== group.id;
                    row.dataset.status = metric.level;
                    const limit = metrics[metric.key];
                    const reason = metric.level === "warn" || metric.level === "alert"
                        ? metric.key === "link" ? t("linkMissing", "No active interface")
                            : "≥ " + format(metric.key, metric.level === "alert" ? limit.critical : limit.warn)
                        : "";
                    const descriptor = [statusName(metric.level), reason, metric.source].filter(Boolean).join(" · ");
                    text(stateNode, descriptor);
                    text(value, format(metric.key, metric.value));
                    pressed(row, this.metric === metric.key);
                }
            }
            this.details.hidden = !this.detailOpen;
            const system = ["alert", "warn", "partial", "unknown", "ok"].find(level => overall.includes(level));
            const aggregate = system === "unknown" && overall.some(level => level === "ok") ? "partial" : system;
            this.root.dataset.state = phaseOf(aggregate);
            this.plate.setState({
                tone: aggregate === "partial" || aggregate === "unknown" ? "neutral" : aggregate,
                label: statusName(aggregate)
            });
            const cpu = model.status("cpu", now), ram = model.status("ram", now);
            const peaks = model.series("cpu", now).map(point => point.value).filter(Number.isFinite);
            this.peak.setValue({ value: peaks.length ? Math.max(...peaks).toFixed(0) : null, unit: peaks.length ? "%" : "" });
            this.cpu.setValue({ value: cpu.value?.toFixed(0), unit: cpu.value === null ? "" : "%", tone: cpu.level,
                caption: model.coreCount ? t("coresCount", "{count} cores", { count: model.coreCount }) : "" });
            this.ram.setValue({ value: ram.value?.toFixed(0), unit: ram.value === null ? "" : "%", tone: ram.level,
                caption: ram.value === null ? statusName("unknown") : statusName(ram.level) });
            const cores = cpu.value === null ? [] : model.cores;
            this.bars.update(cores.length ? cores : [{ key: "cpu", label: "CPU", value: cpu.value }]);

            const event = this.eventId === null ? null : model.events.find(entry => entry.id === this.eventId);
            if (!event) this.eventId = null;
            const key = event?.key || this.metric;
            const meta = metrics[key];
            const current = model.status(key, now);
            const binary = key === "link";
            const end = event ? Math.min(now, event.time + 12000) : now;
            const missing = !event && current.level === "unknown";
            const axis = binary ? t("linkAxis", "1: inactive / 0: active") : meta.unit;
            text(this.scopeLabel, metricName(key));
            text(this.scopeTime, event ? timeLabel(event.time) + " · " + statusName(event.level)
                : t("last60", "Last 60 s") + (missing ? " · " + statusName("unknown") : ""));
            this.live.hidden = !event;
            this.scope.setAttribute("aria-label", metricName(key) + " · " + this.scopeTime.textContent);
            this.scope.setState({ points: model.series(key, end), end, max: meta.max, gap: model.maxGap(key),
                warn: binary ? null : meta.warn, state: phaseOf(event?.level || current.level),
                markerTime: event?.time, binary, legend: axis });

            this.timeline.hidden = !this.timelineOpen;
            this.timelineButton.setAttribute("aria-expanded", String(this.timelineOpen));
            text(this.timelineButton, t("timeline", "Timeline") + (model.events.length ? " · " + model.events.length : ""));
            if (this.timelineOpen) this.paintEvents(model.events);
        }
        paintEvents(events) {
            this.timelineEmpty.hidden = Boolean(events.length);
            const keys = new Set(events.map(event => event.id));
            for (const [id, { li, action }] of this.eventNodes) {
                if (keys.has(id)) continue;
                if (document.activeElement === action) this.timelineButton.focus();
                li.remove();
                this.eventNodes.delete(id);
            }
            events.forEach((event, index) => {
                let item = this.eventNodes.get(event.id);
                if (!item) {
                    const li = element("li");
                    const action = button("eva-event", "", () => {
                        this.eventId = this.eventId === event.id ? null : event.id;
                        this.paint();
                    });
                    action.dataset.status = event.level;
                    const clock = element("time", "", timeLabel(event.time));
                    clock.dateTime = new Date(event.time).toISOString();
                    const label = element("span", "", metricName(event.key) + " · " + statusName(event.level));
                    const value = element("b", "", format(event.key, event.value));
                    if (event.source) label.title = event.source;
                    action.append(clock, label, value);
                    li.append(action);
                    item = { li, action };
                    this.eventNodes.set(event.id, item);
                }
                pressed(item.action, this.eventId === event.id);
                if (this.eventList.children[index] !== item.li) this.eventList.insertBefore(item.li, this.eventList.children[index] || null);
            });
        }
    }

    class EvaHud {
        constructor(parentId) {
            this.parent = document.getElementById(parentId);
            if (!this.parent) throw new Error("Missing EVA HUD host");
            this.model = new Model({ cadence: window.settings?.performanceMode === true ? 3 : 1 });
            this.draw();
            this.unsubscribe = window.edex.telemetry.subscribe(topics, snapshot => {
                this.model.record(snapshot, Date.now());
                this.schedule();
            });
            // No backend polling: expiry and the rolling axis also advance during silence.
            this.clock = setInterval(() => this.schedule(), 1000);
        }
        schedule() {
            if (this.frame !== undefined) return;
            this.frame = requestAnimationFrame(() => { this.frame = undefined; this.draw(); });
        }
        draw() {
            const now = Date.now();
            this.model.expire(now);
            if (!this.parent.isConnected) return;
            if (!this.container?.isConnected) {
                const previous = this.view;
                this.container = element("div");
                this.container.id = "mod_evaHud";
                const stale = Array.from(this.parent.children).find(child => child.id === this.container.id);
                if (stale) stale.replaceWith(this.container);
                else this.parent.append(this.container);
                this.container.hidden = !document.documentElement.classList.contains("eva-mode");
                this.view = new View(this.container, { id: "eva-live", demoTrigger: () => this.openDemo() });
                if (previous) {
                    for (const field of ["selected", "metric", "timelineOpen", "detailOpen", "eventId"]) this.view[field] = previous[field];
                }
            }
            this.container.hidden = !document.documentElement.classList.contains("eva-mode");
            if (this.container.hidden) this.dialog?.close();
            else this.view.show(this.model, now);
        }
        openDemo() {
            if (this.dialog?.open) return;
            const dialog = element("dialog", "eva-demo");
            this.dialog = dialog;
            const panel = element("div");
            panel.id = "eva-demo-panel";
            panel.dataset.eva = ["original", "modern", "mono"].includes(document.documentElement.dataset.eva)
                ? document.documentElement.dataset.eva : "original";
            const head = element("header", "eva-demo-head");
            const heading = element("h2", "", t("demoTitle", "EVA HUD // DEMO DATA"));
            heading.id = "eva-demo-title";
            dialog.setAttribute("aria-labelledby", heading.id);
            const close = button("eva-action", t("close", "Close"), () => dialog.close());
            head.append(heading, close);
            const notice = element("p", "eva-demo-notice", t("demoNotice", "Simulated data only. The live HUD is unchanged."));
            panel.append(head, notice);
            const controls = element("div", "eva-demo-controls");
            panel.append(controls);
            const makeSet = (label, items, onSelect) => {
                const group = element("div", "eva-demo-options");
                group.setAttribute("role", "group");
                group.setAttribute("aria-label", label);
                const buttons = new Map();
                for (const [key, caption] of items) {
                    const control = button("eva-action", caption, () => { select(key); onSelect(key); });
                    control.dataset.option = key;
                    buttons.set(key, control);
                    group.append(control);
                }
                controls.append(group);
                function select(key) { for (const [id, control] of buttons) pressed(control, key === id); }
                return select;
            };
            const selectTheme = makeSet(t("palette", "Palette"), [["original", "Original"], ["modern", "Modern"], ["mono", "Mono"]],
                key => { panel.dataset.eva = key; });
            selectTheme(panel.dataset.eva);
            let scene = "normal";
            const selectScenario = makeSet(t("scenario", "Scenario"), [
                ["normal", t("demoNormal", "Nominal")], ["heat", t("demoHeat", "Overheat")], ["missing", t("demoMissing", "Sensor unavailable")]
            ], key => { scene = key; range.value = key === "heat" ? "38" : "60"; refresh(true); });
            selectScenario(scene);
            const track = element("label", "eva-demo-scrub", t("playhead", "Time in scenario"));
            const range = element("input");
            range.type = "range";
            range.min = "0";
            range.max = "60";
            range.value = "60";
            const time = element("output");
            track.append(range, time);
            panel.append(track);
            const view = new View(panel, { id: "eva-demo" });
            const base = Date.now();
            function refresh(reset = false) {
                const second = Number(range.value);
                text(time, second + " / 60 " + t("seconds", "s"));
                range.setAttribute("aria-valuetext", time.textContent);
                const model = new Model();
                demo(model, scene, base, second);
                view.eventId = null;
                if (reset) {
                    view.selected = scene === "normal" ? "casper" : "balthasar";
                    view.metric = scene === "normal" ? "cpu" : "gpuTemp";
                    view.detailOpen = scene !== "normal";
                    view.timelineOpen = scene === "heat";
                }
                view.show(model, base - (60 - second) * 1000);
            }
            range.addEventListener("input", () => refresh());
            refresh();
            dialog.append(panel);
            document.body.append(dialog);
            dialog.addEventListener("close", () => {
                dialog.remove();
                if (this.dialog === dialog) this.dialog = null;
            }, { once: true });
            // Don't bubble demo keystrokes to the terminal or main-window shortcuts.
            dialog.addEventListener("keydown", event => event.stopPropagation());
            dialog.showModal();
            close.focus();
        }
        destroy() {
            this.unsubscribe?.();
            clearInterval(this.clock);
            if (this.frame !== undefined) cancelAnimationFrame(this.frame);
            this.dialog?.remove();
            this.container?.remove();
        }
    }

    window.EvaHud = EvaHud;
    if (typeof module !== "undefined" && module.exports) module.exports = { EvaHud };
})();
