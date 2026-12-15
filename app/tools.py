"""The agent's tools: terminal, files, search, its own browser, a plan, plus everything from chat.py.

Each tool is fn(ctx, **args) -> str. ctx gives the chat's folder (ctx.cwd), lets a tool
stream output to the window (ctx.emit) and tells it when the user pressed Stop (ctx.stopped()).

Safety: tools are sorted into read / edit / exec / browser groups. server.py asks the user
before edit and exec tools unless the chat's permission mode allows them. A few commands are
refused outright (sudo, wiping home or root, disk erase) and secret files always need a yes.
"""

import difflib
import fnmatch
import json
import os
import re
import shlex
import signal
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import chat  # noqa: E402

from browser import Browser  # noqa: E402

SHELLS = chat.WORKSPACE / "shells"
SHELLS.mkdir(parents=True, exist_ok=True)
OUT_LIMIT = 30000
ENV = {**os.environ, "PATH": "/opt/homebrew/bin:/usr/local/bin:" + os.environ.get("PATH", "/usr/bin:/bin"),
       "PAGER": "cat", "GIT_PAGER": "cat", "TERM": "dumb", "NO_COLOR": "1"}

browser_listeners: list = []
browser = Browser(on_update=lambda st: [f(st) for f in list(browser_listeners)])
background: dict[str, dict] = {}  # id -> {"proc", "log", "cmd", "cwd", "started"}

# ------------------------------------------------------------------ safety

BLOCKED = [
    (r"(^|[;&|`(]\s*|\s)sudo\b", "sudo is not allowed: the app never runs commands as administrator."),
    (r"\brm\s+(-[-\w]*\s+)*[\"']?(/|~|\$HOME|\$\{HOME\}|/Users/?[^/\s\"']*|/System|/Applications|/Library|/private|/usr|/bin|/etc)/?(\*|\.)?[\"']?(\s|$|[;&|)])",
     "Refusing to delete a whole system or home folder."),
    (r"\b(mkfs|newfs_\w+|fdisk)\b|\bdiskutil\s+(erase|partition|zero|secureErase|apfs\s+delete)", "Disk formatting and erasing commands are blocked."),
    (r"\bdd\b[^|;]*\bof=/dev/", "Writing raw disks is blocked."),
    (r":\(\)\s*\{\s*:\|:&\s*\};:", "Fork bombs are blocked."),
    (r"\b(csrutil|spctl\s+--master-disable|nvram)\b", "Changing system security settings is blocked."),
    (r"\bsecurity\s+(find|dump|export)-\w*(password|keychain|identity|certificate)", "Reading the macOS Keychain is blocked."),
    (r"\bosascript\b.*\b(keystroke|password)\b", "Scripting keystrokes or passwords is blocked."),
]
SECRET_PATH = re.compile(r"(/\.ssh/|/\.aws/|/\.gnupg/|/\.netrc$|/Library/Keychains/|/Cookies$|Login Data|/\.config/gh/|"
                         r"(^|/)\.env(\.[\w.-]+)?$|id_(rsa|ed25519|ecdsa)|\.pem$|\.p12$|credentials(\.json)?$|secrets?\.(json|ya?ml|toml)$)", re.I)


APP_PORTS = {int(os.environ.get("QWEN_PORT") or 8484), 11434}  # this app and Ollama: never browsable by the agent


