class Cpuinfo {
    constructor(parentId) {
        if (!parentId) throw "Missing parameters";

        // Create initial DOM
        this.parent = document.getElementById(parentId);
        this.parent.innerHTML += `<div id="mod_cpuinfo">
        </div>`;
        this.container = document.getElementById("mod_cpuinfo");

        // Init Smoothie
        let TimeSeries = window.TimeSeries;
        let SmoothieChart = window.SmoothieChart;

        this.series = [];
        this.charts = [];
        this.unsubscribe = null;
        this.unsubscribeThermals = null;

        window.edex.system.info().then(info => {
            if (!info || !info.cpu) return;
            // Later sibling modules may have re-created the column DOM (innerHTML +=)
            // while we were waiting for the backend; always use the live container.
            this.container = document.getElementById("mod_cpuinfo");
            if (!this.container) return;
            const cpu = info.cpu;
            let cores = cpu.cores || 1;
            let divide = Math.max(1, Math.floor(cores / 2));
            this.divide = divide;

            let cpuName = ((cpu.manufacturer || "") + " " + (cpu.brand || "")).replace(/\s+/g, " ").trim();
            cpuName = cpuName.substr(0, 30);

            let innercontainer = document.createElement("div");
            innercontainer.setAttribute("id", "mod_cpuinfo_innercontainer");
            innercontainer.innerHTML = `<h1>${window.t("widget.cpuUsage", "CPU USAGE")}<i>${window._escapeHtml(cpuName)}</i></h1>
                <div>
                    <h1># <em>1</em> - <em>${divide}</em><br>
                    <i id="mod_cpuinfo_usagecounter0">${window.t("widget.avg", "Avg.")} --%</i></h1>
                    <canvas id="mod_cpuinfo_canvas_0" height="60"></canvas>
                </div>
                <div>
                    <h1># <em>${divide+1}</em> - <em>${cores}</em><br>
                    <i id="mod_cpuinfo_usagecounter1">${window.t("widget.avg", "Avg.")} --%</i></h1>
                    <canvas id="mod_cpuinfo_canvas_1" height="60"></canvas>
                </div>
                <div>
                    <div>
                        <h1>${(window.edex.app.platform === "win32") ? window.t("widget.cores", "CORES") : window.t("widget.temp", "TEMP")}<br>
                        <i id="mod_cpuinfo_temp">${(window.edex.app.platform === "win32") ? cores : "--°C"}</i></h1>
                    </div>
                    <div>
                        <h1>${window.t("widget.speed", "SPD")}<br>
                        <i id="mod_cpuinfo_speed_min">--GHz</i></h1>
                    </div>
                    <div>
                        <h1>${window.t("widget.max", "MAX")}<br>
                        <i id="mod_cpuinfo_speed_max">--GHz</i></h1>
                    </div>
                    <div>
                        <h1>${window.t("widget.tasks", "TASKS")}<br>
                        <i id="mod_cpuinfo_tasks">---</i></h1>
                    </div>
                </div>`;
            this.container.append(innercontainer);

            for (var i = 0; i < 2; i++) {
                this.charts.push(new SmoothieChart({
                    limitFPS: 30,
                    responsive: true,
                    millisPerPixel: 50,
                    grid:{
                        fillStyle:'transparent',
                        strokeStyle:'transparent',
                        verticalSections:0,
                        borderVisible:false
                    },
                    labels:{
                        disabled: true
                    },
                    yRangeFunction: () => {
                        return {min:0,max:100};
                    }
                }));
            }

            for (var i = 0; i < cores; i++) {
                // Create TimeSeries
                this.series.push(new TimeSeries());

                let serie = this.series[i];
                let options = {
                    lineWidth: 1.7,
                    strokeStyle: `rgb(${window.theme.r},${window.theme.g},${window.theme.b})`
                };

                if (i < divide) {
                    this.charts[0].addTimeSeries(serie, options);
                } else {
                    this.charts[1].addTimeSeries(serie, options);
                }
            }

            for (var i = 0; i < 2; i++) {
                this.charts[i].streamTo(document.getElementById(`mod_cpuinfo_canvas_${i}`), 500);
            }

            // Push subscription: per-core loads, speed and task count come in one snapshot.
            this.unsubscribe = window.edex.telemetry.subscribe(["cpu"], snapshot => {
                if (snapshot.cpu) this.onCpu(snapshot.cpu);
            });
            if (window.edex.app.platform !== "win32") {
                this.unsubscribeThermals = window.edex.telemetry.subscribe(["thermals"], snapshot => {
                    if (snapshot.thermals) this.onThermals(snapshot.thermals);
                });
            }
        }).catch(e => {
            console.warn("CPU widget error", e);
        });
    }

    onCpu(data) {
        if (!data.cpus) return;
        let average = [[], []];

        data.cpus.forEach((e, i) => {
            if (this.series[i]) this.series[i].append(new Date().getTime(), e.load);

            if (i < this.divide) {
                average[0].push(e.load);
            } else {
                average[1].push(e.load);
            }
        });
        average.forEach((stats, i) => {
            const avg = stats.length ? Math.round(stats.reduce((a, b) => a + b, 0) / stats.length) : 0;

            try {
                document.getElementById(`mod_cpuinfo_usagecounter${i}`).innerText = `${window.t("widget.avg", "Avg.")} ${avg}%`;
            } catch (e) {
                // Fail silently, DOM element is probably getting refreshed (new theme, etc)
            }
        });
        try {
            document.getElementById("mod_cpuinfo_speed_min").innerText = `${data.speedGhz}GHz`;
            document.getElementById("mod_cpuinfo_speed_max").innerText = `${data.speedMaxGhz}GHz`;
            document.getElementById("mod_cpuinfo_tasks").innerText = `${data.processCount}`;
        } catch (e) {
            // See above notice
        }
    }

    onThermals(data) {
        try {
            const cpu = data.cpu;
            const temp = cpu ? (cpu.main ?? cpu.max) : null;
            document.getElementById("mod_cpuinfo_temp").innerText = temp == null ? "--°C" : `${Math.round(temp)}°C`;
        } catch (e) {
            // See above notice
        }
    }

    destroy() {
        if (this.unsubscribe) this.unsubscribe();
        if (this.unsubscribeThermals) this.unsubscribeThermals();
    }
}

module.exports = {
    Cpuinfo
};
