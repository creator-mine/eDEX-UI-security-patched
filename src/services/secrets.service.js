// Encrypted secret storage for plugins (API keys etc.) using Electron safeStorage.

const { safeStorage } = require("electron");
const fs = require("fs/promises");
const path = require("path");

function validPart(value) {
    return typeof value === "string" && /^[a-z0-9._-]+$/i.test(value);
}

function register({ ipcMain, userData }) {
    const file = path.join(userData, "secrets.json");

    async function read() {
        try {
            return JSON.parse(await fs.readFile(file, "utf-8"));
        } catch (error) {
            return {};
        }
    }

    async function write(data) {
        await fs.writeFile(file, JSON.stringify(data, null, 4), "utf-8");
    }

    ipcMain.handle("edex:secrets:set", async (event, scope, key, value) => {
        if (!validPart(scope) || !validPart(key)) throw new Error("Invalid secret name");
        if (!safeStorage.isEncryptionAvailable()) throw new Error("Encryption is not available on this system");

        const all = await read();
        all[`${scope}:${key}`] = safeStorage.encryptString(String(value)).toString("base64");
        await write(all);
        return true;
    });

    ipcMain.handle("edex:secrets:get", async (event, scope, key) => {
        if (!validPart(scope) || !validPart(key)) throw new Error("Invalid secret name");

        const all = await read();
        const encrypted = all[`${scope}:${key}`];
        if (!encrypted) return null;

        try {
            return safeStorage.decryptString(Buffer.from(encrypted, "base64"));
        } catch (error) {
            return null;
        }
    });

    ipcMain.handle("edex:secrets:delete", async (event, scope, key) => {
        if (!validPart(scope) || !validPart(key)) throw new Error("Invalid secret name");

        const all = await read();
        delete all[`${scope}:${key}`];
        await write(all);
        return true;
    });
}

module.exports = { register };
