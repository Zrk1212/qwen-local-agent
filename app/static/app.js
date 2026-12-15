/* Qwen Code front end. Talks to server.py (same origin). */
"use strict";
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const api = (url, opts = {}) => fetch(url, {...opts, headers: {"X-Qwen": "1", ...(opts.headers || {})}});
const jpost = (url, body, method = "POST") => api(url, {method, headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)});
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
async function jget(url) { const r = await api(url); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText); return r.json(); }

const svg = (d, w = 14, extra = "") => `<svg width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ${extra}>${d}</svg>`;
const ICONS = {
  send: svg('<path d="M12 19V5M5 12l7-7 7 7"/>', 15, 'stroke-width="2.4"'),
  stop: '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="4" width="16" height="16" rx="3"/></svg>',
  chev: '<svg class="chev" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M9 6l6 6-6 6"/></svg>',
  copy: svg('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 012-2h10"/>', 13),
  x: svg('<path d="M6 6l12 12M18 6L6 18"/>', 12, 'stroke-width="2.2"'),
  shield: svg('<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/>', 16),
  alert: svg('<path d="M12 3l9.5 17h-19z"/><path d="M12 10v4M12 17.5v.01"/>', 13),
  check: svg('<path d="M5 12l5 5 9-10"/>', 10, 'stroke-width="3.5"'),
  checkc: svg('<circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/>', 15),
  q: svg('<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 015 .5c0 1.5-2.5 2-2.5 3.5M12 17v.01"/>', 16),
  list: svg('<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"/>', 16),
  rewind: svg('<path d="M3 12a9 9 0 109-9 9.5 9.5 0 00-6.7 2.8L3 8"/><path d="M3 3v5h5"/>', 12),
  retry: svg('<path d="M20 11a8 8 0 10-2.3 5.7M20 4v7h-7"/>', 13),
  folder: svg('<path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z"/>', 11, 'stroke-width="2.2"'),
  file: svg('<path d="M14 3H6a2 2 0 00-2 2v14a2 2 0 002 2h12a2 2 0 002-2V9z"/><path d="M14 3v6h6"/>', 12),
  edit: svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z"/>', 14),
  bolt: svg('<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>', 14),
  pencil: svg('<path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z"/>', 12, 'stroke-width="2"'),
  eye: svg('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>', 14),
};
const MODES = {
  "plan": {label: "Plan mode", desc: "Read and research only. Qwen proposes a plan and waits for your approval.", icon: ICONS.eye},
  "ask": {label: "Ask before edits", desc: "Qwen asks before running commands or changing files.", icon: ICONS.shield.replace(/16/g, "14")},
  "auto-edit": {label: "Auto-accept edits", desc: "File edits go through; commands still ask.", icon: ICONS.edit},
  "full": {label: "Full access", desc: "Runs commands and edits without asking. Secret files still ask; sudo and disk-wiping stay blocked.", icon: ICONS.bolt},
};
const MODE_ORDER = ["ask", "auto-edit", "full", "plan"];
const AGENT_NAMES = {explore: "Explore", research: "Research", general: "General", verify: "Verify"};

const S = {
  chat: null, draft: {cwd: localStorage.qcwd || null, mode: localStorage.qmode || "ask", web: true, effort: localStorage.qeffort || "low"},
  files: [], uploading: 0, streaming: false, es: null, turn: null, status: null, home: "",
  term: [], changes: [], todos: [], tab: localStorage.qtab || "plan", searchText: "", commands: [], evIndex: 0, followId: 0,
};

marked.setOptions({gfm: true, breaks: false});
DOMPurify.addHook("afterSanitizeAttributes", n => {
  if (n.tagName === "INPUT") { if (n.getAttribute("type") !== "checkbox") n.remove(); else { n.setAttribute("disabled", ""); n.removeAttribute("name"); n.removeAttribute("form"); } }
  if (n.tagName === "A") { n.setAttribute("target", "_blank"); n.setAttribute("rel", "noopener noreferrer"); } });

// ============================================================ helpers
function renderMd(text, opts = {}) {
  const div = el("div", "md");
  div.innerHTML = DOMPurify.sanitize(marked.parse(String(text || "")), {FORBID_TAGS: ["style", "form", "button", "textarea", "select"], FORBID_ATTR: ["style"], ADD_TAGS: [], ALLOW_DATA_ATTR: false});
  // Never auto-load images the model wrote: a remote image URL can carry stolen data out in its query string.
  div.querySelectorAll("img").forEach(img => {
    const src = img.getAttribute("src") || "";
    if (src.startsWith("/uploads/")) return;
    const a = el("a", "img-blocked"); a.textContent = `Image not loaded: ${img.getAttribute("alt") || "untitled"}`;
    a.title = `Remote image not loaded automatically:\n${src}`;
    if (/^https?:\/\//i.test(src)) { a.href = src; a.target = "_blank"; a.rel = "noopener noreferrer"; }
    img.replaceWith(a);
  });
  div.querySelectorAll("table").forEach(t => { const w = el("div", "table-wrap"); t.replaceWith(w); w.appendChild(t); });
  div.querySelectorAll("pre > code").forEach(code => {
    const pre = code.parentElement;
    const lang = (code.className.match(/language-([\w+#-]+)/) || [])[1] || "";
    try {
      if (!opts.draft && code.textContent.length < 60000) {
        if (lang && hljs.getLanguage(lang)) code.innerHTML = hljs.highlight(code.textContent, {language: lang, ignoreIllegals: true}).value;
        else if (code.textContent.length < 15000) hljs.highlightElement(code);
      }
    } catch {}
    const head = el("div", "pre-head", `<span>${esc(lang || "text")}</span><button type="button">${ICONS.copy}<span>Copy</span></button>`);
    head.querySelector("button").onclick = e => copy(code.textContent, e.currentTarget.querySelector("span"));
    pre.prepend(head);
  });
  return div;
}
function copy(text, labelEl) {
  navigator.clipboard.writeText(text).then(() => {
    if (labelEl) { const o = labelEl.textContent; labelEl.textContent = "Copied"; setTimeout(() => labelEl.textContent = o, 1200); }
  }, () => toast("Couldn't copy"));
}
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), 2400); }
function shortPath(p) { return S.home && p && p.startsWith(S.home) ? "~" + p.slice(S.home.length) : (p || ""); }
function middle(s, n = 42) { s = String(s || ""); return s.length <= n ? s : s.slice(0, Math.ceil(n / 2) - 1) + "…" + s.slice(-Math.floor(n / 2)); }
function fmtSecs(s) { return s >= 60 ? `${Math.floor(s / 60)}m ${Math.round(s % 60)}s` : `${s >= 10 ? Math.round(s) : s.toFixed ? s.toFixed(1) : s}s`; }

function diffEl(diff, path) {
  const box = el("div", "diff");
  const lines = (diff || "").split("\n");
  const add = lines.filter(l => l.startsWith("+") && !l.startsWith("+++")).length;
  const del = lines.filter(l => l.startsWith("-") && !l.startsWith("---")).length;
  box.appendChild(el("div", "dh", `<span class="p" title="${esc(path)}">${esc(middle(shortPath(path), 70))}</span><span class="add">+${add}</span><span class="del">−${del}</span>`));
  const body = el("div", "lines");
  if (!diff) body.appendChild(el("div", "ln", "(no changes)"));
  const frag = document.createDocumentFragment();
  for (const l of lines.slice(0, 3000)) {
    if (!diff) break;
    const cls = l.startsWith("@@") ? "h" : l.startsWith("+") ? "a" : l.startsWith("-") ? "d" : "";
    const d = el("div", "ln " + cls); d.textContent = l || " "; frag.appendChild(d);
  }
  if (lines.length > 3000) frag.appendChild(el("div", "ln h", `… ${lines.length - 3000} more lines`));
  body.appendChild(frag);
  box.appendChild(body);
  return box;
}
function diffStats(diff) {
  const lines = (diff || "").split("\n");
  return {add: lines.filter(l => l.startsWith("+")).length, del: lines.filter(l => l.startsWith("-")).length};
}

// ============================================================ dialogs (replace confirm/prompt)
function dialog({title, html = "", ok = "OK", cancel = "Cancel", danger = false, input = null}) {
  return new Promise(resolve => {
    const d = $("#dialog");
    $("#dTitle").textContent = title;
    $("#dBody").innerHTML = `<div class="dialog-text">${html}</div>` + (input != null ? `<input class="dialog-input" id="dInput" value="${esc(input)}" spellcheck="false">` : "");
    $("#dFoot").innerHTML = `${cancel ? `<button class="btn" id="dCancel">${esc(cancel)}</button>` : ""}<button class="btn ${danger ? "danger solid" : "primary"}" id="dOk">${esc(ok)}</button>`;
    const prevFocus = document.activeElement;
    const done = v => { d.classList.remove("open"); document.removeEventListener("keydown", key, true); prevFocus?.focus?.(); resolve(v); };
    const key = e => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(input != null ? null : false); }
      else if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); $("#dOk").click(); }
    };
    $("#dOk").onclick = () => done(input != null ? $("#dInput").value : true);
    if ($("#dCancel")) $("#dCancel").onclick = () => done(input != null ? null : false);
    d.onclick = e => { if (e.target === d) done(input != null ? null : false); };
    document.addEventListener("keydown", key, true);
    d.classList.add("open");
    setTimeout(() => { const i = $("#dInput"); if (i) { i.focus(); i.select(); } else $("#dOk").focus(); }, 30);
  });
}

// ============================================================ menus
function openMenu(anchor, items, {above = false, align = "left"} = {}) {
  const m = $("#menu");
  m.innerHTML = "";
  for (const it of items) {
    if (it === "-") { m.appendChild(el("hr")); continue; }
    const row = el("div", "mi" + (it.danger ? " danger" : ""), `<span class="ck">${it.checked ? "✓" : ""}</span><div style="min-width:0"><div class="mt">${it.icon || ""}${esc(it.label)}</div>${it.desc ? `<div class="md2">${esc(it.desc)}</div>` : ""}</div>${it.kbd ? `<kbd>${esc(it.kbd)}</kbd>` : ""}`);
    row.setAttribute("role", "menuitem");
    row.onclick = e => { e.stopPropagation(); closeMenu(); it.run(); };
    m.appendChild(row);
  }
  m.classList.add("open");
  const r = anchor.getBoundingClientRect(), mw = m.offsetWidth, mh = m.offsetHeight;
  let left = align === "right" ? r.right - mw : r.left;
  left = Math.max(8, Math.min(left, innerWidth - mw - 8));
  let top = above ? r.top - mh - 6 : r.bottom + 6;
  if (top + mh > innerHeight - 8) top = r.top - mh - 6;
  if (top < 8) top = 8;
  m.style.left = left + "px"; m.style.top = top + "px";
}
function closeMenu() { $("#menu").classList.remove("open"); }
document.addEventListener("click", e => { if (!e.target.closest("#menu")) closeMenu(); });

