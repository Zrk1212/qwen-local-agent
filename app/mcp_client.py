"""MCP client: connects Qwen Code to Model Context Protocol servers.

Config is a Claude-Desktop-style JSON file (mcp.json):
    {"mcpServers": {
        "name": {"command": "npx", "args": [...], "env": {...}},          # local (stdio) server
        "other": {"url": "https://.../mcp", "headers": {...}},            # remote (streamable HTTP; "type": "sse" for SSE)
    }}
Extra keys Qwen Code understands: "disabled": true, "autoApprove": true (its tools run without
asking, like read-only tools), "description".

Each server runs in its own task on one asyncio loop in a background thread; tools are exposed to
the agent as mcp__<server>__<tool>.
"""

import asyncio
import json
import os
import re
import threading
import time
from contextlib import AsyncExitStack
from pathlib import Path

LOG = Path.home() / "Library" / "Logs" / "qwen-mcp.log"
PATH = "/opt/homebrew/bin:/usr/local/bin:" + os.environ.get("PATH", "/usr/bin:/bin")


def attr(obj, *names, default=None):
    """Read a field under either its MCP v1 (camelCase) or v2 (snake_case) name."""
    for n in names:
        v = getattr(obj, n, None)
        if v is not None:
            return v
    return default


def safe(s: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_-]", "_", s)


