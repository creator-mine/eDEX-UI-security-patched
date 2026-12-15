// xterm.js terminal client. The PTY lives in the Rust daemon (edexd):
// `window.edex.terminal.create()` returns a session id + authenticated WebSocket URL.
// Binary frames carry raw PTY output/input; text frames carry JSON control messages
// (`cwd` / `exit` from the daemon, `\0`-prefixed `resize` from the renderer).
class Terminal {
    constructor(opts) {
        if (opts.role !== "client") throw "Unknown purpose";
        if (!opts.parentId) throw "Missing options";

        this.xTerm = window.Terminal;
        const FitAddon = window.FitAddon.FitAddon;
        const LigaturesAddon = window.LigaturesAddon.LigaturesAddon;
        const WebglAddon = window.WebglAddon.WebglAddon;

        this.sessionId = opts.session && opts.session.id ? opts.session.id : null;
        this.port = this.sessionId;
        this.containerId = opts.parentId;
        this.cwd = "";
        this.oncwdchange = () => {};
        this._exited = false;
        this._pendingInput = "";
        this._control = obj => {
            if (this.socket && this.socket.readyState === WebSocket.OPEN) {
                this.socket.send("\u0000" + JSON.stringify(obj));
            }
        };
        this._sendSizeToServer = () => {
            this._control({ type: "resize", cols: this.term.cols, rows: this.term.rows });
        };

        // Support for custom color filters on the terminal - see #483
        let doCustomFilter = (window.isTermFilterValidated) ? true : false;

        // Parse & validate color filter
        if (window.isTermFilterValidated !== true && typeof window.theme.terminal.colorFilter === "object" && window.theme.terminal.colorFilter.length > 0) {
            doCustomFilter = window.theme.terminal.colorFilter.every((step, i, a) => {
                let func = step.slice(0, step.indexOf("("));

                switch(func) {
                    case "negate":
                    case "grayscale":
                        a[i] = {
                            func,
                            arg: []
                        };
                        return true;
                    case "lighten":
                    case "darken":
                    case "saturate":
                    case "desaturate":
                    case "whiten":
                    case "blacken":
                    case "fade":
                    case "opaquer":
                    case "rotate":
                    case "mix":
                        break;
                    default:
                        return false;
                }

                let arg = step.slice(step.indexOf("(")+1, step.indexOf(")"));

                if (typeof Number(arg) === "number") {
                    a[i] = {
                        func,
                        arg: [Number(arg)]
                    };
                    window.isTermFilterValidated = true;
                    return true;
                }

                return false;
            });
        }

        let color = window.color;
        let colorify;
        if (doCustomFilter) {
            colorify = (base, target) => {
                let newColor = color(base);
                target = color(target);

                for (let i = 0; i < window.theme.terminal.colorFilter.length; i++) {
                    if (window.theme.terminal.colorFilter[i].func === "mix") {
                        newColor = newColor[window.theme.terminal.colorFilter[i].func](target, ...window.theme.terminal.colorFilter[i].arg);
                    } else {
                        newColor = newColor[window.theme.terminal.colorFilter[i].func](...window.theme.terminal.colorFilter[i].arg);
                    }
                }

                return newColor.hex();
            };
        } else {
            colorify = (base, target) => {
                return color(base).grayscale().mix(color(target), 0.3).hex();
            };
        }

        let themeColor = `rgb(${window.theme.r}, ${window.theme.g}, ${window.theme.b})`;

        this.term = new this.xTerm({
            cols: 80,
            rows: 24,
            allowProposedApi: true,
            cursorBlink: window.theme.terminal.cursorBlink || true,
            cursorStyle: window.theme.terminal.cursorStyle || "block",
            allowTransparency: window.theme.terminal.allowTransparency || false,
            fontFamily: window.theme.terminal.fontFamily || "Fira Mono",
            fontSize: window.theme.terminal.fontSize || window.settings.termFontSize || 15,
            fontWeight: window.theme.terminal.fontWeight || "normal",
            fontWeightBold: window.theme.terminal.fontWeightBold || "bold",
            letterSpacing: window.theme.terminal.letterSpacing || 0,
            lineHeight: window.theme.terminal.lineHeight || 1,
            scrollback: 1500,
            bellStyle: "none",
            theme: {
                foreground: window.theme.terminal.foreground,
                background: window.theme.terminal.background,
                cursor: window.theme.terminal.cursor,
                cursorAccent: window.theme.terminal.cursorAccent,
                selection: window.theme.terminal.selection,
                black: window.theme.colors.black || colorify("#2e3436", themeColor),
                red: window.theme.colors.red || colorify("#cc0000", themeColor),
                green: window.theme.colors.green || colorify("#4e9a06", themeColor),
                yellow: window.theme.colors.yellow || colorify("#c4a000", themeColor),
                blue: window.theme.colors.blue || colorify("#3465a4", themeColor),
                magenta: window.theme.colors.magenta || colorify("#75507b", themeColor),
                cyan: window.theme.colors.cyan || colorify("#06989a", themeColor),
                white: window.theme.colors.white || colorify("#d3d7cf", themeColor),
                brightBlack: window.theme.colors.brightBlack || colorify("#555753", themeColor),
                brightRed: window.theme.colors.brightRed || colorify("#ef2929", themeColor),
                brightGreen: window.theme.colors.brightGreen || colorify("#8ae234", themeColor),
                brightYellow: window.theme.colors.brightYellow || colorify("#fce94f", themeColor),
                brightBlue: window.theme.colors.brightBlue || colorify("#729fcf", themeColor),
                brightMagenta: window.theme.colors.brightMagenta || colorify("#ad7fa8", themeColor),
                brightCyan: window.theme.colors.brightCyan || colorify("#34e2e2", themeColor),
                brightWhite: window.theme.colors.brightWhite || colorify("#eeeeec", themeColor)
            }
        });
        let fitAddon = new FitAddon();
        this.term.loadAddon(fitAddon);
        this.term.open(document.getElementById(opts.parentId));
        // WebGL is the fast path in WebView2; on machines/drivers without WebGL
        // xterm's built-in DOM renderer stays active and the terminal still works.
        try {
            this.term.loadAddon(new WebglAddon());
        } catch (error) {
            console.warn("[terminal] WebGL renderer unavailable, falling back to DOM renderer", error);
        }
        try {
            this.term.loadAddon(new LigaturesAddon());
        } catch (error) {
            console.warn("[terminal] ligatures addon unavailable", error);
        }
        this.term.attachCustomKeyEventHandler(e => {
            window.keyboard.keydownHandler(e);
            return true;
        });
        // Prevent soft-keyboard on touch devices #733
        document.querySelectorAll(".xterm-helper-textarea").forEach(textarea => textarea.setAttribute("readonly", "readonly"));
        this.term.focus();

        // Forward keyboard input to the PTY (binary/text frames without the control prefix).
        this.term.onData(data => {
            if (this.socket && this.socket.readyState === WebSocket.OPEN) this.socket.send(data);
            else this._pendingInput += data;
        });

        this.resendCWD = () => {
            this.oncwdchange(this.cwd || null);
        };
        this.lastSoundFX = 0;
        this.lastRefit = Date.now();

        let parent = document.getElementById(opts.parentId);
        parent.addEventListener("wheel", e => {
            this.term.scrollLines(Math.round(e.deltaY / 10));
        });
        this._lastTouchY = null;
        parent.addEventListener("touchstart", e => {
            this._lastTouchY = e.targetTouches[0].screenY;
        });
        parent.addEventListener("touchmove", e => {
            if (this._lastTouchY) {
                let y = e.changedTouches[0].screenY;
                let deltaY = y - this._lastTouchY;
                this._lastTouchY = y;
                this.term.scrollLines(-Math.round(deltaY / 10));
            }
        });
        parent.addEventListener("touchend", e => {
            this._lastTouch = null;
        });
        parent.addEventListener("touchcancel", e => {
            this._lastTouch = null;
        });

        const helperTextarea = document.querySelector(".xterm-helper-textarea");
        if (helperTextarea) {
            helperTextarea.addEventListener("keydown", e => {
                if (e.key === "F11" && window.settings.allowWindowed) {
                    e.preventDefault();
                    window.toggleFullScreen();
                }
            });
        }

        this.fit = () => {
            this.lastRefit = Date.now();
            let { cols, rows } = fitAddon.proposeDimensions();
            if (!cols || !rows) return;

            // Apply custom fixes based on screen ratio, see #302
            let w = screen.width;
            let h = screen.height;
            let x = 1;
            let y = 0;

            function gcd(a, b) {
                return (b == 0) ? a : gcd(b, a % b);
            }
            let d = gcd(w, h);

            if (d === 100) { y = 1; x = 3; }
            if (d === 256) x = 2;

            if (window.settings.termFontSize < 15) y = y - 1;

            cols = cols + x;
            rows = rows + y;

            if (this.term.cols !== cols || this.term.rows !== rows) {
                this.resize(cols, rows);
            }
        };

        this.resize = (cols, rows) => {
            this.term.resize(cols, rows);
            this._sendSizeToServer();
        };

        this.write = cmd => {
            if (this.socket && this.socket.readyState === WebSocket.OPEN) this.socket.send(cmd);
            else this._pendingInput += cmd;
        };

        this.writelr = cmd => {
            this.write(cmd + "\r");
        };

        this.clipboard = {
            copy: () => {
                if (!this.term.hasSelection()) return false;
                const selection = this.term.getSelection();
                let copied = false;
                try {
                    copied = document.execCommand("copy");
                } catch (error) {
                    copied = false;
                }
                // Global shortcuts trigger copy without DOM user activation, where
                // execCommand("copy") can be refused (notably in WebView2). Fall back
                // to the shell clipboard command in that case.
                if (!copied && selection && window.edex && window.edex.clipboard && typeof window.edex.clipboard.writeText === "function") {
                    Promise.resolve(window.edex.clipboard.writeText(selection)).catch(() => {});
                }
                this.term.clearSelection();
                this.clipboard.didCopy = true;
            },
            paste: () => {
                Promise.resolve(window.edex.clipboard.readText()).then(text => {
                    this.write(text === undefined || text === null ? "" : String(text));
                    this.clipboard.didCopy = false;
                }).catch(() => {
                    this.clipboard.didCopy = false;
                });
            },
            didCopy: false
        };

        this._connect(opts.session, opts.primary === true);
    }

