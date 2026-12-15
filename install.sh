#!/bin/bash
# Installs the Qwen local agent on a Mac. Safe to run again: every step skips what is already done.
#
#   ./install.sh [--name "First name"] [--model <ollama model>] [--skip-models]
#
# What it does, in order:
#   1. Checks the Mac (macOS, memory, free disk) and picks a model size that fits its memory.
#   2. Installs the tools it needs with Homebrew: ollama, uv, ripgrep, node, yt-dlp.
#   3. Builds a Python 3.12 environment in .venv and downloads a Chromium for the agent's browser.
#   4. Downloads the models with Ollama (the big step: 5 to 40 GB).
#   5. Writes local.env and settings.json, installs the `qwen-ui` and `qwen` commands
#      into ~/.local/bin and Qwen.app into ~/Applications.
#   6. Starts the server once and checks that it and the model both answer.
#
# It never uses sudo. Exit codes: 0 ok, 2 something the person has to do first (message says what),
# 1 any other failure.
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
NAME=""; MODEL_OVERRIDE=""; SKIP_MODELS="${QWEN_SKIP_MODELS:-}"
BIN_DIR="${QWEN_BIN_DIR:-$HOME/.local/bin}"
APP_DIR="${QWEN_APP_DIR:-$HOME/Applications}"
PORT="${QWEN_PORT:-8484}"
while [ $# -gt 0 ]; do
  case "$1" in
    --name) NAME="$2"; shift 2 ;;
    --model) MODEL_OVERRIDE="$2"; shift 2 ;;
    --skip-models) SKIP_MODELS=1; shift ;;
    -h|--help) sed -n 2,16p "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

say()  { printf '\n==> %s\n' "$*"; }
need() { printf '\nACTION NEEDED: %s\n' "$*" >&2; exit 2; }

# ---------------------------------------------------------------- 1. the Mac
[ "$(uname -s)" = "Darwin" ] || need "This installer only supports macOS."
RAM_GB=$(( $(sysctl -n hw.memsize) / 1073741824 ))
ARCH="$(uname -m)"
FREE_GB=$(df -g "$HOME" | awk 'NR==2 {print $4}')
say "Mac: $ARCH, ${RAM_GB} GB memory, ${FREE_GB} GB free disk"

# Model tiers. MAIN is the chat model, FAST runs the explore/research subagents ("" = reuse MAIN),
# CTX is the context window. Sizes are the download sizes on ollama.com.
if   [ "$RAM_GB" -ge 96 ]; then MAIN="huihui_ai/Qwen3.8-abliterated:27b-q8_0";   FAST="qwen2.5:14b-instruct"; CTX=262144; NEED_GB=45
elif [ "$RAM_GB" -ge 64 ]; then MAIN="huihui_ai/Qwen3.8-abliterated:27b-q8_0";   FAST="qwen2.5:14b-instruct"; CTX=65536;  NEED_GB=45
elif [ "$RAM_GB" -ge 48 ]; then MAIN="huihui_ai/Qwen3.8-abliterated:27b-q6_K";   FAST="qwen2.5:7b-instruct";  CTX=65536;  NEED_GB=33
elif [ "$RAM_GB" -ge 32 ]; then MAIN="huihui_ai/Qwen3.8-abliterated:27b-q4_K_M"; FAST="";                     CTX=32768;  NEED_GB=23
elif [ "$RAM_GB" -ge 24 ]; then MAIN="huihui_ai/Qwen3.8-abliterated:27b-q3_K";   FAST="";                     CTX=16384;  NEED_GB=19
elif [ "$RAM_GB" -ge 16 ]; then MAIN="huihui_ai/qwen2.5-abliterate:14b";         FAST="";                     CTX=16384;  NEED_GB=14
else                            MAIN="huihui_ai/qwen2.5-abliterate:7b-instruct"; FAST="";                     CTX=8192;   NEED_GB=10
fi
[ -n "$MODEL_OVERRIDE" ] && MAIN="$MODEL_OVERRIDE"
echo "    Chat model: $MAIN"
echo "    Subagent model: ${FAST:-same as chat model}"
echo "    Context window: $CTX tokens"
if [ -z "$SKIP_MODELS" ] && [ "$FREE_GB" -lt "$NEED_GB" ]; then
  need "About ${NEED_GB} GB of free disk is needed for the models and tools, and only ${FREE_GB} GB is free. Free up space, then run ./install.sh again."
fi

# ---------------------------------------------------------------- 2. tools
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v brew >/dev/null 2>&1; then
  need 'Homebrew is not installed, and installing it needs the Mac password, so a person has to do it.
Open the Terminal app, paste this line, press Return and follow its prompts:

  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"

When it finishes, run ./install.sh again.'
fi
say "Installing tools with Homebrew (skips any already installed)"
for pair in ollama:ollama uv:uv rg:ripgrep node:node yt-dlp:yt-dlp; do
  cmd="${pair%%:*}"; formula="${pair##*:}"
  if command -v "$cmd" >/dev/null 2>&1; then echo "    $cmd: already installed"
  else echo "    $cmd: installing"; brew install "$formula"; fi
done

# ---------------------------------------------------------------- 3. Python
say "Building the Python environment (.venv, Python 3.12)"
cd "$DIR"
[ -x .venv/bin/python ] || uv venv --python 3.12 .venv
if ! uv pip install --python .venv/bin/python -r requirements.lock; then
  echo "    The exact pinned set did not resolve on this Mac; installing the top-level pins instead."
  uv pip install --python .venv/bin/python -r requirements.txt
fi
say "Downloading Chromium for the agent's own browser"
.venv/bin/python -m playwright install chromium

