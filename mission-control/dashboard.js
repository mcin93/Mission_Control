/* Mission_Control dashboard
 * Reads a config (host project's mission-control.config.json, or falls back
 * to ../example.config.json), then draws a motherboard cutaway.
 *
 * Hard rule: nothing project-specific. Everything renders from the config.
 */

const NS = "http://www.w3.org/2000/svg";

const STAGE_W = 1200;
const STAGE_H = 820;
const PADDING_X = 140;
const PADDING_Y = 180;
const COMPONENT_SCALE = 0.65;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4.0;

let ZOOM = 1.0;
let PAN_X = 0;
let PAN_Y = 0;

const TYPE_COLOR = {
  scraper: "#3aaaff",
  database: "#7af2c0",
  api: "#d9b56b",
  service: "#ff3aa0",
  frontend: "#7af2c0",
  external: "#ffc14a",
  job: "#3aaaff",
  module: "#ffc14a",
};

const STATUS_COLOR = { healthy: "#7af2c0", warning: "#ffc14a", broken: "#ff3a4a" };
const STATUS_LED   = { healthy: "led-good", warning: "led-warn",  broken: "led-bad"  };

// ---------- bootstrap ----------

let PROJECTS = [];
let ACTIVE_PROJECT_ID = null;
let CURRENT_CFG = null;
let DRILL_PATH = [];          // stack of parent component ids (empty = top level)
let ACTIVE_TAGS = new Set();  // active tag filters (empty = no filtering)

setInterval(() => {
  if (CURRENT_CFG) {
    const fileName = CURRENT_CFG.__source.split("/").pop();
    const sync = formatSync(CURRENT_CFG.last_synced_at);
    const count = activeLevel(CURRENT_CFG).components.length;
    document.getElementById("header-sub").textContent =
      `BIOS v2.6.0526 ◢ ${fileName} ◢ ${count} PARTS ◢ SYNC ${sync}`;
    // also re-render the headline so the relative "synced 3m ago" stays fresh
    renderHeadline(CURRENT_CFG);
  }
}, 30000);

// returns the components + connections currently in view (top level or drilled child set)
function activeLevel(cfg) {
  let comps = cfg.components || [];
  let conns = cfg.connections || [];
  for (const pid of DRILL_PATH) {
    const parent = comps.find(c => c.id === pid);
    if (!parent || !Array.isArray(parent.children) || parent.children.length === 0) break;
    comps = parent.children;
    conns = parent.child_connections || [];
  }
  return { components: comps, connections: conns };
}

(async function init() {
  PROJECTS = await loadProjects();
  await populatePicker();
  document.getElementById("refresh-btn").addEventListener("click", () => loadActive(true));
  const resetBtn = document.getElementById("reset-layout-btn");
  if (resetBtn) resetBtn.addEventListener("click", () => resetLayout(CURRENT_CFG));
  const saveBtn = document.getElementById("save-view-btn");
  if (saveBtn) saveBtn.addEventListener("click", () => saveView(CURRENT_CFG));
  document.getElementById("zoom-in-btn")?.addEventListener("click", () => setZoom(ZOOM * 1.25));
  document.getElementById("zoom-out-btn")?.addEventListener("click", () => setZoom(ZOOM / 1.25));
  document.getElementById("zoom-fit-btn")?.addEventListener("click", () => resetView());
  initStageInteractions();
  initProjectActions();
  initThemePicker();
  document.getElementById("project-select").addEventListener("change", e => {
    ACTIVE_PROJECT_ID = e.target.value;
    localStorage.setItem("mc.active", ACTIVE_PROJECT_ID);
    loadActive();
  });
  ACTIVE_PROJECT_ID = pickInitialProject();
  document.getElementById("project-select").value = ACTIVE_PROJECT_ID || "";
  await loadActive();
})();

async function loadProjects() {
  // 1. Try the registry first
  try {
    const r = await fetch("../projects.json", { cache: "no-store" });
    if (r.ok) {
      const data = await r.json();
      if (Array.isArray(data.projects) && data.projects.length > 0) return data.projects;
    }
  } catch (_) {}
  // 2. Fall back: pretend there's just one local "host" project
  return [
    { id: "host", name: "This project", config_path: "mission-control.config.json" },
    { id: "example", name: "Example Project", config_path: "example.config.json" },
  ];
}

function pickInitialProject() {
  const saved = localStorage.getItem("mc.active");
  if (saved && PROJECTS.some(p => p.id === saved)) return saved;
  return PROJECTS[0]?.id || null;
}

async function populatePicker() {
  const sel = document.getElementById("project-select");
  sel.replaceChildren();
  PROJECTS.forEach(p => {
    const o = document.createElement("option");
    o.value = p.id;
    o.textContent = p.name;
    sel.appendChild(o);
  });
}

async function loadActive(forceFresh = false) {
  closeComponentBubble?.();
  const proj = PROJECTS.find(p => p.id === ACTIVE_PROJECT_ID);
  if (!proj) { showEmpty(); return; }
  const cfg = await loadConfig(proj, forceFresh);
  resetStage();
  if (!cfg) { showEmpty(proj); return; }
  cfg.__projectId = proj.id;
  // resolve current view level (top vs drilled child set)
  cfg.__activeLevel = activeLevel(cfg);
  renderHeader(cfg, proj);
  renderHUD(cfg);
  renderHeadline(cfg);
  renderReadiness(cfg);
  renderTagBar(cfg);
  renderBreadcrumb(cfg);
  layout(cfg);
  applyStoredPositions(cfg);
  drawComponents(cfg);
  drawConnections(cfg);
  drawParticles(cfg);
  renderAudit(cfg);
  applyTagFilter(cfg);
  CURRENT_CFG = cfg;
  loadView(cfg);
}

function resetStage() {
  ["traces","sparks","components","particles","labels"].forEach(id => {
    document.getElementById(id).replaceChildren();
  });
  document.getElementById("placeholder").style.display = "none";
  document.getElementById("engine").style.opacity = "1";
}

async function loadConfig(proj, forceFresh) {
  const url = "../" + proj.config_path;
  try {
    const r = await fetch(url + (forceFresh ? `?t=${Date.now()}` : ""), { cache: "no-store" });
    if (!r.ok) return null;
    const cfg = await r.json();
    if (!validate(cfg)) return null;
    cfg.__source = url;
    return cfg;
  } catch (_) { return null; }
}

function validate(cfg) {
  return (
    cfg && typeof cfg.project_name === "string" &&
    Array.isArray(cfg.components) && cfg.components.length > 0 &&
    cfg.components.every(c => c.id && c.name && c.type && c.status)
  );
}

function showEmpty(proj) {
  document.getElementById("placeholder").style.display = "flex";
  document.getElementById("engine").style.opacity = ".15";
  document.getElementById("post").textContent = "POST: NO CONFIG";
  const phLine = document.getElementById("ph-line");
  if (phLine && proj) phLine.textContent = `> no config detected for ${proj.name}`;
  const inner = document.getElementById("audit-inner");
  inner.replaceChildren();
  const empty = document.createElement("div");
  empty.className = "audit-empty";
  empty.textContent = "No findings — config not loaded.";
  inner.appendChild(empty);
  document.getElementById("audit-footer").textContent = "";
}

// ---------- header / HUD ----------

function renderHeader(cfg, proj) {
  document.getElementById("header-project").textContent = (cfg.project_name || proj?.name || "MAINBOARD").toUpperCase();
  const fileName = cfg.__source.split("/").pop();
  const sync = formatSync(cfg.last_synced_at);
  const count = (cfg.__activeLevel || activeLevel(cfg)).components.length;
  document.getElementById("header-sub").textContent =
    `BIOS v2.6.0526 ◢ ${fileName} ◢ ${count} PARTS ◢ SYNC ${sync}`;
}