def url_check(url: str) -> tuple[str, str]:
    """Judge a URL the agent wants its browser to open. Returns (verdict, message):
    "block" = never, "ask" = only with the user's OK (this Mac or the home network), "" = fine."""
    import ipaddress
    import socket
    from urllib.parse import urlparse
    u = url.strip()
    if u == "about:blank":
        return "", ""
    if re.match(r"(?i)(javascript|data|file|view-source|chrome|about|blob|vbscript):", u):
        return "block", "Error: the browser only opens http(s) web pages, not files or internal browser pages."
    if "://" not in u:
        u = "https://" + u
    # Refuse spellings that this check and the browser could read differently: backslashes, spaces, control
    # characters, and a "user@" part in front of the host.
    if re.search(r"[\\\s\x00-\x1f\x7f]", u):
        return "block", "Error: that address contains characters the browser tool doesn't accept."
    p = urlparse(u)
    if p.scheme not in ("http", "https") or not p.hostname:
        return "block", "Error: the browser only opens http(s) web pages, not files or internal browser pages."
    if "@" in p.netloc:
        return "block", "Error: addresses with a user name in front of the site (user@site) aren't accepted."
    try:
        port = p.port or (443 if p.scheme == "https" else 80)
        ips = [ipaddress.ip_address(i[4][0]) for i in socket.getaddrinfo(p.hostname, None)]
    except (socket.gaierror, ValueError, UnicodeError):
        return "ask", "Open an address that couldn't be checked"  # unknown is not the same as safe
    if all(ip.is_global for ip in ips):
        return "", ""
    if any(ip.is_loopback or ip.is_unspecified for ip in ips) and port in APP_PORTS:
        return "block", "Error: Qwen's browser can't open Qwen's own server or Ollama."
    return "ask", "Open a page on this Mac or your home network"


def blocked_reason(command: str) -> str | None:
    for pat, why in BLOCKED:
        if re.search(pat, command):
            return why
    return None


def is_secret(path: str) -> bool:
    return bool(SECRET_PATH.search(str(path)))


# ------------------------------------------------------------------ helpers

def resolve(ctx, path: str) -> Path:
    p = Path(os.path.expanduser(str(path).strip()))
    return (p if p.is_absolute() else Path(ctx.cwd) / p).resolve()


def clip(text: str, limit: int = OUT_LIMIT) -> str:
    if len(text) <= limit:
        return text
    half = limit // 2
    return text[:half] + f"\n\n... [{len(text) - limit:,} characters cut] ...\n\n" + text[-half:]


def diff_text(old: str, new: str, path: Path) -> str:
    lines = list(difflib.unified_diff(old.splitlines(), new.splitlines(), f"a/{path.name}", f"b/{path.name}", n=2, lineterm=""))
    return "\n".join(lines[2:]) if lines else ""


# ----------------------------------------------------------------- terminal

def bash(ctx, command: str, timeout: int = 120, run_in_background: bool = False, description: str = "") -> str:
    why = blocked_reason(command)
    if why:
        return f"Error: {why}"
    if run_in_background:
        sid = uuid.uuid4().hex[:6]
        log = SHELLS / f"{sid}.log"
        f = log.open("wb")
        proc = subprocess.Popen(["/bin/zsh", "-c", command], cwd=ctx.cwd, env=ENV, stdout=f, stderr=subprocess.STDOUT,
                                stdin=subprocess.DEVNULL, start_new_session=True)
        background[sid] = {"proc": proc, "log": log, "cmd": command, "cwd": ctx.cwd, "started": time.time(), "read": 0}
        time.sleep(1.5)
        head = log.read_text(errors="replace")[-2000:]
        return (f"Started in the background as shell {sid} (pid {proc.pid}). Use shell_output with id {sid} to check it, "
                f"shell_kill to stop it.\nFirst output:\n{head or '(none yet)'}")

    timeout = max(1, min(int(timeout or 120), 600))
    marker = f"__QWEN_CWD_{uuid.uuid4().hex[:8]}__"
    script = f"{command}\n__qrc=$?\nprintf '\\n{marker}%s' \"$PWD\"\nexit $__qrc"
    proc = subprocess.Popen(["/bin/zsh", "-c", script], cwd=ctx.cwd, env=ENV, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                            stdin=subprocess.DEVNULL, start_new_session=True, text=True, errors="replace", bufsize=1)
    out, start, killed = [], time.time(), ""
    reader_done = threading.Event()

    def reader():
        for line in proc.stdout:
            out.append(line)
            if marker not in line:
                ctx.emit({"type": "tool_output", "text": line})
        reader_done.set()

    threading.Thread(target=reader, daemon=True).start()
    while proc.poll() is None:
        if ctx.stopped():
            killed = "stopped by the user"
        elif time.time() - start > timeout:
            killed = f"timed out after {timeout}s (use run_in_background for long jobs)"
        if killed:
            try:
                os.killpg(proc.pid, signal.SIGTERM)
                time.sleep(0.5)
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            break
        time.sleep(0.05)
    reader_done.wait(3)
    text = "".join(out)
    if marker in text:
        text, _, new_cwd = text.rpartition(marker)
        new_cwd = new_cwd.strip()
        if new_cwd and Path(new_cwd).is_dir():
            ctx.set_cwd(new_cwd)
    text = text.rstrip("\n")
    code = proc.returncode
    tail = f"\n[{killed}]" if killed else (f"\n[exit code {code}]" if code else "")
    return clip(text or "(no output)") + tail