# ---------------------------------------------------------------- 4. models
mkdir -p "$HOME/Library/Logs"
if ! curl -s -o /dev/null --max-time 2 http://127.0.0.1:11434/api/tags; then
  say "Starting Ollama"
  nohup ollama serve >> "$HOME/Library/Logs/ollama-serve.log" 2>&1 &
  i=0; while [ $i -lt 60 ] && ! curl -s -o /dev/null --max-time 1 http://127.0.0.1:11434/api/tags; do sleep 0.5; i=$((i+1)); done
  curl -s -o /dev/null --max-time 2 http://127.0.0.1:11434/api/tags || { echo "Ollama did not start. See ~/Library/Logs/ollama-serve.log" >&2; exit 1; }
fi
if [ -z "$SKIP_MODELS" ]; then
  say "Downloading models (this is the long step; it resumes if interrupted)"
  ollama pull "$MAIN"
  [ -n "$FAST" ] && ollama pull "$FAST"
else
  say "Skipping model downloads (--skip-models)"
fi

# ---------------------------------------------------------------- 5. settings and launchers
say "Writing settings"
if [ ! -f local.env ]; then
  { echo "# Per-machine settings for Qwen, read by the qwen-ui and qwen launchers. Edit, then run: qwen-ui --restart"
    echo "QWEN_MODEL=\"$MAIN\""
    echo "QWEN_FAST_MODEL=\"$FAST\""
    echo "QWEN_USER_NAME=\"$(printf '%s' "$NAME" | tr -d '"$`\\')\""
  } > local.env
  echo "    wrote local.env"
else
  echo "    local.env already exists; left alone"
fi
if [ ! -f settings.json ]; then
  printf '{"num_ctx": %s}\n' "$CTX" > settings.json
  echo "    wrote settings.json"
else
  echo "    settings.json already exists; left alone"
fi

say "Installing the qwen-ui and qwen commands and Qwen.app"
mkdir -p "$BIN_DIR" "$APP_DIR"
for f in qwen-ui qwen; do
  sed "s|__DIR__|$DIR|g" "bin/$f" > "$BIN_DIR/$f"; chmod +x "$BIN_DIR/$f"
done
rm -rf "$APP_DIR/Qwen.app"
cp -R mac/Qwen.app "$APP_DIR/Qwen.app"
printf '#!/bin/sh\nexec "%s/qwen-ui"\n' "$BIN_DIR" > "$APP_DIR/Qwen.app/Contents/MacOS/Qwen"
chmod +x "$APP_DIR/Qwen.app/Contents/MacOS/Qwen"
if [ "$BIN_DIR" = "$HOME/.local/bin" ] && ! grep -qs '\.local/bin' "$HOME/.zshrc"; then
  printf '\n# added by the Qwen installer\nexport PATH="$HOME/.local/bin:$PATH"\n' >> "$HOME/.zshrc"
  echo "    added ~/.local/bin to PATH in ~/.zshrc"
fi

# ---------------------------------------------------------------- 6. check it works
say "Checking the server"
URL="http://127.0.0.1:$PORT/"
STARTED=""
trap '[ -n "${STARTED:-}" ] && kill "$STARTED" 2>/dev/null || true' EXIT  # never leave the test server behind
if curl -s -o /dev/null --max-time 2 "$URL"; then
  echo "    a Qwen server is already running on port $PORT; checking that one"
else
  set -a; . ./local.env; set +a
  QWEN_PORT="$PORT" nohup .venv/bin/python app/server.py >> "$HOME/Library/Logs/qwen-ui.log" 2>&1 &
  STARTED=$!
  i=0; while [ $i -lt 120 ] && ! curl -s -o /dev/null --max-time 1 "$URL"; do sleep 0.25; i=$((i+1)); done
fi
OK=1
JAR="$(mktemp)"
KEY="$(.venv/bin/python -c 'import secrets; print(secrets.token_urlsafe(30))')"
(umask 077; printf '%s' "$KEY" > "${QWEN_DATA:-$DIR}/.nonce")
if curl -s -L --max-time 10 -c "$JAR" -b "$JAR" "$URL?k=$KEY" | grep -q 'id="greet"'; then echo "    server: OK ($URL)"; else echo "    server: FAILED. See ~/Library/Logs/qwen-ui.log"; OK=0; fi
rm -f "$JAR"
if [ -n "$STARTED" ]; then kill "$STARTED" 2>/dev/null || true; wait "$STARTED" 2>/dev/null || true; fi

if [ -z "$SKIP_MODELS" ]; then
  say "Checking the model (first load can take a minute)"
  REPLY=$(curl -s --max-time 300 http://127.0.0.1:11434/api/chat -d "{\"model\":\"$MAIN\",\"stream\":false,\"think\":false,\"options\":{\"num_ctx\":4096},\"messages\":[{\"role\":\"user\",\"content\":\"Reply with the single word: ready\"}]}" || true)
  if printf '%s' "$REPLY" | grep -q '"content"'; then echo "    model: OK"; else echo "    model: FAILED. Ollama said: $REPLY"; OK=0; fi
fi

[ "$OK" = 1 ] || { echo; echo "INSTALL FINISHED WITH ERRORS (see above)"; exit 1; }
cat <<EOF

INSTALL OK
  Open it:      double-click Qwen in ~/Applications (Finder > Go > Home > Applications), or run: qwen-ui
  Terminal chat: qwen
  Models:       $MAIN${FAST:+ + $FAST}
  Settings:     $DIR/local.env   (then: qwen-ui --restart)
  Logs:         ~/Library/Logs/qwen-ui.log
EOF