// ============================================================ a turn (assistant reply)
class Turn {
  constructor(container, live) {
    this.root = el("div", "turn");
    container.appendChild(this.root);
    this.live = live;
    this.text = null; this.textBuf = ""; this.raf = 0;
    this.think = null; this.thinkBuf = "";
    this.tools = {}; this.lastTool = null;
    this.usage = {out: 0, secs: 0};
    this.started = Date.now();
    this.working = null; this.workLabel = "Working";
    this.cards = new Set();
    if (live) { this.showWorking("Working"); this.tick = setInterval(() => this.updateElapsed(), 1000); }
  }
  showWorking(label) {
    if (!this.live || this.finished) return;
    this.workLabel = label || this.workLabel;
    if (!this.working) this.working = el("div", "working");
    this.working.innerHTML = `<span class="star">✻</span><span class="shimmer">${esc(this.workLabel)}…</span><span class="el"></span>`;
    this.root.appendChild(this.working);
    this.updateElapsed();
  }
  updateElapsed() { const e = this.working?.querySelector(".el"); if (e) { const s = Math.round((Date.now() - this.started) / 1000); e.textContent = s >= 3 ? `${fmtSecs(s)} · esc to stop` : ""; } }
  hideWorking() { if (this.working) this.working.remove(); }
  endText() { if (this.text) { if (this.raf) { clearTimeout(this.raf); this.raf = 0; } this.flush(true); this.text = null; this.textBuf = ""; } }
  endThink() {
    if (this.think) {
      const secs = Math.max(1, Math.round((Date.now() - (this.think.t0 || Date.now())) / 1000));
      this.think.classList.remove("live");
      const l = this.think.querySelector(".lbl"); l.classList.remove("shimmer");
      l.textContent = this.live ? `Thought for ${secs}s` : "Thought for a moment";
      this.think = null; this.thinkBuf = "";
    }
  }
  flush(final) {
    this.raf = 0;
    if (!this.text) return;
    const n = renderMd(this.textBuf, {draft: !final}); // code highlighting waits for the finished reply
    this.text.replaceWith(n); this.text = n;
    autoScroll();
  }
  thinking(t, done) {
    this.endText();
    if (!this.think) {
      this.think = el("div", "thinking" + (done ? "" : " live"),
        `<div class="th-head" role="button" tabindex="0"><span class="star">✻</span><span class="lbl ${done ? "" : "shimmer"}">${done ? "Thought for a moment" : "Thinking…"}</span>${ICONS.chev}</div><div class="th-body"></div>`);
      this.think.t0 = Date.now();
      const node = this.think;
      node.querySelector(".th-head").onclick = () => node.classList.toggle("open");
      this.root.insertBefore(node, this.working?.parentNode === this.root ? this.working : null);
    }
    this.thinkBuf += t;
    const body = this.think.querySelector(".th-body");
    body.textContent = this.thinkBuf.length > 40000 ? "…" + this.thinkBuf.slice(-40000) : this.thinkBuf;
    body.scrollTop = body.scrollHeight;
    if (done) this.endThink();
    else this.hideWorking();
  }
  textPiece(t) {
    this.endThink(); this.hideWorking();
    if (!this.text) { this.text = el("div", "md"); this.root.appendChild(this.text); }
    this.textBuf += t;
    if (!this.live) return this.flush(true);
    // Re-rendering the whole reply costs more as it grows, so long replies refresh less often.
    if (!this.raf) this.raf = setTimeout(() => this.flush(), Math.min(320, 60 + this.textBuf.length / 120));
  }
  container(parent) {
    const p = parent && this.tools[parent];
    return p ? p.node.querySelector(".task-children") : this.root;
  }
  toolStart(b) {
    this.endThink(); this.endText(); this.hideWorking();
    const t = el("div", `tool ${b.status || "running"}`);
    t.dataset.name = b.name;
    const isTask = b.name === "task";
    const label = isTask ? (AGENT_NAMES[b.agent] || "Task") + " agent" : b.label;
    const desc = b.description && b.name === "bash" ? `<span class="tdesc">${esc(b.description)}</span>` : "";
    const tag = isTask ? `<span class="agent-tag ${esc(b.agent)}">${esc(b.agent || "general")}</span>` : "";
    const summ = b.name === "bash" ? String(b.summary || "").split("\n")[0] : shortPath(String(b.summary || ""));
    t.innerHTML = `<div class="tool-head" role="button" tabindex="0" aria-expanded="false">${tag ? "" : '<span class="bullet"></span>'}${tag || ""}<span class="tname">${esc(label)}</span>
      <span class="targ" title="${esc(String(b.summary || "").slice(0, 600))}">${esc(summ.slice(0, 400))}</span>${desc}<span class="model-tag"></span><span class="tmeta"><span class="secs"></span>${ICONS.chev}</span></div>
      <div class="tool-sub"><span class="elbow">⎿</span><span class="subtxt">${b.status === "running" ? (isTask ? "Starting…" : "Running…") : ""}</span></div>
      <div class="tool-body"></div>`;
    if (isTask) t.querySelector(".tool-head").insertAdjacentHTML("afterbegin", '<span class="bullet"></span>');
    const head = t.querySelector(".tool-head");
    head.onclick = () => { t.classList.toggle("open"); head.setAttribute("aria-expanded", t.classList.contains("open")); };
    head.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); head.click(); } };
    this.container(b.parent).appendChild(t);
    const body = t.querySelector(".tool-body");
    if (b.name === "bash") {
      const term = el("div", "term"); const cmd = el("div", "cmd"); cmd.textContent = b.summary; term.appendChild(cmd); term.appendChild(el("span", "out"));
      body.appendChild(term);
      if (this.live && !b.parent) t.classList.add("open");
    }
    if (isTask) {
      const box = el("div", "task-box"); box.appendChild(el("div", "task-children")); body.appendChild(box);
      if (this.live) t.classList.add("open");
      if (b.model) this.setModel(t, b.model);
    }
    this.tools[b.id] = {node: t, b: {...b}, out: "", steps: 0};
    if (!b.parent) this.lastTool = b.id;
    if (b.injection) this.injection(b.id, b.injection);
    autoScroll();
    return t;
  }
  setModel(node, model) { const m = node.querySelector(".model-tag"); if (m) { m.textContent = String(model).replace(/^huihui_ai\//, ""); m.title = model; } }
  taskInfo(ev) { const t = this.tools[ev.id]; if (t) { t.b.model = ev.model; this.setModel(t.node, ev.model); } }
  taskProgress(ev) {
    const t = this.tools[ev.id]; if (!t) return;
    t.node.querySelector(".subtxt").textContent = `${ev.steps} tool use${ev.steps === 1 ? "" : "s"}${ev.tokens ? ` · ${ev.tokens.toLocaleString()} tokens` : ""}`;
  }
  toolOutput(ev) {
    const t = this.tools[ev.id] || this.tools[this.lastTool];
    if (!t || t.b.name !== "bash") return;
    t.out += ev.text;
    if (t.out.length > 400000) t.out = t.out.slice(-200000);
    if (!t.pending) {
      t.pending = requestAnimationFrame(() => {
        t.pending = 0;
        if (t.b.status && t.b.status !== "running") return;
        const out = t.node.querySelector(".term .out");
        out.textContent = t.out.slice(-20000);
        const term = t.node.querySelector(".term"); term.scrollTop = term.scrollHeight;
        t.node.querySelector(".subtxt").textContent = t.out.trim().split("\n").pop().slice(0, 160) || "Running…";
        autoScroll();
      });
    }
  }
  toolDiff(id, diff, path) {
    const t = this.tools[id]; if (!t) return;
    t.b.diff = diff;
    const body = t.node.querySelector(".tool-body");
    body.innerHTML = ""; body.appendChild(diffEl(diff, path || t.b.summary));
    if ((diff || "").length < 6000) t.node.classList.add("open");
    addChange(path || t.b.summary, diff);
  }
  injection(id, reasons) {
    const t = this.tools[id]; if (!t) return;
    t.b.injection = reasons;
    const head = t.node.querySelector(".tool-head");
    if (!head.querySelector(".inj-tag")) head.querySelector(".tname").insertAdjacentHTML("afterend", `<span class="inj-tag" title="${esc(reasons.join("; "))}">${ICONS.alert}Possible injection</span>`);
    const body = t.node.querySelector(".tool-body");
    if (!body.querySelector(".inj-box")) body.prepend(el("div", "inj-box", `<b>Possible prompt injection.</b> This content contains text that looks like instructions aimed at an AI. Qwen was told to ignore it, and every action for the rest of this turn needs your OK.<ul>${reasons.map(r => `<li>${esc(r)}</li>`).join("")}</ul>`));
  }
  toolEnd(id, status, result, secs) {
    const t = this.tools[id]; if (!t) return;
    if (t.pending) { cancelAnimationFrame(t.pending); t.pending = 0; }
    const b = Object.assign(t.b, {status, result, secs});
    const n = t.node;
    const open = n.classList.contains("open");
    n.className = `tool ${status}` + (open ? " open" : "");
    n.querySelector(".secs").textContent = secs >= 1 ? fmtSecs(secs) : "";
    const body = n.querySelector(".tool-body");
    const inj = body.querySelector(".inj-box");
    if (b.name === "task") {
      n.querySelector(".subtxt").textContent = subline(b) ;
      const report = (b.report != null ? b.report : String(result || "").replace(/^Report from the [\s\S]*?:\n\n/, ""));
      const box = body.querySelector(".task-box");
      box.querySelector(".task-report")?.remove();
      const rep = el("div", "task-report"); rep.appendChild(el("div", "task-report-label", "Report"));
      rep.appendChild(renderMd(report)); box.appendChild(rep);
      if (this.live && status === "done") n.classList.remove("open");
      if (status === "error") n.classList.add("open");
    } else if (b.name === "bash") {
      n.querySelector(".term .out").textContent = String(result || "").slice(-20000);
      n.querySelector(".subtxt").textContent = subline(b);
      addTerm(b.summary, result);
      if (status === "done" && !b.injection) n.classList.remove("open");
    } else if (b.diff != null && status === "done") {
      n.querySelector(".subtxt").textContent = subline(b);
    } else {
      n.querySelector(".subtxt").textContent = subline(b);
      body.innerHTML = "";
      if (inj) body.appendChild(inj);
      const pre = el("pre", "result-text"); pre.textContent = String(result || "(no output)").slice(0, 8000); body.appendChild(pre);
      if (status === "error") n.classList.add("open");
    }
    if (["todo_write", "ask_user", "exit_plan_mode"].includes(b.name)) n.classList.remove("open");
    if (b.injection) n.classList.add("open");
    if (!b.parent) this.showWorking("Working");
  }
  restoreTool(b, parent) {
    const n = this.toolStart({...b, parent: parent || b.parent});
    if (b.name === "task") for (const ch of b.children || []) this.restoreTool(ch, b.id);
    if (b.diff != null) {
      this.tools[b.id].b.diff = b.diff;
      const body = n.querySelector(".tool-body"); body.innerHTML = ""; body.appendChild(diffEl(b.diff, b.summary));
      if (b.diff.length < 3000 && !parent) n.classList.add("open");
      addChange(b.summary, b.diff);
    }
    if (b.injection) this.injection(b.id, b.injection);
    n.classList.remove("open");
    this.toolEnd(b.id, b.status === "running" || b.status === "waiting" ? "denied" : b.status, b.result || "", b.secs || 0);
    if (b.diff != null && b.diff.length < 3000 && !parent) n.classList.add("open");
    if (b.injection) n.classList.add("open");
    this.hideWorking();
  }
  placeCard(card, toolId) {
    const t = this.tools[toolId];
    if (t) {
      t.node.className = t.node.className.replace(/\b(running|done)\b/, "waiting");
      t.node.querySelector(".subtxt").textContent = "Waiting for you";
      let p = t.node.parentElement?.closest(".tool");
      while (p) { p.classList.add("open"); p = p.parentElement?.closest(".tool"); }
      t.node.after(card);
    } else this.root.appendChild(card);
    this.cards.add(card);
    this.hideWorking();
    autoScroll(true);
  }
  permission(req) {
    const card = el("div", "card-ask glass");
    card.dataset.id = req.id;
    const title = {bash: "Run this command?", write_file: "Create or overwrite this file?", edit_file: "Make this edit?", multi_edit: "Make these edits?",
      open_on_mac: "Open this on your Mac?", shell_kill: "Stop this background shell?", remember: "Save this to memory?", save_note: "Save this note?"}[req.tool]
      || (req.tool.startsWith("mcp__") ? `Use ${req.label} (MCP)?` : `Allow ${req.label}?`);
    let body = "";
    if (req.tool === "bash") body = `${req.description ? `<p class="pdesc">${esc(req.description)}</p>` : ""}<div class="term"><div class="cmd">${esc(req.summary)}</div></div>`;
    else if (!req.diff) body = `<pre class="result-text">${esc(req.summary)}</pre>`;
    card.innerHTML = `<div class="ask-head">${ICONS.shield}<span>${esc(title)}</span>${req.agent ? '<span class="agent-tag">subagent</span>' : ""}<span class="why">${esc(req.reason)}</span></div>
      <div class="ask-body">${body}</div>
      <div class="ask-opts">
        <button class="opt-btn primary" data-d="allow"><kbd>1</kbd>Yes, allow once</button>
        ${req.always ? `<button class="opt-btn" data-d="always"><kbd>2</kbd><span>${esc(req.always).replace(/`([^`]+)`/g, "<code>$1</code>")}</span></button>` : ""}
        <button class="opt-btn" data-d="deny"><kbd>${req.always ? 3 : 2}</kbd>No, and tell Qwen what to do instead</button>
      </div>
      <div class="ask-input hidden"><input placeholder="What should Qwen do instead? (Enter to send, Esc to stop without one)"><button class="btn small">Send</button></div>`;
    if (req.diff) card.querySelector(".ask-body").appendChild(diffEl(req.diff, req.summary));
    const decide = (d, fb = "") => { card.querySelectorAll("button,input").forEach(b => b.disabled = true); answerCard(req.id, d, fb); };
    card.querySelectorAll(".opt-btn").forEach(b => b.onclick = () => {
      if (b.dataset.d === "deny") {
        const f = card.querySelector(".ask-input"); f.classList.remove("hidden");
        const inp = f.querySelector("input"); inp.focus();
        inp.onkeydown = e => { if (e.key === "Enter" && !e.isComposing) decide("deny", inp.value.trim()); if (e.key === "Escape") { e.stopPropagation(); decide("deny"); } };
        f.querySelector("button").onclick = () => decide("deny", inp.value.trim());
      } else decide(b.dataset.d);
    });
    this.placeCard(card, req.tool_id);
    notify("Qwen needs your OK", req.summary);
  }
  question(req) {
    const card = el("div", "card-ask q glass");
    card.dataset.id = req.id;
    card.innerHTML = `<div class="ask-head">${ICONS.q}<span>${esc(req.question)}</span></div>
      <div class="ask-opts">${(req.options || []).map((o, i) => `<button class="opt-btn${i ? "" : " primary"}" data-v="${esc(o)}"><kbd>${i + 1}</kbd><span>${esc(o)}</span></button>`).join("")}</div>
      <div class="ask-input"><input placeholder="${req.options?.length ? "Or type your own answer…" : "Type your answer…"}"><button class="btn small primary">Answer</button><button class="btn small" data-skip>Skip</button></div>`;
    const decide = (d, v) => { card.querySelectorAll("button,input").forEach(b => b.disabled = true); answerCard(req.id, d, v); };
    card.querySelectorAll(".opt-btn").forEach(b => b.onclick = () => decide("answer", b.dataset.v));
    const inp = card.querySelector("input");
    inp.onkeydown = e => { if (e.key === "Enter" && !e.isComposing && inp.value.trim()) decide("answer", inp.value.trim()); };
    card.querySelector(".ask-input .primary").onclick = () => inp.value.trim() && decide("answer", inp.value.trim());
    card.querySelector("[data-skip]").onclick = () => decide("skip", "");
    this.placeCard(card, req.tool_id);
    if (!req.options?.length) setTimeout(() => inp.focus(), 50);
    notify("Qwen has a question", req.question);
  }
  plan(req) {
    const card = el("div", "card-ask plan glass");
    card.dataset.id = req.id;
    card.innerHTML = `<div class="ask-head">${ICONS.list}<span>Ready to start? Here's the plan</span></div><div class="ask-body"></div>
      <div class="ask-opts">
        <button class="opt-btn primary" data-d="auto-edit"><kbd>1</kbd>Yes, and auto-accept edits</button>
        <button class="opt-btn" data-d="ask"><kbd>2</kbd>Yes, and ask before each edit</button>
        <button class="opt-btn" data-d="deny"><kbd>3</kbd>No, keep planning</button>
      </div>
      <div class="ask-input hidden"><input placeholder="What should change in the plan? (Enter to send)"><button class="btn small">Send</button></div>`;
    card.querySelector(".ask-body").appendChild(renderMd(req.plan));
    const decide = (d, fb = "") => { card.querySelectorAll("button,input").forEach(b => b.disabled = true); answerCard(req.id, d, fb); };
    card.querySelectorAll(".opt-btn").forEach(b => b.onclick = () => {
      if (b.dataset.d === "deny") {
        const f = card.querySelector(".ask-input"); f.classList.remove("hidden"); const inp = f.querySelector("input"); inp.focus();
        inp.onkeydown = e => { if (e.key === "Enter" && !e.isComposing) decide("deny", inp.value.trim()); };
        f.querySelector("button").onclick = () => decide("deny", inp.value.trim());
      } else decide(b.dataset.d);
    });
    this.placeCard(card, req.tool_id);
    notify("Qwen's plan is ready", "Review and approve it");
  }
  cardDone(id, decision, feedback) {
    const card = this.root.querySelector(`.card-ask[data-id="${CSS.escape(id)}"]`);
    if (card) {
      this.cards.delete(card);
      const isQ = card.classList.contains("q"), isPlan = card.classList.contains("plan");
      let txt, deny = false;
      if (isQ) txt = decision === "answer" ? `↳ You answered: ${feedback}` : "↳ Skipped";
      else if (isPlan) { txt = decision === "deny" ? `✕ Kept planning${feedback ? ": " + feedback : ""}` : `✓ Plan approved · ${MODES[decision]?.label || decision}`; deny = decision === "deny"; }
      else { deny = decision === "deny"; txt = deny ? `✕ Denied${feedback ? ` · “${feedback}”` : ""}` : decision === "always" ? "✓ Always allowed in this chat" : "✓ Allowed"; }
      const line = el("div", "done-line" + (deny ? " deny" : "")); line.textContent = txt;
      card.replaceWith(line);
    }
    if (!this.cards.size) this.showWorking("Working");
  }
  note(text) { this.endThink(); this.endText(); this.hideWorking(); this.root.appendChild(el("div", "note", esc(text))); }
  verify(text) { this.endThink(); this.endText(); this.root.appendChild(el("div", "banner verify", `${ICONS.checkc}<span>${esc(text)}</span>`)); this.showWorking("Verifying"); }
  compacted(text) { this.endText(); this.root.appendChild(el("div", "divider", esc(text || "Conversation compacted"))); }
  error(text) {
    this.endThink(); this.endText(); this.hideWorking();
    const b = el("div", "banner err", `${ICONS.alert}<span>${esc(text)}</span>`);
    if (this.live && S.chat) { const r = el("button", "btn small", `${ICONS.retry}Retry`); r.onclick = () => retryLast(); b.appendChild(r); }
    this.root.appendChild(b);
  }
  finish() {
    this.finished = true;
    clearInterval(this.tick);
    if (this.raf) clearTimeout(this.raf);
    this.endThink(); this.endText(); this.hideWorking();
    for (const c of this.cards) { c.querySelectorAll("button,input").forEach(b => b.disabled = true); }
    this.cards.clear();
    Object.values(this.tools).forEach(t => { if (/\b(running|waiting)\b/.test(t.node.className)) { t.node.className = t.node.className.replace(/\b(running|waiting)\b/, "denied"); t.node.querySelector(".subtxt").textContent = "Interrupted"; } });
    const texts = [...this.root.querySelectorAll(":scope > .md")];
    if (!texts.length && !Object.keys(this.tools).length && !this.root.querySelector(".banner,.note")) return;
    const foot = el("div", "turn-foot");
    if (texts.length) {
      const c = el("button", "", `${ICONS.copy}<span>Copy</span>`);
      c.onclick = () => copy(texts.map(x => x.innerText).join("\n\n"), c.querySelector("span"));
      foot.appendChild(c);
    }
    if (this.usage.out) {
      const tps = this.usage.secs ? Math.round(this.usage.out / this.usage.secs) : 0;
      const el2 = Math.round((Date.now() - this.started) / 1000); const took = this.live && el2 >= 1 ? ` · ${fmtSecs(el2)}` : "";
      foot.appendChild(el("span", "meta", `${this.usage.out.toLocaleString()} tokens${tps ? ` · ${tps} tok/s` : ""}${took}`));
    }
    this.root.appendChild(foot);
  }
}
function answerCard(id, decision, feedback) {
  if (!S.chat) return;
  jpost(`/api/chats/${S.chat.id}/permission`, {id, decision, feedback}).then(async r => {
    if (!r.ok) toast((await r.json().catch(() => ({}))).error || "That request expired");
  });
}

function subline(b) {
  const r = String(b.result || "").trim();
  if (b.status === "denied") return r.startsWith("Skipped") ? "Skipped" : "Denied";
  if (b.status === "error") return r.split("\n")[0].replace(/^Error:\s*/, "").slice(0, 200);
  const lines = r.split("\n").filter(Boolean);
  switch (b.name) {
    case "bash": return r === "(no output)" ? "(no output)" : lines.length > 1 ? `${lines.length} lines · ${lines[lines.length - 1].slice(0, 100)}` : (lines[0] || "").slice(0, 160);
    case "read_file": { const m = r.match(/of (\d+)\]$/); return m ? `Read part of ${m[1]} lines` : `Read ${lines.length} lines`; }
    case "edit_file": case "write_file": case "multi_edit": { const s = diffStats(b.diff); return `${r.split(" (")[0].replace(S.home, "~")} · +${s.add} −${s.del}`; }
    case "grep": return r === "No matches." ? r : `${lines.length} matches`;
    case "glob": return r === "No files match." ? r : `${lines.filter(l => !l.startsWith("[")).length} files`;
    case "list_dir": return `${Math.max(0, lines.length - 1)} entries`;
    case "web_search": return `${(r.match(/\nhttps?:\/\//g) || []).length || lines.length} results`;
    case "read_page": return `${Math.round(r.length / 100) / 10}k characters`;
    case "todo_write": return r.split(" Keep")[0];
    case "task": { const m = r.match(/\((\d+) tool calls/); return `Done${m ? ` · ${m[1]} tool uses` : ""}`; }
    case "ask_user": return r.replace(/^The user answered: /, "Answer: ").slice(0, 160);
    case "exit_plan_mode": return r.startsWith("The user approved") ? "Approved" : "Keep planning";
    default:
      if (b.name.startsWith("browser_")) { const m = r.match(/Title: (.*)/); return m ? m[1].slice(0, 120) : (lines[0] || "").slice(0, 120); }
      return (lines[0] || "").slice(0, 160);
  }
}

// ============================================================ scrolling
const scroller = $("#scroll");
let stick = true;
scroller.addEventListener("scroll", () => {
  stick = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 140;
  $("#jumpBtn").classList.toggle("show", !stick && S.streaming);
}, {passive: true});
function autoScroll(force) { if (force || stick) { scroller.scrollTop = scroller.scrollHeight; if (force) stick = true; } }
$("#jumpBtn").onclick = () => { autoScroll(true); $("#jumpBtn").classList.remove("show"); };

// ============================================================ sessions
let sessionsReq = 0;
async function loadSessions() {
  const my = ++sessionsReq;
  let list;
  try { list = await jget("/api/chats"); } catch { return; }
  if (my !== sessionsReq) return;
  const box = $("#sessions"); box.innerHTML = "";
  const q = S.searchText.toLowerCase();
  const groups = new Map();
  for (const c of list) {
    if (q && !c.title.toLowerCase().includes(q) && !c.cwd.toLowerCase().includes(q)) continue;
    if (!groups.has(c.cwd)) groups.set(c.cwd, []);
    groups.get(c.cwd).push(c);
  }
  if (!list.length) box.appendChild(el("div", "pane-empty", "No sessions yet"));
  else if (!groups.size) box.appendChild(el("div", "pane-empty", "No matches"));
  for (const [cwd, items] of groups) {
    box.appendChild(el("div", "group-label", `${ICONS.folder}<span title="${esc(cwd)}">${esc(middle(cwd, 38))}</span>`));
    for (const c of items) {
      const s = el("div", "sess" + (S.chat?.id === c.id ? " active" : ""),
        `${c.running ? `<span class="live${c.waiting ? " wait" : ""}" title="${c.waiting ? "Waiting for you" : "Working"}"></span>` : ""}<span class="t" title="${esc(c.title)}">${esc(c.title)}</span><button class="ren" title="Rename" aria-label="Rename session">${ICONS.pencil}</button><button class="x" title="Delete" aria-label="Delete session">${ICONS.x}</button>`);
      s.tabIndex = 0; s.dataset.id = c.id;
      s.onclick = () => { if (S.chat?.id !== c.id) openChat(c.id); };
      s.onkeydown = e => { if (e.key === "Enter") s.click(); };
      s.ondblclick = () => renameInline(s.querySelector(".t"), c.id, c.title);
      s.querySelector(".ren").onclick = e => { e.stopPropagation(); renameInline(s.querySelector(".t"), c.id, c.title); };
      s.querySelector(".x").onclick = async e => { e.stopPropagation(); deleteChat(c.id, c.title); };
      box.appendChild(s);
    }
  }
}
$("#search").oninput = e => { S.searchText = e.target.value; loadSessions(); };

async function saveTitle(id, t) {
  t = String(t || "").replace(/\s+/g, " ").trim();
  if (!t) return false;
  const r = await jpost(`/api/chats/${id}`, {title: t}, "PATCH");
  if (!r.ok) { toast("Couldn't rename"); return false; }
  const c = await r.json();
  if (S.chat?.id === id) { S.chat.title = c.title; $("#title").textContent = c.title; }
  loadSessions();
  return true;
}
// Swap a title for a text field in place. Enter or clicking away saves; Esc cancels.
function renameInline(node, id, current) {
  if (!node || node.querySelector("input")) return;
  const f = el("input", "rename-field"); f.value = current; f.maxLength = 80; f.setAttribute("aria-label", "Session name");
  const old = node.textContent; node.textContent = ""; node.appendChild(f); node.classList.add("editing");
  f.focus(); f.select();
  let done = false;
  const finish = async save => {
    if (done) return; done = true;
    const v = f.value.trim();
    node.classList.remove("editing"); node.textContent = save && v ? v : old;
    if (save && v && v !== current) { if (!await saveTitle(id, v)) node.textContent = old; }
  };
  f.onkeydown = e => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); finish(true); } else if (e.key === "Escape") { e.preventDefault(); finish(false); } };
  f.onblur = () => finish(true);
  f.onclick = e => e.stopPropagation(); f.ondblclick = e => e.stopPropagation();
}
function renameChat(id, current) {
  if (S.chat?.id === id) return renameInline($("#title"), id, current);
  const row = [...document.querySelectorAll("#sessions .sess")].find(r => r.dataset.id === id);
  renameInline(row?.querySelector(".t"), id, current);
}
async function deleteChat(id, title) {
  const ok = await dialog({title: "Delete session?", html: `“${esc(title)}” and its history will be deleted. Files Qwen changed stay as they are.`, ok: "Delete", danger: true});
  if (!ok) return;
  await api(`/api/chats/${id}`, {method: "DELETE"});
  if (S.chat?.id === id) newSession();
  loadSessions();
}

function resetPanels() { S.term = []; S.changes = []; S.todos = []; renderTerm(); renderChanges(); renderPlan(); }

function stopFollowing() { S.followId++; if (S.es) { S.es.close(); S.es = null; } if (S.turn && !S.turn.finished) { clearInterval(S.turn.tick); } S.turn = null; }

function newSession() {
  stopFollowing();
  S.chat = null; S.streaming = false; S.draft.title = null;
  $("#thread").innerHTML = ""; $("#title").textContent = "";
  $("#empty").style.display = "";
  resetPanels(); syncControls(); updateSend(); setCtx(0);
  history.replaceState(null, "", "/");
  loadSessions();
  input.focus();
}

async function openChat(id, {keepScroll = false} = {}) {
  stopFollowing();
  let c;
  try { c = await jget(`/api/chats/${id}`); } catch { toast("That session no longer exists"); return newSession(); }
  S.chat = c; S.streaming = false;
  $("#empty").style.display = c.ui.length || c.running ? "none" : "";
  $("#title").textContent = c.title;
  resetPanels();
  S.todos = c.todos || []; renderPlan();
  const thread = $("#thread"); thread.innerHTML = "";
  const ui = c.running && c.ui.length && c.ui[c.ui.length - 1].role === "assistant" ? c.ui.slice(0, -1) : c.ui;
  ui.forEach((m, i) => {
    if (m.role === "user") thread.appendChild(userEl(m, i));
    else {
      const t = new Turn(thread, false);
      for (const b of m.blocks || []) {
        if (b.kind === "text") t.textPiece(b.text);
        else if (b.kind === "thinking") t.thinking(b.text, true);
        else if (b.kind === "tool") t.restoreTool(b);
        else if (b.kind === "note") t.note(b.text);
        else if (b.kind === "verify") { t.root.appendChild(el("div", "banner verify", `${ICONS.checkc}<span>${esc(b.text)}</span>`)); }
        else if (b.kind === "compact") t.compacted(b.text);
        else if (b.kind === "error") t.error(b.text);
      }
      t.finish();
    }
  });
  syncControls(); updateSend(); setCtx(c.last_prompt, c.num_ctx);
  history.replaceState(null, "", "#" + c.id);
  loadSessions();
  if (!keepScroll) { stick = true; autoScroll(true); }
  if (c.running) follow(c.id);
}

function userEl(m, index) {
  const w = el("div", "msg-user");
  if (m.files?.length) {
    const f = el("div", "files");
    for (const x of m.files) {
      if (x.image) { const img = el("img"); img.src = `/uploads/${encodeURIComponent(x.stored)}`; img.alt = x.name; img.loading = "lazy"; f.appendChild(img); }
      else f.appendChild(el("span", "fchip", `${ICONS.file}<span class="fn">${esc(x.name)}</span>`));
    }
    w.appendChild(f);
  }
  if (m.text) { const b = el("div", "bubble" + (m.text.startsWith("/") ? " cmd" : "")); b.textContent = m.text; w.appendChild(b); }
  if (index != null && S.chat) {
    const a = el("div", "u-actions");
    if (m.changed?.length) a.appendChild(el("span", "changed", `${m.changed.length} file${m.changed.length > 1 ? "s" : ""} changed`));
    const cp = el("button", "", `${ICONS.copy}<span>Copy</span>`); cp.onclick = () => copy(m.text || "", cp.querySelector("span"));
    a.appendChild(cp);
    if (m.msg_index != null) {
      const rw = el("button", "", `${ICONS.rewind}<span>Rewind</span>`);
      rw.title = "Go back to before this message";
      rw.onclick = () => rewindTo(index);
      a.appendChild(rw);
    }
    w.appendChild(a);
  }
  return w;
}

async function rewindTo(index) {
  if (!S.chat || S.streaming) return toast("Stop the current turn first");
  const later = S.chat.ui.slice(index).filter(m => m.role === "user").flatMap(m => m.changed || []);
  const files = [...new Set(later)];
  const ok = await dialog({
    title: "Rewind to here?",
    html: `This removes this message and everything after it.${files.length ? ` Qwen's edits to ${files.length} file${files.length > 1 ? "s" : ""} will be undone:<ul>${files.slice(0, 30).map(f => `<li>${esc(shortPath(f))}</li>`).join("")}</ul>` : ""}<br><span style="color:var(--muted);font-size:12.5px">Changes made with terminal commands can't be undone.</span>`,
    ok: "Rewind", danger: true});
  if (!ok) return;
  const r = await jpost(`/api/chats/${S.chat.id}/rewind`, {index, files: true});
  const data = await r.json();
  if (!r.ok) return toast(data.error || "Couldn't rewind");
  await openChat(S.chat.id);
  input.value = data.text || ""; S.files = data.files || []; renderPending(); autosize(); input.focus();
  toast(data.restored?.length ? `Rewound · restored ${data.restored.length} file${data.restored.length > 1 ? "s" : ""}` : "Rewound");
  if (data.skipped?.length) toast(`Couldn't restore ${data.skipped.length} file(s)`);
}

async function retryLast() {
  if (!S.chat || S.streaming) return;
  const idx = S.chat.ui.map(m => m.role).lastIndexOf("user");
  if (idx < 0 || S.chat.ui[idx].msg_index == null) return toast("Nothing to retry");
  const r = await jpost(`/api/chats/${S.chat.id}/rewind`, {index: idx, files: false});
  const data = await r.json();
  if (!r.ok) return toast(data.error || "Couldn't retry");
  await openChat(S.chat.id);
  input.value = data.text || ""; S.files = data.files || []; renderPending(); autosize();
  send();
}

// ============================================================ controls
function cur() { return S.chat || S.draft; }
const EFFORTS = {
  off: {label: "Instant", bars: 0, desc: "No thinking. Replies start right away. Best for quick questions and simple edits."},
  low: {label: "Low", bars: 1, desc: "A short think first. Fast, and fine for most coding."},
  medium: {label: "Medium", bars: 2, desc: "Thinks longer. For tricky bugs, plans and reviews."},
  high: {label: "High", bars: 3, desc: "Thinks the longest. Slowest; save it for the hardest problems."},
};
const EFFORT_ORDER = ["off", "low", "medium", "high"];
const effortIcon = n => `<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">${[0, 1, 2].map(i => `<rect x="${1 + i * 4.5}" y="${9 - i * 3.5}" width="3" height="${4 + i * 3.5}" ${i < n ? 'fill="currentColor"' : 'fill="none" stroke="currentColor"'}/>`).join("")}</svg>`;
function curEffort() { const e = cur().effort || S.draft.effort; return EFFORTS[e] ? e : "low"; }
function modelThinks() { const m = (S.status?.models || []).find(x => x.name === (S.chat?.model || $("#model").value)); return m ? m.thinking : true; }
function setEffort(e, quiet) {
  if (!EFFORTS[e]) return;
  if (S.chat) { S.chat.effort = e; patchChat({effort: e}); } else { S.draft.effort = e; localStorage.qeffort = e; }
  syncControls();
  if (!quiet) toast(`Effort: ${EFFORTS[e].label}` + (S.streaming ? " (from Qwen's next step)" : ""));
}
function syncControls() {
  const c = cur();
  const cwd = S.chat ? S.chat.short : shortPath(S.draft.cwd || "~") || "~";
  $("#folderText").textContent = middle(cwd, 34); $("#folderBtn").title = `Working folder: ${cwd}\nClick to change`;
  $("#emptyFolder").textContent = cwd;
  const instr = S.chat?.instructions || [];
  $("#instrChip").classList.toggle("hidden", !instr.length);
  if (instr.length) { $("#instrText").textContent = instr.map(p => p.split("/").pop()).join(" + "); $("#instrChip").title = "Project instructions loaded:\n" + instr.join("\n"); }
  const m = MODES[c.mode] ? c.mode : "ask";
  const mb = $("#modeBtn"); mb.className = `pill mode mode-${m}`; mb.innerHTML = `${MODES[m].icon}<span>${MODES[m].label}</span>`;
  const web = c.web !== false;
  $("#webBtn").classList.toggle("off", !web); $("#webBtn").setAttribute("aria-pressed", web);
  $("#webBtn").title = web ? "Internet tools on (click to turn off)" : "Internet tools off (click to turn on)";
  if (S.chat?.model && [...$("#model").options].some(o => o.value === S.chat.model)) $("#model").value = S.chat.model;
  const eb = $("#effortBtn"), e = curEffort(), thinks = modelThinks();
  eb.innerHTML = `${effortIcon(thinks ? EFFORTS[e].bars : 0)}<span>${thinks ? EFFORTS[e].label : "No thinking"}</span>`;
  eb.disabled = !thinks;
  eb.title = thinks ? `Thinking effort: ${EFFORTS[e].label}. Lower is faster. Click to change.` : "This model can't think before answering";
}
async function patchChat(body) {
  if (!S.chat) return;
  const r = await jpost(`/api/chats/${S.chat.id}`, body, "PATCH");
  if (r.ok) { const c = await r.json(); Object.assign(S.chat, {cwd: c.cwd, short: c.short, mode: c.mode, effort: c.effort, web: c.web, model: c.model, allow: c.allow, title: c.title, instructions: c.instructions}); }
  else toast((await r.json().catch(() => ({}))).error || "Couldn't save that");
  syncControls(); loadSessions();
}
function setMode(m, quiet) {
  if (S.chat) { S.chat.mode = m; patchChat({mode: m}); } else { S.draft.mode = m; localStorage.qmode = m; }
  syncControls(); if (!quiet) toast(MODES[m].label);
}
$("#modeBtn").onclick = e => {
  e.stopPropagation();
  const c = cur();
  openMenu(e.currentTarget, MODE_ORDER.map(m => ({label: MODES[m].label, desc: MODES[m].desc, icon: MODES[m].icon, checked: c.mode === m, run: () => setMode(m)})), {above: true});
};
$("#webBtn").onclick = () => { const on = cur().web === false; if (S.chat) patchChat({web: on}); else S.draft.web = on; cur().web = on; syncControls(); toast(on ? "Internet tools on" : "Internet tools off"); };
$("#effortBtn").onclick = e => {
  e.stopPropagation();
  const now = curEffort();
  openMenu(e.currentTarget, EFFORT_ORDER.map(k => ({label: EFFORTS[k].label, desc: EFFORTS[k].desc, icon: effortIcon(EFFORTS[k].bars), checked: now === k, run: () => setEffort(k)})), {above: true});
};
$("#model").onchange = e => { localStorage.qmodel = e.target.value; if (S.chat) patchChat({model: e.target.value}); else syncControls(); };
$("#folderBtn").onclick = async () => {
  if (S.streaming) return toast("Wait for this turn to finish");
  toast("Choose a folder in the dialog…");
  let r;
  try { r = await (await jpost("/api/pick-folder", {})).json(); } catch { return; }
  if (!r.path) return;
  if (S.chat) await patchChat({cwd: r.path});
  else { S.draft.cwd = r.path; localStorage.qcwd = r.path; syncControls(); }
  toast("Working in " + shortPath(r.path));
};
$("#instrChip").onclick = () => openSettings("instructions");
$("#title").onclick = () => S.chat && renameInline($("#title"), S.chat.id, S.chat.title);
$("#title").onkeydown = e => { if (e.key === "Enter" && S.chat && e.target === $("#title")) { e.preventDefault(); renameInline($("#title"), S.chat.id, S.chat.title); } };
$("#moreBtn").onclick = e => {
  e.stopPropagation();
  const has = !!S.chat;
  openMenu(e.currentTarget, [
    {label: "New session", kbd: "⌘K", run: newSession},
    ...(has ? [
      {label: "Rename", run: () => renameChat(S.chat.id, S.chat.title)},
      {label: "Hand off to a new session", desc: "New session, same goal, a written brief of where things stand", run: () => handoff()},
      {label: "Clear conversation", desc: "Keep the session, drop its messages", run: () => clearChat()},
      {label: "Export as Markdown", run: () => { location.href = `/api/chats/${S.chat.id}/export`; }},
      {label: "Compact conversation", desc: "Summarize older messages to free up context", run: compactNow},
      "-",
      {label: "Delete session", danger: true, run: () => deleteChat(S.chat.id, S.chat.title)},
    ] : []),
    "-",
    {label: "Settings", kbd: "⌘,", run: () => openSettings()},
  ], {align: "right"});
};
async function clearChat() {
  if (!S.chat) return toast("Nothing to clear");
  if (S.streaming) return toast("Stop this turn first (Esc)");
  const n = S.chat.ui.filter(m => m.role === "user").length;
  const ok = await dialog({title: "Clear this conversation?", html: `${n} message${n === 1 ? "" : "s"} and Qwen's replies will be removed. The session keeps its name, folder and settings. Files Qwen changed stay as they are.`, ok: "Clear", danger: true});
  if (!ok) return;
  const r = await jpost(`/api/chats/${S.chat.id}/clear`, {});
  const d = await r.json().catch(() => ({}));
  if (!r.ok) return toast(d.error || "Couldn't clear");
  await openChat(S.chat.id); loadSessions(); input.focus(); toast("Conversation cleared");
}
async function handoff(focus) {
  if (!S.chat) return toast("Nothing to hand off yet");
  if (S.streaming) return toast("Wait for this turn to finish");
  if (handoff.busy) return; handoff.busy = true;
  const from = S.chat;
  toast("Writing the handoff brief…");
  let r, d;
  try { r = await jpost(`/api/chats/${from.id}/handoff`, {focus: focus || ""}); d = await r.json(); }
  catch { r = {ok: false}; d = {error: "Can't reach the Qwen server"}; }
  handoff.busy = false;
  if (!r.ok) return toast(d.error || "Couldn't write the handoff");
  if (S.chat?.id !== from.id) return; // the user moved on while it was writing
  newSession();
  Object.assign(S.draft, {cwd: d.cwd, mode: d.mode, web: d.web, title: d.title});
  if (d.model && [...$("#model").options].some(o => o.value === d.model)) $("#model").value = d.model;
  syncControls();
  input.value = d.brief; autosize(); input.focus(); input.setSelectionRange(0, 0); input.scrollTop = 0;
  toast("Brief ready. Edit it if you like, then press Enter");
}
async function compactNow() {
  if (!S.chat) return toast("Nothing to compact yet");
  if (S.streaming) return toast("Wait for this turn to finish");
  toast("Compacting…");
  const r = await jpost(`/api/chats/${S.chat.id}/compact`, {});
  const d = await r.json();
  if (!r.ok) return toast(d.error || "Couldn't compact");
  await openChat(S.chat.id); toast("Conversation compacted");
}
function setCtx(used, max) {
  max = max || S.status?.num_ctx || 65536;
  const pct = Math.max(0, Math.min(1, (used || 0) / max));
  $("#ctxFg").style.strokeDashoffset = 47.12 * (1 - pct);
  const ring = $("#ctxRing");
  ring.classList.toggle("warn", pct > .6 && pct <= .78); ring.classList.toggle("hot", pct > .78);
  ring.title = used ? `Context: ${Math.round(pct * 100)}% used (${used.toLocaleString()} of ${max.toLocaleString()} tokens). Older messages are summarized automatically near 78%.` : "Context: empty";
}

// ============================================================ composer
const input = $("#input");
function autosize() { input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, 320) + "px"; input.style.overflowY = input.scrollHeight > 320 ? "auto" : "hidden"; updateSend(); slashMenu(); }
function updateSend() {
  const b = $("#sendBtn");
  if (S.streaming) { b.disabled = false; b.classList.add("stop"); b.innerHTML = ICONS.stop; b.title = "Stop (Esc)"; b.setAttribute("aria-label", "Stop"); return; }
  b.classList.remove("stop"); b.innerHTML = ICONS.send; b.title = "Send (Enter)"; b.setAttribute("aria-label", "Send");
  b.disabled = (!input.value.trim() && !S.files.length) || S.uploading > 0;
}
input.addEventListener("input", autosize);
input.addEventListener("keydown", e => {
  const sm = $("#slash");
  if (sm.classList.contains("open") && ["ArrowDown", "ArrowUp", "Tab", "Enter", "Escape"].includes(e.key) && !e.shiftKey) {
    const opts = [...sm.querySelectorAll(".opt")]; let i = opts.findIndex(o => o.classList.contains("sel"));
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); sm.classList.remove("open"); return; }
    if (e.key === "ArrowDown") { e.preventDefault(); i = (i + 1) % opts.length; }
    else if (e.key === "ArrowUp") { e.preventDefault(); i = (i - 1 + opts.length) % opts.length; }
    else { e.preventDefault(); opts[i]?.click(); return; }
    opts.forEach((o, j) => o.classList.toggle("sel", j === i)); opts[i]?.scrollIntoView({block: "nearest"}); return;
  }
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!S.streaming || input.value.trim().startsWith("/")) send(); }
  if (e.key === "ArrowUp" && !input.value && S.chat) {
    const last = [...S.chat.ui].reverse().find(m => m.role === "user");
    if (last?.text) { e.preventDefault(); input.value = last.text; autosize(); }
  }
});
$("#sendBtn").onclick = () => S.streaming ? stopRun() : send();