function formatSync(iso) {
  if (!iso) return "—";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "—";
  const diffMs = Date.now() - t;
  if (diffMs < 0) return "just now";
  const s = Math.floor(diffMs / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  // fall back to date
  return new Date(t).toISOString().slice(0, 10);
}

function renderHUD(cfg) {
  document.getElementById("hud-project").textContent = `${cfg.project_name.toUpperCase()}-PCB`;
  document.getElementById("hud-phase").textContent = cfg.current_phase || "idle";
  const visible = (cfg.__activeLevel || activeLevel(cfg)).components;
  const counts = { healthy: 0, warning: 0, broken: 0 };
  visible.forEach(c => { counts[c.status] = (counts[c.status]||0) + 1; });
  const total = visible.length;
  const post = document.getElementById("post");
  post.replaceChildren();
  appendText(post, `POST: ${total}/${total} PARTS DETECTED · `);
  const ok = document.createElement("b");
  ok.textContent = `${counts.healthy} OK`;
  post.appendChild(ok);
  if (counts.warning) appendText(post, ` · ${counts.warning} WARN`);
  if (counts.broken) {
    appendText(post, " · ");
    const bad = document.createElement("span");
    bad.className = "b";
    bad.textContent = `${counts.broken} FAULT`;
    post.appendChild(bad);
  }
}

// ---------- auto-layout ----------

function layout(cfg) {
  const comps = (cfg.__activeLevel || activeLevel(cfg)).components;
  const n = comps.length;
  const cols = Math.max(1, Math.ceil(Math.sqrt(n * 1.5)));
  const rows = Math.max(1, Math.ceil(n / cols));
  const cellW = cols > 1 ? (STAGE_W - PADDING_X * 2) / (cols - 1) : 0;
  const cellH = rows > 1 ? (STAGE_H - PADDING_Y * 2) / (rows - 1) : 0;
  comps.forEach((c, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    c.__x = (cols === 1) ? STAGE_W / 2 : PADDING_X + col * cellW;
    c.__y = (rows === 1) ? STAGE_H / 2 : PADDING_Y + row * cellH;
  });
}

// ---------- component drawing ----------

function drawComponents(cfg) {
  const root = document.getElementById("components");
  cfg.__nodeById = {};
  (cfg.__activeLevel || activeLevel(cfg)).components.forEach(c => {
    const g = el("g", {
      transform: `translate(${c.__x} ${c.__y}) scale(${COMPONENT_SCALE})`,
      "data-id": c.id,
      class: "node",
    });
    // invisible hit area — covers the whole chip including labels so clicks
    // in gaps between painted shapes still register for drag
    g.appendChild(el("rect", {
      x: -130, y: -100, width: 260, height: 200,
      fill: "transparent", class: "hit",
    }));
    const renderer = RENDERERS[c.type] || RENDERERS.module;
    renderer(g, c);
    drawProgress(g, c);
    drawComponentLabel(g, c);
    drawFindingBadge(g, c, cfg);
    drawFlowBadge(g, c, cfg);
    root.appendChild(g);
    cfg.__nodeById[c.id] = g;
    enableDrag(g, c, cfg);
  });
}

// START / OUTPUT / ORPHAN flow markers — green if no incoming, blue if no
// outgoing, grey if neither (isolated module).
function drawFlowBadge(g, c, cfg) {
  const conns = (cfg.__activeLevel || activeLevel(cfg)).connections || [];
  let hasInc = false, hasOut = false;
  for (const cn of conns) {
    if (cn.to === c.id)   hasInc = true;
    if (cn.from === c.id) hasOut = true;
    if (hasInc && hasOut) break;
  }
  const isStart = !hasInc, isEnd = !hasOut;
  if (!isStart && !isEnd) return;

  const mkPill = (text, x, fill, ink) => {
    const w = text.length * 6.5 + 12;
    const pill = el("g", { transform: `translate(${x} -110)`, class: "flow-badge" });
    pill.appendChild(el("rect", { x: -w/2, y: -8, width: w, height: 16, rx: 3, fill, stroke: "#0a0a0b", "stroke-width": .8, filter: `drop-shadow(0 0 6px ${fill}aa)` }));
    pill.appendChild(svgText(0, 4, text, { "text-anchor": "middle", "font-family": "JetBrains Mono, ui-monospace, monospace", "font-size": 10, fill: ink, "font-weight": 700, "letter-spacing": ".14em" }));
    g.appendChild(pill);
  };
  if (isStart && isEnd)      mkPill("○ ORPHAN", 0,    "#5e6571", "#fff");
  else {
    if (isStart) mkPill("▶ START",   -60, "#3ecf8e", "#0a0b0d");
    if (isEnd)   mkPill("OUTPUT ■",   60, "#0f62fe", "#fff");
  }
}

const SEV_RANK = { CRITICAL: 3, WARNING: 2, SUGGESTION: 1 };

function drawFindingBadge(g, c, cfg) {
  const open = (cfg.findings || []).filter(
    f => f.component_id === c.id && (!f.status || f.status === "open")
  );
  if (open.length === 0) return;
  const worst = open.reduce((a, b) =>
    (SEV_RANK[b.severity] || 0) > (SEV_RANK[a.severity] || 0) ? b : a
  );
  const sevClass = (worst.severity || "warning").toLowerCase();
  const badge = el("g", {
    transform: "translate(96 -78)",
    class: `finding-badge sev-${sevClass}`,
  });
  badge.appendChild(el("circle", { r: 16, class: "badge-bg" }));
  badge.appendChild(el("circle", { r: 16, class: "badge-ring" }));
  badge.appendChild(svgText(0, 6, String(open.length), {
    class: "badge-count", "text-anchor": "middle",
  }));
  g.appendChild(badge);
}

function drawProgress(g, c) {
  if (typeof c.progress !== "number") return;
  const p = Math.max(0, Math.min(100, c.progress));
  g.appendChild(el("rect", { x:-60, y:84, width:120, height:5, rx:1, class:"progress-track" }));
  g.appendChild(el("rect", { x:-60, y:84, width:(120 * p/100), height:5, rx:1, class:`progress-fill ${c.status}` }));
  g.appendChild(svgText(0, 99, `${p}%`, { class:"progress-lbl", "text-anchor":"middle" }));
}

function drawComponentLabel(g, c) {
  g.appendChild(svgText(0, -92, c.name.toUpperCase(), { class:"chip-lbl", "text-anchor":"middle" }));
  if (c.description) {
    g.appendChild(svgText(0, 76, truncate(c.description, 38), { class:"chip-sub", "text-anchor":"middle" }));
  }
  g.appendChild(el("circle", { cx:-70, cy:-70, r:4, class: STATUS_LED[c.status] }));
}

// ---------- type renderers ----------

const RENDERERS = {
  scraper(g, c) {
    g.appendChild(el("rect", { x:-90, y:-70, width:180, height:140, rx:6, fill:"url(#chipGrad)", stroke:"#1a1c1d", "stroke-width":2 }));
    g.appendChild(el("rect", { x:-86, y:-66, width:172, height:132, rx:4, fill:"none", stroke:"#d9b56b44", "stroke-width":0.6 }));
    const failBudget = c.status === "broken" ? 5 : c.status === "warning" ? 2 : 0;
    const failing = pickN(15, failBudget, c.id);
    for (let i = 0; i < 15; i++) {
      const col = i % 5, row = Math.floor(i/5);
      const x = -60 + col * 30;
      const y = -36 + row * 36;
      const bad = failing.has(i);
      const sub = el("g", { transform: `translate(${x} ${y})` });
      sub.appendChild(el("rect", { x:-10, y:-7, width:20, height:14, rx:1, fill:"#0a0a0b", stroke: bad ? "#ff3a4a" : "#d9b56b", "stroke-width":1 }));
      sub.appendChild(el("rect", { x:-8, y:-2, width:16, height:5, fill: bad ? "#1c0a0a" : "#1c1f22" }));
      sub.appendChild(el("circle", { cx:11, cy:-7, r:1.6, fill: bad ? "#ff3a4a" : "#7af2c0", class: bad ? "led-bad" : "" }));
      g.appendChild(sub);
    }
    g.appendChild(svgText(0, 60, "USB-15 · v3.0", { class:"chip-sub", "text-anchor":"middle" }));
  },

  database(g, c) {
    for (let i = 0; i < 3; i++) {
      const yOff = -44 + i * 32;
      const ledClass = c.status === "broken" ? "led-bad" : (c.status === "warning" && i === 0) ? "led-warn" : "led-good";
      g.appendChild(el("rect", { x:-110, y:yOff, width:220, height:20, rx:3, fill:"url(#chipGrad)", stroke:"#1a1c1d", "stroke-width":1.4 }));
      g.appendChild(el("rect", { x:-104, y:yOff+4, width:208, height:12, rx:2, fill:"#1c1f22", stroke:"#7a5d24", "stroke-width":0.8 }));
      g.appendChild(svgText(0, yOff + 13, `M.2 NVME · ${String.fromCharCode(65+i)}`, { class:"pin-lbl", "text-anchor":"middle" }));
      g.appendChild(el("circle", { cx:-100, cy:yOff+6, r:2, class: ledClass }));
    }
  },

  api(g, c) {
    g.appendChild(el("rect", { x:-90, y:-50, width:180, height:100, rx:4, fill:"#0a0a0b", stroke:"#1a1c1d", "stroke-width":1.6 }));
    g.appendChild(el("rect", { x:-84, y:-44, width:168, height:88, rx:3, fill:"url(#chipGrad)" }));
    const portStroke = c.status === "broken" ? "#ff3a4a" : "#d9b56b";
    for (let row = 0; row < 2; row++) {
      for (let i = 0; i < 6; i++) {
        const x = -74 + i * 24;
        const y = -30 + row * 26;
        g.appendChild(el("rect", { x, y, width:20, height:14, rx:1, fill:"#2a3540", stroke:portStroke, "stroke-width":0.6 }));
      }
    }
    g.appendChild(svgText(0, 50, "I/O panel · REST", { class:"chip-sub", "text-anchor":"middle" }));
  },

  service(g, c) {
    g.appendChild(el("rect", { x:-80, y:-80, width:160, height:160, rx:6, fill:"url(#silverGrad)", stroke:"#1a1c1d", "stroke-width":1.6 }));
    const fins = el("g", { stroke:"#5a6770", "stroke-width":1.4, opacity:.8 });
    for (let i = -70; i <= 70; i += 20) {
      fins.appendChild(el("line", { x1:i, y1:-70, x2:i, y2:70 }));
    }
    g.appendChild(fins);
    g.appendChild(el("circle", { r:42, fill:"#0e0f10", stroke:"#1a1c1d", "stroke-width":1.4 }));
    g.appendChild(el("rect", { x:-28, y:-28, width:56, height:56, rx:3, fill:"#1c1f22", stroke:"#3a4248", "stroke-width":1 }));
    g.appendChild(el("rect", { x:-22, y:-22, width:44, height:44, rx:2, fill:"#0e0f10", stroke:"#3a4248", "stroke-width":0.6 }));
    g.appendChild(svgText(0, 4, c.name.slice(0,6).toUpperCase(), { "font-family":"JetBrains Mono", "font-size":9, fill:"#d9b56b", "text-anchor":"middle", "letter-spacing":".1em" }));
    const ringColor = STATUS_COLOR[c.status];
    const ringClass = c.status === "broken" ? "rgb-red" : c.status === "warning" ? "rgb-amber" : "rgb-pink";
    g.appendChild(el("circle", { r:48, fill:"none", stroke:ringColor, "stroke-width":2, opacity:.7, class:ringClass }));
  },

  frontend(g, c) {
    g.appendChild(el("rect", { x:-60, y:-50, width:120, height:100, rx:4, fill:"url(#chipGrad)", stroke:"#1a1c1d", "stroke-width":1.6 }));
    g.appendChild(el("rect", { x:-44, y:-30, width:88, height:24, rx:2, fill:"#0a0a0b", stroke:"#d9b56b", "stroke-width":1 }));
    g.appendChild(svgText(0, -14, "HDMI · DP", { class:"pin-lbl", "text-anchor":"middle" }));
    const screenStroke = c.status === "broken" ? "#ff3a4a" : "#7af2c0";
    g.appendChild(el("rect", { x:-44, y:0, width:88, height:44, rx:2, fill:"#01170f", stroke:screenStroke, "stroke-width":1 }));
    g.appendChild(svgText(0, 18, truncate(c.name, 12).toUpperCase(), { "font-family":"VT323", "font-size":11, fill:screenStroke, "text-anchor":"middle" }));
    [22, 28, 34].forEach((yy, i) => {
      g.appendChild(el("line", { x1:-40, y1:yy, x2:38 - i*8, y2:yy, stroke:screenStroke, "stroke-width":0.6 }));
    });
  },

  external(g, c) {
    g.appendChild(el("rect", { x:-70, y:-50, width:140, height:100, rx:6, fill:"#0a0a0b", stroke:"#1a1c1d", "stroke-width":1.6 }));
    const stroke = c.status === "broken" ? "#ff3a4a" : "#d9b56b";
    g.appendChild(el("rect", { x:-44, y:-20, width:88, height:46, rx:3, fill:"#1c1f22", stroke, "stroke-width":1.4 }));
    g.appendChild(el("line", { x1:-44, y1:-6, x2:44, y2:-6, stroke, "stroke-width":1 }));
    for (let i = 0; i < 8; i++) {
      const xx = -36 + i*8;
      g.appendChild(el("line", { x1:xx, y1:-6, x2:xx, y2:14, stroke:"#d9b56b", "stroke-width":0.8 }));
    }
    g.appendChild(el("circle", { cx:-30, cy:30, r:3, class: STATUS_LED[c.status] }));
    g.appendChild(el("circle", { cx:-18, cy:30, r:3, fill:"#3a4248" }));
    g.appendChild(svgText(0, 50, "RJ-45 · external", { class:"chip-sub", "text-anchor":"middle" }));
  },

  job(g, c) {
    g.appendChild(el("rect", { x:-100, y:-20, width:200, height:40, rx:3, fill:"#0a0a0b", stroke:"#d9b56b", "stroke-width":1.4 }));
    g.appendChild(el("rect", { x:-94, y:-14, width:188, height:28, rx:2, fill:"url(#chipGrad)", stroke:"#7a5d24", "stroke-width":0.8 }));
    for (let i = 0; i < 8; i++) {
      g.appendChild(el("rect", { x:-88 + i*22, y:-8, width:16, height:16, fill:"#0e0f10", stroke:"#3a4248", "stroke-width":0.6 }));
    }
    const stripColor = STATUS_COLOR[c.status];
    const stripClass = c.status === "broken" ? "rgb-red" : c.status === "warning" ? "rgb-amber" : "rgb-cyan";
    g.appendChild(el("rect", { x:-94, y:-22, width:188, height:3, fill:stripColor, class:stripClass }));
    for (let i = 0; i < 5; i++) {
      g.appendChild(el("rect", { x:-94 + i*6, y:18, width:2, height:6, fill:"#d9b56b" }));
      g.appendChild(el("rect", { x:60 + i*6, y:18, width:2, height:6, fill:"#d9b56b" }));
    }
    g.appendChild(svgText(0, 46, "DDR5 · scheduled", { class:"chip-sub", "text-anchor":"middle" }));
  },

  module(g, c) {
    g.appendChild(el("rect", { x:-120, y:-40, width:240, height:80, rx:6, fill:"#0a0a0b", stroke:"#d9b56b", "stroke-width":1.4 }));
    g.appendChild(el("rect", { x:-114, y:-34, width:228, height:68, rx:4, fill:"url(#chipGrad)", stroke:"#7a5d24", "stroke-width":0.8 }));
    [-60, 60].forEach(x => {
      const fan = el("g", { transform:`translate(${x} 0)` });
      fan.appendChild(el("circle", { r:22, fill:"#0a0a0b", stroke:"#3a4248", "stroke-width":1 }));
      fan.appendChild(el("circle", { r:16, fill:"#1c1f22", stroke:"#3a4248", "stroke-width":0.6 }));
      fan.appendChild(el("circle", { r:4, fill:"#3a4248" }));
      g.appendChild(fan);
    });
    const stripColor = STATUS_COLOR[c.status];
    const stripClass = c.status === "broken" ? "rgb-red" : "rgb-amber";
    g.appendChild(el("rect", { x:-114, y:-36, width:228, height:3, fill:stripColor, class:stripClass }));
    g.appendChild(svgText(0, 56, "module · library", { class:"chip-sub", "text-anchor":"middle" }));
  },
};

// ---------- connections ----------

function drawConnections(cfg) {
  const tracesG = document.getElementById("traces");
  const sparksG = document.getElementById("sparks");
  const labelsG = document.getElementById("labels");

  const level = cfg.__activeLevel || activeLevel(cfg);
  const byId = Object.fromEntries(level.components.map(c => [c.id, c]));
  cfg.__byId = byId;
  cfg.__traces = [];
  cfg.__edgesByComponent = {};

  // count edges per unordered pair so we can offset labels on bidirectional pairs
  const pairKeyOf = (x, y) => [x, y].sort().join("||");
  const pairCount = {};
  (level.connections || []).forEach(c => {
    const k = pairKeyOf(c.from, c.to);
    pairCount[k] = (pairCount[k] || 0) + 1;
  });

  (level.connections || []).forEach((conn, idx) => {
    const a = byId[conn.from], b = byId[conn.to];
    if (!a || !b) return;
    const broken = a.status === "broken" || b.status === "broken";
    const warning = !broken && (a.status === "warning" || b.status === "warning");
    const d = bezier(a.__x, a.__y, b.__x, b.__y);
    const id = `tr-${idx}`;
    const glow  = el("path", { id: id + "-glow", class:"trace-glow", "stroke-width": broken ? 8 : 10, d });
    const trace = el("path", { id, class: broken ? "trace broken" : "trace", "stroke-width": 3, d });
    const padA  = el("circle", { cx: a.__x, cy: a.__y, r: 3, class: "pad" });
    const padB  = el("circle", { cx: b.__x, cy: b.__y, r: 3, class: "pad" });
    tracesG.appendChild(glow);
    tracesG.appendChild(trace);
    tracesG.appendChild(padA);
    tracesG.appendChild(padB);
    const paired = pairCount[pairKeyOf(conn.from, conn.to)] > 1;
    let labelNode = null;
    if (conn.label) {
      const pos = labelPos(a, b, paired, conn.from, conn.to);
      labelNode = svgText(pos.x, pos.y, conn.label, { class:"pin-hook", "text-anchor":"middle" });
      labelsG.appendChild(labelNode);
    }
    let sparkNode = null;
    if (broken) {
      const sx = (a.__x + b.__x) / 2;
      const sy = (a.__y + b.__y) / 2;
      sparkNode = el("g", { transform: `translate(${sx} ${sy})` });
      sparkNode.appendChild(el("circle", { r:6, fill:"#3a0606", opacity:.8 }));
      const sp = el("circle", { r:3, class:"spark" });
      sp.appendChild(el("animate", { attributeName:"r", values:"2;5;2", dur:"1.1s", repeatCount:"indefinite" }));
      sparkNode.appendChild(sp);
      sparksG.appendChild(sparkNode);
    }
    const edge = {
      id, fromId: conn.from, toId: conn.to, paired,
      glow, trace, padA, padB, labelNode, sparkNode,
      broken, warning,
      color: broken ? "#ff3a4a" : warning ? "#ffc14a" : (TYPE_COLOR[a.type] || "#7af2c0"),
    };
    cfg.__traces.push(edge);
    (cfg.__edgesByComponent[conn.from] ||= []).push(edge);
    (cfg.__edgesByComponent[conn.to]   ||= []).push(edge);
  });
}

// Returns {x, y} for a connection label; on bidirectional pairs, shifts perpendicular
// to the line in a deterministic direction so both labels stay legible.
function labelPos(a, b, paired, fromId, toId) {
  const mx = (a.__x + b.__x) / 2;
  const my = (a.__y + b.__y) / 2 - 8;
  if (!paired) return { x: mx, y: my };
  // Use a CANONICAL direction (sorted ids) so the perpendicular vector is
  // independent of which way the individual edge points. Otherwise the
  // perpendicular flips with from/to swap and cancels the offset sign.
  const swap = fromId > toId;
  const ca = swap ? b : a;
  const cb = swap ? a : b;
  const dx = cb.__x - ca.__x;
  const dy = cb.__y - ca.__y;
  const len = Math.sqrt(dx*dx + dy*dy) || 1;
  const px = -dy / len;  // canonical perpendicular (rotated 90° CCW)
  const py =  dx / len;
  const OFFSET = 22;
  const sign = swap ? -1 : 1; // forward edge above the line, reverse below
  return { x: mx + px * OFFSET * sign, y: my + py * OFFSET * sign };
}

function updateEdgesFor(cfg, componentId) {
  const edges = cfg.__edgesByComponent?.[componentId] || [];
  edges.forEach(e => {
    const a = cfg.__byId[e.fromId], b = cfg.__byId[e.toId];
    const d = bezier(a.__x, a.__y, b.__x, b.__y);
    e.glow.setAttribute("d", d);
    e.trace.setAttribute("d", d);
    if (e.fromId === componentId) {
      e.padA.setAttribute("cx", a.__x);
      e.padA.setAttribute("cy", a.__y);
    }
    if (e.toId === componentId) {
      e.padB.setAttribute("cx", b.__x);
      e.padB.setAttribute("cy", b.__y);
    }
    if (e.labelNode) {
      const pos = labelPos(a, b, e.paired, e.fromId, e.toId);
      e.labelNode.setAttribute("x", pos.x);
      e.labelNode.setAttribute("y", pos.y);
    }
    if (e.sparkNode) {
      e.sparkNode.setAttribute("transform", `translate(${(a.__x + b.__x) / 2} ${(a.__y + b.__y) / 2})`);
    }
  });
}

// ---------- drag-to-reposition ----------

function enableDrag(g, c, cfg) {
  const DRAG_THRESHOLD = 5;
  let dragging = false;
  let startCfg = null;
  const svg = document.getElementById("engine");

  function svgPoint(evt) {
    const pt = svg.createSVGPoint();
    pt.x = evt.clientX;
    pt.y = evt.clientY;
    return pt.matrixTransform(svg.getScreenCTM().inverse());
  }

  function onDown(evt) {
    if (evt.button !== undefined && evt.button !== 0) return;
    if (CURRENT_BUBBLE) return;
    evt.preventDefault();
    evt.stopPropagation();
    dragging = false;
    const p = svgPoint(evt);
    startCfg = { px: p.x, py: p.y, cx: c.__x, cy: c.__y, sx: evt.clientX, sy: evt.clientY };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp, { once: true });
  }
  function onMove(evt) {
    const dx = evt.clientX - startCfg.sx;
    const dy = evt.clientY - startCfg.sy;
    if (!dragging && Math.hypot(dx, dy) > DRAG_THRESHOLD) {
      dragging = true;
      g.classList.add("dragging");
      g.parentNode.appendChild(g); // bring to front
    }
    if (!dragging) return;
    const p = svgPoint(evt);
    c.__x = clampX(startCfg.cx + (p.x - startCfg.px));
    c.__y = clampY(startCfg.cy + (p.y - startCfg.py));
    g.setAttribute("transform", `translate(${c.__x} ${c.__y}) scale(${COMPONENT_SCALE})`);
    updateEdgesFor(cfg, c.id);
  }
  function onUp() {
    window.removeEventListener("pointermove", onMove);
    if (dragging) {
      g.classList.remove("dragging");
      savePosition(cfg, c.id, c.__x, c.__y);
    } else {
      openComponentBubble(c, cfg, g);
    }
    dragging = false;
  }
  g.addEventListener("pointerdown", onDown);
}

