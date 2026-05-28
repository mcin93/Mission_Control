// Shared bootstrap + canvas renderer + feature helpers for the alt looks.
//
// Each look (terminal/linear/blueprint/carbon) is a standalone HTML that
// loads this file and calls:
//   const data = await MC.bootstrap({ look: "<name>" });
//   MC.attachProjectPicker(<el>); MC.attachLookPicker(<el>, "<name>");
//   MC.attachTagFilter(<tagsRowEl>);
//   MC.attachToolbar();
//   MC.mount(<canvasEl>, { nodeRender, edgeStyle, onNodeClick: MC.showNodeBubble });
//
// Features provided:
//   - bootstrap: fetch projects.json + active project's config + URL ?path drill
//   - mount: chip canvas with drag, edges, particles, mouse-wheel zoom, drag-pan
//   - showNodeBubble: rich detail bubble (purpose, impact, tags, in/out edges,
//                     open findings, drill-in button if c.children exists)
//   - tag filter: click pills in the tags row to dim non-matching chips/edges
//   - toolbar: floating top-right widget with FIT, Save view, Reset layout,
//              Audit, Reconcile, Root, Publish + audit Flush ↓
//   - drill-down: ?path=parent1,parent2 URL param walks into sub-engines
//   - per-look localStorage for chip positions and zoom/pan

window.MC_DATA = null;

