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

    function setText(node, value) {
        const text = String(value);
        if (node.textContent !== text) node.textContent = text;
    }
    function attr(node, key, value) {
        if (value === null || value === undefined) {
            if (node.hasAttribute(key)) node.removeAttribute(key);
        } else if (node.getAttribute(key) !== String(value)) node.setAttribute(key, value);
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

        let renderedLabel, renderedSecondary;
        node.setState = next => {
            const state = next || {};
            const tone = state.tone || "neutral";
            const label = state.label === undefined ? STATUS_LABELS[tone] : state.label;
            const labelJp = state.labelJp;
            attr(node, "data-tone", tone);
            if (renderedLabel === label && renderedSecondary === labelJp) return;
            renderedLabel = label;
            renderedSecondary = labelJp;
            node.textContent = label ?? "";
            if (labelJp != null) {
                if (label != null) node.appendChild(document.createTextNode(" "));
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
            attr(node, "data-tone", state.tone || "default");
            setText(value, state.value ?? "—");
            setText(unit, state.unit ?? settings.unit ?? "");
            const captionText = state.caption === undefined ? (settings.caption || "") : state.caption;
            setText(caption, captionText ?? "");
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

        const elements = new Map();
        labels.hidden = !showLabels;
        node.update = columns => {
            const used = new Set();
            (columns || []).forEach((column, index) => {
                const key = String(column.key ?? index);
                if (used.has(key)) return;
                used.add(key);
                let entry = elements.get(key);
                if (!entry) {
                    const segs = el("div", "eu-life-segs");
                    const cells = Array.from({ length: segmentCount }, () => el("span", "eu-life-seg"));
                    segs.append(...cells);
                    const label = el("span", "eu-life-lbl");
                    entry = { segs, cells, label };
                    elements.set(key, entry);
                }
                const { segs, cells, label } = entry;
                const columnMax = column.max > 0 ? column.max : max;
                const known = Number.isFinite(column.value);
                const value = known ? clamp(column.value, 0, columnMax) : 0;
                const fraction = value / columnMax;
                const lit = value <= 0 ? 0 : Math.max(1, Math.round(fraction * segmentCount));
                const tone = known ? toneOf(column, fraction) : undefined;
                const custom = tone && tone !== "red" ? tone : null;
                const bad = tone === "red";
                const name = String(column.label ?? index + 1);
                const status = bad ? settings.limitAria || "Outside threshold" : "";
                const pct = Math.round(fraction * 100) + "%";
                attr(segs, "role", known ? "meter" : "img");
                attr(segs, "aria-label", known ? name : name + ": " + (settings.missing || "No data"));
                attr(segs, "aria-valuemin", known ? 0 : null);
                attr(segs, "aria-valuemax", known ? columnMax : null);
                attr(segs, "aria-valuenow", known ? value : null);
                attr(segs, "aria-valuetext", known ? [pct, status].filter(Boolean).join(", ") : null);
                attr(segs, "data-tone", custom);
                cells.forEach((cell, i) => {
                    attr(cell, "data-lit", segmentCount - i <= lit);
                    attr(cell, "data-bad", bad);
                    attr(cell, "data-tone", custom);
                });
                setText(label, name + (known ? bad ? "!" : "" : "–"));
                attr(label, "data-bad", bad);
                const plotOffset = Number(limit !== undefined && settings.thresholdLine !== false);
                const slot = used.size - 1;
                if (plot.children[slot + plotOffset] !== segs) plot.insertBefore(segs, plot.children[slot + plotOffset] || null);
                if (labels.children[slot] !== label) labels.insertBefore(label, labels.children[slot] || null);
            });
            for (const [key, { segs, label }] of elements) {
                if (!used.has(key)) {
                    segs.remove();
                    label.remove();
                    elements.delete(key);
                }
            }
        };

        node.update(settings.columns || []);
        return node;
    }

    // EvaScope: a time-domain SVG, with never-interpolated telemetry gaps.
    // The grid, path, markers and labels are mounted once.
    function scope(options = {}) {
        const left = 33, right = 309, top = 19, bottom = 91;
        const root = svg("svg", {
            class: cx("eu-sync-svg", "eu-sync-part", "eu-sync-scope", options.className),
            viewBox: "0 0 320 115", role: "img", "aria-label": options.ariaLabel || "Scope"
        });
        function text(className, x, y, value, anchor = "start") {
            const node = svg("text", { class: className, x, y, "text-anchor": anchor });
            setText(node, value);
            root.appendChild(node);
            return node;
        }
        const title = text("eu-sync-cap", left, 13, options.caption || "");
        const unit = text("eu-sync-unit", right, 13, "", "end");
        const yLabels = [];
        for (let i = 0; i <= 4; i++) {
            const y = top + (bottom - top) * i / 4;
            const x = left + (right - left) * i / 4;
            root.appendChild(svg("line", { class: "eu-sync-grid", x1: left, x2: right, y1: y, y2: y }));
            root.appendChild(svg("line", { class: "eu-sync-grid", x1: x, x2: x, y1: top, y2: bottom }));
            yLabels.push(text("eu-sync-num", left - 5, y + 4, "", "end"));
            text("eu-sync-num", x, 110, i === 4 ? ("0 " + (options.seconds || "s")) : "−" + (60 - 15 * i), i === 0 ? "start" : i === 4 ? "end" : "middle");
        }
        const threshold = svg("line", { class: "eva-scope-limit", x1: left, x2: right });
        const marker = svg("line", { class: "eva-scope-marker", y1: top, y2: bottom });
        const trace = svg("path", { class: "eu-sync-trace", "data-sync-scope": "" });
        const dots = svg("path", { class: "eva-scope-dots" });
        const last = svg("circle", { class: "eva-scope-last", r: 3 });
        root.append(threshold, marker, trace, dots, last);
        root.appendChild(svg("rect", { class: "eu-sync-scope-frame", x: left, y: top, width: right - left, height: bottom - top }));
        const empty = text("eva-scope-empty", (left + right) / 2, (top + bottom) / 2 + 5, options.missing || "No data", "middle");

        root.setState = ({ points = [], end = 0, max = 100, gap = 2500, warn,
            state = "lock", caption = options.caption || "", legend = "%", markerTime, binary = false } = {}) => {
            const start = end - 60000;
            const xOf = time => left + (time - start) / 60000 * (right - left);
            const yOf = value => bottom - clamp(value / max, 0, 1) * (bottom - top);
            setText(title, caption);
            setText(unit, legend);
            yLabels.forEach((node, i) => setText(node, binary && i !== 0 && i !== 4 ? "" : max * (4 - i) / 4));
            const hasLimit = Number.isFinite(warn);
            attr(threshold, "visibility", hasLimit ? "visible" : "hidden");
            if (hasLimit) {
                attr(threshold, "y1", yOf(warn));
                attr(threshold, "y2", yOf(warn));
            }
            const marked = Number.isFinite(markerTime) && markerTime >= start && markerTime <= end;
            attr(marker, "visibility", marked ? "visible" : "hidden");
            if (marked) {
                attr(marker, "x1", xOf(markerTime));
                attr(marker, "x2", xOf(markerTime));
            }
            attr(trace, "data-state", state);
            attr(root, "data-state", state);
            let d = "", breaks = "", previous = null, newest = null;
            for (const point of points) {
                if (!Number.isFinite(point.time) || point.time < start || point.time > end) continue;
                if (!Number.isFinite(point.value)) {
                    previous = null;
                    continue;
                }
                const x = xOf(point.time).toFixed(2);
                const y = yOf(point.value).toFixed(2);
                if (previous !== null && point.time - previous <= gap) d += "L" + x + " " + y;
                else {
                    d += "M" + x + " " + y;
                    // Isolated measurements must remain visible, even without a line.
                    breaks += "M" + x + " " + y + "h0.01";
                }
                newest = { x, y };
                previous = point.time;
            }
            attr(trace, "d", d);
            attr(dots, "d", breaks);
            attr(last, "visibility", newest ? "visible" : "hidden");
            attr(empty, "visibility", newest ? "hidden" : "visible");
            if (newest) {
                attr(last, "cx", newest.x);
                attr(last, "cy", newest.y);
            }
        };

        root.setState();
        return root;
    }

    window.EvaUI = {
        version: "1.1.0",
        upstream: "https://www.ff.bio/ui/evangelion",
        statusPlate: statusPlate,
        statTile: statTile,
        levelBars: levelBars,
        scope: scope
    };
})();