def shell_output(ctx, id: str) -> str:
    sh = background.get(id)
    if not sh:
        return "Error: no background shell with that id. Running: " + (", ".join(background) or "none")
    text = sh["log"].read_text(errors="replace")
    new = text[sh["read"]:]
    sh["read"] = len(text)
    status = "running" if sh["proc"].poll() is None else f"finished (exit code {sh['proc'].returncode})"
    return f"Shell {id}: {status}\nCommand: {sh['cmd']}\nNew output:\n{clip(new, 12000) or '(nothing new)'}"


def shell_kill(ctx, id: str) -> str:
    sh = background.get(id)
    if not sh:
        return "Error: no background shell with that id."
    try:
        os.killpg(sh["proc"].pid, signal.SIGTERM)
    except ProcessLookupError:
        pass
    return f"Stopped shell {id}."


# -------------------------------------------------------------------- files

TEXT_LIMIT_LINES = 2000


def read_file(ctx, path: str, offset: int = 1, limit: int = TEXT_LIMIT_LINES) -> str:
    p = resolve(ctx, path)
    if not p.exists():
        return f"Error: {p} does not exist."
    if p.is_dir():
        return list_dir(ctx, str(p))
    ext = p.suffix.lower()
    if ext in {".png", ".jpg", ".jpeg", ".gif", ".webp", ".heic", ".bmp"}:
        chat.attached.add(p)
        return chat.look_at_image(str(p))
    if ext in (".pdf", ".docx"):
        return clip(chat.file_text(p))
    if p.stat().st_size > 20_000_000:
        return f"Error: {p.name} is {p.stat().st_size / 1e6:.0f} MB; use bash with head/grep instead."
    raw = p.read_bytes()
    if b"\0" in raw[:4096]:
        return f"Error: {p.name} is a binary file."
    lines = raw.decode(errors="replace").splitlines()
    offset, limit = max(1, int(offset or 1)), max(1, int(limit or TEXT_LIMIT_LINES))
    chunk = lines[offset - 1: offset - 1 + limit]
    body = "\n".join(f"{i:>6}\t{l[:2000]}" for i, l in enumerate(chunk, offset))
    more = f"\n[showing lines {offset}-{offset + len(chunk) - 1} of {len(lines)}]" if len(lines) > len(chunk) else ""
    return clip(body or "(empty file)") + more


def write_file(ctx, path: str, content: str) -> str:
    p = resolve(ctx, path)
    old = p.read_text(errors="replace") if p.is_file() else ""
    checkpoint(ctx, p)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(content)
    d = diff_text(old, content, p)
    ctx.emit({"type": "diff", "path": str(p), "diff": d[:20000], "created": not old})
    n = content.count("\n") + 1
    return f"{'Updated' if old else 'Created'} {p} ({n} lines)."


def edit_file(ctx, path: str, old_string: str, new_string: str, replace_all: bool = False) -> str:
    p = resolve(ctx, path)
    if not p.is_file():
        return f"Error: {p} does not exist. Use write_file to create it."
    text = p.read_text(errors="replace")
    count = text.count(old_string)
    if count == 0:
        return "Error: old_string was not found. Read the file again and copy the exact text, including indentation."
    if count > 1 and not replace_all:
        return f"Error: old_string appears {count} times. Include more surrounding lines to make it unique, or set replace_all."
    new = text.replace(old_string, new_string) if replace_all else text.replace(old_string, new_string, 1)
    checkpoint(ctx, p)
    p.write_text(new)
    d = diff_text(text, new, p)
    ctx.emit({"type": "diff", "path": str(p), "diff": d[:20000], "created": False})
    return f"Edited {p} ({count if replace_all else 1} replacement{'s' if replace_all and count > 1 else ''})."