function clampX(x) { return Math.max(40, Math.min(STAGE_W - 40, x)); }
function clampY(y) { return Math.max(40, Math.min(STAGE_H - 40, y)); }

function pathSuffix()           { return DRILL_PATH.length ? "." + DRILL_PATH.join(".") : ""; }
function positionsKey(cfg)      { return `mc.positions.${cfg.__projectId || "host"}${pathSuffix()}`; }
function readPositions(cfg)     { try { return JSON.parse(localStorage.getItem(positionsKey(cfg)) || "{}"); } catch { return {}; } }
function writePositions(cfg, p) { localStorage.setItem(positionsKey(cfg), JSON.stringify(p)); }

function savePosition(cfg, id, x, y) {
  const p = readPositions(cfg);
  p[id] = { x, y };
  writePositions(cfg, p);
}

function applyStoredPositions(cfg) {
  const stored = readPositions(cfg);
  (cfg.__activeLevel || activeLevel(cfg)).components.forEach(c => {
    const s = stored[c.id];
    if (s && typeof s.x === "number" && typeof s.y === "number") {
      c.__x = clampX(s.x);
      c.__y = clampY(s.y);
    }
  });
}

function baselineKey(cfg)     { return `mc.baseline.${cfg.__projectId || "host"}${pathSuffix()}`; }
function baselineViewKey(cfg) { return `mc.baseline-view.${cfg.__projectId || "host"}${pathSuffix()}`; }

