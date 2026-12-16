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

            const order = UpdateChecker.compareVersions(latest.slice(1), current);
            if (order === null) {
                window.edex.log.send("note", "UpdateChecker: Unsupported version format.");
                return;
            }
            if (order === 0) {
                window.edex.log.send("info", "UpdateChecker: Running latest version.");
            } else if (order < 0) {
                window.edex.log.send("info", "UpdateChecker: Running an unreleased, development version.");
            } else {
                new Modal({
                    type: "info",
                    title: window.t("update.title", "New version available"),
                    // `latest` is restricted to [0-9A-Za-z.-] by the regex above;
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

    // Compare the three numeric fields separately, then the prerelease identifiers.
    // The existing release tag validation above still applies to all notifications.
    static compareVersions(left, right) {
        const version = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
        const a = version.exec(left);
        const b = version.exec(right);
        if (!a || !b) return null;
        for (let i = 1; i <= 3; i++) {
            const x = BigInt(a[i]);
            const y = BigInt(b[i]);
            if (x !== y) return x < y ? -1 : 1;
        }
        if (a[4] === b[4]) return 0;
        if (!a[4] || !b[4]) return a[4] ? -1 : 1;
        const preA = a[4].split(".");
        const preB = b[4].split(".");
        for (let i = 0; i < Math.min(preA.length, preB.length); i++) {
            const x = preA[i];
            const y = preB[i];
            if (x === y) continue;
            const nx = /^\d+$/.test(x);
            const ny = /^\d+$/.test(y);
            if (nx !== ny) return nx ? -1 : 1;
            if (!nx) return x < y ? -1 : 1;
            if (BigInt(x) !== BigInt(y)) return BigInt(x) < BigInt(y) ? -1 : 1;
        }
        return Math.sign(preA.length - preB.length);
    }
}

module.exports = {
    UpdateChecker
};