def multi_edit(ctx, path: str, edits: list) -> str:
    """Several exact replacements in one file, applied in order; all or nothing."""
    p = resolve(ctx, path)
    if not p.is_file():
        return f"Error: {p} does not exist. Use write_file to create it."
    text = p.read_text(errors="replace")
    new = text
    for i, e in enumerate(edits or [], 1):
        old_s, new_s = str(e.get("old_string", "")), str(e.get("new_string", ""))
        n = new.count(old_s) if old_s else 0
        if n == 0:
            return f"Error: edit {i}: old_string was not found (no edits were made). Read the file again and copy the exact text."
        if n > 1 and not e.get("replace_all"):
            return f"Error: edit {i}: old_string appears {n} times (no edits were made). Add surrounding lines or set replace_all."
        new = new.replace(old_s, new_s) if e.get("replace_all") else new.replace(old_s, new_s, 1)
    checkpoint(ctx, p)
    p.write_text(new)
    d = diff_text(text, new, p)
    ctx.emit({"type": "diff", "path": str(p), "diff": d[:20000], "created": False})
    return f"Edited {p} ({len(edits or [])} edits)."


def checkpoint(ctx, p: Path) -> None:
    fn = getattr(ctx, "checkpoint", None)
    if fn:
        fn(p)


SKIP_DIRS = {".git", "node_modules", ".venv", "venv", "__pycache__", ".next", "dist", "build", ".cache", "DerivedData", "Pods"}


def list_dir(ctx, path: str = ".") -> str:
    p = resolve(ctx, path)
    if not p.is_dir():
        return f"Error: {p} is not a folder."
    rows = []
    for e in sorted(p.iterdir(), key=lambda e: (not e.is_dir(), e.name.lower()))[:400]:
        if e.is_dir():
            rows.append(f"{e.name}/")
        else:
            try:
                size = e.stat().st_size
            except OSError:
                size = 0
            rows.append(f"{e.name}  ({size / 1024:.0f} KB)" if size >= 1024 else f"{e.name}  ({size} B)")
    return f"{p}\n" + ("\n".join(rows) or "(empty)")


def glob_files(ctx, pattern: str, path: str = ".") -> str:
    base = resolve(ctx, path)
    hits = []
    for root, dirs, files in os.walk(base):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS and not d.startswith(".")]
        for f in files:
            full = Path(root) / f
            rel = str(full.relative_to(base))
            if fnmatch.fnmatch(rel, pattern) or fnmatch.fnmatch(f, pattern):
                hits.append(full)
        if len(hits) > 2000:
            break
    hits.sort(key=lambda f: f.stat().st_mtime if f.exists() else 0, reverse=True)
    return "\n".join(str(h) for h in hits[:200]) + (f"\n[{len(hits)} matches, showing 200]" if len(hits) > 200 else "") if hits else "No files match."


def grep(ctx, pattern: str, path: str = ".", glob: str = "", ignore_case: bool = False, context: int = 0) -> str:
    cmd = ["rg", "--line-number", "--no-heading", "--color=never", "--max-columns=300", "-m", "50"]
    if ignore_case:
        cmd.append("-i")
    if context:
        cmd += ["-C", str(min(int(context), 5))]
    if glob:
        cmd += ["--glob", glob]
    cmd += ["--", pattern, str(resolve(ctx, path))]
    p = subprocess.run(cmd, capture_output=True, text=True, timeout=60, env=ENV)
    if p.returncode == 1:
        return "No matches."
    if p.returncode > 1:
        return "Error: " + p.stderr.strip()[:500]
    return clip(p.stdout, 20000)


# ------------------------------------------------------------- open on Mac