function saveView(cfg) {
  if (!cfg) { toast("No project loaded"); return; }
  // 1) flush positions and snapshot as baseline
  const positions = readPositions(cfg);
  (cfg.__activeLevel || activeLevel(cfg)).components.forEach(c => {
    if (typeof c.__x === "number" && typeof c.__y === "number") {
      positions[c.id] = { x: c.__x, y: c.__y };
    }
  });
  writePositions(cfg, positions);
  localStorage.setItem(baselineKey(cfg), JSON.stringify(positions));
  // 2) snapshot zoom + pan as baseline view
  localStorage.setItem(baselineViewKey(cfg), JSON.stringify({ z: ZOOM, x: PAN_X, y: PAN_Y }));
  toast("View saved");
}

// ---------- zoom + pan ----------

function applyViewBox() {
  const svg = document.getElementById("engine");
  const vw = STAGE_W / ZOOM;
  const vh = STAGE_H / ZOOM;
  svg.setAttribute("viewBox", `${PAN_X} ${PAN_Y} ${vw} ${vh}`);
}

function setZoom(newZoom, anchorSvgX, anchorSvgY) {
  newZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, newZoom));
  if (anchorSvgX != null && anchorSvgY != null && ZOOM > 0) {
    const oldVw = STAGE_W / ZOOM;
    const oldVh = STAGE_H / ZOOM;
    const newVw = STAGE_W / newZoom;
    const newVh = STAGE_H / newZoom;
    const ratioX = (anchorSvgX - PAN_X) / oldVw;
    const ratioY = (anchorSvgY - PAN_Y) / oldVh;
    PAN_X = anchorSvgX - ratioX * newVw;
    PAN_Y = anchorSvgY - ratioY * newVh;
  }
  ZOOM = newZoom;
  applyViewBox();
  persistView();
}