const BUILTIN = [
  {n: "/new", d: "Start a new session", run: () => newSession()},
  {n: "/clear", d: "Clear this conversation and start over in the same session", run: () => clearChat()},
  {n: "/handoff", d: "Start a new session with the same goal and a written brief", args: true, run: a => handoff(a)},
  {n: "/rename", d: "Rename this session (/rename new name)", args: true, run: a => a ? (S.chat ? saveTitle(S.chat.id, a).then(ok => ok && toast("Renamed")) : toast("Send a message first, then rename")) : S.chat ? renameChat(S.chat.id, S.chat.title) : toast("Send a message first, then rename")},
  {n: "/plan", d: "Switch to plan mode (read-only until you approve)", run: () => setMode("plan")},
  {n: "/mode", d: "Cycle permission mode", run: () => cycleMode()},
  {n: "/cd", d: "Change the working folder", run: () => $("#folderBtn").click()},
  {n: "/web", d: "Turn internet tools on or off", run: () => $("#webBtn").click()},
  {n: "/effort", d: "Set thinking effort: /effort instant, low, medium or high", args: true, run: a => {
    const k = {instant: "off", off: "off", none: "off", fast: "off", low: "low", med: "medium", medium: "medium", high: "high", max: "high"}[(a || "").trim().toLowerCase()];
    if (k) setEffort(k); else $("#effortBtn").click();
  }},
  {n: "/compact", d: "Summarize older messages to free up context", run: () => compactNow()},
  {n: "/rewind", d: "Undo the last message and its file edits", run: () => { if (!S.chat) return; const i = S.chat.ui.map(m => m.role).lastIndexOf("user"); if (i >= 0) rewindTo(i); }},
  {n: "/export", d: "Download this session as Markdown", run: () => S.chat && (location.href = `/api/chats/${S.chat.id}/export`)},
  {n: "/browser", d: "Open Qwen's browser panel", run: () => openPanel("browser")},
  {n: "/settings", d: "Settings", run: () => openSettings()},
  {n: "/mcp", d: "MCP servers", run: () => openSettings("mcp")},
  {n: "/agents", d: "Subagent models", run: () => openSettings("agents")},
  {n: "/memory", d: "What Qwen remembers about you", run: () => openSettings("memory")},
  {n: "/permissions", d: "Tools and always-allow rules", run: () => openSettings("permissions")},
];
function slashItems() {
  return [...BUILTIN.map(b => ({...b, src: ""})), ...S.commands.map(c => ({n: "/" + c.name, d: c.description, src: "command", body: c.body}))];
}
function slashMenu() {
  const v = input.value, sm = $("#slash");
  if (!v.startsWith("/") || v.includes(" ") || v.includes("\n")) { sm.classList.remove("open"); return; }
  const hits = slashItems().filter(s => s.n.startsWith(v.toLowerCase()));
  if (!hits.length) { sm.classList.remove("open"); return; }
  sm.innerHTML = hits.map((s, i) => `<div class="opt ${i ? "" : "sel"}" role="option" data-n="${esc(s.n)}"><span class="n">${esc(s.n)}</span><span class="d">${esc(s.d)}</span>${s.src ? `<span class="src">${esc(s.src)}</span>` : ""}</div>`).join("");
  sm.querySelectorAll(".opt").forEach(o => o.onclick = () => {
    const it = slashItems().find(s => s.n === o.dataset.n);
    if (it.body != null) { input.value = it.n + " "; autosize(); sm.classList.remove("open"); input.focus(); return; }
    input.value = ""; autosize(); it.run();
  });
  sm.classList.add("open");
}