    async _connect(session, primary) {
        let spec = session;
        if (!spec) {
            spec = await window.edex.terminal.create({
                cols: this.term.cols || 80,
                rows: this.term.rows || 24,
                primary
            }).catch(error => {
                console.warn("Terminal: could not create PTY session", error);
                return null;
            });
        }
        if (!spec || !spec.id) {
            this._exited = true;
            if (this.onclose) this.onclose({ code: -1 });
            return;
        }
        this.sessionId = spec.id;
        this.port = spec.id;
        if (!document.getElementById(this.containerId)) {
            window.edex.terminal.close(spec.id).catch(() => {});
            return;
        }

        this.socket = new WebSocket(spec.wsUrl);
        this.socket.binaryType = "arraybuffer";
        this.socket.onopen = () => {
            if (this._pendingInput) {
                try { this.socket.send(this._pendingInput); } catch (e) {}
                this._pendingInput = "";
            }
            this.fit();
        };
        this.socket.onerror = () => {
            // onclose handles cleanup
        };
        this.socket.onclose = e => {
            if (this._exited) return;
            this._exited = true;
            if (this.onclose) this.onclose(e);
        };
        this.socket.onmessage = event => {
            if (typeof event.data === "string") {
                let message;
                try { message = JSON.parse(event.data); } catch (e) { return; }
                if (message.type === "cwd") {
                    this.cwd = message.fallback ? "FALLBACK |-- " + message.cwd : message.cwd;
                    this.oncwdchange(this.cwd);
                } else if (message.type === "exit") {
                    this._exited = true;
                    if (this.onclose) this.onclose({ code: message.code });
                }
                return;
            }

            const bytes = event.data instanceof ArrayBuffer ? new Uint8Array(event.data) : event.data;
            this.term.write(bytes);

            const now = Date.now();
            if (now - this.lastSoundFX > 30) {
                if (window.passwordMode == "false") window.audioManager.stdout.play();
                this.lastSoundFX = now;
            }
            if (now - this.lastRefit > 10000) {
                this.fit();
            }

            // See #397
            if (!window.settings.experimentalGlobeFeatures) return;
            let text;
            try { text = new TextDecoder().decode(bytes); } catch (e) { return; }
            let ips = text.match(/((25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)/g);
            if (ips !== null && ips.length >= 1) {
                ips = ips.filter((val, index, self) => { return self.indexOf(val) === index; });
                ips.forEach(ip => {
                    if (window.mods && window.mods.globe) window.mods.globe.addTemporaryConnectedMarker(ip);
                });
            }
        };
    }

    dispose() {
        if (this.socket) {
            try { this.socket.close(); } catch (e) {}
        }
        if (this.term) {
            try { this.term.dispose(); } catch (e) {}
        }
    }
}

module.exports = {
    Terminal
};