function resetView() {
  ZOOM = 1.0;
  PAN_X = 0;
  PAN_Y = 0;
  applyViewBox();
  persistView();
  toast("View reset (100%)");
}

function viewKey(cfg) { return `mc.view.${cfg?.__projectId || "host"}${pathSuffix()}`; }
function persistView() {
  if (!CURRENT_CFG) return;
  localStorage.setItem(viewKey(CURRENT_CFG), JSON.stringify({ z: ZOOM, x: PAN_X, y: PAN_Y }));
}
function loadView(cfg) {
  try {
    const s = JSON.parse(localStorage.getItem(viewKey(cfg)) || "null");
    if (s && typeof s.z === "number") {
      ZOOM = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, s.z));
      PAN_X = s.x || 0;
      PAN_Y = s.y || 0;
    } else {
      ZOOM = 1.0; PAN_X = 0; PAN_Y = 0;
    }
  } catch { ZOOM = 1.0; PAN_X = 0; PAN_Y = 0; }
  applyViewBox();
}

function initStageInteractions() {
  const svg = document.getElementById("engine");
  if (!svg) return;

  // wheel = zoom (no modifier needed; the dashboard is the whole stage)
  svg.addEventListener("wheel", (e) => {
    e.preventDefault();
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const cur = pt.matrixTransform(svg.getScreenCTM().inverse());
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    setZoom(ZOOM * factor, cur.x, cur.y);
  }, { passive: false });

  // drag empty SVG area to pan
  let panning = false;
  let panStart = null;
  svg.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    // component drags stop propagation, so reaching here means empty area
    if (CURRENT_BUBBLE) return;
    panning = true;
    panStart = { sx: e.clientX, sy: e.clientY, panX: PAN_X, panY: PAN_Y };
    svg.classList.add("panning");
    window.addEventListener("pointermove", onPanMove);
    window.addEventListener("pointerup", onPanUp, { once: true });
  });
  function onPanMove(e) {
    if (!panning) return;
    const dxScreen = e.clientX - panStart.sx;
    const dyScreen = e.clientY - panStart.sy;
    const rect = svg.getBoundingClientRect();
    const dxSvg = (dxScreen / rect.width) * (STAGE_W / ZOOM);
    const dySvg = (dyScreen / rect.height) * (STAGE_H / ZOOM);
    PAN_X = panStart.panX - dxSvg;
    PAN_Y = panStart.panY - dySvg;
    applyViewBox();
  }
  function onPanUp() {
    panning = false;
    svg.classList.remove("panning");
    window.removeEventListener("pointermove", onPanMove);
    persistView();
  }
}

function resetLayout(cfg) {
  if (!cfg || !cfg.__projectId) return;
  const baseline = localStorage.getItem(baselineKey(cfg));
  const baselineView = localStorage.getItem(baselineViewKey(cfg));
  if (baseline) {
    localStorage.setItem(positionsKey(cfg), baseline);
    if (baselineView) localStorage.setItem(viewKey(cfg), baselineView);
    else              localStorage.removeItem(viewKey(cfg));
    toast("Restored saved view");
  } else {
    localStorage.removeItem(positionsKey(cfg));
    localStorage.removeItem(viewKey(cfg));
    toast("Reset to auto-layout");
  }
  loadActive(true);
}

let TOAST_TIMER = null;
function toast(msg) {
  let t = document.getElementById("mc-toast");
  if (!t) {
    t = document.createElement("div");
    t.id = "mc-toast";
    t.className = "mc-toast";
    document.body.appendChild(t);
  }
  t.textContent = msg;
  requestAnimationFrame(() => t.classList.add("show"));
  if (TOAST_TIMER) clearTimeout(TOAST_TIMER);
  TOAST_TIMER = setTimeout(() => t.classList.remove("show"), 1600);
}

// ---------- S1 · plain-language headline ----------

function headlineKey(cfg) { return `mc.headline.${cfg?.__projectId || "host"}`; }
function isHeadlineHidden(cfg) {
  return localStorage.getItem(headlineKey(cfg)) === "hidden";
}
function setHeadlineHidden(cfg, hidden) {
  if (hidden) localStorage.setItem(headlineKey(cfg), "hidden");
  else        localStorage.removeItem(headlineKey(cfg));
}

function renderHeadline(cfg) {
  const el = document.getElementById("headline");
  if (!el) return;
  el.replaceChildren();
  el.classList.toggle("collapsed", isHeadlineHidden(cfg));

  const findings = (cfg.findings || []).filter(f => !f.status || f.status === "open");
  const crit = findings.filter(f => (f.severity || "").toUpperCase() === "CRITICAL").length;
  const warn = findings.filter(f => (f.severity || "").toUpperCase() === "WARNING").length;
  const sugg = findings.filter(f => (f.severity || "").toUpperCase() === "SUGGESTION").length;
  const sync = formatSync(cfg.last_synced_at);

  // top row: label + collapse toggle
  const topRow = document.createElement("div");
  topRow.className = "h-top";
  const lbl = document.createElement("div");
  lbl.className = "h-label";
  lbl.textContent = isHeadlineHidden(cfg) ? "What is this · click to show" : "What is this · Right now";
  topRow.appendChild(lbl);
  const toggle = document.createElement("button");
  toggle.className = "h-toggle";
  toggle.type = "button";
  toggle.textContent = isHeadlineHidden(cfg) ? "+" : "–";
  toggle.title = isHeadlineHidden(cfg) ? "Show headline" : "Hide headline";
  toggle.addEventListener("click", (e) => {
    e.stopPropagation();
    setHeadlineHidden(cfg, !isHeadlineHidden(cfg));
    renderHeadline(cfg);
  });
  topRow.appendChild(toggle);
  el.appendChild(topRow);

  // when collapsed, clicking anywhere on the band expands it
  if (isHeadlineHidden(cfg)) {
    el.onclick = () => { setHeadlineHidden(cfg, false); renderHeadline(cfg); };
    return;
  }
  el.onclick = null;

  if (cfg.project_description) {
    const desc = document.createElement("div");
    desc.className = "h-line";
    desc.textContent = `${cfg.project_name} — ${cfg.project_description}.`;
    el.appendChild(desc);
  }

  const state = document.createElement("div");
  state.className = "h-state";
  const parts = [];
  if (cfg.current_phase) parts.push(cfg.current_phase + ".");
  if (crit > 0) {
    const s = document.createElement("span");
    s.className = "h-bad";
    s.textContent = `${crit} active blocker${crit === 1 ? "" : "s"}`;
    state.append(parts.join(" ") + " ", s);
    parts.length = 0;
  } else if (warn > 0) {
    const s = document.createElement("span");
    s.className = "h-warn";
    s.textContent = `${warn} warning${warn === 1 ? "" : "s"} open`;
    state.append(parts.join(" ") + " ", s);
    parts.length = 0;
  } else if (sugg > 0) {
    const s = document.createElement("span");
    s.className = "h-ok";
    s.textContent = `${sugg} suggestion${sugg === 1 ? "" : "s"} open`;
    state.append(parts.join(" ") + " ", s);
    parts.length = 0;
  } else if (findings.length === 0) {
    const s = document.createElement("span");
    s.className = "h-ok";
    s.textContent = "no active blockers";
    state.append(parts.join(" ") + " · ", s);
    parts.length = 0;
  }
  if (parts.length) state.append(parts.join(" "));
  state.append(` · synced ${sync}`);
  el.appendChild(state);
}

