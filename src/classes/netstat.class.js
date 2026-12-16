class Netstat {
    constructor(parentId) {
        if (!parentId) throw "Missing parameters";

        // Create DOM
        this.parent = document.getElementById(parentId);
        this.parent.innerHTML += `<div id="mod_netstat">
            <div id="mod_netstat_inner">
                <h1>${window.t("widget.networkStatus", "NETWORK STATUS")}<i id="mod_netstat_iname"></i></h1>
                <div id="mod_netstat_innercontainer">
                    <div>
                        <h1>${window.t("widget.state", "STATE")}</h1>
                        <h2>${window.t("widget.unknown", "UNKNOWN")}</h2>
                    </div>
                    <div>
                        <h1>IPv4</h1>
                        <h2>--.--.--.--</h2>
                    </div>
                    <div>
                        <h1>PING</h1>
                        <h2>--ms</h2>
                    </div>
                </div>
            </div>
        </div>`;

        this.offline = false;
        this.lastconn = {finished: true};
        this.iface = null;
        this.failedAttempts = {};
        this.runsBeforeGeoIPUpdate = 0;
        this._lastPingAt = 0;
        this._pinging = false;

        // Interfaces come from the pushed `net` telemetry topic; the connectivity
        // probe (external IP + TCP ping) is throttled to the historical cadence.
        this.unsubscribe = window.edex.telemetry.subscribe(["net"], snapshot => {
            if (snapshot.net) this.updateInfo(snapshot.net);
        });
    }

    async updateInfo(net) {
        const data = (net && net.interfaces) || [];
        if (data.length === 0) return;

        let offline = false;

        let n = data[0];
        let netID = 0;

        if (typeof window.settings.iface === "string" && window.settings.iface) {
            while (n.iface !== window.settings.iface) {
                netID++;
                if (data[netID]) {
                    n = data[netID];
                } else {
                    // No detected interface has the custom iface name, fallback to automatic detection on next loop
                    window.settings.iface = false;
                    return false;
                }
            }
        } else {
            // Find the first external, IPv4 connected networkInterface that has a MAC address set
            while (n.operstate !== "up" || n.internal === true || n.ip4 === "" || n.mac === "") {
                netID++;
                if (data[netID]) {
                    n = data[netID];
                } else {
                    // No external connection!
                    this.iface = null;
                    this.offline = true;
                    try {
                        document.getElementById("mod_netstat_iname").innerText = window.t("widget.offlineInterface", "Interface: (offline)");
                        document.querySelector("#mod_netstat_innercontainer > div:first-child > h2").innerHTML = window.t("widget.offline", "OFFLINE");
                        document.querySelector("#mod_netstat_innercontainer > div:nth-child(2) > h2").innerHTML = "--.--.--.--";
                        document.querySelector("#mod_netstat_innercontainer > div:nth-child(3) > h2").innerHTML = "--ms";
                    } catch (e) {}
                    return false;
                }
            }
        }

        if (n.ip4 !== this.internalIPv4) this.runsBeforeGeoIPUpdate = 0;

        this.iface = n.iface;
        this.internalIPv4 = n.ip4;
        try {
            document.getElementById("mod_netstat_iname").innerText = (label => label ? `${label}: ${n.iface}` : n.iface)(window.t("widget.interface", "Interface"));
        } catch (e) {}

        if (n.ip4 === "127.0.0.1") {
            offline = true;
            this.offline = true;
            return;
        }

        const now = Date.now();
        if (this._pinging || now - this._lastPingAt < window.edexPoll(2000)) {
            // Refresh the status line only while waiting for the next probe.
            return;
        }
        this._pinging = true;
        this._lastPingAt = now;

        try {
            if (window.settings.externalIPLookup === true && this.runsBeforeGeoIPUpdate === 0 && this.lastconn.finished) {
                this.lastconn = { finished: false };
                window.edex.netstat.externalIP(n.ip4).then(ip => {
                    if (!ip) return;
                    // GeoIP lookups are disabled in 3.0; geo stays null for plugins/globe consumers.
                    this.ipinfo = { ip, geo: null };
                    const ipNode = document.querySelector("#mod_netstat_innercontainer > div:nth-child(2) > h2");
                    if (ipNode) ipNode.innerHTML = window._escapeHtml(ip);
                    this.runsBeforeGeoIPUpdate = 10;
                }).catch(e => {
                    window.edex.log.send("note", "NetStat: Error fetching external IP");
                    window.edex.log.send("debug", `Error: ${e}`);
                }).finally(() => {
                    this.lastconn.finished = true;
                });
            } else if (this.runsBeforeGeoIPUpdate !== 0) {
                this.runsBeforeGeoIPUpdate = this.runsBeforeGeoIPUpdate - 1;
            }

            let p = await window.edex.netstat.ping(window.settings.pingAddr || "1.1.1.1", 80, n.ip4);
            if (p === null) offline = true;

            this.offline = offline;
            try {
                if (offline) {
                    document.querySelector("#mod_netstat_innercontainer > div:first-child > h2").innerHTML = window.t("widget.offline", "OFFLINE");
                    document.querySelector("#mod_netstat_innercontainer > div:nth-child(2) > h2").innerHTML = "--.--.--.--";
                    document.querySelector("#mod_netstat_innercontainer > div:nth-child(3) > h2").innerHTML = "--ms";
                } else {
                    document.querySelector("#mod_netstat_innercontainer > div:first-child > h2").innerHTML = window.t("widget.online", "ONLINE");
                    document.querySelector("#mod_netstat_innercontainer > div:nth-child(3) > h2").innerHTML = Math.round(p)+"ms";
                }
            } catch (e) {}
        } finally {
            this._pinging = false;
        }
    }

    destroy() {
        if (this.unsubscribe) this.unsubscribe();
    }
}

module.exports = {
    Netstat
};