async function addFiles(list) {
  if (!list.length) return;
  const big = list.filter(f => f.size > 200 * 1024 * 1024);
  if (big.length) { toast(`${big[0].name} is over 200 MB`); list = list.filter(f => f.size <= 200 * 1024 * 1024); if (!list.length) return; }
  const fd = new FormData(); for (const f of list) fd.append("file", f);
  S.uploading++; updateSend();
  const ph = list.map(f => { const c = el("span", "fchip up", `${ICONS.file}<span class="fn">${esc(f.name)}</span>`); $("#pending").appendChild(c); return c; });
  try {
    const r = await api("/api/upload", {method: "POST", body: fd});
    if (!r.ok) throw new Error();
    S.files.push(...await r.json());
  } catch { toast("Upload failed"); }
  S.uploading--; ph.forEach(p => p.remove()); renderPending();
}
function renderPending() {
  const box = $("#pending"); box.innerHTML = "";
  S.files.forEach((f, i) => {
    const c = el("span", "fchip", `${f.image ? `<img src="/uploads/${encodeURIComponent(f.stored)}" alt="">` : ICONS.file}<span class="fn" title="${esc(f.name)}">${esc(f.name)}</span><button aria-label="Remove">${ICONS.x}</button>`);
    c.querySelector("button").onclick = () => { S.files.splice(i, 1); renderPending(); };
    box.appendChild(c);
  });
  updateSend();
}
$("#attachBtn").onclick = () => $("#fileInput").click();
$("#fileInput").onchange = e => { addFiles([...e.target.files]); e.target.value = ""; };
let dragDepth = 0;
document.addEventListener("dragenter", e => { if (e.dataTransfer?.types?.includes("Files")) { dragDepth++; $("#composer").classList.add("drag"); } });
document.addEventListener("dragover", e => { if (e.dataTransfer?.types?.includes("Files")) e.preventDefault(); });
document.addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; $("#composer").classList.remove("drag"); } });
document.addEventListener("drop", e => { if (!e.dataTransfer?.files?.length) return; e.preventDefault(); dragDepth = 0; $("#composer").classList.remove("drag"); addFiles([...e.dataTransfer.files]); });
input.addEventListener("paste", e => { const f = [...(e.clipboardData?.files || [])]; if (f.length) { e.preventDefault(); addFiles(f); } });
$$(".card").forEach(c => c.onclick = () => { if (c.dataset.mode) setMode(c.dataset.mode, true); input.value = c.dataset.prompt; autosize(); send(); });