// ---------- D2 · readiness scorecard ----------

const SYNC_FRESH_DAYS = 14;

function renderReadiness(cfg) {
  const root = document.getElementById("readiness");
  if (!root) return;
  root.replaceChildren();

  // auto-computed checks
  const openCrit = (cfg.findings || []).filter(
    f => (f.severity || "").toUpperCase() === "CRITICAL" && (!f.status || f.status === "open")
  ).length;
  let syncAgeMs = Infinity;
  if (cfg.last_synced_at) {
    const t = Date.parse(cfg.last_synced_at);
    if (!Number.isNaN(t)) syncAgeMs = Date.now() - t;
  }
  const syncFresh = syncAgeMs < SYNC_FRESH_DAYS * 24 * 60 * 60 * 1000;
  const r = cfg.readiness || {};

  const pills = [
    { key: "fresh_sync",     label: "Fresh sync",  ok: syncFresh, warn: !syncFresh && syncAgeMs < 30 * 24 * 60 * 60 * 1000 },
    { key: "open_criticals", label: openCrit === 0 ? "0 critical" : `${openCrit} critical`, ok: openCrit === 0 },
    { key: "has_readme",     label: "README",      ok: r.has_readme === true, unknown: r.has_readme == null },
    { key: "env_safe",       label: "Env safe",    ok: r.env_safe === true,   unknown: r.env_safe == null },
    { key: "tests",          label: "Tests",       ok: r.tests === true,      unknown: r.tests == null },
  ];

  const lbl = document.createElement("span");
  lbl.className = "r-label";
  lbl.textContent = "Readiness";
  root.appendChild(lbl);

  pills.forEach(p => {
    if (p.unknown) return; // omit pills the config hasn't declared
    const span = document.createElement("span");
    const cls = p.ok ? "ok" : (p.warn ? "warn" : "bad");
    span.className = `r-pill ${cls}`;
    const mark = document.createElement("span");
    mark.className = "r-mark";
    span.appendChild(mark);
    span.appendChild(document.createTextNode(p.label));
    root.appendChild(span);
  });
}

// ---------- D3 · tag overlays ----------

function renderTagBar(cfg) {
  const bar = document.getElementById("tagbar");
  if (!bar) return;
  bar.replaceChildren();
  const comps = (cfg.__activeLevel || activeLevel(cfg)).components;
  const counts = {};
  comps.forEach(c => (c.tags || []).forEach(t => { counts[t] = (counts[t] || 0) + 1; }));
  const tags = Object.keys(counts).sort();
  if (tags.length === 0) return;

  const lbl = document.createElement("span");
  lbl.className = "t-label";
  lbl.textContent = "Tags";
  bar.appendChild(lbl);

  tags.forEach(t => {
    const btn = document.createElement("button");
    btn.className = "tag-btn";
    btn.type = "button";
    btn.setAttribute("aria-pressed", ACTIVE_TAGS.has(t) ? "true" : "false");
    btn.dataset.tag = t;
    const label = document.createElement("span");
    label.textContent = t;
    const count = document.createElement("span");
    count.className = "t-count";
    count.textContent = `${counts[t]}`;
    btn.append(label, count);
    btn.addEventListener("click", () => {
      if (ACTIVE_TAGS.has(t)) ACTIVE_TAGS.delete(t); else ACTIVE_TAGS.add(t);
      renderTagBar(cfg);
      applyTagFilter(cfg);
    });
    bar.appendChild(btn);
  });

  if (ACTIVE_TAGS.size > 0) {
    const clr = document.createElement("button");
    clr.className = "tag-btn";
    clr.type = "button";
    clr.textContent = "clear ×";
    clr.addEventListener("click", () => {
      ACTIVE_TAGS.clear();
      renderTagBar(cfg);
      applyTagFilter(cfg);
    });
    bar.appendChild(clr);
  }
}

function applyTagFilter(cfg) {
  const comps = (cfg.__activeLevel || activeLevel(cfg)).components;
  const noFilter = ACTIVE_TAGS.size === 0;
  const matchById = {};
  comps.forEach(c => {
    const tags = c.tags || [];
    matchById[c.id] = noFilter || tags.some(t => ACTIVE_TAGS.has(t));
  });
  Object.entries(cfg.__nodeById || {}).forEach(([id, g]) => {
    g.classList.toggle("tag-dim", !noFilter && !matchById[id]);
    g.classList.toggle("tag-active", !noFilter && matchById[id]);
  });
  (cfg.__traces || []).forEach(edge => {
    const dim = !noFilter && !(matchById[edge.fromId] && matchById[edge.toId]);
    edge.trace.classList.toggle("tag-dim", dim);
    edge.glow.classList.toggle("tag-dim", dim);
  });
}

// ---------- D1 · drill-down breadcrumb ----------

function renderBreadcrumb(cfg) {
  const bc = document.getElementById("breadcrumb");
  if (!bc) return;
  bc.replaceChildren();
  if (DRILL_PATH.length === 0) return;

  const root = document.createElement("span");
  root.className = "b-step parent";
  root.textContent = cfg.project_name.toUpperCase();
  root.addEventListener("click", () => { DRILL_PATH = []; ACTIVE_TAGS.clear(); loadActive(); });
  bc.appendChild(root);

  let comps = cfg.components || [];
  DRILL_PATH.forEach((pid, i) => {
    bc.appendChild(makeSep());
    const parent = comps.find(c => c.id === pid);
    const name = parent ? parent.name : pid;
    const isLeaf = i === DRILL_PATH.length - 1;
    const step = document.createElement("span");
    step.className = "b-step" + (isLeaf ? "" : " parent");
    step.textContent = name;
    if (!isLeaf) {
      const depth = i + 1;
      step.addEventListener("click", () => { DRILL_PATH = DRILL_PATH.slice(0, depth); loadActive(); });
    }
    bc.appendChild(step);
    if (parent && Array.isArray(parent.children)) comps = parent.children;
  });

  const back = document.createElement("button");
  back.className = "b-back";
  back.type = "button";
  back.textContent = "↩ EXIT";
  back.title = "Pop one drill level (or press ESC)";
  back.addEventListener("click", popDrillLevel);
  bc.appendChild(back);
}

function makeSep() {
  const s = document.createElement("span");
  s.className = "b-sep";
  s.textContent = "▸";
  return s;
}

function pushDrill(componentId) {
  DRILL_PATH.push(componentId);
  ACTIVE_TAGS.clear();
  loadActive();
}

function popDrillLevel() {
  if (DRILL_PATH.length === 0) return;
  DRILL_PATH.pop();
  ACTIVE_TAGS.clear();
  loadActive();
}

// ---------- A2 · project action buttons ----------

// ---------- theme picker (LOOK switcher) ----------

