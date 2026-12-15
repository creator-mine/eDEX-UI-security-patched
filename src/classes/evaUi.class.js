/*
 * EvaUI - vanilla JavaScript port of EVA-UI telemetry components
 * (https://www.ff.bio/ui/evangelion, MIT License, by spaces_sc).
 *
 * The upstream library is React 19 + plain CSS. eDEX-UI has no React, so the
 * presentation of the components below was rewritten with plain DOM calls and
 * SVG while keeping the upstream class names, markup shape and data-attributes
 * so the ported stylesheet (assets/css/eva_hud.css) stays close to the original.
 *
 * Ported components:
 *   - EvaStatusPlate  -> EvaUI.statusPlate()
 *   - EvaStatTile     -> EvaUI.statTile()
 *   - EvaLevelBars    -> EvaUI.levelBars()
 *   - EvaScope        -> EvaUI.scope()
 */
(function () {
    "use strict";

    const SVG_NS = "http://www.w3.org/2000/svg";

    const STATUS_LABELS = {
        neutral: "STANDBY",
        ok: "NOMINAL",
        warn: "WARNING",
        alert: "ALERT"
    };

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = String(text);
        return node;
    }

    function svg(tag, attrs) {
        const node = document.createElementNS(SVG_NS, tag);
        Object.keys(attrs || {}).forEach(name => node.setAttribute(name, attrs[name]));
        return node;
    }

    function clamp(value, min, max) {
        return Math.min(max, Math.max(min, value));
    }

    function cx() {
        return Array.prototype.filter.call(arguments, Boolean).join(" ");
    }

    /* ---------------------------------------------------------------------
     * EvaStatusPlate: outlined state plate, colour follows the tone.
     * ------------------------------------------------------------------- */
    function statusPlate(options) {
        const settings = options || {};
        const node = el("div", "eu-sync-plate eu-sync-part");
        if (settings.live !== false) {
            node.setAttribute("role", "status");
            node.setAttribute("aria-live", "polite");
        }

        node.setState = next => {
            const state = next || {};
            const tone = state.tone || "neutral";
            const label = state.label === undefined ? STATUS_LABELS[tone] : state.label;
            const labelJp = state.labelJp;

            node.dataset.tone = tone;
            node.textContent = "";

            if (label !== null && label !== undefined) node.appendChild(document.createTextNode(String(label)));
            if (labelJp !== null && labelJp !== undefined) {
                if (label !== null && label !== undefined) node.appendChild(document.createTextNode(" "));
                node.appendChild(el("i", "", labelJp));
            }
        };

        node.setState({ tone: settings.tone, label: settings.label, labelJp: settings.labelJp });
        return node;
    }

    /* ---------------------------------------------------------------------
     * EvaStatTile: key line, big value with unit, caption.
     * ------------------------------------------------------------------- */
    function statTile(options) {
        const settings = options || {};
        const node = el("div", cx("eu-sync-ro", "eu-sync-part", settings.className));

        const key = settings.label !== undefined || settings.labelJp !== undefined ? el("span", "eu-sync-ro-k") : null;
        if (key) {
            if (settings.label !== undefined) key.appendChild(document.createTextNode(String(settings.label)));
            if (settings.labelJp !== undefined) {
                if (settings.label !== undefined) key.appendChild(document.createTextNode(" "));
                key.appendChild(el("i", "", settings.labelJp));
            }
            node.appendChild(key);
        }

        const valueNode = el("span", "eu-sync-ro-v");
        const value = el("b", "");
        const unit = el("small", "");
        valueNode.appendChild(value);
        valueNode.appendChild(unit);
        node.appendChild(valueNode);

        const caption = el("span", "eu-sync-ro-sub");
        node.appendChild(caption);

        node.setValue = next => {
            const state = next || {};
            node.dataset.tone = state.tone || "default";
            value.textContent = state.value === undefined || state.value === null ? "--" : String(state.value);
            unit.textContent = state.unit === undefined || state.unit === null ? (settings.unit || "") : String(state.unit);
            const captionText = state.caption === undefined ? (settings.caption || "") : state.caption;
            caption.textContent = captionText === null ? "" : String(captionText);
        };

        node.setValue({ value: settings.value, caption: settings.caption, tone: settings.tone });
        return node;
    }

    /* ---------------------------------------------------------------------
     * EvaLevelBars: vertical segmented columns with an optional threshold.
     * Columns are lit from the bottom, a column below the threshold turns red.
     * ------------------------------------------------------------------- */
    function levelBars(options) {
        const settings = options || {};
        const segmentCount = Math.max(1, Math.round(settings.segments === undefined ? 8 : settings.segments));
        const max = settings.max === undefined ? 100 : settings.max;
        const limit = settings.threshold === undefined ? undefined : clamp(settings.threshold / (max || 1), 0, 1);
        const showLabels = settings.labels !== false;
        // Upstream reddens columns BELOW the threshold (a minimum, e.g. "MIN 55%").
        // "above" is the eDEX-UI extension used by the CPU HUD: a maximum limit.
        const thresholdAbove = settings.thresholdMode === "above";
        const isBad = fraction => limit !== undefined && (thresholdAbove ? fraction > limit : fraction < limit);

        const node = el("div", cx("eu-mtr eu-mtr-lb", settings.className));
        node.setAttribute("role", "group");
        if (settings.label) node.setAttribute("aria-label", String(settings.label));

        const head = el("div", "eu-life-head");
        head.appendChild(el("span", "", settings.label || ""));
        if (settings.thresholdLabel) head.appendChild(el("span", "eu-txt-alert", settings.thresholdLabel));
        node.appendChild(head);

        const plot = el("div", "eu-mtr-lb-plot");
        if (limit !== undefined && settings.thresholdLine !== false) {
            const safety = el("div", "eu-safety-line");
            safety.style.bottom = (limit * 100).toFixed(3) + "%";
            safety.setAttribute("aria-hidden", "true");
            plot.appendChild(safety);
        }
        node.appendChild(plot);

        const labels = el("div", "eu-mtr-lb-labels");
        labels.setAttribute("aria-hidden", "true");
        node.appendChild(labels);

        function toneOf(column, fraction) {
            if (column.tone === "red" || column.tone === "amber" || column.tone === "grey" || column.tone === "mint") return column.tone;
            if (isBad(fraction)) return "red";
            return undefined;
        }

        node.update = columns => {
            plot.querySelectorAll(".eu-life-segs").forEach(child => child.remove());
            labels.textContent = "";

            (columns || []).forEach((column, index) => {
                const columnMax = column.max === undefined ? max : column.max;
                const fraction = clamp((column.value || 0) / (columnMax || 1), 0, 1);
                const lit = column.value <= 0 ? 0 : Math.max(1, Math.round(fraction * segmentCount));
                const tone = toneOf(column, fraction);
                const custom = tone === "amber" || tone === "grey" || tone === "mint" ? tone : undefined;

                const segs = el("div", "eu-life-segs");
                segs.setAttribute("role", "meter");
                segs.setAttribute("aria-label", String(column.label === undefined ? column.key : column.label));
                segs.setAttribute("aria-valuemin", "0");
                segs.setAttribute("aria-valuemax", String(columnMax));
                segs.setAttribute("aria-valuenow", String(clamp(column.value || 0, 0, columnMax)));
                const pctText = Math.round(fraction * 100) + "%";
                segs.setAttribute("aria-valuetext", tone === "red" ? pctText + ", " + (thresholdAbove ? "above" : "below") + " threshold" : pctText);
                if (custom) segs.dataset.tone = custom;

                for (let i = 0; i < segmentCount; i++) {
                    const seg = el("span", "eu-life-seg");
                    seg.dataset.lit = segmentCount - i <= lit ? "true" : "false";
                    seg.dataset.bad = tone === "red" ? "true" : "false";
                    if (custom) seg.dataset.tone = custom;
                    segs.appendChild(seg);
                }
                plot.appendChild(segs);

                const label = el("span", "eu-life-lbl", column.label === undefined ? String(index + 1) : column.label);
                label.dataset.bad = tone === "red" ? "true" : "false";
                if (custom) label.dataset.tone = custom;
                labels.appendChild(label);
            });

            labels.style.display = showLabels ? "" : "none";
        };

        node.update(settings.columns || []);
        return node;
    }

    /* ---------------------------------------------------------------------
     * EvaScope: oscilloscope with a fixed reference sine and one live trace.
     *
     * Upstream keeps one clock for several channels. Here the single channel
     * is the CPU: its amplitude and jitter follow the load, and the state
     * ("lock" / "drift" / "out") drives the trace colour and the alarm plate.
     * ------------------------------------------------------------------- */
    const SCOPE_W = 480;
    const SCOPE_H = 152;
    const SX0 = 0;
    const SX1 = 480;
    const SY0 = 22;
    const SY1 = 122;
    const NUM_Y = 144;
    const SCOPE_N = 200;
    const MID = (SY0 + SY1) / 2;
    const HALF = ((SY1 - SY0) / 2) * 0.86;

    const sx = j => SX0 + (j / (SCOPE_N - 1)) * (SX1 - SX0);
    const phaseAt = j => -2 * Math.PI * 2 + (j / (SCOPE_N - 1)) * 4 * Math.PI * 2;

    const REF_PATH = (() => {
        let d = "";
        for (let j = 0; j < SCOPE_N; j++) {
            d += (j ? "L" : "M") + sx(j).toFixed(1) + " " + (MID - Math.sin(phaseAt(j)) * HALF).toFixed(1);
        }
        return d;
    })();

    function hash(n) {
        const value = Math.sin(n * 127.1 + 311.7) * 43758.5453;
        return value - Math.floor(value);
    }

    /** smooth value noise in [-1, 1], same role as vnoise() upstream */
    function valueNoise(x) {
        const i = Math.floor(x);
        const f = x - i;
        const a = hash(i) * 2 - 1;
        const b = hash(i + 1) * 2 - 1;
        const u = f * f * (3 - 2 * f);
        return a + (b - a) * u;
    }

    function tickLabel(degrees) {
        if (degrees === 0) return "±0";
        return (degrees > 0 ? "+" : "−") + Math.abs(degrees);
    }

    function scope(options) {
        const settings = options || {};
        const caption = settings.caption === undefined ? "REFERENCE SCOPE" : settings.caption;
        // Secondary CJK captions exist upstream, but eDEX-UI ships without them:
        // they only appear if a caller explicitly passes captionJp / alarmJp.
        const captionJp = settings.captionJp === undefined ? null : settings.captionJp;
        const unit = settings.unit === undefined ? "REF PHASE °" : settings.unit;
        const alarm = settings.alarm === undefined ? "OUT OF PHASE" : settings.alarm;
        const alarmJp = settings.alarmJp === undefined ? null : settings.alarmJp;

        const root = svg("svg", {
            class: cx("eu-sync-svg", "eu-sync-part", "eu-sync-scope", settings.className),
            viewBox: "0 0 " + SCOPE_W + " " + SCOPE_H,
            "data-state": "lock",
            role: "img",
            "aria-label": settings.ariaLabel || "Scope"
        });

        if (caption) {
            const text = svg("text", { class: "eu-sync-cap", x: SX0, y: 12 });
            text.appendChild(document.createTextNode(caption));
            if (captionJp) {
                text.appendChild(document.createTextNode(" "));
                const jp = svg("tspan", { class: "eu-sync-cap-jp" });
                jp.textContent = captionJp;
                text.appendChild(jp);
            }
            root.appendChild(text);
        }

        root.appendChild(svg("rect", { class: "eu-sync-scope-bg", x: SX0, y: SY0, width: SX1 - SX0, height: SY1 - SY0 }));

        const gridX = [];
        for (let i = 0; i < 9; i++) {
            const x = SX0 + (i * (SX1 - SX0)) / 8;
            gridX.push(x);
            const line = svg("line", { class: "eu-sync-grid", x1: x, x2: x, y1: SY0, y2: SY1 });
            if (i === 4) line.setAttribute("data-zero", "");
            root.appendChild(line);
        }
        for (let i = 0; i < 5; i++) {
            const y = SY0 + (i * (SY1 - SY0)) / 4;
            const line = svg("line", { class: "eu-sync-grid", x1: SX0, x2: SX1, y1: y, y2: y });
            if (i === 2) line.setAttribute("data-zero", "");
            root.appendChild(line);
        }

        root.appendChild(svg("path", { class: "eu-sync-ref", d: REF_PATH }));

        const trace = svg("path", { class: "eu-sync-trace", "data-sync-scope": "", "data-ch": "0", "data-state": "lock" });
        root.appendChild(trace);
        root.appendChild(svg("rect", { class: "eu-sync-scope-frame", x: SX0, y: SY0, width: SX1 - SX0, height: SY1 - SY0 }));

        gridX.forEach((x, i) => {
            if (i % 2 !== 0) return;
            const label = svg("text", {
                class: "eu-sync-num",
                x: x,
                y: NUM_Y,
                "text-anchor": i === 0 ? "start" : i === 8 ? "end" : "middle"
            });
            if (i === 4) label.setAttribute("data-zero", "");
            label.textContent = tickLabel((i - 4) * 90);
            root.appendChild(label);
        });

        if (unit) {
            const unitText = svg("text", { class: "eu-sync-unit", x: SX1, y: 12, "text-anchor": "end" });
            unitText.textContent = unit;
            root.appendChild(unitText);
        }

        if (alarm) {
            const group = svg("g", { class: "eu-sync-alarm", transform: "translate(" + (SX0 + 12) + " " + (SY0 + 10) + ")" });
            group.appendChild(svg("rect", { width: 190, height: 46 }));
            const alarmText = svg("text", { x: 10, y: 20 });
            alarmText.textContent = alarm;
            group.appendChild(alarmText);
            if (alarmJp) {
                const alarmJpText = svg("text", { class: "eu-sync-alarm-jp", x: 10, y: 39 });
                alarmJpText.textContent = alarmJp;
                group.appendChild(alarmJpText);
            }
            root.appendChild(group);
        }

        let clock = 0;
        root.setState = next => {
            const state = next || {};
            const load = clamp(Number(state.load) || 0, 0, 100);
            const phaseState = state.state === "out" || state.state === "drift" ? state.state : "lock";
            clock += 1;

            root.dataset.state = phaseState;
            trace.dataset.state = phaseState;

            const amplitude = 0.08 + (load / 100) * 0.95;
            const jitter = phaseState === "out" ? 0.2 : phaseState === "drift" ? 0.07 : 0.018;
            const ratio = phaseState === "out" ? 1.026 : 1;
            const wobble = phaseState === "lock" ? 0 : 0.3 * Math.sin(clock * 0.9);

            let d = "";
            for (let j = 0; j < SCOPE_N; j++) {
                const theta = phaseAt(j);
                let y = amplitude * Math.sin(theta * ratio + wobble);
                y += jitter * valueNoise(j * 0.31 + clock * 1.7);
                if (phaseState === "out") y += 0.1 * Math.sin(3 * theta + clock * 0.55);
                d += (j ? "L" : "M") + sx(j).toFixed(1) + " " + (MID - clamp(y, -1.25, 1.25) * HALF).toFixed(1);
            }
            trace.setAttribute("d", d);
        };

        root.setState({ load: settings.load || 0, state: settings.state });
        return root;
    }

    window.EvaUI = {
        version: "1.0.0",
        upstream: "https://www.ff.bio/ui/evangelion",
        statusPlate: statusPlate,
        statTile: statTile,
        levelBars: levelBars,
        scope: scope
    };
})();