// ============================================================ running a turn
async function send() {
  let text = input.value.trim();
  if (text.startsWith("/")) { // built-in commands work mid-reply too; each one refuses what it can't do while Qwen is busy
    const [word, ...rest] = text.split(/\s+/);
    const b = BUILTIN.find(s => s.n === word.toLowerCase());
    if (b && (!rest.length || b.args)) { input.value = ""; autosize(); return b.run(text.slice(word.length).trim()); }
  }
  if ((!text && !S.files.length) || S.streaming || S.uploading) return;
  let display = null;
  if (text.startsWith("/")) {
    const [word] = text.split(/\s+/);
    const cmd = S.commands.find(c => "/" + c.name === word.toLowerCase());
    if (cmd) { display = text; const args = text.slice(word.length).trim(); text = cmd.body.replaceAll("$ARGUMENTS", args || "(none given)"); }
  }
  const files = S.files; S.files = []; renderPending();
  input.value = ""; autosize();
  $("#empty").style.display = "none";
  $("#thread").appendChild(userEl({text: display || text, files}));
  stick = true; autoScroll(true);
  const body = {chat_id: S.chat?.id, text, files, model: $("#model").value, display};
  if (!S.chat) { Object.assign(body, {cwd: S.draft.cwd, mode: S.draft.mode, web: S.draft.web, effort: curEffort()}); if (S.draft.title) { body.title = S.draft.title; S.draft.title = null; } }
  S.streaming = true; updateSend();
  let r, data;
  try { r = await jpost("/api/send", body); data = await r.json(); } catch { r = {ok: false}; data = {error: "Can't reach the Qwen server. Is it running?"}; }
  if (!r.ok) {
    S.streaming = false; updateSend();
    const t = new Turn($("#thread"), false); t.error(data.error || "Couldn't send");
    if (!S.chat) { input.value = display || text; autosize(); }
    return;
  }
  if (!S.chat) {
    try { S.chat = await jget(`/api/chats/${data.chat_id}`); } catch { S.chat = {id: data.chat_id, ui: [], mode: body.mode, web: body.web}; }
    history.replaceState(null, "", "#" + data.chat_id); syncControls();
  } else {
    S.chat.ui.push({role: "user", text: display || text, files});
  }
  $("#title").textContent = data.title;
  loadSessions();
  follow(data.chat_id, data.queued);
}

