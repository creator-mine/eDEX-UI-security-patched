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
        systemPrompt: "You are a concise assistant inside eDEX-UI. Answer briefly and use plain text.",
        temperature: 0.7
    };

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
                return `<div class="ai-text">${window._escapeHtml(part.text)}</div>`;
            }

            const encoded = encodeURIComponent(part.code);
            return `<div class="ai-code">
                <div class="ai-code-lang">${window._escapeHtml(part.lang)}</div>
                <pre>${window._escapeHtml(part.code)}</pre>
                <div class="ai-code-actions">
                    ${api.terminal ? `<button type="button" data-run="${encoded}">Run</button>` : ""}
                    <button type="button" data-copy="${encoded}">Copy</button>
                </div>
            </div>`;
        }).join("");
    }

    function renderMessages(log) {
        log.innerHTML = messages.map(message => {
            const body = message.role === "assistant"
                ? (message.content ? renderContent(message.content) : `<div class="ai-text ai-thinking">…</div>`)
                : `<div class="ai-text">${window._escapeHtml(message.content)}</div>`;

            return `<div class="ai-message ${message.role}">
                <strong>${message.role === "user" ? "YOU" : "AI"}</strong>
                ${body}
            </div>`;
        }).join("");

        log.scrollTop = log.scrollHeight;
    }

    async function refreshModels(baseUrl, keyInput, model, datalist, status) {
        const base = baseUrl.value.trim().replace(/\/+$/, "");
        if (!base) return;

        status.innerText = "Loading models…";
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
            status.innerText = `Found ${ids.length} model(s).`;
        } catch (error) {
            status.innerText = "Models error: " + (error.message || error);
        }
    }

    async function send(settings, apiKey, input, log, status, controls) {
        if (currentRequestId) return;

        const text = input.value.trim();
        if (!text) return;

        input.value = "";
        messages.push({ role: "user", content: text });

        const assistant = { role: "assistant", content: "" };
        messages.push(assistant);
        renderMessages(log);

        const system = (settings.systemPrompt ? settings.systemPrompt + "\n\n" : "") +
            "When you suggest a shell command, put it in a fenced code block tagged with the shell (```powershell, ```bash, ```sh or ```cmd).";

        const payload = [
            { role: "system", content: system },
            ...messages.filter(message => message !== assistant)
        ];

        const request = {
            url: settings.baseUrl.replace(/\/+$/, "") + "/chat/completions",
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
            },
            body: JSON.stringify({
                model: settings.model,
                messages: payload,
                temperature: settings.temperature,
                stream: true
            })
        };

        status.innerText = "Waiting for the provider…";
        controls.setBusy(true);

        let buffer = "";
        let full = "";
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
                    const delta = json.choices && json.choices[0] && json.choices[0].delta && json.choices[0].delta.content;
                    if (delta) {
                        if (!full) status.innerText = "Streaming…";
                        full += delta;
                        assistant.content = full;
                        scheduleRender();
                    }
                } catch (error) {
                    // partial SSE line, wait for the next chunk
                }
            }
        };

        const finish = errorMessage => {
            currentRequestId = null;
            controls.setBusy(false);

            if (!full && !errorMessage) {
                try {
                    const json = JSON.parse(buffer);
                    const content = json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content;
                    if (content) {
                        full = content;
                        assistant.content = full;
                    }
                } catch (error) {
                    // not a plain JSON response
                }
            }

            if (errorMessage === "Aborted") {
                status.innerText = "Stopped.";
            } else if (errorMessage) {
                status.innerText = "Error: " + errorMessage;
            } else {
                status.innerText = "";
            }

            renderMessages(log);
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
                const content = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
                assistant.content = content || "";
                finish(null);
            } catch (error) {
                finish(String(error.message || error));
            }
        }
    }

    function openChat() {
        if (currentModal) return;

        if (!api.net) {
            alert("AI Assistant requires the network permission.");
            return;
        }
        if (!api.secrets) {
            alert("AI Assistant requires the secrets permission.");
            return;
        }

        (async () => {
            const settings = await loadSettings();
            let apiKey = "";
            try {
                apiKey = (await api.secrets.get("apiKey")) || "";
            } catch (error) {
                apiKey = "";
            }

            if (window.keyboard && window.keyboard.detach) window.keyboard.detach();

            currentModal = new Modal({
                type: "custom",
                title: "AI Assistant",
                html: `<div id="ai-assistant">
                    <div class="ai-settings">
                        <label>Provider
                            <select id="ai-provider">
                                <option value="openai" ${settings.provider === "openai" ? "selected" : ""}>OpenAI</option>
                                <option value="ollama" ${settings.provider === "ollama" ? "selected" : ""}>Ollama</option>
                                <option value="lmstudio" ${settings.provider === "lmstudio" ? "selected" : ""}>LM Studio</option>
                                <option value="custom" ${settings.provider === "custom" ? "selected" : ""}>Custom</option>
                            </select>
                        </label>
                        <label>Base URL <input type="text" id="ai-base-url" value="${window._escapeHtml(settings.baseUrl)}"></label>
                        <label>Model <input type="text" id="ai-model" list="ai-models" value="${window._escapeHtml(settings.model)}"><datalist id="ai-models"></datalist></label>
                        <label>API key <input type="password" id="ai-api-key" value="${window._escapeHtml(apiKey)}" placeholder="stored encrypted"></label>
                        <label>Temperature <input type="number" id="ai-temperature" min="0" max="2" step="0.1" value="${settings.temperature}"></label>
                        <button type="button" id="ai-models-btn">Models</button>
                    </div>
                    <label class="ai-system">System prompt
                        <input type="text" id="ai-system-prompt" value="${window._escapeHtml(settings.systemPrompt)}">
                    </label>
                    <div id="ai-log"></div>
                    <div class="ai-compose">
                        <textarea id="ai-input" rows="3" placeholder="Ask something… (Enter to send, Shift+Enter for a new line)"></textarea>
                        <div class="ai-actions">
                            <button type="button" id="ai-send">Send</button>
                            <button type="button" id="ai-stop" disabled>Stop</button>
                            <button type="button" id="ai-clear">Clear</button>
                            <button type="button" id="ai-save">Save settings</button>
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
                temperature: Number(temperature.value) || 0.7
            });

            const controls = {
                setBusy: busy => {
                    sendButton.disabled = busy;
                    stopButton.disabled = !busy;
                }
            };

            document.getElementById("ai-save").addEventListener("click", async () => {
                await saveSettings(collect(), keyInput.value.trim());
                status.innerText = "Settings saved.";
            });

            document.getElementById("ai-models-btn").addEventListener("click", () => {
                refreshModels(baseUrl, keyInput, model, datalist, status);
            });

            document.getElementById("ai-clear").addEventListener("click", () => {
                messages = [];
                renderMessages(log);
                status.innerText = "";
            });

            sendButton.addEventListener("click", () => {
                send(collect(), keyInput.value.trim(), input, log, status, controls);
            });

            stopButton.addEventListener("click", () => {
                if (currentRequestId && api.net) {
                    api.net.abort(currentRequestId);
                    status.innerText = "Stopped.";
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
                const runButton = event.target.closest("[data-run]");
                if (runButton && api.terminal) {
                    const code = decodeURIComponent(runButton.dataset.run).trim();
                    if (code && confirm(`Run this command in the active terminal?\n\n${code}`)) {
                        api.terminal.run(code);
                    }
                    return;
                }

                const copyButton = event.target.closest("[data-copy]");
                if (copyButton) {
                    navigator.clipboard.writeText(decodeURIComponent(copyButton.dataset.copy)).catch(() => {});
                }
            });

            renderMessages(log);
            input.focus();
        })();
    }

    api.registerWidget({
        id: "launcher",
        name: "AI Assistant",
        slot: "right",
        order: 70,
        render: container => {
            container.innerHTML = `<div class="ai-widget">
                <h1>AI ASSISTANT</h1>
                <p>OpenAI-compatible · Ollama · LM Studio</p>
                <button type="button">Open chat</button>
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
        name: "Open AI assistant",
        run: openChat
    });

    api.log("AI assistant ready");
});
