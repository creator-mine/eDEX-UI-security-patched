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

    function renderMessages(log) {
        log.innerHTML = messages.map(message => `<div class="ai-message ${message.role}">
            <strong>${message.role === "user" ? "YOU" : "AI"}</strong>
            <div>${window._escapeHtml(message.content)}</div>
        </div>`).join("");
        log.scrollTop = log.scrollHeight;
    }

    function readForm() {
        return {
            provider: document.getElementById("ai-provider").value,
            baseUrl: document.getElementById("ai-base-url").value.trim(),
            model: document.getElementById("ai-model").value.trim(),
            systemPrompt: document.getElementById("ai-system-prompt").value,
            temperature: Number(document.getElementById("ai-temperature").value) || 0.7
        };
    }

    async function send(settings, apiKey, input, log, status) {
        const text = input.value.trim();
        if (!text) return;

        input.value = "";
        messages.push({ role: "user", content: text });
        renderMessages(log);
        status.innerText = "Thinking…";

        try {
            const payload = [];
            if (settings.systemPrompt) payload.push({ role: "system", content: settings.systemPrompt });
            payload.push(...messages);

            const response = await api.net.fetch({
                url: settings.baseUrl.replace(/\/+$/, "") + "/chat/completions",
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
                },
                body: JSON.stringify({
                    model: settings.model,
                    messages: payload,
                    temperature: settings.temperature
                })
            });

            if (!response.ok) {
                throw new Error(`HTTP ${response.status}: ${response.body.slice(0, 300)}`);
            }

            const data = JSON.parse(response.body);
            const content = data.choices &&
                data.choices[0] &&
                data.choices[0].message &&
                data.choices[0].message.content;

            if (!content) throw new Error("Provider returned no message");

            messages.push({ role: "assistant", content });
            renderMessages(log);
            status.innerText = "";
        } catch (error) {
            const message = String(error && error.message ? error.message : error)
                .replace(/^Error invoking remote method '[^']+':\s*/, "")
                .replace(/^Error:\s*/, "");
            const hint = /failed|ECONNREFUSED|aborted/i.test(message) ? " — is the provider running?" : "";
            status.innerText = "Error: " + message + hint;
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
                        <label>Model <input type="text" id="ai-model" value="${window._escapeHtml(settings.model)}"></label>
                        <label>API key <input type="password" id="ai-api-key" value="${window._escapeHtml(apiKey)}" placeholder="stored encrypted"></label>
                        <label>Temperature <input type="number" id="ai-temperature" min="0" max="2" step="0.1" value="${settings.temperature}"></label>
                    </div>
                    <label class="ai-system">System prompt
                        <input type="text" id="ai-system-prompt" value="${window._escapeHtml(settings.systemPrompt)}">
                    </label>
                    <div id="ai-log"></div>
                    <div class="ai-compose">
                        <textarea id="ai-input" rows="3" placeholder="Ask something… (Enter to send, Shift+Enter for a new line)"></textarea>
                        <div class="ai-actions">
                            <button type="button" id="ai-send">Send</button>
                            <button type="button" id="ai-clear">Clear</button>
                            <button type="button" id="ai-save">Save settings</button>
                        </div>
                    </div>
                    <h6 id="ai-status"></h6>
                </div>`,
                buttons: []
            }, () => {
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

            const collect = () => ({
                provider: provider.value,
                baseUrl: baseUrl.value.trim(),
                model: model.value.trim(),
                systemPrompt: systemPrompt.value,
                temperature: Number(temperature.value) || 0.7
            });

            document.getElementById("ai-save").addEventListener("click", async () => {
                await saveSettings(collect(), keyInput.value.trim());
                status.innerText = "Settings saved.";
            });

            document.getElementById("ai-clear").addEventListener("click", () => {
                messages = [];
                renderMessages(log);
                status.innerText = "";
            });

            document.getElementById("ai-send").addEventListener("click", () => {
                send(collect(), keyInput.value.trim(), input, log, status);
            });

            input.addEventListener("keydown", event => {
                if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    document.getElementById("ai-send").click();
                }
            });

            provider.addEventListener("change", () => {
                const preset = PRESETS[provider.value];
                if (preset) {
                    baseUrl.value = preset.baseUrl;
                    model.value = preset.model;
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