def open_on_mac(ctx, target: str) -> str:
    """Open a file, folder, app or URL in the normal macOS app (Finder, Preview, Safari...)."""
    t = target.strip()
    if re.match(r"^https?://", t):
        args = ["open", t]
    elif (resolve(ctx, t)).exists():
        args = ["open", str(resolve(ctx, t))]
    else:
        args = ["open", "-a", t]
    p = subprocess.run(args, capture_output=True, text=True, timeout=20)
    return "Opened." if p.returncode == 0 else "Error: " + (p.stderr.strip() or "could not open that")


# ------------------------------------------------------------------ browser

def browser_navigate(ctx, url: str) -> str:
    verdict, msg = url_check(url)
    if verdict == "block":
        return msg
    return browser.navigate(url)


def browser_snapshot(ctx) -> str:
    return browser.snapshot()


def browser_click(ctx, ref: int) -> str:
    return browser.click(ref)


def browser_type(ctx, ref: int, text: str, submit: bool = False) -> str:
    return browser.type(ref, text, submit)


def browser_press_key(ctx, key: str) -> str:
    return browser.press(key)


def browser_scroll(ctx, direction: str = "down") -> str:
    return browser.scroll(direction)


def browser_back(ctx) -> str:
    return browser.back()


def browser_screenshot(ctx, question: str = "", full_page: bool = False) -> str:
    path = browser.screenshot(full_page)
    if path.startswith("Error"):
        return path
    chat.attached.add(Path(path))
    seen = chat.look_at_image(path, question or "Describe what is on this web page screenshot: layout, key text, buttons, any errors or popups.")
    return f"Screenshot saved to {path}\n\n{seen}"


# --------------------------------------------------------------------- plan

def todo_write(ctx, todos: list) -> str:
    clean = []
    for t in todos or []:
        if isinstance(t, str):
            t = {"content": t, "status": "pending"}
        status = t.get("status", "pending")
        clean.append({"content": str(t.get("content", ""))[:200],
                      "status": status if status in ("pending", "in_progress", "completed") else "pending"})
    ctx.session["todos"] = clean
    ctx.emit({"type": "todos", "todos": clean})
    done = sum(t["status"] == "completed" for t in clean)
    return f"Plan updated ({done}/{len(clean)} done). Keep exactly one item in_progress while working."


# ------------------------------------------------- wrap chat.py's own tools

def _wrap(fn):
    def call(ctx, **kw):
        return fn(**kw)
    return call


def _spec(name, desc, props, required):
    return {"type": "function", "function": {"name": name, "description": desc, "parameters": {
        "type": "object", "required": required, "properties": props}}}


S = lambda d: {"type": "string", "description": d}  # noqa: E731
I = lambda d: {"type": "integer", "description": d}  # noqa: E731
B = lambda d: {"type": "boolean", "description": d}  # noqa: E731

