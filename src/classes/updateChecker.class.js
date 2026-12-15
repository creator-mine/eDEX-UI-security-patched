class UpdateChecker {
    constructor() {
        window.edex.update.check().then(result => {
            if (!result || result.error) {
                if (result && result.error === "no-releases") {
                    window.edex.log.send("info", "UpdateChecker: No releases published yet.");
                } else {
                    window.edex.log.send("note", "UpdateChecker: Could not fetch latest release from GitHub's API.");
                    if (result && result.error) {
                        window.edex.log.send("debug", `Error: ${result.error}`);
                    }
                }
                return;
            }

            const current = result.current;
            const latest = result.latest;

            if (latest.slice(1) === current) {
                window.edex.log.send("info", "UpdateChecker: Running latest version.");
            } else if (Number(latest.slice(1).replace(/\./g, "")) < Number(current.replace("-pre", "").replace(/\./g, ""))) {
                window.edex.log.send("info", "UpdateChecker: Running an unreleased, development version.");
            } else {
                new Modal({
                    type: "info",
                    title: window.t("update.title", "New version available"),
                    message: window.t("update.message", "eDEX-Nova <strong>{latest}</strong> is now available.<br/>Head over to <a href=\"#\" onclick=\"window.edex.shell.openExternal('{url}')\">github.com</a> to download the latest version.", { latest, url: result.url })
                });
                window.edex.log.send("info", `UpdateChecker: New version ${latest} available.`);
            }
        }).catch(e => {
            window.edex.log.send("note", "UpdateChecker: Could not fetch latest release from GitHub's API.");
            window.edex.log.send("debug", `Error: ${e}`);
        });
    }
}

module.exports = {
    UpdateChecker
};