const THEMES = ["motherboard", "terminal", "linear", "blueprint", "carbon"];

function initThemePicker() {
  const sel = document.getElementById("look-select");
  if (!sel) return;
  // We are the Motherboard look. Other looks live at ./looks/<theme>/
  sel.value = "motherboard";
  sel.addEventListener("change", () => {
    const v = sel.value;
    if (v === "motherboard") return;
    if (!THEMES.includes(v)) return;
    localStorage.setItem("mc.look", v);
    window.location.href = `./looks/${v}/`;
  });
}

function initProjectActions() {
  document.getElementById("action-audit")?.addEventListener("click",
    () => copyAction(`/mc audit ${CURRENT_CFG?.__projectId || ""}`.trim(),
                     "/mc audit copied — paste into Claude"));
  document.getElementById("action-reconcile")?.addEventListener("click",
    () => copyAction(`/mc reconcile ${CURRENT_CFG?.__projectId || ""}`.trim(),
                     "/mc reconcile copied — paste into Claude"));
  document.getElementById("action-publish")?.addEventListener("click",
    () => copyAction(`/mc publish ${CURRENT_CFG?.__projectId || ""}`.trim(),
                     "/mc publish copied — paste into Claude"));
  document.getElementById("action-root")?.addEventListener("click", () => {
    const root = CURRENT_CFG?.project_root;
    if (!root) { toast("No project_root in config"); return; }
    copyAction(root, "Project root copied — paste in Explorer");
  });
}

async function copyAction(text, msg) {
  try {
    await navigator.clipboard.writeText(text);
    toast(msg);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); toast(msg); }
    catch { toast("Copy failed"); }
    document.body.removeChild(ta);
  }
}

// ---------- click-to-zoom info bubble ----------

let CURRENT_BUBBLE = null;

function openComponentBubble(c, cfg, g) {
  if (CURRENT_BUBBLE) closeComponentBubble();
  const svg = document.getElementById("engine");
  const stage = document.querySelector(".stage");
  const backdrop = document.getElementById("mc-backdrop");
  const bubble = document.getElementById("mc-bubble");

  // chip's screen position in stage-local CSS pixels
  const pt = svg.createSVGPoint();
  pt.x = c.__x; pt.y = c.__y;
  const scr = pt.matrixTransform(svg.getScreenCTM());
  const stageRect = stage.getBoundingClientRect();
  const px = scr.x - stageRect.left;
  const py = scr.y - stageRect.top;

  backdrop.style.setProperty("--spot-x", px + "px");
  backdrop.style.setProperty("--spot-y", py + "px");
  backdrop.hidden = false;

  bubble.replaceChildren(buildBubbleContent(c, cfg));
  bubble.classList.remove("origin-right");
  bubble.style.left = "-9999px";
  bubble.hidden = false;

  requestAnimationFrame(() => {
    backdrop.classList.add("show");
    const bw = bubble.offsetWidth;
    const bh = bubble.offsetHeight;
    const margin = 12;
    const offsetFromChip = 90;
    let bx = px + offsetFromChip;
    let originRight = false;
    if (bx + bw > stageRect.width - margin) {
      bx = px - bw - offsetFromChip;
      originRight = true;
    }
    if (bx < margin) bx = margin;
    let by = py - bh / 2;
    if (by < margin) by = margin;
    if (by + bh > stageRect.height - margin) by = stageRect.height - bh - margin;
    bubble.style.left = bx + "px";
    bubble.style.top = by + "px";
    if (originRight) bubble.classList.add("origin-right");
    bubble.classList.add("show");
  });

  g.classList.add("focused");
  g.parentNode.appendChild(g); // bring to front
  CURRENT_BUBBLE = { g };

  backdrop.addEventListener("pointerdown", onBackdropDown);
  document.addEventListener("keydown", onEscDismiss);
}

function onBackdropDown(evt) {
  evt.preventDefault();
  closeComponentBubble();
}
function onEscDismiss(e) {
  if (e.key === "Escape") closeComponentBubble();
}

// global ESC: pop drill level when no bubble is open
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !CURRENT_BUBBLE && DRILL_PATH.length > 0) {
    popDrillLevel();
  }
});

function closeComponentBubble() {
  if (!CURRENT_BUBBLE) return;
  const backdrop = document.getElementById("mc-backdrop");
  const bubble = document.getElementById("mc-bubble");
  backdrop.removeEventListener("pointerdown", onBackdropDown);
  document.removeEventListener("keydown", onEscDismiss);
  backdrop.classList.remove("show");
  bubble.classList.remove("show");
  setTimeout(() => {
    backdrop.hidden = true;
    bubble.hidden = true;
    bubble.replaceChildren();
  }, 220);
  if (CURRENT_BUBBLE.g) CURRENT_BUBBLE.g.classList.remove("focused");
  CURRENT_BUBBLE = null;
}

function buildBubbleContent(c, cfg) {
  const frag = document.createDocumentFragment();
  const byId = cfg.__byId || Object.fromEntries(cfg.components.map(x => [x.id, x]));

  const head = document.createElement("div");
  head.className = "mc-bubble-head";
  const led = document.createElement("span");
  led.className = `mc-led ${c.status}`;
  head.appendChild(led);
  const title = document.createElement("div");
  title.className = "mc-bubble-title";
  title.textContent = c.name;
  head.appendChild(title);
  const closeBtn = document.createElement("button");
  closeBtn.className = "mc-bubble-close";
  closeBtn.textContent = "×";
  closeBtn.addEventListener("click", closeComponentBubble);
  head.appendChild(closeBtn);
  frag.appendChild(head);

  const meta = document.createElement("div");
  meta.className = "mc-bubble-meta";
  meta.appendChild(makeTag(c.type, ""));
  meta.appendChild(makeTag(c.status, `status-${c.status}`));
  if (typeof c.progress === "number") meta.appendChild(makeTag(`${c.progress}%`, ""));
  (c.tags || []).forEach(t => meta.appendChild(makeTag(t, "")));
  frag.appendChild(meta);

  if (Array.isArray(c.children) && c.children.length > 0) {
    const drill = document.createElement("button");
    drill.className = "mc-bubble-drill";
    drill.type = "button";
    drill.textContent = `▼ Drill in · ${c.children.length} piece${c.children.length === 1 ? "" : "s"} inside`;
    drill.addEventListener("click", () => {
      closeComponentBubble();
      pushDrill(c.id);
    });
    frag.appendChild(drill);
  }

  if (c.purpose) {
    const purpose = document.createElement("div");
    purpose.className = "mc-bubble-purpose";
    purpose.textContent = c.purpose;
    frag.appendChild(purpose);
  }
  if (c.description) {
    const desc = document.createElement("div");
    desc.className = "mc-bubble-desc";
    desc.textContent = c.description;
    frag.appendChild(desc);
  }

  if (typeof c.progress === "number") {
    const pwrap = document.createElement("div");
    pwrap.className = "mc-bubble-prog";
    const pfill = document.createElement("div");
    pfill.className = `mc-bubble-prog-fill ${c.status}`;
    pfill.style.width = Math.max(0, Math.min(100, c.progress)) + "%";
    pwrap.appendChild(pfill);
    frag.appendChild(pwrap);
  }

  const inputs  = (cfg.connections || []).filter(cn => cn.to   === c.id);
  const outputs = (cfg.connections || []).filter(cn => cn.from === c.id);
  if (inputs.length)  frag.appendChild(buildConnList("INPUTS",  inputs,  "from", byId));
  if (outputs.length) frag.appendChild(buildConnList("OUTPUTS", outputs, "to",   byId));

  const myAll  = (cfg.findings || []).filter(f => f.component_id === c.id);
  const myOpen = myAll.filter(f => !f.status || f.status === "open");
  const myClosed = myAll.length - myOpen.length;
  if (myOpen.length) {
    const sec = document.createElement("div");
    sec.className = "mc-bubble-section";
    const h = document.createElement("div");
    h.className = "mc-bubble-section-h";
    h.textContent = `FINDINGS · ${myOpen.length}` + (myClosed ? ` (${myClosed} closed)` : "");
    sec.appendChild(h);
    myOpen.forEach(f => {
      const item = document.createElement("div");
      item.className = "mc-bubble-finding";
      const sv = document.createElement("span");
      sv.className = `mc-sev ${f.severity.toLowerCase()}`;
      sv.textContent = f.severity;
      item.appendChild(sv);
      const text = document.createElement("div");
      text.className = "mc-bubble-finding-text";
      if (f.impact) {
        const impactLine = document.createElement("div");
        impactLine.className = "mc-bubble-finding-impact";
        impactLine.textContent = f.impact;
        text.appendChild(impactLine);
      }
      const issueLine = document.createElement("div");
      issueLine.className = "mc-bubble-finding-issue";
      issueLine.textContent = f.issue;
      text.appendChild(issueLine);
      item.appendChild(text);
      sec.appendChild(item);
    });
    frag.appendChild(sec);
  }

  return frag;
}

