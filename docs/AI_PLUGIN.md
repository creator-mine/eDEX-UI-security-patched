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
- `settings` — persist provider/model/system prompt/temperature.

It does not request terminal or filesystem access.