window.MC = (function() {

  const LOOKS = ["motherboard", "terminal", "linear", "blueprint", "carbon"];
  const LOOK_LABELS = { motherboard: "Motherboard", terminal: "Terminal", linear: "Linear", blueprint: "Blueprint", carbon: "Crisp" };
  // Stage is generous so 20+ chips have room. Smaller projects auto-zoom to fit.
  const STAGE_W = 2400, STAGE_H = 1500;
  const KIND_BY_TYPE = {
    scraper: "hub",   database: "store", service: "svc",
    api:     "svc",   frontend: "svc",   external: "hub",
    job:     "svc",   module:   "lib",
  };
  const STAT_BY_STATUS = { healthy: "ok", warning: "warn", broken: "bad" };
  const MIN_ZOOM = 0.4, MAX_ZOOM = 2.5;

  // module state
  let ZOOM = 1, PAN_X = 0, PAN_Y = 0;
  let ACTIVE_TAGS = new Set();
  let CURRENT_STAGE = null;
  let CURRENT_NODES = null;
  let CURRENT_EDGES = null;
  let CURRENT_ROOT = null;
  let CURRENT_LOOK = "linear";
  let CURRENT_PROJECT_ID = null;
  let DRILL_PATH = [];

  // ---------- el helpers ----------

  function el(tag, attrs, kids) {
    const e = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      if (k === "class") e.className = attrs[k];
      else if (k === "style") e.setAttribute("style", attrs[k]);
      else if (k.startsWith("on")) e[k] = attrs[k];
      else if (k === "html") e.innerHTML = attrs[k]; // never used for untrusted content
      else e.setAttribute(k, attrs[k]);
    }
    (kids || []).forEach(k => e.appendChild(typeof k === "string" ? document.createTextNode(k) : k));
    return e;
  }
  function svgEl(tag, attrs) {
    const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const k in attrs || {}) e.setAttribute(k, attrs[k]);
    return e;
  }

  // ---------- bootstrap (load projects + active config + drill path) ----------

  async function bootstrap(opts) {
    const look = (opts && opts.look) || "linear";
    CURRENT_LOOK = look;
    const params = new URLSearchParams(location.search);
    const wantedProject = params.get("project") || localStorage.getItem("mc.active");
    DRILL_PATH = (params.get("path") || "").split(",").filter(Boolean);

    let projects = [];
    try {
      const r = await fetch("../../../projects.json", { cache: "no-store" });
      if (r.ok) {
        const data = await r.json();
        projects = Array.isArray(data.projects) ? data.projects : [];
      }
    } catch (_) {}
    if (projects.length === 0) {
      projects = [{ id: "example", name: "Example Project", config_path: "example.config.json" }];
    }
    const active = projects.find(p => p.id === wantedProject) || projects[0];
    localStorage.setItem("mc.active", active.id);
    CURRENT_PROJECT_ID = active.id;

    const cfgUrl = "../../../" + active.config_path;
    let cfg;
    try {
      const r = await fetch(cfgUrl, { cache: "no-store" });
      if (!r.ok) throw new Error("config fetch failed");
      cfg = await r.json();
    } catch (e) {
      console.error("Failed to load config", e);
      cfg = { project_name: active.name, components: [], connections: [], findings: [] };
    }

    const data = transform(cfg, active, look);
    data.projects = projects;
    data.activeProjectId = active.id;
    data.look = look;
    data.drillPath = DRILL_PATH;
    data.drillCrumbs = computeDrillCrumbs(cfg, DRILL_PATH);
    window.MC_DATA = data;
    return data;
  }

  function computeDrillCrumbs(cfg, path) {
    const out = [];
    let comps = cfg.components || [];
    for (const pid of path) {
      const parent = comps.find(c => c.id === pid);
      if (!parent) break;
      out.push({ id: pid, name: parent.name || pid });
      if (Array.isArray(parent.children)) comps = parent.children;
      else break;
    }
    return out;
  }

  function transform(cfg, project, look) {
    // walk drill path to get active components + connections
    let comps = cfg.components || [];
    let conns = cfg.connections || [];
    for (const pid of DRILL_PATH) {
      const parent = comps.find(c => c.id === pid);
      if (!parent || !Array.isArray(parent.children)) break;
      comps = parent.children;
      conns = parent.child_connections || [];
    }

    const findings = (cfg.findings || []).filter(f => !f.status || f.status === "open");
    const openByComponent = {};
    findings.forEach(f => { openByComponent[f.component_id] = (openByComponent[f.component_id] || 0) + 1; });

    // start = no incoming edges; end = no outgoing edges (per the active level)
    const hasInc = {}, hasOut = {};
    conns.forEach(cn => { hasInc[cn.to] = true; hasOut[cn.from] = true; });

    const positions = readPositions(look, project.id);

    const components = comps.map((c, i) => {
      const saved = positions[c.id];
      const pos = saved || autoPosition(i, comps.length);
      const kind = KIND_BY_TYPE[c.type] || "lib";
      return {
        id: c.id,
        x: pos.x, y: pos.y,
        kind,
        title: c.name ? c.name.toUpperCase() : c.id,
        sub: `${c.type || "module"}${c.purpose ? " · " + truncate(c.purpose, 56) : ""}`,
        meta: c.description ? truncate(c.description, 68) : "",
        code: shortCode(c.name || c.id),
        tables: kind === "store" ? ["M.2 NVME · A", "M.2 NVME · B"] : undefined,
        badge: openByComponent[c.id] || 0,
        stat: STAT_BY_STATUS[c.status] || "ok",
        tags: c.tags || [],
        purpose: c.purpose,
        description: c.description,
        progress: c.progress,
        children: c.children || null,
        type: c.type,
        isStart: !hasInc[c.id],  // no incoming edges → starting point
        isEnd:   !hasOut[c.id],  // no outgoing edges → final outcome
      };
    });

    const edges = conns.map(c => [c.from, c.to, c.label || ""]);

    const r = cfg.readiness || {};
    let syncAgeDays = Infinity;
    if (cfg.last_synced_at) {
      const t = Date.parse(cfg.last_synced_at);
      if (!Number.isNaN(t)) syncAgeDays = (Date.now() - t) / (1000 * 60 * 60 * 24);
    }
    const openCrit = findings.filter(f => (f.severity || "").toUpperCase() === "CRITICAL").length;
    const pills = [
      { label: syncAgeDays < 14 ? "FRESH SYNC" : "STALE SYNC", tone: syncAgeDays < 14 ? "ok" : "bad" },
      { label: openCrit === 0 ? "0 CRITICAL" : `${openCrit} CRITICAL`, tone: openCrit === 0 ? "ok" : "bad" },
    ];
    if (r.has_readme != null) pills.push({ label: "README",   tone: r.has_readme ? "ok" : "bad" });
    if (r.env_safe   != null) pills.push({ label: "ENV SAFE", tone: r.env_safe   ? "ok" : "bad" });
    if (r.tests      != null) pills.push({ label: "TESTS",    tone: r.tests      ? "ok" : "bad" });

    const tagCounts = {};
    comps.forEach(c => (c.tags || []).forEach(t => { tagCounts[t] = (tagCounts[t] || 0) + 1; }));
    const tags = Object.keys(tagCounts).sort().map(label => ({ label, n: tagCounts[label] }));

    const totalCount = comps.length;
    const okCount   = comps.filter(c => c.status === "healthy").length;
    const warnCount = comps.filter(c => c.status === "warning").length;
    const badCount  = comps.filter(c => c.status === "broken").length;

    // Headline auto-composed
    const headlineWhat = `${cfg.project_name || project.name}${cfg.project_description ? " — " + cfg.project_description : ""}`;
    let headlineState = cfg.current_phase || "";
    if (openCrit > 0)        headlineState += ` · ${openCrit} active blocker${openCrit === 1 ? "" : "s"}`;
    else if (findings.length === 0) headlineState += " · no active blockers";
    else                     headlineState += ` · ${findings.length} open finding${findings.length === 1 ? "" : "s"}`;
    headlineState += ` · synced ${relTime(cfg.last_synced_at)}`;

    return {
      project: {
        name: (cfg.project_name || project.name).toUpperCase(),
        file: project.config_path.split("/").pop(),
        bios: "v2.6.0526",
        parts: totalCount,
        sync: relTime(cfg.last_synced_at),
      },
      project_root: cfg.project_root || null,
      components,
      edges,
      // raw findings for the audit panel (with full fields)
      findings: (cfg.findings || [])
        .filter(f => !f.status || f.status === "open")
        .map(f => ({
          id: f.id,
          sev: (f.severity || "WARNING").toLowerCase(),
          title: f.impact || f.issue || "",
          body: f.issue || "",
          fix: f.proposed_fix || "",
          component: f.component_id,
          file: f.file,
        })),
      closedFindings: (cfg.findings || []).filter(f => f.status === "applied" || f.status === "skipped").length,
      pills, tags,
      headlineWhat, headlineState,
      sysBanner: cfg.current_phase || "",
      post: { total: totalCount, ok: okCount, warn: warnCount, fault: badCount, pending: findings.length },
    };
  }

  // ---------- layout / persistence ----------

  function autoPosition(i, n) {
    // wider grid → roomy spread; fits up to ~30 chips cleanly
    const cols = Math.max(1, Math.ceil(Math.sqrt(n * 1.6)));
    const rows = Math.max(1, Math.ceil(n / cols));
    const padX = 200, padY = 160;
    const cellW = cols > 1 ? (STAGE_W - padX * 2) / (cols - 1) : 0;
    const cellH = rows > 1 ? (STAGE_H - padY * 2) / (rows - 1) : 0;
    const col = i % cols, row = Math.floor(i / cols);
    return {
      x: cols === 1 ? STAGE_W / 2 - 120 : padX + col * cellW,
      y: rows === 1 ? STAGE_H / 2 - 60  : padY + row * cellH,
    };
  }

  function pathSuffix() { return DRILL_PATH.length ? "." + DRILL_PATH.join(".") : ""; }
  function positionsKey(look, projectId) { return `mc.positions.${look}.${projectId}${pathSuffix()}`; }
  function viewKey(look, projectId)      { return `mc.view.${look}.${projectId}${pathSuffix()}`; }
  function baselineKey(look, projectId)  { return `mc.baseline.${look}.${projectId}${pathSuffix()}`; }

  function readPositions(look, projectId) {
    try { return JSON.parse(localStorage.getItem(positionsKey(look, projectId)) || "{}"); } catch { return {}; }
  }
  function writePositions(look, projectId, p) {
    localStorage.setItem(positionsKey(look, projectId), JSON.stringify(p));
  }
  function readView(look, projectId) {
    try { return JSON.parse(localStorage.getItem(viewKey(look, projectId)) || "null"); } catch { return null; }
  }
  function writeView(look, projectId) {
    localStorage.setItem(viewKey(look, projectId), JSON.stringify({ z: ZOOM, x: PAN_X, y: PAN_Y }));
  }

  function truncate(s, n) { return s.length <= n ? s : s.slice(0, n - 1) + "…"; }
  function shortCode(name) { return (name || "").replace(/[^A-Z0-9]/gi, "").slice(0, 6).toUpperCase() || "MODULE"; }
  function relTime(iso) {
    if (!iso) return "—";
    const t = Date.parse(iso);
    if (Number.isNaN(t)) return "—";
    const diff = Date.now() - t;
    const m = Math.floor(diff / 60000);
    if (m < 1)  return "just now";
    if (m < 60) return `${m}m ago`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}h ago`;
    const d = Math.floor(h / 24);
    return `${d}d ago`;
  }

  // ---------- mount: canvas + drag + edges + particles + zoom/pan ----------

  function mount(root, opts) {
    const data = MC_DATA;
    const look = data.look || "linear";

    // viewport (the canvas-wrap stays its own container; we add overflow:hidden + relative)
    root.style.overflow = "hidden";
    root.style.position = "relative";

    const stage = el("div", { class: "mc-stage", style: `position:absolute;left:0;top:0;width:${STAGE_W}px;height:${STAGE_H}px;transform-origin:0 0` });
    const wires = svgEl("svg", { class: "mc-wires", viewBox: `0 0 ${STAGE_W} ${STAGE_H}`,
      style: "position:absolute;inset:0;width:100%;height:100%;pointer-events:none" });
    stage.appendChild(wires);

    const nodes = {};
    data.components.forEach(c => {
      const n = opts.nodeRender(c);
      n.style.position = "absolute";
      n.style.left = c.x + "px";
      n.style.top  = c.y + "px";
      n.style.cursor = "grab";
      n.style.touchAction = "none";
      n.dataset.mcNode = c.id;
      // Flow markers — flag chips that are sources / sinks / orphans of the dataflow.
      // - Start  : no incoming edges  → green ▶ START
      // - Output : no outgoing edges  → blue  OUTPUT ■
      // - Orphan : neither            → grey  ○ ORPHAN (isolated module)
      if (c.isStart && c.isEnd) {
        const b = document.createElement("div");
        b.textContent = "○ ORPHAN";
        b.style.cssText = "position:absolute;top:-9px;left:8px;background:#5e6571;color:#fff;font:700 9px ui-monospace,monospace;letter-spacing:.16em;padding:2px 6px;border-radius:2px;z-index:3;box-shadow:0 0 8px #5e657188;pointer-events:none";
        n.appendChild(b);
      } else {
        if (c.isStart) {
          const b = document.createElement("div");
          b.textContent = "▶ START";
          b.style.cssText = "position:absolute;top:-9px;left:8px;background:#3ecf8e;color:#0a0b0d;font:700 9px ui-monospace,monospace;letter-spacing:.16em;padding:2px 6px;border-radius:2px;z-index:3;box-shadow:0 0 8px #3ecf8e88;pointer-events:none";
          n.appendChild(b);
        }
        if (c.isEnd) {
          const b = document.createElement("div");
          b.textContent = "OUTPUT ■";
          b.style.cssText = "position:absolute;top:-9px;right:8px;background:#0f62fe;color:#fff;font:700 9px ui-monospace,monospace;letter-spacing:.16em;padding:2px 6px;border-radius:2px;z-index:3;box-shadow:0 0 8px #0f62fe88;pointer-events:none";
          n.appendChild(b);
        }
      }
      stage.appendChild(n);
      nodes[c.id] = { el: n, x: c.x, y: c.y, w: n.offsetWidth || 240, h: n.offsetHeight || 120 };
    });

    requestAnimationFrame(() => {
      data.components.forEach(c => {
        nodes[c.id].w = nodes[c.id].el.offsetWidth;
        nodes[c.id].h = nodes[c.id].el.offsetHeight;
      });
      renderAllEdges();
      applyTagFilterToCurrent();
    });

    // edges
    const edgeEls = [];
    data.edges.forEach((e) => {
      const st = opts.edgeStyle ? opts.edgeStyle(e) : { color: "#888", width: 1.4 };
      const glow = svgEl("path", { fill: "none", stroke: st.color, "stroke-width": (st.width || 1.4) + 6, opacity: 0.18, filter: opts.edgeGlow ? "blur(2px)" : "" });
      const path = svgEl("path", { fill: "none", stroke: st.color, "stroke-width": st.width || 1.4 });
      if (st.dashed) path.setAttribute("stroke-dasharray", "4 4");
      const lbl = e[2] && opts.showEdgeLabels !== false ?
        svgEl("text", { "font-family": "JetBrains Mono, ui-monospace, monospace", "font-size": 11, fill: st.labelColor || st.color, opacity: .82 }) : null;
      if (lbl) lbl.textContent = e[2];
      wires.appendChild(glow); wires.appendChild(path); if (lbl) wires.appendChild(lbl);
      edgeEls.push({ edge: e, path, glow, lbl, st });
    });

    const particleColor = opts.particleColor || "#ffd271";
    const particles = [];
    edgeEls.forEach(({ st, path }) => {
      for (let i = 0; i < 2; i++) {
        const dot = svgEl("circle", { r: 2.4, fill: st.particleColor || particleColor, opacity: .9 });
        wires.appendChild(dot);
        particles.push({ dot, path, t: Math.random(), speed: 0.0008 + Math.random() * 0.0006 });
      }
    });
    function tick() {
      particles.forEach(p => {
        p.t = (p.t + p.speed) % 1;
        try {
          const len = p.path.getTotalLength();
          if (!len) return;
          const pt = p.path.getPointAtLength(len * p.t);
          p.dot.setAttribute("cx", pt.x); p.dot.setAttribute("cy", pt.y);
        } catch (_) {}
      });
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);

    function rect(id) {
      const n = nodes[id]; if (!n) return null;
      return { x: n.x, y: n.y, w: n.w, h: n.h, cx: n.x + n.w / 2, cy: n.y + n.h / 2 };
    }
    function edgePoint(from, to) {
      const fr = rect(from), tr = rect(to);
      if (!fr || !tr) return [0, 0, 0, 0];
      const dx = tr.cx - fr.cx, dy = tr.cy - fr.cy;
      let fx, fy, tx, ty;
      if (Math.abs(dx) > Math.abs(dy)) {
        if (dx > 0) { fx = fr.x + fr.w; tx = tr.x; }
        else        { fx = fr.x;        tx = tr.x + tr.w; }
        fy = fr.cy; ty = tr.cy;
      } else {
        if (dy > 0) { fy = fr.y + fr.h; ty = tr.y; }
        else        { fy = fr.y;        ty = tr.y + tr.h; }
        fx = fr.cx; tx = tr.cx;
      }
      return [fx, fy, tx, ty];
    }
    function renderEdge(eo) {
      const a = nodes[eo.edge[0]], b = nodes[eo.edge[1]];
      if (!a || !b) return;
      const [fx, fy, tx, ty] = edgePoint(eo.edge[0], eo.edge[1]);
      const dx = tx - fx, dy = ty - fy;
      const horiz = Math.abs(dx) > Math.abs(dy);
      const k = 0.5;
      const cp1x = horiz ? fx + dx * k : fx;
      const cp1y = horiz ? fy : fy + dy * k;
      const cp2x = horiz ? tx - dx * k : tx;
      const cp2y = horiz ? ty : ty - dy * k;
      const d = `M ${fx} ${fy} C ${cp1x} ${cp1y}, ${cp2x} ${cp2y}, ${tx} ${ty}`;
      eo.path.setAttribute("d", d);
      eo.glow.setAttribute("d", d);
      if (eo.lbl) {
        eo.lbl.setAttribute("x", (fx + tx) / 2);
        eo.lbl.setAttribute("y", (fy + ty) / 2 - 6);
        eo.lbl.setAttribute("text-anchor", "middle");
      }
    }
    function renderAllEdges() { edgeEls.forEach(renderEdge); }

    // === drag (with click vs drag detection) ===
    let drag = null;
    stage.addEventListener("pointerdown", (e) => {
      const handle = e.target.closest("[data-mc-node]");
      if (!handle) return;
      const id = handle.dataset.mcNode;
      const n = nodes[id];
      drag = { id, ox: e.clientX, oy: e.clientY, sx: n.x, sy: n.y, moved: false };
      n.el.style.cursor = "grabbing";
      try { handle.setPointerCapture(e.pointerId); } catch (_) {}
      e.preventDefault();
      e.stopPropagation();
    });
    stage.addEventListener("pointermove", (e) => {
      if (!drag) return;
      if (Math.hypot(e.clientX - drag.ox, e.clientY - drag.oy) > 4) drag.moved = true;
      const n = nodes[drag.id];
      // movement in screen px → divide by current zoom
      n.x = Math.max(0, Math.min(STAGE_W - n.w, drag.sx + (e.clientX - drag.ox) / ZOOM));
      n.y = Math.max(0, Math.min(STAGE_H - n.h, drag.sy + (e.clientY - drag.oy) / ZOOM));
      n.el.style.left = n.x + "px";
      n.el.style.top  = n.y + "px";
      edgeEls.forEach(eo => { if (eo.edge[0] === drag.id || eo.edge[1] === drag.id) renderEdge(eo); });
    });
    stage.addEventListener("pointerup", (e) => {
      if (!drag) return;
      const n = nodes[drag.id];
      n.el.style.cursor = "grab";
      if (drag.moved) {
        const all = readPositions(look, CURRENT_PROJECT_ID);
        all[drag.id] = { x: n.x, y: n.y };
        writePositions(look, CURRENT_PROJECT_ID, all);
      } else if (opts.onNodeClick) {
        opts.onNodeClick(MC_DATA.components.find(c => c.id === drag.id));
      }
      drag = null;
    });

    // === wheel zoom + drag-pan ===
    root.appendChild(stage);
    CURRENT_STAGE = stage;
    CURRENT_NODES = nodes;
    CURRENT_EDGES = edgeEls;

    // restore saved view, or auto-fit the wider stage into the viewport on first visit
    const v = readView(look, CURRENT_PROJECT_ID);
    if (v && typeof v.z === "number") { ZOOM = v.z; PAN_X = v.x; PAN_Y = v.y; applyTransform(); }
    else {
      requestAnimationFrame(() => { fitToViewport(root); });
    }
    CURRENT_ROOT = root;

    root.addEventListener("wheel", (e) => {
      e.preventDefault();
      const rect = root.getBoundingClientRect();
      const cursorStageX = (e.clientX - rect.left - PAN_X) / ZOOM;
      const cursorStageY = (e.clientY - rect.top  - PAN_Y) / ZOOM;
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      const newZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, ZOOM * factor));
      PAN_X = e.clientX - rect.left - cursorStageX * newZoom;
      PAN_Y = e.clientY - rect.top  - cursorStageY * newZoom;
      ZOOM = newZoom;
      applyTransform();
      writeView(look, CURRENT_PROJECT_ID);
    }, { passive: false });

    // pan on empty background
    let pan = null;
    root.addEventListener("pointerdown", (e) => {
      if (e.target.closest("[data-mc-node]")) return;
      pan = { ox: e.clientX, oy: e.clientY, sx: PAN_X, sy: PAN_Y };
      root.style.cursor = "grabbing";
    });
    window.addEventListener("pointermove", (e) => {
      if (!pan) return;
      PAN_X = pan.sx + (e.clientX - pan.ox);
      PAN_Y = pan.sy + (e.clientY - pan.oy);
      applyTransform();
    });
    window.addEventListener("pointerup", () => {
      if (!pan) return;
      pan = null;
      root.style.cursor = "";
      writeView(look, CURRENT_PROJECT_ID);
    });

    return { stage, renderAllEdges };
  }

  function applyTransform() {
    if (!CURRENT_STAGE) return;
    CURRENT_STAGE.style.transform = `translate(${PAN_X}px, ${PAN_Y}px) scale(${ZOOM})`;
  }

  function fitView() {
    if (CURRENT_ROOT) fitToViewport(CURRENT_ROOT);
    else { ZOOM = 1; PAN_X = 0; PAN_Y = 0; applyTransform(); }
    writeView(CURRENT_LOOK, CURRENT_PROJECT_ID);
    toast("Fit to view");
  }

  function fitToViewport(root) {
    const vRect = root.getBoundingClientRect();
    if (vRect.width === 0 || vRect.height === 0) { ZOOM = 1; PAN_X = 0; PAN_Y = 0; applyTransform(); return; }
    const scale = Math.min(vRect.width / STAGE_W, vRect.height / STAGE_H);
    ZOOM = Math.max(MIN_ZOOM, Math.min(1, scale * 0.96));
    PAN_X = (vRect.width  - STAGE_W * ZOOM) / 2;
    PAN_Y = (vRect.height - STAGE_H * ZOOM) / 2;
    applyTransform();
  }

  function saveView() {
    if (!CURRENT_PROJECT_ID) return;
    const positions = readPositions(CURRENT_LOOK, CURRENT_PROJECT_ID);
    Object.entries(CURRENT_NODES || {}).forEach(([id, n]) => { positions[id] = { x: n.x, y: n.y }; });
    writePositions(CURRENT_LOOK, CURRENT_PROJECT_ID, positions);
    localStorage.setItem(baselineKey(CURRENT_LOOK, CURRENT_PROJECT_ID), JSON.stringify({ positions, view: { z: ZOOM, x: PAN_X, y: PAN_Y } }));
    toast("View saved");
  }

  function resetLayout() {
    if (!CURRENT_PROJECT_ID) return;
    const baseline = localStorage.getItem(baselineKey(CURRENT_LOOK, CURRENT_PROJECT_ID));
    if (baseline) {
      try {
        const b = JSON.parse(baseline);
        writePositions(CURRENT_LOOK, CURRENT_PROJECT_ID, b.positions || {});
        if (b.view) localStorage.setItem(viewKey(CURRENT_LOOK, CURRENT_PROJECT_ID), JSON.stringify(b.view));
      } catch {}
      toast("Restored saved view");
    } else {
      localStorage.removeItem(positionsKey(CURRENT_LOOK, CURRENT_PROJECT_ID));
      localStorage.removeItem(viewKey(CURRENT_LOOK, CURRENT_PROJECT_ID));
      toast("Reset to auto-layout");
    }
    setTimeout(() => location.reload(), 250);
  }

  // ---------- toast ----------

  let TOAST_TIMER = null;
  function toast(msg) {
    let t = document.getElementById("mc-toast-shared");
    if (!t) {
      t = document.createElement("div");
      t.id = "mc-toast-shared";
      t.style.cssText = "position:fixed;bottom:28px;left:50%;transform:translateX(-50%) translateY(20px);background:#161616;color:#fff;font-family:ui-monospace,monospace;font-size:13px;letter-spacing:.16em;text-transform:uppercase;padding:10px 18px;border:1px solid #fff;z-index:200;opacity:0;transition:opacity .25s,transform .25s;pointer-events:none";
      document.body.appendChild(t);
    }
    t.textContent = msg;
    requestAnimationFrame(() => { t.style.opacity = "1"; t.style.transform = "translateX(-50%) translateY(0)"; });
    if (TOAST_TIMER) clearTimeout(TOAST_TIMER);
    TOAST_TIMER = setTimeout(() => { t.style.opacity = "0"; t.style.transform = "translateX(-50%) translateY(20px)"; }, 1600);
  }

  // ---------- pickers ----------

  function attachProjectPicker(selectEl) {
    if (!selectEl) return;
    selectEl.replaceChildren();
    (MC_DATA.projects || []).forEach(p => {
      const o = document.createElement("option");
      o.value = p.id; o.textContent = p.name;
      selectEl.appendChild(o);
    });
    selectEl.value = MC_DATA.activeProjectId;
    selectEl.addEventListener("change", () => {
      localStorage.setItem("mc.active", selectEl.value);
      const u = new URL(location.href);
      u.searchParams.set("project", selectEl.value);
      u.searchParams.delete("path");
      location.href = u.toString();
    });
  }

  function attachLookPicker(selectEl, currentLook) {
    if (!selectEl) return;
    selectEl.replaceChildren();
    LOOKS.forEach(l => {
      const o = document.createElement("option");
      o.value = l; o.textContent = LOOK_LABELS[l] || (l[0].toUpperCase() + l.slice(1));
      selectEl.appendChild(o);
    });
    selectEl.value = currentLook;
    selectEl.addEventListener("change", () => {
      const v = selectEl.value;
      if (v === currentLook) return;
      const projectParam = MC_DATA && MC_DATA.activeProjectId ? "?project=" + MC_DATA.activeProjectId : "";
      if (v === "motherboard") location.href = "../../" + projectParam;
      else location.href = "../" + v + "/" + projectParam;
    });
  }

  // ---------- tag overlay filter ----------

  function attachTagFilter(tagsRowEl) {
    if (!tagsRowEl) return;
    // expects existing pill elements with text like "uses-LLM 4" — pull tag label from first text node
    const pills = tagsRowEl.querySelectorAll(".tag");
    pills.forEach(pill => {
      const label = (pill.textContent || "").trim().replace(/\s+\d+\s*$/, "").trim();
      pill.style.cursor = "pointer";
      pill.addEventListener("click", () => {
        if (ACTIVE_TAGS.has(label)) ACTIVE_TAGS.delete(label);
        else ACTIVE_TAGS.add(label);
        pills.forEach(p => {
          const l = (p.textContent || "").trim().replace(/\s+\d+\s*$/, "").trim();
          if (ACTIVE_TAGS.has(l)) {
            p.style.outline = "2px solid currentColor";
            p.style.outlineOffset = "1px";
          } else {
            p.style.outline = "";
          }
        });
        applyTagFilterToCurrent();
      });
    });
  }

  function applyTagFilterToCurrent() {
    if (!CURRENT_NODES || !MC_DATA) return;
    const empty = ACTIVE_TAGS.size === 0;
    const match = {};
    MC_DATA.components.forEach(c => {
      match[c.id] = empty || (c.tags || []).some(t => ACTIVE_TAGS.has(t));
    });
    Object.entries(CURRENT_NODES).forEach(([id, n]) => {
      n.el.style.opacity = match[id] ? "1" : "0.22";
      n.el.style.filter  = (!empty && match[id]) ? "drop-shadow(0 0 10px currentColor)" : "";
    });
    (CURRENT_EDGES || []).forEach(e => {
      const dim = !empty && !(match[e.edge[0]] && match[e.edge[1]]);
      e.path.style.opacity = dim ? "0.15" : "";
      e.glow.style.opacity = dim ? "0.05" : "";
      if (e.lbl) e.lbl.style.opacity = dim ? "0.2" : "";
    });
  }

  // ---------- floating toolbar (action launcher + zoom controls) ----------

  function attachToolbar() {
    if (document.getElementById("mc-toolbar")) return;
    const bar = document.createElement("div");
    bar.id = "mc-toolbar";
    bar.style.cssText = "position:fixed;bottom:48px;left:14px;z-index:90;display:flex;flex-direction:column;gap:6px;background:rgba(20,20,22,.92);border:1px solid #444;backdrop-filter:blur(6px);padding:8px;border-radius:6px;font-family:ui-monospace,monospace;font-size:11px;color:#e6e8ec;box-shadow:0 10px 30px #0008;transition:transform .18s ease, opacity .18s ease";

    const head = document.createElement("div");
    head.style.cssText = "display:flex;align-items:center;gap:6px;font-size:9px;letter-spacing:.22em;color:#9aa1ad;text-transform:uppercase;border-bottom:1px solid #333;padding-bottom:4px;margin-bottom:2px";
    const headLabel = document.createElement("span");
    headLabel.textContent = "TOOLS";
    headLabel.style.flex = "1";
    head.appendChild(headLabel);
    const closeBtn = document.createElement("button");
    closeBtn.textContent = "×";
    closeBtn.title = "Collapse tools (T to re-open)";
    closeBtn.style.cssText = "background:transparent;color:#9aa1ad;border:1px solid #333;width:18px;height:18px;line-height:1;font-size:14px;cursor:pointer;border-radius:2px;padding:0";
    closeBtn.addEventListener("mouseenter", () => closeBtn.style.color = "#fff");
    closeBtn.addEventListener("mouseleave", () => closeBtn.style.color = "#9aa1ad");
    closeBtn.addEventListener("click", () => collapseToolbar());
    head.appendChild(closeBtn);
    bar.appendChild(head);

    const buttons = [
      { label: "⊡ FIT",         action: fitView },
      { label: "★ SAVE VIEW",   action: saveView },
      { label: "⌂ RESET",       action: resetLayout },
      { label: "—",             action: null },
      { label: "⟳ AUDIT",       action: () => copyCmd("audit") },
      { label: "↔ RECONCILE",   action: () => copyCmd("reconcile") },
      { label: "📂 ROOT",       action: () => copyRoot() },
      { label: "⬆ PUBLISH",     action: () => copyCmd("publish") },
    ];
    buttons.forEach(b => {
      if (b.label === "—") {
        const hr = document.createElement("div");
        hr.style.cssText = "height:1px;background:#333;margin:3px 0";
        bar.appendChild(hr);
        return;
      }
      const btn = document.createElement("button");
      btn.textContent = b.label;
      btn.style.cssText = "background:transparent;color:#e6e8ec;border:1px solid #333;padding:5px 10px;cursor:pointer;font-family:inherit;font-size:11px;letter-spacing:.08em;text-transform:uppercase;text-align:left;border-radius:3px";
      btn.addEventListener("mouseenter", () => btn.style.borderColor = "#666");
      btn.addEventListener("mouseleave", () => btn.style.borderColor = "#333");
      btn.addEventListener("click", b.action);
      bar.appendChild(btn);
    });

    // drill breadcrumb if drilled
    if (MC_DATA && MC_DATA.drillCrumbs && MC_DATA.drillCrumbs.length) {
      const hr = document.createElement("div");
      hr.style.cssText = "height:1px;background:#333;margin:3px 0";
      bar.appendChild(hr);
      const crumb = document.createElement("div");
      crumb.style.cssText = "font-size:10px;color:#9aa1ad;letter-spacing:.06em";
      crumb.textContent = "📍 " + MC_DATA.drillCrumbs.map(c => c.name).join(" › ");
      bar.appendChild(crumb);
      const back = document.createElement("button");
      back.textContent = "↩ EXIT DRILL";
      back.style.cssText = "background:transparent;color:#3ecf8e;border:1px solid #3ecf8e;padding:5px 10px;cursor:pointer;font-family:inherit;font-size:11px;letter-spacing:.08em;text-transform:uppercase;text-align:left;border-radius:3px";
      back.addEventListener("click", popDrill);
      bar.appendChild(back);
    }

    document.body.appendChild(bar);
    // restore previous collapsed state if any
    if (localStorage.getItem("mc.toolbar-collapsed") === "1") collapseToolbar(true);
    // keyboard shortcut: press T to toggle
    document.addEventListener("keydown", (e) => {
      if (e.key === "t" || e.key === "T") {
        if (document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
        toggleToolbar();
      }
    });
  }

  function collapseToolbar(silent) {
    const bar = document.getElementById("mc-toolbar");
    if (!bar) return;
    bar.style.display = "none";
    if (!document.getElementById("mc-toolbar-handle")) {
      const handle = document.createElement("button");
      handle.id = "mc-toolbar-handle";
      handle.title = "Show tools (T)";
      handle.textContent = "⚙ TOOLS";
      handle.style.cssText = "position:fixed;bottom:48px;left:14px;z-index:90;background:rgba(20,20,22,.92);color:#e6e8ec;border:1px solid #444;backdrop-filter:blur(6px);padding:6px 12px;border-radius:6px;cursor:pointer;font-family:ui-monospace,monospace;font-size:11px;letter-spacing:.16em;text-transform:uppercase;box-shadow:0 6px 18px #0008";
      handle.addEventListener("click", expandToolbar);
      document.body.appendChild(handle);
    } else {
      document.getElementById("mc-toolbar-handle").style.display = "";
    }
    localStorage.setItem("mc.toolbar-collapsed", "1");
    if (!silent) toast("Tools collapsed (press T or click ⚙ to show)");
  }
  function expandToolbar() {
    const bar = document.getElementById("mc-toolbar");
    const handle = document.getElementById("mc-toolbar-handle");
    if (bar) bar.style.display = "";
    if (handle) handle.style.display = "none";
    localStorage.setItem("mc.toolbar-collapsed", "0");
  }
  function toggleToolbar() {
    const bar = document.getElementById("mc-toolbar");
    if (!bar) return;
    if (bar.style.display === "none") expandToolbar();
    else collapseToolbar();
  }

  function copyCmd(cmd) {
    const pid = MC_DATA?.activeProjectId || "";
    const text = `/mc ${cmd}${pid ? " " + pid : ""}`;
    copyToClipboard(text, `/mc ${cmd} copied — paste into Claude`);
  }
  function copyRoot() {
    const r = MC_DATA?.project_root;
    if (!r) { toast("No project_root in config"); return; }
    copyToClipboard(r, "Project root copied");
  }
  async function copyToClipboard(text, msg) {
    try { await navigator.clipboard.writeText(text); toast(msg); }
    catch {
      const ta = document.createElement("textarea");
      ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); toast(msg); } catch { toast("Copy failed"); }
      document.body.removeChild(ta);
    }
  }

  // ---------- drill navigation ----------

  function pushDrill(componentId) {
    const u = new URL(location.href);
    const path = (u.searchParams.get("path") || "").split(",").filter(Boolean);
    path.push(componentId);
    u.searchParams.set("path", path.join(","));
    location.href = u.toString();
  }
  function popDrill() {
    const u = new URL(location.href);
    const path = (u.searchParams.get("path") || "").split(",").filter(Boolean);
    path.pop();
    if (path.length) u.searchParams.set("path", path.join(","));
    else u.searchParams.delete("path");
    location.href = u.toString();
  }

  // ---------- rich click bubble (purpose + impact + tags + in/out + findings + drill) ----------

  function showNodeBubble(comp) {
    const existing = document.getElementById("mc-bubble-shared");
    if (existing) existing.remove();

    // theme palette (light vs dark) — pick by current look
    const isLight = CURRENT_LOOK === "blueprint" || CURRENT_LOOK === "carbon";
    const T = isLight
      ? { bg: "#ffffff", ink: "#161616", ink2: "#525252", ink3: "#8d8d8d", rule: "#d0d0d0", headBg: "#161616", headInk: "#fff", accent: CURRENT_LOOK === "blueprint" ? "#a8451f" : "#0f62fe", shadow: "0 20px 60px #00000044" }
      : { bg: CURRENT_LOOK === "linear" ? "#1d222a" : "#141820", ink: "#e6e8ec", ink2: "#9aa1ad", ink3: "#5e6571", rule: "#252b34", headBg: CURRENT_LOOK === "linear" ? "#161a20" : "#0e1114", headInk: "#fff", accent: CURRENT_LOOK === "linear" ? "#8a7cff" : "#7ad27a", shadow: "0 20px 60px #000000aa" };
    const dotColor = comp.stat === "ok" ? "#42be65" : comp.stat === "warn" ? "#f1c21b" : "#da1e28";

    // find the chip on screen for anchoring
    const chipEl = document.querySelector(`[data-mc-node="${CSS.escape(comp.id)}"]`);
    const chipRect = chipEl ? chipEl.getBoundingClientRect() : null;
    const cx = chipRect ? chipRect.left + chipRect.width / 2  : window.innerWidth / 2;
    const cy = chipRect ? chipRect.top  + chipRect.height / 2 : window.innerHeight / 2;

    // spotlight backdrop — 4 dark strips that frame the chip's exact rectangle
    // (so the cutout matches the chip's shape, not a generic circle).
    const backdrop = document.createElement("div");
    backdrop.id = "mc-bubble-shared";
    backdrop.style.cssText = "position:fixed;inset:0;z-index:120;pointer-events:none;opacity:0;transition:opacity .2s ease";
    const r = chipRect || { left: cx, top: cy, right: cx, bottom: cy, width: 0, height: 0 };
    const stripStyle = "position:absolute;background:rgba(0,0,0,.7);pointer-events:auto";
    const top    = document.createElement("div");
    const bottom = document.createElement("div");
    const left   = document.createElement("div");
    const right  = document.createElement("div");
    top.style.cssText    = stripStyle + `;left:0;top:0;width:100%;height:${Math.max(0, r.top)}px`;
    bottom.style.cssText = stripStyle + `;left:0;top:${r.bottom}px;width:100%;bottom:0`;
    left.style.cssText   = stripStyle + `;left:0;top:${r.top}px;width:${Math.max(0, r.left)}px;height:${r.height}px`;
    right.style.cssText  = stripStyle + `;left:${r.right}px;top:${r.top}px;right:0;height:${r.height}px`;
    // soft glow around the chip outline (matches accent)
    const glow = document.createElement("div");
    glow.style.cssText = `position:absolute;left:${r.left - 4}px;top:${r.top - 4}px;width:${r.width + 8}px;height:${r.height + 8}px;border:2px solid ${T.accent};border-radius:8px;box-shadow:0 0 24px ${T.accent}88;pointer-events:none`;
    [top, bottom, left, right].forEach(d => d.addEventListener("click", () => closeBubble()));
    backdrop.append(top, bottom, left, right, glow);
    requestAnimationFrame(() => { backdrop.style.opacity = "1"; });

    const bubble = document.createElement("div");
    bubble.style.cssText = `position:absolute;width:420px;max-height:78vh;overflow-y:auto;background:${T.bg};color:${T.ink};font-family:system-ui,sans-serif;border:1px solid ${T.accent};border-radius:8px;box-shadow:${T.shadow};opacity:0;transform:scale(.9);transition:opacity .2s ease, transform .22s cubic-bezier(.2,.8,.2,1);transform-origin:left center`;

    // header (sticky)
    const head = document.createElement("div");
    head.style.cssText = `position:sticky;top:0;background:${T.headBg};color:${T.headInk};padding:14px 18px;display:flex;align-items:center;gap:10px;border-radius:7px 7px 0 0;z-index:2;border-bottom:1px solid ${T.rule}`;
    const dot = document.createElement("span");
    dot.style.cssText = `width:9px;height:9px;border-radius:50%;background:${dotColor};box-shadow:0 0 10px ${dotColor}`;
    head.appendChild(dot);
    const title = document.createElement("div");
    title.style.cssText = "font:600 15px system-ui;flex:1;letter-spacing:.02em";
    title.textContent = comp.title;
    head.appendChild(title);
    const closeBtn = document.createElement("button");
    closeBtn.textContent = "×";
    closeBtn.title = "Close (Esc)";
    closeBtn.style.cssText = "background:transparent;color:#c6c6c6;border:1px solid #525252;width:24px;height:24px;font-size:16px;line-height:1;cursor:pointer;border-radius:3px;padding:0";
    closeBtn.addEventListener("click", () => closeBubble());
    head.appendChild(closeBtn);
    bubble.appendChild(head);

    const body = document.createElement("div");
    body.style.cssText = "padding:14px 18px 18px";

    // meta row
    const meta = document.createElement("div");
    meta.style.cssText = "display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px";
    if (comp.type) meta.appendChild(makeTag(comp.type, T.ink2, T.rule));
    if (comp.stat) meta.appendChild(makeTag(comp.stat === "ok" ? "healthy" : comp.stat === "warn" ? "warning" : "broken", dotColor, dotColor));
    if (typeof comp.progress === "number") meta.appendChild(makeTag(comp.progress + "%", T.ink2, T.rule));
    (comp.tags || []).forEach(t => meta.appendChild(makeTag(t, T.accent, T.accent)));
    body.appendChild(meta);

    // purpose (big plain-language)
    if (comp.purpose) {
      const purpose = document.createElement("div");
      purpose.style.cssText = `font:500 15px system-ui;color:${T.ink};line-height:1.55;margin-bottom:8px;letter-spacing:.005em`;
      purpose.textContent = comp.purpose;
      body.appendChild(purpose);
    }

    // description (technical, muted)
    if (comp.description) {
      const desc = document.createElement("div");
      desc.style.cssText = `font:400 12.5px ui-monospace,monospace;color:${T.ink3};line-height:1.5;margin-bottom:12px`;
      desc.textContent = comp.description;
      body.appendChild(desc);
    }

    // progress bar
    if (typeof comp.progress === "number") {
      const wrap = document.createElement("div");
      wrap.style.cssText = `height:6px;background:${T.rule};border-radius:3px;overflow:hidden;margin-bottom:14px`;
      const fill = document.createElement("div");
      fill.style.cssText = `height:100%;width:${comp.progress}%;background:${comp.stat === "warn" ? "#f1c21b" : comp.stat === "bad" ? "#da1e28" : T.accent};box-shadow:0 0 8px currentColor;color:${T.accent}`;
      wrap.appendChild(fill);
      body.appendChild(wrap);
    }

    // drill-in
    if (Array.isArray(comp.children) && comp.children.length > 0) {
      const drill = document.createElement("button");
      drill.textContent = `▼  Drill in · ${comp.children.length} piece${comp.children.length === 1 ? "" : "s"} inside`;
      drill.style.cssText = `background:${T.accent};color:#fff;border:none;padding:9px 14px;font:600 12px system-ui;cursor:pointer;border-radius:4px;margin-bottom:14px;letter-spacing:.06em;text-transform:uppercase;width:100%;text-align:left`;
      drill.addEventListener("click", () => { closeBubble(); pushDrill(comp.id); });
      body.appendChild(drill);
    }

    // inputs / outputs (with labels)
    if (MC_DATA && Array.isArray(MC_DATA.edges)) {
      const ins  = MC_DATA.edges.filter(e => e[1] === comp.id);
      const outs = MC_DATA.edges.filter(e => e[0] === comp.id);
      if (ins.length)  body.appendChild(buildConnSection("← INPUTS",  ins,  0, T));
      if (outs.length) body.appendChild(buildConnSection("OUTPUTS →", outs, 1, T));
    }

    // findings on this component
    const myFindings = (MC_DATA.findings || []).filter(f => f.component === comp.id);
    if (myFindings.length) {
      const sec = document.createElement("div");
      sec.style.cssText = `margin-top:14px;padding-top:14px;border-top:1px solid ${T.rule}`;
      const h = document.createElement("div");
      h.style.cssText = `font:600 11px ui-monospace,monospace;color:#da1e28;letter-spacing:.16em;text-transform:uppercase;margin-bottom:8px`;
      h.textContent = "⚠ Findings · " + myFindings.length;
      sec.appendChild(h);
      myFindings.forEach(f => {
        const row = document.createElement("div");
        row.style.cssText = "padding:6px 0;display:flex;gap:8px;align-items:start";
        const sev = document.createElement("span");
        sev.style.cssText = `flex-shrink:0;display:inline-block;font:600 9px ui-monospace,monospace;letter-spacing:.14em;text-transform:uppercase;padding:2px 6px;color:#fff;background:${f.sev === "critical" ? "#da1e28" : f.sev === "warning" ? "#a36500" : "#198038"};border-radius:2px;margin-top:2px`;
        sev.textContent = f.sev;
        row.appendChild(sev);
        const textWrap = document.createElement("div");
        textWrap.style.flex = "1";
        const t = document.createElement("div");
        t.style.cssText = `font:500 13px system-ui;color:${T.ink};line-height:1.4`;
        t.textContent = f.title;
        textWrap.appendChild(t);
        if (f.fix) {
          const fix = document.createElement("div");
          fix.style.cssText = `font:400 11px ui-monospace,monospace;color:${T.ink2};line-height:1.4;margin-top:3px`;
          fix.textContent = "FIX → " + f.fix;
          textWrap.appendChild(fix);
        }
        row.appendChild(textWrap);
        sec.appendChild(row);
      });
      body.appendChild(sec);
    }

    bubble.appendChild(body);
    backdrop.appendChild(bubble);

    // position the bubble near the chip
    backdrop.addEventListener("click", (e) => { if (e.target === backdrop) closeBubble(); });
    document.body.appendChild(backdrop);

    requestAnimationFrame(() => {
      const bw = bubble.offsetWidth, bh = bubble.offsetHeight;
      const margin = 16;
      const chipR = chipRect || { left: cx, right: cx, top: cy, bottom: cy };
      // prefer right of chip; fall back to left
      let bx = chipR.right + margin;
      let originLeft = true;
      if (bx + bw > window.innerWidth - margin) {
        bx = chipR.left - bw - margin;
        originLeft = false;
        if (bx < margin) bx = margin;
      }
      let by = chipR.top + chipR.height / 2 - bh / 2;
      if (by < margin) by = margin;
      if (by + bh > window.innerHeight - margin) by = window.innerHeight - bh - margin;
      bubble.style.left = bx + "px";
      bubble.style.top = by + "px";
      bubble.style.transformOrigin = originLeft ? "left center" : "right center";
      bubble.style.opacity = "1";
      bubble.style.transform = "scale(1)";
    });

    function closeBubble() {
      backdrop.style.opacity = "0";
      bubble.style.opacity = "0";
      bubble.style.transform = "scale(.9)";
      document.removeEventListener("keydown", onEsc);
      setTimeout(() => backdrop.remove(), 200);
    }
    function onEsc(e) { if (e.key === "Escape") closeBubble(); }
    document.addEventListener("keydown", onEsc);
  }

  function makeTag(text, color, borderColor) {
    const t = document.createElement("span");
    t.style.cssText = `font:500 10.5px ui-monospace,monospace;padding:2px 7px;border:1px solid ${borderColor};color:${color};border-radius:11px;background:transparent;letter-spacing:.06em;text-transform:lowercase`;
    t.textContent = text;
    return t;
  }

  function buildConnSection(title, edges, otherIdx, T) {
    const sec = document.createElement("div");
    sec.style.cssText = `margin-top:14px;padding-top:14px;border-top:1px solid ${T.rule}`;
    const h = document.createElement("div");
    h.style.cssText = `font:600 10.5px ui-monospace,monospace;color:${T.accent};letter-spacing:.16em;text-transform:uppercase;margin-bottom:6px`;
    h.textContent = title + " · " + edges.length;
    sec.appendChild(h);
    edges.forEach(e => {
      const other = e[otherIdx];
      const other_c = MC_DATA.components.find(c => c.id === other);
      const row = document.createElement("div");
      row.style.cssText = `padding:4px 0;font:400 12.5px system-ui;color:${T.ink};display:flex;gap:8px;align-items:baseline`;
      const name = document.createElement("strong");
      name.textContent = other_c ? other_c.title : other;
      name.style.cssText = `font-weight:600;color:${T.accent}`;
      row.appendChild(name);
      if (e[2]) {
        const lbl = document.createElement("span");
        lbl.style.cssText = `color:${T.ink2};font-size:11.5px;font-family:ui-monospace,monospace`;
        lbl.textContent = "— " + e[2];
        row.appendChild(lbl);
      }
      sec.appendChild(row);
    });
    return sec;
  }

  return {
    bootstrap, mount,
    attachProjectPicker, attachLookPicker,
    attachTagFilter, attachToolbar,
    showNodeBubble, pushDrill, popDrill,
    fitView, saveView, resetLayout,
    toast, el, svgEl,
    LOOKS, STAGE_W, STAGE_H,
  };
})();