function follow(cid, queued) {
  const myId = ++S.followId;
  S.streaming = true; updateSend();
  const turn = new Turn($("#thread"), true);
  S.turn = turn; S.evIndex = 0;
  if (queued) turn.showWorking("Waiting for another session to finish");
  let firstBrowser = true, retries = 0;
  const connect = () => {
    if (myId !== S.followId) return;
    const es = new EventSource(`/api/chats/${cid}/stream?from=${S.evIndex}`);
    S.es = es;
    es.onmessage = m => {
      if (myId !== S.followId) return es.close();
      retries = 0;
      S.evIndex++;
      let ev; try { ev = JSON.parse(m.data); } catch { return; }
      handle(turn, ev, () => { if (firstBrowser) { firstBrowser = false; if (!narrow()) openPanel("browser"); else if (!$("#browserBtn .badge")) $("#browserBtn").appendChild(el("span", "badge")); } });
      if (ev.type === "done") { es.close(); finishRun(); }
    };
    es.onerror = () => {
      es.close();
      if (myId !== S.followId || !S.streaming) return;
      if (++retries > 8) { turn.error("Lost connection to the Qwen server."); finishRun(); return; }
      setTimeout(async () => {
        try { const c = await jget(`/api/chats/${cid}`); if (!c.running) { finishRun(); return openChat(cid, {keepScroll: true}); } } catch {}
        connect();
      }, Math.min(500 * retries, 3000));
    };
  };
  connect();
}
function handle(turn, ev, onBrowser) {
  switch (ev.type) {
    case "thinking": turn.thinking(ev.text); break;
    case "text": turn.textPiece(ev.text); break;
    case "tool_start": turn.toolStart(ev); break;
    case "tool_output": turn.toolOutput(ev); break;
    case "diff": turn.toolDiff(ev.id, ev.diff, ev.path); break;
    case "tool_end": turn.toolEnd(ev.id, ev.status, ev.result, ev.secs); break;
    case "task_info": turn.taskInfo(ev); break;
    case "task_progress": turn.taskProgress(ev); break;
    case "injection": turn.injection(ev.id, ev.reasons); break;
    case "permission": turn.permission(ev); break;
    case "question": turn.question(ev); break;
    case "plan": turn.plan(ev); break;
    case "permission_done": turn.cardDone(ev.id, ev.decision, ev.feedback); break;
    case "mode": if (S.chat) { S.chat.mode = ev.mode; syncControls(); toast(MODES[ev.mode]?.label || ev.mode); } break;
    case "todos": S.todos = ev.todos; if (S.chat) S.chat.todos = ev.todos; renderPlan(true); break;
    case "browser": updateBrowser(ev); onBrowser(); break;
    case "cwd": if (S.chat) { S.chat.cwd = ev.cwd; S.chat.short = ev.short; syncControls(); } break;
    case "usage": turn.usage.out += ev.output || 0; turn.usage.secs += ev.secs || 0; setCtx((ev.prompt || 0) + (ev.output || 0), ev.ctx); break;
    case "verify": turn.verify(ev.text); break;
    case "compacting": turn.showWorking("Compacting the conversation"); break;
    case "compacted": turn.compacted(ev.text); turn.showWorking("Working"); break;
    case "note": turn.note(ev.text); break;
    case "error": turn.error(ev.text); break;
  }
}
async function finishRun() {
  if (S.es) { S.es.close(); S.es = null; }
  const t = S.turn;
  if (t) t.finish();
  S.turn = null; S.streaming = false; updateSend(); loadSessions();
  $("#jumpBtn").classList.remove("show");
  if (document.hidden) notify("Qwen finished", $("#title").textContent);
  if (S.chat) {  // refresh server state (ui indexes for rewind, changed files)
    try {
      const c = await jget(`/api/chats/${S.chat.id}`);
      if (!c.running && S.chat && c.id === S.chat.id) {
        Object.assign(S.chat, c); syncControls();
        const users = $$("#thread > .msg-user"); const uIdx = c.ui.map((m, i) => m.role === "user" ? i : -1).filter(i => i >= 0);
        if (users.length === uIdx.length) users.forEach((node, k) => node.replaceWith(userEl(c.ui[uIdx[k]], uIdx[k])));
      }
    } catch {}
  }
}
async function stopRun() { if (S.chat) { await jpost(`/api/chats/${S.chat.id}/stop`, {}); S.turn?.showWorking("Stopping"); } }

function notify(title, body) {
  if (!document.hidden || !("Notification" in window)) return;
  if (Notification.permission === "granted") new Notification(title, {body: String(body || "").slice(0, 120)});
}

// ============================================================ side panel
const narrow = () => innerWidth <= 1060;
function openPanel(tab) {
  $("#app").classList.add("panel-open");
  S.tab = tab || S.tab; localStorage.qtab = S.tab; localStorage.qpanel = narrow() ? "" : "1";
  $$(".tab").forEach(t => t.classList.toggle("on", t.dataset.tab === S.tab));
  $$(".pane").forEach(p => p.classList.toggle("on", p.dataset.pane === S.tab));
  ["plan", "browser", "terminal"].forEach(n => $(`#${n === "terminal" ? "term" : n}Btn`).classList.toggle("on", S.tab === n));
  $("#panelBtn").classList.add("on");
  if (S.tab === "browser") refreshBrowser();
  $(`#${S.tab === "terminal" ? "term" : S.tab}Btn .badge`)?.remove();
}
function closePanel() { $("#app").classList.remove("panel-open"); localStorage.qpanel = ""; $$(".header .icon-btn").forEach(b => b.classList.remove("on")); }
function togglePanel(tab) { const open = $("#app").classList.contains("panel-open"); if (open && (!tab || S.tab === tab)) closePanel(); else openPanel(tab); }
$$(".tab").forEach(t => t.onclick = () => openPanel(t.dataset.tab));
$("#panelClose").onclick = closePanel;
$("#panelBtn").onclick = () => togglePanel();
$("#planBtn").onclick = () => togglePanel("plan");
$("#browserBtn").onclick = () => togglePanel("browser");
$("#termBtn").onclick = () => togglePanel("terminal");
function toggleSide() {
  if (innerWidth <= 820) $("#app").classList.toggle("side-shown");
  else { $("#app").classList.toggle("side-hidden"); localStorage.qside = $("#app").classList.contains("side-hidden") ? "hidden" : ""; }
}
$("#sideBtn").onclick = e => { e.stopPropagation(); toggleSide(); };
$("#scrim").onclick = () => $("#app").classList.remove("side-shown");
$(".side").addEventListener("click", e => { if (innerWidth <= 820 && e.target.closest(".sess, #newBtn, #settingsBtn")) $("#app").classList.remove("side-shown"); });
$("#newBtn").onclick = () => newSession();

