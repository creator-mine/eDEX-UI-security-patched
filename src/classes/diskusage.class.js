class DiskUsage {
    constructor(parentId) {
        if (!parentId) throw "Missing parameters";

        this.parent = document.getElementById(parentId);
        this.parent.innerHTML += `<div id="mod_diskusage">
            <h1>${window.t("widget.disks", "DISKS")}<i id="mod_diskusage_io"></i></h1>
            <div id="mod_diskusage_list"></div>
        </div>`;

        this.update();
        this.updater = setInterval(() => this.update(), window.edexPoll(5000));
    }

    async update() {
        try {
            const [fsSize, fsStats] = await Promise.all([
                window.si.fsSize(),
                window.si.fsStats().catch(() => null)
            ]);

            const list = document.getElementById("mod_diskusage_list");
            if (!fsSize || fsSize.length === 0) {
                list.innerHTML = `<small>${window.t("widget.noDisks", "No disks detected")}</small>`;
                return;
            }

            list.innerHTML = fsSize
                .filter(fs => fs.size > 0)
                .map(fs => {
                    const used = fs.use == null ? Math.round((100 * fs.used) / fs.size) : fs.use;
                    return `<div class="disk-row">
                        <div class="disk-head"><span>${window._escapeHtml(fs.mount || fs.fs)}</span><b>${Math.round(used)}%</b></div>
                        <progress max="100" value="${Math.round(used)}"></progress>
                        <small>${window.prettyBytes(fs.used)} / ${window.prettyBytes(fs.size)}</small>
                    </div>`;
                })
                .join("");

            const io = document.getElementById("mod_diskusage_io");
            if (io) {
                if (fsStats && (fsStats.rx_sec != null || fsStats.wx_sec != null)) {
                    io.innerText = ` · R ${window.prettyBytes(fsStats.rx_sec || 0)}/s W ${window.prettyBytes(fsStats.wx_sec || 0)}/s`;
                } else {
                    io.innerText = "";
                }
            }
        } catch (error) {
            console.warn("Disk widget error", error);
        }
    }

    destroy() {
        clearInterval(this.updater);
    }
}

module.exports = {
    DiskUsage
};
