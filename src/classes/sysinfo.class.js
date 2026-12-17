class Sysinfo {
    constructor(parentId) {
        if (!parentId) throw "Missing parameters";

        // See #255
        let os;
        switch (window.edex.app.platform) {
            case "darwin":
                os = "macOS";
                break;
            case "win32":
                os = "win";
                break;
            default:
                os = window.edex.app.platform;
        }

        // Create DOM
        this.parent = document.getElementById(parentId);
        this.parent.innerHTML += `<div id="mod_sysinfo">
            <div>
                <h1>1970</h1>
                <h2>JAN 1</h2>
            </div>
            <div>
                <h1>${window.t("widget.uptime", "UPTIME")}</h1>
                <h2>0:0:0</h2>
            </div>
            <div>
                <h1>${window.t("widget.type", "TYPE")}</h1>
                <h2>${os}</h2>
            </div>
            <div>
                <h1>${window.t("widget.power", "POWER")}</h1>
                <h2>—</h2>
            </div>
        </div>`;

        this.updateDate();
        this.updateUptime();
        this.uptimeUpdater = setInterval(() => {
            this.updateUptime();
        }, 60000);
        // Battery state is pushed by the `battery` telemetry topic.
        this.unsubscribe = window.edex.telemetry.subscribe(["battery"], snapshot => {
            if (snapshot.battery) this.updateBattery(snapshot.battery);
        });
    }
    updateDate() {
        let time = new Date();

        document.querySelector("#mod_sysinfo > div:first-child > h1").innerHTML = time.getFullYear();

        const locale = (window.i18n && window.i18n.language === "ru") ? "ru-RU" : "en-US";
        let month = time.toLocaleDateString(locale, { month: "short" }).replace(/\./g, "").toUpperCase();
        document.querySelector("#mod_sysinfo > div:first-child > h2").innerHTML = month+" "+time.getDate();

        let timeToNewDay = ((23 - time.getHours()) * 3600000) + ((59 - time.getMinutes()) * 60000);
        setTimeout(() => {
            this.updateDate();
        }, timeToNewDay);
    }
    updateUptime() {
        let uptime = {
            raw: Math.floor(window.edex.app.uptime()),
            days: 0,
            hours: 0,
            minutes: 0
        };

        uptime.days = Math.floor(uptime.raw/86400);
        uptime.raw -= uptime.days*86400;
        uptime.hours = Math.floor(uptime.raw/3600);
        uptime.raw -= uptime.hours*3600;
        uptime.minutes = Math.floor(uptime.raw/60);

        if (uptime.hours.toString().length !== 2) uptime.hours = "0"+uptime.hours;
        if (uptime.minutes.toString().length !== 2) uptime.minutes = "0"+uptime.minutes;

        document.querySelector("#mod_sysinfo > div:nth-child(2) > h2").innerHTML = uptime.days + '<span style="opacity:0.5;">' + window.t("widget.daysShort", "d") + '</span>' + uptime.hours + '<span style="opacity:0.5;">:</span>' + uptime.minutes;
    }
    updateBattery(bat) {
        let indicator = document.querySelector("#mod_sysinfo > div:last-child > h2");
        if (bat.hasBattery === false && bat.acConnected === true) {
            indicator.textContent = window.t("widget.on", "ON");
        } else if (bat.isCharging === true) {
            indicator.textContent = window.t("widget.charge", "CHARGE");
        } else if (bat.acConnected === true) {
            indicator.textContent = window.t("widget.wired", "WIRED");
        } else {
            indicator.textContent = Number.isFinite(bat.percent) ? bat.percent + "%" : "—";
        }
    }
    destroy() {
        clearInterval(this.uptimeUpdater);
        if (this.unsubscribe) this.unsubscribe();
    }
}

module.exports = {
    Sysinfo
};
