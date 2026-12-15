"""Qwen's own browser: a Playwright Chromium with its own profile, run on one dedicated thread.

Playwright's sync API must stay on the thread that started it, so every call is queued
to that thread. After each action the page is screenshotted for the app's Browser panel.
"""

import queue
import threading
import time
from pathlib import Path

import os
DATA = Path(os.environ.get("QWEN_DATA") or Path(__file__).resolve().parent.parent) / "workspace" / "browser"
PROFILE = DATA / "profile"
SHOT = DATA / "latest.jpg"
VIEW = {"width": 1280, "height": 800}

# Marks visible interactive elements with data-qref and returns a compact list of them.
SNAPSHOT_JS = r"""
(maxText) => {
  document.querySelectorAll('[data-qref]').forEach(e => e.removeAttribute('data-qref'));
  const sel = 'a[href],button,input,textarea,select,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=option],[contenteditable=""],[contenteditable=true],[onclick],[tabindex]:not([tabindex="-1"])';
  const out = []; let n = 0;
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect(), st = getComputedStyle(el);
    if (r.width < 2 || r.height < 2 || st.visibility === 'hidden' || st.display === 'none' || st.opacity === '0') continue;
    if (r.bottom < -300 || r.top > innerHeight * 3) continue;
    n += 1; el.setAttribute('data-qref', n);
    const tag = el.tagName.toLowerCase(), role = el.getAttribute('role');
    let kind = role || tag; if (tag === 'input') kind = 'input:' + (el.type || 'text');
    let label = (el.getAttribute('aria-label') || el.innerText || el.value || el.placeholder || el.title || el.alt || el.name || '').replace(/\s+/g, ' ').trim().slice(0, 90);
    if (tag === 'input' && el.placeholder && !label.includes(el.placeholder)) label += ` (placeholder: ${el.placeholder})`;
    if (tag === 'a') { const h = el.getAttribute('href') || ''; if (h && !h.startsWith('javascript')) label += `  -> ${h.slice(0, 80)}`; }
    const off = r.top > innerHeight ? ' [below fold]' : '';
    out.push(`[${n}] ${kind} "${label}"${off}`);
    if (n >= 250) break;
  }
  const text = (document.body?.innerText || '').replace(/\n{3,}/g, '\n\n').slice(0, maxText);
  return {title: document.title, url: location.href, elements: out.join('\n'), text, scrollY: Math.round(scrollY), height: document.body?.scrollHeight || 0};
}
"""


