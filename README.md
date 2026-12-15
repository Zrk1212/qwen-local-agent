# Qwen local agent

A coding and research agent that runs entirely on your Mac: a local Qwen model served by
[Ollama](https://ollama.com), with a chat window at `http://127.0.0.1:8484`, its own browser,
a terminal, file tools, subagents and MCP servers. Nothing is sent to a cloud model.

## Install

Needs macOS and [Homebrew](https://brew.sh). Clone it to `~/Projects/local-agent` and run the installer:

```bash
git clone https://github.com/Zrk1212/qwen-local-agent.git ~/Projects/local-agent
cd ~/Projects/local-agent
./install.sh --name "Your first name"
```

The installer never uses sudo and can be run again at any time. It picks a model that fits the
Mac's memory:

| Memory | Chat model | Download |
|---|---|---|
| 64 GB or more | `huihui_ai/Qwen3.8-abliterated:27b-q8_0` + `qwen2.5:14b-instruct` for subagents | 39 GB |
| 48 GB | `huihui_ai/Qwen3.8-abliterated:27b-q6_K` + `qwen2.5:7b-instruct` | 28 GB |
| 32 GB | `huihui_ai/Qwen3.8-abliterated:27b-q4_K_M` | 18 GB |
| 24 GB | `huihui_ai/Qwen3.8-abliterated:27b-q3_K` | 14 GB |
| 16 GB | `huihui_ai/qwen2.5-abliterate:14b` | 9 GB |
| 8 GB | `huihui_ai/qwen2.5-abliterate:7b-instruct` | 4.7 GB |

Pass `--model <name>` to choose a different one, or `--skip-models` to skip the downloads.

## Use

- Double-click **Qwen** in `~/Applications`, or run `qwen-ui` (`qwen-ui --restart` after changing settings).
- `qwen` is the terminal chat (web tools only, no shell).
- Each chat has a permission mode: plan, ask, auto-edit or full. Start with **ask**.

## Safety

- Commands, browser actions that can send data (open a page, click, type, press a key) and file changes ask first.
  **auto-edit** stops asking for file changes inside the chat's working folder; **full** stops asking for almost everything.
- Some things ask in every mode and can't be always-allowed: files that may hold passwords or keys, shell startup
  files, LaunchAgents, `~/.local/bin`, git hooks, Qwen's own code and settings, and pages on this Mac or the home network.
- The browser only opens http(s) pages and can never open Qwen's own server or Ollama. The page reader checks every redirect.
- "Always allow" covers a command by its first word only when the command is plain. Anything with `$`, backticks,
  redirects, parentheses or a `VAR=` prefix is allowed only as that exact text.
- The server answers only a window opened by `qwen-ui`, which signs it in with a one-time code; the lasting key lives in `.token`, readable only by you.
- The password-file check on terminal commands reads the command as text. It catches the plain cases, not every
  way a shell can spell a path, so read commands before you approve them.

## Where things live

| Path | What |
|---|---|
| `app/` | The server (`server.py`), tools, injection guard, MCP client and the web UI in `static/` |
| `chat.py` | Terminal chat; the server reuses its web, memory and knowledge tools |
| `agent.py`, `desktop_agent.py` | Optional browser-use and screen-clicking agents |
| `local.env` | This Mac's model names and the user's name (written by the installer) |
| `settings.json`, `AGENTS.md`, `mcp.json`, `commands/` | Settings, standing instructions, MCP servers and slash commands (created on first run, editable in Settings) |
| `chats/`, `workspace/`, `memory.md`, `knowledge/` | Your data. Not in git. |

Logs: `~/Library/Logs/qwen-ui.log` and `~/Library/Logs/ollama-serve.log`.

## Uninstall

```bash
rm -rf ~/Projects/local-agent ~/Applications/Qwen.app ~/.local/bin/qwen-ui ~/.local/bin/qwen
```

Models are removed with `ollama rm <name>` (`ollama list` shows them).