# name -> (fn, spec, group, short label)
TOOLS: dict[str, tuple] = {
    "bash": (bash, _spec("bash",
        "Run a zsh command on the user's Mac in the chat's working folder. The folder persists between calls (cd works). "
        "Use for git, package managers, running scripts and tests, file operations, and system info. Output over 30k chars is cut. "
        "Avoid interactive commands (no vim, less, top); for servers or watchers set run_in_background.",
        {"command": S("The command to run"), "description": S("5-10 words on what it does, shown to the user"),
         "timeout": I("Seconds before it is stopped (default 120, max 600)"),
         "run_in_background": B("Start it and return right away; check it later with shell_output")}, ["command"]), "exec", "Bash"),
    "shell_output": (shell_output, _spec("shell_output", "Read new output from a background shell started by bash.",
        {"id": S("The shell id bash returned")}, ["id"]), "read", "Shell output"),
    "shell_kill": (shell_kill, _spec("shell_kill", "Stop a background shell.", {"id": S("The shell id")}, ["id"]), "exec", "Kill shell"),
    "read_file": (read_file, _spec("read_file",
        "Read a file with line numbers (also images, PDFs, Word files). Paths are relative to the working folder unless absolute. "
        "Always read a file before editing it.",
        {"path": S("File path"), "offset": I("First line to read (default 1)"), "limit": I("How many lines (default 2000)")}, ["path"]), "read", "Read"),
    "write_file": (write_file, _spec("write_file", "Create a file or replace its whole content. Prefer edit_file for changes to existing files.",
        {"path": S("File path"), "content": S("The complete file content")}, ["path", "content"]), "edit", "Write"),
    "edit_file": (edit_file, _spec("edit_file",
        "Replace an exact piece of text in a file. old_string must match the file exactly (including indentation) and be unique unless replace_all.",
        {"path": S("File path"), "old_string": S("Exact text to replace"), "new_string": S("Text to put in its place"),
         "replace_all": B("Replace every occurrence")}, ["path", "old_string", "new_string"]), "edit", "Edit"),
    "multi_edit": (multi_edit, _spec("multi_edit",
        "Make several exact replacements in one file at once (applied in order, all or nothing). Same rules as edit_file for each edit.",
        {"path": S("File path"), "edits": {"type": "array", "description": "The edits", "items": {"type": "object", "properties": {
            "old_string": S("Exact text to replace"), "new_string": S("Replacement"), "replace_all": B("Replace every occurrence")},
            "required": ["old_string", "new_string"]}}}, ["path", "edits"]), "edit", "Edit"),
    "list_dir": (list_dir, _spec("list_dir", "List a folder's files and subfolders.", {"path": S("Folder (default: working folder)")}, []), "read", "List"),
    "glob": (glob_files, _spec("glob", "Find files by name pattern, newest first, e.g. '*.py' or 'src/**/*.tsx'.",
        {"pattern": S("Glob pattern"), "path": S("Folder to search (default: working folder)")}, ["pattern"]), "read", "Glob"),
    "grep": (grep, _spec("grep", "Search file contents with ripgrep (regex). Returns path:line:text.",
        {"pattern": S("Regex to search for"), "path": S("File or folder (default: working folder)"),
         "glob": S("Only files matching this, e.g. '*.js'"), "ignore_case": B("Case-insensitive"),
         "context": I("Lines of context around each match (0-5)")}, ["pattern"]), "read", "Grep"),
    "open_on_mac": (open_on_mac, _spec("open_on_mac", "Open a file, folder, URL or app on the user's Mac in its normal app (Finder, Preview, Safari, Notes...).",
        {"target": S("Path, URL, or an app name like 'Notes'")}, ["target"]), "exec", "Open"),
    "browser_navigate": (browser_navigate, _spec("browser_navigate",
        "Open a URL in your own browser (a separate Chromium the user watches in the Browser panel). Returns the page's clickable "
        "elements, numbered, and its text. Use it for sites that need clicking, typing, logins or JavaScript; for just reading, read_page is faster.",
        {"url": S("URL to open")}, ["url"]), "browser", "Browser"),
    "browser_snapshot": (browser_snapshot, _spec("browser_snapshot", "Get the current browser page's numbered clickable elements and text.", {}, []), "read", "Snapshot"),
    "browser_click": (browser_click, _spec("browser_click", "Click an element by its number from the latest snapshot.",
        {"ref": I("Element number")}, ["ref"]), "browser", "Click"),
    "browser_type": (browser_type, _spec("browser_type", "Type into an input by its number; set submit to press Enter after.",
        {"ref": I("Element number"), "text": S("Text to type"), "submit": B("Press Enter afterwards")}, ["ref", "text"]), "browser", "Type"),
    "browser_press_key": (browser_press_key, _spec("browser_press_key", "Press a key in the browser, e.g. Enter, Escape, Tab, ArrowDown, Meta+A.",
        {"key": S("Key name")}, ["key"]), "browser", "Key"),
    "browser_scroll": (browser_scroll, _spec("browser_scroll", "Scroll the browser page.",
        {"direction": S("down, up, top or bottom")}, []), "browser", "Scroll"),
    "browser_back": (browser_back, _spec("browser_back", "Go back one page in the browser.", {}, []), "browser", "Back"),
    "browser_screenshot": (browser_screenshot, _spec("browser_screenshot",
        "Take a screenshot of the browser and look at it (for layout, images, charts, or when the snapshot text is not enough).",
        {"question": S("What you want to know about the page"), "full_page": B("Capture the whole page, not just the screen")}, []), "read", "Screenshot"),
    "todo_write": (todo_write, _spec("todo_write",
        "Keep a short plan for multi-step tasks (3+ steps). Send the whole list each time; statuses: pending, in_progress, completed. "
        "The user sees it in the Plan panel. Skip it for simple one-step questions.",
        {"todos": {"type": "array", "description": "The full plan", "items": {"type": "object", "properties": {
            "content": S("Short step, imperative"), "status": S("pending, in_progress or completed")}, "required": ["content", "status"]}}},
        ["todos"]), "read", "Plan"),
}