function makeTag(text, extraClass) {
  const t = document.createElement("span");
  t.className = "mc-tag" + (extraClass ? " " + extraClass : "");
  t.textContent = text;
  return t;
}

function buildConnList(label, conns, otherKey, byId) {
  const sec = document.createElement("div");
  sec.className = "mc-bubble-section";
  const h = document.createElement("div");
  h.className = "mc-bubble-section-h";
  h.textContent = `${label} · ${conns.length}`;
  sec.appendChild(h);
  conns.forEach(cn => {
    const item = document.createElement("div");
    item.className = "mc-bubble-conn";
    const name = document.createElement("strong");
    name.textContent = byId[cn[otherKey]]?.name || cn[otherKey];
    item.appendChild(name);
    if (cn.label) item.appendChild(document.createTextNode(" — " + cn.label));
    sec.appendChild(item);
  });
  return sec;
}

function bezier(x1, y1, x2, y2) {
  const dx = (x2 - x1) * 0.5;
  const c1x = x1 + dx;
  const c2x = x2 - dx;
  return `M ${x1} ${y1} C ${c1x} ${y1} ${c2x} ${y2} ${x2} ${y2}`;
}

// ---------- particles along traces ----------

function drawParticles(cfg) {
  const g = document.getElementById("particles");
  (cfg.__traces || []).forEach(t => {
    const dotCount = t.broken ? 1 : 3;
    for (let k = 0; k < dotCount; k++) {
      const dot = el("circle", {
        r: t.broken ? 1.8 : 2.4,
        fill: t.color,
        style: `filter:drop-shadow(0 0 5px ${t.color});`,
      });
      const anim = document.createElementNS(NS, "animateMotion");
      anim.setAttribute("dur", t.broken ? "5s" : (2.4 + Math.random()*1.6) + "s");
      anim.setAttribute("repeatCount", "indefinite");
      anim.setAttribute("begin", (k * (t.broken ? 1.6 : 1.0)) + "s");
      if (t.broken) {
        anim.setAttribute("keyPoints", "0;.4;.35");
        anim.setAttribute("keyTimes", "0;.6;1");
        anim.setAttribute("calcMode", "linear");
      }
      const mp = document.createElementNS(NS, "mpath");
      mp.setAttribute("href", "#" + t.id);
      anim.appendChild(mp);
      dot.appendChild(anim);
      g.appendChild(dot);
    }
  });
}

// ---------- audit aside ----------

function renderAudit(cfg) {
  const inner = document.getElementById("audit-inner");
  inner.replaceChildren();
  const allFindings = cfg.findings || [];
  const openFindings = allFindings.filter(f => !f.status || f.status === "open");
  const closedCount = allFindings.length - openFindings.length;

  if (openFindings.length === 0) {
    const empty = document.createElement("div");
    empty.className = "audit-empty";
    empty.textContent = allFindings.length === 0
      ? "No findings — engine is clean."
      : `All ${closedCount} finding${closedCount === 1 ? "" : "s"} closed — engine is clean.`;
    inner.appendChild(empty);
    document.getElementById("audit-footer").textContent = "";
    return;
  }

  if (closedCount > 0) {
    const note = document.createElement("div");
    note.className = "audit-closed-note";
    note.textContent = `${closedCount} closed · hidden`;
    inner.appendChild(note);
  }

  const pendingState = readPendingState();
  openFindings.forEach(f => {
    const pending = pendingState[f.id];
    const wrap = document.createElement("div");
    wrap.className = "finding" + (pending === "apply" ? " pending-apply" : pending === "skip" ? " pending-skip" : "");

    const head = document.createElement("div");
    head.className = "finding-head";
    const sev = document.createElement("span");
    sev.className = `sev ${f.severity.toLowerCase()}`;
    sev.textContent = f.severity;
    head.appendChild(sev);
    const body = document.createElement("div");
    if (f.impact) {
      const impactP = document.createElement("p");
      impactP.className = "finding-impact";
      impactP.textContent = f.impact;
      body.appendChild(impactP);
    }
    const p = document.createElement("p");
    p.className = "finding-issue";
    const strong = document.createElement("strong");
    strong.textContent = f.issue;
    p.appendChild(strong);
    body.appendChild(p);
    if (f.proposed_fix) body.appendChild(smallLine(`FIX → ${f.proposed_fix}`));
    if (f.component_id) body.appendChild(smallLine(`COMPONENT → ${f.component_id}`));
    if (f.file)         body.appendChild(smallLine(`FILE → ${f.file}`));
    head.appendChild(body);
    wrap.appendChild(head);

    const actions = document.createElement("div");
    actions.className = "finding-actions";
    actions.appendChild(actionBtn("apply", "Apply", f.id, cfg));
    actions.appendChild(actionBtn("skip",  "Skip",  f.id, cfg));
    wrap.appendChild(actions);

    inner.appendChild(wrap);
  });
  updateAuditFooter(cfg);
}

function smallLine(text) {
  const s = document.createElement("small");
  s.textContent = text;
  return s;
}

function actionBtn(act, label, id, cfg) {
  const b = document.createElement("button");
  b.className = act;
  b.textContent = label;
  b.addEventListener("click", () => {
    const state = readPendingState();
    if (state[id] === act) delete state[id]; else state[id] = act;
    writePendingState(state);
    renderAudit(cfg);
  });
  return b;
}

function readPendingState() {
  try { return JSON.parse(localStorage.getItem("mc.pending") || "{}"); } catch { return {}; }
}
function writePendingState(s) { localStorage.setItem("mc.pending", JSON.stringify(s)); }

function updateAuditFooter(cfg) {
  const state = readPendingState();
  const n = Object.keys(state).length;
  const footer = document.getElementById("audit-footer");
  footer.replaceChildren();
  if (n === 0) return;
  const lbl = document.createElement("span");
  lbl.textContent = `${n} action${n === 1 ? "" : "s"} pending`;
  footer.appendChild(lbl);
  const btn = document.createElement("button");
  btn.className = "footer-flush";
  btn.textContent = "FLUSH ↓";
  btn.title = "Download mc.pending.json — place at project root, then run /mc reconcile";
  btn.addEventListener("click", () => flushPending(cfg));
  footer.appendChild(btn);
}

function flushPending(cfg) {
  const state = readPendingState();
  const payload = {
    project_id: cfg?.__projectId || "host",
    project_name: cfg?.project_name || null,
    exported_at: new Date().toISOString(),
    actions: Object.entries(state).map(([finding_id, action]) => ({ finding_id, action })),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "mc.pending.json";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  toast("mc.pending.json downloaded — run /mc reconcile");
}

// ---------- helpers ----------

function el(tag, attrs) {
  const node = document.createElementNS(NS, tag);
  for (const k in attrs) if (attrs[k] !== undefined && attrs[k] !== "") node.setAttribute(k, attrs[k]);
  return node;
}
function svgText(x, y, content, attrs) {
  const t = el("text", { x, y, ...attrs });
  t.textContent = content;
  return t;
}
function appendText(parent, str) {
  parent.appendChild(document.createTextNode(str));
}
function truncate(s, n) { return s.length <= n ? s : s.slice(0, n - 1) + "…"; }

function pickN(total, count, seed) {
  const out = new Set();
  let s = 0;
  for (let i = 0; i < seed.length; i++) s = (s * 31 + seed.charCodeAt(i)) >>> 0;
  while (out.size < count) {
    s = (s * 1103515245 + 12345) >>> 0;
    out.add(s % total);
  }
  return out;
}