class MCPManager:
    def __init__(self, config_path: Path, images_dir: Path):
        self.path = config_path
        self.images = images_dir
        self.servers: dict[str, dict] = {}
        self.loop = asyncio.new_event_loop()
        threading.Thread(target=self.loop.run_forever, daemon=True, name="qwen-mcp").start()

    # -------------------------------------------------------------- config
    def config(self) -> dict:
        try:
            data = json.loads(self.path.read_text())
            return data.get("mcpServers", data) if isinstance(data, dict) else {}
        except FileNotFoundError:
            return {}

    def save_config(self, servers: dict) -> None:
        self.path.write_text(json.dumps({"mcpServers": servers}, indent=2) + "\n")

    # ----------------------------------------------------------- lifecycle
    def start_all(self) -> None:
        cfg = self.config()
        for name in list(self.servers):
            if name not in cfg or cfg[name].get("disabled"):
                self.stop(name)
                self.servers.pop(name, None)
        for name, c in cfg.items():
            if not c.get("disabled"):
                cur = self.servers.get(name)
                if cur and cur["config"] == c and cur["status"] in ("connected", "connecting"):
                    continue
                self.restart(name)

    def restart(self, name: str) -> None:
        self.stop(name)
        c = self.config().get(name)
        if not c:
            return
        srv = {"config": c, "status": "connecting", "error": "", "tools": [], "session": None, "stop": None, "since": time.time()}
        self.servers[name] = srv
        asyncio.run_coroutine_threadsafe(self._serve(name, srv), self.loop)

    def stop(self, name: str) -> None:
        srv = self.servers.get(name)
        if srv and srv.get("stop"):
            self.loop.call_soon_threadsafe(srv["stop"].set)

    async def _serve(self, name: str, srv: dict) -> None:
        from mcp import ClientSession, StdioServerParameters
        from mcp.client.stdio import stdio_client
        c = srv["config"]
        srv["stop"] = asyncio.Event()
        try:
            async with AsyncExitStack() as stack:
                if c.get("url"):
                    headers = {k: str(v) for k, v in (c.get("headers") or {}).items()}
                    if c.get("type") == "sse":
                        from mcp.client.sse import sse_client
                        read, write = await stack.enter_async_context(sse_client(c["url"], headers=headers))
                    else:
                        from mcp.client import streamable_http as sh
                        if hasattr(sh, "streamable_http_client"):  # mcp >= 2: headers go on the http client
                            from mcp.shared._httpx_utils import create_mcp_http_client
                            http = await stack.enter_async_context(create_mcp_http_client(headers=headers))
                            streams = await stack.enter_async_context(sh.streamable_http_client(c["url"], http_client=http))
                        else:
                            streams = await stack.enter_async_context(sh.streamablehttp_client(c["url"], headers=headers))
                        read, write = streams[0], streams[1]
                else:
                    env = {**os.environ, "PATH": PATH, **{k: str(v) for k, v in (c.get("env") or {}).items()}}
                    params = StdioServerParameters(command=c["command"], args=[str(a) for a in c.get("args", [])], env=env,
                                                   cwd=c.get("cwd") or str(Path.home()))
                    errlog = stack.enter_context(LOG.open("a"))
                    read, write = await stack.enter_async_context(stdio_client(params, errlog=errlog))
                session = await stack.enter_async_context(ClientSession(read, write))
                await asyncio.wait_for(session.initialize(), 90)
                listed = await asyncio.wait_for(session.list_tools(), 30)
                srv["tools"] = [{"name": t.name, "description": (t.description or "")[:1500],
                                 "schema": attr(t, "input_schema", "inputSchema", default={"type": "object"}),
                                 "readonly": bool(attr(attr(t, "annotations"), "read_only_hint", "readOnlyHint"))} for t in listed.tools]
                srv["session"] = session
                srv["status"] = "connected"
                await srv["stop"].wait()
                srv["status"] = "stopped"
        except BaseException as e:  # noqa: BLE001 - anyio wraps errors in ExceptionGroups
            inner = e
            while hasattr(inner, "exceptions") and inner.exceptions:
                inner = inner.exceptions[0]
            srv["status"] = "error"
            srv["error"] = f"{type(inner).__name__}: {inner}"[:400]
        finally:
            srv["session"] = None

    # ---------------------------------------------------------------- tools
    def status(self) -> list[dict]:
        out = []
        for name, c in self.config().items():
            srv = self.servers.get(name, {})
            out.append({"name": name, "disabled": bool(c.get("disabled")), "autoApprove": bool(c.get("autoApprove")),
                        "description": c.get("description", ""), "kind": "remote" if c.get("url") else "local",
                        "target": c.get("url") or " ".join([c.get("command", "")] + [str(a) for a in c.get("args", [])]),
                        "status": "disabled" if c.get("disabled") else srv.get("status", "stopped"),
                        "error": srv.get("error", ""), "tools": [t["name"] for t in srv.get("tools", [])]})
        return out

    def tools(self) -> dict:
        """name -> (fn, spec, group, label), in the same shape as tools.TOOLS."""
        out = {}
        for sname, srv in list(self.servers.items()):
            if srv.get("status") != "connected":
                continue
            auto = srv["config"].get("autoApprove")
            for t in srv["tools"]:
                full = f"mcp__{safe(sname)}__{safe(t['name'])}"[:64]
                schema = dict(t["schema"]) if isinstance(t["schema"], dict) else {"type": "object"}
                schema.setdefault("type", "object")
                schema.setdefault("properties", {})
                spec = {"type": "function", "function": {"name": full, "description": f"[MCP: {sname}] {t['description']}", "parameters": schema}}
                group = "read" if (auto or t["readonly"]) else "exec"
                out[full] = (self._caller(sname, t["name"]), spec, group, f"{sname}")
        return out

    def _caller(self, server: str, tool: str):
        def call(ctx, **args):
            return self.call(server, tool, args)
        return call

    def call(self, server: str, tool: str, args: dict, timeout: int = 180) -> str:
        srv = self.servers.get(server)
        if not srv or not srv.get("session"):
            return f"Error: MCP server {server} is not connected."
        fut = asyncio.run_coroutine_threadsafe(srv["session"].call_tool(tool, args), self.loop)
        try:
            res = fut.result(timeout)
        except TimeoutError:
            fut.cancel()
            return f"Error: {server}.{tool} took longer than {timeout}s."
        except Exception as e:  # noqa: BLE001
            return f"Error: {server}.{tool} failed: {type(e).__name__}: {e}"
        parts = []
        for item in res.content or []:
            kind = getattr(item, "type", "")
            if kind == "text":
                parts.append(item.text)
            elif kind == "image":
                import base64
                import uuid
                self.images.mkdir(parents=True, exist_ok=True)
                ext = (attr(item, "mime_type", "mimeType") or "image/png").split("/")[-1].split(";")[0]
                p = self.images / f"mcp-{uuid.uuid4().hex[:8]}.{ext}"
                p.write_bytes(base64.b64decode(item.data))
                parts.append(f"[image saved to {p}; use look_at_image to see it]")
            elif kind == "resource":
                r = item.resource
                parts.append(getattr(r, "text", None) or f"[resource {getattr(r, 'uri', '')}]")
            else:
                parts.append(str(item)[:2000])
        text = "\n".join(parts) or "(no content)"
        return ("Error: " + text) if attr(res, "is_error", "isError") else text
