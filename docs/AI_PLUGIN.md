# AI Assistant plugin

The AI assistant is shipped as a regular eDEX-UI plugin (`src/plugins/examples/ai-assistant`). It supports any OpenAI-compatible chat-completions API, including Ollama and LM Studio.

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

- **API key** is only needed for remote providers. It is stored with Electron `safeStorage` (DPAPI on Windows) and never written in plain text.
- **System prompt** and **temperature** are saved per plugin.
- Click **Save settings** after changing the configuration.
- **Models** loads the provider's model list (when the provider is running) and fills the model datalist.
- Responses stream token by token; **Stop** aborts the current request.
- Shell commands in fenced code blocks get **Run** and **Copy** buttons. **Run** asks for confirmation and writes the command to the active terminal.
- Chat history is saved per plugin and restored when the chat is reopened. **Clear** resets it.
- Assistant messages support basic markdown: bold/italic, inline code, headings, lists and `http(s)` links.
- **Tools** enables function calling. The model can call `get_system_info` (CPU/memory/GPU/disks/network) and `run_command`. `run_command` always asks for confirmation before writing to the terminal.

### Ollama

```bash
ollama serve
ollama pull llama3.2
```

Then select **Ollama**, keep `http://localhost:11434/v1`, set the model to `llama3.2`, and save.

### LM Studio

Start the local server in LM Studio, select **LM Studio**, keep `http://localhost:1234/v1`, and set the model to the one loaded in LM Studio.

## How it works

- The plugin uses `api.net.fetch()` — an HTTP proxy in the main process. The renderer CSP does not need to allow external connections.
- API keys use `api.secrets`, backed by Electron `safeStorage`.
- Chat history is kept in memory for the current UI session.

## Permissions

The plugin requests:

- `network` — call the configured API.
- `secrets` — store the API key encrypted.
- `settings` — persist provider/model/system prompt/temperature and chat history.
- `systeminfo` — live CPU/memory/disk/network data for the `get_system_info` tool.
- `gpu` — GPU load/VRAM/temperature for the `get_system_info` tool.
- `terminal:write` — write a command to the active terminal, only after the user confirms the **Run** button or the `run_command` tool.

It does not request filesystem access.
