(function () {
    "use strict";
    const panel = document.body.dataset.panel;
    const invoke = (name, args) => window.__TAURI__.core.invoke("shell_dash_" + name, args);
    const $ = id => document.getElementById(id);
    const main = $("dashboard");
    let ru = false, windowDirty = false, windowAt = 0, securityAt = 0, windows = {}, latest = {};
    let appliedLang = null, lastRegions = "", currentWindow = null, lastSecurityRender = "";
    const text = (en, russian) => ru ? russian : en;
    const unknown = () => text("Unavailable", "Недоступно");
    const isNumber = n => typeof n === "number" && Number.isFinite(n);
    const datum = (value, units = "", digits = 1) => isNumber(value)
        ? new Intl.NumberFormat(ru ? "ru" : "en", {maximumFractionDigits: digits}).format(value) + (units ? " " + units : "")
        : unknown();
    const gib = bytes => isNumber(bytes) ? datum(bytes / 1073741824, "GiB") : unknown();
    const rate = value => isNumber(value) ? datum(value / 1048576, "MiB/s", 2) : unknown();
    const list = value => Array.isArray(value) ? value : [];
    const el = (tag, content, cls) => {
        const node = document.createElement(tag);
        if (content !== undefined && content !== null) node.textContent = content;
        if (cls) node.className = cls;
        return node;
    };
    const muted = value => el("p", value, "muted");
    const row = (parent, name, value) => {
        const r = el("div", null, "row");
        r.append(el("span", name), value instanceof Node ? value : el("span", value || unknown()));
        parent.append(r);
    };
    const card = (parent, title) => {
        const c = el("section", null, "card");
        c.append(el("h2", title));
        parent.append(c);
        return c;
    };
    const chip = (status, value) => el("span", value, "chip " + status);
    const status = (value, en, russian) => value === true ? chip("normal", text("On", "Включено"))
        : value === false ? chip("warning", text(en || "Off", russian || "Выключено")) : chip("unknown", unknown());
    const currentTime = timestamp => isNumber(timestamp) ? new Date(timestamp).toLocaleString(ru ? "ru-RU" : "en") : unknown();

    function windowLabels() {
        const labels = {
            "page-title": panel === "hardware" ? text("HARDWARE", "ОБОРУДОВАНИЕ") : text("SECURITY", "БЕЗОПАСНОСТЬ"),
            "window-title": text("Window controls", "Управление окном"),
            "display-label": text("Display", "Монитор"), "layout-label": text("Layout", "Расположение"),
            "zoom-label": text("Zoom", "Масштаб"), apply: text("Apply", "Применить"),
            peer: panel === "hardware" ? text("Switch to SECURITY", "К центру безопасности") : text("Switch to HARDWARE", "К оборудованию")
        };
        for (const [id, label] of Object.entries(labels)) $(id).textContent = label;
        for (const [i, label] of [text("Window", "Окно"), text("Side by side", "Рядом"), text("Top/bottom", "Сверху/снизу"), text("Stack and switch", "Стопка с переключением")].entries()) $("layout").options[i].textContent = label;
        for (const [id, label] of Object.entries({
            fullscreen: text("Full screen", "Полноэкранный режим"), topmost: text("Always on top", "Поверх окон"),
            restore: text("Open on next launch", "Восстанавливать при запуске")
        })) $(id).nextElementSibling.textContent = label;
    }

    function theme(data) {
        ru = data?.language === "ru";
        if (appliedLang !== ru) {
            appliedLang = ru;
            document.documentElement.lang = ru ? "ru" : "en";
            windowLabels();
            lastRegions = "";
            lastSecurityRender = "";
            if (panel === "hardware") initHistoryControls();
            if (currentWindow) showWindow(currentWindow);
        }
        for (const [key, css] of Object.entries({ accent: "--accent", background: "--bg", surface: "--surface", text: "--ink", chart: "--chart" })) {
            if (/^#[0-9a-f]{6}$/i.test(data?.[key])) document.documentElement.style.setProperty(css, data[key]);
        }
    }

    function showWindow(data) {
        currentWindow = data;
        const prefs = data.preferences || {};
        const parts = JSON.stringify([data.displays, ru]);
        if (parts !== lastRegions) {
            lastRegions = parts;
            const selected = $("display").value;
            const displays = list(data.displays);
            $("display").replaceChildren(new Option(text("Automatic", "Автоматически"), ""),
                ...displays.map((d, i) => new Option(`${i + 1} · ${d.name} · ${d.size.width}×${d.size.height} · ${Math.round(d.scaleFactor * 100)}%`, d.id)));
            if (displays.some(d => d.id === selected)) $("display").value = selected;
        }
        if (!windowDirty) {
            const id = data.currentDisplay || prefs.displayId;
            $("display").value = list(data.displays).some(d => d.id === id) ? id : "";
            $("layout").value = prefs.layout || "free";
            $("zoom").value = String(prefs.zoom || 1);
            $("fullscreen").checked = prefs.fullscreen === true;
            $("topmost").checked = prefs.alwaysOnTop === true;
            $("restore").checked = prefs.restore === true;
        }
        $("peer").hidden = !data.peerOpen;
    }

    $("window-form").addEventListener("input", () => { windowDirty = true; });
    $("window-form").addEventListener("submit", async event => {
        event.preventDefault();
        $("apply").disabled = true;
        try {
            await invoke("configure", {options: {
                displayId: $("display").value || null, layout: $("layout").value,
                fullscreen: $("fullscreen").checked, alwaysOnTop: $("topmost").checked,
                restore: $("restore").checked, zoom: Number($("zoom").value)
            }});
            windowDirty = false;
            $("window-feedback").textContent = text("Saved.", "Сохранено.");
            showWindow(await invoke("window"));
        } catch { $("window-feedback").textContent = text("Could not apply. Check that the selected display is still connected.", "Не удалось применить. Проверьте, что монитор подключён."); }
        finally { $("apply").disabled = false; }
    });
    $("peer").addEventListener("click", () => invoke("peer").catch(() => { $("peer").hidden = true; }));

    // hardware
    let history, historySelect, metricSelect, chart, chartCaption, hardwareGrid, alertStatus, audio;
    let range = "60s", metricKey = "cpu", lastAlertAt = 0, historySaveBound = false;
    const limits = { cpu: 95, ram: 90, cpuTemp: 90, gpuTemp: 85 };
    let alarms = { enabled: false, sound: false, ...limits };
    const activeAlerts = new Set();
    function loadAlarms() {
        try {
            const saved = JSON.parse(localStorage.getItem("edex-nova-hardware-alarms-v1") || "{}");
            for (const [key, fallback] of Object.entries(limits)) {
                alarms[key] = isNumber(saved[key]) && saved[key] >= 1 && saved[key] <= 125 ? saved[key] : fallback;
            }
            alarms.enabled = saved.enabled === true;
            alarms.sound = saved.sound === true;
        } catch { /* use initial values */ }
    }
    function hardwareLabels() {
        return {
            cpu: text("CPU load", "Загрузка CPU"), ram: text("RAM used", "Занято RAM"),
            gpu: text("GPU load (highest)", "Загрузка GPU (макс.)"),
            cpuTemp: text("CPU temperature", "Температура CPU"), gpuTemp: text("GPU temperature (highest)", "Температура GPU (макс.)")
        };
    }

    function initHistoryControls() {
        if (!history) {
            let storage;
            try { storage = localStorage; } catch { /* optional */ }
            history = new DashboardHistory.History(storage);
            loadAlarms();
        }
        if (!historySaveBound) {
            historySaveBound = true;
            window.addEventListener("pagehide", () => history.flush());
        }
        hardwareGrid = el("div", null, "grid");
        const chartWrap = el("section", null, "card chart-wrap");
        const actions = el("div", null, "actions");
        actions.append(el("h2", text("History", "История")));
        historySelect = el("select");
        historySelect.setAttribute("aria-label", text("Time range", "Интервал"));
        const ranges = ["60 s", "10 min", "1 h", "24 h", "7 d"];
        const ruRanges = ["60 с", "10 мин", "1 ч", "24 ч", "7 д"];
        historySelect.append(...DashboardHistory.windows.map((w, index) => new Option(text(ranges[index], ruRanges[index]), w.key)));
        historySelect.value = range;
        metricSelect = el("select");
        metricSelect.setAttribute("aria-label", text("Metric", "Показатель"));
        metricSelect.append(...Object.entries(hardwareLabels()).map(([key, label]) => new Option(label, key)));
        metricSelect.value = metricKey;
        for (const select of [historySelect, metricSelect]) select.addEventListener("change", () => {
            range = historySelect.value; metricKey = metricSelect.value; drawHistory();
        });
        actions.append(historySelect, metricSelect);
        chart = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        chart.id = "history-view";
        chart.setAttribute("viewBox", "0 0 640 120");
        chart.setAttribute("role", "img");
        chartCaption = muted("");
        chartWrap.append(actions, chart, chartCaption);

        const alarmBox = el("details");
        alarmBox.append(el("summary", text("Alerts and thresholds", "Уведомления и пороги")));
        const form = el("div", null, "actions");
        for (const [key, label] of Object.entries({
            enabled: text("Enable alerts", "Включить уведомления"),
            sound: text("Use sound", "Звуковой сигнал"),
            cpu: hardwareLabels().cpu, ram: hardwareLabels().ram, cpuTemp: hardwareLabels().cpuTemp, gpuTemp: hardwareLabels().gpuTemp
        })) {
            const box = el("label", label);
            const input = el("input");
            const isToggle = typeof alarms[key] === "boolean";
            input.type = isToggle ? "checkbox" : "number";
            if (isToggle) input.checked = alarms[key];
            else { input.min = 1; input.max = key.endsWith("Temp") ? 125 : 100; input.value = alarms[key]; }
            input.addEventListener("change", async () => {
                if (!isToggle && !input.checkValidity()) { input.value = alarms[key]; return; }
                alarms[key] = isToggle ? input.checked : Number(input.value);
                try { localStorage.setItem("edex-nova-hardware-alarms-v1", JSON.stringify(alarms)); } catch {}
                if (key === "sound" && input.checked) {
                    try {
                        audio ||= new AudioContext();
                        await audio.resume();
                        beep();
                    } catch {}
                }
                checkAlerts(metrics(latest.hardware || {}));
            });
            box.append(input);
            form.append(box);
        }
        alarmBox.append(form);
        alertStatus = el("div", null, "warning");
        alertStatus.id = "hardware-alerts";
        alertStatus.setAttribute("role", "status");
        main.replaceChildren(hardwareGrid, chartWrap, alarmBox, alertStatus);
    }

    function metrics(h) {
        const gpuValues = list(h.gpus);
        const max = name => {
            const values = gpuValues.map(g => g[name]).filter(isNumber);
            return values.length ? Math.max(...values) : null;
        };
        return { cpu: h.cpu?.load, ram: isNumber(h.memory?.used) && h.memory.total > 0 ? 100 * h.memory.used / h.memory.total : null,
            gpu: max("utilization"), cpuTemp: h.cpuTemp, gpuTemp: max("temperature") };
    }

    function drawHistory() {
        if (!chart) return;
        const now = Date.now();
        const { width, seconds } = DashboardHistory.windows.find(w => w.key === range);
        const series = history.series(range, metricKey, now);
        const units = metricKey.endsWith("Temp") ? "°C" : "%";
        const max = units === "%" ? 100 : Math.max(100, ...series.map(point => point[1]));
        const min = units === "%" ? 0 : Math.min(0, ...series.map(point => point[1]));
        const start = now - seconds * 1000;
        chart.replaceChildren();
        chart.setAttribute("aria-label", text("History chart for ", "График: ") + hardwareLabels()[metricKey]);
        const draw = (tag, attrs) => {
            const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
            for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
            chart.append(node);
        };
        for (const y of [8, 60, 112]) draw("line", { x1: 0, y1: y, x2: 640, y2: y, stroke: "currentColor", opacity: 0.25 });
        let previous = -Infinity;
        let path = "";
        for (const [at, value] of series) {
            const x = Math.max(0, Math.min(640, (at - start) * 640 / (now - start)));
            const y = Math.max(8, Math.min(112, 112 - (value - min) * 104 / (max - min)));
            path += (at - previous > width * 2 ? " M" : " L") + x.toFixed(1) + " " + y.toFixed(1);
            if (series.length === 1) draw("circle", { cx: x, cy: y, r: 3, fill: "currentColor" });
            previous = at;
        }
        if (path) draw("path", { d: path, fill: "none", stroke: "currentColor", "stroke-width": 2 });
        chartCaption.textContent = series.length ? `${datum(min, units)} – ${datum(max, units)} · ${text("Latest recorded", "Последнее значение")}: ${datum(series.at(-1)[1], units)}`
            : text("No data in this interval.", "За этот интервал нет данных.");
    }

    function beep() {
        if (!audio || audio.state !== "running") return;
        const osc = audio.createOscillator(), gain = audio.createGain();
        gain.gain.setValueAtTime(0.06, audio.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.22);
        osc.frequency.value = 620;
        osc.connect(gain); gain.connect(audio.destination);
        osc.start(); osc.stop(audio.currentTime + 0.24);
    }

    function checkAlerts(values) {
        const next = new Set(alarms.enabled ? Object.keys(limits).filter(key => isNumber(values[key]) && values[key] >= alarms[key]) : []);
        if (alarms.sound && Date.now() - lastAlertAt > 15000 && [...next].some(key => !activeAlerts.has(key))) {
            lastAlertAt = Date.now();
            beep();
        }
        activeAlerts.clear();
        next.forEach(key => activeAlerts.add(key));
        alertStatus.textContent = [...next].map(key => hardwareLabels()[key] + ": " + datum(values[key], key.endsWith("Temp") ? "°C" : "%")).join(" · ");
    }

    function renderHardware(h) {
        const fresh = isNumber(h.at) && Date.now() - h.at < 16000;
        const values = fresh ? metrics(h) : {};
        $("connection").textContent = fresh ? "" : text("Waiting for a fresh hardware sample.", "Ожидание свежих данных оборудования.");
        const view = fresh ? h : {};
        const grid = document.createDocumentFragment();
        const cpu = card(grid, text("Processor", "Процессор"));
        row(cpu, text("Model", "Модель"), h.cpuName);
        row(cpu, hardwareLabels().cpu, datum(view.cpu?.load, "%"));
        row(cpu, text("Clock speed", "Частота"), datum(view.cpu?.speed > 0 ? view.cpu.speed : null, "GHz", 2));
        row(cpu, text("Logical / physical cores", "Логические / физические ядра"), datum(view.cpu?.cores, "", 0) + " / " + datum(h.physicalCores, "", 0));
        row(cpu, text("Processes / threads", "Процессы / потоки"), datum(view.cpu?.processes, "", 0) + " / " + datum(view.cpu?.threads, "", 0));
        row(cpu, hardwareLabels().cpuTemp, datum(view.cpuTemp, "°C"));
        const cores = el("div", null, "cores");
        for (const [i, load] of list(view.cpu?.loads).entries()) {
            const label = el("label", `#${i + 1} · ${datum(load, "%", 0)}`, "core");
            if (isNumber(load)) { const meter = el("meter"); meter.max = 100; meter.value = load; label.append(meter); }
            cores.append(label);
        }
        cpu.append(cores);

        const memory = card(grid, text("Memory", "Память"));
        row(memory, text("Used / total", "Занято / всего"), gib(view.memory?.used) + " / " + gib(view.memory?.total));
        row(memory, text("Available", "Доступно"), gib(view.memory?.available));
        row(memory, text("Paging used / total", "Подкачка занято / всего"), gib(view.memory?.swapused) + " / " + gib(view.memory?.swaptotal));
        const memoryTypes = { 20: "DDR", 21: "DDR2", 24: "DDR3", 26: "DDR4", 27: "LPDDR", 28: "LPDDR2", 29: "LPDDR3", 30: "LPDDR4", 34: "DDR5", 35: "LPDDR5" };
        for (const m of list(h.inventory?.memory)) {
            row(memory, m.name || text("Module", "Модуль"),
                [gib(m.capacity), memoryTypes[m.type] || unknown(), datum(m.speed, "MT/s", 0)].join(" / "));
        }

        const gpu = card(grid, text("Graphics adapters", "Видеокарты"));
        for (const device of list(view.gpus)) {
            const part = el("div", null, "list-item");
            part.append(el("strong", device.name || unknown()));
            row(part, text("Load", "Загрузка"), datum(device.utilization, "%"));
            row(part, "VRAM", datum(device.memoryUsed, "MiB") + " / " + datum(device.memoryTotal, "MiB"));
            row(part, text("Temperature / hotspot", "Температура / Hotspot"), datum(device.temperature, "°C") + " / " + datum(device.hotspot, "°C"));
            row(part, text("Core / memory clock", "Частота ядра / памяти"), datum(device.graphicsClock, "MHz") + " / " + datum(device.memoryClock, "MHz"));
            row(part, text("Fan / power", "Вентилятор / мощность"), datum(device.fanPercent, "%") + " / " + datum(device.powerWatts, "W"));
            gpu.append(part);
        }
        if (!list(view.gpus).length) gpu.append(muted(unknown()));

        const drives = card(grid, text("Volumes and physical disks", "Тома и накопители"));
        for (const volume of list(view.volumes)) {
            row(drives, (volume.mount || unknown()) + " " + (volume.fs || ""), gib(isNumber(volume.size) && isNumber(volume.used) ? Math.max(0, volume.size - volume.used) : null) + " / " + gib(volume.size));
            row(drives, text("Read / write", "Чтение / запись"), rate(volume.readPerSec) + " / " + rate(volume.writePerSec));
        }
        for (const disk of list(h.inventory?.disks)) {
            const part = el("div", null, "list-item");
            part.append(el("strong", disk.model || disk.name || unknown()));
            row(part, text("Media / capacity", "Тип / объём"), (disk.media || unknown()) + " / " + gib(disk.size));
            row(part, text("Health / temperature", "Состояние / температура"), (disk.health || unknown()) + " / " + datum(disk.temperature, "°C"));
            row(part, text("Reported SSD wear", "Износ SSD по данным накопителя"), datum(disk.wear, "%"));
            drives.append(part);
        }
        if (!list(h.inventory?.disks).length) drives.append(muted(text("Physical disk reliability counters unavailable.", "Счётчики надёжности накопителей недоступны.")));

        const heat = card(grid, text("Cooling and power", "Охлаждение и питание"));
        row(heat, text("AC power", "Внешнее питание"), status(view.battery?.acOnline, "Disconnected", "Отключено"));
        row(heat, text("Battery", "Аккумулятор"), view.battery?.hasBattery ? datum(view.battery.percent, "%") : unknown());
        row(heat, text("Charging", "Зарядка"), view.battery?.hasBattery ? status(view.battery.isCharging) : unknown());
        for (const sensor of list(view.components)) row(heat, sensor.label || text("Sensor", "Датчик"), datum(sensor.temperature, "°C"));
        for (const fan of list(h.inventory?.fans)) row(heat, fan.name || text("Fan", "Вентилятор"), datum(fan.rpm, "RPM", 0));
        heat.append(muted(text("Unknown sensor values are not estimated. No fan or power controls are available.", "Отсутствующие показания не оцениваются. Управления вентиляторами и питанием нет.")));
        hardwareGrid.replaceChildren(grid);
        if (fresh) history.push(h.sampleAt, values);
        checkAlerts(values);
        drawHistory();
    }

    // security
    function renderSecurity(s) {
        const state = windows.state;
        const fingerprint = JSON.stringify([windows, s.app, s.events, s.version]);
        if (fingerprint === lastSecurityRender) return;
        lastSecurityRender = fingerprint;
        $("connection").textContent = state === "checking" || !state ? text("Reading local Windows status…", "Чтение состояния Windows…")
            : state === "ready" ? "" : text("Some Windows checks could not be completed.", "Часть проверок Windows недоступна.");
        const grid = el("div", null, "grid");
        const os = card(grid, text("Windows protection", "Защита Windows"));
        os.append(muted(text("Read-only checks. An unavailable or successful result is not a security guarantee.", "Только чтение. Недоступная или успешная проверка не гарантирует безопасность.")));
        row(os, "Microsoft Defender", status(windows.defender?.enabled));
        row(os, text("Real-time protection", "Защита в реальном времени"), status(windows.defender?.realTime));
        for (const profile of ["Domain", "Private", "Public"]) {
            const p = list(windows.firewall).find(entry => entry.name === profile);
            const enabled = p?.enabled === "True" ? true : p?.enabled === "False" ? false : null;
            row(os, text("Firewall", "Брандмауэр") + " · " + profile, status(enabled));
        }
        row(os, "Windows Update", windows.updateReboot === true ? chip("warning", text("Restart pending", "Ожидается перезапуск"))
            : windows.updateReboot === false ? chip("info", text("No restart flagged", "Перезапуск не запрошен")) : chip("unknown", unknown()));
        os.append(muted(text("Pending restart is not a check for missing updates.", "Отсутствие запроса на перезапуск не означает, что все обновления установлены.")));
        const volumes = list(windows.bitlocker);
        if (!volumes.length) row(os, "BitLocker", chip("unknown", unknown()));
        for (const drive of volumes) row(os, "BitLocker · " + (drive.mount || "?"), status(drive.protection === "On" ? true : drive.protection === "Off" ? false : null));
        row(os, "Secure Boot", status(windows.secureBoot));
        row(os, "TPM", status(windows.tpm?.present, "Not present", "Не обнаружен"));
        if (windows.tpm?.present === true) {
            row(os, text("TPM ready", "TPM готов"), status(windows.tpm.ready, "Not ready", "Не готов"));
            row(os, text("TPM specification", "Спецификация TPM"), windows.tpm.version);
        }
        row(os, "UAC", status(windows.uac));

        const appCard = card(grid, text("eDEX-Nova integrity and privacy", "Целостность и конфиденциальность eDEX-Nova"));
        row(appCard, text("Version", "Версия"), s.version);
        const signature = windows.signature;
        row(appCard, text("App signature", "Подпись приложения"), signature === "Valid" ? chip("normal", text("Windows reports valid", "Windows подтверждает подпись"))
            : signature === "NotSigned" ? chip("warning", text("Not signed", "Нет подписи"))
            : signature && signature !== "UnknownError" ? chip("warning", signature) : chip("unknown", unknown()));
        row(appCard, text("Bundled edexd SHA-256", "SHA-256 встроенного edexd"), windows.integrity === "match" ? chip("normal", text("Matches build", "Совпадает со сборкой"))
            : windows.integrity === "mismatch" ? chip("critical", text("Does not match", "Не совпадает")) : chip("unknown", unknown()));
        appCard.append(muted(text("The hash compares only the sidecar against this build. It does not authenticate the publisher.", "Хеш сверяет только службу этой сборки и не удостоверяет издателя.")));
        row(appCard, text("External IP lookup", "Запрос публичного IP"), status(s.app?.privacy?.externalIp));
        row(appCard, text("Automatic update check", "Автопроверка обновлений"), status(s.app?.privacy?.updates));
        row(appCard, text("Local provider exceptions", "Исключения для локальных провайдеров"), datum(s.app?.privacy?.localProviderExceptions, "", 0));

        const plugins = card(grid, text("Plugin permissions", "Разрешения плагинов"));
        const installed = s.app?.plugins;
        if (!Array.isArray(installed)) plugins.append(muted(unknown()));
        else if (!installed.length) plugins.append(muted(text("No plugins reported.", "Плагины не обнаружены.")));
        else for (const p of installed) {
            const known = list(p.permissions).join(", ");
            const item = el("div", null, "list-item");
            row(item, p.name || p.id || unknown(), p.enabled ? chip("info", text("Enabled", "Включён")) : chip("info", text("Disabled", "Отключён")));
            row(item, text("Declared permissions", "Заявленные разрешения"), known || text("None", "Нет"));
            plugins.append(item);
        }

        const log = card(grid, text("Application events", "События приложения"));
        const events = list(s.events);
        const eventNames = {
            app_start: text("App started", "Запуск приложения"), app_exit: text("App closed", "Закрытие приложения"),
            settings_saved: text("Settings changed", "Изменение настроек"), theme_saved: text("Theme saved", "Сохранение темы"),
            plugin_installed: text("Plugin installed", "Установка плагина"), plugin_removed: text("Plugin removed", "Удаление плагина"),
            plugin_enabled: text("Plugin enabled", "Включение плагина"), plugin_disabled: text("Plugin disabled", "Отключение плагина"),
            plugin_settings_changed: text("Plugin settings changed", "Настройки плагина изменены"),
            plugin_permissions_changed: text("Plugin permissions changed", "Изменение разрешений плагина"),
            backend_disconnected: text("Backend disconnected", "Связь со службой потеряна"), backend_connected: text("Backend connected", "Связь со службой установлена")
        };
        log.append(muted(text("Event category and time only. Terminal input, keys and AI conversations are not recorded here.", "Только категория события и время. Ввод терминала, ключи и переписка с ИИ здесь не записываются.")));
        const scroller = el("div", null, "journal");
        const previousScroll = $("event-list")?.scrollTop || 0;
        scroller.id = "event-list";
        scroller.tabIndex = 0;
        for (const e of [...events].reverse()) row(scroller, eventNames[e.kind] || e.kind, currentTime(e.ts));
        log.append(scroller);
        const btns = el("div", null, "actions");
        for (const kind of ["JSON", "CSV"]) {
            const button = el("button", text("Export ", "Экспорт ") + kind);
            button.type = "button";
            button.disabled = !events.length;
            button.addEventListener("click", () => exportEvents(kind, events));
            btns.append(button);
        }
        log.append(btns);
        main.replaceChildren(grid);
        scroller.scrollTop = previousScroll;
    }

    function exportEvents(kind, events) {
        const rows = events.filter(e => isNumber(e.ts) && /^[a-z_]+$/.test(e.kind))
            .map(e => ({timestamp: new Date(e.ts).toISOString(), event: e.kind}));
        const body = kind === "JSON" ? JSON.stringify(rows, null, 2)
            : "timestamp,event\r\n" + rows.map(row => row.timestamp + "," + row.event).join("\r\n");
        const link = el("a");
        link.href = URL.createObjectURL(new Blob([body], {type: kind === "JSON" ? "application/json" : "text/csv"}));
        link.download = "edex-nova-events." + kind.toLowerCase();
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 1500);
    }

    let securityRequest = false, closed = false, ticking = false;
    window.addEventListener("pagehide", () => { closed = true; });
    async function tick() {
        if (ticking || closed) return;
        ticking = true;
        try {
            if (Date.now() - windowAt > 3500 || !currentWindow) {
                windowAt = Date.now();
                showWindow(await invoke("window"));
            }
            if (!document.hidden && !currentWindow?.minimized) {
                latest = await invoke("snapshot");
                theme(latest.theme);
                if (panel === "hardware") renderHardware(latest.hardware || {});
                else {
                    if (Date.now() - securityAt > 30000 && !securityRequest) {
                        securityAt = Date.now();
                        securityRequest = true;
                        invoke("security").then(value => {
                            windows = value || {};
                            if (!closed && !document.hidden) renderSecurity(latest);
                        }).catch(() => { windows = {state: "unknown"}; })
                            .finally(() => { securityRequest = false; });
                    }
                    renderSecurity(latest);
                }
            }
        } catch {
            $("connection").textContent = text("Dashboard data is unavailable.", "Данные панели недоступны.");
        } finally {
            ticking = false;
            if (!closed) setTimeout(tick, document.hidden || currentWindow?.minimized ? 5000 : panel === "hardware" ? 1000 : 3500);
        }
    }
    windowLabels();
    tick();
})();