function renderPlan(fromEvent) {
  const box = $("#planPane"), todos = S.todos || [];
  $("#planCount").textContent = todos.length ? `${todos.filter(t => t.status === "completed").length}/${todos.length}` : "";
  if (!todos.length) { box.innerHTML = `<div class="pane-empty">No plan yet.<br>For bigger tasks Qwen writes its steps here and checks them off as it goes.</div>`; return; }
  const done = todos.filter(t => t.status === "completed").length;
  box.innerHTML = `<div class="progress"><div style="width:${Math.round(done / todos.length * 100)}%"></div></div>` +
    todos.map(t => `<div class="todo ${esc(t.status)}"><span class="box">${t.status === "completed" ? ICONS.check : ""}</span><span>${esc(t.content)}</span></div>`).join("");
  if (fromEvent && !($("#app").classList.contains("panel-open") && S.tab === "plan")) {
    if (!$("#app").classList.contains("panel-open") && !narrow()) openPanel("plan");
    else if (!$("#planBtn .badge")) $("#planBtn").appendChild(el("span", "badge"));
  }
}
function addTerm(cmd, out) { S.term.push({cmd, out: String(out || "").slice(-30000)}); if (S.term.length > 200) S.term.shift(); renderTerm(); }
function renderTerm() {
  const box = $("#termPane");
  $("#termCount").textContent = S.term.length || "";
  if (!S.term.length) { box.innerHTML = `<div class="pane-empty">Commands Qwen runs show up here with their output.</div>`; return; }
  box.innerHTML = "";
  for (const t of S.term) { const e = el("div", "entry"); const c = el("div", "cmd"); c.textContent = t.cmd; const o = el("div", "out"); o.textContent = t.out; e.append(c, o); box.appendChild(e); }
  box.scrollTop = box.scrollHeight;
}
function addChange(path, diff) { S.changes = S.changes.filter(c => c.path !== path || c.diff !== diff); S.changes.push({path, diff}); if (S.changes.length > 100) S.changes.shift(); renderChanges(); }
function renderChanges() {
  const box = $("#chgPane");
  $("#chgCount").textContent = S.changes.length || "";
  if (!S.changes.length) { box.innerHTML = `<div class="pane-empty">Files Qwen creates or edits in this session show up here as diffs.</div>`; return; }
  box.innerHTML = "";
  for (const c of [...S.changes].reverse()) { const w = el("div", "change"); w.appendChild(diffEl(c.diff, c.path)); box.appendChild(w); }
}