class Browser:
    def __init__(self, on_update=None):
        self.jobs: queue.Queue = queue.Queue()
        self.on_update = on_update  # called with {"url", "title", "ts"} after each action
        self.page = None
        self.state = {"url": "", "title": "", "ts": 0}
        threading.Thread(target=self._loop, daemon=True, name="qwen-browser").start()

    # ------------------------------------------------------------- plumbing
    def _loop(self):
        from playwright.sync_api import sync_playwright
        pw = ctx = None
        while True:
            fn, args, box, done = self.jobs.get()
            try:
                if ctx is None:
                    PROFILE.mkdir(parents=True, exist_ok=True)
                    pw = sync_playwright().start()
                    ctx = pw.chromium.launch_persistent_context(
                        str(PROFILE), headless=True, viewport=VIEW, device_scale_factor=1,
                        user_agent="Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36")
                    self.ctx = ctx
                    self.page = ctx.pages[0] if ctx.pages else ctx.new_page()
                    ctx.on("page", self._new_page)
                box["result"] = fn(*args)
            except Exception as e:
                box["error"] = f"{type(e).__name__}: {str(e).splitlines()[0][:300]}"
                if "closed" in str(e).lower():  # browser died: restart on next call
                    try:
                        pw and pw.stop()
                    except Exception:
                        pass
                    pw = ctx = None
            finally:
                done.set()

    def _new_page(self, page):
        self.page = page  # follow links that open a new tab

    def call(self, fn, *args, timeout=90):
        box, done = {}, threading.Event()
        self.jobs.put((fn, args, box, done))
        if not done.wait(timeout):
            return "Error: the browser did not respond in time."
        if "error" in box:
            return "Error: " + box["error"]
        return box["result"]

    def _settle(self):
        try:
            self.page.wait_for_load_state("domcontentloaded", timeout=8000)
            self.page.wait_for_load_state("networkidle", timeout=2500)
        except Exception:
            pass

    def _shot(self):
        DATA.mkdir(parents=True, exist_ok=True)
        try:
            self.page.screenshot(path=str(SHOT), type="jpeg", quality=70)
        except Exception:
            return
        self.state = {"url": self.page.url, "title": self.page.title(), "ts": time.time()}
        if self.on_update:
            self.on_update(dict(self.state))

    def _snapshot(self, max_text=6000):
        s = self.page.evaluate(SNAPSHOT_JS, max_text)
        where = f"scrolled {s['scrollY']}px of {s['height']}px"
        return (f"URL: {s['url']}\nTitle: {s['title']}\n({where})\n\nInteractive elements (use the number as ref):\n"
                f"{s['elements'] or '(none found)'}\n\nVisible text:\n{s['text']}")

    def _el(self, ref):
        loc = self.page.locator(f'[data-qref="{int(ref)}"]').first
        if loc.count() == 0:
            raise ValueError(f"no element [{ref}] — call browser_snapshot to get fresh numbers")
        return loc

    # ------------------------------------------------------------- actions
    def navigate(self, url):
        def go():
            u = url.strip()
            bad = u != "about:blank" and u.lower().startswith(("javascript:", "data:", "file:", "view-source:", "chrome:", "about:", "blob:", "vbscript:"))
            u = u if "://" in u or u == "about:blank" else "https://" + u
            if bad or (u != "about:blank" and not u.lower().startswith(("http://", "https://"))):
                return "Error: the browser only opens http(s) web pages, not files or internal browser pages."
            self.page.goto(u, timeout=30000, wait_until="domcontentloaded")
            self._settle(); self._shot()
            return self._snapshot()
        return self.call(go)

    def snapshot(self):
        def snap():
            if self.page.url in ("", "about:blank"):
                return "The browser is on a blank page. Use browser_navigate first."
            out = self._snapshot(); self._shot()
            return out
        return self.call(snap)

    def click(self, ref):
        def do():
            self._el(ref).click(timeout=8000)
            self._settle(); self._shot()
            return "Clicked.\n\n" + self._snapshot(3500)
        return self.call(do)

    def type(self, ref, text, submit=False):
        def do():
            el = self._el(ref)
            el.click(timeout=5000)
            try:
                el.fill(text, timeout=5000)
            except Exception:
                self.page.keyboard.type(text, delay=15)
            if submit:
                self.page.keyboard.press("Enter")
            self._settle(); self._shot()
            return ("Typed and submitted.\n\n" if submit else "Typed.\n\n") + self._snapshot(3500)
        return self.call(do)

    def press(self, key):
        def do():
            self.page.keyboard.press(key)
            self._settle(); self._shot()
            return f"Pressed {key}.\n\n" + self._snapshot(3500)
        return self.call(do)

    def scroll(self, direction="down"):
        def do():
            dy = {"up": -700, "down": 700, "top": -10**7, "bottom": 10**7}.get(direction, 700)
            self.page.mouse.wheel(0, dy)
            time.sleep(0.5); self._shot()
            return self._snapshot(4500)
        return self.call(do)

    def back(self):
        def do():
            self.page.go_back(timeout=15000)
            self._settle(); self._shot()
            return self._snapshot(3500)
        return self.call(do)

    def reload(self):
        def do():
            self.page.reload(timeout=20000)
            self._settle(); self._shot()
            return "Reloaded."
        return self.call(do)

    def screenshot(self, full_page=False):
        def do():
            path = DATA / f"shot-{int(time.time())}.png"
            self.page.screenshot(path=str(path), full_page=bool(full_page))
            self._shot()
            return str(path)
        return self.call(do)
