registerEdexPlugin(api => {
    const PRESETS = {
        openai: { baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
        ollama: { baseUrl: "http://localhost:11434/v1", model: "llama3.2" },
        lmstudio: { baseUrl: "http://localhost:1234/v1", model: "local-model" },
        custom: { baseUrl: "", model: "" }
    };

    const DEFAULTS = {
        provider: "ollama",
        baseUrl: "http://localhost:11434/v1",
        model: "llama3.2",
        systemPrompt: "You are a concise assistant inside eDEX-Nova. Answer briefly and use plain text.",
        temperature: 0.7,
        tools: true
    };

    const TOOLS = [
        {
            type: "function",
            function: {
                name: "get_system_info",
                description: "Read live system information from this machine.",
                parameters: {
                    type: "object",
                    properties: {
                        topic: { type: "string", enum: ["cpu", "memory", "gpu", "disks", "network"] }
                    },
                    required: ["topic"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "run_command",
                description: "Send a shell command to the active terminal. The user must confirm it.",
                parameters: {
                    type: "object",
                    properties: {
                        command: { type: "string", description: "The command to run" }
                    },
                    required: ["command"]
                }
            }
        }
    ];

    let messages = [];
    let currentModal = null;
    let currentRequestId = null;

    async function loadSettings() {
        const stored = await api.getSettings();
        return { ...DEFAULTS, ...(stored || {}) };
    }

    async function saveSettings(settings, apiKey) {
        await api.setSettings(settings);
        if (apiKey !== undefined) {
            if (apiKey) await api.secrets.set("apiKey", apiKey);
            else await api.secrets.delete("apiKey");
        }
    }

    function validateBaseUrl(raw) {
        const value = String(raw || "").trim();
        if (!value) return window.t("ai.invalidBaseUrl", "Base URL is required.");
        let parsed;
        try {
            parsed = new URL(value);
        } catch (error) {
            return window.t("ai.invalidBaseUrl", "Invalid Base URL.");
        }
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            return window.t("ai.invalidBaseUrl", "Only http:// and https:// URLs are supported.");
        }
        if (parsed.username || parsed.password) {
            return window.t("ai.invalidBaseUrl", "URL credentials are not allowed.");
        }
        if (parsed.protocol === "http:") {
            const host = parsed.hostname.toLowerCase();
            const loopback = host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1";
            if (!loopback) {
                return window.t("ai.httpsRequired", "Remote providers require HTTPS; HTTP is allowed only for localhost/127.0.0.1/[::1].");
            }
        }
        return null;
    }

    async function loadHistory() {
        if (!api.secrets) return;
        try {
            let stored = await api.secrets.get("history");
            // One-time migration from the legacy plaintext plugin-data entry.
            if (!stored && api.data) {
                const legacy = await api.data.get();
                if (legacy && Array.isArray(legacy.messages)) {
                    stored = JSON.stringify({ messages: legacy.messages.slice(-100) });
                    await api.secrets.set("history", stored);
                    try {
                        await api.data.set({});
                    } catch (error) {}
                }
            }
            const data = JSON.parse(stored || "{}");
            if (!Array.isArray(data.messages)) return;

            messages = data.messages.slice(-100).filter(message => message && message.role);
            while (
                messages.length > 0 &&
                messages[messages.length - 1].role === "assistant" &&
                !messages[messages.length - 1].content &&
                !messages[messages.length - 1].tool_calls
            ) {
                messages.pop();
            }
        } catch (error) {
            messages = [];
        }
    }

    async function saveHistory() {
        if (!api.secrets) return;
        try {
            await api.secrets.set("history", JSON.stringify({ messages: messages.slice(-100) }));
            if (api.data) {
                try {
                    await api.data.set({});
                } catch (error) {}
            }
        } catch (error) {
            // ignore
        }
    }

    function renderMarkdown(text) {
        let html = window._escapeHtml(text);

        html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
        html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
        html = html.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
        html = html.replace(/^### (.*)$/gm, "<h3>$1</h3>");
        html = html.replace(/^## (.*)$/gm, "<h2>$1</h2>");
        html = html.replace(/^# (.*)$/gm, "<h1>$1</h1>");
        html = html.replace(/(?:^|\n)((?:[-*] .*(?:\n|$))+)/g, (match, block) => {
            const items = block.trim().split("\n").map(line => `<li>${line.replace(/^[-*] /, "")}</li>`).join("");
            return `<ul>${items}</ul>`;
        });
        html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="#" data-url="$2">$1</a>');

        return html;
    }

    function renderContent(content) {
        const parts = [];
        const regex = /```([a-zA-Z0-9_-]*)\r?\n([\s\S]*?)```/g;
        let lastIndex = 0;
        let match;

        while ((match = regex.exec(content)) !== null) {
            if (match.index > lastIndex) {
                parts.push({ type: "text", text: content.slice(lastIndex, match.index) });
            }
            parts.push({ type: "code", lang: match[1] || "shell", code: match[2] });
            lastIndex = regex.lastIndex;
        }

        if (lastIndex < content.length) {
            parts.push({ type: "text", text: content.slice(lastIndex) });
        }

        return parts.map(part => {
            if (part.type === "text") {
                return `<div class="ai-text">${renderMarkdown(part.text)}</div>`;
            }

            const encoded = encodeURIComponent(part.code);
            return `<div class="ai-code">
                <div class="ai-code-lang">${window._escapeHtml(part.lang)}</div>
                <pre>${window._escapeHtml(part.code)}</pre>
                <div class="ai-code-actions">
                    ${api.terminal ? `<button type="button" data-run="${encoded}">${window.t("ai.run", "Run")}</button>` : ""}
                    <button type="button" data-copy="${encoded}">${window.t("ai.copy", "Copy")}</button>
                </div>
            </div>`;
        }).join("");
    }

    function renderMessages(log) {
        log.innerHTML = messages.map(message => {
            if (message.role === "tool") return "";

            if (message.role === "assistant" && message.tool_calls && message.tool_calls.length > 0 && !message.content) {
                const names = message.tool_calls.map(call => call.function && call.function.name).filter(Boolean).join(", ");
                return `<div class="ai-message assistant">
                    <strong>${window.t("ai.ai", "AI")}</strong>
                    <div class="ai-tool">${window.t("ai.usingNames", "Using {names}:", { names: window._escapeHtml(names) })}</div>
                </div>`;
            }

            const body = message.role === "assistant"
                ? (message.error
                    ? `<div class="ai-text ai-error">${window._escapeHtml(message.error)}</div>`
                    : (message.content ? renderContent(message.content) : `<div class="ai-text ai-thinking">…</div>`))
                : `<div class="ai-text">${renderMarkdown(message.content || "")}</div>`;

            return `<div class="ai-message ${message.role}">
                <strong>${message.role === "user" ? window.t("ai.you", "YOU") : window.t("ai.ai", "AI")}</strong>
                ${body}
            </div>`;
        }).join("");

        log.scrollTop = log.scrollHeight;
    }

    async function refreshModels(baseUrl, keyInput, model, datalist, status) {
        const base = baseUrl.value.trim().replace(/\/+$/, "");
        if (!base) return;
        const urlError = validateBaseUrl(base);
        if (urlError) {
            status.innerText = urlError;
            return;
        }

        status.innerText = window.t("ai.loadingModels", "Loading models…");
        try {
            const response = await api.net.fetch({
                url: base + "/models",
                headers: keyInput.value.trim() ? { Authorization: `Bearer ${keyInput.value.trim()}` } : {}
            });

            if (!response.ok) throw new Error(`HTTP ${response.status}`);

            const data = JSON.parse(response.body);
            const ids = (data.data || []).map(item => item.id).filter(Boolean);
            datalist.innerHTML = ids.map(id => `<option value="${window._escapeHtml(id)}"></option>`).join("");
            if (!model.value && ids.length > 0) model.value = ids[0];
            status.innerText = window.t("ai.foundModels", "Found {count} model(s).", { count: ids.length });
        } catch (error) {
            status.innerText = window.t("ai.modelsError", "Models error: ") + (error.message || error);
        }
    }

    async function executeTool(call) {
        const name = call.function && call.function.name;
        let args = {};
        try {
            args = JSON.parse((call.function && call.function.arguments) || "{}");
        } catch (error) {
            args = {};
        }

        try {
            if (name === "get_system_info") {
                if (!api.telemetry || !api.system) return window.t("ai.noSystemInfo", "System information access is not available.");

                switch (args.topic) {
                    case "cpu": {
                        const [snapshot, info] = await Promise.all([api.telemetry.snapshot(["cpu"]), api.system.info()]);
                        const load = (snapshot && snapshot.cpu) || {};
                        return JSON.stringify({
                            currentLoad: Math.round(load.load || 0),
                            cores: info.cpu.cores,
                            brand: info.cpu.brand,
                            speed: load.speedGhz
                        });
                    }
                    case "memory": {
                        const snapshot = await api.telemetry.snapshot(["mem"]);
                        const mem = (snapshot && snapshot.mem) || {};
                        return JSON.stringify({
                            total: mem.total,
                            used: mem.used,
                            active: mem.active,
                            available: mem.available
                        });
                    }
                    case "gpu": {
                        if (!api.gpu) return window.t("ai.noGpu", "GPU access is not available.");
                        return JSON.stringify(await api.gpu.info());
                    }
                    case "disks": {
                        const snapshot = await api.telemetry.snapshot(["disks"]);
                        const disks = (snapshot && snapshot.disks && snapshot.disks.fsSize) || [];
                        return JSON.stringify(disks.map(disk => ({
                            mount: disk.mount,
                            size: disk.size,
                            used: disk.used,
                            use: disk.use
                        })));
                    }
                    case "network": {
                        const info = await api.system.info();
                        const nets = info.networkInterfaces || [];
                        return JSON.stringify(nets.map(net => ({
                            iface: net.iface,
                            ip4: net.ip4,
                            operstate: net.ip4 ? "up" : "down",
                            speed: 0
                        })));
                    }
                    default:
                        return window.t("ai.unknownTopic", "Unknown system information topic.");
                }
            }

            if (name === "run_command") {
                const command = String(args.command || "").trim();
                if (!command) return "No command provided.";
                if (!api.terminal) return window.t("ai.noTerminal", "Terminal access is not available.");

                const approved = confirm(window.t("ai.toolConfirm", "The AI wants to run this command:\n\n{command}\n\nAllow?", { command }));
                if (!approved) return "User declined the command.";

                api.terminal.run(command);
                return `Command sent to the active terminal: ${command}`;
            }

            return `Unknown tool: ${name}`;
        } catch (error) {
            return window.t("ai.toolError", "Tool error: ") + (error.message || error);
        }
    }

    async function send(settings, apiKey, input, log, status, controls, options = {}) {
        if (currentRequestId) return;
        const urlError = validateBaseUrl(settings.baseUrl);
        if (urlError) {
            status.innerText = urlError;
            return;
        }

        if (!options.continuation) {
            const text = input.value.trim();
            if (!text) return;

            input.value = "";
            messages.push({ role: "user", content: text });
            messages.push({ role: "assistant", content: "" });
        }

        const assistant = messages[messages.length - 1];
        if (!assistant || assistant.role !== "assistant") return;

        renderMessages(log);

        const system = [
            settings.systemPrompt,
            "When you suggest a shell command, put it in a fenced code block tagged with the shell (```powershell, ```bash, ```sh or ```cmd).",
            "Use get_system_info for live system data. Use run_command only when the user explicitly asks you to execute something."
        ].filter(Boolean).join("\n\n");

        const payload = [
            { role: "system", content: system },
            ...messages.filter(message => message !== assistant)
        ];

        const body = {
            model: settings.model,
            messages: payload,
            temperature: settings.temperature,
            stream: true
        };

        if (settings.tools) body.tools = TOOLS;

        const request = {
            url: settings.baseUrl.replace(/\/+$/, "") + "/chat/completions",
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
            },
            body: JSON.stringify(body)
        };

        status.innerText = window.t("ai.waiting", "Waiting for the provider…");
        controls.setBusy(true);

        let buffer = "";
        let full = "";
        let toolCalls = [];
        let renderScheduled = false;

        const scheduleRender = () => {
            if (renderScheduled) return;
            renderScheduled = true;
            requestAnimationFrame(() => {
                renderScheduled = false;
                renderMessages(log);
            });
        };

        const handleChunk = chunk => {
            buffer += chunk;
            const lines = buffer.split("\n");
            buffer = lines.pop() || "";

            for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed.startsWith("data:")) continue;

                const data = trimmed.slice(5).trim();
                if (!data || data === "[DONE]") continue;

                try {
                    const json = JSON.parse(data);
                    const delta = json.choices && json.choices[0] && json.choices[0].delta;
                    if (!delta) continue;

                    if (delta.content) {
                        if (!full) status.innerText = window.t("ai.streaming", "Streaming…");
                        full += delta.content;
                        assistant.content = full;
                        scheduleRender();
                    }

                    if (delta.tool_calls) {
                        for (const call of delta.tool_calls) {
                            const index = call.index || 0;
                            if (!toolCalls[index]) {
                                toolCalls[index] = {
                                    id: "",
                                    type: "function",
                                    function: { name: "", arguments: "" }
                                };
                            }
                            if (call.id) toolCalls[index].id = call.id;
                            if (call.function && call.function.name) toolCalls[index].function.name += call.function.name;
                            if (call.function && call.function.arguments) toolCalls[index].function.arguments += call.function.arguments;
                        }
                        status.innerText = window.t("ai.usingTools", "Using tools…");
                    }
                } catch (error) {
                    // partial SSE line
                }
            }
        };

        const finish = async errorMessage => {
            currentRequestId = null;

            if (!full && !errorMessage && toolCalls.length === 0) {
                try {
                    const json = JSON.parse(buffer);
                    const message = json.choices && json.choices[0] && json.choices[0].message;
                    if (message && message.content) {
                        full = message.content;
                        assistant.content = full;
                    }
                    if (message && message.tool_calls) {
                        toolCalls = message.tool_calls;
                    }
                } catch (error) {
                    // not a plain JSON response
                }
            }

            if (errorMessage) {
                controls.setBusy(false);
                status.innerText = errorMessage === "Aborted" ? window.t("ai.stopped", "Stopped.") : window.t("ai.error", "Error: ") + errorMessage;
                if (!full) {
                    assistant.error = errorMessage;
                    assistant.content = "";
                }
                renderMessages(log);
                await saveHistory();
                return;
            }

            toolCalls = toolCalls.filter(Boolean);

            if (toolCalls.length > 0 && (options.depth || 0) < 2) {
                assistant.content = full;
                assistant.tool_calls = toolCalls;

                for (const call of toolCalls) {
                    status.innerText = `Running tool ${call.function.name}…`;
                    const result = await executeTool(call);
                    messages.push({
                        role: "tool",
                        tool_call_id: call.id,
                        content: result
                    });
                }

                messages.push({ role: "assistant", content: "" });
                renderMessages(log);
                controls.setBusy(false);
                return send(settings, apiKey, null, log, status, controls, {
                    continuation: true,
                    depth: (options.depth || 0) + 1
                });
            }

            controls.setBusy(false);
            status.innerText = "";
            renderMessages(log);
            await saveHistory();
        };

        if (api.net && api.net.stream) {
            currentRequestId = api.net.stream(request, {
                onChunk: handleChunk,
                onEnd: () => finish(null),
                onError: message => finish(message)
            });
        } else {
            try {
                const response = await api.net.fetch(request);
                if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.body.slice(0, 300)}`);
                const data = JSON.parse(response.body);
                const message = data.choices && data.choices[0] && data.choices[0].message;
                assistant.content = (message && message.content) || "";
                if (message && message.tool_calls) toolCalls = message.tool_calls;
                await finish(null);
            } catch (error) {
                await finish(String(error.message || error));
            }
        }
    }

    function openChat() {
        if (currentModal) return;

        if (!api.net) {
            alert(window.t("ai.needNetwork", "AI Assistant requires the network permission."));
            return;
        }
        if (!api.secrets) {
            alert(window.t("ai.needSecrets", "AI Assistant requires the secrets permission."));
            return;
        }

        (async () => {
            const settings = await loadSettings();
            await loadHistory();

            let apiKey = "";
            try {
                apiKey = (await api.secrets.get("apiKey")) || "";
            } catch (error) {
                apiKey = "";
            }

            if (window.keyboard && window.keyboard.detach) window.keyboard.detach();

            currentModal = new Modal({
                type: "custom",
                title: window.t("ai.title", "AI Assistant"),
                html: `<div id="ai-assistant">
                    <div class="ai-settings">
                        <label>${window.t("ai.provider", "Provider")}
                            <select id="ai-provider">
                                <option value="openai" ${settings.provider === "openai" ? "selected" : ""}>OpenAI</option>
                                <option value="ollama" ${settings.provider === "ollama" ? "selected" : ""}>Ollama</option>
                                <option value="lmstudio" ${settings.provider === "lmstudio" ? "selected" : ""}>LM Studio</option>
                                <option value="custom" ${settings.provider === "custom" ? "selected" : ""}>${window.t("ai.custom", "Custom")}</option>
                            </select>
                        </label>
                        <label>${window.t("ai.baseUrl", "Base URL")} <input type="text" id="ai-base-url" value="${window._escapeHtml(settings.baseUrl)}"></label>
                        <label>${window.t("ai.model", "Model")} <input type="text" id="ai-model" list="ai-models" value="${window._escapeHtml(settings.model)}"><datalist id="ai-models"></datalist></label>
                        <label>${window.t("ai.apiKey", "API key")} <input type="password" id="ai-api-key" value="${window._escapeHtml(apiKey)}" placeholder="${window.t("ai.storedEncrypted", "stored encrypted")}"></label>
                        <label>${window.t("ai.temperature", "Temperature")} <input type="number" id="ai-temperature" min="0" max="2" step="0.1" value="${settings.temperature}"></label>
                        <label class="ai-tools"><input type="checkbox" id="ai-tools" ${settings.tools ? "checked" : ""}> ${window.t("ai.tools", "Tools")}</label>
                        <button type="button" id="ai-models-btn">${window.t("ai.models", "Models")}</button>
                    </div>
                    <label class="ai-system">${window.t("ai.systemPrompt", "System prompt")}
                        <input type="text" id="ai-system-prompt" value="${window._escapeHtml(settings.systemPrompt)}">
                    </label>
                    <div id="ai-log"></div>
                    <div class="ai-compose">
                        <textarea id="ai-input" rows="3" placeholder="${window.t("ai.placeholder", "Ask something… (Enter to send, Shift+Enter for a new line)")}"></textarea>
                        <div class="ai-actions">
                            <button type="button" id="ai-send">${window.t("ai.send", "Send")}</button>
                            <button type="button" id="ai-stop" disabled>${window.t("ai.stop", "Stop")}</button>
                            <button type="button" id="ai-clear">${window.t("ai.clear", "Clear")}</button>
                            <button type="button" id="ai-save">${window.t("ai.saveSettings", "Save settings")}</button>
                        </div>
                    </div>
                    <h6 id="ai-status"></h6>
                </div>`,
                buttons: []
            }, () => {
                if (currentRequestId && api.net) api.net.abort(currentRequestId);
                currentRequestId = null;
                currentModal = null;
                if (window.keyboard && window.keyboard.attach) window.keyboard.attach();
                if (window.term && window.term[window.currentTerm]) {
                    window.term[window.currentTerm].term.focus();
                }
            });

            const provider = document.getElementById("ai-provider");
            const baseUrl = document.getElementById("ai-base-url");
            const model = document.getElementById("ai-model");
            const keyInput = document.getElementById("ai-api-key");
            const systemPrompt = document.getElementById("ai-system-prompt");
            const temperature = document.getElementById("ai-temperature");
            const toolsInput = document.getElementById("ai-tools");
            const input = document.getElementById("ai-input");
            const log = document.getElementById("ai-log");
            const status = document.getElementById("ai-status");
            const datalist = document.getElementById("ai-models");
            const sendButton = document.getElementById("ai-send");
            const stopButton = document.getElementById("ai-stop");

            const collect = () => ({
                provider: provider.value,
                baseUrl: baseUrl.value.trim(),
                model: model.value.trim(),
                systemPrompt: systemPrompt.value,
                temperature: Number(temperature.value) || 0.7,
                tools: toolsInput.checked
            });

            const controls = {
                setBusy: busy => {
                    sendButton.disabled = busy;
                    stopButton.disabled = !busy;
                }
            };

            document.getElementById("ai-save").addEventListener("click", async () => {
                const values = collect();
                const urlError = validateBaseUrl(values.baseUrl);
                if (urlError) {
                    status.innerText = urlError;
                    return;
                }
                await saveSettings(values, keyInput.value.trim());
                status.innerText = window.t("ai.settingsSaved", "Settings saved.");
            });

            document.getElementById("ai-models-btn").addEventListener("click", () => {
                refreshModels(baseUrl, keyInput, model, datalist, status);
            });

            document.getElementById("ai-clear").addEventListener("click", async () => {
                messages = [];
                await saveHistory();
                renderMessages(log);
                status.innerText = "";
            });

            sendButton.addEventListener("click", () => {
                const values = collect();
                const urlError = validateBaseUrl(values.baseUrl);
                if (urlError) {
                    status.innerText = urlError;
                    return;
                }
                send(values, keyInput.value.trim(), input, log, status, controls);
            });

            stopButton.addEventListener("click", () => {
                if (currentRequestId && api.net) {
                    api.net.abort(currentRequestId);
                    status.innerText = window.t("ai.stopped", "Stopped.");
                }
            });

            input.addEventListener("keydown", event => {
                if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    sendButton.click();
                }
            });

            provider.addEventListener("change", () => {
                const preset = PRESETS[provider.value];
                if (preset) {
                    baseUrl.value = preset.baseUrl;
                    model.value = preset.model;
                }
            });

            log.addEventListener("click", event => {
                const link = event.target.closest("[data-url]");
                if (link) {
                    event.preventDefault();
                    window.edex.shell.openExternal(link.dataset.url);
                    return;
                }

                const runButton = event.target.closest("[data-run]");
                if (runButton && api.terminal) {
                    const code = decodeURIComponent(runButton.dataset.run).trim();
                    if (code && confirm(window.t("ai.runCommandConfirm", "Run this command in the active terminal?\n\n{code}", { code }))) {
                        api.terminal.run(code);
                    }
                    return;
                }

                const copyButton = event.target.closest("[data-copy]");
                if (copyButton) {
                    const text = decodeURIComponent(copyButton.dataset.copy);
                    if (window.edex && window.edex.clipboard && typeof window.edex.clipboard.writeText === "function") {
                        window.edex.clipboard.writeText(text).catch(() => {});
                    } else if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
                        navigator.clipboard.writeText(text).catch(() => {});
                    }
                }
            });

            renderMessages(log);
            input.focus();
        })();
    }

    api.registerWidget({
        id: "launcher",
        name: window.t("ai.title", "AI Assistant"),
        slot: "right",
        order: 70,
        render: container => {
            container.innerHTML = `<div class="ai-widget">
                <h1>${window.t("ai.widgetTitle", "AI ASSISTANT")}</h1>
                <p>${window.t("ai.widgetSubtitle", "OpenAI-compatible · Ollama · LM Studio")}</p>
                <button type="button">${window.t("ai.openChat", "Open chat")}</button>
            </div>`;

            const button = container.querySelector("button");
            const onClick = () => openChat();
            button.addEventListener("click", onClick);

            return {
                destroy: () => button.removeEventListener("click", onClick)
            };
        }
    });

    api.registerCommand({
        id: "open",
        name: window.t("ai.openChat", "Open AI assistant"),
        run: openChat
    });

    api.log("AI assistant ready");
});
