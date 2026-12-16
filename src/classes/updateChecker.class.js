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
            if (typeof current !== "string" || typeof latest !== "string" || !/^v[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/.test(latest)) {
                window.edex.log.send("note", "UpdateChecker: Ignoring invalid release metadata.");
                return;
            }

            if (latest.slice(1) === current) {
                window.edex.log.send("info", "UpdateChecker: Running latest version.");
            } else if (Number(latest.slice(1).replace(/\./g, "")) < Number(current.replace("-pre", "").replace(/\./g, ""))) {
                window.edex.log.send("info", "UpdateChecker: Running an unreleased, development version.");
            } else {
                new Modal({
                    type: "info",
                    title: window.t("update.title", "New version available"),
                    // `latest` is restricted to [0-9A-Za-z.+-] by the regex above;
                    // no external URL/markup is interpolated into HTML.
                    message: window.t("update.message", "eDEX-Nova {latest} is available. Download it from the official GitHub releases page.", { latest })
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
