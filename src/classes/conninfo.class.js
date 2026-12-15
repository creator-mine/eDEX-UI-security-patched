class Conninfo {
    constructor(parentId) {
        if (!parentId) throw "Missing parameters";

        // Create DOM
        this.parent = document.getElementById(parentId);
        this.parent.innerHTML += `<div id="mod_conninfo">
            <div id="mod_conninfo_innercontainer">
                <h1>${window.t("widget.networkTraffic", "NETWORK TRAFFIC")}<i>${window.t("widget.upDownMbs", "UP / DOWN, MB/S")}</i></h1>
                <h2>${window.t("widget.total", "TOTAL")}<i>${window.t("widget.outIn", "OUT, IN")}</i></h2>
                <canvas id="mod_conninfo_canvas_top"></canvas>
                <canvas id="mod_conninfo_canvas_bottom"></canvas>
                <h3>${window.t("widget.offline", "OFFLINE")}</h3>
            </div>
        </div>`;

        // Elements are looked up on every update: later sibling modules may re-create
        // the column DOM with `parent.innerHTML += ...`, invalidating cached nodes.
        this.current = () => document.querySelector("#mod_conninfo_innercontainer > h1 > i");
        this.total = () => document.querySelector("#mod_conninfo_innercontainer > h2 > i");
        this._pb = window.prettyBytes;

        // Init Smoothie
        let TimeSeries = window.TimeSeries;
        let SmoothieChart = window.SmoothieChart;

        // Set chart options
        let chartOptions = [{
            limitFPS: 40,
            responsive: true,
            millisPerPixel: 70,
            interpolation: 'linear',
            grid:{
                millisPerLine: 5000,
                fillStyle:'transparent',
                strokeStyle:`rgba(${window.theme.r},${window.theme.g},${window.theme.b},0.4)`,
                verticalSections:3,
                borderVisible:false
            },
            labels:{
                fontSize: 10,
                fillStyle: `rgb(${window.theme.r},${window.theme.g},${window.theme.b})`,
                precision: 2
            }
        }];
        chartOptions.push(Object.assign({}, chartOptions[0]));
        chartOptions[0].minValue = 0;
        chartOptions[1].maxValue = 0;

        // Create chart
        this.series = [new TimeSeries(), new TimeSeries()];
        this.charts = [new SmoothieChart(chartOptions[0]), new SmoothieChart(chartOptions[1])];

        this.charts[0].addTimeSeries(this.series[0], {lineWidth:1.7,strokeStyle:`rgb(${window.theme.r},${window.theme.g},${window.theme.b})`});
        this.charts[1].addTimeSeries(this.series[1], {lineWidth:1.7,strokeStyle:`rgb(${window.theme.r},${window.theme.g},${window.theme.b})`});

        this.charts[0].streamTo(document.getElementById("mod_conninfo_canvas_top"), 1000);
        this.charts[1].streamTo(document.getElementById("mod_conninfo_canvas_bottom"), 1000);

        // Push subscription for the `net` telemetry topic (interfaces + per-interface rates).
        this.unsubscribe = window.edex.telemetry.subscribe(["net"], snapshot => {
            if (snapshot.net) this.updateInfo(snapshot.net);
        });
    }
    updateInfo(net) {
        let time = new Date().getTime();

        if (!window.mods.netstat || window.mods.netstat.offline || window.mods.netstat.iface === null) {
            this.series[0].append(time, 0);
            this.series[1].append(time, 0);
            document.querySelector("div#mod_conninfo").setAttribute("class", "offline");
            return;
        } else {
            document.querySelector("div#mod_conninfo").setAttribute("class", "");
            const data = net && net.stats ? net.stats[window.mods.netstat.iface] : null;
            if (!data) {
                this.series[0].append(time, 0);
                this.series[1].append(time, 0);
                return;
            }

            let max0 = this.series[0].maxValue;
            let max1 = -this.series[1].minValue;
            if (max0 > max1) {
                this.series[1].minValue = -max0;
            } else if (max1 > max0) {
                this.series[0].maxValue = max1;
            }

            this.series[0].append(time, data.tx_sec/125000);
            this.series[1].append(time, -data.rx_sec/125000);

            const totalEl = this.total();
            const currentEl = this.current();
            if (totalEl) totalEl.innerText = `${this._pb(data.tx_bytes)} ${window.t("widget.out", "OUT")}, ${this._pb(data.rx_bytes)} ${window.t("widget.in", "IN")}`.toUpperCase();
            if (currentEl) currentEl.innerText = window.t("widget.up", "UP") + " " + parseFloat(data.tx_sec/125000).toFixed(2) + " " + window.t("widget.down", "DOWN") + " " + parseFloat(data.rx_sec/125000).toFixed(2);
        }
    }
    destroy() {
        if (this.unsubscribe) this.unsubscribe();
    }
}

module.exports = {
    Conninfo
};
