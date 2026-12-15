class HardwareInspector {
    constructor(parentId) {
        if (!parentId) throw "Missing parameters";

        // Create DOM
        this.parent = document.getElementById(parentId);
        this._element = document.createElement("div");
        this._element.setAttribute("id", "mod_hardwareInspector");
        this._element.innerHTML = `<div id="mod_hardwareInspector_inner">
            <div>
                <h1>${window.t("widget.manufacturer", "MANUFACTURER")}</h1>
                <h2 id="mod_hardwareInspector_manufacturer" >NONE</h2>
            </div>
            <div>
                <h1>${window.t("widget.model", "MODEL")}</h1>
                <h2 id="mod_hardwareInspector_model" >NONE</h2>
            </div>
            <div>
                <h1>${window.t("widget.chassis", "CHASSIS")}</h1>
                <h2 id="mod_hardwareInspector_chassis" >NONE</h2>
            </div>
        </div>`;

        this.parent.append(this._element);

        this.updateInfo();
        this.infoUpdater = setInterval(() => {
            this.updateInfo();
        }, window.edexPoll(20000));
    }
    updateInfo() {
        window.edex.system.info().then(info => {
            if (!info) return;
            const d = info.system || {};
            const e = info.chassis || {};
            const manufacturer = document.getElementById("mod_hardwareInspector_manufacturer");
            const model = document.getElementById("mod_hardwareInspector_model");
            const chassis = document.getElementById("mod_hardwareInspector_chassis");
            if (!manufacturer || !model || !chassis) return;
            manufacturer.innerText = this._trimDataString(d.manufacturer || "");
            model.innerText = this._trimDataString(d.model || "", d.manufacturer, e.type);
            chassis.innerText = e.type || "Unknown";
        }).catch(() => {});
    }
    _trimDataString(str, ...filters) {
        return String(str || "").trim().split(" ").filter(word => {
            if (typeof filters !== "object") return true;

            return !filters.includes(word);
        }).slice(0, 2).join(" ");
    }
    destroy() {
        clearInterval(this.infoUpdater);
    }
}

module.exports = {
    HardwareInspector
};