# chat.py tools: web, memory, notes, knowledge, vision, math
_GROUPS = {"web_search": ("read", "Web search"), "read_page": ("read", "Fetch"), "youtube_transcript": ("read", "YouTube"),
           "calculate": ("read", "Calculate"), "remember": ("edit", "Remember"), "save_note": ("edit", "Save note"),
           "read_note": ("read", "Read note"), "search_knowledge": ("read", "Knowledge"), "read_knowledge": ("read", "Knowledge"),
           "look_at_image": ("read", "Look")}
for _name, (_group, _label) in _GROUPS.items():
    _fn, _sp = {**chat.WEB_TOOLS, **chat.LOCAL_TOOLS}[_name]
    TOOLS[_name] = (_wrap(_fn), _sp, _group, _label)

WEB_ONLY = {"web_search", "read_page", "youtube_transcript", "browser_navigate", "browser_click", "browser_type",
            "browser_press_key", "browser_scroll", "browser_back", "browser_snapshot", "browser_screenshot"}


def summary(name: str, args: dict) -> str:
    """One line shown on the tool row, like Bash(git status)."""
    a = args or {}
    if name == "bash":
        return a.get("command", "")
    if name in ("read_file", "write_file", "edit_file", "multi_edit", "list_dir"):
        return a.get("path", ".")
    if name in ("glob", "grep"):
        return a.get("pattern", "") + (f"  in {a['path']}" if a.get("path") not in (None, "", ".") else "")
    if name == "browser_navigate":
        return a.get("url", "")
    if name in ("browser_click",):
        return f"[{a.get('ref')}]"
    if name == "browser_type":
        return f"[{a.get('ref')}] \"{str(a.get('text', ''))[:60]}\"" + (" ⏎" if a.get("submit") else "")
    if name == "todo_write":
        return f"{len(a.get('todos') or [])} steps"
    v = a.get("query") or a.get("url") or a.get("name") or a.get("expression") or a.get("fact") or a.get("source") or a.get("target") \
        or a.get("key") or a.get("direction") or a.get("id") or next(iter(a.values()), "")
    return str(v)


def touches_secret(ctx, name: str, args: dict) -> bool:
    if name in ("read_file", "write_file", "edit_file", "multi_edit", "list_dir", "grep", "glob"):
        return is_secret(resolve(ctx, args.get("path", ".")))
    if name == "bash":
        # Best effort only: this reads the command as text, so it catches the plain cases (and the same paths
        # written with quotes or backslashes), not every way a shell can spell a path. The real protection for
        # commands is that they need the user's OK in every mode except Full.
        cmd = re.sub(r"[\"'\\]", "", args.get("command", ""))
        return bool(SECRET_PATH.search(cmd.replace(" ", "/ ")))
    return False


def edit_outside(ctx, args: dict) -> bool:
    """True when a file-changing tool targets a path outside the chat's working folder."""
    if "path" not in args:
        return False
    p, base = resolve(ctx, args["path"]), Path(ctx.cwd).resolve()
    return base != p and base not in p.parents


def outside_folder(ctx, name: str, args: dict) -> bool:
    if name not in ("read_file", "list_dir", "grep", "glob"):
        return False
    p = resolve(ctx, args.get("path", "."))
    home_ok = Path(ctx.cwd).resolve()
    return home_ok != p and home_ok not in p.parents
