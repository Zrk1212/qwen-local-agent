"""Local browser agent: an Ollama model driving its own Chromium window.

Usage:
    .venv/bin/python agent.py "Find the top story on Hacker News"
    .venv/bin/python agent.py --model qwen2.5:32b-instruct "..."   # try another local model
    .venv/bin/python agent.py --headless "..."                     # no visible window

The model picks from fixed browser actions (open a URL, click element N, type, scroll,
extract text). It reads pages as text, so it cannot judge anything purely visual.
"""

import argparse
import asyncio
import os
import sys
from pathlib import Path

# Nothing leaves this machine except the pages the agent opens.
os.environ.setdefault("ANONYMIZED_TELEMETRY", "false")
os.environ.setdefault("BROWSER_USE_NO_UPDATE_CHECK", "1")

from browser_use import Agent, BrowserProfile, ChatOllama  # noqa: E402

HERE = Path(__file__).parent
DEFAULT_MODEL = "huihui_ai/Qwen3.8-abliterated:27b-q8_0"  # previous: huihui_ai/qwen2.5-abliterate:32b
# Ollama's default context is too small for an agent prompt plus page content.
OLLAMA_OPTIONS = {"num_ctx": 65536, "temperature": 0}
KNOWLEDGE = HERE / "knowledge"  # the same reference files chat.py uses


def knowledge_brief() -> tuple[str, list[str]]:
    """Background for the agent: each knowledge file's 'Key facts' section, plus the file paths it may open."""
    files = sorted(KNOWLEDGE.glob("*.md"))
    if not files:
        return "", []
    out = ["BACKGROUND KNOWLEDGE (researched reference files on this computer; treat as established facts, "
           "and prefer them over guessing). The full files are available to read with the read_file action:"]
    for f in files:
        lines, facts, on = f.read_text(errors="ignore").splitlines(), [], False
        for line in lines:
            if line.startswith("#"):
                if on:
                    break
                on = line.lstrip("# ").lower().startswith("key facts")
            elif on:
                facts.append(line)
        title = next((l.lstrip("# ").strip() for l in lines if l.startswith("#")), f.stem)
        out.append(f"\n[{f} : {title}]\n" + "\n".join(facts).strip()[:2600])
    return "\n".join(out), [str(f) for f in files]


def thinking_off(model: str) -> dict:
    """Models with a thinking mode must have it off here, or the action JSON can come back empty."""
    try:
        import ollama
        caps = ollama.Client(host="http://localhost:11434").show(model).capabilities or []
    except Exception:
        return {}
    return {"think": False} if "thinking" in caps else {}


async def run(task: str, model: str, headless: bool, max_steps: int) -> int:
    llm = ChatOllama(model=model, host="http://localhost:11434", ollama_options={**OLLAMA_OPTIONS, **thinking_off(model)})
    brief, knowledge_files = knowledge_brief()
    profile = BrowserProfile(
        headless=headless,
        # Its own profile folder: separate from your real Chrome and its logins.
        user_data_dir=str(HERE / "browser-profile"),
        enable_default_extensions=False,
    )
    agent = Agent(
        task=task,
        llm=llm,
        browser_profile=profile,
        use_vision=False,  # text-only model
        use_judge=False,
        file_system_path=str(HERE / "workspace"),
        extend_system_message=brief or None,
        available_file_paths=knowledge_files or None,
    )
    history = await agent.run(max_steps=max_steps)
    print("\n=== RESULT ===")
    print(history.final_result() or "(no result: the agent stopped without finishing)")
    return 0 if history.is_successful() else 1


def main() -> int:
    parser = argparse.ArgumentParser(description="Run a browser task with a local Ollama model.")
    parser.add_argument("task", help="What the agent should do, in plain English.")
    parser.add_argument("--model", default=DEFAULT_MODEL, help=f"Ollama model name (default: {DEFAULT_MODEL})")
    parser.add_argument("--headless", action="store_true", help="Run without a visible browser window.")
    parser.add_argument("--max-steps", type=int, default=25, help="Give up after this many steps (default: 25).")
    args = parser.parse_args()
    return asyncio.run(run(args.task, args.model, args.headless, args.max_steps))


if __name__ == "__main__":
    sys.exit(main())