// ------------------------------------------------------------ browser panel
function updateBrowser(st) {
  if (!st || !st.ts) return;
  if (document.activeElement !== $("#bUrl")) $("#bUrl").value = st.url || "";
  const view = $("#bView");
  let img = view.querySelector("img");
  if (!img) {
    view.innerHTML = `<span class="live-tag"><i></i>LIVE</span>`;
    img = el("img"); img.alt = "Qwen's browser"; view.appendChild(img);
    img.onclick = e => {
      if (!img.naturalWidth) return;
      const x = e.offsetX * img.naturalWidth / img.clientWidth, y = e.offsetY * img.naturalHeight / img.clientHeight;
      browserAct({action: "click", x, y});
    };
  }
  img.src = `/api/browser/shot?t=${st.ts}`;
}
async function refreshBrowser() { try { updateBrowser(await jget("/api/browser/state")); } catch {} }
async function browserAct(body) { try { const r = await jpost("/api/browser", body); if (r.ok) updateBrowser(await r.json()); } catch { toast("Browser action failed"); } }
$("#bUrl").onkeydown = e => { if (e.key === "Enter" && e.target.value.trim()) { let u = e.target.value.trim(); if (!/^[a-z]+:\/\//i.test(u)) u = "https://" + u; browserAct({action: "navigate", url: u}); e.target.blur(); } };
$("#bBack").onclick = () => browserAct({action: "back"});
$("#bReload").onclick = () => browserAct({action: "reload"});
$("#bType").onkeydown = e => { if (e.key === "Enter") { browserAct({action: "type", text: e.target.value, enter: true}); e.target.value = ""; } };
$("#bScrollUp").onclick = () => browserAct({action: "scroll", direction: "up"});
$("#bScrollDown").onclick = () => browserAct({action: "scroll", direction: "down"});
setInterval(() => { if ($("#app").classList.contains("panel-open") && S.tab === "browser" && !document.hidden) refreshBrowser(); }, 3000);

// ============================================================ settings
const SETTINGS_TABS = [
  ["general", "General", '<path d="M4 6h16M4 12h16M4 18h10"/>'],
  ["agents", "Subagents", '<circle cx="9" cy="8" r="3"/><circle cx="17" cy="10" r="2.5"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M15 20c0-2 1-4 4-4"/>'],
  ["instructions", "Instructions", '<path d="M14 3H6a2 2 0 00-2 2v14a2 2 0 002 2h12a2 2 0 002-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>'],
  ["mcp", "MCP servers", '<path d="M8 3v6M16 3v6M6 9h12v3a6 6 0 01-12 0zM12 18v3"/>'],
  ["commands", "Commands", '<path d="M7 8l-4 4 4 4M17 8l4 4-4 4M14 4l-4 16"/>'],
  ["permissions", "Permissions", '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/>'],
  ["memory", "Memory", '<path d="M12 5a3 3 0 00-5.8 1A3 3 0 004 11a3 3 0 001 5.5A3 3 0 0010 19a2 2 0 002 1V5z"/><path d="M12 5a3 3 0 015.8 1A3 3 0 0120 11a3 3 0 01-1 5.5A3 3 0 0114 19a2 2 0 01-2 1"/>'],
];
function openSheet(title, html, foot = "") {
  $("#mTitle").textContent = title; $("#mBody").innerHTML = html; $("#mFoot").innerHTML = foot; $("#modal").classList.add("open");
}
const closeSheet = () => { $("#modal").classList.remove("open"); input.focus(); };
$("#mClose").onclick = closeSheet;
$("#modal").onclick = e => { if (e.target.id === "modal") closeSheet(); };
$("#settingsBtn").onclick = () => openSettings();

function openSettings(tab = "general") {
  openSheet("Settings", `<div class="settings"><nav class="s-nav">${SETTINGS_TABS.map(([k, l, d]) => `<button data-k="${k}">${svg(d, 15)}${l}</button>`).join("")}</nav><div class="s-body" id="sBody"></div></div>`);
  $("#mBody").style.padding = "0"; $("#mBody").style.display = "flex";
  $$(".s-nav button").forEach(b => b.onclick = () => showSettingsTab(b.dataset.k));
  showSettingsTab(tab);
}
async function showSettingsTab(k) {
  $$(".s-nav button").forEach(b => b.classList.toggle("on", b.dataset.k === k));
  const body = $("#sBody"); body.innerHTML = `<div class="pane-empty">Loading…</div>`; body.scrollTop = 0;
  try { await SETTINGS_VIEWS[k](body); } catch (e) { body.innerHTML = `<div class="banner err">${ICONS.alert}<span>${esc(e.message || "Couldn't load this")}</span></div>`; }
}
function sw(on) { return `<button class="switch ${on ? "on" : ""}" role="switch" aria-checked="${!!on}"></button>`; }
const SETTINGS_VIEWS = {
  async general(body) {
    const s = await jget("/api/settings");
    body.innerHTML = `<h3>General</h3><p class="lead">How the agent behaves in every session.</p>
      <div class="row"><div class="rt"><b>Automatic verification</b><span>If Qwen changes files and stops without checking them, it's sent back to run the tests, build, or read them back.</span></div>${sw(s.auto_verify).replace("<button", '<button data-k="auto_verify"')}</div>
      <div class="row"><div class="rt"><b>Prompt-injection guard</b><span>Scans everything Qwen reads. If a page or file tries to give it orders, Qwen is warned and every action for the rest of the turn needs your OK.</span></div>${sw(s.injection_guard).replace("<button", '<button data-k="injection_guard"')}</div>
      <div class="row"><div class="rt"><b>Auto-compact</b><span>Summarize older messages when the context window is about 78% full, so long sessions keep going.</span></div>${sw(s.auto_compact).replace("<button", '<button data-k="auto_compact"')}</div>
      <div class="row"><div class="rt"><b>Context window</b><span>How much of the conversation Qwen keeps in view. Bigger costs a little memory and slows the first reply after reopening a long chat. Each model is capped at its own maximum.</span></div>
        <select class="select" id="ctxSel">${s.ctx_choices.map(v => `<option value="${v}" ${s.num_ctx === v ? "selected" : ""}>${v.toLocaleString()} tokens${v === s.model_max_ctx ? " (model max)" : ""}</option>`).join("")}</select></div>
      <div class="row"><div class="rt"><b>Thinking effort</b><span>For models that can think before answering. Higher is slower but more careful.</span></div>
        <select class="select" id="thinkSel">${[["false", "Off"], ["low", "Low"], ["medium", "Medium"], ["high", "High"]].map(([v, l]) => `<option value="${v}" ${String(s.think) === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      <h4>Keyboard</h4>
      <div class="tool-list" style="font-family:var(--font)">${[["⌘K", "New session"], ["⌘B", "Toggle sidebar"], ["⌘.", "Toggle side panel"], ["⌘,", "Settings"], ["⇧⇥", "Switch mode"], ["Esc", "Stop / close"], ["↑", "Edit last message"], ["1 2 3", "Answer approval cards"]].map(([k, l]) => `<div><kbd>${k}</kbd><span>${l}</span></div>`).join("")}</div>`;
    body.querySelectorAll(".switch").forEach(b => b.onclick = async () => {
      const on = !b.classList.contains("on"); b.classList.toggle("on", on); b.setAttribute("aria-checked", on);
      await jpost("/api/settings", {[b.dataset.k]: on}, "PUT"); toast("Saved");
    });
    $("#ctxSel").onchange = async e => {
      const v = +e.target.value;
      await jpost("/api/settings", {num_ctx: v}, "PUT");
      if (S.status) S.status.num_ctx = s.model_max_ctx ? Math.min(v, s.model_max_ctx) : v;
      if (S.chat) { try { const c = await jget(`/api/chats/${S.chat.id}`); S.chat.num_ctx = c.num_ctx; setCtx(c.last_prompt, c.num_ctx); } catch {} }
      toast(`Context window: ${v.toLocaleString()} tokens`);
    };
    $("#thinkSel").onchange = async e => { await jpost("/api/settings", {think: e.target.value === "false" ? false : e.target.value}, "PUT"); toast("Saved"); };
  },
  async agents(body) {
    const s = await jget("/api/settings");
    const models = (S.status?.models || []).filter(m => m.tools);
    const opt = cur => `<option value="" ${!cur ? "selected" : ""}>Same as the session's model</option>` + models.map(m => `<option value="${esc(m.name)}" ${cur === m.name ? "selected" : ""}>${esc(m.name.replace(/^huihui_ai\//, ""))} · ${m.size_gb} GB</option>`).join("");
    const why = {explore: "Many quick reads and searches, so a fast model fits best.", research: "Searching and summarizing sources; fast is usually enough.",
      general: "Real multi-step work; use your strongest model.", verify: "Has to catch mistakes; use your strongest model."};
    body.innerHTML = `<h3>Subagents</h3><p class="lead">Qwen hands self-contained jobs to subagents. Each one starts with a clean context and its own model, and several can run at once. The rules for when to delegate are in Instructions.</p>
      ${Object.entries(s.subagents).map(([k, d]) => `<div class="row"><div class="rt"><b><span class="agent-tag ${k}">${k}</span>${esc(d)}</b><span>${why[k] || ""}</span></div><select class="select" data-a="${k}">${opt(s.agents[k])}</select></div>`).join("")}
      <p class="lead" style="margin-top:14px">If a chosen model isn't installed or can't use tools, the subagent falls back to the session's model.</p>`;
    body.querySelectorAll("select").forEach(sel => sel.onchange = async () => { await jpost("/api/settings", {agents: {[sel.dataset.a]: sel.value}}, "PUT"); toast("Saved"); });
  },
  async instructions(body) {
    const d = await jget("/api/instructions");
    const proj = S.chat?.instructions || [];
    body.innerHTML = `<h3>Instructions</h3><p class="lead">Qwen's operating rules, loaded into every session: prompt-injection rules, when to delegate to subagents, and the verification loop. Project files (AGENTS.md, QWEN.md, CLAUDE.md in the working folder) are added on top.</p>
      ${proj.length ? `<div class="banner verify">${ICONS.file}<span>This session also loads: ${proj.map(esc).join(", ")}</span></div>` : ""}
      <textarea class="editor" id="instrEd" spellcheck="false"></textarea>
      <div class="s-actions"><span class="path">${esc(d.path)}</span><button class="btn" id="instrReset">Restore defaults</button><button class="btn primary" id="instrSave">Save</button></div>`;
    $("#instrEd").value = d.text;
    $("#instrSave").onclick = async () => { const r = await jpost("/api/instructions", {text: $("#instrEd").value}, "PUT"); toast(r.ok ? "Saved. Used from the next message" : "Couldn't save"); };
    $("#instrReset").onclick = async () => {
      if (!await dialog({title: "Restore default instructions?", html: "Your edits to the global AGENTS.md will be replaced with the defaults.", ok: "Restore", danger: true})) return;
      const r = await jpost("/api/instructions", {reset: true}, "PUT"); $("#instrEd").value = (await r.json()).text; toast("Restored");
    };
  },
  async mcp(body) {
    const d = await jget("/api/mcp");
    const dotFor = st => st === "connected" ? "ok" : st === "error" ? "bad" : st === "connecting" ? "warn" : "";
    body.innerHTML = `<h3>MCP servers</h3><p class="lead">Model Context Protocol servers give Qwen extra tools. Tools from a server marked auto-approve run freely; the rest ask first unless the session is in Full access.</p>
      <div id="srvList">${d.servers.map(s => `<div class="srv">
        <div class="srv-top"><span class="dot ${dotFor(s.status)}" title="${esc(s.status)}"></span><b>${esc(s.name)}</b><span class="desc" title="${esc(s.description)}">${esc(s.description || s.kind)}</span>
          ${s.status !== "disabled" ? `<button class="btn small" data-restart="${esc(s.name)}">Reconnect</button>` : ""}${sw(!s.disabled).replace("<button", `<button data-toggle="${esc(s.name)}" title="${s.disabled ? "Enable" : "Disable"}"`)}</div>
        <div class="meta">${esc(s.kind)} · ${esc(middle(s.target, 90))}${s.autoApprove ? " · auto-approve" : ""} · ${esc(s.status)}</div>
        ${s.error ? `<div class="err">${esc(s.error)}</div>` : ""}
        ${s.tools.length ? `<div class="tools">${s.tools.map(t => `<span>${esc(t)}</span>`).join("")}</div>` : ""}</div>`).join("") || `<div class="pane-empty">No servers configured.</div>`}</div>
      <h4>Configuration</h4><p class="lead">Same format as Claude Desktop and Cursor: paste any server's config into <code>mcpServers</code>. Extra keys: <code>"disabled": true</code>, <code>"autoApprove": true</code>, <code>"description"</code>.</p>
      <textarea class="editor" id="mcpEd" spellcheck="false" style="min-height:260px"></textarea>
      <div class="s-actions"><span class="path">${esc(d.path)}</span><button class="btn" id="mcpRefresh">Refresh status</button><button class="btn primary" id="mcpSave">Save & connect</button></div>`;
    $("#mcpEd").value = d.config;
    body.querySelectorAll("[data-toggle]").forEach(b => b.onclick = async () => { await jpost("/api/mcp", {toggle: b.dataset.toggle}, "PUT"); toast("Saved"); setTimeout(() => showSettingsTab("mcp"), 1500); });
    body.querySelectorAll("[data-restart]").forEach(b => b.onclick = async () => { await jpost("/api/mcp", {restart: b.dataset.restart}, "PUT"); toast("Reconnecting…"); setTimeout(() => showSettingsTab("mcp"), 2500); });
    $("#mcpRefresh").onclick = () => showSettingsTab("mcp");
    $("#mcpSave").onclick = async () => {
      const r = await jpost("/api/mcp", {config: $("#mcpEd").value}, "PUT");
      const res = await r.json();
      if (!r.ok) return toast(res.error || "Invalid config");
      toast("Saved. Connecting…"); setTimeout(() => showSettingsTab("mcp"), 2500);
    };
  },
  async commands(body) {
    const d = await jget("/api/commands"); S.commands = d.commands;
    body.innerHTML = `<h3>Commands</h3><p class="lead">Type <kbd>/</kbd> in the message box. Built-in commands control the app; your own commands are Markdown files in <code>${esc(d.path)}</code>, and <code>$ARGUMENTS</code> is replaced with whatever you type after the command.</p>
      <h4>Your commands</h4>${d.commands.map(c => `<div class="cmd-item"><b>/${esc(c.name)}</b><span>${esc(c.description)}</span></div>`).join("") || `<div class="note">None yet.</div>`}
      <h4>Built in</h4>${BUILTIN.map(c => `<div class="cmd-item"><b>${esc(c.n)}</b><span>${esc(c.d)}</span></div>`).join("")}`;
  },
  async permissions(body) {
    await checkStatus();
    const tools = S.status?.tools || [];
    const g = {read: "auto", edit: "edit", exec: "asks", browser: "browser"};
    const rules = S.chat?.allow || [];
    body.innerHTML = `<h3>Permissions</h3><p class="lead"><span class="tg exec">asks</span> runs only after you approve, unless the session is in Full access. <span class="tg edit">edit</span> asks in “Ask before edits”. <span class="tg read">auto</span> and <span class="tg browser">browser</span> run freely (the browser is a separate profile signed in to nothing). Secret files always ask. sudo and disk-wiping commands are always refused. After a suspected prompt injection, everything asks.</p>
      <h4>Always allowed in this session</h4>
      ${S.chat ? (rules.length ? rules.map(r => `<div class="rule"><span>${esc(r.replace(/^bash:/, "bash: "))}</span><button class="btn small" data-r="${esc(r)}">Remove</button></div>`).join("") : `<div class="note">None. Pick “Always allow” on an approval card to add one.</div>`) : `<div class="note">Open a session to see its rules.</div>`}
      <h4>All tools (${tools.length})</h4>
      <div class="tool-list">${tools.map(t => `<div title="${esc(t.name)}"><span class="tg ${esc(t.group)}">${g[t.group] || t.group}</span><span>${esc(t.name)}</span></div>`).join("")}</div>`;
    body.querySelectorAll(".rule button").forEach(b => b.onclick = async () => { await patchChat({allow: rules.filter(r => r !== b.dataset.r)}); showSettingsTab("permissions"); });
  },
  async memory(body) {
    const m = await jget("/api/memory");
    const kb = S.status?.knowledge || [];
    body.innerHTML = `<h3>Memory</h3><p class="lead">Facts Qwen saved with “remember”, used in every session.</p>
      ${m.text ? `<pre class="result-text" style="max-height:260px">${esc(m.text)}</pre><div class="s-actions"><span class="path"></span><button class="btn danger" id="forget">Forget everything</button></div>` : `<div class="note">Nothing yet. Say “remember that…” in any session.</div>`}
      <h4>Knowledge library</h4>
      ${kb.length ? kb.map(k => `<div class="cmd-item"><b style="color:var(--text-2)">${esc(k)}</b></div>`).join("") : `<div class="note">No files yet.</div>`}
      <p class="lead" style="margin-top:12px">Drop any .md file into ~/Projects/local-agent/knowledge and Qwen can look things up in it from the next message.</p>`;
    const f = $("#forget");
    if (f) f.onclick = async () => { if (await dialog({title: "Wipe Qwen's memory?", html: "Everything Qwen has remembered about you will be deleted.", ok: "Forget everything", danger: true})) { await api("/api/memory", {method: "DELETE"}); toast("Memory wiped"); showSettingsTab("memory"); } };
  },
};

// ============================================================ status
async function checkStatus() {
  try {
    const s = await jget("/api/status");
    S.status = s; S.home = s.home; if ((s.user || "") !== (localStorage.quser || "")) { localStorage.quser = s.user || ""; greet(localStorage.quser); }
    const mcpOn = (s.mcp || []).filter(m => m.status === "connected");
    $("#dot").className = "dot " + (s.ollama ? "ok" : "bad");
    const loaded = (s.loaded || []).length ? "model loaded" : "model loads on first message";
    $("#statusText").textContent = s.ollama ? `Ollama · ${loaded}${mcpOn.length ? ` · ${mcpOn.length} MCP` : ""}` : "Ollama is off · click to start";
    $("#statusRow").title = s.ollama ? `Loaded: ${(s.loaded || []).join(", ") || "none"}\nMCP: ${(s.mcp || []).map(m => `${m.name} (${m.status})`).join(", ") || "none"}` : "Click to start Ollama";
    const sel = $("#model"), prev = sel.value || S.chat?.model || localStorage.qmodel || s.default;
    const names = s.models.map(m => m.name).join("|");
    if (sel.dataset.names !== names) {
      sel.dataset.names = names; sel.innerHTML = "";
      for (const m of s.models) {
        const o = el("option"); o.value = m.name;
        o.textContent = m.name.replace(/^huihui_ai\//, "").replace(/:latest$/, "") + (m.tools ? "" : " · no tools");
        sel.appendChild(o);
      }
    }
    sel.value = [...sel.options].some(o => o.value === prev) ? prev : s.default;
    if (!S.draft.cwd) S.draft.cwd = s.home;
    syncControls();
  } catch { $("#dot").className = "dot bad"; $("#statusText").textContent = "Qwen server unreachable"; }
}
$("#statusRow").onclick = async () => {
  if ($("#dot").classList.contains("bad")) { $("#statusText").textContent = "Starting Ollama…"; try { await jpost("/api/ollama/start", {}); } catch {} }
  checkStatus();
};
$("#statusRow").onkeydown = e => { if (e.key === "Enter") $("#statusRow").click(); };
async function loadCommands() { try { S.commands = (await jget("/api/commands")).commands; } catch {} }

// ============================================================ keyboard
function cycleMode() { const c = cur(); setMode(MODE_ORDER[(MODE_ORDER.indexOf(c.mode) + 1) % MODE_ORDER.length]); }
document.addEventListener("keydown", e => {
  const mod = e.metaKey || e.ctrlKey;
  const modalOpen = $("#modal").classList.contains("open") || $("#dialog").classList.contains("open");
  const k = e.key.toLowerCase();
  if (mod && k === "k") { e.preventDefault(); closeSheet(); newSession(); }
  else if (mod && k === "b") { e.preventDefault(); toggleSide(); }
  else if (mod && e.key === ".") { e.preventDefault(); togglePanel(); }
  else if (mod && e.key === ",") { e.preventDefault(); openSettings(); }
  else if (e.key === "Tab" && e.shiftKey && document.activeElement === input) { e.preventDefault(); cycleMode(); }
  else if (e.key === "Escape") {
    if ($("#menu").classList.contains("open")) closeMenu();
    else if ($("#modal").classList.contains("open")) closeSheet();
    else if ($("#app").classList.contains("side-shown")) $("#app").classList.remove("side-shown");
    else if (narrow() && $("#app").classList.contains("panel-open") && !S.turn?.cards.size) closePanel();
    else if (S.streaming && !S.turn?.cards.size) stopRun();
  }
  else if (!modalOpen && !mod && S.turn?.cards.size && /^[1-9]$/.test(e.key)) {
    const a = document.activeElement;
    if (a && a.tagName === "INPUT") return;
    if (a === input && input.value) return;
    const card = [...S.turn.cards][0];
    const opts = [...card.querySelectorAll(".opt-btn:not(:disabled)")];
    const n = parseInt(e.key);
    if (n <= opts.length) { e.preventDefault(); opts[n - 1].click(); }
  }
});
let resizeT;
addEventListener("resize", () => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (innerWidth > 820) $("#app").classList.remove("side-shown"); }, 100); });

function greet(name) {
  const h = new Date().getHours(), n = name ? ", " + name : "";
  $("#greet").textContent = h < 5 ? `Up late${n}. What are we building?` : h < 12 ? `Morning${n}. What should we work on?` : h < 18 ? `Afternoon${n}. What should we work on?` : `Evening${n}. What should we work on?`;
}
// ============================================================ start
(async () => {
  greet(localStorage.quser || "");
  if ("Notification" in window && Notification.permission === "default") document.addEventListener("click", () => Notification.requestPermission(), {once: true});
  if (localStorage.qside === "hidden" && innerWidth > 820) $("#app").classList.add("side-hidden");
  await Promise.all([checkStatus(), loadCommands()]);
  setInterval(checkStatus, 20000);
  resetPanels();
  if (localStorage.qpanel && !narrow()) openPanel(S.tab);
  await loadSessions();
  const id = location.hash.slice(1);
  if (/^[a-f0-9]{32}$/.test(id)) openChat(id); else newSession();
  autosize();
  setInterval(() => { if (!S.streaming) loadSessions(); }, 15000);
})();
