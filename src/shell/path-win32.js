// Synchronous Windows path helpers for the Tauri adapter.
// Mirrors Node's `path.win32` (lib/path.js, MIT) for the subset exposed by
// window.edexShell.path: join, resolve, basename, dirname, extname, normalize,
// isAbsolute and sep. The renderer has no Node runtime, so resolve() uses a
// configurable current directory (defaults to C:\ and is set from
// paths.userData by the adapter).
(function (global) {
    "use strict";

    const CHAR_UPPERCASE_A = 65;
    const CHAR_UPPERCASE_Z = 90;
    const CHAR_LOWERCASE_A = 97;
    const CHAR_LOWERCASE_Z = 122;
    const CHAR_DOT = 46;
    const CHAR_FORWARD_SLASH = 47;
    const CHAR_BACKWARD_SLASH = 92;
    const CHAR_COLON = 58;

    let currentDirectory = "C:\\";

    function validateString(value, name) {
        if (typeof value !== "string") throw new TypeError(`The "${name}" argument must be of type string`);
    }

    function isPathSeparator(code) {
        return code === CHAR_FORWARD_SLASH || code === CHAR_BACKWARD_SLASH;
    }

    function isWindowsDeviceRoot(code) {
        return (code >= CHAR_UPPERCASE_A && code <= CHAR_UPPERCASE_Z) ||
            (code >= CHAR_LOWERCASE_A && code <= CHAR_LOWERCASE_Z);
    }

    function isWindowsReservedName(path, colonIndex) {
        if (colonIndex === -1) return false;
        const name = path.slice(0, colonIndex).toUpperCase();
        if (name === "CON" || name === "PRN" || name === "AUX" || name === "NUL") return true;
        if (name.length === 4 && (name.startsWith("COM") || name.startsWith("LPT"))) {
            const code = name.charCodeAt(3);
            return (code >= 49 && code <= 57) || code === 0x00B9 || code === 0x00B2 || code === 0x00B3;
        }
        return false;
    }

    function normalizeString(path, allowAboveRoot, separator) {
        let res = "";
        let lastSegmentLength = 0;
        let lastSlash = -1;
        let dots = 0;
        let code = 0;
        for (let i = 0; i <= path.length; ++i) {
            if (i < path.length) code = path.charCodeAt(i);
            else if (isPathSeparator(code)) break;
            else code = CHAR_FORWARD_SLASH;

            if (isPathSeparator(code)) {
                if (lastSlash === i - 1 || dots === 1) {
                    // NOOP
                } else if (dots === 2) {
                    if (res.length < 2 || lastSegmentLength !== 2 ||
                        res.charCodeAt(res.length - 1) !== CHAR_DOT ||
                        res.charCodeAt(res.length - 2) !== CHAR_DOT) {
                        if (res.length > 2) {
                            const lastSlashIndex = res.lastIndexOf(separator);
                            if (lastSlashIndex === -1) {
                                res = "";
                                lastSegmentLength = 0;
                            } else {
                                res = res.slice(0, lastSlashIndex);
                                lastSegmentLength = res.length - 1 - res.lastIndexOf(separator);
                            }
                            lastSlash = i;
                            dots = 0;
                            continue;
                        } else if (res.length !== 0) {
                            res = "";
                            lastSegmentLength = 0;
                            lastSlash = i;
                            dots = 0;
                            continue;
                        }
                    }
                    if (allowAboveRoot) {
                        res += res.length > 0 ? `${separator}..` : "..";
                        lastSegmentLength = 2;
                    }
                } else {
                    if (res.length > 0) res += `${separator}${path.slice(lastSlash + 1, i)}`;
                    else res = path.slice(lastSlash + 1, i);
                    lastSegmentLength = i - lastSlash - 1;
                }
                lastSlash = i;
                dots = 0;
            } else if (code === CHAR_DOT && dots !== -1) {
                ++dots;
            } else {
                dots = -1;
            }
        }
        return res;
    }

    function normalize(path) {
        validateString(path, "path");
        const len = path.length;
        if (len === 0) return ".";
        let rootEnd = 0;
        let device;
        let isAbsolute = false;
        const code = path.charCodeAt(0);

        if (len === 1) {
            return isPathSeparator(code) ? "\\" : path;
        }
        if (isPathSeparator(code)) {
            isAbsolute = true;
            if (isPathSeparator(path.charCodeAt(1))) {
                let j = 2;
                let last = j;
                while (j < len && !isPathSeparator(path.charCodeAt(j))) j++;
                if (j < len && j !== last) {
                    const firstPart = path.slice(last, j);
                    last = j;
                    while (j < len && isPathSeparator(path.charCodeAt(j))) j++;
                    if (j < len && j !== last) {
                        last = j;
                        while (j < len && !isPathSeparator(path.charCodeAt(j))) j++;
                        if (j === len || j !== last) {
                            if (firstPart === "." || firstPart === "?") {
                                device = `\\\\${firstPart}`;
                                rootEnd = 4;
                                const colonIndex = path.indexOf(":");
                                const possibleDevice = path.slice(4, colonIndex + 1);
                                if (isWindowsReservedName(possibleDevice, possibleDevice.length - 1)) {
                                    device = `\\\\?\\${possibleDevice}`;
                                    rootEnd = 4 + possibleDevice.length;
                                }
                            } else if (j === len) {
                                return `\\\\${firstPart}\\${path.slice(last)}\\`;
                            } else {
                                device = `\\\\${firstPart}\\${path.slice(last, j)}`;
                                rootEnd = j;
                            }
                        }
                    }
                }
            } else {
                rootEnd = 1;
            }
        } else {
            const colonIndex = path.indexOf(":");
            if (colonIndex > 0) {
                if (isWindowsDeviceRoot(code) && colonIndex === 1) {
                    device = path.slice(0, 2);
                    rootEnd = 2;
                    if (len > 2 && isPathSeparator(path.charCodeAt(2))) {
                        isAbsolute = true;
                        rootEnd = 3;
                    }
                } else if (isWindowsReservedName(path, colonIndex)) {
                    device = path.slice(0, colonIndex + 1);
                    rootEnd = colonIndex + 1;
                }
            }
        }

        let tail = rootEnd < len
            ? normalizeString(path.slice(rootEnd), !isAbsolute, "\\")
            : "";
        if (tail.length === 0 && !isAbsolute) tail = ".";
        if (tail.length > 0 && isPathSeparator(path.charCodeAt(len - 1))) tail += "\\";
        if (!isAbsolute && device === undefined && path.includes(":")) {
            if (tail.length >= 2 && isWindowsDeviceRoot(tail.charCodeAt(0)) && tail.charCodeAt(1) === CHAR_COLON) {
                return `.\\${tail}`;
            }
            let index = path.indexOf(":");
            do {
                if (index === len - 1 || isPathSeparator(path.charCodeAt(index + 1))) return `.\\${tail}`;
            } while ((index = path.indexOf(":", index + 1)) !== -1);
        }
        const colonIndex = path.indexOf(":");
        if (isWindowsReservedName(path, colonIndex)) {
            return `.\\${device || ""}${tail}`;
        }
        if (device === undefined) {
            return isAbsolute ? `\\${tail}` : tail;
        }
        return isAbsolute ? `${device}\\${tail}` : `${device}${tail}`;
    }

    function join(...args) {
        if (args.length === 0) return ".";
        const paths = [];
        for (const arg of args) {
            validateString(arg, "path");
            if (arg.length > 0) paths.push(arg);
        }
        if (paths.length === 0) return ".";

        const firstPart = paths[0];
        let joined = paths.join("\\");
        let needsReplace = true;
        let slashCount = 0;
        if (isPathSeparator(firstPart.charCodeAt(0))) {
            ++slashCount;
            const firstLen = firstPart.length;
            if (firstLen > 1 && isPathSeparator(firstPart.charCodeAt(1))) {
                ++slashCount;
                if (firstLen > 2) {
                    if (isPathSeparator(firstPart.charCodeAt(2))) ++slashCount;
                    else needsReplace = false;
                }
            }
        }
        if (needsReplace) {
            while (slashCount < joined.length && isPathSeparator(joined.charCodeAt(slashCount))) slashCount++;
            if (slashCount >= 2) joined = `\\${joined.slice(slashCount)}`;
        }

        const parts = [];
        let part = "";
        for (let i = 0; i < joined.length; i++) {
            if (joined[i] === "\\") {
                if (part) parts.push(part);
                part = "";
                while (i + 1 < joined.length && joined[i + 1] === "\\") i++;
            } else {
                part += joined[i];
            }
        }
        if (part) parts.push(part);
        if (parts.some(value => {
            const colonIndex = value.indexOf(":");
            return colonIndex !== -1 && isWindowsReservedName(value, colonIndex);
        })) {
            let result = "";
            for (let i = 0; i < joined.length; i++) result += joined[i] === "/" ? "\\" : joined[i];
            return result;
        }
        return normalize(joined);
    }

    function resolve(...args) {
        let resolvedDevice = "";
        let resolvedTail = "";
        let resolvedAbsolute = false;

        for (let i = args.length - 1; i >= -1; i--) {
            let path;
            if (i >= 0) {
                path = args[i];
                validateString(path, `paths[${i}]`);
                if (path.length === 0) continue;
            } else if (resolvedDevice.length === 0) {
                path = currentDirectory;
                if (args.length === 0 || (args.length === 1 && (args[0] === "" || args[0] === "."))) {
                    return path;
                }
            } else {
                path = currentDirectory;
                if (path.slice(0, 2).toLowerCase() !== resolvedDevice.toLowerCase() && path.charCodeAt(2) === CHAR_BACKWARD_SLASH) {
                    path = `${resolvedDevice}\\`;
                }
            }

            const len = path.length;
            let rootEnd = 0;
            let device = "";
            let isAbsolute = false;
            const code = path.charCodeAt(0);
            if (len === 1) {
                if (isPathSeparator(code)) {
                    rootEnd = 1;
                    isAbsolute = true;
                }
            } else if (isPathSeparator(code)) {
                isAbsolute = true;
                if (isPathSeparator(path.charCodeAt(1))) {
                    let j = 2;
                    let last = j;
                    while (j < len && !isPathSeparator(path.charCodeAt(j))) j++;
                    if (j < len && j !== last) {
                        const firstPart = path.slice(last, j);
                        last = j;
                        while (j < len && isPathSeparator(path.charCodeAt(j))) j++;
                        if (j < len && j !== last) {
                            last = j;
                            while (j < len && !isPathSeparator(path.charCodeAt(j))) j++;
                            if (j === len || j !== last) {
                                if (firstPart !== "." && firstPart !== "?") {
                                    device = `\\\\${firstPart}\\${path.slice(last, j)}`;
                                    rootEnd = j;
                                } else {
                                    device = `\\\\${firstPart}`;
                                    rootEnd = 4;
                                }
                            }
                        }
                    }
                } else {
                    rootEnd = 1;
                }
            } else if (isWindowsDeviceRoot(code) && path.charCodeAt(1) === CHAR_COLON) {
                device = path.slice(0, 2);
                rootEnd = 2;
                if (len > 2 && isPathSeparator(path.charCodeAt(2))) {
                    isAbsolute = true;
                    rootEnd = 3;
                }
            }

            if (device.length > 0) {
                if (resolvedDevice.length > 0) {
                    if (device.toLowerCase() !== resolvedDevice.toLowerCase()) continue;
                } else {
                    resolvedDevice = device;
                }
            }
            if (resolvedAbsolute) {
                if (resolvedDevice.length > 0) break;
            } else {
                resolvedTail = `${path.slice(rootEnd)}\\${resolvedTail}`;
                resolvedAbsolute = isAbsolute;
                if (isAbsolute && resolvedDevice.length > 0) break;
            }
        }

        resolvedTail = normalizeString(resolvedTail, !resolvedAbsolute, "\\");
        return resolvedAbsolute
            ? `${resolvedDevice}\\${resolvedTail}`
            : `${resolvedDevice}${resolvedTail}` || ".";
    }

    function basename(path, suffix) {
        if (suffix !== undefined) validateString(suffix, "suffix");
        validateString(path, "path");
        let start = 0;
        let end = -1;
        let matchedSlash = true;

        if (path.length >= 2 && isWindowsDeviceRoot(path.charCodeAt(0)) && path.charCodeAt(1) === CHAR_COLON) {
            start = 2;
        }
        if (suffix !== undefined && suffix.length > 0 && suffix.length <= path.length) {
            if (suffix === path) return "";
            let extIdx = suffix.length - 1;
            let firstNonSlashEnd = -1;
            for (let i = path.length - 1; i >= start; --i) {
                const code = path.charCodeAt(i);
                if (isPathSeparator(code)) {
                    if (!matchedSlash) {
                        start = i + 1;
                        break;
                    }
                } else {
                    if (firstNonSlashEnd === -1) {
                        matchedSlash = false;
                        firstNonSlashEnd = i + 1;
                    }
                    if (extIdx >= 0) {
                        if (code === suffix.charCodeAt(extIdx)) {
                            if (--extIdx === -1) end = i;
                        } else {
                            extIdx = -1;
                            end = firstNonSlashEnd;
                        }
                    }
                }
            }
            if (start === end) end = firstNonSlashEnd;
            else if (end === -1) end = path.length;
            return path.slice(start, end);
        }
        for (let i = path.length - 1; i >= start; --i) {
            if (isPathSeparator(path.charCodeAt(i))) {
                if (!matchedSlash) {
                    start = i + 1;
                    break;
                }
            } else if (end === -1) {
                matchedSlash = false;
                end = i + 1;
            }
        }
        if (end === -1) return "";
        return path.slice(start, end);
    }

    function dirname(path) {
        validateString(path, "path");
        const len = path.length;
        if (len === 0) return ".";
        let rootEnd = -1;
        let offset = 0;
        const code = path.charCodeAt(0);

        if (len === 1) return isPathSeparator(code) ? path : ".";
        if (isPathSeparator(code)) {
            rootEnd = offset = 1;
            if (isPathSeparator(path.charCodeAt(1))) {
                let j = 2;
                let last = j;
                while (j < len && !isPathSeparator(path.charCodeAt(j))) j++;
                if (j < len && j !== last) {
                    last = j;
                    while (j < len && isPathSeparator(path.charCodeAt(j))) j++;
                    if (j < len && j !== last) {
                        last = j;
                        while (j < len && !isPathSeparator(path.charCodeAt(j))) j++;
                        if (j === len) return path;
                        if (j !== last) {
                            rootEnd = offset = j + 1;
                        }
                    }
                }
            }
        } else if (isWindowsDeviceRoot(code) && path.charCodeAt(1) === CHAR_COLON) {
            rootEnd = len > 2 && isPathSeparator(path.charCodeAt(2)) ? 3 : 2;
            offset = rootEnd;
        }

        let end = -1;
        let matchedSlash = true;
        for (let i = len - 1; i >= offset; --i) {
            if (isPathSeparator(path.charCodeAt(i))) {
                if (!matchedSlash) {
                    end = i;
                    break;
                }
            } else {
                matchedSlash = false;
            }
        }
        if (end === -1) {
            if (rootEnd === -1) return ".";
            end = rootEnd;
        }
        return path.slice(0, end);
    }

    function extname(path) {
        validateString(path, "path");
        let start = 0;
        let startDot = -1;
        let startPart = 0;
        let end = -1;
        let matchedSlash = true;
        let preDotState = 0;
        if (path.length >= 2 && path.charCodeAt(1) === CHAR_COLON && isWindowsDeviceRoot(path.charCodeAt(0))) {
            start = startPart = 2;
        }
        for (let i = path.length - 1; i >= start; --i) {
            const code = path.charCodeAt(i);
            if (isPathSeparator(code)) {
                if (!matchedSlash) {
                    startPart = i + 1;
                    break;
                }
                continue;
            }
            if (end === -1) {
                matchedSlash = false;
                end = i + 1;
            }
            if (code === CHAR_DOT) {
                if (startDot === -1) startDot = i;
                else if (preDotState !== 1) preDotState = 1;
            } else if (startDot !== -1) {
                preDotState = -1;
            }
        }
        if (startDot === -1 || end === -1 || preDotState === 0 ||
            (preDotState === 1 && startDot === end - 1 && startDot === startPart + 1)) {
            return "";
        }
        return path.slice(startDot, end);
    }

    function isAbsolute(path) {
        validateString(path, "path");
        const len = path.length;
        if (len === 0) return false;
        const code = path.charCodeAt(0);
        return isPathSeparator(code) ||
            (len > 2 && isWindowsDeviceRoot(code) && path.charCodeAt(1) === CHAR_COLON && isPathSeparator(path.charCodeAt(2)));
    }

    global.edexPathWin32 = {
        join,
        resolve,
        basename,
        dirname,
        extname,
        normalize,
        isAbsolute,
        sep: "\\",
        setCwd(directory) {
            if (typeof directory === "string" && directory.length > 0) currentDirectory = normalize(directory);
        }
    };
})(typeof window !== "undefined" ? window : globalThis);
