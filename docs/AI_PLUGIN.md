# AI Assistant plugin

The AI assistant is shipped as a regular eDEX-Nova plugin (`src/plugins/examples/ai-assistant`). It supports any OpenAI-compatible chat-completions API, including Ollama and LM Studio.

## Install

1. Open the plugin manager (`Ctrl+Shift+E`).
2. Click **Install AI assistant**.
3. The UI reloads and the **AI ASSISTANT** widget appears in the right panel.

You can also use **Install from folder** and select `src/plugins/examples/ai-assistant`.

## Configure

Click **Open chat** in the widget, or run **Open AI assistant** from the command palette (`Ctrl+Shift+O`).

| Provider | Base URL | Model example |
| --- | --- | --- |
| Ollama | `http://localhost:11434/v1` | `llama3.2` |
| LM Studio | `http://localhost:1234/v1` | the model loaded in LM Studio |
| OpenAI | `https://api.openai.com/v1` | `gpt-4o-mini` |
| Custom | any OpenAI-compatible `/v1` endpoint | provider-specific |

- **API key** is needed only if the selected service requires one. It is encrypted by `edexd` with Windows DPAPI and bound to the exact normalized Base URL (scheme, host, port and path). A new address starts with an empty key. Saving the settings stores the entered key for that address; it is never reused at another address, including for **Models** or terminal explanations.
- **System prompt** and **temperature** are saved per plugin.
- Click **Save settings** after changing the configuration.
- **Models** loads the provider's model list (when the provider is running) and fills the model datalist.
- Responses stream token by token; **Stop** aborts the current request.
- Shell commands in fenced code blocks get **Run** and **Copy** buttons. **Run** asks for confirmation and writes the command to the active terminal.
- Ordinary chat history is encrypted and saved separately for each Base URL. Changing the address, even without saving it, switches conversations; **Clear** resets only the current address. A bounded set of complete recent turns is included in ordinary requests. The size budget is byte-based, not a guarantee of any model’s token limit. Legacy conversations with no trustworthy address remain local and can be viewed under **Older chat archive**; legacy keys are not loaded. Re-enter a key once at the intended address after updating.
- Assistant messages support basic markdown: bold/italic, inline code, headings, lists and `http(s)` links.
- **Tools** enables function calling. The model can call `get_system_info` (aggregated CPU/memory/GPU/disks/network data, with one-time approval) and `run_command`. `run_command` always asks for confirmation before writing to the terminal.

### Ollama

```bash
ollama serve
ollama pull llama3.2
```

Then select **Ollama**, keep `http://localhost:11434/v1`, set the model to `llama3.2`, and save.

### LM Studio

Start the local server in LM Studio, select **LM Studio**, keep `http://localhost:1234/v1`, and set the model to the one loaded in LM Studio.

## Reply language (1.2.1)

The current interface language (English or Russian) is sent as an instruction
in the existing `system` message, not as a separate provider-specific field.
In normal chat it is the default: you can still explicitly ask for a different
reply language. The plugin does not overwrite your saved system prompt.
**Explain selected terminal text** uses the interface language even when the
output is in another language, and asks the model to preserve quoted commands
and errors as written. After changing the interface language, save Settings
and reload the UI so the plugin uses the new language.

## Read-only diagnostics and selected output (1.2.0)

- **`get_recent_alerts`** returns recent live MAGI transitions plus a 60-second
  graph for a requested metric (CPU, RAM, GPU load/temperature, CPU
  temperature, fullest volume or local network status). It needs the EVA HUD
  to be running with an Evangelion theme. It never uses the EVA demo or turns
  unavailable values into zeros.
- **`get_app_health`** reports the main renderer's connection to `edexd`,
  elapsed time since the last telemetry push, and aggregate plugin load/error
  counts. It does not expose paths, plugin names, IP addresses, device names,
  credentials, raw errors or terminal content. “Fresh” describes the telemetry
  stream, not whether an individual sensor returned a measurement.
- **`get_system_info`** reports only aggregate counts, sizes and readings. It never includes interface or device names, IP addresses, or mount paths.
- For any diagnostic tool the chat shows the **exact result and provider**
  before sharing it. **Share this result once** sends that result for the
  current conversation turn; **Do not share** sends only the refusal. **Stop**
  cancels a pending review. Diagnostic turns do not run tools that write to
  the terminal, are excluded from saved chat history and won't be replayed as
  context for another question.
- **Explain selected terminal text:** in the active xterm tab, select the
  desired excerpt. Open the command palette with `Ctrl+Shift+O` and choose
  **AI: Explain selected terminal text**. The plugin presents up to 8,000
  characters of the selection in an editable preview, with the destination
  shown. Remove any private text, then click **Send reviewed text**. It sends
  neither adjacent terminal output nor previous chat history, uses no model
  tools, and does not add the excerpt or answer to stored chat history. There
  is no general terminal-read permission or model tool for selections.

The diagnostic methods require the existing `systeminfo` capability of the
built-in AI plugin. No new native daemon endpoints or plugin permissions are
required. After rebuilding the application, if an earlier version was installed already,
fully quit eDEX-Nova and move its old `plugins/ai-assistant` folder **outside**
the profile's `plugins` directory as a backup. Install the bundled 1.2.2 from
the manager and enable it. The standard and isolated preview profiles are
separate. Don't replace the whole profile.

### Verification with a simulated provider

```sh
node --test tests/ai-diagnostics.test.js
npm run web:stage
EDEX_CHROMIUM_AI=1 CHROME_BIN=chromium node tests/eva-chromium.js /tmp/ai-evidence
```

The Chromium test exercises the actual plugin sandbox, bridge and xterm in
the staged renderer. It uses mock IPC, a mock daemon, and a simulated provider;
no cloud API key or real terminal output is needed.

## How it works

- The plugin uses `api.net.stream()` and `api.net.fetch()` through an HTTP proxy in the edexd backend. The renderer CSP does not need to allow external connections.
- API keys use `api.secrets`, encrypted by `edexd` with Windows DPAPI.
- Ordinary chat history is stored encrypted per destination; tool review and terminal explanation data are excluded as described above.

## Permissions

The plugin requests:

- `network` — call the configured API.
- `secrets` — store the API key encrypted.
- `settings` — persist provider/model/system prompt/temperature and chat history.
- `systeminfo` — live CPU/memory/disk/network data for the `get_system_info` tool.
- `gpu` — GPU load/VRAM/temperature for the `get_system_info` tool.
- `terminal:write` — write a command to the active terminal, only after the user confirms the **Run** button or the `run_command` tool.

It does not request filesystem access.
